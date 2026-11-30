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
});
