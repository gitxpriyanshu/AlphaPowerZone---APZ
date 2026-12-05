import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Copy, Gift, Share2, Users, Clock } from 'lucide-react';
import axiosInstance from '@config/axiosInstance';
import type { RewardsConfig } from '@hooks/useRewards';

type Row = { id: string; at: string; points: number; label: string; note: string | null; orderId: string | null; void: boolean };
type MyRewards = RewardsConfig & {
  balance: number;
  pending: number;
  referralCode: string;
  referralLink: string;
  canApplyCode: boolean;
  referrals: { name: string; joinedAt: string; rewarded: boolean }[];
  history: Row[];
};

const date = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** Profile → Rewards: points balance, invite link, friends and history. */
const Rewards: React.FC = () => {
  const qc = useQueryClient();
  const { data: r, isLoading } = useQuery<MyRewards>({
    queryKey: ['my-rewards'],
    queryFn: async () => (await axiosInstance.get('/rewards/me')).data.data,
  });
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  if (isLoading || !r) return <p className="text-sm text-brand-text-muted">Loading…</p>;

  if (!r.enabled && r.balance <= 0) {
    return (
      <div className="space-y-4">
        <h3 className="text-3xl sm:text-4xl font-black font-display italic uppercase tracking-tighter">Rewards</h3>
        <p className="text-sm text-brand-text-muted">Reward points are coming soon.</p>
      </div>
    );
  }

  const message = `I shop for supplements and gym wear at AlphaPowerZone. Join with my link and get ₹${r.friendPoints} off your first order: ${r.referralLink}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(r.referralLink);
      toast.success('Invite link copied');
    } catch {
      toast.error('Could not copy. Press and hold the link to copy it.');
    }
  };
  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'AlphaPowerZone', text: message });
      } catch {
        /* closed the share sheet */
      }
    } else {
      window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
    }
  };
  const apply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    try {
      const { data } = await axiosInstance.post('/rewards/referral', { code: code.trim() });
      toast.success(`₹${data.data.points} in points added, from ${data.data.friendName}'s invite!`);
      setCode('');
      qc.invalidateQueries({ queryKey: ['my-rewards'] });
    } catch {
      // error toast shown by the API client
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <h3 className="text-3xl sm:text-4xl font-black font-display italic uppercase tracking-tighter">Rewards</h3>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="p-6 rounded-brand-xl bg-brand-text-primary text-white">
          <p className="text-[10px] font-black uppercase tracking-widest text-white/60">Your points</p>
          <p className="text-4xl font-black font-display italic tracking-tighter mt-1">{r.balance.toLocaleString('en-IN')}</p>
          <p className="text-xs text-white/70 mt-1">= ₹{Math.max(0, r.balance).toLocaleString('en-IN')} off your next orders</p>
        </div>
        <div className="p-6 rounded-brand-xl border border-brand-border bg-white">
          <p className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted flex items-center gap-1.5">
            <Clock size={12} aria-hidden /> On the way
          </p>
          <p className="text-4xl font-black font-display italic tracking-tighter mt-1">{r.pending.toLocaleString('en-IN')}</p>
          <p className="text-xs text-brand-text-muted mt-1">From your orders, added {r.returnWindowDays} days after delivery</p>
        </div>
      </div>

      {r.enabled && (
        <div className="p-5 rounded-brand-xl border border-brand-border bg-white text-sm space-y-2">
          <p className="font-bold">How it works</p>
          <ul className="text-xs text-brand-text-secondary space-y-1.5 list-disc pl-4">
            {r.earnPercent > 0 && <li>Earn {r.earnPercent}% back in points on every order (1 point = ₹1).</li>}
            <li>Use points at checkout for up to {r.maxRedeemPercent}% of an order.</li>
            {r.referrerPoints > 0 && (
              <li>
                Invite friends: they get ₹{r.friendPoints}, you get ₹{r.referrerPoints} when their first order
                {r.referralMinOrder > 0 ? ` of ₹${r.referralMinOrder.toLocaleString('en-IN')} or more` : ''} arrives.
              </li>
            )}
          </ul>
        </div>
      )}

      {r.enabled && (r.referrerPoints > 0 || r.friendPoints > 0) && (
        <div className="p-5 sm:p-6 rounded-brand-xl border-2 border-brand-accent/40 bg-brand-accent/5 space-y-4">
          <div className="flex items-start gap-3">
            <Gift className="text-brand-accent shrink-0 mt-0.5" size={22} aria-hidden />
            <div>
              <p className="font-black uppercase tracking-wide text-sm">Invite friends, get ₹{r.referrerPoints} each</p>
              <p className="text-xs text-brand-text-secondary mt-1">Your friend gets ₹{r.friendPoints} in points to start.</p>
            </div>
          </div>
          <div className="flex items-center gap-2 bg-white border border-brand-border rounded-brand-md p-2 pl-3">
            <span className="flex-1 min-w-0 truncate font-mono text-xs" title={r.referralLink}>
              {r.referralLink.replace(/^https?:\/\//, '')}
            </span>
            <button onClick={copy} aria-label="Copy invite link" className="shrink-0 p-2 rounded-brand-md hover:bg-brand-surface-alt">
              <Copy size={16} aria-hidden />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={share}
              className="inline-flex items-center gap-2 rounded-full bg-[#25D366] text-white px-5 py-2.5 text-xs font-black uppercase tracking-widest"
            >
              <Share2 size={14} aria-hidden /> Share invite
            </button>
            <span className="text-xs text-brand-text-muted">
              Code <b className="font-mono text-brand-text-primary">{r.referralCode}</b>
            </span>
          </div>
          {r.referrals.length > 0 && (
            <div className="pt-3 border-t border-brand-accent/20">
              <p className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted flex items-center gap-1.5 mb-2">
                <Users size={12} aria-hidden /> Friends who joined ({r.referrals.length})
              </p>
              <ul className="flex flex-wrap gap-2">
                {r.referrals.map((f, i) => (
                  <li key={i} className={`text-xs rounded-full px-3 py-1 ${f.rewarded ? 'bg-emerald-50 text-emerald-700' : 'bg-white border border-brand-border text-brand-text-secondary'}`}>
                    {f.name} {f.rewarded ? `· +₹${r.referrerPoints}` : '· waiting for first order'}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {r.canApplyCode && (
        <form onSubmit={apply} className="p-5 rounded-brand-xl border border-brand-border bg-white space-y-3">
          <p className="text-sm font-bold">Got an invite code from a friend?</p>
          <div className="flex gap-2">
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Invite code"
              aria-label="Invite code"
              className="flex-1 min-w-0 bg-white border border-brand-border rounded-brand-md px-3 py-2 text-sm font-mono uppercase outline-none focus:border-brand-accent"
            />
            <button type="submit" disabled={busy || !code.trim()} className="px-4 rounded-brand-md bg-brand-text-primary text-white text-xs font-black uppercase tracking-widest disabled:opacity-50">
              {busy ? '…' : 'Add'}
            </button>
          </div>
        </form>
      )}

      <div>
        <p className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-3">History</p>
        {r.history.length === 0 ? (
          <p className="text-sm text-brand-text-muted">
            No points yet. <Link to="/shop" className="text-brand-accent font-bold hover:underline">Start shopping</Link>
          </p>
        ) : (
          <ul className="divide-y divide-brand-border border border-brand-border rounded-brand-xl bg-white">
            {r.history.map((h) => (
              <li key={h.id} className={`flex items-center justify-between gap-3 px-4 py-3 ${h.void ? 'opacity-50' : ''}`}>
                <div className="min-w-0">
                  <p className="text-sm font-bold truncate">{h.label}</p>
                  <p className="text-[11px] text-brand-text-muted truncate">
                    {date(h.at)}
                    {h.note ? ` · ${h.note}` : ''}
                    {h.void ? ' · cancelled' : ''}
                  </p>
                </div>
                <span className={`shrink-0 font-mono font-black ${h.void ? 'line-through' : h.points > 0 ? 'text-emerald-600' : 'text-brand-text-primary'}`}>
                  {h.points > 0 ? '+' : '−'}
                  {Math.abs(h.points).toLocaleString('en-IN')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

export default Rewards;
