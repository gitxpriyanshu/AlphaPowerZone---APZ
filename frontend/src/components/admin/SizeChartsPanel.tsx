import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FiPlus, FiTrash2, FiEdit2, FiX, FiCheck } from 'react-icons/fi';
import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';
import { SIZE_PRESETS, type SizePreset } from '@constants/sizePresets';
import { AUDIENCE_LABELS, type Audience } from '@typeDefs/product';

interface Chart {
  id: string;
  name: string;
  categoryId: string | null;
  brandId: string | null;
  audience: Audience | null;
  unit: 'cm' | 'in';
  columns: string[];
  measureColumns: number[];
  rows: string[][];
  howToMeasure: string | null;
  note: string | null;
  category?: { name: string } | null;
  brand?: { name: string } | null;
  _count?: { products: number };
}
type Draft = Omit<Chart, 'id' | 'category' | 'brand' | '_count'> & { id?: string };

const blank: Draft = {
  name: '',
  categoryId: null,
  brandId: null,
  audience: null,
  unit: 'cm',
  columns: ['Size', 'Chest'],
  measureColumns: [1],
  rows: [['S', ''], ['M', ''], ['L', '']],
  howToMeasure: '',
  note: '',
};
const fromPreset = (p: SizePreset): Draft => ({
  name: p.name,
  categoryId: null,
  brandId: null,
  audience: p.audience,
  unit: p.unit,
  columns: [...p.columns],
  measureColumns: [...p.measureColumns],
  rows: p.rows.map((r) => [...r]),
  howToMeasure: p.howToMeasure,
  note: p.note || '',
});

const card = 'bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8';
const input = 'w-full bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2.5 text-sm outline-none focus:border-brand-accent';
const label = 'block text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-1.5';
const smallBtn = 'flex items-center gap-1.5 px-3 py-2 rounded-brand-xl border border-brand-border text-[10px] font-black uppercase tracking-widest hover:border-brand-accent hover:text-brand-accent transition-all';

/** Owner: size charts shown as "Size guide" on product pages, per category (and brand). */
const SizeChartsPanel: React.FC = () => {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  const charts = useQuery<Chart[]>({ queryKey: ['size-charts'], queryFn: async () => (await axiosInstance.get('/size-charts')).data.data });
  const categories = useQuery<{ id: string; name: string; parentId: string | null }[]>({
    queryKey: ['admin-categories'],
    queryFn: async () => (await axiosInstance.get('/products/categories')).data.data,
    staleTime: 60_000,
  });
  const brands = useQuery<{ id: string; name: string }[]>({
    queryKey: ['admin-brands'],
    queryFn: async () => (await axiosInstance.get('/products/brands')).data.data,
    staleTime: 60_000,
  });
  const categoryOptions = (() => {
    const all = categories.data || [];
    const top = all.filter((c) => !c.parentId);
    return top.flatMap((t) => [{ ...t, label: t.name }, ...all.filter((c) => c.parentId === t.id).map((c) => ({ ...c, label: `— ${c.name}` }))]);
  })();

  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const setCell = (r: number, c: number, v: string) =>
    setDraft((d) => (d ? { ...d, rows: d.rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) } : d));
  const addColumn = () =>
    setDraft((d) => (d && d.columns.length < 8 ? { ...d, columns: [...d.columns, ''], rows: d.rows.map((r) => [...r, '']) } : d));
  const removeColumn = (c: number) =>
    setDraft((d) =>
      d && d.columns.length > 1
        ? {
            ...d,
            columns: d.columns.filter((_, i) => i !== c),
            rows: d.rows.map((r) => r.filter((_, i) => i !== c)),
            measureColumns: d.measureColumns.filter((i) => i !== c).map((i) => (i > c ? i - 1 : i)),
          }
        : d
    );
  const toggleMeasure = (c: number) =>
    setDraft((d) =>
      d ? { ...d, measureColumns: d.measureColumns.includes(c) ? d.measureColumns.filter((i) => i !== c) : [...d.measureColumns, c] } : d
    );

  const save = async () => {
    if (!draft) return;
    const { id, ...body } = draft;
    setSaving(true);
    try {
      if (id) await axiosInstance.put(`/size-charts/${id}`, body);
      else await axiosInstance.post('/size-charts', body);
      toast.success('Size chart saved');
      setDraft(null);
      qc.invalidateQueries({ queryKey: ['size-charts'] });
    } catch {
      /* error toast from the interceptor */
    } finally {
      setSaving(false);
    }
  };

  const remove = async (c: Chart) => {
    const used = c._count?.products ? ` ${c._count.products} product(s) picked it and will use their category's chart instead.` : '';
    if (!window.confirm(`Delete "${c.name}"?${used}`)) return;
    try {
      await axiosInstance.delete(`/size-charts/${c.id}`);
      toast.success('Size chart deleted');
      qc.invalidateQueries({ queryKey: ['size-charts'] });
    } catch {
      /* error toast from the interceptor */
    }
  };

  if (draft) {
    return (
      <div className={card}>
        <div className="flex items-center justify-between gap-4 mb-6">
          <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">{draft.id ? 'Edit size chart' : 'New size chart'}</h3>
          <button onClick={() => setDraft(null)} aria-label="Close without saving" className="p-2 rounded-full hover:bg-brand-surface-alt">
            <FiX />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
          <div>
            <label className={label} htmlFor="sc-name">Name</label>
            <input id="sc-name" className={input} value={draft.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Men's running shoes" />
          </div>
          <div>
            <label className={label} htmlFor="sc-unit">Measurements in</label>
            <select id="sc-unit" className={input} value={draft.unit} onChange={(e) => set({ unit: e.target.value as 'cm' | 'in' })}>
              <option value="cm">Centimetres (cm)</option>
              <option value="in">Inches</option>
            </select>
          </div>
          <div>
            <label className={label} htmlFor="sc-category">Use for every product in</label>
            <select id="sc-category" className={input} value={draft.categoryId || ''} onChange={(e) => set({ categoryId: e.target.value || null, ...(e.target.value ? {} : { brandId: null }) })}>
              <option value="">No category (only products that pick it)</option>
              {categoryOptions.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
            <p className="text-[10px] text-brand-text-muted mt-1">Sub-categories use their parent's chart unless they have their own.</p>
          </div>
          <div>
            <label className={label} htmlFor="sc-audience">For</label>
            <select id="sc-audience" className={input} value={draft.audience || ''} onChange={(e) => set({ audience: (e.target.value || null) as Audience | null })}>
              <option value="">Anyone (products with no "For" set, or no closer chart)</option>
              {(Object.keys(AUDIENCE_LABELS) as Audience[]).map((a) => <option key={a} value={a}>{AUDIENCE_LABELS[a]}</option>)}
            </select>
            <p className="text-[10px] text-brand-text-muted mt-1">Matches the product's "For" field, so kids' tees don't get the men's chart.</p>
          </div>
          <div>
            <label className={label} htmlFor="sc-brand">Only for brand (optional)</label>
            <select id="sc-brand" className={input} value={draft.brandId || ''} disabled={!draft.categoryId} onChange={(e) => set({ brandId: e.target.value || null })}>
              <option value="">Any brand</option>
              {(brands.data || []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
        </div>

        <p className={label}>Table</p>
        <p className="text-xs text-brand-text-muted mb-3">
          The first column is the size customers pick (it should match your size options, e.g. "9" or "M"). Tick "Body size" on columns that are
          measurements, so customers can switch cm/inches and use "find my size". Ranges like 96-101 are fine.
        </p>
        <div className="overflow-x-auto mb-3">
          <table className="text-sm border-collapse">
            <thead>
              <tr>
                {draft.columns.map((col, c) => (
                  <th key={c} className="p-1 align-top min-w-[110px]">
                    <input
                      className={`${input} font-black`}
                      value={col}
                      maxLength={30}
                      aria-label={`Column ${c + 1} heading`}
                      onChange={(e) => set({ columns: draft.columns.map((x, i) => (i === c ? e.target.value : x)) })}
                    />
                    <div className="flex items-center justify-between mt-1 px-1">
                      {c > 0 ? (
                        <label className="flex items-center gap-1 text-[10px] font-bold text-brand-text-muted">
                          <input type="checkbox" checked={draft.measureColumns.includes(c)} onChange={() => toggleMeasure(c)} /> Body size
                        </label>
                      ) : (
                        <span className="text-[10px] font-bold text-brand-text-muted">Size</span>
                      )}
                      {draft.columns.length > 1 && (
                        <button onClick={() => removeColumn(c)} aria-label={`Remove column ${col || c + 1}`} className="p-1 text-brand-text-muted hover:text-brand-error">
                          <FiTrash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {draft.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c} className="p-1">
                      <input className={input} value={cell} maxLength={30} aria-label={`Row ${r + 1}, ${draft.columns[c] || `column ${c + 1}`}`} onChange={(e) => setCell(r, c, e.target.value)} />
                    </td>
                  ))}
                  <td className="p-1">
                    <button
                      onClick={() => set({ rows: draft.rows.filter((_, i) => i !== r) })}
                      disabled={draft.rows.length <= 1}
                      aria-label={`Remove row ${r + 1}`}
                      className="p-2 text-brand-text-muted hover:text-brand-error disabled:opacity-30"
                    >
                      <FiTrash2 />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap gap-2 mb-6">
          <button className={smallBtn} disabled={draft.rows.length >= 40} onClick={() => set({ rows: [...draft.rows, draft.columns.map(() => '')] })}>
            <FiPlus /> Row
          </button>
          <button className={smallBtn} disabled={draft.columns.length >= 8} onClick={addColumn}>
            <FiPlus /> Column
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
          <div>
            <label className={label} htmlFor="sc-how">How to measure</label>
            <textarea id="sc-how" rows={4} className={`${input} resize-y`} maxLength={1500} value={draft.howToMeasure || ''} onChange={(e) => set({ howToMeasure: e.target.value })} />
          </div>
          <div>
            <label className={label} htmlFor="sc-note">Note for shoppers (optional)</label>
            <textarea id="sc-note" rows={4} className={`${input} resize-y`} maxLength={300} value={draft.note || ''} onChange={(e) => set({ note: e.target.value })} placeholder="e.g. This brand runs small: order one size up" />
          </div>
        </div>

        <div className="flex justify-end gap-3">
          <button className={smallBtn} onClick={() => setDraft(null)}>Cancel</button>
          <button
            onClick={save}
            disabled={saving}
            className="flex items-center gap-2 bg-brand-accent text-brand-background px-6 py-3 rounded-brand-xl text-[10px] font-black uppercase tracking-[0.2em] disabled:opacity-50"
          >
            <FiCheck /> {saving ? 'Saving…' : 'Save chart'}
          </button>
        </div>
      </div>
    );
  }

  const list = charts.data || [];
  return (
    <div className={card}>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div>
          <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">Size charts</h3>
          <p className="text-xs text-brand-text-muted mt-1">Customers see these as "Size guide" next to the size buttons. Fewer wrong sizes means fewer returns.</p>
        </div>
        <button
          onClick={() => setDraft({ ...blank, rows: blank.rows.map((r) => [...r]) })}
          className="flex items-center justify-center gap-2 bg-brand-accent text-brand-background px-6 py-3 rounded-brand-xl text-[10px] font-black uppercase tracking-[0.2em]"
        >
          <FiPlus /> Blank chart
        </button>
      </div>

      <div className="mb-8">
        <p className={label}>Start from a template (check it against the brand's own chart)</p>
        <div className="flex flex-wrap gap-2">
          {SIZE_PRESETS.map((p) => (
            <button key={p.key} className={smallBtn} onClick={() => setDraft(fromPreset(p))}>
              <FiPlus /> {p.name}
            </button>
          ))}
        </div>
      </div>

      {charts.isLoading ? (
        <p className="text-sm text-brand-text-muted">Loading…</p>
      ) : list.length ? (
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {list.map((c) => (
            <li key={c.id} className="bg-brand-background/50 border border-brand-border rounded-brand-2xl p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="font-black truncate">{c.name}</h4>
                  <p className="text-xs text-brand-text-muted mt-1">
                    {c.category
                      ? `${c.audience ? `${AUDIENCE_LABELS[c.audience]}'s ` : 'All '}${c.category.name}${c.brand ? ` by ${c.brand.name}` : ''}`
                      : 'Only products that pick it'}
                    {c._count?.products ? ` · picked by ${c._count.products} product${c._count.products === 1 ? '' : 's'}` : ''}
                  </p>
                  <p className="text-xs text-brand-text-muted mt-1">
                    {c.rows.length} sizes · {c.columns.join(', ')}
                  </p>
                </div>
                <div className="flex gap-1 shrink-0">
                  <button onClick={() => setDraft({ ...c, rows: c.rows.map((r) => [...r]) })} aria-label={`Edit ${c.name}`} className="p-2 rounded-full hover:bg-brand-surface-alt hover:text-brand-accent">
                    <FiEdit2 />
                  </button>
                  <button onClick={() => remove(c)} aria-label={`Delete ${c.name}`} className="p-2 rounded-full hover:bg-brand-surface-alt hover:text-brand-error">
                    <FiTrash2 />
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-10 text-center text-sm text-brand-text-muted">No size charts yet. Start from a template above.</p>
      )}
    </div>
  );
};

export default SizeChartsPanel;
