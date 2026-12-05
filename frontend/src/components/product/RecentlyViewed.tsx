import React, { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import axiosInstance from '@config/axiosInstance';
import ProductCard from '@components/product/ProductCard';
import { useRecentlyViewedStore } from '@store/recentlyViewedStore';
import type { Product } from '@typeDefs/product';
import { cn } from '@utils/cn';

/**
 * "Recently viewed": the products this shopper opened on this device, newest first, as a row that
 * scrolls sideways on phones. Hidden when there is nothing to show.
 */
const RecentlyViewed: React.FC<{ excludeId?: string; className?: string }> = ({ excludeId, className }) => {
  const { ids, keepOnly, clear } = useRecentlyViewedStore();
  const wanted = ids.filter((id) => id !== excludeId).slice(0, 12);

  const { data: products } = useQuery({
    queryKey: ['recently-viewed', wanted.join(',')],
    queryFn: async (): Promise<Product[]> => {
      const { data } = await axiosInstance.get('/products/cards', { params: { ids: wanted.join(',') }, silent: true });
      return data.data;
    },
    enabled: wanted.length > 0,
    staleTime: 60_000,
  });

  // Forget products the shop no longer shows.
  useEffect(() => {
    if (!products) return;
    const missing = wanted.filter((id) => !products.some((p) => p.id === id));
    if (missing.length) keepOnly(ids.filter((id) => !missing.includes(id)));
  }, [products]);

  if (!wanted.length || !products?.length) return null;

  return (
    <section className={cn('mt-24', className)} aria-labelledby="recently-viewed-title">
      <div className="flex items-end justify-between mb-8 gap-4">
        <h2 id="recently-viewed-title" className="text-2xl md:text-3xl font-black font-display italic uppercase tracking-tighter">
          Recently Viewed
        </h2>
        <button onClick={clear} className="text-xs font-black uppercase tracking-widest text-brand-text-muted hover:text-brand-accent transition-colors">
          Clear
        </button>
      </div>
      <div className="flex gap-4 md:gap-6 overflow-x-auto no-scrollbar snap-x snap-mandatory -mx-6 px-6 md:mx-0 md:px-0 pb-2">
        {products.map((p) => (
          <div key={p.id} className="snap-start shrink-0 w-[46%] sm:w-[31%] lg:w-[23%] xl:w-[19%]">
            <ProductCard product={p} />
          </div>
        ))}
      </div>
    </section>
  );
};

export default RecentlyViewed;
