import { Request, Response } from 'express';
import crypto from 'crypto';
import prisma from '../config/database.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import { env } from '../config/env.js';
import {
  paymentService,
  priceCart,
  priceWithCoupon,
  decrementStock,
  finalizePaidOrder,
  safeEqual,
} from '../services/payment.service.js';
import { assignInvoiceNumber } from '../services/invoice.service.js';
import { isShiprocketConfigured, checkServiceability } from '../services/shiprocket.service.js';

/**
 * Refuse orders the courier can't deliver (and COD where COD isn't offered) before money moves.
 * If the courier API is down we let the order through rather than lose the sale.
 */
const assertDeliverable = async (pincode: string, cod: boolean, weightGrams: number, total: number) => {
  if (cod && env.COD_MAX_ORDER_VALUE && total > env.COD_MAX_ORDER_VALUE) {
    throw new ApiError(400, `Cash on Delivery is available up to ₹${env.COD_MAX_ORDER_VALUE}. Please pay online for this order.`);
  }
  if (!isShiprocketConfigured()) return;
  let result;
  try {
    result = await checkServiceability(pincode, { cod, weightGrams, value: total });
  } catch (e) {
    console.warn('[checkout] serviceability check skipped:', (e as Error).message);
    return;
  }
  if (!result.serviceable && !cod) throw new ApiError(400, `Sorry, we can't deliver to PIN ${pincode} yet.`);
  if (cod && !result.codAvailable) {
    throw new ApiError(400, `Cash on Delivery isn't available for PIN ${pincode}. Please pay online.`);
  }
};
import { notifyOrder } from '../services/notification.service.js';
import { markCartRecovered } from '../services/cartReminder.service.js';
import { markStockAlertsOrdered } from '../services/stockAlert.service.js';
import { markReorderConverted } from '../services/reorder.service.js';
import { holdPoints, pointsHoldExpired } from '../services/rewards.service.js';
import { applyGiftCard, holdGiftCard, giftCardWebhookPaid } from '../services/giftCard.service.js';
import { amountDue } from '../utils/money.js';

/** The gift card on this checkout (if a code was sent): how much of the total it pays. */
const giftFor = async (code: unknown, total: number) =>
  typeof code === 'string' && code.trim() ? await applyGiftCard(code, total) : null;

/**
 * POST /payments/create-order — online (Razorpay) checkout.
 * Stock is checked now and decremented only after payment is confirmed.
 */
export const createOrder = asyncHandler(async (req: Request, res: Response) => {
  const { cartItems, addressId } = req.body;
  const userId = req.user!.id!;

  const { items, subtotal, discount, comboDiscount, couponDiscount, pointsUsed, coupon, shipping, total, notes, pincode, weightGrams } = await priceCart(userId, addressId, cartItems, req.body.couponCode, req.body.usePoints === true);
  const gift = await giftFor(req.body.giftCardCode, total);
  const due = amountDue({ total, giftCardAmount: gift?.amount });
  if (due <= 0) throw new ApiError(400, 'Your gift card pays for this whole order. Use "Place order" instead.');
  await assertDeliverable(pincode, false, weightGrams, total);

  const order = await prisma.$transaction(async (tx) => {
    await holdPoints(tx, userId, pointsUsed);
    if (gift) await holdGiftCard(tx, gift.giftCardId, gift.amount);
    return tx.order.create({
    data: {
      userId,
      addressId,
      subtotal,
      discount,
      comboDiscount,
      pointsUsed,
      giftCardId: gift?.giftCardId ?? null,
      giftCardAmount: gift?.amount ?? 0,
      couponCode: coupon?.code ?? null,
      shipping,
      total,
      notes,
      paymentMethod: 'ONLINE',
      paymentStatus: 'PENDING',
      notifyWhatsapp: req.body.notifyWhatsapp === true,
      status: 'PENDING',
      items: { create: items },
      ...(coupon ? { couponRedemption: { create: { couponId: coupon.id, userId, discount: couponDiscount } } } : {}),
    },
    });
  });

  const rzpOrder = await paymentService.createRazorpayOrder(due, `order_${order.id}`.slice(0, 40));

  await prisma.order.update({ where: { id: order.id }, data: { razorpayOrderId: rzpOrder.id } });

  return res.status(201).json(
    new ApiResponse(201, {
      razorpayOrderId: rzpOrder.id,
      amount: rzpOrder.amount,
      currency: rzpOrder.currency,
      orderId: order.id,
      keyId: env.RAZORPAY_KEY_ID,
    }, 'Payment order created')
  );
});

/**
 * POST /payments/verify — called by the browser after Razorpay checkout succeeds.
 * Checks: order belongs to this user, Razorpay order id matches the one we created
 * for THIS order, signature is valid, and Razorpay itself reports the right amount.
 */
export const verifyPayment = asyncHandler(async (req: Request, res: Response) => {
  const { razorpayOrderId, razorpayPaymentId, razorpaySignature, orderId } = req.body || {};
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature || !orderId) {
    throw new ApiError(400, 'Missing payment details');
  }

  const order = await prisma.order.findUnique({ where: { id: String(orderId) } });
  if (!order || order.userId !== req.user!.id) {
    throw new ApiError(404, 'Order not found');
  }
  if (!order.razorpayOrderId || order.razorpayOrderId !== razorpayOrderId) {
    throw new ApiError(400, 'Payment does not belong to this order');
  }

  const isValid = paymentService.verifyPaymentSignature(
    String(razorpayOrderId),
    String(razorpayPaymentId),
    String(razorpaySignature)
  );
  if (!isValid) throw new ApiError(400, 'Invalid payment signature');

  if (order.paymentStatus === 'PAID') {
    return res.status(200).json(new ApiResponse(200, { orderId: order.id }, 'Payment already verified'));
  }

  // Double-check with Razorpay: right order, right amount, money actually taken.
  const payment: any = await paymentService.fetchPayment(String(razorpayPaymentId));
  const expectedPaise = Math.round(amountDue(order) * 100);
  if (
    payment.order_id !== order.razorpayOrderId ||
    Number(payment.amount) !== expectedPaise ||
    !['captured', 'authorized'].includes(payment.status)
  ) {
    throw new ApiError(400, 'Payment could not be confirmed. If money was debited it will be refunded automatically.');
  }

  await finalizePaidOrder(order.id, String(razorpayPaymentId));

  return res.status(200).json(new ApiResponse(200, { orderId: order.id }, 'Payment verified successfully'));
});

/**
 * POST /payments/cod-order — Cash on Delivery.
 * Order creation and stock reservation happen in one transaction so two buyers
 * can never both get the last unit.
 */
export const createCODOrder = asyncHandler(async (req: Request, res: Response) => {
  const { cartItems, addressId } = req.body;
  const userId = req.user!.id!;

  const { items, subtotal, discount, comboDiscount, couponDiscount, pointsUsed, coupon, shipping, total, notes, pincode, weightGrams } = await priceCart(userId, addressId, cartItems, req.body.couponCode, req.body.usePoints === true);
  const gift = await giftFor(req.body.giftCardCode, total);
  const due = amountDue({ total, giftCardAmount: gift?.amount });
  // Fully paid by gift card: nothing to collect, it ships as prepaid.
  const paidByCard = due <= 0;
  await assertDeliverable(pincode, !paidByCard, weightGrams, paidByCard ? total : due);

  const order = await prisma.$transaction(async (tx) => {
    await holdPoints(tx, userId, pointsUsed);
    if (gift) await holdGiftCard(tx, gift.giftCardId, gift.amount);
    const failed = await decrementStock(tx, items);
    if (failed.length) {
      throw new ApiError(409, 'Some items just went out of stock. Please review your cart.');
    }

    const created = await tx.order.create({
      data: {
        userId,
        addressId,
        subtotal,
        discount,
        comboDiscount,
        pointsUsed,
        giftCardId: gift?.giftCardId ?? null,
        giftCardAmount: gift?.amount ?? 0,
        couponCode: coupon?.code ?? null,
        shipping,
        total,
        notes,
        paymentMethod: paidByCard ? 'GIFT_CARD' : 'COD',
        paymentStatus: paidByCard ? 'PAID' : 'PENDING',
        notifyWhatsapp: req.body.notifyWhatsapp === true,
        status: 'CONFIRMED',
        items: { create: items },
        ...(coupon ? { couponRedemption: { create: { couponId: coupon.id, userId, discount: couponDiscount } } } : {}),
      },
    });

    // Remove only the purchased products from the saved cart.
    await tx.cartItem.deleteMany({ where: { userId, productId: { in: items.map((i) => i.productId) } } });

    await assignInvoiceNumber(tx, created.id);

    return created;
  });

  notifyOrder(order.id, 'ORDER_CONFIRMED');
  void markCartRecovered(userId, order.id);
  void markStockAlertsOrdered(order.id);
  void markReorderConverted(userId, order.id);

  return res.status(201).json(new ApiResponse(201, { orderId: order.id }, paidByCard ? 'Order placed, paid by gift card' : 'COD Order placed successfully'));
});

/**
 * POST /payments/pay-existing — pay online for an unpaid order (e.g. switch COD to online).
 */
export const payExistingOrder = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = req.body || {};
  const order = await prisma.order.findUnique({ where: { id: String(orderId || '') } });

  if (!order || order.userId !== req.user!.id!) {
    throw new ApiError(404, 'Order not found');
  }
  if (order.paymentStatus === 'PAID') {
    throw new ApiError(400, 'Order is already paid');
  }
  if (['CANCELLED', 'REFUNDED', 'DELIVERED'].includes(order.status)) {
    throw new ApiError(400, `Order is ${order.status.toLowerCase()}`);
  }
  if (pointsHoldExpired(order)) {
    throw new ApiError(400, 'This checkout has expired, so the points or gift card balance it used were given back. Please place the order again from your cart.');
  }

  const razorpayOrder = await paymentService.createRazorpayOrder(amountDue(order), `order_${order.id}`.slice(0, 40));

  await prisma.order.update({ where: { id: order.id }, data: { razorpayOrderId: razorpayOrder.id } });

  return res.status(200).json(
    new ApiResponse(200, {
      razorpayOrderId: razorpayOrder.id,
      amount: razorpayOrder.amount,
      keyId: env.RAZORPAY_KEY_ID,
      orderId: order.id,
    }, 'Razorpay order created for existing order')
  );
});

/**
 * POST /payments/webhook — server-to-server confirmation from Razorpay.
 * Needs the RAW request body (see app.ts) and RAZORPAY_WEBHOOK_SECRET.
 * This is what saves the order when the customer closes the browser right after paying.
 */
export const webhook = async (req: Request, res: Response) => {
  try {
    const secret = env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) {
      console.error('[Webhook] RAZORPAY_WEBHOOK_SECRET is not set - ignoring webhook');
      return res.status(503).json({ status: 'webhook not configured' });
    }

    const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
    const signature = String(req.headers['x-razorpay-signature'] || '');
    const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');

    if (!safeEqual(expected, signature)) {
      return res.status(400).json({ status: 'invalid signature' });
    }

    const { event, payload } = JSON.parse(raw.toString('utf8'));
    const payment = payload?.payment?.entity;

    if ((event === 'payment.captured' || event === 'order.paid') && payment?.order_id) {
      const order = await prisma.order.findFirst({ where: { razorpayOrderId: payment.order_id } });
      if (order && Number(payment.amount) === Math.round(amountDue(order) * 100)) {
        await finalizePaidOrder(order.id, payment.id);
      } else if (order) {
        console.error(`[Webhook] Amount mismatch for order ${order.id}`);
      } else {
        await giftCardWebhookPaid(payment.order_id, payment.id, Number(payment.amount));
      }
    }

    if (event === 'payment.failed' && payment?.order_id) {
      await prisma.order.updateMany({
        where: { razorpayOrderId: payment.order_id, paymentStatus: 'PENDING' },
        data: { paymentStatus: 'FAILED' },
      });
    }

    return res.status(200).json({ status: 'ok' });
  } catch (err) {
    console.error('[Webhook] Error:', err);
    // 500 makes Razorpay retry later.
    return res.status(500).json({ status: 'error' });
  }
};

/**
 * POST /payments/quote — price the cart (combos and a coupon) before placing the order.
 * `discount` is the coupon part; `comboDiscount` the combo part. A bad coupon doesn't fail the
 * quote: it comes back as couponError with the prices without it.
 */
const quoteBody = (q: Awaited<ReturnType<typeof priceWithCoupon>>) => ({
  subtotal: q.subtotal,
  comboDiscount: q.comboDiscount,
  combos: q.combos,
  discount: q.couponDiscount,
  pointsUsed: q.pointsUsed,
  pointsBalance: q.pointsBalance,
  pointsMax: q.pointsMax,
  shipping: q.shipping,
  total: q.total,
  amountDue: q.total,
  coupon: q.coupon && { code: q.coupon.code, description: q.coupon.description },
});

export const quote = asyncHandler(async (req: Request, res: Response) => {
  const { cartItems, couponCode, giftCardCode } = req.body;
  const usePoints = req.body.usePoints === true;
  const userId = req.user!.id!;
  let body: Record<string, unknown>;
  try {
    body = quoteBody(await priceWithCoupon(userId, cartItems, couponCode, usePoints));
  } catch (e) {
    if (!couponCode || !(e instanceof ApiError) || e.statusCode !== 400) throw e;
    const q = await priceWithCoupon(userId, cartItems, null, usePoints);
    body = { ...quoteBody(q), coupon: null, couponError: e.message };
  }
  // A gift card is a payment: it changes what is left to pay, not the total.
  if (typeof giftCardCode === 'string' && giftCardCode.trim()) {
    try {
      const g = await applyGiftCard(giftCardCode, body.total as number);
      body = { ...body, giftCard: { last4: g.last4, amount: g.amount, balance: g.balance }, amountDue: amountDue({ total: body.total as number, giftCardAmount: g.amount }) };
    } catch (e) {
      if (!(e instanceof ApiError) || e.statusCode !== 400) throw e;
      body = { ...body, giftCard: null, giftCardError: e.message };
    }
  }
  return res.json(new ApiResponse(200, body, 'Priced'));
});
