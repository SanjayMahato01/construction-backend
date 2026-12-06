import { prisma, Prisma } from '../lib/prisma';
import { AuditAction } from '../constants/audit-actions';
import { logActivity } from '../utils/activity-logger';

// ─── Types ───────────────────────────────────────────────────────────
export interface ListOrganizationsInput {
  search?: string;
  page?: number;
  limit?: number;
  status?: 'active' | 'inactive';
  sortBy?: 'name' | 'createdAt' | 'updatedAt';
  sortOrder?: 'asc' | 'desc';
}

export interface CreateOrganizationInput {
  name: string;
  adminEmail?: string;
  adminName?: string;
  adminPassword?: string;
}

export interface UpdateOrganizationInput {
  name?: string;
}

// ─── List organizations (search + pagination) ────────────────────────
export async function listOrganizations(input: ListOrganizationsInput) {
  const page = Math.max(1, input.page ?? 1);
  const limit = Math.min(100, Math.max(1, input.limit ?? 20));
  const skip = (page - 1) * limit;

  const where: Prisma.OrganizationWhereInput = {};

  if (input.search?.trim()) {
    where.name = { contains: input.search.trim(), mode: 'insensitive' };
  }

  const orderBy: Prisma.OrganizationOrderByWithRelationInput = {
    [input.sortBy ?? 'createdAt']: input.sortOrder ?? 'desc',
  };

  const [total, organizations] = await Promise.all([
    prisma.organization.count({ where }),
    prisma.organization.findMany({
      where,
      orderBy,
      skip,
      take: limit,
      select: {
        id: true,
        name: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            users: true,
            projects: true,
          },
        },
      },
    }),
  ]);

  const data = organizations.map((org) => ({
    id: org.id,
    name: org.name,
    createdAt: org.createdAt,
    updatedAt: org.updatedAt,
    userCount: org._count.users,
    projectCount: org._count.projects,
  }));

  return {
    data,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNext: page * limit < total,
      hasPrev: page > 1,
    },
  };
}

// ─── Get single organization ─────────────────────────────────────────
export async function getOrganizationById(organizationId: string) {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      id: true,
      name: true,
      createdAt: true,
      updatedAt: true,
      _count: {
        select: {
          users: true,
          projects: true,
          contractors: true,
          inventoryItems: true,
        },
      },
    },
  });

  if (!org) throw new Error('ORGANIZATION_NOT_FOUND');

  return {
    id: org.id,
    name: org.name,
    createdAt: org.createdAt,
    updatedAt: org.updatedAt,
    counts: {
      users: org._count.users,
      projects: org._count.projects,
      contractors: org._count.contractors,
      inventoryItems: org._count.inventoryItems,
    },
  };
}

// ─── Create organization (optionally bootstrap an ORG_ADMIN) ─────────
export async function createOrganization(input: {
  data: CreateOrganizationInput;
  actorId: string;
}) {
  const name = input.data.name?.trim();
  if (!name) throw new Error('NAME_REQUIRED');

  const created = await prisma.$transaction(async (tx) => {
    const org = await tx.organization.create({
      data: { name },
    });

    // Optionally create the first ORG_ADMIN user in this org
    if (input.data.adminEmail && input.data.adminPassword) {
      // Lazy import to avoid circular dependency with auth service
      const bcrypt = await import('bcryptjs');
      const passwordHash = await bcrypt.hash(input.data.adminPassword, 12);

      await tx.user.create({
        data: {
          organizationId: org.id,
          name: input.data.adminName ?? 'Organization Admin',
          email: input.data.adminEmail,
          passwordHash,
          role: 'ORG_ADMIN',
          status: 'active',
        },
      });
    }

    return org;
  });

  await logActivity({
    organizationId: created.id,
    actorId: input.actorId,
    action: AuditAction.PROJECT_CREATED, // reuse existing enum; or add ORG_CREATED
    resourceType: 'Organization',
    resourceId: created.id,
    metadata: { name: created.name },
  });

  return {
    id: created.id,
    name: created.name,
    createdAt: created.createdAt,
    updatedAt: created.updatedAt,
  };
}

// ─── Update organization ─────────────────────────────────────────────
export async function updateOrganization(input: {
  organizationId: string;
  actorId: string;
  data: UpdateOrganizationInput;
}) {
  const { organizationId, actorId, data } = input;

  const existing = await prisma.organization.findUnique({
    where: { id: organizationId },
  });
  if (!existing) throw new Error('ORGANIZATION_NOT_FOUND');

  const updated = await prisma.organization.update({
    where: { id: organizationId },
    data: {
      ...(data.name !== undefined ? { name: data.name.trim() } : {}),
    },
  });

  await logActivity({
    organizationId,
    actorId,
    action: AuditAction.PROJECT_UPDATED, // reuse; or add ORG_UPDATED
    resourceType: 'Organization',
    resourceId: organizationId,
    metadata: { name: updated.name },
  });

  return {
    id: updated.id,
    name: updated.name,
    createdAt: updated.createdAt,
    updatedAt: updated.updatedAt,
  };
}

// ─── Delete (soft-guard) organization ────────────────────────────────
export async function deleteOrganization(input: {
  organizationId: string;
  actorId: string;
  actorOrganizationId: string;
}) {
  const { organizationId, actorId, actorOrganizationId } = input;

  if (!organizationId) throw new Error('ORGANIZATION_ID_REQUIRED');

  const existing = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true },
  });
  if (!existing) throw new Error('ORGANIZATION_NOT_FOUND');

  await logActivity({
    organizationId: actorOrganizationId,
    actorId,
    action: AuditAction.ORGANIZATION_DELETED,
    resourceType: 'Organization',
    resourceId: organizationId,
    metadata: { name: existing.name, deletedOrganizationId: organizationId },
  });

  const where = { organizationId };

  await prisma.$transaction(
    async (tx) => {
      // ── Phase 1: things that DON'T depend on parents can run in parallel
      //            (approvals, notifications, allocations, invoices, expenses,
      //             documents, contractorAssignments, inventory items)
      await Promise.all([
        tx.activityLog.deleteMany({ where }),
        tx.notification.deleteMany({ where }),
        tx.approval.deleteMany({ where }),
        tx.allocation.deleteMany({ where }),
        tx.invoice.deleteMany({ where }),
        tx.expense.deleteMany({ where }),
        tx.document.deleteMany({ where }),
        tx.contractorAssignment.deleteMany({ where }),
        tx.materialRequest.deleteMany({ where }),
        tx.comment.deleteMany({ where }),
      ]);

      // ── Phase 2: depends on Phase 1 being gone
      await Promise.all([
        tx.inventoryItem.deleteMany({ where }),
        tx.contractor.deleteMany({ where }),
        tx.task.deleteMany({ where }),
      ]);

      // ── Phase 3: hierarchy
      await Promise.all([
        tx.milestone.deleteMany({ where }),
        tx.phase.deleteMany({ where }),
        tx.projectMember.deleteMany({ where }),
      ]);

      // ── Phase 4: leaves
      await Promise.all([
        tx.project.deleteMany({ where }),
        tx.user.deleteMany({ where }),
      ]);

      // ── Phase 5: the org itself
      await tx.organization.delete({ where: { id: organizationId } });
    },
    {
      // 👇 Bump from default 5000ms → 30s (Mongo hard cap is 60s)
      timeout: 30_000,
      // Optional: bump the Prisma-side "wait for tx slot" limit too
      maxWait: 10_000,
    }
  );

  return { success: true };
}

export async function listOrganizationUsers(input: {
  organizationId: string;
  page?: number;
  limit?: number;
  search?: string;
}) {
  const page = Math.max(1, input.page ?? 1);
  const limit = Math.min(100, Math.max(1, input.limit ?? 20));
  const skip = (page - 1) * limit;

  const where: Prisma.UserWhereInput = {
    organizationId: input.organizationId,
    status: "active",
  };
  if (input.search?.trim()) {
    where.OR = [
      { name: { contains: input.search.trim(), mode: "insensitive" } },
      { email: { contains: input.search.trim(), mode: "insensitive" } },
    ];
  }

  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: [{ role: "asc" }, { createdAt: "desc" }],
      skip,
      take: limit,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        status: true,
      },
    }),
  ]);

  return {
    data: users,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNext: page * limit < total,
      hasPrev: page > 1,
    },
  };
}