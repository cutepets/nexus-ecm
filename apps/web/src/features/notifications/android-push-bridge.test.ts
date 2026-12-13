import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushBridgePluginHandle } from '@/lib/mobile-app';

const { postMock, deleteMock, getMock } = vi.hoisted(() => ({
  postMock: vi.fn(),
  deleteMock: vi.fn(),
  getMock: vi.fn(),
}));

vi.mock('@/lib/api-client', () => ({
  api: {
    get: getMock,
    post: postMock,
    delete: deleteMock,
  },
}));

import { syncAndroidFcmToken, unregisterAndroidFcmToken } from './android-push-bridge';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

function installFakeWindow(plugins?: {
  PushBridge?: PushBridgePluginHandle;
  OtaUpdater?: {
    getAppInfo: () => Promise<{
      appId: string;
      versionName: string;
      versionCode: number;
      platform: 'android';
    }>;
  };
}) {
  const storage = createMemoryStorage();
  const fakeWindow = {
    localStorage: storage,
    navigator: { userAgent: 'NexusECMApp/1.0.0 (1)' },
    ...(plugins ? { Capacitor: { Plugins: plugins } } : {}),
  };
  vi.stubGlobal('window', fakeWindow);
  return storage;
}

describe('android-push-bridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installFakeWindow(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('no-ops cleanly when running outside native Android shell', async () => {
    const result = await syncAndroidFcmToken();
    expect(result).toEqual({ synced: false, fcmConfigured: false, token: null });
    expect(postMock).not.toHaveBeenCalled();
  });

  it('registers real FCM token with device metadata and unregisters it on logout', async () => {
    const fcmToken = 'fcm-real-token-1234567890abcdef';
    const pushBridge: PushBridgePluginHandle = {
      getPushStatus: vi.fn().mockResolvedValue({
        fcmConfigured: true,
        token: fcmToken,
        notificationsGranted: true,
        batteryOptimizationIgnored: true,
        sdkInt: 34,
        manufacturer: 'Samsung',
        model: 'SM-S918B',
        osVersion: '14',
        oemVendor: 'SAMSUNG',
        oemTitle: 'Samsung',
        oemSteps: [],
        hasOemAutostartScreen: false,
        channels: [],
      }),
      requestNotificationPermission: vi.fn(),
      getFcmToken: vi.fn().mockResolvedValue({ configured: true, token: fcmToken }),
      deleteFcmToken: vi.fn(),
      openBatteryOptimizationSettings: vi.fn(),
      openOemAutostartSettings: vi.fn(),
      openAppNotificationSettings: vi.fn(),
      scheduleLocalTestNotification: vi.fn(),
    };

    const storage = installFakeWindow({
      PushBridge: pushBridge,
      OtaUpdater: {
        getAppInfo: vi.fn().mockResolvedValue({
          appId: 'com.petshophanoi.hr',
          versionName: '1.0.0',
          versionCode: 1,
          platform: 'android',
        }),
      },
    });
    postMock.mockResolvedValue({ data: { registered: true, fcmEnabled: false } });
    deleteMock.mockResolvedValue({ data: { unregistered: true, deletedCount: 1 } });

    const synced = await syncAndroidFcmToken();
    expect(synced).toEqual({ synced: true, fcmConfigured: true, token: fcmToken });
    expect(postMock).toHaveBeenCalledWith(
      '/push/devices',
      {
        token: fcmToken,
        platform: 'ANDROID_FCM',
        appId: 'nexus-ecm',
        appVersion: '1.0.0',
        deviceModel: 'SM-S918B',
        manufacturer: 'Samsung',
        osVersion: '14',
      },
      { skipRolePreview: true },
    );
    expect(storage.getItem('nexus-android-fcm-token')).toBe(fcmToken);

    await unregisterAndroidFcmToken();
    expect(deleteMock).toHaveBeenCalledWith('/push/devices', {
      data: { token: fcmToken },
      skipRolePreview: true,
    });
    expect(storage.getItem('nexus-android-fcm-token')).toBeNull();
  });
});
