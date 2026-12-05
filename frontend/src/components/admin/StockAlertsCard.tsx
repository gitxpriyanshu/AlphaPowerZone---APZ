import React, { useEffect, useState } from 'react';
import { FiBell } from 'react-icons/fi';
import axiosInstance from '../../config/axiosInstance';

type Row = {
  variantId: string;
  productId: string;
  productName: string;
  slug: string;
  option: string | null;
  sku: string | null;
  stock: number;
  onSale: boolean;
  people: number;
  waitingSince: string;
};
type Report = {
  waiting: Row[];
  peopleWaiting: number;
  last: { days: number; requested: number; notified: number; orders: number; revenue: number };
};

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/**
 * "Customers waiting": out-of-stock items shoppers asked to be told about, most-wanted first,
 * so the owner knows what to restock. Messages go out automatically once stock is added.
 */
const StockAlertsCard: React.FC<{ hideWhenClear?: boolean; onEdit?: (productId: string) => void; editLabel?: string; refreshKey?: number }> = ({ hideWhenClear, onEdit, editLabel = 'Restock', refreshKey }) => {
  const [r, setR] = useState<Report | null>(null);

  useEffect(() => {
    axiosInstance.get('/products/stock-alerts', { silent: true }).then((res) => setR(res.data.data)).catch(() => setR(null));
  }, [refreshKey]);

  if (!r) return null;
  if (!r.waiting.length && hideWhenClear) return null;
  const { last } = r;

  return (
    <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-5 sm:p-8 mb-6">
      <div className="mb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">Customers waiting</h3>
          <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">
            {r.peopleWaiting} back-in-stock request{r.peopleWaiting === 1 ? '' : 's'} • they get a message as soon as you add stock
          </p>
        </div>
        {last.notified > 0 && (
          <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest">
            Last {last.days} days: {last.notified} told • {last.orders} ordered{last.revenue ? ` • ${rupees(last.revenue)}` : ''}
          </p>
        )}
      </div>
      {!r.waiting.length ? (
        <p className="text-xs text-brand-text-muted">Nobody is waiting right now. Shoppers can press "Notify me" on any out-of-stock option.</p>
      ) : (
        <div className="divide-y divide-brand-border/50">
          {r.waiting.slice(0, 20).map((x) => (
            <div key={x.variantId} className="flex items-center gap-3 py-2.5">
              <div className="flex-1 min-w-0">
                <p className="text-xs font-black uppercase truncate">{x.productName}</p>
                <p className="text-[10px] text-brand-text-muted truncate">
                  {[x.option, x.sku, x.stock > 0 ? `${x.stock} in stock: sending soon` : !x.onSale ? 'Hidden from the shop' : 'Out of stock'].filter(Boolean).join(' • ')}
                </p>
              </div>
              <div className="text-right flex-shrink-0">
                <p className="text-sm font-black text-brand-accent flex items-center gap-1 justify-end">
                  <FiBell className="w-3 h-3" /> {x.people}
                </p>
                <p className="text-[10px] text-brand-text-muted">{x.people === 1 ? 'person' : 'people'}</p>
              </div>
              {onEdit && (
                <button onClick={() => onEdit(x.productId)} className="flex-shrink-0 px-3 py-2 border border-brand-border rounded-brand-xl text-[9px] font-black uppercase hover:border-brand-accent hover:text-brand-accent">
                  {editLabel}
                </button>
              )}
            </div>
          ))}
          {r.waiting.length > 20 && <p className="text-[10px] text-brand-text-muted pt-2">…and {r.waiting.length - 20} more items.</p>}
        </div>
      )}
    </div>
  );
};

export default StockAlertsCard;
