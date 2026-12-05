import React, { useState } from 'react';
import toast from 'react-hot-toast';
import axiosInstance from '../../config/axiosInstance';

/** Refund a cancelled or returned-to-origin prepaid order (Razorpay, or manual UPI/bank with a reference). */
const OrderRefundBox: React.FC<{ order: any; onChanged: () => void }> = ({ order, onChanged }) => {
  const [busy, setBusy] = useState(false);
  const show = order.paymentStatus === 'PAID' && ['CANCELLED', 'RTO'].includes(order.status) && order.paymentMethod !== 'EXCHANGE';
  if (!show) return null;
  const online = order.paymentMethod === 'ONLINE' && order.razorpayPaymentId;
  // A gift-card part is never refunded as money: it goes back on the card when the order is closed.
  const gift = Number(order.giftCardAmount || 0);
  const money = Math.max(0, Math.round((order.total - gift) * 100) / 100);
  if (money <= 0) {
    return (
      <div className="p-4 border border-emerald-500/40 bg-emerald-500/5 rounded-brand-2xl">
        <p className="text-[11px] font-black">Paid fully by gift card. Mark the order Cancelled to put ₹{gift} back on the card.</p>
      </div>
    );
  }

  const refund = async () => {
    let body: any;
    if (online) {
      if (!window.confirm(`Refund ₹${money} to the customer's original payment via Razorpay?`)) return;
      body = { method: 'RAZORPAY' };
    } else {
      const reference = window.prompt(`Send ₹${money} to the customer by UPI/bank first, then enter the reference (UTR):`);
      if (!reference) return;
      body = { method: 'MANUAL', reference };
    }
    setBusy(true);
    try {
      await axiosInstance.post(`/orders/${order.id}/refund`, body);
      toast.success('Refund recorded');
      onChanged();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Refund failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 border border-emerald-500/40 bg-emerald-500/5 rounded-brand-2xl flex flex-wrap items-center justify-between gap-3">
      <p className="text-[11px] font-black">
        This order was paid but is {order.status.toLowerCase()}. Refund ₹{money}.
        {gift > 0 && <span className="block font-medium text-brand-text-secondary mt-0.5">The ₹{gift} paid by gift card goes back on the card by itself.</span>}
      </p>
      <button disabled={busy} onClick={refund} className="px-4 py-2 rounded-brand-xl bg-emerald-600 text-white text-[10px] font-black uppercase tracking-widest disabled:opacity-50">
        {busy ? 'Refunding…' : online ? 'Refund via Razorpay' : 'Record manual refund'}
      </button>
    </div>
  );
};

export default OrderRefundBox;
