import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api, seedCatalog, customer, address, prisma } from './helpers.js';

let cat: Awaited<ReturnType<typeof seedCatalog>>;
before(async () => {
  await start();
  cat = await seedCatalog();
  await prisma.coupon.create({ data: { code: 'SAVE10', type: 'PERCENT', value: 10, perUserLimit: 1 } });
});
after(stop);

const wheyLine = (qty = 1) => ({ productId: cat.whey.id, variantId: cat.whey.variants[0].id, qty });

test('the price always comes from the server', async () => {
  const { token } = await customer();
  // Extra fields like a fake price are ignored.
  const r = await api('POST', '/api/v1/payments/quote', { token, body: { cartItems: [{ ...wheyLine(1), price: 1 }] } });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.subtotal, 1999);
  assert.equal(r.body.data.shipping, 0); // free above ₹999
  assert.equal(r.body.data.total, 1999);
});

test('a coupon is applied once per customer', async () => {
  const { token } = await customer();
  const addressId = await address(token);
  const q = await api('POST', '/api/v1/payments/quote', { token, body: { cartItems: [wheyLine(1)], couponCode: 'save10' } });
  assert.equal(q.body.data.discount, 199.9);

  const first = await api('POST', '/api/v1/payments/cod-order', { token, body: { addressId, cartItems: [wheyLine(1)], couponCode: 'SAVE10' } });
  assert.equal(first.status, 201, first.text);
  const order = await prisma.order.findUniqueOrThrow({ where: { id: first.body.data.orderId } });
  assert.equal(order.discount, 199.9);
  assert.equal(order.total, 1799.1);

  const again = await api('POST', '/api/v1/payments/quote', { token, body: { cartItems: [wheyLine(1)], couponCode: 'SAVE10' } });
  assert.equal(again.body.data.discount, 0);
  assert.match(again.body.data.couponError, /already used/i);
});

test('a COD order takes the stock and shows in my orders', async () => {
  const { token } = await customer();
  const addressId = await address(token);
  const size9 = cat.shoe.variants[1];
  const r = await api('POST', '/api/v1/payments/cod-order', {
    token,
    body: { addressId, cartItems: [{ productId: cat.shoe.id, variantId: size9.id, qty: 1 }] },
  });
  assert.equal(r.status, 201, r.text);
  const order = await prisma.order.findUniqueOrThrow({ where: { id: r.body.data.orderId }, include: { items: true } });
  assert.equal(order.paymentMethod, 'COD');
  assert.equal(order.subtotal, 2599);
  assert.equal(order.items[0].variantId, size9.id);
  assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: size9.id } })).stock, 0);

  const mine = await api('GET', '/api/v1/orders/my-orders', { token });
  assert.equal(mine.status, 200);
  assert.ok(JSON.stringify(mine.body.data).includes(order.id));
});

test('sold-out items cannot be ordered and stock never goes below zero', async () => {
  const { token } = await customer();
  const addressId = await address(token);
  const size9 = cat.shoe.variants[1]; // sold out by the previous test
  const r = await api('POST', '/api/v1/payments/cod-order', {
    token,
    body: { addressId, cartItems: [{ productId: cat.shoe.id, variantId: size9.id, qty: 1 }] },
  });
  assert.ok([400, 409].includes(r.status), `got ${r.status}`);
  assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: size9.id } })).stock, 0);
});

test('two customers racing for the last item: only one gets it', async () => {
  await prisma.productVariant.update({ where: { id: cat.shoe.variants[0].id }, data: { stock: 1 } });
  const buyers = await Promise.all([customer(), customer()]);
  const addrs = await Promise.all(buyers.map((b) => address(b.token)));
  const line = { productId: cat.shoe.id, variantId: cat.shoe.variants[0].id, qty: 1 };
  const results = await Promise.all(
    buyers.map((b, i) => api('POST', '/api/v1/payments/cod-order', { token: b.token, body: { addressId: addrs[i], cartItems: [line] } }))
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { id: line.variantId } })).stock, 0);
});

test('checkout input is validated', async () => {
  const { token } = await customer();
  const addressId = await address(token);
  const tooMany = await api('POST', '/api/v1/payments/cod-order', { token, body: { addressId, cartItems: [wheyLine(11)] } });
  assert.equal(tooMany.status, 400);
  const empty = await api('POST', '/api/v1/payments/cod-order', { token, body: { addressId, cartItems: [] } });
  assert.equal(empty.status, 400);
  const hidden = await api('POST', '/api/v1/payments/quote', { token, body: { cartItems: [{ productId: cat.hidden.id, qty: 1 }] } });
  assert.ok(hidden.status >= 400 && hidden.status < 500, `got ${hidden.status}`);
});

test("you can't ship to someone else's address", async () => {
  const a = await customer();
  const b = await customer();
  const bAddress = await address(b.token);
  const r = await api('POST', '/api/v1/payments/cod-order', { token: a.token, body: { addressId: bAddress, cartItems: [wheyLine(1)] } });
  assert.ok([400, 403, 404].includes(r.status), `got ${r.status}`);
});

test('checkout needs a login', async () => {
  const r = await api('POST', '/api/v1/payments/cod-order', { body: { addressId: 'x', cartItems: [wheyLine(1)] } });
  assert.equal(r.status, 401);
});
