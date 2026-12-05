import React from 'react';
import { Helmet } from 'react-helmet-async';
import { shareImageUrl } from '@utils/image';

/**
 * Page title, description, canonical link, share preview tags and structured data.
 * Search/preview bots get the same tags from the server (backend seo.service), so keep both in step.
 */

export const SITE_NAME = 'AlphaPowerZone';
export const SITE_URL = ((import.meta.env.VITE_SITE_URL as string | undefined) || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/$/, '');
export const DEFAULT_DESCRIPTION =
  'Genuine gym supplements, sports nutrition, shoes and sportswear at fair prices, with a free AI fitness and diet plan. Fast delivery across India, COD available.';

/** One line, at most `max` characters, cut at a word. */
export const summarize = (text: string | null | undefined, max = 158) => {
  const flat = (text || '').replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20))}…`;
};

interface SEOProps {
  /** Page title without the site name (added automatically). */
  title?: string;
  description?: string;
  /** Path for the canonical link, e.g. /product/abc. Defaults to the current path. */
  path?: string;
  image?: string | null;
  type?: 'website' | 'product';
  noindex?: boolean;
  jsonLd?: object | object[];
  price?: number;
}

const SEO: React.FC<SEOProps> = ({ title, description = DEFAULT_DESCRIPTION, path, image, type = 'website', noindex, jsonLd, price }) => {
  const fullTitle = title ? `${title} | ${SITE_NAME}` : `${SITE_NAME} | Supplements, Shoes & Sportswear`;
  const currentPath = path ?? (typeof window !== 'undefined' ? window.location.pathname : '/');
  const url = `${SITE_URL}${currentPath === '/home' ? '/' : currentPath}`;
  const img = shareImageUrl(image, SITE_URL);
  const ld = jsonLd ? (Array.isArray(jsonLd) ? jsonLd : [jsonLd]) : [];
  const desc = summarize(description);

  return (
    <Helmet>
      <title>{fullTitle}</title>
      <meta name="description" content={desc} />
      {noindex && <meta name="robots" content="noindex" />}
      {!noindex && <link rel="canonical" href={url} />}
      <meta property="og:site_name" content={SITE_NAME} />
      <meta property="og:type" content={type} />
      <meta property="og:url" content={url} />
      <meta property="og:title" content={fullTitle} />
      <meta property="og:description" content={desc} />
      <meta property="og:image" content={img} />
      <meta property="og:locale" content="en_IN" />
      {price != null && <meta property="product:price:amount" content={price.toFixed(2)} />}
      {price != null && <meta property="product:price:currency" content="INR" />}
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={fullTitle} />
      <meta name="twitter:description" content={desc} />
      <meta name="twitter:image" content={img} />
      {ld.map((j, i) => (
        <script key={i} type="application/ld+json">{JSON.stringify(j)}</script>
      ))}
    </Helmet>
  );
};

export default SEO;
