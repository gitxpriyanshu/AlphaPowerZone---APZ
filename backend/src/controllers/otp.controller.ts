import { Request, Response } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isSmsOtpConfigured, sendSmsTemplate } from '../services/msg91.service.js';

/**
 * Login / sign-up with a one-time code sent by SMS.
 * - Codes: 6 digits, valid 5 minutes, 5 wrong tries max, only a keyed hash is stored.
 * - Sending: one code per 30 s and 5 per hour per number (plus the IP rate limiter on the route).
 * - New numbers sign up with name + email on the same verify call. An email that already
 *   belongs to an account is refused: linking by email without proving the email would let
 *   anyone take over that account.
 * - A logged-in customer who verifies a number gets it added to their account.
 */

const CODE_TTL_MS = 5 * 60 * 1000;
const RESEND_AFTER_MS = 30 * 1000;
const MAX_SENDS_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

const mobileSchema = z
  .string()
  .transform((v) => v.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, ''))
  .refine((v) => /^[6-9]\d{9}$/.test(v), 'Enter a valid 10-digit Indian mobile number');

const hashCode = (mobile: string, code: string) =>
  crypto.createHmac('sha256', env.JWT_SECRET).update(`otp|${mobile}|${code}`).digest('hex');

const generateTokens = (userId: string) => ({
  accessToken: jwt.sign({ id: userId, type: 'access' }, env.JWT_SECRET, { expiresIn: '7d' }),
  refreshToken: jwt.sign({ id: userId, type: 'refresh' }, env.JWT_SECRET, { expiresIn: '30d' }),
});

/** The customer's id if the request carries a valid customer access token. */
const currentUserId = (req: Request): string | null => {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return null;
  try {
    const d = jwt.verify(token, env.JWT_SECRET) as { id: string; type?: string; role?: string };
    return d.type === 'access' && d.role !== 'owner' ? d.id : null;
  } catch {
    return null;
  }
};

/** POST /auth/otp/send { mobile } */
export const sendOtp = asyncHandler(async (req: Request, res: Response) => {
  const parsed = mobileSchema.safeParse(req.body?.mobile ?? '');
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0].message);
  const mobile = parsed.data;

  if (!isSmsOtpConfigured() && env.NODE_ENV === 'production') {
    throw new ApiError(503, 'Login with mobile number is not available right now. Please use email.');
  }

  const recent = await prisma.otpChallenge.findMany({
    where: { mobile, createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) } },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  if (recent[0] && Date.now() - recent[0].createdAt.getTime() < RESEND_AFTER_MS) {
    const wait = Math.ceil((RESEND_AFTER_MS - (Date.now() - recent[0].createdAt.getTime())) / 1000);
    throw new ApiError(429, `Please wait ${wait} seconds before asking for a new code`);
  }
  if (recent.length >= MAX_SENDS_PER_HOUR) throw new ApiError(429, 'Too many codes requested. Try again in an hour.');

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  // Only the newest code works.
  await prisma.otpChallenge.updateMany({ where: { mobile, consumedAt: null }, data: { consumedAt: new Date() } });
  await prisma.otpChallenge.create({
    data: { mobile, codeHash: hashCode(mobile, code), expiresAt: new Date(Date.now() + CODE_TTL_MS), ip: req.ip?.slice(0, 64) },
  });

  if (isSmsOtpConfigured()) {
    await sendSmsTemplate(env.MSG91_OTP_TEMPLATE_ID!, mobile, { VAR1: code, var1: code, otp: code, OTP: code });
  } else {
    // Development only: no SMS provider, so show the code in the server log.
    console.log(`[otp] (dev, not sent) code for ${mobile}: ${code}`);
  }

  return res.status(200).json(new ApiResponse(200, { sent: true, resendInSeconds: RESEND_AFTER_MS / 1000 }, `Code sent to +91 ${mobile}`));
});

const verifySchema = z.object({
  mobile: mobileSchema,
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80).optional(),
  email: z.string().trim().toLowerCase().email('Enter a valid email').optional(),
});

/** POST /auth/otp/verify { mobile, code, name?, email? } */
export const verifyOtp = asyncHandler(async (req: Request, res: Response) => {
  const parsed = verifySchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0].message);
  const { mobile, code, name, email } = parsed.data;

  const challenge = await prisma.otpChallenge.findFirst({
    where: { mobile, consumedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  });
  if (!challenge) throw new ApiError(400, 'This code has expired. Please request a new one.');
  if (challenge.attempts >= MAX_ATTEMPTS) throw new ApiError(429, 'Too many wrong tries. Please request a new code.');

  const ok = crypto.timingSafeEqual(Buffer.from(challenge.codeHash, 'hex'), Buffer.from(hashCode(mobile, code), 'hex'));
  if (!ok) {
    const updated = await prisma.otpChallenge.update({ where: { id: challenge.id }, data: { attempts: { increment: 1 } } });
    const left = MAX_ATTEMPTS - updated.attempts;
    throw new ApiError(400, left > 0 ? `Incorrect code. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong tries. Please request a new code.');
  }

  const consume = () => prisma.otpChallenge.update({ where: { id: challenge.id }, data: { consumedAt: new Date() } });
  const owner = await prisma.user.findUnique({ where: { mobile } });
  const linkTo = currentUserId(req);

  let user;
  if (linkTo) {
    // Add this verified number to the logged-in account.
    if (owner && owner.id !== linkTo) throw new ApiError(409, 'This mobile number is already linked to another account');
    await consume();
    user = await prisma.user.update({ where: { id: linkTo }, data: { mobile, mobileVerifiedAt: new Date(), phone: mobile } });
  } else if (owner) {
    await consume();
    user = await prisma.user.update({ where: { id: owner.id }, data: { mobileVerifiedAt: new Date() } });
  } else {
    // New customer: the code stays valid while they fill in name and email.
    if (!name || !email) {
      return res.status(200).json(new ApiResponse(200, { needsProfile: true }, 'New here? Add your name and email to finish signing up.'));
    }
    if (await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } })) {
      throw new ApiError(409, 'An account with this email already exists. Log in with email and password, then add your mobile from your profile.');
    }
    await consume();
    user = await prisma.user.create({ data: { name, email, mobile, phone: mobile, mobileVerifiedAt: new Date() } });
  }

  const { accessToken, refreshToken } = generateTokens(user.id);
  const publicUser = { id: user.id, name: user.name, email: user.email, avatar: user.avatar, mobile: user.mobile, role: 'user' as const };
  return res.status(200).json(new ApiResponse(200, { user: publicUser, token: accessToken, refreshToken }, 'Logged in'));
});
