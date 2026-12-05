import jwt from 'jsonwebtoken';
import { Request, Response, NextFunction } from 'express';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { env } from '../config/env.js';
import prisma from '../config/database.js';
import { can, ROLE_LABELS, type Permission } from '../config/permissions.js';

/**
 * Admin (owner + staff) authentication. Tokens carry role "owner" for every admin account
 * (kept for compatibility); the staff role and active flag are read from the database on
 * every request, so disabling someone or changing their role takes effect immediately.
 */

const adminSelect = { id: true, email: true, name: true, role: true, isActive: true, mustChangePassword: true } as const;

const tokenFrom = (req: Request) => req.headers['x-owner-token']?.toString() || req.headers.authorization?.replace('Bearer ', '');

const loadAdmin = async (token: string) => {
  const decoded = jwt.verify(token, env.JWT_SECRET) as { id: string; role?: string };
  if (decoded.role !== 'owner') return null;
  const admin = await prisma.owner.findUnique({ where: { id: decoded.id }, select: adminSelect });
  return admin && admin.isActive ? admin : null;
};

export const verifyOwnerJWT = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const token = tokenFrom(req);
  if (!token) throw new ApiError(401, 'Unauthorized owner request');
  let admin;
  try {
    admin = await loadAdmin(token);
  } catch {
    throw new ApiError(401, 'Invalid access token');
  }
  if (!admin) throw new ApiError(401, 'Invalid access token');
  req.owner = admin;
  next();
});

/**
 * Like verifyOwnerJWT but never rejects: sets req.owner when a valid admin token is present,
 * otherwise continues as a public request. Used on product GET routes so the dashboard sees
 * inactive products (and cost prices, if the role allows), while customers don't.
 */
export const optionalOwner = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const token = tokenFrom(req);
    if (token) {
      const admin = await loadAdmin(token);
      if (admin) req.owner = admin;
    }
  } catch {
    // invalid/expired token on a public route: treat as anonymous
  }
  next();
};

/** Allow the request only if the logged-in admin's role has one of these permissions. */
export const requirePermission =
  (...perms: Permission[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    const role = req.owner?.role;
    if (!role) return next(new ApiError(401, 'Unauthorized owner request'));
    // A temporary password (new staff / after a reset) must be replaced before doing anything else.
    if (req.owner?.mustChangePassword) return next(new ApiError(403, 'Set your own password first (Change password).'));
    if (!perms.some((p) => can(role, p))) {
      return next(new ApiError(403, `Your role (${ROLE_LABELS[role]}) can't do this. Ask the owner.`));
    }
    next();
  };

/** Shorthand: verify the admin token, then check a permission. */
export const adminWith = (...perms: Permission[]) => [verifyOwnerJWT, requirePermission(...perms)];

/** Does the current admin (if any) see buying prices? */
export const seesCosts = (req: Request) => !req.owner?.mustChangePassword && can(req.owner?.role, 'costs');
