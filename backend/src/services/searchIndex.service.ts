import { Prisma } from '@prisma/client';
import prisma from '../config/database.js';

/**
 * Search text: one lower-case line per product with everything a shopper might type (name,
 * brand, category and its parent, who it is for, tags, colours, flavours, pack sizes and the
 * start of the description). A trigram index on it makes "contains" searches fast at any size.
 */

const AUDIENCE_WORDS: Record<string, string> = {
  MEN: 'men mens male',
  WOMEN: 'women womens female ladies',
  BOYS: 'boys kids',
  GIRLS: 'girls kids',
  UNISEX: 'unisex men women',
};

/**
 * Lower-case; joiners inside words are dropped so "T-Shirt", "t shirt" (see `searchTerms`) and
 * "tshirt" all meet; other punctuation becomes a space.
 */
export const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’.\-_/]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');

type Indexable = {
  name: string;
  description: string;
  tags: string[];
  audience: string | null;
  brand: { name: string } | null;
  category: { name: string; parent: { name: string } | null } | null;
  variants: { color: string | null; flavor: string | null; weight: string | null }[];
};

export const searchTextFor = (p: Indexable) =>
  normalize(
    [
      p.name,
      p.brand?.name,
      p.category?.name,
      p.category?.parent?.name,
      p.audience ? AUDIENCE_WORDS[p.audience] : '',
      ...p.tags,
      ...p.variants.flatMap((v) => [v.color, v.flavor, v.weight]),
      p.description.slice(0, 500),
    ]
      .filter(Boolean)
      .join(' ')
  ).slice(0, 2000);

const indexInclude = {
  brand: { select: { name: true } },
  category: { select: { name: true, parent: { select: { name: true } } } },
  variants: { where: { isActive: true }, select: { color: true, flavor: true, weight: true } },
} as const;

/** Rebuild the search text of the matching products (in batches). Returns how many changed. */
export const refreshSearchText = async (where: Prisma.ProductWhereInput) => {
  let changed = 0;
  let cursor: string | undefined;
  for (;;) {
    const batch = await prisma.product.findMany({
      where: cursor ? { AND: [where, { id: { gt: cursor } }] } : where,
      select: { id: true, name: true, description: true, tags: true, audience: true, searchText: true, ...indexInclude },
      orderBy: { id: 'asc' },
      take: 300,
    });
    if (!batch.length) break;
    const updates = batch
      .map((p) => ({ id: p.id, text: searchTextFor(p), old: p.searchText }))
      .filter((u) => u.text !== u.old);
    for (let i = 0; i < updates.length; i += 50) {
      await Promise.all(
        // Raw update so the product's "last changed" time stays as the owner left it.
        updates.slice(i, i + 50).map((u) => prisma.$executeRaw`UPDATE "Product" SET "searchText" = ${u.text} WHERE "id" = ${u.id}`)
      );
    }
    changed += updates.length;
    cursor = batch[batch.length - 1].id;
    if (batch.length < 300) break;
  }
  return changed;
};

/** Fire-and-forget version for after admin saves; a failure only delays search, never the save. */
export const refreshSearchTextSoon = (where: Prisma.ProductWhereInput) => {
  refreshSearchText(where).catch((e) => console.error('[search] refresh failed:', e?.message));
};

/**
 * Products added outside the app (seed scripts, SQL) have no search text yet. Fill them in,
 * at most every 30 seconds, before a search runs.
 */
let lastFill = 0;
let filling: Promise<unknown> | null = null;
export const ensureSearchText = async () => {
  if (filling) return filling;
  if (Date.now() - lastFill < 30_000) return;
  lastFill = Date.now();
  filling = refreshSearchText({ searchText: '' })
    .catch((e) => console.error('[search] fill failed:', e?.message))
    .finally(() => {
      filling = null;
    });
  return filling;
};
