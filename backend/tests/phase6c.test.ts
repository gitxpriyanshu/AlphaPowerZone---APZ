import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api, staff, customer, address, prisma } from './helpers.js';
import { applyCombos } from '../src/services/combo.service.js';

let owner: string;
const p: Record<string, any> = {};

const make = async (slug: string, price: number, stock = 20, extra: Record<string, any> = {}) => {
  const { variants, ...rest } = extra;
  p[slug] = await prisma.product.create({
    data: {
      slug,
      name: slug.replace(/-/g, ' '),
      description: '',
      price,
      wholesalePrice: Math.round(price / 2),
      stock,
      tags: [],
      images: [],
      ...rest,
      variants: { create: variants || [{ price, wholesalePrice: Math.round(price / 2), stock }] },
    },
    include: { variants: { orderBy: { position: 'asc' } } },
  });
};

const line = (slug: string, qty = 1, variant = 0) => ({ productId: p[slug].id, variantId: p[slug].variants[variant].id, qty });
const check = async (cartItems: any[]) => (await api('POST', '/api/v1/combos/check', { body: { cartItems } })).body.data;
const newCombo = (body: any) => api('POST', '/api/v1/combos', { token: owner, body });

before(async () => {
  await start();
  owner = (await staff('OWNER')).token;
  await make('whey', 2000);
  await make('creatine', 1000);
  await make('shaker', 300);
  await make('bcaa', 800, 0);
  await make('old-stock', 500, 10, { isActive: false });
  await make('shoe', 2500, 4, {
    variants: [
      { size: '8', optionKey: 'size:8', price: 2500, wholesalePrice: 1200, stock: 2, position: 0 },
      { size: '9', optionKey: 'size:9', price: 2600, wholesalePrice: 1200, stock: 2, position: 1 },
    ],
  });
});
after(stop);

test('owner makes combos; bad ones are refused', async () => {
  const ok = await newCombo({ name: 'Muscle starter', discountPercent: 10, productIds: [p.whey.id, p.creatine.id] });
  assert.equal(ok.status, 201, ok.text);
  assert.equal(ok.body.data.items.length, 2);
  p.comboId = ok.body.data.id;

  assert.equal((await newCombo({ name: 'One', discountPercent: 10, productIds: [p.whey.id] })).status, 400);
  assert.equal((await newCombo({ name: 'Too much', discountPercent: 60, productIds: [p.whey.id, p.shaker.id] })).status, 400);
  const dup = await newCombo({ name: 'Same again', discountPercent: 5, productIds: [p.creatine.id, p.whey.id] });
  assert.equal(dup.status, 409);
  assert.match(dup.body.message, /Muscle starter/);

  const shopper = await customer();
  assert.ok([401, 403].includes((await api('POST', '/api/v1/combos', { token: shopper.token, body: { name: 'x', discountPercent: 0, productIds: [p.whey.id, p.shaker.id] } })).status));
});

test('savings are whole rupees per item; bigger combos fill first; a unit counts once', () => {
  const lines = [
    { productId: 'a', price: 2649, qty: 1 },
    { productId: 'b', price: 1499, qty: 2 },
    { productId: 'c', price: 300, qty: 1 },
  ];
  const r = applyCombos(lines, [
    { id: 'small', name: 'A+B', discountPercent: 5, productIds: ['a', 'b'] },
    { id: 'big', name: 'B+C', discountPercent: 15, productIds: ['b', 'c'] },
  ]);
  // B+C first (15%): 225 + 45; then A+B with the other B (5%): 132 + 75.
  assert.deepEqual(r.lineDiscount, [132, 300, 45]);
  assert.equal(r.comboDiscount, 477);
  assert.deepEqual(r.applied.map((a) => [a.id, a.sets, a.saving]), [['big', 1, 270], ['small', 1, 207]]);
});

test('cart: savings for each full set, and a nudge when one product is missing', async () => {
  const both = await check([line('whey'), line('creatine')]);
  assert.equal(both.comboDiscount, 300);
  assert.deepEqual(both.combos.map((c: any) => [c.name, c.sets]), [['Muscle starter', 1]]);

  assert.equal((await check([line('whey', 2), line('creatine')])).comboDiscount, 300, 'one set only');
  assert.equal((await check([line('whey', 2), line('creatine', 2)])).comboDiscount, 600, 'two sets');

  const wheyOnly = await check([line('whey')]);
  assert.equal(wheyOnly.comboDiscount, 0);
  assert.equal(wheyOnly.nearly[0].product.id, p.creatine.id);
  assert.equal(wheyOnly.nearly[0].saving, 300);
  assert.equal(wheyOnly.nearly[0].product.wholesalePrice, undefined, 'never shows our cost');
});

test('checkout: combo first, then the coupon on what is left; split per line for the invoice', async () => {
  await prisma.coupon.create({ data: { code: 'EXTRA10', type: 'PERCENT', value: 10 } });
  await prisma.coupon.create({ data: { code: 'BIG2800', type: 'FLAT', value: 100, minOrderValue: 2800 } });
  const { token } = await customer();
  const addressId = await address(token);
  const cartItems = [line('whey'), line('creatine')];

  const q = await api('POST', '/api/v1/payments/quote', { token, body: { cartItems, couponCode: 'EXTRA10' } });
  assert.equal(q.status, 200, q.text);
  assert.equal(q.body.data.comboDiscount, 300);
  assert.equal(q.body.data.discount, 270, 'coupon is on 2700, after the combo');
  assert.equal(q.body.data.total, 2430);

  // The coupon minimum is checked after the combo saving (3000 - 300 = 2700 < 2800).
  const min = await api('POST', '/api/v1/payments/quote', { token, body: { cartItems, couponCode: 'BIG2800' } });
  assert.match(min.body.data.couponError, /more/);
  assert.equal(min.body.data.comboDiscount, 300, 'the combo still applies');

  const r = await api('POST', '/api/v1/payments/cod-order', { token, body: { addressId, cartItems, couponCode: 'EXTRA10' } });
  assert.equal(r.status, 201, r.text);
  const order = await prisma.order.findUniqueOrThrow({
    where: { id: r.body.data.orderId },
    include: { items: true, couponRedemption: true },
  });
  assert.equal(order.comboDiscount, 300);
  assert.equal(order.discount, 570);
  assert.equal(order.total, 2430);
  assert.equal(order.couponRedemption?.discount, 270, 'coupon reports count only the coupon');
  const byProduct = Object.fromEntries(order.items.map((i) => [i.productId, i.discount]));
  assert.equal(byProduct[p.whey.id], 380);
  assert.equal(byProduct[p.creatine.id], 190);
});

test('paused combos give no saving and are not shown', async () => {
  assert.equal((await api('PATCH', `/api/v1/combos/${p.comboId}`, { token: owner, body: { isActive: false } })).status, 200);
  assert.equal((await check([line('whey'), line('creatine')])).comboDiscount, 0);
  const t = await api('GET', `/api/v1/products/${p.whey.id}/together`);
  assert.equal(t.body.data.combos.length, 0);
  await api('PATCH', `/api/v1/combos/${p.comboId}`, { token: owner, body: { isActive: true } });
});

test('product page: combos with this product first; a combo with a sold-out product is hidden', async () => {
  const sold = await newCombo({ name: 'With BCAA', discountPercent: 15, productIds: [p.creatine.id, p.bcaa.id] });
  assert.equal(sold.status, 201);
  const t = await api('GET', `/api/v1/products/${p.creatine.id}/together`);
  assert.equal(t.status, 200, t.text);
  assert.deepEqual(t.body.data.combos.map((c: any) => c.name), ['Muscle starter']);
  assert.deepEqual(t.body.data.combos[0].products.map((x: any) => x.id), [p.creatine.id, p.whey.id], 'this product first');
  assert.ok(t.body.data.combos[0].products[0].variants.length, 'cards carry options for Add to cart');
});

test('frequently bought together and owner ideas come from real orders', async () => {
  for (let i = 0; i < 2; i++) {
    const { token } = await customer();
    const addressId = await address(token);
    const r = await api('POST', '/api/v1/payments/cod-order', { token, body: { addressId, cartItems: [line('shoe', 1, i), line('shaker')] } });
    assert.equal(r.status, 201, r.text);
  }
  const t = await api('GET', `/api/v1/products/${p.shoe.id}/together`);
  assert.deepEqual(t.body.data.boughtWith.map((x: any) => x.id), [p.shaker.id]);

  const ideas = await api('GET', '/api/v1/combos/ideas', { token: owner });
  assert.equal(ideas.status, 200, ideas.text);
  const pair = ideas.body.data.find((x: any) => x.products.some((q: any) => q.id === p.shoe.id));
  assert.equal(pair.orders, 2);

  // Once it is a combo, it is no longer suggested.
  assert.equal((await newCombo({ name: 'Run kit', discountPercent: 0, productIds: [p.shoe.id, p.shaker.id] })).status, 201);
  const after = await api('GET', '/api/v1/combos/ideas', { token: owner });
  assert.ok(!after.body.data.some((x: any) => x.products.some((q: any) => q.id === p.shoe.id)));
});

test('recently viewed: product cards by id, in order, hidden ones left out', async () => {
  const ids = [p.shaker.id, p['old-stock'].id, 'cnotarealproductid000000', p.whey.id].join(',');
  const r = await api('GET', `/api/v1/products/cards?ids=${ids}`);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.body.data.map((x: any) => x.id), [p.shaker.id, p.whey.id]);
  assert.equal(r.body.data[0].wholesalePrice, undefined);
});
