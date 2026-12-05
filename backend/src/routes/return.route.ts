import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { adminWith } from '../middlewares/ownerAuth.middleware.js';
import { userRateLimiter } from '../middlewares/rateLimit.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import {
  getEligibility,
  createReturnSchema,
  createReturn,
  listMyReturns,
  cancelMyReturn,
  listReturns,
  approveReturn,
  rejectReturn,
  schedulePickup,
  markReceived,
  refundReturn,
} from '../services/return.service.js';

const router = Router();
const ok = (res: Response, data: unknown, message = 'ok') => res.json(new ApiResponse(200, data, message));

/* ------------------------------- owner ------------------------------- */
// Registered before the customer routes so /admin isn't read as an id.

router.get('/admin', ...adminWith('returns'), asyncHandler(async (req: Request, res: Response) => ok(res, await listReturns(String(req.query.status || 'ALL')))));

router.post(
  '/admin/:id/approve',
  ...adminWith('returns'),
  asyncHandler(async (req: Request, res: Response) => {
    const amount = req.body?.refundAmount === undefined || req.body?.refundAmount === '' ? undefined : Number(req.body.refundAmount);
    if (amount !== undefined && !Number.isFinite(amount)) throw new ApiError(400, 'Refund amount must be a number');
    ok(res, await approveReturn(req.params.id as string, { refundAmount: amount, note: req.body?.note }), 'Approved');
  })
);
router.post('/admin/:id/reject', ...adminWith('returns'), asyncHandler(async (req: Request, res: Response) => ok(res, await rejectReturn(req.params.id as string, String(req.body?.note || '')), 'Rejected')));
router.post('/admin/:id/pickup', ...adminWith('returns'), asyncHandler(async (req: Request, res: Response) => ok(res, await schedulePickup(req.params.id as string), 'Pickup booked')));
router.post(
  '/admin/:id/received',
  ...adminWith('returns'),
  asyncHandler(async (req: Request, res: Response) => {
    const restock = Array.isArray(req.body?.restock) ? req.body.restock.map(String) : [];
    ok(res, await markReceived(req.params.id as string, restock), 'Marked as received');
  })
);
const refundSchema = z.object({
  method: z.enum(['RAZORPAY', 'MANUAL']),
  amount: z.coerce.number().positive().optional(),
  reference: z.string().max(100).optional(),
});
router.post(
  '/admin/:id/refund',
  ...adminWith('refunds'),
  asyncHandler(async (req: Request, res: Response) => {
    const p = refundSchema.safeParse(req.body || {});
    if (!p.success) throw new ApiError(400, p.error.issues[0]?.message || 'Invalid refund');
    ok(res, await refundReturn(req.params.id as string, p.data), 'Refund recorded');
  })
);

/* ------------------------------ customer ------------------------------ */

router.get('/eligibility/:orderId', verifyJWT, userRateLimiter, asyncHandler(async (req: Request, res: Response) => ok(res, await getEligibility(req.user!.id!, req.params.orderId as string))));
router.get('/', verifyJWT, userRateLimiter, asyncHandler(async (req: Request, res: Response) => ok(res, await listMyReturns(req.user!.id!, req.query.orderId ? String(req.query.orderId) : undefined))));
router.post(
  '/',
  verifyJWT,
  userRateLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const p = createReturnSchema.safeParse(req.body || {});
    if (!p.success) throw new ApiError(400, p.error.issues[0]?.message || 'Invalid request');
    const r = await createReturn(req.user!.id!, p.data);
    res.status(201).json(new ApiResponse(201, r, 'Request submitted'));
  })
);
router.post('/:id/cancel', verifyJWT, userRateLimiter, asyncHandler(async (req: Request, res: Response) => ok(res, await cancelMyReturn(req.user!.id!, req.params.id as string), 'Request withdrawn')));

export default router;
