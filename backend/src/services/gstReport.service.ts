import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { toCsv } from '../utils/csv.js';
import { gstState } from '../utils/gstStates.js';
import { computeTax } from './invoice.service.js';

/**
 * Monthly GST report for filing GSTR-1 / GSTR-3B (all customers are unregistered, i.e. B2C).
 *
 * Every number comes from the same calculation as the invoice PDFs (computeTax), so the report
 * always matches the invoices customers received.
 *
 * - Sales: invoices dated in the month (India time). Exchange replacements have no invoice.
 * - Cancelled invoices: orders cancelled, returned to origin (RTO), or refunded without ever being
 *   delivered. The goods never reached the customer, so they are left out of sales and counted
 *   as cancelled in "Documents issued".
 * - Returns (credit notes): refunds processed in the month on delivered orders. A refund for a
 *   return is split over the items sent back; any other refund over the whole invoice.
 * - B2CS: net taxable value (sales minus returns) by place of supply and GST rate.
 * - B2CL: inter-state invoices above ₹1,00,000 must be reported invoice by invoice, not in B2CS.
 * - HSN summary: net quantity and values by HSN code and rate.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;
const IST_MS = 330 * 60_000;
const B2CL_LIMIT = 100_000;
const BATCH = 500;
const SHIPPING_HSN = '996812';

/** "2026-12" → the month's start and end as instants (India time). Defaults to this month. */
export const monthRange = (month?: string) => {
  const now = new Date(Date.now() + IST_MS);
  const m = (month || `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`).match(/^(\d{4})-(\d{2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[1] < 2020 || +m[1] > 2100) throw new ApiError(400, 'Month must look like 2026-12');
  const y = +m[1];
  const mo = +m[2] - 1;
  return {
    month: `${m[1]}-${m[2]}`,
    label: new Date(Date.UTC(y, mo, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    start: new Date(Date.UTC(y, mo, 1) - IST_MS),
    end: new Date(Date.UTC(y, mo + 1, 1) - IST_MS),
  };
};

const istDate = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);

const orderInclude = {
  items: { include: { product: { select: { name: true, hsnCode: true, gstRate: true } } } },
  address: true,
  user: { select: { name: true, email: true } },
} as const;

type Money = { value: number; taxable: number; cgst: number; sgst: number; igst: number };
const zero = (): Money => ({ value: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0 });
const add = (into: Money, m: Money, sign = 1) => {
  into.value += sign * m.value;
  into.taxable += sign * m.taxable;
  into.cgst += sign * m.cgst;
  into.sgst += sign * m.sgst;
  into.igst += sign * m.igst;
};
const rounded = <T extends Money>(m: T): T => ({ ...m, value: round2(m.value), taxable: round2(m.taxable), cgst: round2(m.cgst), sgst: round2(m.sgst), igst: round2(m.igst) });

/** One taxed line of an invoice or credit note. */
type Line = Money & { hsn: string; rate: number; qty: number; description: string; service: boolean };

const isCancelled = (o: { status: string; deliveredAt: Date | null }) =>
  o.status === 'CANCELLED' || o.status === 'RTO' || (o.status === 'REFUNDED' && !o.deliveredAt);

/** Split a GST-inclusive amount the same way computeTax does. */
const splitAmount = (amount: number, rate: number, intraState: boolean): Money => {
  if (!rate) return { value: round2(amount), taxable: round2(amount), cgst: 0, sgst: 0, igst: 0 };
  const taxable = round2(amount / (1 + rate / 100));
  const tax = round2(amount - taxable);
  return intraState
    ? { value: round2(amount), taxable, cgst: round2(tax / 2), sgst: round2(tax - round2(tax / 2)), igst: 0 }
    : { value: round2(amount), taxable, cgst: 0, sgst: 0, igst: tax };
};

/** Load orders in batches so a busy month doesn't load everything at once. */
async function* ordersWhere(where: object) {
  let cursor: string | undefined;
  for (;;) {
    const batch = await prisma.order.findMany({
      where,
      include: orderInclude,
      orderBy: { id: 'asc' },
      take: BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (!batch.length) return;
    yield* batch;
    cursor = batch[batch.length - 1].id;
  }
}

export const gstReport = async (month?: string) => {
  const range = monthRange(month);
  const warnings = new Set<string>();
  const noRate = new Set<string>();
  const noHsn = new Set<string>();
  const unknownStates = new Set<string>();

  const invoices: {
    invoiceNumber: string;
    invoiceDate: string;
    orderId: string;
    customer: string;
    pos: string;
    intraState: boolean;
    lines: Line[];
    total: Money;
  }[] = [];
  const cancelled: { invoiceNumber: string; invoiceDate: string; orderId: string; status: string; value: number }[] = [];

  const posOf = (state: string) => {
    const s = gstState(state);
    if (!s) unknownStates.add(state || '(blank)');
    return s?.label || `Unknown (${state || 'blank'})`;
  };

  const toLines = (tax: ReturnType<typeof computeTax>, items: { qty: number; product: { name: string } }[]): Line[] =>
    tax.lines.map((l, i) => {
      const service = i >= items.length; // shipping is added after the items
      if (!service) {
        if (l.rate === null) noRate.add(items[i].product.name);
        if (!l.hsn) noHsn.add(items[i].product.name);
      }
      return {
        hsn: service ? SHIPPING_HSN : l.hsn || '',
        rate: l.rate || 0,
        qty: service ? 0 : l.qty,
        description: service ? 'Shipping charges' : items[i].product.name,
        service,
        value: l.amount,
        taxable: l.taxable,
        cgst: l.cgst,
        sgst: l.sgst,
        igst: l.igst,
      };
    });

  /* ---------------------------- sales (invoices) ---------------------------- */
  for await (const o of ordersWhere({ invoiceNumber: { not: null }, invoiceDate: { gte: range.start, lt: range.end }, paymentMethod: { not: 'EXCHANGE' } })) {
    const date = istDate(o.invoiceDate!);
    if (isCancelled(o)) {
      cancelled.push({ invoiceNumber: o.invoiceNumber!, invoiceDate: date, orderId: o.id, status: o.status, value: o.total });
      continue;
    }
    const tax = computeTax(o);
    const lines = toLines(tax, o.items);
    const total = zero();
    lines.forEach((l) => add(total, l));
    invoices.push({
      invoiceNumber: o.invoiceNumber!,
      invoiceDate: date,
      orderId: o.id,
      customer: o.address.name || o.user.name,
      pos: posOf(o.address.state),
      intraState: tax.intraState,
      lines,
      total: rounded(total),
    });
  }

  /* ----------------------- returns and refunds (credit notes) ----------------------- */
  const refunds = await prisma.refund.findMany({
    where: { status: 'PROCESSED', createdAt: { gte: range.start, lt: range.end } },
    include: {
      order: { include: orderInclude },
      returnRequest: { include: { items: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  const credits: {
    date: string;
    invoiceNumber: string;
    orderId: string;
    customer: string;
    pos: string;
    reason: string;
    lines: Line[];
    total: Money;
  }[] = [];
  for (const r of refunds) {
    const o = r.order;
    // Refunds on cancelled orders, or on orders with no invoice, aren't sales returns.
    if (!o.invoiceNumber || o.paymentMethod === 'EXCHANGE' || isCancelled(o)) continue;
    const tax = computeTax(o);
    const all = toLines(tax, o.items);
    // What the refund is for: the returned items, or the whole invoice.
    let basis: (Line & { share: number })[];
    if (r.returnRequest?.items.length) {
      basis = r.returnRequest.items.flatMap((ri) => {
        const idx = o.items.findIndex((it) => it.id === ri.orderItemId);
        if (idx < 0) return [];
        const line = all[idx];
        const qty = Math.min(ri.qty, line.qty);
        return [{ ...line, qty, share: line.qty ? (line.value * qty) / line.qty : 0 }];
      });
    } else {
      basis = all.map((l) => ({ ...l, qty: 0, share: l.value }));
    }
    const basisTotal = basis.reduce((s, b) => s + b.share, 0);
    if (!(basisTotal > 0)) continue;
    const amount = Math.min(r.amount, o.total);
    let left = round2(amount);
    const lines: Line[] = basis.map((b, i) => {
      // Spread the refund in proportion; the last line takes the rounding remainder.
      const part = i === basis.length - 1 ? left : round2((amount * b.share) / basisTotal);
      left = round2(left - part);
      return { ...b, ...splitAmount(part, b.rate, tax.intraState) };
    });
    const total = zero();
    lines.forEach((l) => add(total, l));
    credits.push({
      date: istDate(r.createdAt),
      invoiceNumber: o.invoiceNumber,
      orderId: o.id,
      customer: o.address.name || o.user.name,
      pos: posOf(o.address.state),
      reason: r.returnRequest ? (r.returnRequest.type === 'EXCHANGE' ? 'Exchange' : 'Return') : 'Refund',
      lines,
      total: rounded(total),
    });
  }

  /* -------------------------------- summaries -------------------------------- */
  const sales = zero();
  invoices.forEach((inv) => add(sales, inv.total));
  const returns = zero();
  credits.forEach((c) => add(returns, c.total));
  const net = zero();
  add(net, sales);
  add(net, returns, -1);

  // B2CL: inter-state invoices above the limit are reported one by one (only possible with a seller state set).
  const isB2cl = (inv: (typeof invoices)[number]) => !!env.SELLER_STATE && !inv.intraState && inv.total.value > B2CL_LIMIT;
  const b2cl = invoices.filter(isB2cl).map((inv) => {
    const byRate = new Map<number, Money>();
    inv.lines.forEach((l) => add(byRate.get(l.rate) ?? byRate.set(l.rate, zero()).get(l.rate)!, l));
    return {
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: inv.invoiceDate,
      pos: inv.pos,
      value: inv.total.value,
      rates: [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([rate, m]) => ({ rate, ...rounded(m) })),
    };
  });
  const b2clIds = new Set(b2cl.map((b) => b.invoiceNumber));

  const b2csMap = new Map<string, Money & { pos: string; rate: number }>();
  const b2cs = (pos: string, l: Line, sign: number) => {
    const key = `${pos}|${l.rate}`;
    if (!b2csMap.has(key)) b2csMap.set(key, { pos, rate: l.rate, ...zero() });
    add(b2csMap.get(key)!, l, sign);
  };
  invoices.forEach((inv) => !b2clIds.has(inv.invoiceNumber) && inv.lines.forEach((l) => b2cs(inv.pos, l, 1)));
  // B2C returns are netted against the month's B2CS figures.
  credits.forEach((c) => c.lines.forEach((l) => b2cs(c.pos, l, -1)));

  const hsnMap = new Map<string, Money & { hsn: string; description: string; uqc: string; qty: number; rate: number }>();
  const hsn = (l: Line, sign: number) => {
    const key = `${l.hsn}|${l.rate}`;
    if (!hsnMap.has(key)) hsnMap.set(key, { hsn: l.hsn || '(missing)', description: l.description, uqc: l.service ? 'NA' : 'NOS', qty: 0, rate: l.rate, ...zero() });
    const row = hsnMap.get(key)!;
    row.qty += sign * l.qty;
    add(row, l, sign);
  };
  invoices.forEach((inv) => inv.lines.forEach((l) => hsn(l, 1)));
  credits.forEach((c) => c.lines.forEach((l) => hsn(l, -1)));

  const issued = [...invoices.map((i) => i.invoiceNumber), ...cancelled.map((c) => c.invoiceNumber)].sort();

  if (!env.SELLER_GSTIN) warnings.add('SELLER_GSTIN is not set, so your PDFs say "Order Receipt", not "Tax Invoice". Add your GSTIN on Render before filing.');
  if (!env.SELLER_STATE) warnings.add('SELLER_STATE is not set, so every sale is treated as inter-state (IGST). Set your state on Render.');
  if (noRate.size) warnings.add(`No GST rate on: ${[...noRate].slice(0, 8).join(', ')}${noRate.size > 8 ? ` and ${noRate.size - 8} more` : ''}. These were taxed at 0%. Set the rate in the product form.`);
  if (noHsn.size) warnings.add(`No HSN code on: ${[...noHsn].slice(0, 8).join(', ')}${noHsn.size > 8 ? ` and ${noHsn.size - 8} more` : ''}. Add it in the product form.`);
  if (unknownStates.size) warnings.add(`Place of supply not recognised for address state: ${[...unknownStates].slice(0, 5).join(', ')}. Check these orders' addresses.`);

  const byKey = <T extends { taxable: number }>(rows: T[]) => rows.filter((r) => Math.abs(r.taxable) >= 0.005 || ('qty' in r && (r as any).qty));
  if ([...b2csMap.values()].some((r) => r.taxable < -0.005)) {
    warnings.add('Returns are bigger than sales for some state and rate this month (negative B2CS rows). Ask your CA how to report these; the GST portal does not accept negative values.');
  }

  return {
    month: range.month,
    label: range.label,
    generatedAt: new Date().toISOString(),
    seller: { gstin: env.SELLER_GSTIN || null, state: env.SELLER_STATE || null },
    totals: {
      invoices: invoices.length,
      cancelled: cancelled.length,
      returns: credits.length,
      sales: rounded(sales),
      returnsValue: rounded(returns),
      net: rounded(net),
    },
    b2cs: byKey([...b2csMap.values()].map(rounded)).sort((a, b) => a.pos.localeCompare(b.pos) || a.rate - b.rate),
    b2cl,
    hsn: byKey([...hsnMap.values()].map((r) => ({ ...rounded(r), qty: r.qty }))).sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate),
    documents: { from: issued[0] || null, to: issued[issued.length - 1] || null, total: issued.length, cancelled: cancelled.length },
    cancelled,
    invoices,
    credits,
    warnings: [...warnings],
  };
};

export type GstReport = Awaited<ReturnType<typeof gstReport>>;

/* ---------------------------------- CSV ---------------------------------- */

const r2 = (n: number) => round2(n).toFixed(2);

/** The files a CA needs. Column names follow the GST offline tool where there is one. */
export const gstCsv = (rep: GstReport, part: string) => {
  switch (part) {
    case 'sales':
      return toCsv([
        ['Invoice number', 'Invoice date', 'Order id', 'Customer', 'Place of supply', 'Item', 'HSN', 'GST rate %', 'Qty', 'Invoice value (incl. GST)', 'Taxable value', 'CGST', 'SGST', 'IGST'],
        ...rep.invoices.flatMap((inv) =>
          inv.lines.map((l) => [inv.invoiceNumber, inv.invoiceDate, inv.orderId, inv.customer, inv.pos, l.description, l.hsn, l.rate, l.qty, r2(l.value), r2(l.taxable), r2(l.cgst), r2(l.sgst), r2(l.igst)])
        ),
      ]);
    case 'returns':
      return toCsv([
        ['Refund date', 'Against invoice', 'Order id', 'Customer', 'Place of supply', 'Type', 'Item', 'HSN', 'GST rate %', 'Qty', 'Refund value (incl. GST)', 'Taxable value', 'CGST', 'SGST', 'IGST'],
        ...rep.credits.flatMap((c) =>
          c.lines.map((l) => [c.date, c.invoiceNumber, c.orderId, c.customer, c.pos, c.reason, l.description, l.hsn, l.rate, l.qty, r2(l.value), r2(l.taxable), r2(l.cgst), r2(l.sgst), r2(l.igst)])
        ),
      ]);
    case 'b2cs':
      return toCsv([
        ['Type', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
        ...rep.b2cs.map((r) => ['OE', r.pos, '', r.rate, r2(r.taxable), '0.00', '']),
      ]);
    case 'b2cl':
      return toCsv([
        ['Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
        ...rep.b2cl.flatMap((b) => b.rates.map((x) => [b.invoiceNumber, b.invoiceDate, r2(b.value), b.pos, '', x.rate, r2(x.taxable), '0.00', ''])),
      ]);
    case 'hsn':
      return toCsv([
        ['HSN', 'Description', 'UQC', 'Total Quantity', 'Total Value', 'Rate', 'Taxable Value', 'Integrated Tax Amount', 'Central Tax Amount', 'State/UT Tax Amount', 'Cess Amount'],
        ...rep.hsn.map((h) => [h.hsn, h.description, h.uqc, h.qty, r2(h.value), h.rate, r2(h.taxable), r2(h.igst), r2(h.cgst), r2(h.sgst), '0.00']),
      ]);
    default:
      throw new ApiError(400, 'Unknown file. Use sales, returns, b2cs, b2cl or hsn.');
  }
};
