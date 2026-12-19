import { NestFactory } from '@nestjs/core';
import sharp from 'sharp';
import { AppModule } from '../../app.module';
import { PrismaService } from '../prisma/prisma.service';
import {
  extractStorageKey,
  isBrandImageKey,
  optimizeBrandImage,
} from './brand-image-optimizer.util';
import { GoogleDriveStorageProvider } from './google-drive-storage.provider';
import { StorageService } from './storage.service';

const ALREADY_OPTIMIZED_MAX_BYTES = 60 * 1024;
const MAX_CLI_IMAGE_BYTES = 25 * 1024 * 1024;

type OptimizeItemStatus =
  | 'optimized'
  | 'would-optimize'
  | 'metadata-fixed'
  | 'would-fix-metadata'
  | 'skipped-already-optimized'
  | 'skipped'
  | 'missing'
  | 'failed';

interface OptimizeItemReport {
  key: string;
  source: 'minio' | 'google-drive' | 'none';
  migratedFromDrive: boolean;
  status: OptimizeItemStatus;
  reason?: string;
  beforeBytes: number;
  afterBytes: number;
  savedBytes: number;
  beforeContentType: string | null;
  afterContentType: string | null;
}

async function readStreamToBuffer(
  stream: AsyncIterable<Buffer | Uint8Array | string>,
  maxBytes: number,
): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) return null;
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total);
}

async function detectImageFormat(buffer: Buffer): Promise<string | null> {
  try {
    const meta = await sharp(buffer, { failOn: 'error' }).metadata();
    return meta.format ?? null;
  } catch {
    return null;
  }
}

async function main() {
  const dryRun = process.argv.includes('--dry-run') || !process.argv.includes('--execute');
  const execute = !dryRun;

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const prisma = app.get(PrismaService);
    const storage = app.get(StorageService);
    const googleDrive = app.get(GoogleDriveStorageProvider);

    const [users, employees, settings] = await Promise.all([
      prisma.user.findMany({
        select: { avatarUrl: true, avatarPortraitUrl: true, avatarCropUrl: true },
      }),
      prisma.employee.findMany({ select: { photoUrl: true } }),
      prisma.companySetting.findMany({ select: { logoKey: true, shareImageKey: true } }),
    ]);

    const keys = new Set<string>();
    const add = (raw: string | null | undefined) => {
      const key = extractStorageKey(raw);
      if (key && isBrandImageKey(key)) keys.add(key);
    };

    for (const user of users) {
      add(user.avatarUrl);
      add(user.avatarPortraitUrl);
      add(user.avatarCropUrl);
    }
    for (const employee of employees) {
      add(employee.photoUrl);
    }
    for (const setting of settings) {
      add(setting.logoKey);
      add(setting.shareImageKey);
    }

    const driveConfigured = await googleDrive.isConfigured();
    const sortedKeys = [...keys].sort();

    const items: OptimizeItemReport[] = [];
    const failures: Array<{ key: string; message: string }> = [];
    let migratedFromDriveCount = 0;
    let optimizedCount = 0;
    let metadataFixedCount = 0;
    let skippedAlreadyOptimizedCount = 0;
    let skippedOtherCount = 0;
    let missingCount = 0;
    let totalBeforeBytes = 0;
    let totalAfterBytes = 0;

    for (const key of sortedKeys) {
      try {
        let source: 'minio' | 'google-drive' | 'none' = 'minio';
        let migratedFromDrive = false;
        let obj = await storage.readMinioObjectBuffer(key);

        if (!obj) {
          if (driveConfigured) {
            if (execute) {
              const migrateResult = await storage.migrateGoogleDriveObjectToMinio(key);
              migratedFromDrive = migrateResult === 'migrated';
              if (migratedFromDrive) migratedFromDriveCount += 1;
              source = 'google-drive';
              obj = await storage.readMinioObjectBuffer(key);
            } else {
              const driveObj = await googleDrive.getObject(key);
              if (driveObj) {
                if (driveObj.size > MAX_CLI_IMAGE_BYTES) {
                  driveObj.stream.destroy();
                  skippedOtherCount += 1;
                  items.push({
                    key,
                    source: 'google-drive',
                    migratedFromDrive: false,
                    status: 'skipped',
                    reason: 'exceeds-25mb-limit',
                    beforeBytes: driveObj.size,
                    afterBytes: driveObj.size,
                    savedBytes: 0,
                    beforeContentType: driveObj.contentType,
                    afterContentType: driveObj.contentType,
                  });
                  totalBeforeBytes += driveObj.size;
                  totalAfterBytes += driveObj.size;
                  continue;
                }
                const buffer = await readStreamToBuffer(driveObj.stream, MAX_CLI_IMAGE_BYTES);
                if (!buffer) {
                  skippedOtherCount += 1;
                  items.push({
                    key,
                    source: 'google-drive',
                    migratedFromDrive: false,
                    status: 'skipped',
                    reason: 'exceeds-25mb-limit',
                    beforeBytes: driveObj.size,
                    afterBytes: driveObj.size,
                    savedBytes: 0,
                    beforeContentType: driveObj.contentType,
                    afterContentType: driveObj.contentType,
                  });
                  totalBeforeBytes += driveObj.size;
                  totalAfterBytes += driveObj.size;
                  continue;
                }
                source = 'google-drive';
                migratedFromDrive = true;
                migratedFromDriveCount += 1;
                obj = {
                  buffer,
                  contentType: driveObj.contentType,
                  size: buffer.length,
                  brandOptimized: false,
                };
              }
            }
          }
        }

        if (!obj) {
          missingCount += 1;
          items.push({
            key,
            source: 'none',
            migratedFromDrive: false,
            status: 'missing',
            beforeBytes: 0,
            afterBytes: 0,
            savedBytes: 0,
            beforeContentType: null,
            afterContentType: null,
          });
          continue;
        }

        const beforeBytes = obj.size;
        const normalizedCt = obj.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
        totalBeforeBytes += beforeBytes;

        if (beforeBytes > MAX_CLI_IMAGE_BYTES) {
          skippedOtherCount += 1;
          totalAfterBytes += beforeBytes;
          items.push({
            key,
            source,
            migratedFromDrive,
            status: 'skipped',
            reason: 'exceeds-25mb-limit',
            beforeBytes,
            afterBytes: beforeBytes,
            savedBytes: 0,
            beforeContentType: obj.contentType,
            afterContentType: obj.contentType,
          });
          continue;
        }

        const detectedFormat = await detectImageFormat(obj.buffer);
        if (detectedFormat === 'webp' && beforeBytes <= ALREADY_OPTIMIZED_MAX_BYTES) {
          if (normalizedCt === 'image/webp') {
            skippedAlreadyOptimizedCount += 1;
            totalAfterBytes += beforeBytes;
            items.push({
              key,
              source,
              migratedFromDrive,
              status: 'skipped-already-optimized',
              beforeBytes,
              afterBytes: beforeBytes,
              savedBytes: 0,
              beforeContentType: obj.contentType,
              afterContentType: obj.contentType,
            });
            continue;
          }

          if (execute) {
            await storage.overwriteMinioObject(key, obj.buffer, 'image/webp', {
              brandOptimized: true,
            });
          }
          metadataFixedCount += 1;
          totalAfterBytes += beforeBytes;
          items.push({
            key,
            source,
            migratedFromDrive,
            status: execute ? 'metadata-fixed' : 'would-fix-metadata',
            beforeBytes,
            afterBytes: beforeBytes,
            savedBytes: 0,
            beforeContentType: obj.contentType,
            afterContentType: 'image/webp',
          });
          continue;
        }

        const result = await optimizeBrandImage(key, obj.buffer, obj.contentType);
        if (!result.optimized) {
          skippedOtherCount += 1;
          totalAfterBytes += beforeBytes;
          items.push({
            key,
            source,
            migratedFromDrive,
            status: 'skipped',
            reason: result.reason,
            beforeBytes,
            afterBytes: beforeBytes,
            savedBytes: 0,
            beforeContentType: obj.contentType,
            afterContentType: obj.contentType,
          });
          continue;
        }

        if (execute) {
          await storage.overwriteMinioObject(key, result.buffer, result.contentType, {
            brandOptimized: true,
          });
        }
        optimizedCount += 1;
        totalAfterBytes += result.optimizedBytes;
        items.push({
          key,
          source,
          migratedFromDrive,
          status: execute ? 'optimized' : 'would-optimize',
          beforeBytes,
          afterBytes: result.optimizedBytes,
          savedBytes: beforeBytes - result.optimizedBytes,
          beforeContentType: obj.contentType,
          afterContentType: result.contentType,
        });
      } catch (error) {
        const message = (error as Error).message;
        failures.push({ key, message });
        items.push({
          key,
          source: 'none',
          migratedFromDrive: false,
          status: 'failed',
          reason: message,
          beforeBytes: 0,
          afterBytes: 0,
          savedBytes: 0,
          beforeContentType: null,
          afterContentType: null,
        });
      }
    }

    const totalSavedBytes = Math.max(0, totalBeforeBytes - totalAfterBytes);
    const savedPercent =
      totalBeforeBytes > 0 ? Number(((totalSavedBytes / totalBeforeBytes) * 100).toFixed(1)) : 0;

    const report = {
      mode: execute ? 'execute' : 'dry-run',
      referencedKeys: sortedKeys.length,
      summary: {
        scanned: sortedKeys.length,
        migratedFromDrive: migratedFromDriveCount,
        optimized: optimizedCount,
        metadataFixed: metadataFixedCount,
        skippedAlreadyOptimized: skippedAlreadyOptimizedCount,
        skippedOther: skippedOtherCount,
        missing: missingCount,
        failed: failures.length,
        totalBeforeBytes,
        totalAfterBytes,
        totalSavedBytes,
        savedPercent,
      },
      ...(execute && (optimizedCount > 0 || metadataFixedCount > 0)
        ? {
            note: 'CLI runs in a separate process; restart the running API container/process if needed to evict its in-memory LRU cache.',
          }
        : {}),
      items,
      failures,
    };

    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (failures.length > 0) process.exitCode = 1;
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exitCode = 1;
});
