// src/controllers/expense.controller.ts
import type { Request, Response, NextFunction } from "express";
import * as service from "../services/expense.service";
import type { Role } from "../constants/role";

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

function param(req: Request, key: string): string {
  const v = (req.params as Record<string, string | string[]>)[key];
  return Array.isArray(v) ? v[0] ?? "" : v ?? "";
}

export async function listExpenses(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const data = await service.listExpenses({
      caller: caller(req),
      projectId: req.query.projectId as string | undefined,
      category: req.query.category as string | undefined,
      search: req.query.search as string | undefined,
    });
    res.json({ data });
  } catch (err) {
    next(err);
  }
}

export async function getExpense(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const expense = await service.getExpense({
      caller: caller(req),
      expenseId: param(req, "expenseId"),
    });
    res.json(expense);
  } catch (err) {
    next(err);
  }
}

export async function createExpense(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const expense = await service.createExpense({
      caller: caller(req),
      data: {
        projectId: req.body?.projectId,
        category: req.body?.category,
        amount: Number(req.body?.amount),
        note: req.body?.note,
        date: req.body?.date,
        sourceType: req.body?.sourceType ?? null,
        sourceId: req.body?.sourceId ?? null,
      },
    });
    res.status(201).json(expense);
  } catch (err) {
    next(err);
  }
}

export async function updateExpense(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const expense = await service.updateExpense({
      caller: caller(req),
      expenseId: param(req, "expenseId"),
      data: {
        category: req.body?.category,
        amount:
          req.body?.amount !== undefined
            ? Number(req.body.amount)
            : undefined,
        date: req.body?.date,
      },
    });
    res.json(expense);
  } catch (err) {
    next(err);
  }
}

export async function deleteExpense(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await service.deleteExpense({
      caller: caller(req),
      expenseId: param(req, "expenseId"),
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
}