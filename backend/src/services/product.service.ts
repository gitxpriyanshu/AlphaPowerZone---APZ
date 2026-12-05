import prisma from '../config/database.js';
import { Prisma } from '@prisma/client';
import { Audience } from '@prisma/client';
import { stripProductCost } from '../utils/sanitize.js';
import { OPTION_FIELDS } from './variant.service.js';

/** Words of a search, e.g. "Whey  protein 1kg" → ["whey", "protein", "1kg"]. */
const searchWords = (q: string) =>
  q.toLowerCase().replace(/[^\p{L}\p{N}\s.-]/gu, ' ').split(/\s+/).filter((w) => w.length > 0).slice(0, 6);

/** Every word must appear somewhere: name, brand, category, tags or description. */
const searchWhere = (words: string[]): Prisma.ProductWhereInput[] =>
  words.map((w) => ({
    OR: [
      { name: { contains: w, mode: 'insensitive' } },
      { brand: { name: { contains: w, mode: 'insensitive' } } },
      { category: { name: { contains: w, mode: 'insensitive' } } },
      { tags: { has: w } },
      { description: { contains: w, mode: 'insensitive' } },
    ],
  }));

/** Edit distance, giving up early once it is above `max`. */
const distance = (a: string, b: string, max: number) => {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
};

/** Words used in the catalog (names, brands, categories, tags), refreshed every 10 minutes. */
let vocab: { words: string[]; at: number } | null = null;
const catalogWords = async () => {
  if (vocab && Date.now() - vocab.at < 10 * 60_000) return vocab.words;
  const rows = await prisma.product.findMany({
    where: { isActive: true },
    select: { name: true, tags: true, brand: { select: { name: true } }, category: { select: { name: true } } },
    take: 20_000,
  });
  const set = new Set<string>();
  for (const r of rows) {
    for (const text of [r.name, r.brand?.name, r.category?.name, ...r.tags]) {
      for (const w of searchWords(text || '')) if (w.length >= 3 && !/^\d/.test(w)) set.add(w);
    }
  }
  vocab = { words: [...set], at: Date.now() };
  return vocab.words;
};

/**
 * "protien powder" → "protein powder": each unknown word is swapped for the closest catalog word
 * (1 typo allowed in short words, 2 in longer ones). Null if nothing changes.
 */
const correctSearch = async (words: string[]) => {
  const known = await catalogWords();
  const knownSet = new Set(known);
  let changed = false;
  const fixed = words.map((w) => {
    if (w.length < 3 || knownSet.has(w) || known.some((k) => k.startsWith(w))) return w;
    const max = w.length <= 4 ? 1 : 2;
    let best: string | null = null;
    let bestD = max + 1;
    for (const k of known) {
      const d = distance(w, k, max);
      if (d < bestD) [best, bestD] = [k, d];
    }
    if (best) changed = true;
    return best || w;
  });
  return changed ? fixed : null;
};

const csv = (v?: string) => (v ? String(v).split(',').map((s) => s.trim()).filter(Boolean).slice(0, 30) : []);

interface ProductQuery {
  search?: string;
  category?: string;
  brand?: string;
  audience?: string;
  size?: string;
  color?: string;
  flavor?: string;
  weight?: string;
  minPrice?: string;
  maxPrice?: string;
  minRating?: string;
  inStock?: string;
  isFeatured?: string;
  sort?: string;
  page?: string;
  limit?: string;
  admin?: string;
}

export const productService = {
  /**
   * Advanced product search and filtering
   */
  getProducts: async (query: ProductQuery, isOwner = false, seesCosts = isOwner) => {
    const {
      search,
      category,
      brand,
      audience,
      minPrice,
      maxPrice,
      minRating,
      inStock,
      isFeatured,
      sort,
      page = '1',
      limit = '12',
      admin = 'false'
    } = query;

    // Cap page size so one request can't pull the whole catalog.
    const maxLimit = isOwner ? 500 : 100;
    const pageNum = Math.max(1, parseInt(page) || 1);
    const take = Math.min(maxLimit, Math.max(1, parseInt(limit) || 12));
    const skip = (pageNum - 1) * take;

    // Build where clause (inactive products are visible to the owner only)
    const where: Prisma.ProductWhereInput = {
      isActive: isOwner && admin === 'true' ? undefined : true,
    };

    const words = searchWords(String(search || ''));
    const AND: Prisma.ProductWhereInput[] = [];

    // A parent category also matches products filed under its sub-categories.
    const categorySlugs = csv(category);
    if (categorySlugs.length) {
      AND.push({
        OR: [
          { category: { slug: { in: categorySlugs } } },
          { category: { parent: { slug: { in: categorySlugs } } } },
        ],
      });
    }

    const brandSlugs = csv(brand);
    if (brandSlugs.length) AND.push({ brand: { slug: { in: brandSlugs } } });

    const audiences = csv(audience)
      .map((a) => a.toUpperCase())
      .filter((a): a is Audience => (Object.values(Audience) as string[]).includes(a));
    if (audiences.length) {
      // Unisex items show up under Men and Women too.
      const withUnisex = audiences.some((a) => a === 'MEN' || a === 'WOMEN') ? [...audiences, Audience.UNISEX] : audiences;
      AND.push({ audience: { in: withUnisex } });
    }

    // Option filters match products that have an active, in-stock variant with that option.
    for (const field of OPTION_FIELDS) {
      const values = csv((query as any)[field]);
      if (values.length) {
        AND.push({
          variants: {
            some: {
              isActive: true,
              stock: { gt: 0 },
              OR: values.map((v) => ({ [field]: { equals: v, mode: 'insensitive' as const } })),
            },
          },
        });
      }
    }

    if (AND.length || words.length) where.AND = [...AND, ...searchWhere(words)];

    if (minPrice || maxPrice) {
      where.price = {
        gte: minPrice ? parseFloat(minPrice) : undefined,
        lte: maxPrice ? parseFloat(maxPrice) : undefined,
      };
    }

    if (minRating) {
      where.avgRating = { gte: parseFloat(minRating) };
    }

    if (inStock === 'true') {
      where.stock = { gt: 0 };
    }

    if (isFeatured === 'true') {
      where.isFeatured = true;
    }

    // Build orderBy
    let orderBy: Prisma.ProductOrderByWithRelationInput = { createdAt: 'desc' };
    if (sort) {
      switch (sort) {
        case 'price_asc': orderBy = { price: 'asc' }; break;
        case 'price_desc': orderBy = { price: 'desc' }; break;
        case 'newest': orderBy = { createdAt: 'desc' }; break;
        case 'rating': orderBy = { avgRating: 'desc' }; break;
        case 'popular': orderBy = { reviewCount: 'desc' }; break;
        case 'bestselling': orderBy = { orderItems: { _count: 'desc' } }; break;
      }
    }
    // Stable order across pages when many products tie.
    const orderByList: Prisma.ProductOrderByWithRelationInput[] = [orderBy, { createdAt: 'desc' }, { id: 'asc' }];

    const run = (w: Prisma.ProductWhereInput) =>
      Promise.all([
        prisma.product.findMany({
          where: w,
          include: {
            category: true,
            brand: { select: { id: true, name: true, slug: true, logo: true } },
            variants: { where: isOwner ? {} : { isActive: true }, orderBy: { position: 'asc' } },
          },
          orderBy: orderByList,
          skip,
          take,
        }),
        prisma.product.count({ where: w }),
      ]);

    let [products, total] = await run(where);

    // Nothing found? Try again with spelling fixed ("protien" → "protein"), like big stores do.
    let correctedSearch: string | undefined;
    if (!total && words.length && pageNum === 1) {
      const fixed = await correctSearch(words).catch(() => null);
      if (fixed) {
        const retry = { ...where, AND: [...AND, ...searchWhere(fixed)] };
        [products, total] = await run(retry);
        if (total) correctedSearch = fixed.join(' ');
      }
    }

    const totalPages = Math.ceil(total / take);

    return {
      products: seesCosts ? products : products.map((p) => stripProductCost(p)),
      total,
      page: pageNum,
      totalPages,
      hasNext: pageNum < totalPages,
      ...(correctedSearch && { correctedSearch }),
    };
  },

  /**
   * Filter options for the shop sidebar, limited to what is actually on sale
   * in the given category (or the whole store).
   */
  getFacets: async (query: { category?: string }) => {
    const categorySlugs = csv(query.category);
    const productWhere: Prisma.ProductWhereInput = {
      isActive: true,
      ...(categorySlugs.length && {
        OR: [
          { category: { slug: { in: categorySlugs } } },
          { category: { parent: { slug: { in: categorySlugs } } } },
        ],
      }),
    };

    const [brands, audiences, variants, priceRange] = await Promise.all([
      prisma.brand.findMany({
        where: { isActive: true, products: { some: productWhere } },
        select: { id: true, name: true, slug: true, logo: true },
        orderBy: { name: 'asc' },
      }),
      prisma.product.groupBy({ by: ['audience'], where: { ...productWhere, audience: { not: null } } }),
      prisma.productVariant.findMany({
        where: { isActive: true, product: productWhere },
        select: { size: true, color: true, flavor: true, weight: true },
        take: 5000,
      }),
      prisma.product.aggregate({ where: productWhere, _min: { price: true }, _max: { price: true } }),
    ]);

    const distinct = (field: (typeof OPTION_FIELDS)[number]) => {
      const seen = new Map<string, string>();
      for (const v of variants) {
        const value = v[field]?.trim();
        if (value && !seen.has(value.toLowerCase())) seen.set(value.toLowerCase(), value);
      }
      return sortOptions([...seen.values()]);
    };

    return {
      brands,
      audiences: audiences.map((a) => a.audience).filter(Boolean),
      sizes: distinct('size'),
      colors: distinct('color'),
      flavors: distinct('flavor'),
      weights: distinct('weight'),
      price: { min: priceRange._min.price ?? 0, max: priceRange._max.price ?? 0 },
    };
  },
};

/** Sort option values sensibly: XS < S < M < L < XL…, numbers numerically ("6" < "10", "500g" < "1kg"), else A–Z. */
const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', '4XL', '5XL'];
const toGrams = (v: string) => {
  const m = v.toLowerCase().replace(/\s+/g, '').match(/^(\d+(?:\.\d+)?)(kg|g|lb|lbs)?$/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return m[2] === 'kg' ? n * 1000 : m[2] === 'lb' || m[2] === 'lbs' ? n * 453.6 : n;
};
const sortOptions = (values: string[]) =>
  values.sort((a, b) => {
    const ia = SIZE_ORDER.indexOf(a.toUpperCase());
    const ib = SIZE_ORDER.indexOf(b.toUpperCase());
    if (ia !== -1 && ib !== -1) return ia - ib;
    const na = toGrams(a);
    const nb = toGrams(b);
    if (na !== null && nb !== null) return na - nb;
    return a.localeCompare(b, 'en', { numeric: true });
  });
