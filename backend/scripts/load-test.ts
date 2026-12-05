/**
 * Simple load test for the shop's busiest pages (no extra tools needed).
 *
 *   npx tsx scripts/load-test.ts [--url http://127.0.0.1:5001] [--users 50] [--seconds 30]
 *
 * Each "user" loops through what a shopper does: home page products, a category, a search,
 * filters, a product page. Prints requests/second and response times per endpoint.
 *
 * Only point it at your own local or staging server. Against production it would slow the shop
 * for real customers (and Render/Vercel may block it), so non-local URLs need --i-know.
 */
const arg = (name: string, def: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const BASE = arg('url', 'http://127.0.0.1:5001').replace(/\/$/, '');
const USERS = Number(arg('users', '50'));
const SECONDS = Number(arg('seconds', '30'));

if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE) && !process.argv.includes('--i-know')) {
  console.error(`Refusing to load-test ${BASE}: not local. Add --i-know if this is your staging server.`);
  process.exit(1);
}

type Stat = { times: number[]; errors: number; codes: Record<number, number> };
const stats = new Map<string, Stat>();
const record = (name: string, ms: number, status: number) => {
  const s = stats.get(name) ?? { times: [], errors: 0, codes: {} };
  s.times.push(ms);
  s.codes[status] = (s.codes[status] || 0) + 1;
  if (status === 0 || status >= 500 || status === 429) s.errors++;
  stats.set(name, s);
};

const hit = async (name: string, path: string) => {
  const t = performance.now();
  let status = 0;
  try {
    const res = await fetch(BASE + path, { headers: { 'user-agent': 'apz-load-test' } });
    status = res.status;
    await res.arrayBuffer();
  } catch {
    status = 0;
  }
  record(name, performance.now() - t, status);
};

const json = async (path: string) => (await (await fetch(BASE + path)).json()) as any;

const main = async () => {
  const first = await json('/api/v1/products?limit=100');
  const slugs: string[] = (first.data.products ?? []).map((p: any) => p.slug);
  const cats: string[] = (await json('/api/v1/products/categories')).data.map((c: any) => c.slug);
  if (!slugs.length) throw new Error('No products found: seed the database first (scripts/seed-load-test.ts)');

  const searches = ['whey', 'shoe', 'hoodie', 'creatine', 'pro'];
  const flows: [string, () => string][] = [
    ['home: featured', () => '/api/v1/products?isFeatured=true&limit=8'],
    ['home: new arrivals', () => '/api/v1/products?sort=newest&limit=8'],
    ['shop: category page', () => `/api/v1/products?category=${cats[Math.floor(Math.random() * cats.length)]}&page=1&limit=12`],
    ['shop: filters', () => `/api/v1/products/facets?category=${cats[Math.floor(Math.random() * cats.length)]}`],
    ['shop: search', () => `/api/v1/products?search=${searches[Math.floor(Math.random() * searches.length)]}&limit=12`],
    ['shop: price sort p2', () => '/api/v1/products?sort=price_asc&page=2&limit=12'],
    ['product page', () => `/api/v1/products/${slugs[Math.floor(Math.random() * slugs.length)]}`],
    ['categories', () => '/api/v1/products/categories'],
  ];

  console.log(`Load test: ${USERS} users for ${SECONDS}s against ${BASE}\n`);
  const end = Date.now() + SECONDS * 1000;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: USERS }, async () => {
      while (Date.now() < end) {
        for (const [name, path] of flows) {
          if (Date.now() >= end) break;
          await hit(name, path());
        }
      }
    })
  );
  const elapsed = (performance.now() - started) / 1000;

  const pct = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))];
  const rows = [...stats.entries()].map(([name, s]) => {
    const t = [...s.times].sort((a, b) => a - b);
    return { endpoint: name, requests: t.length, 'p50 ms': Math.round(pct(t, 50)), 'p95 ms': Math.round(pct(t, 95)), 'p99 ms': Math.round(pct(t, 99)), errors: s.errors };
  });
  console.table(rows);
  const total = rows.reduce((n, r) => n + r.requests, 0);
  const errors = rows.reduce((n, r) => n + r.errors, 0);
  const all = [...stats.values()].flatMap((s) => s.times).sort((a, b) => a - b);
  console.log(`\nTotal: ${total} requests in ${elapsed.toFixed(1)}s = ${(total / elapsed).toFixed(0)} req/s, p95 ${Math.round(pct(all, 95))} ms, errors ${errors} (${((errors / total) * 100).toFixed(2)}%)`);
  const codes = [...stats.values()].reduce<Record<number, number>>((acc, s) => {
    for (const [c, n] of Object.entries(s.codes)) acc[Number(c)] = (acc[Number(c)] || 0) + n;
    return acc;
  }, {});
  console.log('Status codes:', codes);
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
