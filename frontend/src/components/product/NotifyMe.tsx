import React, { useEffect, useState } from 'react';
import { Bell, BellRing, Loader2 } from 'lucide-react';
import axiosInstance from '@config/axiosInstance';
import { useAuthStore } from '@store/authStore';

/** Options this browser already asked about, so the page remembers after a reload. */
const KEY = 'apz-stock-alerts';
const asked = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    return {};
  }
};
const remember = (variantId: string) => {
  const all = asked();
  all[variantId] = Date.now();
  // Keep the newest 100 only.
  const newest = Object.entries(all).sort((a, b) => b[1] - a[1]).slice(0, 100);
  localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(newest)));
};

/**
 * "Notify me when it's back" box, shown instead of the buy buttons when the chosen option is out of stock.
 * Works without login: email, and optionally a WhatsApp number.
 */
const NotifyMe: React.FC<{ variantId?: string; pickFirst?: string }> = ({ variantId, pickFirst }) => {
  const user = useAuthStore((s) => s.user);
  const [email, setEmail] = useState(user?.email || '');
  const [mobile, setMobile] = useState(user?.mobile || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    setError('');
    setDone(variantId && asked()[variantId] ? "You're on the list. We'll tell you when it's back." : '');
  }, [variantId]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!variantId) return;
    if (!email.trim() && !mobile.trim()) {
      setError('Enter your email address');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const { data } = await axiosInstance.post(
        '/stock-alerts',
        { variantId, email: email.trim() || undefined, mobile: mobile.trim() || undefined },
        { silent: true }
      );
      remember(variantId);
      setDone(data.message || "Done. We'll tell you when it's back.");
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Could not save right now. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="border-2 border-brand-accent/40 bg-brand-accent/5 rounded-brand-xl p-4 space-y-3" aria-live="polite">
      <p className="text-sm font-black flex items-center gap-2">
        {done ? <BellRing size={16} className="text-brand-accent" /> : <Bell size={16} className="text-brand-accent" />}
        {done ? 'Back-in-stock alert is on' : 'Out of stock. Get told when it’s back'}
      </p>
      {!variantId ? (
        <p className="text-xs text-brand-text-secondary font-bold">Pick a {pickFirst || 'option'} above, then ask us to tell you when it's back.</p>
      ) : done ? (
        <p className="text-sm text-brand-text-secondary">{done}</p>
      ) : (
        <form onSubmit={submit} className="space-y-2">
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Your email"
            aria-label="Email for the back-in-stock alert"
            className="w-full bg-white border border-brand-border rounded-brand-md px-3 py-2.5 text-sm outline-none focus:border-brand-accent"
          />
          <input
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            maxLength={14}
            value={mobile}
            onChange={(e) => setMobile(e.target.value.replace(/[^\d+ ]/g, ''))}
            placeholder="WhatsApp number (optional)"
            aria-label="WhatsApp number for the back-in-stock alert (optional)"
            className="w-full bg-white border border-brand-border rounded-brand-md px-3 py-2.5 text-sm font-mono outline-none focus:border-brand-accent"
          />
          <button
            type="submit"
            disabled={loading}
            className="w-full h-12 rounded-brand-md bg-brand-text-primary text-white text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : <Bell size={16} />}
            Notify me
          </button>
          {error && <p className="text-xs text-brand-error font-bold">{error}</p>}
          <p className="text-[11px] text-brand-text-muted">One message when it's back. No spam.</p>
        </form>
      )}
    </div>
  );
};

export default NotifyMe;
