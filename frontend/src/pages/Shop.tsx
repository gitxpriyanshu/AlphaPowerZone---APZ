import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import SEO from '@components/layout/SEO';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Search, X, SlidersHorizontal, LayoutGrid, List, Filter, Check } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import axiosInstance from '@config/axiosInstance';
import { useProducts } from '@hooks/useProducts';
import { useDebounce } from '@hooks/useDebounce';
import { useData } from '../context/DataContext';
import ProductCard from '@components/product/ProductCard';
import Skeleton from '@components/ui/Skeleton';
import Button from '@components/ui/Button';
import Badge from '@components/ui/Badge';
import { cn } from '@utils/cn';
import { AUDIENCE_LABELS, type Audience, type Brand } from '@typeDefs/product';

const PAGE_SIZE = 24;

/** Multi-select filters kept in the URL as comma-separated values (?brand=a,b&size=9). */
const LIST_FILTERS = ['brand', 'audience', 'size', 'color', 'flavor', 'weight'] as const;
type ListFilter = (typeof LIST_FILTERS)[number];

const SORTS: { value: string; label: string }[] = [
  { value: 'newest', label: 'Newest' },
  { value: 'bestselling', label: 'Best Selling' },
  { value: 'price_asc', label: 'Price: Low to High' },
  { value: 'price_desc', label: 'Price: High to Low' },
  { value: 'rating', label: 'Best Rated' },
  { value: 'popular', label: 'Most Reviewed' },
];

interface Facets {
  brands: Pick<Brand, 'id' | 'name' | 'slug'>[];
  audiences: Audience[];
  sizes: string[];
  colors: string[];
  flavors: string[];
  weights: string[];
  price: { min: number; max: number };
}

const splitList = (v: string | null) => (v ? v.split(',').filter(Boolean) : []);

const Shop: React.FC = () => {
  const { categories: dbCategories } = useData();
  const { category: categoryParam } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [isFilterOpen, setIsFilterOpen] = useState(false);

  // Search box is local while typing, then written to the URL (debounced).
  const [searchTerm, setSearchTerm] = useState(searchParams.get('search') || '');
  const debouncedSearch = useDebounce(searchTerm, 300);

  const category = categoryParam || searchParams.get('category') || '';
  // Searches are sorted by best match unless the shopper picks another order.
  const hasSearch = !!searchParams.get('search');
  const defaultSort = hasSearch ? 'relevance' : 'newest';
  const sortParam = searchParams.get('sort');
  const sort = sortParam && (hasSearch || sortParam !== 'relevance') ? sortParam : defaultSort;
  const sorts = hasSearch ? [{ value: 'relevance', label: 'Best match' }, ...SORTS] : SORTS;
  const page = Math.max(1, parseInt(searchParams.get('page') || '1') || 1);
  const inStock = searchParams.get('inStock') === 'true';
  const minPrice = searchParams.get('minPrice') || '';
  const maxPrice = searchParams.get('maxPrice') || '';
  const lists = useMemo(
    () => Object.fromEntries(LIST_FILTERS.map((k) => [k, splitList(searchParams.get(k))])) as Record<ListFilter, string[]>,
    [searchParams]
  );

  /** Update URL params; any filter change goes back to page 1. */
  const update = (changes: Record<string, string | null>, keepPage = false) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(changes)) {
      if (v === null || v === '') next.delete(k);
      else next.set(k, v);
    }
    if (!keepPage) next.delete('page');
    setSearchParams(next, { replace: !keepPage });
  };

  useEffect(() => {
    if ((searchParams.get('search') || '') !== debouncedSearch) update({ search: debouncedSearch || null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  const toggle = (key: ListFilter, value: string) => {
    const current = lists[key];
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
    update({ [key]: next.join(',') || null });
  };

  const setCategory = (slug: string) => {
    const next = new URLSearchParams(searchParams);
    next.delete('page');
    next.delete('category');
    // Option filters from another department rarely apply; drop them when switching.
    ['size', 'color', 'flavor', 'weight'].forEach((k) => next.delete(k));
    const qs = next.toString();
    navigate(`/shop${slug ? `/${slug}` : ''}${qs ? `?${qs}` : ''}`);
  };

  const clearFilters = () => {
    setSearchTerm('');
    navigate(categoryParam ? `/shop/${categoryParam}` : '/shop');
  };

  const apiFilters = useMemo(
    () => ({
      search: searchParams.get('search') || undefined,
      category: category || undefined,
      ...Object.fromEntries(LIST_FILTERS.map((k) => [k, lists[k].join(',') || undefined])),
      inStock: inStock ? 'true' : undefined,
      minPrice: minPrice || undefined,
      maxPrice: maxPrice || undefined,
      sort,
      page: String(page),
      limit: String(PAGE_SIZE),
    }),
    [searchParams, category, lists, inStock, minPrice, maxPrice, sort, page]
  );

  const { products, total, totalPages, isLoading, correctedSearch } = useProducts(apiFilters);

  const { data: facets } = useQuery<Facets>({
    queryKey: ['facets', category],
    queryFn: async () => (await axiosInstance.get('/products/facets', { params: { category: category || undefined } })).data.data,
    staleTime: 5 * 60 * 1000,
  });

  const topCategories = dbCategories.filter((c: any) => !c.parentId);
  const childrenOf = (id: string) => dbCategories.filter((c: any) => c.parentId === id);
  const currentCategory = dbCategories.find((c: any) => c.slug === category);

  const activeFilterCount =
    LIST_FILTERS.reduce((n, k) => n + lists[k].length, 0) + (inStock ? 1 : 0) + (minPrice || maxPrice ? 1 : 0);

  const optionGroups: { key: ListFilter; label: string; values: { value: string; label: string }[] }[] = facets
    ? [
        { key: 'audience', label: 'For', values: facets.audiences.map((a) => ({ value: a, label: AUDIENCE_LABELS[a] })) },
        { key: 'brand', label: 'Brand', values: facets.brands.map((b) => ({ value: b.slug, label: b.name })) },
        { key: 'size', label: 'Size', values: facets.sizes.map((v) => ({ value: v, label: v })) },
        { key: 'color', label: 'Colour', values: facets.colors.map((v) => ({ value: v, label: v })) },
        { key: 'flavor', label: 'Flavour', values: facets.flavors.map((v) => ({ value: v, label: v })) },
        { key: 'weight', label: 'Weight', values: facets.weights.map((v) => ({ value: v, label: v })) },
      ].filter((g) => g.values.length > 0) as any
    : [];

  const filterPanel = (
    <div className="space-y-8">
      {/* Categories (two levels) */}
      <div className="space-y-3">
        <p className="font-bold text-xs uppercase tracking-widest text-brand-text-muted">Category</p>
        <button
          onClick={() => setCategory('')}
          className={cn('block text-sm', !category ? 'font-bold text-brand-text-primary' : 'text-brand-text-secondary hover:text-brand-text-primary')}
        >
          All products
        </button>
        {topCategories.map((cat: any) => (
          <div key={cat.id} className="space-y-2">
            <button
              onClick={() => setCategory(cat.slug)}
              className={cn('block text-sm', category === cat.slug ? 'font-bold text-brand-accent' : 'text-brand-text-secondary hover:text-brand-text-primary')}
            >
              {cat.name}
            </button>
            {(category === cat.slug || childrenOf(cat.id).some((c: any) => c.slug === category)) &&
              childrenOf(cat.id).map((sub: any) => (
                <button
                  key={sub.id}
                  onClick={() => setCategory(sub.slug)}
                  className={cn('block pl-4 text-sm', category === sub.slug ? 'font-bold text-brand-accent' : 'text-brand-text-secondary hover:text-brand-text-primary')}
                >
                  {sub.name}
                </button>
              ))}
          </div>
        ))}
      </div>

      {optionGroups.map((group) => (
        <div key={group.key} className="space-y-3">
          <p className="font-bold text-xs uppercase tracking-widest text-brand-text-muted">{group.label}</p>
          <div className="flex flex-wrap gap-2">
            {group.values.map(({ value, label }) => {
              const on = lists[group.key].includes(value);
              return (
                <button
                  key={value}
                  onClick={() => toggle(group.key, value)}
                  aria-pressed={on}
                  className={cn(
                    'px-3 py-1.5 rounded-full border text-xs font-bold transition-all inline-flex items-center gap-1',
                    on ? 'bg-brand-accent border-brand-accent text-white' : 'border-brand-border text-brand-text-secondary hover:border-brand-text-primary'
                  )}
                >
                  {on && <Check size={12} />}
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      ))}

      {/* Price */}
      <div className="space-y-3">
        <p className="font-bold text-xs uppercase tracking-widest text-brand-text-muted">Price (₹)</p>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            update({ minPrice: String(f.get('min') || '') || null, maxPrice: String(f.get('max') || '') || null });
            setIsFilterOpen(false);
          }}
        >
          <input
            name="min"
            type="number"
            inputMode="numeric"
            min={0}
            defaultValue={minPrice}
            key={`min-${minPrice}`}
            placeholder={facets ? `${Math.floor(facets.price.min)}` : 'Min'}
            className="w-full min-w-0 bg-white border border-brand-border rounded-brand-md px-3 py-2 text-sm"
            aria-label="Minimum price"
          />
          <span className="text-brand-text-muted">–</span>
          <input
            name="max"
            type="number"
            inputMode="numeric"
            min={0}
            defaultValue={maxPrice}
            key={`max-${maxPrice}`}
            placeholder={facets ? `${Math.ceil(facets.price.max)}` : 'Max'}
            className="w-full min-w-0 bg-white border border-brand-border rounded-brand-md px-3 py-2 text-sm"
            aria-label="Maximum price"
          />
          <Button type="submit" size="sm" variant="outline">Go</Button>
        </form>
      </div>

      {/* Availability */}
      <label className="flex items-center justify-between cursor-pointer">
        <span className="text-sm font-bold text-brand-text-secondary">In stock only</span>
        <input
          type="checkbox"
          className="w-5 h-5 accent-brand-accent"
          checked={inStock}
          onChange={() => update({ inStock: inStock ? null : 'true' })}
        />
      </label>
    </div>
  );

  const title = currentCategory?.name || (searchParams.get('search') ? `Results for "${searchParams.get('search')}"` : 'Shop All');

  return (
    <div className="min-h-screen bg-brand-background pt-28 pb-24 px-4 sm:px-6 md:px-12 lg:px-24">
      <SEO
        title={title}
        description={currentCategory?.description || `Shop ${currentCategory?.name || 'genuine supplements, shoes and sportswear'} at AlphaPowerZone. Fair prices, fast delivery across India, COD available.`}
        path={category ? `/shop/${category}` : '/shop'}
        noindex={!!searchParams.get('search')}
      />

      <div className="max-w-7xl mx-auto">
        {/* Header & Search */}
        <div className="flex flex-col md:flex-row md:items-end justify-between mb-8 md:mb-12 gap-6">
          <div className="max-w-xl">
            <h1 className="text-4xl md:text-6xl font-black font-display italic uppercase tracking-tighter mb-2">{title}</h1>
            {currentCategory?.description && <p className="text-brand-text-secondary">{currentCategory.description}</p>}
          </div>

          <div className="relative w-full md:w-96 group">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-brand-text-muted group-focus-within:text-brand-accent transition-colors" size={20} />
            <input
              type="search"
              placeholder="Search protein, shoes, jackets..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-white border border-brand-border rounded-brand-md pl-12 pr-10 py-3.5 outline-none focus:border-brand-accent transition-all shadow-brand-sm"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                aria-label="Clear search"
                className="absolute right-4 top-1/2 -translate-y-1/2 text-brand-text-muted hover:text-brand-text-primary"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col lg:flex-row gap-12">
          {/* Sidebar Filters (Desktop) */}
          <aside className="hidden lg:block w-72 flex-shrink-0">
            <div className="flex items-center justify-between mb-6">
              <h3 className="font-bold font-display uppercase tracking-widest text-sm flex items-center gap-2">
                <SlidersHorizontal size={16} />
                Filters
              </h3>
              {activeFilterCount > 0 && (
                <button onClick={clearFilters} className="text-[10px] uppercase tracking-widest font-black text-brand-accent hover:underline">
                  Clear All
                </button>
              )}
            </div>
            {filterPanel}
          </aside>

          {/* Main Area */}
          <main className="flex-grow min-w-0">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between mb-6 gap-3 border-b border-brand-border pb-4">
              <div className="flex items-center gap-3">
                <button
                  onClick={() => setIsFilterOpen(true)}
                  className="lg:hidden flex items-center gap-2 bg-white border border-brand-border rounded-brand-md px-4 py-2 text-sm font-bold shadow-brand-sm"
                >
                  <Filter size={16} />
                  Filters
                  {activeFilterCount > 0 && <Badge variant="primary" className="ml-1">{activeFilterCount}</Badge>}
                </button>
                <p className="text-sm text-brand-text-muted">
                  <span className="text-brand-text-primary font-bold">{isLoading ? '…' : total}</span> results
                </p>
              </div>

              <div className="flex items-center gap-3">
                <div className="hidden sm:flex items-center bg-brand-surface-alt p-1 rounded-brand-md border border-brand-border">
                  <button
                    onClick={() => setViewMode('grid')}
                    aria-label="Grid view"
                    className={cn('p-1.5 rounded-sm transition-all', viewMode === 'grid' ? 'bg-white text-brand-accent shadow-sm' : 'text-brand-text-muted')}
                  >
                    <LayoutGrid size={18} />
                  </button>
                  <button
                    onClick={() => setViewMode('list')}
                    aria-label="List view"
                    className={cn('p-1.5 rounded-sm transition-all', viewMode === 'list' ? 'bg-white text-brand-accent shadow-sm' : 'text-brand-text-muted')}
                  >
                    <List size={18} />
                  </button>
                </div>

                <select
                  value={sort}
                  onChange={(e) => update({ sort: e.target.value === defaultSort ? null : e.target.value })}
                  aria-label="Sort products"
                  className="bg-white border border-brand-border rounded-brand-md px-3 py-2 text-sm font-bold outline-none focus:border-brand-accent"
                >
                  {sorts.map((s) => (
                    <option key={s.value} value={s.value}>{s.label}</option>
                  ))}
                </select>
              </div>
            </div>

            {correctedSearch && !isLoading && (
              <p className="mb-6 text-sm text-brand-text-secondary" role="status">
                No results for <span className="line-through">"{searchParams.get('search')}"</span>. Showing results for{' '}
                <span className="font-bold text-brand-text-primary">"{correctedSearch}"</span>.
              </p>
            )}

            {/* Product Grid: 2 columns on phones */}
            <AnimatePresence mode="wait">
              {isLoading ? (
                <motion.div
                  key="loading"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className={cn('grid gap-3 sm:gap-6', viewMode === 'grid' ? 'grid-cols-2 xl:grid-cols-3' : 'grid-cols-1')}
                >
                  {Array.from({ length: 6 }).map((_, i) => (
                    <Skeleton key={i} variant="card" />
                  ))}
                </motion.div>
              ) : products.length > 0 ? (
                <motion.div
                  key={`products-${page}`}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className={cn('grid gap-3 sm:gap-6', viewMode === 'grid' ? 'grid-cols-2 xl:grid-cols-3' : 'grid-cols-1')}
                >
                  {products.map((product) => (
                    <ProductCard key={product.id} product={product} />
                  ))}
                </motion.div>
              ) : (
                <motion.div key="empty" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="py-24 text-center">
                  <div className="w-20 h-20 bg-brand-surface-alt rounded-full flex items-center justify-center mx-auto mb-6 text-brand-text-muted">
                    <Search size={40} />
                  </div>
                  <h3 className="text-2xl font-black font-display uppercase italic tracking-tighter mb-2">Nothing found</h3>
                  <p className="text-brand-text-secondary mb-8">Try removing a filter or searching for something else.</p>
                  <Button variant="outline" onClick={clearFilters}>Clear All Filters</Button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Pagination */}
            {!isLoading && totalPages > 1 && (
              <nav className="mt-12 flex items-center justify-center gap-3" aria-label="Pagination">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => { update({ page: String(page - 1) }, true); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                >
                  Prev
                </Button>
                <span className="text-sm font-bold">
                  Page {page} of {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => { update({ page: String(page + 1) }, true); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                >
                  Next
                </Button>
              </nav>
            )}
          </main>
        </div>
      </div>

      {/* Mobile Filter Drawer */}
      <AnimatePresence>
        {isFilterOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsFilterOpen(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[2000]"
            />
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              className="fixed inset-y-0 right-0 w-full max-w-sm bg-white z-[2001] flex flex-col"
            >
              <div className="flex items-center justify-between p-6 border-b border-brand-border">
                <h2 className="text-2xl font-black font-display italic uppercase tracking-tighter">Filters</h2>
                <button onClick={() => setIsFilterOpen(false)} aria-label="Close filters" className="p-2 bg-brand-surface-alt rounded-full">
                  <X size={20} />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-6">{filterPanel}</div>
              <div className="p-4 border-t border-brand-border grid grid-cols-2 gap-3">
                <Button variant="ghost" onClick={clearFilters}>Clear All</Button>
                <Button onClick={() => setIsFilterOpen(false)}>{isLoading ? 'Show results' : `Show ${total} result${total === 1 ? '' : 's'}`}</Button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};

export default Shop;
