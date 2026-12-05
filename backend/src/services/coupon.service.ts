import { Prisma } from '@prisma/client';
import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Coupons. A use counts only when its order is real: COD orders and paid online orders that
 * were not cancelled/refunded. Abandoned online checkouts don't burn a customer's coupon.
 */

export const normalizeCode = (code: string) => String(code || '').trim().toUpperCase().replace(/\s+/g, '');

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Orders that "used" a coupon. */
const countedOrder: Prisma.OrderWhereInput = {
  status: { notIn: ['CANCELLED', 'REFUNDED'] },
  OR: [{ paymentMethod: 'COD' }, { paymentStatus: 'PAID' }],
};

type Db = Prisma.TransactionClient | typeof prisma;

/** Check a coupon for this customer and cart subtotal; returns the discount in rupees. */
export const evaluateCoupon = async (rawCode: string, userId: string, subtotal: number, db: Db = prisma) => {
  const code = normalizeCode(rawCode);
  const coupon = await db.coupon.findUnique({ where: { code } });
  const now = new Date();
  if (!coupon || !coupon.isActive) throw new ApiError(400, `Coupon ${code} is not valid`);
  if (coupon.startsAt && coupon.startsAt > now) throw new ApiError(400, `Coupon ${code} is not active yet`);
  if (coupon.endsAt && coupon.endsAt < now) throw new ApiError(400, `Coupon ${code} has expired`);
  if (subtotal < coupon.minOrderValue) {
    throw new ApiError(400, `Add items worth ₹${round2(coupon.minOrderValue - subtotal)} more to use ${code} (minimum ₹${coupon.minOrderValue})`);
  }

  if (coupon.usageLimit !== null) {
    const used = await db.couponRedemption.count({ where: { couponId: coupon.id, order: countedOrder } });
    if (used >= coupon.usageLimit) throw new ApiError(400, `Coupon ${code} has been fully used`);
  }
  const usedByUser = await db.couponRedemption.count({ where: { couponId: coupon.id, userId, order: countedOrder } });
  if (usedByUser >= coupon.perUserLimit) throw new ApiError(400, `You have already used ${code}`);
  if (coupon.firstOrderOnly) {
    const previous = await db.order.count({ where: { userId, ...countedOrder } });
    if (previous > 0) throw new ApiError(400, `${code} is only for your first order`);
  }

  let discount = coupon.type === 'PERCENT' ? (subtotal * coupon.value) / 100 : coupon.value;
  if (coupon.type === 'PERCENT' && coupon.maxDiscount) discount = Math.min(discount, coupon.maxDiscount);
  discount = round2(Math.min(discount, subtotal));
  return { coupon, discount };
};

/** Split an order discount across lines in proportion to their value (rounding goes to the last line). */
export const allocateDiscount = <T extends { price: number; qty: number }>(items: T[], discount: number) => {
  const total = items.reduce((n, i) => n + i.price * i.qty, 0);
  let left = discount;
  return items.map((item, idx) => {
    const share = idx === items.length - 1 ? left : round2((discount * item.price * item.qty) / (total || 1));
    left = round2(left - share);
    return { ...item, discount: share };
  });
};

/* ------------------------------ owner CRUD ------------------------------ */

export const couponUsage = async (couponId: string) =>
  prisma.couponRedemption.aggregate({ where: { couponId, order: countedOrder }, _count: true, _sum: { discount: true } });
