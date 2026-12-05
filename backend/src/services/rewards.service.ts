import crypto from 'crypto';
import { z } from 'zod';
import { Prisma, PointsKind } from '@prisma/client';
import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { reportError } from '../config/monitoring.js';
import { ApiError } from '../utils/ApiError.js';
import { sendEmail, emailLayout, escapeHtml, logNotification } from './notification.service.js';
import { siteUrl } from './seo.service.js';

/**
 * Reward points and "invite a friend".
 *
 * - 1 point = ₹1. Customers earn `earnPercent`% of what they paid for goods (no shipping, minus
 *   refunds) once an order is delivered and its return window has passed.
 * - Points pay for up to `maxRedeemPercent`% of an order (after combos and coupon, before
 *   shipping). They are a discount: split across the lines like the coupon, so GST is on the
 *   price actually charged.
 * - Invite: a new customer who joins with a friend's link gets `friendPoints`. The friend gets
 *   `referrerPoints` when that customer's first order of at least `referralMinOrder` is
 *   delivered and kept (same timing as earning).
 *
 * The balance is worked out, never stored: points added (entries) minus points spent (orders).
 * Spent points come back by themselves when an order is cancelled or refunded, a failed or
 * abandoned online payment frees them after a short hold, and entries tied to an order that is
 * later cancelled/refunded stop counting. So there is no "give points back" step to forget.
 */

const DAY = 24 * 60 * 60 * 1000;
/** An unpaid online checkout keeps its points this long, then they are free again. */
export const ONLINE_HOLD_MINUTES = 120;
/** A customer can add a friend's code within this many days of joining (and before ordering). */
export const REFERRAL_JOIN_DAYS = 30;
/** Most invite rewards one customer can get in 30 days (stops farming with fake accounts). */
const MAX_REFERRAL_REWARDS_PER_MONTH = 20;
const LOCK_KEY = 72_310_047;
const BATCH = 200;

type Db = Prisma.TransactionClient | typeof prisma;

/* -------------------------------- settings -------------------------------- */

export type RewardSettings = Awaited<ReturnType<typeof loadSettings>>;
const loadSettings = async (db: Db = prisma) =>
  (await db.rewardSettings.findUnique({ where: { id: 1 } })) ??
  (await db.rewardSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} }));

let cached: { at: number; value: RewardSettings } | null = null;
/** Settings, cached for a minute (they change rarely). */
export const getSettings = async (fresh = false) => {
  if (!fresh && cached && Date.now() - cached.at < 60_000) return cached.value;
  const value = await loadSettings();
  cached = { at: Date.now(), value };
  return value;
};

export const settingsSchema = z.object({
  enabled: z.boolean(),
  earnPercent: z.coerce.number().int().min(0).max(20),
  maxRedeemPercent: z.coerce.number().int().min(1).max(50),
  friendPoints: z.coerce.number().int().min(0).max(2000),
  referrerPoints: z.coerce.number().int().min(0).max(2000),
  referralMinOrder: z.coerce.number().int().min(0).max(100000),
});

export const updateSettings = async (input: z.infer<typeof settingsSchema>) => {
  const before = await loadSettings();
  const saved = await prisma.rewardSettings.update({
    where: { id: 1 },
    // Orders placed before points were first switched on never earn (no surprise bill for old orders).
    data: { ...input, ...(input.enabled && !before.startedAt ? { startedAt: new Date() } : {}) },
  });
  cached = null;
  return saved;
};

/** What the shop shows customers (no internal fields). */
export const publicConfig = async () => {
  const s = await getSettings();
  return {
    enabled: s.enabled,
    earnPercent: s.earnPercent,
    maxRedeemPercent: s.maxRedeemPercent,
    friendPoints: s.friendPoints,
    referrerPoints: s.referrerPoints,
    referralMinOrder: s.referralMinOrder,
    returnWindowDays: env.RETURN_WINDOW_DAYS,
  };
};

/* --------------------------------- balance -------------------------------- */

/** SQL: this order no longer happened (its points come back, its awards stop counting). */
export const RELEASED = Prisma.sql`o.status IN ('CANCELLED', 'REFUNDED')`;
/** SQL: an online order whose payment failed or was abandoned. */
export const unpaidOnline = (now: Date) => Prisma.sql`(o."paymentMethod" <> 'COD' AND (o."paymentStatus" = 'FAILED'
  OR (o."paymentStatus" = 'PENDING' AND o."createdAt" < ${new Date(now.getTime() - ONLINE_HOLD_MINUTES * 60_000)})))`;

/** Points a customer can spend right now. */
export const balanceOf = async (userId: string, db: Db = prisma, now = new Date()) => {
  const [row] = await db.$queryRaw<{ added: bigint | null; spent: bigint | null }[]>`
    SELECT
      (SELECT SUM(e.points) FROM "PointsEntry" e LEFT JOIN "Order" o ON o.id = e."orderId"
        WHERE e."userId" = ${userId} AND (e."orderId" IS NULL OR o.id IS NULL OR NOT ${RELEASED})) AS added,
      (SELECT SUM(o."pointsUsed") FROM "Order" o
        WHERE o."userId" = ${userId} AND o."pointsUsed" > 0 AND NOT ${RELEASED} AND NOT ${unpaidOnline(now)}) AS spent`;
  return Number(row?.added ?? 0) - Number(row?.spent ?? 0);
};

/** Points that can go on this order: the balance, up to the percent cap. */
export const redeemable = (balance: number, afterDiscounts: number, s: Pick<RewardSettings, 'enabled' | 'maxRedeemPercent'>) =>
  s.enabled ? Math.max(0, Math.min(Math.floor(balance), Math.floor((afterDiscounts * s.maxRedeemPercent) / 100))) : 0;

/**
 * Called inside the order-creating transaction: lock the customer, check the points are still
 * there (two checkouts at once can't spend the same points).
 */
export const holdPoints = async (tx: Prisma.TransactionClient, userId: string, points: number) => {
  if (points <= 0) return;
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
  const balance = await balanceOf(userId, tx);
  if (balance < points) throw new ApiError(409, 'Your points balance changed. Please review your order and try again.');
};

/** An unpaid online order whose points / gift card hold ran out can't be paid any more (place it again). */
export const pointsHoldExpired = (
  order: { pointsUsed: number; giftCardAmount?: number; paymentMethod: string; paymentStatus: string; createdAt: Date },
  now = new Date()
) =>
  (order.pointsUsed > 0 || (order.giftCardAmount || 0) > 0) &&
  order.paymentMethod !== 'COD' &&
  order.paymentStatus !== 'PAID' &&
  (order.paymentStatus === 'FAILED' || now.getTime() - order.createdAt.getTime() > ONLINE_HOLD_MINUTES * 60_000);

/* -------------------------------- referrals ------------------------------- */

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const normalizeReferral = (code: string) => String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);

/** The customer's share code, made on first use: up to 5 letters of their name + 3 random. */
export const referralCodeFor = async (userId: string) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { referralCode: true, name: true } });
  if (user.referralCode) return user.referralCode;
  const stem = (user.name || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5) || 'APZ';
  for (let i = 0; i < 8; i++) {
    const tail = Array.from(crypto.randomBytes(3), (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
    try {
      // Only if still empty: two tabs opening Rewards at once get the same code.
      await prisma.user.updateMany({ where: { id: userId, referralCode: null }, data: { referralCode: `${stem}${tail}` } });
      return (await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { referralCode: true } })).referralCode!;
    } catch (e: any) {
      if (e?.code !== 'P2002') throw e;
    }
  }
  throw new ApiError(500, 'Could not make a referral code, please try again');
};

export const referralLink = (code: string) => `${siteUrl()}/?ref=${encodeURIComponent(code)}`;

/** Orders that really happened (same rule as coupons and reports). */
const countedOrder: Prisma.OrderWhereInput = {
  status: { notIn: ['CANCELLED', 'REFUNDED'] },
  OR: [{ paymentMethod: 'COD' }, { paymentStatus: 'PAID' }],
};

const digits = (s?: string | null) => (s || '').replace(/\D/g, '').slice(-10);

/** Why this customer can't add a friend's code (null = they can). */
const referralBlock = async (user: { id: string; createdAt: Date; referredById: string | null }, now = new Date()) => {
  if (user.referredById) return 'You have already joined with a friend\'s code.';
  if (now.getTime() - user.createdAt.getTime() > REFERRAL_JOIN_DAYS * DAY) return 'Friend codes are for new accounts only.';
  if (await prisma.order.count({ where: { userId: user.id, ...countedOrder } })) return 'Friend codes are for your first order only.';
  return null;
};

/** A new customer adds the friend's code (from the link they came in with). */
export const applyReferral = async (userId: string, rawCode: string, now = new Date()) => {
  const s = await getSettings(true);
  if (!s.enabled) throw new ApiError(400, 'Invites are not running right now.');
  const code = normalizeReferral(rawCode);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, createdAt: true, referredById: true, mobile: true } });
  const block = await referralBlock(user, now);
  if (block) throw new ApiError(400, block);
  const friend = code ? await prisma.user.findUnique({ where: { referralCode: code }, select: { id: true, mobile: true, name: true } }) : null;
  if (!friend) throw new ApiError(404, 'That invite code is not valid.');
  if (friend.id === userId) throw new ApiError(400, 'You can\'t use your own invite code.');
  if (friend.mobile && user.mobile && digits(friend.mobile) === digits(user.mobile)) throw new ApiError(400, 'You can\'t use your own invite code.');

  await prisma.$transaction(async (tx) => {
    const set = await tx.user.updateMany({ where: { id: userId, referredById: null }, data: { referredById: friend.id, referredAt: now } });
    if (!set.count) throw new ApiError(400, 'You have already joined with a friend\'s code.');
    if (s.friendPoints > 0) {
      await tx.pointsEntry.create({
        data: { userId, points: s.friendPoints, kind: 'REFERRAL_WELCOME', key: `welcome:${userId}`, note: `Joined with ${friend.name.split(' ')[0]}'s invite` },
      });
    }
  });
  return { points: s.friendPoints, friendName: friend.name.split(' ')[0] };
};

/* ------------------------------ settle (job) ------------------------------ */

/** What the customer actually paid for goods on this order: total − shipping − refunds. */
const paidForGoods = async (db: Db, order: { id: string; total: number; shipping: number }) => {
  const refunded = (await db.refund.aggregate({ where: { orderId: order.id, status: { in: ['PENDING', 'PROCESSED'] } }, _sum: { amount: true } }))._sum.amount || 0;
  const backOnCard = (await db.giftCardCredit.aggregate({ where: { orderId: order.id }, _sum: { amount: true } }))._sum.amount || 0;
  return Math.max(0, order.total - order.shipping - refunded - backOnCard);
};

export const pointsFor = (amount: number, earnPercent: number) => Math.floor((amount * earnPercent) / 100);

/** How rewards emails go out (tests pass a fake). */
export type RewardSenders = { email: (to: string, subject: string, html: string) => Promise<unknown> };
const realSenders: RewardSenders = { email: (to, subject, html) => sendEmail(to, subject, html) };

const referrerEmail = (name: string, friend: string, points: number) => {
  const link = `${siteUrl()}/profile?tab=rewards`;
  const body = `<p style="margin:0 0 12px;font-size:14px;line-height:1.5">Hi ${escapeHtml(name.split(' ')[0] || 'there')}, ${escapeHtml(friend)}'s first order has arrived, so we've added <b>${points} points (₹${points})</b> to your account.</p>
<p style="margin:0 0 12px;font-size:14px;line-height:1.5">Use them on your next order. Keep inviting: every friend who orders earns you more.</p>
<p style="text-align:center;margin:20px 0"><a href="${escapeHtml(link)}" style="background:#111;color:#fff;text-decoration:none;padding:14px 28px;border-radius:10px;font-weight:bold;display:inline-block">See my points</a></p>`;
  return { subject: `You earned ₹${points} – thanks for inviting ${friend}!`, html: emailLayout('Your invite paid off', body) };
};

/** Same delivery address or phone as the inviter: probably their own second account. */
const looksLikeSamePerson = async (db: Db, referrerId: string, order: { address: { phone: string; line1: string; pincode: string } }) => {
  const phone = digits(order.address.phone);
  const line = order.address.line1.trim().toLowerCase().replace(/\s+/g, ' ');
  const referrer = await db.user.findUnique({ where: { id: referrerId }, select: { mobile: true, phone: true, addresses: { select: { phone: true, line1: true, pincode: true } } } });
  if (!referrer) return true;
  if (phone && [referrer.mobile, referrer.phone].some((p) => digits(p) === phone)) return true;
  return referrer.addresses.some(
    (a) => (phone && digits(a.phone) === phone) || (a.pincode === order.address.pincode && a.line1.trim().toLowerCase().replace(/\s+/g, ' ') === line)
  );
};

/**
 * Give points for delivered orders whose return window has passed (and no return is open), and
 * the inviter's reward for a referred customer's first such order. Each order is done once.
 */
export const settleRewards = async (now = new Date(), senders: RewardSenders = realSenders) => {
  const s = await getSettings(true);
  if (!s.enabled || !s.startedAt) return { orders: 0, points: 0, referrals: 0 };
  const cutoff = new Date(now.getTime() - env.RETURN_WINDOW_DAYS * DAY);
  const mails: { to: string; name: string; friend: string; points: number }[] = [];
  const result = await prisma.$transaction(
    async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${LOCK_KEY}) AS locked`;
      if (!locked) return { orders: 0, points: 0, referrals: 0 };
      let orders = 0;
      let points = 0;
      let referrals = 0;
      for (;;) {
        const batch = await tx.order.findMany({
          where: {
            status: 'DELIVERED',
            rewardsSettledAt: null,
            createdAt: { gte: s.startedAt! },
            deliveredAt: { lte: cutoff },
            paymentMethod: { not: 'EXCHANGE' },
            returns: { none: { status: { in: ['REQUESTED', 'APPROVED', 'PICKUP_BOOKED', 'RECEIVED'] } } },
          },
          include: { address: { select: { phone: true, line1: true, pincode: true } }, user: { select: { id: true, name: true, referredById: true } } },
          orderBy: { deliveredAt: 'asc' },
          take: BATCH,
        });
        if (!batch.length) break;
        for (const order of batch) {
          const value = await paidForGoods(tx, order);
          const earn = pointsFor(value, s.earnPercent);
          if (earn > 0) {
            await tx.pointsEntry.create({
              data: { userId: order.userId, points: earn, kind: 'EARN', key: `earn:${order.id}`, orderId: order.id, note: `Order #${order.id.slice(-8).toUpperCase()}` },
            });
            points += earn;
          }
          const referrerId = order.user.referredById;
          if (referrerId && s.referrerPoints > 0 && value >= s.referralMinOrder) {
            const already = await tx.pointsEntry.findUnique({ where: { key: `ref:${order.userId}` } });
            const recent = await tx.pointsEntry.count({
              where: { userId: referrerId, kind: 'REFERRAL_REWARD', createdAt: { gte: new Date(now.getTime() - 30 * DAY) } },
            });
            if (!already && recent < MAX_REFERRAL_REWARDS_PER_MONTH && !(await looksLikeSamePerson(tx, referrerId, order))) {
              const friend = order.user.name.split(' ')[0] || 'Your friend';
              await tx.pointsEntry.create({
                data: { userId: referrerId, points: s.referrerPoints, kind: 'REFERRAL_REWARD', key: `ref:${order.userId}`, orderId: order.id, note: `${friend} joined and ordered` },
              });
              const r = await tx.user.findUnique({ where: { id: referrerId }, select: { email: true, name: true } });
              if (r) mails.push({ to: r.email, name: r.name, friend, points: s.referrerPoints });
              referrals++;
            }
          }
          await tx.order.update({ where: { id: order.id }, data: { rewardsSettledAt: now } });
          orders++;
        }
        if (batch.length < BATCH) break;
      }
      return { orders, points, referrals };
    },
    { timeout: 120_000 }
  );
  for (const m of mails) {
    const { subject, html } = referrerEmail(m.name, m.friend, m.points);
    try {
      const status = await senders.email(m.to, subject, html);
      await logNotification({ template: 'REFERRAL_REWARD', recipient: m.to, status: status === 'SKIPPED' ? 'SKIPPED' : 'SENT' });
    } catch (e: any) {
      await logNotification({ template: 'REFERRAL_REWARD', recipient: m.to, status: 'FAILED', error: String(e?.message || e).slice(0, 500) });
    }
  }
  return result;
};

let timer: NodeJS.Timeout | null = null;
export const startRewardsJob = () => {
  if (timer) return;
  timer = setInterval(
    () =>
      void settleRewards().catch((e) => {
        console.error('[Rewards]', e?.message);
        reportError(e, { tags: { job: 'rewards' } });
      }),
    60 * 60_000
  );
  timer.unref();
};
export const stopRewardsJob = () => {
  if (timer) clearInterval(timer);
  timer = null;
};

/* ------------------------------ return credit ----------------------------- */

/** Points spent on lines that were returned and refunded come back as points (the money refund leaves them out). */
export const creditReturnedPoints = async (returnId: string) => {
  const r = await prisma.returnRequest.findUnique({
    where: { id: returnId },
    include: { order: { select: { id: true, userId: true, pointsUsed: true } }, items: { include: { orderItem: { select: { qty: true, pointsShare: true } } } } },
  });
  if (!r || r.status !== 'REFUNDED' || !r.order.pointsUsed) return 0;
  const points = Math.round(r.items.reduce((n, i) => n + ((i.orderItem.pointsShare || 0) / i.orderItem.qty) * i.qty, 0));
  if (points <= 0) return 0;
  await prisma.pointsEntry.upsert({
    where: { key: `return:${r.id}` },
    create: { userId: r.order.userId, points, kind: 'RETURN', key: `return:${r.id}`, orderId: r.order.id, note: `Returned items, order #${r.order.id.slice(-8).toUpperCase()}` },
    update: {},
  });
  return points;
};

/* ------------------------------- customer view ---------------------------- */

const LABELS: Record<PointsKind, string> = {
  EARN: 'Earned on your order',
  REFERRAL_WELCOME: 'Welcome gift from your friend',
  REFERRAL_REWARD: 'Friend invite reward',
  RETURN: 'Points back for returned items',
  ADJUST: 'Added by the store',
};

export const myRewards = async (userId: string, now = new Date()) => {
  const s = await getSettings();
  const [balance, code, user, entries, spentOrders, referrals] = await Promise.all([
    balanceOf(userId, prisma, now),
    referralCodeFor(userId),
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, createdAt: true, referredById: true } }),
    prisma.pointsEntry.findMany({ where: { userId }, include: { order: { select: { status: true } } }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.order.findMany({
      where: { userId, pointsUsed: { gt: 0 } },
      select: { id: true, pointsUsed: true, createdAt: true, status: true, paymentMethod: true, paymentStatus: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
    prisma.user.findMany({
      where: { referredById: userId },
      select: { name: true, referredAt: true, id: true },
      orderBy: { referredAt: 'desc' },
      take: 50,
    }),
  ]);
  const rewarded = new Set(
    (await prisma.pointsEntry.findMany({ where: { key: { in: referrals.map((r) => `ref:${r.id}`) } }, select: { key: true } })).map((e) => e.key)
  );

  // Points on the way: orders that will earn once delivered and past the return window.
  const upcoming = s.enabled && s.startedAt
    ? await prisma.order.findMany({
        where: { userId, rewardsSettledAt: null, createdAt: { gte: s.startedAt }, paymentMethod: { not: 'EXCHANGE' }, ...countedOrder },
        select: { id: true, total: true, shipping: true },
        take: 50,
      })
    : [];
  const pending = upcoming.reduce((n, o) => n + pointsFor(Math.max(0, o.total - o.shipping), s.earnPercent), 0);

  const released = (o: { status: string } | null) => !!o && ['CANCELLED', 'REFUNDED'].includes(o.status);
  const history = [
    ...entries.map((e) => ({
      id: e.id,
      at: e.createdAt,
      points: e.points,
      label: e.kind === 'ADJUST' && e.points < 0 ? 'Taken off by the store' : LABELS[e.kind],
      note: e.note,
      orderId: e.kind === 'REFERRAL_REWARD' ? null : e.orderId,
      void: released(e.order),
    })),
    ...spentOrders.map((o) => ({
      id: `spent-${o.id}`,
      at: o.createdAt,
      points: -o.pointsUsed,
      label: 'Used on your order',
      note: `Order #${o.id.slice(-8).toUpperCase()}`,
      orderId: o.id,
      void: released(o) || pointsHoldExpired(o, now),
    })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 50);

  return {
    ...(await publicConfig()),
    balance,
    pending,
    referralCode: code,
    referralLink: referralLink(code),
    canApplyCode: s.enabled && !(await referralBlock(user, now)),
    referrals: referrals.map((r) => ({ name: r.name.split(' ')[0], joinedAt: r.referredAt, rewarded: rewarded.has(`ref:${r.id}`) })),
    history,
  };
};

/* --------------------------------- owner ---------------------------------- */

export const ownerOverview = async (days = 30, now = new Date()) => {
  const since = new Date(now.getTime() - days * DAY);
  const [settings, added, spent, outstanding, joined, referralSales] = await Promise.all([
    loadSettings(),
    prisma.$queryRaw<{ kind: PointsKind; points: bigint }[]>`
      SELECT e.kind, SUM(e.points) AS points FROM "PointsEntry" e LEFT JOIN "Order" o ON o.id = e."orderId"
      WHERE e."createdAt" >= ${since} AND (e."orderId" IS NULL OR o.id IS NULL OR NOT ${RELEASED}) GROUP BY e.kind`,
    prisma.$queryRaw<{ points: bigint | null; orders: bigint }[]>`
      SELECT SUM(o."pointsUsed") AS points, COUNT(*) AS orders FROM "Order" o
      WHERE o."createdAt" >= ${since} AND o."pointsUsed" > 0 AND NOT ${RELEASED} AND NOT ${unpaidOnline(now)}`,
    prisma.$queryRaw<{ points: bigint | null }[]>`
      SELECT
        COALESCE((SELECT SUM(e.points) FROM "PointsEntry" e LEFT JOIN "Order" o ON o.id = e."orderId"
          WHERE e."orderId" IS NULL OR o.id IS NULL OR NOT ${RELEASED}), 0)
        - COALESCE((SELECT SUM(o."pointsUsed") FROM "Order" o
          WHERE o."pointsUsed" > 0 AND NOT ${RELEASED} AND NOT ${unpaidOnline(now)}), 0) AS points`,
    prisma.user.count({ where: { referredAt: { gte: since } } }),
    prisma.$queryRaw<{ orders: bigint; revenue: number | null }[]>`
      SELECT COUNT(*) AS orders, SUM(o.total) AS revenue FROM "Order" o JOIN "User" u ON u.id = o."userId"
      WHERE u."referredById" IS NOT NULL AND o."createdAt" >= ${since} AND o.status NOT IN ('CANCELLED','REFUNDED','RTO')
        AND (o."paymentMethod" = 'COD' OR o."paymentStatus" = 'PAID')`,
  ]);
  const byKind = Object.fromEntries(added.map((r) => [r.kind, Number(r.points)])) as Partial<Record<PointsKind, number>>;
  const topReferrers = await prisma.$queryRaw<{ name: string; email: string; joined: bigint }[]>`
    SELECT r.name, r.email, COUNT(*) AS joined FROM "User" u JOIN "User" r ON r.id = u."referredById"
    WHERE u."referredAt" >= ${since} GROUP BY r.id, r.name, r.email ORDER BY joined DESC LIMIT 5`;
  return {
    settings,
    returnWindowDays: env.RETURN_WINDOW_DAYS,
    days,
    pointsGiven: Object.values(byKind).reduce((n, v) => n + (v || 0), 0),
    byKind,
    pointsUsed: Number(spent[0]?.points ?? 0),
    ordersWithPoints: Number(spent[0]?.orders ?? 0),
    outstanding: Number(outstanding[0]?.points ?? 0),
    friendsJoined: joined,
    referralOrders: Number(referralSales[0]?.orders ?? 0),
    referralRevenue: Math.round(Number(referralSales[0]?.revenue ?? 0)),
    topReferrers: topReferrers.map((r) => ({ name: r.name, email: r.email, joined: Number(r.joined) })),
  };
};

export const adjustSchema = z.object({
  email: z.string().trim().email('Enter the customer\'s email'),
  points: z.coerce.number().int().min(-100000).max(100000).refine((n) => n !== 0, 'Points can\'t be 0'),
  note: z.string().trim().min(3, 'Add a short reason').max(200),
});

/** Owner adds (or takes off) points for a customer, e.g. a goodwill gesture. */
export const adjustPoints = async (ownerId: string | undefined, input: z.infer<typeof adjustSchema>) => {
  const user = await prisma.user.findFirst({ where: { email: { equals: input.email, mode: 'insensitive' } }, select: { id: true, name: true, email: true } });
  if (!user) throw new ApiError(404, 'No customer with that email');
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
    const balance = await balanceOf(user.id, tx);
    if (input.points < 0 && balance + input.points < 0) throw new ApiError(400, `${user.name} has only ${balance} points`);
    await tx.pointsEntry.create({ data: { userId: user.id, points: input.points, kind: 'ADJUST', note: input.note, ownerId: ownerId ?? null } });
    return { name: user.name, email: user.email, balance: balance + input.points };
  });
};

/** Owner looks up one customer's points. */
export const customerPoints = async (email: string) => {
  const user = await prisma.user.findFirst({ where: { email: { equals: email.trim(), mode: 'insensitive' } }, select: { id: true, name: true, email: true } });
  if (!user) throw new ApiError(404, 'No customer with that email');
  const r = await myRewards(user.id);
  return { name: user.name, email: user.email, balance: r.balance, pending: r.pending, history: r.history.slice(0, 20), referrals: r.referrals.length };
};
