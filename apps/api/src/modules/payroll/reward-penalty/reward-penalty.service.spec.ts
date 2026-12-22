import { vi } from 'vitest';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@nexus/database';
import { RequestUser } from '../../../common/decorators/current-user.decorator';
import { AuditContext, AuditService } from '../../../core/audit/audit.service';
import { NotificationService } from '../../../core/notification/notification.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { StorageCleanupService } from '../../../core/storage/storage-cleanup.service';
import { StorageService } from '../../../core/storage/storage.service';
import { PayslipSyncService } from '../payslips/payslip-sync.service';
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
    'payroll-adjustment:review',
    'payroll-adjustment:approve',
    'payroll-adjustment:collect',
  ],
  permissionScopes: {
    'payroll-adjustment:read': 'ALL',
    'payroll-adjustment:create': 'ALL',
    'payroll-adjustment:update': 'ALL',
    'payroll-adjustment:review': 'ALL',
    'payroll-adjustment:approve': 'ALL',
    'payroll-adjustment:collect': 'ALL',
  },
  employeeId: 'emp-hr',
};

const managerBranchA: RequestUser = {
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

const auditCtx: AuditContext = {
  actorId: 'user-hr',
  ip: '127.0.0.1',
  ua: 'jest-test',
};

function makeSlipRecord(overrides: Record<string, unknown> = {}) {
  const now = new Date('2026-12-04T09:30:00.000Z');
  return {
    id: 'slip-1',
    code: 'RP-202612-0001',
    branchId: 'branch-a',
    occurredAt: now,
    orderCode: 'DH-001',
    reason: 'Giao nhầm hàng',
    payrollMonth: '2026-12',
    type: 'WORK_PENALTY' as const,
    handling: 'PAYROLL_ADJUSTMENT' as const,
    status: 'DRAFT' as const,
    reportedById: 'user-hr',
    reviewerId: null,
    approvedById: null,
    canceledById: null,
    reportedAt: now,
    submittedAt: null,
    approvedAt: null,
    canceledAt: null,
    cancelReason: null,
    returnReason: null,
    createdAt: now,
    updatedAt: now,
    branch: { id: 'branch-a', code: 'HN1', name: 'Chi nhánh Hà Nội 1' },
    reportedBy: { id: 'user-hr', fullName: 'Nguyễn HR' },
    reviewer: null,
    approvedBy: null,
    canceledBy: null,
    lines: [
      {
        id: 'line-1',
        slipId: 'slip-1',
        employeeId: 'emp-1',
        amount: new Prisma.Decimal(150000),
        type: null,
        handling: null,
        note: 'Người đóng gói',
        settlementStatus: 'NONE' as const,
        collectedAt: null,
        collectedById: null,
        collectedBy: null,
        collectedNote: null,
        createdAt: now,
        updatedAt: now,
        employee: {
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Trần Văn A',
          workStatus: 'PERMANENT',
          userId: 'user-emp-1',
        },
      },
      {
        id: 'line-2',
        slipId: 'slip-1',
        employeeId: 'emp-2',
        amount: new Prisma.Decimal(250000),
        type: 'DAMAGE_SHIP_COMPENSATION' as const,
        handling: 'CASH_SETTLEMENT' as const,
        note: 'Thu tiền mặt tại quầy',
        settlementStatus: 'NONE' as const,
        collectedAt: null,
        collectedById: null,
        collectedBy: null,
        collectedNote: null,
        createdAt: now,
        updatedAt: now,
        employee: {
          id: 'emp-2',
          employeeNo: 'NV002',
          fullName: 'Lê Thị B',
          workStatus: 'PERMANENT',
          userId: 'user-emp-2',
        },
      },
    ],
    attachments: [
      {
        id: 'att-1',
        slipId: 'slip-1',
        storageKey: 'payroll/reward-penalty/proof-1.jpg',
        storageUploadId: 'upl-1',
        fileName: 'proof-1.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 20480,
        sortOrder: 0,
        uploadedById: 'user-hr',
        createdAt: now,
      },
    ],
    _count: { attachments: 1 },
    events: [
      {
        id: 'evt-1',
        slipId: 'slip-1',
        lineId: null,
        action: 'CREATED' as const,
        fromStatus: null,
        toStatus: 'DRAFT' as const,
        actorId: 'user-hr',
        actor: { id: 'user-hr', fullName: 'Nguyễn HR' },
        reason: null,
        metadata: { totalAmount: 400000, lineCount: 2 },
        createdAt: now,
      },
    ],
    ...overrides,
  };
}

function createHarness() {
  const tx = {
    $queryRaw: vi.fn(),
    branch: { findUnique: vi.fn() },
    employee: { findMany: vi.fn() },
    storageUpload: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    rewardPenaltySlip: {
      create: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    rewardPenaltyLine: {
      deleteMany: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    rewardPenaltyAttachment: {
      deleteMany: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
    },
    rewardPenaltySlipEvent: {
      create: vi.fn(),
    },
    timesheetPeriod: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
  };

  const prisma = {
    $transaction: vi.fn((fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    branch: { findUnique: vi.fn() },
    employee: { findMany: vi.fn() },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    storageUpload: { findUnique: vi.fn() },
    timesheetPeriod: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    rewardPenaltySlip: {
      count: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    rewardPenaltyLine: {
      findMany: vi.fn(),
    },
  };

  const audit = {
    record: vi.fn().mockResolvedValue(undefined),
  };

  const storage = {
    buildKey: vi.fn((folder: string, name: string) => `${folder}/uuid-${name}`),
    presignedUpload: vi.fn().mockResolvedValue({
      url: 'http://localhost:4100/api/v1/storage/upload?key=signed',
      key: 'payroll/reward-penalty/uuid-proof.jpg',
      expiresIn: 300,
    }),
    presignedDownload: vi.fn(
      async (key: string) =>
        `http://localhost:4100/api/v1/storage/download?key=${encodeURIComponent(key)}`,
    ),
  };

  const storageCleanup = {
    enqueueMany: vi.fn().mockResolvedValue(undefined),
  };

  const notifications = {
    notifyUser: vi.fn().mockResolvedValue(undefined),
  };

  const payslipSync = {
    assertPayrollMonthEditableForEmployees: vi.fn().mockResolvedValue(undefined),
    markNeedsRecalc: vi.fn().mockResolvedValue(1),
  };

  const service = new RewardPenaltyService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    storage as unknown as StorageService,
    storageCleanup as unknown as StorageCleanupService,
    notifications as unknown as NotificationService,
    payslipSync as unknown as PayslipSyncService,
  );

  return { service, prisma, tx, audit, storage, storageCleanup, notifications, payslipSync };
}

describe('RewardPenaltyService', () => {
  describe('create & atomic code generation & inactive warnings', () => {
    it('generates atomic RP-YYYYMM-0001 code, creates multi-employee slip, records audit, and returns INACTIVE_EMPLOYEE warning', async () => {
      const { service, prisma, tx, audit } = createHarness();

      prisma.branch.findUnique.mockResolvedValue({ id: 'branch-a' });
      prisma.employee.findMany.mockResolvedValue([
        {
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Trần Văn A',
          workStatus: 'PERMANENT',
          primaryBranchId: 'branch-a',
          branchAssignments: [],
        },
        {
          id: 'emp-2',
          employeeNo: 'NV002',
          fullName: 'Lê Thị B',
          workStatus: 'INACTIVE',
          primaryBranchId: 'branch-a',
          branchAssignments: [],
        },
      ]);
      tx.$queryRaw.mockResolvedValue([{ lastSeq: 7 }]);
      tx.rewardPenaltySlip.create.mockResolvedValue({ id: 'slip-1' });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValue(
        makeSlipRecord({ code: 'RP-202612-0007' }),
      );

      const result = await service.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-04T09:30:00+07:00',
          payrollMonth: '2026-12',
          type: 'WORK_PENALTY',
          handling: 'PAYROLL_ADJUSTMENT',
          reason: 'Giao nhầm hàng',
          lines: [
            { employeeId: 'emp-1', amount: 150000 },
            { employeeId: 'emp-2', amount: 250000, handling: 'CASH_SETTLEMENT' },
          ],
        },
        hrUser,
        auditCtx,
      );

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      const createArg = tx.rewardPenaltySlip.create.mock.calls[0][0];
      expect(createArg.data.code).toMatch(/^RP-\d{6}-0007$/);
      expect(createArg.data.events.create.action).toBe('CREATED');
      expect(result.scopeView).toBe('FULL');
      expect(result.totalAmount).toBe(400000);
      expect(result.lineCount).toBe(2);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings?.[0]).toMatchObject({
        code: 'INACTIVE_EMPLOYEE',
        employeeId: 'emp-2',
        workStatus: 'INACTIVE',
      });
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CREATE',
          entity: 'RewardPenaltySlip',
          entityId: 'slip-1',
        }),
      );
    });

    it('rejects SELF-scoped employee attempting to create a slip with 403', async () => {
      const { service } = createHarness();
      await expect(
        service.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-12-04T09:30:00+07:00',
            payrollMonth: '2026-12',
            type: 'WORK_PENALTY',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'Tự tạo',
            lines: [{ employeeId: 'emp-1', amount: 50000 }],
          },
          employeeSelfUser,
          auditCtx,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects manager (BRANCH) when any employee is outside slip branch, but allows inactive employee belonging to managed branch', async () => {
      const { service, prisma, tx } = createHarness();

      prisma.branch.findUnique.mockResolvedValue({ id: 'branch-a' });
      prisma.employee.findMany.mockResolvedValueOnce([
        {
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Trần Văn A',
          workStatus: 'PERMANENT',
          primaryBranchId: 'branch-a',
          branchAssignments: [],
        },
        {
          id: 'emp-other',
          employeeNo: 'NV099',
          fullName: 'Nhân viên nhánh B',
          workStatus: 'PERMANENT',
          primaryBranchId: 'branch-b',
          branchAssignments: [],
        },
      ]);

      await expect(
        service.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-12-04T09:30:00+07:00',
            payrollMonth: '2026-12',
            type: 'WORK_PENALTY',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'Sai quy trình',
            lines: [
              { employeeId: 'emp-1', amount: 100000 },
              { employeeId: 'emp-other', amount: 100000 },
            ],
          },
          managerBranchA,
          auditCtx,
        ),
      ).rejects.toThrow(ForbiddenException);

      // Now test inactive employee who belonged to branch-a via branchAssignments
      prisma.employee.findMany.mockResolvedValueOnce([
        {
          id: 'emp-inactive',
          employeeNo: 'NV010',
          fullName: 'Nhân viên đã nghỉ',
          workStatus: 'INACTIVE',
          primaryBranchId: null,
          branchAssignments: [
            {
              branchId: 'branch-a',
              effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
              effectiveTo: new Date('2026-11-30T00:00:00.000Z'),
            },
          ],
        },
      ]);
      tx.$queryRaw.mockResolvedValue([{ lastSeq: 1 }]);
      tx.rewardPenaltySlip.create.mockResolvedValue({ id: 'slip-inactive' });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValue(
        makeSlipRecord({ id: 'slip-inactive' }),
      );

      const created = await service.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-04T09:30:00+07:00',
          payrollMonth: '2026-12',
          type: 'WORK_PENALTY',
          handling: 'PAYROLL_ADJUSTMENT',
          reason: 'Quyết toán sau nghỉ việc',
          lines: [{ employeeId: 'emp-inactive', amount: 100000 }],
        },
        managerBranchA,
        auditCtx,
      );

      expect(created.id).toBe('slip-inactive');
      expect(created.warnings?.[0]?.code).toBe('INACTIVE_EMPLOYEE');
    });
  });

  describe('update (editable unless canceled, pending collection or settled)', () => {
    it('allows editing PENDING_REVIEW slip and keeps its status', async () => {
      const { service, prisma, tx } = createHarness();
      tx.rewardPenaltySlip.findUnique.mockResolvedValue(
        makeSlipRecord({ status: 'PENDING_REVIEW' }),
      );
      tx.employee.findMany.mockResolvedValue(
        ['emp-1', 'emp-2'].map((id) => ({
          id,
          employeeNo: id,
          fullName: id,
          workStatus: 'PERMANENT',
          primaryBranchId: 'branch-a',
          branchAssignments: [],
        })),
      );
      tx.rewardPenaltySlip.updateMany.mockResolvedValue({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValue(
        makeSlipRecord({ status: 'PENDING_REVIEW', reason: 'Sửa khi chờ duyệt' }),
      );

      const updated = await service.update(
        'slip-1',
        { reason: 'Sửa khi chờ duyệt' },
        hrUser,
        auditCtx,
      );

      expect(tx.rewardPenaltySlip.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'slip-1', status: 'PENDING_REVIEW' } }),
      );
      expect(tx.rewardPenaltySlipEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            fromStatus: 'PENDING_REVIEW',
            toStatus: 'PENDING_REVIEW',
          }),
        }),
      );
      expect(updated.status).toBe('PENDING_REVIEW');
    });

    it('allows Quản lý trở lên (scope ALL) to edit an APPROVED slip, re-normalizes settlement and recalcs payslip', async () => {
      const { service, prisma, tx, payslipSync } = createHarness();
      tx.rewardPenaltySlip.findUnique.mockResolvedValue(makeSlipRecord({ status: 'APPROVED' }));
      tx.rewardPenaltySlip.updateMany.mockResolvedValue({ count: 1 });
      tx.employee.findMany.mockResolvedValue(
        ['emp-1', 'emp-2'].map((id) => ({
          id,
          employeeNo: id,
          fullName: id,
          workStatus: 'PERMANENT',
          primaryBranchId: 'branch-a',
          branchAssignments: [],
        })),
      );
      tx.rewardPenaltyLine.findMany.mockResolvedValue([
        { id: 'line-1', handling: null },
        { id: 'line-2', handling: 'CASH_SETTLEMENT' },
      ]);
      prisma.rewardPenaltySlip.findUnique.mockResolvedValue(
        makeSlipRecord({ status: 'APPROVED', reason: 'Sửa sau duyệt' }),
      );

      const updated = await service.update('slip-1', { reason: 'Sửa sau duyệt' }, hrUser, auditCtx);

      expect(updated.status).toBe('APPROVED');
      expect(tx.rewardPenaltySlip.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'slip-1', status: 'APPROVED' } }),
      );
      expect(payslipSync.assertPayrollMonthEditableForEmployees).toHaveBeenCalled();
      expect(tx.rewardPenaltyLine.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: { in: ['line-2'] }, slipId: 'slip-1' },
          data: expect.objectContaining({ settlementStatus: 'PENDING_COLLECTION' }),
        }),
      );
      expect(payslipSync.markNeedsRecalc).toHaveBeenCalledWith(
        expect.arrayContaining(['emp-1']),
        ['2026-12'],
        'reward-penalty:update-approved',
      );
    });

    it('allows a branch manager (scope BRANCH) to edit an APPROVED slip of their branch', async () => {
      const { service, prisma, tx } = createHarness();
      tx.rewardPenaltySlip.findUnique.mockResolvedValue(makeSlipRecord({ status: 'APPROVED' }));
      tx.rewardPenaltySlip.updateMany.mockResolvedValue({ count: 1 });
      tx.employee.findMany.mockResolvedValue(
        ['emp-1', 'emp-2'].map((id) => ({
          id,
          employeeNo: id,
          fullName: id,
          workStatus: 'PERMANENT',
          primaryBranchId: 'branch-a',
          branchAssignments: [],
        })),
      );
      prisma.rewardPenaltySlip.findUnique.mockResolvedValue(makeSlipRecord({ status: 'APPROVED' }));

      await expect(
        service.update('slip-1', { reason: 'Quản lý CN sửa' }, managerBranchA, auditCtx),
      ).resolves.toMatchObject({ status: 'APPROVED' });
    });

    it.each([
      ['CANCELED', makeSlipRecord({ status: 'CANCELED' })],
      [
        'PENDING_COLLECTION',
        makeSlipRecord({
          status: 'APPROVED',
          handling: 'CASH_SETTLEMENT',
          lines: makeSlipRecord().lines.map((line) => ({
            ...line,
            settlementStatus: 'PENDING_COLLECTION',
          })),
        }),
      ],
      [
        'SETTLED',
        makeSlipRecord({
          status: 'APPROVED',
          handling: 'CASH_SETTLEMENT',
          lines: makeSlipRecord().lines.map((line) => ({ ...line, settlementStatus: 'SETTLED' })),
        }),
      ],
    ])('rejects editing a %s slip with 409 Conflict', async (_label, record) => {
      const { service, tx } = createHarness();
      tx.rewardPenaltySlip.findUnique.mockResolvedValue(record);

      await expect(service.update('slip-1', { reason: 'Sửa' }, hrUser, auditCtx)).rejects.toThrow(
        ConflictException,
      );
      expect(tx.rewardPenaltySlip.updateMany).not.toHaveBeenCalled();
    });

    it('rejects update for a lower role (read-only) and a user without payroll-adjustment permission', async () => {
      const { service, tx } = createHarness();
      const noPermissionUser: RequestUser = {
        id: 'user-none',
        email: 'none@demo.local',
        roles: ['employee'],
        permissions: [],
        employeeId: 'emp-none',
      };

      await expect(
        service.update('slip-1', { reason: 'Sửa' }, employeeSelfUser, auditCtx),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.update('slip-1', { reason: 'Sửa' }, noPermissionUser, auditCtx),
      ).rejects.toThrow(ForbiddenException);
      expect(tx.rewardPenaltySlip.findUnique).not.toHaveBeenCalled();
    });

    it('rejects changing employeeId on an existing line id with 400 BadRequest', async () => {
      const { service, tx } = createHarness();
      tx.rewardPenaltySlip.findUnique.mockResolvedValue(makeSlipRecord());

      await expect(
        service.update(
          'slip-1',
          {
            lines: [{ id: 'line-1', employeeId: 'emp-999', amount: 150000 }],
          },
          hrUser,
          auditCtx,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('keeps slip code unchanged when payrollMonth changes in DRAFT and enqueues removed attachments', async () => {
      const { service, prisma, tx, storageCleanup } = createHarness();
      tx.rewardPenaltySlip.findUnique.mockResolvedValue(makeSlipRecord());
      tx.employee.findMany.mockResolvedValue([
        {
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Trần Văn A',
          workStatus: 'PERMANENT',
          primaryBranchId: 'branch-a',
          branchAssignments: [],
        },
        {
          id: 'emp-2',
          employeeNo: 'NV002',
          fullName: 'Lê Thị B',
          workStatus: 'PERMANENT',
          primaryBranchId: 'branch-a',
          branchAssignments: [],
        },
      ]);
      tx.rewardPenaltySlip.updateMany.mockResolvedValue({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValue(
        makeSlipRecord({ payrollMonth: '2027-01', code: 'RP-202612-0001' }),
      );

      const updated = await service.update(
        'slip-1',
        {
          payrollMonth: '2027-01',
          attachments: [],
        },
        hrUser,
        auditCtx,
      );

      expect(tx.rewardPenaltySlip.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'slip-1', status: 'DRAFT' },
          data: expect.objectContaining({ payrollMonth: '2027-01' }),
        }),
      );
      expect(tx.rewardPenaltySlip.updateMany.mock.calls[0][0].data.code).toBeUndefined();
      expect(updated.code).toBe('RP-202612-0001');
      expect(storageCleanup.enqueueMany).toHaveBeenCalledWith(
        ['payroll/reward-penalty/proof-1.jpg'],
        expect.any(String),
        hrUser.id,
      );
    });
  });

  describe('workflow transitions (submit -> return -> approve -> mark-collected -> cancel)', () => {
    it('handles DRAFT -> PENDING_REVIEW -> RETURNED -> APPROVED -> LINE_SETTLED and 409 race conditions', async () => {
      const { service, prisma, tx } = createHarness();

      // 1. Submit (DRAFT -> PENDING_REVIEW)
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        status: 'DRAFT',
        _count: { lines: 2 },
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({ status: 'PENDING_REVIEW' }),
      );

      const submitted = await service.submit(
        'slip-1',
        { note: 'Gửi duyệt' },
        managerBranchA,
        auditCtx,
      );
      expect(submitted.status).toBe('PENDING_REVIEW');

      // 2. Return (PENDING_REVIEW -> DRAFT)
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        status: 'PENDING_REVIEW',
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({ status: 'DRAFT', returnReason: 'Thiếu mã đơn' }),
      );

      const returned = await service.returnToDraft(
        'slip-1',
        { reason: 'Thiếu mã đơn' },
        managerBranchA,
        auditCtx,
      );
      expect(returned.status).toBe('DRAFT');
      expect(returned.returnReason).toBe('Thiếu mã đơn');

      // 3. Approve by manager (BRANCH) sets CASH_SETTLEMENT line to PENDING_COLLECTION and PAYROLL_ADJUSTMENT to NONE
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        payrollMonth: '2026-12',
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'PENDING_REVIEW',
        reviewerId: null,
        lines: [
          { id: 'line-1', handling: null },
          { id: 'line-2', handling: 'CASH_SETTLEMENT' },
        ],
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({
          status: 'APPROVED',
          lines: [
            makeSlipRecord().lines[0],
            { ...makeSlipRecord().lines[1], settlementStatus: 'PENDING_COLLECTION' },
          ],
        }),
      );

      const approved = await service.approve(
        'slip-1',
        { note: 'Duyệt luôn' },
        managerBranchA,
        auditCtx,
      );
      expect(approved.status).toBe('APPROVED');
      expect(approved.displayStatus).toBe('PENDING_COLLECTION');
      expect(tx.rewardPenaltyLine.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: { in: ['line-2'] }, slipId: 'slip-1' },
          data: expect.objectContaining({ settlementStatus: 'PENDING_COLLECTION' }),
        }),
      );

      // 4. Mark collected by caller with ONLY collect permission
      const collectorOnlyUser: RequestUser = {
        id: 'user-collector',
        email: 'collect@demo.local',
        roles: ['cashier'],
        permissions: ['payroll-adjustment:collect'],
        permissionScopes: { 'payroll-adjustment:collect': 'ALL' },
      };
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'APPROVED',
        lines: [
          {
            id: 'line-2',
            employeeId: 'emp-2',
            amount: new Prisma.Decimal(250000),
            handling: 'CASH_SETTLEMENT',
            settlementStatus: 'PENDING_COLLECTION',
          },
        ],
      });
      tx.rewardPenaltyLine.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({
          status: 'APPROVED',
          lines: [
            makeSlipRecord().lines[0],
            { ...makeSlipRecord().lines[1], settlementStatus: 'SETTLED' },
          ],
        }),
      );

      const collected = await service.markLineCollected(
        'slip-1',
        'line-2',
        { note: 'Đã thu đủ tại quầy' },
        collectorOnlyUser,
        auditCtx,
      );
      expect(collected.displayStatus).toBe('APPROVED');

      // 5. Race condition on markLineCollected (count === 0 -> 409)
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'APPROVED',
        lines: [
          {
            id: 'line-2',
            employeeId: 'emp-2',
            amount: new Prisma.Decimal(250000),
            handling: 'CASH_SETTLEMENT',
            settlementStatus: 'PENDING_COLLECTION',
          },
        ],
      });
      tx.rewardPenaltyLine.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        service.markLineCollected('slip-1', 'line-2', {}, collectorOnlyUser, auditCtx),
      ).rejects.toThrow(ConflictException);
    });

    it('enforces cancel rules: APPROVED only by admin with mandatory reason and no SETTLED lines', async () => {
      const { service, prisma, tx } = createHarness();

      // HR trying to cancel APPROVED -> 403
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        status: 'APPROVED',
        lines: [{ id: 'line-1', settlementStatus: 'NONE' }],
      });
      await expect(
        service.cancel('slip-1', { reason: 'HR muốn hủy' }, hrUser, auditCtx),
      ).rejects.toThrow(ForbiddenException);

      // Admin canceling APPROVED without reason -> 400
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        status: 'APPROVED',
        lines: [{ id: 'line-1', settlementStatus: 'NONE' }],
      });
      await expect(service.cancel('slip-1', { reason: 'ab' }, adminUser, auditCtx)).rejects.toThrow(
        BadRequestException,
      );

      // Admin canceling APPROVED with a SETTLED line -> 409
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        status: 'APPROVED',
        lines: [
          { id: 'line-1', settlementStatus: 'NONE' },
          { id: 'line-2', settlementStatus: 'SETTLED' },
        ],
      });
      await expect(
        service.cancel('slip-1', { reason: 'Nhập sai số tiền' }, adminUser, auditCtx),
      ).rejects.toThrow(ConflictException);

      // Admin canceling APPROVED with only PENDING_COLLECTION -> succeeds and resets to NONE
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        status: 'APPROVED',
        lines: [{ id: 'line-2', settlementStatus: 'PENDING_COLLECTION' }],
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({ status: 'CANCELED', cancelReason: 'Nhập sai số tiền' }),
      );

      const canceled = await service.cancel(
        'slip-1',
        { reason: 'Nhập sai số tiền' },
        adminUser,
        auditCtx,
      );
      expect(canceled.status).toBe('CANCELED');
      expect(tx.rewardPenaltyLine.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { slipId: 'slip-1', settlementStatus: 'PENDING_COLLECTION' },
          data: expect.objectContaining({ settlementStatus: 'NONE' }),
        }),
      );
    });
  });

  describe('SELF redaction (list & detail)', () => {
    it('omits totalAmount, lineCount, linesPreview in SELF list and computes displayStatus strictly from myLine', async () => {
      const { service, prisma } = createHarness();

      // Reject requesting another employeeId
      await expect(service.list({ employeeId: 'emp-2' }, employeeSelfUser)).rejects.toThrow(
        ForbiddenException,
      );

      const slip = makeSlipRecord({
        status: 'APPROVED',
        lines: [
          {
            ...makeSlipRecord().lines[0],
            employeeId: 'emp-1',
            handling: 'PAYROLL_ADJUSTMENT',
            settlementStatus: 'NONE',
          },
          {
            ...makeSlipRecord().lines[1],
            employeeId: 'emp-2',
            handling: 'CASH_SETTLEMENT',
            settlementStatus: 'PENDING_COLLECTION',
          },
        ],
      });
      prisma.rewardPenaltySlip.count.mockResolvedValue(1);
      prisma.rewardPenaltySlip.findMany.mockResolvedValue([slip]);

      const res = await service.list({ payrollMonth: '2026-12' }, employeeSelfUser);
      expect(res.items).toHaveLength(1);
      const item = res.items[0];
      expect(item.scopeView).toBe('SELF');
      expect('totalAmount' in item).toBe(false);
      expect('lineCount' in item).toBe(false);
      expect('linesPreview' in item).toBe(false);
      // Even though emp-2 has PENDING_COLLECTION, emp-1 only sees APPROVED from their own line!
      expect(item.displayStatus).toBe('APPROVED');
      if (item.scopeView === 'SELF') {
        expect(item.myLine.employeeId).toBe('emp-1');
        expect(item.myLine.amount).toBe(150000);
      }
    });

    it('redacts detail for SELF: omits totalAmount/lineCount, filters lines and line-specific auditHistory, and blocks non-member with 403', async () => {
      const { service, prisma } = createHarness();
      const now = new Date('2026-12-04T09:30:00.000Z');

      const slip = makeSlipRecord({
        status: 'APPROVED',
        events: [
          {
            id: 'evt-1',
            slipId: 'slip-1',
            lineId: null,
            action: 'APPROVED',
            fromStatus: 'PENDING_REVIEW',
            toStatus: 'APPROVED',
            actorId: 'user-hr',
            actor: { id: 'user-hr', fullName: 'Nguyễn HR' },
            reason: null,
            metadata: { cashLineCount: 1 },
            createdAt: now,
          },
          {
            id: 'evt-other-line',
            slipId: 'slip-1',
            lineId: 'line-2',
            action: 'LINE_SETTLED',
            fromStatus: 'APPROVED',
            toStatus: 'APPROVED',
            actorId: 'user-hr',
            actor: { id: 'user-hr', fullName: 'Nguyễn HR' },
            reason: 'Thu của người khác',
            metadata: { employeeId: 'emp-2', amount: 250000 },
            createdAt: now,
          },
          {
            id: 'evt-my-line',
            slipId: 'slip-1',
            lineId: 'line-1',
            action: 'LINE_SETTLED',
            fromStatus: 'APPROVED',
            toStatus: 'APPROVED',
            actorId: 'user-hr',
            actor: { id: 'user-hr', fullName: 'Nguyễn HR' },
            reason: 'Của mình',
            metadata: { employeeId: 'emp-1', amount: 150000 },
            createdAt: now,
          },
        ],
      });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValue(slip);

      const detail = await service.getById('slip-1', employeeSelfUser);
      expect(detail.scopeView).toBe('SELF');
      expect('totalAmount' in detail).toBe(false);
      expect('lineCount' in detail).toBe(false);
      expect(detail.lines).toHaveLength(1);
      expect(detail.lines[0].employeeId).toBe('emp-1');
      expect(detail.auditHistory.map((e) => e.id)).toEqual(['evt-1', 'evt-my-line']);
      expect('metadata' in detail.auditHistory[0]).toBe(false);
      expect(detail.attachments[0].downloadUrl).toContain('download?key=');

      // Non-member employee gets 403
      const outsider: RequestUser = { ...employeeSelfUser, employeeId: 'emp-999' };
      await expect(service.getById('slip-1', outsider)).rejects.toThrow(ForbiddenException);
    });
  });

  describe('summary (summarizeForPayroll & getPayrollSummaryByMonth)', () => {
    it('separates PAYROLL_ADJUSTMENT, CASH_SETTLEMENT (pending vs settled), and WAIVED strictly for APPROVED slips', async () => {
      const { service, prisma } = createHarness();

      prisma.rewardPenaltyLine.findMany.mockResolvedValue([
        {
          employeeId: 'emp-1',
          amount: new Prisma.Decimal(300000),
          type: null,
          handling: null,
          settlementStatus: 'NONE',
          slip: { type: 'POINT_BONUS', handling: 'PAYROLL_ADJUSTMENT' },
          employee: { id: 'emp-1', employeeNo: 'NV001', fullName: 'Trần Văn A' },
        },
        {
          employeeId: 'emp-1',
          amount: new Prisma.Decimal(100000),
          type: 'OTHER_BONUS',
          handling: 'PAYROLL_ADJUSTMENT',
          settlementStatus: 'NONE',
          slip: { type: 'POINT_BONUS', handling: 'PAYROLL_ADJUSTMENT' },
          employee: { id: 'emp-1', employeeNo: 'NV001', fullName: 'Trần Văn A' },
        },
        {
          employeeId: 'emp-1',
          amount: new Prisma.Decimal(120000),
          type: null,
          handling: null,
          settlementStatus: 'NONE',
          slip: { type: 'WORK_PENALTY', handling: 'PAYROLL_ADJUSTMENT' },
          employee: { id: 'emp-1', employeeNo: 'NV001', fullName: 'Trần Văn A' },
        },
        {
          employeeId: 'emp-1',
          amount: new Prisma.Decimal(80000),
          type: 'DAMAGE_SHIP_COMPENSATION',
          handling: 'PAYROLL_ADJUSTMENT',
          settlementStatus: 'NONE',
          slip: { type: 'WORK_PENALTY', handling: 'PAYROLL_ADJUSTMENT' },
          employee: { id: 'emp-1', employeeNo: 'NV001', fullName: 'Trần Văn A' },
        },
        {
          employeeId: 'emp-1',
          amount: new Prisma.Decimal(50000),
          type: 'OTHER_DEDUCTION',
          handling: 'PAYROLL_ADJUSTMENT',
          settlementStatus: 'NONE',
          slip: { type: 'WORK_PENALTY', handling: 'PAYROLL_ADJUSTMENT' },
          employee: { id: 'emp-1', employeeNo: 'NV001', fullName: 'Trần Văn A' },
        },
        {
          employeeId: 'emp-1',
          amount: new Prisma.Decimal(200000),
          type: 'DAMAGE_SHIP_COMPENSATION',
          handling: 'CASH_SETTLEMENT',
          settlementStatus: 'PENDING_COLLECTION',
          slip: { type: 'DAMAGE_SHIP_COMPENSATION', handling: 'CASH_SETTLEMENT' },
          employee: { id: 'emp-1', employeeNo: 'NV001', fullName: 'Trần Văn A' },
        },
        {
          employeeId: 'emp-1',
          amount: new Prisma.Decimal(150000),
          type: 'WORK_PENALTY',
          handling: 'CASH_SETTLEMENT',
          settlementStatus: 'SETTLED',
          slip: { type: 'WORK_PENALTY', handling: 'CASH_SETTLEMENT' },
          employee: { id: 'emp-1', employeeNo: 'NV001', fullName: 'Trần Văn A' },
        },
        {
          employeeId: 'emp-1',
          amount: new Prisma.Decimal(90000),
          type: 'WORK_PENALTY',
          handling: 'WAIVED',
          settlementStatus: 'NONE',
          slip: { type: 'WORK_PENALTY', handling: 'WAIVED' },
          employee: { id: 'emp-1', employeeNo: 'NV001', fullName: 'Trần Văn A' },
        },
      ]);

      const summary = await service.summarizeForPayroll({ payrollMonth: '2026-12' }, hrUser);
      expect(prisma.rewardPenaltyLine.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            slip: expect.objectContaining({ status: 'APPROVED', payrollMonth: '2026-12' }),
          }),
        }),
      );
      expect(summary.items).toHaveLength(1);
      const emp = summary.items[0];
      expect(emp.payrollAdjustment).toEqual({
        pointBonus: 300000,
        otherBonus: 100000,
        workPenalty: 120000,
        damageShipCompensation: 80000,
        otherDeduction: 50000,
        totalBonus: 400000,
        totalPenalty: 250000,
        netAdjustment: 150000,
        lineCount: 5,
      });
      expect(emp.cashSettlement).toEqual({
        totalBonus: 0,
        totalPenalty: 350000,
        pendingBonus: 0,
        pendingPenalty: 200000,
        settledBonus: 0,
        settledPenalty: 150000,
        lineCount: 2,
      });
      expect(emp.waived).toEqual({
        totalBonus: 0,
        totalPenalty: 90000,
        lineCount: 1,
      });

      // Phase 3 internal hook returns same shape
      const internal = await service.getPayrollSummaryByMonth('2026-12', ['emp-1']);
      expect(internal.items[0].payrollAdjustment.netAdjustment).toBe(150000);
    });

    it('blocks SELF summary for another employeeId and auto-filters SELF when omitted', async () => {
      const { service, prisma } = createHarness();
      prisma.rewardPenaltyLine.findMany.mockResolvedValue([]);

      await expect(
        service.summarizeForPayroll(
          { payrollMonth: '2026-12', employeeId: 'emp-2' },
          employeeSelfUser,
        ),
      ).rejects.toThrow(ForbiddenException);

      await service.summarizeForPayroll({ payrollMonth: '2026-12' }, employeeSelfUser);
      expect(prisma.rewardPenaltyLine.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ employeeId: 'emp-1' }),
        }),
      );
    });
  });

  describe('Part C — StorageUpload claim lifecycle & StorageCleanupService', () => {
    it('presigns allowed image uploads and rejects invalid MIME type or >5MB size', async () => {
      const { service, prisma, storage } = createHarness();
      prisma.storageUpload.findUnique.mockResolvedValue({ id: 'upl-100' });

      const res = await service.presignUpload(
        { fileName: 'evidence photo.png', mimeType: 'image/png', sizeBytes: 1024 * 500 },
        hrUser,
      );
      expect(storage.buildKey).toHaveBeenCalledWith('payroll/reward-penalty', 'evidence_photo.png');
      expect(storage.presignedUpload).toHaveBeenCalledTimes(1);
      expect(res.storageUploadId).toBe('upl-100');
      expect(res.maxAttachmentsPerSlip).toBe(5);
      expect(res.maxFileSizeBytes).toBe(5 * 1024 * 1024);

      await expect(
        service.presignUpload(
          {
            fileName: 'doc.pdf',
            mimeType: 'application/pdf' as never,
            sizeBytes: 1024,
          },
          hrUser,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.presignUpload(
          { fileName: 'huge.jpg', mimeType: 'image/jpeg', sizeBytes: 5 * 1024 * 1024 + 1 },
          hrUser,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('claims StorageUpload.claimedAt on create and blocks hijacking already-claimed or missing uploads', async () => {
      const { service, prisma, tx } = createHarness();
      const baseEmployees = [
        {
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Trần Văn A',
          workStatus: 'PERMANENT',
          primaryBranchId: 'branch-a',
          branchAssignments: [],
        },
      ];
      prisma.branch.findUnique.mockResolvedValue({ id: 'branch-a' });
      prisma.employee.findMany.mockResolvedValue(baseEmployees);

      // 1. Valid fresh upload -> claimed atomically
      tx.$queryRaw.mockResolvedValueOnce([{ lastSeq: 2 }]);
      tx.storageUpload.findMany.mockResolvedValueOnce([
        {
          id: 'upl-fresh-1',
          key: 'payroll/reward-penalty/fresh-1.jpg',
          claimedAt: null,
          deletedAt: null,
        },
      ]);
      tx.storageUpload.updateMany.mockResolvedValueOnce({ count: 1 });
      tx.rewardPenaltySlip.create.mockResolvedValueOnce({ id: 'slip-att' });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(makeSlipRecord({ id: 'slip-att' }));

      await service.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-04T09:30:00+07:00',
          payrollMonth: '2026-12',
          type: 'WORK_PENALTY',
          handling: 'PAYROLL_ADJUSTMENT',
          reason: 'Có ảnh bằng chứng',
          lines: [{ employeeId: 'emp-1', amount: 100000 }],
          attachments: [
            {
              storageKey: 'payroll/reward-penalty/fresh-1.jpg',
              fileName: 'fresh-1.jpg',
              mimeType: 'image/jpeg',
              sizeBytes: 20480,
            },
          ],
        },
        hrUser,
        auditCtx,
      );

      expect(tx.storageUpload.updateMany).toHaveBeenCalledWith({
        where: {
          id: { in: ['upl-fresh-1'] },
          claimedAt: null,
          deletedAt: null,
        },
        data: { claimedAt: expect.any(Date), lockedAt: null },
      });
      expect(tx.rewardPenaltySlip.create.mock.calls[0][0].data.attachments.create[0]).toMatchObject(
        {
          storageKey: 'payroll/reward-penalty/fresh-1.jpg',
          storageUploadId: 'upl-fresh-1',
        },
      );

      // 2. Reuse storageKey already claimed by another slip -> 409 Conflict
      tx.$queryRaw.mockResolvedValueOnce([{ lastSeq: 3 }]);
      tx.storageUpload.findMany.mockResolvedValueOnce([
        {
          id: 'upl-fresh-1',
          key: 'payroll/reward-penalty/fresh-1.jpg',
          claimedAt: new Date('2026-12-04T09:00:00.000Z'),
          deletedAt: null,
        },
      ]);

      await expect(
        service.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-12-04T09:30:00+07:00',
            payrollMonth: '2026-12',
            type: 'WORK_PENALTY',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'Cố tình dùng lại ảnh của phiếu khác',
            lines: [{ employeeId: 'emp-1', amount: 100000 }],
            attachments: [
              {
                storageKey: 'payroll/reward-penalty/fresh-1.jpg',
                fileName: 'fresh-1.jpg',
                mimeType: 'image/jpeg',
                sizeBytes: 20480,
              },
            ],
          },
          hrUser,
          auditCtx,
        ),
      ).rejects.toThrow(ConflictException);

      // 3. Unknown / never-presigned storageKey -> 400 BadRequest
      tx.$queryRaw.mockResolvedValueOnce([{ lastSeq: 4 }]);
      tx.storageUpload.findMany.mockResolvedValueOnce([]);

      await expect(
        service.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-12-04T09:30:00+07:00',
            payrollMonth: '2026-12',
            type: 'WORK_PENALTY',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'Key giả mạo',
            lines: [{ employeeId: 'emp-1', amount: 100000 }],
            attachments: [
              {
                storageKey: 'payroll/reward-penalty/forged.jpg',
                fileName: 'forged.jpg',
                mimeType: 'image/jpeg',
                sizeBytes: 20480,
              },
            ],
          },
          hrUser,
          auditCtx,
        ),
      ).rejects.toThrow(BadRequestException);

      // 4. >5 attachments or wrong prefix -> 400 BadRequest
      await expect(
        service.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-12-04T09:30:00+07:00',
            payrollMonth: '2026-12',
            type: 'WORK_PENALTY',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'Quá số lượng ảnh',
            lines: [{ employeeId: 'emp-1', amount: 100000 }],
            attachments: Array.from({ length: 6 }, (_, idx) => ({
              storageKey: `payroll/reward-penalty/f-${idx}.jpg`,
              fileName: `f-${idx}.jpg`,
              mimeType: 'image/jpeg',
              sizeBytes: 1024,
            })),
          },
          hrUser,
          auditCtx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-12-04T09:30:00+07:00',
            payrollMonth: '2026-12',
            type: 'WORK_PENALTY',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'Sai prefix',
            lines: [{ employeeId: 'emp-1', amount: 100000 }],
            attachments: [
              {
                storageKey: 'avatars/user-1/pic.jpg',
                fileName: 'pic.jpg',
                mimeType: 'image/jpeg',
                sizeBytes: 1024,
              },
            ],
          },
          hrUser,
          auditCtx,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('enqueues DRAFT attachments for cleanup on DRAFT cancel, but retains attachments on PENDING_REVIEW/APPROVED cancel', async () => {
      const { service, prisma, tx, storageCleanup } = createHarness();

      // 1. Cancel DRAFT with 2 attachments -> deletes attachment rows & enqueues keys after commit
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-draft',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        status: 'DRAFT',
        lines: [{ id: 'line-1', settlementStatus: 'NONE' }],
        attachments: [
          { storageKey: 'payroll/reward-penalty/draft-a.jpg' },
          { storageKey: 'payroll/reward-penalty/draft-b.png' },
        ],
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({ id: 'slip-draft', status: 'CANCELED', attachments: [] }),
      );

      await service.cancel('slip-draft', { reason: 'Hủy bản nháp' }, hrUser, auditCtx);

      expect(tx.rewardPenaltyAttachment.deleteMany).toHaveBeenCalledWith({
        where: { slipId: 'slip-draft' },
      });
      expect(storageCleanup.enqueueMany).toHaveBeenCalledWith(
        ['payroll/reward-penalty/draft-a.jpg', 'payroll/reward-penalty/draft-b.png'],
        'Canceled DRAFT reward-penalty slip',
        hrUser.id,
      );

      // 2. Cancel PENDING_REVIEW -> keeps attachments intact for audit
      tx.rewardPenaltyAttachment.deleteMany.mockClear();
      storageCleanup.enqueueMany.mockClear();
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-pending',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        status: 'PENDING_REVIEW',
        lines: [{ id: 'line-1', settlementStatus: 'NONE' }],
        attachments: [{ storageKey: 'payroll/reward-penalty/audit-proof.jpg' }],
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({ id: 'slip-pending', status: 'CANCELED' }),
      );

      await service.cancel('slip-pending', { reason: 'Hủy khi chờ duyệt' }, hrUser, auditCtx);

      expect(tx.rewardPenaltyAttachment.deleteMany).not.toHaveBeenCalled();
      expect(storageCleanup.enqueueMany).not.toHaveBeenCalled();
    });

    it('update (DRAFT) claims only newly added attachments, rejects hijacked keys, and enqueues removed attachments after commit', async () => {
      const { service, prisma, tx, storageCleanup } = createHarness();
      const baseEmployees = [
        {
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Trần Văn A',
          workStatus: 'PERMANENT',
          primaryBranchId: 'branch-a',
          branchAssignments: [],
        },
        {
          id: 'emp-2',
          employeeNo: 'NV002',
          fullName: 'Lê Thị B',
          workStatus: 'PERMANENT',
          primaryBranchId: 'branch-a',
          branchAssignments: [],
        },
      ];

      // Keep proof-1.jpg? No, remove proof-1.jpg and add proof-2.png
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce(makeSlipRecord());
      tx.employee.findMany.mockResolvedValueOnce(baseEmployees);
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      tx.storageUpload.findMany.mockResolvedValueOnce([
        {
          id: 'upl-new-2',
          key: 'payroll/reward-penalty/proof-2.png',
          claimedAt: null,
          deletedAt: null,
        },
      ]);
      tx.storageUpload.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(makeSlipRecord());

      await service.update(
        'slip-1',
        {
          attachments: [
            {
              storageKey: 'payroll/reward-penalty/proof-2.png',
              fileName: 'proof-2.png',
              mimeType: 'image/png',
              sizeBytes: 12000,
            },
          ],
        },
        hrUser,
        auditCtx,
      );

      expect(tx.storageUpload.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { key: { in: ['payroll/reward-penalty/proof-2.png'] } },
        }),
      );
      expect(tx.rewardPenaltyAttachment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            storageKey: 'payroll/reward-penalty/proof-2.png',
            storageUploadId: 'upl-new-2',
          }),
        }),
      );
      expect(storageCleanup.enqueueMany).toHaveBeenCalledWith(
        ['payroll/reward-penalty/proof-1.jpg'],
        'Removed attachment from DRAFT reward-penalty slip',
        hrUser.id,
      );

      // Concurrent claim race on update -> 409 Conflict, no cleanup enqueued
      storageCleanup.enqueueMany.mockClear();
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce(makeSlipRecord());
      tx.employee.findMany.mockResolvedValueOnce(baseEmployees);
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      tx.storageUpload.findMany.mockResolvedValueOnce([
        {
          id: 'upl-race',
          key: 'payroll/reward-penalty/race.webp',
          claimedAt: null,
          deletedAt: null,
        },
      ]);
      tx.storageUpload.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        service.update(
          'slip-1',
          {
            attachments: [
              {
                storageKey: 'payroll/reward-penalty/race.webp',
                fileName: 'race.webp',
                mimeType: 'image/webp',
                sizeBytes: 12000,
              },
            ],
          },
          hrUser,
          auditCtx,
        ),
      ).rejects.toThrow(ConflictException);
      expect(storageCleanup.enqueueMany).not.toHaveBeenCalled();
    });
  });

  describe('Part D — Post-commit notifications (1 event = max 1 notification per userId)', () => {
    it('submit notifies active reviewers covering slip.branchId (ALL + matching BRANCH), excludes actor and other-branch managers, and deduplicates by userId', async () => {
      const { service, prisma, tx, notifications } = createHarness();
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        status: 'DRAFT',
        _count: { lines: 2 },
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({ status: 'PENDING_REVIEW', reportedById: 'user-mgr-a' }),
      );
      prisma.user.findMany.mockResolvedValueOnce([
        // Actor (self) -> excluded
        {
          id: 'user-mgr-a',
          roles: [{ role: { code: 'manager', permissions: [{ scope: 'BRANCH' }] } }],
          employee: { employeeNo: 'NV-MGR-A', branchAssignments: [{ branchId: 'branch-a' }] },
        },
        // Admin (ALL) -> included
        {
          id: 'user-admin',
          roles: [{ role: { code: 'admin', permissions: [{ scope: 'ALL' }] } }],
          employee: { employeeNo: 'ADMIN-001', branchAssignments: [] },
        },
        // HR (ALL, listed twice via duplicate candidate edge case) -> included ONCE
        {
          id: 'user-hr',
          roles: [
            { role: { code: 'hr', permissions: [{ scope: 'ALL' }] } },
            { role: { code: 'reviewer', permissions: [{ scope: 'BRANCH' }] } },
          ],
          employee: { employeeNo: 'NV-HR', branchAssignments: [{ branchId: 'branch-a' }] },
        },
        // Co-manager of branch-a -> included
        {
          id: 'user-mgr-a2',
          roles: [{ role: { code: 'manager', permissions: [{ scope: 'BRANCH' }] } }],
          employee: { employeeNo: 'NV-MGR-A2', branchAssignments: [{ branchId: 'branch-a' }] },
        },
        // Manager of branch-b only -> excluded
        {
          id: 'user-mgr-b',
          roles: [{ role: { code: 'manager', permissions: [{ scope: 'BRANCH' }] } }],
          employee: { employeeNo: 'NV-MGR-B', branchAssignments: [] },
        },
      ]);

      await service.submit('slip-1', { note: 'Mời kiểm tra' }, managerBranchA, auditCtx);

      const notifiedIds = notifications.notifyUser.mock.calls.map(([uid]) => uid);
      expect(notifiedIds).toHaveLength(3);
      expect(new Set(notifiedIds)).toEqual(new Set(['user-admin', 'user-hr', 'user-mgr-a2']));
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'user-hr',
        expect.objectContaining({
          type: 'REWARD_PENALTY_SUBMITTED',
          title: 'Phiếu phạt RP-202612-0001 chờ kiểm tra',
          body: 'Phiếu phạt RP-202612-0001 đang chờ kiểm tra.',
          data: expect.objectContaining({
            slipId: 'slip-1',
            slipCode: 'RP-202612-0001',
            actionUrl: '/dashboard/thuong-phat/slip-1',
          }),
        }),
      );
    });

    it('returnToDraft notifies reportedById with slip kind and code without returnReason details', async () => {
      const { service, prisma, tx, notifications } = createHarness();
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        status: 'PENDING_REVIEW',
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({
          status: 'DRAFT',
          reportedById: 'user-mgr-a',
          reportedBy: { id: 'user-mgr-a', fullName: 'Quản lý A' },
          returnReason: 'Thiếu ảnh hóa đơn',
        }),
      );

      await service.returnToDraft('slip-1', { reason: 'Thiếu ảnh hóa đơn' }, hrUser, auditCtx);

      expect(notifications.notifyUser).toHaveBeenCalledTimes(1);
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'user-mgr-a',
        expect.objectContaining({
          type: 'REWARD_PENALTY_RETURNED',
          title: 'Phiếu phạt RP-202612-0001 bị trả lại',
          body: 'Phiếu phạt RP-202612-0001 đã bị trả lại bản nháp.',
          data: expect.objectContaining({
            slipId: 'slip-1',
            slipCode: 'RP-202612-0001',
            actionUrl: '/dashboard/thuong-phat/slip-1',
          }),
        }),
      );
      const returnedPayload = notifications.notifyUser.mock.calls[0][1];
      expect(returnedPayload.body).not.toContain('Thiếu ảnh hóa đơn');
      expect('returnReason' in returnedPayload.data).toBe(false);
    });

    it('approve notifies employees with slip kind (Phiếu thưởng / Phiếu phạt) and code without leaking amount, reason, or peers, and deduplicates reporter', async () => {
      const { service, prisma, tx, notifications } = createHarness();

      // Scenario 1: reportedById is distinct (user-mgr-a), 2 employees in lines, approved by user-hr
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        payrollMonth: '2026-12',
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'PENDING_REVIEW',
        reviewerId: null,
        lines: [
          { id: 'line-1', handling: null },
          { id: 'line-2', handling: 'CASH_SETTLEMENT' },
        ],
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({
          status: 'APPROVED',
          reportedById: 'user-mgr-a',
          reportedBy: { id: 'user-mgr-a', fullName: 'Quản lý A' },
        }),
      );

      await service.approve('slip-1', { note: 'OK' }, hrUser, auditCtx);

      expect(notifications.notifyUser).toHaveBeenCalledTimes(3);
      const callsByUser = new Map(
        notifications.notifyUser.mock.calls.map(([uid, payload]) => [uid, payload]),
      );
      expect(callsByUser.size).toBe(3);

      // emp-1 only sees Phiếu phạt + slip code (no amounts, no reason, no peer name)
      const emp1Notif = callsByUser.get('user-emp-1');
      expect(emp1Notif.title).toBe('Phiếu phạt RP-202612-0001 đã được duyệt');
      expect(emp1Notif.body).toBe('Phiếu phạt RP-202612-0001 đã được duyệt.');
      expect(emp1Notif.body).not.toContain('150.000');
      expect(emp1Notif.body).not.toContain('250.000');
      expect(emp1Notif.body).not.toContain('400.000');
      expect(emp1Notif.body).not.toContain('Giao nhầm hàng');
      expect(emp1Notif.body).not.toContain('Lê Thị B');
      expect('amount' in emp1Notif.data).toBe(false);
      expect('totalAmount' in emp1Notif.data).toBe(false);
      expect('lineCount' in emp1Notif.data).toBe(false);

      // emp-2 sees Phiếu phạt + slip code (no amounts, no reason, no peer name)
      const emp2Notif = callsByUser.get('user-emp-2');
      expect(emp2Notif.title).toBe('Phiếu phạt RP-202612-0001 đã được duyệt');
      expect(emp2Notif.body).toBe('Phiếu phạt RP-202612-0001 đã được duyệt.');
      expect(emp2Notif.body).not.toContain('150.000');
      expect(emp2Notif.body).not.toContain('250.000');
      expect(emp2Notif.body).not.toContain('400.000');
      expect(emp2Notif.body).not.toContain('Trần Văn A');
      expect('amount' in emp2Notif.data).toBe(false);

      // reporter receives 1 approval notification with slip kind and code
      expect(callsByUser.get('user-mgr-a').title).toBe('Phiếu phạt RP-202612-0001 đã được duyệt');
      expect(callsByUser.get('user-mgr-a').body).toBe('Phiếu phạt RP-202612-0001 đã được duyệt.');

      // Scenario 2: reportedById is ALSO user-emp-1 -> must receive STRICTLY 1 notification (deduplicated)
      notifications.notifyUser.mockClear();
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        payrollMonth: '2026-12',
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'PENDING_REVIEW',
        reviewerId: null,
        lines: [
          { id: 'line-1', handling: null },
          { id: 'line-2', handling: 'CASH_SETTLEMENT' },
        ],
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({
          status: 'APPROVED',
          reportedById: 'user-emp-1',
          reportedBy: { id: 'user-emp-1', fullName: 'Trần Văn A' },
        }),
      );

      await service.approve('slip-1', {}, hrUser, auditCtx);

      const userIdsOverlap = notifications.notifyUser.mock.calls.map(([uid]) => uid);
      expect(userIdsOverlap).toHaveLength(2);
      expect(new Set(userIdsOverlap)).toEqual(new Set(['user-emp-1', 'user-emp-2']));

      // Scenario 3: Bonus slip (POINT_BONUS) uses "Phiếu thưởng"
      notifications.notifyUser.mockClear();
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-2',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        payrollMonth: '2026-12',
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'PENDING_REVIEW',
        reviewerId: null,
        lines: [{ id: 'line-1', handling: null }],
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      const bonusBase = makeSlipRecord({
        id: 'slip-2',
        code: 'RP-202612-0002',
        type: 'POINT_BONUS',
        reason: 'Vượt KPI',
        status: 'APPROVED',
        reportedById: 'user-mgr-a',
      });
      bonusBase.lines = [bonusBase.lines[0]];
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(bonusBase);

      await service.approve('slip-2', {}, hrUser, auditCtx);
      const bonusEmpNotif = notifications.notifyUser.mock.calls.find(
        ([uid]) => uid === 'user-emp-1',
      )?.[1];
      expect(bonusEmpNotif.title).toBe('Phiếu thưởng RP-202612-0002 đã được duyệt');
      expect(bonusEmpNotif.body).toBe('Phiếu thưởng RP-202612-0002 đã được duyệt.');
      expect(bonusEmpNotif.body).not.toContain('Vượt KPI');
      expect(bonusEmpNotif.body).not.toContain('150.000');
    });

    it('cancel notifies only reporter for DRAFT/PENDING_REVIEW, and deduplicates reporter + personalized employees for APPROVED', async () => {
      const { service, prisma, tx, notifications } = createHarness();

      // 1. Cancel PENDING_REVIEW by hrUser -> only reportedById (user-mgr-a), NOT employees
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        status: 'PENDING_REVIEW',
        lines: [{ id: 'line-1', settlementStatus: 'NONE' }],
        attachments: [],
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({
          status: 'CANCELED',
          reportedById: 'user-mgr-a',
          cancelReason: 'Lập nhầm kỳ',
        }),
      );

      await service.cancel('slip-1', { reason: 'Lập nhầm kỳ' }, hrUser, auditCtx);

      expect(notifications.notifyUser).toHaveBeenCalledTimes(1);
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'user-mgr-a',
        expect.objectContaining({
          type: 'REWARD_PENALTY_CANCELED',
          title: 'Phiếu phạt RP-202612-0001 đã bị hủy',
          body: 'Phiếu phạt RP-202612-0001 đã bị hủy.',
          data: expect.objectContaining({
            slipId: 'slip-1',
            slipCode: 'RP-202612-0001',
            actionUrl: '/dashboard/thuong-phat/slip-1',
          }),
        }),
      );
      expect(notifications.notifyUser.mock.calls[0][1].body).not.toContain('Lập nhầm kỳ');
      expect('cancelReason' in notifications.notifyUser.mock.calls[0][1].data).toBe(false);

      // 2. Cancel APPROVED by adminUser where reportedById === user-emp-1 -> 2 unique recipients (no duplicate)
      notifications.notifyUser.mockClear();
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        status: 'APPROVED',
        lines: [
          { id: 'line-1', settlementStatus: 'NONE' },
          { id: 'line-2', settlementStatus: 'PENDING_COLLECTION' },
        ],
        attachments: [],
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({
          status: 'CANCELED',
          reportedById: 'user-emp-1',
          cancelReason: 'Sai đối tượng',
        }),
      );

      await service.cancel('slip-1', { reason: 'Sai đối tượng' }, adminUser, auditCtx);

      const notifiedIds = notifications.notifyUser.mock.calls.map(([uid]) => uid);
      expect(notifiedIds).toHaveLength(2);
      expect(new Set(notifiedIds)).toEqual(new Set(['user-emp-1', 'user-emp-2']));
      const emp1Cancel = notifications.notifyUser.mock.calls.find(
        ([uid]) => uid === 'user-emp-1',
      )?.[1];
      expect(emp1Cancel.title).toBe('Phiếu phạt RP-202612-0001 đã bị hủy');
      expect(emp1Cancel.body).toBe('Phiếu phạt RP-202612-0001 của bạn đã bị hủy.');
      expect(emp1Cancel.body).not.toContain('150.000');
      expect(emp1Cancel.body).not.toContain('Sai đối tượng');
      expect(emp1Cancel.body).not.toContain('250.000');
      expect(emp1Cancel.body).not.toContain('400.000');
      expect('amount' in emp1Cancel.data).toBe(false);
      expect('cancelReason' in emp1Cancel.data).toBe(false);
    });

    it('does not roll back or fail committed transition if notification dispatch throws', async () => {
      const { service, prisma, tx, notifications } = createHarness();
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        status: 'PENDING_REVIEW',
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({
          status: 'DRAFT',
          reportedById: 'user-mgr-a',
          reportedBy: { id: 'user-mgr-a', fullName: 'Quản lý A' },
          returnReason: 'Cần bổ sung',
        }),
      );
      notifications.notifyUser.mockRejectedValueOnce(new Error('DB notification hiccup'));

      const result = await service.returnToDraft(
        'slip-1',
        { reason: 'Cần bổ sung' },
        hrUser,
        auditCtx,
      );

      expect(result.status).toBe('DRAFT');
      expect(result.returnReason).toBe('Cần bổ sung');
    });
  });

  describe('Phase 3 Chặng 2b payslip sync & edit-lock hooks', () => {
    it('blocks approve with 409 ConflictException when a PAYROLL_ADJUSTMENT employee payslip is already PENDING_CONFIRM/PAID', async () => {
      const { service, tx, payslipSync } = createHarness();
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        payrollMonth: '2026-12',
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'PENDING_REVIEW',
        reviewerId: 'user-hr',
        lines: [
          { id: 'line-1', employeeId: 'emp-1', handling: null },
          { id: 'line-2', employeeId: 'emp-2', handling: 'CASH_SETTLEMENT' },
        ],
      });
      payslipSync.assertPayrollMonthEditableForEmployees.mockRejectedValueOnce(
        new ConflictException('Phiếu lương tháng 2026-12 đã chốt xác nhận công'),
      );

      await expect(service.approve('slip-1', { note: 'Duyệt' }, hrUser, auditCtx)).rejects.toThrow(
        ConflictException,
      );

      expect(payslipSync.assertPayrollMonthEditableForEmployees).toHaveBeenCalledWith('2026-12', [
        'emp-1',
      ]);
      expect(tx.rewardPenaltySlip.updateMany).not.toHaveBeenCalled();
    });

    it('blocks cancelling an APPROVED PAYROLL_ADJUSTMENT slip with 409 when payslip is locked', async () => {
      const { service, tx, payslipSync } = createHarness();
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        payrollMonth: '2026-12',
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'APPROVED',
        lines: [{ id: 'line-1', employeeId: 'emp-1', handling: null, settlementStatus: 'NONE' }],
        attachments: [],
      });
      payslipSync.assertPayrollMonthEditableForEmployees.mockRejectedValueOnce(
        new ConflictException('Phiếu lương tháng 2026-12 đã thanh toán'),
      );

      await expect(
        service.cancel('slip-1', { reason: 'Hủy sai sót' }, adminUser, auditCtx),
      ).rejects.toThrow(ConflictException);

      expect(payslipSync.assertPayrollMonthEditableForEmployees).toHaveBeenCalledWith('2026-12', [
        'emp-1',
      ]);
      expect(tx.rewardPenaltySlip.updateMany).not.toHaveBeenCalled();
    });

    it('calls payslipSync.markNeedsRecalc after approve commit and stays resilient if sync throws', async () => {
      const { service, prisma, tx, payslipSync } = createHarness();
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        payrollMonth: '2026-12',
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'PENDING_REVIEW',
        reviewerId: 'user-hr',
        lines: [
          { id: 'line-1', employeeId: 'emp-1', handling: null },
          { id: 'line-2', employeeId: 'emp-2', handling: 'CASH_SETTLEMENT' },
        ],
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({ status: 'APPROVED' }),
      );
      payslipSync.markNeedsRecalc.mockRejectedValueOnce(
        new Error('Transient payslip sync failure'),
      );

      const result = await service.approve('slip-1', { note: 'OK' }, hrUser, auditCtx);

      expect(result.status).toBe('APPROVED');
      expect(payslipSync.markNeedsRecalc).toHaveBeenCalledWith(
        ['emp-1'],
        ['2026-12'],
        'reward-penalty:approve',
      );
    });

    it('calls payslipSync.markNeedsRecalc after cancelling an APPROVED PAYROLL_ADJUSTMENT slip and stays resilient on error', async () => {
      const { service, prisma, tx, payslipSync } = createHarness();
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-1',
        branchId: 'branch-a',
        occurredAt: new Date('2026-12-04T09:30:00.000Z'),
        payrollMonth: '2026-12',
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'APPROVED',
        lines: [{ id: 'line-1', employeeId: 'emp-1', handling: null, settlementStatus: 'NONE' }],
        attachments: [],
      });
      tx.rewardPenaltySlip.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.rewardPenaltySlip.findUnique.mockResolvedValueOnce(
        makeSlipRecord({ status: 'CANCELED', cancelReason: 'Sai số tiền' }),
      );
      payslipSync.markNeedsRecalc.mockRejectedValueOnce(new Error('DB hiccup'));

      const result = await service.cancel('slip-1', { reason: 'Sai số tiền' }, adminUser, auditCtx);

      expect(result.status).toBe('CANCELED');
      expect(payslipSync.markNeedsRecalc).toHaveBeenCalledWith(
        ['emp-1'],
        ['2026-12'],
        'reward-penalty:cancel-approved',
      );
    });

    it('blocks create, update, submit, approve, and cancel(APPROVED) with 409 when TimesheetPeriod is LOCKED for PAYROLL_ADJUSTMENT', async () => {
      const { service, prisma, tx } = createHarness();
      const lockedPeriod = {
        id: 'tp-locked',
        startDate: new Date('2026-09-01T00:00:00.000Z'),
        endDate: new Date('2026-09-30T00:00:00.000Z'),
      };
      prisma.timesheetPeriod.findFirst.mockResolvedValue(lockedPeriod);
      tx.timesheetPeriod.findFirst.mockResolvedValue(lockedPeriod);

      // 1. create -> 409
      prisma.branch.findUnique.mockResolvedValueOnce({ id: 'branch-a' });
      prisma.employee.findMany.mockResolvedValueOnce([
        {
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Trần Văn A',
          workStatus: 'PERMANENT',
          primaryBranchId: 'branch-a',
          branchAssignments: [],
        },
      ]);
      await expect(
        service.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-09-10T09:00:00+07:00',
            payrollMonth: '2026-09',
            type: 'WORK_PENALTY',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'Locked create',
            lines: [{ employeeId: 'emp-1', amount: 50000 }],
          },
          hrUser,
          auditCtx,
        ),
      ).rejects.toThrow(ConflictException);

      // 2. update DRAFT -> 409
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-locked',
        code: 'RP-202609-0001',
        branchId: 'branch-a',
        occurredAt: new Date('2026-09-10T02:00:00.000Z'),
        payrollMonth: '2026-09',
        type: 'WORK_PENALTY',
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'DRAFT',
        reasonId: null,
        lines: [{ id: 'line-1', employeeId: 'emp-1', handling: null }],
        attachments: [],
      });
      await expect(
        service.update('slip-locked', { reason: 'Updated in locked period' }, hrUser, auditCtx),
      ).rejects.toThrow(ConflictException);

      // 3. submit DRAFT -> 409
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-locked',
        branchId: 'branch-a',
        occurredAt: new Date('2026-09-10T02:00:00.000Z'),
        payrollMonth: '2026-09',
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'DRAFT',
        lines: [{ employeeId: 'emp-1', handling: null }],
        _count: { lines: 1 },
      });
      await expect(service.submit('slip-locked', {}, hrUser, auditCtx)).rejects.toThrow(
        ConflictException,
      );

      // 4. approve PENDING_REVIEW -> 409
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-locked',
        branchId: 'branch-a',
        occurredAt: new Date('2026-09-10T02:00:00.000Z'),
        payrollMonth: '2026-09',
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'PENDING_REVIEW',
        reviewerId: null,
        lines: [{ id: 'line-1', employeeId: 'emp-1', handling: null }],
      });
      await expect(service.approve('slip-locked', {}, hrUser, auditCtx)).rejects.toThrow(
        ConflictException,
      );

      // 5. cancel APPROVED -> 409
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-locked',
        branchId: 'branch-a',
        occurredAt: new Date('2026-09-10T02:00:00.000Z'),
        payrollMonth: '2026-09',
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'APPROVED',
        lines: [{ id: 'line-1', employeeId: 'emp-1', handling: null, settlementStatus: 'NONE' }],
        attachments: [],
      });
      await expect(
        service.cancel('slip-locked', { reason: 'Hủy khi kỳ đã khóa' }, adminUser, auditCtx),
      ).rejects.toThrow(ConflictException);
    });

    it('blocks create, update, and submit with 409 when an affected employee payslip is already PENDING_CONFIRM/PAID', async () => {
      const { service, prisma, tx, payslipSync } = createHarness();
      payslipSync.assertPayrollMonthEditableForEmployees.mockRejectedValue(
        new ConflictException('Phiếu lương tháng 2026-10 đã chốt xác nhận công'),
      );

      // 1. create -> 409
      prisma.branch.findUnique.mockResolvedValueOnce({ id: 'branch-a' });
      prisma.employee.findMany.mockResolvedValueOnce([
        {
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Trần Văn A',
          workStatus: 'PERMANENT',
          primaryBranchId: 'branch-a',
          branchAssignments: [],
        },
      ]);
      await expect(
        service.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-10-10T09:00:00+07:00',
            payrollMonth: '2026-10',
            type: 'POINT_BONUS',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'Confirmed payslip create',
            lines: [{ employeeId: 'emp-1', amount: 50000 }],
          },
          hrUser,
          auditCtx,
        ),
      ).rejects.toThrow(ConflictException);

      // 2. update DRAFT -> 409
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-ps-locked',
        code: 'RP-202610-0001',
        branchId: 'branch-a',
        occurredAt: new Date('2026-10-10T02:00:00.000Z'),
        payrollMonth: '2026-10',
        type: 'POINT_BONUS',
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'DRAFT',
        reasonId: null,
        lines: [{ id: 'line-1', employeeId: 'emp-1', handling: null }],
        attachments: [],
      });
      await expect(
        service.update('slip-ps-locked', { reason: 'Edit after confirm' }, hrUser, auditCtx),
      ).rejects.toThrow(ConflictException);

      // 3. submit DRAFT -> 409
      tx.rewardPenaltySlip.findUnique.mockResolvedValueOnce({
        id: 'slip-ps-locked',
        branchId: 'branch-a',
        occurredAt: new Date('2026-10-10T02:00:00.000Z'),
        payrollMonth: '2026-10',
        handling: 'PAYROLL_ADJUSTMENT',
        status: 'DRAFT',
        lines: [{ employeeId: 'emp-1', handling: null }],
        _count: { lines: 1 },
      });
      await expect(service.submit('slip-ps-locked', {}, hrUser, auditCtx)).rejects.toThrow(
        ConflictException,
      );
    });
  });
});
