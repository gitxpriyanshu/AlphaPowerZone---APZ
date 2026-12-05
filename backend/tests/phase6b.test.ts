import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api, staff, prisma } from './helpers.js';
import { refreshSearchText } from '../src/services/searchIndex.service.js';

let owner: string;
let ids: Record<string, string> = {};

const make = async (slug: string, { variant, ...data }: Record<string, any>) => {
  const p = await prisma.product.create({
    data: {
      slug,
      description: '',
      price: 999,
      stock: 5,
      tags: [],
      images: ['https://res.cloudinary.com/demo/image/upload/x.jpg'],
      ...data,
      variants: { create: [{ price: 999, stock: data.stock ?? 5, ...(variant || {}) }] },
    } as any,
  });
  ids[slug] = p.id;
  return p;
};

before(async () => {
  await start();
  owner = (await staff('OWNER')).token;
  const supplements = await prisma.category.create({ data: { name: 'Supplements', slug: 'supplements' } });
  const creatineCat = await prisma.category.create({ data: { name: 'Creatine', slug: 'creatine', parentId: supplements.id } });
  const footwear = await prisma.category.create({ data: { name: 'Footwear', slug: 'footwear' } });
  const tees = await prisma.category.create({ data: { name: 'T-Shirts', slug: 't-shirts' } });
  const stride = await prisma.brand.create({ data: { name: 'Stride', slug: 'stride' } });
  const muscle = await prisma.brand.create({ data: { name: 'MuscleCo', slug: 'muscleco' } });

  // Products as a seed script would add them (no search text yet).
  await make('creatine-monohydrate', { name: 'Creatine Monohydrate 250g', categoryId: creatineCat.id, brandId: muscle.id });
  await make('mass-gainer', { name: 'Mass Gainer 3kg', description: 'Weight gainer with added creatine and whey.', categoryId: supplements.id, brandId: muscle.id });
  await make('whey-isolate', { name: 'Whey Isolate 1kg', categoryId: supplements.id, brandId: muscle.id, variant: { flavor: 'Chocolate' } });
  await make('running-shoe', { name: 'Stride Running Shoe', categoryId: footwear.id, brandId: stride.id, audience: 'MEN' });
  await make('trail-shoe-sold-out', { name: 'Trail Running Shoe', categoryId: footwear.id, brandId: stride.id, stock: 0 });
  await make('dri-fit-tee', { name: 'Dri-Fit T-Shirt', categoryId: tees.id, variant: { color: 'Navy Blue' } });
  await make('old-creatine', { name: 'Creatine Old Stock', categoryId: creatineCat.id, isActive: false });
});
after(stop);

const search = async (q: string, extra = '') => (await api('GET', `/api/v1/products?search=${encodeURIComponent(q)}${extra}`)).body.data;
const slugs = (d: any) => d.products.map((p: any) => p.slug);

test('products added outside the app become searchable on the first search', async () => {
  const d = await search('creatine');
  assert.ok(d.total >= 2, JSON.stringify(slugs(d)));
  const row = await prisma.product.findUniqueOrThrow({ where: { id: ids['whey-isolate'] } });
  assert.match(row.searchText, /whey isolate 1kg/);
  assert.match(row.searchText, /chocolate/, 'flavours are searchable');
});

test('best match first: name beats a mention in the description; hidden products never show', async () => {
  const d = await search('creatine');
  assert.equal(slugs(d)[0], 'creatine-monohydrate');
  assert.ok(slugs(d).includes('mass-gainer'), 'description mentions still count');
  assert.ok(!slugs(d).includes('old-creatine'));
  // Picking another sort still works on the same matches.
  const cheap = await search('creatine', '&sort=price_asc');
  assert.equal(cheap.total, d.total);
});

test('partial words, plurals, hyphens, synonyms, brands, categories and colours all match', async () => {
  assert.equal(slugs(await search('crea'))[0], 'creatine-monohydrate', 'typing the start of a word');
  assert.ok(slugs(await search('running shoes')).includes('running-shoe'), 'plural');
  assert.ok(slugs(await search('sneakers')).includes('running-shoe'), 'synonym');
  for (const q of ['tshirt', 't shirt', 'T-Shirt', 'tee']) assert.deepEqual(slugs(await search(q)), ['dri-fit-tee'], q);
  assert.ok(slugs(await search('stride')).includes('running-shoe'), 'brand name');
  assert.ok(slugs(await search('supplements')).includes('creatine-monohydrate'), 'parent category');
  assert.deepEqual(slugs(await search('navy')), ['dri-fit-tee'], 'colour');
  assert.ok(slugs(await search('mens shoe')).includes('running-shoe'), 'who it is for');
});

test('in-stock items rank above sold-out ones with the same match', async () => {
  const d = await search('running shoe');
  assert.deepEqual(slugs(d).slice(0, 2), ['running-shoe', 'trail-shoe-sold-out']);
});

test('ranking works with filters and across pages', async () => {
  const all = await search('muscleco');
  assert.equal(all.total, 3);
  const page1 = await search('muscleco', '&limit=2&page=1');
  const page2 = await search('muscleco', '&limit=2&page=2');
  assert.equal(page1.totalPages, 2);
  assert.deepEqual([...slugs(page1), ...slugs(page2)], slugs(all), 'pages follow the same order');
  const onlyCreatine = await search('muscleco', '&category=creatine');
  assert.deepEqual(slugs(onlyCreatine), ['creatine-monohydrate']);
});

test('typos are still fixed', async () => {
  const d = await search('creatin monohydrat');
  assert.equal(slugs(d)[0], 'creatine-monohydrate');
  const t = await search('whay');
  assert.equal(t.correctedSearch, 'whey');
});

test('suggestions: a few products, brands and categories, light enough for every key press', async () => {
  const r = await api('GET', '/api/v1/products/suggest?q=stri');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.data.brands[0].slug, 'stride');
  assert.equal(r.body.data.products[0].slug, 'running-shoe');
  const p = r.body.data.products[0];
  assert.deepEqual(Object.keys(p).sort(), ['brand', 'comparePrice', 'id', 'image', 'name', 'price', 'slug', 'stock']);
  assert.equal(p.wholesalePrice, undefined);

  const cat = await api('GET', '/api/v1/products/suggest?q=creatine');
  assert.equal(cat.body.data.categories[0].slug, 'creatine');
  const fixed = await api('GET', '/api/v1/products/suggest?q=cretine');
  assert.equal(fixed.body.data.correctedSearch, 'creatine');
  assert.equal((await api('GET', '/api/v1/products/suggest?q=')).body.data.products.length, 0);
});

test('owner changes update search straight away (product, brand, category)', async () => {
  // Product rename through the dashboard.
  const variants = await prisma.productVariant.findMany({ where: { productId: ids['whey-isolate'] } });
  const save = await api('PUT', `/api/v1/products/${ids['whey-isolate']}`, {
    token: owner,
    body: { name: 'Whey Isolate Zero 1kg', variants: variants.map((v) => ({ id: v.id, flavor: v.flavor, mrp: v.price, price: v.price, stock: v.stock })) },
  });
  assert.equal(save.status, 200, save.text);
  assert.deepEqual(slugs(await search('zero')), ['whey-isolate']);

  // Brand rename reaches its products.
  const brand = await prisma.brand.findFirstOrThrow({ where: { slug: 'stride' } });
  assert.equal((await api('PUT', `/api/v1/products/brands/${brand.id}`, { token: owner, body: { name: 'Stridex' } })).status, 200);
  assert.ok(slugs(await search('stridex')).includes('running-shoe'));

  // Category rename too.
  const cat = await prisma.category.findFirstOrThrow({ where: { slug: 'footwear' } });
  assert.equal((await api('PUT', `/api/v1/products/categories/${cat.id}`, { token: owner, body: { name: 'Sports Footwear' } })).status, 200);
  assert.ok(slugs(await search('sports footwear')).includes('running-shoe'));

  // A full refresh changes nothing when everything is current.
  assert.equal(await refreshSearchText({}), 0);
});
