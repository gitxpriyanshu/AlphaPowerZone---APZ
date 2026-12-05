import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { RotateCcw, ShoppingCart } from 'lucide-react';
import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';
import { useCartStore } from '@store/cartStore';
import { imgUrl } from '@utils/image';
import { variantLabel } from '@utils/variants';
import type { Product } from '@typeDefs/product';

export interface BuyAgainRow {
  productId: string;
  variantId: string | null;
  lastOrderedAt: string;
  times: number;
  /** When it is likely running low (refill products only) */
  runsLowAt: string | null;
  product: Product;
}

export const useBuyAgain = (enabled = true) =>
  useQuery({
    queryKey: ['buy-again'],
    queryFn: async (): Promise<BuyAgainRow[]> => (await axiosInstance.get('/orders/buy-again', { silent: true })).data.data,
    enabled,
    staleTime: 60_000,
  });

const date = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** Profile → Buy again: everything bought before, with today's price, one tap back to the cart. */
const BuyAgain: React.FC = () => {
  const { data: rows, isLoading } = useBuyAgain();
  const addItem = useCartStore((s) => s.addItem);

  const runningLow = (r: BuyAgainRow) => !!r.runsLowAt && new Date(r.runsLowAt).getTime() <= Date.now() + 7 * 24 * 60 * 60 * 1000;
  const sorted = [...(rows || [])].sort((a, b) => Number(runningLow(b)) - Number(runningLow(a)));

  const add = (r: BuyAgainRow) => {
    const variant = r.product.variants?.find((v) => v.id === r.variantId);
    if (!variant || variant.stock <= 0) return;
    addItem(r.product, 1, variant);
    toast.success(`${r.product.name} added to cart`);
  };

  return (
    <div className="space-y-6">
      <h3 className="text-3xl sm:text-4xl font-black font-display italic uppercase tracking-tighter">Buy Again</h3>
      {isLoading ? (
        <p className="text-sm text-brand-text-muted">Loading…</p>
      ) : !sorted.length ? (
        <div className="py-16 text-center space-y-4">
          <RotateCcw size={40} className="mx-auto text-brand-text-muted opacity-30" />
          <p className="text-brand-text-secondary font-bold">Things you buy will show here, so you can reorder in one tap.</p>
          <Link to="/shop" className="inline-block text-xs font-black uppercase tracking-widest text-brand-accent hover:underline">Start shopping</Link>
        </div>
      ) : (
        <ul className="space-y-3">
          {sorted.map((r) => {
            const variant = r.product.variants?.find((v) => v.id === r.variantId);
            const inStock = !!variant && variant.stock > 0;
            return (
              <li key={r.variantId || r.productId} className="premium-card p-4 flex items-center gap-4">
                <Link to={`/product/${r.product.slug}`} className="w-16 h-16 sm:w-20 sm:h-20 shrink-0 rounded-brand-lg overflow-hidden bg-brand-surface-alt">
                  {r.product.images?.[0] && <img src={imgUrl(r.product.images[0], 200)} alt="" loading="lazy" className="w-full h-full object-cover" />}
                </Link>
                <div className="min-w-0 flex-1">
                  <Link to={`/product/${r.product.slug}`} className="block font-bold truncate hover:text-brand-accent">{r.product.name}</Link>
                  {variant && variantLabel(variant) && <p className="text-xs text-brand-text-muted truncate">{variantLabel(variant)}</p>}
                  <p className="text-[11px] text-brand-text-muted mt-0.5">
                    {r.times > 1 ? `Bought ${r.times} times · ` : ''}Last ordered {date(r.lastOrderedAt)}
                  </p>
                  {runningLow(r) && (
                    <span className="inline-block mt-1 whitespace-nowrap rounded-full bg-amber-50 text-amber-700 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider">Probably running low</span>
                  )}
                </div>
                <div className="shrink-0 flex flex-col items-end gap-2">
                  <span className="font-black">₹{(variant?.price ?? r.product.price).toLocaleString('en-IN')}</span>
                  {inStock ? (
                    <button
                      onClick={() => add(r)}
                      aria-label={`Add ${r.product.name} to cart`}
                      className="inline-flex items-center gap-1.5 rounded-full bg-brand-text-primary text-white px-4 py-2 text-[10px] font-black uppercase tracking-widest hover:bg-brand-accent transition-colors"
                    >
                      <ShoppingCart size={13} aria-hidden /> Add
                    </button>
                  ) : (
                    <Link to={`/product/${r.product.slug}`} className="text-[10px] font-black uppercase tracking-widest text-brand-accent hover:underline">
                      {variant ? 'Out of stock' : 'Choose option'}
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default BuyAgain;
