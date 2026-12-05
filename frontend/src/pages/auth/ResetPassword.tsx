import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';
import { useAuthStore } from '@store/authStore';
import Input from '@components/ui/Input';
import Button from '@components/ui/Button';

/** The link from the "reset your password" email: choose a new password and get logged in. */
const ResetPassword: React.FC = () => {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const navigate = useNavigate();
  const { setUser, setToken } = useAuthStore();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) return toast.error('Use at least 8 characters');
    if (password !== confirm) return toast.error('The two passwords do not match');
    setLoading(true);
    try {
      const { data } = await axiosInstance.post('/auth/reset-password', { token, password });
      setUser(data.data.user);
      setToken(data.data.token);
      toast.success('Password updated. You are logged in.');
      navigate('/', { replace: true });
    } catch {
      /* error toast from the interceptor */
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-6 pt-32 pb-16 bg-brand-background">
      <Helmet>
        <title>Choose a New Password | AlphaPowerZone</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <div className="w-full max-w-md premium-card p-6 sm:p-8">
        {!token ? (
          <div className="text-center space-y-4">
            <h1 className="text-2xl font-black uppercase italic tracking-tighter">Link not valid</h1>
            <p className="text-brand-text-secondary">This reset link is incomplete. Please ask for a new one.</p>
            <Link to="/forgot-password"><Button>Get a new link</Button></Link>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-6">
            <div className="text-center">
              <h1 className="text-3xl font-black uppercase italic tracking-tighter">New password</h1>
              <p className="text-brand-text-secondary mt-2">Choose a password you don't use on other sites.</p>
            </div>
            <Input label="New password" type="password" showPasswordToggle value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" hint="At least 8 characters" required />
            <Input label="Confirm new password" type="password" showPasswordToggle value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
            <Button type="submit" size="lg" fullWidth isLoading={loading}>Save and log in</Button>
            <p className="text-center text-sm text-brand-text-secondary">
              Link expired? <Link to="/forgot-password" className="text-brand-accent font-bold hover:underline">Get a new one</Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
};

export default ResetPassword;
