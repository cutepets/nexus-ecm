import {
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleInit,
  InternalServerErrorException,
  Optional,
} from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createHash } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Client as MinioClient } from 'minio';
import { GoogleDriveStorageProvider } from './google-drive-storage.provider';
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
    /(^|\/)documents\//.test(normalized)
  ) return 'documents';
  if (
    normalized.startsWith('attendance/') ||
    normalized.startsWith('avatars/') ||
    normalized.startsWith('candidate-photos/') ||
    normalized.startsWith('company/brand/') ||
    normalized.startsWith('company/share/') ||
    normalized.startsWith('leave/') ||
    /(^|\/)(photo|assets|identity-front|identity-back|evidence|approval-evidence|correction)(\/|$)/.test(normalized)
  ) return 'photos';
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
        update: { expiresAt: new Date(Date.now() + 48 * 60 * 60_000), deletedAt: null, claimedAt: null, lockedAt: null, lastError: null },
        create: { key, expiresAt: new Date(Date.now() + 48 * 60 * 60_000) },
      });
    } catch (error) {
      this.logger.warn(`Could not track pending storage upload "${key}": ${(error as Error).message}`);
    }
  }

  /** Presigned GET URL for downloading/viewing a stored object. */
  async presignedDownload(key: string, expirySeconds = 300) {
    return this.signedProxyUrl('download', 'GET', key, expirySeconds);
  }

  async getObjectForDownload(key: string) {
    if (this.prefersMinio(key)) {
      try {
        return await this.getMinioObject(key);
      } catch (minioError) {
        // Keep existing Drive-backed avatars and logos readable during the
        // gradual cutover. New writes for these namespaces always go to MinIO.
        if (await this.googleDrive.isConfigured()) {
          const driveObject = await this.googleDrive.getObject(key);
          if (driveObject) return driveObject;
        }
        throw minioError;
      }
    }

    if (await this.googleDrive.isConfigured()) {
      const driveObject = await this.googleDrive.getObject(key);
      if (driveObject) return driveObject;
    }

    return this.getMinioObject(key);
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
    const received = /^[a-f\d]{64}$/i.test(signature) ? Buffer.from(signature, 'hex') : Buffer.alloc(0);
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
      throw new ForbiddenException('Storage URL is invalid or expired');
    }
  }

  async putObjectStream(key: string, stream: Readable, size: number | undefined, contentType: string) {
    if (!this.prefersMinio(key) && await this.usesGoogleDrive()) {
      await this.googleDrive.putObjectStream(key, stream, size, contentType);
      return;
    }
    await this.client.putObject(this.bucket, key, stream, size, { 'Content-Type': contentType });
  }

  private prefersMinio(key: string) {
    return key.startsWith('avatars/') || key.startsWith('company/brand/');
  }

  /** Server-side upload of an in-memory buffer (e.g. a base64 audit photo). */
  async putObject(folder: string, fileName: string, body: Buffer, contentType = 'application/octet-stream') {
    const key = this.buildKey(folder, fileName);
    await this.putObjectStream(key, Readable.from(body), body.length, contentType);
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
        this.logger.warn(`Failed to delete Google Drive object "${key}": ${(err as Error).message}`);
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

  private async usesGoogleDrive() {
    return this.googleDrive.isSelected();
  }

  async getMinioStorageUsage() {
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
          objects.set(object.name, { key: object.name, category, sizeBytes: Number(object.size ?? 0) });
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
        this.logger.warn(`Could not list Google Drive objects for cleanup: ${(error as Error).message}`);
      }
    }

    return { available, objects: [...objects.values()] };
  }

  async migrateMinioToGoogleDrive(options: {
    dryRun?: boolean;
    deleteMinio?: boolean;
    category?: StorageObjectCategory;
  } = {}) {
    const dryRun = options.dryRun ?? true;
    if (!(await this.googleDrive.isConfigured())) {
      throw new InternalServerErrorException('Configure Google Drive before migrating MinIO objects');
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
    await new Promise<void>((resolve, reject) => {
      const listing = this.client.listObjectsV2(this.bucket, '', true);
      listing.on('data', (object) => {
        if (!object.name || (options.category && storageCategory(object.name) !== options.category)) return;
        report.scanned += 1;
        report.bytesScanned += Number(object.size ?? 0);
        if (dryRun) return;

        // Process a single object at a time so a large bucket does not build a
        // second in-memory list of every object while it is being migrated.
        listing.pause();
        void this.migrateObjectToGoogleDrive(object.name, options.deleteMinio ?? false)
          .then((result) => {
            if (result === 'migrated') report.migrated += 1;
            else report.alreadyPresent += 1;
            if (options.deleteMinio) report.deletedFromMinio += 1;
          })
          .catch((error: unknown) => report.failures.push({ key: object.name!, message: (error as Error).message }))
          .finally(() => listing.resume());
      });
      listing.once('error', reject);
      listing.once('end', resolve);
    });
    return report;
  }

  async migrateGoogleDriveObjectToMinio(key: string): Promise<'migrated' | 'already-present'> {
    if (!this.prefersMinio(key)) {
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
        this.client.putObject(this.bucket, key, hashingStream, copy.size, { 'Content-Type': copy.contentType }),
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

  private async migrateObjectToGoogleDrive(key: string, deleteMinio: boolean): Promise<'migrated' | 'already-present'> {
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

  private signedProxyUrl(path: 'upload' | 'download', method: 'GET' | 'PUT', key: string, expirySeconds: number) {
    const expiresAt = Math.floor(Date.now() / 1000) + expirySeconds;
    const configuredOrigin = process.env.PUBLIC_API_URL?.trim() || process.env.API_URL?.trim() || '';
    const fallbackPort = process.env.API_PORT?.trim() || '4100';
    const rawOrigin = process.env.NODE_ENV === 'production'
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
    if (!secret) throw new InternalServerErrorException('JWT_ACCESS_SECRET is required for storage links');
    return createHmac('sha256', secret)
      .update(`${method}\n${this.bucket}\n${key}\n${expiresAt}`)
      .digest('hex');
  }
}
