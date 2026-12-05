import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Gift, Copy, CheckCircle2, Mail, Search } from 'lucide-react';
import axiosInstance from '@config/axiosInstance';
import { useAuthStore } from '@store/authStore';
import { useRazorpay } from '@hooks/useRazorpay';
import SEO from '@components/layout/SEO';
import { cn } from '@utils/cn';

type Config = { min: number; max: number; validMonths: number };
type Sent = { last4: string; amount: number; recipientEmail: string; code: string | null };
type Balance = { last4: string; amount: number; balance: number; status: 'active' | 'expired' | 'cancelled'; expiresAt: string | null };

const PRESETS = [500, 1000, 2000, 5000];
const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const field =
  'w-full bg-white border border-brand-border rounded-brand-md px-3 py-2.5 text-sm outline-none focus:border-brand-accent';

/** The card as it will look in the email. */
const CardPreview: React.FC<{ amount: number; to: string; from: string; message: string; code?: string }> = ({ amount, to, from, message, code }) => (
  <div className="relative overflow-hidden rounded-brand-xl bg-gradient-to-br from-[#111] to-[#333] text-white p-6 sm:p-7 aspect-[1.6/1] flex flex-col justify-between shadow-xl">
    <div className="absolute -right-10 -top-10 w-40 h-40 rounded-full bg-brand-accent/20" aria-hidden />
    <div className="flex items-center justify-between relative">
      <span className="text-[10px] sm:text-xs font-black tracking-[0.25em] text-brand-accent">ALPHAPOWERZONE GIFT CARD</span>
      <Gift size={20} className="text-brand-accent" aria-hidden />
    </div>
    <div className="relative">
      <p className="text-4xl sm:text-5xl font-black font-display italic tracking-tighter">{amount > 0 ? inr(amount) : '₹—'}</p>
      {code ? (
        <p className="mt-3 inline-block font-mono text-sm sm:text-base bg-white text-brand-text-primary rounded-brand-md px-3 py-1.5 tracking-wide break-all">{code}</p>
      ) : (
        message && <p className="mt-2 text-xs sm:text-sm text-white/80 italic line-clamp-2">“{message}”</p>
      )}
    </div>
    <div className="flex justify-between gap-4 text-[11px] sm:text-xs text-white/70 relative">
      <span className="truncate">To: <b className="text-white">{to || 'Their name'}</b></span>
      <span className="truncate">From: <b className="text-white">{from || 'You'}</b></span>
    </div>
  </div>
);

const GiftCards: React.FC = () => {
  const navigate = useNavigate();
  const { user, isAuthenticated } = useAuthStore();
  const { isScriptLoaded } = useRazorpay();
  const { data: cfg } = useQuery<Config>({
    queryKey: ['gift-card-config'],
    queryFn: async () => (await axiosInstance.get('/gift-cards/config', { silent: true })).data.data,
    staleTime: 10 * 60_000,
  });
  const min = cfg?.min ?? 100;
  const max = cfg?.max ?? 10000;

  const [amount, setAmount] = useState(1000);
  const [custom, setCustom] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [recipientEmail, setRecipientEmail] = useState('');
  const [senderName, setSenderName] = useState(user?.name || '');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);

  const [checkCode, setCheckCode] = useState('');
  const [checking, setChecking] = useState(false);
  const [balance, setBalance] = useState<Balance | null>(null);

  const chosen = custom ? Number(custom) : amount;
  const amountOk = Number.isInteger(chosen) && chosen >= min && chosen <= max;

  const buy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      toast('Sign in to buy a gift card', { icon: '🔒' });
      navigate('/login?redirect=/gift-cards');
      return;
    }
    if (!amountOk) return toast.error(`Choose an amount from ${inr(min)} to ${inr(max)}`);
    if (!isScriptLoaded) return toast.error('Payment page is still loading. Please try again in a moment.');
    setBusy(true);
    try {
      const { data } = await axiosInstance.post('/gift-cards/buy', { amount: chosen, recipientName, recipientEmail, senderName, message: message || null });
      const o = data.data;
      const rzp = new window.Razorpay({
        key: o.keyId,
        amount: o.amount,
        currency: o.currency,
        name: 'AlphaPowerZone',
        description: `Gift card for ${recipientName}`,
        order_id: o.razorpayOrderId,
        prefill: { name: user?.name || '', email: user?.email || '' },
        theme: { color: '#C8A96E' },
        handler: async (r: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
          try {
            const v = await axiosInstance.post('/gift-cards/verify', {
              giftCardId: o.giftCardId,
              razorpayOrderId: r.razorpay_order_id,
              razorpayPaymentId: r.razorpay_payment_id,
              razorpaySignature: r.razorpay_signature,
            });
            setSent(v.data.data);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } catch {
            toast.error('We could not confirm the payment yet. If money was taken, the card will be emailed within a few minutes.');
          } finally {
            setBusy(false);
          }
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      rzp.open();
    } catch {
      // error toast shown by the API client
      setBusy(false);
    }
  };

  const check = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkCode.trim()) return;
    setChecking(true);
    setBalance(null);
    try {
      const { data } = await axiosInstance.post('/gift-cards/check', { code: checkCode.trim() });
      setBalance(data.data);
    } catch {
      // error toast shown by the API client
    } finally {
      setChecking(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Code copied');
    } catch {
      toast.error('Could not copy. Press and hold the code to copy it.');
    }
  };

  const reset = () => {
    setSent(null);
    setRecipientName('');
    setRecipientEmail('');
    setMessage('');
  };

  const checkBox = (
    <form onSubmit={check} className="p-5 rounded-brand-xl border border-brand-border bg-white space-y-3">
      <p className="text-sm font-bold flex items-center gap-2">
        <Search size={16} aria-hidden /> Check a gift card balance
      </p>
      <div className="flex gap-2">
        <input
          value={checkCode}
          onChange={(e) => setCheckCode(e.target.value.toUpperCase())}
          placeholder="APZ-XXXX-XXXX-XXXX-XXXX"
          aria-label="Gift card code"
          autoComplete="off"
          className={cn(field, 'flex-1 min-w-0 font-mono uppercase')}
        />
        <button type="submit" disabled={checking || !checkCode.trim()} className="px-4 rounded-brand-md bg-brand-text-primary text-white text-xs font-black uppercase tracking-widest disabled:opacity-50">
          {checking ? '…' : 'Check'}
        </button>
      </div>
      {balance && (
        <div className="text-sm rounded-brand-md bg-brand-surface-alt p-3" role="status">
          {balance.status === 'active' ? (
            <>
              <b className="text-lg font-mono">{inr(balance.balance)}</b> left of {inr(balance.amount)} (card ending {balance.last4})
              {balance.expiresAt && (
                <span className="block text-xs text-brand-text-muted mt-0.5">
                  Use by {new Date(balance.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                </span>
              )}
            </>
          ) : (
            <span className="text-brand-error font-bold">This card is {balance.status}.</span>
          )}
        </div>
      )}
    </form>
  );

  return (
    <div className="pt-28 sm:pt-32 pb-20 px-4 sm:px-6">
      <SEO title="Gift Cards" description="Send an AlphaPowerZone gift card by email. Use it on supplements, shoes and sportswear." path="/gift-cards" />
      <div className="max-w-6xl mx-auto">
        <div className="mb-8 sm:mb-12">
          <p className="text-[10px] font-black uppercase tracking-[0.3em] text-brand-accent mb-2">Gift cards</p>
          <h1 className="text-4xl sm:text-6xl font-black font-display italic uppercase tracking-tighter leading-none">Give them the gains</h1>
          <p className="text-sm sm:text-base text-brand-text-secondary mt-3 max-w-xl">
            Sent by email in seconds. They pick what they need: protein, shoes or gym wear.
          </p>
        </div>

        {sent ? (
          <div className="grid lg:grid-cols-2 gap-8 lg:gap-12 items-start">
            <div className="space-y-6">
              <div className="flex items-center gap-3 text-brand-success">
                <CheckCircle2 size={28} aria-hidden />
                <h2 className="text-2xl sm:text-3xl font-black font-display italic uppercase tracking-tighter text-brand-text-primary">Gift card sent</h2>
              </div>
              <p className="text-sm text-brand-text-secondary flex items-start gap-2">
                <Mail size={16} className="mt-0.5 shrink-0" aria-hidden />
                <span>
                  We emailed the {inr(sent.amount)} card to <b className="text-brand-text-primary break-all">{sent.recipientEmail}</b>. You'll get a receipt too.
                </span>
              </p>
              {sent.code ? (
                <div className="p-4 rounded-brand-xl border-2 border-brand-accent/40 bg-brand-accent/5 space-y-3">
                  <p className="text-xs font-bold">Want to give it in person? Here's the code. It's shown only this once.</p>
                  <div className="flex items-center gap-2 bg-white border border-brand-border rounded-brand-md p-2 pl-3">
                    <span className="flex-1 min-w-0 font-mono text-sm break-all">{sent.code}</span>
                    <button onClick={() => copy(sent.code!)} aria-label="Copy gift card code" className="shrink-0 p-2 rounded-brand-md hover:bg-brand-surface-alt">
                      <Copy size={16} aria-hidden />
                    </button>
                  </div>
                  <p className="text-[11px] text-brand-text-muted">Anyone with this code can spend the card, so share it only with them.</p>
                </div>
              ) : (
                <p className="text-sm text-brand-text-secondary">The code is in their email (ending {sent.last4}).</p>
              )}
              <div className="flex flex-wrap gap-3">
                <button onClick={reset} className="rounded-full bg-brand-text-primary text-white px-6 py-3 text-xs font-black uppercase tracking-widest">
                  Send another
                </button>
                <Link to="/profile?tab=gift-cards" className="rounded-full border border-brand-border px-6 py-3 text-xs font-black uppercase tracking-widest">
                  My gift cards
                </Link>
              </div>
            </div>
            <CardPreview amount={sent.amount} to={recipientName} from={senderName} message={message} />
          </div>
        ) : (
          <div className="grid lg:grid-cols-2 gap-8 lg:gap-12 items-start">
            <form onSubmit={buy} className="space-y-6 order-2 lg:order-1">
              <fieldset>
                <legend className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-3">Amount</legend>
                <div className="grid grid-cols-4 gap-2">
                  {PRESETS.filter((v) => v >= min && v <= max).map((v) => (
                    <button
                      type="button"
                      key={v}
                      aria-pressed={!custom && amount === v}
                      onClick={() => {
                        setAmount(v);
                        setCustom('');
                      }}
                      className={cn(
                        'rounded-brand-md border-2 py-3 text-sm font-black font-mono transition-colors',
                        !custom && amount === v ? 'border-brand-accent bg-brand-accent/10' : 'border-brand-border hover:border-brand-accent/50'
                      )}
                    >
                      {inr(v)}
                    </button>
                  ))}
                </div>
                <label className="block mt-3">
                  <span className="sr-only">Other amount</span>
                  <input
                    inputMode="numeric"
                    value={custom}
                    onChange={(e) => setCustom(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder={`Other amount (${inr(min)} to ${inr(max)})`}
                    className={cn(field, custom && !amountOk && 'border-brand-error')}
                  />
                </label>
              </fieldset>

              <div className="grid sm:grid-cols-2 gap-4">
                <label className="block">
                  <span className="text-xs font-bold">Their name</span>
                  <input required minLength={2} maxLength={60} value={recipientName} onChange={(e) => setRecipientName(e.target.value)} className={cn(field, 'mt-1')} />
                </label>
                <label className="block">
                  <span className="text-xs font-bold">Their email</span>
                  <input required type="email" value={recipientEmail} onChange={(e) => setRecipientEmail(e.target.value)} className={cn(field, 'mt-1')} autoComplete="off" />
                </label>
              </div>
              <label className="block">
                <span className="text-xs font-bold">From</span>
                <input required minLength={2} maxLength={60} value={senderName} onChange={(e) => setSenderName(e.target.value)} placeholder="Your name" className={cn(field, 'mt-1')} />
              </label>
              <label className="block">
                <span className="text-xs font-bold">Message (optional)</span>
                <textarea maxLength={200} rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Happy birthday! Crush those PRs." className={cn(field, 'mt-1 resize-none')} />
                <span className="block text-right text-[10px] text-brand-text-muted mt-1">{message.length}/200</span>
              </label>

              <button
                type="submit"
                disabled={busy || !amountOk}
                className="w-full rounded-full bg-brand-text-primary text-white py-4 text-sm font-black uppercase tracking-widest disabled:opacity-50"
              >
                {busy ? 'Opening payment…' : isAuthenticated ? `Pay ${amountOk ? inr(chosen) : ''} and send` : 'Sign in to buy'}
              </button>
              <ul className="text-[11px] text-brand-text-muted space-y-1 list-disc pl-4">
                <li>Valid for {cfg?.validMonths ?? 12} months. Use it over several orders until it runs out.</li>
                <li>Works with coupons and reward points. Can't be exchanged for cash.</li>
                <li>No GST when you buy the card; GST is included in product prices when it's used.</li>
              </ul>
            </form>
            <div className="order-3 lg:hidden">{checkBox}</div>

            <div className="space-y-8 order-1 lg:order-2 lg:sticky lg:top-32">
              <CardPreview amount={amountOk ? chosen : 0} to={recipientName} from={senderName} message={message} />

              <div className="hidden lg:block">{checkBox}</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default GiftCards;
