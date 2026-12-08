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
import { StorageService } from './storage.service';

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
