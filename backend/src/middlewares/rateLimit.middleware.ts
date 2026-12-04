import rateLimit, { ipKeyGenerator, Options } from 'express-rate-limit';
import { Request, Response } from 'express';

/**
 * Rate limiters.
 *
 * Logged-in routes are limited per USER (not per IP), so many shoppers behind the
 * same mobile-carrier IP or Render's proxy never block each other (the old shared
 * 30-requests-per-IP limiter caused false 429 errors). Login is limited per EMAIL,
 * which stops password guessing even if the attacker rotates IPs.
 *
 * Note: these use in-memory stores. With more than one backend instance, switch to
 * a Redis store (rate-limit-redis) so limits are shared.
 */

const ip = (req: Request) => ipKeyGenerator(req.ip || '0.0.0.0');

const jsonHandler = (message: string) => (_req: Request, res: Response) =>
  res.status(429).json({ statusCode: 429, success: false, message, errors: [] });

const base: Partial<Options> = {
  standardHeaders: true,
  legacyHeaders: false,
  // Render sits behind a proxy and app.ts trusts it; we key by user/email where it matters.
  validate: { trustProxy: false, xForwardedForHeader: false },
};

/** Anonymous public endpoints (pincode lookup, reviews list, guest tracking): per IP. */
export const publicRateLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 300,
  keyGenerator: ip,
  handler: jsonHandler('Too many requests, please try again in a few minutes'),
});

/** Login / register / owner sign-in: per email address (falls back to IP). */
export const loginRateLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: (req: Request) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const mobile = typeof req.body?.mobile === 'string' ? req.body.mobile.replace(/\D/g, '').slice(-10) : '';
    // OTP requests are limited per number; password logins per email; anything else per IP.
    return mobile ? `mobile:${mobile}` : email ? `email:${email}` : `ip:${ip(req)}`;
  },
  handler: jsonHandler('Too many login attempts, please try again after 15 minutes'),
});

/** Stricter limiter for the owner/admin sign-in. */
export const ownerLoginRateLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 5,
  keyGenerator: (req: Request) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    return email ? `owner:${email}` : `owner-ip:${ip(req)}`;
  },
  handler: jsonHandler('Too many attempts, please try again after 15 minutes'),
});

/** Normal logged-in activity (wishlist, addresses, tracker, reviews, orders): per user. Use AFTER verifyJWT. */
export const userRateLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 600,
  keyGenerator: (req: Request) => (req.user?.id ? `user:${req.user.id}` : `ip:${ip(req)}`),
  handler: jsonHandler('Too many requests, please slow down'),
});

/** Checkout / payment calls: per user. Use AFTER verifyJWT. */
export const checkoutRateLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 40,
  keyGenerator: (req: Request) => (req.user?.id ? `checkout:${req.user.id}` : `checkout-ip:${ip(req)}`),
  handler: jsonHandler('Too many checkout attempts, please wait a few minutes'),
});

/** AI plan generation is expensive (LLM quota): per user. Use AFTER verifyJWT. */
export const aiRateLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  limit: 10,
  keyGenerator: (req: Request) => (req.user?.id ? `ai:${req.user.id}` : `ai-ip:${ip(req)}`),
  handler: jsonHandler('You have generated several plans recently. Please try again in an hour.'),
});

/** @deprecated kept so older imports compile; same as userRateLimiter. */
export const authRateLimiter = userRateLimiter;

/**
 * OTP sending per IP (on top of the per-number limit), so one client can't fire codes at
 * thousands of numbers ("SMS pumping" fraud runs up the SMS bill).
 */
export const otpSendIpLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  limit: 20,
  keyGenerator: (req: Request) => `otp-ip:${ip(req)}`,
  handler: jsonHandler('Too many codes requested from this network. Please try again later.'),
});
