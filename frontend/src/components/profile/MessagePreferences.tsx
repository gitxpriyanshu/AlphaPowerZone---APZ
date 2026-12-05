import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';

type Prefs = { emailCartReminders: boolean; emailReorderReminders: boolean; whatsappOffers: boolean; hasMobile: boolean };

const Toggle: React.FC<{ checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }> = ({ checked, disabled, onChange, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`relative shrink-0 w-12 h-7 rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-brand-accent' : 'bg-brand-border'}`}
  >
    <span className={`absolute top-1 left-1 w-5 h-5 bg-white rounded-full shadow transition-transform ${checked ? 'translate-x-5' : ''}`} />
  </button>
);

/** Profile → Messages: what we may send besides order updates. */
const MessagePreferences: React.FC = () => {
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    axiosInstance.get('/cart/preferences').then((r) => setPrefs(r.data.data)).catch(() => undefined);
  }, []);

  const update = async (patch: Partial<Prefs>) => {
    setBusy(true);
    try {
      const { data } = await axiosInstance.patch('/cart/preferences', patch);
      setPrefs(data.data);
      toast.success('Saved');
    } catch {
      // error toast shown by the API client
    } finally {
      setBusy(false);
    }
  };

  if (!prefs) return <p className="text-sm text-brand-text-muted">Loading…</p>;

  return (
    <div className="space-y-6">
      <h3 className="text-3xl sm:text-4xl font-black font-display italic uppercase tracking-tighter">Messages</h3>
      <p className="text-xs text-brand-text-muted">Order updates (confirmation, shipping, delivery) are always sent. These are the extra messages:</p>
      <div className="flex items-start gap-4 p-5 border border-brand-border rounded-brand-xl bg-white">
        <div className="flex-1">
          <p className="text-sm font-bold">Cart reminder emails</p>
          <p className="text-xs text-brand-text-muted mt-1">If you leave items in your cart, we email you once after about an hour and once the next day. Never more than two.</p>
        </div>
        <Toggle label="Cart reminder emails" checked={prefs.emailCartReminders} disabled={busy} onChange={(v) => update({ emailCartReminders: v })} />
      </div>
      <div className="flex items-start gap-4 p-5 border border-brand-border rounded-brand-xl bg-white">
        <div className="flex-1">
          <p className="text-sm font-bold">"Running low?" reminder emails</p>
          <p className="text-xs text-brand-text-muted mt-1">A few days before your supplements are likely to run out, we email you a one-tap reorder link. At most one a week.</p>
        </div>
        <Toggle label="Running low reminder emails" checked={prefs.emailReorderReminders} disabled={busy} onChange={(v) => update({ emailReorderReminders: v })} />
      </div>
      <div className="flex items-start gap-4 p-5 border border-brand-border rounded-brand-xl bg-white">
        <div className="flex-1">
          <p className="text-sm font-bold">WhatsApp offers & reminders</p>
          <p className="text-xs text-brand-text-muted mt-1">
            Occasional offers, cart and restock reminders on WhatsApp. Reply STOP anytime.
            {!prefs.hasMobile && (
              <>
                {' '}Needs a verified mobile number: <Link to="/login" className="underline">log in with your mobile</Link> once to add it.
              </>
            )}
          </p>
        </div>
        <Toggle label="WhatsApp offers" checked={prefs.whatsappOffers} disabled={busy || (!prefs.hasMobile && !prefs.whatsappOffers)} onChange={(v) => update({ whatsappOffers: v })} />
      </div>
    </div>
  );
};

export default MessagePreferences;
