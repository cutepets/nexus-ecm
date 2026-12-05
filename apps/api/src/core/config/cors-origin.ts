import { BadRequestException } from '@nestjs/common';

/**
 * Allow local-network (RFC 1918 + loopback) and Tailscale (CGNAT 100.64.0.0/10 +
 * MagicDNS *.ts.net) HTTP web origins during non-production development so LAN
 * and tailnet devices can reach the API without hardcoding an IP.
 */
const MAGIC_DNS_HOST_PATTERN = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net$/i;

export const TRUSTED_ORIGINS_CACHE_TTL_MS = 15_000;

interface TrustedOriginsCacheEntry {
  origins: string[];
  expiresAt: number;
}

let trustedOriginsCache: TrustedOriginsCacheEntry | null = null;
let trustedOriginsCacheGeneration = 0;

export function invalidateTrustedOriginsCache(): void {
  trustedOriginsCacheGeneration += 1;
  trustedOriginsCache = null;
}

export function getTrustedOriginsCacheState(): {
  cached: boolean;
  origins: string[];
  expiresAt: number;
} | null {
  if (!trustedOriginsCache) return null;
  return {
    cached: true,
    origins: [...trustedOriginsCache.origins],
    expiresAt: trustedOriginsCache.expiresAt,
  };
}

export async function getCachedTrustedOrigins(
  loader: () => Promise<string[]>,
  nowMs: number = Date.now(),
  ttlMs: number = TRUSTED_ORIGINS_CACHE_TTL_MS,
): Promise<string[]> {
  if (trustedOriginsCache && nowMs < trustedOriginsCache.expiresAt) {
    return trustedOriginsCache.origins;
  }
  const generationBefore = trustedOriginsCacheGeneration;
  const loaded = await loader();
  const normalized = Array.from(
    new Set(
      loaded
        .map((item) => (typeof item === 'string' ? item.trim().replace(/\/+$/, '') : ''))
        .filter(Boolean),
    ),
  );
  // Only store if cache was not invalidated while the loader promise was in flight.
  if (generationBefore === trustedOriginsCacheGeneration) {
    trustedOriginsCache = {
      origins: normalized,
      expiresAt: nowMs + ttlMs,
    };
  }
  return normalized;
}

export function normalizeAndValidateOrigin(
  raw: unknown,
  fieldLabel = 'Origin',
): string {
  if (typeof raw !== 'string') {
    throw new BadRequestException(`${fieldLabel}: Mỗi origin phải là chuỗi ký tự hợp lệ`);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new BadRequestException(`${fieldLabel}: Origin không được để trống`);
  }
  if (trimmed.length > 200) {
    throw new BadRequestException(`${fieldLabel}: Origin không được vượt quá 200 ký tự`);
  }
  if (trimmed.includes('*')) {
    throw new BadRequestException(
      `${fieldLabel}: Không chấp nhận ký tự đại diện (*) trong origin (${trimmed})`,
    );
  }
  if (trimmed.includes('?') || trimmed.includes('#')) {
    throw new BadRequestException(
      `${fieldLabel}: Origin không được chứa tham số query (?) hoặc fragment (#): ${trimmed}`,
    );
  }
  const withoutTrailingSlashes = trimmed.replace(/\/+$/, '');
  if (!withoutTrailingSlashes) {
    throw new BadRequestException(`${fieldLabel}: Origin không hợp lệ`);
  }

  let parsed: URL;
  try {
    parsed = new URL(withoutTrailingSlashes);
  } catch {
    throw new BadRequestException(
      `${fieldLabel}: Origin không đúng định dạng http(s)://host[:port] (${trimmed})`,
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BadRequestException(
      `${fieldLabel}: Origin phải bắt đầu bằng http:// hoặc https:// (${trimmed})`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new BadRequestException(
      `${fieldLabel}: Origin không được chứa thông tin đăng nhập (${trimmed})`,
    );
  }
  if (parsed.pathname && parsed.pathname !== '/') {
    throw new BadRequestException(
      `${fieldLabel}: Origin không được chứa đường dẫn (/path), chỉ nhập dạng http(s)://domain[:port] (${trimmed})`,
    );
  }
  if (!parsed.hostname || parsed.hostname.includes('*')) {
    throw new BadRequestException(
      `${fieldLabel}: Tên miền trong origin không hợp lệ (${trimmed})`,
    );
  }

  return parsed.origin;
}

export function normalizeAndValidateOriginList(
  raw: unknown,
  options: { fieldLabel?: string; maxItems?: number } = {},
): string[] {
  const fieldLabel = options.fieldLabel ?? 'Danh sách origin';
  const maxItems = options.maxItems ?? 20;
  if (!Array.isArray(raw)) {
    throw new BadRequestException(`${fieldLabel} phải là một mảng chuỗi origin`);
  }
  if (raw.length > maxItems) {
    throw new BadRequestException(
      `${fieldLabel} chỉ cho phép tối đa ${maxItems} origin`,
    );
  }
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const normalized = normalizeAndValidateOrigin(item, fieldLabel);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

export function isLocalDevLanOrigin(
  origin: string,
  webPort: string,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): boolean {
  if (nodeEnv === 'production') return false;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' || parsed.origin !== origin) return false;
    const port = parsed.port || '80';
    if (port !== webPort && port !== '3000' && port !== '3100') return false;
    const host = parsed.hostname;
    if (host === 'localhost' || host === '127.0.0.1') return true;
    if (host.length <= 253 && MAGIC_DNS_HOST_PATTERN.test(host)) return true;
    const octets = host.split('.').map(Number);
    if (
      octets.length !== 4 ||
      octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
    ) {
      return false;
    }
    const [a, b] = octets;
    return (
      a === 10 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  } catch {
    return false;
  }
}
