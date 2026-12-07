import { prisma, Prisma } from '../lib/prisma';
import { hashPassword } from './auth.service';
import { canCreateRole } from './user.service';
import { Role } from '../constants/role';
import { AuditAction } from '../constants/audit-actions';
import { logActivity } from '../utils/activity-logger';
import { getIO, rooms } from '../config/socket';
import { SOCKET_EVENTS } from '../constants/events';

type Caller = { userId: string; organizationId: string; role: Role };

// ─── Role rules ──────────────────────────────────────────────────────
const CAN_MANAGE: Role[] = [Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER];
const CAN_VIEW_ALL: Role[] = [
  Role.SUPER_ADMIN,
  Role.ORG_ADMIN,
  Role.PROJECT_MANAGER,
  Role.SITE_ENGINEER,
];

function canManage(role: Role) {
  return CAN_MANAGE.includes(role);
}

/** Resolve the Contractor row for a CONTRACTOR caller, or null. */
async function findOwnContractor(caller: Caller) {
  const byUserId = await prisma.contractor.findFirst({
    where: { userId: caller.userId, organizationId: caller.organizationId },
  });
  if (byUserId) return byUserId;

  const me = await prisma.user.findUnique({
    where: { id: caller.userId },
    select: { name: true },
  });
  if (!me) return null;
  return prisma.contractor.findFirst({
    where: {
      organizationId: caller.organizationId,
      userId: null,
      name: me.name,
    },
  });
}

// ─── List ────────────────────────────────────────────────────────────
export interface ListContractorsInput {
  caller: Caller;
  search?: string;
  status?: 'active' | 'inactive' | 'all';
  page?: number;
  limit?: number;
  sortBy?: 'name' | 'company' | 'createdAt';
  sortOrder?: 'asc' | 'desc';
}

export async function listContractors(input: ListContractorsInput) {
  const page = Math.max(1, input.page ?? 1);
  const limit = Math.min(100, Math.max(1, input.limit ?? 20));
  const skip = (page - 1) * limit;

  const empty = {
    data: [] as any[],
    pagination: { page, limit, total: 0, totalPages: 0, hasNext: false, hasPrev: false },
    meta: { canManage: false, isContractor: input.caller.role === Role.CONTRACTOR },
  };

  const where: Prisma.ContractorWhereInput = {
    organizationId: input.caller.organizationId,
  };

  if (input.caller.role === Role.CONTRACTOR) {
    const own = await findOwnContractor(input.caller);
    if (!own) return empty;
    where.id = own.id;
  } else if (!CAN_VIEW_ALL.includes(input.caller.role)) {
    return empty;
  }

  if (input.status && input.status !== 'all') {
    where.status = input.status;
  }

  if (input.search?.trim()) {
    const q = input.search.trim();
    where.OR = [
      { name: { contains: q, mode: 'insensitive' } },
      { company: { contains: q, mode: 'insensitive' } },
      { contact: { contains: q, mode: 'insensitive' } },
    ];
  }

  const orderBy: Prisma.ContractorOrderByWithRelationInput = {
    [input.sortBy ?? 'createdAt']: input.sortOrder ?? 'desc',
  };

  const [total, rows] = await Promise.all([
    prisma.contractor.count({ where }),
    prisma.contractor.findMany({
      where,
      orderBy,
      skip,
      take: limit,
      include: {
        _count: { select: { assignments: true, invoices: true } },
      },
    }),
  ]);

  const ids = rows.map((r) => r.id);

  const [activeAssignments, pendingInvoices] = ids.length
    ? await Promise.all([
        prisma.contractorAssignment.groupBy({
          by: ['contractorId'],
          where: { contractorId: { in: ids } },
          _count: { _all: true },
        }),
        prisma.invoice.groupBy({
          by: ['contractorId'],
          where: { contractorId: { in: ids }, status: 'pending' },
          _count: { _all: true },
        }),
      ])
    : [[], []];

  const activeByContractor = new Map(
    activeAssignments.map((a) => [a.contractorId, a._count._all])
  );
  const pendingByContractor = new Map(
    pendingInvoices.map((i) => [i.contractorId, i._count._all])
  );

  return {
    data: rows.map((c) => ({
      id: c.id,
      userId: c.userId,
      name: c.name,
      company: c.company,
      contact: c.contact,
      status: c.status,
      createdAt: c.createdAt,
      activeProjects: activeByContractor.get(c.id) ?? 0,
      pendingInvoices: pendingByContractor.get(c.id) ?? 0,
      totalAssignments: c._count.assignments,
      totalInvoices: c._count.invoices,
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNext: page * limit < total,
      hasPrev: page > 1,
    },
    meta: {
      canManage: canManage(input.caller.role),
      isContractor: input.caller.role === Role.CONTRACTOR,
    },
  };
}

// ─── Get one ─────────────────────────────────────────────────────────
export async function getContractor(input: { caller: Caller; contractorId: string }) {
  const where: Prisma.ContractorWhereInput = {
    id: input.contractorId,
    organizationId: input.caller.organizationId,
  };

  if (input.caller.role === Role.CONTRACTOR) {
    const own = await findOwnContractor(input.caller);
    if (!own || own.id !== input.contractorId) throw new Error('FORBIDDEN');
  } else if (!CAN_VIEW_ALL.includes(input.caller.role)) {
    throw new Error('FORBIDDEN');
  }

  const contractor = await prisma.contractor.findFirst({
    where,
    include: {
      assignments: {
        include: { project: { select: { id: true, name: true } } },
      },
      invoices: {
        orderBy: { createdAt: 'desc' },
        take: 20,
      },
    },
  });
  if (!contractor) throw new Error('CONTRACTOR_NOT_FOUND');

  return {
    id: contractor.id,
    userId: contractor.userId,
    name: contractor.name,
    company: contractor.company,
    contact: contractor.contact,
    status: contractor.status,
    createdAt: contractor.createdAt,
    assignments: contractor.assignments.map((a) => ({
      id: a.id,
      projectId: a.projectId,
      projectName: a.project.name,
      agreedCost: a.agreedCost,
      progress: a.progress,
    })),
    invoices: contractor.invoices.map((i) => ({
      id: i.id,
      amount: i.amount,
      status: i.status,
      createdAt: i.createdAt,
    })),
  };
}

// ─── Create ──────────────────────────────────────────────────────────
export interface CreateContractorInput {
  caller: Caller;
  data: {
    name: string;
    company?: string;
    contact?: string;
    status?: 'active' | 'inactive';
    login?: { email: string; password: string };
    userId?: string;
  };
}

export async function createContractor(input: CreateContractorInput) {
  if (!canManage(input.caller.role)) throw new Error('FORBIDDEN');
  if (!input.data.name?.trim()) throw new Error('NAME_REQUIRED');

  const { login, userId } = input.data;
  if (login && userId) throw new Error('PROVIDE_LOGIN_OR_USERID');

  if (userId) {
    const u = await prisma.user.findFirst({
      where: {
        id: userId,
        organizationId: input.caller.organizationId,
        role: Role.CONTRACTOR,
      },
      select: { id: true },
    });
    if (!u) throw new Error('INVALID_CONTRACTOR_USER');

    const linked = await prisma.contractor.findFirst({
      where: { userId, organizationId: input.caller.organizationId },
      select: { id: true },
    });
    if (linked) throw new Error('USER_ALREADY_LINKED');
  }

  if (login) {
    if (!login.email?.trim()) throw new Error('EMAIL_REQUIRED');
    if (!login.password || login.password.length < 8) {
      throw new Error('PASSWORD_TOO_SHORT');
    }
    if (!canCreateRole(input.caller.role, Role.CONTRACTOR)) {
      throw new Error('FORBIDDEN_ROLE');
    }

    const email = login.email.toLowerCase().trim();
    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) throw new Error('EMAIL_IN_USE');
  }

  const passwordHash = login ? await hashPassword(login.password) : null;

  const created = await prisma.$transaction(async (tx) => {
    let linkedUserId: string | null = userId ?? null;

    if (login && passwordHash) {
      const user = await tx.user.create({
        data: {
          organizationId: input.caller.organizationId,
          name: input.data.name.trim(),
          email: login.email.toLowerCase().trim(),
          passwordHash,
          role: Role.CONTRACTOR,
          status: input.data.status ?? 'active',
        },
        select: { id: true },
      });
      linkedUserId = user.id;
    }

    const contractor = await tx.contractor.create({
      data: {
        organizationId: input.caller.organizationId,
        userId: linkedUserId,
        name: input.data.name.trim(),
        company: input.data.company?.trim() || null,
        contact: input.data.contact?.trim() || null,
        status: input.data.status ?? 'active',
      },
    });

    return { contractor, linkedUserId };
  });

  // NOTIFICATION: Welcome the new contractor if a login was created
  if (created.linkedUserId && login) {
    const notification = await prisma.notification.create({
      data: {
        organizationId: input.caller.organizationId,
        userId: created.linkedUserId,
        type: 'PROJECT_MEMBER_ADDED', // Or 'CONTRACTOR_ASSIGNED' if you add it to your enum
        title: 'Welcome to the platform! Your contractor profile has been created.',
        resourceType: 'Contractor',
        resourceId: created.contractor.id,
      },
    });

    getIO().to(rooms.user(created.linkedUserId)).emit(
      SOCKET_EVENTS.NOTIFICATION_NEW,
      { notification }
    );
  }

  await logActivity({
    organizationId: input.caller.organizationId,
    actorId: input.caller.userId,
    action: AuditAction.CONTRACTOR_ASSIGNED,
    resourceType: 'Contractor',
    resourceId: created.contractor.id,
    metadata: {
      name: created.contractor.name,
      company: created.contractor.company,
      createdLogin: Boolean(login),
    },
  });

  return created.contractor;
}

// ─── Update ──────────────────────────────────────────────────────────
export interface UpdateContractorInput {
  caller: Caller;
  contractorId: string;
  data: {
    name?: string;
    company?: string;
    contact?: string;
    status?: 'active' | 'inactive';
    userId?: string | null;
  };
}

export async function updateContractor(input: UpdateContractorInput) {
  if (!canManage(input.caller.role)) throw new Error('FORBIDDEN');

  const existing = await prisma.contractor.findFirst({
    where: { id: input.contractorId, organizationId: input.caller.organizationId },
  });
  if (!existing) throw new Error('CONTRACTOR_NOT_FOUND');

  if (input.data.userId) {
    const u = await prisma.user.findFirst({
      where: {
        id: input.data.userId,
        organizationId: input.caller.organizationId,
        role: Role.CONTRACTOR,
      },
      select: { id: true },
    });
    if (!u) throw new Error('INVALID_CONTRACTOR_USER');

    const alreadyLinked = await prisma.contractor.findFirst({
      where: {
        userId: input.data.userId,
        organizationId: input.caller.organizationId,
        id: { not: input.contractorId },
      },
      select: { id: true },
    });
    if (alreadyLinked) throw new Error('USER_ALREADY_LINKED');
  }

  const updated = await prisma.$transaction(async (tx) => {
    const c = await tx.contractor.update({
      where: { id: input.contractorId },
      data: {
        ...(input.data.name !== undefined ? { name: input.data.name.trim() } : {}),
        ...(input.data.company !== undefined
          ? { company: input.data.company?.trim() || null }
          : {}),
        ...(input.data.contact !== undefined
          ? { contact: input.data.contact?.trim() || null }
          : {}),
        ...(input.data.status !== undefined ? { status: input.data.status } : {}),
        ...(input.data.userId !== undefined ? { userId: input.data.userId } : {}),
      },
    });

    if (input.data.status !== undefined && c.userId) {
      await tx.user.update({
        where: { id: c.userId },
        data: { status: input.data.status },
      });
    }

    return c;
  });

  // NOTIFICATION: Alert the user if their status changed
  if (input.data.status && updated.userId && existing.status !== updated.status) {
    const notification = await prisma.notification.create({
      data: {
        organizationId: input.caller.organizationId,
        userId: updated.userId,
        type: 'PROJECT_MEMBER_ADDED', 
        title: `Your contractor account status has been changed to ${updated.status}.`,
        resourceType: 'Contractor',
        resourceId: updated.id,
      },
    });

    getIO().to(rooms.user(updated.userId)).emit(
      SOCKET_EVENTS.NOTIFICATION_NEW,
      { notification }
    );
  }

  await logActivity({
    organizationId: input.caller.organizationId,
    actorId: input.caller.userId,
    action: AuditAction.CONTRACTOR_ASSIGNED,
    resourceType: 'Contractor',
    resourceId: updated.id,
    metadata: { name: updated.name, status: updated.status },
  });

  return updated;
}