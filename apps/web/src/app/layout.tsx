import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import { Providers } from '@/lib/providers';
import { BrandTitle } from '@/components/shared/brand-title';
import { MobileZoomLock } from '@/components/layout/mobile-zoom-lock';
import { buildPwaAssetUrls, PWA_DESCRIPTION, PWA_THEME_COLOR } from '@/lib/pwa-branding-shared';
import { fetchCompanyBranding } from '@/lib/pwa-branding-server';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  themeColor: PWA_THEME_COLOR,
};

export async function generateMetadata(): Promise<Metadata> {
  const branding = await fetchCompanyBranding();
  const { companyName, shortName, shareImageUrl, version } = branding;
  const pwaUrls = buildPwaAssetUrls(version);

  return {
    title: { default: companyName, template: `%s - ${companyName}` },
    description: PWA_DESCRIPTION,
    manifest: pwaUrls.manifestUrl,
    appleWebApp: {
      capable: true,
      title: shortName,
      statusBarStyle: 'default',
    },
    other: {
      'apple-mobile-web-app-capable': 'yes',
    },
    icons: {
      icon: [
        { url: pwaUrls.icon192Url, sizes: '192x192', type: 'image/png' },
        { url: pwaUrls.icon512Url, sizes: '512x512', type: 'image/png' },
      ],
      apple: [{ url: pwaUrls.appleTouchIconUrl, sizes: '180x180', type: 'image/png' }],
    },
    openGraph: {
      title: companyName,
      description: PWA_DESCRIPTION,
      type: 'website',
      ...(shareImageUrl
        ? {
            images: [
              {
                url: shareImageUrl,
                width: 1200,
                height: 630,
                alt: `${companyName} - ảnh xem trước`,
              },
            ],
          }
        : {}),
    },
    twitter: {
      card: 'summary_large_image',
      title: companyName,
      description: PWA_DESCRIPTION,
      ...(shareImageUrl ? { images: [shareImageUrl] } : {}),
    },
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" className={inter.variable}>
      <body>
        <Providers>
          <MobileZoomLock />
          <BrandTitle />
          {children}
        </Providers>
      </body>
    </html>
  );
}
