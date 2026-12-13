import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';
import {
  ANDROID_NOTIFICATION_CHANNELS,
  FcmPushService,
  type FcmMessagePayload,
  type FcmMessageTransport,
  GoogleFcmHttpV1Transport,
  loadFirebaseCredentialsFromEnv,
  resolveAndroidChannelForNotification,
} from './fcm-push.service';

describe('FcmPushService', () => {
  const sampleCredentialsEnv: NodeJS.ProcessEnv = {
    FIREBASE_PROJECT_ID: 'cutepets-hr-demo',
    FIREBASE_CLIENT_EMAIL: 'fcm@cutepets-hr-demo.iam.gserviceaccount.com',
    FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nMOCKKEY\\n-----END PRIVATE KEY-----',
    WEB_URL: 'https://hr.petshophanoi.com',
  };

  function createPrismaMock() {
    return {
      devicePushToken: {
        upsert: vi.fn().mockResolvedValue({
          id: 'tok-1',
          platform: 'ANDROID_FCM',
          appId: 'nexus-ecm',
          lastSeenAt: new Date(),
        }),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
  }

  it('runs cleanly in disabled/no-op mode when Firebase env vars are absent', async () => {
    const prisma = createPrismaMock();
    const service = new FcmPushService(prisma as never, { env: {} });

    expect(service.isConfigured()).toBe(false);
    expect(service.getStatus()).toEqual({ enabled: false, projectId: null });

    // Device token registration & logout removal still work cleanly without Firebase credentials.
    const registered = await service.registerDevice('user-1', 'emp-1', {
      token: 'fcm-token-1234567890abcdef',
      manufacturer: 'Xiaomi',
      deviceModel: 'Redmi Note 13',
      osVersion: '14',
    });
    expect(registered).toMatchObject({ registered: true, fcmEnabled: false });

    const unregistered = await service.unregisterDevice('user-1', 'fcm-token-1234567890abcdef');
    expect(unregistered).toEqual({ unregistered: true, deletedCount: 1 });

    // Sending push & test push safely no-ops without crashing.
    const sendResult = await service.sendToUsersNow(['user-1'], {
      type: 'ATTENDANCE_CHECKOUT_REMINDER',
      title: 'Nhắc chấm ra',
      body: 'Đã hết ca làm việc',
    });
    expect(sendResult).toEqual({
      configured: false,
      sent: 0,
      removed: 0,
      failed: 0,
      messageIds: [],
    });

    const testResult = await service.sendTestToUser('user-1');
    expect(testResult.fcmEnabled).toBe(false);
    expect(testResult.sent).toBe(0);
  });

  it('maps notification types to the 4 Android NotificationChannels with correct priority & privacy', () => {
    expect(resolveAndroidChannelForNotification('ATTENDANCE_CHECKOUT_REMINDER')).toEqual({
      channelId: ANDROID_NOTIFICATION_CHANNELS.ATTENDANCE_URGENT,
      priority: 'HIGH',
      visibility: 'PUBLIC',
    });
    expect(resolveAndroidChannelForNotification('LEAVE_REQUEST_CREATED')).toEqual({
      channelId: ANDROID_NOTIFICATION_CHANNELS.APPROVALS,
      priority: 'HIGH',
      visibility: 'PUBLIC',
    });
    expect(resolveAndroidChannelForNotification('PAYSLIP_PUBLISHED')).toEqual({
      channelId: ANDROID_NOTIFICATION_CHANNELS.PAYROLL,
      priority: 'NORMAL',
      visibility: 'PRIVATE',
    });
    expect(resolveAndroidChannelForNotification('COMPANY_ANNOUNCEMENT')).toEqual({
      channelId: ANDROID_NOTIFICATION_CHANNELS.GENERAL,
      priority: 'NORMAL',
      visibility: 'PUBLIC',
    });
  });

  it('delivers FCM via transport, sanitizes sensitive payroll payloads, and prunes unregistered tokens', async () => {
    const prisma = createPrismaMock();
    prisma.devicePushToken.findMany.mockResolvedValue([
      { id: 'dev-ok', userId: 'user-1', token: 'token-valid-1234567890' },
      { id: 'dev-stale', userId: 'user-1', token: 'token-stale-1234567890' },
    ]);

    const sentMessages: FcmMessagePayload[] = [];
    const transport: FcmMessageTransport = {
      send: vi.fn().mockImplementation(async (_creds, message: FcmMessagePayload) => {
        sentMessages.push(message);
        if (message.token === 'token-stale-1234567890') {
          return { ok: false, errorCode: 'UNREGISTERED', unregistered: true };
        }
        return { ok: true, messageId: 'projects/cutepets-hr-demo/messages/msg-1' };
      }),
    };

    const service = new FcmPushService(prisma as never, {
      env: sampleCredentialsEnv,
      transport,
      retryDelayMs: 0,
    });

    expect(service.isConfigured()).toBe(true);

    const result = await service.sendToUsersNow(['user-1'], {
      type: 'PAYSLIP_PUBLISHED',
      title: 'Phiếu lương 15.000.000 đ đã chốt',
      body: 'Thực nhận 15.000.000 đ tháng 12',
    });

    expect(result).toEqual({
      configured: true,
      sent: 1,
      removed: 1,
      failed: 0,
      messageIds: ['projects/cutepets-hr-demo/messages/msg-1'],
    });
    expect(sentMessages[0].channelId).toBe(ANDROID_NOTIFICATION_CHANNELS.PAYROLL);
    expect(sentMessages[0].visibility).toBe('PRIVATE');
    // Sensitive payroll amount must NEVER leak on lock-screen notification
    expect(sentMessages[0].title).not.toContain('15.000.000');
    expect(sentMessages[0].body).not.toContain('15.000.000');
    expect(prisma.devicePushToken.deleteMany).toHaveBeenCalledWith({
      where: { id: 'dev-stale' },
    });
  });

  it('auto-discovers *adminsdk*.json in secrets dir or GOOGLE_APPLICATION_CREDENTIALS and stays no-op when only google-services.json exists', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-fcm-secrets-'));
    try {
      // Only client google-services.json present -> must stay safe no-op.
      fs.writeFileSync(
        path.join(tmpDir, 'google-services.json'),
        JSON.stringify({ project_info: { project_id: 'cutepets-hr' }, client: [] }),
        'utf8',
      );
      expect(loadFirebaseCredentialsFromEnv({}, { secretsDir: tmpDir })).toBeNull();

      // Add a synthetic *adminsdk*.json service account file -> auto-discovered.
      const adminSdkPath = path.join(tmpDir, 'cutepets-hr-firebase-adminsdk-demo.json');
      fs.writeFileSync(
        adminSdkPath,
        JSON.stringify({
          type: 'service_account',
          project_id: 'cutepets-hr',
          client_email: 'firebase-adminsdk@cutepets-hr.iam.gserviceaccount.com',
          private_key: '-----BEGIN PRIVATE KEY-----\nDEMOKEY\n-----END PRIVATE KEY-----\n',
        }),
        'utf8',
      );

      const fromAutoDir = loadFirebaseCredentialsFromEnv({}, { secretsDir: tmpDir });
      expect(fromAutoDir).toMatchObject({
        projectId: 'cutepets-hr',
        clientEmail: 'firebase-adminsdk@cutepets-hr.iam.gserviceaccount.com',
      });

      const fromGoogleAppCreds = loadFirebaseCredentialsFromEnv(
        { GOOGLE_APPLICATION_CREDENTIALS: adminSdkPath },
        { secretsDir: null },
      );
      expect(fromGoogleAppCreds?.projectId).toBe('cutepets-hr');

      const fromServiceAccountPath = loadFirebaseCredentialsFromEnv(
        { FIREBASE_SERVICE_ACCOUNT_PATH: adminSdkPath },
        { secretsDir: null },
      );
      expect(fromServiceAccountPath?.projectId).toBe('cutepets-hr');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('signs RS256 OAuth2 assertion and runs FCM HTTP v1 validate_only dry-run in verifyConnection()', async () => {
    const prisma = createPrismaMock();
    const disabledService = new FcmPushService(prisma as never, { env: {} });
    const disabledOutcome = await disabledService.verifyConnection();
    expect(disabledOutcome).toMatchObject({
      ok: false,
      configured: false,
      projectId: null,
      accessTokenObtained: false,
    });

    const { privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'mock-oauth-token', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ name: 'projects/cutepets-hr-demo/messages/validate-only-1' }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    try {
      const service = new FcmPushService(prisma as never, {
        env: {
          FIREBASE_PROJECT_ID: 'cutepets-hr-demo',
          FIREBASE_CLIENT_EMAIL: 'fcm@cutepets-hr-demo.iam.gserviceaccount.com',
          FIREBASE_PRIVATE_KEY: privateKey,
        },
        transport: new GoogleFcmHttpV1Transport(),
      });

      const outcome = await service.verifyConnection();
      expect(outcome).toEqual({
        ok: true,
        configured: true,
        projectId: 'cutepets-hr-demo',
        clientEmail: 'fcm@cutepets-hr-demo.iam.gserviceaccount.com',
        accessTokenObtained: true,
        dryRunMessageId: 'projects/cutepets-hr-demo/messages/validate-only-1',
      });
      expect(JSON.stringify(outcome)).not.toContain('mock-oauth-token');
      expect(JSON.stringify(outcome)).not.toContain('BEGIN PRIVATE KEY');

      expect(fetchMock).toHaveBeenCalledTimes(2);
      const [oauthUrl] = fetchMock.mock.calls[0];
      expect(oauthUrl).toBe('https://oauth2.googleapis.com/token');
      const [fcmUrl, fcmInit] = fetchMock.mock.calls[1];
      expect(fcmUrl).toBe('https://fcm.googleapis.com/v1/projects/cutepets-hr-demo/messages:send');
      const fcmBody = JSON.parse(String(fcmInit?.body)) as { validate_only?: boolean };
      expect(fcmBody.validate_only).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.runIf(process.env.FCM_LIVE_VERIFY === '1')(
    'initializes FcmPushService with real local service account and passes Google OAuth2 + FCM v1 validate_only dry-run',
    async () => {
      const envFilePath = path.resolve(process.cwd(), '.env');
      const envFromFile: Record<string, string> = {};
      if (fs.existsSync(envFilePath)) {
        for (const line of fs.readFileSync(envFilePath, 'utf8').split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const eqIdx = trimmed.indexOf('=');
          if (eqIdx <= 0) continue;
          const key = trimmed.slice(0, eqIdx).trim();
          const val = trimmed.slice(eqIdx + 1).trim();
          if (key === 'FIREBASE_SERVICE_ACCOUNT_PATH' || key === 'GOOGLE_APPLICATION_CREDENTIALS') {
            envFromFile[key] = val;
          }
        }
      }

      const prisma = createPrismaMock();
      const service = new FcmPushService(prisma as never, {
        env: {
          ...envFromFile,
          ...(process.env.FIREBASE_SERVICE_ACCOUNT_PATH
            ? { FIREBASE_SERVICE_ACCOUNT_PATH: process.env.FIREBASE_SERVICE_ACCOUNT_PATH }
            : {}),
        },
        secretsDir: null,
      });

      expect(service.isConfigured()).toBe(true);
      expect(service.getStatus()).toEqual({ enabled: true, projectId: 'cutepets-hr' });

      const outcome = await service.verifyConnection();
      expect(outcome.ok).toBe(true);
      expect(outcome.configured).toBe(true);
      expect(outcome.projectId).toBe('cutepets-hr');
      expect(outcome.accessTokenObtained).toBe(true);
      expect(outcome.dryRunMessageId).toMatch(/^projects\/cutepets-hr\/messages\//);
    },
    20_000,
  );
});
