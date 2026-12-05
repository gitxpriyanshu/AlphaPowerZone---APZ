import React, { useState } from 'react';
import toast from 'react-hot-toast';
import axiosInstance from '../../config/axiosInstance';

/** Shown to staff who must set their own password (first login or after a reset). Can't be skipped. */
const ChangePasswordModal: React.FC<{ onDone: () => void; forced?: boolean; onClose?: () => void }> = ({ onDone, forced = true, onClose }) => {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const input = 'w-full bg-brand-background border border-brand-border rounded-brand-xl px-3 py-2.5 text-sm focus:border-brand-accent outline-none';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next.length < 10) return toast.error('Use at least 10 characters');
    if (next !== again) return toast.error('The two new passwords are different');
    setBusy(true);
    try {
      await axiosInstance.post('/owners/change-password', { currentPassword: current, newPassword: next });
      toast.success('Password changed');
      onDone();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not change the password');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4">
      <form onSubmit={submit} className="bg-brand-surface-alt w-full max-w-sm rounded-brand-3xl p-6 space-y-4">
        <h4 className="text-lg font-black italic uppercase">{forced ? 'Set your own password' : 'Change password'}</h4>
        {forced && <p className="text-xs text-brand-text-muted">You're using a temporary password. Choose your own before continuing.</p>}
        <input type="password" autoComplete="current-password" required placeholder={forced ? 'Temporary password' : 'Current password'} className={input} value={current} onChange={(e) => setCurrent(e.target.value)} />
        <input type="password" autoComplete="new-password" required minLength={10} placeholder="New password (min 10)" className={input} value={next} onChange={(e) => setNext(e.target.value)} />
        <input type="password" autoComplete="new-password" required placeholder="New password again" className={input} value={again} onChange={(e) => setAgain(e.target.value)} />
        <button disabled={busy} className="w-full bg-brand-accent text-brand-background py-3 rounded-brand-2xl text-[11px] font-black uppercase tracking-widest disabled:opacity-60">Save password</button>
        {!forced && onClose && <button type="button" onClick={onClose} className="w-full text-xs text-brand-text-muted underline">Cancel</button>}
      </form>
    </div>
  );
};

export default ChangePasswordModal;
