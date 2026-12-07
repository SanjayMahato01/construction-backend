import { prisma, Prisma } from '../lib/prisma';
import { Role } from '../constants/role';
import { AuditAction } from '../constants/audit-actions';
import { logActivity } from '../utils/activity-logger';
import { getIO, rooms } from '../config/socket';
import { SOCKET_EVENTS } from '../constants/events';

// ─── Helpers ─────────────────────────────────────────────────────────
type Caller = { userId: string; organizationId: string; role: Role };

const ADMIN_ROLES: Role[] = [
  Role.SUPER_ADMIN,
  Role.ORG_ADMIN,
  Role.PROJECT_MANAGER,
];

function assertAdmin(role: Role) {
  if (!ADMIN_ROLES.includes(role)) throw new Error('FORBIDDEN');
}

function assertCanView(role: Role) {
  // Everyone except contractors can view projects
  if (role === Role.CONTRACTOR) throw new Error('FORBIDDEN');
}

// ─── List projects (search + pagination) ─────────────────────────────
export async function listProjects(input: {
  caller: Caller;
  search?: string;
  status?: 'active' | 'on_hold' | 'completed';
  page?: number;
  limit?: number;
  sortBy?: 'name' | 'createdAt' | 'budget' | 'startDate';
  sortOrder?: 'asc' | 'desc';
}) {
  assertCanView(input.caller.role);

  const page = Math.max(1, input.page ?? 1);
  const limit = Math.min(100, Math.max(1, input.limit ?? 20));
  const skip = (page - 1) * limit;

  const where: Prisma.ProjectWhereInput = {
    organizationId: input.caller.organizationId,
  };
  if (input.status) where.status = input.status;
  if (input.search?.trim()) {
    where.OR = [
      { name: { contains: input.search.trim(), mode: 'insensitive' } },
      { location: { contains: input.search.trim(), mode: 'insensitive' } },
    ];
  }

  const orderBy: Prisma.ProjectOrderByWithRelationInput = {
    [input.sortBy ?? 'createdAt']: input.sortOrder ?? 'desc',
  };

  const [total, projects] = await Promise.all([
    prisma.project.count({ where }),
    prisma.project.findMany({
      where,
      orderBy,
      skip,
      take: limit,
      include: {
        manager: { select: { id: true, name: true, email: true } },
        _count: {
          select: { phases: true, milestones: true, tasks: true, members: true },
        },
      },
    }),
  ]);

  return {
    data: projects.map((p) => ({
      id: p.id,
      name: p.name,
      location: p.location,
      description: p.description,
      budget: p.budget,
      startDate: p.startDate,
      expectedEndDate: p.expectedEndDate,
      status: p.status,
      manager: p.manager,
      counts: {
        phases: p._count.phases,
        milestones: p._count.milestones,
        tasks: p._count.tasks,
        members: p._count.members,
      },
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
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

// ─── Get single project (with phases + milestones) ───────────────────
export async function getProject(input: { caller: Caller; projectId: string }) {
  assertCanView(input.caller.role);

  const project = await prisma.project.findFirst({
    where: {
      id: input.projectId,
      organizationId: input.caller.organizationId,
    },
    include: {
      manager: { select: { id: true, name: true, email: true } },
      phases: {
        orderBy: { sequence: 'asc' },
        include: {
          milestones: { orderBy: { dueDate: 'asc' } },
        },
      },
      members: {
        include: { user: { select: { id: true, name: true, email: true, role: true } } },
      },
      _count: { select: { tasks: true, contractors: false as never } },
    },
  });
  if (!project) throw new Error('PROJECT_NOT_FOUND');

  return project;
}

// ─── Create project ──────────────────────────────────────────────────
export async function createProject(input: {
  caller: Caller;
  data: {
    name: string;
    location?: string;
    description?: string;
    budget?: number;
    startDate?: string | Date;
    expectedEndDate?: string | Date;
    status?: 'active' | 'on_hold' | 'completed';
    managerId?: string;
  };
}) {
  assertAdmin(input.caller.role);

  if (!input.data.name?.trim()) throw new Error('NAME_REQUIRED');

  // Validate managerId belongs to this org
  if (input.data.managerId) {
    const manager = await prisma.user.findFirst({
      where: {
        id: input.data.managerId,
        organizationId: input.caller.organizationId,
      },
    });
    if (!manager) throw new Error('MANAGER_NOT_FOUND');
  }

  const project = await prisma.project.create({
    data: {
      organizationId: input.caller.organizationId,
      name: input.data.name.trim(),
      location: input.data.location?.trim(),
      description: input.data.description?.trim(),
      budget: input.data.budget,
      startDate: input.data.startDate ? new Date(input.data.startDate) : undefined,
      expectedEndDate: input.data.expectedEndDate
        ? new Date(input.data.expectedEndDate)
        : undefined,
      status: input.data.status ?? 'active',
      managerId: input.data.managerId,
    },
    include: {
      manager: { select: { id: true, name: true, email: true } },
    },
  });

  await logActivity({
    organizationId: input.caller.organizationId,
    actorId: input.caller.userId,
    action: AuditAction.PROJECT_CREATED,
    resourceType: 'Project',
    resourceId: project.id,
    metadata: { name: project.name },
  });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.PROJECT_CREATED,
    { project }
  );

  return project;
}

// ─── Update project ──────────────────────────────────────────────────
export async function updateProject(input: {
  caller: Caller;
  projectId: string;
  data: {
    name?: string;
    location?: string;
    description?: string;
    budget?: number;
    startDate?: string | Date | null;
    expectedEndDate?: string | Date | null;
    status?: 'active' | 'on_hold' | 'completed';
    managerId?: string | null;
  };
}) {
  assertAdmin(input.caller.role);

  const existing = await prisma.project.findFirst({
    where: {
      id: input.projectId,
      organizationId: input.caller.organizationId,
    },
  });
  if (!existing) throw new Error('PROJECT_NOT_FOUND');

  if (input.data.managerId) {
    const manager = await prisma.user.findFirst({
      where: {
        id: input.data.managerId,
        organizationId: input.caller.organizationId,
      },
    });
    if (!manager) throw new Error('MANAGER_NOT_FOUND');
  }

  const updated = await prisma.project.update({
    where: { id: input.projectId },
    data: {
      ...(input.data.name !== undefined ? { name: input.data.name.trim() } : {}),
      ...(input.data.location !== undefined ? { location: input.data.location } : {}),
      ...(input.data.description !== undefined ? { description: input.data.description } : {}),
      ...(input.data.budget !== undefined ? { budget: input.data.budget } : {}),
      ...(input.data.startDate !== undefined
        ? { startDate: input.data.startDate ? new Date(input.data.startDate) : null }
        : {}),
      ...(input.data.expectedEndDate !== undefined
        ? { expectedEndDate: input.data.expectedEndDate ? new Date(input.data.expectedEndDate) : null }
        : {}),
      ...(input.data.status !== undefined ? { status: input.data.status } : {}),
      ...(input.data.managerId !== undefined ? { managerId: input.data.managerId ?? null } : {}),
    },
    include: {
      manager: { select: { id: true, name: true, email: true } },
    },
  });

  await logActivity({
    organizationId: input.caller.organizationId,
    actorId: input.caller.userId,
    action:
      input.data.status !== undefined && input.data.status !== existing.status
        ? AuditAction.PROJECT_STATUS_CHANGED
        : AuditAction.PROJECT_UPDATED,
    resourceType: 'Project',
    resourceId: updated.id,
    metadata: { name: updated.name },
  });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.PROJECT_UPDATED,
    { project: updated }
  );

  return updated;
}

// ─── Delete project (cascade within project scope) ───────────────────
export async function deleteProject(input: { caller: Caller; projectId: string }) {
  assertAdmin(input.caller.role);

  const existing = await prisma.project.findFirst({
    where: {
      id: input.projectId,
      organizationId: input.caller.organizationId,
    },
  });
  if (!existing) throw new Error('PROJECT_NOT_FOUND');

  await prisma.$transaction(
    async (tx) => {
      const where = { projectId: input.projectId };

      // Delete project-scoped children in dependency order
      await tx.comment.deleteMany({ where });
      await tx.milestone.deleteMany({ where });
      await tx.phase.deleteMany({ where });
      await tx.projectMember.deleteMany({ where });
      await tx.contractorAssignment.deleteMany({ where });
      await tx.allocation.deleteMany({ where });
      await tx.materialRequest.deleteMany({ where });
      await tx.invoice.deleteMany({ where });
      await tx.expense.deleteMany({ where });
      await tx.document.deleteMany({ where });
      await tx.task.deleteMany({ where });

      await tx.project.delete({ where: { id: input.projectId } });
    },
    { timeout: 30_000, maxWait: 10_000 }
  );

  await logActivity({
    organizationId: input.caller.organizationId,
    actorId: input.caller.userId,
    action: AuditAction.PROJECT_DELETED,
    resourceType: 'Project',
    resourceId: input.projectId,
    metadata: { name: existing.name },
  });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.PROJECT_UPDATED,
    { projectId: input.projectId, deleted: true }
  );

  return { success: true };
}

// ═════════════════════════════════════════════════════════════════════
// PHASES (nested under project)
// ═════════════════════════════════════════════════════════════════════

export async function listPhases(input: { caller: Caller; projectId: string }) {
  assertCanView(input.caller.role);

  const phases = await prisma.phase.findMany({
    where: {
      projectId: input.projectId,
      organizationId: input.caller.organizationId,
    },
    orderBy: { sequence: 'asc' },
    include: {
      milestones: { orderBy: { dueDate: 'asc' } },
      _count: { select: { milestones: true } },
    },
  });

  return phases;
}

export async function createPhase(input: {
  caller: Caller;
  projectId: string;
  data: { name: string; sequence?: number; status?: string };
}) {
  assertAdmin(input.caller.role);

  if (!input.data.name?.trim()) throw new Error('NAME_REQUIRED');

  const project = await prisma.project.findFirst({
    where: { id: input.projectId, organizationId: input.caller.organizationId },
  });
  if (!project) throw new Error('PROJECT_NOT_FOUND');

  // Auto-compute sequence if not provided
  let sequence = input.data.sequence;
  if (sequence === undefined) {
    const last = await prisma.phase.findFirst({
      where: { projectId: input.projectId },
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    });
    sequence = (last?.sequence ?? 0) + 1;
  }

  const phase = await prisma.phase.create({
    data: {
      organizationId: input.caller.organizationId,
      projectId: input.projectId,
      name: input.data.name.trim(),
      sequence,
      status: input.data.status ?? 'pending',
    },
  });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.PROJECT_UPDATED,
    { projectId: input.projectId, phaseCreated: phase }
  );

  return phase;
}

export async function updatePhase(input: {
  caller: Caller;
  phaseId: string;
  data: { name?: string; sequence?: number; status?: string };
}) {
  assertAdmin(input.caller.role);

  const existing = await prisma.phase.findFirst({
    where: { id: input.phaseId, organizationId: input.caller.organizationId },
  });
  if (!existing) throw new Error('PHASE_NOT_FOUND');

  const updated = await prisma.phase.update({
    where: { id: input.phaseId },
    data: {
      ...(input.data.name !== undefined ? { name: input.data.name.trim() } : {}),
      ...(input.data.sequence !== undefined ? { sequence: input.data.sequence } : {}),
      ...(input.data.status !== undefined ? { status: input.data.status } : {}),
    },
  });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.PROJECT_UPDATED,
    { projectId: existing.projectId, phaseUpdated: updated }
  );

  return updated;
}

export async function deletePhase(input: { caller: Caller; phaseId: string }) {
  assertAdmin(input.caller.role);

  const existing = await prisma.phase.findFirst({
    where: { id: input.phaseId, organizationId: input.caller.organizationId },
  });
  if (!existing) throw new Error('PHASE_NOT_FOUND');

  // Detach milestones (phaseId becomes null) then delete the phase
  await prisma.$transaction([
    prisma.milestone.updateMany({
      where: { phaseId: input.phaseId },
      data: { phaseId: null },
    }),
    prisma.phase.delete({ where: { id: input.phaseId } }),
  ]);

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.PROJECT_UPDATED,
    { projectId: existing.projectId, phaseDeletedId: input.phaseId }
  );

  return { success: true };
}

// ═════════════════════════════════════════════════════════════════════
// MILESTONES (nested under project)
// ═════════════════════════════════════════════════════════════════════

export async function listMilestones(input: {
  caller: Caller;
  projectId: string;
  phaseId?: string;
  status?: string;
}) {
  assertCanView(input.caller.role);

  const milestones = await prisma.milestone.findMany({
    where: {
      projectId: input.projectId,
      organizationId: input.caller.organizationId,
      ...(input.phaseId ? { phaseId: input.phaseId } : {}),
      ...(input.status ? { status: input.status } : {}),
    },
    orderBy: { dueDate: 'asc' },
  });

  return milestones;
}

export async function createMilestone(input: {
  caller: Caller;
  projectId: string;
  data: {
    title: string;
    phaseId?: string;
    dueDate?: string | Date;
    status?: string;
  };
}) {
  assertAdmin(input.caller.role);

  if (!input.data.title?.trim()) throw new Error('TITLE_REQUIRED');

  const project = await prisma.project.findFirst({
    where: { id: input.projectId, organizationId: input.caller.organizationId },
  });
  if (!project) throw new Error('PROJECT_NOT_FOUND');

  if (input.data.phaseId) {
    const phase = await prisma.phase.findFirst({
      where: {
        id: input.data.phaseId,
        projectId: input.projectId,
      },
    });
    if (!phase) throw new Error('PHASE_NOT_FOUND');
  }

  const milestone = await prisma.milestone.create({
    data: {
      organizationId: input.caller.organizationId,
      projectId: input.projectId,
      phaseId: input.data.phaseId,
      title: input.data.title.trim(),
      dueDate: input.data.dueDate ? new Date(input.data.dueDate) : undefined,
      status: input.data.status ?? 'pending',
    },
  });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.MILESTONE_UPDATED,
    { projectId: input.projectId, milestoneCreated: milestone }
  );

  return milestone;
}

export async function updateMilestone(input: {
  caller: Caller;
  milestoneId: string;
  data: {
    title?: string;
    phaseId?: string | null;
    dueDate?: string | Date | null;
    status?: string;
  };
}) {
  assertAdmin(input.caller.role);

  const existing = await prisma.milestone.findFirst({
    where: {
      id: input.milestoneId,
      organizationId: input.caller.organizationId,
    },
  });
  if (!existing) throw new Error('MILESTONE_NOT_FOUND');

  const updated = await prisma.milestone.update({
    where: { id: input.milestoneId },
    data: {
      ...(input.data.title !== undefined ? { title: input.data.title.trim() } : {}),
      ...(input.data.phaseId !== undefined ? { phaseId: input.data.phaseId } : {}),
      ...(input.data.dueDate !== undefined
        ? { dueDate: input.data.dueDate ? new Date(input.data.dueDate) : null }
        : {}),
      ...(input.data.status !== undefined ? { status: input.data.status } : {}),
    },
  });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.MILESTONE_UPDATED,
    { projectId: existing.projectId, milestoneUpdated: updated }
  );

  return updated;
}

export async function deleteMilestone(input: {
  caller: Caller;
  milestoneId: string;
}) {
  assertAdmin(input.caller.role);

  const existing = await prisma.milestone.findFirst({
    where: {
      id: input.milestoneId,
      organizationId: input.caller.organizationId,
    },
  });
  if (!existing) throw new Error('MILESTONE_NOT_FOUND');

  await prisma.milestone.delete({ where: { id: input.milestoneId } });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.MILESTONE_UPDATED,
    { projectId: existing.projectId, milestoneDeletedId: input.milestoneId }
  );

  return { success: true };
}