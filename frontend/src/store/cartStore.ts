import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { Product, ProductVariant } from '@typeDefs/product';
import { CartItem } from '@typeDefs/cart';
import { linePrice } from '@utils/variants';

/** Server limit per line (see checkoutSchema in the backend). */
export const MAX_QTY_PER_ITEM = 10;

const sameLine = (item: CartItem, productId: string, variantId?: string) =>
  item.product.id === productId && (item.variant?.id ?? undefined) === (variantId ?? undefined);

const maxFor = (variant?: ProductVariant, product?: Product) =>
  Math.max(1, Math.min(MAX_QTY_PER_ITEM, variant?.stock ?? product?.stock ?? MAX_QTY_PER_ITEM));

interface CartState {
  items: CartItem[];
  addItem: (product: Product, quantity: number, variant?: ProductVariant) => void;
  removeItem: (productId: string, variantId?: string) => void;
  updateQty: (productId: string, quantity: number, variantId?: string) => void;
  clearCart: () => void;
  getTotal: () => number;
  getItemCount: () => number;
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      items: [],
      addItem: (product, quantity, variant) => {
        const items = get().items;
        const index = items.findIndex((item) => sameLine(item, product.id, variant?.id));
        const max = maxFor(variant, product);
        if (index > -1) {
          const newItems = [...items];
          newItems[index] = { ...newItems[index], quantity: Math.min(max, newItems[index].quantity + quantity) };
          set({ items: newItems });
        } else {
          set({ items: [...items, { product, variant, quantity: Math.min(max, quantity) }] });
        }
      },
      removeItem: (productId, variantId) => {
        set({ items: get().items.filter((item) => !sameLine(item, productId, variantId)) });
      },
      updateQty: (productId, quantity, variantId) => {
        set({
          items: get().items.map((item) =>
            sameLine(item, productId, variantId)
              ? { ...item, quantity: Math.max(1, Math.min(maxFor(item.variant, item.product), quantity)) }
              : item
          ),
        });
      },
      clearCart: () => set({ items: [] }),
      getTotal: () => get().items.reduce((acc, item) => acc + linePrice(item) * item.quantity, 0),
      getItemCount: () => get().items.reduce((acc, item) => acc + item.quantity, 0),
    }),
    {
      name: 'apz-cart-storage',
      version: 2,
      storage: createJSONStorage(() => localStorage),
      // v1 carts stored selectedSize/selectedColor instead of a variant. Keep the lines;
      // checkout asks the shopper to pick an option if the product has more than one.
      migrate: (persisted: any) => ({
        ...persisted,
        items: (persisted?.items || []).map(({ selectedSize: _s, selectedColor: _c, ...item }: any) => item),
      }),
    }
  )
);
