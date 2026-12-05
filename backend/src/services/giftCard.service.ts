import crypto from 'crypto';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { round2 } from '../utils/money.js';
import { sendEmail, emailLayout, escapeHtml, formatRupees, logNotification } from './notification.service.js';
import { siteUrl } from './seo.service.js';
import { paymentService } from './payment.service.js';
import { RELEASED, unpaidOnline } from './rewards.service.js';

/**
 * Gift cards.
 *
 * - A customer buys one (paid online) for someone, or the store issues one (e.g. as an apology).
 *   The code is emailed to the recipient; we keep only its hash and last 4 characters.
 * - At checkout the card pays part or all of the order. It is a payment, not a discount: the
 *   invoice and GST stay on the full price, the customer pays the rest online or in cash.
 *   (Selling the card itself has no GST; tax is due when it is used.)
 * - The balance is worked out, never stored: amount − what orders paid with it + credits. A
 *   cancelled/refunded order gives its gift-card part back by itself; an unpaid online checkout
 *   holds it for 2 hours. Returned items put their gift-card share back on the card.
 */

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MIN_AMOUNT = 100;
export const MAX_AMOUNT = 10000;

type Db = Prisma.TransactionClient | typeof prisma;

export const normalizeGiftCode = (code: string) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashCode = (code: string) => crypto.createHash('sha256').update(normalizeGiftCode(code)).digest('hex');
/** APZ-XXXX-XXXX-XXXX-XXXX (16 random characters, about 80 bits). */
const newCode = () => {
  const chars = Array.from(crypto.randomBytes(16), (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
  return `APZ-${chars.match(/.{4}/g)!.join('-')}`;
};
const expiry = (from: Date) => {
  const d = new Date(from);
  d.setMonth(d.getMonth() + env.GIFT_CARD_VALID_MONTHS);
  return d;
};

/* --------------------------------- balance -------------------------------- */

/** What is left on a card right now. */
export const balanceOf = async (giftCardId: string, db: Db = prisma, now = new Date()) => {
  const [row] = await db.$queryRaw<{ amount: number | null; used: number | null; credited: number | null }[]>`
    SELECT
      (SELECT amount FROM "GiftCard" WHERE id = ${giftCardId}) AS amount,
      (SELECT SUM(o."giftCardAmount") FROM "Order" o
        WHERE o."giftCardId" = ${giftCardId} AND NOT ${RELEASED} AND NOT ${unpaidOnline(now)}) AS used,
      (SELECT SUM(c.amount) FROM "GiftCardCredit" c LEFT JOIN "Order" o ON o.id = c."orderId"
        WHERE c."giftCardId" = ${giftCardId} AND (c."orderId" IS NULL OR o.id IS NULL OR NOT ${RELEASED})) AS credited`;
  return round2(Number(row?.amount ?? 0) - Number(row?.used ?? 0) + Number(row?.credited ?? 0));
};

/** Find a usable card by its code (same error for "no such code" so codes can't be probed). */
const usableCard = async (code: string, db: Db = prisma, now = new Date()) => {
  const clean = normalizeGiftCode(code);
  const card = clean.length >= 12 ? await db.giftCard.findUnique({ where: { codeHash: hashCode(clean) } }) : null;
  if (!card || card.status === 'PENDING') throw new ApiError(400, 'That gift card code is not valid');
  if (card.status === 'VOID') throw new ApiError(400, 'This gift card has been cancelled');
  if (card.expiresAt && card.expiresAt < now) throw new ApiError(400, `This gift card expired on ${card.expiresAt.toLocaleDateString('en-IN')}`);
  return card;
};

/** Anyone with a code: how much is on it. */
export const checkBalance = async (code: string) => {
  const clean = normalizeGiftCode(code);
  const card = clean.length >= 12 ? await prisma.giftCard.findUnique({ where: { codeHash: hashCode(clean) } }) : null;
  if (!card || card.status === 'PENDING') throw new ApiError(404, 'That gift card code is not valid');
  return {
    last4: card.last4,
    amount: card.amount,
    balance: card.status === 'ACTIVE' ? await balanceOf(card.id) : 0,
    status: card.status === 'VOID' ? 'cancelled' : card.expiresAt && card.expiresAt < new Date() ? 'expired' : 'active',
    expiresAt: card.expiresAt,
  };
};

/** How much of this order total a card can pay. */
export const applyGiftCard = async (code: string, orderTotal: number) => {
  const card = await usableCard(code);
  const balance = await balanceOf(card.id);
  if (balance <= 0) throw new ApiError(400, 'This gift card has no balance left');
  return { giftCardId: card.id, last4: card.last4!, balance, amount: round2(Math.min(balance, orderTotal)) };
};

/** Inside the order-creating transaction: lock the card and check the money is still there. */
export const holdGiftCard = async (tx: Prisma.TransactionClient, giftCardId: string, amount: number) => {
  if (amount <= 0) return;
  await tx.$queryRaw`SELECT id FROM "GiftCard" WHERE id = ${giftCardId} FOR UPDATE`;
  const card = await tx.giftCard.findUnique({ where: { id: giftCardId } });
  if (!card || card.status !== 'ACTIVE' || (card.expiresAt && card.expiresAt < new Date())) throw new ApiError(400, 'This gift card can\'t be used any more');
  if ((await balanceOf(giftCardId, tx)) + 0.004 < amount) throw new ApiError(409, 'Your gift card balance changed. Please review your order and try again.');
};

/** Return refunds: the gift-card share goes back on the card (once per return). */
export const creditGiftCard = async (giftCardId: string, amount: number, key: string, orderId: string, note: string) => {
  if (amount <= 0) return;
  await prisma.giftCardCredit.upsert({ where: { key }, create: { giftCardId, amount: round2(amount), key, orderId, note }, update: {} });
};

/* --------------------------------- emails --------------------------------- */

const cardHtml = (amount: number, last: string) =>
  `<table width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0"><tr><td style="background:linear-gradient(135deg,#111,#333);border-radius:14px;padding:22px;color:#fff">
<div style="color:#C8A96E;font-weight:bold;letter-spacing:2px;font-size:12px">GIFT CARD</div>
<div style="font-size:32px;font-weight:bold;margin:8px 0">${formatRupees(amount)}</div>
<div style="font-family:monospace;font-size:18px;letter-spacing:1px;background:#fff;color:#111;border-radius:8px;padding:10px 12px;display:inline-block">${escapeHtml(last)}</div>
</td></tr></table>`;

const recipientEmail = (card: { amount: number; senderName: string; recipientName: string; message: string | null; expiresAt: Date | null }, code: string) => {
  const shop = siteUrl() || '';
  const body = `<p style="margin:0 0 12px;font-size:14px;line-height:1.5">Hi ${escapeHtml(card.recipientName.split(' ')[0] || 'there')}, ${escapeHtml(card.senderName)} sent you a gift card for supplements, shoes and sportswear.</p>
${card.message ? `<p style="margin:0 0 12px;font-size:14px;line-height:1.5;font-style:italic;border-left:3px solid #C8A96E;padding-left:12px">“${escapeHtml(card.message)}”</p>` : ''}
${cardHtml(card.amount, code)}
<p style="font-size:13px;color:#555;line-height:1.5;margin:0 0 12px">Enter this code at checkout (under "Gift card"). Use it over several orders until it runs out${card.expiresAt ? `, until ${card.expiresAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}.</p>
${shop ? `<p style="text-align:center;margin:20px 0"><a href="${escapeHtml(`${shop}/shop`)}" style="background:#111;color:#fff;text-decoration:none;padding:14px 28px;border-radius:10px;font-weight:bold;display:inline-block">Start shopping</a></p>` : ''}
<p style="font-size:12px;color:#888;margin:12px 0 0">Keep this code safe: anyone with it can spend the balance.</p>`;
  return { subject: `${card.senderName} sent you a ${formatRupees(card.amount)} gift card`, html: emailLayout('You got a gift card!', body) };
};

const buyerEmail = (card: { amount: number; recipientName: string; recipientEmail: string; last4: string | null }) => {
  const body = `<p style="margin:0 0 12px;font-size:14px;line-height:1.5">Thanks! Your ${formatRupees(card.amount)} gift card (ending ${escapeHtml(card.last4 || '')}) has been emailed to ${escapeHtml(card.recipientName)} at ${escapeHtml(card.recipientEmail)}.</p>
<p style="font-size:13px;color:#555;line-height:1.5;margin:0">This is your payment receipt. Gift cards have no GST at purchase; GST is charged on the products when the card is used.</p>`;
  return { subject: `Your gift card for ${card.recipientName} is on its way`, html: emailLayout('Gift card sent', body) };
};

const mail = async (template: string, to: string, subject: string, html: string) => {
  try {
    const status = await sendEmail(to, subject, html);
    await logNotification({ template, recipient: to, status: status === 'SKIPPED' ? 'SKIPPED' : 'SENT' });
    return status !== 'SKIPPED';
  } catch (e: any) {
    await logNotification({ template, recipient: to, status: 'FAILED', error: String(e?.message || e).slice(0, 500) });
    return false;
  }
};

/** Give the card a (new) code, save its hash, and email it. Returns the code (shown once). */
const issueCode = async (id: string, data: Prisma.GiftCardUpdateManyMutationInput, onlyIfStatus?: 'PENDING') => {
  const code = newCode();
  const res = await prisma.giftCard.updateMany({
    where: { id, ...(onlyIfStatus ? { status: onlyIfStatus } : {}) },
    data: { ...data, codeHash: hashCode(code), last4: code.slice(-4) },
  });
  if (!res.count) return null;
  const card = await prisma.giftCard.findUniqueOrThrow({ where: { id } });
  const { subject, html } = recipientEmail(card, code);
  const emailed = await mail('GIFT_CARD', card.recipientEmail, subject, html);
  if (emailed) await prisma.giftCard.update({ where: { id }, data: { sentAt: new Date() } });
  return { card, code, emailed };
};

/* -------------------------------- buying ---------------------------------- */

export const buySchema = z.object({
  amount: z.coerce.number().int('Whole rupees only').min(MIN_AMOUNT, `At least ₹${MIN_AMOUNT}`).max(MAX_AMOUNT, `At most ₹${MAX_AMOUNT.toLocaleString('en-IN')}`),
  recipientName: z.string().trim().min(2, 'Enter their name').max(60),
  recipientEmail: z.string().trim().toLowerCase().email('Enter a valid email for them'),
  senderName: z.string().trim().min(2, 'Enter your name').max(60),
  message: z.string().trim().max(200, 'Keep the message under 200 characters').optional().nullable(),
});

/** Start buying: a pending card and a Razorpay order for its amount. */
export const startPurchase = async (userId: string, input: z.infer<typeof buySchema>) => {
  const pending = await prisma.giftCard.count({ where: { buyerId: userId, status: 'PENDING', createdAt: { gte: new Date(Date.now() - 24 * 3600 * 1000) } } });
  if (pending >= 10) throw new ApiError(429, 'Too many unfinished gift card payments today. Please try again tomorrow.');
  const card = await prisma.giftCard.create({ data: { ...input, message: input.message || null, buyerId: userId } });
  const rzp = await paymentService.createRazorpayOrder(input.amount, `gift_${card.id}`.slice(0, 40));
  await prisma.giftCard.update({ where: { id: card.id }, data: { razorpayOrderId: rzp.id } });
  return { giftCardId: card.id, razorpayOrderId: rzp.id, amount: rzp.amount, currency: rzp.currency, keyId: env.RAZORPAY_KEY_ID };
};

/** Paid (from the browser or the webhook): switch the card on and send it, once. */
export const activatePaid = async (giftCardId: string, razorpayPaymentId: string, now = new Date()) => {
  const done = await issueCode(giftCardId, { status: 'ACTIVE', paidAt: now, activatedAt: now, expiresAt: expiry(now), razorpayPaymentId }, 'PENDING');
  if (!done) return null;
  if (done.card.buyerId) {
    const buyer = await prisma.user.findUnique({ where: { id: done.card.buyerId }, select: { email: true } });
    if (buyer && buyer.email.toLowerCase() !== done.card.recipientEmail.toLowerCase()) {
      const { subject, html } = buyerEmail(done.card);
      await mail('GIFT_CARD_RECEIPT', buyer.email, subject, html);
    }
  }
  return done;
};

/** POST /gift-cards/verify: same checks as order payments (signature, right order, right amount). */
export const verifyPurchase = async (userId: string, body: { giftCardId?: string; razorpayOrderId?: string; razorpayPaymentId?: string; razorpaySignature?: string }) => {
  const { giftCardId, razorpayOrderId, razorpayPaymentId, razorpaySignature } = body || {};
  if (!giftCardId || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) throw new ApiError(400, 'Missing payment details');
  const card = await prisma.giftCard.findUnique({ where: { id: String(giftCardId) } });
  if (!card || card.buyerId !== userId) throw new ApiError(404, 'Gift card not found');
  if (card.razorpayOrderId !== razorpayOrderId) throw new ApiError(400, 'Payment does not belong to this gift card');
  if (!paymentService.verifyPaymentSignature(String(razorpayOrderId), String(razorpayPaymentId), String(razorpaySignature))) {
    throw new ApiError(400, 'Invalid payment signature');
  }
  // Already switched on by the webhook: the code was emailed (it is shown only once, to whoever activated it).
  if (card.status !== 'PENDING') return { last4: card.last4, amount: card.amount, recipientEmail: card.recipientEmail, code: null as string | null };
  const payment: any = await paymentService.fetchPayment(String(razorpayPaymentId));
  if (payment.order_id !== card.razorpayOrderId || Number(payment.amount) !== Math.round(card.amount * 100) || !['captured', 'authorized'].includes(payment.status)) {
    throw new ApiError(400, 'Payment could not be confirmed. If money was debited it will be refunded automatically.');
  }
  const done = await activatePaid(card.id, String(razorpayPaymentId));
  const fresh = await prisma.giftCard.findUniqueOrThrow({ where: { id: card.id } });
  return { last4: fresh.last4, amount: fresh.amount, recipientEmail: fresh.recipientEmail, code: done?.code ?? null };
};

/** Razorpay webhook: a payment for a gift card (when the browser closed before /verify). */
export const giftCardWebhookPaid = async (razorpayOrderId: string, paymentId: string, amountPaise: number) => {
  const card = await prisma.giftCard.findUnique({ where: { razorpayOrderId } });
  if (!card) return false;
  if (Math.round(card.amount * 100) !== amountPaise) {
    console.error(`[Webhook] Amount mismatch for gift card ${card.id}`);
    return true;
  }
  await activatePaid(card.id, paymentId);
  return true;
};

/* ------------------------------ customer view ----------------------------- */

const publicCard = async (c: Awaited<ReturnType<typeof prisma.giftCard.findMany>>[number], now = new Date()) => ({
  id: c.id,
  last4: c.last4,
  amount: c.amount,
  balance: c.status === 'ACTIVE' ? await balanceOf(c.id, prisma, now) : 0,
  status: c.status === 'VOID' ? 'cancelled' : c.status === 'PENDING' ? 'unpaid' : c.expiresAt && c.expiresAt < now ? 'expired' : 'active',
  recipientName: c.recipientName,
  recipientEmail: c.recipientEmail,
  senderName: c.senderName,
  message: c.message,
  createdAt: c.createdAt,
  expiresAt: c.expiresAt,
});

/** Cards this customer bought, and cards sent to their email. */
export const myGiftCards = async (userId: string) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
  const [bought, received] = await Promise.all([
    prisma.giftCard.findMany({ where: { buyerId: userId, status: { not: 'PENDING' } }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.giftCard.findMany({ where: { recipientEmail: { equals: user.email, mode: 'insensitive' }, status: { not: 'PENDING' } }, orderBy: { createdAt: 'desc' }, take: 50 }),
  ]);
  return { bought: await Promise.all(bought.map((c) => publicCard(c))), received: await Promise.all(received.map((c) => publicCard(c))) };
};

/* --------------------------------- owner ---------------------------------- */

export const issueSchema = z.object({
  amount: z.coerce.number().int('Whole rupees only').min(1).max(50000),
  recipientName: z.string().trim().min(2).max(60),
  recipientEmail: z.string().trim().toLowerCase().email('Enter a valid email'),
  message: z.string().trim().max(200).optional().nullable(),
  note: z.string().trim().min(3, 'Add a short reason (only staff see it)').max(200),
});

/** The store gives a card (free), e.g. to say sorry. */
export const issueCard = async (ownerId: string | undefined, input: z.infer<typeof issueSchema>) => {
  const now = new Date();
  const card = await prisma.giftCard.create({
    data: {
      amount: input.amount,
      recipientName: input.recipientName,
      recipientEmail: input.recipientEmail,
      message: input.message || null,
      senderName: 'AlphaPowerZone',
      note: input.note,
      issuedById: ownerId ?? null,
    },
  });
  const done = await issueCode(card.id, { status: 'ACTIVE', activatedAt: now, expiresAt: expiry(now) }, 'PENDING');
  return { ...(await publicCard(done!.card)), code: done!.code, emailed: done!.emailed };
};

/** New code for an active card (lost email, or the old code leaked). The old code stops working. */
export const resendCard = async (id: string) => {
  const card = await prisma.giftCard.findUnique({ where: { id } });
  if (!card || card.status !== 'ACTIVE') throw new ApiError(400, 'Only active gift cards can be re-sent');
  const done = await issueCode(id, {});
  return { ...(await publicCard(done!.card)), code: done!.code, emailed: done!.emailed };
};

export const voidCard = async (id: string, note: string) => {
  const card = await prisma.giftCard.findUnique({ where: { id } });
  if (!card || card.status !== 'ACTIVE') throw new ApiError(400, 'Only active gift cards can be cancelled');
  const saved = await prisma.giftCard.update({ where: { id }, data: { status: 'VOID', voidedAt: new Date(), note: [card.note, `Cancelled: ${note}`].filter(Boolean).join(' · ') } });
  return publicCard(saved);
};

export const ownerList = async (opts: { q?: string; status?: string; page?: number }) => {
  const q = (opts.q || '').trim();
  const where: Prisma.GiftCardWhereInput = {
    status: opts.status === 'ACTIVE' || opts.status === 'VOID' || opts.status === 'PENDING' ? opts.status : { not: 'PENDING' },
    ...(q
      ? {
          OR: [
            { recipientEmail: { contains: q, mode: 'insensitive' } },
            { recipientName: { contains: q, mode: 'insensitive' } },
            { last4: { equals: normalizeGiftCode(q).slice(-4) } },
            { buyer: { email: { contains: q, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
  const page = Math.max(1, opts.page || 1);
  const [rows, total] = await Promise.all([
    prisma.giftCard.findMany({ where, include: { buyer: { select: { name: true, email: true } }, _count: { select: { orders: true } } }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * 25, take: 25 }),
    prisma.giftCard.count({ where }),
  ]);
  return {
    total,
    page,
    cards: await Promise.all(
      rows.map(async (c) => ({ ...(await publicCard(c)), buyer: c.buyer, issued: !c.buyerId, note: c.note, orders: c._count.orders, sentAt: c.sentAt }))
    ),
  };
};

export const ownerStats = async (now = new Date()) => {
  const [sold, issued, used, outstanding] = await Promise.all([
    prisma.giftCard.aggregate({ where: { buyerId: { not: null }, status: { not: 'PENDING' } }, _sum: { amount: true }, _count: true }),
    prisma.giftCard.aggregate({ where: { buyerId: null, status: { not: 'PENDING' } }, _sum: { amount: true }, _count: true }),
    prisma.$queryRaw<{ used: number | null }[]>`
      SELECT SUM(o."giftCardAmount") AS used FROM "Order" o
      WHERE o."giftCardId" IS NOT NULL AND NOT ${RELEASED} AND NOT ${unpaidOnline(now)}`,
    prisma.$queryRaw<{ left: number | null }[]>`
      SELECT SUM(g.amount
        - COALESCE((SELECT SUM(o."giftCardAmount") FROM "Order" o WHERE o."giftCardId" = g.id AND NOT ${RELEASED} AND NOT ${unpaidOnline(now)}), 0)
        + COALESCE((SELECT SUM(c.amount) FROM "GiftCardCredit" c LEFT JOIN "Order" o ON o.id = c."orderId"
            WHERE c."giftCardId" = g.id AND (c."orderId" IS NULL OR o.id IS NULL OR NOT ${RELEASED})), 0)) AS left
      FROM "GiftCard" g WHERE g.status = 'ACTIVE' AND (g."expiresAt" IS NULL OR g."expiresAt" >= ${now})`,
  ]);
  return {
    soldCount: sold._count,
    soldValue: round2(sold._sum.amount || 0),
    issuedCount: issued._count,
    issuedValue: round2(issued._sum.amount || 0),
    used: round2(Number(used[0]?.used ?? 0)),
    outstanding: round2(Number(outstanding[0]?.left ?? 0)),
  };
};
