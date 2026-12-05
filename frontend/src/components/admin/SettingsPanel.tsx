import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { FiUser, FiLock, FiCheckCircle, FiAlertCircle, FiUsers, FiActivity } from 'react-icons/fi';
import axiosInstance from '@config/axiosInstance';

type Status = Record<string, boolean>;

const SERVICES: { key: string; label: string; off: string }[] = [
  { key: 'onlinePayments', label: 'Online payments (Razorpay)', off: 'Only Cash on Delivery works until Razorpay keys are added.' },
  { key: 'email', label: 'Customer emails (SMTP)', off: 'Order, reset-password and back-in-stock emails are not sent.' },
  { key: 'ownerOrderAlerts', label: 'New-order email to you', off: 'Set OWNER_NOTIFY_EMAIL to get an email for every order.' },
  { key: 'smsLoginCodes', label: 'Mobile OTP login (MSG91 SMS)', off: 'Customers can only log in with email and password.' },
  { key: 'whatsapp', label: 'WhatsApp updates (MSG91)', off: 'Order updates go by email only.' },
  { key: 'shipping', label: 'Courier (Shiprocket)', off: 'Book shipments by hand; tracking is not automatic.' },
  { key: 'imageUploads', label: 'Photo uploads (Cloudinary)', off: 'Paste image links instead of uploading.' },
  { key: 'gstInvoices', label: 'GST tax invoices', off: 'Invoices print as "Order Receipt" until SELLER_GSTIN and SELLER_STATE are set.' },
  { key: 'aiFitnessPlans', label: 'AI fitness plans', off: 'The Fitness AI page cannot make plans.' },
  { key: 'errorMonitoring', label: 'Error alerts (Sentry)', off: 'Server errors are only in the Render logs.' },
  { key: 'sharedCache', label: 'Shared cache (Redis)', off: 'Fine on one server. Needed when you run 2+ servers.' },
];

/** Settings: who is logged in, change password, and which outside services are switched on. */
const SettingsPanel: React.FC<{
  admin: { name?: string; email?: string; roleLabel?: string } | null;
  onChangePassword: () => void;
  onOpen: (tab: string) => void;
}> = ({ admin, onChangePassword, onOpen }) => {
  const { data: status, isLoading } = useQuery<Status>({
    queryKey: ['owner-setup-status'],
    queryFn: async () => (await axiosInstance.get('/owners/setup-status')).data.data,
    staleTime: 60_000,
  });

  const on = SERVICES.filter((s) => status?.[s.key]).length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8">
      <div className="space-y-6">
        <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-5 sm:p-8">
          <div className="flex items-center gap-3 mb-6">
            <div className="p-3 bg-brand-accent/10 rounded-brand-xl text-brand-accent"><FiUser className="w-5 h-5" /></div>
            <h3 className="text-lg font-black uppercase tracking-tight">Your account</h3>
          </div>
          <dl className="space-y-4 text-sm">
            <div><dt className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted">Name</dt><dd className="font-bold">{admin?.name || '–'}</dd></div>
            <div><dt className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted">Email</dt><dd className="font-bold break-all">{admin?.email || '–'}</dd></div>
            <div><dt className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted">Role</dt><dd className="font-bold">{admin?.roleLabel || 'Owner'}</dd></div>
          </dl>
          <button
            onClick={onChangePassword}
            className="mt-6 w-full flex items-center justify-center gap-2 py-3 border border-brand-border rounded-brand-xl text-xs font-black uppercase tracking-widest hover:border-brand-accent hover:text-brand-accent transition-all"
          >
            <FiLock /> Change password
          </button>
        </div>
        <div className="bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-5 sm:p-8 space-y-3">
          <button onClick={() => onOpen('staff')} className="w-full flex items-center gap-3 p-3 rounded-brand-xl hover:bg-brand-background/50 text-left">
            <FiUsers className="text-brand-accent" /> <span className="text-sm font-bold">Staff and permissions</span>
          </button>
          <button onClick={() => onOpen('activity')} className="w-full flex items-center gap-3 p-3 rounded-brand-xl hover:bg-brand-background/50 text-left">
            <FiActivity className="text-brand-accent" /> <span className="text-sm font-bold">Activity log (who changed what)</span>
          </button>
        </div>
      </div>

      <div className="lg:col-span-2 bg-brand-surface-alt/30 border border-brand-border rounded-brand-3xl p-5 sm:p-8">
        <div className="flex flex-wrap items-end justify-between gap-2 mb-6">
          <div>
            <h3 className="text-lg font-black uppercase tracking-tight">Store setup</h3>
            <p className="text-xs text-brand-text-muted mt-1">Services are switched on with settings on the server (Render → Environment). See docs/launch-checklist.md.</p>
          </div>
          {!isLoading && <span className="text-xs font-black text-brand-text-muted">{on} of {SERVICES.length} on</span>}
        </div>
        {isLoading ? (
          <p className="text-sm text-brand-text-muted">Checking…</p>
        ) : (
          <ul className="divide-y divide-brand-border">
            {SERVICES.map((s) => {
              const ok = !!status?.[s.key];
              return (
                <li key={s.key} className="py-3 flex items-start gap-3">
                  {ok ? <FiCheckCircle className="mt-0.5 text-emerald-500 shrink-0" /> : <FiAlertCircle className="mt-0.5 text-amber-500 shrink-0" />}
                  <div className="min-w-0">
                    <p className="text-sm font-bold">{s.label} <span className={ok ? 'text-emerald-500' : 'text-amber-500'}>· {ok ? 'On' : 'Off'}</span></p>
                    {!ok && <p className="text-xs text-brand-text-muted">{s.off}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
};

export default SettingsPanel;
