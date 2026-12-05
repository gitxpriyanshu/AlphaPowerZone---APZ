import nodemailer, { Transporter, type SendMailOptions } from 'nodemailer';
import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { renderInvoicePdf, isInvoiceable } from './invoice.service.js';
import { isWhatsAppConfigured, sendWhatsAppTemplate } from './msg91.service.js';
import { codConfirmLink } from './cod.service.js';
import { amountDue, splitRefund } from '../utils/money.js';

/**
 * Order emails. Sending never blocks or fails the request that triggered it: events are
 * queued with setImmediate after the database work commits, and every attempt is written
 * to NotificationLog (SENT / FAILED / SKIPPED). The same template is sent once per order,
 * so the payment webhook and the browser's /verify can both fire without double emails.
 * SMS / WhatsApp can be added later as more channels on the same events.
 */

export type OrderEvent = 'ORDER_CONFIRMED' | 'ORDER_SHIPPED' | 'ORDER_DELIVERED' | 'ORDER_CANCELLED';

let transporter: Transporter | null | undefined;
const getTransporter = () => {
  if (transporter !== undefined) return transporter;
  transporter =
    env.SMTP_HOST && env.MAIL_FROM
      ? nodemailer.createTransport({
          host: env.SMTP_HOST,
          port: env.SMTP_PORT ?? 587,
          secure: (env.SMTP_PORT ?? 587) === 465,
          auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
        })
      : null;
  return transporter;
};

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const rs = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const storeName = () => env.SELLER_LEGAL_NAME || 'AlphaPowerZone';
const siteUrl = () => (env.FRONTEND_URL || '').split(',')[0]?.trim().replace(/\/$/, '') || '';

const loadOrder = (orderId: string) =>
  prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: { include: { product: { select: { name: true } } } },
      address: true,
      user: { select: { name: true, email: true } },
    },
  });
type LoadedOrder = NonNullable<Awaited<ReturnType<typeof loadOrder>>>;

const layout = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="margin:0;background:#f5f5f5;font-family:Arial,Helvetica,sans-serif;color:#111">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table width="100%" style="max-width:560px;background:#fff;border-radius:12px;overflow:hidden" cellpadding="0" cellspacing="0">
<tr><td style="background:#111;color:#C8A96E;padding:18px 24px;font-weight:bold;font-size:18px;letter-spacing:1px">${esc(storeName())}</td></tr>
<tr><td style="padding:24px"><h2 style="margin:0 0 12px;font-size:20px">${esc(title)}</h2>${body}</td></tr>
<tr><td style="padding:16px 24px;background:#fafafa;color:#777;font-size:12px">${[env.SELLER_SUPPORT_EMAIL, env.SELLER_SUPPORT_PHONE].filter(Boolean).map(esc).join(' · ') || 'Reply to this email for help with your order.'}</td></tr>
</table></td></tr></table></body></html>`;

const itemsTable = (o: LoadedOrder) => `<table width="100%" cellpadding="6" cellspacing="0" style="border-collapse:collapse;font-size:14px;margin:12px 0">
${o.items
  .map(
    (i) => `<tr style="border-bottom:1px solid #eee"><td>${esc(i.product.name)}${i.variantLabel ? `<br><span style="color:#777;font-size:12px">${esc(i.variantLabel)}</span>` : ''}</td><td align="right" style="white-space:nowrap">${i.qty} × ${rs(i.price)}</td></tr>`
  )
  .join('')}
${o.comboDiscount > 0 ? `<tr><td>Combo savings</td><td align="right">-${rs(o.comboDiscount)}</td></tr>` : ''}
${o.discount - o.comboDiscount - o.pointsUsed > 0.004 ? `<tr><td>Coupon${o.couponCode ? ` (${esc(o.couponCode)})` : ''}</td><td align="right">-${rs(Math.round((o.discount - o.comboDiscount - o.pointsUsed) * 100) / 100)}</td></tr>` : ''}
${o.pointsUsed > 0 ? `<tr><td>Reward points</td><td align="right">-${rs(o.pointsUsed)}</td></tr>` : ''}
<tr><td>Shipping</td><td align="right">${o.shipping ? rs(o.shipping) : 'Free'}</td></tr>
<tr><td><b>Total</b></td><td align="right"><b>${rs(o.total)}</b></td></tr>
${o.giftCardAmount > 0 ? `<tr><td>Gift card</td><td align="right">-${rs(o.giftCardAmount)}</td></tr>` : ''}
${o.giftCardAmount > 0 && amountDue(o) > 0 ? `<tr><td><b>${o.paymentMethod === 'COD' && o.paymentStatus !== 'PAID' ? 'To pay on delivery' : 'Paid'}</b></td><td align="right"><b>${rs(amountDue(o))}</b></td></tr>` : ''}</table>`;

const shortId = (o: LoadedOrder) => o.id.slice(-8).toUpperCase();
const trackLink = (o: LoadedOrder) =>
  siteUrl() ? `<p><a href="${esc(`${siteUrl()}/orders/${o.id}/tracking`)}" style="display:inline-block;background:#C8A96E;color:#111;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold">Track your order</a></p>` : '';

const templates: Record<OrderEvent, (o: LoadedOrder) => { subject: string; html: string }> = {
  ORDER_CONFIRMED: (o) => ({
    subject: `Order #${shortId(o)} confirmed`,
    html: layout(
      `Thanks, ${o.user.name}! Your order is confirmed.`,
      `<p>Order <b>#${shortId(o)}</b> · ${o.paymentMethod === 'COD' ? `Cash on Delivery: please keep ${rs(amountDue(o))} ready.` : o.paymentMethod === 'GIFT_CARD' ? 'Paid with your gift card.' : 'Paid online.'}</p>
${
  o.paymentMethod === 'COD' && o.paymentStatus !== 'PAID' && siteUrl()
    ? `<p><a href="${esc(codConfirmLink(o.id))}" style="display:inline-block;background:#111;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold">Confirm my COD order</a><br><span style="color:#777;font-size:12px">We ship COD orders faster once you confirm.</span></p>`
    : ''
}
${itemsTable(o)}
<p style="font-size:14px">Delivering to: ${esc(o.address.name)}, ${esc(o.address.line1)}, ${esc(o.address.city)}, ${esc(o.address.state)} - ${esc(o.address.pincode)}</p>
${trackLink(o)}<p style="color:#777;font-size:12px">Your invoice is attached.</p>`
    ),
  }),
  ORDER_SHIPPED: (o) => ({
    subject: `Order #${shortId(o)} has been shipped`,
    html: layout('Your order is on its way', `<p>Order <b>#${shortId(o)}</b> has left our warehouse.</p>${itemsTable(o)}${trackLink(o)}`),
  }),
  ORDER_DELIVERED: (o) => ({
    subject: `Order #${shortId(o)} delivered`,
    html: layout('Delivered!', `<p>Order <b>#${shortId(o)}</b> has been delivered. We hope you love it.</p>${trackLink(o)}`),
  }),
  ORDER_CANCELLED: (o) => ({
    subject: `Order #${shortId(o)} cancelled`,
    html: layout(
      'Your order has been cancelled',
      `<p>Order <b>#${shortId(o)}</b> was cancelled.</p>${
        o.paymentStatus === 'PAID' ? '<p>Your payment will be refunded to the original payment method in 5–7 business days.</p>' : ''
      }`
    ),
  }),
};

const log = (data: { orderId?: string; template: string; recipient: string; status: 'SENT' | 'FAILED' | 'SKIPPED'; error?: string; channel?: string }) =>
  prisma.notificationLog.create({ data: { channel: 'email', ...data } }).catch((e) => console.error('[notify] log failed', e));

const alreadySent = async (orderId: string, template: string, channel = 'email') =>
  !!(await prisma.notificationLog.findFirst({ where: { orderId, template, status: 'SENT', channel } }));

/**
 * WhatsApp message for an event, only if the customer opted in and the matching approved
 * template is configured. Variables are positional and must match docs/whatsapp-templates.md.
 */
const whatsappFor = (o: LoadedOrder, event: OrderEvent): { template?: string; vars: string[]; key: string } => {
  const first = o.address.name.split(' ')[0];
  const track = siteUrl() ? `${siteUrl()}/orders/${o.id}/tracking` : '';
  const amount = rs(amountDue(o));
  switch (event) {
    case 'ORDER_CONFIRMED':
      return o.paymentMethod === 'COD' && o.paymentStatus !== 'PAID'
        ? { key: 'WA_COD_CONFIRM', template: env.WA_TPL_COD_CONFIRM, vars: [first, shortId(o), amount, codConfirmLink(o.id)] }
        : { key: 'WA_ORDER_CONFIRMED', template: env.WA_TPL_ORDER_CONFIRMED, vars: [first, shortId(o), amount, track] };
    case 'ORDER_SHIPPED':
      return { key: 'WA_ORDER_SHIPPED', template: env.WA_TPL_ORDER_SHIPPED, vars: [first, shortId(o), o.courierName || 'our courier partner', o.awbCode || '-', o.trackingUrl || track] };
    case 'ORDER_DELIVERED':
      return { key: 'WA_ORDER_DELIVERED', template: env.WA_TPL_ORDER_DELIVERED, vars: [first, shortId(o)] };
    case 'ORDER_CANCELLED':
      return { key: 'WA_ORDER_CANCELLED', template: env.WA_TPL_ORDER_CANCELLED, vars: [first, shortId(o)] };
  }
};

const sendWhatsApp = async (o: LoadedOrder, event: OrderEvent) => {
  if (!o.notifyWhatsapp) return;
  const { template, vars, key } = whatsappFor(o, event);
  if (await alreadySent(o.id, key, 'whatsapp')) return;
  const recipient = o.address.phone;
  if (!template || !isWhatsAppConfigured()) {
    await log({ orderId: o.id, template: key, recipient, status: 'SKIPPED', channel: 'whatsapp' });
    return;
  }
  try {
    await sendWhatsAppTemplate(template, recipient, vars);
    await log({ orderId: o.id, template: key, recipient, status: 'SENT', channel: 'whatsapp' });
  } catch (e: any) {
    await log({ orderId: o.id, template: key, recipient, status: 'FAILED', channel: 'whatsapp', error: String(e?.message || e).slice(0, 500) });
  }
};

const send = async (
  to: string,
  subject: string,
  html: string,
  attachments?: SendMailOptions['attachments'],
  headers?: Record<string, string>
) => {
  const t = getTransporter();
  if (!t) return 'SKIPPED' as const;
  await t.sendMail({ from: env.MAIL_FROM, to, subject, html, replyTo: env.SELLER_SUPPORT_EMAIL || undefined, attachments, headers });
  return 'SENT' as const;
};

/** Shared with other mailers (cart reminders): same look, same SMTP settings, same log table. */
export { send as sendEmail, layout as emailLayout, esc as escapeHtml, rs as formatRupees, log as logNotification };
export const isEmailConfigured = () => !!getTransporter();

const handleEvent = async (orderId: string, event: OrderEvent) => {
  const order = await loadOrder(orderId);
  if (!order) return;

  // Customer email
  if (!(await alreadySent(orderId, event))) {
    const { subject, html } = templates[event](order);
    try {
      let attachments;
      if (event === 'ORDER_CONFIRMED' && getTransporter() && isInvoiceable(order)) {
        const { buffer, invoiceNumber } = await renderInvoicePdf(orderId);
        attachments = [{ filename: `Invoice-${invoiceNumber.replace(/\//g, '-')}.pdf`, content: buffer }];
      }
      const status = await send(order.user.email, subject, html, attachments);
      await log({ orderId, template: event, recipient: order.user.email, status });
    } catch (e: any) {
      console.error(`[notify] ${event} for ${orderId} failed:`, e?.message);
      await log({ orderId, template: event, recipient: order.user.email, status: 'FAILED', error: String(e?.message || e).slice(0, 500) });
    }
  }

  await sendWhatsApp(order, event);

  // Owner alert for every new confirmed order
  if (event === 'ORDER_CONFIRMED' && env.OWNER_NOTIFY_EMAIL && !(await alreadySent(orderId, 'OWNER_NEW_ORDER'))) {
    const html = layout(
      `New order #${shortId(order)} · ${rs(order.total)}`,
      `<p>${esc(order.user.name)} (${esc(order.user.email)}) · ${order.paymentMethod === 'COD' ? 'COD' : order.paymentMethod === 'GIFT_CARD' ? 'Gift card' : 'Prepaid'}${order.giftCardAmount > 0 && order.paymentMethod !== 'GIFT_CARD' ? ` (gift card ${rs(order.giftCardAmount)})` : ''}</p>${itemsTable(order)}
<p style="font-size:14px">${esc(order.address.name)}, ${esc(order.address.phone)}<br>${esc(order.address.line1)}, ${esc(order.address.city)}, ${esc(order.address.state)} - ${esc(order.address.pincode)}</p>`
    );
    try {
      const status = await send(env.OWNER_NOTIFY_EMAIL, `New order #${shortId(order)} · ${rs(order.total)}`, html);
      await log({ orderId, template: 'OWNER_NEW_ORDER', recipient: env.OWNER_NOTIFY_EMAIL, status });
    } catch (e: any) {
      await log({ orderId, template: 'OWNER_NEW_ORDER', recipient: env.OWNER_NOTIFY_EMAIL, status: 'FAILED', error: String(e?.message || e).slice(0, 500) });
    }
  }
};

/** Fire-and-forget: call after the order change has been committed. */
export const notifyOrder = (orderId: string, event: OrderEvent) => {
  setImmediate(() => {
    handleEvent(orderId, event).catch((e) => console.error('[notify] unexpected error', e));
  });
};

/** Map an order status change to the customer email it should trigger, if any. */
export const eventForStatus = (status: string): OrderEvent | null =>
  status === 'SHIPPED' ? 'ORDER_SHIPPED' : status === 'DELIVERED' ? 'ORDER_DELIVERED' : status === 'CANCELLED' ? 'ORDER_CANCELLED' : null;

/* ------------------------------ returns ------------------------------ */

export type ReturnEvent =
  | 'RETURN_REQUESTED'
  | 'RETURN_APPROVED'
  | 'RETURN_REJECTED'
  | 'RETURN_PICKUP'
  | 'RETURN_RECEIVED'
  | 'RETURN_EXCHANGED'
  | 'RETURN_REFUNDED';

const returnEmail = (r: any, event: ReturnEvent): { subject: string; title: string; body: string } => {
  const kind = r.type === 'EXCHANGE' ? 'exchange' : 'return';
  const ord = `#${String(r.orderId).slice(-8).toUpperCase()}`;
  const items = `<ul>${r.items.map((i: any) => `<li>${esc(i.orderItem.product.name)}${i.orderItem.variantLabel ? ` (${esc(i.orderItem.variantLabel)})` : ''} × ${i.qty}</li>`).join('')}</ul>`;
  switch (event) {
    case 'RETURN_REQUESTED':
      return { subject: `We received your ${kind} request for order ${ord}`, title: `${kind === 'exchange' ? 'Exchange' : 'Return'} request received`, body: `<p>We'll review it within 1–2 business days.</p>${items}` };
    case 'RETURN_APPROVED':
      return { subject: `Your ${kind} for order ${ord} is approved`, title: `${kind === 'exchange' ? 'Exchange' : 'Return'} approved`, body: `<p>We'll arrange a pickup from your address. Please keep the items packed with tags and the original box.</p>${items}${r.ownerNote ? `<p>${esc(r.ownerNote)}</p>` : ''}` };
    case 'RETURN_REJECTED':
      return { subject: `About your ${kind} request for order ${ord}`, title: `We couldn't accept this ${kind}`, body: `<p>${esc(r.ownerNote || '')}</p><p>Reply to this email if you have questions.</p>` };
    case 'RETURN_PICKUP':
      return { subject: `Pickup booked for your ${kind} (order ${ord})`, title: 'Pickup booked', body: `<p>${esc(r.courierName || 'Our courier')} will collect the parcel${r.awbCode ? ` (AWB ${esc(r.awbCode)})` : ''}. Keep it packed and ready.</p>` };
    case 'RETURN_RECEIVED':
      return { subject: `We received your returned items (order ${ord})`, title: 'Return received', body: `<p>Your refund will be processed shortly.</p>` };
    case 'RETURN_EXCHANGED':
      return { subject: `Your replacement for order ${ord} is on its way soon`, title: 'Replacement created', body: `<p>We received your items and created a replacement order. You'll get a shipping update soon.</p>` };
    case 'RETURN_REFUNDED': {
      const how = r.order.paymentMethod === 'COD' ? `to your UPI ID ${esc(r.refundUpi || '')}` : 'to your original payment method (5–7 business days)';
      if (!r.refundAmount) return { subject: `Refund for order ${ord}`, title: 'Refund sent', body: `<p>Your refund has been sent ${how}.</p>` };
      const { giftPart, moneyPart } = splitRefund(r.refundAmount, r.order);
      const lines = [
        moneyPart > 0 ? `${rs(moneyPart)} has been refunded ${how}.` : '',
        giftPart > 0 ? `${rs(giftPart)} is back on your gift card${r.order.giftCard ? ` ending ${esc(r.order.giftCard.last4)}` : ''}, ready to use again.` : '',
      ].filter(Boolean);
      return { subject: `Refund for order ${ord}`, title: 'Refund sent', body: lines.map((l) => `<p>${l}</p>`).join('') };
    }
  }
};

/** Email the customer about a return/exchange step (fire-and-forget, logged, once per step). */
export const notifyReturn = (returnId: string, event: ReturnEvent) => {
  setImmediate(async () => {
    try {
      const r = await prisma.returnRequest.findUnique({
        where: { id: returnId },
        include: {
          order: { select: { paymentMethod: true, total: true, giftCardAmount: true, giftCard: { select: { last4: true } }, user: { select: { email: true } } } },
          items: { include: { orderItem: { select: { variantLabel: true, product: { select: { name: true } } } } } },
        },
      });
      if (!r) return;
      const template = `${event}:${returnId}`;
      if (await alreadySent(r.orderId, template)) return;
      const { subject, title, body } = returnEmail(r, event);
      const to = r.order.user.email;
      try {
        const status = await send(to, subject, layout(title, body));
        await log({ orderId: r.orderId, template, recipient: to, status });
      } catch (e: any) {
        await log({ orderId: r.orderId, template, recipient: to, status: 'FAILED', error: String(e?.message || e).slice(0, 500) });
      }
    } catch (e) {
      console.error('[notify] return email failed', e);
    }
  });
};
