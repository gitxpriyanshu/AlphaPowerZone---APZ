import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Gift } from 'lucide-react';
import axiosInstance from '@config/axiosInstance';

type Card = {
  id: string;
  last4: string | null;
  amount: number;
  balance: number;
  status: 'active' | 'expired' | 'cancelled';
  recipientName: string;
  recipientEmail: string;
  senderName: string;
  message: string | null;
  createdAt: string;
  expiresAt: string | null;
};

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const date = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const badge: Record<Card['status'], string> = {
  active: 'bg-emerald-50 text-emerald-700',
  expired: 'bg-brand-surface-alt text-brand-text-muted',
  cancelled: 'bg-red-50 text-red-700',
};

const Row: React.FC<{ c: Card; who: string }> = ({ c, who }) => (
  <li className="flex items-center justify-between gap-3 px-4 py-3">
    <div className="min-w-0">
      <p className="text-sm font-bold truncate">
        {inr(c.amount)} {who}
      </p>
      <p className="text-[11px] text-brand-text-muted truncate">
        Ending {c.last4} · {date(c.createdAt)}
        {c.status === 'active' && c.expiresAt ? ` · use by ${date(c.expiresAt)}` : ''}
      </p>
    </div>
    <div className="text-right shrink-0">
      {c.status === 'active' ? (
        <p className="font-mono font-black">{inr(c.balance)}</p>
      ) : (
        <span className={`text-[10px] font-black uppercase tracking-widest rounded-full px-2 py-0.5 ${badge[c.status]}`}>{c.status}</span>
      )}
      {c.status === 'active' && <p className="text-[10px] text-brand-text-muted">left</p>}
    </div>
  </li>
);

/** Profile → Gift cards: cards sent to me (with what's left) and cards I bought. */
const GiftCards: React.FC = () => {
  const { data, isLoading } = useQuery<{ bought: Card[]; received: Card[] }>({
    queryKey: ['my-gift-cards'],
    queryFn: async () => (await axiosInstance.get('/gift-cards/mine')).data.data,
  });
  if (isLoading || !data) return <p className="text-sm text-brand-text-muted">Loading…</p>;
  const usable = data.received.filter((c) => c.status === 'active').reduce((s, c) => s + c.balance, 0);

  return (
    <div className="space-y-6">
      <h3 className="text-3xl sm:text-4xl font-black font-display italic uppercase tracking-tighter">Gift cards</h3>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="p-6 rounded-brand-xl bg-brand-text-primary text-white">
          <p className="text-[10px] font-black uppercase tracking-widest text-white/60">On your gift cards</p>
          <p className="text-4xl font-black font-display italic tracking-tighter mt-1">{inr(usable)}</p>
          <p className="text-xs text-white/70 mt-1">Enter the code from your email at checkout</p>
        </div>
        <Link to="/gift-cards" className="p-6 rounded-brand-xl border-2 border-brand-accent/40 bg-brand-accent/5 flex items-center gap-4 hover:border-brand-accent">
          <Gift className="text-brand-accent shrink-0" size={28} aria-hidden />
          <span>
            <span className="block font-black uppercase tracking-wide text-sm">Send a gift card</span>
            <span className="block text-xs text-brand-text-secondary mt-1">By email, in seconds</span>
          </span>
        </Link>
      </div>

      <div>
        <p className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-3">Sent to you</p>
        {data.received.length === 0 ? (
          <p className="text-sm text-brand-text-muted">No gift cards yet.</p>
        ) : (
          <ul className="divide-y divide-brand-border border border-brand-border rounded-brand-xl bg-white">
            {data.received.map((c) => (
              <Row key={c.id} c={c} who={`from ${c.senderName}`} />
            ))}
          </ul>
        )}
      </div>

      {data.bought.length > 0 && (
        <div>
          <p className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-3">You sent</p>
          <ul className="divide-y divide-brand-border border border-brand-border rounded-brand-xl bg-white">
            {data.bought.map((c) => (
              <Row key={c.id} c={c} who={`to ${c.recipientName}`} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default GiftCards;
