import { z } from 'zod';
import { Prisma, Audience } from '@prisma/client';
import { ApiError } from '../utils/ApiError.js';
import { parseExpiry, visibilityAfterSave } from '../utils/expiry.js';

/**
 * Product variants: every product has at least one variant. A variant is one buyable
 * combination of options (size / colour / flavour / weight) with its own price and stock.
 * Simple products (one option) have a single variant with all options empty.
 */

export const OPTION_FIELDS = ['size', 'color', 'flavor', 'weight'] as const;
export type OptionField = (typeof OPTION_FIELDS)[number];

const OPTION_LABELS: Record<OptionField, string> = {
  size: 'Size',
  color: 'Colour',
  flavor: 'Flavour',
  weight: 'Weight',
};

type VariantOptions = Partial<Record<OptionField, string | null>>;

const clean = (v: unknown) => {
  const s = v === undefined || v === null ? '' : String(v).trim();
  return s.length ? s : null;
};

/** Stable key for a variant's options, unique per product ("" for a simple product). */
export const optionKeyOf = (v: VariantOptions) =>
  OPTION_FIELDS.filter((f) => clean(v[f]))
    .map((f) => `${f}=${clean(v[f])!.toLowerCase()}`)
    .join('|');

/** Human label stored on order lines, e.g. "Size 9 / Colour Black". Null for simple products. */
export const variantLabelOf = (v: VariantOptions) => {
  const parts = OPTION_FIELDS.filter((f) => clean(v[f])).map((f) => `${OPTION_LABELS[f]} ${clean(v[f])}`);
  return parts.length ? parts.join(' / ') : null;
};

const optionText = z
  .union([z.string(), z.number()])
  .optional()
  .nullable()
  .transform((v) => clean(v))
  .refine((v) => v === null || v.length <= 40, 'Option values must be 40 characters or fewer');

const money = (label: string) =>
  z.coerce.number({ error: `${label} must be a number` });

/** One variant row as sent by the admin product form. */
export const variantInputSchema = z
  .object({
    id: z.string().optional().nullable(),
    size: optionText,
    color: optionText,
    flavor: optionText,
    weight: optionText,
    mrp: money('MRP').positive('MRP must be more than 0'),
    /** Selling price. If omitted it is worked out from MRP and discount. */
    price: money('Selling price').positive('Selling price must be more than 0').optional().nullable(),
    discount: z.coerce.number().int().min(0).max(95).optional().nullable(),
    /** Omitted on update = keep the current value (so a partial edit can't zero your cost price). */
    wholesalePrice: money('Wholesale price').min(0, 'Wholesale price must be 0 or more').optional(),
    stock: z.coerce.number().int('Stock must be a whole number').min(0, 'Stock must be 0 or more').default(0),
    sku: optionText,
    images: z.array(z.string().max(2000)).max(10).optional(),
    isActive: z.boolean().optional().default(true),
    /** Best-before date (YYYY-MM-DD, DD/MM/YYYY or MM/YYYY). Omitted = keep; null/"" = no expiry. */
    expiryDate: z.union([z.string().max(30), z.null()]).optional(),
    batchNo: z
      .union([z.string(), z.null()])
      .optional()
      .transform((v) => (v === undefined ? undefined : clean(v)))
      .refine((v) => !v || v.length <= 40, 'Batch number must be 40 characters or fewer'),
  })
  .transform((v, ctx) => {
    const price =
      v.price ?? Math.round(v.mrp * (1 - (v.discount ?? 0) / 100) * 100) / 100;
    if (price > v.mrp) {
      ctx.addIssue({ code: 'custom', message: 'Selling price cannot be more than MRP' });
    }
    const expiryDate = v.expiryDate === undefined ? undefined : parseExpiry(v.expiryDate);
    if (expiryDate === undefined && v.expiryDate !== undefined) {
      ctx.addIssue({ code: 'custom', message: `Expiry date "${v.expiryDate}" is not a date (use DD/MM/YYYY or MM/YYYY)` });
    }
    return { ...v, price, expiryDate, optionKey: optionKeyOf(v) };
  });

export type VariantInput = z.output<typeof variantInputSchema>;

/** Product fields as sent by the admin product form. */
export const productInputSchema = z.object({
  name: z.string().trim().min(2, 'Product name is required').max(200),
  description: z.string().max(10000).optional().default(''),
  categoryId: z.string().optional().nullable().transform((v) => (v ? v : null)),
  brandId: z.string().optional().nullable().transform((v) => (v ? v : null)),
  audience: z
    .nativeEnum(Audience)
    .optional()
    .nullable()
    .or(z.literal('').transform(() => null)),
  specs: z
    .record(z.string().max(80), z.string().max(500))
    .optional()
    .nullable()
    .refine((s) => !s || Object.keys(s).length <= 30, 'At most 30 specification rows'),
  images: z.array(z.string().max(2_000_000)).max(10).optional().default([]),
  hsnCode: z
    .string()
    .trim()
    .regex(/^(\d{4}|\d{6}|\d{8})?$/, 'HSN code must be 4, 6 or 8 digits')
    .optional()
    .nullable()
    .transform((v) => (v ? v : null)),
  gstRate: z.coerce.number().min(0, 'GST rate must be 0 or more').max(40, 'GST rate must be 40% or less').optional().nullable(),
  weightGrams: z.coerce.number().int('Weight must be whole grams').min(1).max(100_000).optional().nullable(),
  returnPolicy: z.enum(['RETURNABLE', 'EXCHANGE_ONLY', 'NON_RETURNABLE']).optional(),
  /// A size chart picked for this product only ('' / null = use the category's chart)
  sizeChartId: z.string().optional().nullable().transform((v) => (v ? v : null)),
  fitNote: z.string().trim().max(160, 'Keep the fit note short (160 characters)').optional().nullable().transform((v) => (v ? v : null)),
  /// How long one unit lasts (days) for "running low?" reminders (null = the category's)
  reorderDays: z.coerce.number().int('Days must be a whole number').min(1).max(365, 'At most 365 days').optional().nullable(),
  tags: z.array(z.string().max(40)).max(30).optional(),
  isActive: z.boolean().optional(),
  isFeatured: z.boolean().optional(),
  variants: z.array(z.unknown()).max(100, 'At most 100 variants per product').optional(),
});

/**
 * Read the variants from an admin request. Older clients send one price/stock on the
 * product itself (mrp, discount, stock, sku, wholesalePrice) — that becomes a single variant.
 */
export const parseVariantsFromBody = (body: any): VariantInput[] => {
  const raw: unknown[] =
    Array.isArray(body?.variants) && body.variants.length
      ? body.variants
      : [
          {
            mrp: body?.mrp,
            discount: body?.discount,
            price: body?.sellingPrice ?? undefined,
            stock: body?.stock,
            sku: body?.sku,
            wholesalePrice: body?.wholesalePrice,
          },
        ];

  const variants = raw.map((row, i) => {
    const parsed = variantInputSchema.safeParse(row);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || 'Invalid variant';
      throw new ApiError(400, raw.length > 1 ? `Variant ${i + 1}: ${msg}` : msg);
    }
    return parsed.data;
  });

  const seenKeys = new Set<string>();
  const seenSkus = new Set<string>();
  for (const v of variants) {
    if (seenKeys.has(v.optionKey)) {
      throw new ApiError(400, `Two variants have the same options (${variantLabelOf(v) || 'no options'})`);
    }
    seenKeys.add(v.optionKey);
    if (v.sku) {
      if (seenSkus.has(v.sku.toLowerCase())) throw new ApiError(400, `SKU ${v.sku} is used twice`);
      seenSkus.add(v.sku.toLowerCase());
    }
  }
  if (variants.length > 1 && variants.some((v) => v.optionKey === '')) {
    throw new ApiError(400, 'When a product has more than one variant, each needs a size, colour, flavour or weight');
  }
  return variants;
};

/**
 * Recompute the product's summary fields from its active variants:
 * lowest price (and that variant's MRP/discount/cost) and total stock.
 */
export const syncProductSummary = async (tx: Prisma.TransactionClient, productIds: string[]) => {
  for (const productId of new Set(productIds)) {
    const variants = await tx.productVariant.findMany({ where: { productId, isActive: true } });
    if (!variants.length) {
      await tx.product.update({ where: { id: productId }, data: { stock: 0 } });
      continue;
    }
    const cheapest = variants.reduce((a, b) => (b.price < a.price ? b : a));
    const mrp = cheapest.comparePrice ?? cheapest.price;
    await tx.product.update({
      where: { id: productId },
      data: {
        price: cheapest.price,
        comparePrice: mrp,
        discount: mrp > 0 ? Math.max(0, Math.round((1 - cheapest.price / mrp) * 100)) : 0,
        wholesalePrice: cheapest.wholesalePrice,
        stock: variants.reduce((sum, v) => sum + Math.max(0, v.stock), 0),
      },
    });
  }
};

/**
 * Create, update, re-activate or retire variants so the product matches `incoming`.
 * Variants that were ever ordered are hidden (isActive=false) instead of deleted, so order history stays intact.
 */
export const saveVariants = async (tx: Prisma.TransactionClient, productId: string, incoming: VariantInput[]) => {
  const existing = await tx.productVariant.findMany({
    where: { productId },
    include: { _count: { select: { orderItems: true } } },
  });
  const byId = new Map(existing.map((v) => [v.id, v]));
  const byKey = new Map(existing.map((v) => [v.optionKey, v]));
  const keep = new Set<string>();

  // Park every existing row on a temporary key and clear its SKU first, so swapping options
  // or SKUs between rows (e.g. size 8 <-> 9) can't hit the unique constraints mid-save.
  // Rows that are updated below get their real values back; the rest stay retired.
  for (const v of existing) {
    await tx.productVariant.update({
      where: { id: v.id },
      data: { optionKey: `__retired_${v.id}`, sku: null, isActive: false },
    });
  }

  for (const [position, v] of incoming.entries()) {
    const data = {
      size: v.size,
      color: v.color,
      flavor: v.flavor,
      weight: v.weight,
      optionKey: v.optionKey,
      price: v.price,
      comparePrice: v.mrp,
      stock: v.stock,
      sku: v.sku,
      position,
      ...(v.batchNo !== undefined && { batchNo: v.batchNo }),
    };
    const claimedById = new Set(incoming.map((i) => i.id).filter(Boolean));
    const byIdMatch = v.id ? byId.get(v.id) : undefined;
    const byKeyMatch = byKey.get(v.optionKey);
    // Reuse a row by id, or by identical options (re-adding a retired size), unless another row claims it by id.
    const match = byIdMatch || (byKeyMatch && !claimedById.has(byKeyMatch.id) ? byKeyMatch : undefined);
    if (match && !keep.has(match.id)) {
      const expiryDate = v.expiryDate === undefined ? match.expiryDate : v.expiryDate;
      await tx.productVariant.update({
        where: { id: match.id },
        data: {
          ...data,
          expiryDate,
          ...visibilityAfterSave(expiryDate, v.isActive, match.expiryHidden),
          wholesalePrice: v.wholesalePrice ?? match.wholesalePrice,
          images: v.images ?? match.images,
        },
      });
      keep.add(match.id);
    } else {
      const expiryDate = v.expiryDate ?? null;
      const created = await tx.productVariant.create({
        data: {
          ...data,
          expiryDate,
          ...visibilityAfterSave(expiryDate, v.isActive, false),
          productId,
          wholesalePrice: v.wholesalePrice ?? 0,
          images: v.images ?? [],
        },
      });
      keep.add(created.id);
    }
  }

  for (const v of existing) {
    if (keep.has(v.id)) continue;
    if (v._count.orderItems > 0) continue; // already retired above
    await tx.productVariant.delete({ where: { id: v.id } });
  }

  await syncProductSummary(tx, [productId]);
};
