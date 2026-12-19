import { vi } from 'vitest';
import {
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { GoogleDriveAuthError, GoogleDriveStorageProvider } from './google-drive-storage.provider';
import {
  resolveStorageRequestOrigin,
  runWithStorageRequestOrigin,
} from './storage-request-context';
import sharp from 'sharp';
import {
  DRIVE_READ_THROUGH_CACHE_PREFIX,
  MAX_BRAND_RAM_CACHE_ENTRIES,
  MAX_BRAND_RAM_CACHE_ITEM_BYTES,
  MAX_BRAND_RAM_CACHE_TOTAL_BYTES,
  StorageService,
} from './storage.service';
import {
  invalidateCompanyTimezoneCache,
  loadCompanyTimezone,
} from '../../common/utils/company-time';

describe('StorageService.signedProxyUrl', () => {
  const originalEnv = {
    NODE_ENV: process.env.NODE_ENV,
    PUBLIC_API_URL: process.env.PUBLIC_API_URL,
    API_URL: process.env.API_URL,
    API_PORT: process.env.API_PORT,
    JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET,
  };

  function createService() {
    const googleDrive = {
      isConfigured: vi.fn().mockResolvedValue(false),
      isSelected: vi.fn().mockResolvedValue(false),
    };
    return new StorageService(googleDrive as unknown as GoogleDriveStorageProvider);
  }

  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = 'test-storage-signing-secret';
    delete process.env.PUBLIC_API_URL;
    delete process.env.API_URL;
    delete process.env.API_PORT;
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it('(a) uses configured PUBLIC_API_URL or API_URL origin in production without double slashes', async () => {
    process.env.NODE_ENV = 'production';
    process.env.PUBLIC_API_URL = 'https://cdn.example.com///';
    process.env.API_URL = 'https://api.example.com';

    const service = createService();
    const downloadUrl = await service.presignedDownload('avatars/u1/photo.jpg', 300);
    const parsedPublic = new URL(downloadUrl);

    expect(parsedPublic.origin).toBe('https://cdn.example.com');
    expect(parsedPublic.pathname).toBe('/api/v1/storage/download');
    expect(downloadUrl).not.toContain('//api/v1');
    expect(parsedPublic.searchParams.get('key')).toBe('avatars/u1/photo.jpg');
    expect(() =>
      service.verifySignedRequest(
        'GET',
        parsedPublic.searchParams.get('key')!,
        parsedPublic.searchParams.get('expires')!,
        parsedPublic.searchParams.get('signature')!,
      ),
    ).not.toThrow();

    delete process.env.PUBLIC_API_URL;
    process.env.API_URL = 'https://api.example.com/';
    const upload = await service.presignedUpload('documents/report.pdf', 300);
    const parsedApi = new URL(upload.url);

    expect(parsedApi.origin).toBe('https://api.example.com');
    expect(parsedApi.pathname).toBe('/api/v1/storage/upload');
    expect(upload.url).not.toContain('//api/v1');
  });

  it('(b) throws in production when both PUBLIC_API_URL and API_URL are missing or blank', async () => {
    process.env.NODE_ENV = 'production';
    process.env.API_PORT = '4000';

    const service = createService();
    await expect(service.presignedDownload('avatars/u1/photo.jpg')).rejects.toThrow(
      InternalServerErrorException,
    );

    process.env.PUBLIC_API_URL = '   ';
    process.env.API_URL = '   ';
    await expect(service.presignedUpload('documents/report.pdf')).rejects.toThrow(
      InternalServerErrorException,
    );
  });

  it('(c) prioritizes PUBLIC_API_URL over API_URL and API_PORT in non-production', async () => {
    process.env.NODE_ENV = 'development';
    process.env.PUBLIC_API_URL = '  http://localhost:4100/  ';
    process.env.API_URL = 'http://api:4000';
    process.env.API_PORT = '4000';

    const service = createService();
    const downloadUrl = await service.presignedDownload('attendance/e1/in/photo.jpg', 300);
    const parsed = new URL(downloadUrl);

    expect(parsed.origin).toBe('http://localhost:4100');
    expect(parsed.pathname).toBe('/api/v1/storage/download');
    expect(downloadUrl).not.toContain('//api/v1');
  });

  it('(d) falls back to API_URL when PUBLIC_API_URL is blank in non-production', async () => {
    process.env.NODE_ENV = 'development';
    process.env.PUBLIC_API_URL = '   ';
    process.env.API_URL = 'http://localhost:4100/';
    process.env.API_PORT = '4000';

    const service = createService();
    const downloadUrl = await service.presignedDownload('attendance/e1/out/photo.jpg', 300);
    const parsed = new URL(downloadUrl);

    expect(parsed.origin).toBe('http://localhost:4100');
    expect(parsed.pathname).toBe('/api/v1/storage/download');
    expect(downloadUrl).not.toContain('//api/v1');
  });

  it('(e) falls back to http://localhost:${API_PORT || 4100} when both PUBLIC_API_URL and API_URL are blank in non-production', async () => {
    process.env.NODE_ENV = 'development';
    process.env.PUBLIC_API_URL = '';
    process.env.API_URL = '   ';
    process.env.API_PORT = '4200';

    const service = createService();
    const withPortUrl = await service.presignedDownload('avatars/u1/custom-port.jpg', 300);
    expect(new URL(withPortUrl).origin).toBe('http://localhost:4200');
    expect(new URL(withPortUrl).pathname).toBe('/api/v1/storage/download');

    delete process.env.API_PORT;
    const defaultPortUrl = await service.presignedDownload('avatars/u1/default-port.jpg', 300);
    expect(new URL(defaultPortUrl).origin).toBe('http://localhost:4100');
    expect(new URL(defaultPortUrl).pathname).toBe('/api/v1/storage/download');

    process.env.API_PORT = '   ';
    const blankPortUrl = await service.presignedDownload('avatars/u1/blank-port.jpg', 300);
    expect(new URL(blankPortUrl).origin).toBe('http://localhost:4100');
    expect(new URL(blankPortUrl).pathname).toBe('/api/v1/storage/download');
  });

  it('(f) rewrites loopback origin to request host (Tailscale/LAN) in non-production only', async () => {
    process.env.NODE_ENV = 'development';
    process.env.PUBLIC_API_URL = 'http://localhost:4100';
    const service = createService();

    const tailscaleOrigin = resolveStorageRequestOrigin({
      headers: { host: '100.115.124.62:4100' },
    } as IncomingMessage);
    expect(tailscaleOrigin).toBe('http://100.115.124.62:4100');

    const lanOrigin = resolveStorageRequestOrigin({
      headers: { host: '192.168.1.87:4100' },
    } as IncomingMessage);
    expect(lanOrigin).toBe('http://192.168.1.87:4100');

    await new Promise<void>((resolve, reject) => {
      runWithStorageRequestOrigin(tailscaleOrigin, () => {
        service
          .presignedDownload('leave/e1/evidence/p.jpg', 300)
          .then((downloadUrl) => {
            expect(new URL(downloadUrl).origin).toBe('http://100.115.124.62:4100');
            return service.presignedUpload('leave/documents/doc.jpg', 300);
          })
          .then((upload) => {
            expect(new URL(upload.url).origin).toBe('http://100.115.124.62:4100');
            resolve();
          })
          .catch(reject);
      });
    });

    process.env.NODE_ENV = 'production';
    process.env.PUBLIC_API_URL = 'https://cdn.example.com';
    await new Promise<void>((resolve, reject) => {
      runWithStorageRequestOrigin(lanOrigin, () => {
        service
          .presignedDownload('leave/e1/evidence/p.jpg', 300)
          .then((downloadUrl) => {
            expect(new URL(downloadUrl).origin).toBe('https://cdn.example.com');
            resolve();
          })
          .catch(reject);
      });
    });
  });
});

describe('StorageService Google Drive fallback, download safety & sync', () => {
  function createStorageWithMocks(overrides?: {
    selectedProvider?: 'MINIO' | 'GOOGLE_DRIVE';
    driveConfigured?: boolean;
  }) {
    const selectedProvider = overrides?.selectedProvider ?? 'GOOGLE_DRIVE';
    const driveConfigured = overrides?.driveConfigured ?? true;
    const minioObjects = new Map<
      string,
      { body: Buffer; contentType: string; meta: Record<string, string> }
    >();

    const googleDrive = {
      getSelectedProvider: vi.fn().mockResolvedValue(selectedProvider),
      isSelected: vi.fn().mockResolvedValue(selectedProvider === 'GOOGLE_DRIVE'),
      isConfigured: vi.fn().mockResolvedValue(driveConfigured),
      putObjectStream: vi.fn(),
      getObject: vi.fn(),
      deleteObject: vi.fn(),
      listManagedObjects: vi.fn().mockResolvedValue([]),
    };

    const service = new StorageService(googleDrive as unknown as GoogleDriveStorageProvider);

    const mockClient = {
      putObject: vi.fn(
        async (
          _bucket: string,
          key: string,
          stream: Readable,
          _size: number | undefined,
          meta: Record<string, string>,
        ) => {
          const chunks: Buffer[] = [];
          for await (const chunk of stream)
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          minioObjects.set(key, {
            body: Buffer.concat(chunks),
            contentType: meta['Content-Type'] ?? 'application/octet-stream',
            meta,
          });
        },
      ),
      statObject: vi.fn(async (_bucket: string, key: string) => {
        const entry = minioObjects.get(key);
        if (!entry) {
          throw Object.assign(new Error('The specified key does not exist.'), {
            code: 'NoSuchKey',
          });
        }
        return {
          size: entry.body.length,
          metaData: { 'content-type': entry.contentType },
        };
      }),
      getObject: vi.fn(async (_bucket: string, key: string) => {
        const entry = minioObjects.get(key);
        if (!entry) {
          throw Object.assign(new Error('The specified key does not exist.'), {
            code: 'NoSuchKey',
          });
        }
        return Readable.from(entry.body);
      }),
      removeObject: vi.fn(async (_bucket: string, key: string) => {
        minioObjects.delete(key);
      }),
      listObjectsV2: vi.fn(() => {
        const emitter = Object.assign(new EventEmitter(), {
          paused: false,
          pause() {
            this.paused = true;
          },
          resume() {
            this.paused = false;
          },
        });
        setImmediate(() => {
          for (const [name, entry] of minioObjects.entries()) {
            emitter.emit('data', { name, size: entry.body.length });
          }
          emitter.emit('end');
        });
        return emitter;
      }),
    };

    (service as unknown as { client: typeof mockClient }).client = mockClient;
    return { service, googleDrive, mockClient, minioObjects };
  }

  it('falls back to MinIO with metadata when Google Drive fails with invalid_grant during putBase64Image (check-in/out/approval)', async () => {
    const { service, googleDrive, minioObjects } = createStorageWithMocks({
      selectedProvider: 'GOOGLE_DRIVE',
      driveConfigured: true,
    });
    googleDrive.putObjectStream.mockRejectedValue(
      new GoogleDriveAuthError('expired', 'invalid_grant'),
    );

    const payload = Buffer.from('fake-jpeg-bytes').toString('base64');
    const key = await service.putBase64Image(
      'attendance/emp-1/in',
      `data:image/jpeg;base64,${payload}`,
    );

    expect(key).toMatch(/^attendance\/emp-1\/in\/.+\.jpg$/);
    const saved = minioObjects.get(key);
    expect(saved).toBeDefined();
    expect(saved?.body.toString('utf8')).toBe('fake-jpeg-bytes');
    expect(saved?.meta['x-amz-meta-nexus-fallback-source']).toBe('google-drive-fallback');
    expect(saved?.meta['x-amz-meta-nexus-fallback-reason']).toBe('invalid_grant');
  });

  it('writes straight to MinIO fallback when Drive is selected but unverified (no 500 on attendance)', async () => {
    const { service, googleDrive, minioObjects } = createStorageWithMocks({
      selectedProvider: 'GOOGLE_DRIVE',
      driveConfigured: false,
    });

    const key = await service.putObject(
      'attendance/emp-1/out',
      'photo.jpg',
      Buffer.from('out-photo'),
      'image/jpeg',
    );

    expect(googleDrive.putObjectStream).not.toHaveBeenCalled();
    expect(minioObjects.get(key)?.meta['x-amz-meta-nexus-fallback-reason']).toBe(
      'drive_unverified',
    );
  });

  it('falls back to MinIO on unread stream in putObjectStream, but throws 503 if stream was already read', async () => {
    const { service, googleDrive, minioObjects } = createStorageWithMocks({
      selectedProvider: 'GOOGLE_DRIVE',
      driveConfigured: true,
    });
    googleDrive.putObjectStream.mockRejectedValueOnce(
      new GoogleDriveAuthError('expired', 'invalid_grant'),
    );

    const unreadStream = Readable.from(Buffer.from('unread-data'));
    await service.putObjectStream(
      'attendance/emp-1/approval/doc.jpg',
      unreadStream,
      11,
      'image/jpeg',
    );
    expect(minioObjects.get('attendance/emp-1/approval/doc.jpg')?.body.toString('utf8')).toBe(
      'unread-data',
    );

    googleDrive.putObjectStream.mockImplementationOnce(async (_k: string, stream: Readable) => {
      for await (const _chunk of stream) {
        // Consume stream before failing mid-upload.
      }
      throw new GoogleDriveAuthError('expired mid-upload', 'invalid_grant');
    });
    const consumedStream = Readable.from(Buffer.from('consumed-data'));
    await expect(
      service.putObjectStream(
        'attendance/emp-1/approval/doc2.jpg',
        consumedStream,
        13,
        'image/jpeg',
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(minioObjects.has('attendance/emp-1/approval/doc2.jpg')).toBe(false);
  });

  it('downloads from MinIO backup when Drive fails with invalid_grant, and returns 503 if absent from MinIO', async () => {
    const { service, googleDrive, minioObjects } = createStorageWithMocks({
      selectedProvider: 'GOOGLE_DRIVE',
      driveConfigured: true,
    });
    minioObjects.set('attendance/emp-1/in/fallback.jpg', {
      body: Buffer.from('fallback-image'),
      contentType: 'image/jpeg',
      meta: {},
    });
    googleDrive.getObject.mockRejectedValue(new GoogleDriveAuthError('expired', 'invalid_grant'));

    const result = await service.getObjectForDownload('attendance/emp-1/in/fallback.jpg');
    expect(result.size).toBe('fallback-image'.length);
    expect(result.contentType).toBe('image/jpeg');

    await expect(
      service.getObjectForDownload('attendance/emp-1/in/drive-only.jpg'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('returns 404 NotFoundException (never raw S3Error 500) when object is missing in both healthy Drive and MinIO', async () => {
    const { service, googleDrive } = createStorageWithMocks({
      selectedProvider: 'GOOGLE_DRIVE',
      driveConfigured: true,
    });
    googleDrive.getObject.mockResolvedValue(null);

    await expect(
      service.getObjectForDownload('attendance/emp-1/in/missing.jpg'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reads MinIO first when storageProvider is MINIO even if Drive is still marked configured', async () => {
    const { service, googleDrive, minioObjects } = createStorageWithMocks({
      selectedProvider: 'MINIO',
      driveConfigured: true,
    });
    minioObjects.set('attendance/emp-1/in/local.jpg', {
      body: Buffer.from('minio-image'),
      contentType: 'image/jpeg',
      meta: {},
    });

    const result = await service.getObjectForDownload('attendance/emp-1/in/local.jpg');
    expect(result.size).toBe('minio-image'.length);
    expect(googleDrive.getObject).not.toHaveBeenCalled();
  });

  it('counts pending Drive sync objects excluding MinIO-preferred namespaces and syncs them cleanly', async () => {
    const { service, googleDrive, minioObjects } = createStorageWithMocks({
      selectedProvider: 'GOOGLE_DRIVE',
      driveConfigured: true,
    });
    minioObjects.set('avatars/u1/avatar.jpg', {
      body: Buffer.from('ava'),
      contentType: 'image/jpeg',
      meta: {},
    });
    minioObjects.set('company/brand/logo.png', {
      body: Buffer.from('logo'),
      contentType: 'image/png',
      meta: {},
    });
    minioObjects.set('attendance/emp-1/in/fb1.jpg', {
      body: Buffer.from('photo1'),
      contentType: 'image/jpeg',
      meta: {},
    });

    const pending = await service.getPendingGoogleDriveSyncUsage();
    expect(pending.totalFiles).toBe(1);
    expect(pending.photos.files).toBe(1);

    const driveStore = new Map<string, Buffer>();
    googleDrive.getObject.mockImplementation(async (key: string) => {
      const buf = driveStore.get(key);
      return buf
        ? { stream: Readable.from(buf), size: buf.length, contentType: 'image/jpeg' }
        : null;
    });
    googleDrive.putObjectStream.mockImplementation(async (key: string, stream: Readable) => {
      const chunks: Buffer[] = [];
      for await (const chunk of stream)
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      driveStore.set(key, Buffer.concat(chunks));
      return { size: driveStore.get(key)!.length, contentType: 'image/jpeg' };
    });

    const report = await service.migrateMinioToGoogleDrive({
      dryRun: false,
      deleteMinio: true,
      skipMinioPreferred: true,
      category: 'photos',
    });

    expect(report.scanned).toBe(1);
    expect(report.migrated).toBe(1);
    expect(report.deletedFromMinio).toBe(1);
    expect(report.failures).toEqual([]);
    expect(minioObjects.has('avatars/u1/avatar.jpg')).toBe(true);
    expect(minioObjects.has('company/brand/logo.png')).toBe(true);
    expect(minioObjects.has('attendance/emp-1/in/fb1.jpg')).toBe(false);
    expect(driveStore.get('attendance/emp-1/in/fb1.jpg')?.toString('utf8')).toBe('photo1');
  });

  it('migrates Drive objects back to MinIO with hash verification without deleting Drive copies', async () => {
    const { service, googleDrive, minioObjects } = createStorageWithMocks({
      selectedProvider: 'GOOGLE_DRIVE',
      driveConfigured: true,
    });
    const driveBytes = Buffer.from('drive-archive-photo');
    googleDrive.listManagedObjects.mockResolvedValue([
      {
        folderPath: 'attendance/check-in',
        file: {
          id: 'drive-file-1',
          size: String(driveBytes.length),
          mimeType: 'image/jpeg',
          appProperties: { nexusObjectKey: 'attendance/emp-1/in/old-drive.jpg' },
        },
      },
    ]);
    googleDrive.getObject.mockImplementation(async () => ({
      stream: Readable.from(driveBytes),
      size: driveBytes.length,
      contentType: 'image/jpeg',
    }));

    const report = await service.migrateGoogleDriveToMinio({ dryRun: false, category: 'photos' });
    expect(report.scanned).toBe(1);
    expect(report.migrated).toBe(1);
    expect(report.failures).toEqual([]);
    expect(minioObjects.get('attendance/emp-1/in/old-drive.jpg')?.body.toString('utf8')).toBe(
      'drive-archive-photo',
    );
    expect(googleDrive.deleteObject).not.toHaveBeenCalled();
  });
});

describe('StorageService Item 966 — URL bucketing, settings cache & MinIO read-through cache', () => {
  const originalSecret = process.env.JWT_ACCESS_SECRET;
  const originalPublicUrl = process.env.PUBLIC_API_URL;
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = 'test-storage-signing-secret';
    process.env.PUBLIC_API_URL = 'https://hr.petshophanoi.com';
    process.env.NODE_ENV = 'production';
  });

  afterEach(() => {
    vi.useRealTimers();
    invalidateCompanyTimezoneCache();
    if (originalSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = originalSecret;
    if (originalPublicUrl === undefined) delete process.env.PUBLIC_API_URL;
    else process.env.PUBLIC_API_URL = originalPublicUrl;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  });

  async function readStreamToString(stream: Readable): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  function createReadThroughHarness() {
    const minioObjects = new Map<
      string,
      { body: Buffer; contentType: string; meta: Record<string, string>; etag: string }
    >();
    const googleDrive = {
      getSelectedProvider: vi.fn().mockResolvedValue('GOOGLE_DRIVE'),
      isSelected: vi.fn().mockResolvedValue(true),
      isConfigured: vi.fn().mockResolvedValue(true),
      invalidateConfigCache: vi.fn(),
      putObjectStream: vi.fn().mockResolvedValue({ size: 5, contentType: 'image/jpeg' }),
      getObject: vi.fn(),
      deleteObject: vi.fn().mockResolvedValue(undefined),
      listManagedObjects: vi.fn().mockResolvedValue([]),
    };
    const service = new StorageService(googleDrive as unknown as GoogleDriveStorageProvider);

    const mockClient = {
      putObject: vi.fn(
        async (
          _bucket: string,
          key: string,
          stream: Readable,
          _size: number | undefined,
          meta: Record<string, string>,
        ) => {
          const chunks: Buffer[] = [];
          for await (const chunk of stream) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          minioObjects.set(key, {
            body: Buffer.concat(chunks),
            contentType: meta['Content-Type'] ?? 'application/octet-stream',
            meta,
            etag: `etag-${key}`,
          });
        },
      ),
      statObject: vi.fn(async (_bucket: string, key: string) => {
        const entry = minioObjects.get(key);
        if (!entry) {
          throw Object.assign(new Error('NoSuchKey'), { code: 'NoSuchKey' });
        }
        return {
          size: entry.body.length,
          etag: entry.etag,
          metaData: { 'content-type': entry.contentType },
        };
      }),
      getObject: vi.fn(async (_bucket: string, key: string) => {
        const entry = minioObjects.get(key);
        if (!entry) {
          throw Object.assign(new Error('NoSuchKey'), { code: 'NoSuchKey' });
        }
        return Readable.from([entry.body]);
      }),
      removeObject: vi.fn(async (_bucket: string, key: string) => {
        minioObjects.delete(key);
      }),
      listObjectsV2: vi.fn(() => {
        const emitter = new EventEmitter();
        setImmediate(() => {
          for (const [name, entry] of minioObjects.entries()) {
            emitter.emit('data', { name, size: entry.body.length });
          }
          emitter.emit('end');
        });
        return emitter;
      }),
    };

    (service as unknown as { client: typeof mockClient }).client = mockClient;
    return { service, googleDrive, mockClient, minioObjects };
  }

  it('returns identical signed download URLs within the same 6h bucket and keeps expiresAt >= now + ttl', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T06:05:00.000Z'));

    const { service } = createReadThroughHarness();
    const url1 = await service.presignedDownload('attendance/emp-1/in/a.jpg', 300);

    vi.advanceTimersByTime(15 * 60_000); // +15 minutes, still in same 6h bucket (06:00..12:00 UTC)
    const url2 = await service.presignedDownload('attendance/emp-1/in/a.jpg', 300);

    expect(url2).toBe(url1);

    const parsed = new URL(url1);
    const expiresAt = Number(parsed.searchParams.get('expires'));
    const nowSec = Math.floor(Date.now() / 1000);
    expect(expiresAt).toBeGreaterThanOrEqual(nowSec + 300);
    expect(() =>
      service.verifySignedRequest(
        'GET',
        parsed.searchParams.get('key')!,
        parsed.searchParams.get('expires')!,
        parsed.searchParams.get('signature')!,
      ),
    ).not.toThrow();

    // Near the end of the 6h bucket, expiresAt still grants at least full expirySeconds
    vi.setSystemTime(new Date('2026-12-19T11:59:59.000Z'));
    const endBucketUrl = await service.presignedDownload('attendance/emp-1/in/a.jpg', 300);
    expect(endBucketUrl).toBe(url1);
    expect(Number(new URL(endBucketUrl).searchParams.get('expires'))).toBeGreaterThanOrEqual(
      Math.floor(Date.now() / 1000) + 300,
    );
  });

  it('caches selected storage provider and company timezone for 60s and re-queries after invalidation', async () => {
    const { service, googleDrive, minioObjects } = createReadThroughHarness();
    minioObjects.set(`${DRIVE_READ_THROUGH_CACHE_PREFIX}attendance/emp-1/in/p.jpg`, {
      body: Buffer.from('cached'),
      contentType: 'image/jpeg',
      meta: {},
      etag: 'e1',
    });

    await service.getObjectForDownload('attendance/emp-1/in/p.jpg');
    await service.getObjectForDownload('attendance/emp-1/in/p.jpg');
    expect(googleDrive.getSelectedProvider).toHaveBeenCalledTimes(1);

    service.invalidateStorageSettingsCache();
    expect(googleDrive.invalidateConfigCache).toHaveBeenCalledTimes(1);
    await service.getObjectForDownload('attendance/emp-1/in/p.jpg');
    expect(googleDrive.getSelectedProvider).toHaveBeenCalledTimes(2);

    // Company timezone cache
    const findUnique = vi.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' });
    const prismaMock = { companySetting: { findUnique } };
    expect(await loadCompanyTimezone(prismaMock)).toBe('Asia/Ho_Chi_Minh');
    expect(await loadCompanyTimezone(prismaMock)).toBe('Asia/Ho_Chi_Minh');
    expect(findUnique).toHaveBeenCalledTimes(1);

    invalidateCompanyTimezoneCache();
    findUnique.mockResolvedValue({ timezone: 'Asia/Tokyo' });
    expect(await loadCompanyTimezone(prismaMock)).toBe('Asia/Tokyo');
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('serves MinIO read-through cache HIT without calling Drive, populates MinIO async on MISS with in-flight dedup, and evicts on delete/put', async () => {
    const { service, googleDrive, mockClient, minioObjects } = createReadThroughHarness();
    const key = 'attendance/emp-1/in/hot-photo.jpg';
    const cacheKey = `${DRIVE_READ_THROUGH_CACHE_PREFIX}${key}`;

    googleDrive.getObject.mockImplementation(async () => ({
      stream: Readable.from([Buffer.from('hello-'), Buffer.from('drive')]),
      size: 11,
      contentType: 'image/jpeg',
    }));

    // Two concurrent MISS requests -> in-flight dedup calls Google Drive ONCE
    const [res1, res2] = await Promise.all([
      service.getObjectForDownload(key),
      service.getObjectForDownload(key),
    ]);
    const [text1, text2] = await Promise.all([
      readStreamToString(res1.stream),
      readStreamToString(res2.stream),
    ]);
    expect(text1).toBe('hello-drive');
    expect(text2).toBe('hello-drive');
    expect(googleDrive.getObject).toHaveBeenCalledTimes(1);

    // Wait one tick for async non-blocking MinIO cache write
    await new Promise((resolve) => setImmediate(resolve));
    expect(minioObjects.get(cacheKey)?.body.toString('utf8')).toBe('hello-drive');

    // Cached objects must not pollute pending Google Drive sync count
    const pending = await service.getPendingGoogleDriveSyncUsage();
    expect(pending.totalFiles).toBe(0);

    // Next download is a MinIO HIT -> zero additional Drive calls
    const res3 = await service.getObjectForDownload(key);
    expect(await readStreamToString(res3.stream)).toBe('hello-drive');
    expect(googleDrive.getObject).toHaveBeenCalledTimes(1);
    expect(mockClient.getObject).toHaveBeenCalledWith(expect.any(String), cacheKey);

    // Delete evicts both Drive and MinIO read-through cache
    await service.remove(key);
    expect(minioObjects.has(cacheKey)).toBe(false);

    // Put/overwrite also evicts stale MinIO read-through cache
    minioObjects.set(cacheKey, {
      body: Buffer.from('stale'),
      contentType: 'image/jpeg',
      meta: {},
      etag: 'old',
    });
    await service.putObjectStream(key, Readable.from([Buffer.from('fresh')]), 5, 'image/jpeg');
    expect(minioObjects.has(cacheKey)).toBe(false);
  });

  it('falls back safely to Google Drive when MinIO read-through cache is temporarily unavailable', async () => {
    const { service, googleDrive, mockClient } = createReadThroughHarness();
    const key = 'attendance/emp-1/out/resilient.jpg';

    mockClient.statObject.mockRejectedValue(
      Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' }),
    );
    mockClient.putObject.mockRejectedValue(new Error('MinIO down'));
    googleDrive.getObject.mockResolvedValue({
      stream: Readable.from([Buffer.from('drive-ok')]),
      size: 8,
      contentType: 'image/jpeg',
    });

    const result = await service.getObjectForDownload(key);
    expect(await readStreamToString(result.stream)).toBe('drive-ok');
    expect(googleDrive.getObject).toHaveBeenCalledTimes(1);
  });
});

describe('StorageService Item 972 — Auto-promote, WebP optimizer & Brand RAM LRU cache', () => {
  async function readStreamToBuffer(stream: Readable): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  async function createLargePng(width = 640, height = 640): Promise<Buffer> {
    const raw = Buffer.alloc(width * height * 4);
    for (let i = 0; i < raw.length; i += 1) {
      raw[i] = (i * 41 + (i >> 3) * 19) & 0xff;
    }
    return sharp(raw, { raw: { width, height, channels: 4 } })
      .png({ compressionLevel: 0 })
      .toBuffer();
  }

  function createHarness(selectedProvider: 'MINIO' | 'GOOGLE_DRIVE' = 'GOOGLE_DRIVE') {
    const minioObjects = new Map<
      string,
      { body: Buffer; contentType: string; meta: Record<string, string>; etag: string }
    >();
    const googleDrive = {
      getSelectedProvider: vi.fn().mockResolvedValue(selectedProvider),
      isSelected: vi.fn().mockResolvedValue(selectedProvider === 'GOOGLE_DRIVE'),
      isConfigured: vi.fn().mockResolvedValue(true),
      invalidateConfigCache: vi.fn(),
      putObjectStream: vi.fn().mockResolvedValue({ size: 5, contentType: 'image/jpeg' }),
      getObject: vi.fn(),
      deleteObject: vi.fn().mockResolvedValue(undefined),
      listManagedObjects: vi.fn().mockResolvedValue([]),
    };
    const service = new StorageService(googleDrive as unknown as GoogleDriveStorageProvider);

    const mockClient = {
      putObject: vi.fn(
        async (
          _bucket: string,
          key: string,
          stream: Readable,
          _size: number | undefined,
          meta: Record<string, string>,
        ) => {
          const chunks: Buffer[] = [];
          for await (const chunk of stream) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          minioObjects.set(key, {
            body: Buffer.concat(chunks),
            contentType: meta['Content-Type'] ?? 'application/octet-stream',
            meta,
            etag: `etag-${key}-${minioObjects.size}`,
          });
        },
      ),
      statObject: vi.fn(async (_bucket: string, key: string) => {
        const entry = minioObjects.get(key);
        if (!entry) {
          throw Object.assign(new Error('NoSuchKey'), { code: 'NoSuchKey' });
        }
        return {
          size: entry.body.length,
          etag: entry.etag,
          lastModified: new Date('2026-12-19T12:00:00.000Z'),
          metaData: {
            'content-type': entry.contentType,
            ...Object.fromEntries(Object.entries(entry.meta).map(([k, v]) => [k.toLowerCase(), v])),
          },
        };
      }),
      getObject: vi.fn(async (_bucket: string, key: string) => {
        const entry = minioObjects.get(key);
        if (!entry) {
          throw Object.assign(new Error('NoSuchKey'), { code: 'NoSuchKey' });
        }
        return Readable.from([entry.body]);
      }),
      removeObject: vi.fn(async (_bucket: string, key: string) => {
        minioObjects.delete(key);
      }),
    };

    (service as unknown as { client: typeof mockClient }).client = mockClient;
    return { service, googleDrive, mockClient, minioObjects };
  }

  async function waitForCondition(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
    const start = Date.now();
    while (!predicate()) {
      if (Date.now() - start > timeoutMs) {
        throw new Error('Timed out waiting for async condition');
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  it('auto-promotes prefersMinio brand image from Drive to MinIO async with in-flight dedup and WebP optimization', async () => {
    const { service, googleDrive, mockClient, minioObjects } = createHarness('GOOGLE_DRIVE');
    const key = 'company/brand/legacy-logo.png';
    const png = await createLargePng(640, 640);

    googleDrive.getObject.mockImplementation(async () => ({
      stream: Readable.from([png.subarray(0, 1024), png.subarray(1024)]),
      size: png.length,
      contentType: 'image/png',
    }));

    const [res1, res2] = await Promise.all([
      service.getObjectForDownload(key),
      service.getObjectForDownload(key),
    ]);
    const [buf1, buf2] = await Promise.all([
      readStreamToBuffer(res1.stream),
      readStreamToBuffer(res2.stream),
    ]);

    expect(buf1.equals(png)).toBe(true);
    expect(buf2.equals(png)).toBe(true);
    expect(googleDrive.getObject).toHaveBeenCalledTimes(1);

    // Wait for async non-blocking promote + sharp optimization to land directly on key
    await waitForCondition(() => minioObjects.has(key));
    const promoted = minioObjects.get(key)!;
    expect(promoted.contentType).toBe('image/webp');
    expect(promoted.body.length).toBeLessThan(png.length);
    expect(promoted.meta['x-amz-meta-nexus-promoted-from']).toBe('google-drive');
    expect(promoted.meta['x-amz-meta-nexus-brand-optimized']).toBe('true');
    expect(minioObjects.has(`${DRIVE_READ_THROUGH_CACHE_PREFIX}${key}`)).toBe(false);
    expect(googleDrive.deleteObject).not.toHaveBeenCalled();
    expect(mockClient.putObject).toHaveBeenCalledTimes(1);

    // Next download reads optimized WebP from MinIO and caches in RAM
    const res3 = await service.getObjectForDownload(key);
    const buf3 = await readStreamToBuffer(res3.stream);
    expect(res3.contentType).toBe('image/webp');
    expect(buf3.equals(promoted.body)).toBe(true);
    expect(googleDrive.getObject).toHaveBeenCalledTimes(1);
  });

  it('auto-promote is fail-safe when MinIO putObject errors and skips objects > 25MB', async () => {
    const { service, googleDrive, mockClient } = createHarness('GOOGLE_DRIVE');
    const key = 'avatars/u1/fail-safe.jpg';
    const payload = Buffer.from('raw-avatar-bytes');

    mockClient.putObject.mockRejectedValueOnce(new Error('MinIO write failure'));
    googleDrive.getObject.mockResolvedValueOnce({
      stream: Readable.from([payload]),
      size: payload.length,
      contentType: 'image/jpeg',
    });

    const res = await service.getObjectForDownload(key);
    expect((await readStreamToBuffer(res.stream)).equals(payload)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(mockClient.putObject).toHaveBeenCalledTimes(1);

    // Oversized (> 25 MB) must bypass promote entirely
    const bigKey = 'avatars/u1/huge.bin';
    const overLimitSize = 25 * 1024 * 1024 + 1;
    googleDrive.getObject.mockResolvedValueOnce({
      stream: Readable.from([Buffer.from('stream-chunk')]),
      size: overLimitSize,
      contentType: 'application/octet-stream',
    });
    const bigRes = await service.getObjectForDownload(bigKey);
    expect((await readStreamToBuffer(bigRes.stream)).toString('utf8')).toBe('stream-chunk');
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(mockClient.putObject).toHaveBeenCalledTimes(1);
  });

  it('optimizes brand/avatar uploads in putObjectStream and putObject while safely streaming > 25MB', async () => {
    const { service, minioObjects } = createHarness('MINIO');
    const png = await createLargePng(640, 640);

    // putObjectStream on avatars/*
    await service.putObjectStream(
      'avatars/u1/up.png',
      Readable.from([png]),
      png.length,
      'image/png',
    );
    const savedAvatar = minioObjects.get('avatars/u1/up.png')!;
    expect(savedAvatar.contentType).toBe('image/webp');
    expect(savedAvatar.body.length).toBeLessThan(png.length);

    // putObject on company/brand
    const brandKey = await service.putObject('company/brand', 'logo.png', png, 'image/png');
    const savedLogo = minioObjects.get(brandKey)!;
    expect(savedLogo.contentType).toBe('image/webp');
    expect(savedLogo.body.length).toBeLessThan(png.length);

    // putObjectStream with known size > 25MB bypasses buffering/optimization
    const oversizedKey = 'avatars/u1/oversized.bin';
    const rawOversized = Buffer.from('pretend-oversized');
    await service.putObjectStream(
      oversizedKey,
      Readable.from([rawOversized]),
      25 * 1024 * 1024 + 10,
      'image/png',
    );
    expect(minioObjects.get(oversizedKey)?.body.equals(rawOversized)).toBe(true);
    expect(minioObjects.get(oversizedKey)?.contentType).toBe('image/png');

    // putObjectStream with unknown size that exceeds 25MB mid-stream falls back safely without losing bytes
    const chunk13Mb = Buffer.alloc(13 * 1024 * 1024, 0x41);
    const chunk13Mb2 = Buffer.alloc(13 * 1024 * 1024, 0x42);
    const streamOverKey = 'avatars/u1/stream-over-25mb.bin';
    await service.putObjectStream(
      streamOverKey,
      Readable.from([chunk13Mb, chunk13Mb2]),
      undefined,
      'application/octet-stream',
    );
    const savedBig = minioObjects.get(streamOverKey)!;
    expect(savedBig.body.length).toBe(26 * 1024 * 1024);
    expect(savedBig.body[0]).toBe(0x41);
    expect(savedBig.body[13 * 1024 * 1024]).toBe(0x42);
  });

  it('serves brand/avatar <= 256KB from RAM LRU cache, skips > 256KB, and evicts on write/delete/migrate', async () => {
    const { service, googleDrive, mockClient, minioObjects } = createHarness('MINIO');
    const key = 'avatars/u1/cached.webp';
    const body = Buffer.from('small-webp-bytes');
    minioObjects.set(key, { body, contentType: 'image/webp', meta: {}, etag: 'etag-1' });

    // Cold read -> MinIO
    const first = await service.getObjectForDownload(key);
    expect((await readStreamToBuffer(first.stream)).equals(body)).toBe(true);
    expect(mockClient.getObject).toHaveBeenCalledTimes(1);
    expect(service.getBrandRamCacheStats()).toEqual({ entries: 1, bytes: body.length });

    // Warm read -> RAM cache HIT (zero extra MinIO calls)
    const second = await service.getObjectForDownload(key);
    expect((await readStreamToBuffer(second.stream)).equals(body)).toBe(true);
    expect(second.contentType).toBe('image/webp');
    expect(second.etag).toBe('etag-1');
    expect(mockClient.getObject).toHaveBeenCalledTimes(1);

    // > 256 KB item is NOT cached in RAM
    const bigKey = 'company/brand/over-256kb.bin';
    const bigBody = Buffer.alloc(MAX_BRAND_RAM_CACHE_ITEM_BYTES + 1, 0x55);
    minioObjects.set(bigKey, {
      body: bigBody,
      contentType: 'image/png',
      meta: {},
      etag: 'etag-big',
    });
    const big1 = await service.getObjectForDownload(bigKey);
    await readStreamToBuffer(big1.stream);
    const big2 = await service.getObjectForDownload(bigKey);
    await readStreamToBuffer(big2.stream);
    expect(mockClient.getObject).toHaveBeenCalledTimes(3); // 1 for small + 2 for big

    // Eviction on putObjectStream
    await service.putObjectStream(key, Readable.from([Buffer.from('v2')]), 2, 'text/plain');
    expect(service.getBrandRamCacheStats().entries).toBe(0);

    // Re-populate then evict on remove
    const reWarm = await service.getObjectForDownload(key);
    await readStreamToBuffer(reWarm.stream);
    expect(service.getBrandRamCacheStats().entries).toBe(1);
    await service.remove(key);
    expect(service.getBrandRamCacheStats().entries).toBe(0);

    // Eviction on migrateGoogleDriveObjectToMinio
    const migKey = 'company/brand/mig.bin';
    const migBody = Buffer.from('migrated-bytes');
    minioObjects.set(migKey, {
      body: migBody,
      contentType: 'application/octet-stream',
      meta: {},
      etag: 'e-m',
    });
    const migWarm = await service.getObjectForDownload(migKey);
    await readStreamToBuffer(migWarm.stream);
    expect(service.getBrandRamCacheStats().entries).toBe(1);
    googleDrive.getObject.mockResolvedValueOnce({
      stream: Readable.from([migBody]),
      size: migBody.length,
      contentType: 'application/octet-stream',
    });
    const migResult = await service.migrateGoogleDriveObjectToMinio(migKey);
    expect(migResult).toBe('already-present');
    expect(service.getBrandRamCacheStats().entries).toBe(0);
  });

  it('enforces RAM LRU max 64 entries and ~10MB total byte cap', async () => {
    const { service, minioObjects, mockClient } = createHarness('MINIO');

    // Fill 64 entries of 100 bytes each
    for (let i = 0; i < MAX_BRAND_RAM_CACHE_ENTRIES; i += 1) {
      const k = `avatars/u1/item-${i}.webp`;
      minioObjects.set(k, {
        body: Buffer.alloc(100, i),
        contentType: 'image/webp',
        meta: {},
        etag: `e-${i}`,
      });
      const res = await service.getObjectForDownload(k);
      await readStreamToBuffer(res.stream);
    }
    expect(service.getBrandRamCacheStats().entries).toBe(MAX_BRAND_RAM_CACHE_ENTRIES);

    // Touch item-0 so it becomes most-recently-used; item-1 is now LRU
    const touch0 = await service.getObjectForDownload('avatars/u1/item-0.webp');
    await readStreamToBuffer(touch0.stream);
    const getCallsBefore65 = mockClient.getObject.mock.calls.length;

    // Insert 65th item -> evicts item-1, keeps item-0
    const k65 = 'avatars/u1/item-64.webp';
    minioObjects.set(k65, {
      body: Buffer.alloc(100, 64),
      contentType: 'image/webp',
      meta: {},
      etag: 'e-64',
    });
    const res65 = await service.getObjectForDownload(k65);
    await readStreamToBuffer(res65.stream);
    expect(service.getBrandRamCacheStats().entries).toBe(MAX_BRAND_RAM_CACHE_ENTRIES);

    // item-0 is still a RAM HIT (no new MinIO call)
    const hit0 = await service.getObjectForDownload('avatars/u1/item-0.webp');
    await readStreamToBuffer(hit0.stream);
    expect(mockClient.getObject).toHaveBeenCalledTimes(getCallsBefore65 + 1);

    // item-1 was evicted -> triggers a MinIO call
    const miss1 = await service.getObjectForDownload('avatars/u1/item-1.webp');
    await readStreamToBuffer(miss1.stream);
    expect(mockClient.getObject).toHaveBeenCalledTimes(getCallsBefore65 + 2);

    // Now test 10 MB total byte cap with 250 KB items (45 items * 250 KB = 11.25 MB > 10 MB)
    const bigChunkSize = 250 * 1024;
    for (let i = 0; i < 45; i += 1) {
      const k = `company/brand/cap-${i}.webp`;
      minioObjects.set(k, {
        body: Buffer.alloc(bigChunkSize, i),
        contentType: 'image/webp',
        meta: {},
        etag: `cap-${i}`,
      });
      const res = await service.getObjectForDownload(k);
      await readStreamToBuffer(res.stream);
    }
    const stats = service.getBrandRamCacheStats();
    expect(stats.bytes).toBeLessThanOrEqual(MAX_BRAND_RAM_CACHE_TOTAL_BYTES);
    expect(stats.entries).toBeLessThanOrEqual(MAX_BRAND_RAM_CACHE_ENTRIES);
  });
});
