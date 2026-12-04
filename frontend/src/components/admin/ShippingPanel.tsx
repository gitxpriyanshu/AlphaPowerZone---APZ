import React, { useEffect, useState } from 'react';
import { FiTruck, FiPrinter, FiRefreshCw, FiXCircle, FiExternalLink } from 'react-icons/fi';
import toast from 'react-hot-toast';
import axiosInstance from '../../config/axiosInstance';

/**
 * Owner's courier controls for one order (Shiprocket): book courier + pickup + label,
 * print label, refresh tracking, cancel the booking before pickup.
 */
interface Props {
  order: any;
  onChanged: () => void;
}

const DEFAULT_ITEM_GRAMS = 500;
const fmt = (d?: string | null) =>
  d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

const ShippingPanel: React.FC<Props> = ({ order, onChanged }) => {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const estimate = (order.items || []).reduce((g: number, i: any) => g + i.qty * (i.product?.weightGrams || DEFAULT_ITEM_GRAMS), 0);
  const [weight, setWeight] = useState(String(estimate));

  useEffect(() => {
    axiosInstance
      .get('/logistics/status')
      .then((r) => setConfigured(!!r.data.data.configured))
      .catch(() => setConfigured(false));
  }, []);

  useEffect(() => setWeight(String(estimate)), [order.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    const id = toast.loading('Talking to the courier...');
    try {
      await fn();
      toast.success(ok, { id });
      onChanged();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Courier request failed', { id });
    } finally {
      setBusy(null);
    }
  };

  const canBook = ['CONFIRMED', 'PROCESSING'].includes(order.status) && !(order.awbCode && order.labelUrl);
  const unpaidOnline = order.paymentMethod !== 'COD' && order.paymentStatus !== 'PAID';
  const btn = 'inline-flex items-center gap-2 px-4 py-2.5 rounded-brand-xl text-[10px] font-black uppercase tracking-widest disabled:opacity-50';

  return (
    <div className="space-y-4">
      <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-brand-accent">Shipping</h4>

      {order.paymentMethod === 'COD' && order.paymentStatus !== 'PAID' && !['CANCELLED', 'REFUNDED'].includes(order.status) && (
        order.codConfirmedAt ? (
          <p className="text-[11px] font-black text-emerald-600">COD confirmed by customer · {fmt(order.codConfirmedAt)}</p>
        ) : (
          <p className="text-[11px] font-black text-amber-600">
            COD not confirmed by the customer yet. Unconfirmed COD orders are returned more often; consider calling before shipping.
          </p>
        )
      )}

      {order.awbCode ? (
        <div className="p-4 bg-brand-background/50 border border-brand-border rounded-brand-2xl space-y-2 text-xs">
          <p className="font-black uppercase">{order.courierName || 'Courier'} · AWB <span className="font-mono select-all">{order.awbCode}</span></p>
          {order.courierStatus && <p className="text-brand-text-muted font-bold">Courier status: {order.courierStatus}</p>}
          {order.pickupScheduledAt && <p className="text-brand-text-muted font-bold">Pickup: {fmt(order.pickupScheduledAt)}</p>}
          <div className="flex flex-wrap gap-2 pt-2">
            {order.labelUrl && (
              <a href={order.labelUrl} target="_blank" rel="noreferrer" className={`${btn} bg-brand-accent text-brand-background`}>
                <FiPrinter /> Print label
              </a>
            )}
            {order.trackingUrl && (
              <a href={order.trackingUrl} target="_blank" rel="noreferrer" className={`${btn} border border-brand-border`}>
                <FiExternalLink /> Track
              </a>
            )}
            <button disabled={!!busy || !configured} onClick={() => run('refresh', () => axiosInstance.post(`/logistics/orders/${order.id}/refresh-tracking`), 'Tracking updated')} className={`${btn} border border-brand-border`}>
              <FiRefreshCw /> Refresh
            </button>
            {['CONFIRMED', 'PROCESSING'].includes(order.status) && (
              <button
                disabled={!!busy || !configured}
                onClick={() => window.confirm('Cancel this courier booking? Do this only before the parcel is picked up.') && run('cancel', () => axiosInstance.post(`/logistics/orders/${order.id}/cancel-shipment`), 'Courier booking cancelled')}
                className={`${btn} border border-brand-error/40 text-brand-error`}
              >
                <FiXCircle /> Cancel booking
              </button>
            )}
          </div>
        </div>
      ) : null}

      {canBook && (
        configured === false ? (
          <p className="text-[11px] text-brand-text-muted font-bold">
            Courier booking is off. Add your Shiprocket API user and pickup details on the server (SHIPROCKET_* settings) to book from here, or ship manually and set the status to Shipped.
          </p>
        ) : unpaidOnline ? (
          <p className="text-[11px] text-brand-text-muted font-bold">Waiting for online payment before shipping.</p>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="block text-[9px] font-black uppercase tracking-widest text-brand-text-muted">Packed weight (g)</span>
              <input
                type="number"
                min={10}
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
                className="w-32 bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2.5 text-xs font-bold"
              />
            </label>
            <button
              disabled={!!busy || configured === null}
              onClick={() => run('ship', () => axiosInstance.post(`/logistics/orders/${order.id}/ship`, { weightGrams: Number(weight) || undefined }), 'Courier booked, label ready')}
              className={`${btn} bg-brand-accent text-brand-background`}
            >
              <FiTruck /> {busy === 'ship' ? 'Booking…' : order.srShipmentId ? 'Retry booking' : 'Book courier & pickup'}
            </button>
          </div>
        )
      )}

      {order.shipmentEvents?.length > 0 && (
        <ol className="space-y-2 border-l-2 border-brand-border pl-4">
          {order.shipmentEvents.slice(0, 8).map((e: any) => (
            <li key={e.id} className="text-[11px]">
              <span className="font-black uppercase">{e.status}</span>
              {e.location && <span className="text-brand-text-muted"> · {e.location}</span>}
              <span className="block text-brand-text-muted">{fmt(e.eventAt)}{e.activity ? ` · ${e.activity}` : ''}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};

export default ShippingPanel;
