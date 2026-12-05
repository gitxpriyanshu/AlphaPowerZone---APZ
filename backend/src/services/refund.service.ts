import prisma from '../config/database.js';
import razorpay from '../config/razorpay.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { amountDue } from '../utils/money.js';

/**
 * Refunds.
 * - RAZORPAY: money goes back to the customer's original online payment (Razorpay refund API).
 * - MANUAL: for COD orders (or anything paid outside Razorpay) the owner sends money by UPI/bank
 *   and records the UTR here, so the books and the customer's order page stay correct.
 * The total refunded on an order can never exceed what the customer paid.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;

export const refundedSoFar = async (orderId: string) =>
  round2(
    (
      await prisma.refund.aggregate({ where: { orderId, status: { in: ['PENDING', 'PROCESSED'] } }, _sum: { amount: true } })
    )._sum.amount || 0
  );

export type RefundInput = {
  orderId: string;
  amount: number;
  method: 'RAZORPAY' | 'MANUAL';
  reference?: string | null;
  note?: string | null;
  returnRequestId?: string | null;
};

export const createRefund = async (input: RefundInput) => {
  const order = await prisma.order.findUnique({ where: { id: input.orderId } });
  if (!order) throw new ApiError(404, 'Order not found');
  const amount = round2(input.amount);
  if (!(amount > 0)) throw new ApiError(400, 'Refund amount must be more than 0');

  // Money only: a gift-card part goes back on the card by itself (cancelled) or as a card credit (returns).
  const paid = order.paymentStatus === 'PAID' || order.paymentStatus === 'REFUNDED' ? amountDue(order) : 0;
  if (paid <= 0) throw new ApiError(400, 'Nothing was paid in money on this order, so there is nothing to refund');
  const already = await refundedSoFar(order.id);
  if (amount > round2(paid - already)) {
    throw new ApiError(400, `Only ₹${round2(paid - already)} can still be refunded on this order (₹${already} already refunded)`);
  }

  if (input.method === 'RAZORPAY') {
    if (order.paymentMethod !== 'ONLINE' || !order.razorpayPaymentId) {
      throw new ApiError(400, 'This order was not paid online through Razorpay. Refund it by UPI/bank and record it as a manual refund.');
    }
    if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) throw new ApiError(503, 'Razorpay is not configured');
    let rzp: any;
    try {
      rzp = await razorpay.payments.refund(order.razorpayPaymentId, {
        amount: Math.round(amount * 100),
        speed: 'normal',
        notes: { orderId: order.id, ...(input.returnRequestId ? { returnRequestId: input.returnRequestId } : {}) },
        receipt: `refund_${order.id}`.slice(0, 40),
      } as any);
    } catch (e: any) {
      const msg =
        e?.error?.description ||
        (e?.statusCode === 404
          ? "payment not found (is it from the other Razorpay mode, test vs live, or another account?)"
          : e?.statusCode === 400
          ? 'refund not allowed for this payment (already fully refunded, or too old)'
          : e?.message || `HTTP ${e?.statusCode ?? 'error'}`);
      throw new ApiError(502, `Razorpay: ${msg}`);
    }
    return prisma.refund.create({
      data: {
        orderId: order.id,
        returnRequestId: input.returnRequestId ?? null,
        amount,
        method: 'RAZORPAY',
        status: rzp?.status === 'processed' ? 'PROCESSED' : rzp?.status === 'failed' ? 'FAILED' : 'PENDING',
        razorpayRefundId: rzp?.id ?? null,
        note: input.note ?? null,
      },
    });
  }

  if (!input.reference || input.reference.trim().length < 4) {
    throw new ApiError(400, 'Enter the UPI/bank transaction reference (UTR) for a manual refund');
  }
  return prisma.refund.create({
    data: {
      orderId: order.id,
      returnRequestId: input.returnRequestId ?? null,
      amount,
      method: 'MANUAL',
      status: 'PROCESSED',
      reference: input.reference.trim().slice(0, 100),
      note: input.note ?? null,
    },
  });
};

/** After a refund: mark the payment refunded once the whole amount has gone back. */
export const settleOrderAfterRefund = async (orderId: string) => {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return;
  if (order.paymentStatus !== 'PAID') return;
  const refunded = await refundedSoFar(orderId);
  // Cancelled / returned to origin: the gift-card part goes back on the card by itself, so only money counts.
  // Otherwise (returns): money refunded + gift-card credits must cover the whole order.
  const closing = ['CANCELLED', 'RTO'].includes(order.status);
  const target = round2(closing ? amountDue(order) : order.total);
  if (target <= 0) return;
  const credits = closing
    ? 0
    : (await prisma.giftCardCredit.aggregate({ where: { orderId }, _sum: { amount: true } }))._sum.amount || 0;
  if (round2(refunded + credits) >= target) {
    await prisma.order.update({
      where: { id: orderId },
      // A cancelled or returned-to-origin order that is fully refunded is closed as REFUNDED.
      data: { paymentStatus: 'REFUNDED', ...(['CANCELLED', 'RTO'].includes(order.status) ? { status: 'REFUNDED' as const } : {}) },
    });
  }
};
