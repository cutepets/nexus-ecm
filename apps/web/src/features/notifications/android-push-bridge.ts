'use client';

import { api } from '@/lib/api-client';
import { getNativeAppInfo, getPushBridgePlugin, type NativePushStatus } from '@/lib/mobile-app';

const LAST_FCM_TOKEN_KEY = 'nexus-android-fcm-token';

export interface ServerPushStatus {
  webPushEnabled: boolean;
  fcmEnabled: boolean;
}

export interface ServerTestPushResult {
  fcm: {
    fcmEnabled: boolean;
    sent: number;
    removed: number;
    failed: number;
    message: string;
  };
  webPush: {
    enabled: boolean;
    sent: number;
    removed: number;
    failed: number;
  };
  sentTotal: number;
}

function readStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(LAST_FCM_TOKEN_KEY)?.trim() || null;
  } catch {
    return null;
  }
}

function writeStoredToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.localStorage.setItem(LAST_FCM_TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(LAST_FCM_TOKEN_KEY);
    }
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

export async function fetchServerPushStatus(): Promise<ServerPushStatus> {
  const { data } = await api.get<ServerPushStatus>('/push/status', {
    skipRolePreview: true,
  });
  return data;
}

export async function registerAndroidFcmToken(
  token: string,
  status?: Partial<NativePushStatus>,
): Promise<{ registered: boolean; fcmEnabled: boolean }> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    return { registered: false, fcmEnabled: false };
  }

  const appInfo = await getNativeAppInfo().catch(() => null);
  const { data } = await api.post<{ registered: boolean; fcmEnabled: boolean }>(
    '/push/devices',
    {
      token: cleanToken,
      platform: 'ANDROID_FCM',
      appId: appInfo?.appId === 'com.petshophanoi.pos' ? 'cutepets-sapo' : 'nexus-ecm',
      appVersion: appInfo?.versionName ?? undefined,
      deviceModel: status?.model || undefined,
      manufacturer: status?.manufacturer || undefined,
      osVersion: status?.osVersion || undefined,
    },
    { skipRolePreview: true },
  );
  writeStoredToken(cleanToken);
  return data;
}

/**
 * Syncs the current Android device's FCM token with `/api/v1/push/devices`.
 * Safe no-op on web browsers and when Firebase is not configured on Android.
 */
export async function syncAndroidFcmToken(): Promise<{
  synced: boolean;
  fcmConfigured: boolean;
  token: string | null;
}> {
  const plugin = getPushBridgePlugin();
  if (!plugin) {
    return { synced: false, fcmConfigured: false, token: null };
  }

  try {
    const status = await plugin.getPushStatus();
    if (!status.fcmConfigured || !status.token) {
      return { synced: false, fcmConfigured: status.fcmConfigured, token: null };
    }
    await registerAndroidFcmToken(status.token, status);
    return { synced: true, fcmConfigured: true, token: status.token };
  } catch {
    return { synced: false, fcmConfigured: false, token: null };
  }
}

/**
 * Unregisters the Android device FCM token on logout.
 * Safe no-op on browsers or when no token was registered.
 */
export async function unregisterAndroidFcmToken(): Promise<void> {
  const plugin = getPushBridgePlugin();
  let token = readStoredToken();
  if (!token && plugin) {
    try {
      const res = await plugin.getFcmToken();
      token = res.token?.trim() || null;
    } catch {
      token = null;
    }
  }

  if (token) {
    await api
      .delete('/push/devices', {
        data: { token },
        skipRolePreview: true,
      })
      .catch(() => undefined);
  }
  writeStoredToken(null);
}

export async function sendServerTestPush(token?: string | null): Promise<ServerTestPushResult> {
  const { data } = await api.post<ServerTestPushResult>('/push/test', token ? { token } : {}, {
    skipRolePreview: true,
  });
  return data;
}
