import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useQuery } from '@tanstack/react-query';
import { Search, X, Clock, ArrowRight } from 'lucide-react';
import axiosInstance from '@config/axiosInstance';
import { useDebounce } from '@hooks/useDebounce';
import { imgUrl } from '@utils/image';
import { useData } from '../../context/DataContext';

const RECENT_KEY = 'apz-recent-searches';

const readRecent = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
};

const saveRecent = (q: string) => {
  const list = [q, ...readRecent().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 6);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* private mode */
  }
};

/**
 * Full-width search panel: suggestions appear while typing (top 6 products), Enter shows every
 * result in the shop. Remembers the last few searches on this device.
 */
const SearchOverlay: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const navigate = useNavigate();
  const { categories } = useData();
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const [active, setActive] = useState(-1);
  const term = useDebounce(q.trim(), 200);

  useEffect(() => {
    if (!open) return;
    setRecent(readRecent());
    setActive(-1);
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [open, onClose]);

  const { data, isFetching } = useQuery({
    queryKey: ['search-suggest', term],
    queryFn: async () =>
      (await axiosInstance.get('/products', { params: { search: term, limit: 6 }, silent: true } as any)).data.data as {
        products: any[];
        total: number;
        correctedSearch?: string;
      },
    enabled: open && term.length >= 2,
    staleTime: 60_000,
  });
  const results = term.length >= 2 ? data?.products || [] : [];

  const go = (search: string) => {
    const s = search.trim();
    if (!s) return;
    saveRecent(s);
    onClose();
    setQ('');
    navigate(`/shop?search=${encodeURIComponent(s)}`);
  };

  const openProduct = (slug: string) => {
    if (q.trim()) saveRecent(q.trim());
    onClose();
    setQ('');
    navigate(`/product/${slug}`);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(-1, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (active >= 0 && results[active]) openProduct(results[active].slug);
      else go(q);
    }
  };

  const topCategories = categories.filter((c: any) => !c.parentId).slice(0, 6);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[1100]"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Search products"
            initial={{ y: -20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -20, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed top-0 inset-x-0 z-[1101] bg-white shadow-2xl max-h-[85vh] overflow-y-auto"
          >
            <div className="max-w-3xl mx-auto px-4 sm:px-6 py-4 sm:py-6">
              <div className="flex items-center gap-3 border-b-2 border-brand-text-primary pb-3">
                <Search size={22} className="text-brand-text-muted shrink-0" />
                <input
                  ref={inputRef}
                  type="search"
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    setActive(-1);
                  }}
                  onKeyDown={onKeyDown}
                  placeholder="Search whey, creatine, running shoes..."
                  aria-label="Search products"
                  aria-autocomplete="list"
                  aria-controls="search-suggestions"
                  enterKeyHint="search"
                  className="flex-1 min-w-0 text-lg sm:text-2xl font-bold outline-none bg-transparent placeholder:text-brand-text-muted/60 placeholder:font-normal"
                />
                <button onClick={onClose} aria-label="Close search" className="p-2 rounded-full hover:bg-brand-surface-alt shrink-0">
                  <X size={22} />
                </button>
              </div>

              {term.length >= 2 ? (
                <div id="search-suggestions" className="py-4">
                  {data?.correctedSearch && (
                    <p className="text-sm text-brand-text-secondary mb-3">
                      Showing results for <span className="font-bold text-brand-text-primary">"{data.correctedSearch}"</span>
                    </p>
                  )}
                  {results.length > 0 ? (
                    <ul role="listbox" className="divide-y divide-brand-border">
                      {results.map((p, i) => (
                        <li key={p.id} role="option" aria-selected={i === active}>
                          <button
                            onClick={() => openProduct(p.slug)}
                            onMouseEnter={() => setActive(i)}
                            className={`w-full flex items-center gap-4 py-3 px-2 text-left rounded-brand-md ${i === active ? 'bg-brand-surface-alt' : ''}`}
                          >
                            <img
                              src={imgUrl(p.images?.[0], 120) || '/images/placeholder.jpg'}
                              alt=""
                              width={48}
                              height={48}
                              loading="lazy"
                              className="w-12 h-12 object-cover rounded-brand-md bg-brand-surface-alt shrink-0"
                            />
                            <span className="flex-1 min-w-0">
                              <span className="block font-bold truncate">{p.name}</span>
                              <span className="block text-xs text-brand-text-muted truncate">
                                {[p.brand?.name, p.category?.name].filter(Boolean).join(' · ')}
                                {p.stock <= 0 && <span className="text-red-500"> · Out of stock</span>}
                              </span>
                            </span>
                            <span className="font-black shrink-0">₹{Number(p.price).toLocaleString('en-IN')}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    !isFetching && <p className="py-6 text-center text-brand-text-secondary">No products match "{term}".</p>
                  )}
                  {(data?.total || 0) > results.length && (
                    <button onClick={() => go(q)} className="mt-3 w-full flex items-center justify-center gap-2 py-3 font-bold text-brand-accent hover:underline">
                      See all {data!.total} results <ArrowRight size={16} />
                    </button>
                  )}
                </div>
              ) : (
                <div className="py-5 space-y-6">
                  {recent.length > 0 && (
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-xs font-black uppercase tracking-widest text-brand-text-muted">Recent searches</p>
                        <button
                          onClick={() => {
                            localStorage.removeItem(RECENT_KEY);
                            setRecent([]);
                          }}
                          className="text-xs text-brand-text-muted hover:text-brand-text-primary"
                        >
                          Clear
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {recent.map((r) => (
                          <button key={r} onClick={() => go(r)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-brand-surface-alt text-sm hover:bg-brand-border">
                            <Clock size={14} className="text-brand-text-muted" /> {r}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {topCategories.length > 0 && (
                    <div>
                      <p className="text-xs font-black uppercase tracking-widest text-brand-text-muted mb-2">Shop by category</p>
                      <div className="flex flex-wrap gap-2">
                        {topCategories.map((c: any) => (
                          <Link
                            key={c.id}
                            to={`/shop/${c.slug}`}
                            onClick={onClose}
                            className="px-3 py-1.5 rounded-full border border-brand-border text-sm font-bold hover:border-brand-accent hover:text-brand-accent"
                          >
                            {c.name}
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};

export default SearchOverlay;
