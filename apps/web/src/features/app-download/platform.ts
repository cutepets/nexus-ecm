export type DownloadPlatformTab = 'android' | 'iphone';
export type DeviceCategory = 'android' | 'iphone' | 'desktop';

export const FALLBACK_APP_NAME = 'Cutepets HR';

const IOS_UA_REGEX = /\b(?:iPhone|iPad|iPod)\b/i;
const ANDROID_UA_REGEX = /\bAndroid\b/i;
const IOS_NON_SAFARI_REGEX = /\b(?:CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo)\b/i;

export function detectDeviceCategory(userAgent: string, maxTouchPoints = 0): DeviceCategory {
  if (!userAgent) return 'desktop';
  if (IOS_UA_REGEX.test(userAgent)) return 'iphone';
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'iphone';
  if (ANDROID_UA_REGEX.test(userAgent)) return 'android';
  return 'desktop';
}

export function detectPreferredPlatform(
  userAgent: string,
  maxTouchPoints = 0,
): DownloadPlatformTab {
  return detectDeviceCategory(userAgent, maxTouchPoints) === 'iphone' ? 'iphone' : 'android';
}

export function isIosNonSafariBrowser(userAgent: string, maxTouchPoints = 0): boolean {
  if (detectDeviceCategory(userAgent, maxTouchPoints) !== 'iphone') return false;
  return IOS_NON_SAFARI_REGEX.test(userAgent);
}

export function resolveAppDisplayName(
  companyName?: string | null,
  fallback: string = FALLBACK_APP_NAME,
): string {
  const cleaned = typeof companyName === 'string' ? companyName.replace(/\s+/g, ' ').trim() : '';
  if (!cleaned || cleaned.toLowerCase() === 'nexus ecm') {
    return fallback;
  }
  return cleaned;
}

export function formatDownloadSize(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return '';
  if (sizeBytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
  }
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatPublishedDate(iso: string | null): string {
  if (!iso) return '';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  const day = String(parsed.getDate()).padStart(2, '0');
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const year = parsed.getFullYear();
  return `${day}/${month}/${year}`;
}
