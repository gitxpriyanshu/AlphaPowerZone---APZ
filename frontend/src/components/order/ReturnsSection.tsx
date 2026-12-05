import React, { useState } from 'react';
import { imgUrl } from '@utils/image';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { RotateCcw, X, Camera } from 'lucide-react';
import axiosInstance from '@config/axiosInstance';
import Button from '@components/ui/Button';
import { cn } from '@utils/cn';

/**
 * Customer returns/exchanges on the order page: request form (items, reason, photos,
 * size to exchange into, UPI for COD refunds) and the status of earlier requests.
 */

const STATUS_TEXT: Record<string, string> = {
  REQUESTED: 'Requested — we will review it within 1–2 business days',
  APPROVED: 'Approved — pickup will be arranged',
  REJECTED: 'Not accepted',
  PICKUP_BOOKED: 'Pickup booked',
  RECEIVED: 'Received at our warehouse — refund in progress',
  REFUNDED: 'Refunded',
  EXCHANGED: 'Replacement order created',
  CLOSED: 'Closed',
};

const ReturnsSection: React.FC<{ orderId: string }> = ({ orderId }) => {
  const [open, setOpen] = useState(false);
  const { data: elig, refetch: refetchElig } = useQuery({
    queryKey: ['return-eligibility', orderId],
    queryFn: async () => (await axiosInstance.get(`/returns/eligibility/${orderId}`)).data.data,
  });
  const { data: requests, refetch } = useQuery({
    queryKey: ['my-returns', orderId],
    queryFn: async () => (await axiosInstance.get('/returns', { params: { orderId } })).data.data as any[],
  });

  const anyReturnable = elig?.items?.some((i: any) => i.returnableQty > 0);

  const withdraw = async (id: string) => {
    try {
      await axiosInstance.post(`/returns/${id}/cancel`);
      toast.success('Request withdrawn');
      refetch();
      refetchElig();
    } catch (e: any) {
      toast.error(e?.response?.data?.message || 'Could not withdraw');
    }
  };

  if (!elig && !requests?.length) return null;

  return (
    <div className="premium-card p-6 sm:p-8 space-y-4">
      <h3 className="font-black font-display italic uppercase tracking-tighter flex items-center gap-2">
        <RotateCcw size={18} /> Returns & exchanges
      </h3>

      {requests?.map((r) => (
        <div key={r.id} className="border border-brand-border rounded-brand-md p-4 text-sm space-y-1">
          <p className="font-bold">
            {r.type === 'EXCHANGE' ? 'Exchange' : 'Return'} · {STATUS_TEXT[r.status] || r.status}
          </p>
          <p className="text-brand-text-muted text-xs">
            {r.items.map((i: any) => `${i.orderItem.product.name}${i.orderItem.variantLabel ? ` (${i.orderItem.variantLabel})` : ''} × ${i.qty}`).join(', ')}
          </p>
          {r.ownerNote && <p className="text-xs">Note: {r.ownerNote}</p>}
          {r.awbCode && <p className="text-xs">Pickup AWB: <span className="font-mono">{r.awbCode}</span></p>}
          {r.refunds?.map((f: any, k: number) => (
            <p key={k} className="text-xs text-emerald-600 font-bold">
              Refund ₹{f.amount.toLocaleString('en-IN')} {f.method === 'MANUAL' ? `sent (ref ${f.reference})` : f.status === 'PROCESSED' ? 'processed' : 'initiated'}
            </p>
          ))}
          {r.status === 'REQUESTED' && (
            <button onClick={() => withdraw(r.id)} className="text-xs underline text-brand-text-muted">Withdraw request</button>
          )}
        </div>
      ))}

      {elig?.open && anyReturnable ? (
        <>
          <p className="text-sm text-brand-text-secondary">
            You can request a return or exchange until{' '}
            <b>{new Date(elig.windowEnds).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</b>.
          </p>
          <Button onClick={() => setOpen(true)}>Return or exchange items</Button>
        </>
      ) : (
        elig?.message && <p className="text-sm text-brand-text-muted">{elig.message}</p>
      )}

      {open && elig && (
        <ReturnForm
          orderId={orderId}
          elig={elig}
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            refetch();
            refetchElig();
          }}
        />
      )}
    </div>
  );
};

const ReturnForm: React.FC<{ orderId: string; elig: any; onClose: () => void; onDone: () => void }> = ({ orderId, elig, onClose, onDone }) => {
  const [type, setType] = useState<'RETURN' | 'EXCHANGE'>(elig.items.some((i: any) => i.canReturn) ? 'RETURN' : 'EXCHANGE');
  const [reason, setReason] = useState('SIZE_ISSUE');
  const [comment, setComment] = useState('');
  const [upi, setUpi] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<Record<string, { qty: number; exchangeVariantId?: string }>>({});

  const sellerFault = reason === 'DAMAGED' || reason === 'WRONG_ITEM';
  const allowed = (i: any) => i.returnableQty > 0 && (type === 'RETURN' ? i.canReturn || sellerFault : i.canExchange || sellerFault);

  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 5 - images.length);
    e.target.value = '';
    setUploading(true);
    try {
      for (const f of files) {
        const form = new FormData();
        form.append('image', f);
        const { data } = await axiosInstance.post('/uploads/return-photo', form, { headers: { 'Content-Type': 'multipart/form-data' } });
        setImages((x) => [...x, data.data.url].slice(0, 5));
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Photo upload failed');
    } finally {
      setUploading(false);
    }
  };

  const submit = async () => {
    const items = Object.entries(lines)
      .filter(([, v]) => v.qty > 0)
      .map(([orderItemId, v]) => ({ orderItemId, qty: v.qty, exchangeVariantId: type === 'EXCHANGE' ? v.exchangeVariantId : undefined }));
    if (!items.length) return toast.error('Choose at least one item');
    setBusy(true);
    try {
      await axiosInstance.post('/returns', { orderId, type, reason, comment, images, items, refundUpi: upi || undefined });
      toast.success('Request submitted');
      onDone();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not submit the request');
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full bg-white border border-brand-border rounded-brand-md px-3 py-2.5 text-sm outline-none focus:border-brand-accent';

  return (
    <div className="fixed inset-0 z-[2000] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4" role="dialog" aria-modal="true">
      <div className="bg-white w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl p-5 space-y-5">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-black uppercase italic tracking-tighter">Return or exchange</h3>
          <button onClick={onClose} aria-label="Close" className="p-2"><X size={18} /></button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {(['RETURN', 'EXCHANGE'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setType(t)}
              className={cn('py-2.5 rounded-brand-md border-2 text-xs font-black uppercase', type === t ? 'border-brand-accent bg-brand-accent/10' : 'border-brand-border')}
            >
              {t === 'RETURN' ? 'Return for refund' : 'Exchange size/colour'}
            </button>
          ))}
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-bold uppercase text-brand-text-muted">Reason</span>
          <select className={field} value={reason} onChange={(e) => setReason(e.target.value)}>
            {Object.entries(elig.reasons).map(([k, v]) => <option key={k} value={k}>{v as string}</option>)}
          </select>
        </label>

        <div className="space-y-3">
          <span className="text-xs font-bold uppercase text-brand-text-muted">Items</span>
          {elig.items.map((i: any) => {
            const ok = allowed(i);
            const line = lines[i.orderItemId] || { qty: 0 };
            return (
              <div key={i.orderItemId} className={cn('border border-brand-border rounded-brand-md p-3 space-y-2', !ok && 'opacity-50')}>
                <div className="flex items-center gap-3">
                  {i.image && <img src={imgUrl(i.image, 120)} alt="" width={48} height={48} loading="lazy" className="w-12 h-12 rounded object-cover" />}
                  <div className="flex-1 min-w-0 text-sm">
                    <p className="font-bold truncate">{i.name}</p>
                    <p className="text-xs text-brand-text-muted">
                      {i.option || ''} {!ok && (i.policy === 'NON_RETURNABLE' ? '· not returnable unless damaged/wrong' : i.policy === 'EXCHANGE_ONLY' ? '· exchange only' : i.returnableQty === 0 ? '· already requested' : '')}
                    </p>
                  </div>
                  <select
                    disabled={!ok}
                    aria-label={`Quantity of ${i.name}`}
                    className="border border-brand-border rounded px-2 py-1 text-sm"
                    value={line.qty}
                    onChange={(e) => setLines((l) => ({ ...l, [i.orderItemId]: { ...line, qty: Number(e.target.value) } }))}
                  >
                    {Array.from({ length: i.returnableQty + 1 }, (_, n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
                {type === 'EXCHANGE' && line.qty > 0 && (
                  i.exchangeOptions.length ? (
                    <select
                      className={field}
                      value={line.exchangeVariantId || ''}
                      onChange={(e) => setLines((l) => ({ ...l, [i.orderItemId]: { ...line, exchangeVariantId: e.target.value } }))}
                    >
                      <option value="">Exchange for…</option>
                      {i.exchangeOptions.map((o: any) => <option key={o.variantId} value={o.variantId}>{o.label}</option>)}
                    </select>
                  ) : (
                    <p className="text-xs text-brand-error font-bold">No other size/colour in stock right now. Choose a return instead.</p>
                  )
                )}
              </div>
            );
          })}
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-bold uppercase text-brand-text-muted">Details (optional)</span>
          <textarea className={field} rows={2} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} />
        </label>

        <div className="space-y-2">
          <span className="text-xs font-bold uppercase text-brand-text-muted">Photos {sellerFault ? '(required)' : '(optional)'}</span>
          <div className="flex flex-wrap gap-2">
            {images.map((src, k) => (
              <div key={k} className="relative w-16 h-16">
                <img src={src} alt="" className="w-16 h-16 rounded object-cover" />
                <button type="button" aria-label="Remove photo" onClick={() => setImages((x) => x.filter((_, j) => j !== k))} className="absolute -top-1 -right-1 bg-black text-white rounded-full p-0.5"><X size={12} /></button>
              </div>
            ))}
            {images.length < 5 && (
              <label className={cn('w-16 h-16 border-2 border-dashed border-brand-border rounded flex items-center justify-center', uploading ? 'opacity-50' : 'cursor-pointer')}>
                <Camera size={18} />
                <input type="file" accept="image/*" multiple className="hidden" disabled={uploading} onChange={upload} />
              </label>
            )}
          </div>
        </div>

        {type === 'RETURN' && elig.paymentMethod === 'COD' && (
          <label className="block space-y-1">
            <span className="text-xs font-bold uppercase text-brand-text-muted">UPI ID for your refund</span>
            <input className={field} value={upi} onChange={(e) => setUpi(e.target.value.trim())} placeholder="name@okhdfcbank" />
          </label>
        )}

        <Button fullWidth onClick={submit} isLoading={busy} disabled={busy || uploading}>
          Submit request
        </Button>
      </div>
    </div>
  );
};

export default ReturnsSection;
