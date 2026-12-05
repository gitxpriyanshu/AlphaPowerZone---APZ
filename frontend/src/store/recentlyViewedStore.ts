import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

/** Products this shopper opened on this device, newest first (ids only; details are fetched fresh). */
const MAX = 20;

interface RecentlyViewedState {
  ids: string[];
  add: (id: string) => void;
  /** Drop ids the shop no longer shows (hidden or deleted products). */
  keepOnly: (ids: string[]) => void;
  clear: () => void;
}

export const useRecentlyViewedStore = create<RecentlyViewedState>()(
  persist(
    (set, get) => ({
      ids: [],
      add: (id) => {
        if (get().ids[0] === id) return;
        set({ ids: [id, ...get().ids.filter((x) => x !== id)].slice(0, MAX) });
      },
      keepOnly: (keep) => set({ ids: get().ids.filter((id) => keep.includes(id)) }),
      clear: () => set({ ids: [] }),
    }),
    { name: 'apz-recently-viewed', storage: createJSONStorage(() => localStorage) }
  )
);
