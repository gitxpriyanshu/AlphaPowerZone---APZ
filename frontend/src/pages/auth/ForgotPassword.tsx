import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { MailCheck } from 'lucide-react';
import axiosInstance from '@config/axiosInstance';
import Input from '@components/ui/Input';
import Button from '@components/ui/Button';

/** "Forgot password": we email a one-time link (works 30 minutes). */
const ForgotPassword: React.FC = () => {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await axiosInstance.post('/auth/forgot-password', { email: email.trim() });
      setSent(true);
    } catch {
      /* error toast from the interceptor */
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-6 pt-32 pb-16 bg-brand-background">
      <Helmet>
        <title>Forgot Password | AlphaPowerZone</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <div className="w-full max-w-md premium-card p-6 sm:p-8">
        {sent ? (
          <div className="text-center space-y-4">
            <MailCheck size={48} className="mx-auto text-brand-accent" />
            <h1 className="text-2xl font-black uppercase italic tracking-tighter">Check your email</h1>
            <p className="text-brand-text-secondary">
              If an account uses <b>{email}</b>, we've sent a link to reset the password. It works for 30 minutes. Check spam too.
            </p>
            <p className="text-sm text-brand-text-secondary">
              No email? You can also{' '}
              <Link to="/login?mode=otp" className="text-brand-accent font-bold hover:underline">log in with a mobile code</Link>.
            </p>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-6">
            <div className="text-center">
              <h1 className="text-3xl font-black uppercase italic tracking-tighter">Forgot password?</h1>
              <p className="text-brand-text-secondary mt-2">Enter your email and we'll send you a link to choose a new one.</p>
            </div>
            <Input label="Email address" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
            <Button type="submit" size="lg" fullWidth isLoading={loading}>Send reset link</Button>
            <p className="text-center text-sm text-brand-text-secondary">
              Remembered it? <Link to="/login" className="text-brand-accent font-bold hover:underline">Back to login</Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
};

export default ForgotPassword;
