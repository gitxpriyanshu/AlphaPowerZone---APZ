import React, { useEffect, useState } from 'react';
import { FiPlus, FiTrash2, FiEdit2, FiX } from 'react-icons/fi';
import toast from 'react-hot-toast';
import axiosInstance from '../../config/axiosInstance';

/** Owner screen to create and manage discount coupons. */
type Coupon = {
  id: string;
  code: string;
  description?: string | null;
  type: 'PERCENT' | 'FLAT';
  value: number;
  maxDiscount?: number | null;
  minOrderValue: number;
  startsAt?: string | null;
  endsAt?: string | null;
  usageLimit?: number | null;
  perUserLimit: number;
  firstOrderOnly: boolean;
  isActive: boolean;
  uses?: number;
  totalDiscount?: number;
};

const blank = { code: '', description: '', type: 'PERCENT', value: '10', maxDiscount: '', minOrderValue: '0', startsAt: '', endsAt: '', usageLimit: '', perUserLimit: '1', firstOrderOnly: false, isActive: true };
const input = 'w-full bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2.5 text-xs font-bold focus:border-brand-accent outline-none';
const label = 'text-[10px] font-black uppercase tracking-widest text-brand-text-muted';
const day = (d?: string | null) => (d ? new Date(d).toISOString().slice(0, 10) : '');

const CouponManager: React.FC = () => {
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [form, setForm] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  const load = () => axiosInstance.get('/coupons').then((r) => setCoupons(r.data.data)).catch(() => toast.error('Could not load coupons'));
  useEffect(() => {
    load();
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const payload = {
      code: form.code,
      description: form.description || null,
      type: form.type,
      value: Number(form.value),
      maxDiscount: form.maxDiscount === '' ? null : Number(form.maxDiscount),
      minOrderValue: Number(form.minOrderValue || 0),
      startsAt: form.startsAt || null,
      endsAt: form.endsAt ? `${form.endsAt}T23:59:59+05:30` : null,
      usageLimit: form.usageLimit === '' ? null : Number(form.usageLimit),
      perUserLimit: Number(form.perUserLimit || 1),
      firstOrderOnly: !!form.firstOrderOnly,
      isActive: !!form.isActive,
    };
    try {
      if (form.id) await axiosInstance.put(`/coupons/${form.id}`, payload);
      else await axiosInstance.post('/coupons', payload);
      toast.success(form.id ? 'Coupon updated' : 'Coupon created');
      setForm(null);
      load();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not save the coupon');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (c: Coupon) => {
    if (!window.confirm(`Delete coupon ${c.code}? If it was used, it will be switched off instead.`)) return;
    try {
      const r = await axiosInstance.delete(`/coupons/${c.id}`);
      toast.success(r.data.message);
      load();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not delete');
    }
  };

  const describe = (c: Coupon) =>
    `${c.type === 'PERCENT' ? `${c.value}% off${c.maxDiscount ? ` (max ₹${c.maxDiscount})` : ''}` : `₹${c.value} off`}${c.minOrderValue ? ` · min ₹${c.minOrderValue}` : ''}${c.firstOrderOnly ? ' · first order' : ''}`;

  return (
    <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-5 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h3 className="text-2xl font-black italic uppercase tracking-tighter">Coupons</h3>
          <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">Customers enter these at checkout</p>
        </div>
        <button onClick={() => setForm({ ...blank })} className="bg-brand-accent text-brand-background px-5 py-3 rounded-brand-xl text-[10px] font-black uppercase tracking-widest flex items-center gap-2">
          <FiPlus /> New coupon
        </button>
      </div>

      <div className="space-y-3">
        {coupons.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center gap-3 p-4 bg-brand-background/50 border border-brand-border rounded-brand-2xl">
            <div className="flex-1 min-w-[180px]">
              <p className={`font-mono font-black ${c.isActive ? '' : 'line-through text-brand-text-muted'}`}>{c.code}</p>
              <p className="text-[11px] font-bold text-brand-text-muted">{describe(c)}</p>
              {(c.startsAt || c.endsAt) && <p className="text-[10px] text-brand-text-muted">{day(c.startsAt) || '…'} → {day(c.endsAt) || '…'}</p>}
            </div>
            <p className="text-[11px] font-black">
              {c.uses ?? 0}{c.usageLimit ? `/${c.usageLimit}` : ''} uses · ₹{Math.round(c.totalDiscount || 0).toLocaleString('en-IN')} given
            </p>
            <button aria-label="Edit" className="p-2 text-brand-text-muted hover:text-brand-accent" onClick={() => setForm({ ...c, description: c.description || '', maxDiscount: c.maxDiscount ?? '', usageLimit: c.usageLimit ?? '', startsAt: day(c.startsAt), endsAt: day(c.endsAt), value: String(c.value), minOrderValue: String(c.minOrderValue), perUserLimit: String(c.perUserLimit) })}>
              <FiEdit2 />
            </button>
            <button aria-label="Delete" className="p-2 text-brand-text-muted hover:text-brand-error" onClick={() => remove(c)}>
              <FiTrash2 />
            </button>
          </div>
        ))}
        {!coupons.length && <p className="text-center text-xs text-brand-text-muted py-8">No coupons yet.</p>}
      </div>

      {form && (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/50 sm:p-4">
          <form onSubmit={save} className="bg-brand-surface-alt w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-brand-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-lg font-black italic uppercase">{form.id ? 'Edit coupon' : 'New coupon'}</h4>
              <button type="button" onClick={() => setForm(null)} aria-label="Close"><FiX /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 col-span-2"><span className={label}>Code</span><input required className={`${input} font-mono uppercase`} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="WELCOME10" /></label>
              <label className="space-y-1 col-span-2"><span className={label}>Shown to customer (optional)</span><input className={input} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="10% off your first order" /></label>
              <label className="space-y-1"><span className={label}>Type</span>
                <select className={input} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}><option value="PERCENT">% off</option><option value="FLAT">₹ off</option></select>
              </label>
              <label className="space-y-1"><span className={label}>{form.type === 'PERCENT' ? 'Percent' : 'Rupees'}</span><input required type="number" min={1} className={input} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></label>
              {form.type === 'PERCENT' && <label className="space-y-1"><span className={label}>Max discount ₹</span><input type="number" min={1} className={input} value={form.maxDiscount} onChange={(e) => setForm({ ...form, maxDiscount: e.target.value })} placeholder="No cap" /></label>}
              <label className="space-y-1"><span className={label}>Min order ₹</span><input type="number" min={0} className={input} value={form.minOrderValue} onChange={(e) => setForm({ ...form, minOrderValue: e.target.value })} /></label>
              <label className="space-y-1"><span className={label}>Starts</span><input type="date" className={input} value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} /></label>
              <label className="space-y-1"><span className={label}>Ends</span><input type="date" className={input} value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} /></label>
              <label className="space-y-1"><span className={label}>Total uses</span><input type="number" min={1} className={input} value={form.usageLimit} onChange={(e) => setForm({ ...form, usageLimit: e.target.value })} placeholder="Unlimited" /></label>
              <label className="space-y-1"><span className={label}>Uses per customer</span><input type="number" min={1} className={input} value={form.perUserLimit} onChange={(e) => setForm({ ...form, perUserLimit: e.target.value })} /></label>
              <label className="flex items-center gap-2 text-xs font-bold col-span-2"><input type="checkbox" checked={form.firstOrderOnly} onChange={(e) => setForm({ ...form, firstOrderOnly: e.target.checked })} /> First order only</label>
              <label className="flex items-center gap-2 text-xs font-bold col-span-2"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Active</label>
            </div>
            <button disabled={busy} className="w-full bg-brand-accent text-brand-background py-3.5 rounded-brand-2xl text-[11px] font-black uppercase tracking-widest disabled:opacity-60">{busy ? 'Saving…' : 'Save coupon'}</button>
          </form>
        </div>
      )}
    </div>
  );
};

export default CouponManager;
