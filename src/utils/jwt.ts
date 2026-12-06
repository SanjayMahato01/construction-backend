import jwt, { type SignOptions } from 'jsonwebtoken';
import { Role } from '../constants/role';

export type JwtPayload = {
  userId: string;
  organizationId: string;
  role: Role;
  impersonatedBy?: string;  
}

const SECRET = process.env.JWT_SECRET as string;
if (!SECRET) throw new Error('JWT_SECRET is not set');

const EXPIRES: SignOptions['expiresIn'] =
  (process.env.JWT_EXPIRES as SignOptions['expiresIn']) || '7d';

const IMPERSONATION_EXPIRES: SignOptions['expiresIn'] = '30m';   // short!

export function signToken(
  payload: JwtPayload,
  expiresIn: SignOptions['expiresIn'] = EXPIRES
): string {
  return jwt.sign(payload, SECRET, { expiresIn });
}

export function signImpersonationToken(payload: JwtPayload): string {
  return jwt.sign(payload, SECRET, { expiresIn: IMPERSONATION_EXPIRES });
}

export function verifyToken(token: string): JwtPayload {
  return jwt.verify(token, SECRET) as JwtPayload;
}