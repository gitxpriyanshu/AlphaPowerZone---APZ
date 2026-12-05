import React from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import type { Product } from '@typeDefs/product';
import { useCartStore } from '@store/cartStore';
import { activeVariants, priceRange } from '@utils/variants';
import { imgUrl } from '@utils/image';

/**
 * In-stock APZ products that match one supplement in the AI plan.
 * One-option products go straight to the cart; products with flavours/sizes open the product page.
 */
const PlanProductPicks: React.FC<{ products: Product[]; fallbackSearch: string }> = ({ products, fallbackSearch }) => {
  const addToCart = useCartStore((s) => s.addItem);

  if (!products?.length) {
    return (
      <Link
        to={`/shop?search=${encodeURIComponent(fallbackSearch)}`}
        className="block text-center border border-brand-border rounded-brand-xl py-3 text-[11px] font-black uppercase tracking-widest hover:border-brand-accent hover:text-brand-accent transition-colors"
      >
        Search the shop
      </Link>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted">In stock at APZ</p>
      {products.map((p) => {
        const variants = activeVariants(p);
        const inStock = variants.filter((v) => v.stock > 0);
        const single = variants.length === 1 && inStock.length === 1;
        const { min, max } = priceRange(p);
        const price = min === max ? `₹${min.toLocaleString('en-IN')}` : `₹${min.toLocaleString('en-IN')}+`;
        return (
          <div key={p.id} className="flex items-center gap-3 p-2 rounded-brand-xl border border-brand-border bg-white">
            <Link to={`/product/${p.slug}`} className="shrink-0">
              <img
                src={imgUrl(p.images?.[0], 160) || '/images/placeholder.jpg'}
                alt={p.name}
                width={56}
                height={56}
                loading="lazy"
                className="w-14 h-14 rounded-brand-lg object-cover bg-brand-surface-alt"
              />
            </Link>
            <div className="flex-1 min-w-0">
              <Link to={`/product/${p.slug}`} className="block text-xs font-bold leading-snug line-clamp-2 hover:text-brand-accent">
                {p.name}
              </Link>
              <p className="text-xs font-black font-mono mt-0.5">
                {price}
                {p.comparePrice && p.comparePrice > min ? <s className="ml-1.5 font-normal text-brand-text-muted">₹{p.comparePrice.toLocaleString('en-IN')}</s> : null}
              </p>
            </div>
            {single ? (
              <button
                type="button"
                onClick={() => {
                  addToCart(p, 1, inStock[0]);
                  toast.success('Added to cart');
                }}
                className="shrink-0 bg-brand-text-primary text-white rounded-brand-lg px-3 py-2 text-[10px] font-black uppercase tracking-wider"
              >
                Add
              </button>
            ) : (
              <Link to={`/product/${p.slug}`} className="shrink-0 border border-brand-border rounded-brand-lg px-3 py-2 text-[10px] font-black uppercase tracking-wider">
                Options
              </Link>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default PlanProductPicks;
