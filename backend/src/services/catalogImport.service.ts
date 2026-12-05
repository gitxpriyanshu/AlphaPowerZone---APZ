import { Prisma, Audience, ReturnPolicy } from '@prisma/client';
import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { parseCsv, toCsv } from '../utils/csv.js';
import { parseExpiry, visibilityAfterSave, formatExpiry } from '../utils/expiry.js';
import { uniqueSlug } from '../utils/slug.js';
import { optionKeyOf, variantLabelOf, syncProductSummary, OPTION_FIELDS, type OptionField } from './variant.service.js';
import { clearPublicCache } from '../middlewares/publicCache.middleware.js';

/**
 * Bulk catalog upload / download (CSV, one row per variant).
 *
 * - Rows with the same product name are the variants of one product.
 * - A product is found by any of its rows' SKUs, else by its exact name; otherwise it is created.
 * - A variant is found by SKU, else by its options (size/colour/flavour/weight); otherwise created.
 * - A blank cell means "keep what's there", so a file with just name, SKU and stock only changes stock.
 * - All or nothing: if any row has a problem, nothing is saved. A preview (dryRun) runs the whole
 *   import inside a transaction and rolls it back, so the preview is exactly what will happen.
 */

export const MAX_IMPORT_ROWS = 2000;

const COLUMNS = {
  product_name: ['product_name', 'product', 'name', 'product_title', 'title'],
  sku: ['sku', 'code', 'item_code', 'variant_sku'],
  category: ['category', 'category_name'],
  brand: ['brand', 'brand_name'],
  mrp: ['mrp', 'compare_price', 'compare_at_price'],
  price: ['price', 'selling_price', 'sale_price', 'offer_price'],
  cost: ['cost', 'cost_price', 'wholesale_price', 'buying_price', 'purchase_price'],
  stock: ['stock', 'qty', 'quantity', 'inventory'],
  size: ['size'],
  color: ['color', 'colour'],
  flavor: ['flavor', 'flavour'],
  weight: ['weight', 'pack_size', 'net_weight'],
  expiry_date: ['expiry_date', 'expiry', 'best_before', 'exp_date', 'use_by'],
  batch_no: ['batch_no', 'batch', 'batch_number', 'lot', 'lot_no'],
  hsn: ['hsn', 'hsn_code'],
  gst_rate: ['gst_rate', 'gst', 'gst_%', 'gst_percent', 'tax_rate'],
  weight_grams: ['weight_grams', 'shipping_weight_grams', 'shipping_grams', 'grams'],
  tags: ['tags', 'keywords'],
  images: ['images', 'image_urls', 'image', 'photos', 'image_url'],
  description: ['description', 'details'],
  audience: ['audience', 'for', 'gender'],
  return_policy: ['return_policy', 'returns'],
  featured: ['featured', 'is_featured'],
  active: ['active', 'is_active', 'visible'],
} as const;
type Col = keyof typeof COLUMNS;
const HEADER_ORDER = Object.keys(COLUMNS) as Col[];

const normHeader = (h: string) => h.trim().toLowerCase().replace(/[\s\-.]+/g, '_').replace(/[()*]/g, '');
const ALIAS = new Map<string, Col>();
for (const [col, aliases] of Object.entries(COLUMNS) as [Col, readonly string[]][]) for (const a of aliases) ALIAS.set(normHeader(a), col);

type RowIn = {
  line: number;
  name: string;
  key: string; // lower-cased name: groups rows into one product
  sku?: string;
  options: Partial<Record<OptionField, string>>;
  mrp?: number;
  price?: number;
  cost?: number;
  stock?: number;
  expiry?: Date | null;
  batchNo?: string | null;
  product: {
    category?: string;
    brand?: string;
    description?: string;
    hsnCode?: string;
    gstRate?: number;
    weightGrams?: number;
    tags?: string[];
    images?: string[];
    audience?: Audience;
    returnPolicy?: ReturnPolicy;
    isFeatured?: boolean;
    isActive?: boolean;
  };
};

export type ImportRowResult = {
  line: number;
  product: string;
  option: string | null;
  sku: string | null;
  action: 'create' | 'update' | 'unchanged';
  changes: string[];
  /** Best-before as understood, e.g. "31 Mar 2027", so the owner can check day/month order */
  expiry: string | null;
};

export type ImportResult = {
  applied: boolean;
  rows: ImportRowResult[];
  errors: { line: number; message: string }[];
  warnings: string[];
  summary: {
    productsCreated: number;
    productsUpdated: number;
    variantsCreated: number;
    variantsUpdated: number;
    unchanged: number;
    newCategories: string[];
    newBrands: string[];
  };
};

/* ------------------------------ cell readers ------------------------------ */

// Exported cells that start with = + - @ get a leading ' (formula protection); undo that.
const cellText = (v: string | undefined) => {
  const s = (v ?? '').trim();
  return /^'[=+\-@]/.test(s) ? s.slice(1) : s;
};

const readNumber = (s: string, label: string, opts: { int?: boolean; min?: number; max?: number } = {}) => {
  const n = Number(s.replace(/₹|rs\.?|inr|,|\s/gi, ''));
  if (!Number.isFinite(n)) throw new Error(`${label} "${s}" is not a number`);
  if (opts.int && !Number.isInteger(n)) throw new Error(`${label} must be a whole number`);
  if (opts.min !== undefined && n < opts.min) throw new Error(`${label} must be ${opts.min} or more`);
  if (opts.max !== undefined && n > opts.max) throw new Error(`${label} must be ${opts.max} or less`);
  return n;
};

const readBool = (s: string, label: string) => {
  const v = s.toLowerCase();
  if (['yes', 'y', 'true', '1', 'on', 'show', 'visible'].includes(v)) return true;
  if (['no', 'n', 'false', '0', 'off', 'hide', 'hidden'].includes(v)) return false;
  throw new Error(`${label} should be yes or no (got "${s}")`);
};

const readAudience = (s: string): Audience => {
  const v = s.toUpperCase().replace(/[^A-Z]/g, '');
  const map: Record<string, Audience> = { MEN: 'MEN', MALE: 'MEN', MENS: 'MEN', WOMEN: 'WOMEN', FEMALE: 'WOMEN', WOMENS: 'WOMEN', BOYS: 'BOYS', GIRLS: 'GIRLS', UNISEX: 'UNISEX', ALL: 'UNISEX' };
  if (!map[v]) throw new Error(`Audience should be Men, Women, Boys, Girls or Unisex (got "${s}")`);
  return map[v];
};

const readReturnPolicy = (s: string): ReturnPolicy => {
  const v = s.toLowerCase().replace(/[^a-z]/g, '');
  if (['returnable', 'yes', 'return'].includes(v)) return 'RETURNABLE';
  if (['exchangeonly', 'exchange'].includes(v)) return 'EXCHANGE_ONLY';
  if (['nonreturnable', 'noreturns', 'noreturn', 'no', 'none'].includes(v)) return 'NON_RETURNABLE';
  throw new Error(`Return policy should be Returnable, Exchange only or Non-returnable (got "${s}")`);
};

const readList = (s: string, sep: RegExp) => s.split(sep).map((x) => x.trim()).filter(Boolean);

/* ------------------------------ parse the file ----------------------------- */

const parseFile = (csv: string, canSeeCosts: boolean) => {
  const errors: { line: number; message: string }[] = [];
  const warnings: string[] = [];
  const table = parseCsv(csv);
  if (!table.length) throw new ApiError(400, 'The file is empty');

  const [header, ...body] = table;
  const colAt = new Map<number, Col>();
  header.cells.forEach((h, i) => {
    if (!h.trim()) return;
    const col = ALIAS.get(normHeader(h));
    if (!col) return warnings.push(`Column "${h.trim()}" isn't used and was ignored`);
    if ([...colAt.values()].includes(col)) throw new ApiError(400, `Two columns mean the same thing ("${h.trim()}" and another ${col} column)`);
    colAt.set(i, col);
  });
  if (![...colAt.values()].includes('product_name')) {
    throw new ApiError(400, 'The first row must be the column names, including product_name (download the template to see them)');
  }
  if (body.length > MAX_IMPORT_ROWS) throw new ApiError(400, `At most ${MAX_IMPORT_ROWS} rows per upload (this file has ${body.length}). Split it into smaller files.`);
  if (!body.length) throw new ApiError(400, 'The file has column names but no products');
  if (!canSeeCosts && [...colAt.values()].includes('cost')) warnings.push('The cost column was ignored: your role cannot change buying prices');

  const rows: RowIn[] = [];
  for (const { line, cells } of body) {
    const get = (col: Col) => {
      for (const [i, c] of colAt) if (c === col) return cellText(cells[i]);
      return '';
    };
    try {
      const name = get('product_name').replace(/\s+/g, ' ');
      if (name.length < 2) throw new Error('Product name is missing');
      if (name.length > 200) throw new Error('Product name is longer than 200 characters');
      const row: RowIn = { line, name, key: name.toLowerCase(), options: {}, product: {} };
      const sku = get('sku');
      if (sku) {
        if (sku.length > 40) throw new Error('SKU is longer than 40 characters');
        row.sku = sku;
      }
      for (const f of OPTION_FIELDS) {
        const v = get(f);
        if (v) {
          if (v.length > 40) throw new Error(`${f} is longer than 40 characters`);
          row.options[f] = v;
        }
      }
      const mrp = get('mrp');
      if (mrp) row.mrp = readNumber(mrp, 'MRP', { min: 0.01 });
      const price = get('price');
      if (price) row.price = readNumber(price, 'Price', { min: 0.01 });
      if (row.mrp !== undefined && row.price !== undefined && row.price > row.mrp) throw new Error('Price cannot be more than MRP');
      const cost = get('cost');
      if (cost && canSeeCosts) row.cost = readNumber(cost, 'Cost', { min: 0 });
      const stock = get('stock');
      if (stock) row.stock = readNumber(stock, 'Stock', { int: true, min: 0, max: 1_000_000 });
      const expiry = get('expiry_date');
      if (expiry) {
        const d = expiry.toLowerCase() === 'none' ? null : parseExpiry(expiry);
        if (d === undefined) throw new Error(`Expiry date "${expiry}" is not a date (use DD/MM/YYYY or MM/YYYY)`);
        row.expiry = d;
      }
      const batch = get('batch_no');
      if (batch) {
        if (batch.length > 40) throw new Error('Batch number is longer than 40 characters');
        row.batchNo = batch.toLowerCase() === 'none' ? null : batch;
      }

      const p = row.product;
      const category = get('category');
      if (category) p.category = category.slice(0, 80);
      const brand = get('brand');
      if (brand) p.brand = brand.slice(0, 80);
      const description = get('description');
      if (description) p.description = description.slice(0, 10_000);
      const hsn = get('hsn');
      if (hsn) {
        if (!/^(\d{4}|\d{6}|\d{8})$/.test(hsn)) throw new Error(`HSN code "${hsn}" must be 4, 6 or 8 digits`);
        p.hsnCode = hsn;
      }
      const gst = get('gst_rate');
      if (gst) p.gstRate = readNumber(gst.replace('%', ''), 'GST rate', { min: 0, max: 40 });
      const grams = get('weight_grams');
      if (grams) p.weightGrams = readNumber(grams, 'Weight (grams)', { int: true, min: 1, max: 100_000 });
      const tags = get('tags');
      if (tags) p.tags = readList(tags, /[,|]/).map((t) => t.slice(0, 40)).slice(0, 30);
      const images = get('images');
      if (images) {
        const urls = readList(images, /[|\s]+/);
        const bad = urls.find((u) => !/^https:\/\/[^\s]+$/i.test(u));
        if (bad) throw new Error(`Image "${bad.slice(0, 60)}" must be a full https:// link (upload photos in the dashboard first, then copy their links)`);
        if (urls.length > 10) throw new Error('At most 10 images per product');
        p.images = urls;
      }
      const audience = get('audience');
      if (audience) p.audience = readAudience(audience);
      const rp = get('return_policy');
      if (rp) p.returnPolicy = readReturnPolicy(rp);
      const featured = get('featured');
      if (featured) p.isFeatured = readBool(featured, 'Featured');
      const active = get('active');
      if (active) p.isActive = readBool(active, 'Active');
      rows.push(row);
    } catch (e: any) {
      errors.push({ line, message: e.message });
    }
  }

  // The same SKU twice in one file is always a mistake.
  const seen = new Map<string, number>();
  for (const r of rows) {
    if (!r.sku) continue;
    const k = r.sku.toLowerCase();
    if (seen.has(k)) errors.push({ line: r.line, message: `SKU ${r.sku} is also used on line ${seen.get(k)}` });
    else seen.set(k, r.line);
  }
  return { rows, errors, warnings };
};

/* ------------------------------ apply to the DB ----------------------------- */

class DryRun extends Error {}
class RowError extends Error {
  constructor(public line: number, message: string) {
    super(message);
  }
}

/** First non-blank value of a product field across the product's rows (warns on disagreement). */
const groupValue = <K extends keyof RowIn['product']>(group: RowIn[], field: K, warnings: string[]): RowIn['product'][K] => {
  const withValue = group.filter((r) => r.product[field] !== undefined);
  if (!withValue.length) return undefined;
  const first = withValue[0].product[field];
  const differs = withValue.find((r) => JSON.stringify(r.product[field]) !== JSON.stringify(first));
  if (differs) warnings.push(`"${group[0].name}": ${String(field)} differs between lines ${withValue[0].line} and ${differs.line}; used line ${withValue[0].line}`);
  return first;
};

export const importCatalog = async (csv: string, opts: { dryRun: boolean; canSeeCosts: boolean }): Promise<ImportResult> => {
  const { rows, errors, warnings } = parseFile(csv, opts.canSeeCosts);
  const result: ImportResult = {
    applied: false,
    rows: [],
    errors,
    warnings,
    summary: { productsCreated: 0, productsUpdated: 0, variantsCreated: 0, variantsUpdated: 0, unchanged: 0, newCategories: [], newBrands: [] },
  };
  if (errors.length) return result;

  const groups = new Map<string, RowIn[]>();
  for (const r of rows) groups.set(r.key, [...(groups.get(r.key) ?? []), r]);

  try {
    await prisma.$transaction(
      async (tx) => {
        const categories = await tx.category.findMany({ select: { id: true, name: true, slug: true } });
        const brands = await tx.brand.findMany({ select: { id: true, name: true, slug: true } });
        const findOrCreate = async (kind: 'category' | 'brand', name: string) => {
          const list = kind === 'category' ? categories : brands;
          const k = name.trim().toLowerCase();
          const hit = list.find((x) => x.name.toLowerCase() === k || x.slug === k);
          if (hit) return hit.id;
          const slug = await uniqueSlug(name, async (s) =>
            kind === 'category' ? !!(await tx.category.findUnique({ where: { slug: s } })) : !!(await tx.brand.findUnique({ where: { slug: s } }))
          );
          const created =
            kind === 'category'
              ? await tx.category.create({ data: { name: name.trim(), slug }, select: { id: true, name: true, slug: true } })
              : await tx.brand.create({ data: { name: name.trim(), slug }, select: { id: true, name: true, slug: true } });
          list.push(created);
          (kind === 'category' ? result.summary.newCategories : result.summary.newBrands).push(created.name);
          return created.id;
        };

        // Existing variants for the SKUs in the file, and existing products for the names.
        const skus = rows.map((r) => r.sku).filter((s): s is string => !!s);
        const skuVariants = skus.length
          ? await tx.productVariant.findMany({ where: { sku: { in: skus } }, select: { sku: true, productId: true } })
          : [];
        const productBySku = new Map(skuVariants.map((v) => [v.sku!, v.productId]));
        const names = [...groups.keys()];
        const byName = await tx.$queryRaw<{ id: string; key: string }[]>`
          SELECT id, lower(name) AS key FROM "Product" WHERE lower(name) = ANY(${names}::text[])`;

        for (const group of groups.values()) {
          const first = group[0];
          const productIds = new Set(group.map((r) => (r.sku ? productBySku.get(r.sku) : undefined)).filter(Boolean) as string[]);
          if (productIds.size > 1) throw new RowError(first.line, `"${first.name}": these SKUs belong to different products`);
          let productId = [...productIds][0];
          if (!productId) {
            const named = byName.filter((p) => p.key === first.key);
            if (named.length > 1) throw new RowError(first.line, `${named.length} products are called "${first.name}": add their SKUs to say which one`);
            productId = named[0]?.id;
          }

          // Product fields given anywhere in the group.
          const pv = {
            category: groupValue(group, 'category', warnings),
            brand: groupValue(group, 'brand', warnings),
            description: groupValue(group, 'description', warnings),
            hsnCode: groupValue(group, 'hsnCode', warnings),
            gstRate: groupValue(group, 'gstRate', warnings),
            weightGrams: groupValue(group, 'weightGrams', warnings),
            tags: groupValue(group, 'tags', warnings),
            images: groupValue(group, 'images', warnings),
            audience: groupValue(group, 'audience', warnings),
            returnPolicy: groupValue(group, 'returnPolicy', warnings),
            isFeatured: groupValue(group, 'isFeatured', warnings),
            isActive: groupValue(group, 'isActive', warnings),
          };
          const productData: Prisma.ProductUncheckedUpdateInput = {
            ...(pv.category !== undefined && { categoryId: await findOrCreate('category', pv.category) }),
            ...(pv.brand !== undefined && { brandId: await findOrCreate('brand', pv.brand) }),
            ...(pv.description !== undefined && { description: pv.description }),
            ...(pv.hsnCode !== undefined && { hsnCode: pv.hsnCode }),
            ...(pv.gstRate !== undefined && { gstRate: pv.gstRate }),
            ...(pv.weightGrams !== undefined && { weightGrams: pv.weightGrams }),
            ...(pv.tags !== undefined && { tags: pv.tags }),
            ...(pv.images !== undefined && { images: pv.images }),
            ...(pv.audience !== undefined && { audience: pv.audience }),
            ...(pv.returnPolicy !== undefined && { returnPolicy: pv.returnPolicy }),
            ...(pv.isFeatured !== undefined && { isFeatured: pv.isFeatured }),
            ...(pv.isActive !== undefined && { isActive: pv.isActive }),
          };

          let existingVariants: Awaited<ReturnType<typeof tx.productVariant.findMany>> = [];
          let productChanges: string[] = [];
          if (productId) {
            const current = await tx.product.findUniqueOrThrow({ where: { id: productId } });
            productChanges = Object.entries(productData)
              .filter(([k, v]) => JSON.stringify((current as any)[k]) !== JSON.stringify(v))
              .map(([k]) => k);
            if (current.name !== first.name) productChanges.push('name');
            if (productChanges.length) {
              await tx.product.update({ where: { id: productId }, data: { ...productData, name: first.name } });
              result.summary.productsUpdated++;
            }
            existingVariants = await tx.productVariant.findMany({ where: { productId, NOT: { optionKey: { startsWith: '__retired_' } } }, orderBy: { position: 'asc' } });
          } else {
            const slug = await uniqueSlug(first.name, async (s) => !!(await tx.product.findUnique({ where: { slug: s } })));
            const created = await tx.product.create({
              data: {
                ...(productData as Prisma.ProductUncheckedCreateInput),
                name: first.name,
                slug,
                description: pv.description ?? '',
                images: pv.images ?? [],
                tags: pv.tags ?? [],
                price: 0,
                stock: 0,
              },
            });
            productId = created.id;
            result.summary.productsCreated++;
            if (!pv.images?.length) warnings.push(`"${first.name}" has no photos yet. Add them in the product form (Edit) so it looks right in the shop.`);
          }

          // Variants.
          let nextPosition = existingVariants.reduce((m, v) => Math.max(m, v.position + 1), 0);
          const keyOwner = new Map(existingVariants.map((v) => [v.optionKey, v.id]));
          for (const r of group) {
            const label = variantLabelOf(r.options);
            let match = r.sku ? existingVariants.find((v) => v.sku === r.sku) : undefined;
            if (!match && !r.sku) match = existingVariants.find((v) => v.optionKey === optionKeyOf(r.options));
            if (!match && r.sku) {
              // A new SKU with the same options as an existing variant that has no SKU: give it that SKU.
              const sameOptions = existingVariants.find((v) => v.optionKey === optionKeyOf(r.options) && !v.sku);
              if (sameOptions) match = sameOptions;
            }

            if (match) {
              const options = Object.fromEntries(OPTION_FIELDS.map((f) => [f, r.options[f] ?? match![f]]));
              const optionKey = optionKeyOf(options);
              const owner = keyOwner.get(optionKey);
              if (owner && owner !== match.id) throw new RowError(r.line, `"${r.name}" already has a variant with ${variantLabelOf(options) ?? 'no options'}`);
              const price = r.price ?? match.price;
              const mrp = r.mrp ?? match.comparePrice ?? price;
              if (price > mrp) throw new RowError(r.line, `Price ₹${price} would be more than MRP ₹${mrp}`);
              // No MRP stored and the file's MRP equals the price (as exported): keep it empty.
              const comparePrice = match.comparePrice === null && mrp === price ? null : mrp;
              const expiry = r.expiry === undefined ? match.expiryDate : r.expiry;
              const data = {
                ...options,
                optionKey,
                price,
                comparePrice,
                ...(r.sku !== undefined && { sku: r.sku }),
                ...(r.stock !== undefined && { stock: r.stock }),
                ...(r.cost !== undefined && { wholesalePrice: r.cost }),
                ...(r.batchNo !== undefined && { batchNo: r.batchNo }),
                expiryDate: expiry,
                ...visibilityAfterSave(expiry, match.isActive, match.expiryHidden),
              };
              const changes = Object.entries(data)
                .filter(([k, v]) => {
                  const before = (match as any)[k];
                  return before instanceof Date || v instanceof Date
                    ? (before?.getTime?.() ?? null) !== ((v as Date | null)?.getTime?.() ?? null)
                    : (before ?? null) !== (v ?? null);
                })
                .map(([k]) => (k === 'comparePrice' ? 'mrp' : k === 'wholesalePrice' ? 'cost' : k))
                .filter((k) => k !== 'optionKey');
              if (changes.length) {
                await tx.productVariant.update({ where: { id: match.id }, data });
                keyOwner.delete(match.optionKey);
                keyOwner.set(optionKey, match.id);
                result.summary.variantsUpdated++;
              } else {
                result.summary.unchanged++;
              }
              const merged = [...new Set([...productChanges, ...changes])];
              result.rows.push({ line: r.line, product: r.name, option: variantLabelOf(options), sku: r.sku ?? match.sku, action: merged.length ? 'update' : 'unchanged', changes: merged, expiry: expiry ? formatExpiry(expiry) : null });
              productChanges = []; // report product-level changes once
            } else {
              if (r.sku && (await tx.productVariant.findUnique({ where: { sku: r.sku } }))) {
                throw new RowError(r.line, `SKU ${r.sku} already belongs to another product`);
              }
              const optionKey = optionKeyOf(r.options);
              if (keyOwner.has(optionKey)) throw new RowError(r.line, `"${r.name}" already has a variant with ${label ?? 'no options'}: add a size/colour/flavour/weight or its SKU`);
              const mrp = r.mrp ?? r.price;
              if (mrp === undefined) throw new RowError(r.line, 'New item: MRP (or price) is required');
              const price = r.price ?? mrp;
              const expiry = r.expiry ?? null;
              const created = await tx.productVariant.create({
                data: {
                  productId,
                  ...Object.fromEntries(OPTION_FIELDS.map((f) => [f, r.options[f] ?? null])),
                  optionKey,
                  sku: r.sku ?? null,
                  price,
                  comparePrice: mrp,
                  stock: r.stock ?? 0,
                  wholesalePrice: r.cost ?? 0,
                  batchNo: r.batchNo ?? null,
                  expiryDate: expiry,
                  position: nextPosition++,
                  images: [],
                  ...visibilityAfterSave(expiry, true, false),
                },
              });
              keyOwner.set(optionKey, created.id);
              result.summary.variantsCreated++;
              result.rows.push({ line: r.line, product: r.name, option: label, sku: r.sku ?? null, action: 'create', changes: [], expiry: expiry ? formatExpiry(expiry) : null });
            }
          }

          // A product with several variants needs options on each, as in the product form.
          const finalVariants = await tx.productVariant.findMany({ where: { productId, NOT: { optionKey: { startsWith: '__retired_' } } }, select: { optionKey: true } });
          if (finalVariants.length > 1 && finalVariants.some((v) => v.optionKey === '')) {
            throw new RowError(first.line, `"${first.name}" has several variants, so each needs a size, colour, flavour or weight`);
          }
          await syncProductSummary(tx, [productId]);
        }

        if (opts.dryRun) throw new DryRun();
      },
      { maxWait: 10_000, timeout: 120_000 }
    );
    result.applied = true;
    clearPublicCache();
  } catch (e) {
    if (e instanceof DryRun) return result;
    if (e instanceof RowError) {
      result.errors.push({ line: e.line, message: e.message });
      result.rows = [];
      return result;
    }
    throw e;
  }
  return result;
};

/* --------------------------------- export --------------------------------- */

const exportHeaders = (canSeeCosts: boolean) => HEADER_ORDER.filter((c) => canSeeCosts || c !== 'cost');

const fmtExpiry = (d: Date | null) =>
  d ? `${String(d.getUTCDate()).padStart(2, '0')}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]}-${d.getUTCFullYear()}` : '';

const yesNo = (b: boolean) => (b ? 'yes' : 'no');
const audienceText = (a: Audience | null) => (a ? a[0] + a.slice(1).toLowerCase() : '');
const returnText = (r: ReturnPolicy) => ({ RETURNABLE: 'Returnable', EXCHANGE_ONLY: 'Exchange only', NON_RETURNABLE: 'Non-returnable' })[r];

/** The whole catalog as CSV, one row per variant, in the same format the upload accepts. */
export const exportCatalogCsv = async (canSeeCosts: boolean) => {
  const products = await prisma.product.findMany({
    orderBy: { name: 'asc' },
    include: {
      category: { select: { name: true } },
      brand: { select: { name: true } },
      variants: { where: { NOT: { optionKey: { startsWith: '__retired_' } } }, orderBy: { position: 'asc' } },
    },
  });
  const headers = exportHeaders(canSeeCosts);
  const lines: unknown[][] = [headers];
  for (const p of products) {
    p.variants.forEach((v, i) => {
      const firstRow = i === 0; // product-level details on the first row only, to keep the file readable
      const value: Record<Col, unknown> = {
        product_name: p.name,
        sku: v.sku ?? '',
        category: firstRow ? p.category?.name ?? '' : '',
        brand: firstRow ? p.brand?.name ?? '' : '',
        mrp: v.comparePrice ?? v.price,
        price: v.price,
        cost: v.wholesalePrice,
        stock: v.stock,
        size: v.size ?? '',
        color: v.color ?? '',
        flavor: v.flavor ?? '',
        weight: v.weight ?? '',
        expiry_date: fmtExpiry(v.expiryDate),
        batch_no: v.batchNo ?? '',
        hsn: firstRow ? p.hsnCode ?? '' : '',
        gst_rate: firstRow ? p.gstRate ?? '' : '',
        weight_grams: firstRow ? p.weightGrams ?? '' : '',
        tags: firstRow ? p.tags.join(', ') : '',
        images: firstRow ? p.images.filter((u) => /^https:\/\//.test(u)).join(' | ') : '',
        description: firstRow ? p.description : '',
        audience: firstRow ? audienceText(p.audience) : '',
        return_policy: firstRow ? returnText(p.returnPolicy) : '',
        featured: firstRow ? yesNo(p.isFeatured) : '',
        active: firstRow ? yesNo(p.isActive) : '',
      };
      lines.push(headers.map((h) => value[h]));
    });
  }
  return toCsv(lines);
};

/** Column names plus three example rows, to fill in with Excel or Google Sheets. */
export const templateCsv = (canSeeCosts: boolean) => {
  const headers = exportHeaders(canSeeCosts);
  const examples: Partial<Record<Col, string>>[] = [
    { product_name: 'Example Whey Protein 1kg', sku: 'EX-WHEY-1KG-CHOC', category: 'Supplements', brand: 'Example Brand', mrp: '2999', price: '2499', cost: '1800', stock: '12', flavor: 'Chocolate', expiry_date: '31/03/2027', batch_no: 'B2403', hsn: '21069099', gst_rate: '18', weight_grams: '1200', tags: 'whey, protein', description: 'Delete these example rows before uploading.', return_policy: 'Non-returnable', active: 'yes' },
    { product_name: 'Example Whey Protein 1kg', sku: 'EX-WHEY-1KG-VAN', mrp: '2999', price: '2499', cost: '1800', stock: '8', flavor: 'Vanilla', expiry_date: '03/2027', batch_no: 'B2404' },
    { product_name: 'Example Running Shoe', sku: 'EX-SHOE-9', category: 'Shoes', brand: 'Example Brand', mrp: '3999', price: '2499', cost: '1500', stock: '3', size: '9', color: 'Black', hsn: '6404', gst_rate: '12', weight_grams: '900', audience: 'Men', return_policy: 'Returnable', active: 'yes' },
  ];
  return toCsv([headers, ...examples.map((e) => headers.map((h) => e[h] ?? ''))]);
};
