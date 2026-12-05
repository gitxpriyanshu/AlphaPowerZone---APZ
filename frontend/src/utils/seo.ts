import type { Product } from '@typeDefs/product';
import { SITE_URL, SITE_NAME, summarize } from '@components/layout/SEO';
import { activeVariants } from './variants';

/** Google product data (price, stock, brand, rating) — same shape the server sends to bots. */
export const productJsonLd = (p: Product) => {
  const url = `${SITE_URL}/product/${p.slug}`;
  const variants = activeVariants(p);
  const prices = variants.length ? variants.map((v) => v.price) : [p.price];
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const inStock = variants.length ? variants.some((v) => v.stock > 0) : p.stock > 0;
  const availability = inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock';
  const images = (p.images || []).filter(Boolean).slice(0, 6).map((i) => (i.startsWith('http') ? i : `${SITE_URL}${i}`));

  const ld: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: p.name,
    description: summarize(p.description, 5000),
    image: images,
    url,
    offers:
      low === high
        ? { '@type': 'Offer', url, priceCurrency: 'INR', price: low.toFixed(2), availability }
        : { '@type': 'AggregateOffer', url, priceCurrency: 'INR', lowPrice: low.toFixed(2), highPrice: high.toFixed(2), offerCount: variants.length, availability },
  };
  if (p.brand) ld.brand = { '@type': 'Brand', name: p.brand.name };
  const sku = variants[0]?.sku;
  if (sku) ld.sku = sku;
  if (p.reviewCount > 0 && p.avgRating > 0) ld.aggregateRating = { '@type': 'AggregateRating', ratingValue: p.avgRating.toFixed(1), reviewCount: p.reviewCount };

  const crumbs = [{ name: 'Home', url: `${SITE_URL}/` }, { name: 'Shop', url: `${SITE_URL}/shop` }];
  if (p.category) crumbs.push({ name: p.category.name, url: `${SITE_URL}/shop/${p.category.slug}` });
  crumbs.push({ name: p.name, url });

  return [ld, breadcrumbJsonLd(crumbs)];
};

export const breadcrumbJsonLd = (items: { name: string; url: string }[]) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: it.url })),
});

export const homeJsonLd = () => [
  { '@context': 'https://schema.org', '@type': 'Organization', name: SITE_NAME, url: SITE_URL, logo: `${SITE_URL}/icons/icon-512.png` },
  {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_NAME,
    url: `${SITE_URL}/`,
    potentialAction: { '@type': 'SearchAction', target: `${SITE_URL}/shop?search={search_term_string}`, 'query-input': 'required name=search_term_string' },
  },
];

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** "₹1,999 (MRP ₹2,499) · Brand. Description…" — used as the product's meta description. */
export const productDescription = (p: Product) => {
  const variants = activeVariants(p);
  const prices = variants.length ? variants.map((v) => v.price) : [p.price];
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const inStock = variants.length ? variants.some((v) => v.stock > 0) : p.stock > 0;
  const priceText = low === high ? inr(low) : `${inr(low)} – ${inr(high)}`;
  const mrp = p.comparePrice && p.comparePrice > low ? ` (MRP ${inr(p.comparePrice)})` : '';
  return `${priceText}${mrp}${inStock ? '' : ' · Out of stock'}${p.brand ? ` · ${p.brand.name}` : ''}. ${p.description}`;
};
