/**
 * Shared socket event names.
 * Keep in sync between backend and frontend.
 */
export const SOCKET_EVENTS = {
  // Connection lifecycle
  CONNECT: 'connect',
  DISCONNECT: 'disconnect',

  // ─── Inventory ────────────────────────────────────────────────
  INVENTORY_CREATED: 'inventory:created',
  INVENTORY_UPDATED: 'inventory:updated',
  INVENTORY_DELETED: 'inventory:deleted',

  // ─── Material requests ───────────────────────────────────────
  MATERIAL_REQUEST_CREATED: 'material-request:created',
  MATERIAL_REQUEST_UPDATED: 'material-request:updated',

  // ─── Notifications ───────────────────────────────────────────
  NOTIFICATION_NEW: 'notification:new',

  // ─── Invoices ────────────────────────────────────────────────
  INVOICE_CREATED: 'invoice:created',
  INVOICE_UPDATED: 'invoice:updated',

  // ─── Projects / Tasks / Milestones ───────────────────────────
  PROJECT_CREATED: 'project:created',
  PROJECT_UPDATED: 'project:updated',
  TASK_CREATED: 'task:created',
  TASK_UPDATED: 'task:updated',
  TASK_ASSIGNED: 'task:assigned',
  MILESTONE_UPDATED: 'milestone:updated',

  // ─── Dashboard aggregation ───────────────────────────────────
  DASHBOARD_UPDATED: 'dashboard:updated',

  // ─── Activity feed ───────────────────────────────────────────
  ACTIVITY_NEW: 'activity:new',
} as const;

export type SocketEventName =
  (typeof SOCKET_EVENTS)[keyof typeof SOCKET_EVENTS];