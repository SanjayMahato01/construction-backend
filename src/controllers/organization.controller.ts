import {type Request,type Response } from 'express';
import * as orgService from '../services/organization.service';
import {type JwtPayload } from '../utils/jwt';

// ─── GET /superadmin/organizations?search=&page=&limit=&status ────────
export async function listOrganizations(req: Request, res: Response) {
  try {
    const result = await orgService.listOrganizations({
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      status: req.query.status as 'active' | 'inactive' | undefined,
      sortBy: (req.query.sortBy as 'name' | 'createdAt' | 'updatedAt') ?? 'createdAt',
      sortOrder: (req.query.sortOrder as 'asc' | 'desc') ?? 'desc',
    });
    return res.json(result);
  } catch (err) {
    return handleError(err, res);
  }
}

// ─── GET /superadmin/organizations/:organizationId ───────────────────
export async function getOrganization(req: Request, res: Response) {
  try {
    const org = await orgService.getOrganizationById(req.params.organizationId as string);
    return res.json({ organization: org });
  } catch (err) {
    return handleError(err, res);
  }
}

// ─── POST /superadmin/organizations ──────────────────────────────────
export async function createOrganization(req: Request, res: Response) {
  try {
    const caller = req.user as JwtPayload; // set by authGuard
    const org = await orgService.createOrganization({
      data: req.body,
      actorId: caller.userId,
    });
    return res.status(201).json({ organization: org });
  } catch (err) {
    return handleError(err, res);
  }
}

// ─── PATCH /superadmin/organizations/:organizationId ─────────────────
export async function updateOrganization(req: Request, res: Response) {
  try {
    const caller = req.user as JwtPayload;
    const org = await orgService.updateOrganization({
      organizationId: req.params.organizationId as string,
      actorId: caller.userId,
      data: req.body,
    });
    return res.json({ organization: org });
  } catch (err) {
    return handleError(err, res);
  }
}

// ─── DELETE /superadmin/organizations/:organizationId ────────────────
export async function deleteOrganization(req: Request, res: Response) {
  try {
    const caller = req.user as JwtPayload;

    // 👇 narrow: destructure + type guard
    const { organizationId } = req.params;
    if (typeof organizationId !== 'string' || !organizationId) {
      return res.status(400).json({ error: 'ORGANIZATION_ID_REQUIRED' });
    }

    const result = await orgService.deleteOrganization({
      organizationId,                               // now `string`
      actorId: caller.userId,
      actorOrganizationId: caller.organizationId,   // already `string` on JwtPayload
    });

    return res.json(result);
  } catch (err) {
    return handleError(err, res);
  }
}

// ─── Error mapping ───────────────────────────────────────────────────
function handleError(err: unknown, res: Response) {
  const msg = err instanceof Error ? err.message : 'UNKNOWN_ERROR';

  switch (msg) {
    case 'ORGANIZATION_NOT_FOUND':
      return res.status(404).json({ error: msg });
    case 'ORGANIZATION_HAS_USERS':
      return res.status(409).json({ error: msg });
    case 'NAME_REQUIRED':
      return res.status(400).json({ error: msg });
    default:
      // eslint-disable-next-line no-console
      console.error('[organization]', err);
      return res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
  }
}

export async function listOrganizationUsers(req: Request, res: Response) {
  try {
    const { organizationId } = req.params;
    if (typeof organizationId !== 'string' || !organizationId) {
      return res.status(400).json({ error: 'ORGANIZATION_ID_REQUIRED' });
    }

    const result = await orgService.listOrganizationUsers({
      organizationId,
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });

    return res.json(result);
  } catch (err) {
    return handleError(err, res);
  }
}