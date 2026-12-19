import sharp from 'sharp';

export interface BrandImageOptimizationResult {
  buffer: Buffer;
  contentType: string;
  optimized: boolean;
  reason?:
    | 'not-brand-key'
    | 'empty'
    | 'svg'
    | 'animated'
    | 'non-image'
    | 'not-smaller'
    | 'sharp-error';
  originalBytes: number;
  optimizedBytes: number;
}

interface OptimizationProfile {
  maxDimension: number;
  quality: number;
  alphaQuality?: number;
}

const COMPANY_BRAND_PROFILE: OptimizationProfile = {
  maxDimension: 512,
  quality: 85,
  alphaQuality: 90,
};

const AVATAR_PROFILE: OptimizationProfile = {
  maxDimension: 320,
  quality: 82,
};

const AVATAR_PORTRAIT_PROFILE: OptimizationProfile = {
  maxDimension: 1024,
  quality: 84,
};

export function isBrandImageKey(key: string): boolean {
  return key.startsWith('company/brand/') || key.startsWith('avatars/');
}

/**
 * Extracts a logical storage key from either a raw key (`avatars/...`) or a signed
 * `/api/v1/storage/download?key=...` URL. Returns `null` for data/blob/external URLs.
 */
export function extractStorageKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /^(data:|blob:|signed:)/i.test(trimmed)) return null;

  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/api/')) {
    try {
      const parsed = new URL(trimmed, 'http://localhost');
      const queryKey = parsed.searchParams.get('key')?.trim();
      if (queryKey) return queryKey.replace(/^\/+/, '');
      return null;
    } catch {
      return null;
    }
  }

  return trimmed.replace(/^\/+/, '') || null;
}

function resolveProfile(key: string): OptimizationProfile | null {
  if (key.startsWith('company/brand/')) {
    return COMPANY_BRAND_PROFILE;
  }
  if (key.startsWith('avatars/')) {
    return /portrait/i.test(key) ? AVATAR_PORTRAIT_PROFILE : AVATAR_PROFILE;
  }
  return null;
}

function looksLikeSvg(buffer: Buffer, contentType: string, key: string): boolean {
  const normalizedType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (normalizedType === 'image/svg+xml' || key.toLowerCase().endsWith('.svg')) {
    return true;
  }
  const head = buffer
    .subarray(0, Math.min(buffer.length, 512))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart()
    .toLowerCase();
  if (head.startsWith('<svg')) return true;
  if (head.startsWith('<?xml') && head.includes('<svg')) return true;
  return false;
}

/**
 * Safely resizes and compresses `company/brand/*` and `avatars/*` images into WebP.
 * Always falls back to the original buffer & contentType when:
 * - key is outside `company/brand/*` or `avatars/*`
 * - input is SVG, animated GIF/WebP (`pages > 1`), empty, or non-image data
 * - WebP output is >= original byte size
 * - `sharp` throws any error
 */
export async function optimizeBrandImage(
  key: string,
  buffer: Buffer,
  contentType: string,
): Promise<BrandImageOptimizationResult> {
  const originalBytes = buffer.length;
  const profile = resolveProfile(key);
  if (!profile) {
    return {
      buffer,
      contentType,
      optimized: false,
      reason: 'not-brand-key',
      originalBytes,
      optimizedBytes: originalBytes,
    };
  }

  if (originalBytes === 0) {
    return {
      buffer,
      contentType,
      optimized: false,
      reason: 'empty',
      originalBytes: 0,
      optimizedBytes: 0,
    };
  }

  if (looksLikeSvg(buffer, contentType, key)) {
    return {
      buffer,
      contentType,
      optimized: false,
      reason: 'svg',
      originalBytes,
      optimizedBytes: originalBytes,
    };
  }

  try {
    const metadata = await sharp(buffer, { failOn: 'error' }).metadata();
    if (metadata.format === 'svg') {
      return {
        buffer,
        contentType,
        optimized: false,
        reason: 'svg',
        originalBytes,
        optimizedBytes: originalBytes,
      };
    }
    if ((metadata.pages ?? 1) > 1) {
      return {
        buffer,
        contentType,
        optimized: false,
        reason: 'animated',
        originalBytes,
        optimizedBytes: originalBytes,
      };
    }
    if (!metadata.format || !metadata.width || !metadata.height) {
      return {
        buffer,
        contentType,
        optimized: false,
        reason: 'non-image',
        originalBytes,
        optimizedBytes: originalBytes,
      };
    }

    const optimizedBuffer = await sharp(buffer, { failOn: 'error' })
      .rotate()
      .resize(profile.maxDimension, profile.maxDimension, {
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({
        quality: profile.quality,
        ...(profile.alphaQuality !== undefined ? { alphaQuality: profile.alphaQuality } : {}),
      })
      .toBuffer();

    if (optimizedBuffer.length >= originalBytes) {
      return {
        buffer,
        contentType,
        optimized: false,
        reason: 'not-smaller',
        originalBytes,
        optimizedBytes: originalBytes,
      };
    }

    return {
      buffer: optimizedBuffer,
      contentType: 'image/webp',
      optimized: true,
      originalBytes,
      optimizedBytes: optimizedBuffer.length,
    };
  } catch (error) {
    const message = (error as Error | null)?.message ?? '';
    const isUnsupported = /unsupported image format/i.test(message);
    return {
      buffer,
      contentType,
      optimized: false,
      reason: isUnsupported ? 'non-image' : 'sharp-error',
      originalBytes,
      optimizedBytes: originalBytes,
    };
  }
}
