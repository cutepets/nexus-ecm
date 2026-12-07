import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@nexus/database';
import ExcelJS from 'exceljs';
import { PAYSLIP_EDITABLE_FIELD_LABELS, PAYSLIP_PERMISSIONS } from './dto';
import type { RequestUser } from '../../../common/decorators/current-user.decorator';
import type { AuditContext, AuditService } from '../../../core/audit/audit.service';
import type { NotificationService } from '../../../core/notification/notification.service';
import type { PrismaService } from '../../../core/prisma/prisma.service';
import type { PayslipCalculationEngine } from './payslip-calculation.engine';
import type { PayslipCalculationResult } from './payslip-engine.types';
import type { PayslipSyncService } from './payslip-sync.service';
import { PayslipsService } from './payslips.service';

function makeUser(overrides: Partial<RequestUser> = {}): RequestUser {
  return {
    id: 'user-admin',
    email: 'admin@nexus.local',
    roles: ['admin'],
    permissions: Object.values(PAYSLIP_PERMISSIONS),
    permissionScopes: {
      [PAYSLIP_PERMISSIONS.READ]: 'ALL',
      [PAYSLIP_PERMISSIONS.UPDATE]: 'ALL',
      [PAYSLIP_PERMISSIONS.CONFIRM]: 'ALL',
      [PAYSLIP_PERMISSIONS.PAY]: 'ALL',
      [PAYSLIP_PERMISSIONS.REOPEN]: 'ALL',
      [PAYSLIP_PERMISSIONS.EXPORT]: 'ALL',
    },
    isSuperAdmin: true,
    employeeId: 'emp-admin',
    branchAssignments: [],
    ...overrides,
  };
}

function makeHrUser(): RequestUser {
  return makeUser({
    id: 'user-hr',
    email: 'hr@nexus.local',
    roles: ['hr'],
    isSuperAdmin: false,
    employeeId: 'emp-hr',
  });
}

function makeManagerUser(branchId = 'branch-1'): RequestUser {
  return makeUser({
    id: 'user-mgr',
    email: 'mgr@nexus.local',
    roles: ['manager'],
    isSuperAdmin: false,
    employeeId: 'emp-mgr',
    permissions: [
      PAYSLIP_PERMISSIONS.READ,
      PAYSLIP_PERMISSIONS.UPDATE,
      PAYSLIP_PERMISSIONS.CONFIRM,
    ],
    permissionScopes: {
      [PAYSLIP_PERMISSIONS.READ]: 'BRANCH',
      [PAYSLIP_PERMISSIONS.UPDATE]: 'BRANCH',
      [PAYSLIP_PERMISSIONS.CONFIRM]: 'BRANCH',
    },
    branchAssignments: [
      {
        branchId,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
      },
    ],
  });
}

function makeEmployeeUser(employeeId = 'emp-1'): RequestUser {
  return makeUser({
    id: 'user-emp-1',
    email: 'emp1@nexus.local',
    roles: ['employee'],
    isSuperAdmin: false,
    employeeId,
    permissions: [PAYSLIP_PERMISSIONS.READ],
    permissionScopes: {
      [PAYSLIP_PERMISSIONS.READ]: 'SELF',
    },
  });
}

function makePayslipRecord(overrides: Record<string, unknown> = {}) {
  const now = new Date('2026-12-28T10:00:00.000Z');
  return {
    id: 'ps-1',
    idLabel: '2612.NV001',
    payrollMonth: '2026-12',
    employeeId: 'emp-1',
    branchId: 'branch-1',
    employeeNoSnapshot: 'NV001',
    fullNameSnapshot: 'Nguyễn Văn A',
    employmentTypeSnapshot: 'FULL_TIME' as const,
    branchNameSnapshot: 'Chi nhánh Hoàn Kiếm',
    status: 'DRAFT' as const,
    hoursPerWorkUnit: new Prisma.Decimal(5),
    standardWorkUnits: 31,
    regularHours: new Prisma.Decimal(140),
    overtimeHours: new Prisma.Decimal(5),
    overtimeWeightedHours: new Prisma.Decimal(7.5),
    totalHours: new Prisma.Decimal(147.5),
    actualWorkUnits: new Prisma.Decimal(29.5),
    probationDays: 0,
    probationWorkUnits: new Prisma.Decimal(0),
    probationHours: new Prisma.Decimal(0),
    officialDays: 29,
    officialWorkUnits: new Prisma.Decimal(29.5),
    officialHours: new Prisma.Decimal(147.5),
    probationRate: new Prisma.Decimal(80),
    probationPay: new Prisma.Decimal(0),
    officialPay: new Prisma.Decimal(4200000),
    hourlyRate: new Prisma.Decimal(28000),
    baseSalary: new Prisma.Decimal(4340000),
    seniorityAllowance: new Prisma.Decimal(100000),
    responsibilityAllowance: new Prisma.Decimal(200000),
    totalBaseSalary: new Prisma.Decimal(4640000),
    salaryByWorkUnits: new Prisma.Decimal(4415484),
    attendanceBonus: new Prisma.Decimal(500000),
    attendanceBonusDetail: {
      achieved: true,
      actualValue: 29,
      targetValue: 29,
      unit: 'ngày',
      weekendRulePassed: true,
      missedScheduledWeekendDates: [],
      reason: 'Đạt chuyên cần (29/29 ngày).',
      autoAmount: 500000,
    },
    pointBonus: new Prisma.Decimal(250000),
    salesRevenue: new Prisma.Decimal(10000000),
    salesBonusRate: new Prisma.Decimal(2),
    salesBonus: new Prisma.Decimal(200000),
    spaRevenue: new Prisma.Decimal(0),
    spaBonusRate: new Prisma.Decimal(0),
    spaBonus: new Prisma.Decimal(0),
    hotelBonus: new Prisma.Decimal(0),
    otherBonus: new Prisma.Decimal(0),
    totalBonus: new Prisma.Decimal(950000),
    grossPay: new Prisma.Decimal(5365000),
    lateMinutes: 10,
    latePenalty: new Prisma.Decimal(20000),
    missingPunchCount: 0,
    missingPunchPenalty: new Prisma.Decimal(0),
    workPenalty: new Prisma.Decimal(0),
    workCompensationPenalty: new Prisma.Decimal(0),
    socialInsuranceApplies: true,
    socialInsuranceSalary: new Prisma.Decimal(5000000),
    socialInsuranceRate: new Prisma.Decimal(10.5),
    socialInsuranceDeduction: new Prisma.Decimal(525000),
    otherDeduction: new Prisma.Decimal(0),
    advanceDeduction: new Prisma.Decimal(0),
    previousDebt: new Prisma.Decimal(0),
    totalDeductions: new Prisma.Decimal(545000),
    netPay: new Prisma.Decimal(4820000),
    paidAmount: null as Prisma.Decimal | null,
    note: null as string | null,
    compensationSnapshot: {
      latest: {
        id: 'comp-1',
        effectiveFrom: '2026-01-01',
        hourlyRate: 28000,
        hoursPerWorkUnit: 5,
        seniorityAllowance: 100000,
        responsibilityAllowance: 200000,
        salesBonusRate: 2,
        spaBonusRate: 0,
        socialInsuranceApplies: true,
        socialInsuranceSalary: 5000000,
      },
      effectiveSlices: [],
      segments: [],
    },
    dailyBreakdown: [],
    warnings: [],
    calculatedAt: now,
    timesheetConfirmedAt: null as Date | null,
    timesheetConfirmedById: null as string | null,
    paidAt: null as Date | null,
    paidById: null as string | null,
    reopenedAt: null as Date | null,
    reopenedById: null as string | null,
    reopenReason: null as string | null,
    needsRecalc: false,
    dirtySince: null as Date | null,
    recalcUpdatedAt: now,
    recalcLockedAt: null as Date | null,
    recalcVersion: 1,
    recalcError: null as string | null,
    createdAt: now,
    updatedAt: now,
    employee: {
      id: 'emp-1',
      employeeNo: 'NV001',
      fullName: 'Nguyễn Văn A',
      userId: 'user-emp-1',
      primaryBranchId: 'branch-1',
      jobTitle: 'Nhân viên bán hàng',
      department: { id: 'dept-1', name: 'Kinh doanh' },
      position: { id: 'pos-1', title: 'Chuyên viên bán hàng' },
    },
    branch: { id: 'branch-1', code: 'HK', name: 'Chi nhánh Hoàn Kiếm' },
    timesheetConfirmedBy: null,
    paidBy: null,
    reopenedBy: null,
    inputs: [
      {
        id: 'inp-1',
        payslipId: 'ps-1',
        fieldKey: 'salesRevenue',
        numericValue: new Prisma.Decimal(10000000),
        textValue: null,
        source: 'MANUAL' as const,
        reason: 'Doanh số chốt đợt 1',
        updatedById: 'user-mgr',
        updatedBy: { id: 'user-mgr', fullName: 'Quản lý A' },
        createdAt: now,
        updatedAt: now,
      },
    ],
    histories: [
      {
        id: 'hist-1',
        payslipId: 'ps-1',
        action: 'CREATED' as const,
        fromStatus: null,
        toStatus: 'DRAFT' as const,
        fieldKey: null,
        beforeValue: null,
        afterValue: null,
        paidAmount: null,
        reason: 'Tự tạo phiếu lương',
        metadata: null,
        actorId: null,
        actor: null,
        createdAt: now,
      },
    ],
    ...overrides,
  };
}

function makeCalcResult(
  overrides: Partial<PayslipCalculationResult> = {},
): PayslipCalculationResult {
  return {
    idLabel: '2612.NV001',
    payrollMonth: '2026-12',
    employeeId: 'emp-1',
    branchId: 'branch-1',
    employeeNoSnapshot: 'NV001',
    fullNameSnapshot: 'Nguyễn Văn A',
    employmentTypeSnapshot: 'FULL_TIME',
    branchNameSnapshot: 'Chi nhánh Hoàn Kiếm',
    hoursPerWorkUnit: 5,
    standardWorkUnits: 31,
    regularHours: 140,
    overtimeHours: 5,
    overtimeWeightedHours: 7.5,
    totalHours: 147.5,
    actualWorkUnits: 29.5,
    probationDays: 0,
    probationWorkUnits: 0,
    probationHours: 0,
    officialDays: 29,
    officialWorkUnits: 29.5,
    officialHours: 147.5,
    probationRate: 80,
    probationPay: 0,
    officialPay: 4200000,
    hourlyRate: 28000,
    baseSalary: 4340000,
    seniorityAllowance: 100000,
    responsibilityAllowance: 200000,
    totalBaseSalary: 4640000,
    salaryByWorkUnits: 4415484,
    attendanceBonus: 500000,
    attendanceBonusDetail: {
      achieved: true,
      actualValue: 29,
      targetValue: 29,
      unit: 'ngày',
      weekendRulePassed: true,
      missedScheduledWeekendDates: [],
      reason: 'Đạt chuyên cần.',
      autoAmount: 500000,
    },
    pointBonus: 250000,
    salesRevenue: 20000000,
    salesBonusRate: 2,
    salesBonus: 400000,
    spaRevenue: 0,
    spaBonusRate: 0,
    spaBonus: 0,
    hotelBonus: 0,
    otherBonus: 0,
    totalBonus: 1150000,
    grossPay: 5565000,
    lateMinutes: 10,
    latePenalty: 20000,
    missingPunchCount: 0,
    missingPunchPenalty: 0,
    workPenalty: 0,
    workCompensationPenalty: 0,
    socialInsuranceApplies: true,
    socialInsuranceSalary: 5000000,
    socialInsuranceRate: 10.5,
    socialInsuranceDeduction: 525000,
    otherDeduction: 0,
    advanceDeduction: 0,
    previousDebt: 0,
    previousBalance: overrides.previousDebt ?? 0,
    totalDeductions: 545000,
    netPay: 5020000,
    note: null,
    segments: [],
    compensationSnapshot: {
      latest: {
        id: 'comp-1',
        effectiveFrom: '2026-01-01',
        hourlyRate: 28000,
        hoursPerWorkUnit: 5,
        seniorityAllowance: 100000,
        responsibilityAllowance: 200000,
        salesBonusRate: 2,
        spaBonusRate: 0,
        socialInsuranceApplies: true,
        socialInsuranceSalary: 5000000,
      },
      effectiveSlices: [],
      segments: [],
    },
    dailyBreakdown: [],
    warnings: [],
    fieldSources: { salesRevenue: 'MANUAL' },
    manualReasons: { salesRevenue: 'Cập nhật doanh số đợt 2' },
    ...overrides,
  };
}

function createHarness() {
  const tx = {
    payslip: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    payslipInput: {
      upsert: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    payslipLineItem: {
      create: jest.fn().mockResolvedValue({ id: 'li-new' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    payslipHistory: {
      create: jest.fn().mockResolvedValue({ id: 'hist-new' }),
    },
  };

  const prisma = {
    payslip: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    payslipInput: {
      upsert: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    payslipLineItem: {
      create: jest.fn().mockResolvedValue({ id: 'li-new' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    payslipHistory: {
      findMany: jest.fn(),
      create: jest.fn(),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    timesheetPeriod: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    rewardPenaltyLine: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    employee: {
      findFirst: jest.fn(),
    },
    $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };

  const engine = {
    calculateForEmployeeMonth: jest.fn().mockResolvedValue(makeCalcResult()),
  };

  const payslipSync = {
    ensureDraft: jest.fn(),
    markNeedsRecalc: jest.fn().mockResolvedValue(1),
  };

  const audit = {
    record: jest.fn().mockResolvedValue(undefined),
  };

  const notifications = {
    notifyUser: jest.fn().mockResolvedValue(undefined),
  };

  const service = new PayslipsService(
    prisma as unknown as PrismaService,
    engine as unknown as PayslipCalculationEngine,
    payslipSync as unknown as PayslipSyncService,
    audit as unknown as AuditService,
    notifications as unknown as NotificationService,
  );

  const ctx: AuditContext = { actorId: 'user-admin', ip: '127.0.0.1', ua: 'jest' };

  return { service, prisma, tx, engine, payslipSync, audit, notifications, ctx };
}

describe('PayslipsService (Phase 3 Chặng 2c)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('P4 SELF API — listMyPayslips', () => {
    it('returns only the logged-in employee payslips with filters (year, status)', async () => {
      const { service, prisma } = createHarness();
      const row = makePayslipRecord();
      prisma.payslip.count.mockResolvedValue(1);
      prisma.payslip.findMany.mockResolvedValue([row]);

      const res = await service.listMyPayslips(
        { year: '2026', status: 'DRAFT', page: 1, pageSize: 12 },
        makeEmployeeUser('emp-1'),
      );

      expect(prisma.payslip.count).toHaveBeenCalledWith({
        where: {
          employeeId: 'emp-1',
          payrollMonth: { startsWith: '2026-' },
          status: 'DRAFT',
        },
      });
      expect(res.total).toBe(1);
      expect(res.totalPages).toBe(1);
      expect(res.items[0].employeeId).toBe('emp-1');
      expect(res.items[0].grossTotal).toBe(res.items[0].grossPay);
      expect(res.items[0].netPay).toBe(4820000);
    });

    it('returns an empty paginated result when the user has no linked employeeId', async () => {
      const { service, prisma } = createHarness();
      const res = await service.listMyPayslips(
        {},
        makeUser({ employeeId: null }),
      );
      expect(res).toEqual({
        items: [],
        total: 0,
        page: 1,
        pageSize: 12,
        totalPages: 0,
      });
      expect(prisma.payslip.findMany).not.toHaveBeenCalled();
    });
  });

  describe('P3 & P4 Detail & History — Scope Enforcement (ALL / BRANCH / SELF)', () => {
    it('allows SELF employee to view their own payslip detail including approved GĐ2 lines and input sources', async () => {
      const { service, prisma } = createHarness();
      prisma.payslip.findUnique.mockResolvedValue(makePayslipRecord());
      prisma.rewardPenaltyLine.findMany.mockResolvedValue([
        {
          id: 'rpl-1',
          amount: new Prisma.Decimal(250000),
          type: 'POINT_BONUS',
          handling: 'PAYROLL_ADJUSTMENT',
          note: 'Thưởng chăm sóc KH',
          slip: {
            id: 'slip-1',
            code: 'RP-202612-0001',
            type: 'POINT_BONUS',
            handling: 'PAYROLL_ADJUSTMENT',
            occurredAt: new Date('2026-12-10T04:00:00.000Z'),
            reason: 'Thưởng tháng 12',
          },
        },
      ]);

      const detail = await service.getDetailById('ps-1', makeEmployeeUser('emp-1'));

      expect(detail.id).toBe('ps-1');
      expect(detail.employeeId).toBe('emp-1');
      expect(detail.grossTotal).toBe(5365000);
      expect(detail.fieldSources.salesRevenue).toBe('MANUAL');
      expect(detail.manualReasons.salesRevenue).toBe('Doanh số chốt đợt 1');
      expect(detail.inputs).toHaveLength(1);
      expect(detail.inputs[0].source).toBe('MANUAL');
      expect(detail.rewardPenalties).toEqual([
        expect.objectContaining({
          id: 'rpl-1',
          slipId: 'slip-1',
          code: 'RP-202612-0001',
          isBonus: true,
          amount: 250000,
          href: '/dashboard/thuong-phat/slip-1',
        }),
      ]);
      expect(prisma.rewardPenaltyLine.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ employeeId: 'emp-1' }),
        }),
      );
    });

    it('rejects SELF employee viewing another colleague payslip with 403', async () => {
      const { service, prisma } = createHarness();
      prisma.payslip.findUnique.mockResolvedValue(
        makePayslipRecord({ employeeId: 'emp-2' }),
      );

      await expect(
        service.getDetailById('ps-1', makeEmployeeUser('emp-1')),
      ).rejects.toThrow(ForbiddenException);
    });

    it('allows BRANCH manager to view payslip in managed branch, rejects other branch with 403', async () => {
      const { service, prisma } = createHarness();
      prisma.payslip.findUnique.mockResolvedValueOnce(
        makePayslipRecord({ branchId: 'branch-1' }),
      );
      const ok = await service.getDetailById('ps-1', makeManagerUser('branch-1'));
      expect(ok.id).toBe('ps-1');

      prisma.payslip.findUnique.mockResolvedValueOnce(
        makePayslipRecord({ branchId: 'branch-2' }),
      );
      await expect(
        service.getDetailById('ps-1', makeManagerUser('branch-1')),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws 404 when payslip does not exist', async () => {
      const { service, prisma } = createHarness();
      prisma.payslip.findUnique.mockResolvedValue(null);

      await expect(
        service.getDetailById('missing', makeUser()),
      ).rejects.toThrow(NotFoundException);
    });

    it('returns newest-first history for authorized reader and rejects out-of-scope SELF', async () => {
      const { service, prisma } = createHarness();
      prisma.payslip.findUnique.mockResolvedValueOnce({
        id: 'ps-1',
        employeeId: 'emp-1',
        branchId: 'branch-1',
        payrollMonth: '2026-12',
        employee: { primaryBranchId: 'branch-1' },
      });
      prisma.payslipHistory.findMany.mockResolvedValue([
        {
          id: 'h-2',
          action: 'MANUAL_EDIT',
          fromStatus: 'DRAFT',
          toStatus: 'DRAFT',
          fieldKey: 'salesRevenue',
          beforeValue: { value: 0, source: 'AUTO' },
          afterValue: { value: 10000000, source: 'MANUAL' },
          paidAmount: null,
          reason: 'Cập nhật doanh số',
          metadata: { resetToAuto: false },
          actorId: 'user-mgr',
          actor: { id: 'user-mgr', fullName: 'Quản lý A' },
          createdAt: new Date('2026-12-28T11:00:00.000Z'),
        },
      ]);

      const history = await service.getHistory('ps-1', makeEmployeeUser('emp-1'));
      expect(history.total).toBe(1);
      expect(history.items[0].label).toBe('Sửa tay Doanh số');
      expect(history.items[0].actorName).toBe('Quản lý A');

      prisma.payslip.findUnique.mockResolvedValueOnce({
        id: 'ps-2',
        employeeId: 'emp-other',
        branchId: 'branch-1',
        payrollMonth: '2026-12',
        employee: { primaryBranchId: 'branch-1' },
      });
      await expect(
        service.getHistory('ps-2', makeEmployeeUser('emp-1')),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Manual Recalculate (POST /:id/recalculate)', () => {
    it('synchronously recalculates DRAFT payslip, resets dirty flags, preserves MANUAL inputs, logs history & audit', async () => {
      const { service, prisma, tx, engine, audit, ctx } = createHarness();
      prisma.payslip.findUnique
        .mockResolvedValueOnce(
          makePayslipRecord({
            needsRecalc: true,
            dirtySince: new Date(),
            recalcError: 'previous error',
          }),
        )
        .mockResolvedValueOnce(
          makePayslipRecord({ needsRecalc: false, netPay: new Prisma.Decimal(5020000) }),
        );

      const res = await service.recalculate(
        'ps-1',
        { reason: 'Kiểm tra lại cuối tháng' },
        makeManagerUser('branch-1'),
        ctx,
      );

      expect(engine.calculateForEmployeeMonth).toHaveBeenCalledWith(
        'emp-1',
        '2026-12',
        { payslipId: 'ps-1' },
      );
      expect(tx.payslip.updateMany).toHaveBeenCalledWith({
        where: { id: 'ps-1', status: 'DRAFT' },
        data: expect.objectContaining({
          needsRecalc: false,
          dirtySince: null,
          recalcLockedAt: null,
          recalcError: null,
        }),
      });
      expect(tx.payslipHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'RECALCULATED',
          reason: 'Kiểm tra lại cuối tháng',
          actorId: 'user-mgr',
        }),
      });
      expect(audit.record).toHaveBeenCalledTimes(1);
      expect(res.netPay).toBe(5020000);
    });

    it('rejects recalculation when status is not DRAFT (409) and when SELF or wrong branch (403)', async () => {
      const { service, prisma, ctx } = createHarness();

      prisma.payslip.findUnique.mockResolvedValueOnce(
        makePayslipRecord({ status: 'PENDING_CONFIRM' }),
      );
      await expect(
        service.recalculate('ps-1', {}, makeUser(), ctx),
      ).rejects.toThrow(ConflictException);

      prisma.payslip.findUnique.mockResolvedValueOnce(
        makePayslipRecord({ branchId: 'branch-2' }),
      );
      await expect(
        service.recalculate('ps-1', {}, makeManagerUser('branch-1'), ctx),
      ).rejects.toThrow(ForbiddenException);

      prisma.payslip.findUnique.mockResolvedValueOnce(makePayslipRecord());
      await expect(
        service.recalculate('ps-1', {}, makeEmployeeUser('emp-1'), ctx),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Manual Inputs Edit & Reset to AUTO (PATCH /:id/inputs)', () => {
    it('rejects missing/too-short reason (400), non-DRAFT status (409), and out-of-branch/SELF (403)', async () => {
      const { service, prisma, ctx } = createHarness();

      prisma.payslip.findUnique.mockResolvedValueOnce(makePayslipRecord());
      await expect(
        service.updateInputs(
          'ps-1',
          {
            reason: 'ab',
            inputs: [{ fieldKey: 'salesRevenue', value: 15000000 }],
          },
          makeUser(),
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      prisma.payslip.findUnique.mockResolvedValueOnce(
        makePayslipRecord({ status: 'PAID' }),
      );
      await expect(
        service.updateInputs(
          'ps-1',
          {
            reason: 'Lý do hợp lệ',
            inputs: [{ fieldKey: 'salesRevenue', value: 15000000 }],
          },
          makeUser(),
          ctx,
        ),
      ).rejects.toThrow(ConflictException);

      prisma.payslip.findUnique.mockResolvedValueOnce(
        makePayslipRecord({ branchId: 'branch-2' }),
      );
      await expect(
        service.updateInputs(
          'ps-1',
          {
            reason: 'Lý do hợp lệ',
            inputs: [{ fieldKey: 'salesRevenue', value: 15000000 }],
          },
          makeManagerUser('branch-1'),
          ctx,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('saves MANUAL inputs (including signed negative & positive previousDebt + note), logs MANUAL_EDIT history, recalculates totals, and supports resetToAuto', async () => {
      const { service, prisma, tx, engine, audit, ctx } = createHarness();

      expect(PAYSLIP_EDITABLE_FIELD_LABELS.previousDebt).toBe('Nợ/Dư kỳ trước');

      // 1. Edit salesRevenue + negative previousDebt (-300,000 = Nợ kỳ trước) + note
      prisma.payslip.findUnique
        .mockResolvedValueOnce(makePayslipRecord())
        .mockResolvedValueOnce(
          makePayslipRecord({
            salesRevenue: new Prisma.Decimal(20000000),
            previousDebt: new Prisma.Decimal(-300000),
            note: 'Điều chỉnh cuối tháng',
            netPay: new Prisma.Decimal(4720000),
          }),
        );
      engine.calculateForEmployeeMonth.mockResolvedValueOnce(
        makeCalcResult({
          salesRevenue: 20000000,
          previousDebt: -300000,
          previousBalance: -300000,
          note: 'Điều chỉnh cuối tháng',
          netPay: 4720000,
          fieldSources: {
            salesRevenue: 'MANUAL',
            previousDebt: 'MANUAL',
            note: 'MANUAL',
          },
        }),
      );

      const edited = await service.updateInputs(
        'ps-1',
        {
          reason: 'Cập nhật doanh số & nợ/dư kỳ trước theo đối soát',
          inputs: [
            { fieldKey: 'salesRevenue', value: 20000000 },
            { fieldKey: 'previousDebt', value: -300000 },
            { fieldKey: 'note', value: 'Điều chỉnh cuối tháng' },
          ],
        },
        makeManagerUser('branch-1'),
        ctx,
      );

      expect(engine.calculateForEmployeeMonth).toHaveBeenCalledWith(
        'emp-1',
        '2026-12',
        expect.objectContaining({
          payslipId: 'ps-1',
          manualInputsOverride: expect.arrayContaining([
            expect.objectContaining({
              fieldKey: 'salesRevenue',
              numericValue: 20000000,
              source: 'MANUAL',
            }),
            expect.objectContaining({
              fieldKey: 'previousDebt',
              numericValue: -300000,
              source: 'MANUAL',
            }),
            expect.objectContaining({
              fieldKey: 'note',
              textValue: 'Điều chỉnh cuối tháng',
              source: 'MANUAL',
            }),
          ]),
        }),
      );
      expect(tx.payslipInput.upsert).toHaveBeenCalledTimes(3);
      expect(tx.payslipHistory.create).toHaveBeenCalledTimes(3);
      expect(tx.payslipHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'MANUAL_EDIT',
          fieldKey: 'salesRevenue',
          beforeValue: { value: 10000000, source: 'MANUAL' },
          afterValue: { value: 20000000, source: 'MANUAL' },
          reason: 'Cập nhật doanh số & nợ/dư kỳ trước theo đối soát',
        }),
      });
      expect(audit.record).toHaveBeenCalledTimes(1);
      expect(edited.previousDebt).toBe(-300000);
      expect(edited.previousBalance).toBe(-300000);
      expect(edited.netPay).toBe(4720000);

      // 1b. Positive previousDebt (+250,000 = Dư kỳ trước) is also accepted; out-of-range rejected
      prisma.payslip.findUnique
        .mockResolvedValueOnce(makePayslipRecord())
        .mockResolvedValueOnce(
          makePayslipRecord({
            previousDebt: new Prisma.Decimal(250000),
            netPay: new Prisma.Decimal(5070000),
          }),
        );
      engine.calculateForEmployeeMonth.mockResolvedValueOnce(
        makeCalcResult({
          previousDebt: 250000,
          previousBalance: 250000,
          netPay: 5070000,
          fieldSources: { previousDebt: 'MANUAL' },
        }),
      );
      const editedPositive = await service.updateInputs(
        'ps-1',
        {
          reason: 'Nhập dư kỳ trước chưa thanh toán',
          inputs: [{ fieldKey: 'previousDebt', value: 250000 }],
        },
        makeUser(),
        ctx,
      );
      expect(editedPositive.previousDebt).toBe(250000);
      expect(editedPositive.previousBalance).toBe(250000);

      prisma.payslip.findUnique.mockResolvedValueOnce(makePayslipRecord());
      await expect(
        service.updateInputs(
          'ps-1',
          {
            reason: 'Nhập vượt giới hạn',
            inputs: [{ fieldKey: 'previousDebt', value: -3_000_000_000 }],
          },
          makeUser(),
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      // 2. Reset salesRevenue back to AUTO
      prisma.payslip.findUnique
        .mockResolvedValueOnce(makePayslipRecord())
        .mockResolvedValueOnce(
          makePayslipRecord({ inputs: [], salesRevenue: new Prisma.Decimal(0) }),
        );
      engine.calculateForEmployeeMonth.mockResolvedValueOnce(
        makeCalcResult({ salesRevenue: 0, salesBonus: 0, fieldSources: {} }),
      );

      await service.updateInputs(
        'ps-1',
        {
          reason: 'Khôi phục doanh số về tự động',
          inputs: [{ fieldKey: 'salesRevenue', resetToAuto: true }],
        },
        makeUser(),
        ctx,
      );

      expect(tx.payslipInput.deleteMany).toHaveBeenCalledWith({
        where: { payslipId: 'ps-1', fieldKey: 'salesRevenue' },
      });
      expect(tx.payslipHistory.create).toHaveBeenLastCalledWith({
        data: expect.objectContaining({
          action: 'MANUAL_EDIT',
          fieldKey: 'salesRevenue',
          afterValue: { value: 0, source: 'AUTO' },
          metadata: expect.objectContaining({ resetToAuto: true }),
        }),
      });
    });
  });

  describe('Lifecycle — Confirm, Pay, Reopen & Notifications', () => {
    it('blocks confirm when MISSING_COMPENSATION warning is present (400)', async () => {
      const { service, prisma, tx, notifications, ctx } = createHarness();
      prisma.payslip.findUnique.mockResolvedValueOnce(
        makePayslipRecord({
          warnings: [
            {
              code: 'MISSING_COMPENSATION',
              message: 'Thiếu hồ sơ lương',
            },
          ],
        }),
      );

      await expect(
        service.confirm('ps-1', {}, makeManagerUser('branch-1'), ctx),
      ).rejects.toThrow(BadRequestException);
      expect(tx.payslip.updateMany).not.toHaveBeenCalled();
      expect(notifications.notifyUser).not.toHaveBeenCalled();
    });

    it('confirms DRAFT -> PENDING_CONFIRM, recalculates when dirty, syncs signed carryover synchronously to next-month DRAFT, and sends 1 private notification to owner', async () => {
      const { service, prisma, tx, engine, audit, notifications, ctx } =
        createHarness();

      prisma.payslip.findUnique
        // Initial load
        .mockResolvedValueOnce(
          makePayslipRecord({
            needsRecalc: true,
            netPay: new Prisma.Decimal(-657000),
          }),
        )
        // Next-month DRAFT lookup for carryover sync
        .mockResolvedValueOnce({
          id: 'ps-next',
          status: 'DRAFT',
          previousDebt: new Prisma.Decimal(0),
          totalDeductions: new Prisma.Decimal(0),
          netPay: new Prisma.Decimal(3000000),
          calculatedAt: new Date('2026-12-28T10:00:00.000Z'),
          needsRecalc: false,
          inputs: [],
        })
        // Final refreshed detail load
        .mockResolvedValueOnce(
          makePayslipRecord({
            status: 'PENDING_CONFIRM',
            netPay: new Prisma.Decimal(-657000),
            needsRecalc: false,
          }),
        );

      engine.calculateForEmployeeMonth.mockResolvedValueOnce(
        makeCalcResult({ netPay: -657000 }),
      );

      const confirmed = await service.confirm(
        'ps-1',
        { note: 'Đã đối chiếu công đủ' },
        makeManagerUser('branch-1'),
        ctx,
      );

      // Confirm (DRAFT -> PENDING_CONFIRM) recalculates the slip itself, and does NOT push phantom carryover into next-month DRAFT
      expect(engine.calculateForEmployeeMonth).toHaveBeenCalledTimes(1);
      expect(tx.payslip.updateMany).toHaveBeenCalledWith({
        where: { id: 'ps-1', status: 'DRAFT' },
        data: expect.objectContaining({
          status: 'PENDING_CONFIRM',
          timesheetConfirmedById: 'user-mgr',
          needsRecalc: false,
        }),
      });
      expect(tx.payslipHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'CONFIRMED',
          fromStatus: 'DRAFT',
          toStatus: 'PENDING_CONFIRM',
          reason: 'Đã đối chiếu công đủ',
        }),
      });
      expect(prisma.payslipInput.upsert).not.toHaveBeenCalled();
      expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
      expect(audit.record).toHaveBeenCalledTimes(1);
      expect(notifications.notifyUser).toHaveBeenCalledTimes(1);
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'user-emp-1',
        expect.objectContaining({
          type: 'PAYSLIP_CONFIRMED',
          data: expect.objectContaining({
            payslipId: 'ps-1',
            actionUrl: '/dashboard/nhan-vien/emp-1?tab=salary&payslipId=ps-1',
          }),
        }),
      );
      expect(confirmed.status).toBe('PENDING_CONFIRM');
    });

    it('throws 409 on race condition (updateMany.count === 0) during confirm and does not notify', async () => {
      const { service, prisma, tx, notifications, ctx } = createHarness();
      prisma.payslip.findUnique.mockResolvedValueOnce(makePayslipRecord());
      tx.payslip.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        service.confirm('ps-1', {}, makeUser(), ctx),
      ).rejects.toThrow(ConflictException);
      expect(notifications.notifyUser).not.toHaveBeenCalled();
    });

    it('markPaid allows HR/Admin (CONFIRMED -> PAID or partial DEBT + 1 notification), blocks Manager/Employee (403) and swallows notification failures', async () => {
      const { service, prisma, tx, notifications, ctx } = createHarness();

      await expect(
        service.markPaid(
          'ps-1',
          { paymentMethod: 'BANK_TRANSFER' },
          makeManagerUser('branch-1'),
          ctx,
        ),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.markPaid(
          'ps-1',
          { paymentMethod: 'BANK_TRANSFER' },
          makeEmployeeUser('emp-1'),
          ctx,
        ),
      ).rejects.toThrow(ForbiddenException);

      prisma.payslip.findUnique
        .mockResolvedValueOnce(
          makePayslipRecord({
            status: 'CONFIRMED',
            netPay: new Prisma.Decimal(4820000),
          }),
        )
        // Next-month DRAFT lookup for carryover sync (partial pay 4,800,000 of 4,820,000 -> DEBT +20,000)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(
          makePayslipRecord({
            status: 'DEBT',
            netPay: new Prisma.Decimal(4820000),
            paidAmount: new Prisma.Decimal(4800000),
            remainingDebtAmount: new Prisma.Decimal(20000),
            isPartialPayment: true,
            paymentMethod: 'BANK_TRANSFER',
          }),
        );
      notifications.notifyUser.mockRejectedValueOnce(
        new Error('notification bus offline'),
      );

      const paid = await service.markPaid(
        'ps-1',
        {
          paymentMethod: 'BANK_TRANSFER',
          paidAmount: 4800000,
          note: 'Chuyển khoản VCB',
        },
        makeHrUser(),
        ctx,
      );

      expect(tx.payslip.updateMany).toHaveBeenCalledWith({
        where: { id: 'ps-1', status: 'CONFIRMED' },
        data: expect.objectContaining({
          status: 'DEBT',
          paidAmount: new Prisma.Decimal(4800000),
          remainingDebtAmount: new Prisma.Decimal(20000),
          isPartialPayment: true,
          paymentMethod: 'BANK_TRANSFER',
          paidById: 'user-hr',
        }),
      });
      expect(tx.payslipHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'PARTIAL_PAID',
          fromStatus: 'CONFIRMED',
          toStatus: 'DEBT',
          paidAmount: new Prisma.Decimal(4800000),
          metadata: expect.objectContaining({
            isPartialPayment: true,
            remainingDebtAmount: 20000,
          }),
        }),
      });
      expect(notifications.notifyUser).toHaveBeenCalledTimes(1);
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'user-emp-1',
        expect.objectContaining({
          type: 'PAYSLIP_PARTIAL_PAID',
          data: expect.objectContaining({
            actionUrl: '/dashboard/nhan-vien/emp-1?tab=salary&payslipId=ps-1',
          }),
        }),
      );
      expect(paid.status).toBe('DEBT');
      expect(paid.isPartialPayment).toBe(true);
    });

    it('reopen enforces strict roles: HR can reopen PENDING_CONFIRM -> DRAFT (needsRecalc=true), HR reopening PAID -> 403, Admin reopening PAID -> passes', async () => {
      const { service, prisma, tx, ctx } = createHarness();

      // Manager & Employee blocked -> 403
      await expect(
        service.reopen('ps-1', { reason: 'Sửa công' }, makeManagerUser(), ctx),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.reopen('ps-1', { reason: 'Sửa công' }, makeEmployeeUser(), ctx),
      ).rejects.toThrow(ForbiddenException);

      // Missing/short reason -> 400
      await expect(
        service.reopen('ps-1', { reason: 'no' }, makeHrUser(), ctx),
      ).rejects.toThrow(BadRequestException);

      // HR reopens PENDING_CONFIRM -> DRAFT (needsRecalc = true + clears carryover synchronously)
      prisma.payslip.findUnique
        .mockResolvedValueOnce(
          makePayslipRecord({
            status: 'PENDING_CONFIRM',
            netPay: new Prisma.Decimal(-200000),
          }),
        )
        // Next-month safety check lookup (DRAFT -> safe to reopen)
        .mockResolvedValueOnce({
          id: 'ps-next',
          status: 'DRAFT',
          previousDebt: new Prisma.Decimal(-200000),
          inputs: [{ source: 'AUTO' }],
        })
        // Next-month DRAFT lookup for carryover sync
        .mockResolvedValueOnce({
          id: 'ps-next',
          status: 'DRAFT',
          previousDebt: new Prisma.Decimal(-200000),
          totalDeductions: new Prisma.Decimal(200000),
          netPay: new Prisma.Decimal(2800000),
          calculatedAt: new Date('2026-12-28T10:00:00.000Z'),
          needsRecalc: false,
          inputs: [
            {
              id: 'inp-prev',
              source: 'AUTO',
              numericValue: new Prisma.Decimal(-200000),
            },
          ],
        })
        .mockResolvedValueOnce(
          makePayslipRecord({ status: 'DRAFT', needsRecalc: true }),
        );

      const reopenedFromPending = await service.reopen(
        'ps-1',
        { reason: 'Bổ sung bù công ngày 20' },
        makeHrUser(),
        ctx,
      );
      expect(reopenedFromPending.status).toBe('DRAFT');
      expect(tx.payslip.updateMany).toHaveBeenCalledWith({
        where: { id: 'ps-1', status: 'PENDING_CONFIRM' },
        data: expect.objectContaining({
          status: 'DRAFT',
          needsRecalc: true,
          timesheetConfirmedAt: null,
          timesheetConfirmedById: null,
          reopenReason: 'Bổ sung bù công ngày 20',
        }),
      });
      expect(prisma.payslipInput.deleteMany).toHaveBeenCalledWith({
        where: {
          payslipId: 'ps-next',
          fieldKey: 'previousDebt',
          source: 'AUTO',
        },
      });
      expect(prisma.payslip.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'ps-next', status: 'DRAFT' },
          data: expect.objectContaining({
            previousDebt: new Prisma.Decimal(0),
            needsRecalc: false,
          }),
        }),
      );

      // HR attempting to reopen PAID -> 403 Forbidden!
      prisma.payslip.findUnique.mockResolvedValueOnce(
        makePayslipRecord({ status: 'PAID' }),
      );
      await expect(
        service.reopen('ps-1', { reason: 'Nhập sai tiền trả' }, makeHrUser(), ctx),
      ).rejects.toThrow(ForbiddenException);

      // Admin reopening PAID -> defaults to DRAFT (or explicit targetStatus: PENDING_CONFIRM)
      prisma.payslip.findUnique
        .mockResolvedValueOnce(
          makePayslipRecord({
            status: 'PAID',
            paidAmount: new Prisma.Decimal(4820000),
          }),
        )
        // Next-month safety check lookup
        .mockResolvedValueOnce(null)
        // Next-month DRAFT lookup for carryover sync
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(makePayslipRecord({ status: 'PENDING_CONFIRM' }));

      const adminReopened = await service.reopen(
        'ps-1',
        {
          reason: 'Điều chỉnh số tiền đã trả',
          targetStatus: 'PENDING_CONFIRM',
        },
        makeUser(),
        ctx,
      );
      expect(adminReopened.status).toBe('PENDING_CONFIRM');
      expect(tx.payslip.updateMany).toHaveBeenLastCalledWith({
        where: { id: 'ps-1', status: 'PAID' },
        data: expect.objectContaining({
          status: 'PENDING_CONFIRM',
          paidAt: null,
          paidById: null,
          paidAmount: null,
          reopenReason: 'Điều chỉnh số tiền đã trả',
        }),
      });

      // Admin reopening PAID directly to DRAFT (default)
      prisma.payslip.findUnique
        .mockResolvedValueOnce(makePayslipRecord({ status: 'PAID' }))
        // Next-month safety check lookup
        .mockResolvedValueOnce(null)
        // Next-month DRAFT lookup for carryover sync
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(
          makePayslipRecord({ status: 'DRAFT', needsRecalc: true }),
        );

      const adminReopenedDraft = await service.reopen(
        'ps-1',
        { reason: 'Sửa lại bảng công sau trả lương' },
        makeUser(),
        ctx,
      );
      expect(adminReopenedDraft.status).toBe('DRAFT');
      expect(tx.payslip.updateMany).toHaveBeenLastCalledWith({
        where: { id: 'ps-1', status: 'PAID' },
        data: expect.objectContaining({
          status: 'DRAFT',
          needsRecalc: true,
          paidAt: null,
          timesheetConfirmedAt: null,
        }),
      });
    });
  });

  // =========================================================================
  // Chặng 2d: Management list (`listPayslips`), Excel export, and `printBatch`
  // =========================================================================

  describe('listPayslips (P2 Board List + Summary)', () => {
    it('returns paginated items, full-filter summary across all pages, and allows pageSize up to 500', async () => {
      const { service, prisma } = createHarness();
      const pageRows = [
        makePayslipRecord({
          id: 'ps-1',
          employeeNoSnapshot: 'NV001',
          status: 'DRAFT',
          salaryByWorkUnits: new Prisma.Decimal(4000000),
          totalBonus: new Prisma.Decimal(500000),
          grossPay: new Prisma.Decimal(4500000),
          totalDeductions: new Prisma.Decimal(500000),
          previousDebt: new Prisma.Decimal(0),
          netPay: new Prisma.Decimal(4000000),
          paidAmount: null,
          warnings: [],
        }),
        makePayslipRecord({
          id: 'ps-2',
          employeeNoSnapshot: 'NV002',
          status: 'PENDING_CONFIRM',
          salaryByWorkUnits: new Prisma.Decimal(3795484),
          totalBonus: new Prisma.Decimal(1400000),
          grossPay: new Prisma.Decimal(5195000),
          totalDeductions: new Prisma.Decimal(5847000),
          previousDebt: new Prisma.Decimal(-222000),
          netPay: new Prisma.Decimal(-652000),
          paidAmount: null,
          warnings: [{ code: 'NEGATIVE_NET_PAY', message: 'Thực nhận âm' }],
        }),
      ];

      // 3 total matching rows across 2 pages (pageSize=2)
      const allSummaryRows = [
        {
          status: 'DRAFT',
          salaryByWorkUnits: new Prisma.Decimal(4000000),
          totalBonus: new Prisma.Decimal(500000),
          grossPay: new Prisma.Decimal(4500000),
          totalDeductions: new Prisma.Decimal(500000),
          previousDebt: new Prisma.Decimal(0),
          netPay: new Prisma.Decimal(4000000),
          paidAmount: null,
          warnings: [],
        },
        {
          status: 'PENDING_CONFIRM',
          salaryByWorkUnits: new Prisma.Decimal(3795484),
          totalBonus: new Prisma.Decimal(1400000),
          grossPay: new Prisma.Decimal(5195000),
          totalDeductions: new Prisma.Decimal(5847000),
          previousDebt: new Prisma.Decimal(-222000),
          netPay: new Prisma.Decimal(-652000),
          paidAmount: null,
          warnings: [{ code: 'NEGATIVE_NET_PAY', message: 'Thực nhận âm' }],
        },
        {
          status: 'PAID',
          salaryByWorkUnits: new Prisma.Decimal(5000000),
          totalBonus: new Prisma.Decimal(1000000),
          grossPay: new Prisma.Decimal(6000000),
          totalDeductions: new Prisma.Decimal(600000),
          previousDebt: new Prisma.Decimal(450000),
          netPay: new Prisma.Decimal(5850000),
          paidAmount: new Prisma.Decimal(5400000),
          warnings: [],
        },
      ];

      prisma.payslip.findMany
        .mockResolvedValueOnce(pageRows)
        .mockResolvedValueOnce(allSummaryRows);

      const res = await service.listPayslips(
        {
          payrollMonth: '2026-12',
          search: 'NV',
          sortBy: 'netPay',
          sortOrder: 'desc',
          page: 1,
          pageSize: 2,
        },
        makeUser(),
      );

      expect(res.items).toHaveLength(2);
      expect(res.total).toBe(3);
      expect(res.totalPages).toBe(2);
      expect(res.page).toBe(1);
      expect(res.pageSize).toBe(2);
      expect(res.items[0].grossTotal).toBe(res.items[0].grossPay);
      expect(res.items[0].fieldSources.salesRevenue).toBe('MANUAL');
      expect(res.items[1].previousDebt).toBe(-222000);
      expect(res.items[1].previousBalance).toBe(-222000);
      expect(res.items[1].hasWarning).toBe(true);
      expect(res.summary).toEqual({
        totalCount: 3,
        draftCount: 1,
        pendingConfirmCount: 1,
        confirmedCount: 0,
        paidCount: 1,
        debtCount: 0,
        notPaidCount: 0,
        byStatus: {
          DRAFT: 1,
          PENDING_CONFIRM: 1,
          CONFIRMED: 0,
          PAID: 1,
          DEBT: 0,
          NOT_PAID: 0,
        },
        negativeNetPayCount: 1,
        warningCount: 1,
        totalSalaryByWorkUnits: 12795484,
        totalBonus: 2900000,
        totalGrossPay: 15695000,
        totalGrossTotal: 15695000,
        totalDeductions: 6947000,
        totalPreviousDebt: 228000,
        totalPreviousBalance: 228000,
        totalNetPay: 9198000,
        totalPaidAmount: 5400000,
        totalRemainingDebtAmount: 0,
      });

      // Verify pageSize=500 is accepted without clamping below 500
      prisma.payslip.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      const wide = await service.listPayslips(
        { payrollMonth: '2026-12', pageSize: 500 },
        makeUser(),
      );
      expect(wide.pageSize).toBe(500);
      expect(prisma.payslip.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 500, skip: 0 }),
      );
    });

    it('enforces BRANCH scope for manager and throws 403 on foreign branchId', async () => {
      const { service, prisma } = createHarness();
      const manager = makeManagerUser('branch-1');

      await expect(
        service.listPayslips(
          { payrollMonth: '2026-12', branchId: 'branch-2' },
          manager,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.payslip.findMany).not.toHaveBeenCalled();

      prisma.payslip.findMany
        .mockResolvedValueOnce([makePayslipRecord({ branchId: 'branch-1' })])
        .mockResolvedValueOnce([
          {
            status: 'DRAFT',
            salaryByWorkUnits: new Prisma.Decimal(4415484),
            totalBonus: new Prisma.Decimal(950000),
            grossPay: new Prisma.Decimal(5365000),
            totalDeductions: new Prisma.Decimal(545000),
            previousDebt: new Prisma.Decimal(0),
            netPay: new Prisma.Decimal(4820000),
            paidAmount: null,
            warnings: [],
          },
        ]);

      const ok = await service.listPayslips(
        { payrollMonth: '2026-12', branchId: 'branch-1' },
        manager,
      );
      expect(ok.total).toBe(1);
      expect(ok.summary.totalNetPay).toBe(4820000);
    });

    it('enforces SELF scope for employee (403 on foreign employeeId; summary scoped strictly to self)', async () => {
      const { service, prisma } = createHarness();
      const employee = makeEmployeeUser('emp-1');

      await expect(
        service.listPayslips({ employeeId: 'emp-2' }, employee),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.payslip.findMany).not.toHaveBeenCalled();

      prisma.payslip.findMany
        .mockResolvedValueOnce([makePayslipRecord({ employeeId: 'emp-1' })])
        .mockResolvedValueOnce([
          {
            status: 'PAID',
            salaryByWorkUnits: new Prisma.Decimal(4415484),
            totalBonus: new Prisma.Decimal(950000),
            grossPay: new Prisma.Decimal(5365000),
            totalDeductions: new Prisma.Decimal(545000),
            previousDebt: new Prisma.Decimal(0),
            netPay: new Prisma.Decimal(4820000),
            paidAmount: new Prisma.Decimal(4820000),
            warnings: [],
          },
        ]);

      const selfRes = await service.listPayslips(
        { payrollMonth: '2026-12' },
        employee,
      );
      expect(selfRes.total).toBe(1);
      expect(selfRes.summary.paidCount).toBe(1);
      expect(prisma.payslip.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [{ employeeId: 'emp-1' }, { payrollMonth: '2026-12' }],
          },
        }),
      );
    });
  });

  describe('exportExcel (Admin/HR only)', () => {
    it('generates valid .xlsx buffer with Vietnamese columns and totals row + writes AuditLog', async () => {
      const { service, prisma, audit, ctx } = createHarness();
      prisma.payslip.findMany.mockResolvedValueOnce([
        makePayslipRecord({
          id: 'ps-1',
          employeeNoSnapshot: 'NV001',
          fullNameSnapshot: 'Nguyễn Văn A',
          previousDebt: new Prisma.Decimal(450000),
          netPay: new Prisma.Decimal(4820000),
          paidAmount: new Prisma.Decimal(4820000),
          status: 'PAID',
        }),
        makePayslipRecord({
          id: 'ps-2',
          employeeNoSnapshot: 'NV002',
          fullNameSnapshot: 'Trần Thị B',
          previousDebt: new Prisma.Decimal(-652000),
          netPay: new Prisma.Decimal(-652000),
          paidAmount: null,
          status: 'PENDING_CONFIRM',
          warnings: [{ code: 'NEGATIVE_NET_PAY', message: 'Thực nhận âm' }],
        }),
      ]);

      const result = await service.exportExcel(
        { payrollMonth: '2026-12' },
        makeHrUser(),
        ctx,
      );

      expect(result.filename).toBe('bang-luong-2026-12.xlsx');
      expect(result.count).toBe(2);
      // ZIP/XLSX magic header PK\x03\x04
      expect(result.buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(result.buffer as unknown as ArrayBuffer);
      const sheet = wb.worksheets[0];
      expect(sheet.name).toBe('BangLuong_2026-12');
      expect(sheet.rowCount).toBe(4); // header + 2 data rows + Tổng cộng
      expect(sheet.getRow(1).getCell(3).value).toBe('Mã phiếu');
      expect(sheet.getRow(1).getCell(30).value).toBe('Nợ/Dư kỳ trước');
      expect(sheet.getRow(2).getCell(4).value).toBe('NV001');
      expect(sheet.getRow(2).getCell(30).value).toBe(450000);
      expect(sheet.getRow(3).getCell(30).value).toBe(-652000);
      expect(sheet.getRow(4).getCell(5).value).toBe('Tổng cộng (2 phiếu)');
      expect(sheet.getRow(4).getCell(30).value).toBe(-202000); // +450,000 + (-652,000)
      expect(sheet.getRow(4).getCell(32).value).toBe(4168000); // 4,820,000 + (-652,000)

      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'EXPORT',
          entity: 'Payslip',
          after: expect.objectContaining({
            action: 'payslip.export',
            count: 2,
          }),
          ctx,
        }),
      );
    });

    it('rejects manager and employee with 403 Forbidden', async () => {
      const { service, audit, ctx } = createHarness();

      await expect(
        service.exportExcel({ payrollMonth: '2026-12' }, makeManagerUser(), ctx),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.exportExcel({ payrollMonth: '2026-12' }, makeEmployeeUser(), ctx),
      ).rejects.toThrow(ForbiddenException);
      expect(audit.record).not.toHaveBeenCalled();
    });
  });

  describe('printBatch (Section 18 Batch Print)', () => {
    it('validates 1..100 IDs, deduplicates in order, returns 404 when missing', async () => {
      const { service, prisma, ctx } = createHarness();
      const admin = makeUser();

      await expect(
        service.printBatch({ payslipIds: [] }, admin, ctx),
      ).rejects.toThrow(BadRequestException);

      const overLimit = Array.from({ length: 101 }, (_, i) => `ps-${i + 1}`);
      await expect(
        service.printBatch({ payslipIds: overLimit }, admin, ctx),
      ).rejects.toThrow(BadRequestException);

      // Missing ID -> 404
      prisma.payslip.findMany.mockResolvedValueOnce([
        makePayslipRecord({ id: 'ps-1' }),
      ]);
      await expect(
        service.printBatch({ payslipIds: ['ps-1', 'ps-missing'] }, admin, ctx),
      ).rejects.toThrow(NotFoundException);
    });

    it('prints deduplicated ordered payslips for admin/hr and writes AuditLog + PRINT_BATCH history', async () => {
      const { service, prisma, audit, ctx } = createHarness();
      prisma.payslip.findMany.mockResolvedValueOnce([
        makePayslipRecord({ id: 'ps-1', employeeId: 'emp-1', employeeNoSnapshot: 'NV001' }),
        makePayslipRecord({ id: 'ps-2', employeeId: 'emp-2', employeeNoSnapshot: 'NV002', branchId: 'branch-2' }),
      ]);

      const res = await service.printBatch(
        { payslipIds: ['ps-2', 'ps-1', 'ps-2'] },
        makeHrUser(),
        ctx,
      );

      expect(res.total).toBe(2);
      expect(res.items.map((i) => i.id)).toEqual(['ps-2', 'ps-1']);
      expect(typeof res.printedAt).toBe('string');

      expect(prisma.payslipHistory.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            payslipId: 'ps-2',
            action: 'PRINT_BATCH',
            actorId: 'user-hr',
          }),
          expect.objectContaining({
            payslipId: 'ps-1',
            action: 'PRINT_BATCH',
            actorId: 'user-hr',
          }),
        ],
      });
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'EXPORT',
          entity: 'Payslip',
          after: expect.objectContaining({
            action: 'payslip.print_batch',
            payslipIds: ['ps-2', 'ps-1'],
            count: 2,
          }),
          ctx,
        }),
      );
    });

    it('rejects manager (BRANCH) with 403 if even 1 payslip is in another branch (no partial return/audit)', async () => {
      const { service, prisma, audit, ctx } = createHarness();
      prisma.payslip.findMany.mockResolvedValueOnce([
        makePayslipRecord({ id: 'ps-1', branchId: 'branch-1' }),
        makePayslipRecord({
          id: 'ps-other',
          branchId: 'branch-2',
          employee: { ...makePayslipRecord().employee, primaryBranchId: 'branch-2' },
        }),
      ]);

      await expect(
        service.printBatch(
          { payslipIds: ['ps-1', 'ps-other'] },
          makeManagerUser('branch-1'),
          ctx,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(prisma.payslipHistory.createMany).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
    });

    it('allows employee (SELF) to print own payslip and rejects 403 if mixed with colleague payslip', async () => {
      const { service, prisma, audit, ctx } = createHarness();
      const employee = makeEmployeeUser('emp-1');

      // Own payslip -> succeeds
      prisma.payslip.findMany.mockResolvedValueOnce([
        makePayslipRecord({ id: 'ps-own', employeeId: 'emp-1' }),
      ]);
      const ok = await service.printBatch(
        { payslipIds: ['ps-own'] },
        employee,
        ctx,
      );
      expect(ok.total).toBe(1);
      expect(ok.items[0].id).toBe('ps-own');

      // Mixed with colleague -> 403 Forbidden
      jest.clearAllMocks();
      prisma.payslip.findMany.mockResolvedValueOnce([
        makePayslipRecord({ id: 'ps-own', employeeId: 'emp-1' }),
        makePayslipRecord({ id: 'ps-colleague', employeeId: 'emp-2' }),
      ]);
      await expect(
        service.printBatch({ payslipIds: ['ps-own', 'ps-colleague'] }, employee, ctx),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.payslipHistory.createMany).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
    });
  });

  describe('multi-line adjustments (line-items CRUD, validation, locks, RBAC, IDOR, legacy bridge)', () => {
    const now = new Date('2026-12-20T10:00:00.000Z');
    const makeLineRow = (overrides: Record<string, unknown> = {}) => ({
      id: 'li-1',
      payslipId: 'ps-1',
      type: 'OTHER_BONUS' as const,
      amount: 150000,
      reason: 'Thưởng hỗ trợ lễ',
      advanceDate: null as Date | null,
      sortOrder: 0,
      createdById: 'user-admin',
      createdBy: { id: 'user-admin', fullName: 'Admin' },
      updatedById: 'user-admin',
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });

    it('addLineItem validates required reason (OTHER_BONUS / OTHER_PENALTY), advanceDate (SALARY_ADVANCE), and positive integer amount (400)', async () => {
      const { service, prisma, ctx } = createHarness();
      const admin = makeUser();
      prisma.payslip.findUnique.mockResolvedValue(
        makePayslipRecord({ status: 'DRAFT', lineItems: [] }),
      );

      // Missing / blank reason for OTHER_BONUS -> 400
      await expect(
        service.addLineItem(
          'ps-1',
          { type: 'OTHER_BONUS', amount: 100000, reason: '   ' },
          admin,
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      // Missing reason for OTHER_PENALTY -> 400
      await expect(
        service.addLineItem(
          'ps-1',
          { type: 'OTHER_PENALTY', amount: 50000 },
          admin,
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      // Missing advanceDate for SALARY_ADVANCE -> 400
      await expect(
        service.addLineItem(
          'ps-1',
          { type: 'SALARY_ADVANCE', amount: 500000, reason: 'Ứng đợt 1' },
          admin,
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      // Invalid calendar date (Feb 31) -> 400
      await expect(
        service.addLineItem(
          'ps-1',
          {
            type: 'SALARY_ADVANCE',
            amount: 500000,
            advanceDate: '2026-02-31',
          },
          admin,
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      // Non-positive or non-integer amount -> 400
      await expect(
        service.addLineItem(
          'ps-1',
          { type: 'OTHER_BONUS', amount: 0, reason: 'Hợp lệ' },
          admin,
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.addLineItem(
          'ps-1',
          { type: 'OTHER_BONUS', amount: 100.5, reason: 'Hợp lệ' },
          admin,
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('blocks all line-item writes, updateInputs, and recalculate with 409 Conflict when payslip != DRAFT OR TimesheetPeriod is LOCKED', async () => {
      const { service, prisma, ctx } = createHarness();
      const admin = makeUser();

      // Non-DRAFT payslip (PENDING_CONFIRM) -> 409
      prisma.payslip.findUnique.mockResolvedValue(
        makePayslipRecord({
          status: 'PENDING_CONFIRM',
          lineItems: [makeLineRow()],
        }),
      );
      await expect(
        service.addLineItem(
          'ps-1',
          { type: 'OTHER_BONUS', amount: 100000, reason: 'Thưởng thêm' },
          admin,
          ctx,
        ),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.updateLineItem('ps-1', 'li-1', { amount: 200000 }, admin, ctx),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.deleteLineItem('ps-1', 'li-1', admin, ctx),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.replaceLineItems(
          'ps-1',
          { type: 'OTHER_BONUS', items: [] },
          admin,
          ctx,
        ),
      ).rejects.toThrow(ConflictException);

      // DRAFT payslip, but TimesheetPeriod overlapping 2026-12 is LOCKED -> 409 on ALL edit/recalc operations
      prisma.payslip.findUnique.mockResolvedValue(
        makePayslipRecord({
          status: 'DRAFT',
          payrollMonth: '2026-12',
          lineItems: [makeLineRow()],
        }),
      );
      prisma.timesheetPeriod.findFirst.mockResolvedValue({
        id: 'tp-locked',
        startDate: new Date('2026-12-01T00:00:00.000Z'),
        endDate: new Date('2026-12-31T00:00:00.000Z'),
      });

      await expect(
        service.addLineItem(
          'ps-1',
          { type: 'OTHER_BONUS', amount: 100000, reason: 'Thưởng thêm' },
          admin,
          ctx,
        ),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.updateLineItem('ps-1', 'li-1', { amount: 200000 }, admin, ctx),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.deleteLineItem('ps-1', 'li-1', admin, ctx),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.replaceLineItems(
          'ps-1',
          { type: 'OTHER_BONUS', items: [] },
          admin,
          ctx,
        ),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.updateInputs(
          'ps-1',
          { reason: 'Sửa khi kỳ công khóa', inputs: [{ fieldKey: 'hotelBonus', value: 100000 }] },
          admin,
          ctx,
        ),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.recalculate('ps-1', { reason: 'Tính lại khi kỳ công khóa' }, admin, ctx),
      ).rejects.toThrow(ConflictException);
    });

    it('enforces RBAC (SELF -> 403, foreign BRANCH -> 403) and IDOR protection (wrong itemId -> 404)', async () => {
      const { service, prisma, ctx } = createHarness();
      const employee = makeEmployeeUser('emp-1');
      const foreignManager = makeManagerUser('branch-2');
      const ownManager = makeManagerUser('branch-1');

      prisma.payslip.findUnique.mockResolvedValue(
        makePayslipRecord({
          id: 'ps-1',
          branchId: 'branch-1',
          status: 'DRAFT',
          lineItems: [makeLineRow({ id: 'li-1', payslipId: 'ps-1' })],
        }),
      );

      // SELF blocked 403
      await expect(
        service.addLineItem(
          'ps-1',
          { type: 'OTHER_BONUS', amount: 100000, reason: 'Tự thưởng' },
          employee,
          ctx,
        ),
      ).rejects.toThrow(ForbiddenException);

      // Manager of branch-2 blocked 403 on branch-1 payslip
      await expect(
        service.addLineItem(
          'ps-1',
          { type: 'OTHER_BONUS', amount: 100000, reason: 'Khác CN' },
          foreignManager,
          ctx,
        ),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.deleteLineItem('ps-1', 'li-1', foreignManager, ctx),
      ).rejects.toThrow(ForbiddenException);

      // IDOR: itemId does not belong to ps-1 -> 404 NotFoundException
      await expect(
        service.updateLineItem('ps-1', 'li-from-other-payslip', { amount: 200000 }, ownManager, ctx),
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.deleteLineItem('ps-1', 'li-from-other-payslip', ownManager, ctx),
      ).rejects.toThrow(NotFoundException);
    });

    it('persists line item, recalculates, writes PayslipHistory + AuditLog, and bridges legacy PATCH /:id/inputs', async () => {
      const { service, prisma, tx, engine, audit, ctx } = createHarness();
      const ownManager = makeManagerUser('branch-1');

      const afterRecord = makePayslipRecord({
        otherBonus: new Prisma.Decimal(150000),
        lineItems: [makeLineRow({ id: 'li-new', amount: 150000, reason: 'Thưởng hỗ trợ lễ' })],
      });
      prisma.payslip.findUnique
        .mockResolvedValueOnce(makePayslipRecord({ lineItems: [] }))
        .mockResolvedValueOnce(afterRecord);
      engine.calculateForEmployeeMonth.mockResolvedValueOnce(
        makeCalcResult({ otherBonus: 150000, totalBonus: 650000, grossPay: 4850000, netPay: 4100000 }),
      );

      const added = await service.addLineItem(
        'ps-1',
        { type: 'OTHER_BONUS', amount: 150000, reason: 'Thưởng hỗ trợ lễ' },
        ownManager,
        ctx,
      );

      expect(tx.payslipLineItem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            payslipId: 'ps-1',
            type: 'OTHER_BONUS',
            amount: 150000,
            reason: 'Thưởng hỗ trợ lễ',
            advanceDate: null,
          }),
        }),
      );
      expect(tx.payslipHistory.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            payslipId: 'ps-1',
            action: 'MANUAL_EDIT',
            fieldKey: 'otherBonus',
            metadata: expect.objectContaining({
              lineItemAction: 'ADD',
              lineItemType: 'OTHER_BONUS',
            }),
          }),
        }),
      );
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          entity: 'Payslip',
          entityId: 'ps-1',
        }),
      );
      expect(added.otherBonusItems).toHaveLength(1);
      expect(added.lineItems).toHaveLength(1);
      expect(added.fieldSources.otherBonus).toBe('MANUAL');

      // Legacy PATCH /:id/inputs bridge for salary advance (>0 -> 1 line item, 0/resetToAuto -> delete)
      jest.clearAllMocks();
      prisma.payslip.findUnique
        .mockResolvedValueOnce(makePayslipRecord({ lineItems: [] }))
        .mockResolvedValueOnce(
          makePayslipRecord({
            advanceDeduction: new Prisma.Decimal(1000000),
            lineItems: [
              makeLineRow({
                id: 'li-adv',
                type: 'SALARY_ADVANCE',
                amount: 1000000,
                reason: 'Tạm ứng qua inputs cũ',
                advanceDate: new Date('2026-12-05T00:00:00.000Z'),
              }),
            ],
          }),
        );
      engine.calculateForEmployeeMonth.mockResolvedValueOnce(
        makeCalcResult({ advanceDeduction: 1000000 }),
      );

      const bridged = await service.updateInputs(
        'ps-1',
        {
          reason: 'Tạm ứng qua inputs cũ',
          inputs: [{ fieldKey: 'advanceDeduction', value: 1000000 }],
        },
        ownManager,
        ctx,
      );

      expect(tx.payslipLineItem.deleteMany).toHaveBeenCalledWith({
        where: { payslipId: 'ps-1', type: 'SALARY_ADVANCE' },
      });
      expect(tx.payslipLineItem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            payslipId: 'ps-1',
            type: 'SALARY_ADVANCE',
            amount: 1000000,
            reason: 'Tạm ứng qua inputs cũ',
          }),
        }),
      );
      expect(bridged.salaryAdvanceItems).toHaveLength(1);
      expect(bridged.salaryAdvanceItems[0].advanceDate).toBe('2026-12-05');
    });
  });
});
