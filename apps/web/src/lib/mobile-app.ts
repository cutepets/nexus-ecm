'use client';

export interface NativeAppInfo {
  appId: string;
  versionName: string;
  versionCode: number;
  platform: 'android' | 'ios';
  isNativeApp: boolean;
}

export interface OtaProgressEvent {
  stage: 'checking' | 'downloading' | 'verifying' | 'installing' | 'error' | 'idle';
  percent: number;
  downloadedBytes?: number;
  totalBytes?: number;
  message?: string;
}

export interface OtaInstallRequest {
  downloadUrl: string;
  sha256: string;
  versionName: string;
  versionCode: number;
}

export interface OtaPluginHandle {
  getAppInfo: () => Promise<{
    appId: string;
    versionName: string;
    versionCode: number;
    platform?: 'android' | 'ios';
  }>;
  canRequestPackageInstalls: () => Promise<{ allowed: boolean }>;
  openUnknownAppSourcesSettings: () => Promise<{ opened: boolean }>;
  downloadAndInstall: (options: OtaInstallRequest) => Promise<{ ok: boolean; message?: string }>;
  cleanupOldApks?: () => Promise<{ removed: number }>;
  addListener?: (
    eventName: 'otaProgress',
    listenerFunc: (event: OtaProgressEvent) => void,
  ) => Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
}

export interface NativeDeviceIntegrityResult {
  isRooted: boolean;
  isEmulator: boolean;
  isTampered: boolean;
  signals: string[];
  details?: string[];
  manufacturer?: string;
  model?: string;
  osVersion?: string;
  sdkInt?: number;
}

export interface NativeVerifiedLocationResult {
  lat: number;
  lng: number;
  accuracyMeters: number;
  timestamp: number;
  elapsedRealtimeNanos?: number;
  provider?: string;
  isMock: boolean;
  isRooted: boolean;
  isEmulator: boolean;
  isTampered: boolean;
  rootSignals: string[];
}

export interface NativeLocationStatusResult {
  permissionGranted: boolean;
  locationEnabled: boolean;
  ready: boolean;
}

export interface NativeEnsureLocationResult {
  enabled: boolean;
  prompted: boolean;
  resolution:
    | 'already_enabled'
    | 'enabled_via_dialog'
    | 'enabled_via_settings'
    | 'user_denied'
    | 'still_disabled'
    | 'permission_denied'
    | string;
  message?: string;
}

export interface DeviceIntegrityPluginHandle {
  checkDeviceIntegrity: () => Promise<NativeDeviceIntegrityResult>;
  checkLocationStatus?: () => Promise<NativeLocationStatusResult>;
  ensureLocationEnabled?: (options?: {
    requestPermission?: boolean;
  }) => Promise<NativeEnsureLocationResult>;
  openLocationSettings?: () => Promise<{ opened: boolean }>;
  getVerifiedLocation: (options?: {
    forceFresh?: boolean;
    timeoutMs?: number;
    promptEnableLocation?: boolean;
  }) => Promise<NativeVerifiedLocationResult>;
}

export interface NativePushStatus {
  fcmConfigured: boolean;
  token: string | null;
  notificationsGranted: boolean;
  batteryOptimizationIgnored: boolean;
  sdkInt: number;
  manufacturer: string;
  model: string;
  osVersion: string;
  oemVendor: 'XIAOMI' | 'OPPO_REALME' | 'VIVO' | 'SAMSUNG' | 'OTHER';
  oemTitle: string;
  oemSteps: string[];
  hasOemAutostartScreen: boolean;
  channels: Array<{ id: string; name: string; importance: string }>;
}

export interface PushBridgePluginHandle {
  getPushStatus: () => Promise<NativePushStatus>;
  requestNotificationPermission: () => Promise<{ granted: boolean }>;
  getFcmToken: () => Promise<{ configured: boolean; token: string | null }>;
  deleteFcmToken: () => Promise<{ deleted: boolean }>;
  openBatteryOptimizationSettings: () => Promise<{ opened: boolean }>;
  openOemAutostartSettings: () => Promise<{ opened: boolean; target?: string }>;
  openAppNotificationSettings: () => Promise<{ opened: boolean }>;
  scheduleLocalTestNotification: (options?: {
    delaySeconds?: number;
    title?: string;
    body?: string;
    channelId?: string;
    actionUrl?: string;
  }) => Promise<{ scheduled: boolean; delaySeconds: number }>;
  addListener?: (
    eventName: 'fcmTokenRefresh',
    listenerFunc: (event: {
      token: string;
      manufacturer?: string;
      model?: string;
      osVersion?: string;
    }) => void,
  ) => Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
}

interface CapacitorWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: {
      OtaUpdater?: OtaPluginHandle;
      DeviceIntegrity?: DeviceIntegrityPluginHandle;
      PushBridge?: PushBridgePluginHandle;
    };
  };
}

const OFFICIAL_APP_UA_REGEX = /\b(NexusECMApp|CutepetsPosApp)\/([^\s(]+)\s*\((\d+)\)/i;
const EMBEDDED_BROWSER_UA_REGEX = /Zalo|FBAN|FBAV|Instagram|Messenger|Line\/|TikTok|;\s?wv\)/i;

export const OTA_LOGIN_CHECK_FLAG = 'nexus-ota-check-on-login';
export const OTA_MANUAL_CHECK_EVENT = 'nexus:check-app-update';

export function parseOfficialAppUserAgent(userAgent: string): NativeAppInfo | null {
  const match = OFFICIAL_APP_UA_REGEX.exec(userAgent);
  if (!match) return null;
  const appToken = match[1].toLowerCase();
  const versionName = match[2];
  const versionCode = Number.parseInt(match[3], 10);
  if (!Number.isFinite(versionCode)) return null;

  return {
    appId: appToken === 'cutepetsposapp' ? 'com.petshophanoi.pos' : 'com.petshophanoi.hr',
    versionName,
    versionCode,
    platform: 'android',
    isNativeApp: true,
  };
}

/**
 * Returns true for third-party in-app webviews (Zalo, Facebook, generic Android WebView)
 * while allowing our official Capacitor Android shells (`NexusECMApp`, `CutepetsPosApp`).
 */
export function isUnsupportedEmbeddedBrowser(userAgent: string): boolean {
  if (!userAgent) return false;
  if (/\b(?:NexusECMApp|CutepetsPosApp)\//i.test(userAgent)) {
    return false;
  }
  return EMBEDDED_BROWSER_UA_REGEX.test(userAgent);
}

export function getOtaPlugin(): OtaPluginHandle | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as CapacitorWindow).Capacitor;
  return cap?.Plugins?.OtaUpdater ?? null;
}

export function getDeviceIntegrityPlugin(): DeviceIntegrityPluginHandle | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as CapacitorWindow).Capacitor;
  return cap?.Plugins?.DeviceIntegrity ?? null;
}

export function getPushBridgePlugin(): PushBridgePluginHandle | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as CapacitorWindow).Capacitor;
  return cap?.Plugins?.PushBridge ?? null;
}

export function isRunningInNativeAndroidApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (getOtaPlugin() || getDeviceIntegrityPlugin() || getPushBridgePlugin()) return true;
  return parseOfficialAppUserAgent(window.navigator.userAgent ?? '') !== null;
}

export async function getNativeAppInfo(): Promise<NativeAppInfo | null> {
  if (typeof window === 'undefined') return null;
  const plugin = getOtaPlugin();
  if (plugin) {
    try {
      const info = await plugin.getAppInfo();
      return {
        appId: info.appId || 'com.petshophanoi.hr',
        versionName: info.versionName || '1.0.0',
        versionCode: Number(info.versionCode) || 1,
        platform: info.platform ?? 'android',
        isNativeApp: true,
      };
    } catch {
      // Fall back to User-Agent parsing below.
    }
  }
  return parseOfficialAppUserAgent(window.navigator.userAgent ?? '');
}

export function markOtaCheckPendingAfterLogin(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(OTA_LOGIN_CHECK_FLAG, '1');
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export function requestManualAppUpdateCheck(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OTA_MANUAL_CHECK_EVENT));
}
