import crypto from 'crypto';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import razorpay from '../config/razorpay.js';
import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/** Shipping rules (move to an admin-editable Setting table in Phase 1). */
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
          qty: z.coerce.number().int().min(1, 'Quantity must be at least 1').max(10, 'Max 10 units per item'),
          size: z.string().max(20).optional().nullable(),
        })
      )
      .min(1, 'Cart is empty')
      .max(50, 'Too many items in cart'),
  }),
});

type CartInput = z.infer<typeof checkoutSchema>['body']['cartItems'];

/** Constant-time string compare that never throws on length mismatch. */
export const safeEqual = (a: string, b: string): boolean => {
  const ab = Buffer.from(a || '');
  const bb = Buffer.from(b || '');
  if (ab.length === 0 || ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
};

/**
 * Merge duplicate lines, load products from DB, check stock and compute totals.
 * Prices always come from the database, never from the client.
 */
export const priceCart = async (userId: string, addressId: string, cartItems: CartInput) => {
  const address = await prisma.address.findUnique({ where: { id: addressId } });
  if (!address || address.userId !== userId) {
    throw new ApiError(404, 'Address not found');
  }

  const merged = new Map<string, { productId: string; qty: number; sizes: string[] }>();
  for (const item of cartItems) {
    const existing = merged.get(item.productId);
    if (existing) {
      existing.qty += item.qty;
      if (item.size) existing.sizes.push(item.size);
    } else {
      merged.set(item.productId, { productId: item.productId, qty: item.qty, sizes: item.size ? [item.size] : [] });
    }
  }

  const products = await prisma.product.findMany({
    where: { id: { in: [...merged.keys()] }, isActive: true },
  });

  let subtotal = 0;
  const items: { productId: string; qty: number; price: number; wholesalePrice: number }[] = [];
  const sizeNotes: string[] = [];

  for (const line of merged.values()) {
    const product = products.find((p) => p.id === line.productId);
    if (!product) throw new ApiError(404, 'A product in your cart is no longer available');
    if (product.stock < line.qty) {
      throw new ApiError(400, `Only ${product.stock} left in stock for ${product.name}`);
    }
    subtotal += product.price * line.qty;
    items.push({ productId: product.id, qty: line.qty, price: product.price, wholesalePrice: product.wholesalePrice });
    if (line.sizes.length) sizeNotes.push(`${product.name}: size ${line.sizes.join(', ')}`);
  }

  subtotal = Math.round(subtotal * 100) / 100;
  const shipping = subtotal > FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_FEE;
  const total = Math.round((subtotal + shipping) * 100) / 100;
  // OrderItem has no size column yet (added with variants in Phase 1), so sizes are kept in the order notes.
  const notes = sizeNotes.length ? `Sizes -> ${sizeNotes.join(' | ')}` : undefined;

  return { items, subtotal, shipping, total, notes };
};

/**
 * Decrement stock for each item only if enough is left. Returns names of products that could not be reserved.
 */
export const decrementStock = async (
  tx: Prisma.TransactionClient,
  items: { productId: string; qty: number }[]
): Promise<string[]> => {
  const failed: string[] = [];
  for (const item of items) {
    const res = await tx.product.updateMany({
      where: { id: item.productId, stock: { gte: item.qty } },
      data: { stock: { decrement: item.qty } },
    });
    if (res.count === 0) failed.push(item.productId);
  }
  return failed;
};

export const restoreStock = async (
  tx: Prisma.TransactionClient,
  items: { productId: string; qty: number }[]
) => {
  for (const item of items) {
    await tx.product.update({ where: { id: item.productId }, data: { stock: { increment: item.qty } } });
  }
};

/**
 * Mark an order as paid exactly once (safe to call from both /verify and the webhook).
 * Stock is decremented here for online orders (COD orders reserved stock at creation).
 */
export const finalizePaidOrder = async (orderId: string, razorpayPaymentId: string) => {
  return prisma.$transaction(async (tx) => {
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
            notes: `${order.notes ? order.notes + '\n' : ''}[${new Date().toISOString()}] STOCK CONFLICT: paid but out of stock for product(s) ${failed.join(', ')} - restock or refund.`,
          },
        });
      }
    }

    await tx.cartItem.deleteMany({
      where: { userId: order.userId, productId: { in: order.items.map((i) => i.productId) } },
    });

    return { order, alreadyPaid: false };
  });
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
