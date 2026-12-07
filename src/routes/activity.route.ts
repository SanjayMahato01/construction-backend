// routes/activity.routes.ts
import { Router } from "express";
import { authGuard, requireRole } from "./../middleware/auth.middleware";
import { listActivityLogs } from "../controllers/activity.controller";

const router = Router();

// GET /api/activity
// Query params: q, group, actorId, page, limit
// Access: SUPER_ADMIN, ORG_ADMIN, PROJECT_MANAGER only
router.get(
  "/",
  authGuard,
  requireRole("SUPER_ADMIN", "ORG_ADMIN", "PROJECT_MANAGER"),
  listActivityLogs
);

export default router;