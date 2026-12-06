import { type Request, type Response, type NextFunction } from 'express';
import { verifyToken } from '../utils/jwt';
import { Role } from '../constants/role';

/** Requires a valid Bearer token. Sets req.user. */
export function authGuard(req: Request, res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing token' });
    }

    const payload = verifyToken(header.slice(7));
    req.user = payload;
    next();
  } catch (err: any) {
    const expired = err?.name === 'TokenExpiredError';
    return res.status(401).json({
      error: expired ? 'Token expired' : 'Invalid token',
      code: expired ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID',
    });
  }
}

/** Role gate. Use after authGuard. */
export function requireRole(...allowed: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthenticated' });
    if (!allowed.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    next();
  };
}

/** tenant guard if client sends organizationId in path/body. */
export function requireSameOrg(
  source: 'body' | 'query' | 'params' = 'params',
  field = 'organizationId'
) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthenticated' });
    if (req.user.role === Role.SUPER_ADMIN) return next();

    const requested = (req[source] as any)?.[field];
    if (!requested || requested !== req.user.organizationId) {
      return res.status(403).json({ error: 'Cross-organization access denied' });
    }
    next();
  };
}