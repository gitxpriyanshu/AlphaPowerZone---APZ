import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FiPlus, FiTrash2, FiEdit2, FiX, FiSearch, FiZap } from 'react-icons/fi';
import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';
import { useDebounce } from '@hooks/useDebounce';
import { imgUrl } from '@utils/image';
import { cn } from '@utils/cn';

interface MiniProduct {
  id: string;
  name: string;
  slug?: string;
  images: string[];
  price: number;
  stock?: number;
  isActive?: boolean;
}
interface Combo {
  id: string;
  name: string;
  discountPercent: number;
  isActive: boolean;
  items: { productId: string; product: MiniProduct }[];
}
interface Idea {
  orders: number;
  products: MiniProduct[];
}
interface Draft {
  id?: string;
  name: string;
  discountPercent: number;
  isActive: boolean;
  products: MiniProduct[];
}

const card = 'bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8';
const input = 'w-full bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2.5 text-sm outline-none focus:border-brand-accent';
const label = 'block text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-1.5';
const smallBtn = 'flex items-center gap-1.5 px-3 py-2 rounded-brand-xl border border-brand-border text-[10px] font-black uppercase tracking-widest hover:border-brand-accent hover:text-brand-accent transition-all';
const rs = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

const Thumb: React.FC<{ p: MiniProduct; size?: string }> = ({ p, size = 'w-12 h-12' }) => (
  <div className={cn(size, 'shrink-0 rounded-brand-md bg-brand-surface-alt overflow-hidden border border-brand-border')}>
    {p.images?.[0] && <img src={imgUrl(p.images[0], 120)} alt="" loading="lazy" className="w-full h-full object-cover" />}
  </div>
);

/** Why shoppers won't see a combo right now, if they won't. */
const problem = (c: Combo) => {
  const hidden = c.items.find((i) => i.product.isActive === false);
  if (hidden) return `${hidden.product.name} is hidden from the shop`;
  const out = c.items.find((i) => (i.product.stock ?? 1) <= 0);
  if (out) return `${out.product.name} is out of stock`;
  return null;
};

/**
 * Owner: combos ("Buy together and save"). Shown on each product's page; when the cart holds all
 * of a combo's products, the discount is taken off at checkout (before any coupon).
 */
const CombosPanel: React.FC = () => {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState('');
  const term = useDebounce(q.trim(), 250);

  const combos = useQuery<Combo[]>({ queryKey: ['combos'], queryFn: async () => (await axiosInstance.get('/combos')).data.data });
  const ideas = useQuery<Idea[]>({ queryKey: ['combo-ideas'], queryFn: async () => (await axiosInstance.get('/combos/ideas')).data.data, staleTime: 5 * 60_000 });
  const found = useQuery<MiniProduct[]>({
    queryKey: ['combo-product-search', term],
    queryFn: async () => (await axiosInstance.get('/products', { params: { search: term, limit: 8 } })).data.data.products,
    enabled: !!draft && term.length >= 2,
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['combos'] });
    qc.invalidateQueries({ queryKey: ['combo-ideas'] });
  };

  const save = async () => {
    if (!draft) return;
    if (draft.products.length < 2) return toast.error('Pick at least 2 products');
    const body = { name: draft.name, discountPercent: draft.discountPercent, isActive: draft.isActive, productIds: draft.products.map((p) => p.id) };
    setSaving(true);
    try {
      if (draft.id) await axiosInstance.put(`/combos/${draft.id}`, body);
      else await axiosInstance.post('/combos', body);
      toast.success('Combo saved');
      setDraft(null);
      setQ('');
      refresh();
    } catch {
      /* error toast from the interceptor */
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (c: Combo) => {
    try {
      await axiosInstance.patch(`/combos/${c.id}`, { isActive: !c.isActive });
      toast.success(c.isActive ? 'Combo paused' : 'Combo is live');
      refresh();
    } catch {
      /* error toast from the interceptor */
    }
  };

  const remove = async (c: Combo) => {
    if (!window.confirm(`Delete "${c.name}"? Orders already placed keep their saving.`)) return;
    try {
      await axiosInstance.delete(`/combos/${c.id}`);
      toast.success('Combo deleted');
      refresh();
    } catch {
      /* error toast from the interceptor */
    }
  };

  if (draft) {
    const full = draft.products.reduce((n, p) => n + p.price, 0);
    return (
      <div className={card}>
        <div className="flex items-center justify-between gap-4 mb-6">
          <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">{draft.id ? 'Edit combo' : 'New combo'}</h3>
          <button onClick={() => setDraft(null)} aria-label="Close without saving" className="p-2 rounded-full hover:bg-brand-surface-alt">
            <FiX />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
          <div>
            <label className={label} htmlFor="combo-name">Name shoppers see</label>
            <input id="combo-name" className={input} value={draft.name} maxLength={80} placeholder="e.g. Muscle Starter Pack" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </div>
          <div>
            <label className={label} htmlFor="combo-percent">Discount when bought together (%)</label>
            <input
              id="combo-percent"
              type="number"
              min={0}
              max={50}
              className={input}
              value={draft.discountPercent}
              onChange={(e) => setDraft({ ...draft, discountPercent: Math.max(0, Math.min(50, Math.round(Number(e.target.value) || 0))) })}
            />
            <p className="text-[11px] text-brand-text-muted mt-1">0 = just show them together, no discount. Coupons apply on top.</p>
          </div>
        </div>

        <p className={label}>Products ({draft.products.length}/4)</p>
        <ul className="space-y-2 mb-4">
          {draft.products.map((p) => (
            <li key={p.id} className="flex items-center gap-3 rounded-brand-xl border border-brand-border bg-brand-background p-2">
              <Thumb p={p} />
              <span className="flex-1 min-w-0 truncate text-sm font-bold">{p.name}</span>
              <span className="text-sm font-black">{rs(p.price)}</span>
              <button
                onClick={() => setDraft({ ...draft, products: draft.products.filter((x) => x.id !== p.id) })}
                aria-label={`Remove ${p.name}`}
                className="p-2 rounded-full hover:bg-red-50 hover:text-red-500"
              >
                <FiX />
              </button>
            </li>
          ))}
        </ul>

        {draft.products.length < 4 && (
          <div className="mb-6">
            <div className="relative">
              <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-text-muted" aria-hidden />
              <input className={cn(input, 'pl-9')} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a product to add" aria-label="Search a product to add" />
            </div>
            {term.length >= 2 && (
              <ul className="mt-2 max-h-72 overflow-y-auto rounded-brand-xl border border-brand-border bg-brand-background divide-y divide-brand-border">
                {(found.data || [])
                  .filter((p) => !draft.products.some((x) => x.id === p.id))
                  .map((p) => (
                    <li key={p.id}>
                      <button
                        onClick={() => {
                          setDraft({ ...draft, products: [...draft.products, p] });
                          setQ('');
                        }}
                        className="w-full flex items-center gap-3 p-2 text-left hover:bg-brand-surface-alt"
                      >
                        <Thumb p={p} size="w-10 h-10" />
                        <span className="flex-1 min-w-0 truncate text-sm font-bold">
                          {p.name}
                          {p.isActive === false && <span className="ml-2 text-[10px] text-red-500 uppercase">Hidden</span>}
                        </span>
                        <span className="text-sm">{rs(p.price)}</span>
                        <FiPlus />
                      </button>
                    </li>
                  ))}
                {found.data && !found.data.length && <li className="p-3 text-sm text-brand-text-muted">No products match "{term}"</li>}
              </ul>
            )}
          </div>
        )}

        {draft.products.length >= 2 && (
          <p className="mb-6 text-sm text-brand-text-secondary">
            Together: <b>{rs(full)}</b>
            {draft.discountPercent > 0 && (
              <>
                {' '}→ shoppers pay about <b className="text-emerald-600">{rs(full * (1 - draft.discountPercent / 100))}</b> (save about {rs((full * draft.discountPercent) / 100)})
              </>
            )}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4">
          <label className="flex items-center gap-2 text-sm font-bold cursor-pointer">
            <input type="checkbox" className="w-4 h-4 accent-brand-accent" checked={draft.isActive} onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })} />
            Live in the shop
          </label>
          <div className="flex gap-3">
            <button onClick={() => setDraft(null)} className={smallBtn}>Cancel</button>
            <button
              onClick={save}
              disabled={saving || draft.name.trim().length < 2 || draft.products.length < 2}
              className="px-6 py-3 rounded-brand-xl bg-brand-text-primary text-white text-xs font-black uppercase tracking-widest hover:bg-brand-accent disabled:opacity-40 transition-colors"
            >
              {saving ? 'Saving…' : 'Save combo'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-4 mb-2">
          <div>
            <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">Combos</h3>
            <p className="text-sm text-brand-text-secondary mt-1">
              Sell products together at a small discount. Shown on each product's page; the saving is applied in the cart when all of them are added.
            </p>
          </div>
          <button onClick={() => setDraft({ name: '', discountPercent: 10, isActive: true, products: [] })} className={smallBtn}>
            <FiPlus /> New combo
          </button>
        </div>

        {combos.isLoading ? (
          <p className="text-sm text-brand-text-muted py-6">Loading…</p>
        ) : !combos.data?.length ? (
          <p className="text-sm text-brand-text-muted py-6">No combos yet. Start with one of the ideas below or make your own.</p>
        ) : (
          <ul className="mt-6 space-y-3">
            {combos.data.map((c) => {
              const why = problem(c);
              const full = c.items.reduce((n, i) => n + i.product.price, 0);
              return (
                <li key={c.id} className={cn('rounded-brand-2xl border border-brand-border bg-brand-background p-4', !c.isActive && 'opacity-70')}>
                  <div className="flex flex-wrap items-center gap-3 mb-3">
                    <h4 className="font-black">{c.name}</h4>
                    {c.discountPercent > 0 ? (
                      <span className="rounded-full bg-emerald-50 text-emerald-700 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider">{c.discountPercent}% off</span>
                    ) : (
                      <span className="rounded-full bg-brand-surface-alt px-2 py-0.5 text-[10px] font-black uppercase tracking-wider">No discount</span>
                    )}
                    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider', c.isActive ? 'bg-brand-accent/15 text-brand-accent' : 'bg-brand-surface-alt text-brand-text-muted')}>
                      {c.isActive ? 'Live' : 'Paused'}
                    </span>
                    <div className="ml-auto flex gap-2">
                      <button onClick={() => toggle(c)} className={smallBtn}>{c.isActive ? 'Pause' : 'Go live'}</button>
                      <button
                        onClick={() => setDraft({ id: c.id, name: c.name, discountPercent: c.discountPercent, isActive: c.isActive, products: c.items.map((i) => i.product) })}
                        className={smallBtn}
                        aria-label={`Edit ${c.name}`}
                      >
                        <FiEdit2 />
                      </button>
                      <button onClick={() => remove(c)} className={cn(smallBtn, 'hover:border-red-400 hover:text-red-500')} aria-label={`Delete ${c.name}`}>
                        <FiTrash2 />
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    {c.items.map((i, idx) => (
                      <React.Fragment key={i.productId}>
                        {idx > 0 && <FiPlus className="text-brand-text-muted" aria-hidden />}
                        <span className="flex items-center gap-2 min-w-0 max-w-[16rem]">
                          <Thumb p={i.product} size="w-9 h-9" />
                          <span className="truncate">{i.product.name}</span>
                        </span>
                      </React.Fragment>
                    ))}
                  </div>
                  <p className="mt-3 text-xs text-brand-text-muted">
                    {rs(full)}
                    {c.discountPercent > 0 && <> → {rs(full * (1 - c.discountPercent / 100))} together</>}
                  </p>
                  {c.isActive && why && <p className="mt-2 text-xs font-bold text-amber-600">Not shown to shoppers right now: {why}.</p>}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {!!ideas.data?.length && (
        <div className={card}>
          <h3 className="flex items-center gap-2 text-lg font-black italic uppercase tracking-tighter mb-1">
            <FiZap className="text-brand-accent" /> Often bought together
          </h3>
          <p className="text-sm text-brand-text-secondary mb-4">From your recent orders. These aren't a combo yet.</p>
          <ul className="space-y-2">
            {ideas.data.map((idea) => (
              <li key={idea.products.map((p) => p.id).join()} className="flex flex-wrap items-center gap-3 rounded-brand-xl border border-brand-border bg-brand-background p-3">
                {idea.products.map((p, idx) => (
                  <React.Fragment key={p.id}>
                    {idx > 0 && <FiPlus className="text-brand-text-muted" aria-hidden />}
                    <span className="flex items-center gap-2 min-w-0 max-w-[14rem] text-sm font-bold">
                      <Thumb p={p} size="w-9 h-9" />
                      <span className="truncate">{p.name}</span>
                    </span>
                  </React.Fragment>
                ))}
                <span className="text-xs text-brand-text-muted">{idea.orders} orders</span>
                <button
                  onClick={() => setDraft({ name: idea.products.map((p) => p.name).join(' + ').slice(0, 80), discountPercent: 10, isActive: true, products: idea.products })}
                  className={cn(smallBtn, 'ml-auto')}
                >
                  <FiPlus /> Make combo
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default CombosPanel;
