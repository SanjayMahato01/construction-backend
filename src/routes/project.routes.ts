import { Router } from 'express';
import {
  listProjects,
  getProject,
  createProject,
  updateProject,
  deleteProject,
  listPhases,
  createPhase,
  updatePhase,
  deletePhase,
  listMilestones,
  createMilestone,
  updateMilestone,
  deleteMilestone,
} from '../controllers/project.controller';
import { authGuard, requireRole } from '../middleware/auth.middleware';
import { Role } from '../constants/role';

const router = Router();

// 🔒 Auth for every route
router.use(authGuard);

// ─── Projects ────────────────────────────────────────────────────────
router.get('/', listProjects);
router.get('/:projectId', getProject);

router.post(
  '/',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  createProject
);

router.patch(
  '/:projectId',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  updateProject
);

router.delete(
  '/:projectId',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN),
  deleteProject
);

// ─── Phases (nested) ─────────────────────────────────────────────────
router.get('/:projectId/phases', listPhases);

router.post(
  '/:projectId/phases',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  createPhase
);

// Phase update/delete uses a **standalone** route since the phase id is global
router.patch(
  '/phases/:phaseId',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  updatePhase
);

router.delete(
  '/phases/:phaseId',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  deletePhase
);

// ─── Milestones (nested) ─────────────────────────────────────────────
router.get('/:projectId/milestones', listMilestones);

router.post(
  '/:projectId/milestones',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  createMilestone
);

router.patch(
  '/milestones/:milestoneId',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  updateMilestone
);

router.delete(
  '/milestones/:milestoneId',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  deleteMilestone
);

export default router;