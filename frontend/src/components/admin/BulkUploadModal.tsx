import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { FiX, FiDownload, FiUpload, FiAlertTriangle, FiCheckCircle } from 'react-icons/fi';
import toast from 'react-hot-toast';
import axiosInstance from '../../config/axiosInstance';
import { saveFile, istDate } from '../../utils/csv';

type ImportResult = {
  applied: boolean;
  rows: { line: number; product: string; option: string | null; sku: string | null; action: 'create' | 'update' | 'unchanged'; changes: string[]; expiry: string | null }[];
  errors: { line: number; message: string }[];
  warnings: string[];
  summary: {
    productsCreated: number;
    productsUpdated: number;
    variantsCreated: number;
    variantsUpdated: number;
    unchanged: number;
    newCategories: string[];
    newBrands: string[];
  };
};

const MAX_BYTES = 5 * 1024 * 1024;
const btn = 'flex items-center justify-center gap-2 px-4 py-3 border border-brand-border rounded-brand-xl text-[10px] font-black uppercase tracking-widest hover:border-brand-accent hover:text-brand-accent transition-all';

/** Download the catalog (or the empty template) as CSV, with the logged-in owner's token. */
export const downloadCatalogCsv = async (template = false) => {
  const id = toast.loading(template ? 'Preparing template…' : 'Preparing catalog file…');
  try {
    const res = await axiosInstance.get('/products/export.csv', { params: template ? { template: 1 } : {}, responseType: 'blob' });
    saveFile(res.data, template ? 'apz-products-template.csv' : `apz-products-${istDate()}.csv`);
    toast.success('Downloaded', { id });
  } catch {
    toast.error('Could not download the file', { id });
  }
};

/**
 * Bulk add / update products from a CSV (one row per variant). The file is checked first and
 * nothing is saved until the owner sees the preview and presses "Apply". All or nothing.
 */
const BulkUploadModal: React.FC<{ open: boolean; onClose: () => void; onDone: () => void }> = ({ open, onClose, onDone }) => {
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setCsv(null);
    setFileName('');
    setPreview(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  const check = async (text: string) => {
    setBusy(true);
    try {
      const res = await axiosInstance.post('/products/import', { csv: text }, { params: { dryRun: true }, silent: true });
      setPreview(res.data.data);
    } catch (err: any) {
      setPreview(null);
      toast.error(err?.response?.data?.message || 'Could not read the file');
    } finally {
      setBusy(false);
    }
  };

  const choose = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_BYTES) return toast.error('The file is larger than 5 MB. Split it into smaller files.');
    if (/\.(xlsx?|numbers|ods)$/i.test(file.name)) return toast.error('Save the sheet as "CSV UTF-8" first (File → Save As / Download → CSV).');
    const text = await file.text();
    setCsv(text);
    setFileName(file.name);
    void check(text);
  };

  const apply = async () => {
    if (!csv) return;
    setBusy(true);
    const id = toast.loading('Saving products…');
    try {
      const res = await axiosInstance.post('/products/import', { csv }, { params: { dryRun: false }, silent: true });
      const result: ImportResult = res.data.data;
      if (!result.applied) {
        setPreview(result);
        toast.error('Something changed since the preview. Check the problems below.', { id });
        return;
      }
      const s = result.summary;
      toast.success(`Saved: ${s.variantsCreated} new, ${s.variantsUpdated} updated`, { id });
      onDone();
      close();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not save', { id });
    } finally {
      setBusy(false);
    }
  };

  const s = preview?.summary;
  const changes = s ? s.variantsCreated + s.variantsUpdated + s.productsUpdated : 0;
  const canApply = !!preview && !preview.errors.length && changes > 0 && !busy;

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[100] flex items-stretch sm:items-center justify-center sm:p-4">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} className="absolute inset-0 bg-brand-background/80 backdrop-blur-md" />
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="relative w-full max-w-4xl bg-brand-surface-alt border border-brand-border sm:rounded-brand-3xl shadow-brand-2xl overflow-hidden flex flex-col max-h-screen sm:max-h-[92vh]"
          >
            <div className="p-5 sm:p-6 border-b border-brand-border flex items-center justify-between bg-brand-background/50">
              <div>
                <h3 className="text-xl font-black italic uppercase tracking-tighter">Bulk upload</h3>
                <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">Add or update many products from a spreadsheet</p>
              </div>
              <button type="button" onClick={close} aria-label="Close" className="text-brand-text-muted hover:text-brand-error"><FiX className="w-5 h-5" /></button>
            </div>

            <div className="p-5 sm:p-6 space-y-6 overflow-y-auto">
              <ol className="text-xs text-brand-text-secondary space-y-1.5 list-decimal pl-4">
                <li><b>New products:</b> download the template. <b>Change prices or stock:</b> download your catalog.</li>
                <li>Open it in Excel or Google Sheets. One row per size/colour/flavour. Rows with the same product name become one product.</li>
                <li>A blank cell keeps the current value. Write <i>none</i> to remove an expiry date or batch.</li>
                <li>Save as <b>CSV</b> and upload it here. You'll see exactly what will change before anything is saved.</li>
              </ol>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button type="button" onClick={() => downloadCatalogCsv(true)} className={btn}><FiDownload /> Template</button>
                <button type="button" onClick={() => downloadCatalogCsv(false)} className={btn}><FiDownload /> My catalog</button>
                <label className={`${btn} bg-brand-accent/10 border-brand-accent/30 text-brand-accent ${busy ? 'opacity-60 cursor-wait' : 'cursor-pointer'}`}>
                  <FiUpload /> {busy ? 'Checking…' : csv ? 'Choose another file' : 'Choose CSV file'}
                  <input type="file" accept=".csv,text/csv,.xlsx,.xls" disabled={busy} className="hidden" onChange={choose} />
                </label>
              </div>
              <p className="text-[10px] text-brand-text-muted">
                Photos: upload them in the product form, or put https:// image links in the <i>images</i> column separated by |. Up to 2,000 rows per file.
              </p>

              {preview && (
                <div className="space-y-4">
                  <p className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted">Preview of {fileName}</p>

                  {preview.errors.length > 0 ? (
                    <div className="bg-brand-error/5 border border-brand-error/30 rounded-brand-2xl p-4">
                      <p className="flex items-center gap-2 text-xs font-black uppercase text-brand-error mb-2">
                        <FiAlertTriangle /> {preview.errors.length} problem{preview.errors.length === 1 ? '' : 's'}: nothing will be saved until they're fixed
                      </p>
                      <ul className="text-xs space-y-1 max-h-60 overflow-y-auto">
                        {preview.errors.slice(0, 100).map((e, i) => (
                          <li key={i}><span className="font-black">Row {e.line}:</span> {e.message}</li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    s && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {[
                          { label: 'New products', value: s.productsCreated },
                          { label: 'New variants', value: s.variantsCreated },
                          { label: 'Updated', value: s.variantsUpdated + s.productsUpdated },
                          { label: 'No change', value: s.unchanged },
                        ].map((c) => (
                          <div key={c.label} className="bg-brand-background/50 border border-brand-border rounded-brand-2xl p-3">
                            <p className="text-[9px] font-black uppercase tracking-widest text-brand-text-muted">{c.label}</p>
                            <p className="text-xl font-black italic">{c.value}</p>
                          </div>
                        ))}
                      </div>
                    )
                  )}

                  {s && (s.newCategories.length > 0 || s.newBrands.length > 0) && !preview.errors.length && (
                    <p className="text-xs bg-brand-warning/10 border border-brand-warning/30 rounded-brand-xl p-3">
                      Will also create
                      {s.newCategories.length > 0 && <> categories: <b>{s.newCategories.join(', ')}</b></>}
                      {s.newCategories.length > 0 && s.newBrands.length > 0 && ' and'}
                      {s.newBrands.length > 0 && <> brands: <b>{s.newBrands.join(', ')}</b></>}. Check the spelling if that's unexpected.
                    </p>
                  )}

                  {preview.warnings.length > 0 && (
                    <ul className="text-[11px] text-brand-text-muted list-disc pl-4 space-y-0.5">
                      {preview.warnings.slice(0, 20).map((w, i) => <li key={i}>{w}</li>)}
                    </ul>
                  )}

                  {preview.rows.length > 0 && (
                    <div className="overflow-x-auto max-h-80 border border-brand-border rounded-brand-2xl">
                      <table className="w-full min-w-[560px] text-left text-xs">
                        <thead className="sticky top-0 bg-brand-surface-alt">
                          <tr className="text-[9px] font-black uppercase tracking-widest text-brand-text-muted border-b border-brand-border">
                            <th className="p-2">Row</th><th className="p-2">Product</th><th className="p-2">Option</th><th className="p-2">What happens</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-brand-border/50">
                          {preview.rows.filter((r) => r.action !== 'unchanged').slice(0, 300).map((r) => (
                            <tr key={r.line}>
                              <td className="p-2 text-brand-text-muted">{r.line}</td>
                              <td className="p-2 font-bold">{r.product}</td>
                              <td className="p-2">
                                {r.option || '—'}{r.sku && <span className="text-brand-text-muted"> · {r.sku}</span>}
                                {r.expiry && <span className="block text-[10px] text-brand-text-muted">Best before {r.expiry}</span>}
                              </td>
                              <td className="p-2">
                                {r.action === 'create' ? <span className="text-emerald-500 font-black">New</span> : <span>Update: {r.changes.join(', ')}</span>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {!preview.errors.length && changes === 0 && (
                    <p className="flex items-center gap-2 text-xs text-brand-text-muted"><FiCheckCircle /> Everything in this file already matches your catalog.</p>
                  )}
                </div>
              )}
            </div>

            <div className="p-5 sm:p-6 border-t border-brand-border flex gap-3">
              <button type="button" onClick={close} className="flex-1 py-3.5 border border-brand-border rounded-brand-2xl text-[10px] font-black uppercase tracking-widest">Cancel</button>
              <button
                type="button"
                disabled={!canApply}
                onClick={apply}
                className="flex-[2] bg-brand-accent text-brand-background py-3.5 rounded-brand-2xl text-[10px] font-black uppercase tracking-[0.2em] disabled:opacity-40"
              >
                {busy && csv ? 'Working…' : 'Apply changes'}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export default BulkUploadModal;
