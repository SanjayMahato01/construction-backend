// services/activity.service.ts
import { Prisma } from "../lib/prisma";
import { AuditAction } from "../constants/audit-actions";

// Group → list of typed AuditAction values
export const ACTION_GROUPS: Record<string, AuditAction[]> = {
  project: [
    AuditAction.PROJECT_CREATED,
    AuditAction.PROJECT_UPDATED,
    AuditAction.PROJECT_STATUS_CHANGED,
    AuditAction.PROJECT_DELETED,
  ],
  task: [
    AuditAction.TASK_CREATED,
    AuditAction.TASK_UPDATED,
    AuditAction.TASK_STATUS_CHANGED,
    AuditAction.TASK_ASSIGNED,
    AuditAction.TASK_DELETED,
  ],
  inventory: [
    AuditAction.MATERIAL_REQUEST_CREATED,
    AuditAction.MATERIAL_REQUEST_APPROVED,
    AuditAction.MATERIAL_REQUEST_REJECTED,
    AuditAction.ALLOCATION_CREATED,
    AuditAction.INVENTORY_UPDATED,
  ],
  approval: [
    AuditAction.APPROVAL_SUBMITTED,
    AuditAction.APPROVAL_APPROVED,
    AuditAction.APPROVAL_REJECTED,
  ],
  invoice: [
    AuditAction.INVOICE_SUBMITTED,
    AuditAction.INVOICE_APPROVED,
    AuditAction.INVOICE_REJECTED,
    AuditAction.INVOICE_PAID,
  ],
  expense: [
    AuditAction.EXPENSE_CREATED,
    AuditAction.EXPENSE_APPROVED,
  ],
  member: [
    AuditAction.MEMBER_ADDED,
    AuditAction.MEMBER_REMOVED,
  ],
  contractor: [
    AuditAction.CONTRACTOR_ASSIGNED,
    AuditAction.CONTRACTOR_REMOVED,
  ],
  document: [
    AuditAction.DOCUMENT_UPLOADED,
    AuditAction.DOCUMENT_DELETED,
  ],
  user: [
    AuditAction.USER_LOGIN,
    AuditAction.USER_LOGOUT,
    AuditAction.USER_CREATED,
    AuditAction.USER_ROLE_CHANGED,
    AuditAction.USER_IMPERSONATED,
    AuditAction.USER_IMPERSONATION_STOPPED,
  ],
  system: [
    AuditAction.ORGANIZATION_DELETED,
  ],
};

// Reverse lookup: AuditAction → group name (used by the controller badge)
export const ACTION_TO_GROUP: Record<AuditAction, string> = (() => {
  const map = {} as Record<AuditAction, string>;
  for (const [group, actions] of Object.entries(ACTION_GROUPS)) {
    for (const action of actions) map[action] = group;
  }
  return map;
})();

// Matches your JWT payload (id lives on `sub`)
export type AuthUser = {
  sub: string;
  role: string;
  organizationId: string | null;
};

export function buildActivityWhere(
  user: AuthUser,
  filters: { q?: string; group?: string; actorId?: string }
): Prisma.ActivityLogWhereInput {
  const where: Prisma.ActivityLogWhereInput = {};

  // ── Org scoping (server-side, non-bypassable) ──────────────
  if (user.role !== "SUPER_ADMIN") {
    where.organizationId = user.organizationId!;
  }

  // ── Search: actor name OR resourceType OR resourceId ───────
  // `action` is a Prisma ENUM → it does NOT support `contains`.
  // Use the `group` filter (exact match) for action-based filtering.
  if (filters.q?.trim()) {
    const term = filters.q.trim();
    where.OR = [
      { resourceType: { contains: term } },
      { resourceId: { contains: term } },
      { actor: { is: { name: { contains: term } } } },
    ];
  }

  // ── Category / group filter (exact enum `in`) ───────────────
  if (filters.group && filters.group !== "all") {
    const actions = ACTION_GROUPS[filters.group];
    if (actions) where.action = { in: actions };
  }

  // ── Actor filter ────────────────────────────────────────────
  if (filters.actorId && filters.actorId !== "all") {
    where.actorId = filters.actorId;
  }

  return where;
}