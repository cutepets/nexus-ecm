import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as getManifest } from '@/app/api/pwa/manifest/route';
import { GET as getPwaIcon } from '@/app/api/pwa/icon/[variant]/route';
import {
  buildPwaAssetUrls,
  buildPwaManifest,
  DEFAULT_COMPANY_NAME,
  deriveCompanyMonogram,
  deriveShortName,
  extractStableLogoIdentity,
  normalizePwaBranding,
} from './pwa-branding-shared';
import {
  detectImageMime,
  fitDimensions,
  readImageDimensions,
  type ServerCompanyBranding,
} from './pwa-branding-server';
import {
  clearPwaIconCache,
  PWA_ICON_VARIANTS,
  renderPwaIconPng,
  resolveIconVariant,
} from './pwa-icon-renderer';

// Valid 1x1 red PNG
const SAMPLE_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
  'base64',
);

// Valid 1x1 JPEG
const SAMPLE_JPEG_BUFFER = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==',
  'base64',
);

function assertPngDimensions(buffer: Buffer, expectedWidth: number, expectedHeight: number) {
  expect(buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(buffer.readUInt32BE(16)).toBe(expectedWidth);
  expect(buffer.readUInt32BE(20)).toBe(expectedHeight);
}

afterEach(() => {
  clearPwaIconCache();
  vi.restoreAllMocks();
});

describe('pwa-branding-shared', () => {
  it('normalizes company name, short name, and Vietnamese monogram with clean fallbacks', () => {
    const fallback = normalizePwaBranding({ companyName: '   ', logoUrl: null });
    expect(fallback.companyName).toBe(DEFAULT_COMPANY_NAME);
    expect(fallback.shortName).toBe(DEFAULT_COMPANY_NAME);
    expect(fallback.monogram).toBe('NE');

    expect(deriveCompanyMonogram('Cutepets')).toBe('C');
    expect(deriveCompanyMonogram('Đông Á Petshop')).toBe('DA');
    expect(deriveShortName('Cutepets')).toBe('Cutepets');
    expect(deriveShortName('Công ty TNHH Dịch vụ Thú cưng Cutepets Hà Nội Việt Nam')).toBe(
      'Công ty TNHH Dịch vụ Thú cưng',
    );
  });

  it('keeps cache-busting version stable across rotating presigned signatures and changes on real updates', () => {
    const first = normalizePwaBranding({
      companyName: 'Cutepets',
      logoUrl:
        'http://localhost:4100/api/v1/storage/download?key=company%2Fbrand%2Flogo-a.jpg&expires=1000&signature=aaa',
    });
    const sameLogoRotatedSig = normalizePwaBranding({
      companyName: 'Cutepets',
      logoUrl:
        'http://localhost:4100/api/v1/storage/download?key=company%2Fbrand%2Flogo-a.jpg&expires=9999&signature=bbb',
    });
    const newLogo = normalizePwaBranding({
      companyName: 'Cutepets',
      logoUrl:
        'http://localhost:4100/api/v1/storage/download?key=company%2Fbrand%2Flogo-b.jpg&expires=9999&signature=ccc',
    });
    const renamed = normalizePwaBranding({
      companyName: 'Cutepets Studio',
      logoUrl:
        'http://localhost:4100/api/v1/storage/download?key=company%2Fbrand%2Flogo-a.jpg&expires=9999&signature=bbb',
    });
    const removedLogo = normalizePwaBranding({
      companyName: 'Cutepets',
      logoUrl: null,
    });

    expect(extractStableLogoIdentity(first.logoUrl)).toBe('key:company/brand/logo-a.jpg');
    expect(first.version).toBe(sameLogoRotatedSig.version);
    expect(newLogo.version).not.toBe(first.version);
    expect(renamed.version).not.toBe(first.version);
    expect(removedLogo.version).not.toBe(first.version);
  });

  it('builds valid web app manifest with any and maskable icons carrying cache-busting version', () => {
    const branding = normalizePwaBranding({
      companyName: 'Cutepets',
      logoUrl: 'http://localhost:4100/api/v1/storage/download?key=company%2Fbrand%2Flogo.jpg',
    });
    const manifest = buildPwaManifest(branding);
    const urls = buildPwaAssetUrls(branding.version);

    expect(manifest.name).toBe('Cutepets');
    expect(manifest.short_name).toBe('Cutepets');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/dashboard');
    expect(manifest.icons).toEqual([
      { src: urls.icon192Url, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: urls.icon512Url, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: urls.iconMaskable192Url, sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: urls.iconMaskable512Url, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ]);
  });
});

describe('pwa-branding-server image inspection', () => {
  it('detects MIME from magic bytes and reads dimensions accurately', () => {
    expect(detectImageMime(SAMPLE_PNG_BUFFER)).toBe('image/png');
    expect(detectImageMime(SAMPLE_JPEG_BUFFER)).toBe('image/jpeg');
    expect(detectImageMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe(
      'image/svg+xml',
    );
    expect(detectImageMime(Buffer.from('not-an-image'))).toBeNull();

    expect(readImageDimensions(SAMPLE_PNG_BUFFER, 'image/png')).toEqual({ width: 1, height: 1 });
    expect(readImageDimensions(SAMPLE_JPEG_BUFFER, 'image/jpeg')).toEqual({ width: 1, height: 1 });

    expect(fitDimensions({ width: 400, height: 200 }, 160)).toEqual({ width: 160, height: 80 });
    expect(fitDimensions({ width: 100, height: 200 }, 160)).toEqual({ width: 80, height: 160 });
    expect(fitDimensions(null, 160)).toEqual({ width: 160, height: 160 });
  });
});

describe('pwa-icon-renderer', () => {
  it('resolves all supported icon variants and rejects unknown variants', () => {
    expect(resolveIconVariant('180')?.size).toBe(180);
    expect(resolveIconVariant('192')?.size).toBe(192);
    expect(resolveIconVariant('512')?.size).toBe(512);
    expect(resolveIconVariant('maskable-192')).toMatchObject({ size: 192, purpose: 'maskable' });
    expect(resolveIconVariant('maskable-512')).toMatchObject({ size: 512, purpose: 'maskable' });
    expect(resolveIconVariant('maskable')).toMatchObject({ size: 512, purpose: 'maskable' });
    expect(resolveIconVariant('999')).toBeNull();
  });

  it('renders exact-dimension PNGs for 180, 192, 512, and maskable from company logo', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(new Uint8Array(SAMPLE_PNG_BUFFER), {
        status: 200,
        // Intentionally mismatch Content-Type to match StorageService.putBase64Image behavior.
        headers: { 'Content-Type': 'image/jpeg' },
      });
    });

    const branding: ServerCompanyBranding = {
      ...normalizePwaBranding({
        companyName: 'Cutepets',
        logoUrl: 'http://localhost:4100/api/v1/storage/download?key=company%2Fbrand%2Flogo.jpg',
      }),
      live: true,
    };

    for (const spec of Object.values(PWA_ICON_VARIANTS)) {
      const rendered = await renderPwaIconPng(spec, branding, {
        fetchImpl: fetchMock as unknown as typeof fetch,
      });
      expect(rendered.source).toBe('logo');
      assertPngDimensions(rendered.buffer, spec.size, spec.size);
    }
  });

  it('renders clean monogram fallback PNGs when logo is unset or unavailable', async () => {
    const brandingWithoutLogo: ServerCompanyBranding = {
      ...normalizePwaBranding({ companyName: '', logoUrl: null }),
      live: true,
    };

    const fallback180 = await renderPwaIconPng(PWA_ICON_VARIANTS['180'], brandingWithoutLogo);
    expect(fallback180.source).toBe('fallback');
    assertPngDimensions(fallback180.buffer, 180, 180);

    const fallbackMaskable = await renderPwaIconPng(
      PWA_ICON_VARIANTS['maskable-512'],
      brandingWithoutLogo,
    );
    expect(fallbackMaskable.source).toBe('fallback');
    assertPngDimensions(fallbackMaskable.buffer, 512, 512);
  });
});

describe('PWA route handlers', () => {
  it('serves dynamic manifest with no-store cache headers reflecting live company settings', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          companyName: 'Cutepets',
          logoUrl: 'http://localhost:4100/api/v1/storage/download?key=company%2Fbrand%2Fabc.jpg',
          shareImageUrl: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const response = await getManifest();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/manifest+json; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-cache, no-store, must-revalidate');

    const body = (await response.json()) as {
      name: string;
      short_name: string;
      icons: Array<{ src: string; sizes: string; purpose: string }>;
    };
    expect(body.name).toBe('Cutepets');
    expect(body.short_name).toBe('Cutepets');
    expect(body.icons).toHaveLength(4);
    expect(body.icons.every((icon) => icon.src.includes('?v='))).toBe(true);
  });

  it('serves versioned immutable icons, revalidates unversioned icons, supports 304 ETag, and 404s unknown variants', async () => {
    const notFound = await getPwaIcon(new NextRequest('http://localhost:3000/api/pwa/icon/999'), {
      params: Promise.resolve({ variant: '999' }),
    });
    expect(notFound.status).toBe(404);

    const brandingPayload = {
      companyName: 'Cutepets',
      logoUrl: 'http://localhost:4100/api/v1/storage/download?key=company%2Fbrand%2Fabc.jpg',
      shareImageUrl: null,
    };
    const expectedVersion = normalizePwaBranding(brandingPayload).version;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/v1/settings/branding')) {
        return new Response(JSON.stringify(brandingPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(new Uint8Array(SAMPLE_PNG_BUFFER), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    });

    // Versioned request matching current version -> immutable cache
    const versionedRes = await getPwaIcon(
      new NextRequest(`http://localhost:3000/api/pwa/icon/180?v=${expectedVersion}`),
      { params: Promise.resolve({ variant: '180' }) },
    );
    expect(versionedRes.status).toBe(200);
    expect(versionedRes.headers.get('content-type')).toBe('image/png');
    expect(versionedRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    const etag = versionedRes.headers.get('etag');
    expect(etag).toBe(`"pwa-icon-180-${expectedVersion}"`);
    assertPngDimensions(Buffer.from(await versionedRes.arrayBuffer()), 180, 180);

    // Unversioned request -> must-revalidate so Safari/SW gets updates without rebuild
    const unversionedRes = await getPwaIcon(
      new NextRequest('http://localhost:3000/api/pwa/icon/180'),
      { params: Promise.resolve({ variant: '180' }) },
    );
    expect(unversionedRes.status).toBe(200);
    expect(unversionedRes.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');

    // Conditional request matching ETag -> 304 Not Modified
    const conditionalRes = await getPwaIcon(
      new NextRequest('http://localhost:3000/api/pwa/icon/180', {
        headers: { 'if-none-match': etag ?? '' },
      }),
      { params: Promise.resolve({ variant: '180' }) },
    );
    expect(conditionalRes.status).toBe(304);
    expect(fetchSpy).toHaveBeenCalled();
  });
});
