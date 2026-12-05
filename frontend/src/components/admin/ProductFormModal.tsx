import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion, AnimatePresence } from 'framer-motion';
import { FiX, FiPlus, FiTrash2, FiZap, FiImage, FiUpload } from 'react-icons/fi';
import toast from 'react-hot-toast';
import axiosInstance from '../../config/axiosInstance';
import { AUDIENCE_LABELS, type Audience, type Brand, type Product, type ProductVariant } from '../../types/product';
import { OPTION_FIELDS, OPTION_LABELS, type OptionField } from '../../utils/variants';

/**
 * Owner form for creating/editing a product with its variants.
 * A product with no options (e.g. dumbbells) has one row; shoes/clothes/supplements
 * have one row per size/colour/flavour/weight combination, each with its own price and stock.
 */

interface Props {
  open: boolean;
  product: (Product & { variants?: ProductVariant[] }) | null;
  categories: { id: string; name: string; parentId?: string | null; reorderDays?: number | null }[];
  brands: Brand[];
  onClose: () => void;
  onSaved: () => void;
}

type Row = {
  key: string;
  id?: string;
  size: string;
  color: string;
  flavor: string;
  weight: string;
  mrp: string;
  price: string;
  wholesalePrice: string;
  stock: string;
  sku: string;
  /** YYYY-MM-DD or '' */
  expiry: string;
  batch: string;
  expiryHidden?: boolean;
};

const emptyRow = (): Row => ({
  key: Math.random().toString(36).slice(2),
  size: '', color: '', flavor: '', weight: '', mrp: '', price: '', wholesalePrice: '', stock: '0', sku: '', expiry: '', batch: '',
});

/** Label details required on packaged goods (Legal Metrology) and food/supplements (FSSAI). */
const LABEL_FIELDS = ['Net Quantity', 'Manufacturer', 'Marketed By', 'Country of Origin', 'FSSAI Lic. No.', 'Veg / Non-Veg', 'Best Before'];

const input = 'w-full bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2.5 text-xs font-bold focus:border-brand-accent outline-none transition-all';
const label = 'text-[10px] font-black uppercase tracking-widest text-brand-text-muted';
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

const ProductFormModal: React.FC<Props> = ({ open, product, categories, brands, onClose, onSaved }) => {
  const isEditing = !!product;
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [brandId, setBrandId] = useState('');
  const [audience, setAudience] = useState<Audience | ''>('');
  const [images, setImages] = useState<string[]>([]);
  const [imageUrl, setImageUrl] = useState('');
  const [specs, setSpecs] = useState<{ key: string; value: string }[]>([]);
  const [isActive, setIsActive] = useState(true);
  const [isFeatured, setIsFeatured] = useState(false);
  const [hsnCode, setHsnCode] = useState('');
  const [gstRate, setGstRate] = useState('');
  const [weightGrams, setWeightGrams] = useState('');
  const [reorderDays, setReorderDays] = useState('');
  const [returnPolicy, setReturnPolicy] = useState<'RETURNABLE' | 'EXCHANGE_ONLY' | 'NON_RETURNABLE'>('RETURNABLE');
  const [sizeChartId, setSizeChartId] = useState('');
  const [fitNote, setFitNote] = useState('');
  const [uploading, setUploading] = useState(false);
  const [options, setOptions] = useState<OptionField[]>([]);
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  // Bulk generator inputs, e.g. size: "6, 7, 8"
  const [gen, setGen] = useState<Record<OptionField, string>>({ size: '', color: '', flavor: '', weight: '' });
  const [bulk, setBulk] = useState({ mrp: '', price: '', wholesalePrice: '', stock: '' });

  useEffect(() => {
    if (!open) return;
    // Hidden-for-expiry variants stay in the form (leaving them out would retire them on save).
    const variants = (product?.variants || []).filter((v) => v.isActive !== false || v.expiryHidden);
    setName(product?.name || '');
    setDescription(product?.description || '');
    setCategoryId(product?.categoryId || product?.category?.id || '');
    setBrandId(product?.brandId || product?.brand?.id || '');
    setAudience((product?.audience as Audience) || '');
    setImages(product?.images || []);
    setImageUrl('');
    setSpecs(Object.entries(product?.specs || {}).map(([key, value]) => ({ key, value: String(value) })));
    setIsActive(product?.isActive ?? true);
    setIsFeatured(product?.isFeatured ?? false);
    setHsnCode(product?.hsnCode || '');
    setGstRate(product?.gstRate === null || product?.gstRate === undefined ? '' : String(product.gstRate));
    setWeightGrams(product?.weightGrams ? String(product.weightGrams) : '');
    setReorderDays(product?.reorderDays ? String(product.reorderDays) : '');
    setReturnPolicy(((product as any)?.returnPolicy as any) || 'RETURNABLE');
    setSizeChartId((product as any)?.sizeChartId || '');
    setFitNote((product as any)?.fitNote || '');
    setOptions(OPTION_FIELDS.filter((f) => variants.some((v) => v[f])));
    setRows(
      variants.length
        ? variants.map((v) => ({
            key: v.id,
            id: v.id,
            size: v.size || '',
            color: v.color || '',
            flavor: v.flavor || '',
            weight: v.weight || '',
            mrp: String(v.comparePrice ?? v.price),
            price: String(v.price),
            wholesalePrice: String(v.wholesalePrice ?? 0),
            stock: String(v.stock),
            sku: v.sku || '',
            expiry: v.expiryDate ? v.expiryDate.slice(0, 10) : '',
            batch: v.batchNo || '',
            expiryHidden: !!v.expiryHidden,
          }))
        : [emptyRow()]
    );
    setGen({ size: '', color: '', flavor: '', weight: '' });
    setBulk({ mrp: '', price: '', wholesalePrice: '', stock: '' });
  }, [open, product]);

  const selectedCategory = categories.find((c) => c.id === categoryId);
  const parentName = selectedCategory?.parentId ? categories.find((c) => c.id === selectedCategory.parentId)?.name : selectedCategory?.name;
  const isSupplement = /supplement|nutrition|protein|vitamin/i.test(`${parentName} ${selectedCategory?.name}`);

  // Size charts: the one this product picks, or the one its category/brand uses automatically.
  const { data: sizeCharts = [] } = useQuery<{ id: string; name: string; categoryId: string | null; brandId: string | null; audience: string | null }[]>({
    queryKey: ['size-charts'],
    queryFn: async () => (await axiosInstance.get('/size-charts')).data.data,
    enabled: open,
    staleTime: 60_000,
  });
  const autoChart = useMemo(() => {
    const ids = [categoryId, selectedCategory?.parentId].filter(Boolean);
    const rank = (c: { categoryId: string | null; brandId: string | null; audience: string | null }) =>
      ids.indexOf(c.categoryId || '') * 4 + (c.brandId ? 0 : 2) + (c.audience ? 0 : 1);
    return sizeCharts
      .filter((c) => c.categoryId && ids.includes(c.categoryId) && (!c.brandId || c.brandId === brandId) && (!c.audience || c.audience === audience))
      .sort((a, b) => rank(a) - rank(b))[0];
  }, [sizeCharts, categoryId, brandId, audience, selectedCategory?.parentId]);

  const sortedCategories = useMemo(() => {
    const top = categories.filter((c) => !c.parentId);
    return top.flatMap((t) => [t, ...categories.filter((c) => c.parentId === t.id)]);
  }, [categories]);

  const setRow = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const toggleOption = (f: OptionField) => {
    setOptions((cur) => (cur.includes(f) ? cur.filter((x) => x !== f) : OPTION_FIELDS.filter((x) => x === f || cur.includes(x))));
  };

  /** Build one row per combination of the comma-separated values, keeping rows that already exist. */
  const generate = () => {
    const lists = options.map((f) => ({ f, values: gen[f].split(',').map((s) => s.trim()).filter(Boolean) }));
    if (!lists.length || lists.some((l) => !l.values.length)) {
      toast.error(`Enter comma-separated values for: ${options.map((f) => OPTION_LABELS[f]).join(', ')}`);
      return;
    }
    let combos: Partial<Record<OptionField, string>>[] = [{}];
    for (const { f, values } of lists) combos = combos.flatMap((c) => values.map((v) => ({ ...c, [f]: v })));
    if (combos.length > 100) {
      toast.error('That makes more than 100 variants. Split it into separate products.');
      return;
    }
    const same = (r: Row, c: Partial<Record<OptionField, string>>) => options.every((f) => r[f].toLowerCase() === (c[f] || '').toLowerCase());
    const existing = rows.filter((r) => options.some((f) => r[f]));
    const next = combos.map((c) => existing.find((r) => same(r, c)) || { ...emptyRow(), ...c, ...Object.fromEntries(Object.entries(bulk).filter(([, v]) => v)) });
    setRows(next as Row[]);
    toast.success(`${next.length} variants ready - fill in prices and stock`);
  };

  const applyBulk = () => {
    const patch = Object.fromEntries(Object.entries(bulk).filter(([, v]) => v !== ''));
    if (!Object.keys(patch).length) return toast.error('Type a value in at least one "apply to all" box');
    setRows((rs) => rs.map((r) => ({ ...r, ...patch })));
  };

  const addImage = () => {
    const url = imageUrl.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) return toast.error('Image link must start with http:// or https://');
    setImages((imgs) => [...imgs, url].slice(0, 10));
    setImageUrl('');
  };

  /** Upload to Cloudinary through the API; the product stores only the CDN link. */
  const uploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 10 - images.length);
    e.target.value = '';
    if (!files.length) return;
    setUploading(true);
    try {
      for (const file of files) {
        if (file.size > MAX_UPLOAD_BYTES) {
          toast.error(`${file.name} is larger than 5 MB`);
          continue;
        }
        const form = new FormData();
        form.append('image', file);
        form.append('folder', 'products');
        const { data } = await axiosInstance.post('/uploads/image', form, { headers: { 'Content-Type': 'multipart/form-data' } });
        setImages((imgs) => [...imgs, data.data.url].slice(0, 10));
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Upload failed. You can paste an image link instead.');
    } finally {
      setUploading(false);
    }
  };

  const addLabelFields = () => {
    setSpecs((cur) => [...cur, ...LABEL_FIELDS.filter((k) => !cur.some((s) => s.key === k)).map((key) => ({ key, value: '' }))]);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!images.length) return toast.error('Add at least one product image');
    const variants = rows.map((r) => ({
      id: r.id,
      ...Object.fromEntries(OPTION_FIELDS.map((f) => [f, options.includes(f) ? r[f].trim() || null : null])),
      mrp: r.mrp,
      price: r.price || undefined,
      wholesalePrice: r.wholesalePrice || 0,
      stock: r.stock || 0,
      sku: r.sku.trim() || null,
      expiryDate: r.expiry || null,
      batchNo: r.batch.trim() || null,
    }));
    if (options.length && rows.some((r) => options.some((f) => !r[f].trim()))) {
      return toast.error(`Every variant needs a ${options.map((f) => OPTION_LABELS[f].toLowerCase()).join(' and ')}`);
    }
    const payload = {
      name: name.trim(),
      description,
      categoryId: categoryId || null,
      brandId: brandId || null,
      audience: audience || null,
      images,
      specs: Object.fromEntries(specs.filter((s) => s.key.trim() && s.value.trim()).map((s) => [s.key.trim(), s.value.trim()])),
      isActive,
      isFeatured,
      hsnCode: hsnCode.trim() || null,
      gstRate: gstRate === '' ? null : Number(gstRate),
      weightGrams: weightGrams === '' ? null : Number(weightGrams),
      reorderDays: reorderDays === '' ? null : Number(reorderDays),
      returnPolicy,
      sizeChartId: sizeChartId || null,
      fitNote: fitNote.trim() || null,
      variants,
    };
    setSaving(true);
    const id = toast.loading(isEditing ? 'Saving changes...' : 'Creating product...');
    try {
      if (isEditing) await axiosInstance.put(`/products/${product!.id}`, payload);
      else await axiosInstance.post('/products', payload);
      toast.success(isEditing ? 'Product updated' : 'Product created', { id });
      onSaved();
      onClose();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not save the product', { id });
    } finally {
      setSaving(false);
    }
  };

  const totalStock = rows.reduce((n, r) => n + (parseInt(r.stock) || 0), 0);
  const showExpiry = isSupplement || rows.some((r) => r.expiry || r.batch);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[100] flex items-stretch sm:items-center justify-center sm:p-4">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} className="absolute inset-0 bg-brand-background/80 backdrop-blur-md" />
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="relative w-full max-w-5xl bg-brand-surface-alt border border-brand-border sm:rounded-brand-3xl shadow-brand-2xl overflow-hidden flex flex-col max-h-screen sm:max-h-[92vh]"
          >
            <div className="p-5 sm:p-6 border-b border-brand-border flex items-center justify-between bg-brand-background/50">
              <div>
                <h3 className="text-xl font-black italic uppercase tracking-tighter">{isEditing ? 'Edit Product' : 'Add Product'}</h3>
                <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">
                  {rows.length} variant{rows.length === 1 ? '' : 's'} • {totalStock} in stock
                </p>
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className="text-brand-text-muted hover:text-brand-error"><FiX className="w-5 h-5" /></button>
            </div>

            <form onSubmit={submit} className="p-5 sm:p-6 space-y-8 overflow-y-auto">
              {/* Basics */}
              <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1 md:col-span-2">
                  <label className={label}>Product name *</label>
                  <input required className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Biozyme Performance Whey" />
                </div>
                <div className="space-y-1">
                  <label className={label}>Brand</label>
                  <select className={input} value={brandId} onChange={(e) => setBrandId(e.target.value)}>
                    <option value="">No brand</option>
                    {brands.filter((b) => b.isActive !== false || b.id === brandId).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className={label}>Category</label>
                  <select className={input} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                    <option value="">No category</option>
                    {sortedCategories.map((c) => <option key={c.id} value={c.id}>{c.parentId ? `— ${c.name}` : c.name}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className={label}>For</label>
                  <select className={input} value={audience} onChange={(e) => setAudience(e.target.value as Audience | '')}>
                    <option value="">Everyone / not applicable</option>
                    {(Object.keys(AUDIENCE_LABELS) as Audience[]).map((a) => <option key={a} value={a}>{AUDIENCE_LABELS[a]}</option>)}
                  </select>
                </div>
                <div className="flex items-end gap-6 pb-1">
                  <label className="flex items-center gap-2 text-xs font-bold"><input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} /> Visible in shop</label>
                  <label className="flex items-center gap-2 text-xs font-bold"><input type="checkbox" checked={isFeatured} onChange={(e) => setIsFeatured(e.target.checked)} /> Featured</label>
                </div>
                <div className="space-y-1">
                  <label className={label}>HSN code (for GST invoice)</label>
                  <input className={input} inputMode="numeric" maxLength={8} value={hsnCode} onChange={(e) => setHsnCode(e.target.value.replace(/\D/g, ''))} placeholder={isSupplement ? 'e.g. 2106' : 'e.g. 6404 shoes, 6109 T-shirts'} />
                </div>
                <div className="space-y-1">
                  <label className={label}>GST rate %</label>
                  <select className={input} value={gstRate} onChange={(e) => setGstRate(e.target.value)}>
                    <option value="">Not set</option>
                    {[...new Set([0, 5, 18, 40, ...(gstRate !== '' ? [Number(gstRate)] : [])])].sort((x, y) => x - y).map((r) => <option key={r} value={r}>{r}%</option>)}
                  </select>
                  <p className="text-[9px] text-brand-text-muted">Confirm the HSN code and rate with your CA. Prices you enter include GST.</p>
                </div>
                <div className="space-y-1">
                  <label className={label}>Packed weight per unit (grams)</label>
                  <input className={input} type="number" min={1} value={weightGrams} onChange={(e) => setWeightGrams(e.target.value)} placeholder="e.g. 1200 for a 1 kg tub, 900 for shoes in a box" />
                  <p className="text-[9px] text-brand-text-muted">Used for courier rates. Weigh it packed, with the box.</p>
                </div>
                <div className="space-y-1">
                  <label className={label}>Returns</label>
                  <select className={input} value={returnPolicy} onChange={(e) => setReturnPolicy(e.target.value as any)}>
                    <option value="RETURNABLE">Return or exchange allowed</option>
                    <option value="EXCHANGE_ONLY">Exchange only (size/colour)</option>
                    <option value="NON_RETURNABLE">Not returnable (only if damaged/wrong)</option>
                  </select>
                  <p className="text-[9px] text-brand-text-muted">Supplements and opened food items are usually "Not returnable".</p>
                </div>
                {(() => {
                  const parent = categories.find((c) => c.id === selectedCategory?.parentId);
                  const fromCategory = selectedCategory?.reorderDays ?? parent?.reorderDays ?? null;
                  // Refill products: supplements, or any category the owner gave a "lasts about".
                  if (!isSupplement && !fromCategory && reorderDays === '') return null;
                  return (
                    <div className="space-y-1">
                      <label className={label} htmlFor="pf-reorder-days">One unit lasts about (days)</label>
                      <input
                        id="pf-reorder-days"
                        className={input}
                        type="number"
                        min={1}
                        max={365}
                        value={reorderDays}
                        onChange={(e) => setReorderDays(e.target.value)}
                        placeholder={fromCategory ? `Category: ${fromCategory} days` : 'e.g. 30 for a 1 kg tub'}
                      />
                      <p className="text-[9px] text-brand-text-muted">
                        Customers get a one-tap "running low?" reorder email a few days before. Blank = the category's setting
                        {fromCategory ? ` (${fromCategory} days)` : ' (not set)'}.
                      </p>
                    </div>
                  );
                })()}
                {!isSupplement && (
                  <>
                    <div className="space-y-1">
                      <label className={label} htmlFor="pf-size-chart">Size chart</label>
                      <select id="pf-size-chart" className={input} value={sizeChartId} onChange={(e) => setSizeChartId(e.target.value)}>
                        <option value="">{autoChart ? `Automatic: ${autoChart.name}` : 'Automatic (none for this category yet)'}</option>
                        {sizeCharts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                      <p className="text-[9px] text-brand-text-muted">Shown as "Size guide" on the product page. Make charts in the Size charts tab.</p>
                    </div>
                    <div className="space-y-1">
                      <label className={label} htmlFor="pf-fit-note">Fit note (optional)</label>
                      <input id="pf-fit-note" className={input} maxLength={160} value={fitNote} onChange={(e) => setFitNote(e.target.value)} placeholder="e.g. Runs small: order one size up" />
                      <p className="text-[9px] text-brand-text-muted">Shown next to the size buttons.</p>
                    </div>
                  </>
                )}
                <div className="space-y-1 md:col-span-2">
                  <label className={label}>Description</label>
                  <textarea rows={3} className={`${input} resize-y`} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What it is, key benefits, how to use" />
                </div>
              </section>

              {/* Images */}
              <section className="space-y-3">
                <p className={`${label} flex items-center gap-2`}><FiImage className="text-brand-accent" /> Images * (first one is the main photo)</p>
                <div className="flex flex-wrap gap-3">
                  {images.map((src, i) => (
                    <div key={i} className="relative w-20 h-20 rounded-brand-lg overflow-hidden border border-brand-border bg-brand-background">
                      <img src={src} alt="" className="w-full h-full object-cover" />
                      <button type="button" onClick={() => setImages((imgs) => imgs.filter((_, j) => j !== i))} aria-label="Remove image" className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-1"><FiX className="w-3 h-3" /></button>
                      {i > 0 && (
                        <button type="button" onClick={() => setImages((imgs) => [imgs[i], ...imgs.filter((_, j) => j !== i)])} className="absolute bottom-0 inset-x-0 bg-black/60 text-white text-[8px] font-black uppercase py-0.5">Make main</button>
                      )}
                    </div>
                  ))}
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input className={input} value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addImage(); } }} placeholder="Paste image link (https://...)" />
                  <button type="button" onClick={addImage} className="px-4 py-2.5 border border-brand-border rounded-brand-xl text-[10px] font-black uppercase whitespace-nowrap">Add link</button>
                  <label className={`px-4 py-2.5 border border-brand-border rounded-brand-xl text-[10px] font-black uppercase whitespace-nowrap flex items-center gap-2 justify-center ${uploading ? 'opacity-60 cursor-wait' : 'cursor-pointer'}`}>
                    <FiUpload /> {uploading ? 'Uploading…' : 'Upload photos'}
                    <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" multiple disabled={uploading} className="hidden" onChange={uploadImage} />
                  </label>
                </div>
              </section>

              {/* Options & variants */}
              <section className="space-y-4">
                <div>
                  <p className={label}>This product comes in different…</p>
                  <div className="flex flex-wrap gap-2 mt-2">
                    {OPTION_FIELDS.map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => toggleOption(f)}
                        className={`px-4 py-2 rounded-full border text-xs font-bold ${options.includes(f) ? 'bg-brand-accent border-brand-accent text-brand-background' : 'border-brand-border text-brand-text-secondary'}`}
                      >
                        {OPTION_LABELS[f]}
                      </button>
                    ))}
                  </div>
                  {!options.length && <p className="text-[10px] text-brand-text-muted mt-2">None selected: one price and stock for the whole product.</p>}
                </div>

                {options.length > 0 && (
                  <div className="bg-brand-background/40 border border-brand-border rounded-brand-2xl p-4 space-y-3">
                    <p className={`${label} flex items-center gap-2`}><FiZap className="text-brand-accent" /> Quick create: list values separated by commas</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {options.map((f) => (
                        <input
                          key={f}
                          className={input}
                          value={gen[f]}
                          onChange={(e) => setGen({ ...gen, [f]: e.target.value })}
                          placeholder={{ size: 'Sizes e.g. 6, 7, 8, 9, 10  or  S, M, L, XL', color: 'Colours e.g. Black, White', flavor: 'Flavours e.g. Chocolate, Vanilla', weight: 'Weights e.g. 1kg, 2kg' }[f]}
                        />
                      ))}
                    </div>
                    <button type="button" onClick={generate} className="px-4 py-2 bg-brand-text-primary text-brand-background rounded-brand-xl text-[10px] font-black uppercase">Create all combinations</button>
                  </div>
                )}

                {/* Apply to all */}
                {rows.length > 1 && (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end">
                    {(['mrp', 'price', 'wholesalePrice', 'stock'] as const).map((k) => (
                      <div key={k} className="space-y-1">
                        <label className={label}>{{ mrp: 'MRP', price: 'Selling price', wholesalePrice: 'Buying price', stock: 'Stock' }[k]} (all)</label>
                        <input type="number" min={0} className={input} value={bulk[k]} onChange={(e) => setBulk({ ...bulk, [k]: e.target.value })} />
                      </div>
                    ))}
                    <button type="button" onClick={applyBulk} className="px-4 py-2.5 border border-brand-border rounded-brand-xl text-[10px] font-black uppercase">Apply to all</button>
                  </div>
                )}

                <div className="overflow-x-auto -mx-5 sm:mx-0 px-5 sm:px-0">
                  <table className={`w-full ${showExpiry ? 'min-w-[980px]' : 'min-w-[720px]'} text-left`}>
                    <thead>
                      <tr className={`${label} border-b border-brand-border`}>
                        {options.map((f) => <th key={f} className="py-2 pr-2">{OPTION_LABELS[f]}</th>)}
                        <th className="py-2 pr-2">MRP ₹ *</th>
                        <th className="py-2 pr-2">Selling ₹ *</th>
                        <th className="py-2 pr-2 text-brand-error">Buying ₹</th>
                        <th className="py-2 pr-2">Stock</th>
                        <th className="py-2 pr-2">SKU</th>
                        {showExpiry && <th className="py-2 pr-2">Best before</th>}
                        {showExpiry && <th className="py-2 pr-2">Batch</th>}
                        <th className="py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => {
                        const mrp = parseFloat(r.mrp);
                        const price = parseFloat(r.price);
                        const off = mrp > 0 && price > 0 && price <= mrp ? Math.round((1 - price / mrp) * 100) : null;
                        return (
                          <tr key={r.key} className="border-b border-brand-border/50">
                            {options.map((f) => (
                              <td key={f} className="py-2 pr-2"><input className={input} value={r[f]} onChange={(e) => setRow(r.key, { [f]: e.target.value })} /></td>
                            ))}
                            <td className="py-2 pr-2"><input required type="number" min={1} step="0.01" className={input} value={r.mrp} onChange={(e) => setRow(r.key, { mrp: e.target.value })} /></td>
                            <td className="py-2 pr-2">
                              <input required type="number" min={1} step="0.01" className={input} value={r.price} onChange={(e) => setRow(r.key, { price: e.target.value })} />
                              {off !== null && off > 0 && <span className="text-[9px] font-black text-emerald-500">{off}% off</span>}
                              {price > mrp && <span className="text-[9px] font-black text-brand-error">More than MRP</span>}
                            </td>
                            <td className="py-2 pr-2"><input type="number" min={0} step="0.01" className={input} value={r.wholesalePrice} onChange={(e) => setRow(r.key, { wholesalePrice: e.target.value })} /></td>
                            <td className="py-2 pr-2"><input type="number" min={0} step={1} className={input} value={r.stock} onChange={(e) => setRow(r.key, { stock: e.target.value })} /></td>
                            <td className="py-2 pr-2"><input className={input} value={r.sku} onChange={(e) => setRow(r.key, { sku: e.target.value })} /></td>
                            {showExpiry && (
                              <td className="py-2 pr-2">
                                <input type="date" className={input} value={r.expiry} onChange={(e) => setRow(r.key, { expiry: e.target.value })} aria-label="Best before date" />
                                {r.expiryHidden && <span className="text-[9px] font-black text-brand-error">Hidden: too close to expiry</span>}
                              </td>
                            )}
                            {showExpiry && <td className="py-2 pr-2"><input className={input} maxLength={40} value={r.batch} onChange={(e) => setRow(r.key, { batch: e.target.value })} aria-label="Batch number" /></td>}
                            <td className="py-2">
                              <button type="button" disabled={rows.length === 1} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label="Remove variant" className="p-2 text-brand-text-muted hover:text-brand-error disabled:opacity-30"><FiTrash2 /></button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {options.length > 0 && (
                  <button type="button" onClick={() => setRows((rs) => [...rs, emptyRow()])} className="text-[10px] font-black uppercase text-brand-accent flex items-center gap-1"><FiPlus /> Add variant</button>
                )}
                <p className="text-[10px] text-brand-text-muted">Buying price is only visible to you; it is used for profit reports. Variants that were already ordered are hidden instead of deleted.</p>
                {showExpiry && (
                  <p className="text-[10px] text-brand-text-muted">Best before: the date printed on the pack you are selling now. Stock close to expiry is hidden from the shop automatically; enter the new batch's date when you restock to show it again.</p>
                )}
              </section>

              {/* Label details */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className={label}>Label details / specifications</p>
                  <button type="button" onClick={addLabelFields} className="text-[10px] font-black uppercase text-brand-accent">
                    + Add standard label fields{isSupplement ? ' (needed for supplements)' : ''}
                  </button>
                </div>
                {specs.map((s, i) => (
                  <div key={i} className="grid grid-cols-[1fr_2fr_auto] gap-2">
                    <input className={input} value={s.key} placeholder="e.g. Material" onChange={(e) => setSpecs((cur) => cur.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} />
                    <input className={input} value={s.value} placeholder="Value" onChange={(e) => setSpecs((cur) => cur.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                    <button type="button" onClick={() => setSpecs((cur) => cur.filter((_, j) => j !== i))} aria-label="Remove row" className="p-2 text-brand-text-muted hover:text-brand-error"><FiTrash2 /></button>
                  </div>
                ))}
                <button type="button" onClick={() => setSpecs((cur) => [...cur, { key: '', value: '' }])} className="text-[10px] font-black uppercase text-brand-text-muted flex items-center gap-1"><FiPlus /> Add row</button>
              </section>

              <button
                type="submit"
                disabled={saving}
                className="w-full bg-brand-accent text-brand-background py-4 rounded-brand-2xl text-[11px] font-black uppercase tracking-[0.3em] disabled:opacity-60"
              >
                {saving ? 'Saving…' : isEditing ? 'Save Changes' : 'Create Product'}
              </button>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export default ProductFormModal;
