import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import { Providers } from '@/lib/providers';
import { BrandTitle } from '@/components/shared/brand-title';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });

const description = 'Phần mềm quản lý nhân sự và chấm công';

export const viewport: Viewport = {
  themeColor: '#1D1D1F',
};

export async function generateMetadata(): Promise<Metadata> {
  const configuredApiUrl =
    process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4100';
  const apiBase = configuredApiUrl.replace(/\/api\/v1\/?$/, '');
  let companyName = 'Nexus ECM';
  let shareImageUrl: string | undefined;

  try {
    const response = await fetch(`${apiBase.replace(/\/$/, '')}/api/v1/settings/branding`, {
      cache: 'no-store',
    });
    if (response.ok) {
      const branding = (await response.json()) as {
        companyName?: string;
        shareImageUrl?: string | null;
      };
      companyName = branding.companyName?.trim() || companyName;
      shareImageUrl = branding.shareImageUrl || undefined;
    }
  } catch {
    // Keep metadata usable when the API is temporarily unavailable.
  }

  return {
    title: { default: companyName, template: `%s - ${companyName}` },
    description,
    manifest: '/manifest.webmanifest',
    appleWebApp: {
      capable: true,
      title: companyName,
      statusBarStyle: 'default',
    },
    icons: {
      icon: [
        { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
      apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
    },
    openGraph: {
      title: companyName,
      description,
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
      description,
      ...(shareImageUrl ? { images: [shareImageUrl] } : {}),
    },
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" className={inter.variable}>
      <body>
        <Providers>
          <BrandTitle />
          {children}
        </Providers>
      </body>
    </html>
  );
}
