import crypto from 'crypto';
import bcrypt from 'bcrypt';
import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { sendEmail, emailLayout, escapeHtml, isEmailConfigured, logNotification } from './notification.service.js';
import { siteUrl } from './seo.service.js';

/** How long an emailed reset link works. */
const RESET_TTL_MS = 30 * 60 * 1000;

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/**
 * True if a login token was issued before the password last changed, so changing or resetting the
 * password signs out every other device. `iat` is the token's issue time in seconds.
 */
export const issuedBeforePasswordChange = (iat: number | undefined, changedAt: Date | null | undefined) =>
  !!changedAt && (iat ?? 0) < Math.floor(changedAt.getTime() / 1000);

/**
 * Change the password from the Profile page. Accounts made with mobile OTP have no password yet:
 * they can set one without the current password (they are already signed in with their phone).
 */
export const changePassword = async (userId: string, currentPassword: string | undefined, newPassword: string) => {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { password: true } });
  if (!user) throw new ApiError(404, 'Account not found');
  if (user.password) {
    if (!currentPassword || !(await bcrypt.compare(currentPassword, user.password))) {
      throw new ApiError(400, 'Your current password is not correct');
    }
    if (await bcrypt.compare(newPassword, user.password)) {
      throw new ApiError(400, 'The new password must be different from the current one');
    }
  }
  await prisma.user.update({
    where: { id: userId },
    data: { password: await bcrypt.hash(newPassword, 10), passwordChangedAt: new Date(), resetTokenHash: null, resetTokenExpires: null },
  });
};

/**
 * "Forgot password": email a one-time link. Always looks the same to the caller whether or not
 * the email has an account, so it can't be used to find out who shops here.
 */
export const requestPasswordReset = async (rawEmail: string) => {
  const email = rawEmail.trim().toLowerCase();
  const user = await prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' } },
    select: { id: true, name: true, email: true },
  });
  if (!user || !isEmailConfigured()) return;

  const token = crypto.randomBytes(32).toString('base64url');
  await prisma.user.update({
    where: { id: user.id },
    data: { resetTokenHash: sha256(token), resetTokenExpires: new Date(Date.now() + RESET_TTL_MS) },
  });

  const link = `${siteUrl()}/reset-password?token=${token}`;
  const html = emailLayout(
    'Reset your password',
    `<p>Hi ${escapeHtml(user.name.split(' ')[0] || 'there')},</p>
<p>Someone (hopefully you) asked to reset the password for your AlphaPowerZone account.</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#C8A96E;color:#111;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold">Choose a new password</a></p>
<p style="font-size:13px;color:#555">This link works once and expires in 30 minutes. If you didn't ask for it, ignore this email: your password stays the same.</p>`
  );
  try {
    const status = await sendEmail(user.email, 'Reset your AlphaPowerZone password', html);
    await logNotification({ template: 'PASSWORD_RESET', recipient: user.email, status });
  } catch (e: any) {
    console.error('[password-reset] email failed:', e?.message);
    await logNotification({ template: 'PASSWORD_RESET', recipient: user.email, status: 'FAILED', error: String(e?.message || e).slice(0, 500) });
  }
};

/** Use the emailed link. Returns the user id so the caller can sign them in. */
export const resetPassword = async (token: string, newPassword: string) => {
  const user = await prisma.user.findUnique({
    where: { resetTokenHash: sha256(token) },
    select: { id: true, resetTokenExpires: true },
  });
  if (!user || !user.resetTokenExpires || user.resetTokenExpires < new Date()) {
    throw new ApiError(400, 'This reset link has expired or was already used. Please ask for a new one.');
  }
  // Clearing the hash in the same update makes the link single-use even if clicked twice at once.
  const { count } = await prisma.user.updateMany({
    where: { id: user.id, resetTokenHash: sha256(token) },
    data: { password: await bcrypt.hash(newPassword, 10), passwordChangedAt: new Date(), resetTokenHash: null, resetTokenExpires: null },
  });
  if (!count) throw new ApiError(400, 'This reset link has expired or was already used. Please ask for a new one.');
  return user.id;
};
