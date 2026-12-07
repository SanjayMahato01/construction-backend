// src/routes/task.routes.ts
import { Router } from "express";
import { authGuard, requireRole } from "../middleware/auth.middleware";
import { Role } from "../constants/role";
import * as c from "../controllers/task.controller";

const router = Router();
router.use(authGuard);

// Static routes first
router.get("/my", c.listMyTasks);
router.get("/my-assigned-ids", c.getMyAssignedTaskIds);

// Project-scoped list/create
router.get("/project/:projectId", c.listTasks);
router.post(
  "/project/:projectId",
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  c.createTask
);

// Task-scoped operations
router.patch(
  "/:taskId/status",
  requireRole(
    Role.SUPER_ADMIN,
    Role.ORG_ADMIN,
    Role.PROJECT_MANAGER,
    Role.SITE_ENGINEER,
    Role.CONTRACTOR
  ),
  c.updateTaskStatus
);

router.patch(
  "/:taskId",
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  c.updateTask
);

router.delete(
  "/:taskId",
  requireRole(Role.SUPER_ADMIN, Role.ORG_ADMIN, Role.PROJECT_MANAGER),
  c.deleteTask
);

export default router;