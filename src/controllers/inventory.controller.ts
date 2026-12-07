import { type Request, type Response } from 'express';
import * as invService from '../services/inventory.service';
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

export async function listInventory(req: Request, res: Response) {
  try {
    const result = await invService.listInventory({
      caller: caller(req),
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    return res.json(result);
  } catch (err) {
    return handleError(err, res);
  }
}

export async function createInventoryItem(req: Request, res: Response) {
  try {
    const item = await invService.createInventoryItem({
      caller: caller(req),
      data: {
        name: req.body?.name,
        unit: req.body?.unit,
        totalQuantity: Number(req.body?.totalQuantity),
      },
    });
    return res.status(201).json({ item });
  } catch (err) {
    return handleError(err, res);
  }
}

export async function listMaterialRequests(req: Request, res: Response) {
  try {
    const result = await invService.listMaterialRequests({
      caller: caller(req),
      status: req.query.status as any,
      projectId: typeof req.query.projectId === 'string' ? req.query.projectId : undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    return res.json(result);
  } catch (err) {
    return handleError(err, res);
  }
}

export async function createMaterialRequest(req: Request, res: Response) {
  try {
    const result = await invService.createMaterialRequest({
      caller: caller(req),
      data: {
        itemId: req.body?.itemId,
        projectId: req.body?.projectId,
        requestedQuantity: Number(req.body?.requestedQuantity),
      },
    });
    return res.status(201).json(result);
  } catch (err) {
    return handleError(err, res);
  }
}

export async function reviewMaterialRequest(req: Request, res: Response) {
  try {
    const { requestId } = req.params;
    if (typeof requestId !== 'string' || !requestId) {
      return res.status(400).json({ error: 'REQUEST_ID_REQUIRED' });
    }
    const action = req.body?.action as 'approve' | 'reject';
    if (action !== 'approve' && action !== 'reject') {
      return res.status(400).json({ error: 'INVALID_ACTION' });
    }
    const result = await invService.reviewMaterialRequest({
      caller: caller(req),
      requestId,
      action,
    });
    return res.json(result);
  } catch (err) {
    return handleError(err, res);
  }
}

function handleError(err: unknown, res: Response) {
  const msg = err instanceof Error ? err.message : 'UNKNOWN_ERROR';
  const map: Record<string, number> = {
    FORBIDDEN: 403,
    NAME_REQUIRED: 400,
    UNIT_REQUIRED: 400,
    INVALID_QUANTITY: 400,
    ITEM_NOT_FOUND: 404,
    PROJECT_NOT_FOUND: 404,
    REQUEST_NOT_FOUND: 404,
    ALREADY_REVIEWED: 409,
    INSUFFICIENT_STOCK: 409,
    INVALID_ACTION: 400,
    REQUEST_ID_REQUIRED: 400,
    ITEM_ID_REQUIRED: 400,
  };
  return res.status(map[msg] ?? 500).json({ error: msg });
}
export async function updateInventoryItem(req: Request, res: Response) {
  try {
    const { itemId } = req.params;
    if (typeof itemId !== 'string' || !itemId) {
      return res.status(400).json({ error: 'ITEM_ID_REQUIRED' });
    }
    const item = await invService.updateInventoryItem({
      caller: caller(req),
      itemId,
      data: {
        name: req.body?.name,
        unit: req.body?.unit,
        totalQuantity: req.body?.totalQuantity !== undefined ? Number(req.body.totalQuantity) : undefined,
        availableQuantity: req.body?.availableQuantity !== undefined ? Number(req.body.availableQuantity) : undefined,
        reservedQuantity: req.body?.reservedQuantity !== undefined ? Number(req.body.reservedQuantity) : undefined,
        consumedQuantity: req.body?.consumedQuantity !== undefined ? Number(req.body.consumedQuantity) : undefined,
      },
    });
    return res.json({ item });
  } catch (err) {
    return handleError(err, res);
  }
}