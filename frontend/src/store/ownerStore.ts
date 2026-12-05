import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export type StaffRole = 'OWNER' | 'MANAGER' | 'PACKER' | 'SUPPORT';
export type Permission = 'catalog' | 'costs' | 'orders' | 'shipping' | 'returns' | 'refunds' | 'coupons' | 'customers' | 'reports' | 'staff';

interface Owner {
  id: string;
  name: string;
  email: string;
  role: 'owner' | 'admin';
  /** Staff role and what it may do (from the server; older sessions may not have them). */
  staffRole?: StaffRole;
  roleLabel?: string;
  permissions?: Permission[];
  mustChangePassword?: boolean;
}

interface OwnerState {
  owner: Owner | null;
  token: string | null;
  isAuthenticated: boolean;
  setOwner: (owner: Owner, token: string) => void;
  updateOwner: (patch: Partial<Owner>) => void;
  can: (perm: Permission) => boolean;
  logout: () => void;
}

export const useOwnerStore = create<OwnerState>()(
  persist(
    (set, get) => ({
      owner: null,
      token: null,
      isAuthenticated: false,
      setOwner: (owner, token) => {
        localStorage.setItem('apz_owner_token', token);
        set({ owner, token, isAuthenticated: true });
      },
      updateOwner: (patch) => set((s) => ({ owner: s.owner ? { ...s.owner, ...patch } : s.owner })),
      // Sessions from before staff roles have no permission list: treat them as the owner
      // (the server still enforces the real role on every request).
      can: (perm) => {
        const o = get().owner;
        return !!o && (!o.permissions || o.permissions.includes(perm));
      },
      logout: () => {
        localStorage.removeItem('apz_owner_token');
        set({ owner: null, token: null, isAuthenticated: false });
        window.location.href = '/owner/login';
      },
    }),
    {
      name: 'apz-owner-storage',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
