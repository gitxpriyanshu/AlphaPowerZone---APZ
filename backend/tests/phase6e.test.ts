import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api, staff, customer, prisma } from './helpers.js';

const { settleRewards, balanceOf } = await import('../src/services/rewards.service.js');

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);

let owner: string;
let packer: string;
const p: Record<string, any> = {};

const make = async (slug: string, price: number) => {
  p[slug] = await prisma.product.create({
    data: {
      slug, name: slug.replace(/-/g, ' '), description: '', price, stock: 100, tags: [], images: [],
      variants: { create: [{ price, stock: 100 }] },
    },
    include: { variants: true },
  });
};
const line = (slug: string, qty = 1) => ({ productId: p[slug].id, variantId: p[slug].variants[0].id, qty });

const cod = (c: { token: string; addressId: string }, slugs: string[], extra: Record<string, unknown> = {}) =>
  api('POST', '/api/v1/payments/cod-order', { token: c.token, body: { addressId: c.addressId, cartItems: slugs.map((s) => line(s)), ...extra } });

let homes = 0;
/** A customer with their own address (different phone and street from everyone else). */
const shopper = async (name = 'Test Customer') => {
  const c = await customer(name);
  const n = ++homes;
  const r = await api('POST', '/api/v1/addresses', {
    token: c.token,
    body: { name, phone: `98000000${String(n).padStart(2, '0')}`, line1: `${n} Home Lane`, city: 'Jaipur', state: 'Rajasthan', pincode: '302001' },
  });
  assert.equal(r.status, 201, r.text);
  return { ...c, addressId: r.body.data.id as string };
};

/** Mark an order delivered `days` ago (COD collected). */
const deliver = (orderId: string, days: number) =>
  prisma.order.update({ where: { id: orderId }, data: { status: 'DELIVERED', paymentStatus: 'PAID', deliveredAt: daysAgo(days) } });

const balance = async (token: string) => (await api('GET', '/api/v1/rewards/me', { token })).body.data.balance as number;

const sent: { to: string; subject: string }[] = [];
const senders = { email: async (to: string, subject: string) => void sent.push({ to, subject }) };

before(async () => {
  await start();
  owner = (await staff('OWNER')).token;
  packer = (await staff('PACKER')).token;
  await make('whey', 1000);
  await make('bar', 300);
});
after(stop);

let a: Awaited<ReturnType<typeof shopper>>;
let b: Awaited<ReturnType<typeof shopper>>;
let oldOrderId = '';

test('off by default: no points, invites refused, old orders never earn', async () => {
  a = await shopper('Asha Rao');
  const old = await cod(a, ['whey']);
  assert.equal(old.status, 201, old.text);
  oldOrderId = old.body.data.orderId;

  const cfg = await api('GET', '/api/v1/rewards/config');
  assert.equal(cfg.body.data.enabled, false);
  const q = await api('POST', '/api/v1/payments/quote', { token: a.token, body: { cartItems: [line('whey')], usePoints: true } });
  assert.equal(q.body.data.pointsUsed, 0);
  assert.equal(q.body.data.total, 1000);
});

test('only staff with coupon rights can switch points on', async () => {
  const body = { enabled: true, earnPercent: 2, maxRedeemPercent: 20, friendPoints: 100, referrerPoints: 150, referralMinOrder: 499 };
  assert.equal((await api('PUT', '/api/v1/rewards/admin/settings', { token: packer, body })).status, 403);
  assert.equal((await api('PUT', '/api/v1/rewards/admin/settings', { token: owner, body: { ...body, maxRedeemPercent: 90 } })).status, 400);
  const ok = await api('PUT', '/api/v1/rewards/admin/settings', { token: owner, body });
  assert.equal(ok.status, 200, ok.text);
  assert.ok(ok.body.data.startedAt);
  // Settings are cached for a minute in the shop; the owner save clears it.
  assert.equal((await api('GET', '/api/v1/rewards/config')).body.data.enabled, true);
});

test('a new customer joins with a friend\'s code and gets welcome points', async () => {
  const me = await api('GET', '/api/v1/rewards/me', { token: a.token });
  assert.equal(me.status, 200, me.text);
  const code = me.body.data.referralCode as string;
  assert.match(code, /^ASHAR[A-Z0-9]{3}$/);
  assert.match(me.body.data.referralLink, new RegExp(`\\?ref=${code}$`));
  assert.equal(me.body.data.canApplyCode, false, 'already ordered');

  b = await shopper('Bina Shah');
  assert.equal((await api('POST', '/api/v1/rewards/referral', { token: b.token, body: { code: 'NOPE123' } })).status, 404);
  const ok = await api('POST', '/api/v1/rewards/referral', { token: b.token, body: { code: code.toLowerCase() } });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.data.points, 100);
  assert.equal(await balance(b.token), 100);
  assert.equal((await api('POST', '/api/v1/rewards/referral', { token: b.token, body: { code } })).status, 400, 'only once');

  // Own code, an old account, and a customer who already ordered can't.
  const bCode = (await api('GET', '/api/v1/rewards/me', { token: b.token })).body.data.referralCode;
  assert.equal((await api('POST', '/api/v1/rewards/referral', { token: b.token, body: { code: bCode } })).status, 400);
  const old = await shopper();
  await prisma.user.update({ where: { id: old.id }, data: { createdAt: daysAgo(40) } });
  assert.equal((await api('POST', '/api/v1/rewards/referral', { token: old.token, body: { code } })).status, 400);
  assert.equal((await api('POST', '/api/v1/rewards/referral', { token: a.token, body: { code: bCode } })).status, 400);
});

let bOrder = '';
test('points pay part of an order (capped), split across lines, and come back on cancel', async () => {
  // ₹300 bar: cap 20% = 60 points, shipping ₹50 is charged on the price before points.
  const small = await api('POST', '/api/v1/payments/quote', { token: b.token, body: { cartItems: [line('bar')], usePoints: true } });
  assert.deepEqual([small.body.data.pointsUsed, small.body.data.pointsMax, small.body.data.pointsBalance, small.body.data.total], [60, 60, 100, 300 - 60 + 50]);

  const r = await cod(b, ['whey', 'bar'], { usePoints: true });
  assert.equal(r.status, 201, r.text);
  bOrder = r.body.data.orderId;
  const order = await prisma.order.findUniqueOrThrow({ where: { id: bOrder }, include: { items: true } });
  assert.equal(order.pointsUsed, 100);
  assert.equal(order.total, 1300 - 100); // free shipping: ₹1300 is over the threshold before points
  assert.equal(order.discount, 100);
  assert.equal(Math.round(order.items.reduce((n, i) => n + i.pointsShare, 0)), 100);
  assert.deepEqual(order.items.map((i) => i.discount).sort((x, y) => x - y), order.items.map((i) => i.pointsShare).sort((x, y) => x - y));
  assert.equal(await balance(b.token), 0);

  assert.equal((await api('POST', `/api/v1/orders/${bOrder}/cancel`, { token: b.token })).status, 200);
  assert.equal(await balance(b.token), 100, 'cancelled order gives the points back');
  const again = await cod(b, ['whey'], { usePoints: true });
  assert.equal(again.status, 201, again.text);
  bOrder = again.body.data.orderId;
  assert.equal(await balance(b.token), 0);
});

test('two checkouts at once can\'t spend the same points', async () => {
  const c = await shopper();
  const adj = await api('POST', '/api/v1/rewards/admin/adjust', { token: owner, body: { email: c.email, points: 150, note: 'Sorry for the delay' } });
  assert.equal(adj.status, 200, adj.text);
  const results = await Promise.all([cod(c, ['whey'], { usePoints: true }), cod(c, ['whey'], { usePoints: true })]);
  assert.deepEqual(results.map((x) => x.status).sort(), [201, 409]);
  assert.equal(await balance(c.token), -0 + 150 - 150);
  // The owner can't take off more than the customer has.
  assert.equal((await api('POST', '/api/v1/rewards/admin/adjust', { token: owner, body: { email: c.email, points: -10, note: 'oops' } })).status, 400);
});

test('an unpaid online checkout holds points only for a while', async () => {
  const c = await shopper();
  await prisma.pointsEntry.create({ data: { userId: c.id, points: 50, kind: 'ADJUST', note: 'test' } });
  const pending = await prisma.order.create({
    data: { userId: c.id, addressId: c.addressId, subtotal: 1000, discount: 50, pointsUsed: 50, total: 950, paymentMethod: 'ONLINE', paymentStatus: 'PENDING', status: 'PENDING' },
  });
  assert.equal(await balanceOf(c.id), 0);
  await prisma.order.update({ where: { id: pending.id }, data: { createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000) } });
  assert.equal(await balanceOf(c.id), 50, 'abandoned: points free again');
  const pay = await api('POST', '/api/v1/payments/pay-existing', { token: c.token, body: { orderId: pending.id } });
  assert.equal(pay.status, 400);
  assert.match(pay.body.message, /place the order again/);
});

test('points are earned after delivery + return window; the friend who invited gets a reward once', async () => {
  // b's order (₹1000 − 100 points = ₹900 paid, referred by a): delivered 8 days ago, window is 7.
  await deliver(bOrder, 8);
  await deliver(oldOrderId, 8); // placed before points were switched on: earns nothing
  const fresh = await cod(a, ['bar']);
  await deliver(fresh.body.data.orderId, 2); // still inside the return window

  sent.length = 0;
  const r = await settleRewards(new Date(), senders);
  assert.deepEqual(r, { orders: 1, points: 18, referrals: 1 });
  assert.equal(await balance(b.token), 18, '2% of ₹900');
  assert.equal(await balance(a.token), 150, 'invite reward');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, a.email);
  assert.match(sent[0].subject, /You earned ₹150 – thanks for inviting Bina/);

  // Running again does nothing; a second order from b doesn't pay a again.
  const second = await cod(b, ['whey']);
  await deliver(second.body.data.orderId, 9);
  const r2 = await settleRewards(new Date(), senders);
  assert.deepEqual(r2, { orders: 1, points: 20, referrals: 0 });
  assert.equal(await balance(a.token), 150);

  const me = (await api('GET', '/api/v1/rewards/me', { token: a.token })).body.data;
  assert.deepEqual(me.referrals.map((x: any) => [x.name, x.rewarded]), [['Bina', true]]);
  assert.equal(me.pending, 6, 'the bar order still inside its return window: 2% of ₹300');
});

test('no invite reward for the inviter\'s own address, or a tiny order', async () => {
  const code = (await api('GET', '/api/v1/rewards/me', { token: a.token })).body.data.referralCode;
  const twin = await customer('Twin Account');
  // Same street address as the inviter's saved address.
  const aAddr = await prisma.address.findFirstOrThrow({ where: { userId: a.id } });
  const twinAddr = await prisma.address.create({ data: { ...aAddr, id: undefined, userId: twin.id, phone: '9000000001' } });
  assert.equal((await api('POST', '/api/v1/rewards/referral', { token: twin.token, body: { code } })).status, 200);
  const o = await cod({ token: twin.token, addressId: twinAddr.id }, ['whey']);
  await deliver(o.body.data.orderId, 8);

  const tiny = await shopper('Tiny Order');
  assert.equal((await api('POST', '/api/v1/rewards/referral', { token: tiny.token, body: { code } })).status, 200);
  const t = await cod(tiny, ['bar']); // ₹300 + ₹50 shipping < ₹499 minimum
  await deliver(t.body.data.orderId, 8);

  const r = await settleRewards(new Date(), senders);
  assert.equal(r.referrals, 0);
  assert.equal(await balance(a.token), 150);
});

test('a refunded order\'s points stop counting; returned lines give their points back', async () => {
  // Refund b's settled first order entirely: its 18 earned points go.
  await prisma.order.update({ where: { id: bOrder }, data: { status: 'REFUNDED' } });
  assert.equal(await balance(b.token), 20 + 100, 'loses the 18 earned, gets back the 100 spent');
  assert.equal(await balance(a.token), 0, 'invite reward voided too');

  // A partial return of a line paid partly with points: money for the rest, points back.
  const c = await shopper();
  await prisma.pointsEntry.create({ data: { userId: c.id, points: 400, kind: 'ADJUST', note: 'test' } });
  const o = await cod(c, ['whey', 'whey', 'bar'], { usePoints: true });
  assert.equal(o.status, 201, o.text);
  const order = await prisma.order.findUniqueOrThrow({ where: { id: o.body.data.orderId }, include: { items: true } });
  assert.equal(order.pointsUsed, 400); // 20% of ₹2300 = 460, balance 400
  await deliver(order.id, 1);
  const whey = order.items.find((i) => i.productId === p.whey.id)!;
  const ret = await api('POST', '/api/v1/returns', {
    token: c.token,
    body: { orderId: order.id, type: 'RETURN', reason: 'CHANGED_MIND', refundUpi: 'test@okaxis', items: [{ orderItemId: whey.id, qty: 1 }] },
  });
  assert.equal(ret.status, 201, ret.text);
  const id = ret.body.data.id;
  assert.equal((await api('POST', `/api/v1/returns/admin/${id}/approve`, { token: owner, body: {} })).status, 200);
  const refund = await api('POST', `/api/v1/returns/admin/${id}/refund`, { token: owner, body: { method: 'MANUAL', reference: 'UTR1' } });
  assert.equal(refund.status, 200, refund.text);
  const perUnitPoints = whey.pointsShare / whey.qty;
  assert.equal(refund.body.data.refundAmount, Math.round((1000 - whey.discount / whey.qty) * 100) / 100);
  assert.equal(await balanceOf(c.id), Math.round(perUnitPoints));
});

test('owner sees what points cost and what invites brought in', async () => {
  const r = await api('GET', '/api/v1/rewards/admin?days=30', { token: owner });
  assert.equal(r.status, 200, r.text);
  const d = r.body.data;
  assert.equal(d.settings.enabled, true);
  assert.ok(d.pointsUsed > 0);
  assert.ok(d.friendsJoined >= 3);
  assert.equal(d.topReferrers[0].email, a.email);
  assert.equal(typeof d.outstanding, 'number');
  const look = await api('GET', `/api/v1/rewards/admin/customer?email=${encodeURIComponent(b.email)}`, { token: owner });
  assert.equal(look.status, 200, look.text);
  assert.equal(look.body.data.balance, 120);
  assert.equal((await api('GET', '/api/v1/rewards/admin', { token: packer })).status, 403);
});
