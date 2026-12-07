import { Router } from 'express';
import { authGuard, requireRole } from '../middleware/auth.middleware';
import { Role } from '../constants/role';
import {
  listContractors,
  getContractor,
  createContractor,
  updateContractor,
} from '../services/contractor.service';

const router = Router();
router.use(authGuard);

// Everyone in the org can hit GET — service scopes the rows by role.
router.get('/', async (req, res) => {
  try {
    const caller = (req as any).user as { userId: string; organizationId: string; role: Role };
    const result = await listContractors({
      caller,
      search: req.query.search as string | undefined,
      status: (req.query.status as any) ?? 'all',
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      sortBy: req.query.sortBy as any,
      sortOrder: req.query.sortOrder as any,
    });
    res.json(result);
  } catch (e: any) {
    res.status(e.message === 'FORBIDDEN' ? 403 : 400).json({ error: e.message });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const caller = (req as any).user;
    const result = await getContractor({ caller, contractorId: req.params.id });
    res.json(result);
  } catch (e: any) {
    const code = e.message === 'FORBIDDEN' ? 403 : e.message === 'CONTRACTOR_NOT_FOUND' ? 404 : 400;
    res.status(code).json({ error: e.message });
  }
});

router.post(
  '/',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  async (req, res) => {
    try {
      const caller = (req as any).user;
      const created = await createContractor({ caller, data: req.body });
      res.status(201).json({ contractor: created });
    } catch (e: any) {
      res.status(e.message === 'FORBIDDEN' ? 403 : 400).json({ error: e.message });
    }
  }
);

router.patch(
  '/:id',
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  async (req, res) => {
    try {
      const caller = (req as any).user;
      const updated = await updateContractor({
        caller,
        contractorId: req.params.id as string,
        data: req.body,
      });
      res.json({ contractor: updated });
    } catch (e: any) {
      const code = e.message === 'FORBIDDEN' ? 403 : e.message === 'CONTRACTOR_NOT_FOUND' ? 404 : 400;
      res.status(code).json({ error: e.message });
    }
  }
);

export default router;