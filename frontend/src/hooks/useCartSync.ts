import { useEffect, useRef } from 'react';
import axiosInstance from '@config/axiosInstance';
import { useAuthStore } from '@store/authStore';
import { useCartStore, MAX_QTY_PER_ITEM } from '@store/cartStore';
import type { CartItem } from '@typeDefs/cart';
import { activeVariants } from '@utils/variants';

/**
 * Keeps a logged-in customer's cart saved on the server, so it follows them to other devices
 * and so we can send a reminder if they leave without ordering.
 *  - On login: the saved cart and this device's cart are merged (higher quantity wins).
 *  - After that: every change is saved a moment later.
 * Guests are unaffected: their cart stays on this device only.
 */

const SAVE_DELAY_MS = 1500;

const variantIdOf = (item: CartItem) => {
  if (item.variant?.id) return item.variant.id;
  // Carts saved before variants existed: fine only when there is exactly one option.
  const vs = activeVariants(item.product);
  return vs.length === 1 ? vs[0].id : null;
};

const toPayload = (items: CartItem[]) =>
  items
    .map((i) => ({ variantId: variantIdOf(i), qty: Math.max(1, Math.min(MAX_QTY_PER_ITEM, i.quantity)) }))
    .filter((l): l is { variantId: string; qty: number } => !!l.variantId);

/**
 * Owner/staff screens send the staff token, not the customer's, so the customer cart can't be
 * reached there (it would answer 401 and sign the owner out). Skip syncing on those screens.
 */
const inOwnerArea = () => window.location.pathname.startsWith('/owner');

const save = async (items: CartItem[]) => {
  if (inOwnerArea()) return;
  // Quiet: a failed background save must not show the customer an error toast.
  await axiosInstance.put('/cart', { items: toPayload(items) }, { silent: true }).catch(() => undefined);
};

const merge = (local: CartItem[], remote: CartItem[]) => {
  const out = [...local];
  for (const r of remote) {
    if (!r.variant) continue;
    const i = out.findIndex((l) => variantIdOf(l) === r.variant!.id);
    const max = Math.max(1, Math.min(MAX_QTY_PER_ITEM, r.variant.stock || MAX_QTY_PER_ITEM));
    if (i === -1) {
      if (r.variant.stock > 0) out.push({ product: r.product, variant: r.variant, quantity: Math.min(max, r.quantity) });
    } else if (r.quantity > out[i].quantity) {
      out[i] = { ...out[i], quantity: Math.min(max, r.quantity) };
    }
  }
  return out;
};

export const useCartSync = () => {
  const token = useAuthStore((s) => s.token);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const syncedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated || !token) {
      syncedFor.current = null;
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: (() => void) | undefined;

    const start = async () => {
      // Merge once per login, before we start saving (so we never overwrite the saved cart first).
      if (syncedFor.current !== token) {
        if (inOwnerArea()) return; // merged next time the shop is opened
        try {
          const { data } = await axiosInstance.get('/cart', { silent: true });
          if (cancelled) return;
          const local = useCartStore.getState().items;
          const merged = merge(local, data?.data?.items || []);
          if (merged.length !== local.length || merged.some((m, i) => m.quantity !== local[i]?.quantity)) {
            useCartStore.setState({ items: merged });
          }
          await save(merged);
          syncedFor.current = token;
        } catch {
          return; // offline / server asleep: try again next time the app loads
        }
      }
      if (cancelled) return;
      unsubscribe = useCartStore.subscribe((state, prev) => {
        if (state.items === prev.items) return;
        clearTimeout(timer);
        timer = setTimeout(() => save(useCartStore.getState().items), SAVE_DELAY_MS);
      });
    };
    start();

    return () => {
      cancelled = true;
      clearTimeout(timer);
      unsubscribe?.();
    };
  }, [isAuthenticated, token]);
};

/** Mount once inside the app. */
export const CartSync = () => {
  useCartSync();
  return null;
};
