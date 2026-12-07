import { ConflictException } from '@nestjs/common';
import { FaceService } from './face.service';
import { embeddingToBuffer, meanMinDistance } from './embedding.util';

function makeVector(base: number, delta = 0): number[] {
  const arr = new Array<number>(128).fill(0);
  arr[0] = base;
  arr[1] = delta;
  return arr;
}

describe('FaceService enrollment deduplication & status', () => {
  const crypto = {
    encrypt: jest.fn((buf: Buffer) => Buffer.from(buf)),
    decrypt: jest.fn((buf: Buffer) => Buffer.from(buf)),
  };
  const storage = {
    putBase64Image: jest.fn(async () => 'employees/emp-1/face/sample.jpg'),
    presignedDownload: jest.fn(async (key: string) => `https://signed.local/${key}`),
    remove: jest.fn(async () => undefined),
  };
  const audit = {
    record: jest.fn(async () => undefined),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('includes matched employee fullName and employeeNo in ConflictException when duplicate face is found', async () => {
    const existingEmb = makeVector(0.5, 0.1);
    const probeEmb = makeVector(0.5, 0.12); // Euclidean distance = 0.02 < 0.43

    const prisma = {
      companySetting: {
        findUnique: jest.fn().mockResolvedValue({
          faceMatchThreshold: 0.55,
          faceDuplicateThreshold: 0.43,
        }),
      },
      employee: {
        findFirst: jest.fn().mockResolvedValue({ id: 'emp-1', fullName: 'Trần Thị B' }),
      },
      faceProfile: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([]) // existingProfiles for emp-1
          .mockResolvedValueOnce([
            {
              employeeId: 'emp-2',
              embedding: embeddingToBuffer(existingEmb),
              employee: { employeeNo: 'NV0012', fullName: 'Nguyễn Văn A' },
            },
          ]),
      },
    };

    const service = new FaceService(
      prisma as never,
      storage as never,
      crypto as never,
      audit as never,
    );

    await expect(
      service.enroll(
        { employeeId: 'emp-1', embeddings: [probeEmb] },
        { actorId: 'user-1' },
      ),
    ).rejects.toThrow(ConflictException);

    try {
      await service.enroll(
        { employeeId: 'emp-1', embeddings: [] },
        { actorId: 'user-1' },
      );
    } catch {
      // ignore
    }

    // Re-run with fresh mock to inspect response payload
    prisma.faceProfile.findMany = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          employeeId: 'emp-2',
          embedding: embeddingToBuffer(existingEmb),
          employee: { employeeNo: 'NV0012', fullName: 'Nguyễn Văn A' },
        },
      ]);

    let caught: ConflictException | null = null;
    try {
      await service.enroll(
        { employeeId: 'emp-1', embeddings: [probeEmb] },
        { actorId: 'user-1' },
      );
    } catch (err) {
      caught = err as ConflictException;
    }

    expect(caught).toBeInstanceOf(ConflictException);
    expect(caught?.getResponse()).toMatchObject({
      code: 'FACE_ALREADY_ENROLLED_OTHER',
      message: 'Khuôn mặt này đã được đăng ký cho nhân viên Nguyễn Văn A (NV0012)',
      matchedEmployee: {
        id: 'emp-2',
        employeeNo: 'NV0012',
        fullName: 'Nguyễn Văn A',
      },
    });
  });

  it('filters out soft-deleted and offboarded employees when querying others and tolerates single-frame jitter', async () => {
    const candidateEmb = makeVector(0.5, 0);
    // 1 noisy frame is close (0.30), 4 frames are clearly distinct (0.55) -> mean = 0.50 > 0.43
    const probes = [
      makeVector(0.5, 0.30),
      makeVector(0.5, 0.55),
      makeVector(0.5, 0.55),
      makeVector(0.5, 0.55),
      makeVector(0.5, 0.55),
    ];
    expect(meanMinDistance(probes, [candidateEmb])).toBeCloseTo(0.5, 5);

    const createdRows: unknown[] = [];
    const prisma = {
      companySetting: {
        findUnique: jest.fn().mockResolvedValue({
          faceMatchThreshold: 0.55,
          faceDuplicateThreshold: 0.43,
        }),
      },
      employee: {
        findFirst: jest.fn().mockResolvedValue({ id: 'emp-1', fullName: 'Trần Thị B' }),
      },
      faceProfile: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              employeeId: 'emp-2',
              embedding: embeddingToBuffer(candidateEmb),
              employee: { employeeNo: 'NV0099', fullName: 'Đồng Nghiệp Khác' },
            },
          ]),
      },
      $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          faceProfile: {
            create: jest.fn(async ({ data }: { data: unknown }) => {
              createdRows.push(data);
              return data;
            }),
          },
        }),
      ),
    };

    const service = new FaceService(
      prisma as never,
      storage as never,
      crypto as never,
      audit as never,
    );

    const res = await service.enroll(
      { employeeId: 'emp-1', embeddings: probes, sampleImage: 'data:image/jpeg;base64,AA==' },
      { actorId: 'user-1' },
    );

    expect(res).toEqual({ employeeId: 'emp-1', enrolled: 5, replaced: 0 });
    expect(prisma.faceProfile.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: {
          employeeId: { not: 'emp-1' },
          employee: {
            deletedAt: null,
            workStatus: { notIn: ['INACTIVE', 'ABANDONED'] },
          },
        },
      }),
    );
  });

  it('returns signed sampleImageUrl in status()', async () => {
    const prisma = {
      faceProfile: {
        findMany: jest.fn().mockResolvedValue([
          {
            sampleImageUrl: 'employees/emp-1/face/1700000.jpg',
            createdAt: new Date('2026-12-07T01:00:00.000Z'),
          },
        ]),
      },
    };
    const service = new FaceService(
      prisma as never,
      storage as never,
      crypto as never,
      audit as never,
    );

    const status = await service.status('emp-1');
    expect(status).toEqual({
      employeeId: 'emp-1',
      enrolled: true,
      profiles: 1,
      sampleImageUrl: 'https://signed.local/employees/emp-1/face/1700000.jpg',
      enrolledAt: new Date('2026-12-07T01:00:00.000Z'),
    });
  });

  it('falls back to latest readable check-in photo or null when stored sampleImageUrl is missing in storage', async () => {
    const storageWithExists = {
      ...storage,
      objectExists: jest.fn(async (key: string) => key.startsWith('attendance/')),
    };
    const prisma = {
      faceProfile: {
        findMany: jest.fn().mockResolvedValue([
          {
            sampleImageUrl: 'employees/emp-1/face/missing-404.jpg',
            createdAt: new Date('2026-12-01T01:00:00.000Z'),
          },
        ]),
      },
      attendance: {
        findFirst: jest.fn().mockResolvedValue({
          checkInPhotoUrl: 'attendance/emp-1/in/valid-checkin.jpg',
        }),
      },
    };
    const service = new FaceService(
      prisma as never,
      storageWithExists as never,
      crypto as never,
      audit as never,
    );

    const status = await service.status('emp-1');
    expect(status.sampleImageUrl).toBe(
      'https://signed.local/attendance/emp-1/in/valid-checkin.jpg',
    );
  });

  it('supports append=true for 512-d ArcFace glasses variant and rejects unrelated face on append', async () => {
    const base512 = new Array<number>(512).fill(0);
    base512[0] = 1; // unit vector along axis 0

    // Same person wearing glasses: cosSim ~ 0.80 -> cosDist ~ 0.20 <= 0.63
    const glasses512 = new Array<number>(512).fill(0);
    glasses512[0] = 0.8;
    glasses512[1] = 0.6;

    // Different person: orthogonal cosSim = 0 -> cosDist = 1.0 > 0.63
    const stranger512 = new Array<number>(512).fill(0);
    stranger512[2] = 1;

    const createdRows: unknown[] = [];
    const makePrisma = () => ({
      companySetting: {
        findUnique: jest.fn().mockResolvedValue({
          faceMatchThreshold: 0.55,
          faceDuplicateThreshold: 0.43,
        }),
      },
      employee: {
        findFirst: jest.fn().mockResolvedValue({ id: 'emp-1', fullName: 'Trần Thị Thùy Trang' }),
      },
      faceProfile: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([
            {
              id: 'fp-1',
              embedding: embeddingToBuffer(base512),
              isPrimary: true,
              sampleImageUrl: 'employees/emp-1/face/primary.jpg',
            },
          ])
          .mockResolvedValueOnce([]),
      },
      $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          faceProfile: {
            deleteMany: jest.fn(),
            create: jest.fn(async ({ data }: { data: unknown }) => {
              createdRows.push(data);
              return data;
            }),
          },
        }),
      ),
    });

    const serviceOk = new FaceService(
      makePrisma() as never,
      storage as never,
      crypto as never,
      audit as never,
    );
    const okRes = await serviceOk.enroll(
      { employeeId: 'emp-1', embeddings: [glasses512], append: true },
      { actorId: 'user-1' },
    );
    expect(okRes).toEqual({
      employeeId: 'emp-1',
      enrolled: 1,
      replaced: 0,
      appended: true,
    });

    const serviceReject = new FaceService(
      makePrisma() as never,
      storage as never,
      crypto as never,
      audit as never,
    );
    await expect(
      serviceReject.enroll(
        { employeeId: 'emp-1', embeddings: [stranger512], append: true },
        { actorId: 'user-1' },
      ),
    ).rejects.toThrow(/Mẫu bổ sung không khớp/);
  });
});
