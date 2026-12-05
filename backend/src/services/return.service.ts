import { z } from 'zod';
import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { restoreStock, decrementStock } from './payment.service.js';
import { creditReturnedPoints } from './rewards.service.js';
import { creditGiftCard } from './giftCard.service.js';
import { splitRefund } from '../utils/money.js';
import { createRefund, settleOrderAfterRefund } from './refund.service.js';
import { bookReturnPickup } from './shiprocket.service.js';
import { notifyReturn } from './notification.service.js';
import { variantLabelOf } from './variant.service.js';

/**
 * Returns and exchanges for delivered orders.
 * Flow: customer requests -> owner approves (or rejects) -> reverse pickup -> parcel received
 * (optionally restocked) -> refund (RETURN) or replacement order shipped (EXCHANGE).
 */

export const RETURN_REASONS = {
  SIZE_ISSUE: 'Size or fit issue',
  DAMAGED: 'Arrived damaged',
  WRONG_ITEM: 'Wrong item received',
  NOT_AS_DESCRIBED: 'Not as described',
  QUALITY_ISSUE: 'Quality issue',
  CHANGED_MIND: 'Changed my mind',
  OTHER: 'Other',
} as const;
type Reason = keyof typeof RETURN_REASONS;
/** Reasons where the seller is at fault: allowed even for non-returnable items, photo required. */
const SELLER_FAULT: Reason[] = ['DAMAGED', 'WRONG_ITEM'];

const round2 = (n: number) => Math.round(n * 100) / 100;
const OPEN_STATUSES = ['REQUESTED', 'APPROVED', 'PICKUP_BOOKED', 'RECEIVED', 'REFUNDED', 'EXCHANGED', 'CLOSED'] as const;

const loadOrderForReturn = (orderId: string) =>
  prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: {
        include: {
          product: { select: { id: true, name: true, images: true, returnPolicy: true, variants: { where: { isActive: true }, orderBy: { position: 'asc' } } } },
          returnItems: { include: { returnRequest: { select: { status: true } } } },
        },
      },
    },
  });

/** What can still be returned/exchanged on this order, per line. */
export const getEligibility = async (userId: string, orderId: string) => {
  const order = await loadOrderForReturn(orderId);
  if (!order || order.userId !== userId) throw new ApiError(404, 'Order not found');

  const deliveredAt = order.deliveredAt ?? (order.status === 'DELIVERED' ? order.updatedAt : null);
  const windowEnds = deliveredAt ? new Date(deliveredAt.getTime() + env.RETURN_WINDOW_DAYS * 24 * 3600 * 1000) : null;
  const open = order.status === 'DELIVERED' && order.paymentMethod !== 'EXCHANGE' && !!windowEnds && windowEnds > new Date();

  const items = order.items.map((i) => {
    const used = i.returnItems.filter((r) => r.returnRequest.status !== 'REJECTED').reduce((n, r) => n + r.qty, 0);
    const policy = i.product.returnPolicy;
    return {
      orderItemId: i.id,
      productId: i.productId,
      name: i.product.name,
      image: i.product.images[0] || null,
      option: i.variantLabel,
      variantId: i.variantId,
      qty: i.qty,
      returnableQty: Math.max(0, i.qty - used),
      policy,
      canReturn: policy === 'RETURNABLE',
      canExchange: policy !== 'NON_RETURNABLE',
      exchangeOptions: i.product.variants
        .filter((v) => v.id !== i.variantId && v.stock > 0)
        .map((v) => ({ variantId: v.id, label: variantLabelOf(v) || 'Standard' })),
    };
  });

  return {
    open,
    windowEnds,
    windowDays: env.RETURN_WINDOW_DAYS,
    paymentMethod: order.paymentMethod,
    reasons: RETURN_REASONS,
    items,
    message: !deliveredAt
      ? 'Returns open once your order is delivered.'
      : !open
      ? `The ${env.RETURN_WINDOW_DAYS}-day return window for this order has ended.`
      : null,
  };
};

export const createReturnSchema = z.object({
  orderId: z.string().min(1),
  type: z.enum(['RETURN', 'EXCHANGE']),
  reason: z.enum(Object.keys(RETURN_REASONS) as [Reason, ...Reason[]]),
  comment: z.string().trim().max(1000).optional().nullable(),
  images: z.array(z.string().url().max(500)).max(5).default([]),
  refundUpi: z
    .string()
    .trim()
    .regex(/^[\w.-]{2,256}@[a-zA-Z]{2,64}$/, 'Enter a valid UPI ID, e.g. name@okhdfcbank')
    .optional()
    .nullable(),
  items: z
    .array(z.object({ orderItemId: z.string().min(1), qty: z.coerce.number().int().min(1), exchangeVariantId: z.string().optional().nullable() }))
    .min(1, 'Choose at least one item')
    .max(50),
});

export const createReturn = async (userId: string, input: z.infer<typeof createReturnSchema>) => {
  const eligibility = await getEligibility(userId, input.orderId);
  if (!eligibility.open) throw new ApiError(400, eligibility.message || 'Returns are not open for this order');
  const sellerFault = SELLER_FAULT.includes(input.reason);
  if (sellerFault && input.images.length === 0) throw new ApiError(400, 'Please add at least one photo of the problem');
  if (input.type === 'RETURN' && eligibility.paymentMethod === 'COD' && !input.refundUpi) {
    throw new ApiError(400, 'Enter your UPI ID so we can send the refund for this Cash on Delivery order');
  }

  const seen = new Set<string>();
  for (const line of input.items) {
    if (seen.has(line.orderItemId)) throw new ApiError(400, 'Each item can be listed only once');
    seen.add(line.orderItemId);
    const item = eligibility.items.find((i) => i.orderItemId === line.orderItemId);
    if (!item) throw new ApiError(400, 'One of the items is not part of this order');
    if (line.qty > item.returnableQty) throw new ApiError(400, `Only ${item.returnableQty} of ${item.name} can be returned`);
    if (input.type === 'RETURN' && !item.canReturn && !sellerFault) {
      throw new ApiError(400, `${item.name} can't be returned${item.canExchange ? ' (exchange only)' : ' unless it arrived damaged or wrong'}`);
    }
    if (input.type === 'EXCHANGE') {
      if (!item.canExchange && !sellerFault) throw new ApiError(400, `${item.name} can't be exchanged`);
      if (!line.exchangeVariantId) throw new ApiError(400, `Choose the size/option you want instead of ${item.name}`);
      if (!item.exchangeOptions.some((o) => o.variantId === line.exchangeVariantId)) {
        throw new ApiError(400, `That option of ${item.name} is not available for exchange`);
      }
    }
  }

  const request = await prisma.returnRequest.create({
    data: {
      orderId: input.orderId,
      userId,
      type: input.type,
      reason: input.reason,
      comment: input.comment || null,
      images: input.images,
      refundUpi: input.type === 'RETURN' ? input.refundUpi || null : null,
      items: {
        create: input.items.map((l) => ({
          orderItemId: l.orderItemId,
          qty: l.qty,
          exchangeVariantId: input.type === 'EXCHANGE' ? l.exchangeVariantId : null,
        })),
      },
    },
    include: { items: true },
  });
  notifyReturn(request.id, 'RETURN_REQUESTED');
  return request;
};

export const listMyReturns = (userId: string, orderId?: string) =>
  prisma.returnRequest.findMany({
    where: { userId, ...(orderId ? { orderId } : {}) },
    include: {
      items: { include: { orderItem: { select: { variantLabel: true, product: { select: { name: true, images: true } } } } } },
      refunds: { select: { amount: true, method: true, status: true, reference: true, createdAt: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

export const cancelMyReturn = async (userId: string, id: string) => {
  const r = await prisma.returnRequest.findUnique({ where: { id } });
  if (!r || r.userId !== userId) throw new ApiError(404, 'Return request not found');
  if (r.status !== 'REQUESTED') throw new ApiError(400, 'This request is already being processed. Please contact support.');
  return prisma.returnRequest.update({ where: { id }, data: { status: 'CLOSED', ownerNote: 'Withdrawn by customer' } });
};

/* --------------------------------- owner --------------------------------- */

const ownerInclude = {
  order: {
    select: {
      id: true, total: true, discount: true, paymentMethod: true, paymentStatus: true, razorpayPaymentId: true, giftCardId: true, giftCardAmount: true, deliveredAt: true,
      address: true, user: { select: { name: true, email: true } },
    },
  },
  items: { include: { orderItem: { include: { product: { select: { name: true, images: true } } } } } },
  refunds: true,
  exchangeOrder: { select: { id: true, status: true, awbCode: true } },
} as const;

export const listReturns = (status?: string) =>
  prisma.returnRequest.findMany({
    where: status && status !== 'ALL' ? { status: status as any } : {},
    include: ownerInclude,
    orderBy: { createdAt: 'desc' },
    take: 300,
  });

const loadForOwner = async (id: string) => {
  const r = await prisma.returnRequest.findUnique({ where: { id }, include: ownerInclude });
  if (!r) throw new ApiError(404, 'Return request not found');
  return r;
};

/** Value of the returned lines as actually paid (price minus their share of the coupon). Shipping is not refunded. */
export const suggestedRefund = (r: Awaited<ReturnType<typeof loadForOwner>>) =>
  round2(r.items.reduce((n, i) => n + (i.orderItem.price - (i.orderItem.discount || 0) / i.orderItem.qty) * i.qty, 0));

export const approveReturn = async (id: string, opts: { refundAmount?: number; note?: string }) => {
  const r = await loadForOwner(id);
  if (r.status !== 'REQUESTED') throw new ApiError(400, `This request is already ${r.status.toLowerCase()}`);
  const refundAmount = r.type === 'RETURN' ? round2(opts.refundAmount ?? suggestedRefund(r)) : null;
  if (refundAmount !== null && (refundAmount < 0 || refundAmount > r.order.total)) throw new ApiError(400, 'Refund amount is more than the order total');
  await prisma.returnRequest.update({ where: { id }, data: { status: 'APPROVED', refundAmount, ownerNote: opts.note || null } });
  notifyReturn(id, 'RETURN_APPROVED');
  return loadForOwner(id);
};

export const rejectReturn = async (id: string, note: string) => {
  const r = await loadForOwner(id);
  if (!['REQUESTED', 'APPROVED'].includes(r.status)) throw new ApiError(400, `This request is already ${r.status.toLowerCase()}`);
  if (!note || note.trim().length < 5) throw new ApiError(400, 'Tell the customer why (at least a few words)');
  await prisma.returnRequest.update({ where: { id }, data: { status: 'REJECTED', ownerNote: note.trim() } });
  notifyReturn(id, 'RETURN_REJECTED');
  return loadForOwner(id);
};

export const schedulePickup = async (id: string) => {
  const r = await loadForOwner(id);
  if (r.status !== 'APPROVED') throw new ApiError(400, 'Approve the request before booking the pickup');
  const booked = await bookReturnPickup(r);
  await prisma.returnRequest.update({ where: { id }, data: { status: 'PICKUP_BOOKED', ...booked } });
  notifyReturn(id, 'RETURN_PICKUP');
  return loadForOwner(id);
};

/**
 * Parcel is back at the warehouse. Restock the items the owner ticks (unopened/undamaged).
 * For an exchange, a free replacement order is created with the new size/option, ready to ship.
 */
export const markReceived = async (id: string, restockIds: string[]) => {
  const r = await loadForOwner(id);
  if (!['APPROVED', 'PICKUP_BOOKED'].includes(r.status)) throw new ApiError(400, `Can't mark a ${r.status.toLowerCase()} request as received`);

  await prisma.$transaction(async (tx) => {
    const toRestock = r.items.filter((i) => restockIds.includes(i.id));
    if (toRestock.length) {
      await restockItems(tx, toRestock.map((i) => ({ productId: i.orderItem.productId, variantId: i.orderItem.variantId, qty: i.qty })));
      await tx.returnItem.updateMany({ where: { id: { in: toRestock.map((i) => i.id) } }, data: { restocked: true } });
    }

    if (r.type === 'EXCHANGE') {
      const lines = await Promise.all(
        r.items.map(async (i) => {
          const variant = await tx.productVariant.findUnique({ where: { id: i.exchangeVariantId! }, include: { product: true } });
          if (!variant || !variant.isActive) throw new ApiError(400, 'The size/option chosen for exchange is no longer available. Refund instead.');
          return { i, variant };
        })
      );
      const failed = await decrementStock(tx, lines.map(({ i, variant }) => ({ productId: variant.productId, variantId: variant.id, qty: i.qty })));
      if (failed.length) throw new ApiError(409, 'The size/option chosen for exchange just went out of stock. Refund instead, or restock it first.');
      const subtotal = round2(lines.reduce((n, { i }) => n + i.orderItem.price * i.qty, 0));
      const replacement = await tx.order.create({
        data: {
          userId: r.userId,
          addressId: r.order.address.id,
          subtotal,
          discount: subtotal,
          shipping: 0,
          total: 0,
          paymentMethod: 'EXCHANGE',
          paymentStatus: 'PAID',
          status: 'CONFIRMED',
          notifyWhatsapp: false,
          notes: `Replacement for return ${r.id} (order ${r.orderId})`,
          items: {
            create: lines.map(({ i, variant }) => ({
              productId: variant.productId,
              variantId: variant.id,
              variantLabel: variantLabelOf(variant),
              sku: variant.sku,
              hsnCode: variant.product.hsnCode,
              gstRate: variant.product.gstRate,
              qty: i.qty,
              price: i.orderItem.price,
              discount: round2(i.orderItem.price * i.qty),
              wholesalePrice: variant.wholesalePrice,
            })),
          },
        },
      });
      await tx.returnRequest.update({ where: { id }, data: { status: 'EXCHANGED', exchangeOrderId: replacement.id } });
    } else {
      await tx.returnRequest.update({ where: { id }, data: { status: 'RECEIVED' } });
    }
  });

  notifyReturn(id, r.type === 'EXCHANGE' ? 'RETURN_EXCHANGED' : 'RETURN_RECEIVED');
  return loadForOwner(id);
};

const restockItems = (tx: Parameters<typeof restoreStock>[0], items: { productId: string; variantId: string | null; qty: number }[]) =>
  restoreStock(tx, items);

/** Refund a return (Razorpay for online payments, manual UPI/bank for COD). */
export const refundReturn = async (id: string, input: { method: 'RAZORPAY' | 'MANUAL'; amount?: number; reference?: string }) => {
  const r = await loadForOwner(id);
  if (r.type !== 'RETURN') throw new ApiError(400, 'Exchanges are not refunded');
  if (!['APPROVED', 'PICKUP_BOOKED', 'RECEIVED'].includes(r.status)) throw new ApiError(400, `Can't refund a ${r.status.toLowerCase()} request`);
  const amount = round2(input.amount ?? r.refundAmount ?? suggestedRefund(r));
  // Paid partly by gift card: that share goes back on the card, the rest as money.
  const { giftPart, moneyPart } = splitRefund(amount, r.order);
  if (moneyPart > 0) await createRefund({ orderId: r.orderId, amount: moneyPart, method: input.method, reference: input.reference, returnRequestId: id, note: `Return ${id}` });
  if (giftPart > 0 && r.order.giftCardId) await creditGiftCard(r.order.giftCardId, giftPart, `return:${id}`, r.orderId, `Returned items, order #${r.orderId.slice(-8).toUpperCase()}`);
  await prisma.returnRequest.update({ where: { id }, data: { status: 'REFUNDED', refundAmount: amount } });
  await settleOrderAfterRefund(r.orderId);
  // Points spent on the returned lines come back as points (the money refund leaves them out).
  await creditReturnedPoints(id);
  notifyReturn(id, 'RETURN_REFUNDED');
  return loadForOwner(id);
};

export { OPEN_STATUSES };
