#!/usr/bin/env node
/**
 * Live-site smoke test: after every deploy, check the shop and API are healthy from the outside.
 *
 *   node scripts/smoke-test.mjs https://alpha-power-zone-apz.vercel.app
 *   node scripts/smoke-test.mjs https://your-site --api https://your-backend.onrender.com/api/v1
 *
 * Read-only and light: about 30 GET requests, one at a time. It never logs in, never places an
 * order and never changes data, so it is safe to run against production.
 * The API address is read from the site's own JavaScript (what customers' browsers really call),
 * unless --api is given.
 *
 * Exit code 1 if any check FAILs (WARNs don't fail the run). Needs Node 18+.
 */

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i > -1 ? args[i + 1] : undefined;
};
const SITE = (args.find((a) => /^https?:\/\//.test(a) && a !== flag('api')) || process.env.SITE_URL || '').replace(/\/$/, '');
if (!SITE) {
  console.error('Usage: node scripts/smoke-test.mjs https://your-site [--api https://backend/api/v1]');
  process.exit(2);
}
const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(SITE);

const BOT_UA = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const BROWSER_UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36 apz-smoke-test';

const results = { PASS: 0, WARN: 0, FAIL: 0 };
const color = { PASS: '\x1b[32m', WARN: '\x1b[33m', FAIL: '\x1b[31m', SKIP: '\x1b[90m' };
const report = (level, name, detail = '') => {
  if (level in results) results[level]++;
  const tty = process.stdout.isTTY;
  console.log(`${tty ? color[level] : ''}${level.padEnd(4)}${tty ? '\x1b[0m' : ''}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const get = async (url, { ua = BROWSER_UA, headers = {}, timeoutMs = 60_000, redirect = 'follow' } = {}) => {
  const started = Date.now();
  try {
    const res = await fetch(url, { headers: { 'user-agent': ua, ...headers }, redirect, signal: AbortSignal.timeout(timeoutMs) });
    const body = await res.text();
    let json = null;
    try {
      json = JSON.parse(body);
    } catch {
      /* not JSON */
    }
    return { status: res.status, headers: res.headers, body, json, ms: Date.now() - started };
  } catch (e) {
    return { status: 0, headers: new Headers(), body: '', json: null, ms: Date.now() - started, error: e.name === 'TimeoutError' ? 'timed out' : e.message };
  }
};

/** Run a check; an exception inside counts as a FAIL with its message. */
const check = async (name, fn) => {
  try {
    const out = await fn();
    if (out) report(out[0], name, out[1]);
  } catch (e) {
    report('FAIL', name, e.message);
  }
};
const status = (r) => (r.status ? `HTTP ${r.status}` : `no answer (${r.error})`);

console.log(`\nSmoke test: ${SITE}\n`);

/* ------------------------------- the shop ------------------------------- */
let home;
let mainJs = '';
await check('Home page loads', async () => {
  home = await get(`${SITE}/`);
  if (home.status !== 200) return ['FAIL', status(home)];
  if (!home.body.includes('id="root"')) return ['FAIL', 'page has no app root: wrong deploy?'];
  return [home.ms > 5000 ? 'WARN' : 'PASS', `${home.ms} ms${home.ms > 5000 ? ' (slow)' : ''}`];
});

await check('Main app file loads and is cached long-term', async () => {
  const src = home?.body.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/)?.[1];
  if (!src) return ['FAIL', 'no app script found in the home page'];
  const r = await get(new URL(src, SITE).href);
  if (r.status !== 200) return ['FAIL', `${src}: ${status(r)}`];
  mainJs = r.body;
  const cc = r.headers.get('cache-control') || '';
  return [cc.includes('immutable') || isLocal ? 'PASS' : 'WARN', cc ? `cache-control: ${cc}` : 'no cache-control header'];
});

await check('Deep links work (/shop opens the app, not a 404)', async () => {
  const r = await get(`${SITE}/shop`);
  return r.status === 200 && r.body.includes('id="root"') ? ['PASS'] : ['FAIL', status(r)];
});

if (!isLocal && SITE.startsWith('https://')) {
  await check('http:// redirects to https://', async () => {
    const r = await get(SITE.replace('https://', 'http://') + '/', { redirect: 'manual' });
    const loc = r.headers.get('location') || '';
    return r.status >= 300 && r.status < 400 && loc.startsWith('https://') ? ['PASS'] : ['WARN', `${status(r)} ${loc}`];
  });
}

await check('Security headers', async () => {
  const h = home?.headers ?? new Headers();
  const missing = ['x-content-type-options', 'x-frame-options', 'referrer-policy'].filter((k) => !h.get(k));
  if (!isLocal && !h.get('strict-transport-security')) missing.push('strict-transport-security');
  return missing.length ? ['WARN', `missing: ${missing.join(', ')}`] : ['PASS'];
});

await check('robots.txt points Google at the right sitemap', async () => {
  const r = await get(`${SITE}/robots.txt`);
  if (r.status !== 200) return ['FAIL', status(r)];
  const line = r.body.match(/^Sitemap:\s*(\S+)/im)?.[1];
  if (!line) return ['WARN', 'no Sitemap: line'];
  return line === `${SITE}/sitemap.xml` ? ['PASS'] : ['WARN', `Sitemap line is ${line} (update robots.txt if you moved domain)`];
});

let productSlug;
await check('Sitemap lists products on this domain', async () => {
  const r = await get(`${SITE}/sitemap.xml`);
  if (r.status !== 200) return ['FAIL', status(r)];
  if (!r.body.includes('<urlset')) return ['FAIL', 'not a sitemap (the /sitemap.xml rewrite to the backend is missing)'];
  const urls = [...r.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const products = urls.filter((u) => u.includes('/product/'));
  productSlug = products[0]?.split('/product/')[1];
  if (!products.length) return ['WARN', `${urls.length} URLs but no products yet`];
  const foreign = urls.filter((u) => !u.startsWith(SITE));
  if (foreign.length) return ['WARN', `${foreign.length} URLs use another domain, e.g. ${foreign[0]} (set SITE_URL on Render)`];
  return ['PASS', `${urls.length} URLs, ${products.length} products`];
});

await check('Installable app files (manifest, service worker, offline page)', async () => {
  const [m, sw, off] = await Promise.all([get(`${SITE}/manifest.webmanifest`), get(`${SITE}/sw.js`), get(`${SITE}/offline.html`)]);
  const bad = [];
  if (m.status !== 200 || !m.json?.icons?.length) bad.push(`manifest ${status(m)}`);
  if (sw.status !== 200) bad.push(`sw.js ${status(sw)}`);
  else if (!isLocal && !/no-cache|max-age=0/.test(sw.headers.get('cache-control') || '')) bad.push('sw.js is cached (updates will be slow)');
  if (off.status !== 200) bad.push(`offline.html ${status(off)}`);
  return bad.length ? ['FAIL', bad.join('; ')] : ['PASS'];
});

await check('Share image (og-image.jpg)', async () => {
  const r = await get(`${SITE}/og-image.jpg`);
  return r.status === 200 && (r.headers.get('content-type') || '').startsWith('image/') ? ['PASS'] : ['WARN', status(r)];
});

/* ---------------------------- business details --------------------------- */
await check('Business details filled in (legal pages, footer, Razorpay KYC)', async () => {
  if (!mainJs) return ['WARN', 'could not read the app file'];
  const fields = { address: 'address', gstin: 'GSTIN', fssai: 'FSSAI number', supportEmail: 'support email', supportPhone: 'support phone' };
  const empty = Object.entries(fields).filter(([k]) => new RegExp(`\\b${k}:""`).test(mainJs)).map(([, v]) => v);
  if (/grievanceOfficer:\{name:""/.test(mainJs)) empty.push('grievance officer');
  if (!empty.length && !/brandName:/.test(mainJs)) return ['WARN', 'could not find the business details in the app file'];
  return empty.length ? ['WARN', `still empty in frontend/src/constants/business.ts: ${empty.join(', ')}`] : ['PASS'];
});

/* ---------------------------------- API ---------------------------------- */
const fromBundle = mainJs.match(/https?:\/\/[^"'`\s]+?\/api\/v1/)?.[0];
const API = (flag('api') || fromBundle || `${SITE}/api/v1`).replace(/\/$/, '');
const API_ROOT = API.replace(/\/v1$/, '');
console.log(`\nAPI: ${API}${fromBundle && !flag('api') ? ' (from the app file)' : ''}\n`);
if (/localhost|127\.0\.0\.1/.test(API) && !isLocal) report('FAIL', 'The live app calls a localhost API', 'set VITE_API_URL on Vercel and redeploy');

await check('API health (database reachable)', async () => {
  const r = await get(`${API_ROOT}/health`, { timeoutMs: 90_000 });
  if (r.status !== 200) return ['FAIL', `${status(r)}${r.json?.dbStatus ? `, database ${r.json.dbStatus}` : ''}`];
  const info = `db ${r.json?.dbStatus}, ${r.json?.dbMs ?? '?'} ms query, redis ${r.json?.redis ?? '?'}, version ${r.json?.version ?? '?'}, ${r.ms} ms`;
  if (r.ms > 10_000) return ['WARN', `${info} — slow first answer: the server was probably asleep (free plan)`];
  return [r.json?.status === 'DEGRADED' ? 'WARN' : 'PASS', info];
});

await check('Render health check endpoint', async () => {
  const r = await get(`${API_ROOT}/health/live`);
  return r.status === 200 ? ['PASS'] : ['WARN', `${status(r)} (older backend deployed?)`];
});

let products = [];
await check('Product list', async () => {
  const r = await get(`${API}/products?limit=8`);
  if (r.status !== 200) return ['FAIL', status(r)];
  products = r.json?.data?.products ?? [];
  productSlug ||= products[0]?.slug;
  if (r.body.includes('wholesalePrice')) return ['FAIL', 'buying prices are visible to customers!'];
  if (!products.length) return ['WARN', 'no products are live yet'];
  return ['PASS', `${r.json.data.total ?? products.length} products, ${r.ms} ms`];
});

await check('Categories and filters', async () => {
  const [c, f] = await Promise.all([get(`${API}/products/categories`), get(`${API}/products/facets`)]);
  return c.status === 200 && f.status === 200 ? ['PASS', `${c.json?.data?.length ?? 0} categories`] : ['FAIL', `categories ${status(c)}, filters ${status(f)}`];
});

await check('Product page data', async () => {
  if (!productSlug) return ['SKIP', 'no product to open'];
  const r = await get(`${API}/products/${encodeURIComponent(productSlug)}`);
  if (r.status !== 200) return ['FAIL', `${productSlug}: ${status(r)}`];
  if (r.body.includes('wholesalePrice')) return ['FAIL', 'buying price visible on the product page!'];
  const p = r.json.data;
  const notes = [];
  if (!p.images?.length) notes.push('no photo');
  if (!p.variants?.some((v) => v.stock > 0) && !(p.stock > 0)) notes.push('out of stock');
  return [notes.length ? 'WARN' : 'PASS', `${p.name}${notes.length ? ` (${notes.join(', ')})` : ''}`];
});

await check('Product photos load', async () => {
  const urls = products.flatMap((p) => p.images?.slice(0, 1) ?? []).slice(0, 3);
  if (!urls.length) return ['SKIP', 'no photos to check'];
  const rs = await Promise.all(urls.map((u) => get(u, { timeoutMs: 20_000 })));
  const bad = rs.map((r, i) => [r, urls[i]]).filter(([r]) => r.status !== 200);
  return bad.length ? ['WARN', `${bad.length}/${urls.length} broken, e.g. ${bad[0][1]}`] : ['PASS', `${urls.length} checked`];
});

await check('Private data needs a login', async () => {
  const paths = ['/orders/my-orders', '/cart', '/addresses', '/auth/me', '/analytics/overview', '/owners/staff'];
  const rs = await Promise.all(paths.map((p) => get(`${API}${p}`)));
  const open = paths.filter((_, i) => rs[i].status >= 200 && rs[i].status < 300);
  const odd = paths.filter((_, i) => ![401, 403].includes(rs[i].status) && !(rs[i].status >= 200 && rs[i].status < 300));
  if (open.length) return ['FAIL', `answered without login: ${open.join(', ')}`];
  if (odd.length) return ['WARN', `unexpected answer (older backend?): ${odd.map((p) => `${p} ${status(rs[paths.indexOf(p)])}`).join(', ')}`];
  return ['PASS', `${paths.length} endpoints locked`];
});

await check('CORS: the shop may call the API, other sites may not', async () => {
  const ours = await get(`${API}/products/categories`, { headers: { origin: SITE } });
  const evil = await get(`${API}/products/categories`, { headers: { origin: 'https://evil.example' } });
  const allowOurs = ours.headers.get('access-control-allow-origin');
  const allowEvil = evil.headers.get('access-control-allow-origin');
  if (allowEvil === 'https://evil.example' || allowEvil === '*') return ['FAIL', 'any website can call the API with customer logins'];
  const sameOrigin = new URL(API).origin === SITE;
  if (!sameOrigin && allowOurs !== SITE) return ['FAIL', `the shop (${SITE}) is not allowed: add it to CORS_ORIGIN / FRONTEND_URL on Render`];
  return ['PASS'];
});

/* ------------------------- Google & share previews ------------------------ */
await check('Google sees product name, photo and price', async () => {
  if (!productSlug) return ['SKIP', 'no product'];
  const r = await get(`${SITE}/product/${productSlug}`, { ua: BOT_UA });
  if (r.status !== 200) return ['FAIL', status(r)];
  const missing = [];
  if (!/<title>[^<]{3,}<\/title>/.test(r.body)) missing.push('title');
  if (!/property="og:image"/.test(r.body)) missing.push('share image');
  if (!/application\/ld\+json[^>]*>[^<]*"@type":\s*"Product"/.test(r.body)) missing.push('product data (JSON-LD)');
  return missing.length ? ['FAIL', `missing ${missing.join(', ')} (bot rewrite or SITE_URL not set?)`] : ['PASS'];
});

await check('Deleted/unknown products tell Google 404', async () => {
  const r = await get(`${SITE}/product/smoke-test-no-such-product-${Date.now()}`, { ua: BOT_UA });
  return r.status === 404 ? ['PASS'] : ['WARN', `${status(r)} (Google may index empty pages)`];
});

await check('WhatsApp link preview for the home page', async () => {
  const r = await get(`${SITE}/`, { ua: 'WhatsApp/2.23.20.0' });
  return r.status === 200 && /property="og:title"/.test(r.body) && /property="og:image"/.test(r.body) ? ['PASS'] : ['WARN', `${status(r)}, no og:title/og:image`];
});

await check('Policy pages exist (needed for Razorpay KYC)', async () => {
  const pages = ['/privacy', '/terms', '/refund-policy', '/shipping', '/returns', '/contact'];
  const rs = await Promise.all(pages.map((p) => get(`${SITE}${p}`, { ua: BOT_UA })));
  const bad = pages.filter((_, i) => rs[i].status !== 200);
  return bad.length ? ['FAIL', `not reachable: ${bad.join(', ')}`] : ['PASS', pages.join(' ')];
});

/* --------------------------------- summary -------------------------------- */
console.log(`\n${results.PASS} passed, ${results.WARN} warnings, ${results.FAIL} failed`);
if (results.FAIL) console.log('Fix the FAIL items before sending customers to the site.');
process.exit(results.FAIL ? 1 : 0);
