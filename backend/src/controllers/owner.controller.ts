import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { StaffRole } from '@prisma/client';
import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { env } from '../config/env.js';
import { safeEqual } from '../services/payment.service.js';
import { ROLE_PERMISSIONS, ROLE_LABELS } from '../config/permissions.js';
import { auditLog } from '../middlewares/audit.middleware.js';

// Used to keep timing the same when the email does not exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const MIN_PASSWORD = 10;

const publicAdmin = (a: { id: string; name: string; email: string; role: StaffRole; mustChangePassword: boolean }) => ({
  id: a.id,
  name: a.name,
  email: a.email,
  role: 'owner' as const, // kept for older frontends: "this is an admin session"
  staffRole: a.role,
  roleLabel: ROLE_LABELS[a.role],
  permissions: ROLE_PERMISSIONS[a.role],
  mustChangePassword: a.mustChangePassword,
});

/**
 * POST /owners/signin — owner and staff login.
 * The owner also needs the OWNER_SECRET_KEY passkey; staff log in with email + password only.
 */
export const signin = asyncHandler(async (req: Request, res: Response) => {
  const { email, password, secretKey } = req.body;
  if (!email || !password) throw new ApiError(400, 'Email and password are required');

  const admin = await prisma.owner.findFirst({ where: { email: { equals: String(email).trim(), mode: 'insensitive' } } });
  // Always run bcrypt so response time does not reveal whether the email exists.
  const passwordOk = await bcrypt.compare(String(password), admin?.password || DUMMY_HASH);

  let ok = !!admin && passwordOk && admin.isActive;
  if (ok && admin!.role === 'OWNER') {
    // No hard-coded fallback: if the passkey is not configured, owner login stays closed.
    if (!env.OWNER_SECRET_KEY) {
      console.error('[Owner] OWNER_SECRET_KEY is not set - owner login disabled');
      throw new ApiError(503, 'Owner login is not configured');
    }
    ok = safeEqual(String(secretKey || ''), env.OWNER_SECRET_KEY);
  }

  if (!ok) {
    void auditLog({ actorId: admin?.id ?? null, actorEmail: String(email), actorRole: admin?.role, action: 'login.failed', ip: req.ip });
    throw new ApiError(401, admin && admin.role === 'OWNER' && passwordOk && !secretKey ? 'The owner account also needs the passkey' : 'Invalid credentials');
  }

  await prisma.owner.update({ where: { id: admin!.id }, data: { lastLoginAt: new Date() } });
  void auditLog({ actorId: admin!.id, actorEmail: admin!.email, actorRole: admin!.role, action: 'login', ip: req.ip });

  const token = jwt.sign({ id: admin!.id, role: 'owner' }, env.JWT_SECRET, { expiresIn: '12h' });
  return res.status(200).json(new ApiResponse(200, { owner: publicAdmin(admin!), token }, 'Login successful'));
});

export const logout = asyncHandler(async (_req: Request, res: Response) => {
  return res.status(200).json(new ApiResponse(200, {}, 'Logout successful'));
});

/** GET /owners/me — current admin with role and permissions (the dashboard uses this to show tabs). */
export const me = asyncHandler(async (req: Request, res: Response) => {
  const a = await prisma.owner.findUnique({ where: { id: req.owner!.id! } });
  if (!a) throw new ApiError(401, 'Invalid access token');
  return res.json(new ApiResponse(200, publicAdmin(a), 'ok'));
});

/** POST /owners/change-password — any admin changes their own password. */
export const changePassword = asyncHandler(async (req: Request, res: Response) => {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD) {
    throw new ApiError(400, `New password must be at least ${MIN_PASSWORD} characters`);
  }
  const a = await prisma.owner.findUnique({ where: { id: req.owner!.id! } });
  if (!a || !(await bcrypt.compare(String(currentPassword || ''), a.password))) throw new ApiError(400, 'Current password is wrong');
  if (await bcrypt.compare(newPassword, a.password)) throw new ApiError(400, 'Choose a password different from the current one');
  await prisma.owner.update({ where: { id: a.id }, data: { password: await bcrypt.hash(newPassword, 10), mustChangePassword: false } });
  return res.json(new ApiResponse(200, {}, 'Password changed'));
});

/* --------------------------------- staff --------------------------------- */

const staffSelect = { id: true, name: true, email: true, role: true, isActive: true, mustChangePassword: true, lastLoginAt: true, createdAt: true } as const;

export const listStaff = asyncHandler(async (_req: Request, res: Response) => {
  const staff = await prisma.owner.findMany({ select: staffSelect, orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }] });
  return res.json(new ApiResponse(200, staff, 'ok'));
});

const createSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  role: z.nativeEnum(StaffRole),
  password: z.string().min(MIN_PASSWORD, `Temporary password must be at least ${MIN_PASSWORD} characters`),
});

/** Owner adds a staff member with a temporary password they must change on first login. */
export const createStaff = asyncHandler(async (req: Request, res: Response) => {
  const p = createSchema.safeParse(req.body || {});
  if (!p.success) throw new ApiError(400, p.error.issues[0]?.message || 'Invalid staff details');
  if (await prisma.owner.findFirst({ where: { email: { equals: p.data.email, mode: 'insensitive' } } })) {
    throw new ApiError(409, 'Someone with this email already has a dashboard login');
  }
  const staff = await prisma.owner.create({
    data: { name: p.data.name, email: p.data.email, role: p.data.role, password: await bcrypt.hash(p.data.password, 10), mustChangePassword: true },
    select: staffSelect,
  });
  return res.status(201).json(new ApiResponse(201, staff, 'Staff added'));
});

const updateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  role: z.nativeEnum(StaffRole).optional(),
  isActive: z.boolean().optional(),
});

/** Change name/role or disable a login. You can't lock yourself out or remove the last owner. */
export const updateStaff = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const p = updateSchema.safeParse(req.body || {});
  if (!p.success) throw new ApiError(400, p.error.issues[0]?.message || 'Invalid change');
  const target = await prisma.owner.findUnique({ where: { id } });
  if (!target) throw new ApiError(404, 'Staff member not found');

  const demotesOrDisables = (p.data.role && p.data.role !== 'OWNER') || p.data.isActive === false;
  if (id === req.owner!.id && demotesOrDisables) throw new ApiError(400, "You can't remove your own owner access");
  if (target.role === 'OWNER' && demotesOrDisables) {
    const otherOwners = await prisma.owner.count({ where: { role: 'OWNER', isActive: true, id: { not: id } } });
    if (otherOwners === 0) throw new ApiError(400, 'There must always be at least one active owner');
  }
  const staff = await prisma.owner.update({ where: { id }, data: p.data, select: staffSelect });
  return res.json(new ApiResponse(200, staff, 'Staff updated'));
});

/** Owner sets a new temporary password (e.g. staff forgot theirs); they must change it at next login. */
export const resetStaffPassword = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const password = String(req.body?.password || '');
  if (password.length < MIN_PASSWORD) throw new ApiError(400, `Temporary password must be at least ${MIN_PASSWORD} characters`);
  if (id === req.owner!.id) throw new ApiError(400, 'Use "Change password" for your own account');
  const target = await prisma.owner.findUnique({ where: { id } });
  if (!target) throw new ApiError(404, 'Staff member not found');
  await prisma.owner.update({ where: { id }, data: { password: await bcrypt.hash(password, 10), mustChangePassword: true } });
  return res.json(new ApiResponse(200, {}, 'Temporary password set'));
});

/** GET /owners/audit?actorId=&action=&entityId=&before=<ISO> — newest first, 50 per page. */
export const listAudit = asyncHandler(async (req: Request, res: Response) => {
  const { actorId, action, entityId, before } = req.query as Record<string, string | undefined>;
  const rows = await prisma.auditLog.findMany({
    where: {
      ...(actorId ? { actorId } : {}),
      ...(action ? { action: { contains: action, mode: 'insensitive' } } : {}),
      ...(entityId ? { entityId } : {}),
      ...(before ? { createdAt: { lt: new Date(before) } } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return res.json(new ApiResponse(200, { rows, next: rows.length === 50 ? rows[rows.length - 1].createdAt : null }, 'ok'));
});
