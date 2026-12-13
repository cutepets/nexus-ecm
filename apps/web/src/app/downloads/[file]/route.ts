import { readFile } from 'node:fs/promises';
import { type NextRequest, NextResponse } from 'next/server';
import { resolveDownloadFile } from '@/lib/app-downloads-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function buildHeaders(resolved: Extract<ReturnType<typeof resolveDownloadFile>, { ok: true }>) {
  const headers = new Headers();
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Content-Length', String(resolved.sizeBytes));
  headers.set('ETag', resolved.etag);
  headers.set('Last-Modified', new Date(resolved.mtimeMs).toUTCString());

  if (resolved.ext === '.apk') {
    headers.set('Content-Type', 'application/vnd.android.package-archive');
    headers.set('Content-Disposition', `attachment; filename="${resolved.fileName}"`);
    headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
    headers.set('Accept-Ranges', 'none');
  } else {
    headers.set('Content-Type', 'application/json; charset=utf-8');
    headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  }

  return headers;
}

function createErrorResponse(status: 400 | 404, message: string): NextResponse {
  return NextResponse.json(
    { message },
    {
      status,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
}

async function handleDownloadRequest(
  request: NextRequest,
  context: { params: Promise<{ file: string }> },
  headOnly: boolean,
): Promise<NextResponse> {
  const { file } = await context.params;
  const resolved = resolveDownloadFile(file);
  if (!resolved.ok) {
    return createErrorResponse(resolved.status, resolved.reason);
  }

  const headers = buildHeaders(resolved);

  if (resolved.ext === '.apk') {
    const ifNoneMatch = request.headers.get('if-none-match')?.trim();
    if (ifNoneMatch && ifNoneMatch === resolved.etag) {
      return new NextResponse(null, { status: 304, headers });
    }
  }

  if (headOnly) {
    return new NextResponse(null, { status: 200, headers });
  }

  const content = await readFile(resolved.filePath);
  headers.set('Content-Length', String(content.byteLength));
  return new NextResponse(new Uint8Array(content), { status: 200, headers });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ file: string }> },
): Promise<NextResponse> {
  return handleDownloadRequest(request, context, false);
}

export async function HEAD(
  request: NextRequest,
  context: { params: Promise<{ file: string }> },
): Promise<NextResponse> {
  return handleDownloadRequest(request, context, true);
}
