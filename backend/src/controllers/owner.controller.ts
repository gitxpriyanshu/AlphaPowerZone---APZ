import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { env } from '../config/env.js';
import { safeEqual } from '../services/payment.service.js';

// Used to keep timing the same when the email does not exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

export const signin = asyncHandler(async (req: Request, res: Response) => {
  const { email, password, secretKey } = req.body;

  if (!email || !password || !secretKey) {
    throw new ApiError(400, 'Email, password, and Owner Passkey are required');
  }

  // No hard-coded fallback: if the passkey is not configured, owner login stays closed.
  if (!env.OWNER_SECRET_KEY) {
    console.error('[Owner] OWNER_SECRET_KEY is not set - owner login disabled');
    throw new ApiError(503, 'Owner login is not configured');
  }

  const owner = await prisma.owner.findFirst({
    where: { email: { equals: String(email).trim(), mode: 'insensitive' } },
  });

  // Always run bcrypt so response time does not reveal whether the email exists.
  const passwordOk = await bcrypt.compare(String(password), owner?.password || DUMMY_HASH);
  const passkeyOk = safeEqual(String(secretKey), env.OWNER_SECRET_KEY);

  if (!owner || !passwordOk || !passkeyOk) {
    throw new ApiError(401, 'Invalid credentials');
  }

  const token = jwt.sign({ id: owner.id, role: 'owner' }, env.JWT_SECRET, { expiresIn: '12h' });

  return res.status(200).json(
    new ApiResponse(200, {
      owner: { id: owner.id, name: owner.name, email: owner.email, role: 'owner' },
      token,
    }, 'Login successful')
  );
});

export const logout = asyncHandler(async (req: Request, res: Response) => {
  return res.status(200).json(new ApiResponse(200, {}, 'Logout successful'));
});
