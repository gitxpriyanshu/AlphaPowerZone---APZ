import crypto from 'crypto';
import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { orderService } from './order.service.js';
import { amountDue } from '../utils/money.js';

/**
 * Cash on Delivery confirmation. Right after a COD order is placed the customer gets a link
 * (WhatsApp / email) to confirm or cancel it. Fake and impulse COD orders are the main cause of
 * RTO (returned parcels), so the owner can wait for "confirmed" before booking the courier.
 * The link is signed, so it works without logging in but can't be guessed.
 */

export const codToken = (orderId: string) =>
  crypto.createHmac('sha256', env.JWT_SECRET).update(`cod-confirm|${orderId}`).digest('hex').slice(0, 32);

const siteUrl = () => (env.FRONTEND_URL || '').split(',')[0]?.trim().replace(/\/$/, '') || '';
export const codConfirmLink = (orderId: string) => `${siteUrl()}/cod-confirm/${orderId}?t=${codToken(orderId)}`;

const check = (orderId: string, token: string) => {
  const expected = codToken(orderId);
  const a = Buffer.from(String(token || ''));
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new ApiError(404, 'This link is not valid');
};

const summary = async (orderId: string) => {
  const o = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, status: true, total: true, giftCardAmount: true, paymentMethod: true, paymentStatus: true, codConfirmedAt: true, srOrderId: true, createdAt: true, items: { select: { qty: true, variantLabel: true, product: { select: { name: true } } } } },
  });
  if (!o || o.paymentMethod !== 'COD') throw new ApiError(404, 'This link is not valid');
  return {
    orderNumber: o.id.slice(-8).toUpperCase(),
    total: amountDue(o),
    status: o.status,
    confirmed: !!o.codConfirmedAt,
    canCancel: o.status === 'CONFIRMED' && !o.srOrderId,
    items: o.items.map((i) => ({ name: i.product.name, option: i.variantLabel, qty: i.qty })),
  };
};

export const codStatus = async (orderId: string, token: string) => {
  check(orderId, token);
  return summary(orderId);
};

export const codRespond = async (orderId: string, token: string, action: 'confirm' | 'cancel') => {
  check(orderId, token);
  const s = await summary(orderId);
  if (action === 'confirm') {
    if (['CANCELLED', 'REFUNDED', 'RTO'].includes(s.status)) throw new ApiError(400, `This order is ${s.status.toLowerCase()}`);
    await prisma.order.updateMany({ where: { id: orderId, codConfirmedAt: null }, data: { codConfirmedAt: new Date() } });
  } else {
    if (!s.canCancel) throw new ApiError(400, 'This order can no longer be cancelled online. Please contact support.');
    await orderService.cancelOrder(null, orderId, 'customer (COD confirmation link)');
  }
  return summary(orderId);
};
