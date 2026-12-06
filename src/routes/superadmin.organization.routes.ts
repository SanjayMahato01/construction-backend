import { Router } from 'express';
import {
  listOrganizations,
  getOrganization,
  createOrganization,
  updateOrganization,
  deleteOrganization,
} from '../controllers/organization.controller';
import { authGuard, requireRole } from '../middleware/auth.middleware';
import { Role } from '../constants/role';
import { listOrganizationUsers } from '../controllers/organization.controller';

const router = Router();

// All routes: authenticated + SUPER_ADMIN only
router.use(authGuard, requireRole(Role.SUPER_ADMIN));

// GET /superadmin/organizations?search=&page=&limit=&sortBy=&sortOrder=
router.get('/', listOrganizations);

// GET /superadmin/organizations/:organizationId
router.get('/:organizationId', getOrganization);

// POST /superadmin/organizations
router.post('/', createOrganization);

// PATCH /superadmin/organizations/:organizationId
router.patch('/:organizationId', updateOrganization);

// DELETE /superadmin/organizations/:organizationId
router.delete('/:organizationId', deleteOrganization);

router.get('/users/:organizationId', listOrganizationUsers);

export default router;