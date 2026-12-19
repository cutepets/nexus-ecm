import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { google, type drive_v3 } from 'googleapis';
import { CryptoService } from '../crypto/crypto.service';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { registerPrismaModelWriteHook } from '../prisma/prisma-write-hooks';

export interface GoogleDriveStoredObject {
  stream: Readable;
  size: number;
  contentType: string;
}

export interface GoogleDriveConnectionFailure {
  code: string;
  message: string;
  occurredAt: string;
}

export class GoogleDriveAuthError extends ServiceUnavailableException {
  readonly code: string;

  constructor(message: string, code = 'invalid_grant') {
    super(message);
    this.name = 'GoogleDriveAuthError';
    this.code = code;
  }
}

export class GoogleDriveUnavailableError extends ServiceUnavailableException {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleDriveUnavailableError';
  }
}

const GOOGLE_AUTH_ERROR_CODES = new Set(['invalid_grant', 'invalid_client', 'unauthorized_client']);

const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

const DISCONNECT_ALERT_COOLDOWN_MS = 6 * 60 * 60_000;
const STORAGE_CONFIG_CACHE_TTL_MS = 60_000;
const FILE_ID_CACHE_TTL_MS = 30 * 60_000;
const FILE_ID_CACHE_MAX_ENTRIES = 5_000;

let storageConfigCacheVersion = 0;

/**
 * Invalidates all in-memory Google Drive & `company_settings.storageProvider`
 * config caches immediately across provider instances.
 */
export function invalidateGoogleDriveConfigCache(): void {
  storageConfigCacheVersion += 1;
}

registerPrismaModelWriteHook(['CompanySetting'], () => {
  invalidateGoogleDriveConfigCache();
});

export function getGoogleDriveConfigCacheVersion(): number {
  return storageConfigCacheVersion;
}

export function extractGoogleDriveAuthErrorCode(error: unknown): string | null {
  if (!error) return null;
  if (error instanceof GoogleDriveAuthError) return error.code;

  const visited = new Set<unknown>();
  const queue: unknown[] = [error];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || typeof current !== 'object' || visited.has(current)) continue;
    visited.add(current);

    const record = current as {
      code?: unknown;
      status?: unknown;
      message?: unknown;
      cause?: unknown;
      response?: {
        status?: unknown;
        data?: {
          error?: unknown;
          error_description?: unknown;
        };
      };
    };

    const responseError =
      typeof record.response?.data?.error === 'string'
        ? record.response.data.error.trim().toLowerCase()
        : '';
    if (GOOGLE_AUTH_ERROR_CODES.has(responseError)) return responseError;

    const message = typeof record.message === 'string' ? record.message.toLowerCase() : '';
    for (const code of GOOGLE_AUTH_ERROR_CODES) {
      if (message.includes(code)) return code;
    }
    if (message.includes('token has been expired or revoked')) {
      return 'invalid_grant';
    }

    const description =
      typeof record.response?.data?.error_description === 'string'
        ? record.response.data.error_description.toLowerCase()
        : '';
    if (description.includes('expired or revoked') || description.includes('invalid_grant')) {
      return 'invalid_grant';
    }

    const httpStatus = Number(record.response?.status ?? record.status ?? record.code);
    if (httpStatus === 401) return 'oauth_unauthorized';

    if (record.cause) queue.push(record.cause);
  }

  return null;
}

export function isGoogleDriveAuthError(error: unknown): boolean {
  return extractGoogleDriveAuthErrorCode(error) !== null;
}

export function isGoogleDriveUnavailableError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof GoogleDriveAuthError || error instanceof GoogleDriveUnavailableError) {
    return true;
  }
  if (isGoogleDriveAuthError(error)) return true;

  const visited = new Set<unknown>();
  const queue: unknown[] = [error];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || typeof current !== 'object' || visited.has(current)) continue;
    visited.add(current);

    const record = current as {
      code?: unknown;
      status?: unknown;
      cause?: unknown;
      response?: { status?: unknown };
    };
    const strCode = typeof record.code === 'string' ? record.code.toUpperCase() : '';
    if (TRANSIENT_NETWORK_CODES.has(strCode)) return true;

    const httpStatus = Number(record.response?.status ?? record.status ?? record.code);
    if ([429, 500, 502, 503, 504].includes(httpStatus)) return true;

    if (record.cause) queue.push(record.cause);
  }

  return false;
}

type DriveConfig = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  email?: string;
  folderId: string;
  fingerprint: string;
};

type StorageConfigSnapshot = {
  storageProvider: 'MINIO' | 'GOOGLE_DRIVE';
  isConfigured: boolean;
  driveConfig: DriveConfig | null;
  missingCredentialsReason: 'missing_oauth' | 'missing_refresh_token' | null;
  expiresAt: number;
  version: number;
};

type CachedDriveFileMeta = {
  fileId: string;
  size: number;
  mimeType: string;
  cachedAt: number;
};

const DRIVE_FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
const DRIVE_FOLDER_PATHS = [
  'avatars',
  'employees/photos',
  'employees/documents',
  'employees/assets',
  'employees/face-samples',
  'employees/pending-identity',
  'attendance/check-in',
  'attendance/check-out',
  'attendance/manual',
  'attendance/approval',
  'attendance/approval-evidence',
  'attendance/correction',
  'leave/documents',
  'leave/evidence',
  'tasks/attachments',
  'documents/versions',
  'candidates/photos',
  'company/brand',
  'company/share',
  'payroll/reward-penalty',
  'messages/attachments',
] as const;

function categoryPathForKey(key: string) {
  const parts = key.split('/').filter(Boolean);
  const [root, owner, kind] = parts;
  if (root === 'avatars') return 'avatars';
  if (root === 'candidate-photos') return 'candidates/photos';
  if (root === 'documents') return 'documents/versions';
  if (root === 'tasks' && parts[2] === 'attachments') return 'tasks/attachments';
  if (root === 'company' && (owner === 'brand' || owner === 'share')) return `company/${owner}`;
  if (root === 'payroll' && owner === 'reward-penalty') return 'payroll/reward-penalty';
  if (root === 'messages' && owner === 'attachments') return 'messages/attachments';
  if (root === 'leave' && owner === 'documents') return 'leave/documents';
  if (root === 'leave' && parts[2] === 'evidence') return 'leave/evidence';
  if (
    root === 'employees' &&
    owner === 'pending' &&
    (kind === 'identity-front' || kind === 'identity-back')
  )
    return 'employees/pending-identity';
  if (root === 'employees' && kind === 'photo') return 'employees/photos';
  if (root === 'employees' && kind === 'documents') return 'employees/documents';
  if (root === 'employees' && kind === 'assets') return 'employees/assets';
  if (root === 'employees' && kind === 'face') return 'employees/face-samples';
  if (root === 'attendance') {
    const attendanceType = kind;
    if (attendanceType === 'in') return 'attendance/check-in';
    if (attendanceType === 'out') return 'attendance/check-out';
    if (attendanceType === 'manual') return 'attendance/manual';
    if (attendanceType === 'approval') return 'attendance/approval';
    if (attendanceType === 'approval-evidence') return 'attendance/approval-evidence';
    if (attendanceType === 'correction') return 'attendance/correction';
  }
  throw new InternalServerErrorException(
    `No Google Drive folder mapping for storage key namespace: ${root ?? '(empty)'}`,
  );
}

function driveKeyProperties(key: string, category: string) {
  return {
    nexusManaged: 'true',
    nexusObjectKey: key,
    nexusKeySha256: createHash('sha256').update(key).digest('hex'),
    nexusCategory: category,
    nexusMetadataVersion: '2',
  };
}

@Injectable()
export class GoogleDriveStorageProvider {
  private readonly logger = new Logger(GoogleDriveStorageProvider.name);
  private driveClient?: { fingerprint: string; drive: drive_v3.Drive };
  private readonly folderCache = new Map<string, Promise<string>>();
  private readonly fileIdCache = new Map<string, CachedDriveFileMeta>();
  private configSnapshotCache: StorageConfigSnapshot | null = null;
  private lastConnectionFailure: GoogleDriveConnectionFailure | null = null;
  private lastDisconnectNotifiedAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  /** Clears cached `company_settings` storage/Drive config and fileId entries immediately. */
  invalidateConfigCache(): void {
    this.configSnapshotCache = null;
    this.driveClient = undefined;
    this.folderCache.clear();
    this.fileIdCache.clear();
  }

  getLastConnectionFailure(): GoogleDriveConnectionFailure | null {
    return this.lastConnectionFailure;
  }

  clearConnectionFailure() {
    this.lastConnectionFailure = null;
  }

  async createOAuthAuthorizationUrl(state: string) {
    const [setting] = await this.prisma.$queryRaw<
      Array<{
        googleDriveOAuthClientId: string | null;
        googleDriveOAuthClientSecretEnc: Uint8Array | null;
      }>
    >`SELECT "googleDriveOAuthClientId", "googleDriveOAuthClientSecretEnc" FROM "company_settings" WHERE id = 'default' LIMIT 1`;
    const clientId = setting?.googleDriveOAuthClientId?.trim();
    const clientSecret = setting?.googleDriveOAuthClientSecretEnc
      ? this.crypto.decrypt(Buffer.from(setting.googleDriveOAuthClientSecretEnc)).toString('utf8')
      : '';
    if (!clientId || !clientSecret) {
      throw new BadRequestException('Hãy lưu OAuth Client ID và Client Secret trước khi kết nối.');
    }
    const auth = new google.auth.OAuth2(clientId, clientSecret, this.oauthRedirectUri());
    return auth.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent select_account',
      state,
      scope: ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/drive'],
    });
  }

  async exchangeOAuthCode(code: string) {
    const [setting] = await this.prisma.$queryRaw<
      Array<{
        googleDriveOAuthClientId: string | null;
        googleDriveOAuthClientSecretEnc: Uint8Array | null;
      }>
    >`SELECT "googleDriveOAuthClientId", "googleDriveOAuthClientSecretEnc" FROM "company_settings" WHERE id = 'default' LIMIT 1`;
    const clientId = setting?.googleDriveOAuthClientId?.trim();
    const clientSecret = setting?.googleDriveOAuthClientSecretEnc
      ? this.crypto.decrypt(Buffer.from(setting.googleDriveOAuthClientSecretEnc)).toString('utf8')
      : '';
    if (!clientId || !clientSecret) {
      throw new BadRequestException('Cấu hình Google OAuth chưa đầy đủ.');
    }
    const auth = new google.auth.OAuth2(clientId, clientSecret, this.oauthRedirectUri());
    const { tokens } = await auth.getToken(code);
    if (!tokens.refresh_token || !tokens.id_token) {
      throw new BadRequestException(
        'Google không trả refresh token. Hãy thu hồi quyền ứng dụng Nexus ECM trong tài khoản Google rồi kết nối lại.',
      );
    }
    const ticket = await auth.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
    const payload = ticket.getPayload();
    if (!payload?.email || payload.email_verified !== true) {
      throw new BadRequestException('Không xác minh được địa chỉ email của tài khoản Google.');
    }
    this.clearConnectionFailure();
    this.invalidateConfigCache();
    return { refreshToken: tokens.refresh_token, email: payload.email };
  }

  oauthRedirectUri() {
    let apiUrl =
      process.env.API_URL?.trim() || `http://localhost:${process.env.API_PORT?.trim() || '4100'}`;
    while (apiUrl.endsWith('/')) apiUrl = apiUrl.slice(0, -1);
    return `${apiUrl}/api/v1/settings/storage/google-drive/oauth/callback`;
  }

  private async loadStorageConfigSnapshot(forceRefresh = false): Promise<StorageConfigSnapshot> {
    const now = Date.now();
    if (
      !forceRefresh &&
      this.configSnapshotCache &&
      this.configSnapshotCache.version === storageConfigCacheVersion &&
      now < this.configSnapshotCache.expiresAt
    ) {
      return this.configSnapshotCache;
    }

    const [setting] = await this.prisma.$queryRaw<
      Array<{
        storageProvider?: string | null;
        googleDriveOAuthClientId: string | null;
        googleDriveOAuthClientSecretEnc: Uint8Array | null;
        googleDriveOAuthRefreshTokenEnc: Uint8Array | null;
        googleDriveOAuthEmail?: string | null;
        googleDriveFolderId: string | null;
        googleDriveConnectionVerifiedAt: Date | null;
        googleDriveConfigFingerprint: string | null;
      }>
    >`SELECT "storageProvider"::text AS "storageProvider", "googleDriveOAuthClientId", "googleDriveOAuthClientSecretEnc", "googleDriveOAuthRefreshTokenEnc", "googleDriveOAuthEmail", "googleDriveFolderId", "googleDriveConnectionVerifiedAt", "googleDriveConfigFingerprint" FROM "company_settings" WHERE id = 'default' LIMIT 1`;

    const selected =
      setting?.storageProvider ?? process.env.STORAGE_PROVIDER?.trim().toUpperCase() ?? 'MINIO';
    if (selected !== 'MINIO' && selected !== 'GOOGLE_DRIVE') {
      throw new InternalServerErrorException('STORAGE_PROVIDER must be MINIO or GOOGLE_DRIVE');
    }

    const folderId = setting?.googleDriveFolderId?.trim() ?? '';
    const clientId = setting?.googleDriveOAuthClientId?.trim() ?? '';
    const clientSecret = setting?.googleDriveOAuthClientSecretEnc
      ? this.crypto.decrypt(Buffer.from(setting.googleDriveOAuthClientSecretEnc)).toString('utf8')
      : '';
    const refreshToken = setting?.googleDriveOAuthRefreshTokenEnc
      ? this.crypto.decrypt(Buffer.from(setting.googleDriveOAuthRefreshTokenEnc)).toString('utf8')
      : '';

    let driveConfig: DriveConfig | null = null;
    let isConfigured = false;
    let missingCredentialsReason: StorageConfigSnapshot['missingCredentialsReason'] = null;

    if (!folderId || !clientId || !clientSecret) {
      missingCredentialsReason = 'missing_oauth';
    } else if (!refreshToken) {
      missingCredentialsReason = 'missing_refresh_token';
    } else {
      const fingerprint = this.fingerprint(
        JSON.stringify({ clientId, clientSecret, refreshToken }),
        folderId,
      );
      driveConfig = {
        clientId,
        clientSecret,
        refreshToken,
        email: setting?.googleDriveOAuthEmail ?? undefined,
        folderId,
        fingerprint,
      };
      isConfigured = Boolean(
        setting?.googleDriveConnectionVerifiedAt &&
          setting.googleDriveConfigFingerprint === fingerprint,
      );
    }

    const previousFingerprint = this.configSnapshotCache?.driveConfig?.fingerprint;
    if (previousFingerprint && previousFingerprint !== driveConfig?.fingerprint) {
      this.fileIdCache.clear();
      this.folderCache.clear();
    }

    const snapshot: StorageConfigSnapshot = {
      storageProvider: selected,
      isConfigured,
      driveConfig,
      missingCredentialsReason,
      expiresAt: Date.now() + STORAGE_CONFIG_CACHE_TTL_MS,
      version: storageConfigCacheVersion,
    };
    this.configSnapshotCache = snapshot;
    return snapshot;
  }

  /** Only validated DB credentials are available to normal storage operations. */
  async isConfigured() {
    const snapshot = await this.loadStorageConfigSnapshot();
    return snapshot.isConfigured;
  }

  async getSelectedProvider(): Promise<'MINIO' | 'GOOGLE_DRIVE'> {
    const snapshot = await this.loadStorageConfigSnapshot();
    return snapshot.storageProvider;
  }

  async isSelected() {
    const selected = await this.getSelectedProvider();
    if (selected === 'GOOGLE_DRIVE' && !(await this.isConfigured())) {
      throw new GoogleDriveAuthError(
        'Google Drive chưa được kết nối thành công. Hãy kiểm tra kết nối trong Cài đặt → Lưu trữ.',
        'drive_unverified',
      );
    }
    return selected === 'GOOGLE_DRIVE';
  }

  /** Checks read and write access by creating and deleting a temporary file. */
  async testConnection() {
    const config = await this.loadConfig(true);
    const drive = this.clientFor(config);
    let tempFileId: string | undefined;
    try {
      const folder = await drive.files.get({
        fileId: config.folderId,
        fields: 'id,name,mimeType',
      });
      if (folder.data.mimeType !== 'application/vnd.google-apps.folder') {
        throw new Error('Folder ID không trỏ đến thư mục Google Drive.');
      }
      const testFile = await drive.files.create({
        requestBody: {
          name: `.nexus-connection-test-${randomUUID()}.txt`,
          parents: [config.folderId],
        },
        media: { mimeType: 'text/plain', body: 'Nexus ECM Google Drive connection check' },
        fields: 'id',
      });
      tempFileId = testFile.data.id ?? undefined;
      if (!tempFileId) throw new Error('Drive không trả về ID tệp kiểm tra.');
      await drive.files.delete({
        fileId: tempFileId,
      });
      this.clearConnectionFailure();
      return {
        connected: true,
        folderName: folder.data.name ?? config.folderId,
        clientEmail: config.email ?? '',
        configFingerprint: config.fingerprint,
      };
    } catch (error) {
      if (tempFileId) {
        await drive.files
          .delete({
            fileId: tempFileId,
          })
          .catch(() => undefined);
      }
      if (isGoogleDriveAuthError(error)) {
        await this.handleDriveOperationError(error, 'testConnection');
      }
      const message = (error as Error).message;
      throw new ServiceUnavailableException(`Không kết nối được Google Drive: ${message}`);
    }
  }

  private async loadConfig(allowUnverifiedDatabaseConfig = false): Promise<DriveConfig> {
    const snapshot = await this.loadStorageConfigSnapshot(allowUnverifiedDatabaseConfig);
    if (snapshot.missingCredentialsReason === 'missing_oauth') {
      throw new InternalServerErrorException(
        'Cần lưu folder ID và Google OAuth Client ID/Secret trước khi kết nối.',
      );
    }
    if (snapshot.missingCredentialsReason === 'missing_refresh_token' || !snapshot.driveConfig) {
      throw new InternalServerErrorException(
        'Hãy bấm “Kết nối tài khoản Google” trước khi dùng Drive.',
      );
    }
    if (!allowUnverifiedDatabaseConfig && !snapshot.isConfigured) {
      throw new GoogleDriveAuthError(
        'Hãy kiểm tra kết nối Google Drive trước khi sử dụng.',
        'drive_unverified',
      );
    }
    return snapshot.driveConfig;
  }

  private fingerprint(raw: string, folderId: string) {
    return (
      createHash('sha256')
        // Keep the pre-cleanup OAuth fingerprint stable for existing connections.
        .update(JSON.stringify({ raw, folderId, sharedDriveId: '' }))
        .digest('hex')
    );
  }

  private clientFor(config: DriveConfig) {
    if (this.driveClient?.fingerprint === config.fingerprint) return this.driveClient.drive;
    const auth = new google.auth.OAuth2(config.clientId, config.clientSecret);
    auth.setCredentials({ refresh_token: config.refreshToken });
    auth.on('tokens', (tokens) => {
      if (tokens.refresh_token && tokens.refresh_token !== config.refreshToken) {
        void this.persistRotatedRefreshToken(config, tokens.refresh_token);
      }
    });
    const drive = google.drive({ version: 'v3', auth });
    this.driveClient = { fingerprint: config.fingerprint, drive };
    return drive;
  }

  private async persistRotatedRefreshToken(config: DriveConfig, nextRefreshToken: string) {
    if (typeof this.prisma.$executeRaw !== 'function') return;
    const previousFingerprint = config.fingerprint;
    const nextFingerprint = this.fingerprint(
      JSON.stringify({
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        refreshToken: nextRefreshToken,
      }),
      config.folderId,
    );
    try {
      const refreshTokenEnc = this.crypto.encrypt(Buffer.from(nextRefreshToken, 'utf8'));
      const updated = await this.prisma.$executeRaw`
        UPDATE "company_settings"
        SET "googleDriveOAuthRefreshTokenEnc" = ${refreshTokenEnc},
            "googleDriveConfigFingerprint" = ${nextFingerprint},
            "googleDriveConnectionVerifiedAt" = COALESCE("googleDriveConnectionVerifiedAt", NOW())
        WHERE id = 'default'
          AND "googleDriveConfigFingerprint" = ${previousFingerprint}`;
      if (Number(updated) > 0) {
        config.refreshToken = nextRefreshToken;
        config.fingerprint = nextFingerprint;
        if (this.driveClient?.fingerprint === previousFingerprint) {
          this.driveClient.fingerprint = nextFingerprint;
        }
        this.configSnapshotCache = null;
        this.folderCache.clear();
        this.logger.log('Persisted rotated Google Drive OAuth refresh token.');
      }
    } catch (error) {
      this.logger.warn(
        `Failed to persist rotated Google Drive refresh token: ${(error as Error).message}`,
      );
    }
  }

  private async invalidateVerificationInDb() {
    if (typeof this.prisma.$executeRaw !== 'function') return;
    try {
      await this.prisma.$executeRaw`
        UPDATE "company_settings"
        SET "googleDriveConnectionVerifiedAt" = NULL,
            "googleDriveConfigFingerprint" = NULL
        WHERE id = 'default'`;
    } catch (error) {
      this.logger.warn(
        `Could not clear Google Drive verification status: ${(error as Error).message}`,
      );
    }
  }

  private async notifyAdminsDriveDisconnected(code: string) {
    if (!this.notifications || typeof this.notifications.notifyPermission !== 'function') return;
    const now = Date.now();
    if (now - this.lastDisconnectNotifiedAt < DISCONNECT_ALERT_COOLDOWN_MS) return;
    this.lastDisconnectNotifiedAt = now;
    try {
      await this.notifications.notifyPermission('settings:update', {
        type: 'GOOGLE_DRIVE_DISCONNECTED',
        title: 'Kết nối Google Drive đã hết hạn',
        body: `Phiên ủy quyền Google Drive gặp lỗi (${code}). Ảnh và tệp mới sẽ tự động lưu tạm trên kho dự phòng MinIO để chấm công không bị gián đoạn. Vui lòng kết nối lại trong Cài đặt → Lưu trữ và chuyển OAuth app sang Production để tránh hết hạn sau 7 ngày.`,
        data: {
          actionUrl: '/dashboard/cai-dat?section=storage',
          errorCode: code,
        },
      });
    } catch (error) {
      this.logger.warn(
        `Could not notify admins about Google Drive disconnect: ${(error as Error).message}`,
      );
    }
  }

  private async handleDriveOperationError(error: unknown, operation: string): Promise<never> {
    const authCode = extractGoogleDriveAuthErrorCode(error);
    if (authCode) {
      this.configSnapshotCache = null;
      this.driveClient = undefined;
      this.folderCache.clear();
      this.fileIdCache.clear();
      const message =
        `Phiên kết nối Google Drive đã hết hạn hoặc bị thu hồi (${authCode}). ` +
        'Vui lòng kết nối lại trong Cài đặt → Lưu trữ.';
      this.lastConnectionFailure = {
        code: authCode,
        message,
        occurredAt: new Date().toISOString(),
      };
      this.logger.warn(
        `Google Drive OAuth failure during ${operation} (${authCode}); marking connection unverified.`,
      );
      await this.invalidateVerificationInDb();
      void this.notifyAdminsDriveDisconnected(authCode);
      throw new GoogleDriveAuthError(message, authCode);
    }

    if (isGoogleDriveUnavailableError(error)) {
      const detail = (error as Error)?.message ?? 'Google Drive không phản hồi';
      this.logger.warn(`Google Drive unavailable during ${operation}: ${detail}`);
      throw new GoogleDriveUnavailableError(
        'Google Drive tạm thời không phản hồi. Hệ thống sẽ dùng kho dự phòng nếu khả dụng.',
      );
    }

    throw error;
  }

  private async findFile(key: string, config: DriveConfig, drive: drive_v3.Drive) {
    const category = categoryPathForKey(key);
    const categoryFolderId = await this.ensureFolderPath(config, drive, category);
    const categoryMatches = await this.findFilesByKey(key, categoryFolderId, drive);
    if (categoryMatches.length > 1) {
      throw new InternalServerErrorException(
        `Duplicate Google Drive objects found for key in ${category}`,
      );
    }
    return categoryMatches[0] ?? null;
  }

  private async findFilesByKey(key: string, parentId: string, drive: drive_v3.Drive) {
    const fingerprint = createHash('sha256').update(key).digest('hex');
    const files: drive_v3.Schema$File[] = [];
    let pageToken: string | undefined;
    do {
      const listed = await drive.files.list({
        q: `'${parentId}' in parents and appProperties has { key='nexusKeySha256' and value='${fingerprint}' } and trashed = false`,
        pageSize: 100,
        pageToken,
        fields: 'nextPageToken,files(id,name,mimeType,size,parents,appProperties)',
      });
      files.push(...(listed.data.files ?? []));
      pageToken = listed.data.nextPageToken ?? undefined;
    } while (pageToken);
    return files;
  }

  private async ensureFolderPath(config: DriveConfig, drive: drive_v3.Drive, path: string) {
    if (!DRIVE_FOLDER_PATHS.includes(path as (typeof DRIVE_FOLDER_PATHS)[number])) {
      throw new InternalServerErrorException(`Unsupported Google Drive folder category: ${path}`);
    }
    const cacheKey = `${config.fingerprint}:${path}`;
    const cached = this.folderCache.get(cacheKey);
    if (cached) return cached;
    const pending = this.createFolderPath(config, drive, path);
    this.folderCache.set(cacheKey, pending);
    try {
      return await pending;
    } catch (error) {
      this.folderCache.delete(cacheKey);
      throw error;
    }
  }

  private async createFolderPath(config: DriveConfig, drive: drive_v3.Drive, path: string) {
    const segments = path.split('/').filter(Boolean);
    let parentId = config.folderId;
    let currentPath = '';
    for (const segment of segments) {
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;
      const cacheKey = `${config.fingerprint}:${currentPath}`;
      // ensureFolderPath already caches the target path promise. Do not await
      // that same promise from inside its own folder-creation routine.
      let folderPromise = currentPath === path ? undefined : this.folderCache.get(cacheKey);
      if (!folderPromise) {
        const parentForQuery = parentId;
        const folderPath = currentPath;
        folderPromise = (async () => {
          const listed = await drive.files.list({
            q: `'${parentForQuery}' in parents and mimeType = '${DRIVE_FOLDER_MIME_TYPE}' and appProperties has { key='nexusFolderPath' and value='${folderPath}' } and trashed = false`,
            pageSize: 2,
            fields: 'files(id,name,appProperties,parents)',
          });
          const folders = listed.data.files ?? [];
          if (folders.length > 1) {
            throw new InternalServerErrorException(
              `Duplicate Nexus Drive folders found for ${folderPath}`,
            );
          }
          if (folders[0]?.id) return folders[0].id;
          const created = await drive.files.create({
            requestBody: {
              name: segment,
              mimeType: DRIVE_FOLDER_MIME_TYPE,
              parents: [parentForQuery],
              appProperties: {
                nexusManagedFolder: 'true',
                nexusFolderPath: folderPath,
                nexusRootFolderId: config.folderId,
                nexusMetadataVersion: '2',
              },
            },
            fields: 'id',
          });
          if (!created.data.id)
            throw new InternalServerErrorException(
              `Google Drive did not return a folder ID for ${folderPath}`,
            );
          return created.data.id;
        })();
        if (currentPath !== path) this.folderCache.set(cacheKey, folderPromise);
      }
      parentId = await folderPromise;
    }
    return parentId;
  }

  private getCachedFileMeta(key: string): CachedDriveFileMeta | null {
    const cached = this.fileIdCache.get(key);
    if (!cached) return null;
    if (Date.now() - cached.cachedAt >= FILE_ID_CACHE_TTL_MS) {
      this.fileIdCache.delete(key);
      return null;
    }
    // Refresh recency for LRU eviction
    this.fileIdCache.delete(key);
    this.fileIdCache.set(key, cached);
    return cached;
  }

  private setCachedFileMeta(
    key: string,
    meta: { fileId: string; size: number; mimeType: string },
  ): void {
    if (this.fileIdCache.has(key)) {
      this.fileIdCache.delete(key);
    }
    while (this.fileIdCache.size >= FILE_ID_CACHE_MAX_ENTRIES) {
      const oldestKey = this.fileIdCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.fileIdCache.delete(oldestKey);
    }
    this.fileIdCache.set(key, {
      fileId: meta.fileId,
      size: meta.size,
      mimeType: meta.mimeType,
      cachedAt: Date.now(),
    });
  }

  private isGoogleDriveNotFoundError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const record = error as {
      code?: unknown;
      status?: unknown;
      response?: { status?: unknown };
    };
    return Number(record.response?.status ?? record.status ?? record.code) === 404;
  }

  async putObjectStream(
    key: string,
    stream: Readable,
    size: number | undefined,
    contentType: string,
  ) {
    this.fileIdCache.delete(key);
    const config = await this.loadConfig();
    const drive = this.clientFor(config);
    const category = categoryPathForKey(key);
    try {
      const categoryFolderId = await this.ensureFolderPath(config, drive, category);
      const existing = await this.findFile(key, config, drive);
      const fileName = key.split('/').filter(Boolean).slice(-1)[0] || 'file';
      const media = { mimeType: contentType || 'application/octet-stream', body: stream };
      const appProperties = {
        ...(existing?.appProperties ?? {}),
        ...driveKeyProperties(key, category),
      };
      const result = existing?.id
        ? await drive.files.update({
            fileId: existing.id,
            requestBody: { appProperties },
            media,
            fields: 'id,name,mimeType,size,parents,appProperties',
          })
        : await drive.files.create({
            requestBody: {
              name: fileName,
              parents: [categoryFolderId],
              appProperties,
            },
            media,
            fields: 'id,name,mimeType,size,parents,appProperties',
          });
      if (!result.data.id)
        throw new InternalServerErrorException('Google Drive không trả về ID tệp.');
      const actualSize = Number(result.data.size ?? size ?? 0);
      if (size !== undefined && actualSize !== size) {
        throw new InternalServerErrorException(`Google Drive upload size mismatch for key ${key}`);
      }
      const resolvedContentType = result.data.mimeType ?? contentType ?? 'application/octet-stream';
      this.setCachedFileMeta(key, {
        fileId: result.data.id,
        size: actualSize,
        mimeType: resolvedContentType,
      });
      return {
        size: actualSize,
        contentType: resolvedContentType,
      };
    } catch (error) {
      this.fileIdCache.delete(key);
      return this.handleDriveOperationError(error, 'putObjectStream');
    }
  }

  async getObject(key: string): Promise<GoogleDriveStoredObject | null> {
    const config = await this.loadConfig();
    const drive = this.clientFor(config);
    try {
      const cached = this.getCachedFileMeta(key);
      if (cached) {
        try {
          const response = await drive.files.get(
            { fileId: cached.fileId, alt: 'media' },
            { responseType: 'stream' },
          );
          return {
            stream: response.data as Readable,
            size: cached.size,
            contentType: cached.mimeType,
          };
        } catch (cachedError) {
          if (!this.isGoogleDriveNotFoundError(cachedError)) {
            throw cachedError;
          }
          // Cached fileId no longer exists on Drive; evict and re-resolve once.
          this.fileIdCache.delete(key);
        }
      }
      const metadata = await this.findFile(key, config, drive);
      if (!metadata?.id) return null;
      const resolvedSize = Number(metadata.size ?? 0);
      const resolvedMimeType = metadata.mimeType ?? 'application/octet-stream';
      this.setCachedFileMeta(key, {
        fileId: metadata.id,
        size: resolvedSize,
        mimeType: resolvedMimeType,
      });
      const response = await drive.files.get(
        { fileId: metadata.id, alt: 'media' },
        { responseType: 'stream' },
      );
      return {
        stream: response.data as Readable,
        size: resolvedSize,
        contentType: resolvedMimeType,
      };
    } catch (error) {
      return this.handleDriveOperationError(error, 'getObject');
    }
  }

  async deleteObject(key: string) {
    this.fileIdCache.delete(key);
    const config = await this.loadConfig();
    const drive = this.clientFor(config);
    try {
      const categoryFolderId = await this.ensureFolderPath(config, drive, categoryPathForKey(key));
      const categoryFiles = await this.findFilesByKey(key, categoryFolderId, drive);
      const fileIds = [...new Set(categoryFiles.flatMap((file) => (file.id ? [file.id] : [])))];
      await Promise.all(fileIds.map((fileId) => drive.files.delete({ fileId })));
      this.fileIdCache.delete(key);
    } catch (error) {
      return this.handleDriveOperationError(error, 'deleteObject');
    }
  }

  async listManagedObjects() {
    const config = await this.loadConfig();
    const drive = this.clientFor(config);
    const objects: Array<{ file: drive_v3.Schema$File; folderPath: string }> = [];
    const visit = async (parentId: string, folderPath: string): Promise<void> => {
      let pageToken: string | undefined;
      do {
        const listed = await drive.files.list({
          q: `'${parentId}' in parents and trashed = false`,
          pageSize: 1000,
          pageToken,
          fields:
            'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,parents,appProperties)',
        });
        for (const file of listed.data.files ?? []) {
          if (file.mimeType === DRIVE_FOLDER_MIME_TYPE) {
            if (file.appProperties?.nexusManagedFolder === 'true' && file.id) {
              await visit(file.id, file.appProperties.nexusFolderPath ?? folderPath);
            }
            continue;
          }
          if (folderPath && file.appProperties?.nexusManaged === 'true') {
            objects.push({ file, folderPath });
          }
        }
        pageToken = listed.data.nextPageToken ?? undefined;
      } while (pageToken);
    };
    try {
      await visit(config.folderId, '');
      return objects;
    } catch (error) {
      return this.handleDriveOperationError(error, 'listManagedObjects');
    }
  }
}
