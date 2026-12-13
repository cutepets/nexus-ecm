import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children?: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement('a', { href, ...props }, children),
}));

vi.mock('@/features/settings/api', () => ({
  useCompanyBranding: () => ({ data: undefined }),
}));

import { AppDownloadPageClient } from './app-download-page-client';
import {
  detectDeviceCategory,
  detectPreferredPlatform,
  FALLBACK_APP_NAME,
  formatDownloadSize,
  isIosNonSafariBrowser,
  resolveAppDisplayName,
} from './platform';
import { QrMatrixSvg } from './qr-matrix-svg';

describe('app-download platform helpers', () => {
  it('auto-detects Android, iPhone/iPad, and desktop cleanly', () => {
    const androidUa =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/128.0.0.0 Mobile Safari/537.36';
    const iphoneUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 Version/18.4 Mobile/15E148 Safari/604.1';
    const iphoneChromeUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 CriOS/130.0.0.0 Mobile/15E148 Safari/604.1';
    const ipadDesktopUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
    const windowsUa =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';

    expect(detectPreferredPlatform(androidUa)).toBe('android');
    expect(detectPreferredPlatform(iphoneUa)).toBe('iphone');
    expect(detectPreferredPlatform(ipadDesktopUa, 5)).toBe('iphone');
    expect(detectPreferredPlatform(windowsUa)).toBe('android');
    expect(detectDeviceCategory(windowsUa)).toBe('desktop');

    expect(isIosNonSafariBrowser(iphoneChromeUa)).toBe(true);
    expect(isIosNonSafariBrowser(iphoneUa)).toBe(false);
  });

  it('uses Cutepets HR fallback when company name is blank or generic default', () => {
    expect(resolveAppDisplayName(null)).toBe(FALLBACK_APP_NAME);
    expect(resolveAppDisplayName('')).toBe(FALLBACK_APP_NAME);
    expect(resolveAppDisplayName('Nexus ECM')).toBe(FALLBACK_APP_NAME);
    expect(resolveAppDisplayName('Petshop Hà Nội')).toBe('Petshop Hà Nội');
    expect(formatDownloadSize(1_873_154)).toBe('1.8 MB');
    expect(formatDownloadSize(512_000)).toBe('500 KB');
  });
});

describe('AppDownloadPageClient & QrMatrixSvg', () => {
  const sampleDownloadInfo = {
    appId: 'nexus-ecm',
    latestVersion: '1.0.0',
    latestVersionCode: 1,
    sizeBytes: 1_873_154,
    sha256: '1409d50e05627f70eb48786bebfeee8f934d633fee53a3ec8ca49542be642b6a',
    publishedAt: '2026-12-13T00:40:35.467Z',
    releaseNotes: ['Phiên bản Cutepets HR Android'],
    apkFileName: 'cutepets-hr-v1.0.0.apk',
    apkDownloadPath: '/downloads/cutepets-hr-v1.0.0.apk',
    metaPath: '/downloads/nexus-ecm-meta.json',
    available: true,
  };

  it('renders a scannable SVG QR matrix', () => {
    const html = renderToStaticMarkup(
      React.createElement(QrMatrixSvg, {
        value: 'http://100.115.124.62:3000/tai-ung-dung',
        label: 'Mã QR tải ứng dụng',
      }),
    );
    expect(html).toContain('<svg');
    expect(html).toContain('<path');
    expect(html).toContain('Mã QR tải ứng dụng');
  });

  it('renders Android tab with same-origin APK link, QR, Play Protect guide, and Cutepets HR fallback', () => {
    const html = renderToStaticMarkup(
      React.createElement(AppDownloadPageClient, {
        initialTab: 'android',
        initialOrigin: 'http://100.115.124.62:3000',
        downloadInfo: sampleDownloadInfo,
        initialBranding: {
          companyName: 'Nexus ECM',
          shortName: 'Nexus ECM',
          monogram: 'NE',
          logoUrl: null,
          pwaAppleTouchIconUrl: '/apple-touch-icon.png?v=test',
          live: false,
        },
      }),
    );

    expect(html).toContain('Cutepets HR');
    expect(html).toContain('/icons/android-app-icon-512.png');
    expect(html).toContain('v1.0.0');
    expect(html).toContain('1.8 MB');
    expect(html).toContain('href="/downloads/cutepets-hr-v1.0.0.apk"');
    expect(html).toContain('Play Protect');
    expect(html).toContain('/images/play-protect-install-no-scan.jpg');
    expect(html).toContain('Cài đặt mà không quét');
    expect(html).toContain('Quét ứng dụng');
    expect(html).not.toContain('Đã chặn bởi Play Protect');
    expect(html).toContain('Cho phép từ nguồn này');
    expect(html).toContain('<svg');
    expect(html).toContain('href="/login"');
  });

  it('renders iPhone tab with dynamic company name, PWA icon, and Safari Add to Home Screen steps', () => {
    const html = renderToStaticMarkup(
      React.createElement(AppDownloadPageClient, {
        initialTab: 'iphone',
        initialOrigin: 'http://100.115.124.62:3000',
        downloadInfo: sampleDownloadInfo,
        initialBranding: {
          companyName: 'Petshop Hà Nội',
          shortName: 'Petshop Hà Nội',
          monogram: 'PH',
          logoUrl: 'http://localhost:4100/api/v1/storage/download?key=company%2Flogo.png',
          pwaAppleTouchIconUrl: '/apple-touch-icon.png?v=abc123',
          live: true,
        },
      }),
    );

    expect(html).toContain('Petshop Hà Nội');
    expect(html).toContain('/apple-touch-icon.png?v=abc123');
    expect(html).toContain('Safari');
    expect(html).toContain('Chia sẻ');
    expect(html).toContain('Thêm vào Màn hình chính');
  });
});
