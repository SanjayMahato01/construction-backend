import { prisma, Prisma } from '../lib/prisma';
import { hashPassword } from './auth.service';
import { Role } from '../constants/role';
import { AuditAction } from '../constants/audit-actions';
import { logActivity } from '../utils/activity-logger';

// ─── Creation policy ─────────────────────────────────────────────────
const CREATABLE_BY: Record<Role, Role[]> = {
  [Role.SUPER_ADMIN]: [
    Role.ORG_ADMIN,
    Role.PROJECT_MANAGER,
    Role.SITE_ENGINEER,
    Role.CONTRACTOR,
  ],
  [Role.ORG_ADMIN]: [
    Role.ORG_ADMIN,
    Role.PROJECT_MANAGER,
    Role.SITE_ENGINEER,
    Role.CONTRACTOR,
  ],
  [Role.PROJECT_MANAGER]: [Role.SITE_ENGINEER, Role.CONTRACTOR],
  [Role.SITE_ENGINEER]: [],   // blocked at the route level anyway
  [Role.CONTRACTOR]: [],
};
// Roles that a given caller is allowed to SEE in the list
const VISIBLE_ROLES_BY: Record<Role, Role[]> = {
  [Role.SUPER_ADMIN]: [
    Role.ORG_ADMIN,
    Role.PROJECT_MANAGER,
    Role.SITE_ENGINEER,
    Role.CONTRACTOR,
  ],
  [Role.ORG_ADMIN]: [
    Role.ORG_ADMIN,
    Role.PROJECT_MANAGER,
    Role.SITE_ENGINEER,
    Role.CONTRACTOR,
  ],
  [Role.PROJECT_MANAGER]: [
    Role.PROJECT_MANAGER,
    Role.SITE_ENGINEER,
    Role.CONTRACTOR,
  ],
  [Role.SITE_ENGINEER]: [Role.SITE_ENGINEER, Role.CONTRACTOR],
  [Role.CONTRACTOR]: [Role.CONTRACTOR],
};

export function canCreateRole(callerRole: Role, targetRole: Role): boolean {
  return CREATABLE_BY[callerRole]?.includes(targetRole) ?? false;
}

// ─── List users (search + pagination + role filter) ──────────────────
export interface ListUsersInput {
  callerRole: Role;
  callerOrgId: string;
  search?: string;
  role?: Role;
  page?: number;
  limit?: number;
  sortBy?: 'name' | 'email' | 'createdAt' | 'role';
  sortOrder?: 'asc' | 'desc';
}

export interface ListUsersInput {
  callerRole: Role;
  callerOrgId: string;
  search?: string;
  role?: Role;
  status?: 'active' | 'inactive' | 'all';   // 👈 new
  page?: number;
  limit?: number;
  sortBy?: 'name' | 'email' | 'createdAt' | 'role';
  sortOrder?: 'asc' | 'desc';
}

export async function listUsers(input: ListUsersInput) {
  const page = Math.max(1, input.page ?? 1);
  const limit = Math.min(100, Math.max(1, input.limit ?? 20));
  const skip = (page - 1) * limit;

  const visibleRoles = VISIBLE_ROLES_BY[input.callerRole] ?? [];
  const roleFilter: Role[] = input.role
    ? visibleRoles.filter((r) => r === input.role)
    : visibleRoles;

  const where: Prisma.UserWhereInput = {
    organizationId: input.callerOrgId,
    role: { in: roleFilter },
  };

  // 👇 Only filter by status if the caller specified one (and not "all")
  if (input.status && input.status !== 'all') {
    where.status = input.status;
  }

  if (input.search?.trim()) {
    where.OR = [
      { name: { contains: input.search.trim(), mode: 'insensitive' } },
      { email: { contains: input.search.trim(), mode: 'insensitive' } },
    ];
  }

  const orderBy: Prisma.UserOrderByWithRelationInput = {
    [input.sortBy ?? 'createdAt']: input.sortOrder ?? 'desc',
  };

  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy,
      skip,
      take: limit,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        status: true,
        createdAt: true,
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
    meta: {
      creatableRoles: CREATABLE_BY[input.callerRole] ?? [],
      visibleRoles,
    },
  };
}

// ─── Create user ─────────────────────────────────────────────────────
export interface CreateUserInput {
  caller: { userId: string; role: Role; organizationId: string };
  data: {
    name: string;
    email: string;
    password: string;
    role: Role;
    status?: 'active' | 'inactive';
  };
}

export async function createUser(input: CreateUserInput) {
  const { caller, data } = input;

  if (!canCreateRole(caller.role, data.role)) throw new Error('FORBIDDEN_ROLE');
  if (!data.name?.trim()) throw new Error('NAME_REQUIRED');
  if (!data.email?.trim()) throw new Error('EMAIL_REQUIRED');
  if (!data.password || data.password.length < 8) throw new Error('PASSWORD_TOO_SHORT');

  const email = data.email.toLowerCase().trim();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) throw new Error('EMAIL_IN_USE');

  const passwordHash = await hashPassword(data.password);

  // ── Transactional create: User (+ Contractor profile if role is CONTRACTOR) ──
  const result = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        organizationId: caller.organizationId,
        name: data.name.trim(),
        email,
        passwordHash,
        role: data.role,
        status: data.status ?? 'active',
      },
      select: { id: true, name: true, email: true, role: true, status: true, createdAt: true },
    });

    let contractor: { id: string } | null = null;

    if (data.role === Role.CONTRACTOR) {
      // 1:1 — profile name defaults to user name; user can be edited later
      contractor = await tx.contractor.create({
        data: {
          organizationId: caller.organizationId,
          userId: user.id,
          name: user.name,
          status: 'active',
        },
        select: { id: true },
      });
    }

    return { user, contractor };
  });

  await logActivity({
    organizationId: caller.organizationId,
    actorId: caller.userId,
    action: AuditAction.USER_CREATED,
    resourceType: 'User',
    resourceId: result.user.id,
    metadata: {
      email: result.user.email,
      role: result.user.role,
      contractorId: result.contractor?.id,
    },
  });

  return result.user;
}

// ─── Update user role (optional but useful) ──────────────────────────
export async function updateUserRole(input: {
  caller: { userId: string; role: Role; organizationId: string };
  userId: string;
  role: Role;
}) {
  const { caller, userId, role } = input;

  if (!canCreateRole(caller.role, role)) throw new Error('FORBIDDEN_ROLE');

  const target = await prisma.user.findFirst({
    where: { id: userId, organizationId: caller.organizationId },
  });
  if (!target) throw new Error('USER_NOT_FOUND');

  const updated = await prisma.user.update({
    where: { id: userId },
    data: { role },
    select: { id: true, name: true, email: true, role: true, status: true, createdAt: true },
  });

  await logActivity({
    organizationId: caller.organizationId,
    actorId: caller.userId,
    action: AuditAction.USER_ROLE_CHANGED,
    resourceType: 'User',
    resourceId: userId,
    metadata: { from: target.role, to: role },
  });

  return updated;
}

// ─── Get single user ─────────────────────────────────────────────────
export async function getUserById(input: {
  caller: { role: Role; organizationId: string };
  userId: string;
}) {
  const visibleRoles = VISIBLE_ROLES_BY[input.caller.role] ?? [];

  const user = await prisma.user.findFirst({
    where: {
      id: input.userId,
      organizationId: input.caller.organizationId,
      role: { in: visibleRoles },
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!user) throw new Error('USER_NOT_FOUND');
  return user;
}

// ─── Update user (role + status) ─────────────────────────────────────
export async function updateUser(input: {
  caller: { userId: string; role: Role; organizationId: string };
  userId: string;
  data: { role?: Role; status?: 'active' | 'inactive'; name?: string };
}) {
  const { caller, userId, data } = input;

  const target = await prisma.user.findFirst({
    where: { id: userId, organizationId: caller.organizationId },
  });
  if (!target) throw new Error('USER_NOT_FOUND');

  // If role is changing, check the caller can create that role
  if (data.role && data.role !== target.role) {
    if (!canCreateRole(caller.role, data.role)) {
      throw new Error('FORBIDDEN_ROLE');
    }
  }

  // Prevent self-deactivation
  if (data.status === 'inactive' && userId === caller.userId) {
    throw new Error('CANNOT_DEACTIVATE_SELF');
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(data.name !== undefined ? { name: data.name.trim() } : {}),
      ...(data.role !== undefined ? { role: data.role } : {}),
      ...(data.status !== undefined ? { status: data.status } : {}),
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (data.role && data.role !== target.role) {
    await logActivity({
      organizationId: caller.organizationId,
      actorId: caller.userId,
      action: AuditAction.USER_ROLE_CHANGED,
      resourceType: 'User',
      resourceId: userId,
      metadata: { from: target.role, to: data.role },
    });
  }

  return updated;
}