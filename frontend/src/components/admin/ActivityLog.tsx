import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import axiosInstance from '../../config/axiosInstance';

/** Owner screen: who changed what, newest first. */

/** Readable names for the admin actions that are logged. */
const ACTIONS: [RegExp, string][] = [
  [/^login$/, 'Logged in'],
  [/^login\.failed$/, 'Failed login attempt'],
  [/^POST \/products$/, 'Added a product'],
  [/^PUT \/products\/:id$/, 'Edited a product'],
  [/^PUT \/products\/reassign-products$/, 'Moved products between categories'],
  [/^(POST|PUT|DELETE) \/products\/categories/, 'Changed a category'],
  [/^(POST|PUT|DELETE) \/products\/brands/, 'Changed a brand'],
  [/^POST \/uploads\/image$/, 'Uploaded a photo'],
  [/^PATCH \/orders\/:id\/status$/, 'Changed an order status'],
  [/^POST \/orders\/:id\/refund$/, 'Refunded an order'],
  [/^POST \/logistics\/orders\/:id\/ship$/, 'Booked a courier'],
  [/^POST \/logistics\/orders\/:id\/cancel-shipment$/, 'Cancelled a courier booking'],
  [/^POST \/logistics\/orders\/:id\/refresh-tracking$/, 'Refreshed tracking'],
  [/^POST \/returns\/admin\/:id\/approve$/, 'Approved a return'],
  [/^POST \/returns\/admin\/:id\/reject$/, 'Rejected a return'],
  [/^POST \/returns\/admin\/:id\/pickup$/, 'Booked a return pickup'],
  [/^POST \/returns\/admin\/:id\/received$/, 'Received a return'],
  [/^POST \/returns\/admin\/:id\/refund$/, 'Refunded a return'],
  [/^(POST|PUT|DELETE) \/coupons/, 'Changed a coupon'],
  [/^(POST|PUT|DELETE) \/size-charts/, 'Changed a size chart'],
  [/^(POST|PUT|PATCH|DELETE) \/combos/, 'Changed a combo'],
  [/^PUT \/rewards\/admin\/settings$/, 'Changed reward point settings'],
  [/^POST \/rewards\/admin\/adjust$/, 'Changed a customer\'s points'],
  [/^POST \/gift-cards\/admin\/issue$/, 'Gave a gift card'],
  [/^POST \/gift-cards\/admin\/:id\/resend$/, 'Re-sent a gift card (new code)'],
  [/^POST \/gift-cards\/admin\/:id\/void$/, 'Cancelled a gift card'],
  [/^PATCH \/questions\/admin\/:id$/, 'Answered or hid a product question'],
  [/^DELETE \/questions\/admin\/:id$/, 'Deleted a product question'],
  [/^POST \/owners\/staff$/, 'Added staff'],
  [/^PUT \/owners\/staff\/:id$/, 'Changed staff role/access'],
  [/^POST \/owners\/staff\/:id\/reset-password$/, 'Reset a staff password'],
  [/^POST \/owners\/change-password$/, 'Changed own password'],
];
const describe = (action: string) => ACTIONS.find(([re]) => re.test(action))?.[1] || action;

const ActivityLog: React.FC = () => {
  const [rows, setRows] = useState<any[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const load = async (before?: string) => {
    try {
      const { data } = await axiosInstance.get('/owners/audit', { params: { before, action: filter || undefined } });
      setRows((r) => (before ? [...r, ...data.data.rows] : data.data.rows));
      setNext(data.data.next);
    } catch {
      toast.error('Could not load the activity log');
    }
  };
  useEffect(() => {
    load();
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-5 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <h3 className="text-2xl font-black italic uppercase tracking-tighter">Activity</h3>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} className="bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2 text-[10px] font-black uppercase">
          <option value="">Everything</option>
          <option value="login">Logins</option>
          <option value="/orders">Orders</option>
          <option value="/products">Products</option>
          <option value="/returns">Returns</option>
          <option value="refund">Refunds</option>
          <option value="/coupons">Coupons</option>
          <option value="/questions">Product questions</option>
          <option value="/size-charts">Size charts</option>
          <option value="/combos">Combos</option>
          <option value="/rewards">Rewards</option>
          <option value="/gift-cards">Gift cards</option>
          <option value="/owners/staff">Staff</option>
        </select>
      </div>
      <ul className="divide-y divide-brand-border/60">
        {rows.map((r) => (
          <li key={r.id} className="py-3 text-xs">
            <button className="w-full text-left flex flex-wrap items-baseline gap-x-3 gap-y-1" onClick={() => setOpen(open === r.id ? null : r.id)}>
              <span className="font-mono text-brand-text-muted w-36 shrink-0">
                {new Date(r.createdAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
              </span>
              <span className={`font-black ${r.action === 'login.failed' ? 'text-brand-error' : ''}`}>{describe(r.action)}</span>
              <span className="text-brand-text-muted break-all">
                {r.actorEmail}{r.actorRole ? ` (${r.actorRole.toLowerCase()})` : ''}{r.entityId ? ` · #${r.entityId.slice(-8).toUpperCase()}` : ''}
              </span>
            </button>
            {open === r.id && (
              <pre className="mt-2 p-3 bg-brand-background rounded-brand-xl overflow-x-auto text-[10px] whitespace-pre-wrap break-all">
                {r.action}{'\n'}IP: {r.ip || '-'}{'\n'}{r.details ? JSON.stringify(r.details, null, 2) : ''}
              </pre>
            )}
          </li>
        ))}
        {!rows.length && <li className="py-8 text-center text-xs text-brand-text-muted">No activity yet.</li>}
      </ul>
      {next && (
        <button onClick={() => load(next)} className="mt-4 w-full py-3 border border-brand-border rounded-brand-xl text-[10px] font-black uppercase tracking-widest">
          Load older
        </button>
      )}
    </div>
  );
};

export default ActivityLog;
