import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';
import { useAuthStore } from '@store/authStore';

export type RewardsConfig = {
  enabled: boolean;
  earnPercent: number;
  maxRedeemPercent: number;
  friendPoints: number;
  referrerPoints: number;
  referralMinOrder: number;
  returnWindowDays: number;
};

/** Is the points programme on, and its numbers (cached; the shop shows these in a few places). */
export const useRewardsConfig = () =>
  useQuery<RewardsConfig>({
    queryKey: ['rewards-config'],
    queryFn: async () => (await axiosInstance.get('/rewards/config', { silent: true })).data.data,
    staleTime: 5 * 60_000,
    retry: false,
  });

/** Points a price earns (whole points, 1 point = ₹1). */
export const pointsOn = (amount: number, cfg?: RewardsConfig) => (cfg?.enabled ? Math.floor((amount * cfg.earnPercent) / 100) : 0);

const REF_KEY = 'apz-ref';
const REF_DAYS = 30;

/** The invite code this browser arrived with (kept 30 days), if any. */
export const storedReferral = (): string | null => {
  try {
    const raw = JSON.parse(localStorage.getItem(REF_KEY) || 'null');
    if (!raw?.code || Date.now() - raw.at > REF_DAYS * 86_400_000) return null;
    return String(raw.code);
  } catch {
    return null;
  }
};
const clearReferral = () => localStorage.removeItem(REF_KEY);

/**
 * "Invite a friend": remember `?ref=CODE` from the link, and once the visitor has an account,
 * add the code to it (only works for new accounts; the server decides).
 */
export const ReferralCapture = () => {
  const location = useLocation();
  const { isAuthenticated } = useAuthStore();
  const { data: cfg } = useRewardsConfig();
  const qc = useQueryClient();
  const trying = useRef(false);
  const welcomed = useRef(false);
  const refInUrl = new URLSearchParams(location.search).get('ref');
  const validRef = !!refInUrl && /^[A-Za-z0-9]{3,20}$/.test(refInUrl);

  // 1) Arriving from a friend's link: remember the code.
  useEffect(() => {
    if (validRef) localStorage.setItem(REF_KEY, JSON.stringify({ code: refInUrl!.toUpperCase(), at: Date.now() }));
  }, [validRef, refInUrl]);

  // ...and say what it's worth, once the store's numbers have loaded.
  useEffect(() => {
    if (!validRef || welcomed.current || isAuthenticated || !cfg?.enabled || cfg.friendPoints <= 0) return;
    welcomed.current = true;
    toast.success(`Your friend sent you ₹${cfg.friendPoints} in points. Create an account to get them.`, { id: 'ref-welcome', duration: 6000 });
  }, [validRef, isAuthenticated, cfg?.enabled, cfg?.friendPoints]);

  // 2) Signed in (new account): claim it once.
  useEffect(() => {
    const code = storedReferral();
    if (!isAuthenticated || !code || !cfg?.enabled || trying.current) return;
    trying.current = true;
    axiosInstance
      .post('/rewards/referral', { code }, { silent: true })
      .then(({ data }) => {
        clearReferral();
        qc.invalidateQueries({ queryKey: ['my-rewards'] });
        if (data.data.points > 0) toast.success(`₹${data.data.points} in points added, from ${data.data.friendName}'s invite!`, { duration: 6000 });
      })
      .catch((e) => {
        // Not a new account, own code, etc.: forget it. Network trouble: try again next time.
        if (e?.response?.status && e.response.status !== 429) clearReferral();
      })
      .finally(() => {
        trying.current = false;
      });
  }, [isAuthenticated, cfg?.enabled, qc]);

  return null;
};
