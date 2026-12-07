// src/controllers/task.controller.ts
import { type Request, type Response } from "express";
import * as taskService from "../services/task.service";
import type { JwtPayload } from "../utils/jwt";
import { Role } from "../constants/role";

function caller(req: Request) {
  const c = req.user as JwtPayload;
  return {
    userId: c.userId,
    organizationId: c.organizationId,
    role: c.role as Role,
  };
}

// GET /tasks/project/:projectId
export async function listTasks(req: Request, res: Response) {
  try {
    const { projectId } = req.params;
    if (typeof projectId !== "string" || !projectId)
      return res.status(400).json({ error: "PROJECT_ID_REQUIRED" });

    const data = await taskService.listTasks({
      caller: caller(req),
      projectId,
      status:
        typeof req.query.status === "string" ? req.query.status : undefined,
      search:
        typeof req.query.search === "string" ? req.query.search : undefined,
    });
    return res.json({ data });
  } catch (err) {
    return handleError(err, res);
  }
}

// GET /tasks/my
export async function listMyTasks(req: Request, res: Response) {
  try {
    const data = await taskService.listMyTasks({
      caller: caller(req),
      status:
        typeof req.query.status === "string" ? req.query.status : undefined,
      projectId:
        typeof req.query.projectId === "string"
          ? req.query.projectId
          : undefined,
    });
    return res.json({ data });
  } catch (err) {
    return handleError(err, res);
  }
}

// POST /tasks/project/:projectId
export async function createTask(req: Request, res: Response) {
  try {
    const { projectId } = req.params;
    if (typeof projectId !== "string" || !projectId)
      return res.status(400).json({ error: "PROJECT_ID_REQUIRED" });

    const task = await taskService.createTask({
      caller: caller(req),
      projectId,
      data: {
        title: req.body?.title,
        description: req.body?.description,
        status: req.body?.status,
        priority: req.body?.priority,
        dueDate: req.body?.dueDate,
        assigneeIds: Array.isArray(req.body?.assigneeIds)
          ? req.body.assigneeIds
          : undefined,
      },
    });
    return res.status(201).json({ task });
  } catch (err) {
    return handleError(err, res);
  }
}

// PATCH /tasks/:taskId
export async function updateTask(req: Request, res: Response) {
  try {
    const { taskId } = req.params;
    if (typeof taskId !== "string" || !taskId)
      return res.status(400).json({ error: "TASK_ID_REQUIRED" });

    const task = await taskService.updateTask({
      caller: caller(req),
      taskId,
      data: {
        title: req.body?.title,
        description: req.body?.description,
        priority: req.body?.priority,
        dueDate: req.body?.dueDate,
        assigneeIds: Array.isArray(req.body?.assigneeIds)
          ? req.body.assigneeIds
          : undefined,
      },
    });
    return res.json({ task });
  } catch (err) {
    return handleError(err, res);
  }
}

// PATCH /tasks/:taskId/status
export async function updateTaskStatus(req: Request, res: Response) {
  try {
    const { taskId } = req.params;
    if (typeof taskId !== "string" || !taskId)
      return res.status(400).json({ error: "TASK_ID_REQUIRED" });

    const status = req.body?.status;
    if (typeof status !== "string" || !status)
      return res.status(400).json({ error: "STATUS_REQUIRED" });

    const result = await taskService.updateTaskStatus({
      caller: caller(req),
      taskId,
      status,
    });
    return res.json(result);
  } catch (err) {
    return handleError(err, res);
  }
}

// DELETE /tasks/:taskId
export async function deleteTask(req: Request, res: Response) {
  try {
    const { taskId } = req.params;
    if (typeof taskId !== "string" || !taskId)
      return res.status(400).json({ error: "TASK_ID_REQUIRED" });

    const result = await taskService.deleteTask({
      caller: caller(req),
      taskId,
    });
    return res.json(result);
  } catch (err) {
    return handleError(err, res);
  }
}

// GET /tasks/my-assigned-ids
export async function getMyAssignedTaskIds(req: Request, res: Response) {
  try {
    const ids = await taskService.getMyAssignedTaskIds(caller(req));
    return res.json({ data: ids });
  } catch (err) {
    return handleError(err, res);
  }
}

function handleError(err: unknown, res: Response) {
  const msg = err instanceof Error ? err.message : "UNKNOWN_ERROR";
  const map: Record<string, number> = {
    FORBIDDEN: 403,
    TASK_NOT_FOUND: 404,
    PROJECT_NOT_FOUND: 404,
    CONTRACTOR_PROFILE_NOT_FOUND: 404,
    USER_NOT_FOUND: 404,
    INVALID_STATUS: 400,
    INVALID_PRIORITY: 400,
    STATUS_REQUIRED: 400,
    TASK_ID_REQUIRED: 400,
    PROJECT_ID_REQUIRED: 400,
    TITLE_REQUIRED: 400,
    TASK_CONFLICT: 409,
  };
  if (map[msg]) return res.status(map[msg]).json({ error: msg });
  console.error("[task.controller]", err);
  return res.status(500).json({ error: msg });
}