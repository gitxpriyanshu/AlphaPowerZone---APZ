import React, { useState, useEffect, useRef } from 'react';
import { formatCurrency } from '@utils/format';
import { motion, AnimatePresence } from 'framer-motion';
import { Helmet } from 'react-helmet-async';
import { 
  User, ShoppingBag, MapPin, Activity, 
  ShieldCheck, LogOut, Edit3, Bell, Package, RotateCcw, Gift, CreditCard
} from 'lucide-react';
import { useAuthStore } from '@store/authStore';
import { useUIStore } from '@store/uiStore';
import { useQuery } from '@tanstack/react-query';
import axiosInstance from '@config/axiosInstance';
import { cn } from '@utils/cn';
import Button from '@components/ui/Button';
import Input from '@components/ui/Input';
import Badge from '@components/ui/Badge';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import AddressBook from '@components/profile/AddressBook';
import SecuritySettings from '@components/profile/SecuritySettings';
import SavedPlans from '@components/profile/SavedPlans';
import MessagePreferences from '@components/profile/MessagePreferences';
import BuyAgain from '@components/profile/BuyAgain';
import Rewards from '@components/profile/Rewards';
import GiftCardsTab from '@components/profile/GiftCards';
const Profile: React.FC = () => {
  const { user, setUser, logout } = useAuthStore();
  const { addToast } = useUIStore();
  const navigate = useNavigate();
  const [currentPassword, setCurrentPassword] = useState('');
  const [searchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') || 'profile';
  const [activeTab, setActiveTab] = useState(initialTab);
  const [isEditing, setIsEditing] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [formData, setFormData] = useState({
    name: user?.name || '',
    email: user?.email || '',
    phone: user?.phone || '',
  });

  // Update formData when user data arrives
  useEffect(() => {
    if (user) {
      setFormData({
        name: user.name,
        email: user.email,
        phone: user.phone || '',
      });
    }
  }, [user]);

  const handleUpdateProfile = async () => {
    try {
      setIsLoading(true);
      const emailChanged = formData.email.trim().toLowerCase() !== (user?.email || '').toLowerCase();
      const { data } = await axiosInstance.patch('/auth/update-profile', {
        ...formData,
        email: emailChanged ? formData.email.trim() : undefined,
        phone: formData.phone || undefined,
        currentPassword: emailChanged ? currentPassword || undefined : undefined,
      });
      setCurrentPassword('');
      
      // Determine what was updated for the message
      const updatedFields = [];
      if (formData.name !== user?.name) updatedFields.push('name');
      if (formData.email !== user?.email) updatedFields.push('email');
      if (formData.phone !== (user?.phone || '')) updatedFields.push('phone number');
      
      const message = updatedFields.length > 0 
        ? `Successfully updated your ${updatedFields.join(', ')}!`
        : 'Profile updated successfully!';

      setUser(data.data);
      setIsEditing(false);
      setShowConfirm(false);
      addToast(message, 'success');
    } catch (error: any) {
      console.error('Update profile error:', error);
      addToast(error.response?.data?.message || 'Failed to update profile', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  // Fetch Orders
  const { data: orders } = useQuery({
    queryKey: ['orders'],
    queryFn: async () => {
      const { data } = await axiosInstance.get('/orders/my-orders');
      return data.data;
    },
  });

  const { data: me } = useQuery<{ hasPassword: boolean; createdAt?: string }>({
    queryKey: ['me'],
    queryFn: async () => (await axiosInstance.get('/auth/me')).data.data,
  });
  const emailChanging = formData.email.trim().toLowerCase() !== (user?.email || '').toLowerCase();

  // On a phone the tabs scroll sideways: keep the open one in view (e.g. when a link opens "Buy Again").
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = navRef.current;
    const btn = nav?.querySelector<HTMLElement>(`[data-tab="${activeTab}"]`);
    if (!nav || !btn || nav.scrollWidth <= nav.clientWidth) return;
    nav.scrollTo({ left: btn.offsetLeft - (nav.clientWidth - btn.offsetWidth) / 2, behavior: 'smooth' });
  }, [activeTab]);

  const tabs = [
    { id: 'profile', label: 'My Profile', icon: <User size={18} /> },
    { id: 'orders', label: 'Order History', icon: <ShoppingBag size={18} /> },
    { id: 'buy-again', label: 'Buy Again', icon: <RotateCcw size={18} /> },
    { id: 'rewards', label: 'Rewards', icon: <Gift size={18} /> },
    { id: 'gift-cards', label: 'Gift Cards', icon: <CreditCard size={18} /> },
    { id: 'addresses', label: 'Addresses', icon: <MapPin size={18} /> },
    { id: 'fitness', label: 'Fitness Plans', icon: <Activity size={18} /> },
    { id: 'messages', label: 'Messages', icon: <Bell size={18} /> },
    { id: 'security', label: 'Security', icon: <ShieldCheck size={18} /> },
  ];

  return (
    <div className="min-h-screen bg-brand-background pt-28 pb-24 px-6 md:px-12 lg:px-24">
      <Helmet>
        <title>My Account | AlphaPowerZone</title>
      </Helmet>

      <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
        {/* Sidebar */}
        <div className="lg:col-span-3 space-y-6 lg:space-y-8 min-w-0">
          <div className="premium-card p-8 flex flex-col items-center text-center">
            <div className="mb-6">
              {user?.avatar ? (
                <img src={user.avatar} alt="" className="w-24 h-24 rounded-full object-cover border-4 border-brand-border" />
              ) : (
                <div className="w-24 h-24 rounded-full bg-brand-accent text-white flex items-center justify-center text-4xl font-black border-4 border-brand-border" aria-hidden="true">
                  {(user?.name || 'U').trim().charAt(0).toUpperCase()}
                </div>
              )}
            </div>
            <h2 className="text-xl font-black font-display italic uppercase tracking-tighter break-words max-w-full">{user?.name}</h2>
            <p className="text-xs text-brand-text-muted mt-1 break-all">{user?.email}</p>
            {(me?.createdAt || user?.createdAt) && (
              <p className="text-[10px] text-brand-text-muted uppercase tracking-widest mt-4">
                Member since {new Date((me?.createdAt || user?.createdAt) as string).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}
              </p>
            )}
          </div>

          <nav ref={navRef} className="relative flex flex-row lg:flex-col gap-2 overflow-x-auto -mx-6 px-6 lg:mx-0 lg:px-0 pb-2 lg:pb-0" aria-label="Account sections">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                data-tab={tab.id}
                aria-current={activeTab === tab.id ? 'page' : undefined}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "flex items-center gap-3 lg:gap-4 px-4 lg:px-6 py-3 lg:py-4 rounded-brand-md transition-all text-xs lg:text-sm font-black uppercase tracking-widest shrink-0 whitespace-nowrap",
                  activeTab === tab.id 
                    ? "bg-brand-text-primary text-white shadow-brand-md" 
                    : "text-brand-text-secondary hover:bg-brand-surface-alt"
                )}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
            <button 
              onClick={logout}
              className="flex items-center gap-3 lg:gap-4 px-4 lg:px-6 py-3 lg:py-4 rounded-brand-md text-brand-error hover:bg-brand-error/5 transition-all text-xs lg:text-sm font-black uppercase tracking-widest lg:mt-4 shrink-0 whitespace-nowrap"
            >
              <LogOut size={18} />
              Sign Out
            </button>
          </nav>
        </div>

        {/* Content Area */}
        <div className="lg:col-span-9 min-w-0">
          <AnimatePresence mode="wait">
            {activeTab === 'profile' && (
              <motion.div
                key="profile"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="space-y-8"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-4xl font-black font-display italic uppercase tracking-tighter">My Profile</h3>
                  {!isEditing && (
                    <Button 
                      variant="outline" 
                      size="sm" 
                      onClick={() => setIsEditing(true)}
                    >
                      <Edit3 size={16} className="mr-2" /> Edit Profile
                    </Button>
                  )}
                </div>

                <div className="premium-card p-6 sm:p-10 relative overflow-hidden">
                  <AnimatePresence mode="wait">
                    {!isEditing ? (
                      <motion.div 
                        key="view"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        className="grid grid-cols-1 md:grid-cols-2 gap-12"
                      >
                        <div className="space-y-1">
                          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-brand-text-muted">Full Name</p>
                          <p className="text-xl font-bold text-brand-text-primary">{user?.name}</p>
                        </div>
                        <div className="space-y-1">
                          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-brand-text-muted">Email Address</p>
                          <p className="text-xl font-bold text-brand-text-primary">{user?.email}</p>
                        </div>
                        <div className="space-y-1">
                          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-brand-text-muted">Phone Number</p>
                          <p className="text-xl font-bold text-brand-text-primary">{user?.phone || 'Not provided'}</p>
                        </div>
                      </motion.div>
                    ) : (
                      <motion.div 
                        key="edit"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        className="space-y-8"
                      >
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                          <Input 
                            label="Full Name" 
                            value={formData.name} 
                            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                            placeholder="Your name" 
                          />
                          <Input 
                            label="Email Address" 
                            value={formData.email} 
                            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                            placeholder="your@email.com" 
                          />
                          <Input 
                            label="Phone Number" 
                            value={formData.phone} 
                            onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                            placeholder="10-digit number" 
                          />
                          {emailChanging && me?.hasPassword && (
                            <Input
                              label="Current password (needed to change email)"
                              type="password"
                              showPasswordToggle
                              value={currentPassword}
                              onChange={(e) => setCurrentPassword(e.target.value)}
                              autoComplete="current-password"
                            />
                          )}
                        </div>
                        <div className="pt-6 border-t border-brand-border flex justify-end gap-4">
                          <Button 
                            variant="ghost" 
                            onClick={() => {
                              setIsEditing(false);
                              setFormData({
                                name: user?.name || '',
                                email: user?.email || '',
                                phone: user?.phone || '',
                              });
                            }}
                          >
                            Cancel
                          </Button>
                          <Button 
                            className="px-12" 
                            onClick={() => setShowConfirm(true)}
                          >
                            Update Profile
                          </Button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Confirmation Modal Overlay */}
                  <AnimatePresence>
                    {showConfirm && (
                      <motion.div 
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="absolute inset-0 bg-brand-background/90 backdrop-blur-sm z-20 flex items-center justify-center p-8"
                      >
                        <motion.div 
                          initial={{ scale: 0.9, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          className="max-w-md text-center space-y-6"
                        >
                          <div className="w-16 h-16 bg-brand-accent/10 text-brand-accent rounded-full flex items-center justify-center mx-auto mb-4">
                            <ShieldCheck size={32} />
                          </div>
                          <h4 className="text-2xl font-black font-display italic uppercase">Confirm Changes?</h4>
                          <p className="text-sm text-brand-text-secondary">Save these changes to your profile?</p>
                          <div className="flex gap-4">
                            <Button variant="outline" fullWidth onClick={() => setShowConfirm(false)}>Go Back</Button>
                            <Button fullWidth onClick={handleUpdateProfile} isLoading={isLoading}>Confirm & Save</Button>
                          </div>
                        </motion.div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </motion.div>
            )}

            {activeTab === 'orders' && (
              <motion.div
                key="orders"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                className="space-y-8"
              >
                <h3 className="text-4xl font-black font-display italic uppercase tracking-tighter">Order History</h3>
                <div className="space-y-4">
                  {orders?.length > 0 ? (
                    orders.map((order: any) => (
                      <div key={order.id} className="premium-card p-6 flex flex-col md:flex-row md:items-center justify-between gap-6 hover:border-brand-accent transition-colors">
                        <div className="flex items-center gap-4">
                          <div className="w-12 h-12 bg-brand-surface-alt rounded-brand-md flex items-center justify-center text-brand-accent">
                            <Package size={24} />
                          </div>
                          <div>
                            <p className="text-[10px] font-mono uppercase text-brand-text-muted">Order #{order.id.slice(-8).toUpperCase()}</p>
                            <h4 className="font-bold text-sm">{new Date(order.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</h4>
                            <p className="text-xs text-brand-text-muted">{order.items?.length || 0} item{order.items?.length === 1 ? '' : 's'}</p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-6">
                          <div className="text-center md:text-right">
                            <p className="text-[10px] font-mono uppercase text-brand-text-muted">Total</p>
                            <p className="font-black font-mono">{formatCurrency(order.total)}</p>
                          </div>
                          <Badge variant={order.status === 'DELIVERED' ? 'success' : 'primary'}>
                            {order.status}
                          </Badge>
                          <Button 
                            variant="outline" 
                            size="sm"
                            onClick={() => navigate(`/orders/${order.id}/tracking`)}
                          >
                            Track Order
                          </Button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="py-20 text-center space-y-4">
                      <ShoppingBag size={48} className="mx-auto text-brand-text-muted opacity-20" />
                      <p className="text-brand-text-secondary font-bold">No orders yet.</p>
                      <Link to="/shop"><Button variant="outline" size="sm">Start Shopping</Button></Link>
                    </div>
                  )}
                </div>
              </motion.div>
            )}

            {activeTab === 'buy-again' && (
              <motion.div key="buy-again" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
                <BuyAgain />
              </motion.div>
            )}

            {activeTab === 'addresses' && (
              <motion.div key="addresses" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
                <AddressBook />
              </motion.div>
            )}
            {activeTab === 'fitness' && (
              <motion.div key="fitness" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
                <SavedPlans />
              </motion.div>
            )}

            {activeTab === 'rewards' && (
              <motion.div key="rewards" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
                <Rewards />
              </motion.div>
            )}

            {activeTab === 'gift-cards' && (
              <motion.div key="gift-cards" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
                <GiftCardsTab />
              </motion.div>
            )}

            {activeTab === 'messages' && (
              <motion.div key="messages" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
                <MessagePreferences />
              </motion.div>
            )}

            {activeTab === 'security' && (
              <motion.div key="security" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
                <SecuritySettings />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};

export default Profile;
