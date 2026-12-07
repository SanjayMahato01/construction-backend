// src/services/inventory.service.ts
import { prisma, Prisma } from '../lib/prisma';
import { Role } from '../constants/role';
import { AuditAction } from '../constants/audit-actions';
import { logActivity } from '../utils/activity-logger';
import { getIO, rooms } from '../config/socket';
import { SOCKET_EVENTS } from '../constants/events';
import { NotificationType } from '../../generated/prisma/client';

// ─── Helpers ─────────────────────────────────────────────────────────
type Caller = { userId: string; organizationId: string; role: Role };

function assertCanApprove(role: Role) {
  const allowed: Role[] = [Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER];
  if (!allowed.includes(role)) throw new Error('FORBIDDEN');
}

function assertCanEditInventory(role: Role) {
  const allowed: Role[] = [Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER];
  if (!allowed.includes(role)) throw new Error('FORBIDDEN');
}

// ─── Shared emit helpers ─────────────────────────────────────────────
function emitDashboardUpdate(organizationId: string, reason: string, extra?: Record<string, any>) {
  try {
    getIO()
      .to(rooms.org(organizationId))
      .emit(SOCKET_EVENTS.DASHBOARD_UPDATED, {
        reason,
        at: new Date().toISOString(),
        ...extra,
      });
  } catch (err) {
    console.warn('[inventory.service] dashboard emit failed', err);
  }
}

function emitNotification(recipientIds: string[], payload: {
  type: string;
  title: string;
  resourceId: string;
  resourceType?: string;
}) {
  try {
    const io = getIO();
    recipientIds.forEach((uid) => {
      io.to(rooms.user(uid)).emit(SOCKET_EVENTS.NOTIFICATION_NEW, payload);
    });
  } catch (err) {
    console.warn('[inventory.service] notification emit failed', err);
  }
}

// ─── List inventory items ────────────────────────────────────────────
export async function listInventory(input: {
  caller: Caller;
  search?: string;
  page?: number;
  limit?: number;
}) {
  const page = Math.max(1, input.page ?? 1);
  const limit = Math.min(100, Math.max(1, input.limit ?? 50));
  const skip = (page - 1) * limit;

  const where: Prisma.InventoryItemWhereInput = {
    organizationId: input.caller.organizationId,
  };
  if (input.search?.trim()) {
    where.name = { contains: input.search.trim(), mode: 'insensitive' };
  }

  const [total, items] = await Promise.all([
    prisma.inventoryItem.count({ where }),
    prisma.inventoryItem.findMany({
      where,
      orderBy: { name: 'asc' },
      skip,
      take: limit,
    }),
  ]);

  return {
    data: items.map((i) => ({
      id: i.id,
      name: i.name,
      unit: i.unit,
      total: i.totalQuantity,
      available: i.availableQuantity,
      reserved: i.reservedQuantity,
      consumed: i.consumedQuantity,
      version: i.version,
      lowStock: i.availableQuantity < i.totalQuantity * 0.2,
    })),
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

// ─── Create inventory item ───────────────────────────────────────────
export async function createInventoryItem(input: {
  caller: Caller;
  data: { name: string; unit: string; totalQuantity: number };
}) {
  assertCanEditInventory(input.caller.role);

  if (!input.data.name?.trim()) throw new Error('NAME_REQUIRED');
  if (!input.data.unit?.trim()) throw new Error('UNIT_REQUIRED');
  if (input.data.totalQuantity <= 0) throw new Error('INVALID_QUANTITY');

  const item = await prisma.inventoryItem.create({
    data: {
      organizationId: input.caller.organizationId,
      name: input.data.name.trim(),
      unit: input.data.unit.trim(),
      totalQuantity: input.data.totalQuantity,
      availableQuantity: input.data.totalQuantity,
      reservedQuantity: 0,
      consumedQuantity: 0,
    },
  });

  // Real-time: broadcast item creation to the org
  getIO()
    .to(rooms.org(input.caller.organizationId))
    .emit(SOCKET_EVENTS.INVENTORY_CREATED, {
      organizationId: input.caller.organizationId,
      item,
    });

  // Dashboard aggregates changed (inventory count)
  emitDashboardUpdate(input.caller.organizationId, 'inventory_created', {
    itemId: item.id,
  });

  return item;
}

// ─── List material requests ──────────────────────────────────────────
export async function listMaterialRequests(input: {
  caller: Caller;
  status?: 'pending' | 'approved' | 'rejected';
  projectId?: string;
  page?: number;
  limit?: number;
}) {
  const page = Math.max(1, input.page ?? 1);
  const limit = Math.min(100, Math.max(1, input.limit ?? 20));
  const skip = (page - 1) * limit;

  const where: Prisma.MaterialRequestWhereInput = {
    organizationId: input.caller.organizationId,
  };
  if (input.status) where.status = input.status;
  if (input.projectId) where.projectId = input.projectId;

  const [total, requests] = await Promise.all([
    prisma.materialRequest.count({ where }),
    prisma.materialRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
      include: {
        item: { select: { name: true, unit: true } },
        project: { select: { name: true } },
        requester: { select: { name: true } },
      },
    }),
  ]);

  return {
    data: requests.map((r) => ({
      id: r.id,
      itemId: r.itemId,
      itemName: r.item.name,
      unit: r.item.unit,
      quantity: r.requestedQuantity,
      status: r.status,
      projectId: r.projectId,
      projectName: r.project.name,
      requestedBy: r.requestedBy,
      requestedByName: r.requester.name,
      createdAt: r.createdAt,
    })),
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

// ─── Create material request (ANY role) ──────────────────────────────
export async function createMaterialRequest(input: {
  caller: Caller;
  data: {
    itemId: string;
    projectId: string;
    requestedQuantity: number;
  };
}) {
  if (input.data.requestedQuantity <= 0) throw new Error('INVALID_QUANTITY');

  const [item, project] = await Promise.all([
    prisma.inventoryItem.findFirst({
      where: {
        id: input.data.itemId,
        organizationId: input.caller.organizationId,
      },
    }),
    prisma.project.findFirst({
      where: {
        id: input.data.projectId,
        organizationId: input.caller.organizationId,
      },
    }),
  ]);
  if (!item) throw new Error('ITEM_NOT_FOUND');
  if (!project) throw new Error('PROJECT_NOT_FOUND');

  const request = await prisma.materialRequest.create({
    data: {
      organizationId: input.caller.organizationId,
      projectId: input.data.projectId,
      itemId: input.data.itemId,
      requestedBy: input.caller.userId,
      requestedQuantity: input.data.requestedQuantity,
      status: 'pending',
    },
    include: {
      item: { select: { name: true, unit: true } },
      project: { select: { name: true } },
      requester: { select: { name: true } },
    },
  });

  // Notify approvers (ORG_ADMIN + PROJECT_MANAGER) of this org
  const approvers = await prisma.user.findMany({
    where: {
      organizationId: input.caller.organizationId,
      role: { in: [Role.ORG_ADMIN, Role.PROJECT_MANAGER] },
      status: 'active',
    },
    select: { id: true },
  });

  await prisma.$transaction(
    approvers.map((a) =>
      prisma.notification.create({
        data: {
          organizationId: input.caller.organizationId,
          userId: a.id,
          type: NotificationType.MATERIAL_REQUEST_SUBMITTED,
          title: `New material request: ${request.item.name}`,
          resourceType: 'MaterialRequest',
          resourceId: request.id,
        },
      })
    )
  );

  const io = getIO();
  const payload = {
    id: request.id,
    itemId: request.itemId,
    itemName: request.item.name,
    unit: request.item.unit,
    quantity: request.requestedQuantity,
    status: request.status,
    projectId: request.projectId,
    projectName: request.project.name,
    requestedBy: request.requestedBy,
    requestedByName: request.requester.name,
    createdAt: request.createdAt,
  };

  // Org + project rooms
  io.to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.MATERIAL_REQUEST_CREATED,
    payload,
  );
  io.to(rooms.project(input.data.projectId)).emit(
    SOCKET_EVENTS.MATERIAL_REQUEST_CREATED,
    payload,
  );

  // Per-approver notification
  emitNotification(
    approvers.map((a) => a.id),
    {
      type: 'MATERIAL_REQUEST_SUBMITTED',
      title: `New material request: ${request.item.name}`,
      resourceId: request.id,
      resourceType: 'MaterialRequest',
    }
  );

  // Dashboard aggregates (pending requests count)
  emitDashboardUpdate(input.caller.organizationId, 'material_request_created', {
    requestId: request.id,
    projectId: request.projectId,
  });

  return payload;
}

// ─── Approve / Reject material request ───────────────────────────────
export async function reviewMaterialRequest(input: {
  caller: Caller;
  requestId: string;
  action: 'approve' | 'reject';
}) {
  assertCanApprove(input.caller.role);

  const request = await prisma.materialRequest.findFirst({
    where: { id: input.requestId, organizationId: input.caller.organizationId },
    include: {
      item: true,
      project: { select: { id: true, name: true } },
      requester: { select: { id: true, name: true } },
    },
  });
  if (!request) throw new Error('REQUEST_NOT_FOUND');
  if (request.status !== 'pending') throw new Error('ALREADY_REVIEWED');

  const newStatus = input.action === 'approve' ? 'approved' : 'rejected';

  const result = await prisma.$transaction(async (tx) => {
    const item = await tx.inventoryItem.findUnique({
      where: { id: request.itemId },
    });
    if (!item) throw new Error('ITEM_NOT_FOUND');

    if (input.action === 'approve') {
      if (item.availableQuantity < request.requestedQuantity) {
        throw new Error('INSUFFICIENT_STOCK');
      }
      const updated = await tx.inventoryItem.updateMany({
        where: {
          id: item.id,
          availableQuantity: { gte: request.requestedQuantity },
        },
        data: {
          availableQuantity: { decrement: request.requestedQuantity },
          reservedQuantity: { increment: request.requestedQuantity },
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) throw new Error('INSUFFICIENT_STOCK');

      await tx.allocation.create({
        data: {
          organizationId: input.caller.organizationId,
          requestId: request.id,
          itemId: item.id,
          projectId: request.projectId,
          quantity: request.requestedQuantity,
          status: 'pending',
        },
      });
    }

    const updatedReq = await tx.materialRequest.update({
      where: { id: request.id },
      data: { status: newStatus },
    });

    await tx.notification.create({
      data: {
        organizationId: input.caller.organizationId,
        userId: request.requester.id,
        type:
          input.action === 'approve'
            ? NotificationType.MATERIAL_REQUEST_APPROVED
            : NotificationType.MATERIAL_REQUEST_REJECTED,
        title: `Your material request for ${request.item.name} was ${newStatus}`,
        resourceType: 'MaterialRequest',
        resourceId: request.id,
      },
    });

    return updatedReq;
  });

  await logActivity({
    organizationId: input.caller.organizationId,
    actorId: input.caller.userId,
    action:
      input.action === 'approve'
        ? AuditAction.MATERIAL_REQUEST_APPROVED
        : AuditAction.MATERIAL_REQUEST_REJECTED,
    resourceType: 'MaterialRequest',
    resourceId: request.id,
    metadata: { itemName: request.item.name, quantity: request.requestedQuantity },
  });

  const io = getIO();
  const updatePayload = {
    id: request.id,
    status: newStatus,
    reviewedBy: input.caller.userId,
  };

  io.to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.MATERIAL_REQUEST_UPDATED,
    updatePayload,
  );
  io.to(rooms.project(request.projectId)).emit(
    SOCKET_EVENTS.MATERIAL_REQUEST_UPDATED,
    updatePayload,
  );
  io.to(rooms.user(request.requester.id)).emit(
    SOCKET_EVENTS.MATERIAL_REQUEST_UPDATED,
    updatePayload,
  );

  // Notify requester
  emitNotification([request.requester.id], {
    type:
      input.action === 'approve'
        ? 'MATERIAL_REQUEST_APPROVED'
        : 'MATERIAL_REQUEST_REJECTED',
    title: `Your request was ${newStatus}`,
    resourceId: request.id,
    resourceType: 'MaterialRequest',
  });

  // Inventory changed if approved
  if (input.action === 'approve') {
    io.to(rooms.org(input.caller.organizationId)).emit(
      SOCKET_EVENTS.INVENTORY_UPDATED,
      { itemId: request.itemId },
    );
  }

  // Dashboard aggregates (pending requests count changed either way)
  emitDashboardUpdate(input.caller.organizationId, 'material_request_reviewed', {
    requestId: request.id,
    projectId: request.projectId,
    status: newStatus,
  });

  return { id: request.id, status: newStatus };
}

// ─── Update inventory item ───────────────────────────────────────────
function assertAdmin(role: Role) {
  const allowed: Role[] = [
    Role.SUPER_ADMIN,
    Role.ORG_ADMIN,
    Role.PROJECT_MANAGER,
  ];
  if (!allowed.includes(role)) throw new Error('FORBIDDEN');
}

export async function updateInventoryItem(input: {
  caller: Caller;
  itemId: string;
  data: {
    name?: string;
    unit?: string;
    totalQuantity?: number;
    availableQuantity?: number;
    reservedQuantity?: number;
    consumedQuantity?: number;
  };
}) {
  assertAdmin(input.caller.role);

  const existing = await prisma.inventoryItem.findFirst({
    where: { id: input.itemId, organizationId: input.caller.organizationId },
  });
  if (!existing) throw new Error('ITEM_NOT_FOUND');

  if (input.data.totalQuantity !== undefined && input.data.totalQuantity < 0)
    throw new Error('INVALID_QUANTITY');
  if (input.data.availableQuantity !== undefined && input.data.availableQuantity < 0)
    throw new Error('INVALID_QUANTITY');

  const updated = await prisma.inventoryItem.update({
    where: { id: input.itemId },
    data: {
      ...(input.data.name !== undefined ? { name: input.data.name.trim() } : {}),
      ...(input.data.unit !== undefined ? { unit: input.data.unit.trim() } : {}),
      ...(input.data.totalQuantity !== undefined ? { totalQuantity: input.data.totalQuantity } : {}),
      ...(input.data.availableQuantity !== undefined ? { availableQuantity: input.data.availableQuantity } : {}),
      ...(input.data.reservedQuantity !== undefined ? { reservedQuantity: input.data.reservedQuantity } : {}),
      ...(input.data.consumedQuantity !== undefined ? { consumedQuantity: input.data.consumedQuantity } : {}),
      version: existing.version + 1,
    },
  });

  await logActivity({
    organizationId: input.caller.organizationId,
    actorId: input.caller.userId,
    action: AuditAction.INVENTORY_UPDATED,
    resourceType: 'InventoryItem',
    resourceId: updated.id,
    metadata: { name: updated.name },
  });

  getIO()
    .to(rooms.org(input.caller.organizationId))
    .emit(SOCKET_EVENTS.INVENTORY_UPDATED, {
      itemId: updated.id,
      item: {
        id: updated.id,
        name: updated.name,
        unit: updated.unit,
        total: updated.totalQuantity,
        available: updated.availableQuantity,
        reserved: updated.reservedQuantity,
        consumed: updated.consumedQuantity,
        lowStock: updated.availableQuantity < updated.totalQuantity * 0.2,
      },
    });

  // Dashboard aggregates (inventory stats / low stock)
  emitDashboardUpdate(input.caller.organizationId, 'inventory_updated', {
    itemId: updated.id,
  });

  return updated;
}

// ─── Delete inventory item ───────────────────────────────────────────
export async function deleteInventoryItem(input: {
  caller: Caller;
  itemId: string;
}) {
  assertAdmin(input.caller.role);

  const existing = await prisma.inventoryItem.findFirst({
    where: { id: input.itemId, organizationId: input.caller.organizationId },
  });
  if (!existing) throw new Error('ITEM_NOT_FOUND');

  // Guard: don't delete items that have active allocations/requests
  const [allocCount, reqCount] = await Promise.all([
    prisma.allocation.count({ where: { itemId: input.itemId } }),
    prisma.materialRequest.count({
      where: { itemId: input.itemId, status: 'pending' },
    }),
  ]);
  if (allocCount > 0 || reqCount > 0) {
    throw new Error('ITEM_IN_USE');
  }

  await prisma.inventoryItem.delete({ where: { id: input.itemId } });

  await logActivity({
    organizationId: input.caller.organizationId,
    actorId: input.caller.userId,
    action: AuditAction.INVENTORY_UPDATED, // no dedicated DELETE enum — reuse
    resourceType: 'InventoryItem',
    resourceId: existing.id,
    metadata: { name: existing.name, deleted: true },
  });

  getIO()
    .to(rooms.org(input.caller.organizationId))
    .emit(SOCKET_EVENTS.INVENTORY_DELETED, {
      itemId: existing.id,
    });

  emitDashboardUpdate(input.caller.organizationId, 'inventory_deleted', {
    itemId: existing.id,
  });

  return { ok: true };
}