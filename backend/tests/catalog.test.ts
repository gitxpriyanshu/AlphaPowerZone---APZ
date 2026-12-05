import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api, seedCatalog, staff } from './helpers.js';

let cat: Awaited<ReturnType<typeof seedCatalog>>;
before(async () => {
  await start();
  cat = await seedCatalog();
});
after(stop);

const list = (r: any): any[] => r.body.data.products ?? r.body.data;

test('product list shows only active products', async () => {
  const r = await api('GET', '/api/v1/products');
  assert.equal(r.status, 200);
  const slugs = list(r).map((p: any) => p.slug);
  assert.ok(slugs.includes('whey-protein-1kg'));
  assert.ok(slugs.includes('running-shoe'));
  assert.ok(!slugs.includes('old-stock'));
});

test('customers never see buying prices', async () => {
  const r1 = await api('GET', '/api/v1/products');
  const r2 = await api('GET', `/api/v1/products/${cat.shoe.slug}`);
  for (const r of [r1, r2]) assert.ok(!r.text.includes('wholesalePrice'), 'wholesalePrice leaked');
});

test('product page returns variants in order', async () => {
  const r = await api('GET', `/api/v1/products/${cat.shoe.slug}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data.variants.map((v: any) => v.size), ['8', '9']);
});

test('hidden and unknown products return 404', async () => {
  assert.equal((await api('GET', '/api/v1/products/old-stock')).status, 404);
  assert.equal((await api('GET', '/api/v1/products/nope')).status, 404);
});

test('search finds products by name', async () => {
  const r = await api('GET', '/api/v1/products?search=whey');
  assert.equal(r.status, 200);
  assert.deepEqual(list(r).map((p: any) => p.slug), ['whey-protein-1kg']);
});

test('categories are public', async () => {
  const r = await api('GET', '/api/v1/products/categories');
  assert.equal(r.status, 200);
  assert.ok(JSON.stringify(r.body.data).includes('supplements'));
});

test('only staff with the catalog permission can add products', async () => {
  const body = { name: 'New Product', description: 'A new product', price: 100, stock: 1, categoryId: cat.category.id };
  assert.equal((await api('POST', '/api/v1/products', { body })).status, 401);
  const packer = await staff('PACKER');
  assert.equal((await api('POST', '/api/v1/products', { token: packer.token, body })).status, 403);
});

test('sitemap lists active products only', async () => {
  const r = await api('GET', '/api/v1/sitemap.xml');
  assert.equal(r.status, 200);
  assert.ok(r.text.includes('/product/whey-protein-1kg'));
  assert.ok(!r.text.includes('old-stock'));
});

test('shopper catalog reads are cached briefly and cleared by any catalog change', async () => {
  const first = await api('GET', '/api/v1/products/brands');
  const second = await api('GET', '/api/v1/products/brands');
  assert.equal(second.headers.get('x-cache'), 'HIT');
  assert.ok(!first.text.includes('Fresh Brand'));

  const manager = await staff('MANAGER');
  const created = await api('POST', '/api/v1/products/brands', { token: manager.token, body: { name: 'Fresh Brand' } });
  assert.equal(created.status, 201, created.text);

  const after = await api('GET', '/api/v1/products/brands');
  assert.equal(after.headers.get('x-cache'), 'MISS');
  assert.ok(after.text.includes('Fresh Brand'));
});

test('staff always get live data, never the shopper cache', async () => {
  const manager = await staff('MANAGER');
  await api('GET', '/api/v1/products');
  const r = await api('GET', '/api/v1/products', { token: manager.token });
  assert.equal(r.headers.get('x-cache'), null);
});
