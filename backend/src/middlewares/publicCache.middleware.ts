import { Request, Response, NextFunction } from 'express';

/**
 * Tiny in-memory cache for catalog reads that look the same for every shopper (product lists,
 * filters, categories, product pages). Under load most requests are these, and serving them from
 * memory for a few seconds lets one small server handle many times more shoppers.
 *
 * - Owner/staff requests (req.owner) always go to the database, so the dashboard is never stale.
 * - Any successful change to the catalog clears the cache at once (clearPublicCache).
 * - Stock shown can be up to TTL seconds old; checkout re-checks stock and price on the server.
 */

const TTL_MS = 20_000;
const MAX_ENTRIES = 1000;
const cache = new Map<string, { at: number; status: number; body: unknown }>();

export const clearPublicCache = () => cache.clear();

export const publicCache = (req: Request, res: Response, next: NextFunction) => {
  if (req.method !== 'GET' || req.owner) return next();

  const key = req.originalUrl;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) {
    res.set('X-Cache', 'HIT');
    return res.status(hit.status).json(hit.body);
  }

  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    if (res.statusCode === 200) {
      if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!); // drop the oldest
      cache.set(key, { at: Date.now(), status: 200, body });
    }
    res.set('X-Cache', 'MISS');
    return json(body);
  };
  next();
};

/** Put on a router that changes catalog data: clears the cache after every successful write. */
export const clearPublicCacheOnWrite = (req: Request, res: Response, next: NextFunction) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.on('finish', () => {
      if (res.statusCode < 400) clearPublicCache();
    });
  }
  next();
};
