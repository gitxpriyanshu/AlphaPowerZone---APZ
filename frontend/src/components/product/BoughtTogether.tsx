import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus, Check, ShoppingCart, BadgePercent } from 'lucide-react';
import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';
import Button from '@components/ui/Button';
import { useCartStore } from '@store/cartStore';
import { imgUrl } from '@utils/image';
import { cn } from '@utils/cn';
import { activeVariants, priceRange, variantLabel } from '@utils/variants';
import type { Product, ProductVariant } from '@typeDefs/product';

interface Together {
  combos: { id: string; name: string; discountPercent: number; products: Product[] }[];
  boughtWith: Product[];
}

const rs = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** In-stock options of a product (what the shopper can pick here). */
const buyable = (p: Product) => activeVariants(p).filter((v) => v.stock > 0);

/**
 * One "buy these together" block: the owner's combo (fixed set, % off) or "Frequently bought
 * together" (from real orders; the shopper can untick items). Products with sizes or flavours get
 * a small picker so everything goes to the cart in one tap.
 */
const Bundle: React.FC<{
  /** Unique on the page, for element ids */
  uid: string;
  title: string;
  percent: number;
  products: Product[];
  /** The product on this page and the option chosen there, if any */
  current: Product;
  currentVariant?: ProductVariant;
  optional: boolean;
}> = ({ uid, title, percent, products, current, currentVariant, optional }) => {
  const addItem = useCartStore((s) => s.addItem);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [ticked, setTicked] = useState<Record<string, boolean>>(() => Object.fromEntries(products.map((p) => [p.id, true])));

  // Follow the option chosen higher up on the page for this product.
  useEffect(() => {
    if (currentVariant) setPicked((s) => ({ ...s, [current.id]: currentVariant.id }));
  }, [current.id, currentVariant]);

  const variantOf = (p: Product): ProductVariant | undefined => {
    const options = buyable(p);
    if (options.length === 1) return options[0];
    return options.find((v) => v.id === picked[p.id]);
  };
  const chosen = products.filter((p) => !optional || ticked[p.id]);
  const unitPrice = (p: Product) => variantOf(p)?.price ?? priceRange(p).min;
  const full = chosen.reduce((n, p) => n + unitPrice(p), 0);
  // Same rule as checkout: whole rupees off each item.
  const pay = full - chosen.reduce((n, p) => n + Math.round((unitPrice(p) * percent) / 100), 0);
  const complete = !optional || chosen.length === products.length;

  const addAll = () => {
    const missing = chosen.find((p) => !variantOf(p));
    if (missing) {
      toast.error(`Choose an option for ${missing.name}`);
      document.getElementById(`bundle-opt-${uid}-${missing.id}`)?.focus();
      return;
    }
    chosen.forEach((p) => addItem(p, 1, variantOf(p)));
    toast.success(
      percent > 0 && complete
        ? `Added ${chosen.length} items. Your ${percent}% combo saving shows in the cart.`
        : `Added ${chosen.length} ${chosen.length === 1 ? 'item' : 'items'} to your cart`
    );
  };

  return (
    <div className="premium-card p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-5">
        <h3 className="text-lg font-black font-display italic uppercase tracking-tight">{title}</h3>
        {percent > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-700 px-2.5 py-1 text-[11px] font-black uppercase tracking-wider">
            <BadgePercent size={13} aria-hidden /> Save {percent}% together
          </span>
        )}
      </div>

      {/* Pictures with + between them */}
      <div className="flex items-center gap-2 sm:gap-3 overflow-x-auto no-scrollbar pb-1 mb-5">
        {products.map((p, i) => (
          <React.Fragment key={p.id}>
            {i > 0 && <Plus size={16} className="shrink-0 text-brand-text-muted" aria-hidden />}
            <Link
              to={`/product/${p.slug}`}
              className={cn(
                'shrink-0 w-20 h-20 sm:w-24 sm:h-24 rounded-brand-lg bg-brand-surface-alt overflow-hidden border border-brand-border transition-opacity',
                optional && !ticked[p.id] && 'opacity-40'
              )}
              aria-label={p.name}
            >
              {p.images?.[0] && <img src={imgUrl(p.images[0], 200)} alt="" loading="lazy" className="w-full h-full object-cover" />}
            </Link>
          </React.Fragment>
        ))}
      </div>

      <ul className="space-y-3 mb-5">
        {products.map((p) => {
          const options = buyable(p);
          const isCurrent = p.id === current.id;
          return (
            <li key={p.id} className="text-sm">
              <div className="flex items-center gap-3">
                {optional ? (
                  <label className={cn('flex items-center gap-2 min-w-0 flex-1', isCurrent ? 'cursor-default' : 'cursor-pointer')}>
                    <input
                      type="checkbox"
                      className="w-4 h-4 accent-brand-accent shrink-0"
                      checked={!!ticked[p.id]}
                      disabled={isCurrent}
                      onChange={(e) => setTicked((s) => ({ ...s, [p.id]: e.target.checked }))}
                    />
                    <span className="truncate font-bold">{isCurrent ? <>This item: {p.name}</> : p.name}</span>
                  </label>
                ) : (
                  <span className="flex items-center gap-2 min-w-0 flex-1">
                    <Check size={16} className="text-brand-accent shrink-0" aria-hidden />
                    {isCurrent ? (
                      <span className="truncate font-bold">This item: {p.name}</span>
                    ) : (
                      <Link to={`/product/${p.slug}`} className="truncate font-bold hover:text-brand-accent">{p.name}</Link>
                    )}
                  </span>
                )}
                <span className="font-black shrink-0">{rs(unitPrice(p))}</span>
              </div>
              {options.length > 1 && (!optional || ticked[p.id]) && (
                <select
                  id={`bundle-opt-${uid}-${p.id}`}
                  aria-label={`Option for ${p.name}`}
                  value={picked[p.id] || ''}
                  onChange={(e) => setPicked((s) => ({ ...s, [p.id]: e.target.value }))}
                  className={cn(
                    'mt-2 ml-6 h-9 w-[calc(100%-1.5rem)] sm:w-72 rounded-brand-md border bg-white px-2 text-xs font-bold',
                    picked[p.id] ? 'border-brand-border' : 'border-brand-accent'
                  )}
                >
                  <option value="">Choose {p.variants?.some((v) => v.size) ? 'size' : 'option'}…</option>
                  {options.map((v) => (
                    <option key={v.id} value={v.id}>
                      {variantLabel(v) || 'Default'} · {rs(v.price)}
                    </option>
                  ))}
                </select>
              )}
            </li>
          );
        })}
      </ul>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-brand-border pt-4">
        <div>
          <p className="text-xs text-brand-text-muted uppercase tracking-widest font-bold">
            {chosen.length} {chosen.length === 1 ? 'item' : 'items'}
          </p>
          <p className="flex items-baseline gap-2">
            <span className="text-2xl font-black italic tracking-tighter">{rs(percent > 0 && complete ? pay : full)}</span>
            {percent > 0 && complete && <span className="text-sm text-brand-text-muted line-through">{rs(full)}</span>}
          </p>
          {percent > 0 && complete && <p className="text-xs font-bold text-emerald-600">You save {rs(full - pay)}</p>}
        </div>
        <Button onClick={addAll} disabled={!chosen.length} className="sm:min-w-[13rem]">
          <ShoppingCart size={16} className="mr-2" />
          {optional && chosen.length < products.length ? `Add ${chosen.length} to cart` : `Add all ${chosen.length} to cart`}
        </Button>
      </div>
    </div>
  );
};

/** Product page: the owner's combos with this product, then what shoppers often buy with it. */
const BoughtTogether: React.FC<{ product: Product; selectedVariant?: ProductVariant }> = ({ product, selectedVariant }) => {
  const { data } = useQuery({
    queryKey: ['together', product.id],
    queryFn: async (): Promise<Together> => {
      const { data } = await axiosInstance.get(`/products/${product.id}/together`, { silent: true });
      return data.data;
    },
    staleTime: 60_000,
  });
  const together = useMemo(() => (data?.boughtWith?.length ? [product, ...data.boughtWith] : []), [data, product]);
  if (!data || (!data.combos.length && !together.length)) return null;

  return (
    <section className="mt-16 space-y-6" aria-label="Buy together">
      {data.combos.map((c) => (
        <Bundle
          key={c.id}
          uid={c.id}
          title={c.name}
          percent={c.discountPercent}
          products={c.products}
          current={product}
          currentVariant={selectedVariant}
          optional={false}
        />
      ))}
      {together.length > 1 && (
        <Bundle
          uid="fbt"
          title="Frequently bought together"
          percent={0}
          products={together}
          current={product}
          currentVariant={selectedVariant}
          optional
        />
      )}
    </section>
  );
};

export default BoughtTogether;
