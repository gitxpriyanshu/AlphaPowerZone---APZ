import React, { useEffect, useState } from 'react';
import axiosInstance from '../../config/axiosInstance';

type Stats = {
  days: number;
  remindersSent: number;
  customersReminded: number;
  byStage: { first: number; second: number };
  byChannel: { email: number; whatsapp: number };
  cartValueReminded: number;
  ordersRecovered: number;
  revenueRecovered: number;
};

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** Owner overview: abandoned-cart reminders sent and the orders that followed. */
const CartRecoveryCard: React.FC = () => {
  const [days, setDays] = useState(30);
  const [s, setS] = useState<Stats | null>(null);

  useEffect(() => {
    axiosInstance.get('/analytics/cart-recovery', { params: { days }, silent: true }).then((r) => setS(r.data.data)).catch(() => setS(null));
  }, [days]);

  const rate = s && s.customersReminded ? Math.round((s.ordersRecovered / s.customersReminded) * 100) : 0;

  return (
    <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-5 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">Cart reminders</h3>
          <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">Customers who left items in their cart</p>
        </div>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2 text-[10px] font-black uppercase">
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </div>
      {!s ? (
        <p className="text-xs text-brand-text-muted">No data yet.</p>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { label: 'Reminders sent', value: s.remindersSent.toLocaleString('en-IN'), sub: `${s.byChannel.email} email · ${s.byChannel.whatsapp} WhatsApp` },
            { label: 'Carts reminded', value: inr(s.cartValueReminded), sub: `${s.customersReminded} customers` },
            { label: 'Orders recovered', value: s.ordersRecovered.toLocaleString('en-IN'), sub: `${rate}% of customers reminded` },
            { label: 'Revenue recovered', value: inr(s.revenueRecovered), sub: 'COD or paid, not cancelled' },
          ].map((c) => (
            <div key={c.label} className="bg-brand-background/50 border border-brand-border rounded-brand-2xl p-4">
              <p className="text-[9px] font-black uppercase tracking-widest text-brand-text-muted">{c.label}</p>
              <p className="text-xl sm:text-2xl font-black italic tracking-tighter mt-1">{c.value}</p>
              <p className="text-[10px] text-brand-text-muted mt-1">{c.sub}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default CartRecoveryCard;
