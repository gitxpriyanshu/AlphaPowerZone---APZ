import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { CheckCircle2, XCircle, Loader2 } from 'lucide-react';
import axiosInstance from '@config/axiosInstance';
import Button from '@components/ui/Button';

/**
 * Opened from the COD confirmation WhatsApp/email link: the customer confirms or cancels
 * their Cash on Delivery order without logging in (the link carries a signed token).
 */
interface Info {
  orderNumber: string;
  total: number;
  status: string;
  confirmed: boolean;
  canCancel: boolean;
  items: { name: string; option: string | null; qty: number }[];
}

const CodConfirm: React.FC = () => {
  const { id } = useParams();
  const [params] = useSearchParams();
  const token = params.get('t') || '';
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'confirm' | 'cancel' | null>(null);
  const [done, setDone] = useState('');

  useEffect(() => {
    axiosInstance
      .get(`/orders/${id}/cod-confirmation`, { params: { t: token } })
      .then((r) => setInfo(r.data.data))
      .catch((e) => setError(e?.response?.data?.message || 'This link is not valid'));
  }, [id, token]);

  const respond = async (action: 'confirm' | 'cancel') => {
    if (action === 'cancel' && !window.confirm('Cancel this order?')) return;
    setBusy(action);
    try {
      const r = await axiosInstance.post(`/orders/${id}/cod-confirmation`, { token, action });
      setInfo(r.data.data);
      setDone(r.data.message);
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Something went wrong');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="min-h-screen bg-brand-background pt-28 pb-24 px-4 sm:px-6">
      <Helmet>
        <title>Confirm your order | AlphaPowerZone</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <div className="max-w-md mx-auto premium-card p-6 sm:p-8 space-y-6">
        {!info && !error && <Loader2 className="animate-spin mx-auto text-brand-accent" />}
        {error && <p className="text-center font-bold text-brand-error">{error}</p>}
        {info && (
          <>
            <div>
              <h1 className="text-2xl font-black font-display italic uppercase tracking-tighter">Order #{info.orderNumber}</h1>
              <p className="text-sm text-brand-text-secondary">Cash on Delivery · ₹{info.total.toLocaleString('en-IN')}</p>
            </div>
            <ul className="text-sm space-y-1">
              {info.items.map((i, k) => (
                <li key={k}>
                  {i.name}
                  {i.option ? ` (${i.option})` : ''} × {i.qty}
                </li>
              ))}
            </ul>
            {info.status === 'CANCELLED' ? (
              <p className="flex items-center gap-2 font-bold text-brand-error"><XCircle size={18} /> This order is cancelled.</p>
            ) : info.confirmed ? (
              <p className="flex items-center gap-2 font-bold text-emerald-600"><CheckCircle2 size={18} /> {done || 'Thanks! Your order is confirmed and will be shipped soon.'}</p>
            ) : (
              <div className="space-y-3">
                <p className="text-sm">Please confirm you placed this order. Keep ₹{info.total.toLocaleString('en-IN')} ready at delivery.</p>
                <Button fullWidth onClick={() => respond('confirm')} isLoading={busy === 'confirm'} disabled={!!busy}>
                  Yes, confirm my order
                </Button>
                {info.canCancel && (
                  <Button fullWidth variant="outline" onClick={() => respond('cancel')} isLoading={busy === 'cancel'} disabled={!!busy}>
                    No, cancel it
                  </Button>
                )}
              </div>
            )}
            <Link to="/shop" className="block text-center text-xs font-black uppercase tracking-widest text-brand-accent">Continue shopping</Link>
          </>
        )}
      </div>
    </div>
  );
};

export default CodConfirm;
