import React from 'react';
import { ImageResponse } from 'next/og';
import {
  fetchLogoAsset,
  fitDimensions,
  type FetchedLogoAsset,
  type ServerCompanyBranding,
} from './pwa-branding-server';

export type PwaIconVariantKey = '180' | '192' | '512' | 'maskable-192' | 'maskable-512';

export interface PwaIconVariantSpec {
  key: PwaIconVariantKey;
  size: number;
  purpose: 'apple' | 'any' | 'maskable';
  /** Percentage of canvas reserved around the logo/emblem on each side. */
  paddingRatio: number;
}

export const PWA_ICON_VARIANTS: Record<PwaIconVariantKey, PwaIconVariantSpec> = {
  '180': { key: '180', size: 180, purpose: 'apple', paddingRatio: 0.08 },
  '192': { key: '192', size: 192, purpose: 'any', paddingRatio: 0.08 },
  '512': { key: '512', size: 512, purpose: 'any', paddingRatio: 0.08 },
  'maskable-192': { key: 'maskable-192', size: 192, purpose: 'maskable', paddingRatio: 0.16 },
  'maskable-512': { key: 'maskable-512', size: 512, purpose: 'maskable', paddingRatio: 0.16 },
};

const MAX_CACHE_ENTRIES = 24;
const iconBufferCache = new Map<string, Buffer>();

export function resolveIconVariant(rawVariant: string): PwaIconVariantSpec | null {
  const normalized = rawVariant
    .trim()
    .toLowerCase()
    .replace(/\.png$/, '');
  if (normalized === 'maskable') {
    return PWA_ICON_VARIANTS['maskable-512'];
  }
  if (normalized in PWA_ICON_VARIANTS) {
    return PWA_ICON_VARIANTS[normalized as PwaIconVariantKey];
  }
  return null;
}

export function clearPwaIconCache(): void {
  iconBufferCache.clear();
}

function getCachedIcon(cacheKey: string): Buffer | null {
  const hit = iconBufferCache.get(cacheKey);
  if (!hit) return null;
  // Refresh LRU order
  iconBufferCache.delete(cacheKey);
  iconBufferCache.set(cacheKey, hit);
  return hit;
}

function setCachedIcon(cacheKey: string, buffer: Buffer): void {
  if (iconBufferCache.has(cacheKey)) {
    iconBufferCache.delete(cacheKey);
  }
  iconBufferCache.set(cacheKey, buffer);
  while (iconBufferCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = iconBufferCache.keys().next().value;
    if (!oldestKey) break;
    iconBufferCache.delete(oldestKey);
  }
}

async function renderLogoIcon(spec: PwaIconVariantSpec, logo: FetchedLogoAsset): Promise<Buffer> {
  const innerMax = Math.max(1, Math.round(spec.size * (1 - spec.paddingRatio * 2)));
  const fitted = fitDimensions(
    logo.width && logo.height ? { width: logo.width, height: logo.height } : null,
    innerMax,
  );
  const dataUri = `data:${logo.mime};base64,${logo.buffer.toString('base64')}`;

  const element = React.createElement(
    'div',
    {
      style: {
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#FFFFFF',
      },
    },
    React.createElement('img', {
      src: dataUri,
      width: fitted.width,
      height: fitted.height,
      alt: '',
      style: {
        width: `${fitted.width}px`,
        height: `${fitted.height}px`,
        objectFit: 'contain',
      },
    }),
  );

  const image = new ImageResponse(element, {
    width: spec.size,
    height: spec.size,
  });
  return Buffer.from(await image.arrayBuffer());
}

async function renderFallbackIcon(spec: PwaIconVariantSpec, monogram: string): Promise<Buffer> {
  const isMaskable = spec.purpose === 'maskable';
  const badgeSize = Math.round(spec.size * (isMaskable ? 0.66 : 0.78));
  const badgeRadius = Math.round(badgeSize * 0.24);
  const fontSize = Math.round(badgeSize * (monogram.length > 1 ? 0.44 : 0.54));

  const element = React.createElement(
    'div',
    {
      style: {
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #1D1D1F 0%, #2C2C30 55%, #111114 100%)',
      },
    },
    React.createElement(
      'div',
      {
        style: {
          width: `${badgeSize}px`,
          height: `${badgeSize}px`,
          borderRadius: `${badgeRadius}px`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background:
            'linear-gradient(145deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.04) 100%)',
          border: `${Math.max(2, Math.round(spec.size * 0.012))}px solid rgba(255,255,255,0.18)`,
          color: '#FFFFFF',
          fontSize: `${fontSize}px`,
          fontWeight: 700,
          letterSpacing: '-0.03em',
          lineHeight: 1,
        },
      },
      monogram,
    ),
  );

  const image = new ImageResponse(element, {
    width: spec.size,
    height: spec.size,
  });
  return Buffer.from(await image.arrayBuffer());
}

export async function renderPwaIconPng(
  spec: PwaIconVariantSpec,
  branding: ServerCompanyBranding,
  options?: { fetchImpl?: typeof fetch; bypassCache?: boolean },
): Promise<{ buffer: Buffer; source: 'logo' | 'fallback' }> {
  const cacheKey = `${spec.key}:${branding.version}`;
  if (branding.live && !options?.bypassCache) {
    const cached = getCachedIcon(cacheKey);
    if (cached) {
      return { buffer: cached, source: branding.logoUrl ? 'logo' : 'fallback' };
    }
  }

  let buffer: Buffer | null = null;
  let source: 'logo' | 'fallback' = 'fallback';

  if (branding.logoUrl) {
    const logo = await fetchLogoAsset(branding.logoUrl, options?.fetchImpl);
    if (logo) {
      try {
        buffer = await renderLogoIcon(spec, logo);
        source = 'logo';
      } catch {
        buffer = null;
      }
    }
  }

  if (!buffer) {
    buffer = await renderFallbackIcon(spec, branding.monogram);
    source = 'fallback';
  }

  // Only cache when branding came live and either no logo is configured or the logo succeeded.
  if (branding.live && (!branding.logoUrl || source === 'logo') && !options?.bypassCache) {
    setCachedIcon(cacheKey, buffer);
  }

  return { buffer, source };
}
