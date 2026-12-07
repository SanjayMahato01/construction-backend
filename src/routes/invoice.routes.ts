// src/routes/invoice.routes.ts
import { Router } from "express";
import { authGuard, requireRole } from "../middleware/auth.middleware";
import { Role } from "../constants/role";
import * as c from "../controllers/invoice.controller";

const router = Router();

// All invoice endpoints require authentication
router.use(authGuard);

// ─── Static routes (must come before /:invoiceId) ───────────────────
// Admin / PM only — service enforces too, but gate at the route layer
router.get(
  "/contractors",
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  c.listContractors
);

// ─── List invoices (role-scoped inside service) ─────────────────────
router.get("/", c.listInvoices);

// ─── Create invoice ─────────────────────────────────────────────────
// CONTRACTOR can submit for own profile; admins/PM can submit on
// behalf of any contractor in their org (contractorId in body).
router.post(
  "/",
  requireRole(
    Role.SUPER_ADMIN,
    Role.ORG_ADMIN,
    Role.PROJECT_MANAGER,
    Role.CONTRACTOR
  ),
  c.createInvoice
);

// ─── Task-scoped (param) routes ─────────────────────────────────────
router.get("/:invoiceId", c.getInvoice);

router.patch(
  "/:invoiceId/status",
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  c.updateInvoiceStatus
);

router.patch(
  "/:invoiceId",
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  c.updateInvoice
);

router.delete(
  "/:invoiceId",
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  c.deleteInvoice
);

export default router;