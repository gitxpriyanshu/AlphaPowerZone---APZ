import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { reportError } from '../config/monitoring.js';
import { sendEmail, emailLayout, escapeHtml, formatRupees, logNotification, isEmailConfigured } from './notification.service.js';
import { isWhatsAppConfigured, sendWhatsAppTemplate } from './msg91.service.js';
import { unsubscribeToken } from './cart.service.js';
import { siteUrl } from './seo.service.js';

/**
 * Abandoned-cart reminders.
 *
 * A logged-in customer's cart is saved on the server (cart.service). Every few minutes this job
 * looks for carts that haven't changed for a while and whose owner hasn't ordered since:
 *   - reminder 1 after CART_REMINDER_FIRST_MINUTES (default 1 hour)
 *   - reminder 2 after CART_REMINDER_SECOND_MINUTES (default 1 day), with CART_REMINDER_COUPON if set
 * Never more than two per cart; changing the cart starts over. Carts older than 7 days are left alone.
 * Email goes to everyone who hasn't unsubscribed; WhatsApp only to customers who turned on
 * "WhatsApp offers" and have a verified mobile. Nothing is sent between 9 pm and 9 am (IST).
 */

const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const RECOVERY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const BATCH = 100;
const MAX_BATCHES = 50;
const LOCK_KEY = 72_310_031; // pg advisory lock id, so only one server instance runs the job at a time

/** 9:00–21:00 in India. */
export const isSendingHours = (now = new Date()) => {
  const istMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440; // IST = UTC+5:30
  return istMinutes >= 9 * 60 && istMinutes < 21 * 60;
};

const thumb = (url?: string) => {
  if (!url) return '';
  if (url.includes('res.cloudinary.com/') && url.includes('/upload/')) {
    const [head, tail] = url.split('/upload/');
    return `${head}/upload/w_160,h_160,c_pad,b_white,f_jpg,q_auto/${tail.replace(/^([a-z]{1,3}_[^/]+\/)+/, '')}`;
  }
  return url.startsWith('http') ? url : `${siteUrl()}${url}`;
};

const variantText = (v: { size: string | null; color: string | null; flavor: string | null; weight: string | null }) =>
  [v.flavor, v.weight, v.size, v.color].filter(Boolean).join(' · ');

type Candidate = Awaited<ReturnType<typeof findCandidates>>[number];

const findCandidates = async (now: Date, afterId?: string) => {
  const firstBefore = new Date(now.getTime() - env.CART_REMINDER_FIRST_MINUTES * 60_000);
  return prisma.user.findMany({
    where: {
      cartUpdatedAt: { not: null, lte: firstBefore, gte: new Date(now.getTime() - STALE_AFTER_MS) },
      cart: { some: {} },
      OR: [{ emailCartReminders: true }, { whatsappOffers: true, mobile: { not: null } }],
    },
    select: {
      id: true, name: true, email: true, mobile: true, cartUpdatedAt: true, emailCartReminders: true, whatsappOffers: true,
      cart: {
        select: {
          qty: true,
          product: { select: { name: true, slug: true, images: true, isActive: true } },
          variant: { select: { price: true, comparePrice: true, stock: true, images: true, isActive: true, size: true, color: true, flavor: true, weight: true } },
        },
      },
    },
    orderBy: { id: 'asc' },
    take: BATCH,
    ...(afterId ? { cursor: { id: afterId }, skip: 1 } : {}),
  });
};

/** Which reminder (1 or 2) is due for this cart now, or null. */
const dueStage = async (u: Candidate, now: Date): Promise<1 | 2 | null> => {
  const since = u.cartUpdatedAt!;
  // Ordered since the cart last changed (COD, or paid online)? Then it isn't abandoned.
  const ordered = await prisma.order.findFirst({
    where: { userId: u.id, createdAt: { gte: since }, OR: [{ paymentMethod: 'COD' }, { paymentStatus: 'PAID' }] },
    select: { id: true },
  });
  if (ordered) return null;
  const sent = await prisma.cartReminder.findMany({ where: { userId: u.id, sentAt: { gte: since } }, select: { stage: true } });
  const age = now.getTime() - since.getTime();
  if (!sent.length) return 1;
  if (sent.some((s) => s.stage === 2)) return null;
  return age >= env.CART_REMINDER_SECOND_MINUTES * 60_000 ? 2 : null;
};

const reminderEmail = (u: Candidate, stage: 1 | 2, lines: Candidate['cart'], total: number) => {
  const first = escapeHtml(u.name.split(' ')[0] || 'there');
  const cartLink = `${siteUrl()}/cart?utm_source=cart_reminder&utm_medium=email&utm_campaign=stage${stage}`;
  const unsubscribe = `${siteUrl()}/unsubscribe?u=${encodeURIComponent(u.id)}&t=${unsubscribeToken(u.id)}`;
  // Gmail/Yahoo "Unsubscribe" button: a POST straight to the API (proxied by Vercel at /api).
  const oneClick = `${siteUrl()}/api/v1/cart/unsubscribe?u=${encodeURIComponent(u.id)}&t=${unsubscribeToken(u.id)}`;
  const coupon = stage === 2 && env.CART_REMINDER_COUPON ? escapeHtml(env.CART_REMINDER_COUPON) : '';
  const rows = lines
    .map((l) => {
      const img = thumb(l.variant.images[0] || l.product.images[0]);
      const opt = variantText(l.variant);
      const mrp = l.variant.comparePrice && l.variant.comparePrice > l.variant.price ? ` <s style="color:#999;font-size:12px">${formatRupees(l.variant.comparePrice)}</s>` : '';
      const low = l.variant.stock > 0 && l.variant.stock <= 5 ? `<div style="color:#b45309;font-size:12px">Only ${l.variant.stock} left</div>` : '';
      return `<tr>
<td width="72" style="padding:8px 0;vertical-align:top">${img ? `<img src="${escapeHtml(img)}" width="64" height="64" alt="" style="border-radius:8px;display:block;border:1px solid #eee">` : ''}</td>
<td style="padding:8px 12px;vertical-align:top;font-size:14px"><a href="${escapeHtml(`${siteUrl()}/product/${l.product.slug}`)}" style="color:#111;font-weight:bold;text-decoration:none">${escapeHtml(l.product.name)}</a>
${opt ? `<div style="color:#666;font-size:12px">${escapeHtml(opt)}</div>` : ''}<div style="color:#666;font-size:12px">Qty ${l.qty}</div>${low}</td>
<td align="right" style="padding:8px 0;vertical-align:top;font-size:14px;white-space:nowrap">${formatRupees(l.variant.price * l.qty)}${mrp}</td></tr>`;
    })
    .join('');
  const title = stage === 1 ? 'You left something in your cart' : 'Your cart is still waiting';
  const body = `<p style="margin:0 0 12px;font-size:14px;line-height:1.5">Hi ${first}, ${stage === 1 ? 'your items are saved. Complete your order before they sell out.' : 'we kept your cart for you. Prices and stock can change, so grab them while they last.'}</p>
<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border-top:1px solid #eee;border-bottom:1px solid #eee;margin:8px 0">${rows}</table>
<p style="text-align:right;font-size:15px;margin:8px 0 16px"><b>Total: ${formatRupees(total)}</b></p>
${coupon ? `<p style="background:#fdf6e9;border:1px dashed #C8A96E;border-radius:8px;padding:12px;text-align:center;font-size:14px;margin:0 0 16px">Use code <b>${coupon}</b> at checkout for an extra discount.</p>` : ''}
<p style="text-align:center;margin:20px 0"><a href="${escapeHtml(cartLink)}" style="background:#111;color:#fff;text-decoration:none;padding:14px 28px;border-radius:10px;font-weight:bold;display:inline-block">Complete my order</a></p>
<p style="font-size:12px;color:#888;line-height:1.5;margin:16px 0 0">Cash on Delivery available. You got this email because you left items in your cart at ${escapeHtml(siteUrl().replace(/^https?:\/\//, ''))}.
<a href="${escapeHtml(unsubscribe)}" style="color:#888">Stop cart reminder emails</a>.</p>`;
  return {
    subject: stage === 1 ? `${u.name.split(' ')[0] || 'Hi'}, you left something in your cart` : coupon ? `Your cart is waiting + code ${env.CART_REMINDER_COUPON}` : 'Your cart is still waiting',
    html: emailLayout(title, body),
    headers: {
      'List-Unsubscribe': `<${oneClick}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
};

const remind = async (u: Candidate, stage: 1 | 2, now: Date) => {
  // Only items still on sale and in stock; if none, there's nothing to remind about.
  const lines = u.cart.filter((l) => l.product.isActive && l.variant.isActive && l.variant.stock > 0);
  if (!lines.length) return null;
  const total = lines.reduce((s, l) => s + l.variant.price * l.qty, 0);
  const itemCount = lines.reduce((s, l) => s + l.qty, 0);
  const channels: string[] = [];
  const template = `CART_REMINDER_${stage}`;

  if (u.emailCartReminders && isEmailConfigured()) {
    const mail = reminderEmail(u, stage, lines, total);
    try {
      await sendEmail(u.email, mail.subject, mail.html, undefined, mail.headers);
      channels.push('email');
      await logNotification({ template, recipient: u.email, status: 'SENT' });
    } catch (e: any) {
      await logNotification({ template, recipient: u.email, status: 'FAILED', error: String(e?.message || e).slice(0, 500) });
    }
  }

  if (u.whatsappOffers && u.mobile && env.WA_TPL_CART_REMINDER && isWhatsAppConfigured()) {
    const link = `${siteUrl()}/cart?utm_source=cart_reminder&utm_medium=whatsapp&utm_campaign=stage${stage}`;
    try {
      await sendWhatsAppTemplate(env.WA_TPL_CART_REMINDER, u.mobile, [u.name.split(' ')[0] || 'there', String(itemCount), formatRupees(total), link]);
      channels.push('whatsapp');
      await logNotification({ template, recipient: u.mobile, status: 'SENT', channel: 'whatsapp' });
    } catch (e: any) {
      await logNotification({ template, recipient: u.mobile, status: 'FAILED', channel: 'whatsapp', error: String(e?.message || e).slice(0, 500) });
    }
  }

  // Record the reminder even if every channel failed, so a broken mail server doesn't make us
  // retry the same customer every few minutes. channels shows what actually went out.
  return prisma.cartReminder.create({ data: { userId: u.id, stage, channels, itemCount, cartValue: Math.round(total * 100) / 100, sentAt: now } });
};

/** One pass of the job. Returns how many reminders were sent (for logs and tests). */
export const runCartReminders = async (now = new Date()) => {
  if (env.CART_REMINDERS_ENABLED !== 'true' || !isSendingHours(now)) return 0;
  // A transaction-level advisory lock: works through connection poolers (Neon/PgBouncer) and is
  // released automatically when the transaction ends, even if the job crashes.
  return prisma.$transaction(
    async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${LOCK_KEY}) AS locked`;
      if (!locked) return 0;
      let sent = 0;
      let afterId: string | undefined;
      for (let batch = 0; batch < MAX_BATCHES; batch++) {
        const users = await findCandidates(now, afterId);
        if (!users.length) break;
        afterId = users[users.length - 1].id;
        for (const u of users) {
          const stage = await dueStage(u, now);
          if (!stage) continue;
          try {
            if (await remind(u, stage, now)) sent++;
          } catch (e: any) {
            console.error('[CartReminder] failed for a customer:', e?.message);
          }
        }
      }
      if (sent) console.log(`[CartReminder] sent ${sent} reminder(s)`);
      return sent;
    },
    { maxWait: 5_000, timeout: 10 * 60_000 }
  );
};

let timer: NodeJS.Timeout | null = null;
export const startCartReminderJob = () => {
  if (timer || env.CART_REMINDERS_ENABLED !== 'true') return;
  const every = env.CART_REMINDER_CHECK_MINUTES * 60_000;
  timer = setInterval(
    () =>
      void runCartReminders().catch((e) => {
        console.error('[CartReminder]', e?.message);
        reportError(e, { tags: { job: 'cart-reminders' } });
      }),
    every
  );
  timer.unref();
  console.log(`🛒 Cart reminders on: checking every ${env.CART_REMINDER_CHECK_MINUTES} min`);
};

export const stopCartReminderJob = () => {
  if (timer) clearInterval(timer);
  timer = null;
};

/** Called when a customer places an order: credit the most recent reminder (within 7 days). */
export const markCartRecovered = async (userId: string, orderId: string) => {
  try {
    const last = await prisma.cartReminder.findFirst({
      where: { userId, orderId: null, sentAt: { gte: new Date(Date.now() - RECOVERY_WINDOW_MS) } },
      orderBy: { sentAt: 'desc' },
      select: { id: true },
    });
    if (last) await prisma.cartReminder.update({ where: { id: last.id }, data: { orderId, recoveredAt: new Date() } });
  } catch (e: any) {
    console.error('[CartReminder] could not mark recovery:', e?.message);
  }
};

/** Owner report: reminders sent and orders that followed, for the last `days` days. */
export const cartRecoveryStats = async (days = 30) => {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const reminders = await prisma.cartReminder.findMany({
    where: { sentAt: { gte: since } },
    select: { stage: true, channels: true, cartValue: true, orderId: true, userId: true },
  });
  const orderIds = [...new Set(reminders.map((r) => r.orderId).filter(Boolean))] as string[];
  // Count only orders that really went through (COD or paid, not cancelled/refunded).
  const orders = orderIds.length
    ? await prisma.order.findMany({
        where: {
          id: { in: orderIds },
          status: { notIn: ['CANCELLED', 'REFUNDED'] },
          OR: [{ paymentMethod: 'COD' }, { paymentStatus: 'PAID' }],
        },
        select: { id: true, total: true },
      })
    : [];
  return {
    days,
    remindersSent: reminders.length,
    customersReminded: new Set(reminders.map((r) => r.userId)).size,
    byStage: { first: reminders.filter((r) => r.stage === 1).length, second: reminders.filter((r) => r.stage === 2).length },
    byChannel: {
      email: reminders.filter((r) => r.channels.includes('email')).length,
      whatsapp: reminders.filter((r) => r.channels.includes('whatsapp')).length,
    },
    cartValueReminded: Math.round(reminders.reduce((s, r) => s + r.cartValue, 0)),
    ordersRecovered: orders.length,
    revenueRecovered: Math.round(orders.reduce((s, o) => s + o.total, 0)),
  };
};
