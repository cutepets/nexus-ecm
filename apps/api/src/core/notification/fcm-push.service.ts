import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
} from '@nestjs/common';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { PrismaService } from '../prisma/prisma.service';
import { buildWebPushPayload, type WebPushNotificationInput } from './web-push.payload.util';

export const ANDROID_NOTIFICATION_CHANNELS = {
  ATTENDANCE_URGENT: 'nexus_attendance_urgent',
  APPROVALS: 'nexus_approvals',
  PAYROLL: 'nexus_payroll',
  GENERAL: 'nexus_general',
} as const;

export type AndroidNotificationChannelId =
  (typeof ANDROID_NOTIFICATION_CHANNELS)[keyof typeof ANDROID_NOTIFICATION_CHANNELS];

export type DevicePushPlatformValue = 'ANDROID_FCM' | 'IOS_APNS';

export interface RegisterDevicePushTokenInput {
  token: string;
  platform?: DevicePushPlatformValue;
  appId?: string | null;
  appVersion?: string | null;
  deviceModel?: string | null;
  manufacturer?: string | null;
  osVersion?: string | null;
}

export interface FcmServiceAccountCredentials {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface FcmMessagePayload {
  token: string;
  title: string;
  body: string;
  channelId: AndroidNotificationChannelId;
  priority: 'HIGH' | 'NORMAL';
  visibility: 'PUBLIC' | 'PRIVATE';
  tag: string;
  data: Record<string, string>;
}

export interface FcmSendOutcome {
  ok: boolean;
  messageId?: string;
  errorCode?: string;
  unregistered?: boolean;
  retryable?: boolean;
  errorMessage?: string;
}

export interface FcmVerifyOutcome {
  ok: boolean;
  configured: boolean;
  projectId: string | null;
  clientEmail: string | null;
  accessTokenObtained: boolean;
  dryRunMessageId?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface FcmMessageTransport {
  send(
    credentials: FcmServiceAccountCredentials,
    message: FcmMessagePayload,
  ): Promise<FcmSendOutcome>;
  verifyCredentials?(credentials: FcmServiceAccountCredentials): Promise<FcmVerifyOutcome>;
}

export const FCM_PUSH_OPTIONS = Symbol('FCM_PUSH_OPTIONS');

export interface FcmPushServiceOptions {
  transport?: FcmMessageTransport;
  env?: NodeJS.ProcessEnv;
  secretsDir?: string | null;
  retryDelayMs?: number;
}

interface FcmQueueJob {
  userIds: string[];
  input: WebPushNotificationInput;
}

const MAX_QUEUE_SIZE = 500;
const SEND_CONCURRENCY = 8;
const DEFAULT_RETRY_DELAY_MS = 1500;
const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
export const DEFAULT_LOCAL_FIREBASE_SECRETS_DIR = 'C:\\Dev2\\_secrets\\firebase';

export function resolveAndroidChannelForNotification(
  type: string | null | undefined,
  eventKey?: string | null,
): {
  channelId: AndroidNotificationChannelId;
  priority: 'HIGH' | 'NORMAL';
  visibility: 'PUBLIC' | 'PRIVATE';
} {
  const combined = `${type ?? ''} ${eventKey ?? ''}`.toUpperCase();

  if (
    combined.includes('PAYSLIP') ||
    combined.includes('PAYROLL') ||
    combined.includes('SALARY') ||
    combined.includes('ADVANCE') ||
    combined.includes('REWARD_PENALTY') ||
    combined.includes('COMPENSATION')
  ) {
    return {
      channelId: ANDROID_NOTIFICATION_CHANNELS.PAYROLL,
      priority: 'NORMAL',
      visibility: 'PRIVATE',
    };
  }

  if (
    combined.includes('LEAVE_') ||
    combined.includes('APPROVAL') ||
    combined.includes('ATTENDANCE_CORRECTION')
  ) {
    return {
      channelId: ANDROID_NOTIFICATION_CHANNELS.APPROVALS,
      priority: 'HIGH',
      visibility: 'PUBLIC',
    };
  }

  if (
    combined.includes('ATTENDANCE_CHECKOUT_REMINDER') ||
    combined.includes('ATTENDANCE_CHECKIN_REMINDER') ||
    combined.includes('ATTENDANCE_') ||
    combined.includes('PUSH_TEST')
  ) {
    return {
      channelId: ANDROID_NOTIFICATION_CHANNELS.ATTENDANCE_URGENT,
      priority: 'HIGH',
      visibility: 'PUBLIC',
    };
  }

  return {
    channelId: ANDROID_NOTIFICATION_CHANNELS.GENERAL,
    priority: 'NORMAL',
    visibility: 'PUBLIC',
  };
}

function parseFirebaseServiceAccountJson(raw: string): FcmServiceAccountCredentials | null {
  try {
    const parsed = JSON.parse(raw) as {
      type?: string;
      project_id?: string;
      projectId?: string;
      client_email?: string;
      clientEmail?: string;
      private_key?: string;
      privateKey?: string;
    };
    if (parsed.type && parsed.type !== 'service_account') {
      return null;
    }
    const projectId = (parsed.project_id ?? parsed.projectId ?? '').trim();
    const clientEmail = (parsed.client_email ?? parsed.clientEmail ?? '').trim();
    const privateKey = (parsed.private_key ?? parsed.privateKey ?? '').replace(/\\n/g, '\n').trim();
    if (!projectId || !clientEmail || !privateKey.includes('BEGIN')) return null;
    return { projectId, clientEmail, privateKey };
  } catch {
    return null;
  }
}

export function discoverFirebaseAdminSdkFile(dirPath: string): string | null {
  const cleanDir = dirPath.trim();
  if (!cleanDir) return null;
  try {
    if (!fs.existsSync(cleanDir) || !fs.statSync(cleanDir).isDirectory()) {
      return null;
    }
    const candidates = fs
      .readdirSync(cleanDir)
      .filter((name) => {
        const lower = name.toLowerCase();
        return lower.endsWith('.json') && lower.includes('adminsdk');
      })
      .sort((a, b) => {
        const aPreferred = /cutepets-hr|nexus/i.test(a) ? 0 : 1;
        const bPreferred = /cutepets-hr|nexus/i.test(b) ? 0 : 1;
        if (aPreferred !== bPreferred) return aPreferred - bPreferred;
        return a.localeCompare(b);
      });

    for (const fileName of candidates) {
      const fullPath = path.join(cleanDir, fileName);
      try {
        if (fs.statSync(fullPath).isFile()) {
          return fullPath;
        }
      } catch {
        // Ignore unreadable entries.
      }
    }
  } catch {
    return null;
  }
  return null;
}

function loadCredentialsFromPathOrDir(
  rawPath?: string | null,
): FcmServiceAccountCredentials | null {
  const targetPath = rawPath?.trim();
  if (!targetPath) return null;
  try {
    if (!fs.existsSync(targetPath)) return null;
    const stat = fs.statSync(targetPath);
    const resolvedFile = stat.isDirectory() ? discoverFirebaseAdminSdkFile(targetPath) : targetPath;
    if (!resolvedFile) return null;
    const fileContent = fs.readFileSync(resolvedFile, 'utf8');
    return parseFirebaseServiceAccountJson(fileContent);
  } catch {
    return null;
  }
}

export function loadFirebaseCredentialsFromEnv(
  env: NodeJS.ProcessEnv,
  options?: { secretsDir?: string | null },
): FcmServiceAccountCredentials | null {
  const fromServiceAccountPath = loadCredentialsFromPathOrDir(env.FIREBASE_SERVICE_ACCOUNT_PATH);
  if (fromServiceAccountPath) return fromServiceAccountPath;

  const fromGoogleAppCreds = loadCredentialsFromPathOrDir(env.GOOGLE_APPLICATION_CREDENTIALS);
  if (fromGoogleAppCreds) return fromGoogleAppCreds;

  const inlineJson = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (inlineJson) {
    const direct = parseFirebaseServiceAccountJson(inlineJson);
    if (direct) return direct;
    try {
      const decoded = Buffer.from(inlineJson, 'base64').toString('utf8');
      const fromBase64 = parseFirebaseServiceAccountJson(decoded);
      if (fromBase64) return fromBase64;
    } catch {
      // Fall through to individual env vars.
    }
  }

  const projectId = env.FIREBASE_PROJECT_ID?.trim() || '';
  const clientEmail = env.FIREBASE_CLIENT_EMAIL?.trim() || '';
  const privateKey = (env.FIREBASE_PRIVATE_KEY ?? '').replace(/\\n/g, '\n').trim();
  if (projectId && clientEmail && privateKey.includes('BEGIN')) {
    return { projectId, clientEmail, privateKey };
  }

  const autoSecretsDir =
    options?.secretsDir !== undefined
      ? options.secretsDir
      : env.FIREBASE_SECRETS_DIR?.trim() || DEFAULT_LOCAL_FIREBASE_SECRETS_DIR;
  if (autoSecretsDir) {
    const fromSecretsDir = loadCredentialsFromPathOrDir(autoSecretsDir);
    if (fromSecretsDir) return fromSecretsDir;
  }

  return null;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

export class GoogleFcmHttpV1Transport implements FcmMessageTransport {
  private cachedAccessToken: { token: string; expiresAtMs: number; cacheKey: string } | null = null;

  private async getAccessToken(credentials: FcmServiceAccountCredentials): Promise<string> {
    const cacheKey = `${credentials.projectId}:${credentials.clientEmail}`;
    const nowMs = Date.now();
    if (
      this.cachedAccessToken &&
      this.cachedAccessToken.cacheKey === cacheKey &&
      this.cachedAccessToken.expiresAtMs > nowMs + 60_000
    ) {
      return this.cachedAccessToken.token;
    }

    const nowSec = Math.floor(nowMs / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64UrlEncode(
      JSON.stringify({
        iss: credentials.clientEmail,
        scope: FCM_SCOPE,
        aud: GOOGLE_TOKEN_URI,
        iat: nowSec,
        exp: nowSec + 3600,
      }),
    );
    const unsignedJwt = `${header}.${claims}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsignedJwt);
    signer.end();
    const signature = base64UrlEncode(signer.sign(credentials.privateKey));
    const assertion = `${unsignedJwt}.${signature}`;

    const tokenRes = await fetch(GOOGLE_TOKEN_URI, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });

    if (!tokenRes.ok) {
      throw new Error(`OAuth2 token exchange failed with HTTP ${tokenRes.status}`);
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
    if (!tokenData.access_token) {
      throw new Error('OAuth2 token response missing access_token');
    }

    const expiresInSec = Number(tokenData.expires_in ?? 3600);
    this.cachedAccessToken = {
      token: tokenData.access_token,
      expiresAtMs: nowMs + Math.max(300, expiresInSec) * 1000,
      cacheKey,
    };
    return tokenData.access_token;
  }

  async send(
    credentials: FcmServiceAccountCredentials,
    message: FcmMessagePayload,
  ): Promise<FcmSendOutcome> {
    try {
      const accessToken = await this.getAccessToken(credentials);
      const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(credentials.projectId)}/messages:send`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token: message.token,
            notification: {
              title: message.title,
              body: message.body,
            },
            data: message.data,
            android: {
              priority: message.priority,
              ttl: '86400s',
              notification: {
                channel_id: message.channelId,
                visibility: message.visibility,
                tag: message.tag,
              },
            },
          },
        }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        name?: string;
        error?: {
          code?: number;
          status?: string;
          message?: string;
          details?: Array<{ errorCode?: string }>;
        };
      };

      if (res.ok) {
        return { ok: true, messageId: body.name };
      }

      const fcmErrorCode =
        body.error?.details?.find((detail) => Boolean(detail.errorCode))?.errorCode ??
        body.error?.status ??
        String(res.status);
      const unregistered =
        res.status === 404 ||
        fcmErrorCode === 'UNREGISTERED' ||
        fcmErrorCode === 'INVALID_ARGUMENT';
      const retryable = res.status === 429 || res.status >= 500 || fcmErrorCode === 'UNAVAILABLE';

      return {
        ok: false,
        errorCode: fcmErrorCode,
        unregistered,
        retryable,
        errorMessage: body.error?.message ?? `FCM HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        retryable: true,
        errorMessage: (err as Error).message,
      };
    }
  }

  async verifyCredentials(credentials: FcmServiceAccountCredentials): Promise<FcmVerifyOutcome> {
    let accessToken: string;
    try {
      accessToken = await this.getAccessToken(credentials);
    } catch (err) {
      return {
        ok: false,
        configured: true,
        projectId: credentials.projectId,
        clientEmail: credentials.clientEmail,
        accessTokenObtained: false,
        errorMessage: (err as Error).message,
      };
    }

    try {
      const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(credentials.projectId)}/messages:send`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          validate_only: true,
          message: {
            topic: 'nexus-ecm-health-probe',
            notification: {
              title: 'Cutepets HR FCM dry-run',
              body: 'validate_only',
            },
          },
        }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        name?: string;
        error?: {
          status?: string;
          message?: string;
          details?: Array<{ errorCode?: string }>;
        };
      };

      if (res.ok) {
        return {
          ok: true,
          configured: true,
          projectId: credentials.projectId,
          clientEmail: credentials.clientEmail,
          accessTokenObtained: true,
          dryRunMessageId: body.name,
        };
      }

      const errorCode =
        body.error?.details?.find((detail) => Boolean(detail.errorCode))?.errorCode ??
        body.error?.status ??
        String(res.status);
      return {
        ok: false,
        configured: true,
        projectId: credentials.projectId,
        clientEmail: credentials.clientEmail,
        accessTokenObtained: true,
        errorCode,
        errorMessage: body.error?.message ?? `FCM HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        projectId: credentials.projectId,
        clientEmail: credentials.clientEmail,
        accessTokenObtained: true,
        errorMessage: (err as Error).message,
      };
    }
  }
}

/**
 * Native Android FCM HTTP v1 push service.
 * Runs cleanly in disabled/no-op mode when Firebase credentials are not provided.
 */
@Injectable()
export class FcmPushService implements OnModuleDestroy {
  private readonly logger = new Logger(FcmPushService.name);
  private readonly env: NodeJS.ProcessEnv;
  private readonly transport: FcmMessageTransport;
  private readonly retryDelayMs: number;
  private readonly credentials: FcmServiceAccountCredentials | null;
  private readonly queue: FcmQueueJob[] = [];
  private readonly retryTimers = new Set<ReturnType<typeof setTimeout>>();
  private draining = false;
  private destroyed = false;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(FCM_PUSH_OPTIONS) options?: FcmPushServiceOptions,
  ) {
    this.env = options?.env ?? process.env;
    this.transport = options?.transport ?? new GoogleFcmHttpV1Transport();
    this.retryDelayMs = options?.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
    const resolvedSecretsDir =
      options?.secretsDir !== undefined
        ? options.secretsDir
        : options?.env
          ? (options.env.FIREBASE_SECRETS_DIR?.trim() ?? null)
          : this.env.FIREBASE_SECRETS_DIR?.trim() || DEFAULT_LOCAL_FIREBASE_SECRETS_DIR;
    this.credentials = loadFirebaseCredentialsFromEnv(this.env, {
      secretsDir: resolvedSecretsDir,
    });
    if (!this.credentials) {
      this.logger.log('FCM Push disabled: Firebase service account credentials not configured.');
    } else {
      this.logger.log(`FCM Push enabled for Firebase project "${this.credentials.projectId}".`);
    }
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    this.queue.length = 0;
    for (const timer of this.retryTimers) {
      clearTimeout(timer);
    }
    this.retryTimers.clear();
  }

  isConfigured(): boolean {
    return this.credentials !== null;
  }

  getStatus(): { enabled: boolean; projectId: string | null } {
    return {
      enabled: this.credentials !== null,
      projectId: this.credentials?.projectId ?? null,
    };
  }

  async verifyConnection(): Promise<FcmVerifyOutcome> {
    if (!this.credentials) {
      return {
        ok: false,
        configured: false,
        projectId: null,
        clientEmail: null,
        accessTokenObtained: false,
        errorMessage: 'Firebase service account credentials not configured.',
      };
    }
    if (this.transport.verifyCredentials) {
      return this.transport.verifyCredentials(this.credentials);
    }
    return {
      ok: true,
      configured: true,
      projectId: this.credentials.projectId,
      clientEmail: this.credentials.clientEmail,
      accessTokenObtained: false,
    };
  }

  async registerDevice(
    userId: string,
    employeeId: string | null | undefined,
    input: RegisterDevicePushTokenInput,
  ) {
    const token = input.token.trim();
    if (!token || token.length < 16) {
      throw new BadRequestException('Token thiết bị không hợp lệ.');
    }

    const platform: DevicePushPlatformValue =
      input.platform === 'IOS_APNS' ? 'IOS_APNS' : 'ANDROID_FCM';
    const appId = input.appId?.trim().slice(0, 64) || 'nexus-ecm';
    const appVersion = input.appVersion?.trim().slice(0, 32) || null;
    const deviceModel = input.deviceModel?.trim().slice(0, 120) || null;
    const manufacturer = input.manufacturer?.trim().slice(0, 80) || null;
    const osVersion = input.osVersion?.trim().slice(0, 40) || null;
    const now = new Date();

    const record = await this.prisma.devicePushToken.upsert({
      where: { token },
      create: {
        userId,
        employeeId: employeeId ?? null,
        platform,
        token,
        appId,
        appVersion,
        deviceModel,
        manufacturer,
        osVersion,
        lastSeenAt: now,
        disabledAt: null,
      },
      update: {
        userId,
        employeeId: employeeId ?? null,
        platform,
        appId,
        ...(appVersion ? { appVersion } : {}),
        ...(deviceModel ? { deviceModel } : {}),
        ...(manufacturer ? { manufacturer } : {}),
        ...(osVersion ? { osVersion } : {}),
        lastSeenAt: now,
        disabledAt: null,
      },
      select: {
        id: true,
        platform: true,
        appId: true,
        lastSeenAt: true,
      },
    });

    return {
      registered: true,
      id: record.id,
      platform: record.platform,
      fcmEnabled: this.isConfigured(),
    };
  }

  async unregisterDevice(userId: string, rawToken: string) {
    const token = rawToken.trim();
    if (!token) {
      throw new BadRequestException('Thiếu token thiết bị cần hủy đăng ký.');
    }

    const result = await this.prisma.devicePushToken.deleteMany({
      where: {
        userId,
        token,
      },
    });

    return {
      unregistered: true,
      deletedCount: result.count,
    };
  }

  enqueueSendToUsers(userIds: string[], input: WebPushNotificationInput): void {
    if (!this.credentials || this.destroyed) return;
    const uniqueUserIds = Array.from(new Set(userIds.filter((id) => Boolean(id?.trim()))));
    if (uniqueUserIds.length === 0) return;

    if (this.queue.length >= MAX_QUEUE_SIZE) {
      this.logger.warn('FCM Push queue full; dropping oldest queued batch.');
      this.queue.shift();
    }

    this.queue.push({ userIds: uniqueUserIds, input });
    if (!this.draining) {
      this.draining = true;
      setImmediate(() => {
        void this.drainQueue();
      });
    }
  }

  private async drainQueue(): Promise<void> {
    try {
      while (!this.destroyed && this.queue.length > 0) {
        const job = this.queue.shift();
        if (!job) continue;
        await this.sendToUsersNow(job.userIds, job.input);
      }
    } finally {
      this.draining = false;
      if (!this.destroyed && this.queue.length > 0) {
        this.draining = true;
        setImmediate(() => {
          void this.drainQueue();
        });
      }
    }
  }

  async sendToUsersNow(
    userIds: string[],
    input: WebPushNotificationInput,
    options?: { specificToken?: string },
  ): Promise<{
    configured: boolean;
    sent: number;
    removed: number;
    failed: number;
    messageIds: string[];
  }> {
    if (!this.credentials || this.destroyed) {
      return { configured: false, sent: 0, removed: 0, failed: 0, messageIds: [] };
    }

    const uniqueUserIds = Array.from(new Set(userIds.filter((id) => Boolean(id?.trim()))));
    if (uniqueUserIds.length === 0) {
      return { configured: true, sent: 0, removed: 0, failed: 0, messageIds: [] };
    }

    try {
      const tokens = await this.prisma.devicePushToken?.findMany?.({
        where: {
          userId: { in: uniqueUserIds },
          platform: 'ANDROID_FCM',
          disabledAt: null,
          ...(options?.specificToken ? { token: options.specificToken.trim() } : {}),
        },
        select: {
          id: true,
          userId: true,
          token: true,
        },
      });

      if (!tokens || tokens.length === 0) {
        return { configured: true, sent: 0, removed: 0, failed: 0, messageIds: [] };
      }

      const safePayload = buildWebPushPayload(input, { webUrl: this.env.WEB_URL });
      const channelSpec = resolveAndroidChannelForNotification(input.type, input.eventKey);
      let sent = 0;
      let removed = 0;
      let failed = 0;
      const deliveredIds: string[] = [];
      const messageIds: string[] = [];

      for (let i = 0; i < tokens.length; i += SEND_CONCURRENCY) {
        const batch = tokens.slice(i, i + SEND_CONCURRENCY);
        const results = await Promise.all(
          batch.map((device) =>
            this.deliverWithRetry(
              device,
              {
                token: device.token,
                title: safePayload.notification.title,
                body: safePayload.notification.body,
                channelId: channelSpec.channelId,
                priority: channelSpec.priority,
                visibility: channelSpec.visibility,
                tag: safePayload.notification.tag,
                data: {
                  url: safePayload.notification.data.url,
                  type: safePayload.notification.data.type,
                  channelId: channelSpec.channelId,
                  visibility: channelSpec.visibility,
                },
              },
              1,
            ),
          ),
        );

        for (let idx = 0; idx < results.length; idx++) {
          const outcome = results[idx];
          if (outcome.status === 'sent') {
            sent += 1;
            deliveredIds.push(batch[idx].id);
            if (outcome.messageId) messageIds.push(outcome.messageId);
          } else if (outcome.status === 'removed') {
            removed += 1;
          } else {
            failed += 1;
          }
        }
      }

      if (deliveredIds.length > 0) {
        await Promise.resolve(
          this.prisma.devicePushToken?.updateMany?.({
            where: { id: { in: deliveredIds } },
            data: { lastSeenAt: new Date() },
          }),
        ).catch(() => undefined);
      }

      return { configured: true, sent, removed, failed, messageIds };
    } catch (err) {
      this.logger.warn(`FCM dispatch failed: ${(err as Error).message}`);
      return { configured: true, sent: 0, removed: 0, failed: 1, messageIds: [] };
    }
  }

  async sendTestToUser(
    userId: string,
    options?: { token?: string; title?: string; body?: string },
  ) {
    if (!this.isConfigured()) {
      return {
        fcmEnabled: false,
        sent: 0,
        removed: 0,
        failed: 0,
        message: 'Máy chủ chưa cấu hình Firebase FCM (chế độ chờ).',
      };
    }

    const result = await this.sendToUsersNow(
      [userId],
      {
        type: 'PUSH_TEST',
        title: options?.title?.trim() || 'Kiểm tra thông báo Cutepets HR',
        body:
          options?.body?.trim() ||
          'Thiết bị đã sẵn sàng nhận nhắc chấm công và phê duyệt ngay cả khi tắt màn hình.',
        data: { actionUrl: '/dashboard/thong-bao' },
      },
      { specificToken: options?.token },
    );

    return {
      fcmEnabled: true,
      sent: result.sent,
      removed: result.removed,
      failed: result.failed,
      message:
        result.sent > 0
          ? `Đã gửi thông báo thử tới ${result.sent} thiết bị.`
          : 'Chưa có thiết bị Android nào đăng ký nhận thông báo FCM.',
    };
  }

  private wait(ms: number): Promise<void> {
    if (this.destroyed || ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.retryTimers.delete(timer);
        resolve();
      }, ms);
      this.retryTimers.add(timer);
    });
  }

  private async deliverWithRetry(
    device: { id: string; token: string },
    payload: FcmMessagePayload,
    maxRetries: number,
  ): Promise<{ status: 'sent' | 'removed' | 'failed'; messageId?: string }> {
    const creds = this.credentials;
    if (!creds) return { status: 'failed' };

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (this.destroyed) return { status: 'failed' };
      const outcome = await this.transport.send(creds, payload);
      if (outcome.ok) {
        return { status: 'sent', messageId: outcome.messageId };
      }
      if (outcome.unregistered) {
        await Promise.resolve(
          this.prisma.devicePushToken?.deleteMany?.({ where: { id: device.id } }),
        ).catch(() => undefined);
        return { status: 'removed' };
      }
      if (attempt < maxRetries && outcome.retryable) {
        await this.wait(this.retryDelayMs);
        continue;
      }
      this.logger.warn(
        `FCM push failed for device ${device.id} (code=${outcome.errorCode ?? 'network'}): ${outcome.errorMessage ?? 'unknown'}`,
      );
      return { status: 'failed' };
    }

    return { status: 'failed' };
  }
}
