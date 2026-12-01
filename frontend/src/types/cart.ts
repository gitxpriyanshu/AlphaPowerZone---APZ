import { Product, ProductVariant } from './product';

export interface CartItem {
  product: Product;
  /** The chosen option. Price and stock come from here. */
  variant?: ProductVariant;
  quantity: number;
}
