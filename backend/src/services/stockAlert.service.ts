import { z } from 'zod';
import { Prisma } from '@prisma/client';
import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { reportError } from '../config/monitoring.js';
import { ApiError } from '../utils/ApiError.js';
import { isSellable } from '../utils/expiry.js';
import { sendEmail, emailLayout, escapeHtml, formatRupees, logNotification, isEmailConfigured } from './notification.service.js';
import { isWhatsAppConfigured, sendWhatsAppTemplate } from './msg91.service.js';
import { isSendingHours } from './cartReminder.service.js';
import { variantLabelOf } from './variant.service.js';
import { siteUrl } from './seo.service.js';

/**
 * "Notify me when back in stock".
 *
 * A shopper on an out-of-stock option leaves an email and/or WhatsApp number (no login needed).
 * Every STOCK_ALERT_CHECK_MINUTES a job looks for requests whose item is on sale again and sends one
 * message each (9 am–9 pm IST only). However the stock came back (product form, bulk upload, a
 * cancelled order or a return), the job picks it up. Requests older than STOCK_ALERT_EXPIRE_DAYS are dropped.
 * The owner sees which items people are waiting for, and how many of the alerts turned into orders.
 */

const DAY = 86_400_000;
const LOCK_KEY = 5_310_021; // pg advisory lock id for this job
const TEMPLATE = 'BACK_IN_STOCK';
const BATCH = 200;
const MAX_BATCHES = 50;
const MAX_ATTEMPTS = 3;
/** Pending requests one email/number may have at a time (stops someone flooding another person's inbox). */
const MAX_PENDING_PER_CONTACT = 30;
/** An order within this many days of the alert counts as "ordered after alert". */
const ORDER_WINDOW_DAYS = 7;

export const whatsAppAlertsReady = () => !!env.WA_TPL_BACK_IN_STOCK && isWhatsAppConfigured();

export const subscribeSchema = z.object({
  body: z
    .object({
      variantId: z.string().trim().min(1, 'Choose an option first').max(40),
      email: z
        .string()
        .trim()
        .toLowerCase()
        .max(200)
        .optional()
        .transform((v) => v || undefined)
        .pipe(z.string().email('Enter a valid email address').optional()),
      mobile: z
        .string()
        .optional()
        .transform((v) => (v ? v.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '') : undefined) || undefined)
        .pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number').optional()),
    })
    .refine((b) => b.email || b.mobile, { message: 'Enter your email address', path: ['email'] }),
});

type SubscribeInput = z.infer<typeof subscribeSchema>['body'] & { userId?: string | null };

/** Save (or renew) a request. Asking again after being told re-arms it for the next restock. */
export const subscribe = async ({ variantId, email, mobile, userId }: SubscribeInput) => {
  const variant = await prisma.productVariant.findUnique({
    where: { id: variantId },
    select: { id: true, isActive: true, stock: true, expiryDate: true, product: { select: { isActive: true } } },
  });
  if (!variant || !variant.isActive || !variant.product.isActive) throw new ApiError(404, 'This item is no longer available');
  if (variant.stock > 0 && isSellable(variant.expiryDate)) throw new ApiError(409, 'Good news: this is in stock now. You can add it to your cart.');

  // A number alone only works if WhatsApp messages are set up on the server.
  const whatsapp = !!mobile && whatsAppAlertsReady();
  if (!email && !whatsapp) throw new ApiError(400, 'Enter your email address so we can tell you');

  const contacts: Prisma.StockAlertWhereInput[] = [];
  if (email) contacts.push({ email });
  if (mobile) contacts.push({ mobile });
  const pending = await prisma.stockAlert.count({ where: { notifiedAt: null, OR: contacts, NOT: { variantId } } });
  if (pending >= MAX_PENDING_PER_CONTACT) throw new ApiError(429, 'You are already waiting for many items. We will tell you as they come back.');

  const fresh = { notifiedAt: null, channels: [], attempts: 0, orderId: null, createdAt: new Date() };
  try {
    const existing = await prisma.stockAlert.findFirst({ where: { variantId, OR: contacts }, select: { id: true } });
    if (existing) {
      await prisma.stockAlert.update({
        where: { id: existing.id },
        data: { ...fresh, ...(email && { email }), ...(mobile && { mobile }), ...(userId && { userId }) },
      });
    } else {
      await prisma.stockAlert.create({ data: { variantId, email: email ?? null, mobile: mobile ?? null, userId: userId ?? null } });
    }
  } catch (e) {
    // Two taps at once, or the email and the number belong to two earlier requests: already covered.
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
  }
  return { email: !!email, whatsapp };
};

/* ------------------------------- sending ------------------------------- */

const due = async (now: Date, afterId?: string) =>
  prisma.stockAlert.findMany({
    where: {
      notifiedAt: null,
      attempts: { lt: MAX_ATTEMPTS },
      variant: { isActive: true, stock: { gt: 0 }, product: { isActive: true } },
    },
    select: {
      id: true, email: true, mobile: true, attempts: true,
      user: { select: { name: true } },
      variant: {
        select: {
          id: true, price: true, comparePrice: true, images: true, stock: true, expiryDate: true,
          size: true, color: true, flavor: true, weight: true,
          product: { select: { name: true, slug: true, images: true } },
        },
      },
    },
    orderBy: { id: 'asc' },
    take: BATCH,
    ...(afterId ? { cursor: { id: afterId }, skip: 1 } : {}),
  });

export type DueAlert = Awaited<ReturnType<typeof due>>[number];

/** "Size 9", "Flavour Chocolate / Weight 1kg" (empty for single-option products). */
const optionText = (v: DueAlert['variant']) => variantLabelOf(v) || '';
export const itemName = (a: DueAlert) => [a.variant.product.name, optionText(a.variant)].filter(Boolean).join(', ');
const productLink = (a: DueAlert, medium: string) =>
  `${siteUrl()}/product/${a.variant.product.slug}?variant=${a.variant.id}&utm_source=back_in_stock&utm_medium=${medium}`;

const imageUrl = (url?: string) => {
  if (!url) return '';
  if (url.includes('res.cloudinary.com/') && url.includes('/upload/')) {
    const [head, tail] = url.split('/upload/');
    return `${head}/upload/w_320,h_320,c_pad,b_white,f_jpg,q_auto/${tail.replace(/^([a-z]{1,3}_[^/]+\/)+/, '')}`;
  }
  return url.startsWith('http') ? url : `${siteUrl()}${url}`;
};

export const backInStockEmail = (a: DueAlert) => {
  const v = a.variant;
  const name = itemName(a);
  const first = a.user?.name?.split(' ')[0];
  const img = imageUrl(v.images[0] || v.product.images[0]);
  const mrp = v.comparePrice && v.comparePrice > v.price ? ` <s style="color:#999;font-size:13px">${formatRupees(v.comparePrice)}</s>` : '';
  const few = v.stock <= 5 ? `<p style="color:#b45309;font-size:13px;margin:0 0 12px;text-align:center">Only ${v.stock} left</p>` : '';
  const body = `<p style="margin:0 0 16px;font-size:14px;line-height:1.5">${first ? `Hi ${escapeHtml(first)}, g` : 'G'}ood news: the item you asked about is back in stock.</p>
${img ? `<p style="text-align:center;margin:0 0 12px"><img src="${escapeHtml(img)}" width="160" height="160" alt="" style="border-radius:10px;border:1px solid #eee"></p>` : ''}
<p style="text-align:center;font-size:16px;font-weight:bold;margin:0 0 4px">${escapeHtml(v.product.name)}</p>
${optionText(v) ? `<p style="text-align:center;color:#666;font-size:13px;margin:0 0 8px">${escapeHtml(optionText(v))}</p>` : ''}
<p style="text-align:center;font-size:16px;margin:0 0 12px"><b>${formatRupees(v.price)}</b>${mrp}</p>
${few}
<p style="text-align:center;margin:20px 0"><a href="${escapeHtml(productLink(a, 'email'))}" style="background:#111;color:#fff;text-decoration:none;padding:14px 28px;border-radius:10px;font-weight:bold;display:inline-block">Buy now</a></p>
<p style="font-size:12px;color:#888;line-height:1.5;margin:16px 0 0">Stock is limited and we can't hold it for you. This is a one-time email: you asked us to tell you when this item was back at ${escapeHtml(siteUrl().replace(/^https?:\/\//, ''))}.</p>`;
  return { subject: `Back in stock: ${name}`.slice(0, 150), html: emailLayout('Back in stock', body) };
};

type Senders = {
  email: (to: string, subject: string, html: string) => Promise<unknown>;
  whatsapp: (mobile: string, vars: string[]) => Promise<unknown>;
  emailReady: () => boolean;
  whatsappReady: () => boolean;
};

// Wrapped in functions: notification.service imports this file indirectly (via payments), so its
// exports aren't ready yet when this module loads.
const realSenders: Senders = {
  email: (to, subject, html) => sendEmail(to, subject, html),
  whatsapp: (mobile, vars) => sendWhatsAppTemplate(env.WA_TPL_BACK_IN_STOCK!, mobile, vars),
  emailReady: () => isEmailConfigured(),
  whatsappReady: () => whatsAppAlertsReady(),
};

/** Send one alert. Returns 'sent', 'failed', or 'waiting' (no way to reach this customer yet). */
const notify = async (a: DueAlert, s: Senders, now: Date): Promise<'sent' | 'failed' | 'waiting'> => {
  const canEmail = !!a.email && s.emailReady();
  const canWhatsApp = !!a.mobile && s.whatsappReady();
  if (!canEmail && !canWhatsApp) return 'waiting';
  const channels: string[] = [];

  if (canEmail) {
    const mail = backInStockEmail(a);
    try {
      await s.email(a.email!, mail.subject, mail.html);
      channels.push('email');
      await logNotification({ template: TEMPLATE, recipient: a.email!, status: 'SENT' });
    } catch (e: any) {
      await logNotification({ template: TEMPLATE, recipient: a.email!, status: 'FAILED', error: String(e?.message || e).slice(0, 500) });
    }
  }
  if (canWhatsApp) {
    try {
      await s.whatsapp(a.mobile!, [itemName(a), productLink(a, 'whatsapp')]);
      channels.push('whatsapp');
      await logNotification({ template: TEMPLATE, recipient: a.mobile!, status: 'SENT', channel: 'whatsapp' });
    } catch (e: any) {
      await logNotification({ template: TEMPLATE, recipient: a.mobile!, status: 'FAILED', channel: 'whatsapp', error: String(e?.message || e).slice(0, 500) });
    }
  }

  // Sent on at least one channel: done (never message twice). Otherwise try again next run, up to 3 times.
  await prisma.stockAlert.update({
    where: { id: a.id },
    data: channels.length ? { notifiedAt: now, channels } : { attempts: { increment: 1 } },
  });
  return channels.length ? 'sent' : 'failed';
};

/** One pass of the job. Returns how many customers were told (for logs and tests). */
export const runStockAlerts = async (now = new Date(), senders: Senders = realSenders) => {
  if (env.STOCK_ALERTS_ENABLED !== 'true' || !isSendingHours(now)) return 0;
  await prisma.stockAlert.deleteMany({
    where: { notifiedAt: null, createdAt: { lt: new Date(now.getTime() - env.STOCK_ALERT_EXPIRE_DAYS * DAY) } },
  });
  return prisma.$transaction(
    async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${LOCK_KEY}) AS locked`;
      if (!locked) return 0;
      let sent = 0;
      let afterId: string | undefined;
      for (let batch = 0; batch < MAX_BATCHES; batch++) {
        const alerts = await due(now, afterId);
        if (!alerts.length) break;
        afterId = alerts[alerts.length - 1].id;
        for (const a of alerts) {
          // With auto-hide off, near-expiry stock stays "active" but can't be bought: don't announce it.
          if (!isSellable(a.variant.expiryDate, now)) continue;
          try {
            if ((await notify(a, senders, now)) === 'sent') sent++;
          } catch (e: any) {
            console.error('[StockAlert] failed for one request:', e?.message);
          }
        }
      }
      if (sent) console.log(`[StockAlert] told ${sent} customer(s) an item is back in stock`);
      return sent;
    },
    { maxWait: 5_000, timeout: 10 * 60_000 }
  );
};

let timer: NodeJS.Timeout | null = null;
export const startStockAlertJob = () => {
  if (timer || env.STOCK_ALERTS_ENABLED !== 'true') return;
  timer = setInterval(
    () =>
      void runStockAlerts().catch((e) => {
        console.error('[StockAlert]', e?.message);
        reportError(e, { tags: { job: 'stock-alerts' } });
      }),
    env.STOCK_ALERT_CHECK_MINUTES * 60_000
  );
  timer.unref();
  console.log(`🔔 Back-in-stock alerts on: checking every ${env.STOCK_ALERT_CHECK_MINUTES} min`);
};

export const stopStockAlertJob = () => {
  if (timer) clearInterval(timer);
  timer = null;
};

/** Called when an order is placed: credit alerts for the items bought (alert sent in the last 7 days). */
export const markStockAlertsOrdered = async (orderId: string) => {
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { userId: true, user: { select: { email: true, mobile: true } }, items: { select: { variantId: true } } },
    });
    const variantIds = (order?.items || []).map((i) => i.variantId).filter(Boolean) as string[];
    if (!order || !variantIds.length) return;
    const who: Prisma.StockAlertWhereInput[] = [{ userId: order.userId }, { email: order.user.email.toLowerCase() }];
    if (order.user.mobile) who.push({ mobile: order.user.mobile });
    await prisma.stockAlert.updateMany({
      where: {
        variantId: { in: variantIds },
        orderId: null,
        notifiedAt: { gte: new Date(Date.now() - ORDER_WINDOW_DAYS * DAY) },
        OR: who,
      },
      data: { orderId },
    });
  } catch (e: any) {
    console.error('[StockAlert] could not link order:', e?.message);
  }
};

/**
 * Owner view: items customers are waiting for (most-wanted first), and how alerts performed
 * over the last `days` days.
 */
export const stockAlertReport = async (days = 30) => {
  const since = new Date(Date.now() - days * DAY);
  const groups = await prisma.stockAlert.groupBy({
    by: ['variantId'],
    where: { notifiedAt: null, attempts: { lt: MAX_ATTEMPTS } },
    _count: { _all: true },
    _min: { createdAt: true },
    orderBy: { _count: { variantId: 'desc' } },
    take: 50,
  });
  const variants = groups.length
    ? await prisma.productVariant.findMany({
        where: { id: { in: groups.map((g) => g.variantId) } },
        select: {
          id: true, productId: true, sku: true, stock: true, isActive: true, expiryHidden: true,
          size: true, color: true, flavor: true, weight: true,
          product: { select: { name: true, slug: true, isActive: true } },
        },
      })
    : [];
  const byId = new Map(variants.map((v) => [v.id, v]));
  const waiting = groups
    .map((g) => {
      const v = byId.get(g.variantId);
      if (!v) return null;
      return {
        variantId: v.id,
        productId: v.productId,
        productName: v.product.name,
        slug: v.product.slug,
        option: variantLabelOf(v),
        sku: v.sku,
        stock: v.stock,
        onSale: v.isActive && v.product.isActive,
        people: g._count._all,
        waitingSince: g._min.createdAt,
      };
    })
    .filter(Boolean);

  const [peopleWaiting, requested, notified, orderIds] = await Promise.all([
    prisma.stockAlert.count({ where: { notifiedAt: null, attempts: { lt: MAX_ATTEMPTS } } }),
    prisma.stockAlert.count({ where: { createdAt: { gte: since } } }),
    prisma.stockAlert.count({ where: { notifiedAt: { gte: since } } }),
    prisma.stockAlert.findMany({ where: { notifiedAt: { gte: since }, orderId: { not: null } }, select: { orderId: true }, distinct: ['orderId'] }),
  ]);
  // Only orders that really went through (COD or paid, not cancelled/refunded).
  const orders = orderIds.length
    ? await prisma.order.findMany({
        where: {
          id: { in: orderIds.map((o) => o.orderId!) },
          status: { notIn: ['CANCELLED', 'REFUNDED'] },
          OR: [{ paymentMethod: 'COD' }, { paymentStatus: 'PAID' }],
        },
        select: { total: true },
      })
    : [];
  return {
    waiting,
    peopleWaiting,
    last: { days, requested, notified, orders: orders.length, revenue: Math.round(orders.reduce((s, o) => s + o.total, 0)) },
  };
};
