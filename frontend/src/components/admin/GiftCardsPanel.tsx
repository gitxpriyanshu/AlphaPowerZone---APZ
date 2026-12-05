import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { FiSearch, FiCopy } from 'react-icons/fi';
import axiosInstance from '@config/axiosInstance';
import { useDebounce } from '@hooks/useDebounce';
import { cn } from '@utils/cn';

type Card = {
  id: string;
  last4: string | null;
  amount: number;
  balance: number;
  status: 'active' | 'expired' | 'cancelled' | 'unpaid';
  recipientName: string;
  recipientEmail: string;
  senderName: string;
  createdAt: string;
  expiresAt: string | null;
  buyer: { name: string; email: string } | null;
  issued: boolean;
  note: string | null;
  orders: number;
  sentAt: string | null;
};
type Data = {
  total: number;
  page: number;
  cards: Card[];
  stats: { soldCount: number; soldValue: number; issuedCount: number; issuedValue: number; used: number; outstanding: number };
};
type Issued = Card & { code: string; emailed: boolean };

const card = 'bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8';
const input = 'w-full bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2.5 text-sm outline-none focus:border-brand-accent';
const label = 'block text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-1.5';
const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const date = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const badge: Record<Card['status'], string> = {
  active: 'bg-emerald-500/10 text-emerald-600',
  expired: 'bg-brand-border/60 text-brand-text-muted',
  cancelled: 'bg-brand-error/10 text-brand-error',
  unpaid: 'bg-amber-500/10 text-amber-600',
};
const empty = { amount: '', recipientName: '', recipientEmail: '', message: '', note: '' };

/** Owner → Gift cards: what was sold, what is still unspent, give one away, re-send or cancel. */
const GiftCardsPanel: React.FC = () => {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const search = useDebounce(q.trim(), 350);
  const { data } = useQuery<Data>({
    queryKey: ['gift-cards-admin', search, status, page],
    queryFn: async () => (await axiosInstance.get('/gift-cards/admin', { params: { q: search || undefined, status: status || undefined, page } })).data.data,
    placeholderData: (prev) => prev,
  });

  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Issued | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['gift-cards-admin'] });

  const issue = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { data: r } = await axiosInstance.post('/gift-cards/admin/issue', { ...form, amount: Number(form.amount), message: form.message || null });
      setShown(r.data);
      setForm(empty);
      toast.success(r.data.emailed ? `Gift card emailed to ${r.data.recipientEmail}` : 'Gift card created, but the email could not be sent. Share the code yourself.');
      refresh();
    } catch {
      // error toast shown by the API client
    } finally {
      setBusy(false);
    }
  };

  const resend = async (c: Card) => {
    if (!window.confirm(`Send ${c.recipientEmail} a new code for this card? The old code (ending ${c.last4}) will stop working.`)) return;
    try {
      const { data: r } = await axiosInstance.post(`/gift-cards/admin/${c.id}/resend`);
      setShown(r.data);
      toast.success(r.data.emailed ? 'New code emailed' : 'New code made, but the email could not be sent');
      refresh();
    } catch {
      // error toast shown by the API client
    }
  };

  const cancel = async (c: Card) => {
    const note = window.prompt(`Cancel the ${inr(c.amount)} card for ${c.recipientName}? Its ${inr(c.balance)} balance can no longer be used.\n\nReason (only staff see it):`);
    if (!note?.trim()) return;
    try {
      await axiosInstance.post(`/gift-cards/admin/${c.id}/void`, { note: note.trim() });
      toast.success('Gift card cancelled');
      refresh();
    } catch {
      // error toast shown by the API client
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Code copied');
    } catch {
      toast.error('Could not copy');
    }
  };

  const s = data?.stats;
  const stats = s
    ? [
        { label: 'Sold', value: inr(s.soldValue), sub: `${s.soldCount} ${s.soldCount === 1 ? 'card' : 'cards'}` },
        { label: 'Given by you', value: inr(s.issuedValue), sub: `${s.issuedCount} ${s.issuedCount === 1 ? 'card' : 'cards'}` },
        { label: 'Spent on orders', value: inr(s.used), sub: 'Orders paid with cards' },
        { label: 'Still unspent', value: inr(s.outstanding), sub: 'On active cards' },
      ]
    : [];
  const pages = data ? Math.max(1, Math.ceil(data.total / 25)) : 1;

  return (
    <div className="space-y-6">
      <div className={card}>
        <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">Gift cards</h3>
        <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1 mb-6">
          Customers buy them at /gift-cards. Selling a card has no GST; GST is on the products when it is used.
        </p>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {stats.map((x) => (
            <div key={x.label} className="p-4 rounded-brand-2xl bg-brand-background border border-brand-border min-w-0">
              <p className="text-[9px] font-black uppercase tracking-widest text-brand-text-muted">{x.label}</p>
              <p className="text-xl sm:text-2xl font-black font-mono mt-1 truncate">{x.value}</p>
              <p className="text-[10px] text-brand-text-muted mt-0.5">{x.sub}</p>
            </div>
          ))}
        </div>
      </div>

      {shown && (
        <div className="p-4 sm:p-6 rounded-brand-3xl border-2 border-brand-accent/50 bg-brand-accent/5 space-y-2" role="status">
          <p className="text-sm font-black">
            Code for {shown.recipientName} ({inr(shown.amount)}){shown.emailed ? ', also emailed to them' : ''}. It is shown only now.
          </p>
          <div className="flex items-center gap-2 bg-brand-background border border-brand-border rounded-brand-xl p-2 pl-3">
            <span className="flex-1 min-w-0 font-mono text-sm break-all">{shown.code}</span>
            <button onClick={() => copy(shown.code)} aria-label="Copy gift card code" className="shrink-0 p-2 rounded-brand-xl hover:bg-brand-surface-alt">
              <FiCopy size={16} aria-hidden />
            </button>
          </div>
          <button onClick={() => setShown(null)} className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted underline">
            Hide
          </button>
        </div>
      )}

      <form onSubmit={issue} className={card}>
        <h4 className="text-sm font-black uppercase tracking-widest mb-1">Give a gift card</h4>
        <p className="text-xs text-brand-text-muted mb-5">Free from the store, e.g. to say sorry for a late order. It is emailed to the customer.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label htmlFor="gc-amount" className={label}>Amount (₹)</label>
            <input id="gc-amount" required inputMode="numeric" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/\D/g, '').slice(0, 5) })} className={input} />
          </div>
          <div>
            <label htmlFor="gc-name" className={label}>Customer name</label>
            <input id="gc-name" required minLength={2} value={form.recipientName} onChange={(e) => setForm({ ...form, recipientName: e.target.value })} className={input} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="gc-email" className={label}>Customer email</label>
            <input id="gc-email" required type="email" value={form.recipientEmail} onChange={(e) => setForm({ ...form, recipientEmail: e.target.value })} className={input} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="gc-msg" className={label}>Message to them (optional)</label>
            <input id="gc-msg" maxLength={200} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} placeholder="Sorry for the delay. This one's on us." className={input} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="gc-note" className={label}>Reason (only staff see it)</label>
            <input id="gc-note" required minLength={3} maxLength={200} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Order #1A2B3C4D arrived late" className={input} />
          </div>
        </div>
        <button type="submit" disabled={busy} className="mt-5 px-6 py-3 rounded-brand-xl bg-brand-text-primary text-white text-[10px] font-black uppercase tracking-widest disabled:opacity-50">
          {busy ? 'Sending…' : 'Create and email'}
        </button>
      </form>

      <div className={card}>
        <div className="flex flex-col sm:flex-row gap-3 mb-5">
          <div className="relative flex-1">
            <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-text-muted" size={16} aria-hidden />
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="Search email, name or last 4 of the code"
              aria-label="Search gift cards"
              className={cn(input, 'pl-9')}
            />
          </div>
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by status"
            className={cn(input, 'sm:w-44')}
          >
            <option value="">All cards</option>
            <option value="ACTIVE">Active</option>
            <option value="VOID">Cancelled</option>
            <option value="PENDING">Unpaid checkouts</option>
          </select>
        </div>

        {!data ? (
          <p className="text-sm text-brand-text-muted">Loading…</p>
        ) : data.cards.length === 0 ? (
          <p className="text-sm text-brand-text-muted">No gift cards yet.</p>
        ) : (
          <ul className="divide-y divide-brand-border/60">
            {data.cards.map((c) => (
              <li key={c.id} className="py-4 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-black flex flex-wrap items-center gap-2">
                    {inr(c.amount)} to {c.recipientName}
                    <span className={cn('text-[9px] font-black uppercase tracking-widest rounded-full px-2 py-0.5', badge[c.status])}>{c.status}</span>
                    {c.issued && <span className="text-[9px] font-black uppercase tracking-widest rounded-full px-2 py-0.5 bg-brand-accent/15 text-brand-accent">Given</span>}
                  </p>
                  <p className="text-[11px] text-brand-text-muted break-all">
                    {c.recipientEmail} · {c.last4 ? `ending ${c.last4}` : 'not paid'} · {date(c.createdAt)}
                    {c.buyer ? ` · bought by ${c.buyer.email}` : ''}
                    {c.orders ? ` · ${c.orders} ${c.orders === 1 ? 'order' : 'orders'}` : ''}
                    {c.last4 && !c.sentAt ? ' · email not sent' : ''}
                  </p>
                  {c.note && <p className="text-[11px] text-brand-text-secondary mt-0.5">{c.note}</p>}
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  {c.status === 'active' && (
                    <span className="text-right">
                      <span className="block font-mono font-black">{inr(c.balance)}</span>
                      <span className="block text-[9px] text-brand-text-muted uppercase tracking-widest">left</span>
                    </span>
                  )}
                  {c.status === 'active' && (
                    <>
                      {c.balance > 0 && (
                      <button onClick={() => resend(c)} className="px-3 py-2 rounded-brand-xl border border-brand-border text-[10px] font-black uppercase tracking-widest hover:border-brand-accent">
                        Re-send
                      </button>
                      )}
                      <button onClick={() => cancel(c)} className="px-3 py-2 rounded-brand-xl border border-brand-error/40 text-brand-error text-[10px] font-black uppercase tracking-widest hover:bg-brand-error/5">
                        Cancel
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {pages > 1 && (
          <div className="flex items-center justify-between mt-5 text-xs">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="font-black uppercase tracking-widest disabled:opacity-30">
              ← Newer
            </button>
            <span className="text-brand-text-muted">
              Page {page} of {pages}
            </span>
            <button disabled={page >= pages} onClick={() => setPage(page + 1)} className="font-black uppercase tracking-widest disabled:opacity-30">
              Older →
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default GiftCardsPanel;
