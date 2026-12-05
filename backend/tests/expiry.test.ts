import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api, seedCatalog, customer, address, staff, prisma } from './helpers.js';

const { hideExpiringStock, expiryReport } = await import('../src/services/expiry.service.js');
const { parseExpiry } = await import('../src/utils/expiry.js');

const DAY = 86_400_000;
/** A calendar date `days` from today (UTC), as the DATE column stores it. */
const inDays = (days: number) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + days * DAY);
};
const ymd = (d: Date) => d.toISOString().slice(0, 10);

let cat: Awaited<ReturnType<typeof seedCatalog>>;
let owner: string;
before(async () => {
  await start();
  cat = await seedCatalog();
  owner = (await staff('OWNER')).token;
});
after(stop);

test('expiry dates are read in the formats people type', () => {
  const iso = (s: string) => parseExpiry(s)?.toISOString().slice(0, 10);
  assert.equal(iso('2027-03-31'), '2027-03-31');
  assert.equal(iso('31/03/2027'), '2027-03-31');
  assert.equal(iso('31-03-27'), '2027-03-31');
  assert.equal(iso('03/2027'), '2027-03-31'); // month only = end of month
  assert.equal(iso('02/2028'), '2028-02-29');
  assert.equal(iso('03/27'), '2027-03-31'); // as printed on packs
  assert.equal(iso('31-Mar-2027'), '2027-03-31');
  assert.equal(iso('Mar 2027'), '2027-03-31');
  assert.equal(parseExpiry(''), null);
  assert.equal(parseExpiry('31/02/2027'), undefined); // no such day
  assert.equal(parseExpiry('soon'), undefined);
});

test('stock too close to expiry is hidden, blocked at checkout, and listed for the owner', async () => {
  const v = cat.whey.variants[0];
  await prisma.productVariant.update({ where: { id: v.id }, data: { expiryDate: inDays(10), batchNo: 'B1' } });

  // Even before the hourly job runs, checkout refuses it.
  const { token } = await customer();
  const addressId = await address(token);
  const r = await api('POST', '/api/v1/payments/cod-order', { token, body: { addressId, cartItems: [{ productId: cat.whey.id, variantId: v.id, qty: 1 }] } });
  assert.equal(r.status, 400, r.text);
  assert.match(r.body.message, /not available/i);

  assert.equal(await hideExpiringStock(), 1);
  const after = await prisma.productVariant.findUniqueOrThrow({ where: { id: v.id } });
  assert.equal(after.isActive, false);
  assert.equal(after.expiryHidden, true);
  assert.equal(after.stock, 5, 'stock count is kept');
  assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: cat.whey.id } })).stock, 0, 'product summary no longer counts it');

  const shop = await api('GET', '/api/v1/products/whey-protein-1kg');
  assert.equal(shop.body.data.variants.length, 0);

  const report = await expiryReport();
  assert.deepEqual(report.blocked.map((x) => x.variantId), [v.id]);
  assert.equal(report.blocked[0].daysLeft, 10);

  const viaApi = await api('GET', '/api/v1/products/expiry-report', { token: owner });
  assert.equal(viaApi.status, 200);
  assert.equal(viaApi.body.data.blocked.length, 1);
  assert.equal((await api('GET', '/api/v1/products/expiry-report', { token: (await staff('PACKER')).token })).status, 403);
});

test('entering the new batch date puts it back on sale', async () => {
  const v = cat.whey.variants[0];
  const r = await api('PUT', `/api/v1/products/${cat.whey.id}`, {
    token: owner,
    body: {
      name: cat.whey.name, description: cat.whey.description, images: cat.whey.images,
      variants: [{ id: v.id, mrp: 2999, price: 1999, stock: 12, sku: 'WHEY-1KG', expiryDate: ymd(inDays(300)), batchNo: 'B2' }],
    },
  });
  assert.equal(r.status, 200, r.text);
  const after = await prisma.productVariant.findUniqueOrThrow({ where: { id: v.id } });
  assert.equal(after.isActive, true);
  assert.equal(after.expiryHidden, false);
  assert.equal(after.batchNo, 'B2');
  assert.equal(ymd(after.expiryDate!), ymd(inDays(300)));

  const shop = await api('GET', '/api/v1/products/whey-protein-1kg');
  assert.equal(shop.body.data.variants.length, 1);
  assert.equal(shop.body.data.variants[0].expiryDate.slice(0, 10), ymd(inDays(300)));

  // Within the alert window (but sellable) it shows as "expiring soon", not blocked.
  await prisma.productVariant.update({ where: { id: v.id }, data: { expiryDate: inDays(45) } });
  const report = await expiryReport();
  assert.equal(report.blocked.length, 0);
  assert.deepEqual(report.soon.map((x) => x.variantId), [v.id]);
});

test('saving a near-expiry date in the form hides it straight away', async () => {
  const v = cat.whey.variants[0];
  const r = await api('PUT', `/api/v1/products/${cat.whey.id}`, {
    token: owner,
    body: {
      name: cat.whey.name, description: cat.whey.description, images: cat.whey.images,
      variants: [{ id: v.id, mrp: 2999, price: 1999, stock: 12, sku: 'WHEY-1KG', expiryDate: ymd(inDays(5)) }],
    },
  });
  assert.equal(r.status, 200, r.text);
  const after = await prisma.productVariant.findUniqueOrThrow({ where: { id: v.id } });
  assert.equal(after.isActive, false);
  assert.equal(after.expiryHidden, true);

  const bad = await api('PUT', `/api/v1/products/${cat.whey.id}`, {
    token: owner,
    body: { name: cat.whey.name, images: cat.whey.images, variants: [{ id: v.id, mrp: 2999, expiryDate: 'next year' }] },
  });
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /not a date/);
});
