import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Ruler, X } from 'lucide-react';
import { cn } from '@utils/cn';

export interface SizeChart {
  id: string;
  name: string;
  unit: 'cm' | 'in';
  columns: string[];
  measureColumns: number[];
  rows: string[][];
  howToMeasure: string | null;
  note: string | null;
}

const CM_PER_IN = 2.54;
const round = (n: number) => String(Math.round(n * 10) / 10);

/** Convert every number in a cell ("96-101", "26.2") between cm and inches. */
const convertCell = (cell: string, from: 'cm' | 'in', to: 'cm' | 'in') =>
  from === to ? cell : cell.replace(/\d+(?:\.\d+)?/g, (n) => round(from === 'cm' ? Number(n) / CM_PER_IN : Number(n) * CM_PER_IN));

/** "96-101" -> [96, 101]; "26.2" -> [26.2, 26.2]; text -> null. */
const rangeOf = (cell: string): [number, number] | null => {
  const nums = (cell.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  if (!nums.length) return null;
  return [Math.min(...nums), Math.max(...nums)];
};

/**
 * Pick the row for a measurement: the row whose range holds it; otherwise the smallest row that
 * is at least that big (better a little roomy than too tight); otherwise the biggest row.
 */
const rowFor = (rows: string[][], col: number, value: number) => {
  const ranges = rows.map((r) => rangeOf(r[col] || ''));
  const inside = ranges.findIndex((r) => r && value >= r[0] && value <= r[1]);
  if (inside >= 0) return inside;
  let best = -1;
  ranges.forEach((r, i) => {
    if (r && r[0] >= value && (best < 0 || r[0] < (ranges[best] as [number, number])[0])) best = i;
  });
  if (best >= 0) return best;
  let biggest = -1;
  ranges.forEach((r, i) => {
    if (r && (biggest < 0 || r[1] > (ranges[biggest] as [number, number])[1])) biggest = i;
  });
  return biggest;
};

/** "Size guide" link that opens the chart, with cm/inch switch and a "find my size" helper. */
const SizeGuide: React.FC<{ chart: SizeChart; selectedSize?: string; onPick?: (size: string) => void; fitNote?: string | null }> = ({
  chart,
  selectedSize,
  onPick,
  fitNote,
}) => {
  const [open, setOpen] = useState(false);
  const [unit, setUnit] = useState<'cm' | 'in'>(chart.unit);
  const [measure, setMeasure] = useState('');
  const closeRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const hasMeasures = chart.measureColumns.length > 0;
  const findCol = chart.measureColumns[0];

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
      openerRef.current?.focus();
    };
  }, [open]);

  const rows = useMemo(
    () => chart.rows.map((r) => r.map((cell, i) => (chart.measureColumns.includes(i) ? convertCell(cell, chart.unit, unit) : cell))),
    [chart, unit]
  );
  const value = Number(measure.replace(',', '.'));
  const match = hasMeasures && measure && value > 0 ? rowFor(rows, findCol, value) : -1;

  return (
    <>
      <button
        ref={openerRef}
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-brand-accent hover:underline"
      >
        <Ruler size={14} /> Size guide
      </button>

      {open && (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/60 sm:p-4" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="size-guide-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto bg-brand-surface border border-brand-border rounded-t-brand-2xl sm:rounded-brand-2xl p-5 sm:p-8 shadow-brand-lg"
          >
            <div className="flex items-start justify-between gap-4 mb-5">
              <div>
                <h2 id="size-guide-title" className="text-xl sm:text-2xl font-black uppercase italic tracking-tighter">Size guide</h2>
                <p className="text-xs text-brand-text-muted mt-1">{chart.name}</p>
              </div>
              <button ref={closeRef} type="button" onClick={() => setOpen(false)} aria-label="Close size guide" className="p-2 -m-2 rounded-full hover:bg-brand-surface-alt">
                <X size={20} />
              </button>
            </div>

            {(fitNote || chart.note) && (
              <p className="mb-4 rounded-brand-md bg-brand-accent/10 border border-brand-accent/30 px-4 py-3 text-sm font-bold text-brand-text-primary">
                {fitNote || chart.note}
              </p>
            )}

            {hasMeasures && (
              <div className="flex flex-wrap items-end gap-3 mb-4">
                <label className="flex-1 min-w-[180px]">
                  <span className="block text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-1.5">
                    Your {chart.columns[findCol].toLowerCase()} ({unit})
                  </span>
                  <input
                    inputMode="decimal"
                    value={measure}
                    onChange={(e) => setMeasure(e.target.value.replace(/[^0-9.,]/g, '').slice(0, 6))}
                    placeholder={`e.g. ${rangeOf(rows[Math.floor(rows.length / 2)]?.[findCol] || '')?.[0] ?? ''}`}
                    className="w-full bg-brand-background border border-brand-border rounded-brand-md px-4 py-2.5 text-sm outline-none focus:border-brand-accent"
                  />
                </label>
                <div role="group" aria-label="Units" className="flex rounded-brand-md border border-brand-border overflow-hidden">
                  {(['cm', 'in'] as const).map((u) => (
                    <button
                      key={u}
                      type="button"
                      aria-pressed={unit === u}
                      onClick={() => {
                        if (unit === u) return;
                        if (value > 0) setMeasure(round(u === 'in' ? value / CM_PER_IN : value * CM_PER_IN));
                        setUnit(u);
                      }}
                      className={cn('px-4 py-2.5 text-xs font-black uppercase', unit === u ? 'bg-brand-accent text-white' : 'text-brand-text-secondary')}
                    >
                      {u === 'cm' ? 'cm' : 'inches'}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {match >= 0 && (
              <p className="mb-4 text-sm" role="status">
                Your size: <b className="text-brand-accent">{rows[match][0]}</b>
                {onPick && rows[match][0] !== selectedSize && (
                  <button
                    type="button"
                    onClick={() => {
                      onPick(rows[match][0]);
                      setOpen(false);
                    }}
                    className="ml-3 text-xs font-black uppercase tracking-widest text-brand-accent underline"
                  >
                    Choose {rows[match][0]}
                  </button>
                )}
              </p>
            )}

            <div className="overflow-x-auto -mx-5 sm:mx-0 px-5 sm:px-0">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr>
                    {chart.columns.map((c, i) => (
                      <th key={i} scope="col" className="text-left px-3 py-2 border-b-2 border-brand-border text-[10px] font-black uppercase tracking-widest text-brand-text-muted whitespace-nowrap">
                        {c}
                        {chart.measureColumns.includes(i) && <span className="normal-case font-bold"> ({unit})</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, ri) => (
                    <tr
                      key={ri}
                      className={cn(
                        'border-b border-brand-border/60',
                        ri === match && 'bg-brand-accent/15',
                        r[0] === selectedSize && ri !== match && 'bg-brand-surface-alt'
                      )}
                    >
                      {r.map((cell, ci) =>
                        ci === 0 ? (
                          <th key={ci} scope="row" className="text-left px-3 py-2.5 font-black whitespace-nowrap">
                            {cell}
                            {cell === selectedSize && <span className="ml-2 text-[10px] font-bold text-brand-text-muted">selected</span>}
                          </th>
                        ) : (
                          <td key={ci} className="px-3 py-2.5 font-mono whitespace-nowrap">{cell || '–'}</td>
                        )
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {chart.howToMeasure && (
              <div className="mt-6">
                <h3 className="text-xs font-black uppercase tracking-widest mb-2">How to measure</h3>
                <p className="text-sm text-brand-text-secondary whitespace-pre-line leading-relaxed">{chart.howToMeasure}</p>
              </div>
            )}
            <p className="mt-4 text-xs text-brand-text-muted">Between two sizes? Pick the bigger one.</p>
          </div>
        </div>
      )}
    </>
  );
};

export default SizeGuide;
