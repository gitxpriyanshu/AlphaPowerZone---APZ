import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { adminWith } from '../middlewares/ownerAuth.middleware.js';
import { userRateLimiter } from '../middlewares/rateLimit.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import {
  publicConfig,
  myRewards,
  applyReferral,
  ownerOverview,
  settingsSchema,
  updateSettings,
  adjustSchema,
  adjustPoints,
  customerPoints,
} from '../services/rewards.service.js';

/** Reward points and "invite a friend". */
const router = Router();

const parse = <T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> => {
  const r = schema.safeParse(body);
  if (!r.success) throw new ApiError(400, r.error.issues[0]?.message || 'Invalid input');
  return r.data;
};

/** What the shop shows: is it on, how much you earn, what a friend gets. */
router.get(
  '/config',
  asyncHandler(async (_req: Request, res: Response) => {
    res.set('Cache-Control', 'public, max-age=60');
    res.json(new ApiResponse(200, await publicConfig(), 'Rewards'));
  })
);

/** The customer's points, invite link, friends and history. */
router.get(
  '/me',
  verifyJWT,
  asyncHandler(async (req: Request, res: Response) => {
    res.json(new ApiResponse(200, await myRewards(req.user!.id!), 'Your rewards'));
  })
);

/** A new customer adds the invite code from the link they came in with. */
router.post(
  '/referral',
  verifyJWT,
  userRateLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const { code } = parse(z.object({ code: z.string().trim().min(3, 'Enter the invite code').max(20) }), req.body);
    res.json(new ApiResponse(200, await applyReferral(req.user!.id!, code), 'Invite code added'));
  })
);

/* -------------------------------- owner -------------------------------- */

router.get(
  '/admin',
  ...adminWith('coupons'),
  asyncHandler(async (req: Request, res: Response) => {
    const days = [7, 30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    res.json(new ApiResponse(200, await ownerOverview(days), 'Rewards overview'));
  })
);

router.put(
  '/admin/settings',
  ...adminWith('coupons'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(new ApiResponse(200, await updateSettings(parse(settingsSchema, req.body)), 'Rewards settings saved'));
  })
);

router.get(
  '/admin/customer',
  ...adminWith('coupons'),
  asyncHandler(async (req: Request, res: Response) => {
    const email = String(req.query.email || '').trim();
    if (!email) throw new ApiError(400, 'Enter the customer\'s email');
    res.json(new ApiResponse(200, await customerPoints(email), 'Customer points'));
  })
);

router.post(
  '/admin/adjust',
  ...adminWith('coupons'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(new ApiResponse(200, await adjustPoints(req.owner?.id, parse(adjustSchema, req.body)), 'Points updated'));
  })
);

export default router;
