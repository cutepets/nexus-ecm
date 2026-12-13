import { NextResponse } from 'next/server';
import { buildPwaManifest } from '@/lib/pwa-branding-shared';
import { fetchCompanyBranding } from '@/lib/pwa-branding-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const branding = await fetchCompanyBranding();
  const manifest = buildPwaManifest(branding);

  return new NextResponse(JSON.stringify(manifest, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
