// controllers/dashboard.controller.ts
import { type Request, type Response } from "express";
import { prisma } from "../lib/prisma";

const oid = (id: string) => ({ $oid: id });

function toHex(v: any): string | null {
  if (!v) return null;
  if (typeof v === "string") return v;
  if (typeof v === "object") {
    if (typeof v.$oid === "string") return v.$oid;
    if (typeof v.toHexString === "function") return v.toHexString();
    if (typeof v.toString === "function") {
      const s = v.toString();
      return s && s !== "[object Object]" ? s : null;
    }
  }
  return null;
}

// Role → which projects this user can see
async function resolveVisibleProjectIds(
  userId: string,
  organizationId: string,
  role: string
): Promise<string[] | "all"> {
  if (role === "ORG_ADMIN" || role === "SUPER_ADMIN") return "all";

  if (role === "PROJECT_MANAGER") {
    const managed = await prisma.project.findMany({
      where: { organizationId, managerId: userId },
      select: { id: true },
    });
    return managed.map((p) => p.id);
  }

  // SITE_ENGINEER / CONTRACTOR → projects they're a member of
  const memberships = await prisma.projectMember.findMany({
    where: { organizationId, userId },
    select: { projectId: true },
  });
  return memberships.map((m) => m.projectId);
}

// ── GET /api/dashboard ─────────────────────────────────────
export async function getDashboard(req: Request, res: Response) {
  const user = req.user as any;
  const userId = user?.userId ?? user?.sub ?? user?.id;
  const organizationId = user?.organizationId ?? user?.orgId ?? user?.org;
  const role = user?.role ?? "SITE_ENGINEER";

  if (!userId || !organizationId) {
    return res.status(401).json({ error: "Invalid auth context" });
  }

  try {
    const visible = await resolveVisibleProjectIds(userId, organizationId, role);
    const projectFilter =
      visible === "all" ? { organizationId } : { organizationId, id: { in: visible } };

    const projectIds = visible === "all"
      ? (await prisma.project.findMany({ where: { organizationId }, select: { id: true } })).map(p => p.id)
      : visible;

    // ── Counts ─────────────────────────────────────────────
    const [
      totalProjects,
      activeSites,
      contractors,
      pendingTasks,
      delayedMilestones,
      materialRequests,
      invoicesPending,
      approvalsPending,
      unreadNotifications,
      expensesAgg,
    ] = await prisma.$transaction([
      prisma.project.count({ where: projectFilter }),
      prisma.project.count({ where: { ...projectFilter, status: "active" } }),
      prisma.contractor.count({ where: { organizationId, status: "active" } }),
      prisma.task.count({ where: { organizationId, projectId: { in: projectIds }, status: { not: "done" } } }),
      prisma.milestone.count({
        where: { organizationId, projectId: { in: projectIds }, status: { not: "completed" }, dueDate: { lt: new Date() } },
      }),
      prisma.materialRequest.count({ where: { organizationId, projectId: { in: projectIds }, status: "pending" } }),
      prisma.invoice.count({ where: { organizationId, projectId: { in: projectIds }, status: "pending" } }),
      prisma.approval.count({ where: { organizationId, status: "pending" } }),
      prisma.notification.count({ where: { userId, organizationId, readAt: { equals: null } } }),
      prisma.expense.aggregate({
        where: { organizationId, projectId: { in: projectIds } },
        _sum: { amount: true },
      }),
    ]);

    // Budget across visible projects
    const budgetAgg = await prisma.project.aggregate({
      where: projectFilter,
      _sum: { budget: true },
    });
    const estimatedBudget = budgetAgg._sum.budget ?? 0;
    const actualExpenses = expensesAgg._sum.amount ?? 0;

    // ── Per-project progress (completed tasks / total tasks) ─
    const projectsForChart = await prisma.project.findMany({
      where: { ...projectFilter, id: { in: projectIds } },
      select: { id: true, name: true, budget: true, status: true },
      take: 20,
    });

    const progressRows = await Promise.all(
      projectsForChart.map(async (p) => {
        const [total, done] = await prisma.$transaction([
          prisma.task.count({ where: { projectId: p.id } }),
          prisma.task.count({ where: { projectId: p.id, status: "done" } }),
        ]);
        const progress = total === 0 ? 0 : Math.round((done / total) * 100);
        return { id: p.id, name: p.name, status: p.status, progress };
      })
    );

    // Budget vs actual per project
    const budgetPerProject = await Promise.all(
      projectsForChart.slice(0, 6).map(async (p) => {
        const exp = await prisma.expense.aggregate({
          where: { projectId: p.id },
          _sum: { amount: true },
        });
        return {
          name: p.name.length > 12 ? p.name.slice(0, 12) + "…" : p.name,
          estimated: Math.round((p.budget ?? 0) / 100000),
          actual: Math.round((exp._sum.amount ?? 0) / 100000),
        };
      })
    );

    // Task status distribution
    const taskGroups = await prisma.task.groupBy({
      by: ["status"],
      where: { organizationId, projectId: { in: projectIds } },
      _count: { _all: true },
    });
    const statusColors: Record<string, string> = {
      todo: "#94a3b8", in_progress: "#3b82f6", review: "#a855f7", done: "#22c55e",
    };
    const taskStatusData = taskGroups.map((g) => ({
      name: g.status.replace("_", " "),
      value: g._count._all,
      color: statusColors[g.status] ?? "#94a3b8",
    }));

    // Recent notifications for this user
    const recentNotifications = await prisma.notification.findMany({
      where: { userId, organizationId },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, type: true, title: true, readAt: true, createdAt: true },
    });

    const overallProgress = progressRows.length
      ? Math.round(progressRows.reduce((s, p) => s + p.progress, 0) / progressRows.length)
      : 0;

    return res.json({
      stats: {
        totalProjects,
        activeSites,
        contractors,
        pendingTasks,
        delayedMilestones,
        materialRequests,
        invoicesPending,
        approvalsPending,
        unreadNotifications,
        estimatedBudget,
        actualExpenses,
        overallProgress,
        utilization: estimatedBudget ? Math.round((actualExpenses / estimatedBudget) * 100) : 0,
      },
      charts: {
        budgetChartData: budgetPerProject,
        taskStatusData,
      },
      projects: progressRows,
      recentNotifications: recentNotifications.map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        read: n.readAt !== null,
        createdAt: n.createdAt,
      })),
      role,
      scope: visible === "all" ? "organization" : "assigned",
    });
  } catch (err) {
    console.error("getDashboard error", err);
    return res.status(500).json({ error: "Failed to load dashboard" });
  }
}