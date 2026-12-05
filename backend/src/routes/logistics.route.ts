import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { adminWith } from '../middlewares/ownerAuth.middleware.js';
import { publicRateLimiter } from '../middlewares/rateLimit.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { safeEqual } from '../services/payment.service.js';
import {
  isShiprocketConfigured,
  checkServiceability,
  shipOrder,
  cancelShipment,
  refreshTracking,
  applyTracking,
} from '../services/shiprocket.service.js';

// Note: Shiprocket rejects webhook URLs containing "shiprocket", "kartrocket", "sr" or "kr",
// so this router is mounted at /logistics and the hook is /logistics/tracking-hook.
const router = Router();

/** GET /logistics/serviceability?pincode=302001&cod=1 — delivery estimate for a PIN (public). */
router.get(
  '/serviceability',
  publicRateLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const pincode = String(req.query.pincode || '');
    if (!/^\d{6}$/.test(pincode)) throw new ApiError(400, 'Enter a valid 6-digit PIN code');
    if (!isShiprocketConfigured()) {
      return res.json(new ApiResponse(200, { configured: false }, 'Delivery check not configured'));
    }
    const cod = req.query.cod === '1' || req.query.cod === 'true';
    const weightGrams = Math.min(50_000, Math.max(50, Number(req.query.weight) || env.DEFAULT_ITEM_WEIGHT_GRAMS));
    try {
      const result = await checkServiceability(pincode, { cod, weightGrams });
      return res.json(new ApiResponse(200, { configured: true, pincode, ...result }, 'Delivery checked'));
    } catch (e) {
      console.warn('[logistics] serviceability failed', (e as Error).message);
      return res.json(new ApiResponse(200, { configured: true, pincode, error: true }, 'Could not check delivery right now'));
    }
  })
);

router.get('/status', ...adminWith('orders', 'shipping'), (_req, res) => {
  res.json(new ApiResponse(200, { configured: isShiprocketConfigured(), webhook: !!env.SHIPROCKET_WEBHOOK_TOKEN }, 'ok'));
});

const shipSchema = z.object({
  weightGrams: z.coerce.number().int().min(10).max(100_000).optional(),
  length: z.coerce.number().min(1).max(300).optional(),
  breadth: z.coerce.number().min(1).max(300).optional(),
  height: z.coerce.number().min(1).max(300).optional(),
  courierId: z.coerce.number().int().positive().optional(),
});

/** POST /logistics/orders/:id/ship (owner) — book courier, pickup and label. */
router.post(
  '/orders/:id/ship',
  ...adminWith('shipping'),
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = shipSchema.safeParse(req.body || {});
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message || 'Invalid package details');
    const order = await shipOrder(req.params.id as string, parsed.data);
    return res.json(new ApiResponse(200, order, 'Courier booked'));
  })
);

router.post(
  '/orders/:id/cancel-shipment',
  ...adminWith('shipping'),
  asyncHandler(async (req: Request, res: Response) => {
    await cancelShipment(req.params.id as string);
    return res.json(new ApiResponse(200, {}, 'Courier booking cancelled'));
  })
);

router.post(
  '/orders/:id/refresh-tracking',
  ...adminWith('shipping'),
  asyncHandler(async (req: Request, res: Response) => {
    const order = await refreshTracking(req.params.id as string);
    return res.json(new ApiResponse(200, order, 'Tracking updated'));
  })
);

/**
 * POST /logistics/tracking-hook — Shiprocket tracking webhook.
 * Authenticated by the x-api-key token set in the Shiprocket panel. Always answers 200 for a
 * valid token (Shiprocket expects 200), even for AWBs we don't know.
 */
router.post('/tracking-hook', async (req: Request, res: Response) => {
  const expected = env.SHIPROCKET_WEBHOOK_TOKEN;
  if (!expected || !safeEqual(String(req.headers['x-api-key'] || ''), expected)) {
    return res.status(401).json({ status: 'unauthorized' });
  }
  try {
    const b = req.body || {};
    const awb = b.awb ? String(b.awb) : null;
    const order =
      (awb && (await prisma.order.findUnique({ where: { awbCode: awb }, select: { id: true } }))) ||
      (b.order_id && (await prisma.order.findUnique({ where: { id: String(b.order_id) }, select: { id: true } }))) ||
      null;
    if (order && b.current_status) {
      await applyTracking(order.id, String(b.current_status), Array.isArray(b.scans) ? b.scans : [], b.etd);
    }
  } catch (e) {
    console.error('[logistics] webhook error', e);
  }
  return res.status(200).json({ status: 'ok' });
});

export default router;
