import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { FiAlertTriangle, FiDownload, FiFileText } from 'react-icons/fi';
import axiosInstance from '../../config/axiosInstance';
import { saveFile } from '../../utils/csv';

type Money = { value: number; taxable: number; cgst: number; sgst: number; igst: number };
type Report = {
  month: string;
  label: string;
  generatedAt: string;
  seller: { gstin: string | null; state: string | null };
  totals: { invoices: number; cancelled: number; returns: number; sales: Money; returnsValue: Money; net: Money };
  b2cs: (Money & { pos: string; rate: number })[];
  b2cl: { invoiceNumber: string; invoiceDate: string; pos: string; value: number; rates: (Money & { rate: number })[] }[];
  hsn: (Money & { hsn: string; description: string; uqc: string; qty: number; rate: number })[];
  documents: { from: string | null; to: string | null; total: number; cancelled: number };
  cancelled: { invoiceNumber: string; invoiceDate: string; status: string; value: number }[];
  warnings: string[];
};

const rs = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Last month in India, e.g. "2026-11": GSTR-1 is usually filed for the month that just ended. */
const lastMonth = () => {
  const ist = new Date(Date.now() + 330 * 60_000);
  const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

const FILES: { part: string; label: string; hint: string }[] = [
  { part: 'sales', label: 'Sales register', hint: 'Every invoice line' },
  { part: 'returns', label: 'Returns', hint: 'Refunds on delivered orders' },
  { part: 'b2cs', label: 'B2CS', hint: 'GSTR-1 table 7' },
  { part: 'b2cl', label: 'B2CL', hint: 'GSTR-1 table 5' },
  { part: 'hsn', label: 'HSN summary', hint: 'GSTR-1 table 12' },
];

const card = 'bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-5 sm:p-8';
const th = 'text-left text-[9px] font-black uppercase tracking-widest text-brand-text-muted py-2 pr-4 whitespace-nowrap';
const td = 'py-2 pr-4 text-xs whitespace-nowrap';
const num = `${td} text-right font-mono`;

/**
 * Monthly GST report: totals for GSTR-3B, B2CS / B2CL / HSN for GSTR-1, documents issued,
 * and CSV files to send to the CA. Figures match the invoices exactly.
 */
const GstReport: React.FC = () => {
  const [month, setMonth] = useState(lastMonth());
  const [r, setR] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    setLoading(true);
    axiosInstance
      .get('/analytics/gst', { params: { month } })
      .then((res) => setR(res.data.data))
      .catch(() => setR(null))
      .finally(() => setLoading(false));
  }, [month]);

  const download = async (part: string) => {
    const id = toast.loading('Preparing file…');
    try {
      const res = await axiosInstance.get('/analytics/gst.csv', { params: { month, part }, responseType: 'blob' });
      saveFile(res.data, `apz-gst-${month}-${part}.csv`);
      toast.success('Downloaded', { id });
    } catch {
      toast.error('Could not download the file', { id });
    }
  };

  const t = r?.totals;
  const tax = (m: Money) => m.cgst + m.sgst + m.igst;
  // GSTR-3B table 3.2: inter-state supplies to unregistered persons, by place of supply.
  const interState = r
    ? Object.values(
        [...r.b2cs.filter((x) => x.igst !== 0), ...r.b2cl.flatMap((b) => b.rates.map((x) => ({ ...x, pos: b.pos })))].reduce<Record<string, { pos: string; taxable: number; igst: number }>>((acc, x) => {
          const row = (acc[x.pos] ||= { pos: x.pos, taxable: 0, igst: 0 });
          row.taxable += x.taxable;
          row.igst += x.igst;
          return acc;
        }, {})
      ).sort((a, b) => a.pos.localeCompare(b.pos))
    : [];

  return (
    <div className="space-y-6">
      <div className={card}>
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">GST report</h3>
            <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">
              For GSTR-1 and GSTR-3B • all customers are unregistered (B2C)
            </p>
          </div>
          <label className="flex items-center gap-3">
            <span className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted">Month</span>
            <input
              type="month"
              value={month}
              max={new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7)}
              onChange={(e) => setMonth(e.target.value)}
              className="bg-white border border-brand-border rounded-brand-xl px-3 py-2 text-sm font-bold outline-none focus:border-brand-accent"
            />
          </label>
        </div>

        {loading && !r && <p className="text-xs text-brand-text-muted mt-6">Loading…</p>}
        {r && (
          <>
            {r.warnings.length > 0 && (
              <div className="mt-6 space-y-2 bg-amber-50 border border-amber-200 rounded-brand-xl p-4">
                {r.warnings.map((w) => (
                  <p key={w} className="text-xs text-amber-900 flex gap-2"><FiAlertTriangle className="flex-shrink-0 mt-0.5" /> {w}</p>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-6">
              {[
                { label: 'Invoices', value: String(t!.invoices), sub: t!.cancelled ? `+ ${t!.cancelled} cancelled` : 'none cancelled' },
                { label: 'Sales (incl. GST)', value: rs(t!.sales.value), sub: `${t!.returns} return${t!.returns === 1 ? '' : 's'}: −${rs(t!.returnsValue.value)}` },
                { label: 'Net taxable value', value: rs(t!.net.taxable), sub: 'Sales minus returns, before GST' },
                { label: 'GST payable', value: rs(tax(t!.net)), sub: `CGST ${rs(t!.net.cgst)} • SGST ${rs(t!.net.sgst)} • IGST ${rs(t!.net.igst)}` },
              ].map((x) => (
                <div key={x.label} className="bg-white/60 border border-brand-border rounded-brand-xl p-4 min-w-0">
                  <p className="text-[9px] font-black uppercase tracking-widest text-brand-text-muted">{x.label}</p>
                  <p className="text-lg sm:text-xl font-black mt-1 truncate">{x.value}</p>
                  <p className="text-[10px] text-brand-text-muted mt-1">{x.sub}</p>
                </div>
              ))}
            </div>

            <div className="mt-6">
              <p className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-2">Files for your CA ({r.label})</p>
              <div className="flex flex-wrap gap-2">
                {FILES.filter((f) => f.part !== 'b2cl' || r.b2cl.length).map((f) => (
                  <button key={f.part} onClick={() => download(f.part)} className="flex items-center gap-2 border border-brand-border px-4 py-3 rounded-brand-xl text-[10px] font-black uppercase tracking-widest hover:border-brand-accent hover:text-brand-accent transition-all">
                    <FiDownload className="w-4 h-4" />
                    <span className="text-left">{f.label}<span className="block text-[8px] text-brand-text-muted normal-case tracking-normal font-bold">{f.hint}</span></span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      {r && (
        <>
          <div className={card}>
            <h4 className="text-sm font-black uppercase tracking-widest flex items-center gap-2"><FiFileText /> GSTR-3B</h4>
            <p className="text-[10px] text-brand-text-muted mt-1 mb-4">3.1(a) Outward taxable supplies, and 3.2 inter-state supplies to unregistered persons.</p>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead><tr><th className={th}>Table</th><th className={`${th} text-right`}>Taxable value</th><th className={`${th} text-right`}>IGST</th><th className={`${th} text-right`}>CGST</th><th className={`${th} text-right`}>SGST</th></tr></thead>
                <tbody className="divide-y divide-brand-border/50">
                  <tr><td className={td}>3.1(a) Outward taxable supplies</td><td className={num}>{rs(t!.net.taxable)}</td><td className={num}>{rs(t!.net.igst)}</td><td className={num}>{rs(t!.net.cgst)}</td><td className={num}>{rs(t!.net.sgst)}</td></tr>
                  {interState.map((x) => (
                    <tr key={x.pos}><td className={td}>3.2 Unregistered • {x.pos}</td><td className={num}>{rs(x.taxable)}</td><td className={num}>{rs(x.igst)}</td><td className={num}>–</td><td className={num}>–</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className={card}>
            <h4 className="text-sm font-black uppercase tracking-widest">GSTR-1 • B2CS (table 7)</h4>
            <p className="text-[10px] text-brand-text-muted mt-1 mb-4">Sales minus returns, by place of supply and GST rate.</p>
            {r.b2cs.length ? (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead><tr><th className={th}>Place of supply</th><th className={`${th} text-right`}>Rate</th><th className={`${th} text-right`}>Taxable value</th><th className={`${th} text-right`}>IGST</th><th className={`${th} text-right`}>CGST</th><th className={`${th} text-right`}>SGST</th></tr></thead>
                  <tbody className="divide-y divide-brand-border/50">
                    {r.b2cs.map((x) => (
                      <tr key={`${x.pos}-${x.rate}`}><td className={td}>{x.pos}</td><td className={num}>{x.rate}%</td><td className={num}>{rs(x.taxable)}</td><td className={num}>{rs(x.igst)}</td><td className={num}>{rs(x.cgst)}</td><td className={num}>{rs(x.sgst)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-brand-text-muted">No sales this month.</p>
            )}
          </div>

          {r.b2cl.length > 0 && (
            <div className={card}>
              <h4 className="text-sm font-black uppercase tracking-widest">GSTR-1 • B2CL (table 5)</h4>
              <p className="text-[10px] text-brand-text-muted mt-1 mb-4">Inter-state invoices above ₹1,00,000 are reported one by one.</p>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead><tr><th className={th}>Invoice</th><th className={th}>Date</th><th className={th}>Place of supply</th><th className={`${th} text-right`}>Value</th><th className={`${th} text-right`}>Rate</th><th className={`${th} text-right`}>Taxable value</th></tr></thead>
                  <tbody className="divide-y divide-brand-border/50">
                    {r.b2cl.flatMap((b) => b.rates.map((x) => (
                      <tr key={`${b.invoiceNumber}-${x.rate}`}><td className={`${td} font-mono`}>{b.invoiceNumber}</td><td className={td}>{b.invoiceDate}</td><td className={td}>{b.pos}</td><td className={num}>{rs(b.value)}</td><td className={num}>{x.rate}%</td><td className={num}>{rs(x.taxable)}</td></tr>
                    )))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className={card}>
            <h4 className="text-sm font-black uppercase tracking-widest">GSTR-1 • HSN summary (table 12)</h4>
            <p className="text-[10px] text-brand-text-muted mt-1 mb-4">Net of returns. Shipping is the service code 996812.</p>
            {r.hsn.length ? (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead><tr><th className={th}>HSN</th><th className={th}>Description</th><th className={`${th} text-right`}>Qty</th><th className={`${th} text-right`}>Rate</th><th className={`${th} text-right`}>Taxable value</th><th className={`${th} text-right`}>IGST</th><th className={`${th} text-right`}>CGST</th><th className={`${th} text-right`}>SGST</th></tr></thead>
                  <tbody className="divide-y divide-brand-border/50">
                    {r.hsn.map((x) => (
                      <tr key={`${x.hsn}-${x.rate}`}><td className={`${td} font-mono ${x.hsn === '(missing)' ? 'text-brand-error' : ''}`}>{x.hsn}</td><td className={`${td} max-w-[180px] truncate`}>{x.description}</td><td className={num}>{x.uqc === 'NA' ? '–' : `${x.qty} ${x.uqc}`}</td><td className={num}>{x.rate}%</td><td className={num}>{rs(x.taxable)}</td><td className={num}>{rs(x.igst)}</td><td className={num}>{rs(x.cgst)}</td><td className={num}>{rs(x.sgst)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-brand-text-muted">No sales this month.</p>
            )}
          </div>

          <div className={card}>
            <h4 className="text-sm font-black uppercase tracking-widest">GSTR-1 • Documents issued (table 13)</h4>
            {r.documents.total ? (
              <p className="text-xs mt-3">
                Invoices <span className="font-mono font-bold">{r.documents.from}</span> to <span className="font-mono font-bold">{r.documents.to}</span>: {r.documents.total} issued, {r.documents.cancelled} cancelled, {r.documents.total - r.documents.cancelled} net.
              </p>
            ) : (
              <p className="text-xs text-brand-text-muted mt-3">No invoices this month.</p>
            )}
            {r.cancelled.length > 0 && (
              <p className="text-[10px] text-brand-text-muted mt-2">
                Cancelled (not delivered): {r.cancelled.map((c) => c.invoiceNumber).join(', ')}
              </p>
            )}
            <p className="text-[10px] text-brand-text-muted mt-4">
              A past month can change if one of its orders is cancelled later. Download the files when you file, and keep them.
            </p>
          </div>
        </>
      )}
    </div>
  );
};

export default GstReport;
