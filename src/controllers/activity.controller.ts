// controllers/activity.controller.ts
import { type Request, type Response } from "express";
import { prisma } from "../lib/prisma";
import {
  buildActivityWhere,
  ACTION_TO_GROUP,
  type AuthUser,
} from "../services/activity.service";

const PAGE_SIZE = 20;

// Initials fallback for avatar
function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}

export async function listActivityLogs(req: Request, res: Response) {
  // `req.user` is JwtPayload-compatible; cast once to our explicit shape.
  const authUser = req.user as unknown as AuthUser;

  const { q, group, actorId, page = "1", limit = String(PAGE_SIZE) } =
    req.query as Record<string, string | undefined>;

  const take = Math.min(Math.max(parseInt(limit, 10) || PAGE_SIZE, 1), 100);
  const currentPage = Math.max(parseInt(page, 10) || 1, 1);
  const skip = (currentPage - 1) * take;

  try {
    const where = buildActivityWhere(authUser, { q, group, actorId });

    const [rows, total] = await prisma.$transaction([
      prisma.activityLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
        select: {
          id: true,
          action: true,
          resourceType: true,
          resourceId: true,
          metadata: true,
          createdAt: true,
          organizationId: true,
          actor: { select: { id: true, name: true } },
        },
      }),
      prisma.activityLog.count({ where }),
    ]);

    // Shape rows to match the frontend's ActivityLog shape
    const data = rows.map((r) => {
      const actorName = r.actor?.name ?? "Unknown";
      const meta = (r.metadata as Record<string, any> | null) ?? {};
      return {
        id: r.id,
        action: r.action,
        actorId: r.actor?.id ?? "",
        actorName,
        actorAvatar: initials(actorName),
        resourceId: r.resourceId,
        resourceLabel: meta.label ?? meta.name ?? r.resourceType,
        resourceType: r.resourceType,
        // Lookup is typed: r.action is AuditAction
        group: ACTION_TO_GROUP[r.action] ?? "other",
        metadata: r.metadata,
        createdAt: r.createdAt,
        organizationId: r.organizationId,
      };
    });

    // Distinct actors for the actor filter dropdown — scoped to same org
    const actorRows = await prisma.activityLog.findMany({
      where: { ...where, actorId: undefined },
      distinct: ["actorId"],
      select: { actorId: true, actor: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    });

    const actors = Array.from(
      new Map(
        actorRows
          .filter((a) => a.actor?.name)
          .map((a) => [
            a.actorId,
            {
              id: a.actorId,
              name: a.actor!.name,
              avatar: initials(a.actor!.name),
            },
          ])
      ).values()
    ).sort((a, b) => a.name.localeCompare(b.name));

    return res.json({
      data,
      actors,
      pagination: {
        page: currentPage,
        limit: take,
        total,
        totalPages: Math.max(1, Math.ceil(total / take)),
      },
    });
  } catch (err) {
    console.error("listActivityLogs error", err);
    return res.status(500).json({ error: "Failed to load activity logs" });
  }
}