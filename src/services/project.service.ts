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

const AGREEMENT_RESOURCE = 'ContractorAssignment';

function assertAdmin(role: Role) {
  if (!ADMIN_ROLES.includes(role)) throw new Error('FORBIDDEN');
}

// Removed assertCanView blocking for contractors. 
// Scoping is handled in projectScopeForCaller.
function assertCanView(role: Role) {
  // All roles are allowed to attempt viewing. Scopes filter the data.
}

async function findOwnContractor(caller: Caller) {
  return prisma.contractor.findFirst({
    where: { userId: caller.userId, organizationId: caller.organizationId },
    select: { id: true, name: true },
  });
}

async function projectScopeForCaller(caller: Caller): Promise<Prisma.ProjectWhereInput | null> {
  if (caller.role !== Role.CONTRACTOR) return null;

  const own = await findOwnContractor(caller);
  if (!own) return { id: { in: [] } };

  const assignments = await prisma.contractorAssignment.findMany({
    where: { contractorId: own.id, organizationId: caller.organizationId },
    select: { projectId: true },
  });
  
  if (assignments.length === 0) return { id: { in: [] } };

  // Show all projects they are assigned to
  return { id: { in: assignments.map((a) => a.projectId) } };
}

// ─── Projects ────────────────────────────────────────────────────────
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

  const scope = await projectScopeForCaller(input.caller);

  const where: Prisma.ProjectWhereInput = {
    organizationId: input.caller.organizationId,
    ...(scope ?? {}),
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

export async function getProject(input: { caller: Caller; projectId: string }): Promise<any> {
  const scope = await projectScopeForCaller(input.caller);

  const project = await prisma.project.findFirst({
    where: {
      id: input.projectId,
      organizationId: input.caller.organizationId,
      ...(scope ?? {}),
    },
    include: {
      manager: { select: { id: true, name: true, email: true } },
      phases: {
        orderBy: { sequence: 'asc' },
        include: { milestones: { orderBy: { dueDate: 'asc' } } },
      },
      members: {
        include: {
          user: { select: { id: true, name: true, email: true, role: true } },
        },
      },
      contractorAssignments: {
        where: { contractor: { userId: input.caller.userId } },
        select: { id: true, agreedCost: true, progress: true, taskIds: true },
      },
      _count: { select: { tasks: true } },
    },
  });
  if (!project) throw new Error('PROJECT_NOT_FOUND');
  return project;
}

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
}): Promise<any> {
  assertAdmin(input.caller.role);
  if (!input.data.name?.trim()) throw new Error('NAME_REQUIRED');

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
}): Promise<any> {
  assertAdmin(input.caller.role);

  const existing = await prisma.project.findFirst({
    where: { id: input.projectId, organizationId: input.caller.organizationId },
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
        ? {
            expectedEndDate: input.data.expectedEndDate
              ? new Date(input.data.expectedEndDate)
              : null,
          }
        : {}),
      ...(input.data.status !== undefined ? { status: input.data.status } : {}),
      ...(input.data.managerId !== undefined
        ? { managerId: input.data.managerId ?? null }
        : {}),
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

export async function deleteProject(input: { caller: Caller; projectId: string }): Promise<{ success: boolean }> {
  assertAdmin(input.caller.role);

  const existing = await prisma.project.findFirst({
    where: { id: input.projectId, organizationId: input.caller.organizationId },
  });
  if (!existing) throw new Error('PROJECT_NOT_FOUND');

  await prisma.$transaction(
    async (tx) => {
      const where = { projectId: input.projectId };

      await tx.comment.deleteMany({ where });
      await tx.milestone.deleteMany({ where });
      await tx.phase.deleteMany({ where });
      await tx.projectMember.deleteMany({ where });

      const assignments = await tx.contractorAssignment.findMany({
        where: { projectId: input.projectId },
        select: { id: true },
      });
      if (assignments.length > 0) {
        await tx.approval.deleteMany({
          where: {
            organizationId: input.caller.organizationId,
            resourceType: AGREEMENT_RESOURCE,
            resourceId: { in: assignments.map((a) => a.id) },
          },
        });
      }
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

// ─── Phases ──────────────────────────────────────────────────────────
export async function listPhases(input: { caller: Caller; projectId: string }): Promise<any[]> {
  assertCanView(input.caller.role);

  return prisma.phase.findMany({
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
}

export async function createPhase(input: {
  caller: Caller;
  projectId: string;
  data: { name: string; sequence?: number; status?: string };
}): Promise<any> {
  assertAdmin(input.caller.role);
  if (!input.data.name?.trim()) throw new Error('NAME_REQUIRED');

  const project = await prisma.project.findFirst({
    where: { id: input.projectId, organizationId: input.caller.organizationId },
  });
  if (!project) throw new Error('PROJECT_NOT_FOUND');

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
}): Promise<any> {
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

export async function deletePhase(input: { caller: Caller; phaseId: string }): Promise<{ success: boolean }> {
  assertAdmin(input.caller.role);

  const existing = await prisma.phase.findFirst({
    where: { id: input.phaseId, organizationId: input.caller.organizationId },
  });
  if (!existing) throw new Error('PHASE_NOT_FOUND');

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

// ─── Milestones ──────────────────────────────────────────────────────
export async function listMilestones(input: {
  caller: Caller;
  projectId: string;
  phaseId?: string;
  status?: string;
}): Promise<any[]> {
  assertCanView(input.caller.role);

  return prisma.milestone.findMany({
    where: {
      projectId: input.projectId,
      organizationId: input.caller.organizationId,
      ...(input.phaseId ? { phaseId: input.phaseId } : {}),
      ...(input.status ? { status: input.status } : {}),
    },
    orderBy: { dueDate: 'asc' },
  });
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
}): Promise<any> {
  assertAdmin(input.caller.role);
  if (!input.data.title?.trim()) throw new Error('TITLE_REQUIRED');

  const project = await prisma.project.findFirst({
    where: { id: input.projectId, organizationId: input.caller.organizationId },
  });
  if (!project) throw new Error('PROJECT_NOT_FOUND');

  if (input.data.phaseId) {
    const phase = await prisma.phase.findFirst({
      where: { id: input.data.phaseId, projectId: input.projectId },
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
  data: { title?: string; phaseId?: string | null; dueDate?: string | Date | null; status?: string; };
}): Promise<any> {
  // 1. Allow Admins, PMs, Engineers, and Contractors
  const allowedRoles = [
    Role.SUPER_ADMIN, 
    Role.ORG_ADMIN, 
    Role.PROJECT_MANAGER, 
    Role.SITE_ENGINEER, 
    Role.CONTRACTOR
  ];
  console.log(input.caller.role ,"hello")
  if (!allowedRoles.includes(input.caller.role)) {
    throw new Error('FORBIDDEN');
  }

  const existing = await prisma.milestone.findFirst({
    where: { id: input.milestoneId, organizationId: input.caller.organizationId },
  });
  if (!existing) throw new Error('MILESTONE_NOT_FOUND');

  let updateStatus = input.data.status;

  // 2. Restrict what Contractors/Engineers can do
  const isAdminOrPM = [Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER].includes(input.caller.role as any);
  
  if (!isAdminOrPM) {
    // Contractors and Engineers can ONLY submit or set to in_progress
    if (updateStatus && !['submitted', 'in_progress'].includes(updateStatus)) {
      // If they try to approve or reject, block it
      if (['approved', 'rejected'].includes(updateStatus)) {
      
         throw new Error('FORBIDDEN');
      }
    }
  }

  const updated = await prisma.milestone.update({
    where: { id: input.milestoneId },
    data: {
      ...(input.data.title !== undefined ? { title: input.data.title.trim() } : {}),
      ...(input.data.phaseId !== undefined ? { phaseId: input.data.phaseId } : {}),
      ...(input.data.dueDate !== undefined
        ? { dueDate: input.data.dueDate ? new Date(input.data.dueDate) : null }
        : {}),
      // If they are a worker and didn't send a status, force it to submitted if they are updating it
      ...(updateStatus !== undefined ? { status: updateStatus } : {}),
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
}): Promise<{ success: boolean }> {
  assertAdmin(input.caller.role);

  const existing = await prisma.milestone.findFirst({
    where: { id: input.milestoneId, organizationId: input.caller.organizationId },
  });
  if (!existing) throw new Error('MILESTONE_NOT_FOUND');

  await prisma.milestone.delete({ where: { id: input.milestoneId } });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.MILESTONE_UPDATED,
    { projectId: existing.projectId, milestoneDeletedId: input.milestoneId }
  );

  return { success: true };
}

// ─── Project Members ─────────────────────────────────────────────────
export async function listProjectMembers(input: {
  caller: Caller;
  projectId: string;
}): Promise<any[]> {
  assertCanView(input.caller.role);
  await assertProjectInOrg(input.caller, input.projectId);

  const members = await prisma.projectMember.findMany({
    where: {
      projectId: input.projectId,
      organizationId: input.caller.organizationId,
    },
    include: {
      user: {
        select: { id: true, name: true, email: true, role: true, status: true },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  return members.map((m) => ({
    id: m.id,
    userId: m.userId,
    name: m.user.name,
    email: m.user.email,
    role: m.user.role,
    status: m.user.status,
    projectRole: m.projectRole,
    createdAt: m.createdAt,
  }));
}

export async function addProjectMember(input: {
  caller: Caller;
  projectId: string;
  userId: string;
  projectRole: string;
}): Promise<any> {
  assertAdmin(input.caller.role);
  await assertProjectInOrg(input.caller, input.projectId);

  if (!input.projectRole?.trim()) throw new Error('PROJECT_ROLE_REQUIRED');

  const user = await prisma.user.findFirst({
    where: { id: input.userId, organizationId: input.caller.organizationId },
    select: { id: true, role: true },
  });
  if (!user) throw new Error('USER_NOT_FOUND');
  if (user.role === Role.CONTRACTOR) throw new Error('USE_CONTRACTOR_ASSIGNMENT');

  const existing = await prisma.projectMember.findFirst({
    where: { projectId: input.projectId, userId: input.userId },
  });
  if (existing) throw new Error('ALREADY_MEMBER');

  const member = await prisma.projectMember.create({
    data: {
      organizationId: input.caller.organizationId,
      projectId: input.projectId,
      userId: input.userId,
      projectRole: input.projectRole.trim(),
    },
    include: {
      user: { select: { id: true, name: true, email: true, role: true } },
    },
  });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.PROJECT_UPDATED,
    { projectId: input.projectId, memberAdded: member }
  );

  return member;
}

export async function removeProjectMember(input: {
  caller: Caller;
  projectId: string;
  memberId: string;
}): Promise<{ success: boolean }> {
  assertAdmin(input.caller.role);
  await assertProjectInOrg(input.caller, input.projectId);

  const member = await prisma.projectMember.findFirst({
    where: {
      id: input.memberId,
      projectId: input.projectId,
      organizationId: input.caller.organizationId,
    },
  });
  if (!member) throw new Error('MEMBER_NOT_FOUND');

  await prisma.projectMember.delete({ where: { id: input.memberId } });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.PROJECT_UPDATED,
    { projectId: input.projectId, memberRemovedId: input.memberId }
  );

  return { success: true };
}

// ─── Contractor Assignments ──────────────────────────────────────────
export async function listProjectAssignments(input: {
  caller: Caller;
  projectId: string;
}): Promise<any[]> {
  if (input.caller.role === Role.CONTRACTOR) {
    const own = await findOwnContractor(input.caller);
    if (!own) throw new Error('FORBIDDEN');
    const isOnProject = await prisma.contractorAssignment.findFirst({
      where: {
        contractorId: own.id,
        projectId: input.projectId,
        organizationId: input.caller.organizationId,
      },
      select: { id: true },
    });
    if (!isOnProject) throw new Error('FORBIDDEN');
  } else {
    assertCanView(input.caller.role);
  }

  await assertProjectInOrg(input.caller, input.projectId);

  const assignments = await prisma.contractorAssignment.findMany({
    where: {
      projectId: input.projectId,
      organizationId: input.caller.organizationId,
    },
    include: {
      contractor: {
        select: { id: true, name: true, company: true, contact: true, status: true },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  const approvals = await prisma.approval.findMany({
    where: {
      organizationId: input.caller.organizationId,
      resourceType: AGREEMENT_RESOURCE,
      resourceId: { in: assignments.map((a) => a.id) },
    },
    orderBy: { createdAt: 'desc' },
  });
  const apMap = new Map<string, (typeof approvals)[number]>();
  for (const ap of approvals) {
    if (!apMap.has(ap.resourceId)) apMap.set(ap.resourceId, ap);
  }

  return assignments.map((a) => {
    const ap = apMap.get(a.id);
    return {
      id: a.id,
      contractorId: a.contractorId,
      contractorName: a.contractor.name,
      contractorCompany: a.contractor.company,
      contractorStatus: a.contractor.status,
      projectId: a.projectId,
      taskIds: a.taskIds,
      agreedCost: a.agreedCost,
      progress: a.progress,
      agreementStatus: ap?.status ?? 'pending',
      agreementComments: ap?.comments ?? null,
      agreementReviewedAt: ap?.reviewedAt ?? null,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    };
  });
}

export async function createProjectAssignment(input: {
  caller: Caller;
  projectId: string;
  data: {
    contractorId: string;
    agreedCost?: number;
    progress?: number;
    taskIds?: string[];
  };
}): Promise<any> {
  assertAdmin(input.caller.role);
  await assertProjectInOrg(input.caller, input.projectId);

  if (!input.data.contractorId) throw new Error('CONTRACTOR_ID_REQUIRED');

  const contractor = await prisma.contractor.findFirst({
    where: {
      id: input.data.contractorId,
      organizationId: input.caller.organizationId,
    },
    select: { id: true, status: true, userId: true, name: true },
  });
  if (!contractor) throw new Error('CONTRACTOR_NOT_FOUND');
  if (contractor.status === 'inactive') throw new Error('CONTRACTOR_INACTIVE');

  const existing = await prisma.contractorAssignment.findFirst({
    where: {
      projectId: input.projectId,
      contractorId: input.data.contractorId,
    },
  });
  if (existing) throw new Error('ALREADY_ASSIGNED');

  const assignment = await prisma.contractorAssignment.create({
    data: {
      organizationId: input.caller.organizationId,
      contractorId: input.data.contractorId,
      projectId: input.projectId,
      taskIds: input.data.taskIds ?? [],
      agreedCost: input.data.agreedCost,
      progress: input.data.progress ?? 0,
    },
    include: {
      contractor: { select: { id: true, name: true, company: true } },
    },
  });

  // Create Pending Agreement
  await prisma.approval.create({
    data: {
      organizationId: input.caller.organizationId,
      resourceType: AGREEMENT_RESOURCE,
      resourceId: assignment.id,
      stage: 'contractor_acceptance',
      status: 'pending',
    },
  });

  // Send Notification
  if (contractor.userId) {
    await prisma.notification.create({
      data: {
        organizationId: input.caller.organizationId,
        userId: contractor.userId,
        type: 'CONTRACTOR_ASSIGNED',
        title: `New project offer: ${assignment.contractor.name}`,
        resourceType: AGREEMENT_RESOURCE,
        resourceId: assignment.id,
      },
    });
  }

  await logActivity({
    organizationId: input.caller.organizationId,
    actorId: input.caller.userId,
    action: AuditAction.CONTRACTOR_ASSIGNED,
    resourceType: 'ContractorAssignment',
    resourceId: assignment.id,
    metadata: {
      projectId: input.projectId,
      contractorName: assignment.contractor.name,
    },
  });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.PROJECT_UPDATED,
    { projectId: input.projectId, assignmentCreated: assignment }
  );

  return assignment;
}

export async function updateProjectAssignment(input: {
  caller: Caller;
  assignmentId: string;
  data: {
    agreedCost?: number | null;
    progress?: number;
    taskIds?: string[];
  };
}): Promise<any> {
  assertAdmin(input.caller.role);

  const existing = await prisma.contractorAssignment.findFirst({
    where: {
      id: input.assignmentId,
      organizationId: input.caller.organizationId,
    },
    include: { project: { select: { id: true } } },
  });
  if (!existing) throw new Error('ASSIGNMENT_NOT_FOUND');

  if (
    input.data.progress !== undefined &&
    (input.data.progress < 0 || input.data.progress > 100)
  ) {
    throw new Error('INVALID_PROGRESS');
  }

  const updated = await prisma.contractorAssignment.update({
    where: { id: input.assignmentId },
    data: {
      ...(input.data.agreedCost !== undefined ? { agreedCost: input.data.agreedCost } : {}),
      ...(input.data.progress !== undefined ? { progress: input.data.progress } : {}),
      ...(input.data.taskIds !== undefined ? { taskIds: input.data.taskIds } : {}),
    },
  });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.PROJECT_UPDATED,
    { projectId: existing.projectId, assignmentUpdated: updated }
  );

  return updated;
}

export async function deleteProjectAssignment(input: {
  caller: Caller;
  assignmentId: string;
}): Promise<{ success: boolean }> {
  assertAdmin(input.caller.role);

  const existing = await prisma.contractorAssignment.findFirst({
    where: {
      id: input.assignmentId,
      organizationId: input.caller.organizationId,
    },
    include: { project: { select: { id: true } } },
  });
  if (!existing) throw new Error('ASSIGNMENT_NOT_FOUND');

  const pendingInvoices = await prisma.invoice.count({
    where: {
      contractorId: existing.contractorId,
      projectId: existing.projectId,
      status: 'pending',
    },
  });
  if (pendingInvoices > 0) throw new Error('HAS_PENDING_INVOICES');

  await prisma.approval.deleteMany({
    where: {
      organizationId: input.caller.organizationId,
      resourceType: AGREEMENT_RESOURCE,
      resourceId: input.assignmentId,
    },
  });

  await prisma.contractorAssignment.delete({ where: { id: input.assignmentId } });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.PROJECT_UPDATED,
    { projectId: existing.projectId, assignmentDeletedId: input.assignmentId }
  );

  return { success: true };
}

// ═════════════════════════════════════════════════════════════════════
// CONTRACTOR AGREEMENTS (Contractor-side accept/reject)
// ═════════════════════════════════════════════════════════════════════

export async function listMyAgreements(input: { caller: Caller }): Promise<any[]> {
  // Allow Contractors, Site Engineers, and PMs to check for offers
  const allowedRoles = [Role.CONTRACTOR, Role.SITE_ENGINEER, Role.PROJECT_MANAGER];
  if (!allowedRoles.includes(input.caller.role as any)) throw new Error('FORBIDDEN');

  const own = await findOwnContractor(input.caller);
  
  // If they are an Engineer/PM who doesn't have a Contractor profile, 
  // we still need to find assignments where they are the linked user.
  const assignments = await prisma.contractorAssignment.findMany({
    where: { 
      organizationId: input.caller.organizationId,
      ...(own ? { contractorId: own.id } : { contractor: { userId: input.caller.userId } })
    },
    include: {
      project: { select: { id: true, name: true, location: true, status: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  if (assignments.length === 0) return [];

  const approvals = await prisma.approval.findMany({
    where: {
      organizationId: input.caller.organizationId,
      resourceType: AGREEMENT_RESOURCE,
      resourceId: { in: assignments.map((a) => a.id) },
    },
    orderBy: { createdAt: 'desc' },
  });
  
  const apMap = new Map<string, (typeof approvals)[number]>();
  for (const ap of approvals) {
    if (!apMap.has(ap.resourceId)) apMap.set(ap.resourceId, ap);
  }

  return assignments.map((a) => {
    const ap = apMap.get(a.id);
    return {
      id: a.id,
      projectId: a.projectId,
      projectName: a.project.name,
      projectLocation: a.project.location,
      projectStatus: a.project.status,
      agreedCost: a.agreedCost,
      progress: a.progress,
      taskIds: a.taskIds,
      agreementStatus: ap?.status ?? 'pending',
      agreementComments: ap?.comments ?? null,
      agreementReviewedAt: ap?.reviewedAt ?? null,
      createdAt: a.createdAt,
    };
  });
}

export async function acceptAgreement(input: {
  caller: Caller;
  assignmentId: string;
}): Promise<any> {
  // Allow Contractors, Site Engineers, and PMs
  const allowedRoles = [Role.CONTRACTOR, Role.SITE_ENGINEER, Role.PROJECT_MANAGER];
  if (!allowedRoles.includes(input.caller.role as any)) throw new Error('FORBIDDEN');
  
  const own = await findOwnContractor(input.caller);
  
  const assignment = await prisma.contractorAssignment.findFirst({
    where: {
      id: input.assignmentId,
      organizationId: input.caller.organizationId,
      ...(own ? { contractorId: own.id } : { contractor: { userId: input.caller.userId } })
    },
  });
  if (!assignment) throw new Error('ASSIGNMENT_NOT_FOUND');

  let approval = await prisma.approval.findFirst({
    where: {
      organizationId: input.caller.organizationId,
      resourceType: AGREEMENT_RESOURCE,
      resourceId: assignment.id,
      status: 'pending',
    },
    orderBy: { createdAt: 'desc' },
  });

  // FALLBACK: If no pending approval exists (e.g. old data), create one now
  if (!approval) {
    approval = await prisma.approval.create({
      data: {
        organizationId: input.caller.organizationId,
        resourceType: AGREEMENT_RESOURCE,
        resourceId: assignment.id,
        stage: 'contractor_acceptance',
        status: 'approved', // Auto-approve since they are accepting now
        reviewerId: input.caller.userId,
        reviewedAt: new Date(),
        comments: 'Accepted by contractor (auto-recovered)',
      },
    });
  } else {
    // Normal update path
    approval = await prisma.approval.update({
      where: { id: approval.id },
      data: {
        status: 'approved',
        reviewerId: input.caller.userId,
        reviewedAt: new Date(),
        comments: 'Accepted by contractor',
      },
    });
  }

  await logActivity({
    organizationId: input.caller.organizationId,
    actorId: input.caller.userId,
    action: AuditAction.APPROVAL_APPROVED,
    resourceType: AGREEMENT_RESOURCE,
    resourceId: assignment.id,
    metadata: { projectId: assignment.projectId, decision: 'accepted' },
  });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.PROJECT_UPDATED,
    { projectId: assignment.projectId, agreementAccepted: { assignmentId: assignment.id } }
  );

  return approval;
}

export async function rejectAgreement(input: {
  caller: Caller;
  assignmentId: string;
  reason?: string;
}): Promise<any> {
  // Allow Contractors, Site Engineers, and PMs
  const allowedRoles = [Role.CONTRACTOR, Role.SITE_ENGINEER, Role.PROJECT_MANAGER];
  if (!allowedRoles.includes(input.caller.role as any)) throw new Error('FORBIDDEN');

  const own = await findOwnContractor(input.caller);

  const assignment = await prisma.contractorAssignment.findFirst({
    where: {
      id: input.assignmentId,
      organizationId: input.caller.organizationId,
      ...(own ? { contractorId: own.id } : { contractor: { userId: input.caller.userId } })
    },
  });
  if (!assignment) throw new Error('ASSIGNMENT_NOT_FOUND');

  const approval = await prisma.approval.findFirst({
    where: {
      organizationId: input.caller.organizationId,
      resourceType: AGREEMENT_RESOURCE,
      resourceId: assignment.id,
      status: 'pending',
    },
    orderBy: { createdAt: 'desc' },
  });
  if (!approval) throw new Error('NO_PENDING_AGREEMENT');

  const updated = await prisma.approval.update({
    where: { id: approval.id },
    data: {
      status: 'rejected',
      reviewerId: input.caller.userId,
      reviewedAt: new Date(),
      comments: input.reason?.trim() || 'Rejected by contractor',
    },
  });

  await prisma.contractorAssignment.delete({ where: { id: assignment.id } });

  await logActivity({
    organizationId: input.caller.organizationId,
    actorId: input.caller.userId,
    action: AuditAction.APPROVAL_REJECTED,
    resourceType: AGREEMENT_RESOURCE,
    resourceId: assignment.id,
    metadata: { projectId: assignment.projectId, reason: input.reason ?? null },
  });

  getIO().to(rooms.org(input.caller.organizationId)).emit(
    SOCKET_EVENTS.PROJECT_UPDATED,
    { projectId: assignment.projectId, agreementRejected: { assignmentId: assignment.id } }
  );

  return updated;
}

// ─── Private helpers ─────────────────────────────────────────────────
async function assertProjectInOrg(caller: Caller, projectId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, organizationId: caller.organizationId },
    select: { id: true },
  });
  if (!project) throw new Error('PROJECT_NOT_FOUND');
}