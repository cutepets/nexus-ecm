'use client';

import { useEffect } from 'react';
import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import {
  DEFAULT_MOBILE_NAV_SLOTS,
  normalizeLegacyMobileNavSlotId,
  sanitizeMobileBottomNavSlots,
  type MobileBottomNavSlots,
} from '@/components/layout/mobile-bottom-nav.config';

function mapLegacyUserSlots(slots: readonly string[]): string[] {
  return slots.map((slot) =>
    typeof slot === 'string' ? normalizeLegacyMobileNavSlotId(slot) : '',
  );
}

export const MOBILE_BOTTOM_NAV_STORAGE_KEY = 'nexus-mobile-bottom-nav-storage';

const lazyLocalStorage: StateStorage = {
  getItem: (name) => {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return null;
    try {
      return window.localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
    try {
      window.localStorage.setItem(name, value);
    } catch {
      // Ignore storage quota / privacy mode failures.
    }
  },
  removeItem: (name) => {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
    try {
      window.localStorage.removeItem(name);
    } catch {
      // Ignore storage removal failures.
    }
  },
};

export interface MobileBottomNavState {
  slotsByUserId: Record<string, MobileBottomNavSlots>;
  hasHydrated: boolean;
  setHasHydrated: (hydrated: boolean) => void;
  setUserSlots: (userId: string | null | undefined, slots: readonly string[]) => void;
  resetUserSlots: (userId: string | null | undefined) => void;
}

export const useMobileBottomNavStore = create<MobileBottomNavState>()(
  persist(
    (set) => ({
      slotsByUserId: {},
      hasHydrated: false,
      setHasHydrated: (hydrated) => set({ hasHydrated: hydrated }),
      setUserSlots: (userId, slots) => {
        const key = userId?.trim();
        if (!key) return;
        const nextSlots = sanitizeMobileBottomNavSlots(mapLegacyUserSlots(slots));
        set((state) => ({
          hasHydrated: true,
          slotsByUserId: {
            ...state.slotsByUserId,
            [key]: nextSlots,
          },
        }));
      },
      resetUserSlots: (userId) => {
        const key = userId?.trim();
        if (!key) return;
        set((state) => {
          const next = { ...state.slotsByUserId };
          delete next[key];
          return {
            hasHydrated: true,
            slotsByUserId: next,
          };
        });
      },
    }),
    {
      name: MOBILE_BOTTOM_NAV_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => lazyLocalStorage),
      // 2-layer hydration guard: SSR and first client render always read DEFAULT_MOBILE_NAV_SLOTS.
      skipHydration: true,
      partialize: (state) => ({ slotsByUserId: state.slotsByUserId }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        const sanitized: Record<string, MobileBottomNavSlots> = {};
        for (const [uid, rawSlots] of Object.entries(state.slotsByUserId ?? {})) {
          const normalizedUid = uid.trim();
          if (normalizedUid) {
            sanitized[normalizedUid] = sanitizeMobileBottomNavSlots(
              Array.isArray(rawSlots) ? mapLegacyUserSlots(rawSlots) : rawSlots,
            );
          }
        }
        state.slotsByUserId = sanitized;
        state.setHasHydrated(true);
      },
    },
  ),
);

export function getEffectiveUserMobileNavSlots(
  state: Pick<MobileBottomNavState, 'slotsByUserId' | 'hasHydrated'>,
  userId: string | null | undefined,
): MobileBottomNavSlots {
  const key = userId?.trim();
  if (!state.hasHydrated || !key) {
    return DEFAULT_MOBILE_NAV_SLOTS;
  }
  const saved = state.slotsByUserId[key];
  if (!saved) return DEFAULT_MOBILE_NAV_SLOTS;
  return sanitizeMobileBottomNavSlots(mapLegacyUserSlots(saved));
}

export function useMobileBottomNavSlots(userId: string | null | undefined): MobileBottomNavSlots {
  const hasHydrated = useMobileBottomNavStore((state) => state.hasHydrated);
  const slotsByUserId = useMobileBottomNavStore((state) => state.slotsByUserId);

  useEffect(() => {
    if (useMobileBottomNavStore.getState().hasHydrated) return;
    void Promise.resolve(useMobileBottomNavStore.persist.rehydrate())
      .catch(() => {
        useMobileBottomNavStore.persist.clearStorage();
      })
      .finally(() => {
        if (!useMobileBottomNavStore.getState().hasHydrated) {
          useMobileBottomNavStore.getState().setHasHydrated(true);
        }
      });
  }, []);

  return getEffectiveUserMobileNavSlots({ hasHydrated, slotsByUserId }, userId);
}
