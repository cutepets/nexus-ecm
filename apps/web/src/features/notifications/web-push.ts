'use client';

import { api } from '@/lib/api-client';

export interface PushPublicKeyResponse {
  enabled: boolean;
  publicKey: string | null;
}

export interface PushEnvironmentInfo {
  isIos: boolean;
  isStandalone: boolean;
  isSecureContext: boolean;
  supportsServiceWorker: boolean;
  supportsPushManager: boolean;
  supportsNotifications: boolean;
  permission: NotificationPermission | 'unsupported';
  needsHomeScreenInstall: boolean;
  isSupported: boolean;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const trimmed = base64String.trim();
  const padding = '='.repeat((4 - (trimmed.length % 4)) % 4);
  const base64 = (trimmed + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

export function detectPushEnvironment(
  win: typeof window | undefined = typeof window !== 'undefined' ? window : undefined,
): PushEnvironmentInfo {
  if (!win) {
    return {
      isIos: false,
      isStandalone: false,
      isSecureContext: false,
      supportsServiceWorker: false,
      supportsPushManager: false,
      supportsNotifications: false,
      permission: 'unsupported',
      needsHomeScreenInstall: false,
      isSupported: false,
    };
  }

  const nav = win.navigator as Navigator & { standalone?: boolean };
  const ua = nav.userAgent ?? '';
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (nav.platform === 'MacIntel' &&
      typeof nav.maxTouchPoints === 'number' &&
      nav.maxTouchPoints > 1);

  const isStandalone =
    nav.standalone === true ||
    (typeof win.matchMedia === 'function' && win.matchMedia('(display-mode: standalone)').matches);

  const isSecureContext = Boolean(win.isSecureContext);
  const supportsServiceWorker = 'serviceWorker' in nav;
  const supportsPushManager = 'PushManager' in win;
  const supportsNotifications = 'Notification' in win;
  const permission: NotificationPermission | 'unsupported' = supportsNotifications
    ? win.Notification.permission
    : 'unsupported';

  const needsHomeScreenInstall = isIos && !isStandalone;
  const isSupported =
    isSecureContext &&
    supportsServiceWorker &&
    supportsPushManager &&
    supportsNotifications &&
    !needsHomeScreenInstall;

  return {
    isIos,
    isStandalone,
    isSecureContext,
    supportsServiceWorker,
    supportsPushManager,
    supportsNotifications,
    permission,
    needsHomeScreenInstall,
    isSupported,
  };
}

export async function fetchPushPublicKey(): Promise<PushPublicKeyResponse> {
  const { data } = await api.get<PushPublicKeyResponse>('/push/public-key', {
    skipRolePreview: true,
  });
  return {
    enabled: Boolean(data?.enabled && data?.publicKey),
    publicKey: data?.publicKey ?? null,
  };
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    if (!registration?.pushManager) return null;
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function registerPushServiceWorker(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register('/sw.js', {
    scope: '/',
    updateViaCache: 'none',
  });
  return navigator.serviceWorker.ready;
}

/**
 * Subscribe this device to Web Push.
 * MUST be invoked directly inside a user tap/click handler so iOS WebKit
 * allows `Notification.requestPermission()`.
 */
export async function subscribeCurrentDevice(publicKey: string): Promise<PushSubscription> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    throw new Error('Trình duyệt không hỗ trợ thông báo đẩy.');
  }

  const permission =
    window.Notification.permission === 'granted'
      ? 'granted'
      : await window.Notification.requestPermission();

  if (permission !== 'granted') {
    throw new Error('PERMISSION_DENIED');
  }

  const registration = await registerPushServiceWorker();
  const applicationServerKey = urlBase64ToUint8Array(publicKey);
  let subscription = await registration.pushManager.getSubscription();

  if (subscription?.options?.applicationServerKey) {
    const existingBytes = new Uint8Array(subscription.options.applicationServerKey);
    const matches =
      existingBytes.length === applicationServerKey.length &&
      existingBytes.every((byte, idx) => byte === applicationServerKey[idx]);
    if (!matches) {
      await subscription.unsubscribe().catch(() => undefined);
      subscription = null;
    }
  }

  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    });
  }

  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!json.endpoint || !p256dh || !auth) {
    throw new Error('Không đọc được khóa đăng ký thông báo của thiết bị.');
  }

  await api.post(
    '/push/subscribe',
    {
      endpoint: json.endpoint,
      keys: { p256dh, auth },
      userAgent: navigator.userAgent,
    },
    { skipRolePreview: true },
  );

  return subscription;
}

export async function unsubscribeCurrentDevice(): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  const subscription = await getExistingPushSubscription();
  if (!subscription) return;

  const endpoint = subscription.endpoint;
  try {
    await api.delete('/push/subscribe', {
      params: { endpoint },
      data: { endpoint },
      skipRolePreview: true,
    });
  } finally {
    await subscription.unsubscribe().catch(() => undefined);
    syncAppBadge(0);
  }
}

export function syncAppBadge(unreadCount: number | null | undefined): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & {
    setAppBadge?: (contents?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  const safeCount =
    typeof unreadCount === 'number' && Number.isFinite(unreadCount)
      ? Math.max(0, Math.floor(unreadCount))
      : 0;
  try {
    if (safeCount > 0 && typeof nav.setAppBadge === 'function') {
      void nav.setAppBadge(safeCount).catch(() => undefined);
    } else if (safeCount === 0 && typeof nav.clearAppBadge === 'function') {
      void nav.clearAppBadge().catch(() => undefined);
    }
  } catch {
    // Ignore unsupported badge API errors.
  }
}
