import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';
import Input from '@components/ui/Input';
import Button from '@components/ui/Button';
import { useAuthStore } from '@store/authStore';

/**
 * Mobile number + SMS code login. New numbers finish sign-up with name and email
 * on the same screen (the code stays valid while they type).
 */
const OtpLogin: React.FC<{ onDone: () => void; onUseEmail: () => void }> = ({ onDone, onUseEmail }) => {
  const { setUser, setToken } = useAuthStore();
  const [step, setStep] = useState<'mobile' | 'code' | 'profile'>('mobile');
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const message = (err: any, fallback: string) => err?.response?.data?.message || fallback;

  const send = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!/^[6-9]\d{9}$/.test(mobile)) return toast.error('Enter a valid 10-digit mobile number');
    setBusy(true);
    try {
      const { data } = await axiosInstance.post('/auth/otp/send', { mobile });
      toast.success(data.message || 'Code sent');
      setStep('code');
      setCode('');
      setResendIn(data.data?.resendInSeconds || 30);
    } catch (err: any) {
      toast.error(message(err, 'Could not send the code'));
      if (err?.response?.status === 503) onUseEmail();
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!/^\d{6}$/.test(code)) return toast.error('Enter the 6-digit code');
    if (step === 'profile' && (name.trim().length < 2 || !email.includes('@'))) return toast.error('Enter your name and email');
    setBusy(true);
    try {
      const { data } = await axiosInstance.post('/auth/otp/verify', {
        mobile,
        code,
        ...(step === 'profile' ? { name: name.trim(), email: email.trim() } : {}),
      });
      if (data.data?.needsProfile) {
        setStep('profile');
        toast(data.message || 'Add your name and email to finish signing up');
        return;
      }
      setUser(data.data.user);
      setToken(data.data.token);
      toast.success('Logged in');
      onDone();
    } catch (err: any) {
      toast.error(message(err, 'Could not verify the code'));
    } finally {
      setBusy(false);
    }
  };

  if (step === 'mobile') {
    return (
      <form onSubmit={send} className="space-y-6">
        <Input
          label="Mobile number"
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          placeholder="10-digit mobile number"
          value={mobile}
          maxLength={10}
          onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
          required
        />
        <Button type="submit" size="lg" className="w-full" isLoading={busy}>
          Send code
        </Button>
        <p className="text-xs text-center text-brand-text-muted">We'll send a 6-digit code by SMS. New here? You'll create your account in the next step.</p>
      </form>
    );
  }

  return (
    <form onSubmit={verify} className="space-y-6">
      <p className="text-sm text-brand-text-secondary">
        Code sent to <b>+91 {mobile}</b>{' '}
        <button type="button" className="text-brand-accent underline" onClick={() => setStep('mobile')}>
          Change
        </button>
      </p>
      <Input
        label="6-digit code"
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="••••••"
        value={code}
        maxLength={6}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        required
      />
      {step === 'profile' && (
        <>
          <p className="text-sm font-bold">Welcome! Finish creating your account:</p>
          <Input label="Full name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
          <Input label="Email (for invoices and order updates)" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        </>
      )}
      <Button type="submit" size="lg" className="w-full" isLoading={busy}>
        {step === 'profile' ? 'Create account' : 'Verify & continue'}
      </Button>
      <div className="text-center text-sm">
        {resendIn > 0 ? (
          <span className="text-brand-text-muted">Resend code in {resendIn}s</span>
        ) : (
          <button type="button" className="text-brand-accent font-bold underline" onClick={() => send()} disabled={busy}>
            Resend code
          </button>
        )}
      </div>
    </form>
  );
};

export default OtpLogin;
