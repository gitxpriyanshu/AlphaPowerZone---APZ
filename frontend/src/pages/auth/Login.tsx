import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import Input from '@components/ui/Input';
import Button from '@components/ui/Button';
import { useAuth } from '@hooks/useAuth';
import OtpLogin from '@components/auth/OtpLogin';
import { cn } from '@utils/cn';

const Login: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { login, isLoading } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Only allow internal paths (prevents open-redirects like ?redirect=https://evil.com)
  const redirectParam = searchParams.get('redirect') || '/';
  const redirectTo = redirectParam.startsWith('/') && !redirectParam.startsWith('//') ? redirectParam : '/';
  const [mode, setMode] = useState<'email' | 'otp'>(searchParams.get('mode') === 'otp' ? 'otp' : 'email');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await login({ email, password });
      navigate(redirectTo, { replace: true });
    } catch (err) {
      // Handled by toast
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-6">
      <Helmet>
        <title>Login | AlphaPowerZone</title>
      </Helmet>

      <div className="w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-3xl p-6 sm:p-8 shadow-2xl">
        <div className="text-center mb-10">
          <h1 className="text-3xl sm:text-4xl font-black text-white uppercase italic tracking-tighter break-words">
            Welcome <span className="text-orange-600">Back</span>
          </h1>
          <p className="text-zinc-500 mt-2">Login to access your fitness journey</p>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 mb-8 rounded-full bg-zinc-800" role="tablist">
          {(['email', 'otp'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={cn('py-2 rounded-full text-xs font-black uppercase tracking-widest', mode === m ? 'bg-orange-600 text-white' : 'text-zinc-400')}
            >
              {m === 'email' ? 'Email' : 'Mobile OTP'}
            </button>
          ))}
        </div>

        {mode === 'otp' ? (
          <OtpLogin onDone={() => navigate(redirectTo, { replace: true })} onUseEmail={() => setMode('email')} />
        ) : (
        <form onSubmit={handleSubmit} className="space-y-6">
          <Input
            label="Email Address"
            type="email"
            placeholder="name@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <Input
            label="Password"
            type="password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            showPasswordToggle
            required
          />

          <div className="flex items-center justify-end">
            <button type="button" onClick={() => setMode('otp')} className="text-sm text-orange-600 hover:underline">
              Forgot password? Log in with mobile OTP
            </button>
          </div>

          <Button type="submit" size="lg" className="w-full" isLoading={isLoading}>
            Sign In
          </Button>
        </form>
        )}

        <p className="text-center mt-8 text-zinc-500">
          Don't have an account?{' '}
          <Link to="/register" className="text-orange-600 font-bold hover:underline">
            Register Now
          </Link>
        </p>
      </div>
    </div>
  );
};

export default Login;
