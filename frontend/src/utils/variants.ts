import type { Product, ProductVariant } from '@typeDefs/product';

export const OPTION_FIELDS = ['size', 'color', 'flavor', 'weight'] as const;
export type OptionField = (typeof OPTION_FIELDS)[number];
export type Selection = Partial<Record<OptionField, string>>;

export const OPTION_LABELS: Record<OptionField, string> = {
  size: 'Size',
  color: 'Colour',
  flavor: 'Flavour',
  weight: 'Weight',
};

export const activeVariants = (product: Pick<Product, 'variants'>): ProductVariant[] =>
  (product.variants || []).filter((v) => v.isActive !== false);

/** Option types this product actually uses, in display order. */
export const optionFieldsOf = (variants: ProductVariant[]): OptionField[] =>
  OPTION_FIELDS.filter((f) => variants.some((v) => v[f]));

/** Distinct values for one option, in the order the owner listed the variants. */
export const optionValues = (variants: ProductVariant[], field: OptionField): string[] => {
  const seen: string[] = [];
  for (const v of variants) {
    const value = v[field];
    if (value && !seen.includes(value)) seen.push(value);
  }
  return seen;
};

const matches = (v: ProductVariant, selection: Selection, except?: OptionField) =>
  OPTION_FIELDS.every((f) => f === except || !selection[f] || v[f] === selection[f]);

/** The variant exactly matching every option the product uses, if all are chosen. */
export const findVariant = (variants: ProductVariant[], selection: Selection): ProductVariant | undefined => {
  const fields = optionFieldsOf(variants);
  if (fields.some((f) => !selection[f])) return fields.length === 0 ? variants[0] : undefined;
  return variants.find((v) => fields.every((f) => v[f] === selection[f]));
};

/** Can this value still be bought, given the other options already chosen? */
export const isValueAvailable = (variants: ProductVariant[], selection: Selection, field: OptionField, value: string) =>
  variants.some((v) => v[field] === value && v.stock > 0 && matches(v, selection, field));

/** Does any variant exist with this value and the other chosen options (in stock or not)? */
export const isValueValid = (variants: ProductVariant[], selection: Selection, field: OptionField, value: string) =>
  variants.some((v) => v[field] === value && matches(v, selection, field));

/** "Size 9 / Black" style label, or '' for a simple product. */
export const variantLabel = (v?: ProductVariant | null) =>
  v
    ? OPTION_FIELDS.filter((f) => v[f])
        .map((f) => (f === 'size' || f === 'weight' ? `${OPTION_LABELS[f]} ${v[f]}` : v[f]))
        .join(' / ')
    : '';

/** Lowest and highest price among in-stock variants (or all, if none in stock). */
export const priceRange = (product: Pick<Product, 'variants' | 'price'>) => {
  const all = activeVariants(product);
  const pool = all.some((v) => v.stock > 0) ? all.filter((v) => v.stock > 0) : all;
  if (!pool.length) return { min: product.price, max: product.price };
  const prices = pool.map((v) => v.price);
  return { min: Math.min(...prices), max: Math.max(...prices) };
};

/** First in-stock variant's options, used to pre-select something sensible. */
export const defaultSelection = (variants: ProductVariant[]): Selection => {
  const first = variants.find((v) => v.stock > 0) || variants[0];
  if (!first) return {};
  const fields = optionFieldsOf(variants);
  // Pre-select options only when there's a single choice; sizes must be picked by the shopper.
  return Object.fromEntries(
    fields.filter((f) => f !== 'size' && optionValues(variants, f).length >= 1).map((f) => [f, first[f]!])
  );
};

/** Unit price of a cart line: the variant's price, falling back to the product's. */
export const linePrice = (item: { product: Product; variant?: ProductVariant }) =>
  item.variant?.price ?? item.product.price;

/** "2027-03-31T00:00:00.000Z" → "Mar 2027" (dates are stored as calendar days in UTC). */
export const formatBestBefore = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : null;
