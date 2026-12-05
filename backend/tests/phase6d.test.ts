import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api, staff, customer, address, prisma } from './helpers.js';

const { runReorderReminders } = await import('../src/services/reorder.service.js');
const { unsubscribeToken } = await import('../src/services/cart.service.js');

const DAY = 24 * 60 * 60 * 1000;
/** Noon in India today, so the 9am–9pm sending window is open. */
const NOW = (() => {
  const d = new Date();
  d.setUTCHours(6, 30, 0, 0);
  return d;
})();
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);

const fake = () => {
  const sent = { email: [] as { to: string; subject: string; html: string }[], whatsapp: [] as { mobile: string; vars: string[] }[] };
  return {
    sent,
    senders: {
      email: async (to: string, subject: string, html: string) => void sent.email.push({ to, subject, html }),
      whatsapp: async (mobile: string, vars: string[]) => void sent.whatsapp.push({ mobile, vars }),
      emailReady: () => true,
      whatsappReady: () => false,
    },
  };
};

let owner: string;
const cat: Record<string, any> = {};
const p: Record<string, any> = {};

const make = async (slug: string, categoryId: string | null, extra: Record<string, any> = {}) => {
  p[slug] = await prisma.product.create({
    data: {
      slug, name: slug.replace(/-/g, ' '), description: '', price: 1000, stock: 50, tags: [], images: [], categoryId, ...extra,
      variants: { create: [{ price: 1000, stock: 50, flavor: 'Chocolate' }] },
    },
    include: { variants: true },
  });
};
const line = (slug: string, qty = 1) => ({ productId: p[slug].id, variantId: p[slug].variants[0].id, qty });

/** A customer who bought these and got them `deliveredDaysAgo` days ago. */
const buyer = async (slugs: string[], deliveredDaysAgo: number, qty = 1) => {
  const c = await customer();
  const addressId = await address(c.token);
  const r = await api('POST', '/api/v1/payments/cod-order', { token: c.token, body: { addressId, cartItems: slugs.map((s) => line(s, qty)) } });
  assert.equal(r.status, 201, r.text);
  const delivered = daysAgo(deliveredDaysAgo);
  await prisma.order.update({ where: { id: r.body.data.orderId }, data: { status: 'DELIVERED', deliveredAt: delivered, createdAt: new Date(delivered.getTime() - 3 * DAY) } });
  return { ...c, orderId: r.body.data.orderId as string, addressId };
};

before(async () => {
  await start();
  owner = (await staff('OWNER')).token;
  cat.protein = await prisma.category.create({ data: { name: 'Protein', slug: 'protein' } });
  cat.bcaa = await prisma.category.create({ data: { name: 'BCAA', slug: 'bcaa' } });
  cat.shoes = await prisma.category.create({ data: { name: 'Shoes', slug: 'shoes' } });
  await make('whey', cat.protein.id);
  await make('creatine', cat.protein.id, { reorderDays: 60 });
  await make('bcaa-mix', cat.bcaa.id);
  await make('shoe', cat.shoes.id);
});
after(stop);

let a: Awaited<ReturnType<typeof buyer>>;
let reorderUrl = '';

test('owner sets how long a category lasts', async () => {
  const ok = await api('PUT', `/api/v1/products/categories/${cat.protein.id}`, { token: owner, body: { reorderDays: 30 } });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.data.reorderDays, 30);
  assert.equal((await api('PUT', `/api/v1/products/categories/${cat.protein.id}`, { token: owner, body: { reorderDays: 0 } })).status, 400);
});

test('a refill running low gets one reminder with a one-tap reorder link', async () => {
  // Whey (30 days) delivered 27 days ago: due 25 days after delivery, i.e. 2 days ago. Shoes never.
  a = await buyer(['whey', 'shoe'], 27);
  const f = fake();
  assert.equal(await runReorderReminders(NOW, f.senders), 1);
  assert.equal(f.sent.email.length, 1);
  assert.equal(f.sent.email[0].to, a.email);
  assert.match(f.sent.email[0].subject, /Running low on whey/);
  assert.doesNotMatch(f.sent.email[0].html, /shoe/i);
  assert.match(f.sent.email[0].html, /k=reorder/, 'has its own unsubscribe link');
  reorderUrl = f.sent.email[0].html.match(/href="([^"]*\/reorder\?[^"]+)"/)![1].replace(/&amp;/g, '&');

  const items = await prisma.orderItem.findMany({ where: { orderId: a.orderId }, include: { product: true } });
  const whey = items.find((i) => i.productId === p.whey.id)!;
  const shoe = items.find((i) => i.productId === p.shoe.id)!;
  assert.ok(whey.reorderHandledAt);
  assert.equal(shoe.reorderDueAt, null);

  // Running again sends nothing more.
  const again = fake();
  assert.equal(await runReorderReminders(NOW, again.senders), 0);
  assert.equal(again.sent.email.length, 0);
});

test('the reorder link refills the cart (same option and qty); a tampered link does not', async () => {
  const url = new URL(reorderUrl);
  const ok = await api('GET', `/api/v1/orders/reorder?${url.searchParams.toString()}`);
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(ok.body.data.map((x: any) => [x.product.id, x.variantId, x.qty]), [[p.whey.id, p.whey.variants[0].id, 1]]);
  assert.equal(ok.body.data[0].product.wholesalePrice, undefined);
  url.searchParams.set('t', '0'.repeat(32));
  assert.equal((await api('GET', `/api/v1/orders/reorder?${url.searchParams.toString()}`)).status, 404);
});

test('ordering again is credited to the reminder and shows in the owner report', async () => {
  const r = await api('POST', '/api/v1/payments/cod-order', { token: a.token, body: { addressId: a.addressId, cartItems: [line('whey')] } });
  assert.equal(r.status, 201, r.text);
  await new Promise((res) => setTimeout(res, 200));
  const rem = await prisma.reorderReminder.findFirstOrThrow({ where: { userId: a.id } });
  assert.equal(rem.orderId, r.body.data.orderId);
  const stats = await api('GET', '/api/v1/analytics/reorder-reminders?days=30', { token: owner });
  assert.equal(stats.status, 200, stats.text);
  assert.equal(stats.body.data.remindersSent, 1);
  assert.equal(stats.body.data.reorders, 1);
});

test('no reminder if already bought again, switched off, or long past due', async () => {
  const rebought = await buyer(['whey'], 27);
  await api('POST', '/api/v1/payments/cod-order', { token: rebought.token, body: { addressId: rebought.addressId, cartItems: [line('whey')] } });
  const off = await buyer(['whey'], 27);
  assert.equal((await api('PATCH', '/api/v1/cart/preferences', { token: off.token, body: { emailReorderReminders: false } })).status, 200);
  const old = await buyer(['whey'], 45); // due 20 days ago: too late to be useful

  const f = fake();
  assert.equal(await runReorderReminders(NOW, f.senders), 0);
  assert.equal(f.sent.email.length, 0);
  for (const c of [rebought, off]) {
    const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: c.orderId } });
    assert.ok(item.reorderHandledAt, 'skipped for good');
  }
});

test('two tubs last twice as long; a product can override its category', async () => {
  const two = await buyer(['whey'], 27, 2); // 2 × 30 − 5 = 55 days: not yet
  const cre = await buyer(['creatine'], 27); // 60 − 5 = 55 days: not yet
  const f = fake();
  await runReorderReminders(NOW, f.senders);
  assert.equal(f.sent.email.filter((m) => [two.email, cre.email].includes(m.to)).length, 0);
  const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: two.orderId } });
  assert.equal(Math.round((item.reorderDueAt!.getTime() - daysAgo(27).getTime()) / DAY), 55);
});

test('setting days later picks up orders delivered before', async () => {
  const c = await buyer(['bcaa-mix'], 30);
  await runReorderReminders(NOW, fake().senders); // scheduled with no days: nothing to do
  assert.equal((await prisma.orderItem.findFirstOrThrow({ where: { orderId: c.orderId } })).reorderDueAt, null);

  assert.equal((await api('PUT', `/api/v1/products/categories/${cat.bcaa.id}`, { token: owner, body: { reorderDays: 30 } })).status, 200);
  const f = fake();
  await runReorderReminders(NOW, f.senders);
  assert.deepEqual(f.sent.email.map((m) => m.to), [c.email]);
});

test('nothing goes out at night, but dates are still worked out', async () => {
  const c = await buyer(['whey'], 27);
  const night = new Date(NOW);
  night.setUTCHours(17, 30, 0, 0); // 11 pm IST
  const f = fake();
  assert.equal(await runReorderReminders(night, f.senders), 0);
  assert.ok((await prisma.orderItem.findFirstOrThrow({ where: { orderId: c.orderId } })).reorderDueAt);
});

test('buy again lists what the customer bought, with today\'s details', async () => {
  const r = await api('GET', '/api/v1/orders/buy-again', { token: a.token });
  assert.equal(r.status, 200, r.text);
  const rows = r.body.data;
  assert.deepEqual(rows.map((x: any) => x.product.id).sort(), [p.whey.id, p.shoe.id].sort());
  const whey = rows.find((x: any) => x.product.id === p.whey.id);
  assert.equal(whey.times, 2);
  assert.equal(whey.variantId, p.whey.variants[0].id);
  assert.equal(whey.product.wholesalePrice, undefined);
  assert.equal((await api('GET', '/api/v1/orders/buy-again')).status, 401);
});

test('the email link switches off reorder emails only', async () => {
  const c = await customer();
  const bad = await api('POST', '/api/v1/cart/unsubscribe', { body: { u: c.id, t: unsubscribeToken(c.id, 'cart'), k: 'reorder' } });
  assert.equal(bad.status, 404, 'a cart link cannot switch off reorder emails');
  const ok = await api('POST', '/api/v1/cart/unsubscribe', { body: { u: c.id, t: unsubscribeToken(c.id, 'reorder'), k: 'reorder' } });
  assert.equal(ok.status, 200, ok.text);
  const u = await prisma.user.findUniqueOrThrow({ where: { id: c.id } });
  assert.equal(u.emailReorderReminders, false);
  assert.equal(u.emailCartReminders, true);
});
