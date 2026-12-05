export type Audience = 'MEN' | 'WOMEN' | 'BOYS' | 'GIRLS' | 'UNISEX';

export interface Brand {
  id: string;
  name: string;
  slug: string;
  logo?: string | null;
  description?: string | null;
  isActive?: boolean;
  _count?: { products: number };
}

/** One buyable option of a product (size / colour / flavour / weight) with its own price and stock. */
export interface ProductVariant {
  id: string;
  productId?: string;
  sku?: string | null;
  size?: string | null;
  color?: string | null;
  flavor?: string | null;
  weight?: string | null;
  price: number;
  /** MRP */
  comparePrice?: number | null;
  /** Owner only */
  wholesalePrice?: number;
  stock: number;
  images: string[];
  isActive?: boolean;
  position?: number;
  /** Best-before date of the stock on hand (ISO date), supplements only */
  expiryDate?: string | null;
  batchNo?: string | null;
  /** Owner only: hidden automatically because the stock is close to expiry */
  expiryHidden?: boolean;
}

export interface CategoryRef {
  id: string;
  name: string;
  slug: string;
  parentId?: string | null;
  /** How long one unit lasts (days), for reorder reminders */
  reorderDays?: number | null;
}

export interface Product {
  id: string;
  name: string;
  slug?: string;
  description: string;
  /** Lowest variant price */
  price: number;
  comparePrice?: number;
  discount?: number;
  images: string[];
  category: CategoryRef | null;
  categoryId?: string | null;
  brand?: Pick<Brand, 'id' | 'name' | 'slug' | 'logo'> | null;
  brandId?: string | null;
  audience?: Audience | null;
  /** Total stock across variants */
  stock: number;
  avgRating: number;
  reviewCount: number;
  tags: string[];
  isFeatured?: boolean;
  isActive?: boolean;
  variants?: ProductVariant[];
  specs?: Record<string, string> | null;
  hsnCode?: string | null;
  gstRate?: number | null;
  /** How long one unit lasts (days); null = the category's */
  reorderDays?: number | null;
  weightGrams?: number | null;
  createdAt: string;
  updatedAt: string;
}

export const AUDIENCE_LABELS: Record<Audience, string> = {
  MEN: 'Men',
  WOMEN: 'Women',
  BOYS: 'Boys',
  GIRLS: 'Girls',
  UNISEX: 'Unisex',
};
