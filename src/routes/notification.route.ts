// routes/notification.routes.ts
import { Router } from "express";

import { authGuard } from './../middleware/auth.middleware';
import {
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
} from "../controllers/notification.controller";

const router = Router();

router.use(authGuard);

// Literal routes FIRST so "read-all" isn't captured by ":id"
router.get("/", listNotifications);
router.patch("/read-all", markAllNotificationsRead);
// router.patch("/unread-all", markAllNotificationsUnread);
router.patch("/:id/read", markNotificationRead);

export default router;