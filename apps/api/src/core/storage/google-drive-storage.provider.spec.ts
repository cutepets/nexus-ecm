import { vi } from 'vitest';
vi.mock('../prisma/prisma.service', () => ({ PrismaService: class PrismaService {} }));
vi.mock('../crypto/crypto.service', () => ({ CryptoService: class CryptoService {} }));
vi.mock('../notification/notification.service', () => ({
  NotificationService: class NotificationService {},
}));

import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { google } from 'googleapis';
import {
  extractGoogleDriveAuthErrorCode,
  GoogleDriveAuthError,
  GoogleDriveStorageProvider,
  GoogleDriveUnavailableError,
  invalidateGoogleDriveConfigCache,
  isGoogleDriveAuthError,
  isGoogleDriveUnavailableError,
} from './google-drive-storage.provider';

describe('GoogleDriveStorageProvider error classification & resilience', () => {
  const clientId = 'test-client.apps.googleusercontent.com';
  const clientSecret = 'test-client-secret';
  const refreshToken = 'test-refresh-token-v1';
  const folderId = 'drive-root-folder-1';

  function computeFingerprint(token: string) {
    const raw = JSON.stringify({ clientId, clientSecret, refreshToken: token });
    return createHash('sha256')
      .update(JSON.stringify({ raw, folderId, sharedDriveId: '' }))
      .digest('hex');
  }

  function createHarness() {
    const state = {
      storageProvider: 'GOOGLE_DRIVE',
      googleDriveOAuthClientId: clientId,
      googleDriveOAuthClientSecretEnc: Buffer.from(`enc:${clientSecret}`) as Buffer,
      googleDriveOAuthRefreshTokenEnc: Buffer.from(`enc:${refreshToken}`) as Buffer,
      googleDriveOAuthEmail: 'owner@example.com',
      googleDriveFolderId: folderId,
      googleDriveConnectionVerifiedAt: new Date('2026-11-28T11:17:45.821Z') as Date | null,
      googleDriveConfigFingerprint: computeFingerprint(refreshToken) as string | null,
    };

    const prisma = {
      $queryRaw: vi.fn().mockImplementation(async () => [{ ...state }]),
      $executeRaw: vi
        .fn()
        .mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const sql = strings.join('?');
          if (sql.includes('"googleDriveConnectionVerifiedAt" = NULL')) {
            state.googleDriveConnectionVerifiedAt = null;
            state.googleDriveConfigFingerprint = null;
            return 1;
          }
          if (sql.includes('"googleDriveOAuthRefreshTokenEnc" =')) {
            state.googleDriveOAuthRefreshTokenEnc = values[0] as Buffer;
            state.googleDriveConfigFingerprint = values[1] as string;
            return 1;
          }
          return 1;
        }),
    };

    const crypto = {
      encrypt: vi.fn((buf: Buffer) => Buffer.from(`enc:${buf.toString('utf8')}`)),
      decrypt: vi.fn((buf: Buffer) =>
        Buffer.from(buf.toString('utf8').replace(/^enc:/, ''), 'utf8'),
      ),
    };

    const notifications = {
      notifyPermission: vi.fn().mockResolvedValue(undefined),
    };

    const provider = new GoogleDriveStorageProvider(
      prisma as never,
      crypto as never,
      notifications as never,
    );

    return { provider, prisma, crypto, notifications, state };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('classifies invalid_grant and transient Drive errors accurately', () => {
    expect(extractGoogleDriveAuthErrorCode(new Error('invalid_grant'))).toBe('invalid_grant');
    expect(
      extractGoogleDriveAuthErrorCode({
        response: {
          status: 400,
          data: {
            error: 'invalid_grant',
            error_description: 'Token has been expired or revoked.',
          },
        },
      }),
    ).toBe('invalid_grant');
    expect(
      isGoogleDriveAuthError(new Error('outer', { cause: { response: { status: 401 } } })),
    ).toBe(true);
    expect(isGoogleDriveUnavailableError({ code: 'ECONNRESET' })).toBe(true);
    expect(isGoogleDriveUnavailableError({ response: { status: 503 } })).toBe(true);
    expect(isGoogleDriveUnavailableError(new Error('validation failed'))).toBe(false);
    expect(isGoogleDriveAuthError(new Error('validation failed'))).toBe(false);
  });

  it('invalidates verification, records last failure, alerts admins once, and throws GoogleDriveAuthError on invalid_grant', async () => {
    const { provider, prisma, notifications, state } = createHarness();
    const fakeAuth = Object.assign(new EventEmitter(), {
      setCredentials: vi.fn(),
    });
    const fakeDrive = {
      files: {
        list: vi.fn().mockRejectedValue(new Error('invalid_grant')),
        create: vi.fn(),
        update: vi.fn(),
        get: vi.fn(),
        delete: vi.fn(),
      },
    };
    vi.spyOn(google.auth, 'OAuth2').mockImplementation(function () {
      return fakeAuth as never;
    });
    vi.spyOn(google, 'drive').mockReturnValue(fakeDrive as never);

    await expect(
      provider.putObjectStream(
        'attendance/emp-1/in/photo.jpg',
        Readable.from(Buffer.from('jpg')),
        3,
        'image/jpeg',
      ),
    ).rejects.toBeInstanceOf(GoogleDriveAuthError);

    expect(state.googleDriveConnectionVerifiedAt).toBeNull();
    expect(state.googleDriveConfigFingerprint).toBeNull();
    expect(await provider.isConfigured()).toBe(false);
    expect(provider.getLastConnectionFailure()).toMatchObject({
      code: 'invalid_grant',
    });
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(notifications.notifyPermission).toHaveBeenCalledTimes(1);
    expect(notifications.notifyPermission).toHaveBeenCalledWith(
      'settings:update',
      expect.objectContaining({
        type: 'GOOGLE_DRIVE_DISCONNECTED',
        data: expect.objectContaining({
          actionUrl: '/dashboard/cai-dat?section=storage',
          errorCode: 'invalid_grant',
        }),
      }),
    );

    // Re-verifying and triggering another invalid_grant within cooldown should not spam admins.
    state.googleDriveConnectionVerifiedAt = new Date();
    state.googleDriveConfigFingerprint = computeFingerprint(refreshToken);
    await expect(provider.getObject('attendance/emp-1/in/photo.jpg')).rejects.toBeInstanceOf(
      GoogleDriveAuthError,
    );
    expect(notifications.notifyPermission).toHaveBeenCalledTimes(1);
  });

  it('persists rotated refresh_token emitted via OAuth2Client tokens event and updates fingerprint', async () => {
    const { provider, crypto, state } = createHarness();
    const fakeAuth = Object.assign(new EventEmitter(), {
      setCredentials: vi.fn(),
    });
    const fakeDrive = {
      files: {
        list: vi.fn(({ q }: { q: string }) =>
          Promise.resolve({
            data: {
              files: q.includes('nexusFolderPath') ? [{ id: 'folder-1' }] : [],
            },
          }),
        ),
        create: vi.fn().mockResolvedValue({
          data: { id: 'file-1', size: '3', mimeType: 'image/jpeg' },
        }),
        update: vi.fn(),
      },
    };
    vi.spyOn(google.auth, 'OAuth2').mockImplementation(function () {
      return fakeAuth as never;
    });
    vi.spyOn(google, 'drive').mockReturnValue(fakeDrive as never);

    await provider.putObjectStream(
      'payroll/reward-penalty/proof.jpg',
      Readable.from(Buffer.from('jpg')),
      3,
      'image/jpeg',
    );

    const rotatedToken = 'test-refresh-token-v2';
    fakeAuth.emit('tokens', { access_token: 'access-1', refresh_token: rotatedToken });
    await new Promise((resolve) => setImmediate(resolve));

    expect(crypto.encrypt).toHaveBeenCalledWith(Buffer.from(rotatedToken, 'utf8'));
    expect(state.googleDriveOAuthRefreshTokenEnc.toString('utf8')).toBe(`enc:${rotatedToken}`);
    expect(state.googleDriveConfigFingerprint).toBe(computeFingerprint(rotatedToken));
    expect(await provider.isConfigured()).toBe(true);
  });

  it('wraps transient Drive outages as GoogleDriveUnavailableError', async () => {
    const { provider } = createHarness();
    const fakeAuth = Object.assign(new EventEmitter(), {
      setCredentials: vi.fn(),
    });
    const fakeDrive = {
      files: {
        list: vi
          .fn()
          .mockRejectedValue(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })),
      },
    };
    vi.spyOn(google.auth, 'OAuth2').mockImplementation(function () {
      return fakeAuth as never;
    });
    vi.spyOn(google, 'drive').mockReturnValue(fakeDrive as never);

    await expect(provider.getObject('attendance/emp-1/in/photo.jpg')).rejects.toBeInstanceOf(
      GoogleDriveUnavailableError,
    );
  });

  it('caches isConfigured/getSelectedProvider/decrypted OAuth config for 60s and invalidates on demand', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00.000Z'));

    const { provider, prisma, crypto } = createHarness();
    expect(await provider.getSelectedProvider()).toBe('GOOGLE_DRIVE');
    expect(await provider.isConfigured()).toBe(true);
    expect(await provider.isConfigured()).toBe(true);
    // Only 1 DB query + 2 decrypts (clientSecret + refreshToken) across all 3 calls
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(crypto.decrypt).toHaveBeenCalledTimes(2);

    // Instance invalidate clears cache immediately
    provider.invalidateConfigCache();
    expect(await provider.isConfigured()).toBe(true);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);

    // Module-level invalidateGoogleDriveConfigCache clears cache immediately
    invalidateGoogleDriveConfigCache();
    expect(await provider.getSelectedProvider()).toBe('GOOGLE_DRIVE');
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(3);

    // TTL expiry after 60s re-queries DB
    vi.advanceTimersByTime(61_000);
    expect(await provider.isConfigured()).toBe(true);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(4);
    vi.useRealTimers();
  });

  it('caches fileId per key for 30m, skips files.list on repeat reads, and evicts on delete/put/404', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00.000Z'));

    const { provider } = createHarness();
    const fakeAuth = Object.assign(new EventEmitter(), {
      setCredentials: vi.fn(),
    });
    const listFiles = vi.fn(({ q }: { q: string }) => {
      if (q.includes('nexusFolderPath')) {
        return Promise.resolve({ data: { files: [{ id: 'folder-checkin' }] } });
      }
      return Promise.resolve({
        data: {
          files: [{ id: 'drive-file-123', size: '5', mimeType: 'image/jpeg' }],
        },
      });
    });
    const getFile = vi.fn().mockImplementation(async () => ({
      data: Readable.from([Buffer.from('hello')]),
    }));
    const deleteFile = vi.fn().mockResolvedValue({});
    const fakeDrive = {
      files: {
        list: listFiles,
        get: getFile,
        delete: deleteFile,
        create: vi.fn(),
        update: vi.fn().mockResolvedValue({
          data: { id: 'drive-file-123', size: '5', mimeType: 'image/jpeg' },
        }),
      },
    };
    vi.spyOn(google.auth, 'OAuth2').mockImplementation(function () {
      return fakeAuth as never;
    });
    vi.spyOn(google, 'drive').mockReturnValue(fakeDrive as never);

    const key = 'attendance/emp-1/in/cached-photo.jpg';
    const first = await provider.getObject(key);
    expect(first?.size).toBe(5);
    const listCallsAfterFirst = listFiles.mock.calls.length;
    expect(getFile).toHaveBeenCalledTimes(1);

    // Second read within 30m uses cached fileId -> ZERO additional files.list calls
    const second = await provider.getObject(key);
    expect(second?.size).toBe(5);
    expect(listFiles).toHaveBeenCalledTimes(listCallsAfterFirst);
    expect(getFile).toHaveBeenCalledTimes(2);

    // deleteObject evicts fileId cache
    await provider.deleteObject(key);
    const listCallsAfterDelete = listFiles.mock.calls.length;
    await provider.getObject(key);
    expect(listFiles.mock.calls.length).toBeGreaterThan(listCallsAfterDelete);

    // 404 on cached fileId evicts and re-resolves via files.list
    const listCallsBefore404 = listFiles.mock.calls.length;
    getFile.mockRejectedValueOnce({ response: { status: 404 } });
    const recovered = await provider.getObject(key);
    expect(recovered?.size).toBe(5);
    expect(listFiles.mock.calls.length).toBeGreaterThan(listCallsBefore404);

    // After 31m TTL expiry, re-queries files.list
    const listCallsBeforeExpiry = listFiles.mock.calls.length;
    vi.advanceTimersByTime(31 * 60_000);
    await provider.getObject(key);
    expect(listFiles.mock.calls.length).toBeGreaterThan(listCallsBeforeExpiry);
    vi.useRealTimers();
  });
});
