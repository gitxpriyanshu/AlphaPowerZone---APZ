import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api, seedCatalog, customer, address, staff, prisma } from './helpers.js';

const { runStockAlerts, backInStockEmail } = await import('../src/services/stockAlert.service.js');

/** Noon in India today, so the 9am–9pm sending window is open. */
const noonIst = () => {
  const d = new Date();
  d.setUTCHours(6, 30, 0, 0);
  return d;
};

/** Fake senders: record what would have gone out instead of emailing anyone. */
const fakeSenders = (opts: { failEmail?: boolean; whatsapp?: boolean } = {}) => {
  const sent = { email: [] as { to: string; subject: string; html: string }[], whatsapp: [] as { mobile: string; vars: string[] }[] };
  return {
    sent,
    senders: {
      email: async (to: string, subject: string, html: string) => {
        if (opts.failEmail) throw new Error('SMTP down');
        sent.email.push({ to, subject, html });
      },
      whatsapp: async (mobile: string, vars: string[]) => {
        sent.whatsapp.push({ mobile, vars });
      },
      emailReady: () => true,
      whatsappReady: () => !!opts.whatsapp,
    },
  };
};

let cat: Awaited<ReturnType<typeof seedCatalog>>;
let size9: string;
let owner: string;
before(async () => {
  await start();
  cat = await seedCatalog();
  size9 = cat.shoe.variants[1].id;
  owner = (await staff('OWNER')).token;
});
after(stop);
beforeEach(async () => {
  await prisma.stockAlert.deleteMany();
  await prisma.productVariant.update({ where: { id: size9 }, data: { stock: 0 } });
});

const ask = (body: unknown, token?: string) => api('POST', '/api/v1/stock-alerts', { body, token });

test('shoppers can ask to be told when an out-of-stock option is back', async () => {
  // Needs a way to reach them, a real address, and an item that is actually out of stock.
  assert.equal((await ask({ variantId: size9 })).status, 400);
  assert.equal((await ask({ variantId: size9, email: 'not-an-email' })).status, 400);
  const numberOnly = await ask({ variantId: size9, mobile: '98765 43210' });
  assert.equal(numberOnly.status, 400, 'WhatsApp is not set up in tests, so a number alone is not enough');
  assert.match(numberOnly.body.message, /email/i);
  const inStock = await ask({ variantId: cat.shoe.variants[0].id, email: 'a@apz.test' });
  assert.equal(inStock.status, 409);
  assert.equal((await ask({ variantId: 'nope', email: 'a@apz.test' })).status, 404);
  const hiddenVariant = await prisma.productVariant.findFirstOrThrow({ where: { productId: cat.hidden.id } });
  assert.equal((await ask({ variantId: hiddenVariant.id, email: 'a@apz.test' })).status, 404, 'products off the shop are refused');

  // Guest, no login.
  const ok = await ask({ variantId: size9, email: ' Guest@APZ.test ', mobile: '+91 98765 43210' });
  assert.equal(ok.status, 201, ok.text);
  assert.deepEqual(ok.body.data, { email: true, whatsapp: false });
  // Asking twice keeps one request.
  assert.equal((await ask({ variantId: size9, email: 'guest@apz.test' })).status, 201);
  const rows = await prisma.stockAlert.findMany();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, 'guest@apz.test');
  assert.equal(rows[0].mobile, '9876543210');
  assert.equal(rows[0].userId, null);

  // Logged in: the request is linked to the account.
  const c = await customer();
  assert.equal((await ask({ variantId: size9, email: c.email }, c.token)).status, 201);
  assert.equal((await prisma.stockAlert.findFirstOrThrow({ where: { email: c.email } })).userId, c.id);
});

test('when stock comes back, each person gets one message (daytime only)', async () => {
  await ask({ variantId: size9, email: 'one@apz.test' });
  await ask({ variantId: size9, email: 'two@apz.test', mobile: '9876500000' });
  const noon = noonIst();

  // Still out of stock: nothing to send.
  let f = fakeSenders({ whatsapp: true });
  assert.equal(await runStockAlerts(noon, f.senders), 0);

  await prisma.productVariant.update({ where: { id: size9 }, data: { stock: 4 } });
  // Night in India (11:30 pm IST): wait for the morning.
  const night = new Date(noon.getTime() + 11 * 3_600_000);
  assert.equal(await runStockAlerts(night, f.senders), 0);

  assert.equal(await runStockAlerts(noon, f.senders), 2);
  assert.deepEqual(f.sent.email.map((m) => m.to).sort(), ['one@apz.test', 'two@apz.test']);
  assert.match(f.sent.email[0].subject, /Back in stock: Running Shoe, Size 9/);
  assert.match(f.sent.email[0].html, new RegExp(`/product/running-shoe\\?variant=${size9}`), 'link opens the right size');
  assert.equal(f.sent.whatsapp.length, 1);
  assert.equal(f.sent.whatsapp[0].mobile, '9876500000');
  assert.equal(f.sent.whatsapp[0].vars[0], 'Running Shoe, Size 9');
  const two = await prisma.stockAlert.findFirstOrThrow({ where: { email: 'two@apz.test' } });
  assert.deepEqual(two.channels, ['email', 'whatsapp']);
  assert.ok(two.notifiedAt);

  // Never twice.
  f = fakeSenders({ whatsapp: true });
  assert.equal(await runStockAlerts(noon, f.senders), 0);
  assert.equal(f.sent.email.length, 0);

  // Asking again after being told re-arms it for the next restock.
  await prisma.productVariant.update({ where: { id: size9 }, data: { stock: 0 } });
  await ask({ variantId: size9, email: 'one@apz.test' });
  const again = await prisma.stockAlert.findFirstOrThrow({ where: { email: 'one@apz.test' } });
  assert.equal(again.notifiedAt, null);
});

test('a failing mail server is retried, then given up after 3 tries', async () => {
  await ask({ variantId: size9, email: 'retry@apz.test' });
  await prisma.productVariant.update({ where: { id: size9 }, data: { stock: 2 } });
  const f = fakeSenders({ failEmail: true });
  for (let i = 0; i < 4; i++) assert.equal(await runStockAlerts(noonIst(), f.senders), 0);
  const row = await prisma.stockAlert.findFirstOrThrow();
  assert.equal(row.attempts, 3);
  assert.equal(row.notifiedAt, null);
  const log = await prisma.notificationLog.count({ where: { template: 'BACK_IN_STOCK', status: 'FAILED' } });
  assert.equal(log, 3);
});

test('old requests are dropped, and stock too close to expiry is not announced', async () => {
  await ask({ variantId: size9, email: 'old@apz.test' });
  await prisma.stockAlert.updateMany({ data: { createdAt: new Date(Date.now() - 100 * 86_400_000) } });
  await ask({ variantId: size9, email: 'new@apz.test' });
  // Back, but with only 5 days left before expiry (auto-hide off keeps it "active").
  await prisma.productVariant.update({ where: { id: size9 }, data: { stock: 3, expiryDate: new Date(Date.now() + 5 * 86_400_000) } });
  const f = fakeSenders();
  assert.equal(await runStockAlerts(noonIst(), f.senders), 0);
  assert.deepEqual((await prisma.stockAlert.findMany()).map((a) => a.email), ['new@apz.test']);
  await prisma.productVariant.update({ where: { id: size9 }, data: { expiryDate: null } });
});

test('orders after an alert are counted, and the owner sees who is waiting', async () => {
  const c = await customer();
  const addressId = await address(c.token);
  await ask({ variantId: size9, email: c.email }, c.token);
  await ask({ variantId: size9, email: 'guest2@apz.test' });
  const wheyId = cat.whey.variants[0].id;
  await prisma.productVariant.update({ where: { id: wheyId }, data: { stock: 0 } });
  await ask({ variantId: wheyId, email: 'whey@apz.test' });

  let report = await api('GET', '/api/v1/products/stock-alerts', { token: owner });
  assert.equal(report.status, 200, report.text);
  assert.equal(report.body.data.peopleWaiting, 3);
  assert.equal(report.body.data.waiting[0].variantId, size9, 'most-wanted first');
  assert.equal(report.body.data.waiting[0].people, 2);
  assert.equal(report.body.data.waiting[0].option, 'Size 9');

  const packer = (await staff('PACKER')).token;
  assert.equal((await api('GET', '/api/v1/products/stock-alerts', { token: packer })).status, 403);

  await prisma.productVariant.update({ where: { id: size9 }, data: { stock: 3 } });
  // Send at a fixed daytime hour regardless of when the test runs.
  await runStockAlerts(noonIst(), fakeSenders().senders);

  const order = await api('POST', '/api/v1/payments/cod-order', {
    token: c.token,
    body: { addressId, cartItems: [{ productId: cat.shoe.id, variantId: size9, qty: 1 }] },
  });
  assert.equal(order.status, 201, order.text);
  // Linking runs in the background after the response.
  for (let i = 0; i < 20 && !(await prisma.stockAlert.findFirst({ where: { orderId: { not: null } } })); i++) {
    await new Promise((r) => setTimeout(r, 50));
  }
  const mine = await prisma.stockAlert.findFirstOrThrow({ where: { email: c.email } });
  assert.equal(mine.orderId, order.body.data.orderId);
  const guest = await prisma.stockAlert.findFirstOrThrow({ where: { email: 'guest2@apz.test' } });
  assert.equal(guest.orderId, null);

  report = await api('GET', '/api/v1/products/stock-alerts', { token: owner });
  assert.equal(report.body.data.peopleWaiting, 1);
  assert.equal(report.body.data.last.notified, 2);
  assert.equal(report.body.data.last.orders, 1);
  assert.equal(report.body.data.last.revenue, Math.round((await prisma.order.findUniqueOrThrow({ where: { id: mine.orderId! } })).total));
});

test('the email names the item and escapes what the owner typed', async () => {
  const html = backInStockEmail({
    id: 'x', email: 'a@apz.test', mobile: null, attempts: 0, user: { name: 'Ravi Kumar' },
    variant: {
      id: 'v1', price: 1499, comparePrice: 1999, images: [], stock: 2, expiryDate: null,
      size: null, color: null, flavor: 'Choco <b>', weight: '1kg',
      product: { name: 'Whey & Co', slug: 'whey', images: [] },
    },
  } as any);
  assert.match(html.subject, /Whey & Co, Flavour Choco <b> \/ Weight 1kg/);
  assert.match(html.html, /Hi Ravi/);
  assert.match(html.html, /Flavour Choco &lt;b&gt; \/ Weight 1kg/);
  assert.match(html.html, /Only 2 left/);
  assert.doesNotMatch(html.html, /<b>Choco/);
});
