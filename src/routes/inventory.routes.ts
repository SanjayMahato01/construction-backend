import { Router } from 'express';
import {
  listInventory,
  createInventoryItem,
  listMaterialRequests,
  createMaterialRequest,
  reviewMaterialRequest,
  updateInventoryItem,
} from '../controllers/inventory.controller';
import { authGuard, requireRole } from '../middleware/auth.middleware';
import { Role } from '../constants/role';

const router = Router();
router.use(authGuard);

// Inventory — everyone can view; only admin/PM can create
router.get('/', listInventory);
router.post(
  '/',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  createInventoryItem
);
router.patch(
  '/:itemId',
  authGuard,
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  updateInventoryItem
);
// Material requests — anyone can submit; only admin/PM can review
router.get('/requests', listMaterialRequests);
router.post('/requests', createMaterialRequest);   // no requireRole → any authenticated user
router.patch(
  '/requests/:requestId/review',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  reviewMaterialRequest
);

export default router;