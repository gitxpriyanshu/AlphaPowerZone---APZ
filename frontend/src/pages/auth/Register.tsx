import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import Input from '@components/ui/Input';
import Button from '@components/ui/Button';
import { useAuth } from '@hooks/useAuth';
import toast from 'react-hot-toast';
import { Gift } from 'lucide-react';
import { useRewardsConfig, storedReferral } from '@hooks/useRewards';

const Register: React.FC = () => {
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const { register, isLoading } = useAuth();
  const { data: rewardsCfg } = useRewardsConfig();
  const invited = !!storedReferral() && !!rewardsCfg?.enabled && rewardsCfg.friendPoints > 0;
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formData.password.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }
    if (formData.password !== formData.confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }
    try {
      await register(formData);
      navigate('/');
    } catch (err) {
      // Handled by toast
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-6 py-12">
      <Helmet>
        <title>Register | AlphaPowerZone</title>
      </Helmet>

      <div className="w-full max-w-md premium-card p-6 sm:p-8">
        <div className="text-center mb-10">
          <h1 className="text-3xl sm:text-4xl font-black text-brand-text-primary uppercase italic tracking-tighter break-words">
            Join the <span className="text-brand-accent">Squad</span>
          </h1>
          <p className="text-brand-text-secondary mt-2">Start your elite fitness transformation today</p>
          {invited && (
            <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-brand-accent/10 text-brand-text-primary px-4 py-2 text-xs font-bold">
              <Gift size={14} className="text-brand-accent" aria-hidden /> Your friend's invite: ₹{rewardsCfg!.friendPoints} in points when you join
            </p>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <Input
            label="Full Name"
            type="text"
            placeholder="John Doe"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            required
          />
          <Input
            label="Email Address"
            type="email"
            placeholder="name@example.com"
            value={formData.email}
            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
            required
          />
          <Input
            label="Password"
            type="password"
            placeholder="••••••••"
            value={formData.password}
            onChange={(e) => setFormData({ ...formData, password: e.target.value })}
            showPasswordToggle
            required
          />
          <Input
            label="Confirm Password"
            type="password"
            placeholder="••••••••"
            value={formData.confirmPassword}
            onChange={(e) => setFormData({ ...formData, confirmPassword: e.target.value })}
            required
          />

          <Button type="submit" size="lg" className="w-full mt-4" isLoading={isLoading}>
            Create Account
          </Button>
        </form>

        <Link to="/login?mode=otp" className="block text-center mt-6 text-sm text-brand-accent font-bold hover:underline">
          Or sign up with your mobile number (no password)
        </Link>

        <p className="text-center mt-8 text-brand-text-secondary">
          Already have an account?{' '}
          <Link to="/login" className="text-brand-accent font-bold hover:underline">
            Login
          </Link>
        </p>
      </div>
    </div>
  );
};

export default Register;
