jest.mock('../prisma/prisma.service', () => ({ PrismaService: class PrismaService {} }));

import { StorageCleanupService } from './storage-cleanup.service';

describe('StorageCleanupService worker conflicts', () => {
  it('lets only one API instance claim and delete a queued object', async () => {
    const job = { id: 'job-1', key: 'photos/orphan.jpg', attempts: 0 };
    let claimed = false;
    const deletionJobModel = {
      findMany: jest.fn().mockResolvedValue([job]),
      updateMany: jest.fn().mockImplementation(async () => {
        if (claimed) return { count: 0 };
        claimed = true;
        return { count: 1 };
      }),
      update: jest.fn().mockResolvedValue({}),
    };
    const prisma: Record<string, unknown> = {
      storageDeletionJob: deletionJobModel,
      storageUpload: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    for (const model of [
      'user', 'employee', 'employeeAsset', 'employeeDocument', 'faceProfile',
      'attendance', 'attendanceSession', 'attendanceCorrectionRequest', 'leaveRequest',
      'candidate', 'taskAttachment', 'documentVersion', 'companySetting', 'messageAttachment',
      'rewardPenaltyAttachment',
    ]) {
      prisma[model] = { count: jest.fn().mockResolvedValue(0) };
    }
    const storage = { removeStrict: jest.fn().mockResolvedValue(undefined) };
    const workerA = new StorageCleanupService(prisma as never, storage as never);
    const workerB = new StorageCleanupService(prisma as never, storage as never);

    const results = await Promise.all([workerA.processOnce(), workerB.processOnce()]);

    expect(deletionJobModel.findMany).toHaveBeenCalledTimes(2);
    expect(deletionJobModel.updateMany).toHaveBeenCalledTimes(2);
    expect(storage.removeStrict).toHaveBeenCalledTimes(1);
    expect(storage.removeStrict).toHaveBeenCalledWith(job.key);
    expect(results.reduce((processed, result) => processed + result.processed, 0)).toBe(1);
    expect(results.every((result) => !result.skipped)).toBe(true);
  });

  it('skips deleting a reward-penalty attachment key while still referenced and deletes unclaimed expired uploads', async () => {
    const referencedKey = 'payroll/reward-penalty/attached-proof.jpg';
    const expiredOrphanKey = 'payroll/reward-penalty/abandoned-upload.jpg';
    const deletionJobModel = {
      findMany: jest.fn().mockResolvedValue([{ id: 'job-ref', key: referencedKey, attempts: 0 }]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({}),
    };
    const storageUploadModel = {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([
        { id: 'upl-orphan', key: expiredOrphanKey, attempts: 0 },
      ]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({}),
    };
    const prisma: Record<string, unknown> = {
      storageDeletionJob: deletionJobModel,
      storageUpload: storageUploadModel,
    };
    for (const model of [
      'user', 'employee', 'employeeAsset', 'employeeDocument', 'faceProfile',
      'attendance', 'attendanceSession', 'attendanceCorrectionRequest', 'leaveRequest',
      'candidate', 'taskAttachment', 'documentVersion', 'companySetting', 'messageAttachment',
    ]) {
      prisma[model] = { count: jest.fn().mockResolvedValue(0) };
    }
    prisma.rewardPenaltyAttachment = {
      count: jest.fn(({ where }: { where: { storageKey: string } }) =>
        Promise.resolve(where.storageKey === referencedKey ? 1 : 0),
      ),
    };
    const storage = { removeStrict: jest.fn().mockResolvedValue(undefined) };
    const worker = new StorageCleanupService(prisma as never, storage as never);

    const result = await worker.processOnce();

    expect(result.processed).toBe(2);
    expect(storage.removeStrict).not.toHaveBeenCalledWith(referencedKey);
    expect(deletionJobModel.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'job-ref' },
        data: expect.objectContaining({
          lastError: 'Still referenced by database; skipped safely',
        }),
      }),
    );
    expect(storage.removeStrict).toHaveBeenCalledTimes(1);
    expect(storage.removeStrict).toHaveBeenCalledWith(expiredOrphanKey);
    expect(storageUploadModel.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'upl-orphan' },
        data: expect.objectContaining({ deletedAt: expect.any(Date), lastError: null }),
      }),
    );
  });
});
