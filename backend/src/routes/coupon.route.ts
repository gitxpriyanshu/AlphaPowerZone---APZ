import { Router, Request, Response } from 'express';
import { z } from 'zod';
import prisma from '../config/database.js';
import { verifyOwnerJWT, requirePermission } from '../middlewares/ownerAuth.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import { couponUsage, normalizeCode } from '../services/coupon.service.js';

/** Owner coupon management. Customers apply coupons through /payments/quote and checkout. */
const router = Router();
router.use(verifyOwnerJWT, requirePermission('coupons'));

const date = z
  .union([z.string(), z.null()])
  .optional()
  .transform((v) => (v ? new Date(v) : v === null ? null : undefined))
  .refine((d) => d === undefined || d === null || !isNaN(d.getTime()), 'Invalid date');

const couponSchema = z
  .object({
    code: z.string().trim().min(3, 'Code must be at least 3 characters').max(30).regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, - or _ only'),
    description: z.string().max(200).optional().nullable(),
    type: z.enum(['PERCENT', 'FLAT']),
    value: z.coerce.number().positive('Value must be more than 0'),
    maxDiscount: z.coerce.number().positive().optional().nullable(),
    minOrderValue: z.coerce.number().min(0).default(0),
    startsAt: date,
    endsAt: date,
    usageLimit: z.coerce.number().int().positive().optional().nullable(),
    perUserLimit: z.coerce.number().int().min(1).default(1),
    firstOrderOnly: z.boolean().default(false),
    isActive: z.boolean().default(true),
  })
  .refine((c) => c.type !== 'PERCENT' || c.value <= 90, { message: 'Percent discount can be at most 90%' })
  .refine((c) => !c.startsAt || !c.endsAt || c.endsAt > c.startsAt, { message: 'End date must be after start date' });

const parse = (body: unknown) => {
  const r = couponSchema.safeParse(body);
  if (!r.success) throw new ApiError(400, r.error.issues[0]?.message || 'Invalid coupon');
  return { ...r.data, code: normalizeCode(r.data.code) };
};

router.get(
  '/',
  asyncHandler(async (_req: Request, res: Response) => {
    const coupons = await prisma.coupon.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
    const withUsage = await Promise.all(
      coupons.map(async (c) => {
        const u = await couponUsage(c.id);
        return { ...c, uses: u._count, totalDiscount: u._sum.discount || 0 };
      })
    );
    res.json(new ApiResponse(200, withUsage, 'Coupons'));
  })
);

router.post(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const data = parse(req.body);
    if (await prisma.coupon.findUnique({ where: { code: data.code } })) throw new ApiError(409, `Coupon ${data.code} already exists`);
    const coupon = await prisma.coupon.create({ data });
    res.status(201).json(new ApiResponse(201, coupon, 'Coupon created'));
  })
);

router.put(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const id = req.params.id as string;
    const existing = await prisma.coupon.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, 'Coupon not found');
    const data = parse({ ...existing, ...req.body });
    if (data.code !== existing.code && (await prisma.couponRedemption.count({ where: { couponId: id } })) > 0) {
      throw new ApiError(400, 'This coupon has been used, so its code can no longer change. Create a new coupon instead.');
    }
    const coupon = await prisma.coupon.update({ where: { id }, data });
    res.json(new ApiResponse(200, coupon, 'Coupon updated'));
  })
);

/** Used coupons are switched off (kept for order history); unused ones are deleted. */
router.delete(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const id = req.params.id as string;
    const used = await prisma.couponRedemption.count({ where: { couponId: id } });
    if (used > 0) {
      await prisma.coupon.update({ where: { id }, data: { isActive: false } });
      return res.json(new ApiResponse(200, { deactivated: true }, 'Coupon was used before, so it was switched off instead of deleted'));
    }
    await prisma.coupon.delete({ where: { id } });
    res.json(new ApiResponse(200, { deleted: true }, 'Coupon deleted'));
  })
);

export default router;
