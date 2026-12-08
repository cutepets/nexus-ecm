import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  InternalServerErrorException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createHash } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Client as MinioClient } from 'minio';
import {
  GoogleDriveStorageProvider,
  isGoogleDriveAuthError,
  isGoogleDriveUnavailableError,
} from './google-drive-storage.provider';
import { PrismaService } from '../prisma/prisma.service';
import { getStorageRequestOrigin, isLoopbackHostname } from './storage-request-context';

export type StorageObjectCategory = 'photos' | 'documents';
export interface ManagedStorageObject {
  key: string;
  category: StorageObjectCategory;
  sizeBytes: number;
}

function storageCategory(key: string): StorageObjectCategory | null {
  const normalized = key.toLowerCase();
  if (
    normalized.startsWith('documents/') ||
    normalized.startsWith('leave/documents/') ||
    normalized.startsWith('tasks/') ||
    normalized.startsWith('messages/') ||
    /(^|\/)documents\//.test(normalized)
  )
    return 'documents';
  if (
    normalized.startsWith('attendance/') ||
    normalized.startsWith('avatars/') ||
    normalized.startsWith('candidate-photos/') ||
    normalized.startsWith('company/brand/') ||
    normalized.startsWith('company/share/') ||
    normalized.startsWith('leave/') ||
    normalized.startsWith('payroll/reward-penalty/') ||
    /(^|\/)(photo|face|assets|identity-front|identity-back|evidence|approval-evidence|correction)(\/|$)/.test(
      normalized,
    )
  )
    return 'photos';
  return null;
}

/**
 * S3-compatible object storage (MinIO). Browsers use short-lived signed API
 * URLs; the API streams objects to and from MinIO over the private network.
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: MinioClient;
  private readonly bucket = process.env.MINIO_BUCKET ?? 'nexus-files';

  constructor(
    private readonly googleDrive: GoogleDriveStorageProvider,
    @Optional() private readonly prisma?: PrismaService,
  ) {
    this.client = new MinioClient({
      endPoint: process.env.MINIO_ENDPOINT ?? 'localhost',
      port: Number(process.env.MINIO_PORT ?? 9000),
      useSSL: process.env.MINIO_USE_SSL === 'true',
      accessKey: process.env.MINIO_ROOT_USER ?? 'minioadmin',
      secretKey: process.env.MINIO_ROOT_PASSWORD ?? 'minioadmin',
    });
  }

  async onModuleInit() {
    let timeout: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        (async () => {
          const bucketExists = await this.client.bucketExists(this.bucket);
          if (!bucketExists) {
            await this.client.makeBucket(this.bucket);
            this.logger.log(`Created bucket "${this.bucket}"`);
          }
        })(),
        new Promise<void>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('MinIO bucket check timed out')), 3000);
          timeout.unref();
        }),
      ]);
    } catch (err) {
      // Don't crash boot if MinIO is briefly unavailable; log and continue.
      this.logger.warn(`Could not verify bucket "${this.bucket}": ${(err as Error).message}`);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  /**
   * Build a unique object key under a logical folder, preserving the extension.
   * e.g. presignedKey('employees/abc/documents', 'ktp.pdf') -> 'employees/abc/documents/<uuid>.pdf'
   */
  buildKey(folder: string, originalName: string) {
    const ext = originalName.includes('.') ? `.${originalName.split('.').pop()}` : '';
    return `${folder}/${randomUUID()}${ext}`;
  }

  /** Short-lived signed API URL used by the browser to upload an object. */
  async presignedUpload(key: string, expirySeconds = 300) {
    try {
      await this.registerPendingUpload(key);
      const url = this.signedProxyUrl('upload', 'PUT', key, expirySeconds);
      return { url, key, expiresIn: expirySeconds };
    } catch (err) {
      throw new InternalServerErrorException(`Storage error: ${(err as Error).message}`);
    }
  }

  private async registerPendingUpload(key: string) {
    if (!this.prisma || !key || /^https?:\/\//i.test(key) || key.startsWith('data:')) return;
    try {
      await this.prisma.storageUpload.upsert({
        where: { key },
        update: {
          expiresAt: new Date(Date.now() + 48 * 60 * 60_000),
          deletedAt: null,
          claimedAt: null,
          lockedAt: null,
          lastError: null,
        },
        create: { key, expiresAt: new Date(Date.now() + 48 * 60 * 60_000) },
      });
    } catch (error) {
      this.logger.warn(
        `Could not track pending storage upload "${key}": ${(error as Error).message}`,
      );
    }
  }

  /** Presigned GET URL for downloading/viewing a stored object. */
  async presignedDownload(key: string, expirySeconds = 300) {
    return this.signedProxyUrl('download', 'GET', key, expirySeconds);
  }

  async getObjectForDownload(key: string) {
    const selectedProvider = await this.getSelectedProviderSafely();

    if (this.prefersMinio(key) || selectedProvider === 'MINIO') {
      try {
        return await this.getMinioObject(key);
      } catch (minioError) {
        if (!this.isMinioObjectNotFound(minioError)) {
          this.logger.warn(`MinIO read error for "${key}": ${(minioError as Error).message}`);
          throw new ServiceUnavailableException('Kho lưu trữ tạm thời không phản hồi.');
        }
        // Keep existing Drive-backed files readable during gradual cutover or
        // after switching primary storage back to MinIO.
        if (await this.googleDrive.isConfigured()) {
          try {
            const driveObject = await this.googleDrive.getObject(key);
            if (driveObject) return driveObject;
          } catch (driveError) {
            if (isGoogleDriveAuthError(driveError) || isGoogleDriveUnavailableError(driveError)) {
              throw new ServiceUnavailableException(
                'Không thể đọc tệp từ Google Drive do kết nối đang gián đoạn. Vui lòng kết nối lại trong Cài đặt → Lưu trữ.',
              );
            }
            throw driveError;
          }
        }
        throw new NotFoundException('Không tìm thấy tệp.');
      }
    }

    let driveFailure: unknown = null;
    const driveConfigured = await this.googleDrive.isConfigured();
    if (driveConfigured) {
      try {
        const driveObject = await this.googleDrive.getObject(key);
        if (driveObject) return driveObject;
      } catch (driveError) {
        if (isGoogleDriveAuthError(driveError) || isGoogleDriveUnavailableError(driveError)) {
          driveFailure = driveError;
          this.logger.warn(
            `Google Drive download failed for "${key}"; checking MinIO backup: ${(driveError as Error).message}`,
          );
        } else {
          throw driveError;
        }
      }
    }

    try {
      return await this.getMinioObject(key);
    } catch (minioError) {
      if (this.isMinioObjectNotFound(minioError)) {
        if (driveFailure || !driveConfigured) {
          throw new ServiceUnavailableException(
            'Ảnh hoặc tệp đang lưu trên Google Drive nhưng kết nối Drive đã hết hạn. Vui lòng kết nối lại trong Cài đặt → Lưu trữ.',
          );
        }
        throw new NotFoundException('Không tìm thấy tệp.');
      }
      this.logger.warn(`MinIO fallback read error for "${key}": ${(minioError as Error).message}`);
      throw new ServiceUnavailableException('Kho lưu trữ tạm thời không phản hồi.');
    }
  }

  private async getMinioObject(key: string) {
    const [metadata, stream] = await Promise.all([
      this.client.statObject(this.bucket, key),
      this.client.getObject(this.bucket, key),
    ]);
    return {
      stream,
      size: metadata.size,
      contentType: String(metadata.metaData['content-type'] ?? 'application/octet-stream'),
    };
  }

  verifySignedRequest(method: 'GET' | 'PUT', key: string, expires: string, signature: string) {
    const expiresAt = Number(expires);
    if (!key || !Number.isSafeInteger(expiresAt) || expiresAt < Math.floor(Date.now() / 1000)) {
      throw new ForbiddenException('Storage URL is invalid or expired');
    }

    const expected = Buffer.from(this.sign(method, key, expiresAt), 'hex');
    const received = /^[a-f\d]{64}$/i.test(signature)
      ? Buffer.from(signature, 'hex')
      : Buffer.alloc(0);
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
      throw new ForbiddenException('Storage URL is invalid or expired');
    }
  }

  async putObjectStream(
    key: string,
    stream: Readable,
    size: number | undefined,
    contentType: string,
  ) {
    if (!this.prefersMinio(key) && (await this.getSelectedProviderSafely()) === 'GOOGLE_DRIVE') {
      if (!(await this.googleDrive.isConfigured())) {
        await this.putMinioFallbackObject(key, stream, size, contentType, 'drive_unverified');
        return;
      }
      try {
        await this.googleDrive.putObjectStream(key, stream, size, contentType);
        return;
      } catch (error) {
        if (isGoogleDriveAuthError(error) || isGoogleDriveUnavailableError(error)) {
          const reason = isGoogleDriveAuthError(error) ? 'invalid_grant' : 'drive_unavailable';
          if (!stream.readableEnded && !stream.destroyed && stream.readableDidRead !== true) {
            await this.putMinioFallbackObject(key, stream, size, contentType, reason);
            return;
          }
          throw new ServiceUnavailableException(
            'Google Drive bị gián đoạn khi đang tải tệp lên. Vui lòng thử tải lại.',
          );
        }
        throw error;
      }
    }
    await this.client.putObject(this.bucket, key, stream, size, { 'Content-Type': contentType });
  }

  private async putMinioFallbackObject(
    key: string,
    stream: Readable,
    size: number | undefined,
    contentType: string,
    reason: string,
  ) {
    this.logger.warn(
      `Google Drive unavailable (${reason}); storing "${key}" in MinIO backup awaiting Drive sync.`,
    );
    await this.client.putObject(this.bucket, key, stream, size, {
      'Content-Type': contentType,
      'x-amz-meta-nexus-fallback-source': 'google-drive-fallback',
      'x-amz-meta-nexus-fallback-reason': reason,
      'x-amz-meta-nexus-fallback-at': new Date().toISOString(),
    });
  }

  private prefersMinio(key: string) {
    return (
      key.startsWith('avatars/') ||
      key.startsWith('company/brand/') ||
      /^employees\/[^/]+\/face\//.test(key)
    );
  }

  /** Fast check whether a stored object is currently readable in MinIO (or Drive fallback). */
  async objectExists(key: string | null | undefined): Promise<boolean> {
    if (!key) return false;
    if (/^(https?:|data:|signed:)/i.test(key)) return true;
    try {
      await this.client.statObject(this.bucket, key);
      return true;
    } catch (minioError) {
      if (!this.isMinioObjectNotFound(minioError)) {
        return false;
      }
    }
    try {
      if (await this.googleDrive.isConfigured()) {
        const remote = await this.googleDrive.getObject(key);
        if (remote) {
          remote.stream.destroy();
          return true;
        }
      }
    } catch {
      return false;
    }
    return false;
  }

  /** Read raw object bytes if available, returning `null` when missing or unreachable. */
  async tryGetObjectBuffer(key: string | null | undefined): Promise<Buffer | null> {
    if (!key || /^(https?:|data:|signed:)/i.test(key)) return null;
    try {
      const obj = await this.getObjectForDownload(key);
      const chunks: Buffer[] = [];
      for await (const chunk of obj.stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    } catch {
      return null;
    }
  }

  /** Server-side upload of an in-memory buffer (e.g. a base64 audit photo). */
  async putObject(
    folder: string,
    fileName: string,
    body: Buffer,
    contentType = 'application/octet-stream',
  ) {
    const key = this.buildKey(folder, fileName);
    if (!this.prefersMinio(key) && (await this.getSelectedProviderSafely()) === 'GOOGLE_DRIVE') {
      if (!(await this.googleDrive.isConfigured())) {
        await this.putMinioFallbackObject(
          key,
          Readable.from(body),
          body.length,
          contentType,
          'drive_unverified',
        );
        return key;
      }
      try {
        await this.googleDrive.putObjectStream(key, Readable.from(body), body.length, contentType);
        return key;
      } catch (error) {
        if (isGoogleDriveAuthError(error) || isGoogleDriveUnavailableError(error)) {
          const reason = isGoogleDriveAuthError(error) ? 'invalid_grant' : 'drive_unavailable';
          await this.putMinioFallbackObject(
            key,
            Readable.from(body),
            body.length,
            contentType,
            reason,
          );
          return key;
        }
        throw error;
      }
    }
    await this.client.putObject(this.bucket, key, Readable.from(body), body.length, {
      'Content-Type': contentType,
    });
    return key;
  }

  /** Decode a (possibly data-URI) base64 image and store it; returns the object key. */
  async putBase64Image(folder: string, dataUrl: string) {
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    const buffer = Buffer.from(base64, 'base64');
    return this.putObject(folder, `${Date.now()}.jpg`, buffer, 'image/jpeg');
  }

  async remove(key: string) {
    await this.removeInternal(key, false);
  }

  /** Strict deletion used by the cleanup worker so provider failures can retry. */
  async removeStrict(key: string) {
    await this.removeInternal(key, true);
  }

  private async removeInternal(key: string, strict: boolean) {
    const errors: Error[] = [];
    if (await this.googleDrive.isConfigured()) {
      try {
        await this.googleDrive.deleteObject(key);
      } catch (err) {
        errors.push(err as Error);
        this.logger.warn(
          `Failed to delete Google Drive object "${key}": ${(err as Error).message}`,
        );
      }
    }
    try {
      await this.client.removeObject(this.bucket, key);
    } catch (err) {
      errors.push(err as Error);
      this.logger.warn(`Failed to delete object "${key}": ${(err as Error).message}`);
    }
    if (strict && errors.length) {
      throw new Error(errors.map((error) => error.message).join('; '));
    }
  }

  private async getSelectedProviderSafely(): Promise<'MINIO' | 'GOOGLE_DRIVE'> {
    if (typeof this.googleDrive.getSelectedProvider === 'function') {
      return this.googleDrive.getSelectedProvider();
    }
    try {
      return (await this.googleDrive.isSelected()) ? 'GOOGLE_DRIVE' : 'MINIO';
    } catch (error) {
      if (isGoogleDriveAuthError(error)) return 'GOOGLE_DRIVE';
      throw error;
    }
  }

  async getMinioStorageUsage(options: { excludeMinioPreferred?: boolean } = {}) {
    const usage = {
      available: true,
      totalBytes: 0,
      totalFiles: 0,
      photos: { bytes: 0, files: 0 },
      documents: { bytes: 0, files: 0 },
      other: { bytes: 0, files: 0 },
    };
    try {
      await new Promise<void>((resolve, reject) => {
        const listing = this.client.listObjectsV2(this.bucket, '', true);
        listing.on('data', (object) => {
          if (!object.name) return;
          if (options.excludeMinioPreferred && this.prefersMinio(object.name)) return;
          const bytes = Number(object.size ?? 0);
          const category = storageCategory(object.name) ?? 'other';
          usage.totalBytes += bytes;
          usage.totalFiles += 1;
          usage[category].bytes += bytes;
          usage[category].files += 1;
        });
        listing.once('error', reject);
        listing.once('end', resolve);
      });
    } catch (error) {
      this.logger.warn(`Could not read MinIO usage: ${(error as Error).message}`);
      usage.available = false;
    }
    return usage;
  }

  async getPendingGoogleDriveSyncUsage() {
    return this.getMinioStorageUsage({ excludeMinioPreferred: true });
  }

  async listManagedObjects() {
    const objects = new Map<string, ManagedStorageObject>();
    let available = true;
    try {
      await new Promise<void>((resolve, reject) => {
        const listing = this.client.listObjectsV2(this.bucket, '', true);
        listing.on('data', (object) => {
          if (!object.name) return;
          const category = storageCategory(object.name);
          if (!category) return;
          objects.set(object.name, {
            key: object.name,
            category,
            sizeBytes: Number(object.size ?? 0),
          });
        });
        listing.once('error', reject);
        listing.once('end', resolve);
      });
    } catch (error) {
      available = false;
      this.logger.warn(`Could not list MinIO objects for cleanup: ${(error as Error).message}`);
    }

    if (await this.googleDrive.isConfigured()) {
      try {
        const driveObjects = await this.googleDrive.listManagedObjects();
        for (const { file } of driveObjects) {
          const key = file.appProperties?.nexusObjectKey;
          if (!key) continue;
          const category = storageCategory(key);
          if (!category) continue;
          objects.set(key, { key, category, sizeBytes: Number(file.size ?? 0) });
        }
      } catch (error) {
        available = false;
        this.logger.warn(
          `Could not list Google Drive objects for cleanup: ${(error as Error).message}`,
        );
      }
    }

    return { available, objects: [...objects.values()] };
  }

  async migrateMinioToGoogleDrive(
    options: {
      dryRun?: boolean;
      deleteMinio?: boolean;
      category?: StorageObjectCategory;
      skipMinioPreferred?: boolean;
    } = {},
  ) {
    const dryRun = options.dryRun ?? true;
    if (!(await this.googleDrive.isConfigured())) {
      throw new ServiceUnavailableException(
        'Hãy kết nối và xác minh Google Drive trước khi chuyển tệp từ MinIO.',
      );
    }

    const report = {
      dryRun,
      scanned: 0,
      bytesScanned: 0,
      migrated: 0,
      alreadyPresent: 0,
      deletedFromMinio: 0,
      failures: [] as Array<{ key: string; message: string }>,
    };
    let inFlight: Promise<void> = Promise.resolve();
    await new Promise<void>((resolve, reject) => {
      const listing = this.client.listObjectsV2(this.bucket, '', true);
      listing.on('data', (object) => {
        if (!object.name) return;
        if (options.skipMinioPreferred && this.prefersMinio(object.name)) return;
        if (options.category && storageCategory(object.name) !== options.category) return;
        report.scanned += 1;
        report.bytesScanned += Number(object.size ?? 0);
        if (dryRun) return;

        // Process a single object at a time so a large bucket does not build a
        // second in-memory list of every object while it is being migrated.
        listing.pause();
        const key = object.name;
        inFlight = inFlight.then(() =>
          this.migrateObjectToGoogleDrive(key, options.deleteMinio ?? false)
            .then((result) => {
              if (result === 'migrated') report.migrated += 1;
              else report.alreadyPresent += 1;
              if (options.deleteMinio) report.deletedFromMinio += 1;
            })
            .catch((error: unknown) => {
              report.failures.push({ key, message: (error as Error).message });
            })
            .finally(() => listing.resume()),
        );
      });
      listing.once('error', reject);
      listing.once('end', () => {
        void inFlight.then(() => resolve(), reject);
      });
    });
    return report;
  }

  async migrateGoogleDriveToMinio(
    options: { dryRun?: boolean; category?: StorageObjectCategory } = {},
  ) {
    const dryRun = options.dryRun ?? true;
    if (!(await this.googleDrive.isConfigured())) {
      throw new ServiceUnavailableException(
        'Hãy kết nối và xác minh Google Drive trước khi sao chép tệp về MinIO.',
      );
    }

    const objects = await this.googleDrive.listManagedObjects();
    const report = {
      dryRun,
      scanned: 0,
      bytesScanned: 0,
      migrated: 0,
      alreadyPresent: 0,
      failures: [] as Array<{ key: string; message: string }>,
    };

    for (const { file } of objects) {
      const key = file.appProperties?.nexusObjectKey;
      if (!key) continue;
      if (options.category && storageCategory(key) !== options.category) continue;
      report.scanned += 1;
      report.bytesScanned += Number(file.size ?? 0);
      if (dryRun) continue;
      try {
        const result = await this.migrateGoogleDriveObjectToMinio(key, {
          allowAllNamespaces: true,
        });
        if (result === 'migrated') report.migrated += 1;
        else report.alreadyPresent += 1;
      } catch (error) {
        report.failures.push({ key, message: (error as Error).message });
      }
    }
    return report;
  }

  async migrateGoogleDriveObjectToMinio(
    key: string,
    options: { allowAllNamespaces?: boolean } = {},
  ): Promise<'migrated' | 'already-present'> {
    if (!options.allowAllNamespaces && !this.prefersMinio(key)) {
      throw new Error(`Key is outside the MinIO image namespaces: ${key}`);
    }
    if (!(await this.googleDrive.isConfigured())) {
      throw new Error('Google Drive must be connected before migrating existing images');
    }

    const source = await this.googleDrive.getObject(key);
    if (!source) throw new Error(`Google Drive object was not found: ${key}`);
    const sourceHash = await this.hashReadableStream(source.stream);

    let existingMinio: Awaited<ReturnType<StorageService['getMinioObject']>> | null = null;
    try {
      existingMinio = await this.getMinioObject(key);
    } catch (error) {
      if (!this.isMinioObjectNotFound(error)) throw error;
    }
    if (existingMinio) {
      const existingHash = await this.hashReadableStream(existingMinio.stream);
      if (existingMinio.size !== source.size || existingHash !== sourceHash) {
        throw new Error(`MinIO already contains different content for key: ${key}`);
      }
      return 'already-present';
    }

    const copy = await this.googleDrive.getObject(key);
    if (!copy) throw new Error(`Google Drive object disappeared before copy: ${key}`);
    const uploadHash = createHash('sha256');
    const hashingStream = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        uploadHash.update(chunk);
        callback(null, chunk);
      },
    });
    const streamPipeline = pipeline(copy.stream, hashingStream);
    try {
      await Promise.all([
        this.client.putObject(this.bucket, key, hashingStream, copy.size, {
          'Content-Type': copy.contentType,
        }),
        streamPipeline,
      ]);
    } catch (error) {
      copy.stream.destroy();
      hashingStream.destroy();
      await streamPipeline.catch(() => undefined);
      throw error;
    }
    if (uploadHash.digest('hex') !== sourceHash) {
      throw new Error(`MinIO copy verification failed; Google Drive copy was kept: ${key}`);
    }

    const verified = await this.getMinioObject(key);
    const verifiedHash = await this.hashReadableStream(verified.stream);
    if (verified.size !== copy.size || verifiedHash !== sourceHash) {
      throw new Error(`MinIO verification failed; Google Drive copy was kept: ${key}`);
    }
    return 'migrated';
  }

  private async migrateObjectToGoogleDrive(
    key: string,
    deleteMinio: boolean,
  ): Promise<'migrated' | 'already-present'> {
    const metadata = await this.client.statObject(this.bucket, key);
    const contentType = String(metadata.metaData['content-type'] ?? 'application/octet-stream');
    const sourceHash = await this.hashReadableStream(await this.client.getObject(this.bucket, key));
    let remote = await this.googleDrive.getObject(key);
    let alreadyPresent = false;

    if (remote) {
      const remoteHash = await this.hashReadableStream(remote.stream);
      alreadyPresent = remote.size === metadata.size && remoteHash === sourceHash;
    }

    if (!alreadyPresent) {
      const source = await this.client.getObject(this.bucket, key);
      const uploadHash = createHash('sha256');
      const hashingStream = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          uploadHash.update(chunk);
          callback(null, chunk);
        },
      });
      const streamPipeline = pipeline(source, hashingStream);
      try {
        await Promise.all([
          this.googleDrive.putObjectStream(key, hashingStream, metadata.size, contentType),
          streamPipeline,
        ]);
      } catch (error) {
        source.destroy();
        hashingStream.destroy();
        await streamPipeline.catch(() => undefined);
        throw error;
      }
      if (uploadHash.digest('hex') !== sourceHash) {
        throw new Error('Source changed while it was being copied');
      }

      remote = await this.googleDrive.getObject(key);
      if (!remote) throw new Error('Drive file could not be found after upload');
      const verifiedHash = await this.hashReadableStream(remote.stream);
      if (remote.size !== metadata.size || verifiedHash !== sourceHash) {
        throw new Error('Google Drive verification failed; MinIO copy was kept');
      }
    }

    if (deleteMinio) await this.client.removeObject(this.bucket, key);
    return alreadyPresent ? 'already-present' : 'migrated';
  }

  private async hashReadableStream(stream: Readable) {
    const hash = createHash('sha256');
    for await (const chunk of stream) hash.update(chunk as Buffer);
    return hash.digest('hex');
  }

  private isMinioObjectNotFound(error: unknown) {
    const code = (error as { code?: string } | null)?.code;
    return code === 'NotFound' || code === 'NoSuchKey' || code === 'NoSuchObject';
  }

  private signedProxyUrl(
    path: 'upload' | 'download',
    method: 'GET' | 'PUT',
    key: string,
    expirySeconds: number,
  ) {
    const expiresAt = Math.floor(Date.now() / 1000) + expirySeconds;
    const configuredOrigin =
      process.env.PUBLIC_API_URL?.trim() || process.env.API_URL?.trim() || '';
    const fallbackPort = process.env.API_PORT?.trim() || '4100';
    const rawOrigin =
      process.env.NODE_ENV === 'production'
        ? configuredOrigin
        : configuredOrigin || `http://localhost:${fallbackPort}`;
    let baseUrl = rawOrigin.replace(/\/+$/, '');
    if (!baseUrl) throw new InternalServerErrorException('API_URL is required for storage links');

    if (process.env.NODE_ENV !== 'production') {
      const requestOrigin = getStorageRequestOrigin();
      if (requestOrigin) {
        try {
          const parsedBase = new URL(baseUrl);
          if (isLoopbackHostname(parsedBase.hostname) || parsedBase.hostname === 'api') {
            baseUrl = requestOrigin;
          }
        } catch {
          // Keep baseUrl as configured when parsing fails.
        }
      }
    }

    const url = new URL(`/api/v1/storage/${path}`, baseUrl);
    url.searchParams.set('key', key);
    url.searchParams.set('expires', String(expiresAt));
    url.searchParams.set('signature', this.sign(method, key, expiresAt));
    return url.toString();
  }

  private sign(method: 'GET' | 'PUT', key: string, expiresAt: number) {
    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret)
      throw new InternalServerErrorException('JWT_ACCESS_SECRET is required for storage links');
    return createHmac('sha256', secret)
      .update(`${method}\n${this.bucket}\n${key}\n${expiresAt}`)
      .digest('hex');
  }
}
