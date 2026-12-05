/**
 * CSV download helpers for the owner dashboard. Cells starting with = + - @ get a leading '
 * so Excel never runs them as formulas (CSV injection); a BOM keeps ₹ and Hindi text readable.
 */
const field = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const toCsv = (rows: unknown[][]) => '﻿' + rows.map((r) => r.map(field).join(',')).join('\r\n') + '\r\n';

/** Save a Blob (or text) as a file. */
export const saveFile = (data: Blob | string, filename: string, type = 'text/csv;charset=utf-8') => {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/** Today's date in India, e.g. 2026-12-05, for file names. */
export const istDate = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
