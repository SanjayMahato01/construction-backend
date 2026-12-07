// src/services/expense.service.ts
import { prisma } from "../lib/prisma";
import type { Role } from "../constants/role";
import { AuditAction } from "../constants/audit-actions";

type Caller = {
  userId: string;
  organizationId: string;
  role: Role;
};

const ALLOWED_CATEGORIES = [
  "material",
  "contractor",
  "equipment",
  "labor",
  "transport",
  "permit",
  "misc",
  "invoice",
] as const;
type ExpenseCategory = (typeof ALLOWED_CATEGORIES)[number];

// ─── Safe activity log ──────────────────────────────────────────────
async function safeActivityLog(data: {
  organizationId: string;
  actorId: string;
  action: AuditAction;
  resourceType: string;
  resourceId: string;
  metadata?: any;
}) {
  if (!data.actorId) {
    console.warn("[expense.service] skipping activityLog — missing actorId");
    return;
  }
  try {
    await prisma.activityLog.create({ data });
  } catch (err) {
    console.error("[expense.service] activityLog failed", err);
  }
}

// ─── Shape mapper ───────────────────────────────────────────────────
function mapExpense(
  e: {
    id: string;
    organizationId: string;
    projectId: string;
    category: string;
    amount: number;
    sourceType: string | null;
    sourceId: string | null;
    createdBy: string;
    date: Date;
    createdAt: Date;
  },
  ctx: {
    creator?: { id: string; name: string };
    project?: { id: string; name: string };
  } = {}
) {
  return {
    id: e.id,
    organizationId: e.organizationId,
    projectId: e.projectId,
    projectName: ctx.project?.name ?? "Unknown",
    category: e.category as ExpenseCategory,
    amount: e.amount,
    sourceType: e.sourceType,
    sourceId: e.sourceId,
    createdBy: e.createdBy,
    createdByName: ctx.creator?.name ?? "Unknown",
    date: e.date.toISOString().slice(0, 10),
    createdAt: e.createdAt.toISOString(),
  };
}

async function enrich(
  orgId: string,
  expenses: {
    createdBy: string;
    projectId: string;
    [k: string]: any;
  }[]
) {
  const userIds = Array.from(new Set(expenses.map((e) => e.createdBy)));
  const projectIds = Array.from(new Set(expenses.map((e) => e.projectId)));

  const [users, projects] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: userIds }, organizationId: orgId },
      select: { id: true, name: true },
    }),
    prisma.project.findMany({
      where: { id: { in: projectIds }, organizationId: orgId },
      select: { id: true, name: true },
    }),
  ]);

  const uMap = new Map(users.map((u) => [u.id, u]));
  const pMap = new Map(projects.map((p) => [p.id, p]));

  return expenses.map((e) =>
    mapExpense(e as any, {
      creator: uMap.get(e.createdBy),
      project: pMap.get(e.projectId),
    })
  );
}

// ─── Access helpers ─────────────────────────────────────────────────
async function assertCanManage(caller: Caller) {
  if (
    caller.role === "SUPER_ADMIN" ||
    caller.role === "ORG_ADMIN" ||
    caller.role === "PROJECT_MANAGER"
  )
    return;
  throw new Error("FORBIDDEN");
}

async function assertProjectManagerCanAccess(
  caller: Caller,
  projectId: string
) {
  if (caller.role === "SUPER_ADMIN" || caller.role === "ORG_ADMIN") return;
  if (caller.role === "PROJECT_MANAGER") {
    const p = await prisma.project.findFirst({
      where: {
        id: projectId,
        organizationId: caller.organizationId,
        managerId: caller.userId,
      },
      select: { id: true },
    });
    if (!p) throw new Error("FORBIDDEN");
    return;
  }
  throw new Error("FORBIDDEN");
}

// ─── LIST ───────────────────────────────────────────────────────────
export async function listExpenses(opts: {
  caller: Caller;
  projectId?: string;
  category?: string;
  search?: string;
}) {
  const { caller, projectId, category, search } = opts;
  await assertCanManage(caller);

  const where: any = { organizationId: caller.organizationId };
  if (projectId) where.projectId = projectId;
  if (category && ALLOWED_CATEGORIES.includes(category as ExpenseCategory)) {
    where.category = category;
  }

  // Scope PM to managed projects
  if (caller.role === "PROJECT_MANAGER") {
    const managed = await prisma.project.findMany({
      where: {
        managerId: caller.userId,
        organizationId: caller.organizationId,
      },
      select: { id: true },
    });
    where.projectId = {
      in: managed.map((p) => p.id),
    };
  }

  const expenses = await prisma.expense.findMany({
    where,
    orderBy: { date: "desc" },
    take: 1000,
  });

  let filtered = expenses;
  if (search) {
    const q = search.trim().toLowerCase();
    filtered = expenses.filter(
      (e) =>
        e.category.toLowerCase().includes(q) ||
        String(e.amount).includes(q) ||
        e.projectId.toLowerCase().includes(q)
    );
  }

  return enrich(caller.organizationId, filtered);
}

// ─── GET one ────────────────────────────────────────────────────────
export async function getExpense(opts: {
  caller: Caller;
  expenseId: string;
}) {
  const { caller, expenseId } = opts;
  await assertCanManage(caller);

  const expense = await prisma.expense.findFirst({
    where: { id: expenseId, organizationId: caller.organizationId },
  });
  if (!expense) throw new Error("EXPENSE_NOT_FOUND");

  await assertProjectManagerCanAccess(caller, expense.projectId);

  const [mapped] = await enrich(caller.organizationId, [expense]);
  return mapped;
}

// ─── CREATE ─────────────────────────────────────────────────────────
export async function createExpense(opts: {
  caller: Caller;
  data: {
    projectId: string;
    category: string;
    amount: number;
    note?: string;
    date?: string; // ISO date (YYYY-MM-DD)
    sourceType?: string | null;
    sourceId?: string | null;
  };
}) {
  const { caller, data } = opts;
  await assertCanManage(caller);

  if (!data.projectId) throw new Error("PROJECT_REQUIRED");
  if (!Number.isFinite(data.amount) || data.amount <= 0)
    throw new Error("INVALID_AMOUNT");
  if (!ALLOWED_CATEGORIES.includes(data.category as ExpenseCategory))
    throw new Error("INVALID_CATEGORY");

  // Verify project exists in this org
  const project = await prisma.project.findFirst({
    where: { id: data.projectId, organizationId: caller.organizationId },
    select: { id: true },
  });
  if (!project) throw new Error("PROJECT_NOT_FOUND");

  // PM must manage the project
  await assertProjectManagerCanAccess(caller, data.projectId);

  const expense = await prisma.expense.create({
    data: {
      organizationId: caller.organizationId,
      projectId: data.projectId,
      category: data.category,
      amount: data.amount,
      sourceType: data.sourceType ?? null,
      sourceId: data.sourceId ?? null,
      createdBy: caller.userId,
      date: data.date ? new Date(data.date) : new Date(),
    },
  });

  await safeActivityLog({
    organizationId: caller.organizationId,
    actorId: caller.userId,
    action: AuditAction.EXPENSE_CREATED,
    resourceType: "expense",
    resourceId: expense.id,
    metadata: {
      category: expense.category,
      amount: expense.amount,
      projectId: expense.projectId,
      sourceType: expense.sourceType,
      sourceId: expense.sourceId,
    },
  });

  const [mapped] = await enrich(caller.organizationId, [expense]);
  return mapped;
}

// ─── UPDATE ─────────────────────────────────────────────────────────
export async function updateExpense(opts: {
  caller: Caller;
  expenseId: string;
  data: {
    category?: string;
    amount?: number;
    note?: string;
    date?: string;
  };
}) {
  const { caller, expenseId, data } = opts;
  await assertCanManage(caller);

  const expense = await prisma.expense.findFirst({
    where: { id: expenseId, organizationId: caller.organizationId },
  });
  if (!expense) throw new Error("EXPENSE_NOT_FOUND");

  await assertProjectManagerCanAccess(caller, expense.projectId);

  const patch: any = {};
  if (data.category !== undefined) {
    if (!ALLOWED_CATEGORIES.includes(data.category as ExpenseCategory))
      throw new Error("INVALID_CATEGORY");
    patch.category = data.category;
  }
  if (data.amount !== undefined) {
    if (!Number.isFinite(data.amount) || data.amount <= 0)
      throw new Error("INVALID_AMOUNT");
    patch.amount = data.amount;
  }
  if (data.date !== undefined) {
    patch.date = new Date(data.date);
  }

  if (Object.keys(patch).length === 0) {
    const [mapped] = await enrich(caller.organizationId, [expense]);
    return mapped;
  }

  const updated = await prisma.expense.update({
    where: { id: expense.id },
    data: patch,
  });

  await safeActivityLog({
    organizationId: caller.organizationId,
    actorId: caller.userId,
    action: AuditAction.EXPENSE_APPROVED,
    resourceType: "expense",
    resourceId: expense.id,
    metadata: { changed: Object.keys(patch) },
  });

  const [mapped] = await enrich(caller.organizationId, [updated]);
  return mapped;
}

// ─── DELETE ─────────────────────────────────────────────────────────
export async function deleteExpense(opts: {
  caller: Caller;
  expenseId: string;
}) {
  const { caller, expenseId } = opts;
  await assertCanManage(caller);

  const expense = await prisma.expense.findFirst({
    where: { id: expenseId, organizationId: caller.organizationId },
  });
  if (!expense) throw new Error("EXPENSE_NOT_FOUND");

  await assertProjectManagerCanAccess(caller, expense.projectId);

  await prisma.expense.delete({ where: { id: expense.id } });
  return { ok: true };
}