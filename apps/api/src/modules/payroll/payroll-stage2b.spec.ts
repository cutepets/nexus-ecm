import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { Prisma } from '@nexus/database';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import type { AuditContext, AuditService } from '../../core/audit/audit.service';
import type { NotificationService } from '../../core/notification/notification.service';
import type { PrismaService } from '../../core/prisma/prisma.service';
import { PAYSLIP_PERMISSIONS } from './payslips/dto';
import type { PayslipCalculationEngine } from './payslips/payslip-calculation.engine';
import { PayslipConfirmationAutomationService } from './payslips/payslip-confirmation-automation.service';
import { PayslipDisputesService } from './payslips/payslip-disputes.service';
import { PayslipPdfService } from './payslips/payslip-pdf.service';
import type { PayslipSyncService } from './payslips/payslip-sync.service';
import { PayslipsController } from './payslips/payslips.controller';
import { PayslipsService } from './payslips/payslips.service';
import { PayrollReportsService } from './reports/payroll-reports.service';
import { PayrollSettingsController } from './settings/payroll-settings.controller';
import { PayrollSettingsService } from './settings/payroll-settings.service';

const CTX: AuditContext = {
  actorId: 'user-admin',
  ip: '127.0.0.1',
  ua: 'jest-stage2b',
};

function makeAdmin(): RequestUser {
  return {
    id: 'user-admin',
    email: 'admin@nexus.local',
    roles: ['admin'],
    permissions: [
      ...Object.values(PAYSLIP_PERMISSIONS),
      'payroll:read',
      'payroll:update',
    ],
    permissionScopes: {
      [PAYSLIP_PERMISSIONS.READ]: 'ALL',
      [PAYSLIP_PERMISSIONS.UPDATE]: 'ALL',
      [PAYSLIP_PERMISSIONS.CONFIRM]: 'ALL',
      [PAYSLIP_PERMISSIONS.PAY]: 'ALL',
      [PAYSLIP_PERMISSIONS.REOPEN]: 'ALL',
      [PAYSLIP_PERMISSIONS.EXPORT]: 'ALL',
      'payroll:read': 'ALL',
      'payroll:update': 'ALL',
    },
    isSuperAdmin: true,
    employeeId: 'emp-admin',
    branchAssignments: [],
  };
}

function makeManager(branchId = 'branch-1', withPay = false): RequestUser {
  return {
    id: 'user-mgr',
    email: 'mgr@nexus.local',
    roles: ['manager'],
    permissions: [
      PAYSLIP_PERMISSIONS.READ,
      PAYSLIP_PERMISSIONS.UPDATE,
      PAYSLIP_PERMISSIONS.CONFIRM,
      ...(withPay ? [PAYSLIP_PERMISSIONS.PAY] : []),
    ],
    permissionScopes: {
      [PAYSLIP_PERMISSIONS.READ]: 'BRANCH',
      [PAYSLIP_PERMISSIONS.UPDATE]: 'BRANCH',
      [PAYSLIP_PERMISSIONS.CONFIRM]: 'BRANCH',
      ...(withPay ? { [PAYSLIP_PERMISSIONS.PAY]: 'BRANCH' } : {}),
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

function makePayslipRow(overrides: Record<string, unknown> = {}) {
  const now = new Date('2026-12-01T08:00:00.000Z');
  return {
    id: 'ps-1',
    idLabel: '2612.NV001',
    payrollMonth: '2026-12',
    employeeId: 'emp-1',
    branchId: 'branch-1',
    employeeNoSnapshot: 'NV001',
    fullNameSnapshot: 'Nguyễn Văn An',
    employmentTypeSnapshot: 'FULL_TIME' as const,
    branchNameSnapshot: 'Chi nhánh Cầu Giấy',
    status: 'CONFIRMED' as const,
    hoursPerWorkUnit: new Prisma.Decimal(8),
    standardWorkUnits: 26,
    regularHours: new Prisma.Decimal(208),
    overtimeHours: new Prisma.Decimal(4),
    overtimeWeightedHours: new Prisma.Decimal(6),
    totalHours: new Prisma.Decimal(212),
    actualWorkUnits: new Prisma.Decimal(26),
    probationDays: 0,
    probationWorkUnits: new Prisma.Decimal(0),
    probationHours: new Prisma.Decimal(0),
    officialDays: 26,
    officialWorkUnits: new Prisma.Decimal(26),
    officialHours: new Prisma.Decimal(208),
    probationRate: new Prisma.Decimal(85),
    probationPay: new Prisma.Decimal(0),
    officialPay: new Prisma.Decimal(10_000_000),
    hourlyRate: new Prisma.Decimal(48_077),
    baseSalary: new Prisma.Decimal(10_000_000),
    seniorityAllowance: new Prisma.Decimal(300_000),
    responsibilityAllowance: new Prisma.Decimal(500_000),
    totalBaseSalary: new Prisma.Decimal(10_800_000),
    salaryByWorkUnits: new Prisma.Decimal(10_000_000),
    attendanceBonus: new Prisma.Decimal(500_000),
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
    otherBonus: new Prisma.Decimal(200_000),
    totalBonus: new Prisma.Decimal(700_000),
    grossPay: new Prisma.Decimal(10_700_000),
    lateMinutes: 10,
    latePenalty: new Prisma.Decimal(20_000),
    earlyLeaveMinutes: 0,
    earlyLeavePenalty: new Prisma.Decimal(0),
    missingPunchCount: 0,
    missingPunchPenalty: new Prisma.Decimal(0),
    workPenalty: new Prisma.Decimal(0),
    workCompensationPenalty: new Prisma.Decimal(0),
    socialInsuranceApplies: true,
    socialInsuranceSalary: new Prisma.Decimal(5_000_000),
    socialInsuranceRate: new Prisma.Decimal(10.5),
    socialInsuranceDeduction: new Prisma.Decimal(525_000),
    socialInsuranceEmployerAmount: new Prisma.Decimal(1_075_000),
    otherDeduction: new Prisma.Decimal(0),
    advanceDeduction: new Prisma.Decimal(1_000_000),
    previousDebt: new Prisma.Decimal(0),
    totalDeductions: new Prisma.Decimal(1_545_000),
    netPay: new Prisma.Decimal(9_155_000),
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
    confirmedAt: now,
    confirmedById: 'user-emp-1',
    confirmedOnBehalf: false,
    confirmReason: null,
    autoConfirmDueAt: null,
    autoConfirmed: false,
    lastConfirmReminderAt: null,
    confirmReminderCount: 0,
    disputeStatus: null,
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
    recalcVersion: 1,
    recalcError: null,
    createdAt: now,
    updatedAt: now,
    employee: {
      id: 'emp-1',
      employeeNo: 'NV001',
      fullName: 'Nguyễn Văn An',
      userId: 'user-emp-1',
      primaryBranchId: 'branch-1',
      jobTitle: 'Nhân viên bán hàng',
      salaryBankName: 'Vietcombank',
      salaryBankAccount: '0011001234567',
      department: { id: 'dept-1', name: 'Kinh doanh' },
      position: { id: 'pos-1', title: 'Chuyên viên' },
    },
    branch: { id: 'branch-1', code: 'CN01', name: 'Chi nhánh Cầu Giấy' },
    timesheetConfirmedBy: { id: 'user-mgr', fullName: 'Trần Quản Lý' },
    confirmedBy: { id: 'user-emp-1', fullName: 'Nguyễn Văn An' },
    paidBy: null,
    debtMarkedBy: null,
    notPaidBy: null,
    feedbackBy: null,
    reopenedBy: null,
    inputs: [],
    lineItems: [
      {
        id: 'li-1',
        payslipId: 'ps-1',
        salaryAdvanceId: 'adv-1',
        type: 'SALARY_ADVANCE' as const,
        amount: 1_000_000,
        reason: 'Ứng lương giữa tháng',
        advanceDate: new Date('2026-12-10T00:00:00.000Z'),
        sortOrder: 0,
        createdById: 'user-mgr',
        createdBy: { id: 'user-mgr', fullName: 'Trần Quản Lý' },
        updatedById: 'user-mgr',
        createdAt: now,
        updatedAt: now,
      },
    ],
    histories: [],
    ...overrides,
  };
}

describe('Payroll Stage 2b — Auto-Confirm, Disputes, Batch Pay, CSV, Fund Report & Mobile PDF', () => {
  describe('1. Auto-Confirm Settings & Automation Worker', () => {
    it('enforces scope === ALL on PUT /payroll/settings and validates autoConfirmDays (1..30)', async () => {
      const mockService = {
        get: jest.fn(),
        update: jest.fn(),
      } as unknown as PayrollSettingsService;
      const controller = new PayrollSettingsController(mockService);

      expect(() =>
        controller.update({ autoConfirmDays: 5 }, makeManager()),
      ).toThrow(ForbiddenException);

      const prisma = {
        payrollSettings: {
          upsert: jest.fn(),
          update: jest.fn(),
        },
      } as unknown as PrismaService;
      const audit = { record: jest.fn() } as unknown as AuditService;
      const settingsService = new PayrollSettingsService(prisma, audit);

      await expect(
        settingsService.update({ autoConfirmDays: 0 }, CTX),
      ).rejects.toThrow(BadRequestException);
      await expect(
        settingsService.update({ autoConfirmDays: 31 }, CTX),
      ).rejects.toThrow(BadRequestException);
      await expect(
        settingsService.update({ confirmRemindIntervalHours: 0 }, CTX),
      ).rejects.toThrow(BadRequestException);
    });

    it('auto-confirms overdue PENDING_CONFIRM payslips, skips locked/disputed, records AUTO_CONFIRMED history & notifies employee', async () => {
      const now = new Date('2026-12-10T09:00:00.000Z');
      const dueDate = new Date('2026-12-09T09:00:00.000Z');
      const createdHistories: unknown[] = [];

      const prisma = {
        payrollSettings: {
          findUnique: jest.fn().mockResolvedValue({
            autoConfirmEnabled: true,
            autoConfirmDays: 3,
            confirmRemindAfterDays: 1,
            confirmRemindIntervalHours: 24,
          }),
        },
        companySetting: {
          findUnique: jest.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' }),
        },
        payrollPeriod: {
          findMany: jest.fn().mockResolvedValue([{ payrollMonth: '2026-11' }]),
        },
        payslip: {
          findMany: jest
            .fn()
            .mockResolvedValueOnce([
              {
                id: 'ps-due',
                idLabel: '2612.NV001',
                payrollMonth: '2026-12',
                employeeId: 'emp-1',
                employeeNoSnapshot: 'NV001',
                fullNameSnapshot: 'Nguyễn Văn An',
                status: 'PENDING_CONFIRM',
                timesheetConfirmedAt: new Date('2026-12-06T09:00:00.000Z'),
                autoConfirmDueAt: dueDate,
                disputeStatus: null,
                employee: { userId: 'user-emp-1' },
                disputes: [],
              },
              {
                id: 'ps-locked',
                idLabel: '2611.NV002',
                payrollMonth: '2026-11',
                employeeId: 'emp-2',
                employeeNoSnapshot: 'NV002',
                fullNameSnapshot: 'Trần B',
                status: 'PENDING_CONFIRM',
                timesheetConfirmedAt: new Date('2026-11-28T09:00:00.000Z'),
                autoConfirmDueAt: dueDate,
                disputeStatus: null,
                employee: { userId: 'user-emp-2' },
                disputes: [],
              },
              {
                id: 'ps-disputed',
                idLabel: '2612.NV003',
                payrollMonth: '2026-12',
                employeeId: 'emp-3',
                employeeNoSnapshot: 'NV003',
                fullNameSnapshot: 'Lê C',
                status: 'PENDING_CONFIRM',
                timesheetConfirmedAt: new Date('2026-12-06T09:00:00.000Z'),
                autoConfirmDueAt: dueDate,
                disputeStatus: 'OPEN',
                employee: { userId: 'user-emp-3' },
                disputes: [{ id: 'disp-1' }],
              },
            ])
            .mockResolvedValueOnce([]),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        payslipHistory: {
          create: jest.fn().mockImplementation(({ data }) => {
            createdHistories.push(data);
            return Promise.resolve({ id: 'h-1', ...data });
          }),
        },
        $transaction: jest.fn().mockImplementation(async (cb) => cb(prisma)),
      } as unknown as PrismaService;

      const audit = { record: jest.fn() } as unknown as AuditService;
      const notifications = { notifyUser: jest.fn() } as unknown as NotificationService;

      const worker = new PayslipConfirmationAutomationService(
        prisma,
        audit,
        notifications,
      );

      const res = await worker.runOnce(now);

      expect(res.skipped).toBe(false);
      expect(res.confirmedIds).toEqual(['ps-due']);
      expect(res.confirmedCount).toBe(1);
      expect(res.skippedLockedCount).toBe(1);
      expect(res.skippedDisputedCount).toBe(1);
      expect(createdHistories).toHaveLength(1);
      expect(createdHistories[0]).toMatchObject({
        payslipId: 'ps-due',
        action: 'AUTO_CONFIRMED',
        fromStatus: 'PENDING_CONFIRM',
        toStatus: 'CONFIRMED',
        actorId: null,
      });
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'user-emp-1',
        expect.objectContaining({ type: 'PAYSLIP_AUTO_CONFIRMED' }),
      );
    });

    it('enforces anti-spam cooldown on manual remindPendingConfirmations and blocks BRANCH force=true', async () => {
      const now = new Date('2026-12-08T10:00:00.000Z');
      const prisma = {
        payrollSettings: {
          findUnique: jest.fn().mockResolvedValue({
            autoConfirmEnabled: true,
            autoConfirmDays: 3,
            confirmRemindAfterDays: 1,
            confirmRemindIntervalHours: 24,
          }),
        },
        companySetting: {
          findUnique: jest.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' }),
        },
        payrollPeriod: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        payslip: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'ps-recent',
              idLabel: '2612.NV001',
              payrollMonth: '2026-12',
              employeeId: 'emp-1',
              branchId: 'branch-1',
              employeeNoSnapshot: 'NV001',
              fullNameSnapshot: 'Nguyễn Văn An',
              status: 'PENDING_CONFIRM',
              timesheetConfirmedAt: new Date('2026-12-06T08:00:00.000Z'),
              autoConfirmDueAt: new Date('2026-12-09T08:00:00.000Z'),
              lastConfirmReminderAt: new Date('2026-12-08T05:00:00.000Z'), // 5h ago < 24h
              confirmReminderCount: 1,
              employee: { userId: 'user-emp-1', primaryBranchId: 'branch-1' },
            },
            {
              id: 'ps-ok',
              idLabel: '2612.NV002',
              payrollMonth: '2026-12',
              employeeId: 'emp-2',
              branchId: 'branch-1',
              employeeNoSnapshot: 'NV002',
              fullNameSnapshot: 'Trần Thị Bình',
              status: 'PENDING_CONFIRM',
              timesheetConfirmedAt: new Date('2026-12-06T08:00:00.000Z'),
              autoConfirmDueAt: new Date('2026-12-09T08:00:00.000Z'),
              lastConfirmReminderAt: null,
              confirmReminderCount: 0,
              employee: { userId: 'user-emp-2', primaryBranchId: 'branch-1' },
            },
          ]),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        payslipHistory: { create: jest.fn().mockResolvedValue({ id: 'h-rem' }) },
        $transaction: jest.fn().mockImplementation(async (cb) => cb(prisma)),
      } as unknown as PrismaService;

      const audit = { record: jest.fn() } as unknown as AuditService;
      const notifications = { notifyUser: jest.fn() } as unknown as NotificationService;
      const worker = new PayslipConfirmationAutomationService(
        prisma,
        audit,
        notifications,
      );

      await expect(
        worker.remindPendingConfirmations(
          { payrollMonth: '2026-12', force: true },
          makeManager('branch-1'),
          CTX,
          now,
        ),
      ).rejects.toThrow(ForbiddenException);

      const res = await worker.remindPendingConfirmations(
        { payrollMonth: '2026-12' },
        makeManager('branch-1'),
        CTX,
        now,
      );

      expect(res.remindedIds).toEqual(['ps-ok']);
      expect(res.remindedCount).toBe(1);
      expect(res.skippedCount).toBe(1);
      expect(res.skipped[0].payslipId).toBe('ps-recent');
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'user-emp-2',
        expect.objectContaining({ type: 'PAYSLIP_CONFIRM_REMINDER' }),
      );
    });
  });

  describe('2. Multi-turn Payslip Disputes', () => {
    it('supports employee open (-> DRAFT), manager reply (-> IN_PROGRESS), status update (-> CLOSED) and blocks replies after CLOSED', async () => {
      const now = new Date('2026-12-07T10:00:00.000Z');
      let disputeState: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED' = 'OPEN';
      let payslipStatus: 'PENDING_CONFIRM' | 'DRAFT' = 'PENDING_CONFIRM';
      const messages: Array<{
        id: string;
        disputeId: string;
        senderId: string;
        senderRole: 'EMPLOYEE' | 'MANAGER';
        content: string;
        createdAt: Date;
        sender: { id: string; fullName: string };
      }> = [];

      const prisma = {
        payrollPeriod: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
        payslip: {
          findUnique: jest.fn().mockImplementation(async ({ where }) => {
            if (where.employeeId_payrollMonth) return null;
            return {
              id: 'ps-1',
              idLabel: '2612.NV001',
              payrollMonth: '2026-12',
              employeeId: 'emp-1',
              branchId: 'branch-1',
              employeeNoSnapshot: 'NV001',
              fullNameSnapshot: 'Nguyễn Văn An',
              status: payslipStatus,
              disputeStatus: messages.length > 0 ? disputeState : null,
              timesheetConfirmedById: 'user-mgr',
              employee: {
                id: 'emp-1',
                userId: 'user-emp-1',
                primaryBranchId: 'branch-1',
              },
            };
          }),
          update: jest.fn().mockImplementation(async ({ data }) => {
            if (data.status) payslipStatus = data.status;
            return { id: 'ps-1' };
          }),
        },
        payslipDispute: {
          findFirst: jest.fn().mockImplementation(async ({ where }) => {
            if (where.id === 'disp-1') {
              return {
                id: 'disp-1',
                status: disputeState,
                openedById: 'user-emp-1',
                revertedToDraft: true,
                resolutionNote: null,
              };
            }
            return null;
          }),
          create: jest.fn().mockImplementation(async ({ data }) => {
            messages.push({
              id: 'msg-1',
              disputeId: 'disp-1',
              senderId: data.messages.create.senderId,
              senderRole: data.messages.create.senderRole,
              content: data.messages.create.content,
              createdAt: now,
              sender: { id: 'user-emp-1', fullName: 'Nguyễn Văn An' },
            });
            return { id: 'disp-1' };
          }),
          update: jest.fn().mockImplementation(async ({ data }) => {
            if (data.status) disputeState = data.status;
            return { id: 'disp-1' };
          }),
          findUniqueOrThrow: jest.fn().mockImplementation(async () => ({
            id: 'disp-1',
            payslipId: 'ps-1',
            employeeId: 'emp-1',
            status: disputeState,
            subject: 'Thiếu 2h OT',
            revertedToDraft: true,
            openedById: 'user-emp-1',
            openedBy: { id: 'user-emp-1', fullName: 'Nguyễn Văn An' },
            resolvedById: disputeState === 'RESOLVED' ? 'user-mgr' : null,
            resolvedBy:
              disputeState === 'RESOLVED'
                ? { id: 'user-mgr', fullName: 'Trần Quản Lý' }
                : null,
            resolvedAt: disputeState === 'RESOLVED' ? now : null,
            resolutionNote: disputeState === 'CLOSED' ? 'Đã chốt xong' : null,
            closedById: disputeState === 'CLOSED' ? 'user-mgr' : null,
            closedBy:
              disputeState === 'CLOSED'
                ? { id: 'user-mgr', fullName: 'Trần Quản Lý' }
                : null,
            closedAt: disputeState === 'CLOSED' ? now : null,
            lastMessageAt: now,
            createdAt: now,
            updatedAt: now,
            payslip: {
              id: 'ps-1',
              idLabel: '2612.NV001',
              payrollMonth: '2026-12',
              branchId: 'branch-1',
              branchNameSnapshot: 'Chi nhánh Cầu Giấy',
              employeeId: 'emp-1',
              employeeNoSnapshot: 'NV001',
              fullNameSnapshot: 'Nguyễn Văn An',
              status: payslipStatus,
              timesheetConfirmedById: 'user-mgr',
              employee: { id: 'emp-1', userId: 'user-emp-1', primaryBranchId: 'branch-1' },
            },
            messages: [...messages],
          })),
        },
        payslipDisputeMessage: {
          create: jest.fn().mockImplementation(async ({ data }) => {
            messages.push({
              id: `msg-${messages.length + 1}`,
              disputeId: data.disputeId,
              senderId: data.senderId,
              senderRole: data.senderRole,
              content: data.content,
              createdAt: now,
              sender: {
                id: data.senderId,
                fullName:
                  data.senderRole === 'MANAGER' ? 'Trần Quản Lý' : 'Nguyễn Văn An',
              },
            });
            return { id: `msg-${messages.length}` };
          }),
        },
        payslipHistory: { create: jest.fn().mockResolvedValue({ id: 'h-1' }) },
        user: { findMany: jest.fn().mockResolvedValue([]) },
        $transaction: jest.fn().mockImplementation(async (cb) => cb(prisma)),
      } as unknown as PrismaService;

      const audit = { record: jest.fn() } as unknown as AuditService;
      const notifications = { notifyUser: jest.fn() } as unknown as NotificationService;
      const service = new PayslipDisputesService(prisma, audit, notifications);

      // 1. Another employee cannot open dispute on emp-1 payslip
      await expect(
        service.createDispute(
          'ps-1',
          { content: 'Test sai' },
          makeEmployee('emp-other'),
          CTX,
          { selfOnly: true },
        ),
      ).rejects.toThrow(ForbiddenException);

      // 2. Owner employee opens dispute -> reverts PENDING_CONFIRM to DRAFT
      const opened = await service.createDispute(
        'ps-1',
        { content: 'Ngày 15/12 thiếu 2h tăng ca', subject: 'Thiếu 2h OT' },
        makeEmployee('emp-1'),
        CTX,
        { selfOnly: true },
      );
      expect(opened.status).toBe('OPEN');
      expect(opened.revertedToDraft).toBe(true);
      expect(payslipStatus).toBe('DRAFT');
      expect(opened.messages).toHaveLength(1);
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'user-mgr',
        expect.objectContaining({ type: 'PAYSLIP_DISPUTE_OPENED' }),
      );

      // 3. Manager replies -> auto transitions OPEN -> IN_PROGRESS and notifies employee
      const replied = await service.replyToDispute(
        'ps-1',
        'disp-1',
        { content: 'Anh đã cộng bổ sung 2h OT cho em rồi nhé.' },
        makeManager('branch-1'),
        CTX,
      );
      expect(replied.status).toBe('IN_PROGRESS');
      expect(replied.messages).toHaveLength(2);
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'user-emp-1',
        expect.objectContaining({ type: 'PAYSLIP_DISPUTE_REPLIED' }),
      );

      // 4. Employee cannot update status directly (403)
      await expect(
        service.updateDisputeStatus(
          'ps-1',
          'disp-1',
          { status: 'CLOSED' },
          makeEmployee('emp-1'),
          CTX,
        ),
      ).rejects.toThrow(ForbiddenException);

      // 5. Manager closes dispute -> further replies throw ConflictException
      const closed = await service.updateDisputeStatus(
        'ps-1',
        'disp-1',
        { status: 'CLOSED', resolutionNote: 'Đã chốt xong' },
        makeManager('branch-1'),
        CTX,
      );
      expect(closed.status).toBe('CLOSED');

      await expect(
        service.replyToDispute(
          'ps-1',
          'disp-1',
          { content: 'Tin nhắn sau khi đóng' },
          makeEmployee('emp-1'),
          CTX,
          { selfOnly: true },
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('orders same-second dispute queries and messages deterministically with id: asc tie-breaker and monotonic timestamps', async () => {
      const sameTime = new Date('2026-12-07T14:53:00.000Z');
      const findManyMock = jest.fn().mockResolvedValue([
        {
          id: 'disp-1',
          payslipId: 'ps-1',
          employeeId: 'emp-1',
          status: 'IN_PROGRESS',
          subject: 'Thiếu công',
          revertedToDraft: true,
          openedById: 'user-emp-1',
          resolvedById: null,
          resolvedAt: null,
          resolutionNote: null,
          closedById: null,
          closedAt: null,
          lastMessageAt: sameTime,
          createdAt: sameTime,
          updatedAt: sameTime,
          payslip: {
            id: 'ps-1',
            idLabel: '2612.NV001',
            payrollMonth: '2026-12',
            branchId: 'branch-1',
            branchNameSnapshot: 'Chi nhánh 1',
            employeeId: 'emp-1',
            employeeNoSnapshot: 'NV001',
            fullNameSnapshot: 'Nguyễn Văn A',
            status: 'DRAFT',
            timesheetConfirmedById: 'user-mgr',
            employee: { id: 'emp-1', userId: 'user-emp-1', primaryBranchId: 'branch-1' },
          },
          openedBy: { id: 'user-emp-1', fullName: 'Nguyễn Văn A' },
          resolvedBy: null,
          closedBy: null,
          // Deliberately scrambled input order with identical createdAt to test deterministic sorting
          messages: [
            {
              id: 'msg-03',
              disputeId: 'disp-1',
              senderId: 'user-emp-1',
              senderRole: 'EMPLOYEE',
              content: 'NV trả lời lượt 3',
              createdAt: sameTime,
              sender: { id: 'user-emp-1', fullName: 'Nguyễn Văn A' },
            },
            {
              id: 'msg-01',
              disputeId: 'disp-1',
              senderId: 'user-emp-1',
              senderRole: 'EMPLOYEE',
              content: 'NV mở khiếu nại lượt 1',
              createdAt: sameTime,
              sender: { id: 'user-emp-1', fullName: 'Nguyễn Văn A' },
            },
            {
              id: 'msg-02',
              disputeId: 'disp-1',
              senderId: 'user-mgr',
              senderRole: 'MANAGER',
              content: 'Quản lý phản hồi lượt 2',
              createdAt: sameTime,
              sender: { id: 'user-mgr', fullName: 'Quản lý CN' },
            },
          ],
        },
      ]);

      const prisma = {
        payslip: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ps-1',
            idLabel: '2612.NV001',
            payrollMonth: '2026-12',
            employeeId: 'emp-1',
            branchId: 'branch-1',
            employeeNoSnapshot: 'NV001',
            fullNameSnapshot: 'Nguyễn Văn A',
            status: 'DRAFT',
            disputeStatus: 'IN_PROGRESS',
            timesheetConfirmedById: 'user-mgr',
            employee: { id: 'emp-1', userId: 'user-emp-1', primaryBranchId: 'branch-1' },
          }),
        },
        payslipDispute: {
          count: jest.fn().mockResolvedValue(1),
          findMany: findManyMock,
        },
      } as unknown as PrismaService;

      const audit = { record: jest.fn() } as unknown as AuditService;
      const service = new PayslipDisputesService(prisma, audit);

      // Manager with only primaryBranchId (no branchAssignments rows) should NOT get 403
      const mgrPrimaryOnly: RequestUser = {
        ...makeManager('branch-1'),
        branchAssignments: [],
        primaryBranchId: 'branch-1',
      };

      const listRes = await service.listAllDisputes(
        { payrollMonth: '2026-12', branchId: 'branch-1' },
        mgrPrimaryOnly,
      );
      expect(findManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
          include: expect.objectContaining({
            messages: expect.objectContaining({
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            }),
          }),
        }),
      );
      expect(listRes.items[0].messages.map((m) => m.id)).toEqual([
        'msg-01',
        'msg-02',
        'msg-03',
      ]);

      const forSlip = await service.listForPayslip('ps-1', mgrPrimaryOnly);
      expect(findManyMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        }),
      );
      expect(forSlip[0].messages.map((m) => m.id)).toEqual([
        'msg-01',
        'msg-02',
        'msg-03',
      ]);
    });
  });

  describe('3. Batch Pay & Bank Transfer CSV Export', () => {
    it('pays eligible CONFIRMED payslips, skips DRAFT/negative, and settles negative as DEBT when requested', async () => {
      const psOk = makePayslipRow({
        id: 'ps-ok',
        status: 'CONFIRMED',
        netPay: new Prisma.Decimal(8_000_000),
      });
      const psDraft = makePayslipRow({
        id: 'ps-draft',
        employeeNoSnapshot: 'NV002',
        status: 'DRAFT',
        netPay: new Prisma.Decimal(6_000_000),
      });
      const psNeg = makePayslipRow({
        id: 'ps-neg',
        employeeId: 'emp-3',
        employeeNoSnapshot: 'NV003',
        status: 'CONFIRMED',
        netPay: new Prisma.Decimal(-500_000),
        employee: {
          ...makePayslipRow().employee,
          id: 'emp-3',
          userId: 'user-emp-3',
          employeeNo: 'NV003',
        },
      });

      const prisma = {
        payrollPeriod: { findUnique: jest.fn().mockResolvedValue(null) },
        payslip: {
          findMany: jest.fn().mockResolvedValue([psOk, psDraft, psNeg]),
          findUnique: jest.fn().mockResolvedValue(null),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        payslipHistory: { create: jest.fn().mockResolvedValue({ id: 'h-pay' }) },
        $transaction: jest.fn().mockImplementation(async (cb) => cb(prisma)),
      } as unknown as PrismaService;

      const audit = { record: jest.fn() } as unknown as AuditService;
      const notifications = { notifyUser: jest.fn() } as unknown as NotificationService;
      const service = new PayslipsService(
        prisma,
        {} as PayslipCalculationEngine,
        {} as PayslipSyncService,
        audit,
        notifications,
      );

      // SELF forbidden
      await expect(
        service.payBatch(
          { payslipIds: ['ps-ok'], paymentMethod: 'BANK_TRANSFER' },
          makeEmployee(),
          CTX,
        ),
      ).rejects.toThrow(ForbiddenException);

      // Admin batch pay with settleNegativeAsDebt=true
      const res = await service.payBatch(
        {
          payslipIds: ['ps-ok', 'ps-draft', 'ps-neg'],
          paymentMethod: 'BANK_TRANSFER',
          settleNegativeAsDebt: true,
        },
        makeAdmin(),
        CTX,
      );

      expect(res.paidIds).toEqual(['ps-ok']);
      expect(res.paidCount).toBe(1);
      expect(res.totalPaidAmount).toBe(8_000_000);
      expect(res.debtSettledIds).toEqual(['ps-neg']);
      expect(res.debtSettledCount).toBe(1);
      expect(res.skippedCount).toBe(1);
      expect(res.skipped[0].payslipId).toBe('ps-draft');
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'user-emp-1',
        expect.objectContaining({ type: 'PAYSLIP_PAID' }),
      );
    });

    it('exports UTF-8 BOM bank transfer CSV with CSV injection neutralization and missing bank warnings', async () => {
      const prisma = {
        companySetting: {
          findUnique: jest.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' }),
        },
        payslip: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'ps-1',
              idLabel: '2612.NV001',
              payrollMonth: '2026-12',
              branchId: 'branch-1',
              branchNameSnapshot: 'CN Cầu Giấy',
              employeeNoSnapshot: 'NV001',
              fullNameSnapshot: '=CMD("calc") Nguyễn Văn An',
              status: 'CONFIRMED',
              netPay: new Prisma.Decimal(9_500_000),
              paidAmount: null,
              paymentMethod: null,
              employee: {
                primaryBranchId: 'branch-1',
                salaryBankName: '+Vietcombank',
                salaryBankAccount: '0011001234567',
              },
            },
            {
              id: 'ps-2',
              idLabel: '2612.NV002',
              payrollMonth: '2026-12',
              branchId: 'branch-1',
              branchNameSnapshot: 'CN Cầu Giấy',
              employeeNoSnapshot: 'NV002',
              fullNameSnapshot: 'Trần Thị Bình',
              status: 'CONFIRMED',
              netPay: new Prisma.Decimal(6_200_000),
              paidAmount: null,
              paymentMethod: null,
              employee: {
                primaryBranchId: 'branch-1',
                salaryBankName: null,
                salaryBankAccount: null,
              },
            },
          ]),
        },
      } as unknown as PrismaService;

      const audit = { record: jest.fn() } as unknown as AuditService;
      const service = new PayslipsService(
        prisma,
        {} as PayslipCalculationEngine,
        {} as PayslipSyncService,
        audit,
      );

      const { buffer, filename, rowCount } = await service.exportBankTransferCsv(
        { payrollMonth: '2026-12' },
        makeAdmin(),
        CTX,
      );

      expect(filename).toMatch(/^chuyen-khoan-luong-2026-12-\d{8}\.csv$/);
      expect(rowCount).toBe(2);
      // Verify UTF-8 BOM bytes EF BB BF
      expect(buffer[0]).toBe(0xef);
      expect(buffer[1]).toBe(0xbb);
      expect(buffer[2]).toBe(0xbf);

      const text = buffer.toString('utf8');
      expect(text.startsWith('\uFEFFSTT,Ma_NV,Ho_va_ten')).toBe(true);
      // Formula injection neutralized with leading apostrophe
      expect(text).toContain(`"'=CMD(""calc"") Nguyễn Văn An"`);
      expect(text).toContain(`'+Vietcombank`);
      expect(text).toContain('9500000');
      expect(text).toContain('Thiếu số tài khoản; Thiếu tên ngân hàng');
    });
  });

  describe('4. Payroll Fund Report', () => {
    it('computes month-over-month comparison, branch breakdown, and outstanding advance/debt stats; forbids SELF & out-of-branch', async () => {
      const prisma = {
        companySetting: {
          findUnique: jest.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' }),
        },
        payslip: {
          findMany: jest
            .fn()
            .mockResolvedValueOnce([
              {
                id: 'p-cur-1',
                payrollMonth: '2026-12',
                employeeId: 'emp-1',
                branchId: 'branch-1',
                branchNameSnapshot: 'CN1',
                employmentTypeSnapshot: 'FULL_TIME',
                status: 'PAID',
                salaryByWorkUnits: new Prisma.Decimal(10_000_000),
                totalBonus: new Prisma.Decimal(1_000_000),
                grossPay: new Prisma.Decimal(11_000_000),
                socialInsuranceDeduction: new Prisma.Decimal(500_000),
                socialInsuranceEmployerAmount: new Prisma.Decimal(1_000_000),
                totalDeductions: new Prisma.Decimal(1_000_000),
                advanceDeduction: new Prisma.Decimal(500_000),
                previousDebt: new Prisma.Decimal(0),
                netPay: new Prisma.Decimal(10_000_000),
                paidAmount: new Prisma.Decimal(10_000_000),
                remainingDebtAmount: new Prisma.Decimal(0),
                branch: { id: 'branch-1', code: 'CN1', name: 'Chi nhánh 1' },
              },
              {
                id: 'p-prev-1',
                payrollMonth: '2026-11',
                employeeId: 'emp-1',
                branchId: 'branch-1',
                branchNameSnapshot: 'CN1',
                employmentTypeSnapshot: 'FULL_TIME',
                status: 'PAID',
                salaryByWorkUnits: new Prisma.Decimal(8_000_000),
                totalBonus: new Prisma.Decimal(0),
                grossPay: new Prisma.Decimal(8_000_000),
                socialInsuranceDeduction: new Prisma.Decimal(0),
                socialInsuranceEmployerAmount: new Prisma.Decimal(0),
                totalDeductions: new Prisma.Decimal(0),
                advanceDeduction: new Prisma.Decimal(0),
                previousDebt: new Prisma.Decimal(0),
                netPay: new Prisma.Decimal(8_000_000),
                paidAmount: new Prisma.Decimal(8_000_000),
                remainingDebtAmount: new Prisma.Decimal(0),
                branch: { id: 'branch-1', code: 'CN1', name: 'Chi nhánh 1' },
              },
            ])
            .mockResolvedValueOnce([
              {
                employeeId: 'emp-1',
                payrollMonth: '2026-12',
                status: 'DEBT',
                netPay: new Prisma.Decimal(-400_000),
                paidAmount: new Prisma.Decimal(0),
              },
            ]),
        },
        employee: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'emp-1',
              employeeNo: 'NV001',
              fullName: 'Nguyễn Văn An',
              primaryBranchId: 'branch-1',
              primaryBranch: { id: 'branch-1', name: 'Chi nhánh 1' },
            },
          ]),
        },
        salaryAdvance: {
          findMany: jest.fn().mockResolvedValue([
            {
              employeeId: 'emp-1',
              payrollMonth: '2026-12',
              amount: new Prisma.Decimal(1_500_000),
              payslip: { status: 'DRAFT' },
            },
          ]),
        },
      } as unknown as PrismaService;

      const reports = new PayrollReportsService(prisma);

      await expect(
        reports.getFundReport({ payrollMonth: '2026-12' }, makeEmployee()),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        reports.getFundReport(
          { payrollMonth: '2026-12', branchId: 'branch-2' },
          makeManager('branch-1'),
        ),
      ).rejects.toThrow(ForbiddenException);

      const report = await reports.getFundReport(
        { payrollMonth: '2026-12', months: 3 },
        makeAdmin(),
      );

      expect(report.payrollMonth).toBe('2026-12');
      expect(report.previousMonth).toBe('2026-11');
      expect(report.current.totalNetPay).toBe(10_000_000);
      expect(report.previous.totalNetPay).toBe(8_000_000);
      expect(report.comparison.netPayDiff).toBe(2_000_000);
      expect(report.comparison.netPayChangePercent).toBe(25);
      expect(report.monthlyTrend).toHaveLength(3);
      expect(report.advanceDebtSummary.totalActiveAdvanceInMonth).toBe(1_500_000);
      expect(report.advanceDebtSummary.totalPendingDraftAdvance).toBe(1_500_000);
      expect(report.advanceDebtSummary.totalEmployeeOwesAmount).toBe(400_000);
      expect(report.advanceDebtSummary.employeesWithDebtCount).toBe(1);
    });
  });

  describe('5. Mobile Vietnamese PDF & NestJS Route Ordering', () => {
    it('generates a valid Vietnamese Unicode PDF (%PDF-) and enforces SELF check on /me/:id/pdf', async () => {
      const pdfService = new PayslipPdfService();
      const row = makePayslipRow();
      const prisma = {
        companySetting: {
          findUnique: jest.fn().mockResolvedValue({
            companyName: 'Công ty TNHH Thú Cưng Hà Nội',
            taxCode: '0109876543',
            address: '123 Cầu Giấy, Hà Nội',
            phone: '024-3999-8888',
            email: 'hr@petshophanoi.com',
            timezone: 'Asia/Ho_Chi_Minh',
            showCompanyTaxOnPayslip: true,
            payslipFooterNote: 'Mọi thắc mắc vui lòng liên hệ Phòng Nhân sự trong vòng 03 ngày.',
          }),
        },
        payslip: {
          findUnique: jest.fn().mockResolvedValue(row),
        },
        rewardPenaltyLine: { findMany: jest.fn().mockResolvedValue([]) },
        payslipDispute: { findMany: jest.fn().mockResolvedValue([]) },
        payrollPeriod: { findUnique: jest.fn().mockResolvedValue(null) },
        salaryAdvance: { findMany: jest.fn().mockResolvedValue([]) },
        employee: { findUnique: jest.fn().mockResolvedValue(null) },
      } as unknown as PrismaService;

      const audit = { record: jest.fn() } as unknown as AuditService;
      const service = new PayslipsService(
        prisma,
        {} as PayslipCalculationEngine,
        {} as PayslipSyncService,
        audit,
        undefined,
        undefined,
        undefined,
        pdfService,
      );

      // Another employee blocked from SELF PDF
      await expect(
        service.downloadPayslipPdf('ps-1', makeEmployee('emp-other'), CTX, {
          selfOnly: true,
        }),
      ).rejects.toThrow(ForbiddenException);

      // Owner employee succeeds and receives valid PDF bytes
      const { buffer, filename } = await service.downloadPayslipPdf(
        'ps-1',
        makeEmployee('emp-1'),
        CTX,
        { selfOnly: true },
      );

      expect(filename).toBe('phieu-luong-2612.NV001-2026-12.pdf');
      expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(buffer.length).toBeGreaterThan(5000);
    });

    it('declares all Stage 2b static routes BEFORE dynamic :id routes in PayslipsController', () => {
      const proto = PayslipsController.prototype;
      const methodNames = Object.getOwnPropertyNames(proto).filter(
        (name) => name !== 'constructor' && typeof proto[name as keyof PayslipsController] === 'function',
      );
      const routes = methodNames
        .map((name) => ({
          name,
          path: Reflect.getMetadata(
            PATH_METADATA,
            proto[name as keyof PayslipsController],
          ) as string | undefined,
        }))
        .filter((r): r is { name: string; path: string } => typeof r.path === 'string');

      const dynamicIdIndex = routes.findIndex((r) => r.path === ':id');
      expect(dynamicIdIndex).toBeGreaterThan(-1);

      const mustBeBeforeDynamicId = [
        'me',
        'me/:id/pdf',
        'me/:id/disputes',
        'me/:id/disputes/:disputeId/messages',
        'me/:id',
        'disputes',
        'confirm-batch',
        'remind-confirm',
        'run-auto-confirm',
        'pay-batch',
        'export-bank-csv',
      ];
      for (const staticPath of mustBeBeforeDynamicId) {
        const idx = routes.findIndex((r) => r.path === staticPath);
        expect(idx).toBeGreaterThan(-1);
        expect(idx).toBeLessThan(dynamicIdIndex);
      }

      const mePdfIndex = routes.findIndex((r) => r.path === 'me/:id/pdf');
      const meDetailIndex = routes.findIndex((r) => r.path === 'me/:id');
      expect(mePdfIndex).toBeLessThan(meDetailIndex);
    });
  });
});
