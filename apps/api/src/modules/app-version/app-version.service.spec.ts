import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AppVersionService } from './app-version.service';

describe('AppVersionService', () => {
  const originalMetaDir = process.env.APP_VERSION_META_DIR;
  let tempDir: string | null = null;

  afterEach(() => {
    if (originalMetaDir === undefined) {
      delete process.env.APP_VERSION_META_DIR;
    } else {
      process.env.APP_VERSION_META_DIR = originalMetaDir;
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it('normalizes packageId aliases to canonical appId', () => {
    const service = new AppVersionService();
    expect(service.resolveCanonicalAppId('com.petshophanoi.hr')).toBe('nexus-ecm');
    expect(service.resolveCanonicalAppId('nexus-ecm')).toBe('nexus-ecm');
    expect(service.resolveCanonicalAppId('com.petshophanoi.pos')).toBe('cutepets-sapo');
  });

  it('loads metadata from JSON file and flags optional update when newer version exists', () => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'nexus-app-version-'));
    process.env.APP_VERSION_META_DIR = tempDir;
    writeFileSync(
      path.join(tempDir, 'nexus-ecm-meta.json'),
      JSON.stringify({
        appId: 'nexus-ecm',
        platform: 'android',
        latestVersion: '1.2.0',
        latestVersionCode: 12,
        minSupportedVersionCode: 10,
        forceUpdate: false,
        releaseNotes: ['Mở camera chấm công nhanh hơn', 'Tối ưu bộ nhớ đệm cục bộ'],
        downloadUrl: 'https://hr.petshophanoi.com/downloads/cutepets-hr-v1.2.0.apk',
        sha256: 'ABCDEF0123456789',
        sizeBytes: 6_291_456,
        publishedAt: '2026-12-20T09:00:00Z',
      }),
      'utf8',
    );

    const service = new AppVersionService();
    const res = service.getVersionInfo({
      appId: 'com.petshophanoi.hr',
      platform: 'android',
      currentVersionCode: 10,
    });

    expect(res).toEqual({
      appId: 'nexus-ecm',
      platform: 'android',
      latestVersion: '1.2.0',
      latestVersionCode: 12,
      minSupportedVersionCode: 10,
      forceUpdate: false,
      updateAvailable: true,
      releaseNotes: ['Mở camera chấm công nhanh hơn', 'Tối ưu bộ nhớ đệm cục bộ'],
      downloadUrl: 'https://hr.petshophanoi.com/downloads/cutepets-hr-v1.2.0.apk',
      sha256: 'abcdef0123456789',
      sizeBytes: 6_291_456,
      publishedAt: '2026-12-20T09:00:00Z',
    });
  });

  it('enforces forceUpdate when currentVersionCode is below minSupportedVersionCode', () => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'nexus-app-version-'));
    process.env.APP_VERSION_META_DIR = tempDir;
    writeFileSync(
      path.join(tempDir, 'nexus-ecm-meta.json'),
      JSON.stringify({
        latestVersion: '1.3.0',
        latestVersionCode: 13,
        minSupportedVersionCode: 11,
        forceUpdate: false,
        releaseNotes: ['Bắt buộc nâng cấp bảo mật'],
        downloadUrl: 'https://hr.petshophanoi.com/downloads/cutepets-hr-v1.3.0.apk',
        sha256: '1234567890abcdef',
        sizeBytes: 5_000_000,
        publishedAt: '2026-12-21T09:00:00Z',
      }),
      'utf8',
    );

    const service = new AppVersionService();
    const forced = service.getVersionInfo({
      appId: 'nexus-ecm',
      platform: 'android',
      currentVersionCode: 9,
    });
    expect(forced.forceUpdate).toBe(true);
    expect(forced.updateAvailable).toBe(true);

    const upToDate = service.getVersionInfo({
      appId: 'nexus-ecm',
      platform: 'android',
      currentVersionCode: 13,
    });
    expect(upToDate.forceUpdate).toBe(false);
    expect(upToDate.updateAvailable).toBe(false);
  });
});
