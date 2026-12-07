// controllers/notification.controller.ts
import { type Request, type Response } from "express";
import { prisma } from "../lib/prisma";

const PAGE_SIZE = 10;

const oid = (id: string) => ({ $oid: id });

// Extract a hex string from whatever shape the raw driver returns.
function toHex(v: any): string | null {
  if (!v) return null;
  if (typeof v === "string") return v;
  if (typeof v === "object") {
    if (typeof v.$oid === "string") return v.$oid;
    if (typeof v.toHexString === "function") return v.toHexString();
    if (typeof v.toString === "function") {
      const s = v.toString();
      return s && s !== "[object Object]" ? s : null;
    }
  }
  return null;
}

// ── GET /api/notifications?tab=unread|read ──────────────────
export async function listNotifications(req: Request, res: Response) {
  const user = req.user as any;
  const userId = user?.userId ?? user?.sub ?? user?.id;
  const organizationId = user?.organizationId ?? user?.orgId ?? user?.org;

  if (!userId || !organizationId) {
    console.error("listNotifications: missing userId/organizationId on req.user", user);
    return res.status(401).json({ error: "Invalid auth context" });
  }

  const { tab = "unread", page = "1", limit = String(PAGE_SIZE) } =
    req.query as Record<string, string | undefined>;

  const take = Math.min(Math.max(parseInt(limit, 10) || PAGE_SIZE, 1), 50);
  const currentPage = Math.max(parseInt(page, 10) || 1, 1);
  const skip = (currentPage - 1) * take;

  const activeTab: "unread" | "read" = tab === "read" ? "read" : "unread";

  const userIdOid = oid(String(userId));
  const orgIdOid = oid(String(organizationId));

  const unreadClause = {
    $or: [{ readAt: { $exists: false } }, { readAt: null }],
  };
  const readClause = { readAt: { $ne: null } };

  const rawFilter = {
    userId: userIdOid,
    organizationId: orgIdOid,
    ...(activeTab === "unread" ? unreadClause : readClause),
  };

  try {
    // ── 1. Fetch paginated IDs ─────────────────────────────
    const idResult = await prisma.$runCommandRaw({
      find: "Notification",
      filter: rawFilter,
      sort: { createdAt: -1 },
      skip,
      limit: take,
      projection: { _id: 1 },
    });

    const ids: string[] = ((idResult as any).cursor?.firstBatch ?? [])
      .map((d: any) => toHex(d._id))
      .filter((v: string | null): v is string => !!v);

    // ── 2. Counts ──────────────────────────────────────────
    const countResult = await prisma.$runCommandRaw({
      aggregate: "Notification",
      pipeline: [
        { $match: { userId: userIdOid, organizationId: orgIdOid } },
        {
          $group: {
            _id: null,
            all: { $sum: 1 },
            unread: {
              $sum: {
                $cond: [{ $eq: [{ $ifNull: ["$readAt", null] }, null] }, 1, 0],
              },
            },
          },
        },
      ],
      cursor: {},
    });
    const agg = (countResult as any).cursor?.firstBatch?.[0] ?? {};
    const all: number = agg.all ?? 0;
    const unread: number = agg.unread ?? 0;
    const read: number = all - unread;

    const total = activeTab === "unread" ? unread : read;
    const totalPages = Math.max(1, Math.ceil(total / take));

    // ── 3. Hydrate rows ────────────────────────────────────
    const rows = ids.length
      ? await prisma.notification.findMany({
          where: { id: { in: ids } },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            type: true,
            title: true,
            readAt: true,
            resourceType: true,
            resourceId: true,
            createdAt: true,
          },
        })
      : [];

    const data = rows.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      read: n.readAt !== null,
      readAt: n.readAt,
      resourceType: n.resourceType,
      resourceId: n.resourceId,
      createdAt: n.createdAt,
    }));

    return res.json({
      data,
      pagination: {
        page: currentPage,
        limit: take,
        tab: activeTab,
        total,
        totalPages,
        unread,
        read,
        all,
      },
    });
  } catch (err) {
    console.error("listNotifications error", err);
    return res.status(500).json({ error: "Failed to load notifications" });
  }
}

// ── PATCH /api/notifications/:id/read ───────────────────────
export async function markNotificationRead(req: Request, res: Response) {
  const user = req.user as any;
  const userId = user?.userId ?? user?.sub ?? user?.id;
  const organizationId = user?.organizationId ?? user?.orgId ?? user?.org;
  const id = req.params.id as string;

  if (!userId || !organizationId) {
    return res.status(401).json({ error: "Invalid auth context" });
  }
  if (!/^[a-f\d]{24}$/i.test(id)) {
    return res.status(400).json({ error: "Invalid notification id" });
  }

  try {
    const result = await prisma.$runCommandRaw({
      update: "Notification",
      updates: [
        {
          q: {
            _id: oid(id),
            userId: oid(String(userId)),
            organizationId: oid(String(organizationId)),
            $or: [{ readAt: { $exists: false } }, { readAt: null }],
          },
          u: { $set: { readAt: { $date: new Date().toISOString() } } },
          multi: false,
        },
      ],
    });
    const count = (result as any).nModified ?? 0;
    return res.json({ success: true, count });
  } catch (err) {
    console.error("markNotificationRead error", err);
    return res.status(500).json({ error: "Failed to mark as read" });
  }
}

// ── PATCH /api/notifications/read-all ───────────────────────
export async function markAllNotificationsRead(req: Request, res: Response) {
  const user = req.user as any;
  const userId = user?.userId ?? user?.sub ?? user?.id;
  const organizationId = user?.organizationId ?? user?.orgId ?? user?.org;

  if (!userId || !organizationId) {
    return res.status(401).json({ error: "Invalid auth context" });
  }

  try {
    const result = await prisma.$runCommandRaw({
      update: "Notification",
      updates: [
        {
          q: {
            userId: oid(String(userId)),
            organizationId: oid(String(organizationId)),
            $or: [{ readAt: { $exists: false } }, { readAt: null }],
          },
          u: { $set: { readAt: { $date: new Date().toISOString() } } },
          multi: true,
        },
      ],
    });
    const count = (result as any).nModified ?? 0;
    return res.json({ success: true, count });
  } catch (err) {
    console.error("markAllNotificationsRead error", err);
    return res.status(500).json({ error: "Failed to mark all as read" });
  }
}