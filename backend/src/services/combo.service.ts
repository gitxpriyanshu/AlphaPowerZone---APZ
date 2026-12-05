import { z } from 'zod';
import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { stripProductCost } from '../utils/sanitize.js';

/**
 * Combos ("Buy together and save") and "Frequently bought together".
 *
 * - The owner makes a combo from 2–4 products with an optional % off. When the cart holds every
 *   product of a combo, each of those units gets the % off (as many full sets as the cart has).
 * - "Frequently bought together" is worked out from real orders, no setup needed.
 * - Prices always come from the database: the cart page asks /combos/check, and checkout prices
 *   the combo again on the server (see priceWithCoupon).
 */

const round2 = (n: number) => Math.round(n * 100) / 100;

export const MAX_COMBO_PERCENT = 50;

export const comboSchema = z.object({
  name: z.string().trim().min(2, 'Give the combo a name').max(80),
  discountPercent: z.coerce.number().int().min(0).max(MAX_COMBO_PERCENT, `Combo discount can be at most ${MAX_COMBO_PERCENT}%`),
  isActive: z.boolean().optional().default(true),
  productIds: z
    .array(z.string().min(1))
    .min(2, 'Pick at least 2 products')
    .max(4, 'A combo can have at most 4 products')
    .refine((ids) => new Set(ids).size === ids.length, 'Each product can be in a combo only once'),
});
export type ComboInput = z.infer<typeof comboSchema>;

/** Same product shape as the shop list, so the shop's cards and "Add to cart" work as is. */
export const cardInclude = {
  category: true,
  brand: { select: { id: true, name: true, slug: true, logo: true } },
  variants: { where: { isActive: true }, orderBy: { position: 'asc' as const } },
};

/** Active, in-stock products by id, in the order asked for, ready for a shopper. */
export const productCards = async (ids: string[]) => {
  if (!ids.length) return [];
  const rows = await prisma.product.findMany({ where: { id: { in: ids }, isActive: true }, include: cardInclude });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((p): p is NonNullable<typeof p> => !!p).map((p) => stripProductCost(p));
};

/* ------------------------------ pricing ------------------------------ */

export type ComboLine = { productId: string; price: number; qty: number };
export type ActiveCombo = { id: string; name: string; discountPercent: number; productIds: string[] };
export type AppliedCombo = { id: string; name: string; discountPercent: number; sets: number; saving: number };

/**
 * Work out combo savings for priced cart lines. Each unit counts in one combo only; bigger %
 * combos are filled first, and the dearest units are used first (the shopper's best deal).
 * Savings are whole rupees per unit. Returns the saving per line (same order as `lines`) for
 * the GST invoice.
 */
export const applyCombos = (lines: ComboLine[], combos: ActiveCombo[]) => {
  const units = new Map<string, { line: number; price: number }[]>();
  lines.forEach((l, line) => {
    const list = units.get(l.productId) || [];
    for (let k = 0; k < l.qty; k++) list.push({ line, price: l.price });
    units.set(l.productId, list);
  });
  for (const list of units.values()) list.sort((a, b) => b.price - a.price);

  const lineDiscount = lines.map(() => 0);
  const applied: AppliedCombo[] = [];
  const ordered = combos
    .filter((c) => c.discountPercent > 0 && c.productIds.length >= 2)
    .sort((a, b) => b.discountPercent - a.discountPercent || b.productIds.length - a.productIds.length || a.id.localeCompare(b.id));
  for (const c of ordered) {
    let sets = 0;
    let saving = 0;
    while (c.productIds.every((p) => units.get(p)?.length)) {
      for (const p of c.productIds) {
        const unit = units.get(p)!.shift()!;
        // Whole rupees, so the cart, product page and invoice all show the same round saving.
        const off = Math.round((unit.price * c.discountPercent) / 100);
        lineDiscount[unit.line] += off;
        saving += off;
      }
      sets++;
    }
    if (sets) applied.push({ id: c.id, name: c.name, discountPercent: c.discountPercent, sets, saving: round2(saving) });
  }
  const rounded = lineDiscount.map(round2);
  return { comboDiscount: round2(rounded.reduce((n, d) => n + d, 0)), lineDiscount: rounded, applied };
};

/** Active combos that touch any of these products. */
export const activeCombosFor = async (productIds: string[]): Promise<ActiveCombo[]> => {
  if (!productIds.length) return [];
  const rows = await prisma.combo.findMany({
    where: { isActive: true, items: { some: { productId: { in: productIds } } } },
    include: { items: { select: { productId: true }, orderBy: { position: 'asc' } } },
    take: 200,
  });
  return rows.map((c) => ({ id: c.id, name: c.name, discountPercent: c.discountPercent, productIds: c.items.map((i) => i.productId) }));
};

type CartLineInput = { productId: string; variantId?: string | null; qty: number };

/**
 * Cart page helper (guests too): combo savings for this cart, plus up to two combos that are
 * one product away ("Add Creatine to save 10%"). Lenient: lines that can't be priced are skipped;
 * checkout re-checks everything.
 */
export const checkCart = async (cartItems: CartLineInput[]) => {
  const productIds = [...new Set(cartItems.map((i) => i.productId))];
  const products = await prisma.product.findMany({
    where: { id: { in: productIds }, isActive: true },
    select: { id: true, variants: { where: { isActive: true }, select: { id: true, price: true } } },
  });
  const lines: ComboLine[] = [];
  for (const item of cartItems) {
    const p = products.find((x) => x.id === item.productId);
    const v = p && (item.variantId ? p.variants.find((x) => x.id === item.variantId) : p.variants.length === 1 ? p.variants[0] : undefined);
    if (p && v && item.qty > 0) lines.push({ productId: p.id, price: v.price, qty: Math.min(item.qty, 10) });
  }
  const combos = await activeCombosFor(lines.map((l) => l.productId));
  const { comboDiscount, applied } = applyCombos(lines, combos);

  // One product away from a combo that isn't already applied.
  const inCart = new Set(lines.map((l) => l.productId));
  const appliedIds = new Set(applied.map((a) => a.id));
  const near = combos
    .filter((c) => c.discountPercent > 0 && !appliedIds.has(c.id))
    .map((c) => ({ combo: c, missing: c.productIds.filter((p) => !inCart.has(p)) }))
    .filter((x) => x.missing.length === 1)
    .sort((a, b) => b.combo.discountPercent - a.combo.discountPercent)
    .slice(0, 4);
  const cards = await productCards([...new Set(near.map((n) => n.missing[0]))]);
  const nearly = near
    .map((n) => {
      const product = cards.find((c) => c.id === n.missing[0]);
      if (!product || product.stock <= 0) return null;
      const saving = n.combo.productIds.reduce((sum, id) => {
        const price = id === product.id ? product.price : lines.find((l) => l.productId === id)?.price || 0;
        return sum + Math.round((price * n.combo.discountPercent) / 100);
      }, 0);
      return { id: n.combo.id, name: n.combo.name, discountPercent: n.combo.discountPercent, saving, product };
    })
    .filter(Boolean)
    .slice(0, 2);

  return { comboDiscount, combos: applied, nearly };
};

/* ------------------------- product page: together ------------------------- */

/** Orders that really happened (same rule as coupons and reports). */
const COUNTED_ORDER_SQL = `o.status NOT IN ('CANCELLED', 'REFUNDED') AND (o."paymentMethod" = 'COD' OR o."paymentStatus" = 'PAID')`;

const FBT_TTL_MS = 30 * 60_000;
const fbtCache = new Map<string, { at: number; ids: string[] }>();

/** Products most often in the same order as this one (from the latest 2,000 such orders). */
const boughtWithIds = async (productId: string) => {
  const hit = fbtCache.get(productId);
  if (hit && Date.now() - hit.at < FBT_TTL_MS) return hit.ids;
  const rows = await prisma.$queryRawUnsafe<{ id: string; n: number }[]>(
    `WITH mine AS (
       SELECT oi."orderId" FROM "OrderItem" oi JOIN "Order" o ON o.id = oi."orderId"
       WHERE oi."productId" = $1 AND ${COUNTED_ORDER_SQL}
       ORDER BY o."createdAt" DESC LIMIT 2000
     )
     SELECT oi."productId" AS id, COUNT(DISTINCT oi."orderId")::int AS n
     FROM "OrderItem" oi JOIN mine m ON m."orderId" = oi."orderId"
     WHERE oi."productId" <> $1
     GROUP BY oi."productId"
     HAVING COUNT(DISTINCT oi."orderId") >= 2
     ORDER BY n DESC, oi."productId" LIMIT 12`,
    productId
  );
  const ids = rows.map((r) => r.id);
  if (fbtCache.size >= 5000) fbtCache.delete(fbtCache.keys().next().value!);
  fbtCache.set(productId, { at: Date.now(), ids });
  return ids;
};

/** For the product page: the owner's combos with this product, then what shoppers buy with it. */
export const togetherFor = async (productId: string) => {
  const combos = await prisma.combo.findMany({
    where: { isActive: true, items: { some: { productId } } },
    include: { items: { orderBy: { position: 'asc' }, select: { productId: true } } },
    orderBy: [{ discountPercent: 'desc' }, { createdAt: 'desc' }],
    take: 5,
  });
  const comboCards = await productCards([...new Set(combos.flatMap((c) => c.items.map((i) => i.productId)))]);
  const shownCombos = combos
    .map((c) => {
      // This product first, then the rest in the owner's order.
      const ids = [productId, ...c.items.map((i) => i.productId).filter((id) => id !== productId)];
      const products = ids.map((id) => comboCards.find((p) => p.id === id));
      // Only combos a shopper can actually buy in full right now.
      if (products.some((p) => !p || p.stock <= 0)) return null;
      return { id: c.id, name: c.name, discountPercent: c.discountPercent, products: products as NonNullable<(typeof products)[number]>[] };
    })
    .filter(Boolean)
    .slice(0, 3);

  const inCombos = new Set(shownCombos.flatMap((c) => c!.products.map((p) => p.id)));
  const ids = (await boughtWithIds(productId)).filter((id) => !inCombos.has(id));
  const boughtWith = (await productCards(ids)).filter((p) => p.stock > 0).slice(0, 3);

  return { combos: shownCombos, boughtWith };
};

/* ------------------------------ owner ------------------------------ */

const ownerInclude = {
  items: {
    orderBy: { position: 'asc' as const },
    include: { product: { select: { id: true, name: true, slug: true, images: true, price: true, stock: true, isActive: true } } },
  },
};

const assertProducts = async (ids: string[]) => {
  const found = await prisma.product.count({ where: { id: { in: ids } } });
  if (found !== ids.length) throw new ApiError(400, 'One of the products no longer exists. Pick it again.');
};

/** Another combo with exactly these products? */
const assertNotDuplicate = async (ids: string[], exceptId?: string) => {
  const others = await prisma.combo.findMany({
    where: { id: exceptId ? { not: exceptId } : undefined, items: { some: { productId: ids[0] } } },
    select: { name: true, items: { select: { productId: true } } },
  });
  const key = [...ids].sort().join(',');
  const same = others.find((o) => o.items.map((i) => i.productId).sort().join(',') === key);
  if (same) throw new ApiError(409, `"${same.name}" already has exactly these products`);
};

export const comboService = {
  list: () => prisma.combo.findMany({ include: ownerInclude, orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }], take: 500 }),

  create: async (data: ComboInput) => {
    await assertProducts(data.productIds);
    await assertNotDuplicate(data.productIds);
    return prisma.combo.create({
      data: {
        name: data.name,
        discountPercent: data.discountPercent,
        isActive: data.isActive,
        items: { create: data.productIds.map((productId, position) => ({ productId, position })) },
      },
      include: ownerInclude,
    });
  },

  update: async (id: string, data: ComboInput) => {
    if (!(await prisma.combo.findUnique({ where: { id }, select: { id: true } }))) throw new ApiError(404, 'Combo not found');
    await assertProducts(data.productIds);
    await assertNotDuplicate(data.productIds, id);
    return prisma.$transaction(async (tx) => {
      await tx.comboItem.deleteMany({ where: { comboId: id } });
      return tx.combo.update({
        where: { id },
        data: {
          name: data.name,
          discountPercent: data.discountPercent,
          isActive: data.isActive,
          items: { create: data.productIds.map((productId, position) => ({ productId, position })) },
        },
        include: ownerInclude,
      });
    });
  },

  setActive: async (id: string, isActive: boolean) => {
    if (!(await prisma.combo.findUnique({ where: { id }, select: { id: true } }))) throw new ApiError(404, 'Combo not found');
    return prisma.combo.update({ where: { id }, data: { isActive }, include: ownerInclude });
  },

  remove: async (id: string) => {
    const r = await prisma.combo.deleteMany({ where: { id } });
    if (!r.count) throw new ApiError(404, 'Combo not found');
  },

  /**
   * Ideas for the owner: pairs of products customers often buy in one order (latest 5,000
   * orders) that are not a combo yet.
   */
  ideas: async () => {
    const pairs = await prisma.$queryRawUnsafe<{ a: string; b: string; orders: number }[]>(
      `WITH recent AS (
         SELECT o.id FROM "Order" o WHERE ${COUNTED_ORDER_SQL} ORDER BY o."createdAt" DESC LIMIT 5000
       ), lines AS (
         SELECT DISTINCT oi."orderId", oi."productId" FROM "OrderItem" oi JOIN recent r ON r.id = oi."orderId"
       )
       SELECT x."productId" AS a, y."productId" AS b, COUNT(*)::int AS orders
       FROM lines x JOIN lines y ON x."orderId" = y."orderId" AND x."productId" < y."productId"
       GROUP BY x."productId", y."productId"
       HAVING COUNT(*) >= 2
       ORDER BY orders DESC LIMIT 30`
    );
    if (!pairs.length) return [];
    const ids = [...new Set(pairs.flatMap((p) => [p.a, p.b]))];
    const [products, combos] = await Promise.all([
      prisma.product.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true, name: true, slug: true, images: true, price: true } }),
      prisma.combo.findMany({ where: { items: { some: { productId: { in: ids } } } }, select: { items: { select: { productId: true } } } }),
    ]);
    const together = (a: string, b: string) => combos.some((c) => c.items.some((i) => i.productId === a) && c.items.some((i) => i.productId === b));
    return pairs
      .filter((p) => !together(p.a, p.b))
      .map((p) => ({ orders: p.orders, products: [p.a, p.b].map((id) => products.find((x) => x.id === id)) }))
      .filter((p) => p.products.every(Boolean))
      .slice(0, 8);
  },
};
