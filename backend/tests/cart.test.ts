import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api, seedCatalog, customer, prisma } from './helpers.js';
import { unsubscribeToken } from '../src/services/cart.service.js';

let cat: Awaited<ReturnType<typeof seedCatalog>>;
before(async () => {
  await start();
  cat = await seedCatalog();
});
after(stop);

test('the cart is saved on the server and read back', async () => {
  const { token } = await customer();
  const items = [{ variantId: cat.whey.variants[0].id, qty: 2 }, { variantId: cat.shoe.variants[0].id, qty: 1 }];
  assert.equal((await api('PUT', '/api/v1/cart', { token, body: { items } })).status, 200);
  const r = await api('GET', '/api/v1/cart', { token });
  assert.equal(r.status, 200);
  const got = r.body.data.items.map((l: any) => [l.variant.id, l.quantity]).sort();
  assert.deepEqual(got, items.map((i) => [i.variantId, i.qty]).sort());
  assert.ok(!r.text.includes('wholesalePrice'));
});

test('saving the same cart again does not restart the reminder clock', async () => {
  const { token, id } = await customer();
  const items = [{ variantId: cat.whey.variants[0].id, qty: 1 }];
  await api('PUT', '/api/v1/cart', { token, body: { items } });
  const first = (await prisma.user.findUniqueOrThrow({ where: { id } })).cartUpdatedAt;
  await new Promise((r) => setTimeout(r, 20));
  await api('PUT', '/api/v1/cart', { token, body: { items } });
  const second = (await prisma.user.findUniqueOrThrow({ where: { id } })).cartUpdatedAt;
  assert.equal(second?.getTime(), first?.getTime());
});

test('hidden products and silly quantities are not saved', async () => {
  const { token } = await customer();
  const hiddenVariant = await prisma.productVariant.findFirstOrThrow({ where: { productId: cat.hidden.id } });
  await api('PUT', '/api/v1/cart', { token, body: { items: [{ variantId: hiddenVariant.id, qty: 1 }] } });
  assert.deepEqual((await api('GET', '/api/v1/cart', { token })).body.data.items, []);
  assert.equal((await api('PUT', '/api/v1/cart', { token, body: { items: [{ variantId: cat.whey.variants[0].id, qty: 99 }] } })).status, 400);
});

test('the cart needs a login', async () => {
  assert.equal((await api('GET', '/api/v1/cart')).status, 401);
});

test('unsubscribe link works only with the right signature', async () => {
  const { id } = await customer();
  const bad = await api('POST', '/api/v1/cart/unsubscribe', { body: { u: id, t: 'f'.repeat(32) } });
  assert.equal(bad.status, 404);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id } })).emailCartReminders, true);

  const ok = await api('POST', `/api/v1/cart/unsubscribe?u=${id}&t=${unsubscribeToken(id)}`);
  assert.equal(ok.status, 200);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id } })).emailCartReminders, false);
});
