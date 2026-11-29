import { BadRequestException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { google, type drive_v3 } from 'googleapis';
import { CryptoService } from '../crypto/crypto.service';
import { PrismaService } from '../prisma/prisma.service';

export interface GoogleDriveStoredObject {
  stream: Readable;
  size: number;
  contentType: string;
}

type DriveConfig = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  email?: string;
  folderId: string;
  fingerprint: string;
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
] as const;

function categoryPathForKey(key: string) {
  const parts = key.split('/').filter(Boolean);
  const [root, owner, kind] = parts;
  if (root === 'avatars') return 'avatars';
  if (root === 'candidate-photos') return 'candidates/photos';
  if (root === 'documents') return 'documents/versions';
  if (root === 'tasks' && parts[2] === 'attachments') return 'tasks/attachments';
  if (root === 'company' && (owner === 'brand' || owner === 'share')) return `company/${owner}`;
  if (root === 'leave' && owner === 'documents') return 'leave/documents';
  if (root === 'leave' && parts[2] === 'evidence') return 'leave/evidence';
  if (root === 'employees' && owner === 'pending' && (kind === 'identity-front' || kind === 'identity-back')) return 'employees/pending-identity';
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
  throw new InternalServerErrorException(`No Google Drive folder mapping for storage key namespace: ${root ?? '(empty)'}`);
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
  private driveClient?: { fingerprint: string; drive: drive_v3.Drive };
  private readonly folderCache = new Map<string, Promise<string>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  async createOAuthAuthorizationUrl(state: string) {
    const [setting] = await this.prisma.$queryRaw<Array<{
      googleDriveOAuthClientId: string | null;
      googleDriveOAuthClientSecretEnc: Uint8Array | null;
    }>>`SELECT "googleDriveOAuthClientId", "googleDriveOAuthClientSecretEnc" FROM "company_settings" WHERE id = 'default' LIMIT 1`;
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
    const [setting] = await this.prisma.$queryRaw<Array<{
      googleDriveOAuthClientId: string | null;
      googleDriveOAuthClientSecretEnc: Uint8Array | null;
    }>>`SELECT "googleDriveOAuthClientId", "googleDriveOAuthClientSecretEnc" FROM "company_settings" WHERE id = 'default' LIMIT 1`;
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
      throw new BadRequestException('Google không trả refresh token. Hãy thu hồi quyền ứng dụng Nexus ECM trong tài khoản Google rồi kết nối lại.');
    }
    const ticket = await auth.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
    const payload = ticket.getPayload();
    if (!payload?.email || payload.email_verified !== true) {
      throw new BadRequestException('Không xác minh được địa chỉ email của tài khoản Google.');
    }
    return { refreshToken: tokens.refresh_token, email: payload.email };
  }

  oauthRedirectUri() {
    let apiUrl = process.env.API_URL?.trim() || `http://localhost:${process.env.API_PORT?.trim() || '4100'}`;
    while (apiUrl.endsWith('/')) apiUrl = apiUrl.slice(0, -1);
    return `${apiUrl}/api/v1/settings/storage/google-drive/oauth/callback`;
  }

  /** Only validated DB credentials are available to normal storage operations. */
  async isConfigured() {
    const [setting] = await this.prisma.$queryRaw<Array<{
      googleDriveOAuthClientId: string | null;
      googleDriveOAuthClientSecretEnc: Uint8Array | null;
      googleDriveOAuthRefreshTokenEnc: Uint8Array | null;
      googleDriveFolderId: string | null;
      googleDriveConnectionVerifiedAt: Date | null;
      googleDriveConfigFingerprint: string | null;
    }>>`SELECT "googleDriveOAuthClientId", "googleDriveOAuthClientSecretEnc", "googleDriveOAuthRefreshTokenEnc", "googleDriveFolderId", "googleDriveConnectionVerifiedAt", "googleDriveConfigFingerprint" FROM "company_settings" WHERE id = 'default' LIMIT 1`;
    if (!setting?.googleDriveOAuthClientId || !setting.googleDriveOAuthClientSecretEnc || !setting.googleDriveOAuthRefreshTokenEnc || !setting.googleDriveFolderId) return false;
    const clientSecret = this.crypto.decrypt(Buffer.from(setting.googleDriveOAuthClientSecretEnc)).toString('utf8');
    const refreshToken = this.crypto.decrypt(Buffer.from(setting.googleDriveOAuthRefreshTokenEnc)).toString('utf8');
    const fingerprint = this.fingerprint(JSON.stringify({
      clientId: setting.googleDriveOAuthClientId,
      clientSecret,
      refreshToken,
    }), setting.googleDriveFolderId);
    return Boolean(setting.googleDriveConnectionVerifiedAt && setting.googleDriveConfigFingerprint === fingerprint);
  }

  async isSelected() {
    const [setting] = await this.prisma.$queryRaw<Array<{ storageProvider: string | null }>>`SELECT "storageProvider"::text AS "storageProvider" FROM "company_settings" WHERE id = 'default' LIMIT 1`;
    const selected = setting?.storageProvider ?? process.env.STORAGE_PROVIDER?.trim().toUpperCase() ?? 'MINIO';
    if (selected !== 'MINIO' && selected !== 'GOOGLE_DRIVE') {
      throw new InternalServerErrorException('STORAGE_PROVIDER must be MINIO or GOOGLE_DRIVE');
    }
    if (selected === 'GOOGLE_DRIVE' && !(await this.isConfigured())) {
      throw new InternalServerErrorException(
        'Google Drive chưa được kết nối thành công. Hãy kiểm tra kết nối trong Cài đặt > Lưu trữ.',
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
      return {
        connected: true,
        folderName: folder.data.name ?? config.folderId,
        clientEmail: config.email ?? '',
        configFingerprint: config.fingerprint,
      };
    } catch (error) {
      if (tempFileId) {
        await drive.files.delete({
          fileId: tempFileId,
        }).catch(() => undefined);
      }
      const message = (error as Error).message;
      throw new InternalServerErrorException(`Không kết nối được Google Drive: ${message}`);
    }
  }

  private async loadConfig(allowUnverifiedDatabaseConfig = false): Promise<DriveConfig> {
    const [setting] = await this.prisma.$queryRaw<Array<{
      googleDriveOAuthClientId: string | null;
      googleDriveOAuthClientSecretEnc: Uint8Array | null;
      googleDriveOAuthRefreshTokenEnc: Uint8Array | null;
      googleDriveOAuthEmail: string | null;
      googleDriveFolderId: string | null;
    }>>`SELECT "googleDriveOAuthClientId", "googleDriveOAuthClientSecretEnc", "googleDriveOAuthRefreshTokenEnc", "googleDriveOAuthEmail", "googleDriveFolderId" FROM "company_settings" WHERE id = 'default' LIMIT 1`;
    const folderId = setting?.googleDriveFolderId?.trim();
    const clientId = setting?.googleDriveOAuthClientId?.trim();
    const clientSecret = setting?.googleDriveOAuthClientSecretEnc
      ? this.crypto.decrypt(Buffer.from(setting.googleDriveOAuthClientSecretEnc)).toString('utf8')
      : '';
    const refreshToken = setting?.googleDriveOAuthRefreshTokenEnc
      ? this.crypto.decrypt(Buffer.from(setting.googleDriveOAuthRefreshTokenEnc)).toString('utf8')
      : '';
    if (!folderId || !clientId || !clientSecret) {
      throw new InternalServerErrorException('Cần lưu folder ID và Google OAuth Client ID/Secret trước khi kết nối.');
    }
    if (!refreshToken) {
      throw new InternalServerErrorException('Hãy bấm “Kết nối tài khoản Google” trước khi dùng Drive.');
    }
    const fingerprint = this.fingerprint(JSON.stringify({ clientId, clientSecret, refreshToken }), folderId);
    if (!allowUnverifiedDatabaseConfig && !(await this.isConfigured())) {
      throw new InternalServerErrorException('Hãy kiểm tra kết nối Google Drive trước khi sử dụng.');
    }
    return { clientId, clientSecret, refreshToken, email: setting.googleDriveOAuthEmail ?? undefined, folderId, fingerprint };
  }

  private fingerprint(raw: string, folderId: string) {
    return createHash('sha256')
      // Keep the pre-cleanup OAuth fingerprint stable for existing connections.
      .update(JSON.stringify({ raw, folderId, sharedDriveId: '' }))
      .digest('hex');
  }

  private clientFor(config: DriveConfig) {
    if (this.driveClient?.fingerprint === config.fingerprint) return this.driveClient.drive;
    const auth = new google.auth.OAuth2(config.clientId, config.clientSecret);
    auth.setCredentials({ refresh_token: config.refreshToken });
    const drive = google.drive({ version: 'v3', auth });
    this.driveClient = { fingerprint: config.fingerprint, drive };
    return drive;
  }

  private async findFile(key: string, config: DriveConfig, drive: drive_v3.Drive) {
    const category = categoryPathForKey(key);
    const categoryFolderId = await this.ensureFolderPath(config, drive, category);
    const categoryMatches = await this.findFilesByKey(key, categoryFolderId, drive);
    if (categoryMatches.length > 1) {
      throw new InternalServerErrorException(`Duplicate Google Drive objects found for key in ${category}`);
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
    if (!DRIVE_FOLDER_PATHS.includes(path as typeof DRIVE_FOLDER_PATHS[number])) {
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
            throw new InternalServerErrorException(`Duplicate Nexus Drive folders found for ${folderPath}`);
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
          if (!created.data.id) throw new InternalServerErrorException(`Google Drive did not return a folder ID for ${folderPath}`);
          return created.data.id;
        })();
        if (currentPath !== path) this.folderCache.set(cacheKey, folderPromise);
      }
      parentId = await folderPromise;
    }
    return parentId;
  }

  async putObjectStream(key: string, stream: Readable, size: number | undefined, contentType: string) {
    const config = await this.loadConfig();
    const drive = this.clientFor(config);
    const category = categoryPathForKey(key);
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
    if (!result.data.id) throw new InternalServerErrorException('Google Drive không trả về ID tệp.');
    const actualSize = Number(result.data.size ?? size ?? 0);
    if (size !== undefined && actualSize !== size) {
      throw new InternalServerErrorException(`Google Drive upload size mismatch for key ${key}`);
    }
    return { size: actualSize, contentType: result.data.mimeType ?? contentType ?? 'application/octet-stream' };
  }

  async getObject(key: string): Promise<GoogleDriveStoredObject | null> {
    const config = await this.loadConfig();
    const drive = this.clientFor(config);
    const metadata = await this.findFile(key, config, drive);
    if (!metadata?.id) return null;
    const response = await drive.files.get(
      { fileId: metadata.id, alt: 'media' },
      { responseType: 'stream' },
    );
    return {
      stream: response.data as Readable,
      size: Number(metadata.size ?? 0),
      contentType: metadata.mimeType ?? 'application/octet-stream',
    };
  }

  async deleteObject(key: string) {
    const config = await this.loadConfig();
    const drive = this.clientFor(config);
    const categoryFolderId = await this.ensureFolderPath(config, drive, categoryPathForKey(key));
    const categoryFiles = await this.findFilesByKey(key, categoryFolderId, drive);
    const fileIds = [...new Set(categoryFiles.flatMap((file) => file.id ? [file.id] : []))];
    await Promise.all(fileIds.map((fileId) => drive.files.delete({ fileId })));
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
          fields: 'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,parents,appProperties)',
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
    await visit(config.folderId, '');
    return objects;
  }
}
