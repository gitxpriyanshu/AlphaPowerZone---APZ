import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { Scale, TrendingUp, Calendar, Plus, Zap, Pill, Check, Sparkles } from 'lucide-react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import axiosInstance from '@config/axiosInstance';
import { cn } from '@utils/cn';
import Button from '@components/ui/Button';
import Input from '@components/ui/Input';
import toast from 'react-hot-toast';

interface Insights {
  hasData: boolean;
  logStreak: number;
  suppStreak: number;
  daysLogged: number;
  firstLogAt: string | null;
  lastLogAt: string | null;
  currentWeight?: number | null;
  weightChange: number;
  today: { name: string; dosage: string | null; takenAt: string }[];
  recentSupplements?: string[];
  plan: { id: string; goal: string; createdAt: string; caloriesTarget: number | null; proteinG: number | null; supplements: string[] } | null;
}

const shortDate = (v: string) => new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const ago = (v: string | null) => {
  if (!v) return 'No entries yet';
  const days = Math.floor((Date.now() - new Date(v).getTime()) / 86400_000);
  return days <= 0 ? 'Updated today' : days === 1 ? 'Updated yesterday' : `Updated ${days} days ago`;
};

/** Weight and supplement log with real streaks, and the targets from the customer's AI plan. */
const ProgressTracker: React.FC = () => {
  const queryClient = useQueryClient();
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [period, setPeriod] = useState('30d');
  const [supplement, setSupplement] = useState('');

  const { data: logs = [] } = useQuery<any[]>({
    queryKey: ['tracker-logs', period],
    queryFn: async () => (await axiosInstance.get(`/tracker/logs?period=${period}`)).data.data,
  });

  const { data: insights } = useQuery<Insights>({
    queryKey: ['tracker-insights'],
    queryFn: async () => (await axiosInstance.get('/tracker/insights')).data.data,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['tracker-logs'] });
    queryClient.invalidateQueries({ queryKey: ['tracker-insights'] });
  };

  const logMutation = useMutation({
    mutationFn: async (stats: any) => (await axiosInstance.post('/tracker/log', stats)).data.data,
    onSuccess: () => {
      refresh();
      setLogModalOpen(false);
      toast.success('Saved. Keep the streak going!');
    },
  });

  const suppMutation = useMutation({
    mutationFn: async (name: string) => (await axiosInstance.post('/tracker/supplements/log', { name })).data.data,
    onSuccess: () => {
      refresh();
      setSupplement('');
      toast.success('Logged');
    },
  });

  const currentWeight = insights?.currentWeight ?? logs[logs.length - 1]?.weight ?? null;
  const change = insights?.weightChange ?? 0;
  const takenToday = new Set((insights?.today || []).map((t) => t.name.toLowerCase()));
  const quickPicks = [...new Set([...(insights?.plan?.supplements || []), ...(insights?.recentSupplements || [])])].slice(0, 6);

  const cards = [
    { label: 'Current weight', val: currentWeight ? `${currentWeight} kg` : '–', sub: ago(insights?.lastLogAt ?? null), icon: <Scale size={24} /> },
    {
      label: 'Change',
      val: insights?.daysLogged && insights.daysLogged > 1 ? `${change > 0 ? '+' : ''}${change.toFixed(1)} kg` : '–',
      sub: insights?.firstLogAt ? `Since ${shortDate(insights.firstLogAt)}` : 'Log twice to see it',
      icon: <TrendingUp size={24} />,
    },
    { label: 'Logging streak', val: `${insights?.logStreak || 0}`, sub: (insights?.logStreak || 0) === 1 ? 'day' : 'days in a row', icon: <Zap size={24} /> },
    { label: 'Days logged', val: `${insights?.daysLogged || 0}`, sub: 'in total', icon: <Calendar size={24} /> },
  ];

  return (
    <div className="min-h-screen bg-brand-background pt-28 pb-24 px-4 sm:px-6 md:px-12 lg:px-24">
      <Helmet>
        <title>Progress Tracker | AlphaPowerZone</title>
        <meta name="robots" content="noindex" />
      </Helmet>

      <div className="max-w-7xl mx-auto space-y-10">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
            <h1 className="text-4xl sm:text-5xl md:text-6xl font-black font-display italic uppercase tracking-tighter leading-none">
              Progress <span className="text-brand-accent">Tracker</span>
            </h1>
            <p className="text-brand-text-secondary mt-3">Log your weight and supplements. Small daily entries add up.</p>
          </motion.div>
          <Button size="lg" onClick={() => setLogModalOpen(true)}>
            <Plus className="mr-2" size={20} /> Log Today's Weight
          </Button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-6">
          {cards.map((card, i) => (
            <motion.div
              key={card.label}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
              className="premium-card p-4 sm:p-6 border-t-4 border-brand-accent flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5"
            >
              <div className="w-11 h-11 sm:w-14 sm:h-14 shrink-0 rounded-brand-md bg-brand-surface-alt flex items-center justify-center text-brand-accent">{card.icon}</div>
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-1">{card.label}</p>
                <p className="text-2xl sm:text-3xl font-black font-mono">{card.val}</p>
                <p className="text-[11px] text-brand-text-secondary truncate">{card.sub}</p>
              </div>
            </motion.div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10">
          <div className="lg:col-span-8 premium-card p-5 sm:p-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-xl sm:text-2xl font-black font-display italic uppercase tracking-tighter">Weight</h3>
              <div className="flex bg-brand-surface-alt p-1 rounded-full border border-brand-border" role="tablist" aria-label="Chart period">
                {[['30d', '30 days'], ['90d', '90 days'], ['all', 'All']].map(([p, label]) => (
                  <button
                    key={p}
                    role="tab"
                    aria-selected={period === p}
                    onClick={() => setPeriod(p)}
                    className={cn(
                      'px-4 sm:px-5 py-1.5 rounded-full text-[11px] font-black uppercase tracking-widest transition-all',
                      period === p ? 'bg-brand-text-primary text-white' : 'text-brand-text-muted hover:text-brand-text-primary'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {logs.length >= 2 ? (
              <div className="h-[300px] sm:h-[380px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={logs}>
                    <defs>
                      <linearGradient id="colorWeight" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#C8A96E" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#C8A96E" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E4E4E7" />
                    <XAxis dataKey="loggedAt" tickFormatter={shortDate} tick={{ fontSize: 11, fill: '#71717A' }} axisLine={false} tickLine={false} dy={8} minTickGap={24} />
                    <YAxis domain={['dataMin - 2', 'dataMax + 2']} tick={{ fontSize: 11, fill: '#71717A' }} axisLine={false} tickLine={false} width={36} unit="" />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#09090B', border: 'none', borderRadius: '8px', padding: '10px' }}
                      itemStyle={{ color: '#fff', fontSize: '12px', fontWeight: 700 }}
                      labelStyle={{ color: '#C8A96E', fontSize: '11px', marginBottom: '4px' }}
                      labelFormatter={(v) => new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                      formatter={(v: any) => [`${v} kg`, 'Weight']}
                    />
                    <Area type="monotone" dataKey="weight" stroke="#C8A96E" strokeWidth={3} fillOpacity={1} fill="url(#colorWeight)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-[240px] flex flex-col items-center justify-center text-center gap-3 bg-brand-surface-alt rounded-brand-xl px-6">
                <Scale size={36} className="text-brand-text-muted opacity-40" />
                <p className="font-bold">{logs.length === 1 ? 'One entry so far.' : 'No entries in this period.'}</p>
                <p className="text-sm text-brand-text-secondary">Log your weight on two or more days to see your chart.</p>
              </div>
            )}
          </div>

          <div className="lg:col-span-4 space-y-6">
            <div className="premium-card p-6 sm:p-8 space-y-4">
              <h3 className="text-lg font-black font-display italic uppercase tracking-tighter flex items-center gap-3">
                <Sparkles className="text-brand-accent" /> Your Plan
              </h3>
              {insights?.plan ? (
                <>
                  <p className="text-sm text-brand-text-secondary">
                    Goal: <b className="text-brand-text-primary capitalize">{insights.plan.goal.replace(/_/g, ' ')}</b> · made {shortDate(insights.plan.createdAt)}
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-brand-surface-alt rounded-brand-md p-3">
                      <p className="text-[10px] font-black uppercase text-brand-text-muted">Calories / day</p>
                      <p className="text-xl font-black font-mono">{insights.plan.caloriesTarget ? Math.round(insights.plan.caloriesTarget).toLocaleString('en-IN') : '–'}</p>
                    </div>
                    <div className="bg-brand-surface-alt rounded-brand-md p-3">
                      <p className="text-[10px] font-black uppercase text-brand-text-muted">Protein / day</p>
                      <p className="text-xl font-black font-mono">{insights.plan.proteinG ? `${Math.round(insights.plan.proteinG)} g` : '–'}</p>
                    </div>
                  </div>
                  <Link to="/profile?tab=fitness">
                    <Button fullWidth size="sm" variant="outline">See my full plan</Button>
                  </Link>
                </>
              ) : (
                <>
                  <p className="text-sm text-brand-text-secondary">Get a free AI workout and diet plan made for your body and goal.</p>
                  <Link to="/fitness">
                    <Button fullWidth size="sm">Get my free plan</Button>
                  </Link>
                </>
              )}
            </div>

            <div className="premium-card p-6 sm:p-8 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-black font-display italic uppercase tracking-tighter flex items-center gap-3">
                  <Pill className="text-brand-accent" /> Supplements Today
                </h3>
                <span className="text-[11px] font-black text-brand-text-muted">{insights?.suppStreak || 0}-day streak</span>
              </div>
              {quickPicks.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {quickPicks.map((name) => {
                    const done = takenToday.has(name.toLowerCase());
                    return (
                      <button
                        key={name}
                        disabled={done || suppMutation.isPending}
                        onClick={() => suppMutation.mutate(name)}
                        className={cn(
                          'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border transition-all',
                          done ? 'bg-emerald-50 border-emerald-300 text-emerald-700' : 'border-brand-border hover:border-brand-accent'
                        )}
                      >
                        {done ? <Check size={13} /> : <Plus size={13} />} {name}
                      </button>
                    );
                  })}
                </div>
              )}
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (supplement.trim()) suppMutation.mutate(supplement.trim());
                }}
              >
                <input
                  value={supplement}
                  onChange={(e) => setSupplement(e.target.value)}
                  maxLength={80}
                  placeholder="e.g. Creatine 5 g"
                  aria-label="Supplement taken"
                  className="flex-1 min-w-0 border border-brand-border rounded-brand-md px-3 py-2 text-sm outline-none focus:border-brand-accent"
                />
                <Button type="submit" size="sm" isLoading={suppMutation.isPending}>Log</Button>
              </form>
              {(insights?.today || []).length > 0 && (
                <ul className="text-sm text-brand-text-secondary space-y-1">
                  {insights!.today.map((t, i) => (
                    <li key={i} className="flex justify-between">
                      <span>{t.name}</span>
                      <span className="text-brand-text-muted">{new Date(t.takenAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </div>

      <AnimatePresence>
        {logModalOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setLogModalOpen(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[2000]"
            />
            <div className="fixed inset-0 z-[2001] flex items-center justify-center p-4 pointer-events-none">
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Log today's weight"
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="pointer-events-auto w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white rounded-brand-2xl p-6 sm:p-10 shadow-2xl"
            >
              <h3 className="text-2xl sm:text-3xl font-black font-display italic uppercase tracking-tighter mb-6">Log Today</h3>
              <form
                className="space-y-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  logMutation.mutate({
                    weight: Number(f.get('weight')),
                    bodyFat: f.get('bodyFat') ? Number(f.get('bodyFat')) : null,
                    notes: String(f.get('notes') || '') || null,
                  });
                }}
              >
                <Input name="weight" label="Weight (kg)" type="number" step="0.1" min="20" max="400" inputMode="decimal" required placeholder="e.g. 75.5" defaultValue={currentWeight ?? undefined} />
                <Input name="bodyFat" label="Body fat % (optional)" type="number" step="0.1" min="2" max="70" inputMode="decimal" placeholder="e.g. 15.2" />
                <label className="block space-y-2">
                  <span className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted">Notes (optional)</span>
                  <textarea
                    name="notes"
                    maxLength={500}
                    className="w-full bg-brand-surface-alt border-2 border-brand-border rounded-brand-md p-4 text-sm focus:border-brand-accent outline-none h-24 resize-none"
                    placeholder="Energy, sleep, a new personal best..."
                  />
                </label>
                <div className="flex gap-3 pt-2">
                  <Button type="button" variant="outline" fullWidth onClick={() => setLogModalOpen(false)}>Cancel</Button>
                  <Button fullWidth type="submit" isLoading={logMutation.isPending}>Save</Button>
                </div>
              </form>
            </motion.div>
            </div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};

export default ProgressTracker;
