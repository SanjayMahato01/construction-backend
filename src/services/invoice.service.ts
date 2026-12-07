// src/services/invoice.service.ts
import { prisma } from "../lib/prisma";
import type { Role } from "../constants/role";
import { NotificationType } from "../constants/notifications";
import { AuditAction } from "../constants/audit-actions";
import { getIO, rooms } from "../config/socket";
import { SOCKET_EVENTS } from "../constants/events";

type Caller = {
  userId: string;
  organizationId: string;
  role: Role;
};

const ALLOWED_STATUSES = ["pending", "approved", "rejected", "paid"] as const;
type InvoiceStatus = (typeof ALLOWED_STATUSES)[number];

// ─── Safe activity log (never throws into the request) ──────────────
async function safeActivityLog(data: {
  organizationId: string;
  actorId: string;
  action: AuditAction;
  resourceType: string;
  resourceId: string;
  metadata?: any;
}) {
  if (!data.actorId) {
    console.warn(
      "[invoice.service] skipping activityLog — missing actorId",
      data
    );
    return;
  }
  try {
    await prisma.activityLog.create({ data });
  } catch (err) {
    console.error("[invoice.service] activityLog failed", err);
  }
}

// ─── Expense creation on approval (idempotent) ──────────────────────
async function createExpenseForApprovedInvoice(opts: {
  organizationId: string;
  invoiceId: string;
  projectId: string;
  amount: number;
  actorId: string;
}) {
  const { organizationId, invoiceId, projectId, amount, actorId } = opts;

  // 1. Idempotency: one expense per invoice
  const existing = await prisma.expense.findFirst({
    where: {
      organizationId,
      sourceType: "invoice",
      sourceId: invoiceId,
    },
    select: { id: true },
  });
  if (existing) {
    console.log(
      `[invoice.service] expense already exists for invoice ${invoiceId}`
    );
    return existing;
  }

  // 2. Create the linked expense
  try {
    const expense = await prisma.expense.create({
      data: {
        organizationId,
        projectId,
        category: "invoice",
        amount,
        sourceType: "invoice",
        sourceId: invoiceId,
        createdBy: actorId,
        date: new Date(),
      },
    });

    // 3. Audit
    await safeActivityLog({
      organizationId,
      actorId,
      action: AuditAction.EXPENSE_CREATED,
      resourceType: "expense",
      resourceId: expense.id,
      metadata: { fromInvoiceId: invoiceId, amount, projectId },
    });

    // 4. Notify dashboards (never block the request on socket errors)
    try {
      const io = getIO();
      io.to(rooms.org(organizationId)).emit(
        SOCKET_EVENTS.DASHBOARD_UPDATED,
        {
          reason: "expense_created",
          expenseId: expense.id,
          projectId,
          amount,
        }
      );
    } catch (socketErr) {
      console.warn(
        "[invoice.service] dashboard socket emit failed",
        socketErr
      );
    }

    return expense;
  } catch (err) {
    // Never break approval because expense write failed — log for backfill
    console.error(
      `[invoice.service] failed to create expense for invoice ${invoiceId}`,
      err
    );
    return null;
  }
}

// ─── Shape mapper ───────────────────────────────────────────────────
function mapInvoice(
  inv: {
    id: string;
    organizationId: string;
    contractorId: string;
    projectId: string;
    amount: number;
    documentId: string | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
  },
  ctx: {
    contractor?: { id: string; name: string; company: string | null };
    project?: { id: string; name: string };
  } = {}
) {
  return {
    id: inv.id,
    organizationId: inv.organizationId,
    contractorId: inv.contractorId,
    contractorName: ctx.contractor?.name ?? "Unknown",
    contractorCompany: ctx.contractor?.company ?? null,
    projectId: inv.projectId,
    projectName: ctx.project?.name ?? "Unknown",
    amount: inv.amount,
    documentId: inv.documentId,
    status: inv.status as InvoiceStatus,
    createdAt: inv.createdAt.toISOString(),
    updatedAt: inv.updatedAt.toISOString(),
  };
}

async function enrich(
  orgId: string,
  invoices: {
    contractorId: string;
    projectId: string;
    [k: string]: any;
  }[]
) {
  const contractorIds = Array.from(new Set(invoices.map((i) => i.contractorId)));
  const projectIds = Array.from(new Set(invoices.map((i) => i.projectId)));

  const [contractors, projects] = await Promise.all([
    prisma.contractor.findMany({
      where: { id: { in: contractorIds }, organizationId: orgId },
      select: { id: true, name: true, company: true },
    }),
    prisma.project.findMany({
      where: { id: { in: projectIds }, organizationId: orgId },
      select: { id: true, name: true },
    }),
  ]);

  const cMap = new Map(contractors.map((c) => [c.id, c]));
  const pMap = new Map(projects.map((p) => [p.id, p]));

  return invoices.map((i) =>
    mapInvoice(i as any, {
      contractor: cMap.get(i.contractorId),
      project: pMap.get(i.projectId),
    })
  );
}

// ─── Access helpers ─────────────────────────────────────────────────
async function assertCanSeeInvoice(
  caller: Caller,
  invoice: { projectId: string; contractorId: string }
) {
  if (caller.role === "SUPER_ADMIN" || caller.role === "ORG_ADMIN") return;

  if (caller.role === "PROJECT_MANAGER") {
    const p = await prisma.project.findFirst({
      where: {
        id: invoice.projectId,
        organizationId: caller.organizationId,
        managerId: caller.userId,
      },
      select: { id: true },
    });
    if (!p) throw new Error("FORBIDDEN");
    return;
  }

  if (caller.role === "SITE_ENGINEER") {
    const m = await prisma.projectMember.findFirst({
      where: {
        projectId: invoice.projectId,
        userId: caller.userId,
        organizationId: caller.organizationId,
      },
      select: { id: true },
    });
    if (!m) throw new Error("FORBIDDEN");
    return;
  }

  if (caller.role === "CONTRACTOR") {
    const profile = await prisma.contractor.findFirst({
      where: { userId: caller.userId, organizationId: caller.organizationId },
      select: { id: true },
    });
    if (!profile || profile.id !== invoice.contractorId)
      throw new Error("FORBIDDEN");
    return;
  }

  throw new Error("FORBIDDEN");
}

async function assertCanManage(caller: Caller) {
  if (
    caller.role === "SUPER_ADMIN" ||
    caller.role === "ORG_ADMIN" ||
    caller.role === "PROJECT_MANAGER"
  )
    return;
  throw new Error("FORBIDDEN");
}

async function assertCanSubmit(caller: Caller, projectId: string) {
  if (
    caller.role === "SUPER_ADMIN" ||
    caller.role === "ORG_ADMIN" ||
    caller.role === "PROJECT_MANAGER"
  ) {
    const p = await prisma.project.findFirst({
      where: { id: projectId, organizationId: caller.organizationId },
      select: { id: true },
    });
    if (!p) throw new Error("PROJECT_NOT_FOUND");
    return;
  }
  if (caller.role === "CONTRACTOR") {
    const profile = await prisma.contractor.findFirst({
      where: { userId: caller.userId, organizationId: caller.organizationId },
      select: { id: true },
    });
    if (!profile) throw new Error("CONTRACTOR_PROFILE_NOT_FOUND");
    const a = await prisma.contractorAssignment.findFirst({
      where: {
        contractorId: profile.id,
        projectId,
        organizationId: caller.organizationId,
      },
      select: { id: true },
    });
    if (!a) throw new Error("FORBIDDEN");
    return;
  }
  throw new Error("FORBIDDEN");
}

// ─── Notify approvers on submit ─────────────────────────────────────
async function notifyApprovers(
  caller: Caller,
  invoice: { id: string; projectId: string; amount: number }
) {
  const [pm, admins] = await Promise.all([
    prisma.project.findFirst({
      where: { id: invoice.projectId },
      select: { managerId: true },
    }),
    prisma.user.findMany({
      where: {
        organizationId: caller.organizationId,
        role: { in: ["ORG_ADMIN", "SUPER_ADMIN"] },
        status: "active",
      },
      select: { id: true },
    }),
  ]);

  const recipientIds = new Set<string>();
  if (pm?.managerId) recipientIds.add(pm.managerId);
  admins.forEach((u) => recipientIds.add(u.id));
  recipientIds.delete(caller.userId);

  if (recipientIds.size === 0) return;

  await prisma.notification.createMany({
    data: Array.from(recipientIds).map((userId) => ({
      organizationId: caller.organizationId,
      userId,
      type: NotificationType.INVOICE_SUBMITTED,
      title: `New invoice of ₹${invoice.amount.toLocaleString("en-IN")} submitted`,
      resourceType: "invoice",
      resourceId: invoice.id,
    })),
  });

  const io = getIO();
  const payload = { invoiceId: invoice.id, projectId: invoice.projectId };
  recipientIds.forEach((uid) => {
    io.to(rooms.user(uid)).emit(SOCKET_EVENTS.NOTIFICATION_NEW, {
      type: "INVOICE_SUBMITTED",
      ...payload,
    });
  });
  io.to(rooms.org(caller.organizationId)).emit(
    SOCKET_EVENTS.INVOICE_CREATED,
    payload
  );
}

// ─── Notify on status change (approve/reject/paid) ──────────────────
async function notifyStatusChange(
  orgId: string,
  invoice: {
    id: string;
    contractorId: string;
    projectId: string;
    amount: number;
  },
  newStatus: "approved" | "rejected" | "paid"
) {
  const notificationType =
    newStatus === "rejected"
      ? NotificationType.INVOICE_REJECTED
      : NotificationType.INVOICE_APPROVED; // "paid" reuses APPROVED

  const verb =
    newStatus === "approved"
      ? "approved"
      : newStatus === "rejected"
      ? "rejected"
      : "marked paid";

  const title = `Invoice of ₹${invoice.amount.toLocaleString("en-IN")} was ${verb}`;

  const contractor = await prisma.contractor.findFirst({
    where: { id: invoice.contractorId, organizationId: orgId },
    select: { userId: true },
  });
  const contractorUserId = contractor?.userId;

  const [pm, admins] = await Promise.all([
    prisma.project.findFirst({
      where: { id: invoice.projectId },
      select: { managerId: true },
    }),
    prisma.user.findMany({
      where: {
        organizationId: orgId,
        role: { in: ["ORG_ADMIN", "SUPER_ADMIN"] },
        status: "active",
      },
      select: { id: true },
    }),
  ]);

  const recipientIds = new Set<string>();
  if (contractorUserId) recipientIds.add(contractorUserId);
  if (pm?.managerId) recipientIds.add(pm.managerId);
  admins.forEach((u) => recipientIds.add(u.id));

  if (recipientIds.size > 0) {
    await prisma.notification.createMany({
      data: Array.from(recipientIds).map((userId) => ({
        organizationId: orgId,
        userId,
        type: notificationType,
        title,
        resourceType: "invoice",
        resourceId: invoice.id,
      })),
    });
  }

  const io = getIO();
  const payload = {
    invoiceId: invoice.id,
    projectId: invoice.projectId,
    status: newStatus,
  };

  if (contractorUserId) {
    io.to(rooms.user(contractorUserId)).emit(
      SOCKET_EVENTS.NOTIFICATION_NEW,
      payload
    );
  }
  io.to(rooms.org(orgId)).emit(SOCKET_EVENTS.INVOICE_UPDATED, payload);
  io.to(rooms.project(invoice.projectId)).emit(
    SOCKET_EVENTS.INVOICE_UPDATED,
    payload
  );
}

// ─── LIST ───────────────────────────────────────────────────────────
export async function listInvoices(opts: {
  caller: Caller;
  status?: string;
  projectId?: string;
  search?: string;
}) {
  const { caller, status, projectId, search } = opts;

  const where: any = { organizationId: caller.organizationId };
  if (status && ALLOWED_STATUSES.includes(status as InvoiceStatus)) {
    where.status = status;
  }
  if (projectId) where.projectId = projectId;

  if (caller.role === "CONTRACTOR") {
    const profile = await prisma.contractor.findFirst({
      where: { userId: caller.userId, organizationId: caller.organizationId },
      select: { id: true },
    });
    if (!profile) return [];
    where.contractorId = profile.id;
  } else if (caller.role === "SITE_ENGINEER") {
    const memberships = await prisma.projectMember.findMany({
      where: { userId: caller.userId, organizationId: caller.organizationId },
      select: { projectId: true },
    });
    where.projectId = { in: memberships.map((m) => m.projectId) };
  } else if (caller.role === "PROJECT_MANAGER") {
    const managed = await prisma.project.findMany({
      where: {
        managerId: caller.userId,
        organizationId: caller.organizationId,
      },
      select: { id: true },
    });
    where.projectId = { in: managed.map((p) => p.id) };
  }

  const invoices = await prisma.invoice.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 500,
  });

  let filtered = invoices;
  if (search) {
    const q = search.trim().toLowerCase();
    filtered = invoices.filter(
      (i) =>
        i.id.toLowerCase().includes(q) || i.status.toLowerCase().includes(q)
    );
  }

  return enrich(caller.organizationId, filtered);
}

// ─── GET one ────────────────────────────────────────────────────────
export async function getInvoice(opts: { caller: Caller; invoiceId: string }) {
  const { caller, invoiceId } = opts;
  const inv = await prisma.invoice.findFirst({
    where: { id: invoiceId, organizationId: caller.organizationId },
  });
  if (!inv) throw new Error("INVOICE_NOT_FOUND");
  await assertCanSeeInvoice(caller, inv);
  const [mapped] = await enrich(caller.organizationId, [inv]);
  return mapped;
}

// ─── CREATE ─────────────────────────────────────────────────────────
export async function createInvoice(opts: {
  caller: Caller;
  data: {
    projectId: string;
    amount: number;
    documentId?: string | null;
    contractorId?: string;
  };
}) {
  const { caller, data } = opts;

  if (!data.projectId) throw new Error("PROJECT_REQUIRED");
  if (!Number.isFinite(data.amount) || data.amount <= 0)
    throw new Error("INVALID_AMOUNT");

  await assertCanSubmit(caller, data.projectId);

  let contractorId: string;
  if (caller.role === "CONTRACTOR") {
    const profile = await prisma.contractor.findFirst({
      where: { userId: caller.userId, organizationId: caller.organizationId },
      select: { id: true },
    });
    if (!profile) throw new Error("CONTRACTOR_PROFILE_NOT_FOUND");
    contractorId = profile.id;
  } else {
    if (!data.contractorId) throw new Error("CONTRACTOR_REQUIRED");
    const c = await prisma.contractor.findFirst({
      where: { id: data.contractorId, organizationId: caller.organizationId },
      select: { id: true },
    });
    if (!c) throw new Error("CONTRACTOR_NOT_FOUND");
    contractorId = c.id;
  }

  if (data.documentId) {
    const d = await prisma.document.findFirst({
      where: { id: data.documentId, organizationId: caller.organizationId },
      select: { id: true },
    });
    if (!d) throw new Error("DOCUMENT_NOT_FOUND");
  }

  const invoice = await prisma.invoice.create({
    data: {
      organizationId: caller.organizationId,
      contractorId,
      projectId: data.projectId,
      amount: data.amount,
      documentId: data.documentId ?? null,
      status: "pending",
    },
  });

  await safeActivityLog({
    organizationId: caller.organizationId,
    actorId: caller.userId,
    action: AuditAction.INVOICE_SUBMITTED,
    resourceType: "invoice",
    resourceId: invoice.id,
    metadata: { amount: invoice.amount, projectId: invoice.projectId },
  });

  await notifyApprovers(caller, invoice);

  const [mapped] = await enrich(caller.organizationId, [invoice]);
  return mapped;
}

// ─── UPDATE status (creates Expense on approval) ────────────────────
export async function updateInvoiceStatus(opts: {
  caller: Caller;
  invoiceId: string;
  status: InvoiceStatus;
}) {
  const { caller, invoiceId, status } = opts;

  if (!ALLOWED_STATUSES.includes(status)) throw new Error("INVALID_STATUS");
  await assertCanManage(caller);

  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, organizationId: caller.organizationId },
  });
  if (!invoice) throw new Error("INVOICE_NOT_FOUND");

  if (caller.role === "PROJECT_MANAGER") {
    const p = await prisma.project.findFirst({
      where: {
        id: invoice.projectId,
        organizationId: caller.organizationId,
        managerId: caller.userId,
      },
      select: { id: true },
    });
    if (!p) throw new Error("FORBIDDEN");
  }

  if (invoice.status === status) {
    const [mapped] = await enrich(caller.organizationId, [invoice]);
    return { invoice: mapped, changed: false };
  }

  const oldStatus = invoice.status;

  const updated = await prisma.invoice.update({
    where: { id: invoice.id },
    data: { status },
  });

  // Audit — "paid" reuses INVOICE_APPROVED (no new enum needed)
  const auditAction =
    status === "rejected"
      ? AuditAction.INVOICE_REJECTED
      : AuditAction.INVOICE_APPROVED;

  await safeActivityLog({
    organizationId: caller.organizationId,
    actorId: caller.userId,
    action: auditAction,
    resourceType: "invoice",
    resourceId: invoice.id,
    metadata: { from: oldStatus, to: status, amount: invoice.amount },
  });

  // ─── Create linked expense when transitioning *into* approved ────
  if (status === "approved" && oldStatus !== "approved") {
    await createExpenseForApprovedInvoice({
      organizationId: caller.organizationId,
      invoiceId: invoice.id,
      projectId: invoice.projectId,
      amount: invoice.amount,
      actorId: caller.userId,
    });
  }

  // Notify contractor + approvers
  if (status === "approved" || status === "rejected" || status === "paid") {
    await notifyStatusChange(
      caller.organizationId,
      updated,
      status === "paid" ? "paid" : (status as "approved" | "rejected")
    );
  }

  const [mapped] = await enrich(caller.organizationId, [updated]);
  return { invoice: mapped, changed: true };
}

// ─── UPDATE fields ──────────────────────────────────────────────────
export async function updateInvoice(opts: {
  caller: Caller;
  invoiceId: string;
  data: { amount?: number; documentId?: string | null };
}) {
  const { caller, invoiceId, data } = opts;
  await assertCanManage(caller);

  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, organizationId: caller.organizationId },
  });
  if (!invoice) throw new Error("INVOICE_NOT_FOUND");

  if (caller.role === "PROJECT_MANAGER") {
    const p = await prisma.project.findFirst({
      where: {
        id: invoice.projectId,
        organizationId: caller.organizationId,
        managerId: caller.userId,
      },
      select: { id: true },
    });
    if (!p) throw new Error("FORBIDDEN");
  }

  const patch: any = {};
  if (data.amount !== undefined) {
    if (!Number.isFinite(data.amount) || data.amount <= 0)
      throw new Error("INVALID_AMOUNT");
    patch.amount = data.amount;
  }
  if (data.documentId !== undefined) {
    if (data.documentId) {
      const d = await prisma.document.findFirst({
        where: { id: data.documentId, organizationId: caller.organizationId },
        select: { id: true },
      });
      if (!d) throw new Error("DOCUMENT_NOT_FOUND");
    }
    patch.documentId = data.documentId;
  }

  const updated = await prisma.invoice.update({
    where: { id: invoice.id },
    data: patch,
  });

  await safeActivityLog({
    organizationId: caller.organizationId,
    actorId: caller.userId,
    action: AuditAction.INVOICE_SUBMITTED,
    resourceType: "invoice",
    resourceId: invoice.id,
    metadata: { changed: Object.keys(patch) },
  });

  // If the invoice was already approved and the amount changed, keep the
  // linked expense in sync.
  if (invoice.status === "approved" && patch.amount !== undefined) {
    try {
      const expense = await prisma.expense.findFirst({
        where: {
          organizationId: caller.organizationId,
          sourceType: "invoice",
          sourceId: invoice.id,
        },
        select: { id: true },
      });
      if (expense) {
        await prisma.expense.update({
          where: { id: expense.id },
          data: { amount: patch.amount },
        });
        await safeActivityLog({
          organizationId: caller.organizationId,
          actorId: caller.userId,
          action: AuditAction.EXPENSE_APPROVED,
          resourceType: "expense",
          resourceId: expense.id,
          metadata: {
            reason: "invoice_amount_updated",
            invoiceId: invoice.id,
            newAmount: patch.amount,
          },
        });
      }
    } catch (err) {
      console.error(
        "[invoice.service] failed to sync expense on amount update",
        err
      );
    }
  }

  const [mapped] = await enrich(caller.organizationId, [updated]);
  return mapped;
}

// ─── DELETE ─────────────────────────────────────────────────────────
export async function deleteInvoice(opts: { caller: Caller; invoiceId: string }) {
  const { caller, invoiceId } = opts;
  await assertCanManage(caller);

  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, organizationId: caller.organizationId },
  });
  if (!invoice) throw new Error("INVOICE_NOT_FOUND");

  if (caller.role === "PROJECT_MANAGER") {
    const p = await prisma.project.findFirst({
      where: {
        id: invoice.projectId,
        organizationId: caller.organizationId,
        managerId: caller.userId,
      },
      select: { id: true },
    });
    if (!p) throw new Error("FORBIDDEN");
  }

  // Remove linked expense (if any) so we don't leave orphaned costs
  try {
    await prisma.expense.deleteMany({
      where: {
        organizationId: caller.organizationId,
        sourceType: "invoice",
        sourceId: invoice.id,
      },
    });
  } catch (err) {
    console.error(
      "[invoice.service] failed to delete linked expense",
      err
    );
  }

  await prisma.invoice.delete({ where: { id: invoice.id } });
  return { ok: true };
}

// ─── Contractors list for invoice form ──────────────────────────────
export async function listContractorsForInvoice(opts: {
  caller: Caller;
  projectId?: string;
}) {
  const { caller, projectId } = opts;
  await assertCanManage(caller);

  if (projectId) {
    const assignments = await prisma.contractorAssignment.findMany({
      where: { projectId, organizationId: caller.organizationId },
      select: { contractorId: true },
    });
    const ids = Array.from(new Set(assignments.map((a) => a.contractorId)));
    if (ids.length === 0) return [];
    return prisma.contractor.findMany({
      where: {
        id: { in: ids },
        organizationId: caller.organizationId,
        status: "active",
      },
      select: { id: true, name: true, company: true, contact: true },
    });
  }

  return prisma.contractor.findMany({
    where: { organizationId: caller.organizationId, status: "active" },
    select: { id: true, name: true, company: true, contact: true },
    take: 200,
  });
}