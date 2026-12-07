// src/services/task.service.ts
import { prisma } from "../lib/prisma";
import type { Role } from "../constants/role";
import { NotificationType } from "../constants/notifications";
import { AuditAction } from "../constants/audit-actions";

type Caller = {
  userId: string;
  organizationId: string;
  role: Role;
};

const ALLOWED_STATUSES = ["todo", "in_progress", "review", "done"] as const;

// ─── Shared shape mapper ────────────────────────────────────────────
function mapTask(
  t: {
    id: string;
    projectId: string;
    title: string;
    description: string | null;
    status: string;
    priority: string;
    dueDate: Date | null;
    assigneeIds: string[];
    createdAt: Date;
    updatedAt: Date;
  },
  userMap: Map<string, { id: string; name: string }>
) {
  const firstId = t.assigneeIds?.[0];
  const assignee = firstId ? userMap.get(firstId) : undefined;
  return {
    id: t.id,
    projectId: t.projectId,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    dueDate: t.dueDate?.toISOString() ?? null,
    assigneeIds: t.assigneeIds, // FIX #1: always present (was sometimes undefined)
    assignee: assignee?.name ?? "Unassigned",
    assigneeId: assignee?.id ?? null,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

async function resolveAssignees(
  orgId: string,
  tasks: { assigneeIds: string[] }[]
) {
  const ids = Array.from(new Set(tasks.flatMap((t) => t.assigneeIds ?? [])));
  if (ids.length === 0) return new Map<string, { id: string; name: string }>();
  const users = await prisma.user.findMany({
    where: { id: { in: ids }, organizationId: orgId },
    select: { id: true, name: true },
  });
  return new Map(users.map((u) => [u.id, u]));
}

// ─── List tasks for a single project (board) ────────────────────────
export async function listTasks(opts: {
  caller: Caller;
  projectId: string;
  status?: string;
  search?: string;
}) {
  const { caller, projectId, status, search } = opts;
  await assertProjectAccess(caller, projectId);

  // FIX #2: role-aware DB filter — do NOT fetch everything then filter in JS.
  // This is faster and avoids leaking rows to the response.
  const roleFilter: any =
    caller.role === "SITE_ENGINEER"
      ? { assigneeIds: { has: caller.userId } }
      : caller.role === "CONTRACTOR"
      ? {
          OR: [
            { assigneeIds: { has: caller.userId } },
            { id: { in: await getMyAssignedTaskIds(caller) } },
          ],
        }
      : {}; // SUPER_ADMIN / ORG_ADMIN / PROJECT_MANAGER → all

  const tasks = await prisma.task.findMany({
    where: {
      organizationId: caller.organizationId,
      projectId,
      ...(status ? { status } : {}),
      ...(search ? { title: { contains: search, mode: "insensitive" } } : {}),
      ...roleFilter,
    },
    orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
  });

  const userMap = await resolveAssignees(caller.organizationId, tasks);
  return tasks.map((t) => mapTask(t, userMap));
}

// ─── List tasks across all projects for the caller ─────────────────
export async function listMyTasks(opts: {
  caller: Caller;
  status?: string;
  projectId?: string;
}) {
  const { caller, status, projectId } = opts;

  const base: any = {
    organizationId: caller.organizationId,
    ...(status ? { status } : {}),
    ...(projectId ? { projectId } : {}),
  };

  let where: any = base;

  if (caller.role === "SITE_ENGINEER") {
    where = { ...base, assigneeIds: { has: caller.userId } };
  } else if (caller.role === "CONTRACTOR") {
    const contractorTaskIds = await getMyAssignedTaskIds(caller);
    where = {
      ...base,
      OR: [
        { id: { in: contractorTaskIds } },
        { assigneeIds: { has: caller.userId } },
      ],
    };
  } else if (caller.role === "PROJECT_MANAGER") {
    const managed = await prisma.project.findMany({
      where: { managerId: caller.userId, organizationId: caller.organizationId },
      select: { id: true },
    });
    where = {
      ...base,
      OR: [
        { projectId: { in: managed.map((p) => p.id) } },
        { assigneeIds: { has: caller.userId } },
      ],
    };
  }

  const tasks = await prisma.task.findMany({
    where,
    orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
    take: 500,
  });

  const userMap = await resolveAssignees(caller.organizationId, tasks);
  return tasks.map((t) => mapTask(t, userMap));
}

// ─── Create task ────────────────────────────────────────────────────
export async function createTask(opts: {
  caller: Caller;
  projectId: string;
  data: {
    title?: string;
    description?: string;
    status?: string;
    priority?: string;
    dueDate?: string;
    assigneeIds?: string[];
  };
}) {
  const { caller, projectId, data } = opts;
  await assertProjectManage(caller, projectId); // FIX #3: only admin/PM can assign

  const title = (data.title ?? "").trim();
  if (!title) throw new Error("TITLE_REQUIRED");

  const status = data.status ?? "todo";
  if (!ALLOWED_STATUSES.includes(status as any)) throw new Error("INVALID_STATUS");

  const priority = data.priority ?? "medium";
  if (!["low", "medium", "high"].includes(priority))
    throw new Error("INVALID_PRIORITY");

  const assigneeIds = Array.isArray(data.assigneeIds)
    ? data.assigneeIds.filter((x) => typeof x === "string")
    : [];

  if (assigneeIds.length) {
    const count = await prisma.user.count({
      where: { id: { in: assigneeIds }, organizationId: caller.organizationId },
    });
    if (count !== assigneeIds.length) throw new Error("USER_NOT_FOUND");
  }

  const task = await prisma.task.create({
    data: {
      organizationId: caller.organizationId,
      projectId,
      title,
      description: data.description?.trim() || null,
      status,
      priority,
      dueDate: data.dueDate ? new Date(data.dueDate) : null,
      assigneeIds,
      dependencyIds: [],
      version: 0,
    },
  });

  await Promise.all([
    prisma.activityLog.create({
      data: {
        organizationId: caller.organizationId,
        actorId: caller.userId,
        action: AuditAction.TASK_CREATED,
        resourceType: "task",
        resourceId: task.id,
        metadata: { title: task.title, projectId },
      },
    }),
    assigneeIds.length
      ? prisma.notification.createMany({
          data: assigneeIds
            .filter((id) => id !== caller.userId)
            .map((userId) => ({
              organizationId: caller.organizationId,
              userId,
              type: NotificationType.TASK_ASSIGNED,
              title: `You were assigned "${task.title}"`,
              resourceType: "task",
              resourceId: task.id,
            })),
        })
      : Promise.resolve(),
  ]);

  const userMap = await resolveAssignees(caller.organizationId, [task]);
  return mapTask(task, userMap);
}

// ─── Update task ────────────────────────────────────────────────────
export async function updateTask(opts: {
  caller: Caller;
  taskId: string;
  data: {
    title?: string;
    description?: string | null;
    priority?: string;
    dueDate?: string | null;
    assigneeIds?: string[];
  };
}) {
  const { caller, taskId, data } = opts;
  const task = await prisma.task.findFirst({
    where: { id: taskId, organizationId: caller.organizationId },
  });
  if (!task) throw new Error("TASK_NOT_FOUND");
  await assertProjectManage(caller, task.projectId);

  const patch: any = {};
  if (typeof data.title === "string") {
    const t = data.title.trim();
    if (!t) throw new Error("TITLE_REQUIRED");
    patch.title = t;
  }
  if (data.description !== undefined)
    patch.description = data.description?.trim() || null;
  if (data.priority !== undefined) {
    if (!["low", "medium", "high"].includes(data.priority))
      throw new Error("INVALID_PRIORITY");
    patch.priority = data.priority;
  }
  if (data.dueDate !== undefined)
    patch.dueDate = data.dueDate ? new Date(data.dueDate) : null;
  if (data.assigneeIds !== undefined) {
    const ids = data.assigneeIds.filter((x) => typeof x === "string");
    if (ids.length) {
      const count = await prisma.user.count({
        where: { id: { in: ids }, organizationId: caller.organizationId },
      });
      if (count !== ids.length) throw new Error("USER_NOT_FOUND");
    }
    patch.assigneeIds = ids;
  }

  patch.version = { increment: 1 };

  const updated = await prisma.task.update({ where: { id: task.id }, data: patch });

  await prisma.activityLog.create({
    data: {
      organizationId: caller.organizationId,
      actorId: caller.userId,
      action: AuditAction.TASK_UPDATED,
      resourceType: "task",
      resourceId: task.id,
      metadata: { changed: Object.keys(patch).filter((k) => k !== "version") },
    },
  });

  const userMap = await resolveAssignees(caller.organizationId, [updated]);
  return mapTask(updated, userMap);
}

// ─── Update task status (drag/drop) ────────────────────────────────
export async function updateTaskStatus(opts: {
  caller: Caller;
  taskId: string;
  status: string;
}) {
  const { caller, taskId, status } = opts;

  if (!ALLOWED_STATUSES.includes(status as any)) throw new Error("INVALID_STATUS");

  const task = await prisma.task.findFirst({
    where: { id: taskId, organizationId: caller.organizationId },
  });
  if (!task) throw new Error("TASK_NOT_FOUND");

  await assertCanChangeTaskStatus(caller, task);

  if (task.status === status) {
    const userMap = await resolveAssignees(caller.organizationId, [task]);
    return { task: mapTask(task, userMap), changed: false };
  }

  const oldStatus = task.status;
  const res = await prisma.task.updateMany({
    where: { id: task.id, organizationId: caller.organizationId, version: task.version },
    data: { status, version: { increment: 1 } },
  });
  if (res.count === 0) throw new Error("TASK_CONFLICT");

  const fresh = await prisma.task.findUnique({ where: { id: task.id } });
  if (!fresh) throw new Error("TASK_NOT_FOUND");

  await Promise.all([
    prisma.activityLog.create({
      data: {
        organizationId: caller.organizationId,
        actorId: caller.userId,
        action: AuditAction.TASK_STATUS_CHANGED,
        resourceType: "task",
        resourceId: task.id,
        metadata: { from: oldStatus, to: status, title: task.title },
      },
    }),
    notifyAssignees(task, status, caller),
  ]);

  const userMap = await resolveAssignees(caller.organizationId, [fresh]);
  return { task: mapTask(fresh, userMap), changed: true };
}

// ─── Delete task ────────────────────────────────────────────────────
export async function deleteTask(opts: { caller: Caller; taskId: string }) {
  const { caller, taskId } = opts;
  const task = await prisma.task.findFirst({
    where: { id: taskId, organizationId: caller.organizationId },
  });
  if (!task) throw new Error("TASK_NOT_FOUND");
  await assertProjectManage(caller, task.projectId);

  await prisma.task.delete({ where: { id: task.id } });

  await prisma.activityLog.create({
    data: {
      organizationId: caller.organizationId,
      actorId: caller.userId,
      action: AuditAction.TASK_DELETED,
      resourceType: "task",
      resourceId: task.id,
      metadata: { title: task.title },
    },
  });

  return { ok: true };
}

// ─── Contractor helper ─────────────────────────────────────────────
export async function getMyAssignedTaskIds(caller: Caller) {
  if (caller.role !== "CONTRACTOR") return [];
  const profile = await prisma.contractor.findFirst({
    where: { userId: caller.userId, organizationId: caller.organizationId },
    select: { id: true },
  });
  if (!profile) return [];
  const assignments = await prisma.contractorAssignment.findMany({
    where: { contractorId: profile.id, organizationId: caller.organizationId },
    select: { taskIds: true },
  });
  return Array.from(new Set(assignments.flatMap((a) => a.taskIds)));
}

// ─── Access helpers ─────────────────────────────────────────────────
async function assertProjectAccess(caller: Caller, projectId: string) {
  if (caller.role === "SUPER_ADMIN" || caller.role === "ORG_ADMIN") {
    const p = await prisma.project.findFirst({
      where: { id: projectId, organizationId: caller.organizationId },
      select: { id: true },
    });
    if (!p) throw new Error("PROJECT_NOT_FOUND");
    return;
  }
  if (caller.role === "PROJECT_MANAGER") {
    const p = await prisma.project.findFirst({
      where: { id: projectId, organizationId: caller.organizationId, managerId: caller.userId },
      select: { id: true },
    });
    if (!p) throw new Error("FORBIDDEN");
    return;
  }
  // FIX #4: Site Engineer / Contractor — allow access if they have a task
  // in this project OR are a project member / assigned contractor.
  // This is what was silently blocking the board.
  if (caller.role === "SITE_ENGINEER") {
    const [m, task] = await Promise.all([
      prisma.projectMember.findFirst({
        where: { projectId, userId: caller.userId, organizationId: caller.organizationId },
        select: { id: true },
      }),
      prisma.task.findFirst({
        where: { projectId, organizationId: caller.organizationId, assigneeIds: { has: caller.userId } },
        select: { id: true },
      }),
    ]);
    if (!m && !task) throw new Error("FORBIDDEN");
    return;
  }
  if (caller.role === "CONTRACTOR") {
    const profile = await prisma.contractor.findFirst({
      where: { userId: caller.userId, organizationId: caller.organizationId },
      select: { id: true },
    });
    if (!profile) throw new Error("CONTRACTOR_PROFILE_NOT_FOUND");
    const [a, task] = await Promise.all([
      prisma.contractorAssignment.findFirst({
        where: { contractorId: profile.id, projectId, organizationId: caller.organizationId },
        select: { id: true },
      }),
      prisma.task.findFirst({
        where: { projectId, organizationId: caller.organizationId, assigneeIds: { has: caller.userId } },
        select: { id: true },
      }),
    ]);
    if (!a && !task) throw new Error("FORBIDDEN");
    return;
  }
  throw new Error("FORBIDDEN");
}

async function assertProjectManage(caller: Caller, projectId: string) {
  if (caller.role === "SUPER_ADMIN" || caller.role === "ORG_ADMIN") return;
  if (caller.role === "PROJECT_MANAGER") {
    const p = await prisma.project.findFirst({
      where: { id: projectId, organizationId: caller.organizationId, managerId: caller.userId },
      select: { id: true },
    });
    if (!p) throw new Error("FORBIDDEN");
    return;
  }
  throw new Error("FORBIDDEN");
}

async function assertCanChangeTaskStatus(
  caller: Caller,
  task: { assigneeIds: string[]; id: string }
) {
  if (
    caller.role === "SUPER_ADMIN" ||
    caller.role === "ORG_ADMIN" ||
    caller.role === "PROJECT_MANAGER"
  )
    return;

  if (caller.role === "SITE_ENGINEER") {
    if (!task.assigneeIds?.includes(caller.userId)) throw new Error("FORBIDDEN");
    return;
  }

  if (caller.role === "CONTRACTOR") {
    // FIX #5: contractor can move tasks assigned to them directly OR via contractor assignment
    const contractorTaskIds = await getMyAssignedTaskIds(caller);
    if (
      !task.assigneeIds?.includes(caller.userId) &&
      !contractorTaskIds.includes(task.id)
    ) {
      throw new Error("FORBIDDEN");
    }
    return;
  }

  throw new Error("FORBIDDEN");
}

async function notifyAssignees(
  task: { id: string; title: string; assigneeIds: string[] },
  newStatus: string,
  caller: Caller
) {
  const ids = (task.assigneeIds ?? []).filter((id) => id !== caller.userId);
  if (!ids.length) return;
  await prisma.notification.createMany({
    data: ids.map((userId) => ({
      organizationId: caller.organizationId,
      userId,
      type: NotificationType.TASK_STATUS_CHANGED,
      title: `Task "${task.title}" moved to ${newStatus.replace("_", " ")}`,
      resourceType: "task",
      resourceId: task.id,
    })),
  });
}