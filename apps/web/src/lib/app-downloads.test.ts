import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it } from 'vitest';
import { GET, HEAD } from '@/app/downloads/[file]/route';
import {
  isSafeDownloadFileName,
  readAndroidDownloadInfo,
  resolveAppDownloadDir,
  resolveDownloadFile,
} from './app-downloads-server';

const originalDownloadDir = process.env.APP_DOWNLOAD_DIR;
const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  if (originalDownloadDir === undefined) {
    delete process.env.APP_DOWNLOAD_DIR;
  } else {
    process.env.APP_DOWNLOAD_DIR = originalDownloadDir;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('app-downloads-server', () => {
  it('resolves APP_DOWNLOAD_DIR from env or works from both repo root and apps/web cwd', () => {
    const fakeRepo = createTempDir('nexus-dl-repo-');
    const distApk = path.join(fakeRepo, 'apps', 'android', 'dist-apk');
    const webCwd = path.join(fakeRepo, 'apps', 'web');
    mkdirSync(distApk, { recursive: true });
    mkdirSync(webCwd, { recursive: true });

    expect(resolveAppDownloadDir({ cwd: fakeRepo, envDir: '' })).toBe(distApk);
    expect(resolveAppDownloadDir({ cwd: webCwd, envDir: '' })).toBe(distApk);

    const customDir = createTempDir('nexus-dl-custom-');
    expect(resolveAppDownloadDir({ cwd: webCwd, envDir: customDir })).toBe(customDir);
  });

  it('strictly blocks path traversal and non-.apk/.json extensions', () => {
    expect(isSafeDownloadFileName('cutepets-hr-v1.0.0.apk')).toBe(true);
    expect(isSafeDownloadFileName('nexus-ecm-meta.json')).toBe(true);

    expect(isSafeDownloadFileName('../cutepets-hr-v1.0.0.apk')).toBe(false);
    expect(isSafeDownloadFileName('..\\cutepets-hr-v1.0.0.apk')).toBe(false);
    expect(isSafeDownloadFileName('sub/cutepets-hr-v1.0.0.apk')).toBe(false);
    expect(isSafeDownloadFileName('%2e%2e%2fsecret.apk')).toBe(false);
    expect(isSafeDownloadFileName('.env')).toBe(false);
    expect(isSafeDownloadFileName('release.txt')).toBe(false);
    expect(isSafeDownloadFileName('keystore.jks')).toBe(false);
    expect(isSafeDownloadFileName('')).toBe(false);
  });

  it('reads metadata and disk APK size with same-origin download path', () => {
    const dir = createTempDir('nexus-dl-meta-');
    const apkBytes = Buffer.from('PK\x03\x04dummy-apk-payload');
    writeFileSync(path.join(dir, 'cutepets-hr-v1.2.0.apk'), apkBytes);
    writeFileSync(
      path.join(dir, 'nexus-ecm-meta.json'),
      JSON.stringify({
        appId: 'nexus-ecm',
        latestVersion: '1.2.0',
        latestVersionCode: 12,
        downloadUrl: 'https://hr.petshophanoi.com/downloads/cutepets-hr-v1.2.0.apk',
        sha256: 'abc123',
        sizeBytes: 999999,
        publishedAt: '2026-12-13T00:40:35.467Z',
        releaseNotes: ['Bản thử nghiệm'],
      }),
      'utf8',
    );

    const info = readAndroidDownloadInfo({ envDir: dir });
    expect(info).toEqual({
      appId: 'nexus-ecm',
      latestVersion: '1.2.0',
      latestVersionCode: 12,
      sizeBytes: apkBytes.byteLength,
      sha256: 'abc123',
      publishedAt: '2026-12-13T00:40:35.467Z',
      releaseNotes: ['Bản thử nghiệm'],
      apkFileName: 'cutepets-hr-v1.2.0.apk',
      apkDownloadPath: '/downloads/cutepets-hr-v1.2.0.apk',
      metaPath: '/downloads/nexus-ecm-meta.json',
      available: true,
    });

    const resolved = resolveDownloadFile('cutepets-hr-v1.2.0.apk', { envDir: dir });
    expect(resolved.ok).toBe(true);
  });
});

describe('/downloads/[file] route handler', () => {
  it('serves APK with attachment headers, ETag 304, HEAD, and serves JSON with no-store', async () => {
    const dir = createTempDir('nexus-dl-route-');
    const apkBytes = Buffer.from('PK\x03\x04signed-apk-content');
    const metaPayload = {
      appId: 'nexus-ecm',
      latestVersion: '1.0.0',
      sizeBytes: apkBytes.byteLength,
    };
    writeFileSync(path.join(dir, 'cutepets-hr-v1.0.0.apk'), apkBytes);
    writeFileSync(path.join(dir, 'nexus-ecm-meta.json'), JSON.stringify(metaPayload), 'utf8');
    writeFileSync(path.join(dir, 'secret.txt'), 'nope', 'utf8');
    process.env.APP_DOWNLOAD_DIR = dir;

    const apkRes = await GET(
      new NextRequest('http://localhost:3000/downloads/cutepets-hr-v1.0.0.apk'),
      { params: Promise.resolve({ file: 'cutepets-hr-v1.0.0.apk' }) },
    );
    expect(apkRes.status).toBe(200);
    expect(apkRes.headers.get('content-type')).toBe('application/vnd.android.package-archive');
    expect(apkRes.headers.get('content-disposition')).toBe(
      'attachment; filename="cutepets-hr-v1.0.0.apk"',
    );
    expect(apkRes.headers.get('content-length')).toBe(String(apkBytes.byteLength));
    expect(apkRes.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
    expect(apkRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await apkRes.arrayBuffer())).toEqual(apkBytes);

    const etag = apkRes.headers.get('etag');
    expect(etag).toBeTruthy();

    const notModifiedRes = await GET(
      new NextRequest('http://localhost:3000/downloads/cutepets-hr-v1.0.0.apk', {
        headers: { 'if-none-match': etag ?? '' },
      }),
      { params: Promise.resolve({ file: 'cutepets-hr-v1.0.0.apk' }) },
    );
    expect(notModifiedRes.status).toBe(304);

    const headRes = await HEAD(
      new NextRequest('http://localhost:3000/downloads/cutepets-hr-v1.0.0.apk', {
        method: 'HEAD',
      }),
      { params: Promise.resolve({ file: 'cutepets-hr-v1.0.0.apk' }) },
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('content-length')).toBe(String(apkBytes.byteLength));
    expect(await headRes.text()).toBe('');

    const jsonRes = await GET(
      new NextRequest('http://localhost:3000/downloads/nexus-ecm-meta.json'),
      { params: Promise.resolve({ file: 'nexus-ecm-meta.json' }) },
    );
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(jsonRes.headers.get('cache-control')).toBe('no-store, no-cache, must-revalidate');
    expect(await jsonRes.json()).toEqual(metaPayload);

    const traversalRes = await GET(
      new NextRequest('http://localhost:3000/downloads/..%2Fsecret.apk'),
      { params: Promise.resolve({ file: '../secret.apk' }) },
    );
    expect(traversalRes.status).toBe(400);

    const disallowedExtRes = await GET(
      new NextRequest('http://localhost:3000/downloads/secret.txt'),
      { params: Promise.resolve({ file: 'secret.txt' }) },
    );
    expect(disallowedExtRes.status).toBe(400);

    const missingRes = await GET(
      new NextRequest('http://localhost:3000/downloads/missing-v9.9.9.apk'),
      { params: Promise.resolve({ file: 'missing-v9.9.9.apk' }) },
    );
    expect(missingRes.status).toBe(404);
  });
});
