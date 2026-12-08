import { Client as MinioClient } from 'minio';
import { ConfigModule } from '@nestjs/config';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { CryptoService } from '../crypto/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { GoogleDriveStorageProvider } from './google-drive-storage.provider';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
  providers: [PrismaService, CryptoService, GoogleDriveStorageProvider],
})
class StorageInventoryModule {}

const MANAGED_PREFIXES = [
  'avatars/',
  'employees/',
  'attendance/',
  'tasks/',
  'documents/',
  'leave/',
  'candidate-photos/',
  'company/',
  'messages/',
  'chat/',
  'attachments/',
];
const DEFAULT_RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60_000;
const SAMPLE_LIMIT = 100;

function isStorageKey(value: string | null | undefined): value is string {
  return Boolean(value && !/^https?:\/\//i.test(value) && !value.startsWith('data:'));
}

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

async function main() {
  const app = await NestFactory.createApplicationContext(StorageInventoryModule, {
    logger: ['error', 'warn'],
  });
  const prisma = app.get(PrismaService);
  try {
    const referenced = new Set<string>();
    const add = (...keys: Array<string | null | undefined>) => {
      for (const key of keys) {
        if (!isStorageKey(key)) continue;
        referenced.add(key);
      }
    };
    const [
      users,
      employees,
      assets,
      employeeDocuments,
      faces,
      attendances,
      sessions,
      corrections,
      leaves,
      candidates,
      attachments,
      versions,
      settings,
      messageAttachments,
    ] = await Promise.all([
      prisma.user.findMany({
        select: { avatarUrl: true, avatarPortraitUrl: true, avatarCropUrl: true },
      }),
      prisma.employee.findMany({ select: { photoUrl: true } }),
      prisma.employeeAsset.findMany({ select: { imageUrl: true } }),
      prisma.employeeDocument.findMany({ select: { fileUrl: true } }),
      prisma.faceProfile.findMany({ select: { sampleImageUrl: true } }),
      prisma.attendance.findMany({
        select: { checkInPhotoUrl: true, checkOutPhotoUrl: true, approvalEvidencePhotoUrls: true },
      }),
      prisma.attendanceSession.findMany({
        select: { checkInPhotoUrl: true, checkOutPhotoUrl: true },
      }),
      prisma.attendanceCorrectionRequest.findMany({
        select: { evidencePhotoUrl: true, evidencePhotoUrls: true },
      }),
      prisma.leaveRequest.findMany({ select: { documentUrl: true, evidencePhotoUrls: true } }),
      prisma.candidate.findMany({ select: { photoKey: true } }),
      prisma.taskAttachment.findMany({ select: { fileUrl: true } }),
      prisma.documentVersion.findMany({ select: { fileUrl: true } }),
      prisma.companySetting.findMany({
        select: { logoKey: true, shareImageKey: true, auditRetentionDays: true },
      }),
      prisma.messageAttachment.findMany({ select: { fileUrl: true } }),
    ]);
    users.forEach((row) => add(row.avatarUrl, row.avatarPortraitUrl, row.avatarCropUrl));
    employees.forEach((row) => add(row.photoUrl));
    assets.forEach((row) => add(row.imageUrl));
    employeeDocuments.forEach((row) => add(row.fileUrl));
    faces.forEach((row) => add(row.sampleImageUrl));
    attendances.forEach((row) =>
      add(row.checkInPhotoUrl, row.checkOutPhotoUrl, ...row.approvalEvidencePhotoUrls),
    );
    sessions.forEach((row) => add(row.checkInPhotoUrl, row.checkOutPhotoUrl));
    corrections.forEach((row) => add(row.evidencePhotoUrl, ...row.evidencePhotoUrls));
    leaves.forEach((row) => add(row.documentUrl, ...row.evidencePhotoUrls));
    candidates.forEach((row) => add(row.photoKey));
    attachments.forEach((row) => add(row.fileUrl));
    versions.forEach((row) => add(row.fileUrl));
    settings.forEach((row) => add(row.logoKey, row.shareImageKey));
    messageAttachments.forEach((row) => add(row.fileUrl));
    const configuredAuditRetentionDays = settings[0]?.auditRetentionDays;
    const attendanceRetentionDays = Number.isSafeInteger(configuredAuditRetentionDays)
      ? Math.max(7, configuredAuditRetentionDays)
      : DEFAULT_RETENTION_DAYS;

    if (process.argv.includes('--google-drive')) {
      const drive = app.get(GoogleDriveStorageProvider);
      const files = await drive.listManagedObjects();
      const report = {
        mode: 'dry-run' as const,
        provider: 'Google Drive' as const,
        scanned: files.length,
        bytesScanned: 0,
        referenced: 0,
        unreferenced: 0,
        unreferencedBytes: 0,
        eligibleAfterRetention: 0,
        eligibleBytes: 0,
        missingLogicalKey: 0,
        metadataMismatches: 0,
        duplicateKeys: 0,
        retentionDaysByNamespace: {} as Record<string, number>,
        byNamespace: {} as Record<
          string,
          {
            scanned: number;
            bytes: number;
            referenced: number;
            unreferenced: number;
            eligibleAfterRetention: number;
          }
        >,
        candidates: [] as Array<{
          fileId: string | null;
          key: string | null;
          folderPath: string;
          sizeBytes: number;
          createdTime: string | null;
          reason: string;
        }>,
      };
      const seenKeys = new Set<string>();
      const now = Date.now();
      for (const { file, folderPath } of files) {
        const sizeBytes = Number(file.size ?? 0);
        report.bytesScanned += sizeBytes;
        const properties = file.appProperties ?? {};
        let key: string | null = properties.nexusObjectKey ?? null;
        if (key && properties.nexusKeySha256 && sha256(key) !== properties.nexusKeySha256) {
          report.metadataMismatches += 1;
          key = null;
        }
        const namespace = key?.split('/')[0] ?? 'legacy-unmapped';
        const retentionDays =
          namespace === 'attendance' ? attendanceRetentionDays : DEFAULT_RETENTION_DAYS;
        report.retentionDaysByNamespace[namespace] = retentionDays;
        const group = (report.byNamespace[namespace] ??= {
          scanned: 0,
          bytes: 0,
          referenced: 0,
          unreferenced: 0,
          eligibleAfterRetention: 0,
        });
        group.scanned += 1;
        group.bytes += sizeBytes;
        if (!key) {
          report.missingLogicalKey += 1;
          if (report.candidates.length < SAMPLE_LIMIT)
            report.candidates.push({
              fileId: file.id ?? null,
              key: null,
              folderPath,
              sizeBytes,
              createdTime: file.createdTime ?? null,
              reason: 'missing logical key; manual review only',
            });
          continue;
        }
        if (seenKeys.has(key)) report.duplicateKeys += 1;
        seenKeys.add(key);
        if (referenced.has(key)) {
          report.referenced += 1;
          group.referenced += 1;
          continue;
        }
        report.unreferenced += 1;
        report.unreferencedBytes += sizeBytes;
        group.unreferenced += 1;
        const createdAt = file.createdTime ? Date.parse(file.createdTime) : Number.NaN;
        if (Number.isFinite(createdAt) && now - createdAt >= retentionDays * DAY_MS) {
          report.eligibleAfterRetention += 1;
          report.eligibleBytes += sizeBytes;
          group.eligibleAfterRetention += 1;
          if (report.candidates.length < SAMPLE_LIMIT)
            report.candidates.push({
              fileId: file.id ?? null,
              key,
              folderPath,
              sizeBytes,
              createdTime: file.createdTime ?? null,
              reason: 'unreferenced beyond retention; review only',
            });
        }
      }
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      return;
    }

    const client = new MinioClient({
      endPoint: process.env.MINIO_ENDPOINT ?? 'localhost',
      port: Number(process.env.MINIO_PORT ?? 9000),
      useSSL: process.env.MINIO_USE_SSL === 'true',
      accessKey: process.env.MINIO_ROOT_USER ?? 'minioadmin',
      secretKey: process.env.MINIO_ROOT_PASSWORD ?? 'minioadmin',
    });
    const report = {
      mode: 'dry-run' as const,
      provider: 'MinIO' as const,
      scanned: 0,
      bytesScanned: 0,
      referenced: 0,
      unreferenced: 0,
      unreferencedBytes: 0,
      eligibleAfterRetention: 0,
      eligibleBytes: 0,
      unmanagedSkipped: 0,
      retentionDaysByNamespace: {} as Record<string, number>,
      byNamespace: {} as Record<
        string,
        {
          scanned: number;
          bytes: number;
          referenced: number;
          unreferenced: number;
          unreferencedBytes: number;
          eligibleAfterRetention: number;
          eligibleBytes: number;
        }
      >,
      candidates: [] as Array<{ key: string; sizeBytes: number; lastModified: string | null }>,
    };
    const now = Date.now();
    await new Promise<void>((resolve, reject) => {
      const listing = client.listObjectsV2(process.env.MINIO_BUCKET ?? 'nexus-files', '', true);
      listing.on('data', (object) => {
        if (!object.name) return;
        report.scanned += 1;
        const sizeBytes = Number(object.size ?? 0);
        report.bytesScanned += sizeBytes;
        if (!MANAGED_PREFIXES.some((prefix) => object.name!.startsWith(prefix))) {
          report.unmanagedSkipped += 1;
          return;
        }
        const namespace = object.name.split('/')[0];
        const retentionDays =
          namespace === 'attendance' ? attendanceRetentionDays : DEFAULT_RETENTION_DAYS;
        report.retentionDaysByNamespace[namespace] = retentionDays;
        const group = (report.byNamespace[namespace] ??= {
          scanned: 0,
          bytes: 0,
          referenced: 0,
          unreferenced: 0,
          unreferencedBytes: 0,
          eligibleAfterRetention: 0,
          eligibleBytes: 0,
        });
        group.scanned += 1;
        group.bytes += sizeBytes;
        if (referenced.has(object.name)) {
          report.referenced += 1;
          group.referenced += 1;
          return;
        }
        report.unreferenced += 1;
        report.unreferencedBytes += sizeBytes;
        group.unreferenced += 1;
        group.unreferencedBytes += sizeBytes;
        const lastModified = object.lastModified instanceof Date ? object.lastModified : null;
        if (lastModified && now - lastModified.getTime() >= retentionDays * DAY_MS) {
          report.eligibleAfterRetention += 1;
          report.eligibleBytes += sizeBytes;
          group.eligibleAfterRetention += 1;
          group.eligibleBytes += sizeBytes;
          if (report.candidates.length < SAMPLE_LIMIT) {
            report.candidates.push({
              key: object.name,
              sizeBytes,
              lastModified: lastModified.toISOString(),
            });
          }
        }
      });
      listing.once('error', reject);
      listing.once('end', resolve);
    });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exitCode = 1;
});
