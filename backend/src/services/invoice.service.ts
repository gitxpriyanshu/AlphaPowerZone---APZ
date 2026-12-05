import PDFDocument from 'pdfkit';
import { Prisma } from '@prisma/client';
import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * GST invoices.
 * - Prices on the site are GST-inclusive. Each line is split into taxable value + tax using the
 *   rate snapshotted on the order item (Product.gstRate at purchase time).
 * - Same state as the seller (SELLER_STATE) -> CGST + SGST (half each); other state -> IGST.
 * - Shipping is charged at the highest rate among the items (it follows the main supply).
 * - Without SELLER_GSTIN the document is an "Order Receipt", not a tax invoice.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;
const normState = (s?: string | null) => (s || '').toLowerCase().replace(/[^a-z]/g, '');

/** Indian financial year label for a date, e.g. 2026-12-01 -> "2026-27" (April to March, IST). */
export const financialYearOf = (date: Date) => {
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
};

/**
 * Give the order its invoice number if it doesn't have one yet. Safe to call more than once
 * and from concurrent requests: the counter is bumped atomically in the database.
 */
export const assignInvoiceNumber = async (tx: Prisma.TransactionClient, orderId: string) => {
  const order = await tx.order.findUnique({ where: { id: orderId }, select: { invoiceNumber: true } });
  if (!order) throw new ApiError(404, 'Order not found');
  if (order.invoiceNumber) return order.invoiceNumber;

  const now = new Date();
  const fy = financialYearOf(now);
  const rows = await tx.$queryRaw<{ last: number }[]>`
    INSERT INTO "InvoiceCounter" ("financialYear", "last") VALUES (${fy}, 1)
    ON CONFLICT ("financialYear") DO UPDATE SET "last" = "InvoiceCounter"."last" + 1
    RETURNING "last"`;
  const serial = Number(rows[0].last);
  const invoiceNumber = `${env.INVOICE_PREFIX}/${fy}/${String(serial).padStart(6, '0')}`;

  // Only set it if still empty, so two racing calls can't overwrite each other.
  const res = await tx.order.updateMany({
    where: { id: orderId, invoiceNumber: null },
    data: { invoiceNumber, invoiceDate: now },
  });
  if (res.count === 0) {
    return (await tx.order.findUnique({ where: { id: orderId }, select: { invoiceNumber: true } }))!.invoiceNumber!;
  }
  return invoiceNumber;
};

type InvoiceOrder = Prisma.OrderGetPayload<{
  include: {
    items: { include: { product: { select: { name: true; hsnCode: true; gstRate: true } } } };
    address: true;
    user: { select: { name: true; email: true } };
  };
}>;

export type TaxLine = {
  description: string;
  hsn: string;
  qty: number;
  unitPrice: number;
  amount: number;
  rate: number | null;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
};

/** Split every line (and shipping) into taxable value and CGST/SGST or IGST. */
export const computeTax = (order: InvoiceOrder) => {
  const intraState = !!env.SELLER_STATE && normState(env.SELLER_STATE) === normState(order.address.state);
  const split = (amount: number, rate: number | null) => {
    if (!rate) return { taxable: round2(amount), cgst: 0, sgst: 0, igst: 0 };
    const taxable = round2(amount / (1 + rate / 100));
    const tax = round2(amount - taxable);
    return intraState
      ? { taxable, cgst: round2(tax / 2), sgst: round2(tax - round2(tax / 2)), igst: 0 }
      : { taxable, cgst: 0, sgst: 0, igst: tax };
  };

  const lines: TaxLine[] = order.items.map((item) => {
    const rate = item.gstRate ?? item.product.gstRate ?? null;
    // Taxable value is on the price actually charged, i.e. after the coupon discount on this line.
    const amount = round2(item.price * item.qty - (item.discount || 0));
    return {
      description: [item.product.name, item.variantLabel, item.sku ? `SKU ${item.sku}` : null].filter(Boolean).join(' · '),
      hsn: item.hsnCode || item.product.hsnCode || '',
      qty: item.qty,
      unitPrice: item.price,
      amount,
      rate,
      ...split(amount, rate),
    };
  });

  if (order.shipping > 0) {
    const rate = Math.max(0, ...lines.map((l) => l.rate || 0)) || null;
    lines.push({ description: 'Shipping charges', hsn: '996812', qty: 1, unitPrice: order.shipping, amount: order.shipping, rate, ...split(order.shipping, rate) });
  }

  const sum = (k: 'taxable' | 'cgst' | 'sgst' | 'igst' | 'amount') => round2(lines.reduce((n, l) => n + l[k], 0));
  return {
    intraState,
    lines,
    totals: { taxable: sum('taxable'), cgst: sum('cgst'), sgst: sum('sgst'), igst: sum('igst'), amount: sum('amount') },
    missingRates: lines.some((l) => l.rate === null && l.description !== 'Shipping charges'),
  };
};

/* ------------------------------ amount in words ------------------------------ */

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const twoDigits = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`);
const threeDigits = (n: number) =>
  [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', twoDigits(n % 100)].filter(Boolean).join(' ');

/** Indian numbering: 123456.5 -> "Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Fifty Paise Only" */
export const amountInWords = (amount: number) => {
  const rupees = Math.floor(amount);
  const paise = Math.round((amount - rupees) * 100);
  const parts: string[] = [];
  const crore = Math.floor(rupees / 1e7);
  const lakh = Math.floor((rupees % 1e7) / 1e5);
  const thousand = Math.floor((rupees % 1e5) / 1e3);
  const rest = rupees % 1e3;
  if (crore) parts.push(`${threeDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  const words = parts.join(' ') || 'Zero';
  return `Rupees ${words}${paise ? ` and ${twoDigits(paise)} Paise` : ''} Only`;
};

/* ---------------------------------- PDF ---------------------------------- */

const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const loadInvoiceOrder = (orderId: string) =>
  prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: { include: { product: { select: { name: true, hsnCode: true, gstRate: true } } } },
      address: true,
      user: { select: { name: true, email: true } },
    },
  });

/** Orders that have been confirmed get an invoice; pending online payments and cancelled-before-payment don't. */
export const isInvoiceable = (order: { paymentMethod: string; paymentStatus: string; status: string }) =>
  // Exchange replacements are free re-shipments of an already-invoiced sale: no new invoice.
  order.paymentMethod !== 'EXCHANGE' &&
  (order.paymentStatus === 'PAID' || (order.paymentMethod === 'COD' && order.status !== 'PENDING'));

/** Build the invoice PDF for an order (assigning its number first if needed). */
export const renderInvoicePdf = async (orderId: string): Promise<{ buffer: Buffer; invoiceNumber: string }> => {
  let order = await loadInvoiceOrder(orderId);
  if (!order) throw new ApiError(404, 'Order not found');
  if (!isInvoiceable(order)) throw new ApiError(400, 'Invoice is available once the order is confirmed');
  if (!order.invoiceNumber) {
    await prisma.$transaction((tx) => assignInvoiceNumber(tx, orderId));
    order = (await loadInvoiceOrder(orderId))!;
  }

  const { lines, totals, intraState, missingRates } = computeTax(order);
  const isTaxInvoice = !!env.SELLER_GSTIN;

  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `Invoice ${order.invoiceNumber}` } });
  const chunks: Buffer[] = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const W = doc.page.width - 80;
  const grey = '#555555';

  // Header
  doc.font('Helvetica-Bold').fontSize(16).text(isTaxInvoice ? 'TAX INVOICE' : 'ORDER RECEIPT', 40, 40);
  doc.font('Helvetica').fontSize(9).fillColor(grey).text(isTaxInvoice ? 'Original for recipient' : 'Not a tax invoice: seller GSTIN not configured', 40, 60);
  doc.fillColor('black').font('Helvetica-Bold').fontSize(11).text(env.SELLER_LEGAL_NAME || 'AlphaPowerZone', 300, 40, { width: W - 260, align: 'right' });
  doc.font('Helvetica').fontSize(8.5).fillColor(grey);
  const sellerLines = [
    env.SELLER_ADDRESS,
    env.SELLER_STATE && `State: ${env.SELLER_STATE}`,
    env.SELLER_GSTIN && `GSTIN: ${env.SELLER_GSTIN}`,
    env.SELLER_FSSAI && `FSSAI Lic. No.: ${env.SELLER_FSSAI}`,
    [env.SELLER_SUPPORT_EMAIL, env.SELLER_SUPPORT_PHONE].filter(Boolean).join(' | '),
  ].filter(Boolean) as string[];
  doc.text(sellerLines.join('\n'), 300, 56, { width: W - 260, align: 'right' });

  // Invoice meta + addresses
  let y = Math.max(doc.y, 110) + 12;
  doc.moveTo(40, y).lineTo(40 + W, y).strokeColor('#dddddd').stroke();
  y += 10;
  doc.fillColor('black').font('Helvetica-Bold').fontSize(9).text('Invoice No.', 40, y).text('Invoice Date', 190, y).text('Order ID', 330, y).text('Payment', 460, y);
  doc.font('Helvetica').text(order.invoiceNumber!, 40, y + 13)
    .text(new Date(order.invoiceDate!).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }), 190, y + 13)
    .text(order.id.slice(-10).toUpperCase(), 330, y + 13)
    .text(
      `${order.paymentMethod === 'COD' ? 'Cash on Delivery' : order.paymentMethod === 'GIFT_CARD' ? 'Gift card' : order.paymentMethod === 'EXCHANGE' ? 'Exchange' : 'Prepaid (online)'}${order.giftCardAmount > 0 && order.paymentMethod !== 'GIFT_CARD' ? ' + gift card' : ''}`,
      460,
      y + 13
    );

  y += 40;
  const a = order.address;
  doc.font('Helvetica-Bold').text('Bill to / Ship to', 40, y);
  doc.font('Helvetica').fontSize(9).text(
    [a.name, a.line1, a.line2, `${a.city}, ${a.state} - ${a.pincode}`, `Phone: ${a.phone}`, order.user.email].filter(Boolean).join('\n'),
    40, y + 13, { width: 260 }
  );
  doc.font('Helvetica-Bold').text('Place of supply', 330, y);
  doc.font('Helvetica').text(`${a.state}${intraState ? ' (same state: CGST + SGST)' : ' (IGST)'}`, 330, y + 13, { width: W - 290 });

  // Items table
  y = Math.max(doc.y, y + 80) + 14;
  const cols = intraState
    ? [{ h: '#', w: 18 }, { h: 'Item', w: 140 }, { h: 'HSN', w: 40 }, { h: 'Qty', w: 24 }, { h: 'Rate', w: 50 }, { h: 'Taxable', w: 56 }, { h: 'GST %', w: 30 }, { h: 'CGST', w: 46 }, { h: 'SGST', w: 46 }, { h: 'Total', w: W - 450 }]
    : [{ h: '#', w: 18 }, { h: 'Item', w: 170 }, { h: 'HSN', w: 40 }, { h: 'Qty', w: 24 }, { h: 'Rate', w: 54 }, { h: 'Taxable', w: 60 }, { h: 'GST %', w: 32 }, { h: 'IGST', w: 54 }, { h: 'Total', w: W - 452 }];

  const drawRow = (cells: string[], bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
    let x = 40;
    const heights = cells.map((c, i) => doc.heightOfString(c, { width: cols[i].w - 4 }));
    const h = Math.max(...heights, 10) + 6;
    if (y + h > doc.page.height - 120) {
      doc.addPage();
      y = 40;
    }
    cells.forEach((c, i) => {
      doc.text(c, x + 2, y + 3, { width: cols[i].w - 4, align: i >= 3 ? 'right' : 'left' });
      x += cols[i].w;
    });
    y += h;
    doc.moveTo(40, y).lineTo(40 + W, y).strokeColor('#eeeeee').stroke();
  };

  doc.rect(40, y, W, 16).fill('#f3f3f3').fillColor('black');
  drawRow(cols.map((c) => c.h), true);
  lines.forEach((l, i) =>
    drawRow([
      String(i + 1),
      l.description,
      l.hsn,
      String(l.qty),
      money(l.unitPrice),
      money(l.taxable),
      l.rate === null ? '-' : `${l.rate}`,
      ...(intraState ? [money(l.cgst), money(l.sgst)] : [money(l.igst)]),
      money(l.amount),
    ])
  );

  // Totals
  y += 10;
  const totalRow = (label: string, value: string, bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).text(label, 300, y, { width: 150, align: 'right' }).text(value, 460, y, { width: W - 420, align: 'right' });
    y += 14;
  };
  totalRow('Taxable value', money(totals.taxable));
  if (intraState) {
    totalRow('CGST', money(totals.cgst));
    totalRow('SGST', money(totals.sgst));
  } else {
    totalRow('IGST', money(totals.igst));
  }
  totalRow('Grand total (Rs.)', money(order.total), true);
  if (order.giftCardAmount > 0) {
    totalRow('Paid by gift card', money(order.giftCardAmount));
    const rest = Math.round((order.total - order.giftCardAmount) * 100) / 100;
    if (rest > 0) totalRow(order.paymentMethod === 'COD' && order.paymentStatus !== 'PAID' ? 'To pay on delivery' : 'Paid', money(rest));
  }

  y += 6;
  doc.font('Helvetica').fontSize(8.5).fillColor('black').text(amountInWords(order.total), 40, y, { width: W });
  y = doc.y + 8;
  const notes = [
    'Prices are inclusive of GST.',
    missingRates ? 'GST rate not set for some items; tax shown as nil for them.' : null,
    order.comboDiscount > 0 ? `Combo saving of Rs. ${money(order.comboDiscount)} is included in the item amounts.` : null,
    order.pointsUsed > 0 ? `Reward points of Rs. ${money(order.pointsUsed)} are included in the item amounts as a discount.` : null,
    order.discount - order.comboDiscount - order.pointsUsed > 0.004
      ? `Coupon ${order.couponCode || ''} discount of Rs. ${money(order.discount - order.comboDiscount - order.pointsUsed)} is included in the item amounts.`
      : null,
    'Goods once delivered are subject to the store return policy.',
    'This is a computer-generated document and does not need a signature.',
  ].filter(Boolean) as string[];
  doc.fillColor(grey).fontSize(7.5).text(notes.join('\n'), 40, y, { width: W });

  doc.end();
  return { buffer: await done, invoiceNumber: order.invoiceNumber! };
};
