import rateLimit, { ipKeyGenerator, MemoryStore, Options, Store, IncrementResponse } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { Request, Response } from 'express';
import { getRedis, withTimeout } from '../config/redis.js';

/**
 * Rate limiters.
 *
 * Logged-in routes are limited per USER (not per IP), so many shoppers behind the
 * same mobile-carrier IP or Render's proxy never block each other (the old shared
 * 30-requests-per-IP limiter caused false 429 errors). Login is limited per EMAIL,
 * which stops password guessing even if the attacker rotates IPs.
 *
 * Counts live in Redis when REDIS_URL is set (shared by every backend instance and kept across
 * restarts), otherwise in memory. If Redis is slow or down, each limiter quietly switches to
 * its in-memory count, so shoppers are never blocked and logins stay protected.
 */

/** Redis first, in-memory fallback. */
class SharedStore implements Store {
  private memory = new MemoryStore();
  private redis: RedisStore | null;
  prefix: string;

  constructor(name: string) {
    this.prefix = `rl:${name}:`;
    const c = getRedis();
    this.redis = c ? new RedisStore({ prefix: this.prefix, sendCommand: (...args: string[]) => c.sendCommand(args) }) : null;
  }

  init(options: Options) {
    this.memory.init(options);
    this.redis?.init(options).catch(() => {
      /* Redis not reachable yet: the store reloads its script on first use */
    });
  }

  async increment(key: string): Promise<IncrementResponse> {
    if (this.redis && getRedis()?.isReady) {
      try {
        return await withTimeout(this.redis.increment(key), 500);
      } catch {
        /* fall through to memory */
      }
    }
    return this.memory.increment(key);
  }

  async decrement(key: string) {
    await Promise.allSettled([this.memory.decrement(key), this.redis && getRedis()?.isReady ? withTimeout(this.redis.decrement(key), 500) : null]);
  }

  async resetKey(key: string) {
    await Promise.allSettled([this.memory.resetKey(key), this.redis && getRedis()?.isReady ? withTimeout(this.redis.resetKey(key), 500) : null]);
  }

  shutdown() {
    this.memory.shutdown();
  }
}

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
  store: new SharedStore('public'),
  windowMs: 15 * 60 * 1000,
  limit: 300,
  keyGenerator: ip,
  handler: jsonHandler('Too many requests, please try again in a few minutes'),
});

/** Login / register / owner sign-in: per email address (falls back to IP). */
export const loginRateLimiter = rateLimit({
  ...base,
  store: new SharedStore('login'),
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
  store: new SharedStore('owner-login'),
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
  store: new SharedStore('user'),
  windowMs: 15 * 60 * 1000,
  limit: 600,
  keyGenerator: (req: Request) => (req.user?.id ? `user:${req.user.id}` : `ip:${ip(req)}`),
  handler: jsonHandler('Too many requests, please slow down'),
});

/** Checkout / payment calls: per user. Use AFTER verifyJWT. */
export const checkoutRateLimiter = rateLimit({
  ...base,
  store: new SharedStore('checkout'),
  windowMs: 15 * 60 * 1000,
  limit: 40,
  keyGenerator: (req: Request) => (req.user?.id ? `checkout:${req.user.id}` : `checkout-ip:${ip(req)}`),
  handler: jsonHandler('Too many checkout attempts, please wait a few minutes'),
});

/** AI plan generation is expensive (LLM quota): per user. Use AFTER verifyJWT. */
export const aiRateLimiter = rateLimit({
  ...base,
  store: new SharedStore('ai'),
  windowMs: 60 * 60 * 1000,
  limit: 10,
  keyGenerator: (req: Request) => (req.user?.id ? `ai:${req.user.id}` : `ai-ip:${ip(req)}`),
  handler: jsonHandler('You have generated several plans recently. Please try again in an hour.'),
});

/** "Notify me when back in stock" (no login needed): per IP. */
export const stockAlertLimiter = rateLimit({
  ...base,
  store: new SharedStore('stock-alert'),
  windowMs: 60 * 60 * 1000,
  limit: 30,
  keyGenerator: (req: Request) => `stock-alert:${ip(req)}`,
  handler: jsonHandler('Too many requests. Please try again later.'),
});

/** @deprecated kept so older imports compile; same as userRateLimiter. */
export const authRateLimiter = userRateLimiter;

/**
 * OTP sending per IP (on top of the per-number limit), so one client can't fire codes at
 * thousands of numbers ("SMS pumping" fraud runs up the SMS bill).
 */
export const otpSendIpLimiter = rateLimit({
  ...base,
  store: new SharedStore('otp-ip'),
  windowMs: 60 * 60 * 1000,
  limit: 20,
  keyGenerator: (req: Request) => `otp-ip:${ip(req)}`,
  handler: jsonHandler('Too many codes requested from this network. Please try again later.'),
});

/** Gift card balance checks / applying a code: few tries, so codes can't be guessed. Per IP and per user. */
export const giftCardCheckLimiter = rateLimit({
  ...base,
  store: new SharedStore('gift-check'),
  windowMs: 15 * 60 * 1000,
  limit: 15,
  keyGenerator: (req: Request) => (req.user?.id ? `gift:${req.user.id}` : `gift-ip:${ip(req)}`),
  handler: jsonHandler('Too many gift card tries. Please wait 15 minutes and try again.'),
});
