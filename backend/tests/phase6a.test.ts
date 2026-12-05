import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api, seedCatalog, customer, staff, prisma } from './helpers.js';

let cat: Awaited<ReturnType<typeof seedCatalog>>;
let owner: string;
let packer: string;
let support: string;
before(async () => {
  await start();
  cat = await seedCatalog();
  owner = (await staff('OWNER')).token;
  packer = (await staff('PACKER')).token;
  support = (await staff('SUPPORT')).token;
});
after(stop);

/** The shoe's variants as the product form sends them back on save. */
const shoeVariants = () => cat.shoe.variants.map((v) => ({ id: v.id, size: v.size, mrp: v.price, price: v.price, stock: v.stock, sku: v.sku }));

const shoeChart = (extra: Record<string, unknown> = {}) => ({
  name: 'Shoes (UK)',
  unit: 'cm',
  columns: ['UK', 'US', 'EU', 'Foot length'],
  measureColumns: [3],
  rows: [
    ['8', '9', '42', '26.2'],
    ['9', '10', '43', '27.1'],
  ],
  howToMeasure: 'Stand on paper and mark heel and longest toe.',
  ...extra,
});

test('size charts: owner saves one per category/brand; the product page gets the best match', async () => {
  const shoes = await prisma.category.create({ data: { name: 'Shoes', slug: 'shoes' } });
  const running = await prisma.category.create({ data: { name: 'Running Shoes', slug: 'running-shoes', parentId: shoes.id } });
  const brand = await prisma.brand.create({ data: { name: 'Stride', slug: 'stride' } });
  await prisma.product.update({ where: { id: cat.shoe.id }, data: { categoryId: running.id, brandId: brand.id } });

  // No chart yet.
  assert.equal((await api('GET', '/api/v1/products/running-shoe')).body.data.sizeChart, null);

  // Bad tables are refused.
  const bad = await api('POST', '/api/v1/size-charts', { token: owner, body: shoeChart({ rows: [['8', '9']] }) });
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /one cell per column/);
  assert.equal((await api('POST', '/api/v1/size-charts', { token: packer, body: shoeChart() })).status, 403, 'packers cannot edit the catalog');

  // A chart for the parent category reaches products in sub-categories.
  const parent = await api('POST', '/api/v1/size-charts', { token: owner, body: shoeChart({ categoryId: shoes.id }) });
  assert.equal(parent.status, 201, parent.text);
  let page = (await api('GET', '/api/v1/products/running-shoe')).body.data;
  assert.equal(page.sizeChart.id, parent.body.data.id);
  assert.deepEqual(page.sizeChart.rows[0], ['8', '9', '42', '26.2']);
  assert.equal(page.sizeChart.categoryId, undefined, 'only what shoppers need');

  // Only one chart per category (and brand).
  assert.equal((await api('POST', '/api/v1/size-charts', { token: owner, body: shoeChart({ name: 'Again', categoryId: shoes.id }) })).status, 409);

  // A brand-specific chart in the product's own category wins.
  const brandChart = await api('POST', '/api/v1/size-charts', {
    token: owner,
    body: shoeChart({ name: 'Stride running', categoryId: running.id, brandId: brand.id, note: 'Runs small' }),
  });
  assert.equal(brandChart.status, 201, brandChart.text);
  page = (await api('GET', '/api/v1/products/running-shoe')).body.data;
  assert.equal(page.sizeChart.id, brandChart.body.data.id);

  // The product's own pick wins over both; the fit note is saved with the product.
  const own = await api('POST', '/api/v1/size-charts', { token: owner, body: shoeChart({ name: 'Wide fit' }) });
  const save = await api('PUT', `/api/v1/products/${cat.shoe.id}`, {
    token: owner,
    body: { name: 'Running Shoe', sizeChartId: own.body.data.id, fitNote: 'Runs small: order one size up', variants: shoeVariants() },
  });
  assert.equal(save.status, 200, save.text);
  page = (await api('GET', '/api/v1/products/running-shoe')).body.data;
  assert.equal(page.sizeChart.id, own.body.data.id);
  assert.equal(page.fitNote, 'Runs small: order one size up');
  assert.equal(page.reviews, undefined, 'reviews load separately, a page at a time');
  assert.equal((await api('PUT', `/api/v1/products/${cat.shoe.id}`, { token: owner, body: { name: 'Running Shoe', sizeChartId: 'nope', variants: shoeVariants() } })).status, 400);

  // Deleting the picked chart falls back to the category's chart.
  assert.equal((await api('DELETE', `/api/v1/size-charts/${own.body.data.id}`, { token: owner })).status, 200);
  page = (await api('GET', '/api/v1/products/running-shoe')).body.data;
  assert.equal(page.sizeChart.id, brandChart.body.data.id);

  const list = await api('GET', '/api/v1/size-charts', { token: owner });
  assert.equal(list.body.data.length, 2);
  assert.ok(list.body.data.every((c: any) => c.category?.name));
});

test('size charts: a kids chart and a men chart share a category; each product gets its own', async () => {
  const tees = await prisma.category.create({ data: { name: 'Tees', slug: 'tees' } });
  const mk = (slug: string, audience: 'MEN' | 'BOYS' | null) =>
    prisma.product.create({
      data: { name: slug, slug, description: 'Tee', price: 499, stock: 1, categoryId: tees.id, audience, tags: [], images: [], variants: { create: [{ size: 'M', optionKey: 'size:M', price: 499, stock: 1 }] } },
    });
  await mk('men-tee', 'MEN');
  await mk('boys-tee', 'BOYS');
  await mk('plain-tee', null);
  const chart = (name: string, audience: string | null) => ({
    name, categoryId: tees.id, audience, unit: 'cm', columns: ['Size', 'Chest'], measureColumns: [1], rows: [['M', '97-102']],
  });
  const men = await api('POST', '/api/v1/size-charts', { token: owner, body: chart('Men tees', 'MEN') });
  const boys = await api('POST', '/api/v1/size-charts', { token: owner, body: chart('Boys tees', 'BOYS') });
  assert.equal(men.status, 201, men.text);
  assert.equal(boys.status, 201, boys.text);
  assert.equal((await api('POST', '/api/v1/size-charts', { token: owner, body: chart('Boys again', 'BOYS') })).status, 409);

  const chartOf = async (slug: string) => (await api('GET', `/api/v1/products/${slug}`)).body.data.sizeChart?.name ?? null;
  assert.equal(await chartOf('men-tee'), 'Men tees');
  assert.equal(await chartOf('boys-tee'), 'Boys tees');
  assert.equal(await chartOf('plain-tee'), null, 'no guessing when the product does not say who it is for');

  // An anyone chart covers products without an audience; audience charts still win for theirs.
  await api('POST', '/api/v1/size-charts', { token: owner, body: chart('All tees', null) });
  assert.equal(await chartOf('plain-tee'), 'All tees');
  assert.equal(await chartOf('boys-tee'), 'Boys tees');
});

test('questions: customers ask, only answered ones are public, staff answer and the asker sees it', async () => {
  const asha = await customer('Asha Verma');
  const productId = cat.whey.id;
  const url = `/api/v1/questions/product/${productId}`;

  assert.equal((await api('POST', url, { body: { question: 'Is this vegetarian?' } })).status, 401, 'login needed');
  assert.equal((await api('POST', url, { token: asha.token, body: { question: 'Veg?' } })).status, 400, 'too short');

  const asked = await api('POST', url, { token: asha.token, body: { question: 'Is this whey vegetarian friendly?' } });
  assert.equal(asked.status, 201, asked.text);
  assert.equal(asked.body.data.status, 'PENDING');
  assert.equal((await api('POST', url, { token: asha.token, body: { question: 'is this whey vegetarian friendly?' } })).status, 409, 'no duplicates');

  // Waiting questions are only shown to the asker.
  assert.equal((await api('GET', url)).body.data.total, 0);
  const mine = await api('GET', `${url}/mine`, { token: asha.token });
  assert.equal(mine.body.data.length, 1);

  // Staff queue: waiting first; packers can't see it.
  assert.equal((await api('GET', '/api/v1/questions/admin', { token: packer })).status, 403);
  const queue = await api('GET', '/api/v1/questions/admin', { token: support });
  assert.equal(queue.status, 200, queue.text);
  assert.equal(queue.body.data.statusCounts.PENDING, 1);
  assert.equal(queue.body.data.questions[0].product.name, 'Whey Protein 1kg');
  assert.equal(queue.body.data.questions[0].user.name, 'Asha Verma');
  assert.equal((await api('GET', '/api/v1/questions/admin/count', { token: owner })).body.data.pending, 1);

  const answered = await api('PATCH', `/api/v1/questions/admin/${asked.body.data.id}`, {
    token: support,
    body: { answer: 'Yes, it is vegetarian (green dot on the pack).' },
  });
  assert.equal(answered.status, 200, answered.text);
  assert.equal(answered.body.data.status, 'ANSWERED');
  assert.ok(answered.body.data.answeredAt);

  const pub = await api('GET', `${url}?q=vegetarian%20whey`);
  assert.equal(pub.body.data.total, 1);
  const shown = pub.body.data.questions[0];
  assert.equal(shown.askedBy, 'Asha', 'first name only');
  assert.equal(shown.userId, undefined);
  assert.match(shown.answer, /green dot/);
  assert.equal((await api('GET', `${url}?q=gluten`)).body.data.total, 0);

  // Answered questions can't be taken back by the customer; staff can hide them.
  assert.equal((await api('DELETE', `/api/v1/questions/${asked.body.data.id}`, { token: asha.token })).status, 404);
  await api('PATCH', `/api/v1/questions/admin/${asked.body.data.id}`, { token: owner, body: { status: 'HIDDEN' } });
  assert.equal((await api('GET', `${url}?page=2`)).body.data.total, 0, 'hidden questions are not public');
});

test('questions: limits stop flooding, and waiting questions can be withdrawn', async () => {
  const c = await customer();
  const url = `/api/v1/questions/product/${cat.shoe.id}`;
  const ids: string[] = [];
  for (let i = 1; i <= 5; i++) {
    const r = await api('POST', url, { token: c.token, body: { question: `Question number ${i} about the fit?` } });
    assert.equal(r.status, 201, r.text);
    ids.push(r.body.data.id);
  }
  const sixth = await api('POST', url, { token: c.token, body: { question: 'Question number 6 about the fit?' } });
  assert.equal(sixth.status, 429);

  assert.equal((await api('DELETE', `/api/v1/questions/${ids[0]}`, { token: c.token })).status, 200);
  const other = await customer();
  assert.equal((await api('DELETE', `/api/v1/questions/${ids[1]}`, { token: other.token })).status, 404, "can't remove someone else's");
  assert.equal((await api('POST', url, { token: c.token, body: { question: 'Question number 6 about the fit?' } })).status, 201);

  // Hidden products can't take questions.
  assert.equal((await api('POST', `/api/v1/questions/product/${cat.hidden.id}`, { token: c.token, body: { question: 'Is this coming back?' } })).status, 404);
});
