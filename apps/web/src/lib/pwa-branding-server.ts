import {
  normalizePwaBranding,
  type NormalizedPwaBranding,
  type RawCompanyBranding,
} from './pwa-branding-shared';

const BRANDING_FETCH_TIMEOUT_MS = 3000;
const LOGO_FETCH_TIMEOUT_MS = 4000;
const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export type SupportedLogoMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/svg+xml';

export interface ServerCompanyBranding extends NormalizedPwaBranding {
  /** True when the live branding API responded successfully. */
  live: boolean;
}

export interface FetchedLogoAsset {
  buffer: Buffer;
  mime: SupportedLogoMime;
  width: number | null;
  height: number | null;
}

export function resolveApiBaseUrl(): string {
  const configured =
    process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4100';
  return configured.replace(/\/api\/v1\/?$/, '').replace(/\/+$/, '');
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      cache: 'no-store',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCompanyBranding(
  fetchImpl: typeof fetch = fetch,
): Promise<ServerCompanyBranding> {
  const apiBase = resolveApiBaseUrl();
  const endpoint = `${apiBase}/api/v1/settings/branding`;

  try {
    const response =
      fetchImpl === fetch
        ? await fetchWithTimeout(endpoint, BRANDING_FETCH_TIMEOUT_MS)
        : await fetchImpl(endpoint, { cache: 'no-store' });

    if (response.ok) {
      const payload = (await response.json()) as RawCompanyBranding;
      return {
        ...normalizePwaBranding(payload),
        live: true,
      };
    }
  } catch {
    // Keep PWA metadata and icons usable when the API is temporarily unavailable.
  }

  return {
    ...normalizePwaBranding(null),
    live: false,
  };
}

/**
 * Sniff image MIME type from raw magic bytes because object storage may serve
 * PNG/GIF/SVG brand uploads under a generic `image/jpeg` Content-Type.
 */
export function detectImageMime(buffer: Buffer): SupportedLogoMime | null {
  if (buffer.length < 4) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // GIF: GIF87a / GIF89a
  if (
    buffer.length >= 6 &&
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38 &&
    (buffer[4] === 0x37 || buffer[4] === 0x39) &&
    buffer[5] === 0x61
  ) {
    return 'image/gif';
  }

  // SVG text snippet
  const headText = buffer.subarray(0, Math.min(buffer.length, 512)).toString('utf8').trimStart();
  if (headText.startsWith('<svg') || (headText.startsWith('<?xml') && headText.includes('<svg'))) {
    return 'image/svg+xml';
  }

  return null;
}

/**
 * Read intrinsic pixel dimensions from PNG, JPEG, or GIF buffers so non-square
 * logos can be fitted cleanly without distortion.
 */
export function readImageDimensions(
  buffer: Buffer,
  mime: SupportedLogoMime,
): { width: number; height: number } | null {
  if (mime === 'image/png' && buffer.length >= 24) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (width > 0 && height > 0) return { width, height };
    return null;
  }

  if (mime === 'image/gif' && buffer.length >= 10) {
    const width = buffer.readUInt16LE(6);
    const height = buffer.readUInt16LE(8);
    if (width > 0 && height > 0) return { width, height };
    return null;
  }

  if (mime === 'image/jpeg' && buffer.length >= 4) {
    let offset = 2;
    while (offset + 4 <= buffer.length) {
      if (buffer[offset] !== 0xff) break;
      const marker = buffer[offset + 1];
      offset += 2;
      // Standalone markers (no length payload)
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 2 > buffer.length) break;
      const segmentLength = buffer.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > buffer.length) break;
      const isStartOfFrame =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isStartOfFrame && segmentLength >= 7) {
        const height = buffer.readUInt16BE(offset + 3);
        const width = buffer.readUInt16BE(offset + 5);
        if (width > 0 && height > 0) return { width, height };
        return null;
      }
      offset += segmentLength;
    }
  }

  return null;
}

export function fitDimensions(
  source: { width: number; height: number } | null,
  maxBox: number,
): { width: number; height: number } {
  if (!source || source.width <= 0 || source.height <= 0) {
    return { width: maxBox, height: maxBox };
  }
  const scale = Math.min(maxBox / source.width, maxBox / source.height);
  return {
    width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale)),
  };
}

function buildLogoCandidateUrls(logoUrl: string): string[] {
  const candidates: string[] = [];
  const apiBase = resolveApiBaseUrl();

  try {
    const parsedLogo = new URL(logoUrl, apiBase);
    const parsedApi = new URL(apiBase);

    // When running in Docker (API_URL=http://api:4000) while signed URLs point
    // to localhost, prefer the reachable internal API origin first.
    if (
      parsedLogo.pathname.startsWith('/api/v1/storage/download') &&
      LOOPBACK_HOSTS.has(parsedLogo.hostname.toLowerCase()) &&
      !LOOPBACK_HOSTS.has(parsedApi.hostname.toLowerCase())
    ) {
      const internal = new URL(
        parsedLogo.pathname + parsedLogo.search,
        parsedApi.origin,
      ).toString();
      candidates.push(internal);
    }

    candidates.push(parsedLogo.toString());

    if (
      parsedLogo.pathname.startsWith('/api/v1/storage/download') &&
      parsedLogo.origin !== parsedApi.origin
    ) {
      const fallbackInternal = new URL(
        parsedLogo.pathname + parsedLogo.search,
        parsedApi.origin,
      ).toString();
      if (!candidates.includes(fallbackInternal)) {
        candidates.push(fallbackInternal);
      }
    }
  } catch {
    candidates.push(logoUrl);
  }

  return candidates;
}

export async function fetchLogoAsset(
  logoUrl: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<FetchedLogoAsset | null> {
  if (!logoUrl) return null;

  for (const candidateUrl of buildLogoCandidateUrls(logoUrl)) {
    try {
      const response =
        fetchImpl === fetch
          ? await fetchWithTimeout(candidateUrl, LOGO_FETCH_TIMEOUT_MS)
          : await fetchImpl(candidateUrl, { cache: 'no-store' });

      if (!response.ok) continue;

      const contentLengthHeader = Number(response.headers.get('content-length'));
      if (Number.isFinite(contentLengthHeader) && contentLengthHeader > MAX_LOGO_BYTES) {
        continue;
      }

      const arrayBuffer = await response.arrayBuffer();
      if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_LOGO_BYTES) {
        continue;
      }

      const buffer = Buffer.from(arrayBuffer);
      const mime = detectImageMime(buffer);
      if (!mime) continue;

      const dims = readImageDimensions(buffer, mime);
      return {
        buffer,
        mime,
        width: dims?.width ?? null,
        height: dims?.height ?? null,
      };
    } catch {
      // Try next candidate URL or fall back to branded monogram icon.
    }
  }

  return null;
}
