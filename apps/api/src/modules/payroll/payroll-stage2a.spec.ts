import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@nexus/database';
import {
  branchIdsForPeriod,
  type RequestUser,
} from '../../common/decorators/current-user.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import type { AuditContext, AuditService } from '../../core/audit/audit.service';
import type { NotificationService } from '../../core/notification/notification.service';
import type { PrismaService } from '../../core/prisma/prisma.service';
import { PAYSLIP_PERMISSIONS } from './payslips/dto';
import {
  computePreviousPeriodCarryover,
  formatVndAmount,
} from './payslips/payslip-carryover.util';
import type { PayslipCalculationEngine } from './payslips/payslip-calculation.engine';
import type { PayslipSyncService } from './payslips/payslip-sync.service';
import { PayslipsController } from './payslips/payslips.controller';
import { PayslipsService } from './payslips/payslips.service';
import { PayrollPeriodsService } from './periods/payroll-periods.service';
import { SalaryAdvancesController } from './salary-advances/salary-advances.controller';
import { SalaryAdvancesService } from './salary-advances/salary-advances.service';

const CTX: AuditContext = {
  actorId: 'user-admin',
  ip: '127.0.0.1',
  ua: 'jest-stage2a',
};

function makeAdmin(): RequestUser {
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
  };
}

function makeHr(): RequestUser {
  return {
    ...makeAdmin(),
    id: 'user-hr',
    email: 'hr@nexus.local',
    roles: ['hr'],
    isSuperAdmin: false,
    employeeId: 'emp-hr',
  };
}

function makeManager(branchId = 'branch-1'): RequestUser {
  return {
    id: 'user-mgr',
    email: 'mgr@nexus.local',
    roles: ['manager'],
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
    isSuperAdmin: false,
    employeeId: 'emp-mgr',
    branchAssignments: [
      {
        branchId,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
      },
    ],
  };
}

function makeEmployee(employeeId = 'emp-1'): RequestUser {
  return {
    id: `user-${employeeId}`,
    email: `${employeeId}@nexus.local`,
    roles: ['employee'],
    permissions: [PAYSLIP_PERMISSIONS.READ],
    permissionScopes: {
      [PAYSLIP_PERMISSIONS.READ]: 'SELF',
    },
    isSuperAdmin: false,
    employeeId,
    branchAssignments: [],
  };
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
    branchNameSnapshot: 'Chi nhánh 1',
    status: 'PENDING_CONFIRM' as const,
    hoursPerWorkUnit: new Prisma.Decimal(5),
    standardWorkUnits: 31,
    regularHours: new Prisma.Decimal(140),
    overtimeHours: new Prisma.Decimal(0),
    overtimeWeightedHours: new Prisma.Decimal(0),
    totalHours: new Prisma.Decimal(140),
    actualWorkUnits: new Prisma.Decimal(28),
    probationDays: 0,
    probationWorkUnits: new Prisma.Decimal(0),
    probationHours: new Prisma.Decimal(0),
    officialDays: 28,
    officialWorkUnits: new Prisma.Decimal(28),
    officialHours: new Prisma.Decimal(140),
    probationRate: new Prisma.Decimal(80),
    probationPay: new Prisma.Decimal(0),
    officialPay: new Prisma.Decimal(5000000),
    hourlyRate: new Prisma.Decimal(30000),
    baseSalary: new Prisma.Decimal(5000000),
    seniorityAllowance: new Prisma.Decimal(0),
    responsibilityAllowance: new Prisma.Decimal(0),
    totalBaseSalary: new Prisma.Decimal(5000000),
    salaryByWorkUnits: new Prisma.Decimal(5000000),
    attendanceBonus: new Prisma.Decimal(0),
    attendanceBonusDetail: null,
    holidayBonus: new Prisma.Decimal(0),
    pointBonus: new Prisma.Decimal(0),
    salesRevenue: new Prisma.Decimal(0),
    salesBonusRate: new Prisma.Decimal(0),
    salesBonus: new Prisma.Decimal(0),
    spaRevenue: new Prisma.Decimal(0),
    spaBonusRate: new Prisma.Decimal(0),
    spaBonus: new Prisma.Decimal(0),
    hotelBonus: new Prisma.Decimal(0),
    otherBonus: new Prisma.Decimal(0),
    totalBonus: new Prisma.Decimal(0),
    grossPay: new Prisma.Decimal(5000000),
    lateMinutes: 0,
    latePenalty: new Prisma.Decimal(0),
    earlyLeaveMinutes: 0,
    earlyLeavePenalty: new Prisma.Decimal(0),
    missingPunchCount: 0,
    missingPunchPenalty: new Prisma.Decimal(0),
    workPenalty: new Prisma.Decimal(0),
    workCompensationPenalty: new Prisma.Decimal(0),
    socialInsuranceApplies: false,
    socialInsuranceSalary: new Prisma.Decimal(0),
    socialInsuranceRate: new Prisma.Decimal(0),
    socialInsuranceDeduction: new Prisma.Decimal(0),
    socialInsuranceEmployerAmount: new Prisma.Decimal(0),
    otherDeduction: new Prisma.Decimal(0),
    advanceDeduction: new Prisma.Decimal(0),
    previousDebt: new Prisma.Decimal(0),
    totalDeductions: new Prisma.Decimal(0),
    netPay: new Prisma.Decimal(5000000),
    paidAmount: null,
    remainingDebtAmount: new Prisma.Decimal(0),
    isPartialPayment: false,
    paymentMethod: null,
    paymentNote: null,
    note: null,
    compensationSnapshot: { latest: { id: 'comp-1' }, effectiveSlices: [], segments: [] },
    dailyBreakdown: [],
    warnings: [],
    gracePoolSummary: null,
    policySnapshot: null,
    calculatedAt: now,
    timesheetConfirmedAt: now,
    timesheetConfirmedById: 'user-mgr',
    confirmedAt: null,
    confirmedById: null,
    confirmedOnBehalf: false,
    confirmReason: null,
    paidAt: null,
    paidById: null,
    debtMarkedAt: null,
    debtMarkedById: null,
    debtNote: null,
    notPaidAt: null,
    notPaidById: null,
    notPaidReason: null,
    feedbackAt: null,
    feedbackById: null,
    feedbackNote: null,
    reopenedAt: null,
    reopenedById: null,
    reopenReason: null,
    needsRecalc: false,
    dirtySince: null,
    recalcUpdatedAt: now,
    recalcLockedAt: null,
    recalcVersion: 1,
    recalcError: null,
    createdAt: now,
    updatedAt: now,
    employee: {
      id: 'emp-1',
      employeeNo: 'NV001',
      fullName: 'Nguyễn Văn A',
      userId: 'user-emp-1',
      primaryBranchId: 'branch-1',
      jobTitle: 'Nhân viên',
      department: { id: 'dept-1', name: 'Bán hàng' },
      position: { id: 'pos-1', title: 'Nhân viên' },
    },
    branch: { id: 'branch-1', code: 'CN1', name: 'Chi nhánh 1' },
    timesheetConfirmedBy: { id: 'user-mgr', fullName: 'Quản lý CN1' },
    confirmedBy: null,
    paidBy: null,
    debtMarkedBy: null,
    notPaidBy: null,
    feedbackBy: null,
    reopenedBy: null,
    inputs: [],
    lineItems: [],
    histories: [],
    ...overrides,
  };
}

describe('Payroll Stage 2a (Item 216) — State Machine, RBAC, Salary Advances, Ledger, Warnings & Periods', () => {
  describe('1. computePreviousPeriodCarryover (all 6 PayslipStatus values) & formatVndAmount', () => {
    it('returns 0 for DRAFT, PENDING_CONFIRM, CONFIRMED, NOT_PAID and carries DEBT / PAID balances accurately', () => {
      // DRAFT / PENDING_CONFIRM / CONFIRMED -> ALWAYS 0 (never phantom company/employee debt before settlement)
      expect(
        computePreviousPeriodCarryover({ status: 'DRAFT', netPay: 5000000 }),
      ).toBe(0);
      expect(
        computePreviousPeriodCarryover({ status: 'DRAFT', netPay: -350000 }),
      ).toBe(0);
      expect(
        computePreviousPeriodCarryover({
          status: 'PENDING_CONFIRM',
          netPay: 5000000,
        }),
      ).toBe(0);
      expect(
        computePreviousPeriodCarryover({
          status: 'PENDING_CONFIRM',
          netPay: -350000,
        }),
      ).toBe(0);
      expect(
        computePreviousPeriodCarryover({ status: 'CONFIRMED', netPay: 5000000 }),
      ).toBe(0);
      expect(
        computePreviousPeriodCarryover({ status: 'CONFIRMED', netPay: -350000 }),
      ).toBe(0);
      // DEBT negative netPay -> negative carryover (employee owes company)
      expect(
        computePreviousPeriodCarryover({
          status: 'DEBT',
          netPay: -450000,
          paidAmount: 0,
        }),
      ).toBe(-450000);
      expect(
        computePreviousPeriodCarryover({
          status: 'DEBT',
          netPay: -272000,
          paidAmount: null,
        }),
      ).toBe(-272000);
      // DEBT partial payment (5M net, 3M paid) -> +2M carryover (company owes employee)
      expect(
        computePreviousPeriodCarryover({
          status: 'DEBT',
          netPay: 5000000,
          paidAmount: 3000000,
        }),
      ).toBe(2000000);
      // DEBT unpaid positive (5M net, 0 paid) -> +5M carryover
      expect(
        computePreviousPeriodCarryover({
          status: 'DEBT',
          netPay: 5000000,
          paidAmount: 0,
        }),
      ).toBe(5000000);
      // PAID full -> 0; PAID partial/zero -> unpaid difference; PAID negative -> negative debt
      expect(
        computePreviousPeriodCarryover({
          status: 'PAID',
          netPay: 5000000,
          paidAmount: 5000000,
        }),
      ).toBe(0);
      expect(
        computePreviousPeriodCarryover({
          status: 'PAID',
          netPay: 5000000,
          paidAmount: 3000000,
        }),
      ).toBe(2000000);
      expect(
        computePreviousPeriodCarryover({
          status: 'PAID',
          netPay: -272000,
          paidAmount: 0,
        }),
      ).toBe(-272000);
      // NOT_PAID -> ALWAYS 0 (never creates carry-over debt!)
      expect(
        computePreviousPeriodCarryover({
          status: 'NOT_PAID',
          netPay: 5000000,
          paidAmount: 0,
        }),
      ).toBe(0);
      expect(
        computePreviousPeriodCarryover({
          status: 'NOT_PAID',
          netPay: -450000,
          paidAmount: 0,
        }),
      ).toBe(0);
    });

    it('formatVndAmount formats Vietnamese dot thousand separators deterministically across signs', () => {
      expect(formatVndAmount(-272000)).toBe('-272.000đ');
      expect(formatVndAmount(-1234567)).toBe('-1.234.567đ');
      expect(formatVndAmount(0)).toBe('0đ');
      expect(formatVndAmount(-0)).toBe('0đ');
      expect(formatVndAmount(500)).toBe('500đ');
      expect(formatVndAmount(2406000)).toBe('2.406.000đ');
      expect(formatVndAmount(Number.NaN)).toBe('0đ');
    });

    it('branchIdsForPeriod falls back to primaryBranchId when branchAssignments is empty and respects explicit assignment windows', () => {
      const from = new Date('2026-08-01T00:00:00.000Z');
      const to = new Date('2026-08-31T23:59:59.999Z');

      // Fallback when branchAssignments is empty or omitted
      const mgrPrimaryOnly: RequestUser = {
        ...makeManager('branch-hn'),
        branchAssignments: [],
        primaryBranchId: 'branch-hn',
      };
      expect(branchIdsForPeriod(mgrPrimaryOnly, from, to)).toEqual(['branch-hn']);

      const mgrNoAssignmentsField: RequestUser = {
        ...makeManager('branch-hn'),
        branchAssignments: undefined,
        primaryBranchId: 'branch-hn',
      };
      expect(branchIdsForPeriod(mgrNoAssignmentsField, from, to)).toEqual(['branch-hn']);

      // No assignments and no primaryBranchId -> empty
      const mgrUnassigned: RequestUser = {
        ...makeManager('branch-hn'),
        branchAssignments: [],
        primaryBranchId: null,
      };
      expect(branchIdsForPeriod(mgrUnassigned, from, to)).toEqual([]);

      // Explicit active assignment overrides primaryBranchId
      const mgrActiveAssignment: RequestUser = {
        ...makeManager('branch-hn'),
        primaryBranchId: 'branch-hn',
        branchAssignments: [
          {
            branchId: 'branch-nk',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            effectiveTo: null,
          },
        ],
      };
      expect(branchIdsForPeriod(mgrActiveAssignment, from, to)).toEqual(['branch-nk']);

      // Explicit expired assignment does NOT fall back to primaryBranchId for out-of-range period
      const mgrExpiredAssignment: RequestUser = {
        ...makeManager('branch-hn'),
        primaryBranchId: 'branch-hn',
        branchAssignments: [
          {
            branchId: 'branch-hn',
            effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
            effectiveTo: new Date('2025-12-31T23:59:59.999Z'),
          },
        ],
      };
      expect(branchIdsForPeriod(mgrExpiredAssignment, from, to)).toEqual([]);
    });
  });

  describe('2. Route Ordering & PermissionsGuard (SELF safety)', () => {
    const reflector = new Reflector();
    const guard = new PermissionsGuard(reflector);

    function execCtx<T extends object>(
      Cls: new (...args: never[]) => T,
      handler: keyof T,
      user: RequestUser,
    ): ExecutionContext {
      return {
        getHandler: () => Cls.prototype[handler],
        getClass: () => Cls,
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      } as unknown as ExecutionContext;
    }

    it('declares all static routes before :id on PayslipsController & SalaryAdvancesController', () => {
      const psMethods = Object.getOwnPropertyNames(PayslipsController.prototype).filter(
        (m) => m !== 'constructor' && m !== 'auditContext',
      );
      const psPaths = psMethods.map((m) =>
        Reflect.getMetadata(
          PATH_METADATA,
          PayslipsController.prototype[m as keyof PayslipsController],
        ),
      );
      const psIdIdx = psPaths.indexOf(':id');
      expect(psIdIdx).toBeGreaterThan(0);
      for (const staticPath of [
        'me',
        'me/:id',
        'me/:id/confirm',
        'me/:id/feedback',
        'pre-lock-warnings',
        'confirm-batch',
        'export',
        'print-batch',
        'ensure',
      ]) {
        const idx = psPaths.indexOf(staticPath);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(psIdIdx);
      }

      const saMethods = Object.getOwnPropertyNames(
        SalaryAdvancesController.prototype,
      ).filter((m) => m !== 'constructor' && m !== 'auditContext');
      const saPaths = saMethods.map((m) =>
        Reflect.getMetadata(
          PATH_METADATA,
          SalaryAdvancesController.prototype[m as keyof SalaryAdvancesController],
        ),
      );
      const saIdIdx = saPaths.indexOf(':id');
      expect(saIdIdx).toBeGreaterThan(0);
      for (const staticPath of ['me', 'me/ledger', 'ledger', 'ledger/:employeeId']) {
        const idx = saPaths.indexOf(staticPath);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(saIdIdx);
      }
    });

    it('allows SELF employee through PermissionsGuard on /me/:id/confirm, /me/:id/feedback, /me/ledger while blocking admin/write endpoints', () => {
      const emp = makeEmployee('emp-1');
      expect(
        guard.canActivate(execCtx(PayslipsController, 'getMyPayslipById', emp)),
      ).toBe(true);
      expect(
        guard.canActivate(execCtx(PayslipsController, 'confirmMyPayslip', emp)),
      ).toBe(true);
      expect(
        guard.canActivate(execCtx(PayslipsController, 'feedbackMyPayslip', emp)),
      ).toBe(true);
      expect(
        guard.canActivate(execCtx(SalaryAdvancesController, 'getMyLedger', emp)),
      ).toBe(true);

      expect(() =>
        guard.canActivate(execCtx(PayslipsController, 'markDebt', emp)),
      ).toThrow(ForbiddenException);
      expect(() =>
        guard.canActivate(execCtx(PayslipsController, 'markNotPaid', emp)),
      ).toThrow(ForbiddenException);
      expect(() =>
        guard.canActivate(execCtx(SalaryAdvancesController, 'create', emp)),
      ).toThrow(ForbiddenException);
    });
  });

  describe('3. PayslipsService State Machine (CONFIRMED, FEEDBACK, PARTIAL_PAID, DEBT, NOT_PAID, REOPEN safety)', () => {
    function createPayslipsHarness() {
      const tx = {
        payslip: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        payslipHistory: {
          create: jest.fn().mockResolvedValue({ id: 'hist-1' }),
        },
        payslipInput: {
          upsert: jest.fn(),
          deleteMany: jest.fn(),
        },
        payslipLineItem: {
          create: jest.fn(),
          updateMany: jest.fn(),
          deleteMany: jest.fn(),
        },
      };
      const prisma = {
        payslip: {
          findUnique: jest.fn(),
          findMany: jest.fn().mockResolvedValue([]),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        payrollPeriod: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
        timesheetPeriod: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
        },
        payslipInput: {
          upsert: jest.fn(),
          deleteMany: jest.fn(),
        },
        payslipHistory: {
          create: jest.fn(),
          findMany: jest.fn().mockResolvedValue([]),
        },
        payslipLineItem: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        salaryAdvance: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        companySetting: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
        rewardPenaltyLine: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        employee: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        attendance: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        leaveRequest: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        attendanceCorrectionRequest: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        payrollSettings: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ maxSalaryAdvancePercent: new Prisma.Decimal(50) }),
        },
        $transaction: jest.fn(async (cb: (client: typeof tx) => Promise<unknown>) =>
          cb(tx),
        ),
      };
      const engine = {
        calculateForEmployeeMonth: jest.fn(),
      };
      const payslipSync = {
        ensureDraft: jest.fn(),
        markNeedsRecalc: jest.fn(),
      };
      const audit = { record: jest.fn().mockResolvedValue(undefined) };
      const notifications = { notifyUser: jest.fn().mockResolvedValue(undefined) };

      const service = new PayslipsService(
        prisma as unknown as PrismaService,
        engine as unknown as PayslipCalculationEngine,
        payslipSync as unknown as PayslipSyncService,
        audit as unknown as AuditService,
        notifications as unknown as NotificationService,
      );
      return { service, prisma, tx, notifications, audit };
    }

    it('employee self-confirms own PENDING_CONFIRM payslip without mandatory reason; foreign employee gets 403', async () => {
      const { service, prisma, tx } = createPayslipsHarness();
      const emp1 = makeEmployee('emp-1');
      const emp2 = makeEmployee('emp-2');

      prisma.payslip.findUnique.mockResolvedValueOnce(
        makePayslipRecord({ status: 'PENDING_CONFIRM', employeeId: 'emp-1' }),
      );
      await expect(
        service.employeeConfirm('ps-1', {}, emp2, CTX, { selfOnly: true }),
      ).rejects.toThrow(ForbiddenException);

      prisma.payslip.findUnique
        .mockResolvedValueOnce(
          makePayslipRecord({ status: 'PENDING_CONFIRM', employeeId: 'emp-1' }),
        )
        .mockResolvedValueOnce(
          makePayslipRecord({
            status: 'CONFIRMED',
            confirmedOnBehalf: false,
            confirmedById: emp1.id,
          }),
        );

      const res = await service.employeeConfirm('ps-1', {}, emp1, CTX, {
        selfOnly: true,
      });
      expect(res.status).toBe('CONFIRMED');
      expect(tx.payslip.updateMany).toHaveBeenCalledWith({
        where: { id: 'ps-1', status: 'PENDING_CONFIRM' },
        data: expect.objectContaining({
          status: 'CONFIRMED',
          confirmedOnBehalf: false,
          confirmedById: emp1.id,
        }),
      });
      expect(tx.payslipHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'EMPLOYEE_CONFIRMED',
          isOnBehalf: false,
          fromStatus: 'PENDING_CONFIRM',
          toStatus: 'CONFIRMED',
        }),
      });
    });

    it('manager on-behalf confirm requires reason (>= 3 chars), checks branch scope, sets confirmedOnBehalf=true', async () => {
      const { service, prisma, tx, notifications } = createPayslipsHarness();
      const mgrBranch1 = makeManager('branch-1');
      const mgrBranch2 = makeManager('branch-2');

      // Foreign branch -> 403
      prisma.payslip.findUnique.mockResolvedValueOnce(
        makePayslipRecord({ status: 'PENDING_CONFIRM', branchId: 'branch-1' }),
      );
      await expect(
        service.employeeConfirm(
          'ps-1',
          { reason: 'NV đi công tác' },
          mgrBranch2,
          CTX,
        ),
      ).rejects.toThrow(ForbiddenException);

      // Missing reason -> 400
      prisma.payslip.findUnique.mockResolvedValueOnce(
        makePayslipRecord({ status: 'PENDING_CONFIRM', branchId: 'branch-1' }),
      );
      await expect(
        service.employeeConfirm('ps-1', { reason: 'ok' }, mgrBranch1, CTX),
      ).rejects.toThrow(BadRequestException);

      // Valid on-behalf confirm -> CONFIRMED with confirmedOnBehalf=true & notification
      prisma.payslip.findUnique
        .mockResolvedValueOnce(
          makePayslipRecord({ status: 'PENDING_CONFIRM', branchId: 'branch-1' }),
        )
        .mockResolvedValueOnce(
          makePayslipRecord({
            status: 'CONFIRMED',
            confirmedOnBehalf: true,
            confirmReason: 'NV đã xác nhận qua Zalo',
          }),
        );

      const res = await service.employeeConfirm(
        'ps-1',
        { reason: 'NV đã xác nhận qua Zalo' },
        mgrBranch1,
        CTX,
      );
      expect(res.status).toBe('CONFIRMED');
      expect(res.confirmedOnBehalf).toBe(true);
      expect(tx.payslipHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'EMPLOYEE_CONFIRMED',
          isOnBehalf: true,
          reason: 'NV đã xác nhận qua Zalo',
        }),
      });
      expect(notifications.notifyUser).toHaveBeenCalledTimes(1);
    });

    it('employee feedback moves PENDING_CONFIRM -> DRAFT with mandatory reason and notifies manager', async () => {
      const { service, prisma, tx, notifications } = createPayslipsHarness();
      const emp1 = makeEmployee('emp-1');

      prisma.payslip.findUnique
        .mockResolvedValueOnce(
          makePayslipRecord({ status: 'PENDING_CONFIRM', employeeId: 'emp-1' }),
        )
        .mockResolvedValueOnce(null) // next-month sync
        .mockResolvedValueOnce(
          makePayslipRecord({
            status: 'DRAFT',
            feedbackNote: 'Thiếu 3 giờ tăng ca ngày 15/12',
          }),
        );

      const res = await service.submitFeedback(
        'ps-1',
        { reason: 'Thiếu 3 giờ tăng ca ngày 15/12' },
        emp1,
        CTX,
        { selfOnly: true },
      );
      expect(res.status).toBe('DRAFT');
      expect(res.feedbackNote).toBe('Thiếu 3 giờ tăng ca ngày 15/12');
      expect(tx.payslip.updateMany).toHaveBeenCalledWith({
        where: { id: 'ps-1', status: 'PENDING_CONFIRM' },
        data: expect.objectContaining({
          status: 'DRAFT',
          feedbackNote: 'Thiếu 3 giờ tăng ca ngày 15/12',
          needsRecalc: true,
        }),
      });
      expect(tx.payslipHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'FEEDBACK',
          fromStatus: 'PENDING_CONFIRM',
          toStatus: 'DRAFT',
        }),
      });
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'user-mgr',
        expect.objectContaining({ type: 'PAYSLIP_FEEDBACK' }),
      );
    });

    it('markDebt handles negative netPay from PENDING_CONFIRM (paidAmount=0, signed remainingDebtAmount < 0)', async () => {
      const { service, prisma, tx } = createPayslipsHarness();
      prisma.payslip.findUnique
        .mockResolvedValueOnce(
          makePayslipRecord({
            status: 'PENDING_CONFIRM',
            netPay: new Prisma.Decimal(-650000),
          }),
        )
        .mockResolvedValueOnce(null) // next-month sync
        .mockResolvedValueOnce(
          makePayslipRecord({
            status: 'DEBT',
            netPay: new Prisma.Decimal(-650000),
            paidAmount: new Prisma.Decimal(0),
            remainingDebtAmount: new Prisma.Decimal(-650000),
            isPartialPayment: false,
          }),
        );

      const res = await service.markDebt('ps-1', {}, makeHr(), CTX);
      expect(res.status).toBe('DEBT');
      expect(res.paidAmount).toBe(0);
      expect(res.remainingDebtAmount).toBe(-650000);
      expect(res.isPartialPayment).toBe(false);
      expect(tx.payslip.updateMany).toHaveBeenCalledWith({
        where: { id: 'ps-1', status: 'PENDING_CONFIRM' },
        data: expect.objectContaining({
          status: 'DEBT',
          paidAmount: new Prisma.Decimal(0),
          remainingDebtAmount: new Prisma.Decimal(-650000),
          isPartialPayment: false,
        }),
      });
    });

    it('markNotPaid requires reason, sets paidAmount=0 & remainingDebtAmount=0, creates NO carryover', async () => {
      const { service, prisma, tx } = createPayslipsHarness();
      prisma.payslip.findUnique
        .mockResolvedValueOnce(
          makePayslipRecord({
            status: 'CONFIRMED',
            netPay: new Prisma.Decimal(4500000),
          }),
        )
        .mockResolvedValueOnce(null) // next-month sync
        .mockResolvedValueOnce(
          makePayslipRecord({
            status: 'NOT_PAID',
            paidAmount: new Prisma.Decimal(0),
            remainingDebtAmount: new Prisma.Decimal(0),
            notPaidReason: 'Nghỉ việc ngang theo biên bản',
          }),
        );

      const res = await service.markNotPaid(
        'ps-1',
        { reason: 'Nghỉ việc ngang theo biên bản' },
        makeHr(),
        CTX,
      );
      expect(res.status).toBe('NOT_PAID');
      expect(res.paidAmount).toBe(0);
      expect(res.remainingDebtAmount).toBe(0);
      expect(tx.payslipHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'MARKED_NOT_PAID',
          toStatus: 'NOT_PAID',
          metadata: expect.objectContaining({ nextMonthCarryover: 0 }),
        }),
      });
    });

    it('reopen blocks HR on DEBT/NOT_PAID (403) and blocks Admin when next month is already finalized on carryover (409)', async () => {
      const { service, prisma } = createPayslipsHarness();

      // HR on DEBT -> 403
      prisma.payslip.findUnique.mockResolvedValueOnce(
        makePayslipRecord({ status: 'DEBT' }),
      );
      await expect(
        service.reopen('ps-1', { reason: 'Mở lại ghi nợ' }, makeHr(), CTX),
      ).rejects.toThrow(ForbiddenException);

      // HR on NOT_PAID -> 403
      prisma.payslip.findUnique.mockResolvedValueOnce(
        makePayslipRecord({ status: 'NOT_PAID' }),
      );
      await expect(
        service.reopen('ps-1', { reason: 'Mở lại không chi' }, makeHr(), CTX),
      ).rejects.toThrow(ForbiddenException);

      // Admin on DEBT when next month 2027-01 is CONFIRMED with carryover -> 409!
      prisma.payslip.findUnique
        .mockResolvedValueOnce(
          makePayslipRecord({
            payrollMonth: '2026-12',
            status: 'DEBT',
            netPay: new Prisma.Decimal(-500000),
            paidAmount: new Prisma.Decimal(0),
          }),
        )
        .mockResolvedValueOnce({
          id: 'ps-next',
          status: 'CONFIRMED',
          previousDebt: new Prisma.Decimal(-500000),
          inputs: [{ source: 'AUTO' }],
        });

      await expect(
        service.reopen(
          'ps-1',
          { reason: 'Admin muốn mở lại tháng 12' },
          makeAdmin(),
          CTX,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('getPreLockWarnings aggregates all 6 warning categories accurately', async () => {
      const { service, prisma } = createPayslipsHarness();
      prisma.timesheetPeriod.findMany.mockResolvedValueOnce([
        { id: 'tp-1', status: 'DRAFT', startDate: new Date(), endDate: new Date() },
      ]);
      prisma.employee.findMany.mockResolvedValueOnce([
        {
          id: 'emp-no-comp',
          employeeNo: 'NV099',
          fullName: 'Thiếu Hồ Sơ Lương',
          employmentType: 'FULL_TIME',
          compensations: [],
        },
        {
          id: 'emp-adv',
          employeeNo: 'NV010',
          fullName: 'Ứng Vượt Mức',
          employmentType: 'FULL_TIME',
          compensations: [
            {
              id: 'c1',
              hourlyRate: new Prisma.Decimal(25000),
              monthlySalary: new Prisma.Decimal(5000000),
              hoursPerWorkUnit: new Prisma.Decimal(5),
              seniorityAllowance: new Prisma.Decimal(0),
              responsibilityAllowance: new Prisma.Decimal(0),
            },
          ],
        },
      ]);
      prisma.payslip.findMany.mockResolvedValueOnce([
        {
          id: 'ps-neg',
          employeeId: 'emp-adv',
          employeeNoSnapshot: 'NV010',
          fullNameSnapshot: 'Ứng Vượt Mức',
          status: 'DRAFT',
          grossPay: new Prisma.Decimal(5000000),
          salaryByWorkUnits: new Prisma.Decimal(5000000),
          netPay: new Prisma.Decimal(-1000000),
          advanceDeduction: new Prisma.Decimal(6000000),
        },
      ]);
      prisma.attendance.findMany.mockResolvedValueOnce([
        {
          id: 'att-1',
          employeeId: 'emp-adv',
          workDate: new Date('2026-12-10T00:00:00.000Z'),
          employee: { employeeNo: 'NV010', fullName: 'Ứng Vượt Mức' },
        },
      ]);
      prisma.salaryAdvance.findMany.mockResolvedValueOnce([
        {
          id: 'adv-1',
          employeeId: 'emp-adv',
          amount: new Prisma.Decimal(6000000),
          employee: { employeeNo: 'NV010', fullName: 'Ứng Vượt Mức' },
        },
      ]);

      const res = await service.getPreLockWarnings(
        { year: 2026, month: 12 },
        makeAdmin(),
      );
      expect(res.payrollMonth).toBe('2026-12');
      expect(res.hasWarnings).toBe(true);
      const codes = res.warnings.map((w) => w.code);
      expect(codes).toEqual(
        expect.arrayContaining([
          'TIMESHEET_NOT_LOCKED',
          'PENDING_APPROVAL_REQUESTS',
          'MISSING_COMPENSATION',
          'NEGATIVE_NET_PAY',
          'SALARY_ADVANCE_EXCEEDS_LIMIT',
          'UNFINALIZED_PAYSLIPS',
        ]),
      );
    });
  });

  describe('4. SalaryAdvancesService (idempotent sync, soft warnings, cancel, LOCKED/non-DRAFT guard, ledger)', () => {
    function createAdvancesHarness() {
      const tx = {
        salaryAdvance: {
          create: jest.fn().mockResolvedValue({ id: 'adv-1' }),
          update: jest.fn(),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        payslipLineItem: {
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockResolvedValue({ id: 'li-1' }),
          findUnique: jest.fn().mockResolvedValue({ id: 'li-1' }),
          update: jest.fn(),
          deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        payslip: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        payslipHistory: {
          create: jest.fn().mockResolvedValue({ id: 'hist-adv' }),
        },
      };
      const prisma = {
        companySetting: {
          findUnique: jest.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' }),
        },
        employee: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'emp-1',
            employeeNo: 'NV001',
            fullName: 'Nguyễn Văn A',
            employmentType: 'FULL_TIME',
            primaryBranchId: 'branch-1',
            primaryBranch: { id: 'branch-1', name: 'CN1' },
            department: { id: 'd1', name: 'Sales' },
            branchAssignments: [],
          }),
          findMany: jest.fn().mockResolvedValue([]),
        },
        payrollPeriod: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
        payslip: {
          findUnique: jest.fn(),
          findMany: jest.fn().mockResolvedValue([]),
        },
        salaryAdvance: {
          findMany: jest.fn().mockResolvedValue([]),
          findUnique: jest.fn(),
          findUniqueOrThrow: jest.fn(),
        },
        employeeCompensation: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
        payrollSettings: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ maxSalaryAdvancePercent: new Prisma.Decimal(50) }),
        },
        $transaction: jest.fn(async (cb: (client: typeof tx) => Promise<unknown>) =>
          cb(tx),
        ),
      };
      const engine = {
        calculateForEmployeeMonth: jest.fn().mockResolvedValue({
          advanceDeduction: 3000000,
          totalDeductions: 3000000,
          netPay: 2000000,
          warnings: [],
        }),
      };
      const audit = { record: jest.fn().mockResolvedValue(undefined) };

      const service = new SalaryAdvancesService(
        prisma as unknown as PrismaService,
        engine as unknown as PayslipCalculationEngine,
        audit as unknown as AuditService,
      );
      return { service, prisma, tx, engine, audit };
    }

    it('creates SalaryAdvance, syncs linked PayslipLineItem, recalculates DRAFT payslip, and returns soft limit warning when > 50%', async () => {
      const { service, prisma, tx, engine } = createAdvancesHarness();

      const now = new Date('2026-12-10T09:00:00.000Z');
      prisma.payslip.findUnique
        // assertPeriodAndPayslipMutable -> DRAFT
        .mockResolvedValueOnce({ id: 'ps-1', status: 'DRAFT' })
        // draftPayslip lookup
        .mockResolvedValueOnce({
          id: 'ps-1',
          status: 'DRAFT',
          advanceDeduction: new Prisma.Decimal(0),
          netPay: new Prisma.Decimal(5000000),
          grossPay: new Prisma.Decimal(5000000),
          salaryByWorkUnits: new Prisma.Decimal(5000000),
        })
        // computeAdvanceWarnings lookup
        .mockResolvedValueOnce({
          grossPay: new Prisma.Decimal(5000000),
          salaryByWorkUnits: new Prisma.Decimal(5000000),
        });
      prisma.salaryAdvance.findMany.mockResolvedValueOnce([
        { amount: new Prisma.Decimal(3000000) },
      ]);
      prisma.salaryAdvance.findUniqueOrThrow.mockResolvedValueOnce({
        id: 'adv-1',
        employeeId: 'emp-1',
        branchId: 'branch-1',
        year: 2026,
        month: 12,
        payrollMonth: '2026-12',
        amount: new Prisma.Decimal(3000000),
        reason: 'Ứng lương đột xuất',
        advanceDate: new Date('2026-12-10T00:00:00.000Z'),
        paymentMethod: 'BANK_TRANSFER',
        note: null,
        status: 'ACTIVE',
        payslipId: 'ps-1',
        createdById: 'user-admin',
        updatedById: 'user-admin',
        cancelledById: null,
        cancelReason: null,
        cancelledAt: null,
        createdAt: now,
        updatedAt: now,
        employee: {
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Nguyễn Văn A',
          primaryBranchId: 'branch-1',
          primaryBranch: { id: 'branch-1', name: 'CN1' },
        },
        branch: { id: 'branch-1', name: 'CN1' },
        payslip: { id: 'ps-1', status: 'DRAFT' },
        createdBy: { id: 'user-admin', fullName: 'Admin' },
        updatedBy: { id: 'user-admin', fullName: 'Admin' },
        cancelledBy: null,
      });

      const res = await service.create(
        {
          employeeId: 'emp-1',
          year: 2026,
          month: 12,
          amount: 3000000,
          reason: 'Ứng lương đột xuất',
          paymentMethod: 'BANK_TRANSFER',
        },
        makeAdmin(),
        CTX,
      );

      expect(res.id).toBe('adv-1');
      expect(res.amount).toBe(3000000);
      expect(tx.payslipLineItem.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          payslipId: 'ps-1',
          salaryAdvanceId: 'adv-1',
          type: 'SALARY_ADVANCE',
          amount: 3000000,
        }),
      });
      expect(engine.calculateForEmployeeMonth).toHaveBeenCalledWith(
        'emp-1',
        '2026-12',
        { payslipId: 'ps-1' },
      );
      expect(tx.payslipHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ action: 'SALARY_ADVANCE_SYNC' }),
      });
      expect(res.warnings).toHaveLength(1);
      expect(res.warnings[0].code).toBe('ADVANCE_EXCEEDS_PERCENT_LIMIT');
    });

    it('blocks creating SalaryAdvance when PayrollPeriod is LOCKED or payslip is non-DRAFT (409)', async () => {
      const { service, prisma } = createAdvancesHarness();

      // Locked period -> 409
      prisma.payrollPeriod.findUnique.mockResolvedValueOnce({ status: 'LOCKED' });
      await expect(
        service.create(
          {
            employeeId: 'emp-1',
            payrollMonth: '2026-12',
            amount: 500000,
            reason: 'Ứng trong kỳ đã khóa',
          },
          makeAdmin(),
          CTX,
        ),
      ).rejects.toThrow(ConflictException);

      // Non-DRAFT payslip -> 409
      prisma.payrollPeriod.findUnique.mockResolvedValueOnce(null);
      prisma.payslip.findUnique.mockResolvedValueOnce({
        id: 'ps-1',
        status: 'CONFIRMED',
      });
      await expect(
        service.create(
          {
            employeeId: 'emp-1',
            payrollMonth: '2026-12',
            amount: 500000,
            reason: 'Ứng khi phiếu đã xác nhận',
          },
          makeAdmin(),
          CTX,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('cancels ACTIVE SalaryAdvance, removes linked line item, recalculates DRAFT payslip', async () => {
      const { service, prisma, tx, engine } = createAdvancesHarness();
      const now = new Date('2026-12-12T10:00:00.000Z');
      const activeRow = {
        id: 'adv-1',
        employeeId: 'emp-1',
        branchId: 'branch-1',
        year: 2026,
        month: 12,
        payrollMonth: '2026-12',
        amount: new Prisma.Decimal(1000000),
        reason: 'Ứng lần 1',
        advanceDate: new Date('2026-12-10T00:00:00.000Z'),
        paymentMethod: 'CASH' as const,
        note: null,
        status: 'ACTIVE' as const,
        payslipId: 'ps-1',
        createdById: 'user-admin',
        updatedById: 'user-admin',
        cancelledById: null,
        cancelReason: null,
        cancelledAt: null,
        createdAt: now,
        updatedAt: now,
        employee: {
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Nguyễn Văn A',
          employmentType: 'FULL_TIME' as const,
          primaryBranchId: 'branch-1',
          primaryBranch: { id: 'branch-1', name: 'CN1' },
          branchAssignments: [],
        },
        branch: { id: 'branch-1', name: 'CN1' },
        payslip: { id: 'ps-1', status: 'DRAFT' as const },
        createdBy: { id: 'user-admin', fullName: 'Admin' },
        updatedBy: { id: 'user-admin', fullName: 'Admin' },
        cancelledBy: null,
      };
      prisma.salaryAdvance.findUnique.mockResolvedValueOnce(activeRow);
      prisma.payslip.findUnique
        .mockResolvedValueOnce({ id: 'ps-1', status: 'DRAFT' })
        .mockResolvedValueOnce({
          id: 'ps-1',
          status: 'DRAFT',
          advanceDeduction: new Prisma.Decimal(1000000),
          netPay: new Prisma.Decimal(4000000),
        });
      engine.calculateForEmployeeMonth.mockResolvedValueOnce({
        advanceDeduction: 0,
        totalDeductions: 0,
        netPay: 5000000,
        warnings: [],
      });
      prisma.salaryAdvance.findUniqueOrThrow.mockResolvedValueOnce({
        ...activeRow,
        status: 'CANCELLED',
        cancelReason: 'NV hoàn tiền mặt',
        cancelledById: 'user-admin',
        cancelledAt: now,
      });

      const res = await service.cancel(
        'adv-1',
        { reason: 'NV hoàn tiền mặt' },
        makeAdmin(),
        CTX,
      );
      expect(res.status).toBe('CANCELLED');
      expect(tx.payslipLineItem.deleteMany).toHaveBeenCalledWith({
        where: { salaryAdvanceId: 'adv-1' },
      });
      expect(engine.calculateForEmployeeMonth).toHaveBeenCalledTimes(1);
    });
  });

  describe('5. PayrollPeriodsService (Lock/Unlock rules & RBAC)', () => {
    it('HR can lock OPEN period; only Admin can unlock LOCKED period with mandatory reason', async () => {
      const now = new Date('2026-12-31T10:00:00.000Z');
      const prisma = {
        payrollPeriod: {
          findUnique: jest.fn(),
          upsert: jest.fn(),
          update: jest.fn(),
          findMany: jest.fn().mockResolvedValue([]),
        },
        payslip: { findMany: jest.fn().mockResolvedValue([]) },
        timesheetPeriod: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const payslips = {
        getPreLockWarnings: jest.fn().mockResolvedValue({
          payrollMonth: '2026-12',
          year: 2026,
          month: 12,
          branchId: null,
          periodStatus: 'OPEN',
          timesheetPeriodStatus: 'LOCKED',
          hasWarnings: false,
          totalWarningCount: 0,
          warnings: [],
        }),
      };
      const audit = { record: jest.fn().mockResolvedValue(undefined) };
      const service = new PayrollPeriodsService(
        prisma as unknown as PrismaService,
        payslips as unknown as PayslipsService,
        audit as unknown as AuditService,
      );

      // Manager cannot lock -> 403
      await expect(
        service.lock('2026-12', {}, makeManager(), CTX),
      ).rejects.toThrow(ForbiddenException);

      // HR locks OPEN -> LOCKED
      prisma.payrollPeriod.findUnique.mockResolvedValueOnce(null);
      prisma.payrollPeriod.upsert.mockResolvedValueOnce({
        id: 'pp-1',
        year: 2026,
        month: 12,
        payrollMonth: '2026-12',
        status: 'LOCKED',
        lockedAt: now,
        lockedById: 'user-hr',
        lockedBy: { id: 'user-hr', fullName: 'HR' },
        lockNote: 'Chốt kỳ 12',
        unlockedAt: null,
        unlockedById: null,
        unlockedBy: null,
        unlockReason: null,
        createdAt: now,
        updatedAt: now,
      });

      const locked = await service.lock(
        '2026-12',
        { note: 'Chốt kỳ 12' },
        makeHr(),
        CTX,
      );
      expect(locked.period.status).toBe('LOCKED');

      // HR attempting to unlock -> 403
      await expect(
        service.unlock('2026-12', { reason: 'HR thử mở khóa' }, makeHr(), CTX),
      ).rejects.toThrow(ForbiddenException);

      // Admin unlocks LOCKED -> OPEN with reason
      prisma.payrollPeriod.findUnique.mockResolvedValueOnce({
        id: 'pp-1',
        status: 'LOCKED',
      });
      prisma.payrollPeriod.update.mockResolvedValueOnce({
        id: 'pp-1',
        year: 2026,
        month: 12,
        payrollMonth: '2026-12',
        status: 'OPEN',
        lockedAt: now,
        lockedById: 'user-hr',
        lockedBy: { id: 'user-hr', fullName: 'HR' },
        lockNote: 'Chốt kỳ 12',
        unlockedAt: now,
        unlockedById: 'user-admin',
        unlockedBy: { id: 'user-admin', fullName: 'Admin' },
        unlockReason: 'Điều chỉnh bổ sung theo BGĐ',
        createdAt: now,
        updatedAt: now,
      });

      const unlocked = await service.unlock(
        '2026-12',
        { reason: 'Điều chỉnh bổ sung theo BGĐ' },
        makeAdmin(),
        CTX,
      );
      expect(unlocked.period.status).toBe('OPEN');
      expect(unlocked.period.unlockReason).toBe('Điều chỉnh bổ sung theo BGĐ');
    });
  });
});
