// src/controllers/invoice.controller.ts
import type { Request, Response, NextFunction } from "express";
import * as service from "../services/invoice.service";
import type { Role } from "../constants/role";

// ─── Caller helper ──────────────────────────────────────────────────
// Works with either authGuard payload:
//   { id, organizationId, role }       ← older
//   { userId, organizationId, role }   ← JWT
function caller(req: Request) {
  const u = (req as any).user ?? {};
  const userId = u.id ?? u.userId;
  const organizationId = u.organizationId ?? u.orgId;
  const role = u.role as Role;

  if (!userId || !organizationId || !role) {
    throw new Error("AUTH_CONTEXT_MISSING");
  }
  return {
    userId: String(userId),
    organizationId: String(organizationId),
    role,
  };
}

// ─── Param helper (Express 5: params can be string | string[]) ──────
function param(req: Request, key: string): string {
  const v = (req.params as Record<string, string | string[]>)[key];
  return Array.isArray(v) ? v[0] ?? "" : v ?? "";
}

// ─── GET /api/invoices ──────────────────────────────────────────────
export async function listInvoices(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const data = await service.listInvoices({
      caller: caller(req),
      status: req.query.status as string | undefined,
      projectId: req.query.projectId as string | undefined,
      search: req.query.search as string | undefined,
    });
    res.json({ data });
  } catch (err) {
    next(err);
  }
}

// ─── GET /api/invoices/:invoiceId ───────────────────────────────────
export async function getInvoice(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const invoice = await service.getInvoice({
      caller: caller(req),
      invoiceId: param(req, "invoiceId"),
    });
    res.json(invoice);
  } catch (err) {
    next(err);
  }
}

// ─── POST /api/invoices ─────────────────────────────────────────────
export async function createInvoice(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const invoice = await service.createInvoice({
      caller: caller(req),
      data: {
        projectId: req.body?.projectId,
        amount: req.body?.amount,
        documentId: req.body?.documentId ?? null,
        contractorId: req.body?.contractorId,
      },
    });
    res.status(201).json(invoice);
  } catch (err) {
    next(err);
  }
}

// ─── PATCH /api/invoices/:invoiceId/status ──────────────────────────
export async function updateInvoiceStatus(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await service.updateInvoiceStatus({
      caller: caller(req),
      invoiceId: param(req, "invoiceId"),
      status: req.body?.status,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
}

// ─── PATCH /api/invoices/:invoiceId ─────────────────────────────────
export async function updateInvoice(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const invoice = await service.updateInvoice({
      caller: caller(req),
      invoiceId: param(req, "invoiceId"),
      data: {
        amount:
          req.body?.amount !== undefined
            ? Number(req.body.amount)
            : undefined,
        documentId:
          req.body?.documentId !== undefined
            ? req.body.documentId
            : undefined,
      },
    });
    res.json(invoice);
  } catch (err) {
    next(err);
  }
}

// ─── DELETE /api/invoices/:invoiceId ────────────────────────────────
export async function deleteInvoice(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await service.deleteInvoice({
      caller: caller(req),
      invoiceId: param(req, "invoiceId"),
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
}

// ─── GET /api/invoices/contractors ──────────────────────────────────
export async function listContractors(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const data = await service.listContractorsForInvoice({
      caller: caller(req),
      projectId: req.query.projectId as string | undefined,
    });
    res.json({ data });
  } catch (err) {
    next(err);
  }
}