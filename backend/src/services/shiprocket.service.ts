import axios, { AxiosError, AxiosInstance } from 'axios';
import crypto from 'crypto';
import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { orderService } from './order.service.js';
import { round2 } from '../utils/money.js';

/**
 * Shiprocket courier integration (https://apidocs.shiprocket.in).
 * Flow per order: create custom order -> assign AWB (Shiprocket's recommended courier unless one is
 * chosen) -> request pickup -> generate label. Each step's result is saved, so a failed booking can
 * be retried and continues where it stopped. Tracking arrives by webhook (or a manual refresh).
 */

export const isShiprocketConfigured = () =>
  !!(env.SHIPROCKET_EMAIL && env.SHIPROCKET_PASSWORD && env.SHIPROCKET_PICKUP_LOCATION && env.SHIPROCKET_PICKUP_PINCODE);

const http: AxiosInstance = axios.create({ baseURL: env.SHIPROCKET_BASE_URL, timeout: 20_000 });

// Tokens are valid for 240 hours; refresh a day early.
let token: { value: string; expiresAt: number } | null = null;
const login = async () => {
  const { data } = await http.post('/auth/login', { email: env.SHIPROCKET_EMAIL, password: env.SHIPROCKET_PASSWORD });
  if (!data?.token) throw new ApiError(502, 'Shiprocket login failed');
  token = { value: data.token, expiresAt: Date.now() + 9 * 24 * 60 * 60 * 1000 };
  return token.value;
};

const describe = (e: unknown) => {
  const err = e as AxiosError<any>;
  const d = err.response?.data;
  const msg = d?.message || (d?.errors && JSON.stringify(d.errors)) || err.message;
  return String(msg).slice(0, 300);
};

/** Authenticated request; logs in again once on 401. */
const call = async <T = any>(method: 'get' | 'post', url: string, body?: unknown, params?: Record<string, unknown>): Promise<T> => {
  if (!isShiprocketConfigured()) throw new ApiError(503, 'Courier booking is not configured (Shiprocket keys missing)');
  for (let attempt = 0; attempt < 2; attempt++) {
    const t = token && token.expiresAt > Date.now() ? token.value : await login();
    try {
      const res = await http.request({ method, url, data: body, params, headers: { Authorization: `Bearer ${t}` } });
      return res.data as T;
    } catch (e) {
      if ((e as AxiosError).response?.status === 401 && attempt === 0) {
        token = null;
        continue;
      }
      throw new ApiError(502, `Shiprocket: ${describe(e)}`);
    }
  }
  throw new ApiError(502, 'Shiprocket: authentication failed');
};

/* ------------------------------ serviceability ------------------------------ */

export type Serviceability = {
  serviceable: boolean;
  codAvailable: boolean;
  etaDays: number | null;
  etd: string | null;
  courierName: string | null;
};

const cache = new Map<string, { at: number; value: Serviceability }>();
const CACHE_MS = 6 * 60 * 60 * 1000;

/** Can a parcel reach this PIN, and is COD possible? Cached 6 hours per PIN/weight/COD. */
export const checkServiceability = async (deliveryPincode: string, opts: { cod: boolean; weightGrams?: number; value?: number }) => {
  const weightKg = Math.max(0.1, (opts.weightGrams ?? env.DEFAULT_ITEM_WEIGHT_GRAMS) / 1000);
  const key = `${deliveryPincode}|${opts.cod ? 1 : 0}|${Math.ceil(weightKg * 2) / 2}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const data = await call('get', '/courier/serviceability/', undefined, {
    pickup_postcode: env.SHIPROCKET_PICKUP_PINCODE,
    delivery_postcode: deliveryPincode,
    cod: opts.cod ? 1 : 0,
    weight: weightKg.toFixed(2),
    ...(opts.value ? { declared_value: Math.round(opts.value) } : {}),
  });

  const couriers: any[] = data?.data?.available_courier_companies || [];
  const recommendedId = data?.data?.recommended_courier_company_id ?? data?.data?.shiprocket_recommended_courier_id;
  const best = couriers.find((c) => c.courier_company_id === recommendedId) || couriers[0];
  const value: Serviceability = {
    serviceable: couriers.length > 0,
    codAvailable: couriers.some((c) => Number(c.cod) === 1),
    etaDays: best ? Number(best.estimated_delivery_days) || null : null,
    etd: best?.etd || null,
    courierName: best?.courier_name || null,
  };
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 5000) cache.delete(cache.keys().next().value!);
  return value;
};

/* --------------------------------- booking --------------------------------- */

const loadOrder = (orderId: string) =>
  prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: { include: { product: { select: { name: true, weightGrams: true } } } },
      address: true,
      user: { select: { email: true } },
    },
  });

const ymdIST = (d: Date) => new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
const splitName = (full: string) => {
  const parts = full.trim().split(/\s+/);
  return { first: parts[0] || full, last: parts.slice(1).join(' ') };
};

export const packageFor = (items: { qty: number; product: { weightGrams: number | null } }[]) => {
  const grams = items.reduce((n, i) => n + i.qty * (i.product.weightGrams ?? env.DEFAULT_ITEM_WEIGHT_GRAMS), 0);
  const [length, breadth, height] = env.DEFAULT_PACKAGE_CM.split('x').map(Number);
  return { weightGrams: grams, length, breadth, height };
};

export type ShipOptions = { weightGrams?: number; length?: number; breadth?: number; height?: number; courierId?: number };

/**
 * Book the courier for an order: Shiprocket order -> AWB -> pickup -> label.
 * Leaves the order in PROCESSING ("packed, waiting for pickup"); the webhook moves it on.
 */
export const shipOrder = async (orderId: string, opts: ShipOptions = {}) => {
  let order = await loadOrder(orderId);
  if (!order) throw new ApiError(404, 'Order not found');
  if (!['CONFIRMED', 'PROCESSING'].includes(order.status)) {
    throw new ApiError(400, `Only confirmed orders can be shipped (this one is ${order.status})`);
  }
  if (order.paymentMethod !== 'COD' && order.paymentStatus !== 'PAID') {
    throw new ApiError(400, 'This online order is not paid yet');
  }
  if (order.awbCode && order.labelUrl) throw new ApiError(400, `Already booked with ${order.courierName} (AWB ${order.awbCode})`);

  const pkg = { ...packageFor(order.items), ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)) };

  // 1. Shiprocket order
  if (!order.srShipmentId) {
    const a = order.address;
    const { first, last } = splitName(a.name);
    const items = order.items.map((i) => ({
      name: [i.product.name, i.variantLabel].filter(Boolean).join(' - ').slice(0, 200),
      sku: (i.sku || `${i.productId}${i.variantId ? '-' + i.variantId.slice(-6) : ''}`).slice(0, 50),
      units: i.qty,
      selling_price: i.price,
      discount: Math.round((i.discount || 0) * 100) / 100,
      tax: i.gstRate ?? 0,
      hsn: i.hsnCode ? Number(i.hsnCode) : undefined,
    }));
    const collectCash = order.paymentMethod === 'COD' && order.paymentStatus !== 'PAID';
    const codGift = collectCash ? order.giftCardAmount || 0 : 0;
    const res = await call('post', '/orders/create/adhoc', {
      order_id: order.id,
      order_date: ymdIST(order.createdAt),
      pickup_location: env.SHIPROCKET_PICKUP_LOCATION,
      billing_customer_name: first,
      billing_last_name: last,
      billing_address: a.line1,
      billing_address_2: a.line2 || '',
      billing_city: a.city.slice(0, 30),
      billing_pincode: a.pincode,
      billing_state: a.state,
      billing_country: 'India',
      billing_email: order.user.email,
      billing_phone: a.phone,
      shipping_is_billing: true,
      order_items: items,
      payment_method: collectCash ? 'COD' : 'Prepaid',
      shipping_charges: order.shipping,
      // COD: the courier collects only what's left after the gift card (Shiprocket takes sub_total + shipping).
      total_discount: codGift ? round2(order.discount + order.giftCardAmount) : order.discount,
      sub_total: round2(order.subtotal - order.discount - codGift),
      length: pkg.length,
      breadth: pkg.breadth,
      height: pkg.height,
      weight: Math.max(0.05, pkg.weightGrams / 1000),
      invoice_number: order.invoiceNumber || undefined,
    });
    if (!res?.shipment_id) throw new ApiError(502, `Shiprocket did not create the shipment: ${JSON.stringify(res).slice(0, 200)}`);
    order = await prismaUpdate(orderId, { srOrderId: String(res.order_id), srShipmentId: String(res.shipment_id) });
  }

  // 2. AWB (courier)
  if (!order.awbCode) {
    const res = await call('post', '/courier/assign/awb', {
      shipment_id: order.srShipmentId,
      ...(opts.courierId ? { courier_id: opts.courierId } : {}),
    });
    const d = res?.response?.data;
    if (!d?.awb_code) {
      throw new ApiError(502, `Courier not assigned: ${res?.message || res?.response?.data?.awb_assign_error || 'no courier available'}`);
    }
    order = await prismaUpdate(orderId, {
      awbCode: String(d.awb_code),
      courierName: d.courier_name || null,
      trackingUrl: `https://shiprocket.co/tracking/${d.awb_code}`,
      pickupScheduledAt: d.pickup_scheduled_date ? new Date(`${d.pickup_scheduled_date.replace(' ', 'T')}+05:30`) : null,
    });
  }

  // 3. Pickup (a failure here is not fatal: it can be requested again from the panel)
  try {
    const res = await call('post', '/courier/generate/pickup', { shipment_id: [Number(order.srShipmentId)] });
    const when = res?.response?.pickup_scheduled_date;
    if (when) order = await prismaUpdate(orderId, { pickupScheduledAt: new Date(`${String(when).replace(' ', 'T')}+05:30`) });
  } catch (e) {
    console.warn('[shiprocket] pickup request failed', (e as Error).message);
  }

  // 4. Label
  const label = await call('post', '/courier/generate/label', { shipment_id: [Number(order.srShipmentId)] });
  if (label?.label_url) order = await prismaUpdate(orderId, { labelUrl: label.label_url });

  if (order.status === 'CONFIRMED') await orderService.updateStatus(orderId, 'PROCESSING', `Courier booked: ${order.courierName} AWB ${order.awbCode}`);
  return loadOrder(orderId);
};

const prismaUpdate = async (orderId: string, data: Record<string, unknown>) => {
  await prisma.order.update({ where: { id: orderId }, data });
  return (await loadOrder(orderId))!;
};

/** Cancel the courier booking (before pickup) and put the order back to CONFIRMED. */
export const cancelShipment = async (orderId: string) => {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new ApiError(404, 'Order not found');
  if (!order.srOrderId) throw new ApiError(400, 'No courier booking to cancel');
  if (!['CONFIRMED', 'PROCESSING'].includes(order.status)) {
    throw new ApiError(400, 'The parcel has already been picked up; ask the courier for a return instead');
  }
  if (order.awbCode) await call('post', '/orders/cancel/shipment/awbs', { awbs: [order.awbCode] });
  await call('post', '/orders/cancel', { ids: [Number(order.srOrderId)] });
  await prisma.order.update({
    where: { id: orderId },
    data: { srOrderId: null, srShipmentId: null, awbCode: null, courierName: null, trackingUrl: null, labelUrl: null, pickupScheduledAt: null, courierStatus: null },
  });
  if (order.status === 'PROCESSING') await orderService.updateStatus(orderId, 'CONFIRMED', 'Courier booking cancelled');
};

/* --------------------------------- tracking --------------------------------- */

/** Courier status text -> our order status. Unknown statuses only update the courier status line. */
export const mapCourierStatus = (status: string): 'SHIPPED' | 'DELIVERED' | 'RTO' | null => {
  const s = status.toUpperCase();
  if (s.includes('RTO')) return 'RTO';
  if (s === 'DELIVERED') return 'DELIVERED';
  if (/PICKED UP|SHIPPED|IN TRANSIT|OUT FOR DELIVERY|REACHED|DESTINATION|UNDELIVERED|DELAYED|MISROUTED/.test(s)) return 'SHIPPED';
  return null;
};

/** Parse Shiprocket dates like "2023-05-19 11:59:16" or "23 05 2023 11:43:52" (IST). */
const parseIST = (v?: string | null) => {
  if (!v) return new Date();
  const m = v.match(/^(\d{2}) (\d{2}) (\d{4}) (\d{2}:\d{2}:\d{2})$/);
  const iso = m ? `${m[3]}-${m[2]}-${m[1]}T${m[4]}` : v.replace(' ', 'T');
  const d = new Date(`${iso}+05:30`);
  return isNaN(d.getTime()) ? new Date() : d;
};

type Scan = { date?: string; status?: string; activity?: string; location?: string; 'sr-status-label'?: string };

/** Save new scans and move the order forward. Returns the order status after the update. */
export const applyTracking = async (orderId: string, currentStatus: string, scans: Scan[], etd?: string | null) => {
  for (const s of scans) {
    const label = s['sr-status-label'] && s['sr-status-label'] !== 'NA' ? s['sr-status-label'] : s.status || 'UPDATE';
    const eventAt = parseIST(s.date);
    const dedupeKey = crypto.createHash('sha1').update(`${orderId}|${s.date}|${s.status}|${s.activity}`).digest('hex');
    await prisma.shipmentEvent
      .create({ data: { orderId, status: label, activity: s.activity?.slice(0, 300) || null, location: s.location?.slice(0, 200) || null, eventAt, dedupeKey } })
      .catch((e) => {
        if (e?.code !== 'P2002') throw e; // already stored
      });
  }

  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return null;
  await prisma.order.update({ where: { id: orderId }, data: { courierStatus: currentStatus.slice(0, 80) } });

  const target = mapCourierStatus(currentStatus);
  if (!target || order.status === target) return order.status;
  // Walk through intermediate steps the order is allowed to take (e.g. PROCESSING -> SHIPPED -> DELIVERED).
  const path: Record<string, string[]> = {
    SHIPPED: ['SHIPPED'],
    DELIVERED: order.status === 'SHIPPED' ? ['DELIVERED'] : ['SHIPPED', 'DELIVERED'],
    RTO: ['RTO'],
  };
  if (['DELIVERED', 'CANCELLED', 'REFUNDED'].includes(order.status) || (order.status === 'RTO' && target !== 'RTO')) return order.status;
  for (const step of path[target]) {
    try {
      await orderService.updateStatus(orderId, step as any, `Courier: ${currentStatus}`);
      if (step === 'SHIPPED') await prisma.order.update({ where: { id: orderId }, data: { shippedAt: order.shippedAt ?? new Date() } });
      if (step === 'DELIVERED') await prisma.order.update({ where: { id: orderId }, data: { deliveredAt: new Date() } });
    } catch (e) {
      console.warn(`[shiprocket] could not move order ${orderId} to ${step}:`, (e as Error).message);
      break;
    }
  }
  void etd;
  return (await prisma.order.findUnique({ where: { id: orderId }, select: { status: true } }))?.status;
};

/** Pull the latest tracking from Shiprocket (owner "refresh" button). */
export const refreshTracking = async (orderId: string) => {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order?.awbCode) throw new ApiError(400, 'This order has no AWB yet');
  const data = await call('get', `/courier/track/awb/${encodeURIComponent(order.awbCode)}`);
  const t = data?.tracking_data;
  const current: string = t?.shipment_track?.[0]?.current_status || '';
  const scans: Scan[] = (t?.shipment_track_activities || []).map((a: any) => ({
    date: a.date,
    status: a['sr-status-label'] && a['sr-status-label'] !== 'NA' ? a['sr-status-label'] : a.status,
    activity: a.activity,
    location: a.location,
  }));
  if (t?.track_url) await prisma.order.update({ where: { id: orderId }, data: { trackingUrl: t.track_url } });
  if (current) await applyTracking(orderId, current, scans);
  return prisma.order.findUnique({ where: { id: orderId }, include: { shipmentEvents: { orderBy: { eventAt: 'desc' } } } });
};

/* ------------------------------ return pickup ------------------------------ */

type ReturnForPickup = {
  id: string;
  createdAt: Date;
  order: { address: { name: string; line1: string; line2: string | null; city: string; state: string; pincode: string; phone: string }; user: { email: string } };
  items: { qty: number; orderItem: { sku: string | null; productId: string; variantLabel: string | null; price: number; hsnCode: string | null; product: { name: string } } }[];
};

/**
 * Book a reverse pickup from the customer's address back to our warehouse:
 * Shiprocket "create return order" -> assign AWB with is_return = 1.
 */
export const bookReturnPickup = async (r: ReturnForPickup) => {
  const back = {
    name: env.RETURN_NAME || env.SELLER_LEGAL_NAME || 'AlphaPowerZone',
    address: env.RETURN_ADDRESS || env.SELLER_ADDRESS,
    city: env.RETURN_CITY,
    state: env.RETURN_STATE || env.SELLER_STATE,
    pincode: env.RETURN_PINCODE || env.SHIPROCKET_PICKUP_PINCODE,
    phone: env.RETURN_PHONE || env.SELLER_SUPPORT_PHONE,
  };
  if (!back.address || !back.city || !back.state || !back.pincode || !back.phone) {
    throw new ApiError(503, 'Set the warehouse return address (RETURN_ADDRESS, RETURN_CITY, RETURN_STATE, RETURN_PINCODE, RETURN_PHONE) to book pickups');
  }
  const a = r.order.address;
  const { first, last } = splitName(a.name);
  const [length, breadth, height] = env.DEFAULT_PACKAGE_CM.split('x').map(Number);
  const units = r.items.reduce((n, i) => n + i.qty, 0);
  const subTotal = r.items.reduce((n, i) => n + i.orderItem.price * i.qty, 0);

  const created = await call('post', '/orders/create/return', {
    order_id: `R-${r.id}`.slice(0, 50),
    order_date: ymdIST(r.createdAt).slice(0, 10),
    pickup_customer_name: first,
    pickup_last_name: last,
    pickup_address: a.line1,
    pickup_address_2: a.line2 || '',
    pickup_city: a.city,
    pickup_state: a.state,
    pickup_country: 'India',
    pickup_pincode: a.pincode,
    pickup_email: r.order.user.email,
    pickup_phone: a.phone,
    shipping_customer_name: back.name,
    shipping_address: back.address,
    shipping_city: back.city,
    shipping_state: back.state,
    shipping_country: 'India',
    shipping_pincode: back.pincode,
    shipping_phone: back.phone,
    order_items: r.items.map((i) => ({
      name: [i.orderItem.product.name, i.orderItem.variantLabel].filter(Boolean).join(' - ').slice(0, 200),
      sku: (i.orderItem.sku || i.orderItem.productId).slice(0, 50),
      units: i.qty,
      selling_price: i.orderItem.price,
      hsn: i.orderItem.hsnCode || undefined,
    })),
    payment_method: 'PREPAID',
    sub_total: subTotal,
    length,
    breadth,
    height,
    weight: Math.max(0.1, (units * env.DEFAULT_ITEM_WEIGHT_GRAMS) / 1000),
  });
  if (!created?.shipment_id) throw new ApiError(502, `Shiprocket did not create the return: ${JSON.stringify(created).slice(0, 200)}`);

  const awb = await call('post', '/courier/assign/awb', { shipment_id: created.shipment_id, is_return: 1 });
  const d = awb?.response?.data;
  return {
    srOrderId: String(created.order_id),
    srShipmentId: String(created.shipment_id),
    awbCode: d?.awb_code ? String(d.awb_code) : null,
    courierName: d?.courier_name || null,
  };
};
