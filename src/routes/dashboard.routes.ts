// routes/dashboard.routes.ts
import { Router } from "express";
import { getDashboard } from "../controllers/dashboard.controller";
import { authGuard } from './../middleware/auth.middleware';

const router = Router();
router.get("/", authGuard, getDashboard);
export default router;