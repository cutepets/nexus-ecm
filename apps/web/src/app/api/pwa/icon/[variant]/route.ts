import { type NextRequest, NextResponse } from 'next/server';
import { fetchCompanyBranding } from '@/lib/pwa-branding-server';
import { renderPwaIconPng, resolveIconVariant } from '@/lib/pwa-icon-renderer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ variant: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { variant } = await context.params;
  const spec = resolveIconVariant(variant);
  if (!spec) {
    return NextResponse.json({ error: 'Unknown PWA icon variant' }, { status: 404 });
  }

  const branding = await fetchCompanyBranding();
  const etag = `"pwa-icon-${spec.key}-${branding.version}"`;
  const requestedVersion = request.nextUrl.searchParams.get('v')?.trim() ?? '';
  const hasMatchingVersion = Boolean(requestedVersion && requestedVersion === branding.version);

  const cacheControl = !branding.live
    ? 'no-store'
    : hasMatchingVersion
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=0, must-revalidate';

  const ifNoneMatch = request.headers.get('if-none-match');
  if (branding.live && ifNoneMatch?.includes(etag)) {
    return new NextResponse(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': cacheControl,
      },
    });
  }

  const { buffer, source } = await renderPwaIconPng(spec, branding);
  const effectiveCacheControl =
    branding.live && branding.logoUrl && source === 'fallback' ? 'no-store' : cacheControl;

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'image/png',
      'Content-Length': String(buffer.byteLength),
      ETag: etag,
      'Cache-Control': effectiveCacheControl,
      'X-Content-Type-Options': 'nosniff',
      'X-PWA-Icon-Source': source,
    },
  });
}
