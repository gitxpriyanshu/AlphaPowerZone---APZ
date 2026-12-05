import React from 'react';
import { Link } from 'react-router-dom';
import { BadgePercent, Plus } from 'lucide-react';
import toast from 'react-hot-toast';
import { useCartStore } from '@store/cartStore';
import { imgUrl } from '@utils/image';
import { activeVariants } from '@utils/variants';
import type { ComboCheck } from '@hooks/useComboCheck';

/** "Add Creatine to complete Muscle Starter and save ₹300": combos one product away. */
const ComboNudges: React.FC<{ nearly: ComboCheck['nearly'] }> = ({ nearly }) => {
  const addItem = useCartStore((s) => s.addItem);
  if (!nearly.length) return null;

  return (
    <div className="space-y-3">
      {nearly.map((n) => {
        const options = activeVariants(n.product).filter((v) => v.stock > 0);
        const single = options.length === 1 ? options[0] : undefined;
        return (
          <div key={n.id} className="flex items-center gap-4 rounded-brand-xl border border-dashed border-emerald-300 bg-emerald-50/60 p-4">
            <div className="w-14 h-14 shrink-0 rounded-brand-md bg-white overflow-hidden border border-brand-border">
              {n.product.images?.[0] && <img src={imgUrl(n.product.images[0], 120)} alt="" loading="lazy" className="w-full h-full object-cover" />}
            </div>
            <div className="min-w-0 flex-1 text-sm">
              <p className="flex items-center gap-1.5 font-black text-emerald-700">
                <BadgePercent size={15} aria-hidden /> Save ₹{Math.round(n.saving).toLocaleString('en-IN')} with {n.name}
              </p>
              <p className="text-brand-text-secondary line-clamp-2">
                Add <b className="text-brand-text-primary">{n.product.name}</b> to get {n.discountPercent}% off the combo
              </p>
            </div>
            {single ? (
              <button
                onClick={() => {
                  addItem(n.product, 1, single);
                  toast.success(`${n.product.name} added. Combo saving applied.`);
                }}
                className="shrink-0 inline-flex items-center gap-1 rounded-full bg-brand-text-primary text-white px-4 py-2 text-xs font-black uppercase tracking-wider hover:bg-brand-accent transition-colors"
              >
                <Plus size={14} aria-hidden /> Add
              </button>
            ) : (
              <Link
                to={`/product/${n.product.slug}`}
                className="shrink-0 rounded-full border border-brand-text-primary px-4 py-2 text-xs font-black uppercase tracking-wider hover:bg-brand-text-primary hover:text-white transition-colors"
              >
                Choose
              </Link>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default ComboNudges;
