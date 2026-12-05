import React, { useState, useEffect } from 'react';
import { formatCurrency } from '@utils/format';
import { imgUrl } from '@utils/image';
import { motion, AnimatePresence } from 'framer-motion';
import { Helmet } from 'react-helmet-async';
import { 
  MapPin, CreditCard, CheckCircle2, ChevronRight, 
  Plus, ShieldCheck, ArrowRight, Truck, Info, Phone, User, Gift
} from 'lucide-react';
import { useCartStore } from '@store/cartStore';
import { useAuthStore } from '@store/authStore';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { formatDeliveryEstimate } from '@utils/format';
import { linePrice, variantLabel } from '@utils/variants';
import { BUSINESS } from '@constants/business';
import { openInvoice } from '@utils/invoice';
import { checkDelivery } from '@utils/delivery';
import { useQuery, useMutation } from '@tanstack/react-query';
import axiosInstance from '@config/axiosInstance';
import { cn } from '@utils/cn';
import Button from '@components/ui/Button';
import Input from '@components/ui/Input';
import toast from 'react-hot-toast';

import { useRazorpay } from '@hooks/useRazorpay';
import { useComboCheck } from '@hooks/useComboCheck';
import { useRewardsConfig } from '@hooks/useRewards';
import { paymentService } from '@services/paymentService';

const Checkout: React.FC = () => {
  const navigate = useNavigate();
  const { items, getTotal, clearCart } = useCartStore();
  const { user, isAuthenticated } = useAuthStore();
  const { openRazorpay, isLoading: isRzpLoading } = useRazorpay();
  
  const [step, setStep] = useState(1);
  const [paymentMethod, setPaymentMethod] = useState<'razorpay' | 'cod'>('razorpay');
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [isAddingAddress, setIsAddingAddress] = useState(false);
  const [orderConfirmedData, setOrderConfirmedData] = useState<any>(null);
  const [isCodLoading, setIsCodLoading] = useState(false);
  // Opt-in for WhatsApp order updates (sent to the delivery phone number).
  const [notifyWhatsapp, setNotifyWhatsapp] = useState(true);
  const [newAddress, setNewAddress] = useState({ name: '', phone: '', line1: '', line2: '', pincode: '', city: '', state: '', isDefault: false });

  const subtotal = getTotal();
  // Coupon: checked and priced by the server (/payments/quote); cleared whenever the cart changes.
  const [couponInput, setCouponInput] = useState('');
  const [coupon, setCoupon] = useState<{ code: string; description?: string | null; discount: number } | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const cartKey = items.map((i) => `${i.product.id}:${i.variant?.id}:${i.quantity}`).join('|');
  useEffect(() => setCoupon(null), [cartKey]);
  const couponDiscount = coupon?.discount || 0;
  // Combo savings first (priced by the server), then the coupon on what is left — same as the order.
  const combo = useComboCheck(items);
  const afterDiscounts = Math.round((subtotal - combo.comboDiscount - couponDiscount) * 100) / 100;
  const shipping = afterDiscounts > BUSINESS.policy.freeShippingAbove ? 0 : BUSINESS.policy.shippingFee;
  // Reward points: how many can go on this order (server works out balance and cap).
  const { data: rewardsCfg } = useRewardsConfig();
  const [usePoints, setUsePoints] = useState(false);
  const { data: pointsQuote } = useQuery({
    queryKey: ['points-quote', cartKey, coupon?.code],
    queryFn: async () =>
      (
        await axiosInstance.post(
          '/payments/quote',
          { couponCode: coupon?.code, usePoints: true, cartItems: items.map((i) => ({ productId: i.product.id, variantId: i.variant?.id, qty: i.quantity })) },
          { silent: true }
        )
      ).data.data as { pointsMax: number; pointsBalance: number },
    enabled: isAuthenticated && !!rewardsCfg?.enabled && items.length > 0,
    staleTime: 30_000,
    retry: false,
  });
  const pointsMax = pointsQuote?.pointsMax ?? 0;
  const pointsUsed = usePoints ? pointsMax : 0;
  const total = Math.round((afterDiscounts - pointsUsed + shipping) * 100) / 100;

  // Gift card: a payment, not a discount. It pays what it can of the total; the rest is paid online or on delivery.
  const [giftInput, setGiftInput] = useState('');
  const [gift, setGift] = useState<{ code: string; last4: string; balance: number } | null>(null);
  const [giftBusy, setGiftBusy] = useState(false);
  const giftAmount = gift ? Math.min(gift.balance, total) : 0;
  const due = Math.max(0, Math.round((total - giftAmount) * 100) / 100);
  const paidByCard = !!gift && due <= 0;
  const applyGift = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const code = giftInput.trim();
    if (!code) return;
    setGiftBusy(true);
    try {
      const { data } = await axiosInstance.post('/payments/quote', {
        couponCode: coupon?.code,
        usePoints: pointsUsed > 0,
        giftCardCode: code,
        cartItems: items.map((i) => ({ productId: i.product.id, variantId: i.variant?.id, qty: i.quantity })),
      });
      if (data.data.giftCardError) {
        toast.error(data.data.giftCardError);
      } else {
        const g = data.data.giftCard;
        setGift({ code, last4: g.last4, balance: g.balance });
        setGiftInput('');
        toast.success(`Gift card applied: ₹${g.balance.toLocaleString('en-IN')} available`);
      }
    } catch (err: any) {
      if (err?.response?.status !== 429) toast.error(err?.response?.data?.message || 'Could not check the gift card');
    } finally {
      setGiftBusy(false);
    }
  };

  const applyCoupon = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const code = couponInput.trim();
    if (!code) return;
    setCouponBusy(true);
    try {
      const { data } = await axiosInstance.post('/payments/quote', {
        couponCode: code,
        cartItems: items.map((i) => ({ productId: i.product.id, variantId: i.variant?.id, qty: i.quantity })),
      });
      if (data.data.couponError) {
        toast.error(data.data.couponError);
        setCoupon(null);
      } else {
        setCoupon({ code: data.data.coupon.code, description: data.data.coupon.description, discount: data.data.discount });
        toast.success(`${data.data.coupon.code} applied: you save ₹${data.data.discount.toLocaleString('en-IN')}`);
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not apply the coupon');
    } finally {
      setCouponBusy(false);
    }
  };
  const totalDiscount = items.reduce((acc, item) => {
    const mrp = item.variant ? item.variant.comparePrice : item.product.comparePrice;
    const price = linePrice(item);
    return mrp && mrp > price ? acc + (mrp - price) * item.quantity : acc;
  }, 0);

  // Fetch Addresses
  const { data: addresses, refetch: refetchAddresses } = useQuery({
    queryKey: ['addresses'],
    queryFn: async () => {
      const { data } = await axiosInstance.get('/addresses');
      return data.data;
    },
    enabled: isAuthenticated,
  });

  // Courier check for the chosen address: is it deliverable, and is COD offered there?
  const selectedPincode: string | undefined = addresses?.find((a: any) => a.id === selectedAddressId)?.pincode;
  const cartWeight = items.reduce((g, i) => g + i.quantity * ((i.product as any).weightGrams || 500), 0);
  const { data: delivery } = useQuery({
    queryKey: ['delivery', selectedPincode, Math.ceil(cartWeight / 500)],
    queryFn: () => checkDelivery(selectedPincode!, { cod: true, weightGrams: cartWeight }),
    enabled: !!selectedPincode && step >= 2,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  const codBlocked = !!delivery?.configured && !delivery.error && (delivery.serviceable === false || delivery.codAvailable === false);

  useEffect(() => {
    if (codBlocked && paymentMethod === 'cod') setPaymentMethod('razorpay');
  }, [codBlocked, paymentMethod]);

  useEffect(() => {
    if (addresses?.length > 0 && !selectedAddressId) {
      const defaultAddr = addresses.find((a: any) => a.isDefault) || addresses[0];
      setSelectedAddressId(defaultAddr.id);
    }
  }, [addresses, selectedAddressId]);

  const addAddressMutation = useMutation({
    mutationFn: async (addr: any) => {
      const { data } = await axiosInstance.post('/addresses', addr);
      return data.data;
    },
    onSuccess: (newAddr) => {
      refetchAddresses();
      setSelectedAddressId(newAddr.id);
      setIsAddingAddress(false);
      setNewAddress({ name: '', phone: '', line1: '', line2: '', pincode: '', city: '', state: '', isDefault: false });
      toast.success('Address saved successfully');
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.message || 'Failed to save address');
    }
  });

  const handleSaveAddress = () => {
    if (!newAddress.name || !newAddress.phone || !newAddress.line1 || !newAddress.pincode || !newAddress.city || !newAddress.state) {
      toast.error('Please fill all required fields');
      return;
    }
    addAddressMutation.mutate(newAddress);
  };

  // Mutations
  const orderMutation = useMutation({
    mutationFn: async (orderData: any) => {
      // Fully paid by gift card: placed the same way as COD, but nothing is collected.
      if (paidByCard || paymentMethod === 'cod') {
        return await paymentService.createCODOrder(orderData);
      } else {
        // For Razorpay, openRazorpay handles it, but we might want a mutation for state
        return null;
      }
    },
    onSuccess: (data) => {
      if ((paidByCard || paymentMethod === 'cod') && data) {
        setOrderConfirmedData({ 
          id: data.orderId, 
          total, 
          items: items.map(i => ({ ...i, qty: i.quantity, price: linePrice(i), label: variantLabel(i.variant) }))
        });
        setStep(3);
        clearCart();
        toast.success('Order placed successfully!');
      }
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.message || 'Failed to place order');
    }
  });

  const handlePlaceOrder = async () => {
    if (!selectedAddressId) {
      toast.error('Please select a delivery address');
      return;
    }

    const orderData = {
      cartItems: items.map(i => ({
        productId: i.product.id,
        variantId: i.variant?.id,
        qty: i.quantity
      })),
      addressId: selectedAddressId,
      notifyWhatsapp,
      couponCode: coupon?.code,
      usePoints: pointsUsed > 0,
      giftCardCode: gift?.code,
    };

    if (paymentMethod === 'razorpay' && !paidByCard) {
      const phone = addresses?.find((a: any) => a.id === selectedAddressId)?.phone;
      // Show the same in-page confirmation as COD. Clearing the cart before step 3 is set
      // used to trip the empty-cart redirect below and send paid customers to /shop.
      const paidSnapshot = { total, items: items.map(i => ({ ...i, qty: i.quantity, price: linePrice(i), label: variantLabel(i.variant) }))};
      await openRazorpay(orderData, phone, (orderId) => {
        setOrderConfirmedData({ id: orderId, ...paidSnapshot });
        setStep(3);
        clearCart();
      });
    } else {
      orderMutation.mutate(orderData);
    }
  };

  const handlePincodeAutofill = async (pincode: string) => {
    setNewAddress(prev => ({ ...prev, pincode }));
    if (pincode.length === 6) {
      try {
        const response = await fetch(`https://api.postalpincode.in/pincode/${pincode}`);
        const data = await response.json();
        if (data && data[0].Status === 'Success') {
          const postOffice = data[0].PostOffice[0];
          setNewAddress(prev => ({
            ...prev,
            city: postOffice.District,
            state: postOffice.State
          }));
          toast.success(`Found ${postOffice.District}, ${postOffice.State}`);
        } else {
          toast.error('Invalid PIN code');
        }
      } catch (error) {
        console.error('Pincode lookup failed');
        toast.error('Failed to lookup PIN code');
      }
    }
  };

  if (items.length === 0 && step !== 3) {
    return <Navigate to="/shop" replace />;
  }

  return (
    <div className="min-h-screen bg-brand-background pt-28 pb-24 px-6 md:px-12 lg:px-24">
      <Helmet>
        <title>Checkout | AlphaPowerZone</title>
      </Helmet>

      <div className="max-w-6xl mx-auto">
        {/* Progress Stepper */}
        <div className="flex items-center justify-center mb-16 gap-4">
          {[
            { id: 1, label: 'Address', icon: <MapPin size={18} /> },
            { id: 2, label: 'Payment', icon: <CreditCard size={18} /> },
            { id: 3, label: 'Confirm', icon: <CheckCircle2 size={18} /> },
          ].map((s, i) => (
            <React.Fragment key={s.id}>
              <div className="flex flex-col items-center gap-2">
                <div className={cn(
                  "w-12 h-12 rounded-full flex items-center justify-center transition-all duration-500",
                  step >= s.id ? "bg-brand-accent text-white shadow-brand-md" : "bg-brand-surface-alt text-brand-text-muted"
                )}>
                  {s.icon}
                </div>
                <span className={cn(
                  "text-[10px] font-black uppercase tracking-[0.2em]",
                  step >= s.id ? "text-brand-text-primary" : "text-brand-text-muted"
                )}>{s.label}</span>
              </div>
              {i < 2 && (
                <div className={cn(
                  "h-[2px] w-12 sm:w-24 mb-6 rounded-full transition-all duration-1000",
                  step > s.id ? "bg-brand-accent" : "bg-brand-border"
                )} />
              )}
            </React.Fragment>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
          {/* Main Content */}
          <div className="lg:col-span-8">
            <AnimatePresence mode="wait">
              {step === 1 && (
                <motion.div
                  key="step1"
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 20 }}
                  className="space-y-8"
                >
                  <div className="flex items-end justify-between">
                    <h2 className="text-3xl font-black font-display italic uppercase tracking-tighter">Delivery Address</h2>
                    <Button 
                      variant="ghost" 
                      size="sm" 
                      onClick={() => setIsAddingAddress(!isAddingAddress)}
                      className="text-brand-accent"
                    >
                      <Plus className="mr-2" size={16} />
                      {isAddingAddress ? 'Show Saved' : 'Add New'}
                    </Button>
                  </div>

                  {!isAddingAddress ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {addresses?.map((addr: any) => (
                        <div 
                          key={addr.id}
                          onClick={() => setSelectedAddressId(addr.id)}
                          className={cn(
                            "premium-card p-6 cursor-pointer border-2 transition-all relative",
                            selectedAddressId === addr.id ? "border-brand-accent bg-brand-accent/5" : "border-brand-border"
                          )}
                        >
                          {selectedAddressId === addr.id && (
                            <div className="absolute top-4 right-4 text-brand-accent">
                              <CheckCircle2 size={20} fill="currentColor" className="text-white" />
                            </div>
                          )}
                          <p className="font-bold font-display uppercase tracking-tight mb-2">{addr.name}</p>
                          <p className="text-sm text-brand-text-secondary leading-relaxed mb-4">
                            {addr.line1}, {addr.line2 && `${addr.line2}, `}{addr.city}, {addr.state} - {addr.pincode}
                          </p>
                          <p className="text-xs font-mono font-bold flex items-center gap-2">
                            <Phone size={12} className="text-brand-accent" /> {addr.phone}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="premium-card p-8 space-y-6">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                        <Input label="Full Name" value={newAddress.name} onChange={(e) => setNewAddress({...newAddress, name: e.target.value})} leftIcon={<User size={18} />} placeholder="Enter name" required />
                        <Input label="Phone Number" value={newAddress.phone} onChange={(e) => setNewAddress({...newAddress, phone: e.target.value})} leftIcon={<Phone size={18} />} placeholder="10-digit number" required />
                      </div>
                      <Input label="Address Line 1" value={newAddress.line1} onChange={(e) => setNewAddress({...newAddress, line1: e.target.value})} leftIcon={<MapPin size={18} />} placeholder="House No, Street" required />
                      <Input label="Address Line 2 (Optional)" value={newAddress.line2} onChange={(e) => setNewAddress({...newAddress, line2: e.target.value})} leftIcon={<MapPin size={18} />} placeholder="Landmark, Area" />
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                        <Input 
                          label="PIN Code" 
                          placeholder="6-digit PIN" 
                          value={newAddress.pincode}
                          onChange={(e) => handlePincodeAutofill(e.target.value)}
                          maxLength={6}
                          required
                        />
                        <Input label="City" value={newAddress.city} onChange={(e) => setNewAddress({...newAddress, city: e.target.value})} placeholder="Auto-filled" required />
                        <Input label="State" value={newAddress.state} onChange={(e) => setNewAddress({...newAddress, state: e.target.value})} placeholder="Auto-filled" required />
                      </div>
                      <div className="flex items-center gap-2">
                        <input type="checkbox" id="default-addr" checked={newAddress.isDefault} onChange={(e) => setNewAddress({...newAddress, isDefault: e.target.checked})} className="accent-brand-accent" />
                        <label htmlFor="default-addr" className="text-xs font-bold uppercase tracking-widest cursor-pointer">Set as default address</label>
                      </div>
                      <Button fullWidth onClick={handleSaveAddress} isLoading={addAddressMutation.isPending}>Save Address & Use</Button>
                    </div>
                  )}

                  <div className="pt-8 border-t border-brand-border flex justify-end">
                    <Button size="lg" onClick={() => setStep(2)} disabled={!selectedAddressId} className="px-12 group">
                      Continue To Payment
                      <ArrowRight className="ml-2 w-5 h-5 transition-transform group-hover:translate-x-1" />
                    </Button>
                  </div>
                </motion.div>
              )}

              {step === 2 && (
                <motion.div
                  key="step2"
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 20 }}
                  className="space-y-8"
                >
                  <h2 className="text-3xl font-black font-display italic uppercase tracking-tighter">Payment Method</h2>

                  {paidByCard ? (
                    <div className="premium-card p-4 sm:p-6 border-2 border-brand-accent bg-brand-accent/5 flex items-center gap-4 sm:gap-6">
                      <div className="w-12 h-12 rounded-brand-md flex items-center justify-center bg-brand-accent text-white shrink-0">
                        <Gift size={24} aria-hidden />
                      </div>
                      <div>
                        <p className="font-bold font-display uppercase tracking-tight">Paid with your gift card</p>
                        <p className="text-xs text-brand-text-secondary">Your gift card covers this whole order. Nothing to pay now or on delivery.</p>
                      </div>
                    </div>
                  ) : (
                  <div className="space-y-4">
                    {[
                      { id: 'razorpay', label: 'Online Payment', sub: 'Pay securely via Cards, UPI, or NetBanking', icon: <CreditCard /> },
                      {
                        id: 'cod',
                        label: 'Cash on Delivery',
                        sub: codBlocked ? `Not available for PIN ${selectedPincode}` : giftAmount > 0 ? `Pay ${formatCurrency(due)} when your order arrives` : 'Pay when your order arrives',
                        icon: <Truck />,
                      },
                    ].map((method) => (
                      <div 
                        key={method.id}
                        role="radio"
                        aria-checked={paymentMethod === method.id}
                        aria-disabled={method.id === 'cod' && codBlocked}
                        onClick={() => !(method.id === 'cod' && codBlocked) && setPaymentMethod(method.id as any)}
                        className={cn(
                          "premium-card p-4 sm:p-6 border-2 transition-all flex items-center gap-4 sm:gap-6",
                          method.id === 'cod' && codBlocked ? "opacity-50 cursor-not-allowed" : "cursor-pointer",
                          paymentMethod === method.id ? "border-brand-accent bg-brand-accent/5" : "border-brand-border"
                        )}
                      >
                        <div className={cn(
                          "w-12 h-12 rounded-brand-md flex items-center justify-center transition-colors",
                          paymentMethod === method.id ? "bg-brand-accent text-white" : "bg-brand-surface-alt text-brand-text-muted"
                        )}>
                          {React.cloneElement(method.icon as any, { size: 24 })}
                        </div>
                        <div className="flex-grow">
                          <p className="font-bold font-display uppercase tracking-tight">{method.label}</p>
                          <p className="text-xs text-brand-text-secondary">{method.sub}</p>
                        </div>
                        <div className={cn(
                          "w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all",
                          paymentMethod === method.id ? "border-brand-accent" : "border-brand-border"
                        )}>
                          {paymentMethod === method.id && <div className="w-3 h-3 bg-brand-accent rounded-full" />}
                        </div>
                      </div>
                    ))}
                  </div>
                  )}

                  {delivery?.configured && !delivery.error && delivery.serviceable && (delivery.etd || delivery.etaDays) && (
                    <p className="text-sm font-bold text-brand-text-secondary flex items-center gap-2">
                      <Truck size={16} className="text-brand-accent" />
                      {delivery.etd ? `Estimated delivery by ${delivery.etd}` : `Estimated delivery in ${delivery.etaDays} days`}
                    </p>
                  )}
                  {delivery?.configured && !delivery.error && delivery.serviceable === false && (
                    <p className="text-sm font-bold text-brand-error">
                      Our couriers don't deliver to PIN {selectedPincode} yet. Please choose another address.
                    </p>
                  )}

                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-1 w-4 h-4 accent-brand-accent"
                      checked={notifyWhatsapp}
                      onChange={(e) => setNotifyWhatsapp(e.target.checked)}
                    />
                    <span className="text-sm text-brand-text-secondary">
                      Send order updates on WhatsApp to{' '}
                      <b>{addresses?.find((a: any) => a.id === selectedAddressId)?.phone || 'my delivery number'}</b>
                    </span>
                  </label>

                  <div className="bg-brand-accent-light p-6 rounded-brand-xl flex gap-4">
                    <Info className="text-brand-accent flex-shrink-0" size={20} />
                    <p className="text-xs text-brand-text-secondary leading-relaxed">
                      By placing this order, you agree to AlphaPowerZone's <Link to="/terms" className="text-brand-accent font-bold underline">Terms of Service</Link> and <Link to="/privacy" className="text-brand-accent font-bold underline">Privacy Policy</Link>. Your payment is secured via SSL encryption.
                    </p>
                  </div>

                  <div className="pt-8 border-t border-brand-border flex justify-between items-center">
                    <button onClick={() => setStep(1)} className="text-xs font-black uppercase tracking-widest text-brand-text-muted hover:text-brand-text-primary">
                      Go Back
                    </button>
                    <Button 
                      size="lg" 
                      onClick={handlePlaceOrder} 
                      isLoading={orderMutation.isPending}
                      className="px-12 group"
                    >
                      Place Order
                      <ArrowRight className="ml-2 w-5 h-5 transition-transform group-hover:translate-x-1" />
                    </Button>
                  </div>
                </motion.div>
              )}

              {step === 3 && orderConfirmedData && (
                <motion.div
                  key="step3"
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="text-center space-y-8"
                >
                  <div className="w-24 h-24 bg-brand-success/10 text-brand-success rounded-full flex items-center justify-center mx-auto">
                    <motion.div
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ type: 'spring', damping: 10, stiffness: 100 }}
                    >
                      <CheckCircle2 size={60} />
                    </motion.div>
                  </div>
                  
                  <div>
                    <h2 className="text-4xl font-black font-display italic uppercase tracking-tighter mb-4">Elite Order Confirmed</h2>
                    <p className="text-brand-text-secondary max-w-md mx-auto">
                      Thank you for your purchase, {user?.name}. Your order <span className="text-brand-accent font-bold font-mono">#{orderConfirmedData.id.slice(-8).toUpperCase()}</span> has been placed successfully.
                    </p>
                  </div>

                  <div className="premium-card p-8 max-w-lg mx-auto bg-brand-surface-alt">
                    <div className="flex justify-between items-center mb-6 pb-6 border-b border-brand-border">
                      <div className="text-left">
                        <p className="text-[10px] font-mono uppercase tracking-widest text-brand-text-muted">Status</p>
                        <p className="font-bold text-brand-success uppercase italic">Confirmed</p>
                      </div>
                      <div className="text-right">
                        <p className="text-[10px] font-mono uppercase tracking-widest text-brand-text-muted">Est. Delivery</p>
                        <p className="font-bold italic uppercase">{formatDeliveryEstimate()}</p>
                      </div>
                    </div>
                    
                    <div className="space-y-4">
                      {orderConfirmedData.items?.map((item: any, index: number) => (
                        <div key={`${item.product?.id}-${item.variant?.id ?? index}`} className="flex justify-between text-sm">
                          <span className="text-brand-text-secondary">{item.product.name}{item.label ? ` (${item.label})` : ''} x {item.qty}</span>
                          <span className="font-mono font-bold">{formatCurrency((item.price * item.qty))}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-4 justify-center pt-8">
                    <Button variant="secondary" onClick={() => navigate(`/orders/${orderConfirmedData.id}/tracking`)}>
                      Track Order
                    </Button>
                    <Button variant="outline" onClick={() => openInvoice(orderConfirmedData.id)}>
                      Download Invoice
                    </Button>
                    <Button variant="outline" onClick={() => navigate('/shop')}>
                      Continue Shopping
                    </Button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Sidebar Summary */}
          {step !== 3 && (
            <div className="lg:col-span-4">
              <div className="premium-card p-6 sticky top-32">
                <h3 className="text-xl font-black font-display italic uppercase tracking-tighter mb-6">Order Summary</h3>
                
                <div className="space-y-4 mb-6 max-h-60 overflow-y-auto no-scrollbar">
                  {items.map((item) => (
                    <div key={`${item.product.id}-${item.variant?.id ?? ''}`} className="flex gap-4">
                      <img src={imgUrl(item.product.images[0], 120)} alt={item.product.name} width={48} height={48} loading="lazy" className="w-12 h-12 rounded-brand-md object-cover" />
                      <div className="flex-grow">
                        <p className="text-xs font-bold uppercase tracking-tight line-clamp-1">{item.product.name}</p>
                        <p className="text-[10px] font-mono text-brand-text-muted">Qty: {item.quantity}{item.variant && variantLabel(item.variant) ? ` | ${variantLabel(item.variant)}` : ''}</p>
                      </div>
                      <span className="text-xs font-bold font-mono">₹{(linePrice(item) * item.quantity).toLocaleString('en-IN')}</span>
                    </div>
                  ))}
                </div>

                {coupon ? (
                  <div className="flex items-center justify-between gap-3 mb-4 p-3 rounded-brand-md bg-emerald-500/10 text-sm">
                    <span className="font-bold text-emerald-700">
                      {coupon.code} applied{coupon.description ? ` · ${coupon.description}` : ''}
                    </span>
                    <button type="button" onClick={() => setCoupon(null)} className="text-xs font-black uppercase text-brand-text-muted underline">
                      Remove
                    </button>
                  </div>
                ) : (
                  <form onSubmit={applyCoupon} className="flex gap-2 mb-4">
                    <input
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                      placeholder="Coupon code"
                      aria-label="Coupon code"
                      className="flex-1 min-w-0 bg-white border border-brand-border rounded-brand-md px-3 py-2 text-sm font-mono uppercase outline-none focus:border-brand-accent"
                    />
                    <button type="submit" disabled={couponBusy || !couponInput.trim()} className="px-4 rounded-brand-md bg-brand-text-primary text-white text-xs font-black uppercase tracking-widest disabled:opacity-50">
                      {couponBusy ? '…' : 'Apply'}
                    </button>
                  </form>
                )}

                {gift ? (
                  <div className="flex items-center justify-between gap-3 mb-4 p-3 rounded-brand-md bg-emerald-500/10 text-sm">
                    <span className="font-bold text-emerald-700 min-w-0">
                      Gift card ••{gift.last4} · ₹{gift.balance.toLocaleString('en-IN')} on it
                    </span>
                    <button type="button" onClick={() => setGift(null)} className="text-xs font-black uppercase text-brand-text-muted underline shrink-0">
                      Remove
                    </button>
                  </div>
                ) : (
                  <form onSubmit={applyGift} className="flex gap-2 mb-4">
                    <input
                      value={giftInput}
                      onChange={(e) => setGiftInput(e.target.value.toUpperCase())}
                      placeholder="Gift card code"
                      aria-label="Gift card code"
                      autoComplete="off"
                      className="flex-1 min-w-0 bg-white border border-brand-border rounded-brand-md px-3 py-2 text-sm font-mono uppercase outline-none focus:border-brand-accent"
                    />
                    <button type="submit" disabled={giftBusy || !giftInput.trim()} className="px-4 rounded-brand-md bg-brand-text-primary text-white text-xs font-black uppercase tracking-widest disabled:opacity-50">
                      {giftBusy ? '…' : 'Apply'}
                    </button>
                  </form>
                )}

                {pointsMax > 0 && (
                  <label className="flex items-start gap-3 mb-4 p-3 rounded-brand-md border border-brand-accent/40 bg-brand-accent/5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={usePoints}
                      onChange={(e) => setUsePoints(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-brand-accent"
                    />
                    <span className="text-sm">
                      <span className="font-bold">Use {pointsMax.toLocaleString('en-IN')} points, save ₹{pointsMax.toLocaleString('en-IN')}</span>
                      <span className="block text-xs text-brand-text-muted mt-0.5">
                        You have {(pointsQuote?.pointsBalance ?? 0).toLocaleString('en-IN')} points
                        {pointsMax < (pointsQuote?.pointsBalance ?? 0) ? ` · up to ${rewardsCfg?.maxRedeemPercent}% of an order` : ''}
                      </span>
                    </span>
                  </label>
                )}

                <div className="space-y-3 pt-6 border-t border-brand-border">
                  <div className="flex justify-between text-sm text-brand-text-secondary">
                    <span>Subtotal</span>
                    <span className="font-mono font-bold">{formatCurrency(subtotal)}</span>
                  </div>
                  {totalDiscount > 0 && (
                    <div className="flex justify-between text-sm text-emerald-500 font-bold">
                      <span>You save on MRP (already in price)</span>
                      <span className="font-mono">{formatCurrency(totalDiscount)}</span>
                    </div>
                  )}
                  {combo.comboDiscount > 0 && (
                    <div className="flex justify-between gap-4 text-sm text-emerald-600 font-bold">
                      <span>Combo savings ({combo.combos.map((c) => c.name).join(', ')})</span>
                      <span className="font-mono shrink-0">-{formatCurrency(combo.comboDiscount)}</span>
                    </div>
                  )}
                  {couponDiscount > 0 && (
                    <div className="flex justify-between text-sm text-emerald-600 font-bold">
                      <span>Coupon ({coupon?.code})</span>
                      <span className="font-mono">-{formatCurrency(couponDiscount)}</span>
                    </div>
                  )}
                  {pointsUsed > 0 && (
                    <div className="flex justify-between text-sm text-emerald-600 font-bold">
                      <span>Reward points</span>
                      <span className="font-mono">-{formatCurrency(pointsUsed)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm text-brand-text-secondary">
                    <span>Shipping</span>
                    <span className={cn("font-mono font-bold", shipping === 0 ? "text-emerald-500" : "")}>{shipping === 0 ? 'FREE' : formatCurrency(shipping)}</span>
                  </div>
                  <div className="flex justify-between text-xl font-black font-display italic uppercase tracking-tighter pt-4 border-t border-brand-border">
                    <span>Total</span>
                    <span className="font-mono not-italic">{formatCurrency(total)}</span>
                  </div>
                  {giftAmount > 0 && (
                    <>
                      <div className="flex justify-between text-sm text-emerald-600 font-bold">
                        <span>Gift card ••{gift?.last4}</span>
                        <span className="font-mono">-{formatCurrency(giftAmount)}</span>
                      </div>
                      <div className="flex justify-between text-base font-black uppercase tracking-tight">
                        <span>To pay</span>
                        <span className="font-mono">{formatCurrency(due)}</span>
                      </div>
                    </>
                  )}
                </div>

                <div className="mt-8 pt-6 border-t border-brand-border">
                  <div className="flex items-center gap-3 text-[10px] font-bold uppercase tracking-widest text-brand-text-muted">
                    <ShieldCheck className="text-brand-accent" size={16} />
                    Secure Checkout
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Checkout;
