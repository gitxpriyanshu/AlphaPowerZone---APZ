import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { FiSearch } from 'react-icons/fi';
import axiosInstance from '@config/axiosInstance';
import { cn } from '@utils/cn';

type Settings = {
  enabled: boolean;
  earnPercent: number;
  maxRedeemPercent: number;
  friendPoints: number;
  referrerPoints: number;
  referralMinOrder: number;
  startedAt: string | null;
};
type Overview = {
  settings: Settings;
  returnWindowDays: number;
  days: number;
  pointsGiven: number;
  byKind: Partial<Record<'EARN' | 'REFERRAL_WELCOME' | 'REFERRAL_REWARD' | 'RETURN' | 'ADJUST', number>>;
  pointsUsed: number;
  ordersWithPoints: number;
  outstanding: number;
  friendsJoined: number;
  referralOrders: number;
  referralRevenue: number;
  topReferrers: { name: string; email: string; joined: number }[];
};
type Lookup = {
  name: string;
  email: string;
  balance: number;
  pending: number;
  referrals: number;
  history: { id: string; at: string; points: number; label: string; note: string | null; void: boolean }[];
};

const card = 'bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-4 sm:p-8';
const input = 'w-full bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2.5 text-sm outline-none focus:border-brand-accent';
const label = 'block text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-1.5';
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

const FIELDS: { key: keyof Omit<Settings, 'enabled' | 'startedAt'>; label: string; hint: string; suffix: string }[] = [
  { key: 'earnPercent', label: 'Points back on orders', hint: '0 to 20. 2% = ₹20 on a ₹1,000 order.', suffix: '%' },
  { key: 'maxRedeemPercent', label: 'Points can pay up to', hint: 'Of an order, after other discounts (1 to 50).', suffix: '%' },
  { key: 'friendPoints', label: 'New friend gets', hint: 'Points for joining with an invite link.', suffix: 'pts' },
  { key: 'referrerPoints', label: 'Inviter gets', hint: "When the friend's first order arrives and isn't returned.", suffix: 'pts' },
  { key: 'referralMinOrder', label: "Friend's order at least", hint: 'Without shipping. Stops tiny orders.', suffix: '₹' },
];

/** Owner → Rewards: switch points on, set the numbers, see what they cost and bring in. */
const RewardsPanel: React.FC = () => {
  const qc = useQueryClient();
  const [days, setDays] = useState(30);
  const { data: o } = useQuery<Overview>({
    queryKey: ['rewards-admin', days],
    queryFn: async () => (await axiosInstance.get('/rewards/admin', { params: { days } })).data.data,
  });
  const [form, setForm] = useState<Settings | null>(null);
  useEffect(() => {
    if (o && !form) setForm(o.settings);
  }, [o, form]);
  const [saving, setSaving] = useState(false);

  const [email, setEmail] = useState('');
  const [found, setFound] = useState<Lookup | null>(null);
  const [adj, setAdj] = useState({ points: '', note: '' });
  const [busy, setBusy] = useState(false);

  const save = async (next: Settings) => {
    setSaving(true);
    try {
      const { enabled, earnPercent, maxRedeemPercent, friendPoints, referrerPoints, referralMinOrder } = next;
      const { data } = await axiosInstance.put('/rewards/admin/settings', { enabled, earnPercent, maxRedeemPercent, friendPoints, referrerPoints, referralMinOrder });
      setForm(data.data);
      toast.success(data.data.enabled ? 'Rewards saved: points are on' : 'Rewards saved: points are off');
      qc.invalidateQueries({ queryKey: ['rewards-admin'] });
      qc.invalidateQueries({ queryKey: ['rewards-config'] });
    } catch {
      // error toast shown by the API client
    } finally {
      setSaving(false);
    }
  };

  const lookup = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    try {
      const { data } = await axiosInstance.get('/rewards/admin/customer', { params: { email: email.trim() } });
      setFound(data.data);
    } catch {
      setFound(null);
    } finally {
      setBusy(false);
    }
  };

  const adjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!found) return;
    const points = Number(adj.points);
    if (!Number.isInteger(points) || points === 0) return toast.error('Enter whole points, e.g. 100 or -50');
    setBusy(true);
    try {
      const { data } = await axiosInstance.post('/rewards/admin/adjust', { email: found.email, points, note: adj.note });
      toast.success(`${data.data.name} now has ${data.data.balance} points`);
      setAdj({ points: '', note: '' });
      await lookup();
      qc.invalidateQueries({ queryKey: ['rewards-admin'] });
    } catch {
      // error toast shown by the API client
    } finally {
      setBusy(false);
    }
  };

  if (!o || !form) return <div className={card}><p className="text-sm text-brand-text-muted">Loading…</p></div>;

  const stats = [
    { label: 'Points given', value: o.pointsGiven.toLocaleString('en-IN'), sub: `${(o.byKind.EARN || 0).toLocaleString('en-IN')} on orders · ${((o.byKind.REFERRAL_WELCOME || 0) + (o.byKind.REFERRAL_REWARD || 0)).toLocaleString('en-IN')} invites` },
    { label: 'Points used', value: inr(o.pointsUsed), sub: `on ${o.ordersWithPoints} ${o.ordersWithPoints === 1 ? 'order' : 'orders'}` },
    { label: 'Friends joined', value: o.friendsJoined.toLocaleString('en-IN'), sub: `${o.referralOrders} ${o.referralOrders === 1 ? 'order' : 'orders'} · ${inr(o.referralRevenue)}` },
    { label: 'Unused points (all time)', value: inr(o.outstanding), sub: 'What customers can still spend' },
  ];

  return (
    <div className="space-y-6">
      <div className={card}>
        <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
          <div>
            <h3 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter">Reward points & invites</h3>
            <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">1 point = ₹1 off a later order</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={form.enabled}
            aria-label="Reward points on"
            disabled={saving}
            onClick={() => save({ ...form, enabled: !form.enabled })}
            className={cn('relative shrink-0 w-14 h-8 rounded-full transition-colors disabled:opacity-50', form.enabled ? 'bg-brand-accent' : 'bg-brand-border')}
          >
            <span className={cn('absolute top-1 left-1 w-6 h-6 bg-white rounded-full shadow transition-transform', form.enabled && 'translate-x-6')} />
          </button>
        </div>
        <p className={cn('text-sm mb-6', form.enabled ? 'text-emerald-600 font-bold' : 'text-brand-text-secondary')}>
          {form.enabled
            ? `On since ${new Date(form.startedAt!).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}. Orders earn points ${o.returnWindowDays} days after delivery (after the return window).`
            : 'Off. Customers don\'t see points or invites. Orders placed while it is off never earn points.'}
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            save(form);
          }}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
        >
          {FIELDS.map((f) => (
            <div key={f.key}>
              <label htmlFor={`rw-${f.key}`} className={label}>{f.label}</label>
              <div className="relative">
                <input
                  id={`rw-${f.key}`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={form[f.key]}
                  onChange={(e) => setForm({ ...form, [f.key]: e.target.value === '' ? 0 : Number(e.target.value) })}
                  className={cn(input, 'pr-12')}
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-brand-text-muted">{f.suffix}</span>
              </div>
              <p className="text-[10px] text-brand-text-muted mt-1">{f.hint}</p>
            </div>
          ))}
          <div className="flex items-end">
            <button type="submit" disabled={saving} className="w-full bg-brand-accent text-brand-background py-3 rounded-brand-xl text-[10px] font-black uppercase tracking-[0.2em] disabled:opacity-50">
              {saving ? 'Saving…' : 'Save numbers'}
            </button>
          </div>
        </form>
      </div>

      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <h3 className="text-lg sm:text-xl font-black italic uppercase tracking-tighter">How it's doing</h3>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2 text-[10px] font-black uppercase" aria-label="Period">
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
            <option value={365}>Last 12 months</option>
          </select>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {stats.map((c) => (
            <div key={c.label} className="bg-brand-background/50 border border-brand-border rounded-brand-2xl p-4">
              <p className="text-[9px] font-black uppercase tracking-widest text-brand-text-muted">{c.label}</p>
              <p className="text-xl sm:text-2xl font-black italic tracking-tighter mt-1">{c.value}</p>
              <p className="text-[10px] text-brand-text-muted mt-1">{c.sub}</p>
            </div>
          ))}
        </div>
        {o.topReferrers.length > 0 && (
          <div className="mt-6">
            <p className={label}>Top inviters</p>
            <ul className="divide-y divide-brand-border border border-brand-border rounded-brand-2xl bg-brand-background/50">
              {o.topReferrers.map((r) => (
                <li key={r.email} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-0 truncate">
                    <b>{r.name}</b> <span className="text-brand-text-muted text-xs">{r.email}</span>
                  </span>
                  <span className="shrink-0 text-xs font-black">{r.joined} joined</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className={card}>
        <h3 className="text-lg sm:text-xl font-black italic uppercase tracking-tighter mb-1">A customer's points</h3>
        <p className="text-xs text-brand-text-muted mb-4">Look someone up, and add points as a goodwill gesture (or take off points given by mistake).</p>
        <form onSubmit={lookup} className="flex gap-2 mb-4">
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="customer@email.com" aria-label="Customer email" className={input} />
          <button type="submit" disabled={busy || !email.trim()} aria-label="Look up" className="shrink-0 px-4 rounded-brand-xl bg-brand-text-primary text-white disabled:opacity-50">
            <FiSearch />
          </button>
        </form>
        {found && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <p className="font-bold">{found.name}</p>
              <p className="text-sm">
                <b>{found.balance.toLocaleString('en-IN')}</b> points
                {found.pending > 0 && <span className="text-brand-text-muted"> · {found.pending} on the way</span>}
                {found.referrals > 0 && <span className="text-brand-text-muted"> · invited {found.referrals}</span>}
              </p>
            </div>
            <form onSubmit={adjust} className="grid grid-cols-1 sm:grid-cols-[120px_1fr_auto] gap-2">
              <input type="number" inputMode="numeric" value={adj.points} onChange={(e) => setAdj({ ...adj, points: e.target.value })} placeholder="+100 / -50" aria-label="Points to add or take off" className={input} />
              <input value={adj.note} onChange={(e) => setAdj({ ...adj, note: e.target.value })} placeholder="Reason (customer sees it)" aria-label="Reason" className={input} />
              <button type="submit" disabled={busy || !adj.points || adj.note.trim().length < 3} className="px-5 py-2.5 rounded-brand-xl bg-brand-accent text-brand-background text-[10px] font-black uppercase tracking-widest disabled:opacity-50">
                Update
              </button>
            </form>
            {found.history.length > 0 && (
              <ul className="divide-y divide-brand-border border border-brand-border rounded-brand-2xl bg-brand-background/50">
                {found.history.map((h) => (
                  <li key={h.id} className={cn('flex items-center justify-between gap-3 px-4 py-2.5', h.void && 'opacity-50')}>
                    <span className="min-w-0 text-sm truncate">
                      {h.label}
                      <span className="text-[11px] text-brand-text-muted"> · {new Date(h.at).toLocaleDateString('en-IN')}{h.note ? ` · ${h.note}` : ''}</span>
                    </span>
                    <span className={cn('shrink-0 font-mono font-black text-sm', h.void ? 'line-through' : h.points > 0 && 'text-emerald-600')}>
                      {h.points > 0 ? '+' : '−'}
                      {Math.abs(h.points)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default RewardsPanel;
