import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import { Providers } from '@/lib/providers';
import { BrandTitle } from '@/components/shared/brand-title';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });

const description = 'Phần mềm quản lý nhân sự và chấm công';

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
