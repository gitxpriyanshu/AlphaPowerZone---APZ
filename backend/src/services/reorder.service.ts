import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { reportError } from '../config/monitoring.js';
import { ApiError } from '../utils/ApiError.js';
import { stripProductCost } from '../utils/sanitize.js';
import { sendEmail, emailLayout, escapeHtml, formatRupees, logNotification, isEmailConfigured } from './notification.service.js';
import { isWhatsAppConfigured, sendWhatsAppTemplate } from './msg91.service.js';
import { unsubscribeToken } from './cart.service.js';
import { isSendingHours } from './cartReminder.service.js';
import { siteUrl } from './seo.service.js';
import { cardInclude } from './combo.service.js';

/**
 * Refills: "Buy again" and "Running low? Reorder" reminders.
 *
 * The owner sets how long one unit usually lasts (days) on a category (e.g. Protein = 30) and can
 * override it per product. When an order is delivered, each such item gets a date it is likely to
 * run low: delivered + days × qty − REORDER_LEAD_DAYS (never sooner than 7 days). The job then
 * sends one message per customer with everything due, with a one-tap reorder link.
 *
 * Skipped (and never retried): items bought again since, products no longer sold, customers who
 * switched these emails off and have no WhatsApp opt-in. At most one reminder per customer a week;
 * items more than 14 days past their date are dropped. Nothing is sent 9 pm–9 am IST.
 */

const DAY = 24 * 60 * 60 * 1000;
/** Orders delivered longer ago than this are never scheduled (covers 2 tubs × 90 days). */
const SCHEDULE_LOOKBACK_DAYS = 200;
const DUE_WINDOW_DAYS = 14;
const MIN_GAP_DAYS = 7;
const CREDIT_WINDOW_DAYS = 14;
const LOCK_KEY = 72_310_046;
const BATCH = 200;
const MAX_BATCHES = 50;

/** Orders that really happened (same rule as coupons and reports). */
const counted = { status: { notIn: ['CANCELLED' as const, 'REFUNDED' as const] }, OR: [{ paymentMethod: 'COD' }, { paymentStatus: 'PAID' as const }] };

/** A product's refill days: its own, else its category's, else the parent category's. */
export const refillDays = (p: {
  reorderDays: number | null;
  category: { reorderDays: number | null; parent: { reorderDays: number | null } | null } | null;
}) => p.reorderDays ?? p.category?.reorderDays ?? p.category?.parent?.reorderDays ?? null;

/** When a delivered item is likely running low. */
export const dueDate = (deliveredAt: Date, days: number, qty: number) =>
  new Date(deliveredAt.getTime() + Math.max(7, days * Math.max(1, qty) - env.REORDER_LEAD_DAYS) * DAY);

const refillSelect = {
  reorderDays: true,
  category: { select: { reorderDays: true, parent: { select: { reorderDays: true } } } },
} as const;

/* ------------------------------ scheduling ------------------------------ */

/** Work out reorder dates for delivered orders that don't have them yet. Returns orders done. */
export const scheduleDelivered = async (now = new Date()) => {
  let done = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const orders = await prisma.order.findMany({
      where: { status: 'DELIVERED', reorderScheduledAt: null, deliveredAt: { not: null, gte: new Date(now.getTime() - SCHEDULE_LOOKBACK_DAYS * DAY) } },
      select: { id: true, deliveredAt: true, items: { select: { id: true, qty: true, reorderDueAt: true, reorderHandledAt: true, product: { select: refillSelect } } } },
      orderBy: { deliveredAt: 'asc' },
      take: BATCH,
    });
    if (!orders.length) break;
    for (const o of orders) {
      // Items already reminded (or skipped) keep their date; the rest follow today's settings.
      const updates = o.items
        .filter((i) => !i.reorderHandledAt)
        .map((i) => ({ id: i.id, days: refillDays(i.product), qty: i.qty, old: i.reorderDueAt }))
        .map((i) => ({ ...i, due: i.days ? dueDate(o.deliveredAt!, i.days, i.qty) : null }))
        .filter((i) => i.due?.getTime() !== i.old?.getTime())
        .map((i) => prisma.orderItem.update({ where: { id: i.id }, data: { reorderDueAt: i.due } }));
      await prisma.$transaction([...updates, prisma.order.update({ where: { id: o.id }, data: { reorderScheduledAt: now } })]);
      done++;
    }
    if (orders.length < BATCH) break;
  }
  return done;
};

/**
 * The owner changed how long products last: let the job work out the dates again for recent
 * delivered orders with these products (items already reminded are left alone).
 */
export const rescheduleFor = async (products: Prisma.ProductWhereInput) => {
  try {
    await prisma.order.updateMany({
      where: {
        status: 'DELIVERED',
        reorderScheduledAt: { not: null },
        deliveredAt: { gte: new Date(Date.now() - SCHEDULE_LOOKBACK_DAYS * DAY) },
        items: { some: { reorderHandledAt: null, product: products } },
      },
      data: { reorderScheduledAt: null },
    });
  } catch (e: any) {
    console.error('[Reorder] could not reschedule:', e?.message);
  }
};

/* ------------------------------ reminders ------------------------------ */

const linkToken = (userId: string) => crypto.createHmac('sha256', env.JWT_SECRET).update(`reorder-link|${userId}`).digest('hex').slice(0, 32);

/** One-tap link that puts these items back in the cart (signed; works without logging in). */
export const reorderLink = (userId: string, itemIds: string[], medium: string) =>
  `${siteUrl()}/reorder?u=${encodeURIComponent(userId)}&t=${linkToken(userId)}&i=${itemIds.join(',')}&utm_source=reorder_reminder&utm_medium=${medium}`;

const dueItemsOf = (userId: string, now: Date) =>
  prisma.orderItem.findMany({
    where: {
      reorderHandledAt: null,
      reorderDueAt: { lte: now, gte: new Date(now.getTime() - DUE_WINDOW_DAYS * DAY) },
      order: { userId, status: 'DELIVERED' },
    },
    select: {
      id: true,
      qty: true,
      productId: true,
      order: { select: { createdAt: true } },
      product: { select: { name: true, slug: true, images: true, isActive: true, stock: true, price: true } },
      variant: { select: { price: true, stock: true, isActive: true, images: true, flavor: true, weight: true, size: true, color: true } },
    },
    orderBy: { reorderDueAt: 'asc' },
  });
type DueItem = Awaited<ReturnType<typeof dueItemsOf>>[number];

const optionText = (v: DueItem['variant']) => (v ? [v.flavor, v.weight, v.size, v.color].filter(Boolean).join(' · ') : '');

const reminderEmail = (u: { id: string; name: string }, items: DueItem[]) => {
  const first = escapeHtml(u.name.split(' ')[0] || 'there');
  const link = reorderLink(u.id, items.map((i) => i.id), 'email');
  const unsubscribe = `${siteUrl()}/unsubscribe?k=reorder&u=${encodeURIComponent(u.id)}&t=${unsubscribeToken(u.id, 'reorder')}`;
  const oneClick = `${siteUrl()}/api/v1/cart/unsubscribe?k=reorder&u=${encodeURIComponent(u.id)}&t=${unsubscribeToken(u.id, 'reorder')}`;
  const rows = items
    .map((i) => {
      const img = i.variant?.images[0] || i.product.images[0];
      const price = i.variant?.isActive && i.variant.stock > 0 ? i.variant.price : i.product.price;
      const opt = optionText(i.variant);
      return `<tr>
<td width="72" style="padding:8px 0;vertical-align:top">${img ? `<img src="${escapeHtml(img)}" width="64" height="64" alt="" style="border-radius:8px;display:block;border:1px solid #eee;object-fit:cover">` : ''}</td>
<td style="padding:8px 12px;vertical-align:top;font-size:14px"><a href="${escapeHtml(`${siteUrl()}/product/${i.product.slug}`)}" style="color:#111;font-weight:bold;text-decoration:none">${escapeHtml(i.product.name)}</a>
${opt ? `<div style="color:#666;font-size:12px">${escapeHtml(opt)}</div>` : ''}</td>
<td align="right" style="padding:8px 0;vertical-align:top;font-size:14px;white-space:nowrap">${formatRupees(price)}</td></tr>`;
    })
    .join('');
  const what = items.length === 1 ? escapeHtml(items[0].product.name) : 'your supplements';
  const body = `<p style="margin:0 0 12px;font-size:14px;line-height:1.5">Hi ${first}, ${what} should be running low around now. Reorder in one tap so you don't miss a day.</p>
<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border-top:1px solid #eee;border-bottom:1px solid #eee;margin:8px 0">${rows}</table>
<p style="text-align:center;margin:20px 0"><a href="${escapeHtml(link)}" style="background:#111;color:#fff;text-decoration:none;padding:14px 28px;border-radius:10px;font-weight:bold;display:inline-block">Reorder now</a></p>
<p style="font-size:12px;color:#888;line-height:1.5;margin:16px 0 0">Cash on Delivery available. You got this email because you bought these at ${escapeHtml(siteUrl().replace(/^https?:\/\//, ''))}.
<a href="${escapeHtml(unsubscribe)}" style="color:#888">Stop reorder reminder emails</a>.</p>`;
  return {
    subject: items.length === 1 ? `Running low on ${items[0].product.name}?` : 'Running low on your supplements?',
    html: emailLayout('Time to restock?', body),
    headers: { 'List-Unsubscribe': `<${oneClick}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
};

/** How messages go out (tests pass fakes). */
export type Senders = {
  email: (to: string, subject: string, html: string, headers?: Record<string, string>) => Promise<unknown>;
  whatsapp: (mobile: string, vars: string[]) => Promise<unknown>;
  emailReady: () => boolean;
  whatsappReady: () => boolean;
};
const realSenders: Senders = {
  email: (to, subject, html, headers) => sendEmail(to, subject, html, undefined, headers),
  whatsapp: (mobile, vars) => sendWhatsAppTemplate(env.WA_TPL_REORDER!, mobile, vars),
  emailReady: () => isEmailConfigured(),
  whatsappReady: () => !!env.WA_TPL_REORDER && isWhatsAppConfigured(),
};

const handle = (ids: string[], now: Date) => (ids.length ? prisma.orderItem.updateMany({ where: { id: { in: ids } }, data: { reorderHandledAt: now } }) : null);

/** Remind one customer about everything due. Returns true if a reminder was recorded. */
const remindUser = async (userId: string, now: Date, senders: Senders) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, mobile: true, emailReorderReminders: true, whatsappOffers: true },
  });
  const items = await dueItemsOf(userId, now);
  if (!user || !items.length) return false;

  const canEmail = user.emailReorderReminders && senders.emailReady();
  const canWhatsApp = !!(user.whatsappOffers && user.mobile && senders.whatsappReady());
  if (!user.emailReorderReminders && !(user.whatsappOffers && user.mobile)) {
    await handle(items.map((i) => i.id), now); // switched off: never remind about these
    return false;
  }

  // Bought again since (any real order after the one it came from)? Nothing to remind.
  const later = await prisma.orderItem.findMany({
    where: {
      productId: { in: [...new Set(items.map((i) => i.productId))] },
      order: { userId, ...counted, createdAt: { gt: items.reduce((d, i) => (i.order.createdAt < d ? i.order.createdAt : d), now) } },
    },
    select: { productId: true, order: { select: { createdAt: true } } },
  });
  const rebought = (i: DueItem) => later.some((l) => l.productId === i.productId && l.order.createdAt > i.order.createdAt);
  const stale = items.filter((i) => rebought(i) || !i.product.isActive || i.product.stock <= 0);
  const due = items.filter((i) => !stale.includes(i));
  await handle(stale.map((i) => i.id), now);
  if (!due.length) return false;

  // One a week at most; the items wait (until they are too old).
  const recent = await prisma.reorderReminder.findFirst({ where: { userId, sentAt: { gte: new Date(now.getTime() - MIN_GAP_DAYS * DAY) } }, select: { id: true } });
  if (recent) return false;
  // Nothing set up on the server yet (no email or WhatsApp): wait rather than mark them sent.
  if (!canEmail && !canWhatsApp) return false;

  // One line per product, even if it was in several orders.
  const seen = new Set<string>();
  const lines = due.filter((i) => (seen.has(i.productId) ? false : (seen.add(i.productId), true)));
  const channels: string[] = [];
  if (canEmail) {
    const mail = reminderEmail(user, lines);
    try {
      await senders.email(user.email, mail.subject, mail.html, mail.headers);
      channels.push('email');
      await logNotification({ template: 'REORDER_REMINDER', recipient: user.email, status: 'SENT' });
    } catch (e: any) {
      await logNotification({ template: 'REORDER_REMINDER', recipient: user.email, status: 'FAILED', error: String(e?.message || e).slice(0, 500) });
    }
  }
  if (canWhatsApp) {
    const what = lines.length === 1 ? lines[0].product.name : `${lines[0].product.name} and ${lines.length - 1} more`;
    try {
      await senders.whatsapp(user.mobile!, [user.name.split(' ')[0] || 'there', what, reorderLink(user.id, lines.map((i) => i.id), 'whatsapp')]);
      channels.push('whatsapp');
      await logNotification({ template: 'REORDER_REMINDER', recipient: user.mobile!, status: 'SENT', channel: 'whatsapp' });
    } catch (e: any) {
      await logNotification({ template: 'REORDER_REMINDER', recipient: user.mobile!, status: 'FAILED', channel: 'whatsapp', error: String(e?.message || e).slice(0, 500) });
    }
  }
  // Recorded even if every channel failed, so a broken mail server doesn't retry hourly.
  await prisma.$transaction([
    prisma.reorderReminder.create({ data: { userId, channels, productIds: lines.map((i) => i.productId), itemCount: lines.length, sentAt: now } }),
    prisma.orderItem.updateMany({ where: { id: { in: due.map((i) => i.id) } }, data: { reorderHandledAt: now } }),
  ]);
  return true;
};

/** One pass of the job. Returns how many reminders were recorded (for logs and tests). */
export const runReorderReminders = async (now = new Date(), senders: Senders = realSenders) => {
  if (env.REORDER_REMINDERS_ENABLED !== 'true') return 0;
  return prisma.$transaction(
    async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${LOCK_KEY}) AS locked`;
      if (!locked) return 0;
      await scheduleDelivered(now);
      if (!isSendingHours(now)) return 0;
      let sent = 0;
      let after = '';
      for (let batch = 0; batch < MAX_BATCHES; batch++) {
        const users = await tx.$queryRaw<{ userId: string }[]>`
          SELECT DISTINCT o."userId" FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId"
          WHERE i."reorderHandledAt" IS NULL AND i."reorderDueAt" <= ${now}
            AND i."reorderDueAt" >= ${new Date(now.getTime() - DUE_WINDOW_DAYS * DAY)}
            AND o.status = 'DELIVERED' AND o."userId" > ${after}
          ORDER BY o."userId" LIMIT ${BATCH}`;
        if (!users.length) break;
        after = users[users.length - 1].userId;
        for (const { userId } of users) {
          try {
            if (await remindUser(userId, now, senders)) sent++;
          } catch (e: any) {
            console.error('[Reorder] failed for a customer:', e?.message);
          }
        }
        if (users.length < BATCH) break;
      }
      if (sent) console.log(`[Reorder] sent ${sent} reminder(s)`);
      return sent;
    },
    { maxWait: 5_000, timeout: 10 * 60_000 }
  );
};

let timer: NodeJS.Timeout | null = null;
export const startReorderJob = () => {
  if (timer || env.REORDER_REMINDERS_ENABLED !== 'true') return;
  timer = setInterval(
    () =>
      void runReorderReminders().catch((e) => {
        console.error('[Reorder]', e?.message);
        reportError(e, { tags: { job: 'reorder-reminders' } });
      }),
    env.REORDER_CHECK_MINUTES * 60_000
  );
  timer.unref();
  console.log(`🔁 Reorder reminders on: checking every ${env.REORDER_CHECK_MINUTES} min`);
};

export const stopReorderJob = () => {
  if (timer) clearInterval(timer);
  timer = null;
};

/** Called when a customer places an order: credit a recent reminder for one of its products. */
export const markReorderConverted = async (userId: string, orderId: string) => {
  try {
    const productIds = (await prisma.orderItem.findMany({ where: { orderId }, select: { productId: true } })).map((i) => i.productId);
    const last = await prisma.reorderReminder.findFirst({
      where: { userId, orderId: null, productIds: { hasSome: productIds }, sentAt: { gte: new Date(Date.now() - CREDIT_WINDOW_DAYS * DAY) } },
      orderBy: { sentAt: 'desc' },
      select: { id: true },
    });
    if (last) await prisma.reorderReminder.update({ where: { id: last.id }, data: { orderId, reorderedAt: new Date() } });
  } catch (e: any) {
    console.error('[Reorder] could not credit an order:', e?.message);
  }
};

/* ------------------------------ shoppers ------------------------------ */

/**
 * "Buy again": what this customer bought (latest 50 real orders), one row per option, newest
 * first, with today's product details and when it is likely running low.
 */
export const buyAgain = async (userId: string) => {
  const items = await prisma.orderItem.findMany({
    where: { order: { userId, ...counted, status: { notIn: ['CANCELLED', 'REFUNDED', 'PENDING'] } } },
    select: { productId: true, variantId: true, qty: true, reorderDueAt: true, order: { select: { createdAt: true } } },
    orderBy: { order: { createdAt: 'desc' } },
    take: 300,
  });
  const rows = new Map<string, { productId: string; variantId: string | null; lastOrderedAt: Date; times: number; runsLowAt: Date | null }>();
  for (const i of items) {
    const key = i.variantId || i.productId;
    const row = rows.get(key);
    if (row) row.times++;
    else rows.set(key, { productId: i.productId, variantId: i.variantId, lastOrderedAt: i.order.createdAt, times: 1, runsLowAt: i.reorderDueAt });
  }
  const list = [...rows.values()].slice(0, 40);
  const products = await prisma.product.findMany({ where: { id: { in: [...new Set(list.map((r) => r.productId))] }, isActive: true }, include: cardInclude });
  return list
    .map((r) => {
      const product = products.find((p) => p.id === r.productId);
      if (!product) return null;
      const variant = product.variants.find((v) => v.id === r.variantId);
      return { ...r, variantId: variant ? variant.id : null, product: stripProductCost(product) };
    })
    .filter(Boolean);
};

/**
 * The one-tap link in a reminder: the items to put back in the cart (same option and quantity),
 * only those still for sale. Signed per customer, so it works without logging in.
 */
export const reorderItems = async (userId: string, token: string, itemIds: string[]) => {
  const a = Buffer.from(String(token || ''));
  const b = Buffer.from(linkToken(String(userId || '')));
  if (!userId || a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new ApiError(404, 'This link is not valid');
  const items = await prisma.orderItem.findMany({
    where: { id: { in: itemIds.slice(0, 20) }, order: { userId } },
    select: { productId: true, variantId: true, qty: true },
  });
  const products = await prisma.product.findMany({ where: { id: { in: items.map((i) => i.productId) }, isActive: true }, include: cardInclude });
  return items
    .map((i) => {
      const product = products.find((p) => p.id === i.productId);
      if (!product || product.stock <= 0) return null;
      const variant = product.variants.find((v) => v.id === i.variantId && v.stock > 0) || null;
      return { product: stripProductCost(product), variantId: variant?.id ?? null, qty: Math.min(i.qty, variant?.stock ?? i.qty, 10) };
    })
    .filter(Boolean);
};

/* ------------------------------ owner ------------------------------ */

/** Reminders sent and orders that followed, for the last `days` days; and the refill setup. */
export const reorderStats = async (days = 30) => {
  const since = new Date(Date.now() - days * DAY);
  const reminders = await prisma.reorderReminder.findMany({ where: { sentAt: { gte: since } }, select: { channels: true, orderId: true, userId: true } });
  const orderIds = [...new Set(reminders.map((r) => r.orderId).filter(Boolean))] as string[];
  const orders = orderIds.length ? await prisma.order.findMany({ where: { id: { in: orderIds }, ...counted }, select: { total: true } }) : [];
  const [upcoming, products] = await Promise.all([
    prisma.orderItem.count({ where: { reorderHandledAt: null, reorderDueAt: { gt: new Date(), lte: new Date(Date.now() + 7 * DAY) } } }),
    prisma.product.count({ where: { isActive: true, OR: [{ reorderDays: { not: null } }, { category: { reorderDays: { not: null } } }, { category: { parent: { reorderDays: { not: null } } } }] } }),
  ]);
  return {
    days,
    remindersSent: reminders.length,
    customersReminded: new Set(reminders.map((r) => r.userId)).size,
    byChannel: { email: reminders.filter((r) => r.channels.includes('email')).length, whatsapp: reminders.filter((r) => r.channels.includes('whatsapp')).length },
    reorders: orders.length,
    revenue: Math.round(orders.reduce((s, o) => s + o.total, 0)),
    dueNextWeek: upcoming,
    refillProducts: products,
  };
};
