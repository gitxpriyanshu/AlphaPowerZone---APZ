import crypto from 'crypto';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import razorpay from '../config/razorpay.js';
import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { isSellable } from '../utils/expiry.js';
import { ApiError } from '../utils/ApiError.js';
import { syncProductSummary, variantLabelOf } from './variant.service.js';
import { assignInvoiceNumber } from './invoice.service.js';
import { evaluateCoupon, allocateDiscount } from './coupon.service.js';
import { applyCombos, activeCombosFor } from './combo.service.js';
import { notifyOrder } from './notification.service.js';
import { markCartRecovered } from './cartReminder.service.js';
import { markStockAlertsOrdered } from './stockAlert.service.js';
import { markReorderConverted } from './reorder.service.js';
import { getSettings, balanceOf, redeemable } from './rewards.service.js';

/** Shipping rules (TODO: make these editable from the owner dashboard). */
export const FREE_SHIPPING_THRESHOLD = 999;
export const SHIPPING_FEE = 50;

/** Request body accepted by create-order / cod-order. */
export const checkoutSchema = z.object({
  body: z.object({
    addressId: z.string().min(1, 'Address is required'),
    cartItems: z
      .array(
        z.object({
          productId: z.string().min(1),
          /** Required when the product has more than one variant. */
          variantId: z.string().min(1).max(64).optional().nullable(),
          qty: z.coerce.number().int().min(1, 'Quantity must be at least 1').max(10, 'Max 10 units per item'),
          /** Ignored: sent by older app versions before variants existed. */
          size: z.string().max(20).optional().nullable(),
        })
      )
      .min(1, 'Cart is empty')
      .max(50, 'Too many items in cart'),
    /** Customer ticked "send me order updates on WhatsApp". */
    notifyWhatsapp: z.boolean().optional(),
    couponCode: z.string().trim().max(40).optional().nullable(),
    /** Pay part of the order with reward points (as many as allowed). */
    usePoints: z.boolean().optional(),
    /** Pay part (or all) of the order with a gift card. */
    giftCardCode: z.string().trim().max(40).optional().nullable(),
  }),
});

/** Request body for /payments/quote: the cart and an optional coupon, no address needed. */
export const quoteSchema = z.object({
  body: checkoutSchema.shape.body.pick({ cartItems: true, couponCode: true, usePoints: true, giftCardCode: true }),
});

type CartInput = z.infer<typeof checkoutSchema>['body']['cartItems'];

/** Constant-time string compare that never throws on length mismatch. */
export const safeEqual = (a: string, b: string): boolean => {
  const ab = Buffer.from(a || '');
  const bb = Buffer.from(b || '');
  if (ab.length === 0 || ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
};

export type PricedItem = {
  productId: string;
  variantId: string;
  variantLabel: string | null;
  sku: string | null;
  hsnCode: string | null;
  gstRate: number | null;
  qty: number;
  price: number;
  wholesalePrice: number;
  /** Combo + coupon + points discount on this line (rupees, whole line) */
  discount: number;
  /** The points part of `discount` */
  pointsShare: number;
};

/**
 * Resolve each cart line to a variant, merge duplicates, check stock and compute totals.
 * Prices always come from the database, never from the client.
 */
/** Resolve and price the cart lines (no address or coupon). */
export const priceItems = async (cartItems: CartInput) => {
  const products = await prisma.product.findMany({
    where: { id: { in: [...new Set(cartItems.map((i) => i.productId))] }, isActive: true },
    include: { variants: { where: { isActive: true }, orderBy: { position: 'asc' } } },
  });

  const merged = new Map<string, { product: (typeof products)[number]; variant: (typeof products)[number]['variants'][number]; qty: number }>();
  for (const line of cartItems) {
    const product = products.find((p) => p.id === line.productId);
    if (!product) throw new ApiError(404, 'A product in your cart is no longer available');

    let variant = line.variantId ? product.variants.find((v) => v.id === line.variantId) : undefined;
    if (line.variantId && !variant) {
      throw new ApiError(404, `The option you picked for ${product.name} is no longer available`);
    }
    if (!variant) {
      // Old carts have no variantId; that's fine only when there is exactly one choice.
      if (product.variants.length === 1) variant = product.variants[0];
      else throw new ApiError(400, `Please choose a size/option for ${product.name}`);
    }

    const existing = merged.get(variant.id);
    if (existing) existing.qty += line.qty;
    else merged.set(variant.id, { product, variant, qty: line.qty });
  }

  let subtotal = 0;
  let weightGrams = 0;
  const items: PricedItem[] = [];
  for (const { product, variant, qty } of merged.values()) {
    const label = variantLabelOf(variant);
    // Never sell stock that is expired or too close to its best-before date (the hourly job
    // hides it from the shop; this catches anything in between).
    if (!isSellable(variant.expiryDate)) {
      const what = label ? `${product.name} (${label})` : product.name;
      throw new ApiError(400, `${what} is not available right now. Please remove it from your cart.`);
    }
    if (variant.stock < qty) {
      const what = label ? `${product.name} (${label})` : product.name;
      throw new ApiError(400, variant.stock > 0 ? `Only ${variant.stock} left in stock for ${what}` : `${what} is out of stock`);
    }
    subtotal += variant.price * qty;
    weightGrams += qty * (product.weightGrams ?? env.DEFAULT_ITEM_WEIGHT_GRAMS);
    items.push({
      productId: product.id,
      variantId: variant.id,
      variantLabel: label,
      sku: variant.sku,
      hsnCode: product.hsnCode,
      gstRate: product.gstRate,
      qty,
      price: variant.price,
      wholesalePrice: variant.wholesalePrice,
      discount: 0,
      pointsShare: 0,
    });
  }

  return { items, subtotal: Math.round(subtotal * 100) / 100, weightGrams };
};

/**
 * Price a cart for checkout: lines, combo savings, coupon discount (checked against the total
 * after combos), reward points (if asked, up to the cap), all split across lines for the GST
 * invoice, shipping (free above the threshold, measured after combo + coupon, before points)
 * and total. `discount` is combo + coupon + points.
 */
export const priceWithCoupon = async (userId: string, cartItems: CartInput, couponCode?: string | null, usePoints = false) => {
  const priced = await priceItems(cartItems);
  const round = (n: number) => Math.round(n * 100) / 100;

  const combo = applyCombos(priced.items, await activeCombosFor([...new Set(priced.items.map((i) => i.productId))]));
  let items = priced.items.map((item, idx) => ({ ...item, discount: combo.lineDiscount[idx] }));
  const afterCombo = round(priced.subtotal - combo.comboDiscount);

  let couponDiscount = 0;
  let coupon: { id: string; code: string; description: string | null } | null = null;
  if (couponCode && couponCode.trim()) {
    const res = await evaluateCoupon(couponCode, userId, afterCombo);
    couponDiscount = res.discount;
    coupon = { id: res.coupon.id, code: res.coupon.code, description: res.coupon.description };
    // Split the coupon by what each line costs after its combo saving.
    const shares = allocateDiscount(
      items.map((i) => ({ price: (i.price * i.qty - i.discount) / i.qty, qty: i.qty })),
      couponDiscount
    );
    items = items.map((item, idx) => ({ ...item, discount: round(item.discount + shares[idx].discount) }));
  }
  const afterDiscount = round(priced.subtotal - combo.comboDiscount - couponDiscount);
  const shipping = afterDiscount > FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_FEE;

  // Reward points: whole rupees, up to the store's cap on this order.
  const rewards = await getSettings();
  const pointsBalance = rewards.enabled ? await balanceOf(userId) : 0;
  const pointsMax = redeemable(pointsBalance, afterDiscount, rewards);
  const pointsUsed = usePoints ? pointsMax : 0;
  if (pointsUsed > 0) {
    const shares = allocateDiscount(
      items.map((i) => ({ price: (i.price * i.qty - i.discount) / i.qty, qty: i.qty })),
      pointsUsed
    );
    items = items.map((item, idx) => ({ ...item, discount: round(item.discount + shares[idx].discount), pointsShare: shares[idx].discount }));
  }

  const discount = round(combo.comboDiscount + couponDiscount + pointsUsed);
  const total = round(afterDiscount - pointsUsed + shipping);
  return {
    items,
    subtotal: priced.subtotal,
    discount,
    comboDiscount: combo.comboDiscount,
    couponDiscount,
    combos: combo.applied,
    pointsUsed,
    pointsBalance,
    pointsMax,
    shipping,
    total,
    coupon,
    weightGrams: priced.weightGrams,
  };
};

export const priceCart = async (userId: string, addressId: string, cartItems: CartInput, couponCode?: string | null, usePoints = false) => {
  const address = await prisma.address.findUnique({ where: { id: addressId } });
  if (!address || address.userId !== userId || address.archivedAt) {
    throw new ApiError(404, 'Address not found. Please pick your address again.');
  }
  const priced = await priceWithCoupon(userId, cartItems, couponCode, usePoints);
  return { ...priced, notes: undefined as string | undefined, pincode: address.pincode };
};

type StockLine = { productId: string; variantId: string | null; qty: number };

/**
 * Decrement variant stock only if enough is left, then refresh product totals.
 * Returns the variant ids that could not be reserved.
 */
export const decrementStock = async (tx: Prisma.TransactionClient, items: StockLine[]): Promise<string[]> => {
  const failed: string[] = [];
  for (const item of items) {
    const variantId = item.variantId ?? (await defaultVariantId(tx, item.productId));
    if (!variantId) {
      failed.push(item.productId);
      continue;
    }
    const res = await tx.productVariant.updateMany({
      where: { id: variantId, stock: { gte: item.qty } },
      data: { stock: { decrement: item.qty } },
    });
    if (res.count === 0) failed.push(variantId);
  }
  await syncProductSummary(tx, items.map((i) => i.productId));
  return failed;
};

export const restoreStock = async (tx: Prisma.TransactionClient, items: StockLine[]) => {
  for (const item of items) {
    const variantId = item.variantId ?? (await defaultVariantId(tx, item.productId));
    if (!variantId) continue;
    await tx.productVariant.updateMany({ where: { id: variantId }, data: { stock: { increment: item.qty } } });
  }
  await syncProductSummary(tx, items.map((i) => i.productId));
};

/** Order lines from before variants existed have no variantId: use the product's first variant. */
const defaultVariantId = async (tx: Prisma.TransactionClient, productId: string) =>
  (await tx.productVariant.findFirst({ where: { productId }, orderBy: [{ isActive: 'desc' }, { position: 'asc' }] }))?.id ?? null;

/**
 * Mark an order as paid exactly once (safe to call from both /verify and the webhook).
 * Stock is decremented here for online orders (COD orders reserved stock at creation).
 */
export const finalizePaidOrder = async (orderId: string, razorpayPaymentId: string) => {
  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!order) throw new ApiError(404, 'Order not found');

    const stockAlreadyReserved = order.paymentMethod === 'COD';

    const updated = await tx.order.updateMany({
      where: { id: orderId, paymentStatus: { not: 'PAID' } },
      data: { paymentStatus: 'PAID', status: 'CONFIRMED', paymentMethod: 'ONLINE', razorpayPaymentId },
    });

    if (updated.count === 0) return { order, alreadyPaid: true };

    if (!stockAlreadyReserved) {
      const failed = await decrementStock(tx, order.items);
      if (failed.length) {
        await tx.order.update({
          where: { id: orderId },
          data: {
            notes: `${order.notes ? order.notes + '\n' : ''}[${new Date().toISOString()}] STOCK CONFLICT: paid but out of stock for variant(s) ${failed.join(', ')} - restock or refund.`,
          },
        });
      }
    }

    await tx.cartItem.deleteMany({
      where: { userId: order.userId, productId: { in: order.items.map((i) => i.productId) } },
    });

    await assignInvoiceNumber(tx, orderId);

    return { order, alreadyPaid: false };
  });

  if (!result.alreadyPaid) {
    notifyOrder(orderId, 'ORDER_CONFIRMED');
    // Online orders count as recovered carts only once paid.
    void markCartRecovered(result.order.userId, orderId);
    void markStockAlertsOrdered(orderId);
    void markReorderConverted(result.order.userId, orderId);
  }
  return result;
};

export const paymentService = {
  /** Create Razorpay order (amount in rupees, converted to paise). */
  createRazorpayOrder: async (amount: number, receipt: string, currency = 'INR') => {
    if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
      throw new ApiError(503, 'Online payments are not configured');
    }
    return razorpay.orders.create({ amount: Math.round(amount * 100), currency, receipt });
  },

  /** Verify the checkout signature Razorpay returns to the browser. */
  verifyPaymentSignature: (orderId: string, paymentId: string, signature: string): boolean => {
    if (!env.RAZORPAY_KEY_SECRET) return false;
    const expected = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');
    return safeEqual(expected, signature);
  },

  /** Ask Razorpay directly what happened to this payment. */
  fetchPayment: async (paymentId: string) => {
    return razorpay.payments.fetch(paymentId);
  },
};
