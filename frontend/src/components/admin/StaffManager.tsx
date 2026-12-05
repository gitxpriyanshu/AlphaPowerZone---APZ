import React, { useEffect, useState } from 'react';
import { FiPlus, FiX, FiKey } from 'react-icons/fi';
import toast from 'react-hot-toast';
import axiosInstance from '../../config/axiosInstance';
import { useOwnerStore } from '../../store/ownerStore';

/** Owner screen: add staff logins, set their role, disable them, reset passwords. */

const ROLES = [
  { value: 'MANAGER', label: 'Manager', help: 'Products, orders, shipping, returns, coupons, customers, reports, buying prices. No refunds or staff.' },
  { value: 'PACKER', label: 'Packer', help: 'Orders, courier booking and labels, receiving returns.' },
  { value: 'SUPPORT', label: 'Support', help: 'Orders, return requests and customer list. No prices or refunds.' },
  { value: 'OWNER', label: 'Owner', help: 'Everything, including staff, refunds and buying prices. Also needs the passkey to log in.' },
];
const input = 'w-full bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2.5 text-xs font-bold focus:border-brand-accent outline-none';
const label = 'text-[10px] font-black uppercase tracking-widest text-brand-text-muted';

const StaffManager: React.FC = () => {
  const me = useOwnerStore((s) => s.owner);
  const [staff, setStaff] = useState<any[]>([]);
  const [form, setForm] = useState<{ name: string; email: string; role: string; password: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => axiosInstance.get('/owners/staff').then((r) => setStaff(r.data.data)).catch(() => toast.error('Could not load staff'));
  useEffect(() => {
    load();
  }, []);

  const call = async (fn: () => Promise<any>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      load();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    call(() => axiosInstance.post('/owners/staff', form), `Added ${form!.name}. Share the email and temporary password with them privately.`).then(() => setForm(null));
  };

  const resetPassword = (s: any) => {
    const password = window.prompt(`New temporary password for ${s.name} (at least 10 characters). They will have to change it when they log in.`);
    if (!password) return;
    call(() => axiosInstance.post(`/owners/staff/${s.id}/reset-password`, { password }), 'Temporary password set');
  };

  return (
    <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-5 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h3 className="text-2xl font-black italic uppercase tracking-tighter">Staff</h3>
          <p className="text-[10px] text-brand-text-muted font-black uppercase tracking-widest mt-1">Each person gets their own login. Never share yours.</p>
        </div>
        <button onClick={() => setForm({ name: '', email: '', role: 'PACKER', password: '' })} className="bg-brand-accent text-brand-background px-5 py-3 rounded-brand-xl text-[10px] font-black uppercase tracking-widest flex items-center gap-2">
          <FiPlus /> Add staff
        </button>
      </div>

      <div className="space-y-3">
        {staff.map((s) => (
          <div key={s.id} className={`flex flex-wrap items-center gap-3 p-4 border border-brand-border rounded-brand-2xl ${s.isActive ? 'bg-brand-background/50' : 'opacity-60'}`}>
            <div className="flex-1 min-w-[180px]">
              <p className="text-sm font-black">{s.name}{s.id === me?.id ? ' (you)' : ''}</p>
              <p className="text-[11px] font-bold text-brand-text-muted break-all">{s.email}</p>
              <p className="text-[10px] text-brand-text-muted">
                {s.lastLoginAt ? `Last login ${new Date(s.lastLoginAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Never logged in'}
                {s.mustChangePassword ? ' · must set own password' : ''}
              </p>
            </div>
            <select
              aria-label={`Role of ${s.name}`}
              disabled={busy || s.id === me?.id}
              value={s.role}
              onChange={(e) => call(() => axiosInstance.put(`/owners/staff/${s.id}`, { role: e.target.value }), 'Role updated')}
              className="bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2 text-[10px] font-black uppercase"
            >
              {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
            <label className="flex items-center gap-2 text-[10px] font-black uppercase text-brand-text-muted">
              <input
                type="checkbox"
                disabled={busy || s.id === me?.id}
                checked={s.isActive}
                onChange={() => call(() => axiosInstance.put(`/owners/staff/${s.id}`, { isActive: !s.isActive }), s.isActive ? 'Login disabled' : 'Login enabled')}
              />
              Can log in
            </label>
            {s.id !== me?.id && (
              <button aria-label={`Reset password of ${s.name}`} disabled={busy} onClick={() => resetPassword(s)} className="p-2 text-brand-text-muted hover:text-brand-accent">
                <FiKey />
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-2 sm:grid-cols-2">
        {ROLES.map((r) => (
          <p key={r.value} className="text-[11px] text-brand-text-muted"><b className="text-brand-text-primary">{r.label}:</b> {r.help}</p>
        ))}
      </div>

      {form && (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/50 sm:p-4">
          <form onSubmit={create} className="bg-brand-surface-alt w-full sm:max-w-md rounded-t-2xl sm:rounded-brand-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-lg font-black italic uppercase">Add staff</h4>
              <button type="button" onClick={() => setForm(null)} aria-label="Close"><FiX /></button>
            </div>
            <label className="block space-y-1"><span className={label}>Name</span><input required className={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="block space-y-1"><span className={label}>Email (their login)</span><input required type="email" className={input} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label className="block space-y-1"><span className={label}>Role</span>
              <select className={input} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
              <span className="text-[10px] text-brand-text-muted">{ROLES.find((r) => r.value === form.role)?.help}</span>
            </label>
            <label className="block space-y-1"><span className={label}>Temporary password (min 10)</span><input required minLength={10} className={input} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
            <p className="text-[10px] text-brand-text-muted">They log in at /owner/login with this email and password (no passkey) and must choose their own password first.</p>
            <button disabled={busy} className="w-full bg-brand-accent text-brand-background py-3.5 rounded-brand-2xl text-[11px] font-black uppercase tracking-widest disabled:opacity-60">Add</button>
          </form>
        </div>
      )}
    </div>
  );
};

export default StaffManager;
