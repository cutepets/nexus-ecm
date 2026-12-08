import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from './storage.service';

const DEFAULT_INTERVAL_MS = 30_000;
const MAX_ATTEMPTS = 12;
const PENDING_UPLOAD_MAX_ATTEMPTS = 12;

@Injectable()
export class StorageCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StorageCleanupService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async getOrphanInventory() {
    const { objects, available } = await this.storage.listManagedObjects();
    const referenced = await this.getReferencedKeys();
    const orphans = objects.filter((object) => !referenced.has(object.key));
    return {
      available,
      total: orphans.length,
      photos: orphans.filter((object) => object.category === 'photos').length,
      documents: orphans.filter((object) => object.category === 'documents').length,
    };
  }

  async cleanupOrphanObjects(requestedById: string) {
    const { objects, available } = await this.storage.listManagedObjects();
    if (!available)
      throw new ServiceUnavailableException(
        'Không thể quét đầy đủ các kho lưu trữ; chưa xóa tệp nào.',
      );
    const referenced = await this.getReferencedKeys();
    const orphans = objects.filter((object) => !referenced.has(object.key));
    const keys = [...new Set(orphans.map((object) => object.key))];
    for (let offset = 0; offset < keys.length; offset += 50) {
      const batch = keys.slice(offset, offset + 50);
      await Promise.all(
        batch.map((key) =>
          this.prisma.storageDeletionJob.upsert({
            where: { key },
            update: {
              reason: 'Admin orphan storage cleanup',
              requestedById,
              completedAt: null,
              availableAt: new Date(),
              lockedAt: null,
              lastError: null,
            },
            create: { key, reason: 'Admin orphan storage cleanup', requestedById },
          }),
        ),
      );
    }
    void this.processOnce(Math.min(Math.max(keys.length, 10), 100)).catch((error: unknown) => {
      this.logger.warn(
        `Admin storage cleanup could not start immediately: ${(error as Error).message}`,
      );
    });
    return {
      queued: keys.length,
      photos: orphans.filter((object) => object.category === 'photos').length,
      documents: orphans.filter((object) => object.category === 'documents').length,
    };
  }

  onModuleInit() {
    if (process.env.STORAGE_CLEANUP_ENABLED === 'false') return;
    const configured = Number(process.env.STORAGE_CLEANUP_INTERVAL_MS ?? DEFAULT_INTERVAL_MS);
    const interval =
      Number.isFinite(configured) && configured >= 5_000 ? configured : DEFAULT_INTERVAL_MS;
    this.timer = setInterval(() => {
      void this.processOnce().catch((error: unknown) => {
        this.logger.warn(`Storage cleanup cycle failed: ${(error as Error).message}`);
      });
    }, interval);
    this.timer.unref();
    void this.processOnce().catch((error: unknown) => {
      this.logger.warn(`Initial storage cleanup failed: ${(error as Error).message}`);
    });
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async enqueue(key: string | null | undefined, reason: string, requestedById?: string) {
    if (!this.isManagedKey(key)) return;
    try {
      await this.prisma.storageDeletionJob.upsert({
        where: { key },
        update: {
          reason,
          requestedById: requestedById ?? undefined,
          completedAt: null,
          availableAt: new Date(),
          lockedAt: null,
          lastError: null,
        },
        create: { key, reason, requestedById },
      });
    } catch (error) {
      // Cleanup must never turn a successful business update into a failed
      // request. The orphan scanner remains a second safety net.
      this.logger.warn(
        `Could not enqueue storage deletion for "${key}": ${(error as Error).message}`,
      );
    }
  }

  async enqueueMany(
    keys: Array<string | null | undefined>,
    reason: string,
    requestedById?: string,
  ) {
    const uniqueKeys = [...new Set(keys.filter((key): key is string => this.isManagedKey(key)))];
    await Promise.all(uniqueKeys.map((key) => this.enqueue(key, reason, requestedById)));
  }

  async processOnce(limit = 10) {
    if (this.running) return { processed: 0, skipped: true };
    this.running = true;
    try {
      const now = new Date();
      const jobs = await this.prisma.storageDeletionJob.findMany({
        where: {
          completedAt: null,
          availableAt: { lte: now },
          OR: [{ lockedAt: null }, { lockedAt: { lt: new Date(now.getTime() - 5 * 60_000) } }],
        },
        orderBy: { createdAt: 'asc' },
        take: limit,
      });
      let processed = 0;
      for (const job of jobs) {
        const claimed = await this.prisma.storageDeletionJob.updateMany({
          where: {
            id: job.id,
            completedAt: null,
            OR: [{ lockedAt: null }, { lockedAt: { lt: new Date(now.getTime() - 5 * 60_000) } }],
          },
          data: { lockedAt: new Date() },
        });
        if (!claimed.count) continue;
        processed += 1;
        await this.processJob(job.id, job.key);
      }
      const pendingUploads = await this.processPendingUploads();
      return { processed: processed + pendingUploads, skipped: false };
    } finally {
      this.running = false;
    }
  }

  private async processPendingUploads(limit = 25) {
    const now = new Date();
    await this.prisma.storageUpload.deleteMany({
      where: { claimedAt: { lt: new Date(now.getTime() - 30 * 24 * 60 * 60_000) } },
    });
    const uploads = await this.prisma.storageUpload.findMany({
      where: {
        claimedAt: null,
        deletedAt: null,
        expiresAt: { lte: now },
        OR: [{ lockedAt: null }, { lockedAt: { lt: new Date(now.getTime() - 5 * 60_000) } }],
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    let processed = 0;
    for (const upload of uploads) {
      const claimed = await this.prisma.storageUpload.updateMany({
        where: {
          id: upload.id,
          claimedAt: null,
          deletedAt: null,
          OR: [{ lockedAt: null }, { lockedAt: { lt: new Date(now.getTime() - 5 * 60_000) } }],
        },
        data: { lockedAt: new Date() },
      });
      if (!claimed.count) continue;
      processed += 1;
      if (await this.isReferenced(upload.key)) {
        await this.prisma.storageUpload.update({
          where: { id: upload.id },
          data: { claimedAt: new Date(), lockedAt: null },
        });
        continue;
      }
      try {
        await this.storage.removeStrict(upload.key);
        await this.prisma.storageUpload.update({
          where: { id: upload.id },
          data: { deletedAt: new Date(), lockedAt: null, lastError: null },
        });
      } catch (error) {
        const nextAttempts = upload.attempts + 1;
        await this.prisma.storageUpload.update({
          where: { id: upload.id },
          data: {
            attempts: nextAttempts,
            lockedAt: null,
            lastError: (error as Error).message,
            ...(nextAttempts >= PENDING_UPLOAD_MAX_ATTEMPTS ? { deletedAt: new Date() } : {}),
          },
        });
        this.logger.warn(
          `Could not delete pending upload "${upload.key}": ${(error as Error).message}`,
        );
      }
    }
    return processed;
  }

  private async processJob(id: string, key: string) {
    if (await this.isReferenced(key)) {
      await this.prisma.storageDeletionJob.update({
        where: { id },
        data: {
          completedAt: new Date(),
          lockedAt: null,
          lastError: 'Still referenced by database; skipped safely',
        },
      });
      return;
    }

    try {
      await this.storage.removeStrict(key);
      await this.prisma.storageDeletionJob.update({
        where: { id },
        data: { completedAt: new Date(), lockedAt: null, lastError: null },
      });
    } catch (error) {
      const attempts = await this.prisma.storageDeletionJob.findUnique({
        where: { id },
        select: { attempts: true },
      });
      const nextAttempts = (attempts?.attempts ?? 0) + 1;
      await this.prisma.storageDeletionJob.update({
        where: { id },
        data: {
          attempts: nextAttempts,
          lockedAt: null,
          availableAt: new Date(
            Date.now() + Math.min(60 * 60_000, 2 ** Math.min(nextAttempts, 10) * 1_000),
          ),
          lastError: (error as Error).message,
          ...(nextAttempts >= MAX_ATTEMPTS ? { completedAt: new Date() } : {}),
        },
      });
      this.logger.warn(`Could not delete storage object "${key}": ${(error as Error).message}`);
    }
  }

  private async isReferenced(key: string) {
    const [
      user,
      employee,
      asset,
      employeeDocument,
      face,
      attendance,
      session,
      correction,
      leave,
      candidate,
      attachment,
      version,
      setting,
      messageAttachment,
      rewardPenaltyAttachment,
    ] = await Promise.all([
      this.prisma.user.count({
        where: { OR: [{ avatarUrl: key }, { avatarPortraitUrl: key }, { avatarCropUrl: key }] },
      }),
      this.prisma.employee.count({ where: { photoUrl: key } }),
      this.prisma.employeeAsset.count({ where: { imageUrl: key } }),
      this.prisma.employeeDocument.count({ where: { fileUrl: key } }),
      this.prisma.faceProfile.count({ where: { sampleImageUrl: key } }),
      this.prisma.attendance.count({
        where: {
          OR: [
            { checkInPhotoUrl: key },
            { checkOutPhotoUrl: key },
            { approvalEvidencePhotoUrls: { has: key } },
          ],
        },
      }),
      this.prisma.attendanceSession.count({
        where: { OR: [{ checkInPhotoUrl: key }, { checkOutPhotoUrl: key }] },
      }),
      this.prisma.attendanceCorrectionRequest.count({
        where: { OR: [{ evidencePhotoUrl: key }, { evidencePhotoUrls: { has: key } }] },
      }),
      this.prisma.leaveRequest.count({
        where: { OR: [{ documentUrl: key }, { evidencePhotoUrls: { has: key } }] },
      }),
      this.prisma.candidate.count({ where: { photoKey: key } }),
      this.prisma.taskAttachment.count({ where: { fileUrl: key } }),
      this.prisma.documentVersion.count({ where: { fileUrl: key } }),
      this.prisma.companySetting.count({
        where: { OR: [{ logoKey: key }, { shareImageKey: key }] },
      }),
      this.prisma.messageAttachment.count({ where: { fileUrl: key } }),
      this.prisma.rewardPenaltyAttachment.count({ where: { storageKey: key } }),
    ]);
    return [
      user,
      employee,
      asset,
      employeeDocument,
      face,
      attendance,
      session,
      correction,
      leave,
      candidate,
      attachment,
      version,
      setting,
      messageAttachment,
      rewardPenaltyAttachment,
    ].some((count) => count > 0);
  }

  private async getReferencedKeys() {
    const referenced = new Set<string>();
    const add = (...keys: Array<string | null | undefined>) => {
      for (const key of keys) {
        if (key && !/^https?:\/\//i.test(key) && !key.startsWith('data:')) referenced.add(key);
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
      rewardPenaltyAttachments,
    ] = await Promise.all([
      this.prisma.user.findMany({
        select: { avatarUrl: true, avatarPortraitUrl: true, avatarCropUrl: true },
      }),
      this.prisma.employee.findMany({ select: { photoUrl: true } }),
      this.prisma.employeeAsset.findMany({ select: { imageUrl: true } }),
      this.prisma.employeeDocument.findMany({ select: { fileUrl: true } }),
      this.prisma.faceProfile.findMany({ select: { sampleImageUrl: true } }),
      this.prisma.attendance.findMany({
        select: { checkInPhotoUrl: true, checkOutPhotoUrl: true, approvalEvidencePhotoUrls: true },
      }),
      this.prisma.attendanceSession.findMany({
        select: { checkInPhotoUrl: true, checkOutPhotoUrl: true },
      }),
      this.prisma.attendanceCorrectionRequest.findMany({
        select: { evidencePhotoUrl: true, evidencePhotoUrls: true },
      }),
      this.prisma.leaveRequest.findMany({ select: { documentUrl: true, evidencePhotoUrls: true } }),
      this.prisma.candidate.findMany({ select: { photoKey: true } }),
      this.prisma.taskAttachment.findMany({ select: { fileUrl: true } }),
      this.prisma.documentVersion.findMany({ select: { fileUrl: true } }),
      this.prisma.companySetting.findMany({ select: { logoKey: true, shareImageKey: true } }),
      this.prisma.messageAttachment.findMany({ select: { fileUrl: true } }),
      this.prisma.rewardPenaltyAttachment.findMany({ select: { storageKey: true } }),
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
    rewardPenaltyAttachments.forEach((row) => add(row.storageKey));
    return referenced;
  }

  private isManagedKey(key: string | null | undefined): key is string {
    return Boolean(key && !/^https?:\/\//i.test(key) && !key.startsWith('data:'));
  }
}
