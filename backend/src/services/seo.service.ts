import axios from 'axios';
import prisma from '../config/database.js';
import { env } from '../config/env.js';

/**
 * Search engines and link-preview bots (Google, WhatsApp, Instagram/Facebook, X, Telegram...)
 * mostly read the raw HTML of a page and don't wait for our React app to load. Vercel sends
 * those bots here (see frontend/vercel.json); we return the normal app page with the right
 * title, description, share image and product data already filled in.
 *
 * Tags carry data-rh="true" so react-helmet on the client replaces them instead of adding copies.
 */

export const SITE_NAME = 'AlphaPowerZone';
const DEFAULT_DESCRIPTION =
  'Genuine gym supplements, sports nutrition, shoes and sportswear at fair prices, with a free AI fitness and diet plan. Fast delivery across India, COD available.';

/** Public storefront address used in canonical links, share tags and the sitemap. */
export const siteUrl = () =>
  (env.SITE_URL || env.FRONTEND_URL?.split(',')[0] || 'https://alpha-power-zone-apz.vercel.app').trim().replace(/\/$/, '');

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** JSON inside <script> must not be able to close the tag. */
const safeJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

/** One line, at most `max` characters, cut at a word. */
export const summarize = (text: string | null | undefined, max = 158) => {
  const flat = (text || '').replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20))}…`;
};

/** 1200x630 JPEG for share previews (WhatsApp/Facebook don't read AVIF/WebP). Non-Cloudinary URLs pass through. */
export const shareImage = (url?: string | null) => {
  if (!url) return `${siteUrl()}/og-image.jpg`;
  const abs = url.startsWith('http') ? url : `${siteUrl()}${url.startsWith('/') ? '' : '/'}${url}`;
  if (!abs.includes('res.cloudinary.com') || !abs.includes('/upload/')) return abs;
  const [head, tail] = abs.split('/upload/');
  // Drop a transformation we added at upload time (f_auto,q_auto/) and set our own.
  const rest = tail.replace(/^([a-z]{1,3}_[^/]+\/)+/, '');
  return `${head}/upload/w_1200,h_630,c_pad,b_white,f_jpg,q_auto/${rest}`;
};

export type PageMeta = {
  status: number;
  title: string;
  description: string;
  canonical: string;
  image: string;
  type: 'website' | 'product';
  noindex?: boolean;
  jsonLd?: object[];
  /** Plain HTML placed inside #root so bots that don't run JavaScript still see the main content. */
  bodyHtml?: string;
  price?: { amount: number; currency: string };
};

const organizationLd = () => ({
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: SITE_NAME,
  url: siteUrl(),
  logo: `${siteUrl()}/icons/icon-512.png`,
});

const breadcrumbLd = (items: { name: string; url: string }[]) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: it.url })),
});

const STATIC_PAGES: Record<string, { title: string; description: string }> = {
  '/about': { title: 'About Us', description: `${SITE_NAME} is an online store for genuine gym supplements, sports nutrition, footwear and sportswear, with a free AI-powered fitness and diet planner.` },
  '/contact': { title: 'Contact Us', description: 'Questions about an order, a product or your fitness plan? We are happy to help.' },
  '/terms': { title: 'Terms & Conditions', description: `The terms that apply to every purchase on the ${SITE_NAME} website.` },
  '/privacy': { title: 'Privacy Policy', description: `How ${SITE_NAME} collects, uses and protects your personal data.` },
  '/refund-policy': { title: 'Returns, Exchanges & Refunds', description: `How returns, exchanges and refunds work at ${SITE_NAME}.` },
  '/returns': { title: 'Returns, Exchanges & Refunds', description: `How returns, exchanges and refunds work at ${SITE_NAME}.` },
  '/shipping': { title: 'Shipping Policy', description: `Delivery times, charges and courier tracking for ${SITE_NAME} orders across India.` },
  '/track-order': { title: 'Track Your Order', description: `Track your ${SITE_NAME} order with your order number.` },
};

/** Pages bots should not index: carts, accounts, admin, one-off links. */
const PRIVATE = /^\/(cart|checkout|profile|wishlist|login|register|owner|admin|orders|cod-confirm|fitness|tracker|unsubscribe)(\/|$)/;

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

const productMeta = async (slug: string): Promise<PageMeta | null> => {
  const p = await prisma.product.findFirst({
    where: { slug, isActive: true },
    include: {
      brand: { select: { name: true } },
      category: { select: { name: true, slug: true } },
      variants: { where: { isActive: true }, select: { sku: true, price: true, stock: true }, orderBy: { position: 'asc' } },
    },
  });
  if (!p) return null;

  const base = siteUrl();
  const url = `${base}/product/${p.slug}`;
  const prices = p.variants.length ? p.variants.map((v) => v.price) : [p.price];
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const inStock = p.variants.length ? p.variants.some((v) => v.stock > 0) : p.stock > 0;
  const availability = inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock';
  const images = p.images.filter(Boolean).slice(0, 6).map((i) => (i.startsWith('http') ? i : `${base}${i}`));

  const offers =
    low === high
      ? { '@type': 'Offer', url, priceCurrency: 'INR', price: low.toFixed(2), availability }
      : { '@type': 'AggregateOffer', url, priceCurrency: 'INR', lowPrice: low.toFixed(2), highPrice: high.toFixed(2), offerCount: p.variants.length, availability };

  const productLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: p.name,
    description: summarize(p.description, 5000),
    image: images,
    url,
    offers,
  };
  if (p.brand) productLd.brand = { '@type': 'Brand', name: p.brand.name };
  if (p.sku || p.variants[0]?.sku) productLd.sku = p.sku || p.variants[0]?.sku;
  if (p.reviewCount > 0 && p.avgRating > 0) {
    productLd.aggregateRating = { '@type': 'AggregateRating', ratingValue: p.avgRating.toFixed(1), reviewCount: p.reviewCount };
  }

  const crumbs = [{ name: 'Home', url: `${base}/` }, { name: 'Shop', url: `${base}/shop` }];
  if (p.category) crumbs.push({ name: p.category.name, url: `${base}/shop/${p.category.slug}` });
  crumbs.push({ name: p.name, url });

  const priceText = low === high ? inr(low) : `${inr(low)} – ${inr(high)}`;
  const mrp = p.comparePrice && p.comparePrice > low ? ` (MRP ${inr(p.comparePrice)})` : '';
  const lead = `${priceText}${mrp}${inStock ? '' : ' · Out of stock'}${p.brand ? ` · ${p.brand.name}` : ''}`;

  return {
    status: 200,
    title: `${p.name} | ${SITE_NAME}`,
    description: summarize(`${lead}. ${p.description}`),
    canonical: url,
    image: shareImage(p.images[0]),
    type: 'product',
    price: { amount: low, currency: 'INR' },
    jsonLd: [productLd, breadcrumbLd(crumbs)],
    bodyHtml:
      `<nav>${crumbs.map((c) => `<a href="${escapeHtml(c.url)}">${escapeHtml(c.name)}</a>`).join(' › ')}</nav>` +
      `<h1>${escapeHtml(p.name)}</h1>` +
      (images[0] ? `<img src="${escapeHtml(images[0])}" alt="${escapeHtml(p.name)}" width="600">` : '') +
      `<p><strong>${escapeHtml(lead)}</strong></p>` +
      `<p>${escapeHtml(p.description)}</p>`,
  };
};

const categoryMeta = async (slug: string): Promise<PageMeta | null> => {
  const c = await prisma.category.findUnique({ where: { slug }, select: { id: true, name: true, slug: true, description: true } });
  if (!c) return null;
  const base = siteUrl();
  const products = await prisma.product.findMany({
    where: { isActive: true, OR: [{ categoryId: c.id }, { category: { parentId: c.id } }] },
    select: { name: true, slug: true, price: true, images: true },
    orderBy: [{ isFeatured: 'desc' }, { createdAt: 'desc' }],
    take: 40,
  });
  const url = `${base}/shop/${c.slug}`;
  return {
    status: 200,
    title: `${c.name} | ${SITE_NAME}`,
    description: summarize(c.description || `Shop ${c.name} at ${SITE_NAME}: genuine products, fair prices, fast delivery across India and COD.`),
    canonical: url,
    image: shareImage(products[0]?.images[0]),
    type: 'website',
    jsonLd: [
      breadcrumbLd([{ name: 'Home', url: `${base}/` }, { name: 'Shop', url: `${base}/shop` }, { name: c.name, url }]),
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        itemListElement: products.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${base}/product/${p.slug}`, name: p.name })),
      },
    ],
    bodyHtml:
      `<h1>${escapeHtml(c.name)}</h1>` +
      `<ul>${products.map((p) => `<li><a href="${base}/product/${escapeHtml(p.slug)}">${escapeHtml(p.name)}</a> – ${inr(p.price)}</li>`).join('')}</ul>`,
  };
};

/** Work out the title, description, share image and structured data for a storefront path. */
export const metaForPath = async (rawPath: string): Promise<PageMeta> => {
  const base = siteUrl();
  const path = `/${(rawPath || '/').split(/[?#]/)[0].replace(/^\/+|\/+$/g, '')}`;

  const fallback = (over: Partial<PageMeta> = {}): PageMeta => ({
    status: 200,
    title: `${SITE_NAME} | Supplements, Shoes & Sportswear`,
    description: DEFAULT_DESCRIPTION,
    canonical: `${base}${path === '/home' ? '/' : path}`,
    image: `${base}/og-image.jpg`,
    type: 'website',
    ...over,
  });

  if (PRIVATE.test(path)) return fallback({ noindex: true });

  if (path === '/' || path === '/home') {
    const featured = await prisma.product.findMany({
      where: { isActive: true },
      select: { name: true, slug: true, price: true },
      orderBy: [{ isFeatured: 'desc' }, { createdAt: 'desc' }],
      take: 24,
    });
    return fallback({
      canonical: `${base}/`,
      jsonLd: [
        organizationLd(),
        { '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_NAME, url: `${base}/`, potentialAction: { '@type': 'SearchAction', target: `${base}/shop?search={search_term_string}`, 'query-input': 'required name=search_term_string' } },
      ],
      bodyHtml:
        `<h1>${SITE_NAME}</h1><p>${escapeHtml(DEFAULT_DESCRIPTION)}</p>` +
        `<ul>${featured.map((p) => `<li><a href="${base}/product/${escapeHtml(p.slug)}">${escapeHtml(p.name)}</a> – ${inr(p.price)}</li>`).join('')}</ul>`,
    });
  }

  if (path === '/shop') {
    const categories = await prisma.category.findMany({ select: { name: true, slug: true }, orderBy: { name: 'asc' } });
    return fallback({
      title: `Shop All | ${SITE_NAME}`,
      description: `Browse genuine supplements, shoes and sportswear at ${SITE_NAME}. Filter by brand, size and price. Fast delivery across India, COD available.`,
      bodyHtml: `<h1>Shop</h1><ul>${categories.map((c) => `<li><a href="${base}/shop/${escapeHtml(c.slug)}">${escapeHtml(c.name)}</a></li>`).join('')}</ul>`,
    });
  }

  let m = path.match(/^\/product\/([^/]+)$/);
  if (m) {
    const meta = await productMeta(decodeURIComponent(m[1]));
    return meta || fallback({ status: 404, title: `Product not found | ${SITE_NAME}`, noindex: true });
  }

  m = path.match(/^\/shop\/([^/]+)$/);
  if (m) {
    const meta = await categoryMeta(decodeURIComponent(m[1]));
    return meta || fallback({ status: 404, title: `Page not found | ${SITE_NAME}`, noindex: true });
  }

  const page = STATIC_PAGES[path];
  if (page) return fallback({ title: `${page.title} | ${SITE_NAME}`, description: page.description, bodyHtml: `<h1>${escapeHtml(page.title)}</h1><p>${escapeHtml(page.description)}</p>` });

  return fallback({ status: 404, title: `Page not found | ${SITE_NAME}`, noindex: true });
};

/** All tags we put in <head>. */
export const headTags = (m: PageMeta) => {
  const a = (s: string) => escapeHtml(s);
  const tags = [
    `<title>${a(m.title)}</title>`,
    `<meta data-rh="true" name="description" content="${a(m.description)}">`,
    m.noindex ? `<meta data-rh="true" name="robots" content="noindex">` : '',
    `<link data-rh="true" rel="canonical" href="${a(m.canonical)}">`,
    `<meta data-rh="true" property="og:site_name" content="${SITE_NAME}">`,
    `<meta data-rh="true" property="og:type" content="${m.type === 'product' ? 'product' : 'website'}">`,
    `<meta data-rh="true" property="og:url" content="${a(m.canonical)}">`,
    `<meta data-rh="true" property="og:title" content="${a(m.title)}">`,
    `<meta data-rh="true" property="og:description" content="${a(m.description)}">`,
    `<meta data-rh="true" property="og:image" content="${a(m.image)}">`,
    `<meta data-rh="true" property="og:locale" content="en_IN">`,
    m.price ? `<meta data-rh="true" property="product:price:amount" content="${m.price.amount.toFixed(2)}">` : '',
    m.price ? `<meta data-rh="true" property="product:price:currency" content="${m.price.currency}">` : '',
    `<meta data-rh="true" name="twitter:card" content="summary_large_image">`,
    `<meta data-rh="true" name="twitter:title" content="${a(m.title)}">`,
    `<meta data-rh="true" name="twitter:description" content="${a(m.description)}">`,
    `<meta data-rh="true" name="twitter:image" content="${a(m.image)}">`,
    ...(m.jsonLd || []).map((j) => `<script data-rh="true" type="application/ld+json">${safeJson(j)}</script>`),
  ];
  return tags.filter(Boolean).join('\n    ');
};

/* ------------------------------ app shell ------------------------------ */

const MINIMAL_SHELL = `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${SITE_NAME}</title></head><body><div id="root"></div></body></html>`;
let shell: { html: string; at: number } | null = null;
let lastFailure = 0;
const SHELL_TTL_MS = 10 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 60 * 1000;

/** The built index.html from the storefront, so bots get the same scripts as people. Cached for 10 minutes. */
const appShell = async () => {
  if (shell && Date.now() - shell.at < SHELL_TTL_MS) return shell.html;
  // If the storefront was unreachable a moment ago, don't make every bot wait for another timeout.
  if (Date.now() - lastFailure < RETRY_AFTER_FAILURE_MS) return shell?.html || MINIMAL_SHELL;
  try {
    const { data } = await axios.get<string>(`${siteUrl()}/index.html`, { timeout: 4000, responseType: 'text', headers: { 'User-Agent': 'APZ-SEO-Renderer' } });
    if (typeof data === 'string' && data.includes('id="root"')) {
      shell = { html: data, at: Date.now() };
      return data;
    }
    lastFailure = Date.now();
  } catch (err: any) {
    lastFailure = Date.now();
    console.warn('[SEO] Could not load the storefront index.html:', err?.message || err?.code || String(err));
  }
  return shell?.html || MINIMAL_SHELL;
};

/** Full HTML for a bot: the app page with our tags in <head> and the main content inside #root. */
export const renderForBot = async (path: string) => {
  const meta = await metaForPath(path);
  let html = await appShell();
  // Remove the shell's own title and helmet-managed defaults; ours replace them.
  html = html.replace(/<title>[\s\S]*?<\/title>/i, '').replace(/<meta[^>]*data-rh="true"[^>]*>\s*/gi, '');
  html = html.replace(/<\/head>/i, `    ${headTags(meta)}\n  </head>`);
  if (meta.bodyHtml) html = html.replace(/<div id="root"><\/div>/i, `<div id="root"><main>${meta.bodyHtml}</main></div>`);
  return { status: meta.status, html };
};

/* -------------------------------- sitemap -------------------------------- */

const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const buildSitemap = async () => {
  const base = siteUrl();
  const [products, categories] = await Promise.all([
    prisma.product.findMany({ where: { isActive: true }, select: { slug: true, name: true, images: true, updatedAt: true }, orderBy: { updatedAt: 'desc' } }),
    prisma.category.findMany({ select: { slug: true } }),
  ]);
  const day = (d: Date) => d.toISOString().split('T')[0];
  const urls: string[] = [];
  const add = (loc: string, extra = '') => urls.push(`  <url>\n    <loc>${xmlEscape(loc)}</loc>${extra}\n  </url>`);

  add(`${base}/`);
  add(`${base}/shop`);
  ['/about', '/contact', '/shipping', '/returns', '/terms', '/privacy', '/track-order'].forEach((p) => add(`${base}${p}`));
  categories.forEach((c) => add(`${base}/shop/${c.slug}`));
  products.forEach((p) => {
    const img = p.images[0] ? `\n    <image:image><image:loc>${xmlEscape(p.images[0].startsWith('http') ? p.images[0] : `${base}${p.images[0]}`)}</image:loc></image:image>` : '';
    add(`${base}/product/${p.slug}`, `\n    <lastmod>${day(p.updatedAt)}</lastmod>${img}`);
  });

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.join('\n')}\n</urlset>\n`;
};
