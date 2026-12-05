import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { start, stop, api, seedCatalog, customer, address, staff, prisma } from './helpers.js';

let cat: Awaited<ReturnType<typeof seedCatalog>>;
let owner: string;
before(async () => {
  await start();
  cat = await seedCatalog();
  owner = (await staff('OWNER')).token;
});
after(stop);

const wheyLine = (qty = 1) => ({ productId: cat.whey.id, variantId: cat.whey.variants[0].id, qty });
const codOrder = async (token: string, addressId: string) => {
  const r = await api('POST', '/api/v1/payments/cod-order', { token, body: { addressId, cartItems: [wheyLine(1)] } });
  assert.equal(r.status, 201, r.text);
  return (r.body.data.orderId || r.body.data.order?.id || r.body.data.id) as string;
};

test('changing the password signs out other devices and needs the current password', async () => {
  const c = await customer();
  const bad = await api('POST', '/api/v1/auth/change-password', { token: c.token, body: { currentPassword: 'wrong', newPassword: 'NewPassw0rd!' } });
  assert.equal(bad.status, 400);

  // Tokens carry their issue time in whole seconds: make sure the change happens a second later.
  await new Promise((r) => setTimeout(r, 1100));
  const ok = await api('POST', '/api/v1/auth/change-password', { token: c.token, body: { currentPassword: 'Passw0rd!long', newPassword: 'NewPassw0rd!' } });
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await api('GET', '/api/v1/auth/me', { token: c.token })).status, 401, 'old login no longer works');
  assert.equal((await api('GET', '/api/v1/auth/me', { token: ok.body.data.token })).status, 200, 'new token works');
  assert.equal((await api('POST', '/api/v1/auth/login', { body: { email: c.email, password: 'NewPassw0rd!' } })).status, 200);
});

test('forgot password gives the same answer for any email; the emailed link works once', async () => {
  const c = await customer();
  const a = await api('POST', '/api/v1/auth/forgot-password', { body: { email: c.email } });
  const b = await api('POST', '/api/v1/auth/forgot-password', { body: { email: 'nobody@apz.test' } });
  assert.equal(a.status, 200);
  assert.equal(a.body.message, b.body.message);

  // The link's token (normally emailed); only its hash is stored.
  const token = crypto.randomBytes(32).toString('base64url');
  await prisma.user.update({
    where: { id: c.id },
    data: { resetTokenHash: crypto.createHash('sha256').update(token).digest('hex'), resetTokenExpires: new Date(Date.now() + 60_000) },
  });
  const reset = await api('POST', '/api/v1/auth/reset-password', { body: { token, password: 'ResetPassw0rd!' } });
  assert.equal(reset.status, 200, reset.text);
  assert.ok(reset.body.data.token);
  assert.equal((await api('POST', '/api/v1/auth/reset-password', { body: { token, password: 'Another1Pass!' } })).status, 400, 'single use');
  assert.equal((await api('POST', '/api/v1/auth/login', { body: { email: c.email, password: 'ResetPassw0rd!' } })).status, 200);

  // Expired links are refused.
  const old = crypto.randomBytes(32).toString('base64url');
  await prisma.user.update({
    where: { id: c.id },
    data: { resetTokenHash: crypto.createHash('sha256').update(old).digest('hex'), resetTokenExpires: new Date(Date.now() - 1000) },
  });
  assert.equal((await api('POST', '/api/v1/auth/reset-password', { body: { token: old, password: 'Expired1Pass!' } })).status, 400);
});

test('changing the account email needs the password', async () => {
  const c = await customer();
  const no = await api('PATCH', '/api/v1/auth/update-profile', { token: c.token, body: { email: `new-${Date.now()}@apz.test` } });
  assert.equal(no.status, 400);
  const yes = await api('PATCH', '/api/v1/auth/update-profile', { token: c.token, body: { email: `new2-${Date.now()}@apz.test`, currentPassword: 'Passw0rd!long' } });
  assert.equal(yes.status, 200, yes.text);
  // Name-only edits don't need it.
  assert.equal((await api('PATCH', '/api/v1/auth/update-profile', { token: c.token, body: { name: 'Asha K' } })).status, 200);
});

test('editing or deleting an address never changes a past order', async () => {
  const c = await customer();
  const used = await address(c.token);
  const orderId = await codOrder(c.token, used);

  const edit = await api('PUT', `/api/v1/addresses/${used}`, {
    token: c.token,
    body: { name: 'Test Customer', phone: '9876543210', line1: '99 New Road', city: 'Jaipur', state: 'Rajasthan', pincode: '302001' },
  });
  assert.equal(edit.status, 200, edit.text);
  assert.notEqual(edit.body.data.id, used, 'saved as a new address');
  const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { address: true } });
  assert.equal(order.address.line1, '12 Test Street', 'the order keeps the address it was shipped to');

  const list = await api('GET', '/api/v1/addresses', { token: c.token });
  assert.deepEqual(list.body.data.map((a: any) => a.id), [edit.body.data.id]);
  assert.equal(list.body.data[0].isDefault, true);

  // Deleting the new one (never used) really deletes it; no address left, nothing breaks.
  assert.equal((await api('DELETE', `/api/v1/addresses/${edit.body.data.id}`, { token: c.token })).status, 200);
  assert.equal((await api('GET', '/api/v1/addresses', { token: c.token })).body.data.length, 0);
  // A hidden address can't be used at checkout.
  const r = await api('POST', '/api/v1/payments/cod-order', { token: c.token, body: { addressId: used, cartItems: [wheyLine(1)] } });
  assert.equal(r.status, 404);
});

test('reviews: only buyers of delivered items, verified badge, star breakdown, owner can remove', async () => {
  const c = await customer('Ravi Kumar');
  const addr = await address(c.token);
  const productId = cat.whey.id;
  assert.equal((await api('POST', `/api/v1/reviews/${productId}`, { token: c.token, body: { rating: 5, body: 'Great taste and mixes well' } })).status, 403);

  const mineBefore = await api('GET', `/api/v1/reviews/product/${productId}/mine`, { token: c.token });
  assert.equal(mineBefore.body.data.canReview, false);

  const orderId = await codOrder(c.token, addr);
  await prisma.order.update({ where: { id: orderId }, data: { status: 'DELIVERED', deliveredAt: new Date() } });
  assert.equal((await api('GET', `/api/v1/reviews/product/${productId}/mine`, { token: c.token })).body.data.canReview, true);

  const created = await api('POST', `/api/v1/reviews/${productId}`, { token: c.token, body: { rating: 4, title: 'Good', body: 'Great taste and mixes well' } });
  assert.equal(created.status, 201, created.text);
  assert.equal(created.body.data.isVerified, true);

  const list = await api('GET', `/api/v1/reviews/product/${productId}?limit=100000`);
  assert.equal(list.status, 200);
  assert.equal(list.body.data.breakdown['4'], 1);
  const shown = list.body.data.reviews[0];
  assert.equal(shown.user.name, 'Ravi', 'first name only');
  assert.equal(shown.userId, undefined, 'no account ids in public data');

  const featured = await api('GET', '/api/v1/reviews/featured');
  assert.ok(featured.body.data.some((r: any) => r.id === created.body.data.id && r.product.slug === 'whey-protein-1kg'));

  assert.equal((await api('DELETE', `/api/v1/reviews/admin/${created.body.data.id}`, { token: owner })).status, 200);
  const p = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
  assert.equal(p.reviewCount, 0);
});

test('search: every word must match, typos are corrected, best sellers sort', async () => {
  const words = await api('GET', '/api/v1/products?search=protein%20whey');
  assert.equal(words.body.data.total, 1);
  const typo = await api('GET', '/api/v1/products?search=protien');
  assert.equal(typo.body.data.correctedSearch, 'protein');
  assert.equal(typo.body.data.products[0].slug, 'whey-protein-1kg');
  const none = await api('GET', '/api/v1/products?search=zzzzqqq');
  assert.equal(none.body.data.total, 0);
  assert.equal(none.body.data.correctedSearch, undefined);
  const best = await api('GET', '/api/v1/products?sort=bestselling');
  assert.equal(best.status, 200);
  assert.equal(best.body.data.products[0].slug, 'whey-protein-1kg', 'the most ordered product comes first');
});

test('guest tracking works with the short order number and the email', async () => {
  const c = await customer();
  const orderId = await codOrder(c.token, await address(c.token));
  const short = orderId.slice(-8).toUpperCase();
  const ok = await api('POST', '/api/v1/orders/track-guest', { body: { orderId: `#${short}`, email: c.email.toUpperCase() } });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.data.id, orderId);
  assert.equal((await api('POST', '/api/v1/orders/track-guest', { body: { orderId: short, email: 'other@apz.test' } })).status, 404);
});

test('owner lists are paged and searched on the server', async () => {
  const orders = await api('GET', '/api/v1/analytics/all-orders?limit=2&page=1', { token: owner });
  assert.equal(orders.status, 200, orders.text);
  assert.equal(orders.body.data.orders.length, 2);
  assert.ok(orders.body.data.total >= 3);
  assert.equal(orders.body.data.statusCounts.ALL, orders.body.data.total);
  const big = await api('GET', '/api/v1/analytics/all-orders?limit=100000', { token: owner });
  assert.ok(big.body.data.orders.length <= 100, 'page size is capped');

  const found = await api('GET', '/api/v1/analytics/customers?q=Ravi', { token: owner });
  assert.equal(found.body.data.total, 1);
  assert.equal(found.body.data.customers[0].name, 'Ravi Kumar');
  assert.ok(found.body.data.customers[0].spent > 0);

  const ov = await api('GET', '/api/v1/analytics/overview', { token: owner });
  assert.ok(ov.body.data.totalSales > 0, 'COD orders count as sales');
  assert.equal(typeof ov.body.data.toShip, 'number');

  const setup = await api('GET', '/api/v1/owners/setup-status', { token: owner });
  assert.equal(setup.status, 200);
  assert.equal(setup.body.data.email, false);
  assert.ok(Object.values(setup.body.data).every((v) => typeof v === 'boolean'), 'yes/no only, never keys');
});

test('progress tracker works for a new customer and counts real streaks', async () => {
  const c = await customer();
  const empty = await api('GET', '/api/v1/tracker/insights', { token: c.token });
  assert.equal(empty.status, 200);
  assert.equal(empty.body.data.logStreak, 0);
  assert.equal((await api('POST', '/api/v1/tracker/log', { token: c.token, body: { weight: 5 } })).status, 400);

  const first = await api('POST', '/api/v1/tracker/log', { token: c.token, body: { weight: 80.5, notes: 'Day one' } });
  assert.equal(first.status, 201, first.text);
  // An entry from yesterday too.
  const profile = await prisma.fitnessProfile.findUniqueOrThrow({ where: { userId: c.id } });
  await prisma.progressLog.create({ data: { fitnessProfileId: profile.id, weight: 81, loggedAt: new Date(Date.now() - 86400_000) } });
  assert.equal((await api('POST', '/api/v1/tracker/supplements/log', { token: c.token, body: { name: 'Creatine' } })).status, 201);

  const ins = await api('GET', '/api/v1/tracker/insights', { token: c.token });
  assert.equal(ins.body.data.logStreak, 2);
  assert.equal(ins.body.data.daysLogged, 2);
  assert.equal(ins.body.data.weightChange, -0.5);
  assert.equal(ins.body.data.today[0].name, 'Creatine');
  const logs = await api('GET', '/api/v1/tracker/logs?period=all', { token: c.token });
  assert.equal(logs.body.data.length, 2);
});
