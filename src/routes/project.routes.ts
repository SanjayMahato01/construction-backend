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
import * as projectController from '../controllers/project.controller';

const router = Router();

// 🔒 Auth for every route
router.use(authGuard);

// ─── Contractor agreements (MUST be before /:projectId) ─────────────
router.get('/my-agreements', projectController.listMyAgreements);
router.post(
  '/agreements/:assignmentId/accept',
  requireRole(Role.CONTRACTOR),
  projectController.acceptAgreement
);
router.post(
  '/agreements/:assignmentId/reject',
  requireRole(Role.CONTRACTOR),
  projectController.rejectAgreement
);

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
  updateMilestone
);

router.delete(
  '/milestones/:milestoneId',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  deleteMilestone
);

// ─── Members ─────────────────────────────────────────────────────────
router.get('/:projectId/members', projectController.listProjectMembers);
router.post(
  '/:projectId/members',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  projectController.addProjectMember
);
router.delete(
  '/:projectId/members/:memberId',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  projectController.removeProjectMember
);

// ─── Contractor assignments (admin) ──────────────────────────────────
router.get('/:projectId/assignments', projectController.listProjectAssignments);
router.post(
  '/:projectId/assignments',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  projectController.createProjectAssignment
);
router.patch(
  '/assignments/:assignmentId',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  projectController.updateProjectAssignment
);
router.delete(
  '/assignments/:assignmentId',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  projectController.deleteProjectAssignment
);

export default router;