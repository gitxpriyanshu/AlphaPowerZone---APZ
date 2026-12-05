import React, { useEffect, useState } from 'react';
import { FiAlertTriangle, FiClock } from 'react-icons/fi';
import axiosInstance from '../../config/axiosInstance';

type Row = {
  variantId: string;
  productId: string;
  productName: string;
  slug: string;
  option: string | null;
  sku: string | null;
  batchNo: string | null;
  stock: number;
  expiryDate: string;
  daysLeft: number;
  hidden: boolean;
};
/** "2026-12-17" → "17 Dec 2026" */
const fullDate = (ymd: string) => new Date(ymd).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

type Report = { minShelfDays: number; alertDays: number; autoHide: boolean; blocked: Row[]; soon: Row[] };

/**
 * Supplement stock that is expired or close to it. `blocked` items can't be ordered
 * (hidden from the shop); `soon` items are still on sale but expire within the alert window.
 * With `hideWhenClear`, nothing is shown when there's nothing to act on.
 */
const ExpiryWatchCard: React.FC<{ hideWhenClear?: boolean; onEdit?: (productId: string) => void; editLabel?: string; refreshKey?: number }> = ({ hideWhenClear, onEdit, editLabel = 'Edit', refreshKey }) => {
  const [r, setR] = useState<Report | null>(null);

  useEffect(() => {
    axiosInstance.get('/products/expiry-report', { silent: true }).then((res) => setR(res.data.data)).catch(() => setR(null));
  }, [refreshKey]);

  if (!r) return null;
  const clear = !r.blocked.length && !r.soon.length;
  if (clear && hideWhenClear) return null;

  const list = (rows: Row[], tone: 'error' | 'warning') => (
    <div className="divide-y divide-brand-border/50">
      {rows.slice(0, 20).map((x) => (
        <div key={x.variantId} className="flex items-center gap-3 py-2.5">
          <div className="flex-1 min-w-0">
            <p className="text-xs font-black uppercase truncate">{x.productName}</p>
            <p className="text-[10px] text-brand-text-muted truncate">
              {[x.option, x.batchNo && `Batch ${x.batchNo}`, `${x.stock} in stock`].filter(Boolean).join(' • ')}
            </p>
          </div>
          <div className="text-right flex-shrink-0">
            <p className={`text-[10px] font-black uppercase ${tone === 'error' ? 'text-brand-error' : 'text-brand-warning'}`}>
              {x.daysLeft < 0 ? 'Expired' : `${x.daysLeft} days`}
            </p>
            <p className="text-[10px] text-brand-text-muted">{fullDate(x.expiryDate)}</p>
          </div>
          {onEdit && (
            <button onClick={() => onEdit(x.productId)} className="flex-shrink-0 px-3 py-2 border border-brand-border rounded-brand-xl text-[9px] font-black uppercase hover:border-brand-accent hover:text-brand-accent">
              {editLabel}
            </button>
          )}
        </div>
      ))}
      {rows.length > 20 && <p className="text-[10px] text-brand-text-muted pt-2">…and {rows.length - 20} more. Export the catalog CSV to see all.</p>}
    </div>
  );

  return (
    <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-5 sm:p-8 mb-6">
      <div className="mb-4">
        <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">Expiry watch</h3>
        <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">Supplement stock by best-before date</p>
      </div>
      {clear ? (
        <p className="text-xs text-brand-text-muted">Nothing expires in the next {r.alertDays} days. Add best-before dates to supplements so this can warn you.</p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {r.blocked.length > 0 && (
            <div>
              <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-brand-error mb-1">
                <FiAlertTriangle /> {r.blocked.length} can't be sold (under {r.minShelfDays} days left)
              </p>
              <p className="text-[10px] text-brand-text-muted mb-2">
                {r.autoHide ? 'Hidden from the shop.' : 'Customers cannot order these.'} Clear the stock, or enter the new batch's date to sell again.
              </p>
              {list(r.blocked, 'error')}
            </div>
          )}
          {r.soon.length > 0 && (
            <div>
              <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-brand-warning mb-1">
                <FiClock /> {r.soon.length} expire within {r.alertDays} days
              </p>
              <p className="text-[10px] text-brand-text-muted mb-2">Still on sale. A discount can help sell them in time.</p>
              {list(r.soon, 'warning')}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ExpiryWatchCard;
