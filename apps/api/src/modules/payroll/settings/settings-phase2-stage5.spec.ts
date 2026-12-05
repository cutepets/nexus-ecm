import {
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@nexus/database';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RequestUser } from '../../../common/decorators/current-user.decorator';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { AuditService } from '../../../core/audit/audit.service';
import { CryptoService } from '../../../core/crypto/crypto.service';
import { NotificationService } from '../../../core/notification/notification.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { GoogleDriveStorageProvider } from '../../../core/storage/google-drive-storage.provider';
import { StorageCleanupService } from '../../../core/storage/storage-cleanup.service';
import { StorageService } from '../../../core/storage/storage.service';
import { DashboardController } from '../../dashboard/dashboard.controller';
import { DashboardService } from '../../dashboard/dashboard.service';
import { UpdateTimesheetCutoffSettingsDto } from '../../settings/dto/settings-phase2.dto';
import { SettingsController } from '../../settings/settings.controller';
import { SettingsService } from '../../settings/settings.service';
import { PayslipSyncService } from '../payslips/payslip-sync.service';
import {
  calendarDayDiff,
  CutoffReminderAutomationService,
  resolveCutoffDateIso,
  shiftMonthKey,
} from './cutoff-reminder-automation.service';
import { UpdatePayrollCutoffSettingsDto } from './dto/payroll-settings.dto';
import {
  PayrollSettingsController,
  SettingsPayrollCutoffController,
} from './payroll-settings.controller';
import { PayrollSettingsService } from './payroll-settings.service';

function makeExecutionContext(
  controllerClass: unknown,
  handler: unknown,
  user?: RequestUser,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => controllerClass,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

function makeStage5SettingsHarness() {
  let tick = 1;
  const nextDate = () =>
    new Date(Date.parse('2026-12-05T00:00:00.000Z') + tick++ * 60_000);

  let companyState = {
    id: 'default',
    companyName: 'Cutepets',
    timezone: 'Asia/Ho_Chi_Minh',
    payrollMode: 'MONTHLY',
    workUnitMode: 'DAILY' as 'DAILY' | 'HOURLY',
    payrollCutoffDay: 25,
    timesheetStartDay: 26,
    timesheetEndDay: 25,
    latePenaltyPerMinute: new Prisma.Decimal(2000),
    missingPunchPenalty: new Prisma.Decimal(20000),
    overtimeTriggerMinutes: 15,
    overtimeMultiplier: 1.5,
    timesheetCutoffDay: 2,
    timesheetCutoffTarget: 'NEXT_MONTH' as 'SAME_MONTH' | 'NEXT_MONTH',
    timesheetRemindEnabled: true,
    timesheetRemindDaysBefore: 2,
    timesheetOverdueRemindEnabled: true,
    payrollCutoffTarget: 'NEXT_MONTH' as 'SAME_MONTH' | 'NEXT_MONTH',
    payrollRemindEnabled: true,
    payrollRemindDaysBefore: 2,
    payrollOverdueRemindEnabled: true,
    payrollEmployeeConfirmDays: 2,
    showCompanyTaxOnPayslip: true,
    payslipFooterNote: null as string | null,
    createdAt: new Date('2026-12-05T00:00:00.000Z'),
    updatedAt: new Date('2026-12-05T00:00:00.000Z'),
  };

  const prisma = {
    companySetting: {
      upsert: jest.fn(async () => ({ ...companyState })),
      findUnique: jest.fn(async () => ({ ...companyState })),
      findUniqueOrThrow: jest.fn(async () => ({ ...companyState })),
      update: jest.fn(
        async ({ data }: { data: Partial<typeof companyState> }) => {
          companyState = {
            ...companyState,
            ...data,
            updatedAt: nextDate(),
          };
          return { ...companyState };
        },
      ),
    },
  };

  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const payslipSync = {
    markAllDraftsDirty: jest.fn().mockResolvedValue({ count: 10 }),
  };

  const settingsService = new SettingsService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    {} as unknown as StorageService,
    {} as unknown as CryptoService,
    {} as unknown as GoogleDriveStorageProvider,
    {} as unknown as StorageCleanupService,
    payslipSync as unknown as PayslipSyncService,
  );
  const payrollSettingsService = new PayrollSettingsService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    payslipSync as unknown as PayslipSyncService,
  );

  return {
    settingsService,
    payrollSettingsService,
    prisma,
    audit,
    getCompanyState: () => companyState,
  };
}

function makeReminderHarness(options?: {
  companyOverrides?: Partial<{
    timezone: string;
    timesheetCutoffDay: number;
    timesheetCutoffTarget: 'SAME_MONTH' | 'NEXT_MONTH';
    timesheetRemindEnabled: boolean;
    timesheetRemindDaysBefore: number;
    timesheetOverdueRemindEnabled: boolean;
    payrollCutoffDay: number;
    payrollCutoffTarget: 'SAME_MONTH' | 'NEXT_MONTH';
    payrollRemindEnabled: boolean;
    payrollRemindDaysBefore: number;
    payrollOverdueRemindEnabled: boolean;
  }>;
  activeEmployeeCount?: number;
  timesheetPeriods?: Array<{
    id: string;
    startDate: Date;
    endDate: Date;
    status: 'DRAFT' | 'REVIEW' | 'LOCKED';
  }>;
  payslips?: Array<{
    id: string;
    payrollMonth: string;
    status: 'DRAFT' | 'PENDING_CONFIRM' | 'PAID';
  }>;
  recipientUserIds?: string[];
}) {
  const companySetting = {
    timezone: 'Asia/Ho_Chi_Minh',
    timesheetCutoffDay: 2,
    timesheetCutoffTarget: 'NEXT_MONTH' as const,
    timesheetRemindEnabled: true,
    timesheetRemindDaysBefore: 2,
    timesheetOverdueRemindEnabled: true,
    payrollCutoffDay: 5,
    payrollCutoffTarget: 'NEXT_MONTH' as const,
    payrollRemindEnabled: true,
    payrollRemindDaysBefore: 2,
    payrollOverdueRemindEnabled: true,
    ...options?.companyOverrides,
  };

  const periods = options?.timesheetPeriods ?? [
    {
      id: 'period-2026-11',
      startDate: new Date('2026-11-01T00:00:00.000Z'),
      endDate: new Date('2026-11-30T00:00:00.000Z'),
      status: 'DRAFT' as const,
    },
  ];
  const payslips = options?.payslips ?? [
    {
      id: 'ps-1',
      payrollMonth: '2026-11',
      status: 'DRAFT' as const,
    },
  ];
  const recipients = (options?.recipientUserIds ?? ['user-admin', 'user-hr']).map(
    (id) => ({ id }),
  );

  const dispatchStore = new Map<
    string,
    {
      id: string;
      kind: string;
      targetMonth: string;
      triggerDate: Date;
      recipientCount: number;
      metadata: unknown;
    }
  >();

  const dispatchKey = (kind: string, targetMonth: string, triggerDate: Date) =>
    `${kind}|${targetMonth}|${triggerDate.toISOString().slice(0, 10)}`;

  const prisma = {
    companySetting: {
      upsert: jest.fn(async () => ({ ...companySetting })),
    },
    employee: {
      count: jest.fn(async () => options?.activeEmployeeCount ?? 5),
    },
    timesheetPeriod: {
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: {
            status: string;
            startDate: { lte: Date };
            endDate: { gte: Date };
          };
        }) => {
          return (
            periods.find(
              (p) =>
                p.status === where.status &&
                p.startDate.getTime() <= where.startDate.lte.getTime() &&
                p.endDate.getTime() >= where.endDate.gte.getTime(),
            ) ?? null
          );
        },
      ),
      update: jest.fn(() => {
        throw new Error('INVARIANT VIOLATION: timesheetPeriod.update must never be called!');
      }),
      updateMany: jest.fn(() => {
        throw new Error('INVARIANT VIOLATION: timesheetPeriod.updateMany must never be called!');
      }),
    },
    payslip: {
      count: jest.fn(
        async ({
          where,
        }: {
          where: { payrollMonth: string; status?: string };
        }) =>
          payslips.filter(
            (p) =>
              p.payrollMonth === where.payrollMonth &&
              (where.status === undefined || p.status === where.status),
          ).length,
      ),
      update: jest.fn(() => {
        throw new Error('INVARIANT VIOLATION: payslip.update must never be called!');
      }),
      updateMany: jest.fn(() => {
        throw new Error('INVARIANT VIOLATION: payslip.updateMany must never be called!');
      }),
    },
    user: {
      findMany: jest.fn(async () => recipients),
    },
    cutoffReminderDispatch: {
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: {
            kind_targetMonth_triggerDate: {
              kind: string;
              targetMonth: string;
              triggerDate: Date;
            };
          };
        }) => {
          const { kind, targetMonth, triggerDate } =
            where.kind_targetMonth_triggerDate;
          return dispatchStore.get(dispatchKey(kind, targetMonth, triggerDate)) ?? null;
        },
      ),
      create: jest.fn(
        async ({
          data,
        }: {
          data: {
            kind: string;
            targetMonth: string;
            triggerDate: Date;
            recipientCount: number;
            metadata?: unknown;
          };
        }) => {
          const key = dispatchKey(
            data.kind,
            data.targetMonth,
            data.triggerDate,
          );
          if (dispatchStore.has(key)) {
            const err = Object.assign(new Error('Unique constraint failed'), {
              code: 'P2002',
            });
            throw err;
          }
          const row = {
            id: `disp-${dispatchStore.size + 1}`,
            kind: data.kind,
            targetMonth: data.targetMonth,
            triggerDate: data.triggerDate,
            recipientCount: data.recipientCount,
            metadata: data.metadata,
          };
          dispatchStore.set(key, row);
          return row;
        },
      ),
    },
  };

  const notifications = {
    notifyUser: jest.fn().mockResolvedValue(undefined),
  };

  const service = new CutoffReminderAutomationService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationService,
  );

  return {
    service,
    prisma,
    notifications,
    periods,
    payslips,
    dispatchStore,
  };
}

describe('Settings Phase 2 — Stage 5: Timesheet Cutoff, Payroll Cutoff, Reminder Automation & Audit Filter', () => {
  describe('GET/PUT /settings/timesheet-cutoff — Partial Update, Validation, Audit & RBAC', () => {
    it('supports partial updates, strict audit-on-change, and rejects invalid boundary inputs', async () => {
      const { settingsService, prisma, audit } = makeStage5SettingsHarness();
      const ctx = { actorId: 'user-hr-1' };

      const initial = await settingsService.getTimesheetCutoff();
      expect(initial).toMatchObject({
        cutoffDay: 2,
        cutoffTarget: 'NEXT_MONTH',
        remindEnabled: true,
        remindDaysBefore: 2,
        overdueRemindEnabled: true,
        timezone: 'Asia/Ho_Chi_Minh',
      });
      expect(typeof initial.updatedAt).toBe('string');
      expect((initial as unknown as Record<string, unknown>).autoLock).toBeUndefined();

      // Partial update
      const updated = await settingsService.updateTimesheetCutoff(
        {
          cutoffDay: 5,
          remindDaysBefore: 3,
          overdueRemindEnabled: false,
        },
        ctx,
      );
      expect(updated).toMatchObject({
        cutoffDay: 5,
        cutoffTarget: 'NEXT_MONTH',
        remindEnabled: true,
        remindDaysBefore: 3,
        overdueRemindEnabled: false,
        timezone: 'Asia/Ho_Chi_Minh',
      });
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          entity: 'TimesheetCutoffSettings',
          entityId: 'default',
          before: initial,
          after: updated,
          ctx,
        }),
      );

      // No-op update must NOT touch DB or write AuditLog
      prisma.companySetting.update.mockClear();
      audit.record.mockClear();
      const noop = await settingsService.updateTimesheetCutoff(
        { cutoffDay: 5, remindDaysBefore: 3 },
        ctx,
      );
      expect(noop).toEqual(updated);
      expect(prisma.companySetting.update).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();

      // DTO boundary validation (including forbidNonWhitelisted rejection of autoLock)
      const invalidDto = plainToInstance(UpdateTimesheetCutoffSettingsDto, {
        cutoffDay: 29,
        cutoffTarget: 'INVALID',
        remindDaysBefore: 15,
        autoLock: true,
      });
      const dtoErrors = await validate(invalidDto, {
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      expect(dtoErrors.length).toBeGreaterThanOrEqual(4);

      // Service runtime validation
      await expect(
        settingsService.updateTimesheetCutoff({ cutoffDay: 0 }, ctx),
      ).rejects.toThrow(BadRequestException);
      await expect(
        settingsService.updateTimesheetCutoff({ cutoffDay: 29 }, ctx),
      ).rejects.toThrow(BadRequestException);
      await expect(
        settingsService.updateTimesheetCutoff({ remindDaysBefore: -1 }, ctx),
      ).rejects.toThrow(BadRequestException);
      await expect(
        settingsService.updateTimesheetCutoff({ remindDaysBefore: 15 }, ctx),
      ).rejects.toThrow(BadRequestException);
    });

    it('enforces scope === ALL for attendance-policy:* OR payroll:* on /settings/timesheet-cutoff', () => {
      const settingsServiceMock = {
        getTimesheetCutoff: jest.fn().mockResolvedValue({}),
        updateTimesheetCutoff: jest.fn().mockResolvedValue({}),
      };
      const controller = new SettingsController(
        settingsServiceMock as unknown as SettingsService,
      );

      const adminUser: RequestUser = {
        id: 'u-admin',
        email: 'admin@test.local',
        roles: ['admin'],
        isSuperAdmin: true,
        permissions: [],
        permissionScopes: {},
      };
      const hrUser: RequestUser = {
        id: 'u-hr',
        email: 'hr@test.local',
        roles: ['hr'],
        isSuperAdmin: false,
        permissions: ['attendance-policy:read', 'attendance-policy:update'],
        permissionScopes: {
          'attendance-policy:read': 'ALL',
          'attendance-policy:update': 'ALL',
        },
      };
      const payrollOnlyUser: RequestUser = {
        id: 'u-pay',
        email: 'pay@test.local',
        roles: ['payroll'],
        isSuperAdmin: false,
        permissions: ['payroll:read', 'payroll:update'],
        permissionScopes: {
          'payroll:read': 'ALL',
          'payroll:update': 'ALL',
        },
      };
      const managerUser: RequestUser = {
        id: 'u-mgr',
        email: 'mgr@test.local',
        roles: ['manager'],
        isSuperAdmin: false,
        permissions: ['attendance-policy:read', 'payroll:read'],
        permissionScopes: {
          'attendance-policy:read': 'ALL',
          'payroll:read': 'ALL',
        },
      };
      const employeeUser: RequestUser = {
        id: 'u-emp',
        email: 'emp@test.local',
        roles: ['employee'],
        isSuperAdmin: false,
        permissions: [],
        permissionScopes: {},
      };
      const branchScopedUser: RequestUser = {
        id: 'u-branch',
        email: 'branch@test.local',
        roles: ['branch_mgr'],
        isSuperAdmin: false,
        permissions: [
          'attendance-policy:read',
          'attendance-policy:update',
          'payroll:read',
          'payroll:update',
        ],
        permissionScopes: {
          'attendance-policy:read': 'BRANCH',
          'attendance-policy:update': 'BRANCH',
          'payroll:read': 'BRANCH',
          'payroll:update': 'BRANCH',
        },
      };

      expect(() => controller.getTimesheetCutoff(adminUser)).not.toThrow();
      expect(() => controller.updateTimesheetCutoff({}, adminUser)).not.toThrow();
      expect(() => controller.getTimesheetCutoff(hrUser)).not.toThrow();
      expect(() => controller.updateTimesheetCutoff({}, hrUser)).not.toThrow();
      expect(() => controller.getTimesheetCutoff(payrollOnlyUser)).not.toThrow();
      expect(() => controller.updateTimesheetCutoff({}, payrollOnlyUser)).not.toThrow();
      expect(() => controller.getTimesheetCutoff(managerUser)).not.toThrow();
      expect(() => controller.updateTimesheetCutoff({}, managerUser)).toThrow(
        ForbiddenException,
      );
      expect(() => controller.getTimesheetCutoff(employeeUser)).toThrow(
        ForbiddenException,
      );
      expect(() => controller.updateTimesheetCutoff({}, employeeUser)).toThrow(
        ForbiddenException,
      );
      expect(() => controller.getTimesheetCutoff(branchScopedUser)).toThrow(
        ForbiddenException,
      );
      expect(() => controller.updateTimesheetCutoff({}, branchScopedUser)).toThrow(
        ForbiddenException,
      );
    });
  });

  describe('GET/PUT /payroll/settings/cutoff & alias /settings/payroll-cutoff — Partial Update, Normalization, Sync & RBAC', () => {
    it('supports partial updates, payslipFooterNote "" -> null normalization, sync with /settings/payroll, and boundary validation', async () => {
      const { payrollSettingsService, settingsService, prisma, audit } =
        makeStage5SettingsHarness();
      const ctx = { actorId: 'user-hr-1' };

      const initial = await payrollSettingsService.getPayrollCutoff();
      expect(initial).toMatchObject({
        cutoffDay: 25,
        cutoffTarget: 'NEXT_MONTH',
        remindEnabled: true,
        remindDaysBefore: 2,
        overdueRemindEnabled: true,
        employeeConfirmDays: 2,
        showCompanyTaxOnPayslip: true,
        payslipFooterNote: null,
        timezone: 'Asia/Ho_Chi_Minh',
      });
      expect((initial as unknown as Record<string, unknown>).autoLock).toBeUndefined();

      // Partial update including footer note & cutoff day
      const updated = await payrollSettingsService.updatePayrollCutoff(
        {
          cutoffDay: 5,
          cutoffTarget: 'NEXT_MONTH',
          remindDaysBefore: 3,
          employeeConfirmDays: 4,
          showCompanyTaxOnPayslip: false,
          payslipFooterNote: '  Liên hệ HR trong 04 ngày làm việc.  ',
        },
        ctx,
      );
      expect(updated).toMatchObject({
        cutoffDay: 5,
        cutoffTarget: 'NEXT_MONTH',
        remindEnabled: true,
        remindDaysBefore: 3,
        overdueRemindEnabled: true,
        employeeConfirmDays: 4,
        showCompanyTaxOnPayslip: false,
        payslipFooterNote: 'Liên hệ HR trong 04 ngày làm việc.',
      });
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          entity: 'PayrollCutoffSettings',
          entityId: 'default',
          before: initial,
          after: updated,
          ctx,
        }),
      );

      // Sync check: legacy GET /settings/payroll reflects payrollCutoffDay = 5
      const legacyPayroll = await settingsService.getPayroll();
      expect(legacyPayroll.payrollCutoffDay).toBe(5);

      // Normalize "" -> null for payslipFooterNote
      const clearedNote = await payrollSettingsService.updatePayrollCutoff(
        { payslipFooterNote: '   ' },
        ctx,
      );
      expect(clearedNote.payslipFooterNote).toBeNull();

      // No-op update must NOT touch DB or write AuditLog
      prisma.companySetting.update.mockClear();
      audit.record.mockClear();
      const noop = await payrollSettingsService.updatePayrollCutoff(
        { cutoffDay: 5, payslipFooterNote: '' },
        ctx,
      );
      expect(noop).toEqual(clearedNote);
      expect(prisma.companySetting.update).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();

      // DTO validation (rejects out-of-range + rejects autoLock + transforms "" -> null)
      const validEmptyNoteDto = plainToInstance(UpdatePayrollCutoffSettingsDto, {
        payslipFooterNote: '',
      });
      expect(validEmptyNoteDto.payslipFooterNote).toBeNull();
      expect(await validate(validEmptyNoteDto)).toHaveLength(0);

      const invalidDto = plainToInstance(UpdatePayrollCutoffSettingsDto, {
        cutoffDay: 29,
        remindDaysBefore: 15,
        employeeConfirmDays: 16,
        payslipFooterNote: 'x'.repeat(501),
        autoLock: true,
      });
      const dtoErrors = await validate(invalidDto, {
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      expect(dtoErrors.length).toBeGreaterThanOrEqual(5);

      // Runtime service validation boundaries
      await expect(
        payrollSettingsService.updatePayrollCutoff({ cutoffDay: 0 }, ctx),
      ).rejects.toThrow(BadRequestException);
      await expect(
        payrollSettingsService.updatePayrollCutoff({ cutoffDay: 29 }, ctx),
      ).rejects.toThrow(BadRequestException);
      await expect(
        payrollSettingsService.updatePayrollCutoff({ remindDaysBefore: -1 }, ctx),
      ).rejects.toThrow(BadRequestException);
      await expect(
        payrollSettingsService.updatePayrollCutoff({ remindDaysBefore: 15 }, ctx),
      ).rejects.toThrow(BadRequestException);
      await expect(
        payrollSettingsService.updatePayrollCutoff({ employeeConfirmDays: 0 }, ctx),
      ).rejects.toThrow(BadRequestException);
      await expect(
        payrollSettingsService.updatePayrollCutoff({ employeeConfirmDays: 16 }, ctx),
      ).rejects.toThrow(BadRequestException);
      await expect(
        payrollSettingsService.updatePayrollCutoff(
          { payslipFooterNote: 'a'.repeat(501) },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('enforces scope === ALL for payroll:read / payroll:update on both primary and alias controllers', () => {
      const guard = new PermissionsGuard(new Reflector());
      const serviceMock = {
        getPayrollCutoff: jest.fn().mockResolvedValue({}),
        updatePayrollCutoff: jest.fn().mockResolvedValue({}),
      };
      const primary = new PayrollSettingsController(
        serviceMock as unknown as PayrollSettingsService,
      );
      const alias = new SettingsPayrollCutoffController(
        serviceMock as unknown as PayrollSettingsService,
      );

      const adminUser: RequestUser = {
        id: 'u-admin',
        email: 'admin@test.local',
        roles: ['admin'],
        isSuperAdmin: true,
        permissions: [],
        permissionScopes: {},
      };
      const hrUser: RequestUser = {
        id: 'u-hr',
        email: 'hr@test.local',
        roles: ['hr'],
        isSuperAdmin: false,
        permissions: ['payroll:read', 'payroll:update'],
        permissionScopes: { 'payroll:read': 'ALL', 'payroll:update': 'ALL' },
      };
      const managerUser: RequestUser = {
        id: 'u-mgr',
        email: 'mgr@test.local',
        roles: ['manager'],
        isSuperAdmin: false,
        permissions: ['payroll:read'],
        permissionScopes: { 'payroll:read': 'ALL' },
      };
      const employeeUser: RequestUser = {
        id: 'u-emp',
        email: 'emp@test.local',
        roles: ['employee'],
        isSuperAdmin: false,
        permissions: [],
        permissionScopes: {},
      };
      const branchUser: RequestUser = {
        id: 'u-branch',
        email: 'branch@test.local',
        roles: ['branch_mgr'],
        isSuperAdmin: false,
        permissions: ['payroll:read', 'payroll:update'],
        permissionScopes: { 'payroll:read': 'BRANCH', 'payroll:update': 'BRANCH' },
      };

      for (const [ctrlClass, ctrl] of [
        [PayrollSettingsController, primary],
        [SettingsPayrollCutoffController, alias],
      ] as const) {
        const getHandler = ctrl.getPayrollCutoff;
        const putHandler = ctrl.updatePayrollCutoff;

        // Admin & HR: GET + PUT allowed
        for (const u of [adminUser, hrUser]) {
          expect(guard.canActivate(makeExecutionContext(ctrlClass, getHandler, u))).toBe(true);
          expect(() => ctrl.getPayrollCutoff(u)).not.toThrow();
          expect(guard.canActivate(makeExecutionContext(ctrlClass, putHandler, u))).toBe(true);
          expect(() => ctrl.updatePayrollCutoff({}, u)).not.toThrow();
        }

        // Manager: GET allowed, PUT denied
        expect(guard.canActivate(makeExecutionContext(ctrlClass, getHandler, managerUser))).toBe(true);
        expect(() => ctrl.getPayrollCutoff(managerUser)).not.toThrow();
        expect(() =>
          guard.canActivate(makeExecutionContext(ctrlClass, putHandler, managerUser)),
        ).toThrow(ForbiddenException);
        expect(() => ctrl.updatePayrollCutoff({}, managerUser)).toThrow(
          ForbiddenException,
        );

        // Employee: GET + PUT denied
        expect(() =>
          guard.canActivate(makeExecutionContext(ctrlClass, getHandler, employeeUser)),
        ).toThrow(ForbiddenException);
        expect(() =>
          guard.canActivate(makeExecutionContext(ctrlClass, putHandler, employeeUser)),
        ).toThrow(ForbiddenException);

        // Branch-scoped: GET denied in controller, PUT denied in both guard & controller
        expect(() => ctrl.getPayrollCutoff(branchUser)).toThrow(ForbiddenException);
        expect(() =>
          guard.canActivate(makeExecutionContext(ctrlClass, putHandler, branchUser)),
        ).toThrow(ForbiddenException);
        expect(() => ctrl.updatePayrollCutoff({}, branchUser)).toThrow(
          ForbiddenException,
        );
      }
    });
  });

  describe('CutoffReminderAutomationService — Pure Helpers, UPCOMING, OVERDUE, Dedupe & Never Auto-Lock', () => {
    it('computes month shifts, cutoff dates (including year rollover & Feb clamp), and calendar day diffs accurately', () => {
      expect(shiftMonthKey('2026-01', -1)).toBe('2025-12');
      expect(shiftMonthKey('2026-12', 1)).toBe('2027-01');

      expect(resolveCutoffDateIso('2026-11', 2, 'NEXT_MONTH')).toBe('2026-12-02');
      expect(resolveCutoffDateIso('2026-12', 2, 'NEXT_MONTH')).toBe('2027-01-02');
      expect(resolveCutoffDateIso('2026-11', 28, 'SAME_MONTH')).toBe('2026-11-28');
      expect(resolveCutoffDateIso('2026-02', 31, 'SAME_MONTH')).toBe('2026-02-28');
      expect(resolveCutoffDateIso('2028-02', 31, 'SAME_MONTH')).toBe('2028-02-29');

      expect(calendarDayDiff('2026-11-30', '2026-12-02')).toBe(2);
      expect(calendarDayDiff('2026-12-02', '2026-12-02')).toBe(0);
      expect(calendarDayDiff('2026-12-03', '2026-12-02')).toBe(-1);
    });

    it('sends UPCOMING reminder across month-end boundary (Nov 30 -> Dec 2 NEXT_MONTH cutoff)', async () => {
      const { service, notifications, dispatchStore } = makeReminderHarness({
        companyOverrides: {
          timesheetCutoffDay: 2,
          timesheetCutoffTarget: 'NEXT_MONTH',
          timesheetRemindEnabled: true,
          timesheetRemindDaysBefore: 3,
          payrollCutoffDay: 5,
          payrollCutoffTarget: 'NEXT_MONTH',
          payrollRemindEnabled: true,
          payrollRemindDaysBefore: 2,
        },
      });

      // 2026-11-30 10:00 +07:00 -> 2 days before 2026-12-02 (within 3-day window for timesheet, outside 2-day window for Dec 5 payroll)
      const result = await service.runOnce(new Date('2026-11-30T10:00:00+07:00'));

      expect(result.todayIso).toBe('2026-11-30');
      expect(result.dispatched).toEqual([
        {
          kind: 'TIMESHEET_UPCOMING',
          targetMonth: '2026-11',
          cutoffDate: '2026-12-02',
          diffDays: 2,
          recipientCount: 2,
        },
      ]);
      expect(dispatchStore.size).toBe(1);
      expect(notifications.notifyUser).toHaveBeenCalledTimes(2);
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'user-admin',
        expect.objectContaining({
          type: 'TIMESHEET_UPCOMING',
          data: expect.objectContaining({
            targetMonth: '2026-11',
            cutoffDate: '2026-12-02',
            diffDays: 2,
            link: '/dashboard/bang-cong',
          }),
        }),
      );
    });

    it('sends OVERDUE reminders for unclosed timesheet & payroll without EVER auto-locking periods or payslips', async () => {
      const { service, prisma, notifications, periods, payslips } =
        makeReminderHarness({
          companyOverrides: {
            timesheetCutoffDay: 2,
            timesheetCutoffTarget: 'NEXT_MONTH',
            timesheetOverdueRemindEnabled: true,
            payrollCutoffDay: 2,
            payrollCutoffTarget: 'NEXT_MONTH',
            payrollOverdueRemindEnabled: true,
          },
        });

      // 2026-12-03 -> 1 day overdue for both timesheet & payroll of 2026-11
      const result = await service.runOnce(new Date('2026-12-03T09:00:00+07:00'));

      expect(result.dispatched).toEqual([
        {
          kind: 'TIMESHEET_OVERDUE',
          targetMonth: '2026-11',
          cutoffDate: '2026-12-02',
          diffDays: -1,
          recipientCount: 2,
        },
        {
          kind: 'PAYROLL_OVERDUE',
          targetMonth: '2026-11',
          cutoffDate: '2026-12-02',
          diffDays: -1,
          recipientCount: 2,
        },
      ]);
      expect(notifications.notifyUser).toHaveBeenCalledTimes(4);

      // CRITICAL INVARIANT: statuses remain DRAFT and update methods were NEVER called
      expect(periods[0].status).toBe('DRAFT');
      expect(payslips[0].status).toBe('DRAFT');
      expect(prisma.timesheetPeriod.update).not.toHaveBeenCalled();
      expect(prisma.timesheetPeriod.updateMany).not.toHaveBeenCalled();
      expect(prisma.payslip.update).not.toHaveBeenCalled();
      expect(prisma.payslip.updateMany).not.toHaveBeenCalled();
    });

    it('is 100% idempotent when runOnce is called multiple times on the same day', async () => {
      const { service, notifications, dispatchStore } = makeReminderHarness({
        companyOverrides: {
          timesheetCutoffDay: 2,
          timesheetCutoffTarget: 'NEXT_MONTH',
          timesheetRemindDaysBefore: 2,
          payrollCutoffDay: 2,
          payrollCutoffTarget: 'NEXT_MONTH',
          payrollRemindDaysBefore: 2,
        },
      });

      const run1 = await service.runOnce(new Date('2026-12-02T08:00:00+07:00'));
      expect(run1.dispatched).toHaveLength(2);
      expect(notifications.notifyUser).toHaveBeenCalledTimes(4);
      expect(dispatchStore.size).toBe(2);

      // Second run 15 minutes later on the exact same calendar day -> 0 new notifications!
      const run2 = await service.runOnce(new Date('2026-12-02T08:15:00+07:00'));
      expect(run2.dispatched).toHaveLength(0);
      expect(run2.skippedAlreadyDispatched).toBe(2);
      expect(notifications.notifyUser).toHaveBeenCalledTimes(4);
    });

    it('skips reminders when timesheet period is LOCKED or all payslips are PENDING_CONFIRM/PAID', async () => {
      const { service, notifications } = makeReminderHarness({
        companyOverrides: {
          timesheetCutoffDay: 2,
          timesheetCutoffTarget: 'NEXT_MONTH',
          timesheetOverdueRemindEnabled: true,
          payrollCutoffDay: 2,
          payrollCutoffTarget: 'NEXT_MONTH',
          payrollOverdueRemindEnabled: true,
        },
        timesheetPeriods: [
          {
            id: 'period-2026-11',
            startDate: new Date('2026-11-01T00:00:00.000Z'),
            endDate: new Date('2026-11-30T00:00:00.000Z'),
            status: 'LOCKED',
          },
        ],
        payslips: [
          { id: 'ps-1', payrollMonth: '2026-11', status: 'PENDING_CONFIRM' },
          { id: 'ps-2', payrollMonth: '2026-11', status: 'PAID' },
        ],
      });

      const result = await service.runOnce(new Date('2026-12-03T10:00:00+07:00'));
      expect(result.dispatched).toHaveLength(0);
      expect(result.skippedClosed).toBe(2);
      expect(notifications.notifyUser).not.toHaveBeenCalled();
    });

    it('sends payroll reminder when zero payslips exist yet for targetMonth, and stops after 14 overdue days', async () => {
      const { service, notifications } = makeReminderHarness({
        companyOverrides: {
          timesheetCutoffDay: 2,
          timesheetCutoffTarget: 'NEXT_MONTH',
          timesheetRemindEnabled: false,
          timesheetOverdueRemindEnabled: false,
          payrollCutoffDay: 2,
          payrollCutoffTarget: 'NEXT_MONTH',
          payrollOverdueRemindEnabled: true,
        },
        payslips: [],
      });

      // 14 days overdue (Dec 16 vs Dec 2) -> still reminds
      const day14 = await service.runOnce(new Date('2026-12-16T10:00:00+07:00'));
      expect(day14.dispatched).toHaveLength(1);
      expect(day14.dispatched[0].kind).toBe('PAYROLL_OVERDUE');
      expect(notifications.notifyUser).toHaveBeenCalledTimes(2);

      // 15 days overdue (Dec 17 vs Dec 2) -> outside 14-day overdue window, stops spamming
      notifications.notifyUser.mockClear();
      const day15 = await service.runOnce(new Date('2026-12-17T10:00:00+07:00'));
      expect(day15.dispatched).toHaveLength(0);
      expect(notifications.notifyUser).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/v1/audit-logs — Supports all 9 Settings Phase 2 entities (single & comma-separated)', () => {
    const PHASE2_ENTITIES = [
      'CompanySetting',
      'CompanyHoliday',
      'WorkCalendarSetting',
      'AttendanceRuleSettings',
      'PayrollPolicySettings',
      'SocialInsuranceSettings',
      'AttendancePenaltySettings',
      'TimesheetCutoffSettings',
      'PayrollCutoffSettings',
    ] as const;

    it('forwards single and comma-separated entity / entityType filters across all 9 Phase 2 entities', async () => {
      const findMany = jest.fn().mockResolvedValue([]);
      const dashboardService = new DashboardService({
        auditLog: { findMany },
      } as unknown as PrismaService);
      const controller = new DashboardController(
        dashboardService,
        {} as never,
        {} as never,
        {} as never,
      );
      const adminUser: RequestUser = {
        id: 'u-admin',
        email: 'admin@test.local',
        roles: ['admin'],
        isSuperAdmin: true,
        permissions: ['audit:read'],
        permissionScopes: { 'audit:read': 'ALL' },
      };

      // Single entity via entityType
      for (const entity of PHASE2_ENTITIES) {
        findMany.mockClear();
        await controller.auditLogs(adminUser, undefined, entity);
        expect(findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ entity }),
          }),
        );
      }

      // Comma-separated list of all 9 entities via entity query param
      findMany.mockClear();
      await controller.auditLogs(adminUser, PHASE2_ENTITIES.join(', '));
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            entity: { in: [...PHASE2_ENTITIES] },
          }),
        }),
      );
    });
  });
});
