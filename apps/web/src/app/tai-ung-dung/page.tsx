import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { AppDownloadPageClient } from '@/features/app-download/app-download-page-client';
import {
  detectPreferredPlatform,
  FALLBACK_APP_NAME,
  resolveAppDisplayName,
} from '@/features/app-download/platform';
import { readAndroidDownloadInfo } from '@/lib/app-downloads-server';
import { fetchCompanyBranding } from '@/lib/pwa-branding-server';
import { buildPwaAssetUrls } from '@/lib/pwa-branding-shared';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const branding = await fetchCompanyBranding();
  const appName = branding.live
    ? resolveAppDisplayName(branding.companyName, FALLBACK_APP_NAME)
    : FALLBACK_APP_NAME;

  return {
    title: `Tải ứng dụng - ${appName}`,
    description: `Tải và cài đặt ${appName} trên Android hoặc thêm vào Màn hình chính trên iPhone.`,
  };
}

function resolveRequestOrigin(headerStore: Headers): string {
  const host = headerStore.get('x-forwarded-host') ?? headerStore.get('host');
  if (!host) return '';
  const protoHeader = headerStore.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const isLocalHost =
    host.startsWith('localhost') ||
    host.startsWith('127.0.0.1') ||
    /^100\.\d+\.\d+\.\d+/.test(host) ||
    /^192\.168\.\d+\.\d+/.test(host);
  const proto = protoHeader || (isLocalHost ? 'http' : 'https');
  return `${proto}://${host}`;
}

export default async function AppDownloadPage() {
  const [headerStore, branding] = await Promise.all([headers(), fetchCompanyBranding()]);
  const userAgent = headerStore.get('user-agent') ?? '';
  const initialTab = detectPreferredPlatform(userAgent);
  const initialOrigin = resolveRequestOrigin(headerStore);
  const downloadInfo = readAndroidDownloadInfo();
  const pwaUrls = buildPwaAssetUrls(branding.version);

  return (
    <AppDownloadPageClient
      initialTab={initialTab}
      initialOrigin={initialOrigin}
      downloadInfo={downloadInfo}
      initialBranding={{
        companyName: branding.companyName,
        shortName: branding.shortName,
        monogram: branding.monogram,
        logoUrl: branding.logoUrl,
        pwaAppleTouchIconUrl: pwaUrls.appleTouchIconUrl,
        live: branding.live,
      }}
    />
  );
}
