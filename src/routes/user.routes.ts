import { Router } from 'express';
import {
  listUsers,
  createUser,
  updateUserRole,
  getUser,
  updateUser,
} from '../controllers/user.controller';
import { authGuard, requireRole } from '../middleware/auth.middleware';
import { Role } from '../constants/role';

const router = Router();

router.use(authGuard);

router.get(
  '/',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  listUsers
);

router.post(
  '/',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  createUser
);

router.patch(
  '/:userId/role',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN),
  updateUserRole
);

router.get(
  '/:userId',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  getUser
);

router.patch(
  '/:userId',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  updateUser
);

export default router;