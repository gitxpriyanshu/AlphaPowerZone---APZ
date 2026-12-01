import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { env } from '../config/env.js';

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

/**
 * Access and refresh tokens carry a `type` claim so a refresh token can never be
 * used as an access token (and vice versa).
 */
const generateTokens = (userId: string) => {
  const accessToken = jwt.sign({ id: userId, type: 'access' }, env.JWT_SECRET, { expiresIn: '7d' });
  const refreshToken = jwt.sign({ id: userId, type: 'refresh' }, env.JWT_SECRET, { expiresIn: '30d' });
  return { accessToken, refreshToken };
};

const findUserByEmail = (email: string) =>
  prisma.user.findFirst({ where: { email: { equals: email.trim(), mode: 'insensitive' } } });

export const register = asyncHandler(async (req: Request, res: Response) => {
  const { name, password } = req.body;
  const email = String(req.body.email).trim().toLowerCase();

  const existedUser = await findUserByEmail(email);
  if (existedUser) {
    throw new ApiError(409, 'An account with this email already exists');
  }

  const hashedPassword = await bcrypt.hash(password, 10);

  const user = await prisma.user.create({
    data: { name: String(name).trim(), email, password: hashedPassword },
    select: { id: true, name: true, email: true, avatar: true },
  });

  const { accessToken, refreshToken } = generateTokens(user.id);

  return res
    .status(201)
    .json(new ApiResponse(201, { user: { ...user, role: 'user' as const }, token: accessToken, refreshToken }, 'User registered successfully'));
});

export const login = asyncHandler(async (req: Request, res: Response) => {
  const { email, password } = req.body;

  const user = await findUserByEmail(String(email));
  // Same message and similar timing whether the email exists or not.
  const isPasswordValid = await bcrypt.compare(String(password), user?.password || DUMMY_HASH);
  if (!user || !isPasswordValid) {
    throw new ApiError(401, 'Invalid email or password');
  }

  const { accessToken, refreshToken } = generateTokens(user.id);

  const loggedInUser = { id: user.id, name: user.name, email: user.email, avatar: user.avatar, role: 'user' as const };

  return res
    .status(200)
    .json(new ApiResponse(200, { user: loggedInUser, token: accessToken, refreshToken }, 'User logged in successfully'));
});

export const refreshAccessToken = asyncHandler(async (req: Request, res: Response) => {
  const incomingRefreshToken = req.body?.refreshToken;

  if (!incomingRefreshToken) {
    throw new ApiError(401, 'Refresh token is required');
  }

  let decoded: { id: string; type?: string };
  try {
    decoded = jwt.verify(incomingRefreshToken, env.JWT_SECRET) as { id: string; type?: string };
  } catch {
    throw new ApiError(401, 'Invalid refresh token');
  }
  if (decoded.type !== 'refresh') throw new ApiError(401, 'Invalid refresh token');

  const user = await prisma.user.findUnique({ where: { id: decoded.id }, select: { id: true } });
  if (!user) throw new ApiError(401, 'Invalid refresh token');

  const { accessToken, refreshToken: newRefreshToken } = generateTokens(user.id);

  return res
    .status(200)
    .json(new ApiResponse(200, { token: accessToken, refreshToken: newRefreshToken }, 'Access token refreshed'));
});

export const getProfile = asyncHandler(async (req: Request, res: Response) => {
  return res
    .status(200)
    .json(new ApiResponse(200, { ...req.user, role: 'user' as const }, 'User profile fetched successfully'));
});

export const updateProfile = asyncHandler(async (req: Request, res: Response) => {
  const { name, phone } = req.body;
  const email = req.body.email ? String(req.body.email).trim().toLowerCase() : undefined;
  const userId = req.user!.id!;

  if (email) {
    const other = await findUserByEmail(email);
    if (other && other.id !== userId) {
      throw new ApiError(409, 'This email is already used by another account');
    }
  }

  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: { name, email, phone },
    select: { id: true, name: true, email: true, avatar: true, phone: true },
  });

  return res
    .status(200)
    .json(new ApiResponse(200, { ...updatedUser, role: 'user' as const }, 'Profile updated successfully'));
});
