// src/routes/expense.routes.ts
import { Router } from "express";
import { authGuard, requireRole } from "../middleware/auth.middleware";
import { Role } from "../constants/role";
import * as c from "../controllers/expense.controller";

const router = Router();
router.use(authGuard);

const MANAGER_ROLES = [
  Role.SUPER_ADMIN,
  Role.ORG_ADMIN,
  Role.PROJECT_MANAGER,
] as const;

router.get("/", requireRole(...MANAGER_ROLES), c.listExpenses);
router.post("/", requireRole(...MANAGER_ROLES), c.createExpense);

router.get("/:expenseId", requireRole(...MANAGER_ROLES), c.getExpense);
router.patch("/:expenseId", requireRole(...MANAGER_ROLES), c.updateExpense);
router.delete("/:expenseId", requireRole(...MANAGER_ROLES), c.deleteExpense);

export default router;