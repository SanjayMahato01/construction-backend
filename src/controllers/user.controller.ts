import { type Request, type Response } from 'express';
import * as userService from '../services/user.service';
import type { JwtPayload } from '../utils/jwt';
import { Role } from '../constants/role';

// GET /users?search=&role=&page=&limit=
export async function listUsers(req: Request, res: Response) {
    try {
        const caller = req.user as JwtPayload;

        const result = await userService.listUsers({
            callerRole: caller.role as Role,
            callerOrgId: caller.organizationId,
            search: typeof req.query.search === 'string' ? req.query.search : undefined,
            role: typeof req.query.role === 'string' ? (req.query.role as Role) : undefined,
            status: typeof req.query.status === 'string'
                ? (req.query.status as 'active' | 'inactive' | 'all')
                : undefined,   // 👈 undefined → show all
            page: req.query.page ? Number(req.query.page) : undefined,
            limit: req.query.limit ? Number(req.query.limit) : undefined,
            sortBy: req.query.sortBy as any,
            sortOrder: req.query.sortOrder as any,
        });

        return res.json(result);
    } catch (err) {
        return handleError(err, res);
    }
}

// POST /users
export async function createUser(req: Request, res: Response) {
    try {
        const caller = req.user as JwtPayload;

        const created = await userService.createUser({
            caller: {
                userId: caller.userId,
                role: caller.role as Role,
                organizationId: caller.organizationId,
            },
            data: {
                name: req.body?.name,
                email: req.body?.email,
                password: req.body?.password,
                role: req.body?.role,
                status: req.body?.status,
            },
        });

        return res.status(201).json({ user: created });
    } catch (err) {
        return handleError(err, res);
    }
}

// PATCH /users/:userId/role
export async function updateUserRole(req: Request, res: Response) {
    try {
        const caller = req.user as JwtPayload;
        const { userId } = req.params;
        if (typeof userId !== 'string' || !userId) {
            return res.status(400).json({ error: 'USER_ID_REQUIRED' });
        }

        const updated = await userService.updateUserRole({
            caller: {
                userId: caller.userId,
                role: caller.role as Role,
                organizationId: caller.organizationId,
            },
            userId,
            role: req.body?.role,
        });

        return res.json({ user: updated });
    } catch (err) {
        return handleError(err, res);
    }
}

function handleError(err: unknown, res: Response) {
    const msg = err instanceof Error ? err.message : 'UNKNOWN_ERROR';
    const map: Record<string, number> = {
        FORBIDDEN_ROLE: 403,
        USER_NOT_FOUND: 404,
        USER_ID_REQUIRED: 400,
        EMAIL_IN_USE: 409,
        NAME_REQUIRED: 400,
        EMAIL_REQUIRED: 400,
        PASSWORD_TOO_SHORT: 400,
        CANNOT_DEACTIVATE_SELF: 400,
    };
    return res.status(map[msg] ?? 500).json({ error: msg });
}

// GET /users/:userId
export async function getUser(req: Request, res: Response) {
    try {
        const caller = req.user as JwtPayload;
        const { userId } = req.params;
        if (typeof userId !== 'string' || !userId) {
            return res.status(400).json({ error: 'USER_ID_REQUIRED' });
        }

        const user = await userService.getUserById({
            caller: {
                role: caller.role as Role,
                organizationId: caller.organizationId,
            },
            userId,
        });
        return res.json({ user });
    } catch (err) {
        return handleError(err, res);
    }
}

// PATCH /users/:userId
export async function updateUser(req: Request, res: Response) {
    try {
        const caller = req.user as JwtPayload;
        const { userId } = req.params;
        if (typeof userId !== 'string' || !userId) {
            return res.status(400).json({ error: 'USER_ID_REQUIRED' });
        }

        const updated = await userService.updateUser({
            caller: {
                userId: caller.userId,
                role: caller.role as Role,
                organizationId: caller.organizationId,
            },
            userId,
            data: {
                name: req.body?.name,
                role: req.body?.role,
                status: req.body?.status,
            },
        });
        return res.json({ user: updated });
    } catch (err) {
        return handleError(err, res);
    }
}