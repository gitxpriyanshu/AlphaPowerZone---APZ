import React, { useState } from 'react';
import { FiPlus, FiTrash2, FiEdit2, FiCheck, FiX } from 'react-icons/fi';
import toast from 'react-hot-toast';
import axiosInstance from '../../config/axiosInstance';
import type { Brand } from '../../types/product';

/** Owner screen to add, rename, hide and delete the brands you resell. */
const BrandManager: React.FC<{ brands: Brand[]; onChanged: () => void }> = ({ brands, onChanged }) => {
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
      onChanged();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    run(() => axiosInstance.post('/products/brands', { name: n }), `Added ${n}`).then(() => setName(''));
  };

  const input = 'flex-1 min-w-0 bg-brand-background border border-brand-border rounded-brand-xl px-4 py-3 text-xs font-bold focus:border-brand-accent outline-none';

  return (
    <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-5 sm:p-8">
      <div className="mb-6">
        <h3 className="text-2xl font-black italic uppercase tracking-tighter">Brands</h3>
        <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">
          {brands.length} brands • customers can filter the shop by brand
        </p>
      </div>

      <form onSubmit={add} className="flex gap-2 mb-6">
        <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="New brand name, e.g. MuscleBlaze" maxLength={80} />
        <button disabled={busy} className="bg-brand-accent text-brand-background px-5 rounded-brand-xl text-[10px] font-black uppercase flex items-center gap-2 disabled:opacity-60">
          <FiPlus /> Add
        </button>
      </form>

      <ul className="divide-y divide-brand-border/60">
        {brands.map((b) => (
          <li key={b.id} className="py-3 flex items-center gap-3">
            {editing?.id === b.id ? (
              <>
                <input className={input} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} autoFocus />
                <button
                  aria-label="Save"
                  className="p-2 text-emerald-500"
                  onClick={() => run(() => axiosInstance.put(`/products/brands/${b.id}`, { name: editing.name.trim() }), 'Brand renamed').then(() => setEditing(null))}
                >
                  <FiCheck />
                </button>
                <button aria-label="Cancel" className="p-2 text-brand-text-muted" onClick={() => setEditing(null)}><FiX /></button>
              </>
            ) : (
              <>
                <div className="flex-1 min-w-0">
                  <p className={`text-sm font-black uppercase truncate ${b.isActive === false ? 'text-brand-text-muted line-through' : ''}`}>{b.name}</p>
                  <p className="text-[10px] text-brand-text-muted font-bold">{b._count?.products ?? 0} products</p>
                </div>
                <label className="flex items-center gap-2 text-[10px] font-black uppercase text-brand-text-muted">
                  <input
                    type="checkbox"
                    checked={b.isActive !== false}
                    onChange={() => run(() => axiosInstance.put(`/products/brands/${b.id}`, { isActive: b.isActive === false }), b.isActive === false ? 'Brand shown' : 'Brand hidden')}
                  />
                  Visible
                </label>
                <button aria-label="Rename" className="p-2 text-brand-text-muted hover:text-brand-accent" onClick={() => setEditing({ id: b.id, name: b.name })}><FiEdit2 /></button>
                <button
                  aria-label="Delete"
                  className="p-2 text-brand-text-muted hover:text-brand-error"
                  onClick={() => {
                    const n = b._count?.products ?? 0;
                    if (window.confirm(`Delete brand "${b.name}"?${n ? ` Its ${n} product(s) will stay in the shop with no brand.` : ''}`)) {
                      run(() => axiosInstance.delete(`/products/brands/${b.id}`), 'Brand deleted');
                    }
                  }}
                >
                  <FiTrash2 />
                </button>
              </>
            )}
          </li>
        ))}
        {!brands.length && <li className="py-8 text-center text-xs text-brand-text-muted">No brands yet. Add the brands you sell above.</li>}
      </ul>
    </div>
  );
};

export default BrandManager;
