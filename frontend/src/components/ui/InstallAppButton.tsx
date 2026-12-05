import React from 'react';
import toast from 'react-hot-toast';
import { FiDownload } from 'react-icons/fi';
import { useInstallPrompt } from '@hooks/useInstallPrompt';
import { cn } from '@utils/cn';

/** "Install app" — shown only when the phone/browser can install the site and it isn't installed yet. */
const InstallAppButton: React.FC<{ className?: string }> = ({ className }) => {
  const { canInstall, showIosHint, install } = useInstallPrompt();
  if (!canInstall && !showIosHint) return null;

  const onClick = async () => {
    if (canInstall) {
      if (await install()) toast.success('APZ app added to your home screen');
      return;
    }
    toast('On iPhone: tap the Share button, then "Add to Home Screen".', { duration: 6000, icon: '📲' });
  };

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'w-full flex items-center justify-center gap-2 border border-brand-border rounded-brand-xl py-3 text-[11px] font-black uppercase tracking-widest hover:border-brand-accent hover:text-brand-accent transition-colors',
        className
      )}
    >
      <FiDownload size={14} /> Install the APZ app
    </button>
  );
};

export default InstallAppButton;
