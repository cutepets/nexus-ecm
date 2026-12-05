import type { NotificationTone } from '@/stores/notification-preferences';

export const MAX_CUSTOM_SOUND_BYTES = 2_500_000;

export type AudioContextConstructor = new () => AudioContext;

export function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === 'undefined') return null;
  const supported = window as typeof window & {
    webkitAudioContext?: AudioContextConstructor;
  };
  return window.AudioContext ?? supported.webkitAudioContext ?? null;
}

/** Plays a synthesized notification tone. Volume is a user-facing 0–100 value. */
export function playNotificationTone(
  context: AudioContext | null,
  tone: NotificationTone,
  volume: number,
) {
  if (!context || volume <= 0) return;

  if (context.state === 'suspended') {
    void context.resume().catch(() => undefined);
  }

  const start = context.currentTime;
  const normalizedVol = Math.max(0.05, Math.min(1, volume / 100));

  if (tone === 'LOUD') {
    // Louder, fuller dual-harmonic alert tone so it stands out clearly from standard chimes
    const masterGain = context.createGain();
    const peak = Math.min(0.85, Math.max(0.12, normalizedVol * 0.78));
    masterGain.gain.setValueAtTime(0.001, start);
    masterGain.gain.linearRampToValueAtTime(peak, start + 0.015);
    masterGain.gain.setValueAtTime(peak * 0.9, start + 0.22);
    masterGain.gain.exponentialRampToValueAtTime(0.001, start + 0.52);
    masterGain.connect(context.destination);

    const osc1 = context.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(987.77, start);
    osc1.frequency.setValueAtTime(1318.51, start + 0.14);
    osc1.connect(masterGain);

    const osc2 = context.createOscillator();
    const harmonicGain = context.createGain();
    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(1479.98, start);
    osc2.frequency.setValueAtTime(1975.53, start + 0.14);
    harmonicGain.gain.setValueAtTime(0.28, start);
    osc2.connect(harmonicGain);
    harmonicGain.connect(masterGain);

    osc1.start(start);
    osc2.start(start);
    osc1.stop(start + 0.54);
    osc2.stop(start + 0.54);
    return;
  }

  if (tone === 'DOUBLE') {
    // Two distinct consecutive chimes separated by ~200ms
    const schedulePulse = (offsetSeconds: number, fromHz: number, toHz: number) => {
      const pulseStart = start + offsetSeconds;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const peak = Math.min(0.65, Math.max(0.08, normalizedVol * 0.52));

      oscillator.type = 'triangle';
      oscillator.frequency.setValueAtTime(fromHz, pulseStart);
      oscillator.frequency.exponentialRampToValueAtTime(toHz, pulseStart + 0.08);

      gain.gain.setValueAtTime(0.001, pulseStart);
      gain.gain.linearRampToValueAtTime(peak, pulseStart + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, pulseStart + 0.14);

      oscillator.connect(gain).connect(context.destination);
      oscillator.start(pulseStart);
      oscillator.stop(pulseStart + 0.15);
    };

    schedulePulse(0, 880, 1174.66);
    schedulePulse(0.2, 1046.5, 1396.91);
    return;
  }

  const isBell = tone === 'BELL';
  const peak = Math.max(
    0.0001,
    Math.min(isBell ? 0.32 : 0.24, normalizedVol * (isBell ? 0.32 : 0.24)),
  );
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  const duration = isBell ? 0.9 : 0.68;

  oscillator.type = isBell ? 'triangle' : 'sine';
  oscillator.frequency.setValueAtTime(isBell ? 988 : 784, start);
  oscillator.frequency.setValueAtTime(isBell ? 1_318 : 1_047, start + 0.24);
  if (isBell) oscillator.frequency.setValueAtTime(988, start + 0.49);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.025);
  gain.gain.exponentialRampToValueAtTime(peak * 0.72, start + 0.18);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.03);
}

export function playNotificationAudio(dataUrl: string | null, volume: number) {
  if (!dataUrl || volume <= 0 || typeof Audio === 'undefined') return;
  const audio = new Audio(dataUrl);
  audio.volume = Math.max(0, Math.min(1, volume / 100));
  void audio.play().catch(() => undefined);
}

/** Plays a live preview for any selected notification tone. Returns false if playback could not start. */
export function previewNotificationSound(options: {
  tone: NotificationTone;
  volume: number;
  customSoundDataUrl?: string | null;
}): boolean {
  const { tone, volume, customSoundDataUrl } = options;
  if (volume <= 0) return false;

  if (tone === 'CUSTOM') {
    if (!customSoundDataUrl) return false;
    playNotificationAudio(customSoundDataUrl, volume);
    return true;
  }

  const AudioContextCtor = getAudioContextConstructor();
  if (!AudioContextCtor) return false;

  try {
    const context = new AudioContextCtor();
    void context.resume().catch(() => undefined);
    playNotificationTone(context, tone, volume);
    window.setTimeout(() => void context.close().catch(() => undefined), 1_200);
    return true;
  } catch {
    return false;
  }
}
