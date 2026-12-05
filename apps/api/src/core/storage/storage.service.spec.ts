import { InternalServerErrorException } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { GoogleDriveStorageProvider } from './google-drive-storage.provider';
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
      isConfigured: jest.fn().mockResolvedValue(false),
      isSelected: jest.fn().mockResolvedValue(false),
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
