import { type Request, type Response } from 'express';
import { z } from 'zod';
import {
  loginUser,
  impersonateUser,
  stopImpersonation,
  logoutUser,
  getProfile,
} from '../services/auth.service';
import { requestMeta } from '../utils/activity-logger';

// ─── Cookie config ───────────────────────────────────────────────────
const COOKIE_NAME = 'token';

const baseCookie = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: process.env.NODE_ENV === "production" ? "none" as const : "lax" as const,
  path: '/',
};

const LOGIN_MAX_AGE = 7 * 24 * 60 * 60 * 1000;        // 7 days
const IMPERSONATION_MAX_AGE = 30 * 60 * 1000;         // 30 minutes

function setAuthCookie(res: Response, token: string, maxAge: number) {
  res.cookie(COOKIE_NAME, token, { ...baseCookie, maxAge });
}

function clearAuthCookie(res: Response) {
  res.clearCookie(COOKIE_NAME, { ...baseCookie, maxAge: undefined });
}

// ─── Schemas ─────────────────────────────────────────────────────────
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

// ─── LOGIN ───────────────────────────────────────────────────────────
export async function login(req: Request, res: Response) {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }

  try {
    const { user, token } = await loginUser({
      ...parsed.data,
      meta: requestMeta(req),
    });

    setAuthCookie(res, token, LOGIN_MAX_AGE);
    return res.json({ user });
  } catch (err: any) {
    if (err.message === 'INVALID_CREDENTIALS') {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    console.error('[auth] login error', err);
    return res.status(500).json({ error: 'Internal error' });
  }
}

// ─── LOGOUT ──────────────────────────────────────────────────────────
export async function logout(req: Request, res: Response) {
  // authGuard guarantees req.user
  await logoutUser({
    userId: req.user!.userId,
    organizationId: req.user!.organizationId,
    meta: requestMeta(req),
  });

  clearAuthCookie(res);
  return res.json({ success: true });
}

// ─── IMPERSONATE ─────────────────────────────────────────────────────
export async function impersonate(
  req: Request<{ userId: string }>,
  res: Response
) {
  try {
    const { user, token } = await impersonateUser({
      caller: req.user!,
      targetUserId: req.params.userId,
      meta: requestMeta(req),
    });

    setAuthCookie(res, token, IMPERSONATION_MAX_AGE);
    return res.json({ user });
  } catch (err: any) {
    switch (err.message) {
      case 'FORBIDDEN':
        return res.status(403).json({ error: 'Forbidden' });
      case 'ALREADY_IMPERSONATING':
        return res.status(400).json({ error: 'Already impersonating' });
      case 'USER_NOT_FOUND':
        return res.status(404).json({ error: 'User not found' });
      default:
        console.error('[auth] impersonate error', err);
        return res.status(500).json({ error: 'Internal error' });
    }
  }
}

// ─── STOP IMPERSONATING ──────────────────────────────────────────────
export async function stopImpersonate(req: Request, res: Response) {
  try {
    const { user, token } = await stopImpersonation({
      caller: req.user!,
      meta: requestMeta(req),
    });

    // Success: restore the super-admin session
    setAuthCookie(res, token, LOGIN_MAX_AGE);
    return res.json({ user });
  } catch (err: any) {
    switch (err.message) {
      case 'NOT_IMPERSONATING':
        return res.status(400).json({ error: 'Not impersonating' });

      case 'SUPER_ADMIN_NOT_FOUND':
        return res.status(401).json({
          error: 'Super admin account no longer active. Please log in again.',
          code: 'SESSION_ENDED',
        });

      default:
        console.error('[auth] stopImpersonate error', err);
        return res.status(500).json({ error: 'Internal error' });
    }
  }
}

// ─── CURRENT USER ────────────────────────────────────────────────────
export async function me(req: Request, res: Response) {
  const user = await getProfile(req.user!.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });

  return res.json({
    user,
    impersonatedBy: req.user!.impersonatedBy ?? null,
  });
}