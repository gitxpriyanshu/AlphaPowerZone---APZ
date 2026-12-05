import prisma from '../config/database.js';
import { Prisma } from '@prisma/client';
import { Audience } from '@prisma/client';
import { stripProductCost } from '../utils/sanitize.js';
import { OPTION_FIELDS } from './variant.service.js';
import { normalize, ensureSearchText } from './searchIndex.service.js';

/**
 * Words people use for the same thing. Keys and values are in search form (see `normalize`,
 * singular). A search word matches if it or any of these appears.
 */
const SYNONYMS: Record<string, string[]> = {
  tee: ['tshirt'],
  tshirt: ['tee'],
  sneaker: ['shoe'],
  trainer: ['shoe'],
  slipper: ['slider', 'slide', 'flipflop'],
  slide: ['slider', 'slipper'],
  slider: ['slide', 'slipper'],
  flipflop: ['slipper', 'slider'],
  chappal: ['slipper', 'slider'],
  jogger: ['trackpant'],
  trackpant: ['jogger'],
  hoodie: ['sweatshirt'],
  sweatshirt: ['hoodie'],
  vest: ['tank'],
  tank: ['vest'],
  multivitamin: ['vitamin'],
  fishoil: ['omega'],
  omega: ['fishoil'],
  dumbell: ['dumbbell'],
  preworkout: ['energy'],
};

/** "shoes" → "shoe", "bcaas" → "bcaa", "boxes" → "box"; short words and "glass" stay. */
const singular = (w: string) => {
  if (w.length <= 3 || /\d/.test(w) || w.endsWith('ss') || w.endsWith('us')) return w;
  if (/(x|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  return w.endsWith('s') ? w.slice(0, -1) : w;
};

/** Words of a search, e.g. "Whey  Protein 1kg" → ["whey", "protein", "1kg"]; "t shirt" → ["tshirt"]. */
const searchWords = (q: string) => {
  const parts = normalize(String(q || '').slice(0, 100)).split(' ').filter(Boolean);
  const words: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    // A lone letter belongs to the next word: "t shirt" → "tshirt".
    if (parts[i].length === 1 && /\p{L}/u.test(parts[i]) && parts[i + 1]) {
      words.push(parts[i] + parts[++i]);
    } else words.push(parts[i]);
  }
  return words.slice(0, 6);
};

/** Each word with the spellings that count as a match for it. */
const searchTerms = (words: string[]) =>
  words.map((w) => {
    const one = singular(w);
    return [...new Set([one, ...(SYNONYMS[one] || [])])];
  });

/** Every word (or one of its synonyms) must appear in the product's search text. */
const searchWhere = (words: string[]): Prisma.ProductWhereInput[] =>
  searchTerms(words).map((alts) => ({ OR: alts.map((a) => ({ searchText: { contains: a } })) }));

type Candidate = {
  id: string;
  name: string;
  stock: number;
  avgRating: number;
  reviewCount: number;
  createdAt: Date;
  tags: string[];
  brand: { name: string } | null;
  category: { name: string } | null;
};

/** Starts a word in `text` ("whey protein" has "prot" at a word start). */
const atWordStart = (text: string, w: string) => text.startsWith(w) || text.includes(` ${w}`);

/**
 * How well a product matches. Name matches count most (whole name, then start of the name, then a
 * word in it), then brand and category, then tags/options/description. In-stock and well-reviewed
 * items win ties.
 */
const relevance = (p: Candidate, words: string[]) => {
  const name = normalize(p.name);
  const brand = normalize(p.brand?.name || '');
  const category = normalize(p.category?.name || '');
  const tags = normalize(p.tags.join(' '));
  const phrase = words.join(' ');
  let score = 0;
  if (name === phrase) score += 80;
  else if (name.startsWith(phrase)) score += 40;
  else if (words.length > 1 && name.includes(phrase)) score += 20;
  if (brand && brand === phrase) score += 30;
  if (category && singular(category) === singular(phrase)) score += 25;
  for (const alts of searchTerms(words)) {
    let best = 2; // matched somewhere (description, colour...)
    for (const a of alts) {
      const exact = a === alts[0] ? 1 : 0.8; // synonyms count a bit less
      if (atWordStart(name, a)) best = Math.max(best, 30 * exact);
      else if (name.includes(a)) best = Math.max(best, 18 * exact);
      else if (atWordStart(brand, a) || atWordStart(category, a)) best = Math.max(best, 14 * exact);
      else if (tags.includes(a)) best = Math.max(best, 8 * exact);
    }
    score += best;
  }
  if (p.stock > 0) score += 10;
  score += Math.min(5, p.avgRating) + Math.min(6, Math.log2(1 + p.reviewCount));
  return score;
};

/** Ranking looks at this many matches at most (newest first beyond that). */
const MAX_RANKED = 3000;
const SUGGEST_RANKED = 1000;

/** Ids of matching products, best match first, and how many matched in all. */
const rankedIds = async (where: Prisma.ProductWhereInput, words: string[], max = MAX_RANKED) => {
  const rows = await prisma.product.findMany({
    where,
    select: {
      id: true, name: true, stock: true, avgRating: true, reviewCount: true, createdAt: true, tags: true,
      brand: { select: { name: true } },
      category: { select: { name: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: max,
  });
  const ids = rows
    .map((r) => ({ id: r.id, score: relevance(r, words), at: r.createdAt.getTime() }))
    .sort((a, b) => b.score - a.score || b.at - a.at || (a.id < b.id ? -1 : 1))
    .map((r) => r.id);
  const total = rows.length < max ? rows.length : await prisma.product.count({ where });
  return { ids, total };
};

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
      for (const w of searchWords(text || '')) if (w.length >= 3 && !/^\d/.test(w)) set.add(singular(w));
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
    if (w.length < 3 || /\d/.test(w) || knownSet.has(singular(w)) || SYNONYMS[singular(w)] || known.some((k) => k.startsWith(w))) return w;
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

/** Brands and categories that have products on sale (for suggestions), cached for a minute. */
let named: { at: number; brands: { name: string; slug: string }[]; categories: { name: string; slug: string }[] } | null = null;
const brandsAndCategories = async () => {
  if (named && Date.now() - named.at < 60_000) return named;
  const [brands, categories] = await Promise.all([
    prisma.brand.findMany({ where: { isActive: true, products: { some: { isActive: true } } }, select: { name: true, slug: true }, take: 2000 }),
    prisma.category.findMany({
      where: { OR: [{ products: { some: { isActive: true } } }, { children: { some: { products: { some: { isActive: true } } } } }] },
      select: { name: true, slug: true },
      take: 500,
    }),
  ]);
  named = { at: Date.now(), brands, categories };
  return named;
};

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

    const include = {
      category: true,
      brand: { select: { id: true, name: true, slug: true, logo: true } },
      variants: { where: isOwner ? {} : { isActive: true }, orderBy: { position: 'asc' as const } },
    };
    // A search with no other sort chosen is sorted by best match.
    const byRelevance = words.length > 0 && (!sort || sort === 'relevance');
    if (words.length) await ensureSearchText();

    const run = async (w: Prisma.ProductWhereInput, terms: string[]) => {
      if (!byRelevance) {
        return Promise.all([prisma.product.findMany({ where: w, include, orderBy: orderByList, skip, take }), prisma.product.count({ where: w })]);
      }
      const { ids, total } = await rankedIds(w, terms);
      const pageIds = ids.slice(skip, skip + take);
      const rows = pageIds.length ? await prisma.product.findMany({ where: { id: { in: pageIds } }, include }) : [];
      const byId = new Map(rows.map((r) => [r.id, r]));
      return [pageIds.map((id) => byId.get(id)!).filter(Boolean), total] as const;
    };

    let [products, total] = await run(where, words);

    // Nothing found? Try again with spelling fixed ("protien" → "protein"), like big stores do.
    let correctedSearch: string | undefined;
    if (!total && words.length && pageNum === 1) {
      const fixed = await correctSearch(words).catch(() => null);
      if (fixed) {
        const retry = { ...where, AND: [...AND, ...searchWhere(fixed)] };
        [products, total] = await run(retry, fixed);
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
   * Search-box suggestions as the shopper types: the 6 best products (small fields only) plus
   * matching brands and categories. Spelling is fixed when nothing matches.
   */
  suggest: async (q: string) => {
    const words = searchWords(q);
    if (!words.length) return { products: [], brands: [], categories: [], total: 0 };
    await ensureSearchText();

    let terms = words;
    // Suggestions only need the top few, so they rank fewer matches (faster on every key press).
    let { ids, total } = await rankedIds({ isActive: true, AND: searchWhere(words) }, words, SUGGEST_RANKED);
    let correctedSearch: string | undefined;
    if (!total) {
      const fixed = await correctSearch(words).catch(() => null);
      if (fixed) {
        ({ ids, total } = await rankedIds({ isActive: true, AND: searchWhere(fixed) }, fixed, SUGGEST_RANKED));
        if (total) [terms, correctedSearch] = [fixed, fixed.join(' ')];
      }
    }

    const top = ids.slice(0, 6);
    const [rows, { brands, categories }] = await Promise.all([
      top.length
        ? prisma.product.findMany({
            where: { id: { in: top } },
            select: { id: true, name: true, slug: true, images: true, price: true, comparePrice: true, stock: true, brand: { select: { name: true } } },
          })
        : Promise.resolve([]),
      brandsAndCategories(),
    ]);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const alts = searchTerms(terms).flat();
    const hits = <T extends { name: string }>(list: T[]) =>
      list.filter((x) => {
        const n = normalize(x.name);
        return alts.some((a) => atWordStart(n, a) || singular(n) === a);
      }).slice(0, 3);

    return {
      products: top
        .map((id) => byId.get(id))
        .filter(Boolean)
        .map(({ images, ...p }: any) => ({ ...p, image: images.find((i: string) => !i.startsWith('data:')) || null })),
      brands: hits(brands),
      categories: hits(categories),
      total,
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
