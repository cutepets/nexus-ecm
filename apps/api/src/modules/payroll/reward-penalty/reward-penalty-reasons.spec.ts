import {
  BadRequestException,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RequestUser } from '../../../common/decorators/current-user.decorator';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { AuditContext, AuditService } from '../../../core/audit/audit.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { StorageService } from '../../../core/storage/storage.service';
import {
  CreateRewardPenaltyReasonDto,
  ListRewardPenaltyReasonsQueryDto,
  ReorderRewardPenaltyReasonsDto,
  RewardPenaltyType,
} from './dto';
import { RewardPenaltyReasonsController } from './reward-penalty-reasons.controller';
import { RewardPenaltyReasonsService } from './reward-penalty-reasons.service';
import { RewardPenaltyService } from './reward-penalty.service';

const adminUser: RequestUser = {
  id: 'user-admin',
  email: 'admin@demo.local',
  roles: ['admin'],
  permissions: [],
  isSuperAdmin: true,
  employeeId: 'emp-admin',
};

const hrUser: RequestUser = {
  id: 'user-hr',
  email: 'hr@demo.local',
  roles: ['hr'],
  permissions: [
    'payroll-adjustment:read',
    'payroll-adjustment:create',
    'payroll-adjustment:update',
  ],
  permissionScopes: {
    'payroll-adjustment:read': 'ALL',
    'payroll-adjustment:create': 'ALL',
    'payroll-adjustment:update': 'ALL',
  },
  employeeId: 'emp-hr',
};

const managerBranchUser: RequestUser = {
  id: 'user-mgr-a',
  email: 'mgr-a@demo.local',
  roles: ['manager'],
  permissions: [
    'payroll-adjustment:read',
    'payroll-adjustment:create',
    'payroll-adjustment:update',
    'payroll-adjustment:review',
    'payroll-adjustment:approve',
    'payroll-adjustment:collect',
  ],
  permissionScopes: {
    'payroll-adjustment:read': 'BRANCH',
    'payroll-adjustment:create': 'BRANCH',
    'payroll-adjustment:update': 'BRANCH',
    'payroll-adjustment:review': 'BRANCH',
    'payroll-adjustment:approve': 'BRANCH',
    'payroll-adjustment:collect': 'BRANCH',
  },
  branchAssignments: [
    {
      branchId: 'branch-a',
      effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
      effectiveTo: null,
    },
  ],
  employeeId: 'emp-mgr-a',
};

const employeeSelfUser: RequestUser = {
  id: 'user-emp-1',
  email: 'emp1@demo.local',
  roles: ['employee'],
  permissions: ['payroll-adjustment:read'],
  permissionScopes: {
    'payroll-adjustment:read': 'SELF',
  },
  employeeId: 'emp-1',
};

const noPermUser: RequestUser = {
  id: 'user-guest',
  email: 'guest@demo.local',
  roles: ['employee'],
  permissions: ['attendance:read'],
  employeeId: 'emp-guest',
};

const auditCtx: AuditContext = {
  actorId: 'user-hr',
  ip: '127.0.0.1',
  ua: 'jest',
};

interface StoredReason {
  id: string;
  type: RewardPenaltyType;
  label: string;
  isActive: boolean;
  sortOrder: number;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredSlip {
  id: string;
  code: string;
  branchId: string;
  occurredAt: Date;
  orderCode: string | null;
  reasonId: string | null;
  reason: string;
  payrollMonth: string;
  type: RewardPenaltyType;
  handling: 'PAYROLL_ADJUSTMENT' | 'CASH_SETTLEMENT' | 'WAIVED';
  status: 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'CANCELED';
  reportedById: string;
  reviewerId: string | null;
  approvedById: string | null;
  canceledById: string | null;
  reportedAt: Date;
  submittedAt: Date | null;
  approvedAt: Date | null;
  canceledAt: Date | null;
  cancelReason: string | null;
  returnReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  lines: Array<{
    id: string;
    slipId: string;
    employeeId: string;
    amount: number;
    type: RewardPenaltyType | null;
    handling: 'PAYROLL_ADJUSTMENT' | 'CASH_SETTLEMENT' | 'WAIVED' | null;
    note: string | null;
    settlementStatus: 'NONE' | 'PENDING_COLLECTION' | 'SETTLED';
    collectedAt: Date | null;
    collectedById: string | null;
    collectedNote: string | null;
    createdAt: Date;
    updatedAt: Date;
  }>;
}

function createInMemoryHarness() {
  const reasons = new Map<string, StoredReason>();
  const slips = new Map<string, StoredSlip>();
  let reasonSeq = 1;
  let slipSeq = 1;
  let clockMs = new Date('2026-12-05T01:00:00.000Z').getTime();

  const nextTime = () => {
    clockMs += 1000;
    return new Date(clockMs);
  };

  const countSlipsForReason = (reasonId: string) =>
    [...slips.values()].filter((slip) => slip.reasonId === reasonId).length;

  const withCount = (r: StoredReason) => ({
    ...r,
    _count: { slips: countSlipsForReason(r.id) },
  });

  const hydrateSlip = (slip: StoredSlip) => {
    const template = slip.reasonId ? reasons.get(slip.reasonId) ?? null : null;
    return {
      ...slip,
      branch: { id: slip.branchId, code: 'HN1', name: 'Chi nhánh Hà Nội 1' },
      reasonTemplate: template
        ? {
            id: template.id,
            type: template.type,
            label: template.label,
            isActive: template.isActive,
          }
        : null,
      reportedBy: { id: slip.reportedById, fullName: 'HR Demo' },
      reviewer: null,
      approvedBy: null,
      canceledBy: null,
      lines: slip.lines.map((line) => ({
        ...line,
        employee: {
          id: line.employeeId,
          employeeNo: 'EMP-001',
          fullName: 'Nhân viên 1',
          workStatus: 'PERMANENT',
          userId: 'user-emp-1',
        },
        collectedBy: null,
      })),
      attachments: [],
      events: [],
      _count: { attachments: 0 },
    };
  };

  const assertUniqueReason = (
    type: RewardPenaltyType,
    label: string,
    excludeId?: string,
  ) => {
    const norm = label.trim().toLowerCase();
    for (const item of reasons.values()) {
      if (item.id === excludeId) continue;
      if (item.type === type && item.label.trim().toLowerCase() === norm) {
        const err = new Error('Unique constraint failed') as Error & {
          code: string;
        };
        err.code = 'P2002';
        throw err;
      }
    }
  };

  const prismaMock = {
    rewardPenaltyReason: {
      findMany: jest.fn(async (args?: {
        where?: {
          type?: RewardPenaltyType;
          isActive?: boolean;
          id?: { in?: string[] };
        };
      }) => {
        let list = [...reasons.values()];
        if (args?.where?.type) {
          list = list.filter((item) => item.type === args.where!.type);
        }
        if (args?.where?.isActive !== undefined) {
          list = list.filter((item) => item.isActive === args.where!.isActive);
        }
        if (args?.where?.id?.in) {
          const set = new Set(args.where.id.in);
          list = list.filter((item) => set.has(item.id));
        }
        list.sort(
          (a, b) =>
            a.sortOrder - b.sortOrder ||
            a.createdAt.getTime() - b.createdAt.getTime(),
        );
        return list.map(withCount);
      }),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const found = reasons.get(where.id);
        return found ? withCount(found) : null;
      }),
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: {
            type?: RewardPenaltyType;
            label?: { equals: string; mode?: string };
            id?: { not?: string };
          };
        }) => {
          const target = where.label?.equals.trim().toLowerCase();
          const found = [...reasons.values()].find((item) => {
            if (where.type && item.type !== where.type) return false;
            if (where.id?.not && item.id === where.id.not) return false;
            if (target !== undefined) {
              return item.label.trim().toLowerCase() === target;
            }
            return true;
          });
          return found ? { id: found.id } : null;
        },
      ),
      aggregate: jest.fn(
        async ({ where }: { where: { type: RewardPenaltyType } }) => {
          const list = [...reasons.values()].filter(
            (item) => item.type === where.type,
          );
          if (list.length === 0) {
            return { _max: { sortOrder: null } };
          }
          return {
            _max: {
              sortOrder: Math.max(...list.map((item) => item.sortOrder)),
            },
          };
        },
      ),
      create: jest.fn(
        async ({
          data,
        }: {
          data: {
            type: RewardPenaltyType;
            label: string;
            isActive: boolean;
            sortOrder: number;
            createdById: string | null;
            updatedById: string | null;
          };
        }) => {
          assertUniqueReason(data.type, data.label);
          const now = nextTime();
          const record: StoredReason = {
            id: `reason-${reasonSeq++}`,
            type: data.type,
            label: data.label,
            isActive: data.isActive,
            sortOrder: data.sortOrder,
            createdById: data.createdById,
            updatedById: data.updatedById,
            createdAt: now,
            updatedAt: now,
          };
          reasons.set(record.id, record);
          return withCount(record);
        },
      ),
      update: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<StoredReason>;
        }) => {
          const existing = reasons.get(where.id);
          if (!existing) {
            throw new Error('Not found');
          }
          const nextLabel = data.label ?? existing.label;
          assertUniqueReason(existing.type, nextLabel, existing.id);
          const updated: StoredReason = {
            ...existing,
            ...data,
            updatedAt: nextTime(),
          };
          reasons.set(existing.id, updated);
          return withCount(updated);
        },
      ),
      delete: jest.fn(async ({ where }: { where: { id: string } }) => {
        const existing = reasons.get(where.id);
        reasons.delete(where.id);
        return existing;
      }),
    },
    branch: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        where.id === 'branch-a'
          ? { id: 'branch-a', code: 'HN1', name: 'Chi nhánh Hà Nội 1' }
          : null,
      ),
    },
    employee: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map((empId) => ({
          id: empId,
          employeeNo: 'EMP-001',
          fullName: 'Nhân viên 1',
          workStatus: 'PERMANENT',
          primaryBranchId: 'branch-a',
          branchAssignments: [
            {
              branchId: 'branch-a',
              effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
              effectiveTo: null,
            },
          ],
        })),
      ),
    },
    rewardPenaltySequence: {
      upsert: jest.fn(async () => ({ ym: '202612', lastSeq: slipSeq })),
    },
    rewardPenaltySlip: {
      create: jest.fn(
        async ({
          data,
        }: {
          data: {
            code: string;
            branchId: string;
            occurredAt: Date;
            payrollMonth: string;
            type: RewardPenaltyType;
            handling: 'PAYROLL_ADJUSTMENT' | 'CASH_SETTLEMENT' | 'WAIVED';
            orderCode: string | null;
            reasonId?: string | null;
            reason: string;
            status: 'DRAFT';
            reportedById: string;
            reportedAt: Date;
            lines: {
              create: Array<{
                employeeId: string;
                amount: { toString(): string } | number;
                type: RewardPenaltyType | null;
                handling:
                  | 'PAYROLL_ADJUSTMENT'
                  | 'CASH_SETTLEMENT'
                  | 'WAIVED'
                  | null;
                note: string | null;
                settlementStatus: 'NONE';
              }>;
            };
          };
        }) => {
          const now = nextTime();
          const id = `slip-${slipSeq++}`;
          const slip: StoredSlip = {
            id,
            code: data.code,
            branchId: data.branchId,
            occurredAt: data.occurredAt,
            orderCode: data.orderCode,
            reasonId: data.reasonId ?? null,
            reason: data.reason,
            payrollMonth: data.payrollMonth,
            type: data.type,
            handling: data.handling,
            status: data.status,
            reportedById: data.reportedById,
            reviewerId: null,
            approvedById: null,
            canceledById: null,
            reportedAt: data.reportedAt,
            submittedAt: null,
            approvedAt: null,
            canceledAt: null,
            cancelReason: null,
            returnReason: null,
            createdAt: now,
            updatedAt: now,
            lines: data.lines.create.map((line, idx) => ({
              id: `${id}-line-${idx + 1}`,
              slipId: id,
              employeeId: line.employeeId,
              amount: Number(line.amount),
              type: line.type,
              handling: line.handling,
              note: line.note,
              settlementStatus: line.settlementStatus,
              collectedAt: null,
              collectedById: null,
              collectedNote: null,
              createdAt: now,
              updatedAt: now,
            })),
          };
          slips.set(id, slip);
          return { id };
        },
      ),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const found = slips.get(where.id);
        return found ? hydrateSlip(found) : null;
      }),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; status: string };
          data: Partial<StoredSlip>;
        }) => {
          const existing = slips.get(where.id);
          if (!existing || existing.status !== where.status) {
            return { count: 0 };
          }
          const updated: StoredSlip = {
            ...existing,
            ...data,
          };
          slips.set(where.id, updated);
          return { count: 1 };
        },
      ),
    },
    rewardPenaltySlipEvent: {
      create: jest.fn(async () => ({ id: 'evt-1' })),
    },
    $queryRaw: jest.fn(async () => [{ lastSeq: slipSeq }]),
    $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb(prismaMock),
    ),
  };

  const auditMock = {
    record: jest.fn().mockResolvedValue(undefined),
  };

  const storageMock = {
    presignedDownload: jest.fn(async (key: string) => `http://minio/${key}`),
  };

  const reasonsService = new RewardPenaltyReasonsService(
    prismaMock as unknown as PrismaService,
    auditMock as unknown as AuditService,
  );
  const slipsService = new RewardPenaltyService(
    prismaMock as unknown as PrismaService,
    auditMock as unknown as AuditService,
    storageMock as unknown as StorageService,
  );

  return {
    reasons,
    slips,
    prismaMock,
    auditMock,
    reasonsService,
    slipsService,
  };
}

function makeExecutionContext(
  handler: object,
  user?: RequestUser,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => RewardPenaltyReasonsController,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('RewardPenaltyReason DTO validation', () => {
  it('parses includeInactive string/boolean values accurately without turning "false" into true', async () => {
    const falseStr = plainToInstance(ListRewardPenaltyReasonsQueryDto, {
      includeInactive: 'false',
    });
    expect(falseStr.includeInactive).toBe(false);
    expect(await validate(falseStr)).toHaveLength(0);

    const trueStr = plainToInstance(ListRewardPenaltyReasonsQueryDto, {
      includeInactive: 'true',
      type: 'WORK_PENALTY',
    });
    expect(trueStr.includeInactive).toBe(true);
    expect(await validate(trueStr)).toHaveLength(0);

    const invalid = plainToInstance(ListRewardPenaltyReasonsQueryDto, {
      includeInactive: 'not-a-bool',
    });
    expect((await validate(invalid)).length).toBeGreaterThan(0);
  });

  it('validates CreateRewardPenaltyReasonDto and ReorderRewardPenaltyReasonsDto', async () => {
    const badCreate = plainToInstance(CreateRewardPenaltyReasonDto, {
      type: 'INVALID_TYPE',
      label: '',
    });
    expect((await validate(badCreate)).length).toBeGreaterThan(0);

    const dupReorder = plainToInstance(ReorderRewardPenaltyReasonsDto, {
      type: 'POINT_BONUS',
      orderedIds: ['r1', 'r1'],
    });
    expect((await validate(dupReorder)).length).toBeGreaterThan(0);
  });
});

describe('RewardPenaltyReasonsController & RBAC', () => {
  const reflector = new Reflector();
  const guard = new PermissionsGuard(reflector);

  function createController() {
    const service = {
      list: jest.fn().mockResolvedValue({ items: [] }),
      create: jest.fn().mockResolvedValue({ id: 'r-1' }),
      reorder: jest.fn().mockResolvedValue({ type: 'POINT_BONUS', items: [] }),
      update: jest.fn().mockResolvedValue({ id: 'r-1' }),
      remove: jest.fn().mockResolvedValue({
        id: 'r-1',
        action: 'DELETED',
        deleted: true,
        deactivated: false,
        usedCount: 0,
        item: null,
        message: 'Đã xóa lý do mẫu.',
      }),
    };
    const controller = new RewardPenaltyReasonsController(
      service as unknown as RewardPenaltyReasonsService,
    );
    return { controller, service };
  }

  it('declares static PUT reorder route before dynamic :id routes', () => {
    const proto = RewardPenaltyReasonsController.prototype;
    const methodNames = Object.getOwnPropertyNames(proto).filter(
      (name) => name !== 'constructor',
    );
    const reorderIdx = methodNames.indexOf('reorder');
    const updateIdx = methodNames.indexOf('update');
    const patchIdx = methodNames.indexOf('patch');
    const removeIdx = methodNames.indexOf('remove');

    expect(Reflect.getMetadata(PATH_METADATA, proto.reorder)).toBe('reorder');
    expect(Reflect.getMetadata(PATH_METADATA, proto.update)).toBe(':id');
    expect(reorderIdx).toBeGreaterThan(-1);
    expect(reorderIdx).toBeLessThan(updateIdx);
    expect(reorderIdx).toBeLessThan(patchIdx);
    expect(reorderIdx).toBeLessThan(removeIdx);
  });

  it('allows ALL and BRANCH to GET list, but rejects SELF and unauthorized users with 403', () => {
    const { controller, service } = createController();
    const listHandler = RewardPenaltyReasonsController.prototype.list;

    expect(guard.canActivate(makeExecutionContext(listHandler, adminUser))).toBe(true);
    expect(guard.canActivate(makeExecutionContext(listHandler, hrUser))).toBe(true);
    expect(guard.canActivate(makeExecutionContext(listHandler, managerBranchUser))).toBe(true);
    expect(() =>
      guard.canActivate(makeExecutionContext(listHandler, noPermUser)),
    ).toThrow(ForbiddenException);

    controller.list({}, adminUser);
    controller.list({}, hrUser);
    controller.list({}, managerBranchUser);
    expect(service.list).toHaveBeenCalledTimes(3);

    expect(() => controller.list({}, employeeSelfUser)).toThrow(ForbiddenException);
  });

  it('strictly blocks manager (BRANCH) and employee (SELF) with 403 on EVERY write endpoint even though PermissionsGuard allowlists payroll-adjustment:update for BRANCH', async () => {
    const { controller } = createController();
    const createHandler = RewardPenaltyReasonsController.prototype.create;

    // Confirm the known PermissionsGuard allowlist behavior for BRANCH on payroll-adjustment:update
    expect(
      guard.canActivate(makeExecutionContext(createHandler, managerBranchUser)),
    ).toBe(true);

    // Controller MUST explicitly reject BRANCH with 403 on all 5 write endpoints
    expect(() =>
      controller.create(
        { type: 'WORK_PENALTY', label: 'Test' },
        managerBranchUser,
      ),
    ).toThrow(ForbiddenException);
    expect(() =>
      controller.reorder(
        { type: 'WORK_PENALTY', orderedIds: ['r-1'] },
        managerBranchUser,
      ),
    ).toThrow(ForbiddenException);
    expect(() =>
      controller.update('r-1', { label: 'Renamed' }, managerBranchUser),
    ).toThrow(ForbiddenException);
    expect(() =>
      controller.patch('r-1', { isActive: false }, managerBranchUser),
    ).toThrow(ForbiddenException);
    expect(() => controller.remove('r-1', managerBranchUser)).toThrow(
      ForbiddenException,
    );

    // SELF (employee) is rejected both by PermissionsGuard and Controller
    expect(() =>
      guard.canActivate(makeExecutionContext(createHandler, employeeSelfUser)),
    ).toThrow(ForbiddenException);
    expect(() =>
      controller.create(
        { type: 'WORK_PENALTY', label: 'Test' },
        employeeSelfUser,
      ),
    ).toThrow(ForbiddenException);

    // HR (ALL) and Admin (SuperAdmin) succeed
    await expect(
      controller.create({ type: 'WORK_PENALTY', label: 'Test' }, hrUser),
    ).resolves.toEqual({ id: 'r-1' });
    await expect(
      controller.remove('r-1', adminUser),
    ).resolves.toMatchObject({ action: 'DELETED' });
  });
});

describe('RewardPenaltyReasonsService & RewardPenaltyService integration', () => {
  it('supports CRUD, active filtering, sortOrder auto-increment, and case/trim-insensitive duplicate 409', async () => {
    const { reasonsService, auditMock } = createInMemoryHarness();

    const r1 = await reasonsService.create(
      { type: 'WORK_PENALTY', label: '  Đi muộn  ' },
      hrUser,
      auditCtx,
    );
    expect(r1.label).toBe('Đi muộn');
    expect(r1.sortOrder).toBe(0);
    expect(r1.isActive).toBe(true);
    expect(r1.usedCount).toBe(0);

    // Same type, different case & outer whitespace -> 409 Conflict
    await expect(
      reasonsService.create(
        { type: 'WORK_PENALTY', label: '  đi muộn ' },
        hrUser,
        auditCtx,
      ),
    ).rejects.toThrow(ConflictException);

    // Whitespace-only -> 400 BadRequest
    await expect(
      reasonsService.create(
        { type: 'WORK_PENALTY', label: '    ' },
        hrUser,
        auditCtx,
      ),
    ).rejects.toThrow(BadRequestException);

    // Different type with same label -> allowed!
    const otherType = await reasonsService.create(
      { type: 'OTHER_DEDUCTION', label: 'Đi muộn' },
      hrUser,
      auditCtx,
    );
    expect(otherType.type).toBe('OTHER_DEDUCTION');
    expect(otherType.sortOrder).toBe(0);

    // Second item in WORK_PENALTY gets sortOrder = 1
    const r2 = await reasonsService.create(
      { type: 'WORK_PENALTY', label: 'Quên chấm công', isActive: false },
      hrUser,
      auditCtx,
    );
    expect(r2.sortOrder).toBe(1);
    expect(r2.isActive).toBe(false);

    // Default list returns only active items (manager BRANCH can read!)
    const activeOnly = await reasonsService.list(
      { type: 'WORK_PENALTY' },
      managerBranchUser,
    );
    expect(activeOnly.items.map((i) => i.id)).toEqual([r1.id]);

    // includeInactive=true returns both active & inactive
    const allWork = await reasonsService.list(
      { type: 'WORK_PENALTY', includeInactive: true },
      hrUser,
    );
    expect(allWork.items.map((i) => i.id)).toEqual([r1.id, r2.id]);

    // Service-level RBAC also blocks SELF on read and BRANCH on write
    await expect(
      reasonsService.list({}, employeeSelfUser),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      reasonsService.create(
        { type: 'WORK_PENALTY', label: 'Blocked' },
        managerBranchUser,
        auditCtx,
      ),
    ).rejects.toThrow(ForbiddenException);

    expect(auditMock.record).toHaveBeenCalled();
  });

  it('handles P2002 race condition as 409 Conflict', async () => {
    const { reasonsService, prismaMock } = createInMemoryHarness();
    prismaMock.rewardPenaltyReason.findFirst.mockResolvedValueOnce(null);
    prismaMock.rewardPenaltyReason.create.mockRejectedValueOnce(
      Object.assign(new Error('Unique'), { code: 'P2002' }),
    );

    await expect(
      reasonsService.create(
        { type: 'POINT_BONUS', label: 'Đạt KPI' },
        adminUser,
        auditCtx,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('reorders atomically via orderedIds and items, and rejects cross-type or unknown IDs', async () => {
    const { reasonsService } = createInMemoryHarness();

    const a = await reasonsService.create(
      { type: 'POINT_BONUS', label: 'Lý do A' },
      hrUser,
      auditCtx,
    );
    const b = await reasonsService.create(
      { type: 'POINT_BONUS', label: 'Lý do B' },
      hrUser,
      auditCtx,
    );
    const c = await reasonsService.create(
      { type: 'POINT_BONUS', label: 'Lý do C' },
      hrUser,
      auditCtx,
    );
    const penalty = await reasonsService.create(
      { type: 'WORK_PENALTY', label: 'Lý do phạt' },
      hrUser,
      auditCtx,
    );

    const reordered = await reasonsService.reorder(
      { type: 'POINT_BONUS', orderedIds: [c.id, a.id, b.id] },
      hrUser,
      auditCtx,
    );
    expect(reordered.items.map((i) => i.id)).toEqual([c.id, a.id, b.id]);
    expect(reordered.items.map((i) => i.sortOrder)).toEqual([0, 1, 2]);

    // Reorder via items array
    const reorderedByItems = await reasonsService.reorder(
      {
        type: 'POINT_BONUS',
        items: [
          { id: b.id, sortOrder: 0 },
          { id: c.id, sortOrder: 1 },
          { id: a.id, sortOrder: 2 },
        ],
      },
      hrUser,
      auditCtx,
    );
    expect(reorderedByItems.items.map((i) => i.id)).toEqual([b.id, c.id, a.id]);

    // Cross-type ID -> 400 BadRequest
    await expect(
      reasonsService.reorder(
        { type: 'POINT_BONUS', orderedIds: [a.id, penalty.id] },
        hrUser,
        auditCtx,
      ),
    ).rejects.toThrow(BadRequestException);

    // Unknown ID -> 404 NotFound
    await expect(
      reasonsService.reorder(
        { type: 'POINT_BONUS', orderedIds: [a.id, 'missing-id'] },
        hrUser,
        auditCtx,
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('hard-deletes unused reasons (DELETED) and soft-deactivates referenced reasons (DEACTIVATED) while preserving slip reason snapshot on rename', async () => {
    const { reasonsService, slipsService } = createInMemoryHarness();

    const unused = await reasonsService.create(
      { type: 'WORK_PENALTY', label: 'Lý do chưa dùng' },
      hrUser,
      auditCtx,
    );
    const used = await reasonsService.create(
      { type: 'WORK_PENALTY', label: 'Đi muộn quá 3 lần' },
      hrUser,
      auditCtx,
    );

    // Create a slip linked to `used`
    const slip = await slipsService.create(
      {
        branchId: 'branch-a',
        occurredAt: '2026-12-05T08:30:00+07:00',
        payrollMonth: '2026-12',
        type: 'WORK_PENALTY',
        handling: 'PAYROLL_ADJUSTMENT',
        reasonId: used.id,
        reason: 'Đi muộn quá 3 lần — Chi tiết tháng 12',
        lines: [{ employeeId: 'emp-1', amount: 100000 }],
      },
      hrUser,
      auditCtx,
    );
    expect(slip.reasonId).toBe(used.id);
    expect(slip.reasonTemplate?.label).toBe('Đi muộn quá 3 lần');
    expect(slip.reason).toBe('Đi muộn quá 3 lần — Chi tiết tháng 12');

    // Rename the reason template -> slip's snapshot `reason` MUST NOT change!
    const renamed = await reasonsService.update(
      used.id,
      { label: 'Đi muộn quá quy định (mới)' },
      hrUser,
      auditCtx,
    );
    expect(renamed.label).toBe('Đi muộn quá quy định (mới)');
    expect(renamed.usedCount).toBe(1);

    const reloadedSlip = await slipsService.getById(slip.id, hrUser);
    expect(reloadedSlip.reason).toBe('Đi muộn quá 3 lần — Chi tiết tháng 12');
    expect(reloadedSlip.reasonTemplate?.label).toBe(
      'Đi muộn quá quy định (mới)',
    );

    // DELETE unused reason -> hard delete (DELETED)
    const delUnused = await reasonsService.remove(unused.id, hrUser, auditCtx);
    expect(delUnused).toMatchObject({
      id: unused.id,
      action: 'DELETED',
      deleted: true,
      deactivated: false,
      usedCount: 0,
      item: null,
    });

    // DELETE referenced reason -> soft deactivate (DEACTIVATED)
    const delUsed = await reasonsService.remove(used.id, hrUser, auditCtx);
    expect(delUsed).toMatchObject({
      id: used.id,
      action: 'DEACTIVATED',
      deleted: false,
      deactivated: true,
      usedCount: 1,
    });
    expect(delUsed.item?.isActive).toBe(false);

    // Slip remains intact with its reasonId and snapshot
    const slipAfterDeactivate = await slipsService.getById(slip.id, hrUser);
    expect(slipAfterDeactivate.reasonId).toBe(used.id);
    expect(slipAfterDeactivate.reasonTemplate?.isActive).toBe(false);
    expect(slipAfterDeactivate.reason).toBe(
      'Đi muộn quá 3 lần — Chi tiết tháng 12',
    );
  });

  it('enforces reasonId rules on slip create and DRAFT update (including keeping deactivated reasonId on same DRAFT)', async () => {
    const { reasonsService, slipsService } = createInMemoryHarness();

    const penaltyReason = await reasonsService.create(
      { type: 'WORK_PENALTY', label: 'Vi phạm quy trình' },
      hrUser,
      auditCtx,
    );
    const inactivePenaltyReason = await reasonsService.create(
      { type: 'WORK_PENALTY', label: 'Lý do phạt cũ', isActive: false },
      hrUser,
      auditCtx,
    );
    const bonusReason = await reasonsService.create(
      { type: 'POINT_BONUS', label: 'Đạt KPI tháng' },
      hrUser,
      auditCtx,
    );

    // Create with non-existent reasonId -> 404
    await expect(
      slipsService.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-05T08:30:00+07:00',
          payrollMonth: '2026-12',
          type: 'WORK_PENALTY',
          handling: 'PAYROLL_ADJUSTMENT',
          reasonId: 'does-not-exist',
          reason: 'Test',
          lines: [{ employeeId: 'emp-1', amount: 50000 }],
        },
        hrUser,
        auditCtx,
      ),
    ).rejects.toThrow(NotFoundException);

    // Create with wrong type reasonId -> 400
    await expect(
      slipsService.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-05T08:30:00+07:00',
          payrollMonth: '2026-12',
          type: 'WORK_PENALTY',
          handling: 'PAYROLL_ADJUSTMENT',
          reasonId: bonusReason.id,
          reason: 'Test',
          lines: [{ employeeId: 'emp-1', amount: 50000 }],
        },
        hrUser,
        auditCtx,
      ),
    ).rejects.toThrow(BadRequestException);

    // Create with inactive reasonId -> 400
    await expect(
      slipsService.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-05T08:30:00+07:00',
          payrollMonth: '2026-12',
          type: 'WORK_PENALTY',
          handling: 'PAYROLL_ADJUSTMENT',
          reasonId: inactivePenaltyReason.id,
          reason: 'Test',
          lines: [{ employeeId: 'emp-1', amount: 50000 }],
        },
        hrUser,
        auditCtx,
      ),
    ).rejects.toThrow(BadRequestException);

    // Create valid DRAFT slip with active penaltyReason
    const slip = await slipsService.create(
      {
        branchId: 'branch-a',
        occurredAt: '2026-12-05T08:30:00+07:00',
        payrollMonth: '2026-12',
        type: 'WORK_PENALTY',
        handling: 'PAYROLL_ADJUSTMENT',
        reasonId: penaltyReason.id,
        reason: 'Vi phạm quy trình',
        lines: [{ employeeId: 'emp-1', amount: 50000 }],
      },
      hrUser,
      auditCtx,
    );

    // Deactivate penaltyReason after slip was created
    await reasonsService.update(
      penaltyReason.id,
      { isActive: false },
      hrUser,
      auditCtx,
    );

    // Keeping the SAME reasonId on DRAFT update MUST SUCCEED even though isActive is now false
    const keptDraft = await slipsService.update(
      slip.id,
      {
        reasonId: penaltyReason.id,
        reason: 'Vi phạm quy trình — bổ sung ghi chú',
      },
      hrUser,
      auditCtx,
    );
    expect(keptDraft.reasonId).toBe(penaltyReason.id);
    expect(keptDraft.reason).toBe('Vi phạm quy trình — bổ sung ghi chú');

    // Switching to a DIFFERENT inactive reasonId -> 400
    await expect(
      slipsService.update(
        slip.id,
        { reasonId: inactivePenaltyReason.id },
        hrUser,
        auditCtx,
      ),
    ).rejects.toThrow(BadRequestException);

    // Changing slip type while keeping penaltyReason -> 400 (type mismatch)
    await expect(
      slipsService.update(
        slip.id,
        { type: 'POINT_BONUS', reasonId: penaltyReason.id },
        hrUser,
        auditCtx,
      ),
    ).rejects.toThrow(BadRequestException);

    // Changing slip type without clearing linked penaltyReason -> 400
    await expect(
      slipsService.update(slip.id, { type: 'POINT_BONUS' }, hrUser, auditCtx),
    ).rejects.toThrow(BadRequestException);

    // Unlinking reasonId with null succeeds
    const unlinked = await slipsService.update(
      slip.id,
      { reasonId: null, type: 'POINT_BONUS', reason: 'Thưởng tự nhập' },
      hrUser,
      auditCtx,
    );
    expect(unlinked.reasonId).toBeNull();
    expect(unlinked.reasonTemplate).toBeNull();
    expect(unlinked.type).toBe('POINT_BONUS');
  });
});
