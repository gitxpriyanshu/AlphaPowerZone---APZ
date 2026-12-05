import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { adminWith } from '../middlewares/ownerAuth.middleware.js';
import { checkoutRateLimiter, giftCardCheckLimiter, userRateLimiter } from '../middlewares/rateLimit.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import { env } from '../config/env.js';
import {
  MIN_AMOUNT,
  MAX_AMOUNT,
  checkBalance,
  buySchema,
  startPurchase,
  verifyPurchase,
  myGiftCards,
  issueSchema,
  issueCard,
  resendCard,
  voidCard,
  ownerList,
  ownerStats,
} from '../services/giftCard.service.js';

/** Gift cards: buy one for someone, check a balance, and the owner's list. */
const router = Router();

const parse = <T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> => {
  const r = schema.safeParse(body);
  if (!r.success) throw new ApiError(400, r.error.issues[0]?.message || 'Invalid input');
  return r.data;
};

/** Limits the shop shows on the gift card page. */
router.get('/config', (_req: Request, res: Response) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.json(new ApiResponse(200, { min: MIN_AMOUNT, max: MAX_AMOUNT, validMonths: env.GIFT_CARD_VALID_MONTHS }, 'Gift cards'));
});

/** Balance of a code (anyone; strictly limited so codes can't be guessed). */
router.post(
  '/check',
  giftCardCheckLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const { code } = parse(z.object({ code: z.string().trim().min(4, 'Enter the gift card code').max(40) }), req.body);
    res.json(new ApiResponse(200, await checkBalance(code), 'Gift card balance'));
  })
);

/** Start buying a card: returns the Razorpay order to pay. */
router.post(
  '/buy',
  verifyJWT,
  checkoutRateLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json(new ApiResponse(201, await startPurchase(req.user!.id!, parse(buySchema, req.body)), 'Gift card payment started'));
  })
);

/** Paid: check the payment and switch the card on (the code is shown once, and emailed). */
router.post(
  '/verify',
  verifyJWT,
  checkoutRateLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    res.json(new ApiResponse(200, await verifyPurchase(req.user!.id!, req.body), 'Gift card sent'));
  })
);

/** Cards this customer bought, and cards sent to their email. */
router.get(
  '/mine',
  verifyJWT,
  userRateLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    res.json(new ApiResponse(200, await myGiftCards(req.user!.id!), 'Your gift cards'));
  })
);

/* -------------------------------- owner -------------------------------- */

router.get(
  '/admin',
  ...adminWith('coupons'),
  asyncHandler(async (req: Request, res: Response) => {
    const [list, stats] = await Promise.all([
      ownerList({ q: String(req.query.q || '').trim() || undefined, status: String(req.query.status || '') || undefined, page: Number(req.query.page) || 1 }),
      ownerStats(),
    ]);
    res.json(new ApiResponse(200, { ...list, stats }, 'Gift cards'));
  })
);

router.post(
  '/admin/issue',
  ...adminWith('coupons'),
  asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json(new ApiResponse(201, await issueCard(req.owner?.id, parse(issueSchema, req.body)), 'Gift card issued'));
  })
);

router.post(
  '/admin/:id/resend',
  ...adminWith('coupons'),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(new ApiResponse(200, await resendCard(req.params.id as string), 'Gift card sent again with a new code'));
  })
);

router.post(
  '/admin/:id/void',
  ...adminWith('coupons'),
  asyncHandler(async (req: Request, res: Response) => {
    const { note } = parse(z.object({ note: z.string().trim().min(3, 'Say why').max(200) }), req.body);
    res.json(new ApiResponse(200, await voidCard(req.params.id as string, note), 'Gift card cancelled'));
  })
);

export default router;
