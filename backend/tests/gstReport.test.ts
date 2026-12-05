import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

// The seller is in Rajasthan (set before the app loads its settings).
process.env.SELLER_STATE = 'Rajasthan';
process.env.SELLER_GSTIN = '08ABCDE1234F1Z5';
const { start, stop, api, staff, prisma } = await import('./helpers.js');
const { gstReport, gstCsv } = await import('../src/services/gstReport.service.js');

const r2 = (n: number) => Math.round(n * 100) / 100;
/** A moment in November 2026, India time. */
const nov = (day: number) => new Date(Date.UTC(2026, 10, day, 6, 30));

let owner: string;
let serial = 0;
let user: { id: string };
let whey: { id: string; variantId: string };
let shoe: { id: string; variantId: string };
let noTax: { id: string; variantId: string };

const product = async (name: string, price: number, hsnCode: string | null, gstRate: number | null) => {
  const p = await prisma.product.create({
    data: { name, slug: name.toLowerCase().replace(/\W+/g, '-'), description: name, price, stock: 100, hsnCode, gstRate, tags: [], images: [], variants: { create: [{ price, stock: 100 }] } },
    include: { variants: true },
  });
  return { id: p.id, variantId: p.variants[0].id };
};

/** An invoiced order shipped to `state`. */
const order = async (
  state: string,
  lines: { p: { id: string; variantId: string }; qty: number; price: number; hsn: string | null; rate: number | null }[],
  opts: { shipping?: number; status?: any; invoiceDate?: Date; delivered?: boolean; paymentMethod?: string } = {}
) => {
  const address = await prisma.address.create({
    data: { userId: user.id, name: 'Asha', phone: '9876543210', line1: '1 Road', city: 'City', state, pincode: '110001' },
  });
  const subtotal = lines.reduce((s, l) => s + l.qty * l.price, 0);
  const shipping = opts.shipping ?? 0;
  return prisma.order.create({
    data: {
      userId: user.id,
      addressId: address.id,
      subtotal,
      shipping,
      total: subtotal + shipping,
      status: opts.status ?? 'DELIVERED',
      paymentMethod: opts.paymentMethod ?? 'COD',
      paymentStatus: 'PAID',
      invoiceNumber: `APZ/2026-27/${String(++serial).padStart(6, '0')}`,
      invoiceDate: opts.invoiceDate ?? nov(10),
      deliveredAt: opts.delivered === false ? null : nov(12),
      items: {
        create: lines.map((l) => ({ productId: l.p.id, variantId: l.p.variantId, qty: l.qty, price: l.price, hsnCode: l.hsn, gstRate: l.rate })),
      },
    },
    include: { items: true },
  });
};

before(async () => {
  await start();
  owner = (await staff('OWNER')).token;
  user = await prisma.user.create({ data: { name: 'Asha', email: 'asha@apz.test' } });
  whey = await product('Whey Protein', 1999, '2106', 18);
  shoe = await product('Running Shoe', 2499, '6404', 12);
  noTax = await product('Shaker Bottle', 299, null, null);

  // 1. Same state: 2 × whey (CGST + SGST). One is returned and refunded later in the month.
  const local = await order('Rajasthan', [{ p: whey, qty: 2, price: 1999, hsn: '2106', rate: 18 }]);
  const ret = await prisma.returnRequest.create({
    data: { orderId: local.id, userId: user.id, type: 'RETURN', status: 'REFUNDED', reason: 'Damaged', items: { create: [{ orderItemId: local.items[0].id, qty: 1 }] } },
  });
  await prisma.refund.create({ data: { orderId: local.id, returnRequestId: ret.id, amount: 1999, method: 'MANUAL', status: 'PROCESSED', createdAt: nov(20) } });
  // 2. Other state, prepaid, with shipping (IGST; shipping taxed at the item's 12%).
  await order('maharashtra', [{ p: shoe, qty: 1, price: 2499, hsn: '6404', rate: 12 }], { shipping: 99, paymentMethod: 'RAZORPAY' });
  // 3. Cancelled before delivery: invoice cancelled, not a sale.
  await order('Gujarat', [{ p: shoe, qty: 1, price: 2499, hsn: '6404', rate: 12 }], { status: 'CANCELLED', delivered: false });
  // 4. Other state, over ₹1 lakh: reported invoice by invoice (B2CL).
  await order('Delhi', [{ p: whey, qty: 60, price: 1999, hsn: '2106', rate: 18 }]);
  // 5. A product with no GST rate or HSN code.
  await order('Rajasthan', [{ p: noTax, qty: 1, price: 299, hsn: null, rate: null }]);
  // 6. December: not in November's report. Exchange replacements never count.
  await order('Rajasthan', [{ p: whey, qty: 1, price: 1999, hsn: '2106', rate: 18 }], { invoiceDate: new Date(Date.UTC(2026, 11, 1, 1)) });
  await order('Rajasthan', [{ p: whey, qty: 1, price: 1999, hsn: '2106', rate: 18 }], { paymentMethod: 'EXCHANGE' });
});
after(stop);

test('sales, cancelled invoices and returns for the month', async () => {
  const rep = await gstReport('2026-11');
  assert.equal(rep.label, 'November 2026');
  assert.equal(rep.totals.invoices, 4);
  assert.equal(rep.totals.cancelled, 1);
  assert.equal(rep.totals.returns, 1);
  assert.deepEqual(rep.documents, { from: 'APZ/2026-27/000001', to: 'APZ/2026-27/000005', total: 5, cancelled: 1 });

  const salesValue = 3998 + 2499 + 99 + 119940 + 299;
  assert.equal(rep.totals.sales.value, salesValue);
  assert.equal(rep.totals.returnsValue.value, 1999);
  assert.equal(rep.totals.net.value, salesValue - 1999);
  // Intra-state tax is split in half; inter-state is IGST.
  assert.equal(rep.totals.returnsValue.igst, 0);
  assert.equal(r2(rep.totals.returnsValue.cgst + rep.totals.returnsValue.sgst), r2(1999 - r2(1999 / 1.18)));
});

test('B2CS is net of returns by place of supply and rate; big inter-state invoices go to B2CL', async () => {
  const rep = await gstReport('2026-11');
  const row = (pos: string, rate: number) => rep.b2cs.find((r) => r.pos === pos && r.rate === rate);
  assert.equal(row('08-Rajasthan', 18)!.taxable, r2(r2(3998 / 1.18) - r2(1999 / 1.18)));
  assert.equal(row('08-Rajasthan', 0)!.taxable, 299);
  const mh = row('27-Maharashtra', 12)!;
  assert.equal(mh.taxable, r2(r2(2499 / 1.12) + r2(99 / 1.12)));
  assert.equal(mh.cgst, 0);
  assert.ok(mh.igst > 0);
  assert.equal(row('24-Gujarat', 12), undefined, 'cancelled invoice left out');
  assert.equal(rep.b2cs.some((r) => r.pos.startsWith('07-')), false, 'B2CL invoice not in B2CS');

  assert.equal(rep.b2cl.length, 1);
  assert.equal(rep.b2cl[0].pos, '07-Delhi');
  assert.equal(rep.b2cl[0].value, 119940);
  assert.equal(rep.b2cl[0].rates[0].taxable, r2(119940 / 1.18));
});

test('HSN summary counts net quantity, and shipping is a service line', async () => {
  const rep = await gstReport('2026-11');
  const h = (code: string, rate: number) => rep.hsn.find((x) => x.hsn === code && x.rate === rate)!;
  assert.equal(h('2106', 18).qty, 2 - 1 + 60);
  assert.equal(h('2106', 18).uqc, 'NOS');
  assert.equal(h('6404', 12).qty, 1);
  assert.equal(h('996812', 12).uqc, 'NA');
  assert.equal(h('996812', 12).taxable, r2(99 / 1.12));
  assert.equal(h('(missing)', 0).qty, 1);
  assert.match(rep.warnings.join(' '), /No GST rate on: Shaker Bottle/);
  assert.match(rep.warnings.join(' '), /No HSN code on: Shaker Bottle/);
});

test('CSV files follow the GST offline tool columns', async () => {
  const rep = await gstReport('2026-11');
  const b2cs = gstCsv(rep, 'b2cs').replace(/^﻿/, '').trim().split('\r\n');
  assert.equal(b2cs[0], 'Type,Place Of Supply,Applicable % of Tax Rate,Rate,Taxable Value,Cess Amount,E-Commerce GSTIN');
  assert.ok(b2cs.includes(`OE,08-Rajasthan,,18,${r2(r2(3998 / 1.18) - r2(1999 / 1.18)).toFixed(2)},0.00,`));
  const hsn = gstCsv(rep, 'hsn').replace(/^﻿/, '').split('\r\n');
  assert.match(hsn[0], /^HSN,Description,UQC,Total Quantity,Total Value,Rate,Taxable Value,Integrated Tax Amount/);
  const sales = gstCsv(rep, 'sales').replace(/^﻿/, '').trim().split('\r\n');
  assert.equal(sales.length, 1 + 1 + 2 + 1 + 1, 'one row per invoice line, shipping included');
  const returns = gstCsv(rep, 'returns').replace(/^﻿/, '').trim().split('\r\n');
  assert.equal(returns.length, 2);
  assert.match(returns[1], /Return,Whey Protein,2106,18,1,1999.00/);
});

test('only staff with the reports permission can see it', async () => {
  const ok = await api('GET', '/api/v1/analytics/gst?month=2026-11', { token: owner });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.data.totals.invoices, 4);
  assert.equal(ok.body.data.invoices, undefined, 'invoice detail only in the CSV');
  const csv = await api('GET', '/api/v1/analytics/gst.csv?month=2026-11&part=hsn', { token: owner });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-disposition') || '', /apz-gst-2026-11-hsn\.csv/);
  assert.equal((await api('GET', '/api/v1/analytics/gst.csv?month=2026-11&part=nope', { token: owner })).status, 400);
  assert.equal((await api('GET', '/api/v1/analytics/gst?month=2026-13', { token: owner })).status, 400);
  const packer = (await staff('PACKER')).token;
  assert.equal((await api('GET', '/api/v1/analytics/gst?month=2026-11', { token: packer })).status, 403);
});
