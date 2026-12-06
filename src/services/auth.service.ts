import bcrypt from 'bcryptjs';
import { prisma, Prisma } from '../lib/prisma';
import { Role } from '../constants/role';
import { AuditAction } from '../constants/audit-actions';
import {
  signToken,
  signImpersonationToken,
  type JwtPayload,
} from '../utils/jwt';
import { logActivity } from '../utils/activity-logger';

// ─── Password helpers ────────────────────────────────────────────────
export async function hashPassword(plain: string) {
  return bcrypt.hash(plain, 12);
}

export async function comparePassword(plain: string, hash: string) {
  return bcrypt.compare(plain, hash);
}

// ─── Login ───────────────────────────────────────────────────────────
export async function loginUser(input: {
  email: string;
  password: string;
  meta?: Prisma.InputJsonObject;
}) {
  const user = await prisma.user.findUnique({
    where: { email: input.email },  
  });

  if (!user || user.status !== 'active') {
    throw new Error('INVALID_CREDENTIALS');
  }

  const ok = await comparePassword(input.password, user.passwordHash);
  if (!ok) throw new Error('INVALID_CREDENTIALS');

  await logActivity({
    organizationId: user.organizationId,   // ← from the user record
    actorId: user.id,
    action: AuditAction.USER_LOGIN,
    resourceType: 'User',
    resourceId: user.id,
    metadata: { email: user.email, role: user.role, ...input.meta },
  });

  const payload: JwtPayload = {
    userId: user.id,
    organizationId: user.organizationId,   // ← still scoped to their org
    role: user.role,
  };

  return { user: publicUser(user), token: signToken(payload) };
}

// ─── Impersonation (SUPER_ADMIN only) ────────────────────────────────
export async function impersonateUser(input: {
  caller: JwtPayload;
  targetUserId: string;
  meta?: Prisma.InputJsonObject;
}) {
  if (input.caller.role !== Role.SUPER_ADMIN) {
    throw new Error('FORBIDDEN');
  }

  // block nested impersonation (super admin impersonating while impersonating)
  if (input.caller.impersonatedBy) {
    throw new Error('ALREADY_IMPERSONATING');
  }

  const target = await prisma.user.findUnique({
    where: { id: input.targetUserId },
  });
  if (!target || target.status !== 'active') {
    throw new Error('USER_NOT_FOUND');
  }

  await logActivity({
    organizationId: target.organizationId,
    actorId: input.caller.userId,
    action: AuditAction.USER_IMPERSONATED,
    resourceType: 'User',
    resourceId: target.id,
    metadata: {
      impersonatedBy: input.caller.userId,
      targetEmail: target.email,
      targetRole: target.role,
      ...input.meta,
    },
  });

  const payload: JwtPayload = {
    userId: target.id,
    organizationId: target.organizationId,
    role: target.role,
    impersonatedBy: input.caller.userId,
  };

  return {
    user: publicUser(target),
    token: signImpersonationToken(payload),
  };
}

// ─── Stop impersonating ──────────────────────────────────────────────
export async function stopImpersonation(input: {
  caller: JwtPayload;
  meta?: Prisma.InputJsonObject;
}) {
  if (!input.caller.impersonatedBy) {
    throw new Error('NOT_IMPERSONATING');
  }

  const superAdmin = await prisma.user.findUnique({
    where: { id: input.caller.impersonatedBy },
  });
  if (!superAdmin || superAdmin.status !== 'active') {
    throw new Error('SUPER_ADMIN_NOT_FOUND');
  }

  await logActivity({
    organizationId: input.caller.organizationId,
    actorId: superAdmin.id,
    action: AuditAction.USER_IMPERSONATION_STOPPED,
    resourceType: 'User',
    resourceId: input.caller.userId,
    metadata: {
      impersonatedUserId: input.caller.userId,
      ...input.meta,
    },
  });

  const payload: JwtPayload = {
    userId: superAdmin.id,
    organizationId: superAdmin.organizationId,
    role: superAdmin.role,
  };

  return {
    user: publicUser(superAdmin),
    token: signToken(payload),
  };
}

// ─── Logout ──────────────────────────────────────────────────────────
export async function logoutUser(input: {
  userId: string;
  organizationId: string;
  meta?: Prisma.InputJsonObject;
}) {
  await logActivity({
    organizationId: input.organizationId,
    actorId: input.userId,
    action: AuditAction.USER_LOGOUT,
    resourceType: 'User',
    resourceId: input.userId,
    metadata: input.meta,
  });

  return { success: true };
}

// ─── Profile ─────────────────────────────────────────────────────────
export async function getProfile(userId: string) {
 
 console.log(`Fetching profile for user: ${userId}`);
 return prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      organizationId: true,
      status: true,
      createdAt: true,
    },
  });
}

// ─── Helpers ─────────────────────────────────────────────────────────
function publicUser(u: {
  id: string;
  name: string;
  email: string;
  role: Role;
  organizationId: string;
}) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    organizationId: u.organizationId,
  };
}