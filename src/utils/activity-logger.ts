import type { AuditAction } from '../constants/audit-actions';
import { prisma, Prisma } from '../lib/prisma';
import { getIO, rooms } from '../config/socket';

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

function initials(name: string) {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
}

export async function logActivity(input: LogActivityInput): Promise<void> {
  const client = input.tx ?? prisma;

  try {
    const row = await client.activityLog.create({
      data: {
        organizationId: input.organizationId,
        actorId: input.actorId,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        metadata: input.metadata ?? {},
      },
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
    });

    // ── Live socket emit (fire-and-forget) ───────────────────────
    // Skip when a `tx` is passed: the transaction may still roll back,
    // so emitting here could push a "ghost" row to clients. The caller
    // can emit after commit if live updates are needed for that path.
    if (!input.tx) {
      try {
        const actorName = row.actor?.name ?? 'Unknown';
        const meta = (row.metadata as Record<string, any> | null) ?? {};

        getIO().to(rooms.org(row.organizationId)).emit('activity:new', {
          id: row.id,
          action: row.action,
          actorId: row.actor?.id ?? '',
          actorName,
          actorAvatar: initials(actorName),
          resourceId: row.resourceId,
          resourceLabel: meta.label ?? meta.name ?? row.resourceType,
          resourceType: row.resourceType,
          metadata: row.metadata,
          createdAt: row.createdAt,
          organizationId: row.organizationId,
        });
      } catch (emitErr) {
        // socket not initialized / disconnected — never break the write
        console.error('[activity-log] emit skipped', emitErr);
      }
    }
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