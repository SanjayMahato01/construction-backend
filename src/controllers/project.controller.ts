import { type Request,type Response } from 'express';
import * as projService from '../services/project.service';
import type { JwtPayload } from '../utils/jwt';
import { Role } from '../constants/role';

function caller(req: Request) {
  const c = req.user as JwtPayload;
  return {
    userId: c.userId,
    organizationId: c.organizationId,
    role: c.role as Role,
  };
}

// ─── Projects ────────────────────────────────────────────────────────
export async function listProjects(req: Request, res: Response) {
  try {
    const result = await projService.listProjects({
      caller: caller(req),
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      status: req.query.status as any,
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      sortBy: req.query.sortBy as any,
      sortOrder: req.query.sortOrder as any,
    });
    return res.json(result);
  } catch (err) {
    return handleError(err, res);
  }
}

export async function getProject(req: Request, res: Response) {
  try {
    const { projectId } = req.params;
    if (typeof projectId !== 'string' || !projectId) {
      return res.status(400).json({ error: 'PROJECT_ID_REQUIRED' });
    }
    const project = await projService.getProject({
      caller: caller(req),
      projectId,
    });
    return res.json({ project });
  } catch (err) {
    return handleError(err, res);
  }
}

export async function createProject(req: Request, res: Response) {
  try {
    const project = await projService.createProject({
      caller: caller(req),
      data: {
        name: req.body?.name,
        location: req.body?.location,
        description: req.body?.description,
        budget: req.body?.budget !== undefined ? Number(req.body.budget) : undefined,
        startDate: req.body?.startDate,
        expectedEndDate: req.body?.expectedEndDate,
        status: req.body?.status,
        managerId: req.body?.managerId,
      },
    });
    return res.status(201).json({ project });
  } catch (err) {
    return handleError(err, res);
  }
}

export async function updateProject(req: Request, res: Response) {
  try {
    const { projectId } = req.params;
    if (typeof projectId !== 'string' || !projectId) {
      return res.status(400).json({ error: 'PROJECT_ID_REQUIRED' });
    }
    const project = await projService.updateProject({
      caller: caller(req),
      projectId,
      data: {
        name: req.body?.name,
        location: req.body?.location,
        description: req.body?.description,
        budget: req.body?.budget !== undefined ? Number(req.body.budget) : undefined,
        startDate: req.body?.startDate,
        expectedEndDate: req.body?.expectedEndDate,
        status: req.body?.status,
        managerId: req.body?.managerId,
      },
    });
    return res.json({ project });
  } catch (err) {
    return handleError(err, res);
  }
}

export async function deleteProject(req: Request, res: Response) {
  try {
    const { projectId } = req.params;
    if (typeof projectId !== 'string' || !projectId) {
      return res.status(400).json({ error: 'PROJECT_ID_REQUIRED' });
    }
    const result = await projService.deleteProject({
      caller: caller(req),
      projectId,
    });
    return res.json(result);
  } catch (err) {
    return handleError(err, res);
  }
}

// ─── Phases ──────────────────────────────────────────────────────────
export async function listPhases(req: Request, res: Response) {
  try {
    const { projectId } = req.params;
    if (typeof projectId !== 'string' || !projectId) {
      return res.status(400).json({ error: 'PROJECT_ID_REQUIRED' });
    }
    const phases = await projService.listPhases({
      caller: caller(req),
      projectId,
    });
    return res.json({ data: phases });
  } catch (err) {
    return handleError(err, res);
  }
}

export async function createPhase(req: Request, res: Response) {
  try {
    const { projectId } = req.params;
    if (typeof projectId !== 'string' || !projectId) {
      return res.status(400).json({ error: 'PROJECT_ID_REQUIRED' });
    }
    const phase = await projService.createPhase({
      caller: caller(req),
      projectId,
      data: {
        name: req.body?.name,
        sequence: req.body?.sequence !== undefined ? Number(req.body.sequence) : undefined,
        status: req.body?.status,
      },
    });
    return res.status(201).json({ phase });
  } catch (err) {
    return handleError(err, res);
  }
}

export async function updatePhase(req: Request, res: Response) {
  try {
    const { phaseId } = req.params;
    if (typeof phaseId !== 'string' || !phaseId) {
      return res.status(400).json({ error: 'PHASE_ID_REQUIRED' });
    }
    const phase = await projService.updatePhase({
      caller: caller(req),
      phaseId,
      data: {
        name: req.body?.name,
        sequence: req.body?.sequence !== undefined ? Number(req.body.sequence) : undefined,
        status: req.body?.status,
      },
    });
    return res.json({ phase });
  } catch (err) {
    return handleError(err, res);
  }
}

export async function deletePhase(req: Request, res: Response) {
  try {
    const { phaseId } = req.params;
    if (typeof phaseId !== 'string' || !phaseId) {
      return res.status(400).json({ error: 'PHASE_ID_REQUIRED' });
    }
    const result = await projService.deletePhase({
      caller: caller(req),
      phaseId,
    });
    return res.json(result);
  } catch (err) {
    return handleError(err, res);
  }
}

// ─── Milestones ──────────────────────────────────────────────────────
export async function listMilestones(req: Request, res: Response) {
  try {
    const { projectId } = req.params;
    if (typeof projectId !== 'string' || !projectId) {
      return res.status(400).json({ error: 'PROJECT_ID_REQUIRED' });
    }
    const milestones = await projService.listMilestones({
      caller: caller(req),
      projectId,
      phaseId: typeof req.query.phaseId === 'string' ? req.query.phaseId : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
    });
    return res.json({ data: milestones });
  } catch (err) {
    return handleError(err, res);
  }
}

export async function createMilestone(req: Request, res: Response) {
  try {
    const { projectId } = req.params;
    if (typeof projectId !== 'string' || !projectId) {
      return res.status(400).json({ error: 'PROJECT_ID_REQUIRED' });
    }
    const milestone = await projService.createMilestone({
      caller: caller(req),
      projectId,
      data: {
        title: req.body?.title,
        phaseId: req.body?.phaseId,
        dueDate: req.body?.dueDate,
        status: req.body?.status,
      },
    });
    return res.status(201).json({ milestone });
  } catch (err) {
    return handleError(err, res);
  }
}

export async function updateMilestone(req: Request, res: Response) {
  try {
    const { milestoneId } = req.params;
    if (typeof milestoneId !== 'string' || !milestoneId) {
      return res.status(400).json({ error: 'MILESTONE_ID_REQUIRED' });
    }
    const milestone = await projService.updateMilestone({
      caller: caller(req),
      milestoneId,
      data: {
        title: req.body?.title,
        phaseId: req.body?.phaseId,
        dueDate: req.body?.dueDate,
        status: req.body?.status,
      },
    });
    return res.json({ milestone });
  } catch (err) {
    return handleError(err, res);
  }
}

export async function deleteMilestone(req: Request, res: Response) {
  try {
    const { milestoneId } = req.params;
    if (typeof milestoneId !== 'string' || !milestoneId) {
      return res.status(400).json({ error: 'MILESTONE_ID_REQUIRED' });
    }
    const result = await projService.deleteMilestone({
      caller: caller(req),
      milestoneId,
    });
    return res.json(result);
  } catch (err) {
    return handleError(err, res);
  }
}

// ─── Error mapping ───────────────────────────────────────────────────
function handleError(err: unknown, res: Response) {
  const msg = err instanceof Error ? err.message : 'UNKNOWN_ERROR';
  const map: Record<string, number> = {
    FORBIDDEN: 403,
    PROJECT_NOT_FOUND: 404,
    PHASE_NOT_FOUND: 404,
    MILESTONE_NOT_FOUND: 404,
    MANAGER_NOT_FOUND: 404,
    NAME_REQUIRED: 400,
    TITLE_REQUIRED: 400,
    PROJECT_ID_REQUIRED: 400,
    PHASE_ID_REQUIRED: 400,
    MILESTONE_ID_REQUIRED: 400,
  };
  if (map[msg]) return res.status(map[msg]).json({ error: msg });
  console.error('[project.controller]', err);
  return res.status(500).json({ error: msg });
}