import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { env } from '../config/env.js';
import { changePassword as changePw, requestPasswordReset, resetPassword as resetPw, issuedBeforePasswordChange } from '../services/password.service.js';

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

  const user = await prisma.user.findUnique({ where: { id: decoded.id }, select: { id: true, passwordChangedAt: true } });
  if (!user) throw new ApiError(401, 'Invalid refresh token');
  // A password change or reset signs out the other devices.
  if (issuedBeforePasswordChange((decoded as { iat?: number }).iat, user.passwordChangedAt)) {
    throw new ApiError(401, 'Your password was changed. Please log in again.');
  }

  const { accessToken, refreshToken: newRefreshToken } = generateTokens(user.id);

  return res
    .status(200)
    .json(new ApiResponse(200, { token: accessToken, refreshToken: newRefreshToken }, 'Access token refreshed'));
});

export const getProfile = asyncHandler(async (req: Request, res: Response) => {
  const extra = await prisma.user.findUnique({
    where: { id: req.user!.id! },
    select: { phone: true, mobile: true, password: true, createdAt: true },
  });
  const { passwordChangedAt: _p, ...user } = req.user as typeof req.user & { passwordChangedAt?: unknown };
  return res.status(200).json(
    new ApiResponse(
      200,
      {
        ...user,
        phone: extra?.phone ?? null,
        mobile: extra?.mobile ?? null,
        createdAt: extra?.createdAt,
        // Accounts made with mobile OTP have no password until they set one.
        hasPassword: !!extra?.password,
        role: 'user' as const,
      },
      'User profile fetched successfully'
    )
  );
});

/** Profile → Security. Signs out other devices and returns fresh tokens for this one. */
export const changePassword = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id!;
  await changePw(userId, req.body.currentPassword, req.body.newPassword);
  const { accessToken, refreshToken } = generateTokens(userId);
  return res.status(200).json(new ApiResponse(200, { token: accessToken, refreshToken }, 'Password changed'));
});

/** Always the same answer, whether or not the email has an account. */
export const forgotPassword = asyncHandler(async (req: Request, res: Response) => {
  await requestPasswordReset(String(req.body.email));
  return res
    .status(200)
    .json(new ApiResponse(200, null, 'If an account uses this email, we have sent a link to reset the password. It works for 30 minutes.'));
});

/** The link from the email: set a new password and sign in. */
export const resetPassword = asyncHandler(async (req: Request, res: Response) => {
  const userId = await resetPw(String(req.body.token), String(req.body.password));
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true, avatar: true } });
  const { accessToken, refreshToken } = generateTokens(userId);
  return res
    .status(200)
    .json(new ApiResponse(200, { user: { ...user, role: 'user' as const }, token: accessToken, refreshToken }, 'Password updated. You are now logged in.'));
});

export const updateProfile = asyncHandler(async (req: Request, res: Response) => {
  const { name, phone } = req.body;
  const email = req.body.email ? String(req.body.email).trim().toLowerCase() : undefined;
  const userId = req.user!.id!;

  if (email && email !== req.user!.email?.toLowerCase()) {
    const other = await findUserByEmail(email);
    if (other && other.id !== userId) {
      throw new ApiError(409, 'This email is already used by another account');
    }
    // The email is where password-reset links go, so changing it needs the password
    // (otherwise anyone holding a stolen session could take the account over).
    const me = await prisma.user.findUnique({ where: { id: userId }, select: { password: true } });
    if (me?.password && !(await bcrypt.compare(String(req.body.currentPassword || ''), me.password))) {
      throw new ApiError(400, 'Enter your current password to change your email');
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
