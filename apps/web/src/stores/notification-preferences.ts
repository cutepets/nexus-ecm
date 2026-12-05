'use client';

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type NotificationTone = 'CHIME' | 'BELL' | 'LOUD' | 'DOUBLE' | 'CUSTOM';

export const NOTIFICATION_TONE_OPTIONS: ReadonlyArray<{
  value: NotificationTone;
  label: string;
  hint: string;
}> = [
  {
    value: 'CHIME',
    label: 'Chuông nhẹ',
    hint: 'Âm êm, gọn nhẹ',
  },
  {
    value: 'BELL',
    label: 'Chuông thanh',
    hint: 'Âm trong, rõ tiếng',
  },
  {
    value: 'LOUD',
    label: 'To hơn',
    hint: 'Âm lớn, nổi bật hơn',
  },
  {
    value: 'DOUBLE',
    label: '2 tiếng',
    hint: 'Kêu hai lần liên tiếp',
  },
  {
    value: 'CUSTOM',
    label: 'Tệp riêng',
    hint: 'Tệp âm thanh ≤ 2,5 MB',
  },
];

interface NotificationPreferencesState {
  soundEnabled: boolean;
  browserNotificationsEnabled: boolean;
  volume: number;
  tone: NotificationTone;
  customSoundDataUrl: string | null;
  customSoundName: string | null;
  setSoundEnabled: (enabled: boolean) => void;
  setBrowserNotificationsEnabled: (enabled: boolean) => void;
  setVolume: (volume: number) => void;
  setTone: (tone: NotificationTone) => void;
  setCustomSound: (dataUrl: string | null, name: string | null) => void;
}

export const useNotificationPreferences = create<NotificationPreferencesState>()(
  persist(
    (set) => ({
      soundEnabled: true,
      browserNotificationsEnabled: true,
      volume: 75,
      tone: 'CHIME',
      customSoundDataUrl: null,
      customSoundName: null,
      setSoundEnabled: (soundEnabled) => set({ soundEnabled }),
      setBrowserNotificationsEnabled: (browserNotificationsEnabled) =>
        set({ browserNotificationsEnabled }),
      setVolume: (volume) => set({ volume: Math.max(0, Math.min(100, volume)) }),
      setTone: (tone) => set({ tone }),
      setCustomSound: (customSoundDataUrl, customSoundName) =>
        set({ customSoundDataUrl, customSoundName }),
    }),
    {
      name: 'nexus-notification-preferences',
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
