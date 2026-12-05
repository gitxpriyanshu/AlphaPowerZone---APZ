import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import axiosInstance from '../../config/axiosInstance';

type Stats = {
  days: number;
  remindersSent: number;
  customersReminded: number;
  byChannel: { email: number; whatsapp: number };
  reorders: number;
  revenue: number;
  dueNextWeek: number;
  refillProducts: number;
};
type Category = { id: string; name: string; parentId: string | null; reorderDays: number | null };

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** One category row: "lasts about N days", saved when the field loses focus. */
const DaysField: React.FC<{ c: Category; inherited: number | null; onSaved: () => void }> = ({ c, inherited, onSaved }) => {
  const [v, setV] = useState(c.reorderDays ? String(c.reorderDays) : '');
  const saving = useRef(false);
  useEffect(() => setV(c.reorderDays ? String(c.reorderDays) : ''), [c.reorderDays]);
  const save = async () => {
    const next = v.trim() === '' ? null : Number(v);
    if (next === c.reorderDays || saving.current) return;
    if (next !== null && (!Number.isInteger(next) || next < 1 || next > 365)) {
      toast.error('Days must be a whole number from 1 to 365');
      return setV(c.reorderDays ? String(c.reorderDays) : '');
    }
    saving.current = true;
    try {
      await axiosInstance.put(`/products/categories/${c.id}`, { reorderDays: next });
      toast.success(next ? `${c.name}: lasts about ${next} days` : `${c.name}: no reminders`);
      onSaved();
    } catch {
      setV(c.reorderDays ? String(c.reorderDays) : '');
    } finally {
      saving.current = false;
    }
  };
  return (
    <input
      type="number"
      min={1}
      max={365}
      inputMode="numeric"
      aria-label={`${c.name}: one lasts about how many days`}
      value={v}
      placeholder={inherited ? `${inherited} (parent)` : 'Off'}
      onChange={(e) => setV(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      className="w-24 bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2 text-sm text-right outline-none focus:border-brand-accent"
    />
  );
};

/**
 * Owner overview: "running low? reorder" reminders. Shows what they brought in, and lets the
 * owner say how long one unit of each category lasts (that switches reminders on for it).
 */
const ReorderRemindersCard: React.FC<{ canEditCatalog: boolean; onCategoriesChanged?: () => void }> = ({ canEditCatalog, onCategoriesChanged }) => {
  const qc = useQueryClient();
  const [days, setDays] = useState(30);
  const stats = useQuery<Stats>({
    queryKey: ['reorder-stats', days],
    queryFn: async () => (await axiosInstance.get('/analytics/reorder-reminders', { params: { days }, silent: true })).data.data,
  });
  const cats = useQuery<Category[]>({
    queryKey: ['admin-categories'],
    queryFn: async () => (await axiosInstance.get('/products/categories')).data.data,
    enabled: canEditCatalog,
    staleTime: 60_000,
  });
  const [open, setOpen] = useState(false);
  const s = stats.data;
  const all = cats.data || [];
  // Supplement groups (or any group already set up) first: that's where reminders make sense.
  const consumable = (t: Category) =>
    /supplement|nutrition|protein|vitamin|creatine/i.test(t.name) || all.some((c) => (c.id === t.id || c.parentId === t.id) && c.reorderDays);
  const ordered = all
    .filter((c) => !c.parentId)
    .sort((a, b) => Number(consumable(b)) - Number(consumable(a)))
    .flatMap((t) => [t, ...all.filter((c) => c.parentId === t.id)]);
  const setUp = all.filter((c) => c.reorderDays).length;

  return (
    <div className="mt-6 bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-5 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">Running-low reminders</h3>
          <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">One-tap reorder emails before supplements run out</p>
        </div>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2 text-[10px] font-black uppercase">
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </div>

      {s && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { label: 'Reminders sent', value: s.remindersSent.toLocaleString('en-IN'), sub: `${s.byChannel.email} email · ${s.byChannel.whatsapp} WhatsApp` },
            { label: 'Reorders', value: s.reorders.toLocaleString('en-IN'), sub: s.customersReminded ? `${Math.round((s.reorders / s.customersReminded) * 100)}% of customers reminded` : 'within 14 days of a reminder' },
            { label: 'Revenue from reorders', value: inr(s.revenue), sub: 'COD or paid, not cancelled' },
            { label: 'Due next 7 days', value: s.dueNextWeek.toLocaleString('en-IN'), sub: `${s.refillProducts} products have reminders on` },
          ].map((c) => (
            <div key={c.label} className="bg-brand-background/50 border border-brand-border rounded-brand-2xl p-4">
              <p className="text-[9px] font-black uppercase tracking-widest text-brand-text-muted">{c.label}</p>
              <p className="text-xl sm:text-2xl font-black italic tracking-tighter mt-1">{c.value}</p>
              <p className="text-[10px] text-brand-text-muted mt-1">{c.sub}</p>
            </div>
          ))}
        </div>
      )}

      {canEditCatalog && (
        <div className="mt-6">
          <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="text-[10px] font-black uppercase tracking-widest text-brand-accent hover:underline">
            {open ? 'Hide' : 'Set'} how long each category lasts {setUp ? `(${setUp} set)` : '(none set yet)'}
          </button>
          {open && (
            <div className="mt-4">
              <p className="text-xs text-brand-text-secondary mb-3">
                Days one unit usually lasts, e.g. Protein 30, Creatine 60. Leave blank for things people don't reorder (shoes, clothes). You can also set it per product.
              </p>
              <ul className="divide-y divide-brand-border border border-brand-border rounded-brand-2xl bg-brand-background/50">
                {ordered.map((c) => {
                  const parent = all.find((p) => p.id === c.parentId);
                  return (
                    <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                      <span className={c.parentId ? 'pl-4 text-sm text-brand-text-secondary' : 'text-sm font-bold'}>
                        {c.parentId ? '— ' : ''}
                        {c.name}
                      </span>
                      <span className="flex items-center gap-2 text-xs text-brand-text-muted">
                        <DaysField
                          c={c}
                          inherited={parent?.reorderDays ?? null}
                          onSaved={() => {
                            qc.invalidateQueries({ queryKey: ['admin-categories'] });
                            qc.invalidateQueries({ queryKey: ['reorder-stats'] });
                            onCategoriesChanged?.(); // the product form reads the dashboard's own list
                          }}
                        />
                        days
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ReorderRemindersCard;
