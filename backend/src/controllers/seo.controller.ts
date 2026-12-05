import { Request, Response } from 'express';
import { asyncHandler } from '../utils/asyncHandler.js';
import { buildSitemap, renderForBot } from '../services/seo.service.js';

/**
 * GET /seo/render?path=/product/some-slug
 * Vercel forwards search-engine and link-preview bots here (by user agent). Returns the app page
 * with the right title, description, share image and product data already in the HTML.
 */
export const renderPage = asyncHandler(async (req: Request, res: Response) => {
  const path = String(req.query.path || '/').slice(0, 300);
  const { status, html } = await renderForBot(path);
  res
    .status(status)
    .set('Content-Type', 'text/html; charset=utf-8')
    // Short cache so price/stock changes show up in previews within minutes. Not cached by the
    // CDN for everyone: only bots get this HTML.
    .set('Cache-Control', 'public, max-age=300')
    .set('Vary', 'User-Agent')
    // This HTML is shown on the storefront's domain, so it must not inherit the API's strict CSP.
    .removeHeader('Content-Security-Policy');
  res.send(html);
});

/** GET /sitemap.xml (also proxied at the storefront's /sitemap.xml). */
export const sitemap = asyncHandler(async (_req: Request, res: Response) => {
  res.set('Content-Type', 'application/xml; charset=utf-8').set('Cache-Control', 'public, max-age=3600');
  res.send(await buildSitemap());
});
