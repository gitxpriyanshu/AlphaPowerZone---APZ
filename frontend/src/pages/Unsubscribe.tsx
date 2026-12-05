import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import axiosInstance from '@config/axiosInstance';
import SEO from '@components/layout/SEO';

/** "Stop cart (or k=reorder: running-low) reminder emails" — opened from the link at the bottom of a reminder email. */
const Unsubscribe: React.FC = () => {
  const [params] = useSearchParams();
  const [state, setState] = useState<'ask' | 'busy' | 'done' | 'error'>('ask');
  const u = params.get('u') || '';
  const t = params.get('t') || '';
  const reorder = params.get('k') === 'reorder';
  const what = reorder ? 'running-low reminder' : 'cart reminder';

  const confirm = async () => {
    setState('busy');
    try {
      await axiosInstance.post('/cart/unsubscribe', { u, t, ...(reorder && { k: 'reorder' }) }, { silent: true });
      setState('done');
    } catch {
      setState('error');
    }
  };

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-6 pt-28 pb-16">
      <SEO title="Email preferences" noindex />
      <div className="max-w-md w-full text-center space-y-5">
        {state === 'done' ? (
          <>
            <h1 className="text-2xl font-black uppercase tracking-tight">Done</h1>
            <p className="text-sm text-brand-text-secondary">You won't get {what} emails any more. Order updates (confirmation, shipping, delivery) still come as usual.</p>
            <p className="text-xs text-brand-text-muted">Changed your mind? Turn them back on in <Link to="/profile?tab=messages" className="underline">Profile → Messages</Link>.</p>
          </>
        ) : state === 'error' || !u || !t ? (
          <>
            <h1 className="text-2xl font-black uppercase tracking-tight">Link not valid</h1>
            <p className="text-sm text-brand-text-secondary">This link is incomplete or expired. You can switch reminders off in <Link to="/profile?tab=messages" className="underline">Profile → Messages</Link>.</p>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-black uppercase tracking-tight">Stop {reorder ? 'running-low' : 'cart'} reminders?</h1>
            <p className="text-sm text-brand-text-secondary">{reorder ? "We'll stop emailing you when your supplements are likely running low." : "We'll stop emailing you when you leave items in your cart."} Order updates are not affected.</p>
            <button
              onClick={confirm}
              disabled={state === 'busy'}
              className="w-full bg-brand-text-primary text-white rounded-brand-xl py-3.5 text-[11px] font-black uppercase tracking-widest disabled:opacity-60"
            >
              {state === 'busy' ? 'Saving…' : 'Yes, stop these emails'}
            </button>
          </>
        )}
      </div>
    </div>
  );
};

export default Unsubscribe;
