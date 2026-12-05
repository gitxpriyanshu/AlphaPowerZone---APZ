import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { reportError } from '../config/monitoring.js';
import { clearPublicCache } from '../middlewares/publicCache.middleware.js';
import { sendEmail, emailLayout, escapeHtml, logNotification, isEmailConfigured } from './notification.service.js';
import { syncProductSummary, variantLabelOf } from './variant.service.js';
import { siteUrl } from './seo.service.js';
import { alertCutoff, autoHideOn, formatExpiry, sellableCutoff } from '../utils/expiry.js';

/**
 * Supplement expiry watch.
 * - Every hour: stock closer than EXPIRY_MIN_SHELF_DAYS to its best-before date is hidden from
 *   the shop (stock count kept, so the owner knows what to clear out).
 * - Once a day: the owner gets an email listing hidden stock and stock expiring within EXPIRY_ALERT_DAYS.
 * - The dashboard shows the same list (expiryReport).
 */

const LOCK_KEY = 4_270_011; // any constant unique to this job
const ALERT_TEMPLATE = 'OWNER_EXPIRY_ALERT';

export type ExpiryRow = {
  variantId: string;
  productId: string;
  productName: string;
  slug: string;
  option: string | null;
  sku: string | null;
  batchNo: string | null;
  stock: number;
  expiryDate: string; // YYYY-MM-DD
  daysLeft: number;
  hidden: boolean;
};

const DAY = 86_400_000;

const toRow = (v: any, now: Date): ExpiryRow => ({
  variantId: v.id,
  productId: v.productId,
  productName: v.product.name,
  slug: v.product.slug,
  option: variantLabelOf(v),
  sku: v.sku,
  batchNo: v.batchNo,
  stock: v.stock,
  expiryDate: v.expiryDate.toISOString().slice(0, 10),
  daysLeft: Math.floor((v.expiryDate.getTime() - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / DAY),
  hidden: v.expiryHidden || !v.isActive,
});

/**
 * Stock the owner should act on: `blocked` = too close to expiry to sell (hidden from the shop),
 * `soon` = still on sale but expiring within the alert window. Variants with no stock are left out.
 */
export const expiryReport = async (now = new Date()) => {
  const select = {
    id: true, productId: true, sku: true, batchNo: true, stock: true, expiryDate: true, expiryHidden: true, isActive: true,
    size: true, color: true, flavor: true, weight: true,
    product: { select: { name: true, slug: true } },
  } as const;
  const [blocked, soon] = await Promise.all([
    prisma.productVariant.findMany({
      where: { stock: { gt: 0 }, expiryDate: { lt: sellableCutoff(now) }, OR: [{ isActive: true }, { expiryHidden: true }] },
      select, orderBy: { expiryDate: 'asc' }, take: 500,
    }),
    prisma.productVariant.findMany({
      where: { stock: { gt: 0 }, isActive: true, expiryDate: { gte: sellableCutoff(now), lt: alertCutoff(now) } },
      select, orderBy: { expiryDate: 'asc' }, take: 500,
    }),
  ]);
  return {
    minShelfDays: env.EXPIRY_MIN_SHELF_DAYS,
    alertDays: env.EXPIRY_ALERT_DAYS,
    autoHide: autoHideOn(),
    blocked: blocked.map((v) => toRow(v, now)),
    soon: soon.map((v) => toRow(v, now)),
  };
};

/** Hide on-sale variants that are now too close to expiry. Returns how many were hidden. */
export const hideExpiringStock = async (now = new Date()) => {
  if (!autoHideOn()) return 0;
  const due = await prisma.productVariant.findMany({
    where: { isActive: true, expiryDate: { lt: sellableCutoff(now) } },
    select: { id: true, productId: true },
  });
  if (!due.length) return 0;
  await prisma.$transaction(async (tx) => {
    await tx.productVariant.updateMany({ where: { id: { in: due.map((v) => v.id) } }, data: { isActive: false, expiryHidden: true } });
    await syncProductSummary(tx, due.map((v) => v.productId));
  });
  clearPublicCache();
  console.log(`[Expiry] hid ${due.length} variant(s) too close to expiry`);
  return due.length;
};

const istDay = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** Email the owner once per day (IST) when anything needs attention. Returns true if sent. */
export const sendExpiryAlert = async (now = new Date()) => {
  const to = env.OWNER_NOTIFY_EMAIL;
  if (!to || !isEmailConfigured()) return false;

  const report = await expiryReport(now);
  if (!report.blocked.length && !report.soon.length) return false;

  // Once a day: midnight IST expressed in UTC.
  const dayStart = new Date(`${istDay(now)}T00:00:00+05:30`);
  const already = await prisma.notificationLog.findFirst({ where: { template: ALERT_TEMPLATE, status: 'SENT', createdAt: { gte: dayStart } } });
  if (already) return false;

  const table = (rows: ExpiryRow[]) =>
    `<table width="100%" cellpadding="6" cellspacing="0" style="border-collapse:collapse;font-size:13px;margin:8px 0 18px">
<tr style="background:#f3f3f3;text-align:left"><th>Product</th><th>Batch</th><th>Stock</th><th>Best before</th></tr>
${rows
  .slice(0, 50)
  .map(
    (r) => `<tr style="border-top:1px solid #eee"><td>${escapeHtml(r.productName)}${r.option ? `<br><span style="color:#777">${escapeHtml(r.option)}</span>` : ''}</td><td>${escapeHtml(r.batchNo || '-')}</td><td>${r.stock}</td><td>${formatExpiry(new Date(r.expiryDate))}<br><span style="color:#777">${r.daysLeft < 0 ? 'expired' : `${r.daysLeft} days`}</span></td></tr>`
  )
  .join('')}
</table>${rows.length > 50 ? `<p style="color:#777">…and ${rows.length - 50} more in the dashboard.</p>` : ''}`;

  const parts: string[] = [];
  if (report.blocked.length) {
    parts.push(
      `<p><b>${report.blocked.length} item(s) are expired or within ${report.minShelfDays} days of expiry.</b> ${report.autoHide ? 'They are hidden from the shop and cannot be ordered.' : 'Customers cannot order them.'} Clear this stock, or enter the new batch's best-before date to put it back on sale.</p>${table(report.blocked)}`
    );
  }
  if (report.soon.length) {
    parts.push(`<p><b>${report.soon.length} item(s) expire within ${report.alertDays} days.</b> Consider a discount to sell them in time.</p>${table(report.soon)}`);
  }
  parts.push(`<p><a href="${siteUrl()}/owner/dashboard" style="color:#111">Open the dashboard</a></p>`);

  const subject = report.blocked.length ? `Expiry alert: ${report.blocked.length} item(s) hidden from the shop` : `Expiry alert: ${report.soon.length} item(s) expiring soon`;
  try {
    const status = await sendEmail(to, subject, emailLayout('Stock expiry check', parts.join('')));
    await logNotification({ template: ALERT_TEMPLATE, recipient: to, status });
    return status === 'SENT';
  } catch (e: any) {
    await logNotification({ template: ALERT_TEMPLATE, recipient: to, status: 'FAILED', error: String(e?.message || e).slice(0, 500) });
    return false;
  }
};

/** One pass: hide expiring stock, then (at most daily) alert the owner. Safe with several servers. */
export const runExpiryCheck = async (now = new Date()) =>
  prisma.$transaction(
    async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${LOCK_KEY}) AS locked`;
      if (!locked) return { hidden: 0, alerted: false };
      const hidden = await hideExpiringStock(now);
      const alerted = await sendExpiryAlert(now);
      return { hidden, alerted };
    },
    { maxWait: 5_000, timeout: 5 * 60_000 }
  );

let timer: NodeJS.Timeout | null = null;
export const startExpiryJob = () => {
  if (timer) return;
  const run = () =>
    void runExpiryCheck().catch((e) => {
      console.error('[Expiry]', e?.message);
      reportError(e, { tags: { job: 'expiry-check' } });
    });
  setTimeout(run, 60_000).unref(); // shortly after start, then hourly
  timer = setInterval(run, 60 * 60_000);
  timer.unref();
};

export const stopExpiryJob = () => {
  if (timer) clearInterval(timer);
  timer = null;
};
