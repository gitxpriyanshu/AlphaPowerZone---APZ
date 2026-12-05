import { useQuery, keepPreviousData } from '@tanstack/react-query';
import axiosInstance from '@config/axiosInstance';
import type { CartItem } from '@typeDefs/cart';
import type { Product } from '@typeDefs/product';

export interface ComboCheck {
  comboDiscount: number;
  combos: { id: string; name: string; discountPercent: number; sets: number; saving: number }[];
  nearly: { id: string; name: string; discountPercent: number; saving: number; product: Product }[];
}

const EMPTY: ComboCheck = { comboDiscount: 0, combos: [], nearly: [] };

/**
 * Combo savings for the cart, worked out by the server from its own prices (checkout prices it
 * again). Also the combos that are one product away, for a gentle "add this and save" nudge.
 */
export const useComboCheck = (items: CartItem[]) => {
  const cartItems = items.map((i) => ({ productId: i.product.id, variantId: i.variant?.id, qty: i.quantity }));
  const key = cartItems.map((i) => `${i.productId}:${i.variantId}:${i.qty}`).join('|');
  const { data } = useQuery({
    queryKey: ['combo-check', key],
    queryFn: async (): Promise<ComboCheck> => {
      const { data } = await axiosInstance.post('/combos/check', { cartItems }, { silent: true });
      return data.data;
    },
    enabled: cartItems.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  return cartItems.length ? data || EMPTY : EMPTY;
};
