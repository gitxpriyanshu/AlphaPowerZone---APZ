import React, { useEffect, useState } from 'react';
import { FiCheck, FiX, FiTruck, FiPackage, FiDollarSign } from 'react-icons/fi';
import toast from 'react-hot-toast';
import axiosInstance from '../../config/axiosInstance';

/** Owner screen for return/exchange requests: approve, reject, pickup, receive (restock), refund. */

const STATUSES = ['REQUESTED', 'APPROVED', 'PICKUP_BOOKED', 'RECEIVED', 'REFUNDED', 'EXCHANGED', 'REJECTED', 'CLOSED', 'ALL'];
const REASONS: Record<string, string> = {
  SIZE_ISSUE: 'Size/fit', DAMAGED: 'Damaged', WRONG_ITEM: 'Wrong item', NOT_AS_DESCRIBED: 'Not as described',
  QUALITY_ISSUE: 'Quality', CHANGED_MIND: 'Changed mind', OTHER: 'Other',
};
const btn = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-brand-xl text-[10px] font-black uppercase tracking-widest disabled:opacity-50';

const ReturnsManager: React.FC = () => {
  const [status, setStatus] = useState('REQUESTED');
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [restock, setRestock] = useState<Record<string, boolean>>({});

  const load = () =>
    axiosInstance.get('/returns/admin', { params: { status } }).then((r) => setRows(r.data.data)).catch(() => toast.error('Could not load returns'));
  useEffect(() => {
    load();
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (key: string, fn: () => Promise<any>, msg: string) => {
    setBusy(key);
    try {
      await fn();
      toast.success(msg);
      load();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  const approve = (r: any) => {
    const suggested = r.items.reduce((n: number, i: any) => n + (i.orderItem.price - (i.orderItem.discount || 0) / i.orderItem.qty) * i.qty, 0);
    const amount = r.type === 'RETURN' ? window.prompt('Refund amount (₹). Shipping is not refunded.', String(Math.round(suggested * 100) / 100)) : '';
    if (r.type === 'RETURN' && amount === null) return;
    act(r.id + 'a', () => axiosInstance.post(`/returns/admin/${r.id}/approve`, { refundAmount: amount || undefined }), 'Approved');
  };
  const reject = (r: any) => {
    const note = window.prompt('Reason shown to the customer:');
    if (!note) return;
    act(r.id + 'r', () => axiosInstance.post(`/returns/admin/${r.id}/reject`, { note }), 'Rejected');
  };
  const refund = (r: any) => {
    const online = r.order.paymentMethod === 'ONLINE' && r.order.razorpayPaymentId;
    if (online) {
      if (!window.confirm(`Refund ₹${r.refundAmount} to the customer's original payment via Razorpay?`)) return;
      act(r.id + 'f', () => axiosInstance.post(`/returns/admin/${r.id}/refund`, { method: 'RAZORPAY' }), 'Refund sent');
    } else {
      const reference = window.prompt(`Send ₹${r.refundAmount} to UPI ${r.refundUpi || '(no UPI given)'} first, then enter the UPI/bank reference (UTR):`);
      if (!reference) return;
      act(r.id + 'f', () => axiosInstance.post(`/returns/admin/${r.id}/refund`, { method: 'MANUAL', reference }), 'Refund recorded');
    }
  };

  return (
    <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-5 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <h3 className="text-2xl font-black italic uppercase tracking-tighter">Returns & exchanges</h3>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2 text-[10px] font-black uppercase">
          {STATUSES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
        </select>
      </div>

      <div className="space-y-4">
        {rows.map((r) => (
          <div key={r.id} className="p-4 bg-brand-background/50 border border-brand-border rounded-brand-2xl space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-xs font-black uppercase">
                  {r.type} · {REASONS[r.reason] || r.reason} · <span className="text-brand-accent">{r.status.replace('_', ' ')}</span>
                </p>
                <p className="text-[11px] font-bold text-brand-text-muted">
                  Order #{r.orderId.slice(-8).toUpperCase()} · {r.order.user.name} · {r.order.paymentMethod} · {new Date(r.createdAt).toLocaleDateString('en-IN')}
                </p>
              </div>
              {r.refundAmount != null && <p className="text-xs font-black">Refund ₹{r.refundAmount}</p>}
            </div>

            <ul className="text-xs space-y-1">
              {r.items.map((i: any) => (
                <li key={i.id} className="flex items-center gap-2">
                  {['APPROVED', 'PICKUP_BOOKED'].includes(r.status) && (
                    <input
                      type="checkbox"
                      title="Put back into stock when received"
                      checked={restock[i.id] ?? true}
                      onChange={(e) => setRestock((x) => ({ ...x, [i.id]: e.target.checked }))}
                    />
                  )}
                  <span>
                    {i.orderItem.product.name}{i.orderItem.variantLabel ? ` (${i.orderItem.variantLabel})` : ''} × {i.qty}
                    {i.restocked && <span className="text-emerald-600 font-bold"> · restocked</span>}
                  </span>
                </li>
              ))}
            </ul>
            {['APPROVED', 'PICKUP_BOOKED'].includes(r.status) && <p className="text-[10px] text-brand-text-muted">Ticked items go back into stock when you mark the parcel received.</p>}
            {r.comment && <p className="text-xs italic">“{r.comment}”</p>}
            {r.images?.length > 0 && (
              <div className="flex gap-2">{r.images.map((src: string) => <a key={src} href={src} target="_blank" rel="noreferrer"><img src={src} alt="" className="w-14 h-14 rounded object-cover" /></a>)}</div>
            )}
            {r.refundUpi && <p className="text-xs">Refund UPI: <span className="font-mono select-all">{r.refundUpi}</span></p>}
            {r.awbCode && <p className="text-xs">Pickup: {r.courierName} · AWB <span className="font-mono">{r.awbCode}</span></p>}
            {r.exchangeOrder && <p className="text-xs">Replacement order #{r.exchangeOrder.id.slice(-8).toUpperCase()} · {r.exchangeOrder.status} (ship it from Orders)</p>}
            {r.refunds?.map((f: any) => <p key={f.id} className="text-xs text-emerald-600 font-bold">Refunded ₹{f.amount} · {f.method} · {f.status}{f.reference ? ` · ${f.reference}` : ''}</p>)}
            {r.ownerNote && <p className="text-xs text-brand-text-muted">Note: {r.ownerNote}</p>}

            <div className="flex flex-wrap gap-2">
              {r.status === 'REQUESTED' && (
                <>
                  <button disabled={!!busy} onClick={() => approve(r)} className={`${btn} bg-brand-accent text-brand-background`}><FiCheck /> Approve</button>
                  <button disabled={!!busy} onClick={() => reject(r)} className={`${btn} border border-brand-error/40 text-brand-error`}><FiX /> Reject</button>
                </>
              )}
              {r.status === 'APPROVED' && (
                <button disabled={!!busy} onClick={() => act(r.id + 'p', () => axiosInstance.post(`/returns/admin/${r.id}/pickup`), 'Pickup booked')} className={`${btn} border border-brand-border`}><FiTruck /> Book pickup</button>
              )}
              {['APPROVED', 'PICKUP_BOOKED'].includes(r.status) && (
                <button
                  disabled={!!busy}
                  onClick={() => window.confirm(r.type === 'EXCHANGE' ? 'Parcel received? A free replacement order will be created.' : 'Parcel received?') &&
                    act(r.id + 'v', () => axiosInstance.post(`/returns/admin/${r.id}/received`, { restock: r.items.filter((i: any) => restock[i.id] ?? true).map((i: any) => i.id) }), 'Marked received')}
                  className={`${btn} border border-brand-border`}
                >
                  <FiPackage /> Received
                </button>
              )}
              {r.type === 'RETURN' && ['APPROVED', 'PICKUP_BOOKED', 'RECEIVED'].includes(r.status) && (
                <button disabled={!!busy} onClick={() => refund(r)} className={`${btn} bg-emerald-600 text-white`}><FiDollarSign /> Refund</button>
              )}
            </div>
          </div>
        ))}
        {!rows.length && <p className="text-center text-xs text-brand-text-muted py-8">Nothing here.</p>}
      </div>
    </div>
  );
};

export default ReturnsManager;
