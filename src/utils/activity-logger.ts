import type { AuditAction } from '../constants/audit-actions';
import { prisma, Prisma } from '../lib/prisma';

export type LogActivityInput = {
  /** Org the action belongs to (required — every ActivityLog is org-scoped) */
  organizationId: string;

  /** Who did it */
  actorId: string;

  /** What happened (from your AuditAction enum) */
  action: AuditAction;

  /** What was acted upon (User, Project, Invoice, Task, ...) */
  resourceType: string;

  /** The resource's id */
  resourceId: string;

  /** Optional structured context: before/after, reason, ip, userAgent, etc. */
  metadata?: Prisma.InputJsonObject;

  /**
   * Optional Prisma transaction client.
   * Pass it when the log must commit atomically with the business write.
   */
  tx?: Prisma.TransactionClient;
};


export async function logActivity(input: LogActivityInput): Promise<void> {
  const client = input.tx ?? prisma;

  try {
    await client.activityLog.create({
      data: {
        organizationId: input.organizationId,
        actorId: input.actorId,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        metadata: input.metadata ?? {},
      },
    });
  } catch (err) {
    console.error('[activity-log] failed to write', {
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      err,
    });
  }
}

// ─── Request context helpers ─────────────────────────────────────────

type RequestLike = {
  ip?: string;
  headers?: Record<string, any>;
  socket?: { remoteAddress?: string | null };
};

/**
 * Best-effort client IP extraction.
 * - Respects `x-forwarded-for` (first hop) when behind a proxy / load balancer.
 * - Falls back to `req.ip`, then the socket's remote address.
 */
export function getClientIp(req: RequestLike): string | null {
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0) {
    return forwarded[0].trim();
  }
  return req.ip ?? req.socket?.remoteAddress ?? null;
}

/**
 * Collect standard request metadata for audit logs.
 * Use with `logActivity({ ..., metadata: { ...requestMeta(req), ...extra } })`.
 */
export function requestMeta(req: RequestLike): Prisma.InputJsonObject {
  return {
    ip: getClientIp(req),
    userAgent: (req.headers?.['user-agent'] as string | undefined) ?? null,
  };
}