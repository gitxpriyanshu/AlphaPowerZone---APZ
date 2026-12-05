import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Trash2 } from 'lucide-react';
import { fitnessService, type SavedPlanSummary } from '@services/fitnessService';

/** Profile → Fitness: the AI plans this customer generated (saved automatically). */
const SavedPlans: React.FC = () => {
  const [plans, setPlans] = useState<SavedPlanSummary[] | null>(null);

  const load = () => fitnessService.listPlans().then(setPlans).catch(() => setPlans([]));
  useEffect(() => {
    load();
  }, []);

  const remove = async (p: SavedPlanSummary) => {
    if (!window.confirm('Delete this plan? This cannot be undone.')) return;
    try {
      await fitnessService.deletePlan(p.id);
      toast.success('Plan deleted');
      load();
    } catch {
      // error toast shown by the API client
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h3 className="text-3xl sm:text-4xl font-black font-display italic uppercase tracking-tighter">My Fitness Plans</h3>
        <Link to="/fitness" className="bg-brand-text-primary text-white px-5 py-3 rounded-brand-xl text-[10px] font-black uppercase tracking-widest">
          New plan
        </Link>
      </div>
      {plans === null ? (
        <p className="text-sm text-brand-text-muted">Loading…</p>
      ) : plans.length === 0 ? (
        <div className="p-8 border border-dashed border-brand-border rounded-brand-xl text-center space-y-2">
          <p className="text-sm font-bold">No plans yet</p>
          <p className="text-xs text-brand-text-muted">Create a free AI workout and diet plan. It is saved here automatically.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {plans.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-4 p-4 border border-brand-border rounded-brand-xl bg-white">
              <div className="flex-1 min-w-[180px]">
                <p className="text-sm font-black uppercase">{p.goal.replace(/_/g, ' ')}</p>
                <p className="text-[11px] text-brand-text-muted">
                  {new Date(p.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                  {p.caloriesTarget ? ` · ${Math.round(Number(p.caloriesTarget))} kcal/day` : ''}
                  {p.proteinG ? ` · ${Math.round(Number(p.proteinG))} g protein` : ''}
                </p>
              </div>
              <Link to={`/fitness?plan=${p.id}`} className="border border-brand-border rounded-brand-lg px-4 py-2 text-[10px] font-black uppercase tracking-widest hover:border-brand-accent">
                Open
              </Link>
              <button onClick={() => remove(p)} aria-label="Delete plan" className="p-2 text-brand-text-muted hover:text-brand-error">
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default SavedPlans;
