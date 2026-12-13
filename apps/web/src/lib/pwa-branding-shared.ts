export const DEFAULT_COMPANY_NAME = 'Nexus ECM';
export const PWA_DESCRIPTION = 'Phần mềm quản lý nhân sự và chấm công';
export const PWA_THEME_COLOR = '#1D1D1F';
export const PWA_BACKGROUND_COLOR = '#F5F5F7';

const MAX_SHORT_NAME_LENGTH = 32;

const VOLATILE_QUERY_PARAMS = new Set([
  'expires',
  'signature',
  'sig',
  'token',
  'x-amz-algorithm',
  'x-amz-credential',
  'x-amz-date',
  'x-amz-expires',
  'x-amz-security-token',
  'x-amz-signature',
  'x-amz-signedheaders',
]);

export interface RawCompanyBranding {
  companyName?: string | null;
  logoUrl?: string | null;
  shareImageUrl?: string | null;
}

export interface NormalizedPwaBranding {
  companyName: string;
  shortName: string;
  monogram: string;
  logoUrl: string | null;
  logoIdentity: string | null;
  shareImageUrl: string | null;
  version: string;
}

export interface PwaAssetUrls {
  manifestUrl: string;
  appleTouchIconUrl: string;
  icon180Url: string;
  icon192Url: string;
  icon512Url: string;
  iconMaskable192Url: string;
  iconMaskable512Url: string;
}

export interface WebAppManifestIcon {
  src: string;
  sizes: string;
  type: 'image/png';
  purpose: 'any' | 'maskable';
}

export interface WebAppManifest {
  id: string;
  name: string;
  short_name: string;
  description: string;
  lang: string;
  start_url: string;
  scope: string;
  display: 'standalone';
  background_color: string;
  theme_color: string;
  icons: WebAppManifestIcon[];
}

export function normalizeCompanyName(raw?: string | null): string {
  const cleaned = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  return cleaned || DEFAULT_COMPANY_NAME;
}

export function deriveShortName(companyName: string): string {
  const normalized = normalizeCompanyName(companyName);
  if (normalized.length <= MAX_SHORT_NAME_LENGTH) {
    return normalized;
  }
  const clipped = normalized.slice(0, MAX_SHORT_NAME_LENGTH);
  const lastSpace = clipped.lastIndexOf(' ');
  if (lastSpace >= 8) {
    return clipped.slice(0, lastSpace).trim();
  }
  return clipped.trim();
}

/**
 * Derive 1-2 crisp uppercase ASCII letters for the fallback icon monogram so
 * bundled fonts always render reliably without missing-glyph boxes.
 */
export function deriveCompanyMonogram(companyName?: string | null): string {
  const normalized = normalizeCompanyName(companyName)
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const words = normalized
    .split(/[^A-Za-z0-9]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  if (words.length === 1) {
    return words[0][0].toUpperCase();
  }
  return 'NE';
}

/**
 * Extract a stable identity string from a logo URL so rotating presigned URL
 * timestamps/signatures do NOT bust icon caches when the underlying logo object
 * has not changed.
 */
export function extractStableLogoIdentity(logoUrl?: string | null): string | null {
  if (typeof logoUrl !== 'string') return null;
  const trimmed = logoUrl.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('data:')) {
    return `data:${trimmed.length}:${fnv1aPairHash(trimmed)}`;
  }

  try {
    const parsed = new URL(trimmed, 'http://localhost');
    const storageKey = parsed.searchParams.get('key')?.trim();
    if (storageKey) {
      return `key:${storageKey}`;
    }

    const stableEntries = Array.from(parsed.searchParams.entries())
      .filter(([param]) => !VOLATILE_QUERY_PARAMS.has(param.toLowerCase()))
      .sort(([a], [b]) => a.localeCompare(b));
    const query = new URLSearchParams(stableEntries).toString();
    return query ? `${parsed.pathname}?${query}` : parsed.pathname;
  } catch {
    return trimmed;
  }
}

/**
 * Pure JS deterministic 64-bit hash (two independent 32-bit FNV-1a lanes) so
 * server and browser always compute identical cache-busting `?v=` tokens.
 */
function fnv1aPairHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

export function computeBrandingVersion(input: {
  companyName: string;
  logoIdentity: string | null;
}): string {
  const payload = `${input.companyName}\n${input.logoIdentity ?? 'fallback'}`;
  return fnv1aPairHash(payload).slice(0, 12);
}

export function normalizePwaBranding(raw?: RawCompanyBranding | null): NormalizedPwaBranding {
  const companyName = normalizeCompanyName(raw?.companyName);
  const shortName = deriveShortName(companyName);
  const monogram = deriveCompanyMonogram(companyName);
  const logoUrl =
    typeof raw?.logoUrl === 'string' && raw.logoUrl.trim() ? raw.logoUrl.trim() : null;
  const shareImageUrl =
    typeof raw?.shareImageUrl === 'string' && raw.shareImageUrl.trim()
      ? raw.shareImageUrl.trim()
      : null;
  const logoIdentity = extractStableLogoIdentity(logoUrl);
  const version = computeBrandingVersion({ companyName, logoIdentity });

  return {
    companyName,
    shortName,
    monogram,
    logoUrl,
    logoIdentity,
    shareImageUrl,
    version,
  };
}

export function buildPwaAssetUrls(version: string): PwaAssetUrls {
  const query = `?v=${encodeURIComponent(version)}`;
  return {
    manifestUrl: `/manifest.webmanifest${query}`,
    appleTouchIconUrl: `/apple-touch-icon.png${query}`,
    icon180Url: `/icons/icon-180.png${query}`,
    icon192Url: `/icons/icon-192.png${query}`,
    icon512Url: `/icons/icon-512.png${query}`,
    iconMaskable192Url: `/icons/icon-maskable-192.png${query}`,
    iconMaskable512Url: `/icons/icon-maskable-512.png${query}`,
  };
}

export function buildPwaManifest(branding: NormalizedPwaBranding): WebAppManifest {
  const urls = buildPwaAssetUrls(branding.version);
  return {
    id: '/',
    name: branding.companyName,
    short_name: branding.shortName,
    description: PWA_DESCRIPTION,
    lang: 'vi',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    background_color: PWA_BACKGROUND_COLOR,
    theme_color: PWA_THEME_COLOR,
    icons: [
      {
        src: urls.icon192Url,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: urls.icon512Url,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: urls.iconMaskable192Url,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: urls.iconMaskable512Url,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
