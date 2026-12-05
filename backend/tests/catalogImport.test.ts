import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api, seedCatalog, staff, prisma, base } from './helpers.js';

const { parseCsv, toCsv } = await import('../src/utils/csv.js');

let cat: Awaited<ReturnType<typeof seedCatalog>>;
let owner: string;
before(async () => {
  await start();
  cat = await seedCatalog();
  owner = (await staff('OWNER')).token;
});
after(stop);

const upload = (csv: string, dryRun: boolean, token = owner) =>
  api('POST', `/api/v1/products/import?dryRun=${dryRun}`, { token, body: { csv } });

const counts = async () => ({ products: await prisma.product.count(), variants: await prisma.productVariant.count() });

test('CSV reader copes with Excel files', () => {
  const rows = parseCsv('﻿name;price\r\n"Shoe; ""Pro""";1,5\r\n;\r\n"multi\nline";2\n');
  assert.deepEqual(rows, [
    { line: 1, cells: ['name', 'price'] },
    { line: 2, cells: ['Shoe; "Pro"', '1,5'] },
    { line: 4, cells: ['multi\nline', '2'] },
  ]);
  const out = toCsv([['=HYPERLINK("x")', -5, '@x', 'a,b']]);
  assert.equal(out, '﻿"\'=HYPERLINK(""x"")",-5,\'@x,"a,b"\r\n');
});

const NEW_FILE = [
  'product_name,sku,category,brand,mrp,price,cost,stock,flavor,expiry_date,batch_no,hsn,gst_rate,images',
  'Creatine 250g,CRE-250-UNF,Supplements,MuscleCo,999,799,500,20,Unflavoured,31/12/2027,C1,2106,18,https://img.example.com/c.jpg',
  'Creatine 250g,CRE-250-LEM,,,999,849,500,15,Lemon,12/2027,C2,,,',
  'Gym Bag,BAG-1,Accessories,,1499,1199,,4,,,,,,',
].join('\n');

test('preview saves nothing; applying creates products, variants, categories and brands', async () => {
  const before = await counts();
  const preview = await upload(NEW_FILE, true);
  assert.equal(preview.status, 200, preview.text);
  const p = preview.body.data;
  assert.deepEqual(p.errors, []);
  assert.equal(p.applied, false);
  assert.equal(p.summary.productsCreated, 2);
  assert.equal(p.summary.variantsCreated, 3);
  assert.deepEqual(p.summary.newCategories, ['Accessories']);
  assert.deepEqual(p.summary.newBrands, ['MuscleCo']);
  assert.deepEqual(await counts(), before, 'dry run wrote nothing');
  assert.equal(await prisma.brand.count({ where: { name: 'MuscleCo' } }), 0);

  const applied = await upload(NEW_FILE, false);
  assert.equal(applied.status, 200, applied.text);
  assert.equal(applied.body.data.applied, true);
  const creatine = await prisma.product.findFirstOrThrow({
    where: { name: 'Creatine 250g' },
    include: { variants: { orderBy: { position: 'asc' } }, category: true, brand: true },
  });
  assert.equal(creatine.category?.name, 'Supplements', 'existing category reused');
  assert.equal(creatine.brand?.name, 'MuscleCo');
  assert.equal(creatine.hsnCode, '2106');
  assert.equal(creatine.gstRate, 18);
  assert.deepEqual(creatine.images, ['https://img.example.com/c.jpg']);
  assert.equal(creatine.variants.length, 2);
  assert.equal(creatine.variants[1].flavor, 'Lemon');
  assert.equal(creatine.variants[1].expiryDate?.toISOString().slice(0, 10), '2027-12-31');
  assert.equal(creatine.variants[1].wholesalePrice, 500);
  assert.equal(creatine.price, 799, 'summary price = lowest variant');
  assert.equal(creatine.stock, 35);

  // The new product is on sale (summary synced, cache cleared).
  const shop = await api('GET', `/api/v1/products/${creatine.slug}`);
  assert.equal(shop.status, 200);
  assert.equal(shop.body.data.variants.length, 2);

  // Uploading the same file again changes nothing.
  const again = await upload(NEW_FILE, true);
  assert.equal(again.body.data.summary.variantsCreated, 0);
  assert.equal(again.body.data.summary.variantsUpdated, 0);
  assert.equal(again.body.data.summary.productsUpdated, 0);
});

test('a short file updates only the given cells, matched by SKU', async () => {
  const r = await upload('Product Name,SKU,Stock,Selling Price\nRunning Shoe,SHOE-9,7,\nRunning Shoe,SHOE-8,,2399\n', false);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.body.data.errors, []);
  const [s8, s9] = await prisma.productVariant.findMany({ where: { productId: cat.shoe.id }, orderBy: { position: 'asc' } });
  assert.equal(s9.stock, 7);
  assert.equal(s9.price, 2599, 'blank price kept');
  assert.equal(s8.price, 2399);
  assert.equal(s8.stock, 2, 'blank stock kept');
  assert.equal(s8.wholesalePrice, 1500, 'cost untouched');
  assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: cat.shoe.id } })).description, 'Light running shoe');
});

test('one bad row means nothing is saved, with row numbers', async () => {
  const before = await prisma.productVariant.findUniqueOrThrow({ where: { sku: 'SHOE-9' } });
  const file = [
    'product_name,sku,mrp,price,stock,expiry_date',
    'Running Shoe,SHOE-9,,,3,',
    'Brand New Thing,NEW-1,500,600,1,', // price above MRP
    'Another,NEW-2,abc,,1,',
    'Another Two,NEW-3,100,,1,32/13/2027',
    'Dupe,SHOE-8,100,,1,',
    'Dupe,SHOE-8,100,,1,',
  ].join('\n');
  const r = await upload(file, false);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.applied, false);
  const lines = r.body.data.errors.map((e: any) => e.line);
  assert.deepEqual(lines.sort(), [3, 4, 5, 7]);
  assert.equal((await prisma.productVariant.findUniqueOrThrow({ where: { sku: 'SHOE-9' } })).stock, before.stock);
  assert.equal(await prisma.productVariant.count({ where: { sku: { in: ['NEW-1', 'NEW-2', 'NEW-3'] } } }), 0);
});

test('database-level conflicts also roll everything back', async () => {
  // One product's rows can't use SKUs from two different products: the whole file fails.
  const r = await upload('product_name,sku,mrp,stock\nFresh Product,FRESH-1,100,1\nRunning Shoe,SHOE-8,,1\nRunning Shoe,WHEY-1KG,,1\n', false);
  assert.equal(r.body.data.applied, false);
  assert.match(r.body.data.errors[0].message, /different products/);
  assert.equal(r.body.data.errors[0].line, 3);
  assert.equal(await prisma.product.count({ where: { name: 'Fresh Product' } }), 0);
});

test('export round-trips, offers a template, and needs catalog access', async () => {
  const res = await fetch(`${base}/api/v1/products/export.csv`, { headers: { authorization: `Bearer ${owner}` } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/csv/);
  const text = await res.text();
  const rows = parseCsv(text);
  assert.ok(rows[0].cells.includes('cost'));
  assert.ok(text.includes('31-Dec-2027'));

  // Re-uploading the export as-is changes nothing.
  const same = await upload(text, true);
  assert.deepEqual(same.body.data.errors, []);
  assert.equal(same.body.data.summary.variantsCreated, 0);
  assert.equal(same.body.data.summary.variantsUpdated, 0, JSON.stringify(same.body.data.rows.filter((x: any) => x.action !== 'unchanged')));
  assert.equal(same.body.data.summary.productsUpdated, 0);

  // Staff without catalog access can't upload.
  const packer = (await staff('PACKER')).token;
  assert.equal((await upload('product_name,stock\nGym Bag,1\n', true, packer)).status, 403);
  const tmpl = await fetch(`${base}/api/v1/products/export.csv?template=1`, { headers: { authorization: `Bearer ${owner}` } });
  assert.equal(tmpl.status, 200);
  assert.ok((await tmpl.text()).includes('Example Whey Protein'));
  assert.equal((await fetch(`${base}/api/v1/products/export.csv`)).status, 401);
});
