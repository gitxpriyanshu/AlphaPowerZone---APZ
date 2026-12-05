/**
 * Small CSV reader/writer (no dependency) that copes with what Excel and Google Sheets produce:
 * quoted fields with commas/newlines, "" escapes, a UTF-8 BOM, CRLF line ends, and ; or tab
 * separators (Excel uses ; in some regions).
 */

/** Parse CSV text into rows of cells. Fully blank rows are dropped; each row keeps its file line number. */
export const parseCsv = (text: string): { line: number; cells: string[] }[] => {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const count = (ch: string) => firstLine.split(ch).length - 1;
  const sep = count('\t') > count(',') && count('\t') >= count(';') ? '\t' : count(';') > count(',') ? ';' : ',';

  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowStart = 1;

  const endCell = () => {
    cells.push(cell);
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (cells.some((c) => c.trim() !== '')) rows.push({ line: rowStart, cells });
    cells = [];
    rowStart = line;
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
    } else if (ch === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (ch === sep) {
      endCell();
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      line++;
      endRow();
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || cells.length) endRow();
  return rows;
};

const needsQuotes = /[",\r\n]|^\s|\s$/;

/**
 * One CSV field. Cells starting with = + - @ are prefixed with ' so a spreadsheet never runs them
 * as formulas (CSV injection), except plain negative numbers.
 */
const field = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return needsQuotes.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Build CSV text (with a BOM so Excel shows ₹ and other non-English characters correctly). */
export const toCsv = (rows: unknown[][]) => '﻿' + rows.map((r) => r.map(field).join(',')).join('\r\n') + '\r\n';
