import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { KeyRound, LogOut, Smartphone } from 'lucide-react';
import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';
import { useAuthStore } from '@store/authStore';
import Button from '@components/ui/Button';
import Input from '@components/ui/Input';

/**
 * Profile → Security: change (or, for mobile-OTP accounts, set) the password. Changing it signs out
 * every other device; this one gets a fresh login.
 */
const SecuritySettings: React.FC = () => {
  const { setToken, logout } = useAuthStore();
  const { data: me, refetch } = useQuery<{ hasPassword: boolean; mobile: string | null; email: string }>({
    queryKey: ['me'],
    queryFn: async () => (await axiosInstance.get('/auth/me')).data.data,
  });
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next.length < 8) return toast.error('The new password needs at least 8 characters');
    if (next !== confirm) return toast.error('The two new passwords do not match');
    setSaving(true);
    try {
      const { data } = await axiosInstance.post('/auth/change-password', {
        currentPassword: me?.hasPassword ? current : undefined,
        newPassword: next,
      });
      setToken(data.data.token);
      setCurrent('');
      setNext('');
      setConfirm('');
      toast.success(me?.hasPassword ? 'Password changed. Other devices have been signed out.' : 'Password set. You can now log in with your email too.');
      refetch();
    } catch {
      /* error toast from the interceptor */
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <h3 className="text-3xl sm:text-4xl font-black font-display italic uppercase tracking-tighter">Security</h3>

      <form onSubmit={submit} className="premium-card p-6 sm:p-8 space-y-5 max-w-xl">
        <div className="flex items-center gap-3">
          <KeyRound className="text-brand-accent" size={22} />
          <h4 className="font-black uppercase">{me?.hasPassword === false ? 'Set a password' : 'Change password'}</h4>
        </div>
        {me?.hasPassword === false && (
          <p className="text-sm text-brand-text-secondary">
            You signed up with your mobile number. Set a password to also log in with <b>{me.email}</b>.
          </p>
        )}
        {me?.hasPassword !== false && (
          <Input label="Current password" type="password" showPasswordToggle value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
        )}
        <Input label="New password" type="password" showPasswordToggle value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" hint="At least 8 characters" required />
        <Input label="Confirm new password" type="password" showPasswordToggle value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
        <Button type="submit" isLoading={saving}>{me?.hasPassword === false ? 'Set Password' : 'Change Password'}</Button>
      </form>

      <div className="premium-card p-6 sm:p-8 max-w-xl space-y-3">
        <div className="flex items-center gap-3">
          <Smartphone className="text-brand-accent" size={22} />
          <h4 className="font-black uppercase">Mobile login</h4>
        </div>
        <p className="text-sm text-brand-text-secondary">
          {me?.mobile
            ? `You can also log in with a one-time code sent to +91 ${me.mobile}.`
            : 'Add a mobile number at login ("Login with OTP") to sign in without a password.'}
        </p>
      </div>

      <div className="premium-card p-6 sm:p-8 max-w-xl space-y-3">
        <div className="flex items-center gap-3">
          <LogOut className="text-brand-accent" size={22} />
          <h4 className="font-black uppercase">Lost a device?</h4>
        </div>
        <p className="text-sm text-brand-text-secondary">Changing your password signs you out on every other phone and computer.</p>
        <Button variant="ghost" onClick={logout}>Sign out on this device</Button>
      </div>
    </div>
  );
};

export default SecuritySettings;
