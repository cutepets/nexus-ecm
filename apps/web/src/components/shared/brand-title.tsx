'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useCompanyBranding } from '@/features/settings/api';
import { findNavItemForPath } from '@/lib/nav';
import { buildPwaAssetUrls, normalizePwaBranding } from '@/lib/pwa-branding-shared';

function upsertMeta(name: string, content: string): void {
  let meta = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = name;
    document.head.appendChild(meta);
  }
  meta.content = content;
}

function upsertLink(
  selector: string,
  attrs: { rel: string; href: string; sizes?: string; type?: string },
): void {
  let link = document.querySelector<HTMLLinkElement>(selector);
  if (!link) {
    link = document.createElement('link');
    link.rel = attrs.rel;
    if (attrs.sizes) link.setAttribute('sizes', attrs.sizes);
    if (attrs.type) link.type = attrs.type;
    document.head.appendChild(link);
  }
  link.href = attrs.href;
}

export function BrandTitle() {
  const { data: branding } = useCompanyBranding();
  const pathname = usePathname();

  useEffect(() => {
    // Keep the server-rendered company title until branding arrives; overwriting it
    // with the "Nexus ECM" fallback made the company name flicker or stick when slow.
    if (!branding) return;
    const normalized = normalizePwaBranding(branding);
    const section = findNavItemForPath(pathname)?.label;
    document.title = section ? `${section} - ${normalized.companyName}` : normalized.companyName;

    const pwaUrls = buildPwaAssetUrls(normalized.version);
    upsertMeta('apple-mobile-web-app-title', normalized.shortName);
    upsertLink('link[rel="manifest"]', {
      rel: 'manifest',
      href: pwaUrls.manifestUrl,
    });
    upsertLink('link[rel="apple-touch-icon"]', {
      rel: 'apple-touch-icon',
      href: pwaUrls.appleTouchIconUrl,
      sizes: '180x180',
      type: 'image/png',
    });
    upsertLink('link[rel="icon"][sizes="192x192"], link[rel="icon"]:not([sizes="512x512"])', {
      rel: 'icon',
      href: pwaUrls.icon192Url,
      sizes: '192x192',
      type: 'image/png',
    });
    upsertLink('link[rel="icon"][sizes="512x512"]', {
      rel: 'icon',
      href: pwaUrls.icon512Url,
      sizes: '512x512',
      type: 'image/png',
    });
  }, [branding, pathname]);

  return null;
}
