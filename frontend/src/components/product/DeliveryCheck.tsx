import React, { useState } from 'react';
import { MapPin, Loader2 } from 'lucide-react';
import { checkDelivery, rememberedPincode, rememberPincode, type DeliveryCheck as Result } from '@utils/delivery';

/** "Check delivery" box on the product page: PIN -> estimated date + COD availability. */
const DeliveryCheck: React.FC<{ weightGrams?: number | null }> = ({ weightGrams }) => {
  const [pin, setPin] = useState(rememberedPincode());
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');

  const check = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!/^\d{6}$/.test(pin)) {
      setError('Enter a 6-digit PIN code');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const r = await checkDelivery(pin, { cod: true, weightGrams: weightGrams || undefined });
      setResult(r);
      rememberPincode(pin);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Could not check right now');
    } finally {
      setLoading(false);
    }
  };

  // Hide the widget entirely when courier checks aren't set up.
  if (result && !result.configured) return null;

  return (
    <div className="border border-brand-border rounded-brand-xl p-4 space-y-3">
      <p className="text-xs font-bold uppercase tracking-widest text-brand-text-muted flex items-center gap-2">
        <MapPin size={14} /> Check delivery
      </p>
      <form onSubmit={check} className="flex gap-2">
        <input
          inputMode="numeric"
          maxLength={6}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          placeholder="Enter PIN code"
          aria-label="Delivery PIN code"
          className="flex-1 min-w-0 bg-white border border-brand-border rounded-brand-md px-3 py-2.5 text-sm font-mono outline-none focus:border-brand-accent"
        />
        <button type="submit" disabled={loading} className="px-4 rounded-brand-md bg-brand-text-primary text-white text-xs font-black uppercase tracking-widest disabled:opacity-60">
          {loading ? <Loader2 size={16} className="animate-spin" /> : 'Check'}
        </button>
      </form>
      {error && <p className="text-xs text-brand-error font-bold">{error}</p>}
      {result?.configured && !result.error && (
        result.serviceable ? (
          <div className="text-sm space-y-1">
            <p className="font-bold">
              {result.etd ? `Delivery by ${result.etd}` : result.etaDays ? `Delivery in about ${result.etaDays} days` : 'Delivery available'}
            </p>
            <p className={result.codAvailable ? 'text-emerald-600 text-xs font-bold' : 'text-brand-text-muted text-xs font-bold'}>
              {result.codAvailable ? 'Cash on Delivery available' : 'Prepaid only (no Cash on Delivery for this PIN)'}
            </p>
          </div>
        ) : (
          <p className="text-sm font-bold text-brand-error">Sorry, we don't deliver to {result.pincode} yet.</p>
        )
      )}
      {result?.error && <p className="text-xs text-brand-text-muted">Couldn't check right now. You can still place the order.</p>}
    </div>
  );
};

export default DeliveryCheck;
