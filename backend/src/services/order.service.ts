import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { OrderStatus } from '@prisma/client';
import { sanitizeOrderForCustomer } from '../utils/sanitize.js';
import { restoreStock } from './payment.service.js';
import { notifyOrder, eventForStatus } from './notification.service.js';
import { amountDue } from '../utils/money.js';

const productPublicSelect = { id: true, name: true, slug: true, images: true, price: true, comparePrice: true };

/**
 * Allowed status moves. Prevents mistakes like DELIVERED -> PENDING.
 */
const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'],
  PROCESSING: ['CONFIRMED', 'SHIPPED', 'DELIVERED', 'RTO', 'CANCELLED'],
  SHIPPED: ['DELIVERED', 'RTO', 'CANCELLED'],
  // Returned to origin: once the parcel is back, cancel it (stock is restored) or refund a prepaid order.
  RTO: ['CANCELLED', 'REFUNDED'],
  DELIVERED: ['REFUNDED'],
  CANCELLED: ['REFUNDED'],
  REFUNDED: [],
};

/** Stock was taken out for this order if it was COD or has been paid. */
const stockWasReserved = (order: { paymentMethod: string; paymentStatus: string }) =>
  order.paymentMethod === 'COD' || order.paymentStatus === 'PAID';

const appendNote = (existing: string | null, text: string) =>
  `${existing ? existing + '\n' : ''}[${new Date().toISOString()}] ${text}`;

export const orderService = {
  /** Get all orders for a user (newest first). */
  getUserOrders: async (userId: string) => {
    const orders = await prisma.order.findMany({
      where: { userId },
      include: {
        items: { include: { product: { select: productPublicSelect } } },
        address: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return orders.map(sanitizeOrderForCustomer);
  },

  /** Get one order with details (owner sees everything, customer only their own). */
  getOrderById: async (userId: string, orderId: string, isOwner = false) => {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: { include: { product: { select: productPublicSelect } } },
        address: true,
        user: { select: { name: true, email: true } },
        shipmentEvents: { orderBy: { eventAt: 'desc' }, take: 50 },
      },
    });

    if (!order) throw new ApiError(404, 'Order not found');
    if (!isOwner && order.userId !== userId) throw new ApiError(404, 'Order not found');

    return isOwner ? order : sanitizeOrderForCustomer(order);
  },

  /** Track order as guest (requires Order ID + the account email). */
  /**
   * Track without logging in: order number (the 8-character code in emails, e.g. RXRGYI5C, or the
   * full id) plus the email on the account.
   */
  trackGuestOrder: async (orderId: string, email: string) => {
    const code = String(orderId).trim().replace(/^#/, '');
    const mail = String(email).trim();
    if (code.length < 6 || code.length > 40) throw new ApiError(404, 'No order found with these details');
    const order = await prisma.order.findFirst({
      where: {
        user: { email: { equals: mail, mode: 'insensitive' } },
        ...(code.length <= 12 ? { id: { endsWith: code.toLowerCase() } } : { id: code }),
      },
      include: {
        items: { include: { product: { select: productPublicSelect } } },
        address: true,
        user: { select: { email: true, name: true } },
        shipmentEvents: { orderBy: { eventAt: 'desc' }, take: 50 },
      },
    });

    // Same error for "no such order" and "wrong email" so IDs can't be probed.
    if (!order) throw new ApiError(404, 'No order found with these details');

    return sanitizeOrderForCustomer(order);
  },

  /** Update order status (owner only). Restores stock when an order is cancelled. */
  updateStatus: async (orderId: string, status: OrderStatus, note?: string) => {
    if (!Object.values(OrderStatus).includes(status)) {
      throw new ApiError(400, 'Invalid order status');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } });
      if (!order) throw new ApiError(404, 'Order not found');
      if (order.status === status) return { order, changed: false };

      if (!ALLOWED_TRANSITIONS[order.status].includes(status)) {
        throw new ApiError(400, `Cannot change order from ${order.status} to ${status}`);
      }

      let notes = appendNote(order.notes, `${status}${note ? `: ${note}` : ''}`);

      if (status === 'CANCELLED' && stockWasReserved(order)) {
        await restoreStock(tx, order.items);
        if (order.paymentStatus === 'PAID' && amountDue(order) > 0) {
          notes = appendNote(notes, 'Order was prepaid - issue refund from Razorpay dashboard.');
        }
        if (order.giftCardAmount > 0) notes = appendNote(notes, 'Gift card part is back on the card automatically.');
      }

      const saved = await tx.order.update({
        where: { id: orderId },
        data: {
          status,
          notes,
          // Cash collected on delivery
          ...(status === 'DELIVERED' && order.paymentMethod === 'COD' ? { paymentStatus: 'PAID' as const } : {}),
          // Paid only by gift card: cancelling puts it all back on the card, nothing left to refund.
          ...(status === 'CANCELLED' && order.paymentStatus === 'PAID' && order.giftCardAmount > 0 && amountDue(order) <= 0 ? { paymentStatus: 'REFUNDED' as const } : {}),
        },
      });
      return { order: saved, changed: true };
    });

    const event = updated.changed ? eventForStatus(status) : null;
    if (event) notifyOrder(orderId, event);
    return updated.order;
  },

  /** Customer cancel: allowed before the order ships. */
  /** userId null = the request was authorised by a signed link (COD confirmation message) instead of a login. */
  cancelOrder: async (userId: string | null, orderId: string, via = 'customer') => {
    const cancelled = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } });
      if (!order || (userId !== null && order.userId !== userId)) throw new ApiError(404, 'Order not found');
      if (order.srOrderId) {
        throw new ApiError(400, 'Your order is already packed for the courier and can\'t be cancelled online. Please contact support.');
      }

      if (!['PENDING', 'CONFIRMED'].includes(order.status)) {
        throw new ApiError(400, `Order is already ${order.status.toLowerCase()} and can't be cancelled online. Please contact support.`);
      }

      if (stockWasReserved(order)) {
        await restoreStock(tx, order.items);
      }

      const notes = appendNote(
        order.notes,
        order.paymentStatus === 'PAID' && amountDue(order) > 0
          ? `Cancelled by ${via} - prepaid, refund pending.`
          : `Cancelled by ${via}.${order.giftCardAmount > 0 ? ' Gift card part is back on the card.' : ''}`
      );

      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          status: 'CANCELLED',
          notes,
          ...(order.paymentStatus === 'PAID' && order.giftCardAmount > 0 && amountDue(order) <= 0 ? { paymentStatus: 'REFUNDED' as const } : {}),
        },
      });
      return sanitizeOrderForCustomer(updated);
    });
    notifyOrder(orderId, 'ORDER_CANCELLED');
    return cancelled;
  },
};
