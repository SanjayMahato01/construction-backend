import { Router } from 'express';
import {
  login,
  logout,
  impersonate,
  stopImpersonate,
  me,
} from '../controllers/auth.controller';
import { authGuard, requireRole } from '../middleware/auth.middleware';
import { Role } from '../constants/role';

const router = Router();

// Public
router.post('/login', login);


router.post('/logout', authGuard, logout);
router.get('/me', authGuard, me);
router.post('/impersonate/stop', authGuard, stopImpersonate);

// Super admin only
router.post(
  '/impersonate/:userId',
  authGuard,
  requireRole(Role.SUPER_ADMIN),
  impersonate
);

export default router;