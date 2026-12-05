import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api, staff, customer, prisma } from './helpers.js';

const { paymentService } = await import('../src/services/payment.service.js');
const { balanceOf, checkBalance } = await import('../src/services/giftCard.service.js');

// Razorpay is switched off in tests: stand in for it (orders, signature, payment lookup).
const paid = new Map<string, { order_id: string; amount: number; status: string }>();
let rzpN = 0;
paymentService.createRazorpayOrder = (async (amount: number) => ({ id: `order_t${++rzpN}`, amount: Math.round(amount * 100), currency: 'INR' })) as any;
paymentService.verifyPaymentSignature = ((_o: string, _p: string, sig: string) => sig === 'good') as any;
paymentService.fetchPayment = (async (id: string) => paid.get(id)) as any;
const pay = (orderId: string, paise: number) => {
  const id = `pay_t${++rzpN}`;
  paid.set(id, { order_id: orderId, amount: paise, status: 'captured' });
  return id;
};

let owner: string;
let packer: string;
const p: Record<string, any> = {};

const make = async (slug: string, price: number) => {
  p[slug] = await prisma.product.create({
    data: {
      slug, name: slug.replace(/-/g, ' '), description: '', price, stock: 100, tags: [], images: [],
      variants: { create: [{ price, stock: 100 }] },
    },
    include: { variants: true },
  });
};
const line = (slug: string, qty = 1) => ({ productId: p[slug].id, variantId: p[slug].variants[0].id, qty });
const lines = (slugs: string[]) => slugs.map((s) => line(s));

let homes = 0;
const shopper = async (name = 'Test Customer') => {
  const c = await customer(name);
  const n = ++homes;
  const r = await api('POST', '/api/v1/addresses', {
    token: c.token,
    body: { name, phone: `97000000${String(n).padStart(2, '0')}`, line1: `${n} Gift Lane`, city: 'Jaipur', state: 'Rajasthan', pincode: '302001' },
  });
  assert.equal(r.status, 201, r.text);
  return { ...c, addressId: r.body.data.id as string };
};
type Shopper = Awaited<ReturnType<typeof shopper>>;

const cod = (c: Shopper, slugs: string[], extra: Record<string, unknown> = {}) =>
  api('POST', '/api/v1/payments/cod-order', { token: c.token, body: { addressId: c.addressId, cartItems: lines(slugs), ...extra } });
const online = (c: Shopper, slugs: string[], extra: Record<string, unknown> = {}) =>
  api('POST', '/api/v1/payments/create-order', { token: c.token, body: { addressId: c.addressId, cartItems: lines(slugs), ...extra } });
const check = (code: string) => api('POST', '/api/v1/gift-cards/check', { body: { code } });
// Balance straight from the service (the HTTP check is rate limited, see the last test).
const left = async (code: string) => (await checkBalance(code)).balance;

before(async () => {
  await start();
  owner = (await staff('OWNER')).token;
  packer = (await staff('PACKER')).token;
  await make('whey', 1000);
  await make('bar', 300);
});
after(stop);

let buyer: Shopper;
let friend: Shopper;
let code = '';
let cardId = '';

test('buy a gift card: pay, verify, and the code is shown once and emailed', async () => {
  buyer = await shopper('Ravi Buyer');
  friend = await shopper('Meera Friend');
  const body = { amount: 1500, recipientName: 'Meera', recipientEmail: friend.email.toUpperCase(), senderName: 'Ravi', message: 'Happy birthday!' };

  assert.equal((await api('POST', '/api/v1/gift-cards/buy', { body })).status, 401);
  assert.equal((await api('POST', '/api/v1/gift-cards/buy', { token: buyer.token, body: { ...body, amount: 50 } })).status, 400);
  assert.equal((await api('POST', '/api/v1/gift-cards/buy', { token: buyer.token, body: { ...body, amount: 20000 } })).status, 400);

  const start = await api('POST', '/api/v1/gift-cards/buy', { token: buyer.token, body });
  assert.equal(start.status, 201, start.text);
  assert.equal(start.body.data.amount, 150000);
  const { giftCardId, razorpayOrderId } = start.body.data;
  cardId = giftCardId;

  // Unpaid: no code, not in anyone's list.
  assert.equal((await api('GET', '/api/v1/gift-cards/mine', { token: buyer.token })).body.data.bought.length, 0);

  const verify = (b: Record<string, unknown>, token = buyer.token) => api('POST', '/api/v1/gift-cards/verify', { token, body: { giftCardId, razorpayOrderId, ...b } });
  assert.equal((await verify({ razorpayPaymentId: pay(razorpayOrderId, 150000), razorpaySignature: 'bad' })).status, 400, 'bad signature');
  assert.equal((await verify({ razorpayPaymentId: pay(razorpayOrderId, 100), razorpaySignature: 'good' })).status, 400, 'wrong amount');
  assert.equal((await verify({ razorpayPaymentId: pay(razorpayOrderId, 150000), razorpaySignature: 'good' }, friend.token)).status, 404, 'not their card');

  const ok = await verify({ razorpayPaymentId: pay(razorpayOrderId, 150000), razorpaySignature: 'good' });
  assert.equal(ok.status, 200, ok.text);
  code = ok.body.data.code;
  assert.match(code, /^APZ(-[A-Z2-9]{4}){4}$/);
  assert.equal(ok.body.data.last4, code.slice(-4));

  // Shown once: verifying again (or after the webhook) gives no code.
  const again = await verify({ razorpayPaymentId: pay(razorpayOrderId, 150000), razorpaySignature: 'good' });
  assert.equal(again.status, 200);
  assert.equal(again.body.data.code, null);

  const card = await prisma.giftCard.findUniqueOrThrow({ where: { id: giftCardId } });
  assert.equal(card.status, 'ACTIVE');
  assert.notEqual(card.codeHash, code, 'only the hash is stored');
  assert.ok(card.expiresAt && card.expiresAt > new Date(Date.now() + 300 * 86_400_000));
  const mails = await prisma.notificationLog.findMany({ where: { template: { in: ['GIFT_CARD', 'GIFT_CARD_RECEIPT'] } } });
  assert.deepEqual(mails.map((m) => m.template).sort(), ['GIFT_CARD', 'GIFT_CARD_RECEIPT']);

  const mine = await api('GET', '/api/v1/gift-cards/mine', { token: buyer.token });
  assert.equal(mine.body.data.bought[0].balance, 1500);
  const theirs = await api('GET', '/api/v1/gift-cards/mine', { token: friend.token });
  assert.equal(theirs.body.data.received[0].senderName, 'Ravi');
  assert.equal(theirs.body.data.received[0].code, undefined, 'the list never shows the code');
});

test('check a balance with any spacing or case; wrong codes say not valid', async () => {
  const r = await check(code.toLowerCase().replace(/-/g, ' '));
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.body.data.balance, r.body.data.status], [1500, 'active']);
  assert.equal((await check('APZ-AAAA-BBBB-CCCC-DDDD')).status, 404);
  assert.equal((await check('ab')).status, 400);
});

let partOrder = '';
test('the card pays part of an online order: Razorpay is asked only for the rest', async () => {
  // ₹1000 + ₹300 + ₹300 = ₹1600: card pays ₹1500, ₹100 online.
  const q = await api('POST', '/api/v1/payments/quote', { token: friend.token, body: { cartItems: lines(['whey', 'bar', 'bar']), giftCardCode: code } });
  assert.equal(q.status, 200, q.text);
  const total = q.body.data.total as number;
  assert.equal(q.body.data.giftCard.amount, 1500);
  assert.equal(q.body.data.amountDue, total - 1500);

  const bad = await api('POST', '/api/v1/payments/quote', { token: friend.token, body: { cartItems: lines(['bar']), giftCardCode: 'APZ-AAAA-BBBB-CCCC-DDDD' } });
  assert.equal(bad.status, 200, 'a bad gift code does not break the quote');
  assert.match(bad.body.data.giftCardError, /not valid/);

  const o = await online(friend, ['whey', 'bar', 'bar'], { giftCardCode: code });
  assert.equal(o.status, 201, o.text);
  assert.equal(o.body.data.amount, Math.round((total - 1500) * 100));
  partOrder = o.body.data.orderId;
  assert.equal(await left(code), 0, 'held while the payment is open');

  const v = await api('POST', '/api/v1/payments/verify', {
    token: friend.token,
    body: { orderId: partOrder, razorpayOrderId: o.body.data.razorpayOrderId, razorpayPaymentId: pay(o.body.data.razorpayOrderId, o.body.data.amount), razorpaySignature: 'good' },
  });
  assert.equal(v.status, 200, v.text);
  const order = await prisma.order.findUniqueOrThrow({ where: { id: partOrder } });
  assert.deepEqual([order.paymentStatus, order.giftCardAmount, order.total], ['PAID', 1500, total]);

  // Owner refunds can only give back the money part.
  const refund = await api('POST', `/api/v1/orders/${partOrder}/refund`, { token: owner, body: { method: 'MANUAL', amount: total, reference: 'X' } });
  assert.equal(refund.status, 400);
  assert.match(refund.body.message, new RegExp(`Only ₹${total - 1500} can still be refunded`));
});

test('returned items put their gift-card share back on the card, the rest as money', async () => {
  await prisma.order.update({ where: { id: partOrder }, data: { status: 'DELIVERED', deliveredAt: new Date() } });
  const order = await prisma.order.findUniqueOrThrow({ where: { id: partOrder }, include: { items: true } });
  const whey = order.items.find((i) => i.productId === p.whey.id)!;
  const ret = await api('POST', '/api/v1/returns', {
    token: friend.token,
    body: { orderId: partOrder, type: 'RETURN', reason: 'CHANGED_MIND', items: [{ orderItemId: whey.id, qty: 1 }] },
  });
  assert.equal(ret.status, 201, ret.text);
  const id = ret.body.data.id;
  assert.equal((await api('POST', `/api/v1/returns/admin/${id}/approve`, { token: owner, body: {} })).status, 200);
  const r = await api('POST', `/api/v1/returns/admin/${id}/refund`, { token: owner, body: { method: 'MANUAL', reference: 'UTR9' } });
  assert.equal(r.status, 200, r.text);

  const giftPart = Math.round(((1000 * 1500) / order.total) * 100) / 100;
  const money = await prisma.refund.findMany({ where: { orderId: partOrder } });
  assert.equal(money.length, 1);
  assert.equal(money[0].amount, Math.round((1000 - giftPart) * 100) / 100);
  assert.equal(await left(code), giftPart);
  const after = await prisma.order.findUniqueOrThrow({ where: { id: partOrder } });
  assert.equal(after.paymentStatus, 'PAID', 'a partial return does not close the order');

  // Refunding the same return twice gives nothing more back.
  assert.notEqual((await api('POST', `/api/v1/returns/admin/${id}/refund`, { token: owner, body: { method: 'MANUAL' } })).status, 200);
  assert.equal(await left(code), giftPart);
});

let issued = '';
let issuedId = '';
test('owner issues a card; only staff with coupon rights can', async () => {
  const body = { amount: 2000, recipientName: 'Sorry Customer', recipientEmail: buyer.email, note: 'Late delivery' };
  assert.equal((await api('POST', '/api/v1/gift-cards/admin/issue', { token: packer, body })).status, 403);
  assert.equal((await api('POST', '/api/v1/gift-cards/admin/issue', { token: owner, body: { ...body, note: '' } })).status, 400);
  const r = await api('POST', '/api/v1/gift-cards/admin/issue', { token: owner, body });
  assert.equal(r.status, 201, r.text);
  issued = r.body.data.code;
  issuedId = r.body.data.id;
  assert.equal(r.body.data.emailed, false, 'email is off in tests, the owner sees that');
  assert.equal(await left(issued), 2000);
});

let fullOrder = '';
test('a card that covers the whole order: no payment step, shipped as prepaid; cancel gives it all back', async () => {
  const q = await api('POST', '/api/v1/payments/quote', { token: buyer.token, body: { cartItems: lines(['bar']), giftCardCode: issued } });
  const total = q.body.data.total as number;
  assert.equal(q.body.data.amountDue, 0);

  const viaOnline = await online(buyer, ['bar'], { giftCardCode: issued });
  assert.equal(viaOnline.status, 400, 'nothing to pay online');

  const o = await cod(buyer, ['bar'], { giftCardCode: issued });
  assert.equal(o.status, 201, o.text);
  fullOrder = o.body.data.orderId;
  const order = await prisma.order.findUniqueOrThrow({ where: { id: fullOrder } });
  assert.deepEqual([order.paymentMethod, order.paymentStatus, order.giftCardAmount], ['GIFT_CARD', 'PAID', total]);
  assert.ok(order.invoiceNumber);
  assert.equal(await left(issued), 2000 - total);

  const c = await api('POST', `/api/v1/orders/${fullOrder}/cancel`, { token: buyer.token });
  assert.equal(c.status, 200, c.text);
  const after = await prisma.order.findUniqueOrThrow({ where: { id: fullOrder } });
  assert.deepEqual([after.status, after.paymentStatus], ['CANCELLED', 'REFUNDED']);
  assert.doesNotMatch(after.notes || '', /refund pending/);
  assert.equal(await left(issued), 2000);
});

test('part card, part cash on delivery: the courier collects only the rest', async () => {
  const card = await api('POST', '/api/v1/gift-cards/admin/issue', { token: owner, body: { amount: 200, recipientName: 'Xavier', recipientEmail: 'x@apz.test', note: 'test card' } });
  const o = await cod(friend, ['whey'], { giftCardCode: card.body.data.code });
  assert.equal(o.status, 201, o.text);
  const order = await prisma.order.findUniqueOrThrow({ where: { id: o.body.data.orderId } });
  assert.deepEqual([order.paymentMethod, order.paymentStatus, order.giftCardAmount], ['COD', 'PENDING', 200]);
  assert.equal(await left(card.body.data.code), 0);
});

test('two checkouts at once can\'t spend the same balance', async () => {
  const card = await api('POST', '/api/v1/gift-cards/admin/issue', { token: owner, body: { amount: 500, recipientName: 'Xavier', recipientEmail: 'x@apz.test', note: 'race test' } });
  const c = card.body.data.code;
  const a1 = await shopper();
  const a2 = await shopper();
  const results = await Promise.all([cod(a1, ['bar'], { giftCardCode: c }), cod(a2, ['bar'], { giftCardCode: c })]);
  const codes = results.map((r) => r.status).sort();
  assert.deepEqual(codes, [201, 409], results.map((r) => r.text).join(' | '));
  assert.ok((await left(c)) >= 0);
});

test('an unpaid online checkout holds the card for 2 hours, then lets go', async () => {
  const card = await api('POST', '/api/v1/gift-cards/admin/issue', { token: owner, body: { amount: 400, recipientName: 'Xavier', recipientEmail: 'x@apz.test', note: 'hold test' } });
  const c = card.body.data.code;
  const s = await shopper();
  const o = await online(s, ['whey'], { giftCardCode: c });
  assert.equal(o.status, 201, o.text);
  assert.equal(await left(c), 0);
  await prisma.order.update({ where: { id: o.body.data.orderId }, data: { createdAt: new Date(Date.now() - 3 * 3600 * 1000) } });
  assert.equal(await left(c), 400);
  const retry = await api('POST', '/api/v1/payments/pay-existing', { token: s.token, body: { orderId: o.body.data.orderId } });
  assert.equal(retry.status, 400, 'the old checkout can\'t be paid any more');
  assert.match(retry.body.message, /gift card balance it used were given back/);
});

test('resend makes a new code (old one stops); void and expiry stop the card', async () => {
  const r = await api('POST', `/api/v1/gift-cards/admin/${issuedId}/resend`, { token: owner });
  assert.equal(r.status, 200, r.text);
  const fresh = r.body.data.code as string;
  assert.notEqual(fresh, issued);
  assert.equal((await check(issued)).status, 404, 'old code no longer works');
  assert.equal(await left(fresh), 2000, 'same card, same balance');

  assert.equal((await api('POST', `/api/v1/gift-cards/admin/${issuedId}/void`, { token: owner, body: { note: '' } })).status, 400);
  const v = await api('POST', `/api/v1/gift-cards/admin/${issuedId}/void`, { token: owner, body: { note: 'Sent by mistake' } });
  assert.equal(v.status, 200, v.text);
  const after = await check(fresh);
  assert.deepEqual([after.body.data.status, after.body.data.balance], ['cancelled', 0]);
  const q = await api('POST', '/api/v1/payments/quote', { token: buyer.token, body: { cartItems: lines(['bar']), giftCardCode: fresh } });
  assert.match(q.body.data.giftCardError, /cancelled/);
  assert.equal((await cod(buyer, ['bar'], { giftCardCode: fresh })).status, 400);

  await prisma.giftCard.update({ where: { id: cardId }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await check(code)).body.data.status, 'expired');
  const exp = await cod(friend, ['bar'], { giftCardCode: code });
  assert.equal(exp.status, 400);
  assert.match(exp.body.message, /expired/);
});

test('owner list and totals', async () => {
  assert.equal((await api('GET', '/api/v1/gift-cards/admin', { token: packer })).status, 403);
  const r = await api('GET', '/api/v1/gift-cards/admin', { token: owner });
  assert.equal(r.status, 200, r.text);
  const { stats, cards, total } = r.body.data;
  assert.deepEqual([stats.soldCount, stats.soldValue], [1, 1500]);
  assert.equal(stats.issuedCount, 4);
  assert.ok(stats.used > 0);
  assert.equal(total, 5);
  assert.ok(cards.every((c: any) => c.code === undefined), 'codes are never listed');
  const search = await api('GET', `/api/v1/gift-cards/admin?q=${encodeURIComponent(friend.email)}`, { token: owner });
  assert.equal(search.body.data.total, 1);
  assert.equal(search.body.data.cards[0].buyer.email, buyer.email);
  assert.equal(await balanceOf(cardId), (await prisma.giftCardCredit.findFirstOrThrow()).amount);
});

test('balance checks are rate limited so codes can\'t be guessed', async () => {
  const tries = await Promise.all(Array.from({ length: 16 }, () => check('APZ-AAAA-BBBB-CCCC-DDDD')));
  assert.ok(tries.some((r) => r.status === 429));
  assert.match(tries.find((r) => r.status === 429)!.body.message, /Too many gift card tries/);
});
