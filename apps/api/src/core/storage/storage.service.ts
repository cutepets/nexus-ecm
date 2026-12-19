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
import { PassThrough, Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Client as MinioClient } from 'minio';
import {
  getGoogleDriveConfigCacheVersion,
  GoogleDriveStorageProvider,
  invalidateGoogleDriveConfigCache,
  isGoogleDriveAuthError,
  isGoogleDriveUnavailableError,
} from './google-drive-storage.provider';
import { PrismaService } from '../prisma/prisma.service';
import { isBrandImageKey, optimizeBrandImage } from './brand-image-optimizer.util';
import { getStorageRequestOrigin, isLoopbackHostname } from './storage-request-context';

export type StorageObjectCategory = 'photos' | 'documents';
export interface ManagedStorageObject {
  key: string;
  category: StorageObjectCategory;
  sizeBytes: number;
}

export const DRIVE_READ_THROUGH_CACHE_PREFIX = '__drive-cache/';
const MAX_MINIO_READ_THROUGH_BYTES = 25 * 1024 * 1024;
export const MAX_BRAND_RAM_CACHE_ITEM_BYTES = 256 * 1024;
export const MAX_BRAND_RAM_CACHE_ENTRIES = 64;
export const MAX_BRAND_RAM_CACHE_TOTAL_BYTES = 10 * 1024 * 1024;
const SIGNED_DOWNLOAD_BUCKET_SECONDS = 21_600;
const SELECTED_PROVIDER_CACHE_TTL_MS = 60_000;

interface InFlightDriveFetch {
  metaPromise: Promise<{ size: number; contentType: string } | null>;
  subscribe: () => Promise<{ stream: Readable; size: number; contentType: string } | null>;
}

interface BrandRamCacheEntry {
  buffer: Buffer;
  size: number;
  contentType: string;
  etag?: string;
  lastModified?: Date;
}

function storageCategory(key: string): StorageObjectCategory | null {
  if (key.startsWith(DRIVE_READ_THROUGH_CACHE_PREFIX)) return null;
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
  private selectedProviderCache: {
    provider: 'MINIO' | 'GOOGLE_DRIVE';
    expiresAt: number;
    version: number;
  } | null = null;
  private readonly inFlightDriveReads = new Map<string, InFlightDriveFetch>();
  private readonly inFlightMinioPromotes = new Map<string, InFlightDriveFetch>();
  private readonly inFlightPromoteWrites = new Set<string>();
  private readonly brandRamCache = new Map<string, BrandRamCacheEntry>();
  private brandRamCacheBytes = 0;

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

  /** Clears cached `company_settings` storage provider and Google Drive OAuth/fileId caches. */
  invalidateStorageSettingsCache(): void {
    this.selectedProviderCache = null;
    invalidateGoogleDriveConfigCache();
    if (typeof this.googleDrive.invalidateConfigCache === 'function') {
      this.googleDrive.invalidateConfigCache();
    }
  }

  private driveCacheKey(key: string): string {
    return `${DRIVE_READ_THROUGH_CACHE_PREFIX}${key}`;
  }

  private async evictDriveCache(key: string): Promise<void> {
    if (!key || key.startsWith(DRIVE_READ_THROUGH_CACHE_PREFIX)) return;
    try {
      await this.client.removeObject(this.bucket, this.driveCacheKey(key));
    } catch (error) {
      if (!this.isMinioObjectNotFound(error)) {
        this.logger.warn(
          `Failed to evict MinIO read-through cache for "${key}": ${(error as Error).message}`,
        );
      }
    }
  }

  private async tryReadMinioDriveCache(key: string) {
    if (!key || key.startsWith(DRIVE_READ_THROUGH_CACHE_PREFIX)) return null;
    try {
      return await this.getMinioObject(this.driveCacheKey(key));
    } catch (error) {
      if (!this.isMinioObjectNotFound(error)) {
        this.logger.warn(
          `MinIO read-through cache unavailable for "${key}"; falling back to Google Drive: ${(error as Error).message}`,
        );
      }
      return null;
    }
  }

  private writeMinioDriveCacheAsync(
    key: string,
    cacheKey: string,
    buffer: Buffer,
    contentType: string,
  ): void {
    void this.client
      .putObject(this.bucket, cacheKey, Readable.from([buffer]), buffer.length, {
        'Content-Type': contentType,
        'x-amz-meta-nexus-drive-cache': 'true',
        'x-amz-meta-nexus-drive-cache-at': new Date().toISOString(),
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `Failed to populate MinIO read-through cache for "${key}": ${(error as Error).message}`,
        );
      });
  }

  /** Evicts a single key from the in-memory brand/avatar LRU cache. */
  evictBrandRamCache(key: string): void {
    const existing = this.brandRamCache.get(key);
    if (!existing) return;
    this.brandRamCache.delete(key);
    this.brandRamCacheBytes = Math.max(0, this.brandRamCacheBytes - existing.size);
  }

  /** Diagnostics snapshot for the in-memory brand/avatar LRU cache. */
  getBrandRamCacheStats(): { entries: number; bytes: number } {
    return {
      entries: this.brandRamCache.size,
      bytes: this.brandRamCacheBytes,
    };
  }

  private getBrandRamCache(key: string) {
    if (!isBrandImageKey(key)) return null;
    const entry = this.brandRamCache.get(key);
    if (!entry) return null;
    // Refresh LRU order (oldest first, newest last).
    this.brandRamCache.delete(key);
    this.brandRamCache.set(key, entry);
    return {
      stream: Readable.from([entry.buffer]),
      size: entry.size,
      contentType: entry.contentType,
      etag: entry.etag,
      lastModified: entry.lastModified,
    };
  }

  private setBrandRamCache(key: string, entry: BrandRamCacheEntry): void {
    if (!isBrandImageKey(key)) return;
    if (entry.buffer.length > MAX_BRAND_RAM_CACHE_ITEM_BYTES) {
      this.evictBrandRamCache(key);
      return;
    }

    this.evictBrandRamCache(key);

    while (
      this.brandRamCache.size >= MAX_BRAND_RAM_CACHE_ENTRIES ||
      (this.brandRamCache.size > 0 &&
        this.brandRamCacheBytes + entry.buffer.length > MAX_BRAND_RAM_CACHE_TOTAL_BYTES)
    ) {
      const oldestKey = this.brandRamCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.evictBrandRamCache(oldestKey);
    }

    if (this.brandRamCacheBytes + entry.buffer.length > MAX_BRAND_RAM_CACHE_TOTAL_BYTES) {
      return;
    }

    this.brandRamCache.set(key, {
      buffer: entry.buffer,
      size: entry.buffer.length,
      contentType: entry.contentType,
      etag: entry.etag,
      lastModified: entry.lastModified,
    });
    this.brandRamCacheBytes += entry.buffer.length;
  }

  private wrapStreamForBrandRamCache(
    key: string,
    object: {
      stream: Readable;
      size: number;
      contentType: string;
      etag?: string;
      lastModified?: Date;
    },
  ) {
    if (!isBrandImageKey(key) || object.size > MAX_BRAND_RAM_CACHE_ITEM_BYTES) {
      return object;
    }

    const pass = new PassThrough({ highWaterMark: MAX_BRAND_RAM_CACHE_ITEM_BYTES });
    const source = object.stream;
    let chunks: Buffer[] | null = [];
    let totalBytes = 0;

    source.on('data', (chunk: Buffer | Uint8Array | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (chunks !== null) {
        if (totalBytes <= MAX_BRAND_RAM_CACHE_ITEM_BYTES) {
          chunks.push(buf);
        } else {
          chunks = null;
        }
      }
      if (!pass.destroyed && !pass.writableEnded) {
        pass.write(buf);
      }
    });

    source.once('end', () => {
      if (chunks !== null && totalBytes <= MAX_BRAND_RAM_CACHE_ITEM_BYTES) {
        const buffer = Buffer.concat(chunks, totalBytes);
        this.setBrandRamCache(key, {
          buffer,
          size: buffer.length,
          contentType: object.contentType,
          etag: object.etag,
          lastModified: object.lastModified,
        });
      }
      chunks = null;
      if (!pass.destroyed && !pass.writableEnded) {
        pass.end();
      }
    });

    source.once('error', (err: Error) => {
      chunks = null;
      if (!pass.destroyed) {
        pass.destroy(err);
      }
    });

    return {
      stream: pass,
      size: object.size,
      contentType: object.contentType,
      etag: object.etag,
      lastModified: object.lastModified,
    };
  }

  private promoteBufferToMinioAsync(key: string, buffer: Buffer, contentType: string): void {
    if (buffer.length > MAX_MINIO_READ_THROUGH_BYTES) return;
    if (this.inFlightPromoteWrites.has(key)) return;
    this.inFlightPromoteWrites.add(key);

    void (async () => {
      try {
        const prepared = isBrandImageKey(key)
          ? await optimizeBrandImage(key, buffer, contentType)
          : { buffer, contentType, optimized: false };

        await this.client.putObject(
          this.bucket,
          key,
          Readable.from([prepared.buffer]),
          prepared.buffer.length,
          {
            'Content-Type': prepared.contentType,
            'x-amz-meta-nexus-promoted-from': 'google-drive',
            'x-amz-meta-nexus-promoted-at': new Date().toISOString(),
            ...(prepared.optimized ? { 'x-amz-meta-nexus-brand-optimized': 'true' } : {}),
          },
        );
        this.evictBrandRamCache(key);
      } catch (error: unknown) {
        this.logger.warn(
          `Failed to auto-promote "${key}" from Google Drive to MinIO: ${(error as Error).message}`,
        );
      } finally {
        this.inFlightPromoteWrites.delete(key);
      }
    })();
  }

  private fetchFromDriveWithReadThroughCache(key: string) {
    const cacheKey = this.driveCacheKey(key);
    return this.fetchFromDriveWithDedup(key, this.inFlightDriveReads, (payload, contentType) => {
      this.writeMinioDriveCacheAsync(key, cacheKey, payload, contentType);
    });
  }

  private fetchFromDriveAndPromoteToMinio(key: string) {
    return this.fetchFromDriveWithDedup(key, this.inFlightMinioPromotes, (payload, contentType) => {
      this.promoteBufferToMinioAsync(key, payload, contentType);
    });
  }

  private async fetchFromDriveWithDedup(
    key: string,
    inFlightMap: Map<string, InFlightDriveFetch>,
    onComplete: (payload: Buffer, contentType: string) => void,
  ) {
    const existing = inFlightMap.get(key);
    if (existing) {
      return existing.subscribe();
    }

    const subscribers = new Set<PassThrough>();
    let bufferedChunks: Buffer[] | null = [];
    let completedPayload: Buffer | null = null;
    let totalBytes = 0;
    let streamEnded = false;
    let streamError: Error | null = null;
    let oversizedStream: { stream: Readable; size: number; contentType: string } | null = null;
    let oversizedClaimed = false;

    const metaPromise = (async () => {
      const driveObject = await this.googleDrive.getObject(key);
      if (!driveObject) {
        inFlightMap.delete(key);
        return null;
      }

      if (driveObject.size > MAX_MINIO_READ_THROUGH_BYTES) {
        oversizedStream = driveObject;
        inFlightMap.delete(key);
        return { size: driveObject.size, contentType: driveObject.contentType };
      }

      const source = driveObject.stream;
      source.on('data', (chunk: Buffer | Uint8Array | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (bufferedChunks !== null) {
          if (totalBytes <= MAX_MINIO_READ_THROUGH_BYTES) {
            bufferedChunks.push(buf);
          } else {
            // Stop buffering if actual stream exceeds cap despite metadata.
            bufferedChunks = null;
            inFlightMap.delete(key);
          }
        }
        for (const sub of subscribers) {
          if (!sub.destroyed && !sub.writableEnded) {
            sub.write(buf);
          }
        }
      });

      source.once('end', () => {
        streamEnded = true;
        inFlightMap.delete(key);
        if (bufferedChunks !== null && totalBytes <= MAX_MINIO_READ_THROUGH_BYTES) {
          completedPayload = Buffer.concat(bufferedChunks, totalBytes);
          bufferedChunks = null;
          onComplete(completedPayload, driveObject.contentType);
        }
        for (const sub of subscribers) {
          if (!sub.destroyed && !sub.writableEnded) {
            sub.end();
          }
        }
        subscribers.clear();
      });

      source.once('error', (err: Error) => {
        streamError = err;
        bufferedChunks = null;
        completedPayload = null;
        inFlightMap.delete(key);
        for (const sub of subscribers) {
          if (!sub.destroyed) {
            sub.destroy(err);
          }
        }
        subscribers.clear();
      });

      return { size: driveObject.size, contentType: driveObject.contentType };
    })().catch((error: unknown) => {
      inFlightMap.delete(key);
      throw error;
    });

    const subscribe = async () => {
      const meta = await metaPromise;
      if (!meta) return null;
      if (oversizedStream) {
        if (!oversizedClaimed) {
          oversizedClaimed = true;
          return oversizedStream;
        }
        return this.googleDrive.getObject(key);
      }

      const pass = new PassThrough();
      if (streamError) {
        pass.destroy(streamError);
      } else if (streamEnded) {
        if (completedPayload !== null && completedPayload.length > 0) {
          pass.write(completedPayload);
        }
        pass.end();
      } else {
        if (bufferedChunks !== null) {
          for (const chunk of bufferedChunks) {
            pass.write(chunk);
          }
        }
        subscribers.add(pass);
        pass.once('close', () => {
          subscribers.delete(pass);
        });
        pass.once('error', () => {
          subscribers.delete(pass);
        });
      }

      return {
        stream: pass,
        size: meta.size,
        contentType: meta.contentType,
      };
    };

    inFlightMap.set(key, { metaPromise, subscribe });
    return subscribe();
  }

  async getObjectForDownload(key: string): Promise<{
    stream: Readable;
    size: number;
    contentType: string;
    etag?: string;
    lastModified?: Date;
  }> {
    const ramCached = this.getBrandRamCache(key);
    if (ramCached) {
      return ramCached;
    }

    const selectedProvider = await this.getSelectedProviderSafely();

    if (this.prefersMinio(key) || selectedProvider === 'MINIO') {
      try {
        const minioObject = await this.getMinioObject(key);
        return this.wrapStreamForBrandRamCache(key, minioObject);
      } catch (minioError) {
        if (!this.isMinioObjectNotFound(minioError)) {
          this.logger.warn(`MinIO read error for "${key}": ${(minioError as Error).message}`);
          throw new ServiceUnavailableException('Kho lưu trữ tạm thời không phản hồi.');
        }
        // Keep existing Drive-backed files readable during gradual cutover or
        // after switching primary storage back to MinIO. Auto-promote prefersMinio
        // keys back to MinIO non-blocking so subsequent reads stay local.
        if (await this.googleDrive.isConfigured()) {
          try {
            const driveObject = this.prefersMinio(key)
              ? await this.fetchFromDriveAndPromoteToMinio(key)
              : await this.googleDrive.getObject(key);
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

    // Read-through cache in local MinIO before hitting Google Drive API.
    const cachedMinioObject = await this.tryReadMinioDriveCache(key);
    if (cachedMinioObject) {
      return cachedMinioObject;
    }

    let driveFailure: unknown = null;
    const driveConfigured = await this.googleDrive.isConfigured();
    if (driveConfigured) {
      try {
        const driveObject = await this.fetchFromDriveWithReadThroughCache(key);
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
      etag: metadata.etag ? String(metadata.etag) : undefined,
      lastModified: metadata.lastModified,
      brandOptimized: metadata.metaData['x-amz-meta-nexus-brand-optimized'] === 'true',
    };
  }

  /** Reads a MinIO object directly into a Buffer; returns `null` when absent. */
  async readMinioObjectBuffer(key: string): Promise<{
    buffer: Buffer;
    contentType: string;
    size: number;
    brandOptimized: boolean;
  } | null> {
    try {
      const obj = await this.getMinioObject(key);
      const chunks: Buffer[] = [];
      for await (const chunk of obj.stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const buffer = Buffer.concat(chunks);
      return {
        buffer,
        contentType: obj.contentType,
        size: buffer.length,
        brandOptimized: obj.brandOptimized,
      };
    } catch (error) {
      if (this.isMinioObjectNotFound(error)) return null;
      throw error;
    }
  }

  /** Overwrites an existing MinIO object in-place and evicts local caches. */
  async overwriteMinioObject(
    key: string,
    buffer: Buffer,
    contentType: string,
    options: { brandOptimized?: boolean } = {},
  ): Promise<void> {
    await this.client.putObject(this.bucket, key, Readable.from([buffer]), buffer.length, {
      'Content-Type': contentType,
      ...(options.brandOptimized ? { 'x-amz-meta-nexus-brand-optimized': 'true' } : {}),
    });
    this.evictBrandRamCache(key);
    await this.evictDriveCache(key);
  }

  private readStreamUpToLimit(
    stream: Readable,
    maxBytes: number,
  ): Promise<{ exceeded: false; buffer: Buffer } | { exceeded: true; stream: Readable }> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let settled = false;

      const cleanup = () => {
        stream.off('data', onData);
        stream.off('end', onEnd);
        stream.off('error', onError);
      };

      const onData = (chunk: Buffer | Uint8Array | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        chunks.push(buf);
        totalBytes += buf.length;
        if (totalBytes > maxBytes) {
          settled = true;
          stream.pause();
          cleanup();
          const combined = new PassThrough();
          for (const existingChunk of chunks) {
            combined.write(existingChunk);
          }
          stream.on('error', (err) => {
            if (!combined.destroyed) combined.destroy(err);
          });
          stream.pipe(combined);
          stream.resume();
          resolve({ exceeded: true, stream: combined });
        }
      };

      const onEnd = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ exceeded: false, buffer: Buffer.concat(chunks, totalBytes) });
      };

      const onError = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      stream.on('data', onData);
      stream.once('end', onEnd);
      stream.once('error', onError);
    });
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
        await this.evictDriveCache(key);
        this.evictBrandRamCache(key);
        return;
      } catch (error) {
        if (isGoogleDriveAuthError(error) || isGoogleDriveUnavailableError(error)) {
          const reason = isGoogleDriveAuthError(error) ? 'invalid_grant' : 'drive_unavailable';
          if (!stream.readableEnded && !stream.destroyed && stream.readableDidRead !== true) {
            await this.putMinioFallbackObject(key, stream, size, contentType, reason);
            this.evictBrandRamCache(key);
            return;
          }
          throw new ServiceUnavailableException(
            'Google Drive bị gián đoạn khi đang tải tệp lên. Vui lòng thử tải lại.',
          );
        }
        throw error;
      }
    }

    if (isBrandImageKey(key)) {
      if (size !== undefined && size > MAX_MINIO_READ_THROUGH_BYTES) {
        await this.client.putObject(this.bucket, key, stream, size, {
          'Content-Type': contentType,
        });
        this.evictBrandRamCache(key);
        return;
      }

      const buffered = await this.readStreamUpToLimit(stream, MAX_MINIO_READ_THROUGH_BYTES);
      if (buffered.exceeded) {
        await this.client.putObject(this.bucket, key, buffered.stream, size, {
          'Content-Type': contentType,
        });
        this.evictBrandRamCache(key);
        return;
      }

      const prepared = await optimizeBrandImage(key, buffered.buffer, contentType);
      await this.client.putObject(
        this.bucket,
        key,
        Readable.from([prepared.buffer]),
        prepared.buffer.length,
        {
          'Content-Type': prepared.contentType,
          ...(prepared.optimized ? { 'x-amz-meta-nexus-brand-optimized': 'true' } : {}),
        },
      );
      this.evictBrandRamCache(key);
      return;
    }

    await this.client.putObject(this.bucket, key, stream, size, { 'Content-Type': contentType });
    this.evictBrandRamCache(key);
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
        await this.evictDriveCache(key);
        this.evictBrandRamCache(key);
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
          this.evictBrandRamCache(key);
          return key;
        }
        throw error;
      }
    }

    const prepared =
      isBrandImageKey(key) && body.length <= MAX_MINIO_READ_THROUGH_BYTES
        ? await optimizeBrandImage(key, body, contentType)
        : { buffer: body, contentType, optimized: false };

    await this.client.putObject(
      this.bucket,
      key,
      Readable.from([prepared.buffer]),
      prepared.buffer.length,
      {
        'Content-Type': prepared.contentType,
        ...(prepared.optimized ? { 'x-amz-meta-nexus-brand-optimized': 'true' } : {}),
      },
    );
    this.evictBrandRamCache(key);
    return key;
  }

  /** Decode a (possibly data-URI) base64 image and store it; returns the object key. */
  async putBase64Image(folder: string, dataUrl: string) {
    const match = /^data:([^;,]+);base64,/i.exec(dataUrl);
    const detectedContentType = match?.[1]?.trim().toLowerCase() || 'image/jpeg';
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    const buffer = Buffer.from(base64, 'base64');
    return this.putObject(folder, `${Date.now()}.jpg`, buffer, detectedContentType);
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
    await this.evictDriveCache(key);
    this.evictBrandRamCache(key);
    if (strict && errors.length) {
      throw new Error(errors.map((error) => error.message).join('; '));
    }
  }

  private async getSelectedProviderSafely(): Promise<'MINIO' | 'GOOGLE_DRIVE'> {
    const now = Date.now();
    const version = getGoogleDriveConfigCacheVersion();
    if (
      this.selectedProviderCache &&
      this.selectedProviderCache.version === version &&
      now < this.selectedProviderCache.expiresAt
    ) {
      return this.selectedProviderCache.provider;
    }

    let provider: 'MINIO' | 'GOOGLE_DRIVE';
    if (typeof this.googleDrive.getSelectedProvider === 'function') {
      provider = await this.googleDrive.getSelectedProvider();
    } else {
      try {
        provider = (await this.googleDrive.isSelected()) ? 'GOOGLE_DRIVE' : 'MINIO';
      } catch (error) {
        if (isGoogleDriveAuthError(error)) {
          provider = 'GOOGLE_DRIVE';
        } else {
          throw error;
        }
      }
    }

    this.selectedProviderCache = {
      provider,
      expiresAt: Date.now() + SELECTED_PROVIDER_CACHE_TTL_MS,
      version,
    };
    return provider;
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
          if (object.name.startsWith(DRIVE_READ_THROUGH_CACHE_PREFIX)) return;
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
        if (object.name.startsWith(DRIVE_READ_THROUGH_CACHE_PREFIX)) return;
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
      if (existingMinio.brandOptimized && isBrandImageKey(key)) {
        existingMinio.stream.destroy();
        this.evictBrandRamCache(key);
        return 'already-present';
      }
      const existingHash = await this.hashReadableStream(existingMinio.stream);
      if (existingMinio.size !== source.size || existingHash !== sourceHash) {
        throw new Error(`MinIO already contains different content for key: ${key}`);
      }
      this.evictBrandRamCache(key);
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
    this.evictBrandRamCache(key);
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
    const nowSeconds = Math.floor(Date.now() / 1000);
    // Bucket download URLs into stable 6h windows so repeated refetches return the
    // exact same signed URL and browser cache + ETag/304 work reliably.
    const expiresAt =
      method === 'GET' && expirySeconds > 0
        ? Math.floor(nowSeconds / SIGNED_DOWNLOAD_BUCKET_SECONDS) * SIGNED_DOWNLOAD_BUCKET_SECONDS +
          SIGNED_DOWNLOAD_BUCKET_SECONDS +
          expirySeconds
        : nowSeconds + expirySeconds;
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
