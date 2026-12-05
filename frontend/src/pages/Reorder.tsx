import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';
import SEO from '@components/layout/SEO';
import { useCartStore } from '@store/cartStore';
import type { Product } from '@typeDefs/product';

/**
 * The "Reorder now" link from a running-low reminder: puts the same items back in the cart and
 * opens it. Works without logging in (the link is signed); checkout asks to log in as usual.
 */
const Reorder: React.FC = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const addItem = useCartStore((s) => s.addItem);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      try {
        const { data } = await axiosInstance.get('/orders/reorder', {
          params: { u: params.get('u'), t: params.get('t'), i: params.get('i') },
          silent: true,
        });
        const rows: { product: Product; variantId: string | null; qty: number }[] = data.data;
        let added = 0;
        let pick: string | null = null;
        for (const r of rows) {
          const variant = r.product.variants?.find((v) => v.id === r.variantId);
          if (variant) {
            addItem(r.product, r.qty, variant);
            added++;
          } else pick ||= r.product.slug || null;
        }
        if (added) {
          toast.success(`${added} ${added === 1 ? 'item' : 'items'} from your last order added to your cart`);
          navigate('/cart', { replace: true });
        } else if (pick) {
          toast('That option is gone. Pick another one.');
          navigate(`/product/${pick}`, { replace: true });
        } else setFailed(true);
      } catch {
        setFailed(true);
      }
    })();
  }, [params, addItem, navigate]);

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-6 pt-28 pb-16">
      <SEO title="Reorder" noindex />
      <div className="max-w-md w-full text-center space-y-4">
        {failed ? (
          <>
            <h1 className="text-2xl font-black uppercase tracking-tight">Couldn't reorder from this link</h1>
            <p className="text-sm text-brand-text-secondary">The items may no longer be sold, or the link is incomplete. Your past orders are in Profile → Buy again.</p>
            <div className="flex justify-center gap-4 text-xs font-black uppercase tracking-widest">
              <Link to="/profile?tab=buy-again" className="text-brand-accent hover:underline">Buy again</Link>
              <Link to="/shop" className="hover:underline">Shop</Link>
            </div>
          </>
        ) : (
          <p className="text-sm text-brand-text-secondary">Adding your items to the cart…</p>
        )}
      </div>
    </div>
  );
};

export default Reorder;
