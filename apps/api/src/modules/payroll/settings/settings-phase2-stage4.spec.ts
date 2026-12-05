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
import { PrismaService } from '../../../core/prisma/prisma.service';
import { GoogleDriveStorageProvider } from '../../../core/storage/google-drive-storage.provider';
import { StorageCleanupService } from '../../../core/storage/storage-cleanup.service';
import { StorageService } from '../../../core/storage/storage.service';
import { DashboardController } from '../../dashboard/dashboard.controller';
import { DashboardService } from '../../dashboard/dashboard.service';
import { SettingsService } from '../../settings/settings.service';
import { CompensationService } from '../compensation/compensation.service';
import {
  defaultEmploymentTypePolicy,
  ResolvedEmploymentTypePolicy,
} from '../payslips/attendance-policy.util';
import { DailyAttendanceCalculator } from '../payslips/daily-attendance.calculator';
import { PayslipCalculationEngine } from '../payslips/payslip-calculation.engine';
import {
  DailyAttendanceDayResult,
  PayslipEngineCompensationInput,
  PayslipEngineEmployeeInput,
  PayslipEngineSettingsInput,
} from '../payslips/payslip-engine.types';
import { PayslipSyncService } from '../payslips/payslip-sync.service';
import { RewardPenaltyService } from '../reward-penalty/reward-penalty.service';
import {
  UpdateAttendancePenaltiesDto,
  UpdateSocialInsuranceSettingsDto,
} from './dto/payroll-settings.dto';
import {
  PayrollSettingsController,
  SettingsAttendancePenaltiesController,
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

type PolicyRowState = {
  id: string;
  employmentType: 'FULL_TIME' | 'PART_TIME';
  workUnitMode: 'DAILY' | 'HOURLY';
  standardHoursPerDay: Prisma.Decimal;
  minBillableMinutesPerShift: number;
  graceMode: 'PER_SHIFT' | 'MONTHLY_POOL';
  graceExcessRule: 'EXCESS_ONLY' | 'FULL_MINUTES';
  lateGraceMinutesPerShift: number;
  earlyLeaveGraceMinutesPerShift: number;
  monthlyGracePoolMinutes: number;
  monthlyGraceIncludesEarlyLeave: boolean;
  workRoundingStepMinutes: number;
  workRoundingMode: 'NEAREST' | 'UP' | 'DOWN';
  overtimeTriggerMinutes: number;
  weekdayOtMultiplier: Prisma.Decimal;
  weekendOtMultiplier: Prisma.Decimal;
  holidayOtMultiplier: Prisma.Decimal;
  roundingUnit: number;
  roundingMode: 'NEAREST' | 'UP' | 'DOWN';
  probationRate: Prisma.Decimal;
  probationAppliesToAllowances: boolean;
  attendanceBonusAmount: Prisma.Decimal;
  allowedOffDaysPerMonth: number;
  minShiftRatioForAttendanceDay: Prisma.Decimal;
  minMonthlyHoursForBonus: Prisma.Decimal | null;
  noWeekendOffCondition: boolean;
  approvedLeaveOnScheduledWeekendLosesBonus: boolean;
  socialInsuranceDefaultEnabled: boolean;
  socialInsuranceEmployeeRate: Prisma.Decimal;
  socialInsuranceEmployerRate: Prisma.Decimal;
  socialInsuranceBaseMode: 'COMPENSATION_SI_SALARY' | 'BASE_SALARY' | 'FIXED_AMOUNT';
  socialInsuranceFixedBase: Prisma.Decimal;
  socialInsuranceApplyProbation: boolean;
  socialInsuranceMinMonthlyHours: Prisma.Decimal | null;
  latePenaltyMode: 'PER_MINUTE' | 'FIXED_PER_OCCURRENCE';
  latePenaltyAmount: Prisma.Decimal;
  latePenaltyMaxPerShift: Prisma.Decimal | null;
  earlyLeavePenaltyMode: 'PER_MINUTE' | 'FIXED_PER_OCCURRENCE';
  earlyLeavePenaltyAmount: Prisma.Decimal;
  earlyLeavePenaltyMaxPerShift: Prisma.Decimal | null;
  missingPunchPenalty: Prisma.Decimal;
  freeMissingPunchesPerMonth: number;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function createPolicyRow(
  employmentType: 'FULL_TIME' | 'PART_TIME',
): PolicyRowState {
  const isPt = employmentType === 'PART_TIME';
  return {
    id: isPt ? 'pol-pt' : 'pol-ft',
    employmentType,
    workUnitMode: isPt ? 'HOURLY' : 'DAILY',
    standardHoursPerDay: new Prisma.Decimal(isPt ? 4 : 5),
    minBillableMinutesPerShift: 0,
    graceMode: 'PER_SHIFT',
    graceExcessRule: 'EXCESS_ONLY',
    lateGraceMinutesPerShift: 0,
    earlyLeaveGraceMinutesPerShift: 0,
    monthlyGracePoolMinutes: 0,
    monthlyGraceIncludesEarlyLeave: true,
    workRoundingStepMinutes: 0,
    workRoundingMode: 'NEAREST',
    overtimeTriggerMinutes: 15,
    weekdayOtMultiplier: new Prisma.Decimal(1.5),
    weekendOtMultiplier: new Prisma.Decimal(2.0),
    holidayOtMultiplier: new Prisma.Decimal(3.0),
    roundingUnit: 1000,
    roundingMode: 'NEAREST',
    probationRate: new Prisma.Decimal(80),
    probationAppliesToAllowances: true,
    attendanceBonusAmount: new Prisma.Decimal(0),
    allowedOffDaysPerMonth: isPt ? 0 : 2,
    minShiftRatioForAttendanceDay: new Prisma.Decimal(0.5),
    minMonthlyHoursForBonus: null,
    noWeekendOffCondition: true,
    approvedLeaveOnScheduledWeekendLosesBonus: true,
    socialInsuranceDefaultEnabled: !isPt,
    socialInsuranceEmployeeRate: new Prisma.Decimal(10.5),
    socialInsuranceEmployerRate: new Prisma.Decimal(21.5),
    socialInsuranceBaseMode: 'COMPENSATION_SI_SALARY',
    socialInsuranceFixedBase: new Prisma.Decimal(0),
    socialInsuranceApplyProbation: true,
    socialInsuranceMinMonthlyHours: null,
    latePenaltyMode: 'PER_MINUTE',
    latePenaltyAmount: new Prisma.Decimal(2000),
    latePenaltyMaxPerShift: null,
    earlyLeavePenaltyMode: 'PER_MINUTE',
    earlyLeavePenaltyAmount: new Prisma.Decimal(0),
    earlyLeavePenaltyMaxPerShift: null,
    missingPunchPenalty: new Prisma.Decimal(20000),
    freeMissingPunchesPerMonth: 0,
    updatedById: null,
    createdAt: new Date('2026-12-05T00:00:00.000Z'),
    updatedAt: new Date('2026-12-05T00:00:00.000Z'),
  };
}

function makeStage4Harness() {
  let tick = 1;
  const nextDate = () =>
    new Date(Date.parse('2026-12-05T00:00:00.000Z') + tick++ * 60_000);

  let companyState = {
    id: 'default',
    payrollMode: 'TIMESHEET',
    workUnitMode: 'DAILY' as 'DAILY' | 'HOURLY',
    payrollCutoffDay: 25,
    timesheetStartDay: 26,
    timesheetEndDay: 25,
    latePenaltyPerMinute: new Prisma.Decimal(2000),
    missingPunchPenalty: new Prisma.Decimal(20000),
    overtimeTriggerMinutes: 15,
    overtimeMultiplier: 1,
    updatedAt: new Date('2026-12-05T00:00:00.000Z'),
  };

  let payrollState = {
    id: 'default',
    weekdayOtMultiplier: new Prisma.Decimal(1.5),
    weekendOtMultiplier: new Prisma.Decimal(2.0),
    holidayOtMultiplier: new Prisma.Decimal(3.0),
    defaultHoursPerWorkUnit: new Prisma.Decimal(5.0),
    roundingUnit: 1000,
    roundingMode: 'NEAREST' as 'NEAREST' | 'UP' | 'DOWN',
    socialInsuranceRate: new Prisma.Decimal(10.5),
    probationRate: new Prisma.Decimal(80),
    probationAppliesToAllowances: true,
    fullTimeAllowedOffDays: 2,
    fullTimeAttendanceBonus: new Prisma.Decimal(0),
    fullTimeMinShiftRatioForAttendanceDay: new Prisma.Decimal(0.5),
    partTimeStandardHoursPerDay: new Prisma.Decimal(4),
    partTimeAttendanceBonus: new Prisma.Decimal(0),
    noWeekendOffCondition: true,
    approvedLeaveOnScheduledWeekendLosesBonus: true,
    updatedBy: null as string | null,
    createdAt: new Date('2026-12-05T00:00:00.000Z'),
    updatedAt: new Date('2026-12-05T00:00:00.000Z'),
  };

  const policies: Record<'FULL_TIME' | 'PART_TIME', PolicyRowState> = {
    FULL_TIME: createPolicyRow('FULL_TIME'),
    PART_TIME: createPolicyRow('PART_TIME'),
  };

  const prisma = {
    companySetting: {
      upsert: jest.fn(
        async ({
          update,
        }: {
          update?: Partial<typeof companyState>;
        } = {}) => {
          if (update && Object.keys(update).length > 0) {
            companyState = {
              ...companyState,
              ...update,
              updatedAt: nextDate(),
            };
          }
          return { ...companyState };
        },
      ),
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
    payrollSettings: {
      upsert: jest.fn(async () => ({ ...payrollState })),
      update: jest.fn(
        async ({ data }: { data: Partial<typeof payrollState> }) => {
          payrollState = {
            ...payrollState,
            ...data,
            updatedAt: nextDate(),
          };
          return { ...payrollState };
        },
      ),
    },
    employmentTypePolicy: {
      upsert: jest.fn(
        async ({
          where,
        }: {
          where: { employmentType: 'FULL_TIME' | 'PART_TIME' };
        }) => ({ ...policies[where.employmentType] }),
      ),
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: { employmentType: 'FULL_TIME' | 'PART_TIME' };
        }) => ({ ...policies[where.employmentType] }),
      ),
      update: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { employmentType: 'FULL_TIME' | 'PART_TIME' };
          data: Partial<PolicyRowState>;
        }) => {
          policies[where.employmentType] = {
            ...policies[where.employmentType],
            ...data,
            updatedAt: nextDate(),
          };
          return { ...policies[where.employmentType] };
        },
      ),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where?: { employmentType?: 'FULL_TIME' | 'PART_TIME' };
          data: Partial<PolicyRowState>;
        }) => {
          const targets: Array<'FULL_TIME' | 'PART_TIME'> =
            where?.employmentType
              ? [where.employmentType]
              : ['FULL_TIME', 'PART_TIME'];
          for (const key of targets) {
            policies[key] = {
              ...policies[key],
              ...data,
              updatedAt: nextDate(),
            };
          }
          return { count: targets.length };
        },
      ),
    },
    $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb(prisma),
    ),
  };

  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const payslipSync = {
    markAllDraftsDirty: jest.fn().mockResolvedValue({ count: 10 }),
  };

  const payrollSettingsService = new PayrollSettingsService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    payslipSync as unknown as PayslipSyncService,
  );
  const settingsService = new SettingsService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    {} as unknown as StorageService,
    {} as unknown as CryptoService,
    {} as unknown as GoogleDriveStorageProvider,
    {} as unknown as StorageCleanupService,
    payslipSync as unknown as PayslipSyncService,
  );

  return {
    payrollSettingsService,
    settingsService,
    prisma,
    audit,
    payslipSync,
    getPayrollState: () => payrollState,
    getCompanyState: () => companyState,
    getPolicies: () => policies,
  };
}

function makeBaseSettings(): PayslipEngineSettingsInput {
  return {
    weekdayOtMultiplier: 1.5,
    weekendOtMultiplier: 2.0,
    holidayOtMultiplier: 3.0,
    defaultHoursPerWorkUnit: 5,
    roundingUnit: 1000,
    roundingMode: 'NEAREST',
    socialInsuranceRate: 10.5,
    probationRate: 80,
    probationAppliesToAllowances: true,
    fullTimeAllowedOffDays: 2,
    fullTimeAttendanceBonus: 0,
    fullTimeMinShiftRatioForAttendanceDay: 0.5,
    partTimeStandardHoursPerDay: 4,
    partTimeAttendanceBonus: 0,
    noWeekendOffCondition: true,
    approvedLeaveOnScheduledWeekendLosesBonus: true,
  };
}

function makeWorkDay(
  employeeId: string,
  dateIso: string,
  overrides: Partial<DailyAttendanceDayResult> = {},
): DailyAttendanceDayResult {
  const workDate = new Date(`${dateIso}T00:00:00.000Z`);
  const dayOfWeek = workDate.getUTCDay();
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
  return {
    employeeId,
    workDate,
    date: dateIso,
    dayOfWeek,
    isWeekend,
    isHoliday: false,
    holidayName: null,
    holidayBonusPercent: 0,
    isPaidHoliday: false,
    isScheduledDay: true,
    scheduleSource: 'ROSTER',
    schedule: {
      id: 'sched-1',
      name: 'Ca 5h',
      startTime: '08:00',
      endTime: '13:00',
      secondStartTime: null,
      secondEndTime: null,
    },
    scheduledMinutes: 300,
    regularWorkedMinutes: 300,
    roundedRegularMinutes: 300,
    overtimeMinutes: 0,
    overtimeApprovedMinutes: 0,
    workedMinutes: 300,
    roundedWorkMinutes: 300,
    timesheetWorkUnits: 1,
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
    effectiveLateMinutes: 0,
    effectiveEarlyLeaveMinutes: 0,
    latePenalty: 0,
    earlyLeavePenalty: 0,
    latePenaltyWaived: false,
    missingPunch: false,
    missingPunchPenalty: 0,
    hasApprovedLeave: false,
    leaveRequestId: null,
    leaveTypeName: null,
    attendanceId: `att-${dateIso}`,
    approvedAttendanceId: `att-${dateIso}`,
    attendanceApprovalStatus: 'APPROVED',
    hasPendingAttendance: false,
    pendingAttendanceId: null,
    ...overrides,
  };
}

function utcDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function vnTime(iso: string, hhmm: string): Date {
  return new Date(`${iso}T${hhmm}:00+07:00`);
}

describe('Settings Phase 2 — Stage 4: Social Insurance & Attendance Penalties (FT / PT)', () => {
  describe('GET/PUT /payroll/settings/social-insurance — Partial Update, Validation, Audit & 2-Way Mirror', () => {
    it('supports partial updates per branch, nullable minMonthlyHours, audit logging, and 2-way mirror with /payroll/settings', async () => {
      const { payrollSettingsService, audit, payslipSync, getPayrollState } =
        makeStage4Harness();
      const ctx = { actorId: 'user-hr-1', ip: '127.0.0.1', ua: 'jest' };

      const initial = await payrollSettingsService.getSocialInsurance();
      expect(initial.fullTime.socialInsuranceDefaultEnabled).toBe(true);
      expect(initial.fullTime.socialInsuranceEmployeeRate).toBe(10.5);
      expect(initial.fullTime.socialInsuranceEmployerRate).toBe(21.5);
      expect(initial.fullTime.socialInsuranceBaseMode).toBe(
        'COMPENSATION_SI_SALARY',
      );
      expect(initial.partTime.socialInsuranceDefaultEnabled).toBe(false);
      expect(initial.partTime.socialInsuranceMinMonthlyHours).toBeNull();

      // Partial update: FT employee rate + fixed base + probation exemption; PT min hours + employer rate
      const updated = await payrollSettingsService.updateSocialInsurance(
        {
          fullTime: {
            socialInsuranceEmployeeRate: 9.5,
            socialInsuranceBaseMode: 'FIXED_AMOUNT',
            socialInsuranceFixedBase: 5500000,
            socialInsuranceApplyProbation: false,
          },
          partTime: {
            socialInsuranceDefaultEnabled: true,
            socialInsuranceEmployeeRate: 8,
            socialInsuranceMinMonthlyHours: 80,
          },
        },
        ctx,
      );

      expect(updated.fullTime.socialInsuranceEmployeeRate).toBe(9.5);
      expect(updated.fullTime.socialInsuranceEmployerRate).toBe(21.5); // preserved
      expect(updated.fullTime.socialInsuranceBaseMode).toBe('FIXED_AMOUNT');
      expect(updated.fullTime.socialInsuranceFixedBase).toBe(5500000);
      expect(updated.fullTime.socialInsuranceApplyProbation).toBe(false);
      expect(updated.partTime.socialInsuranceDefaultEnabled).toBe(true);
      expect(updated.partTime.socialInsuranceEmployeeRate).toBe(8);
      expect(updated.partTime.socialInsuranceMinMonthlyHours).toBe(80);

      // 2-way mirror: FT employee rate synced to legacy payroll_settings.socialInsuranceRate
      expect(Number(getPayrollState().socialInsuranceRate)).toBe(9.5);
      const legacyAfterSi = await payrollSettingsService.get();
      expect(legacyAfterSi.socialInsuranceRate).toBe(9.5);

      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          entity: 'SocialInsuranceSettings',
          entityId: 'default',
          ctx,
        }),
      );
      expect(payslipSync.markAllDraftsDirty).toHaveBeenCalledWith(
        'social-insurance-settings:update',
      );

      // Updating ONLY PT rate must NOT overwrite payroll_settings.socialInsuranceRate
      await payrollSettingsService.updateSocialInsurance(
        { partTime: { socialInsuranceEmployeeRate: 5 } },
        ctx,
      );
      expect(Number(getPayrollState().socialInsuranceRate)).toBe(9.5);

      // Reset PT minMonthlyHours back to null
      const cleared = await payrollSettingsService.updateSocialInsurance(
        { partTime: { socialInsuranceMinMonthlyHours: null } },
        ctx,
      );
      expect(cleared.partTime.socialInsuranceMinMonthlyHours).toBeNull();

      // Legacy PUT /payroll/settings syncs back to social-insurance
      await payrollSettingsService.update({ socialInsuranceRate: 11.25 }, ctx);
      const afterLegacy = await payrollSettingsService.getSocialInsurance();
      expect(afterLegacy.fullTime.socialInsuranceEmployeeRate).toBe(11.25);

      // No-op update should NOT write audit or trigger payslip sync
      audit.record.mockClear();
      payslipSync.markAllDraftsDirty.mockClear();
      await payrollSettingsService.updateSocialInsurance(
        { fullTime: { socialInsuranceEmployeeRate: 11.25 } },
        ctx,
      );
      expect(audit.record).not.toHaveBeenCalled();
      expect(payslipSync.markAllDraftsDirty).not.toHaveBeenCalled();
    });

    it('rejects out-of-range social insurance inputs via both DTO and runtime validation', async () => {
      const { payrollSettingsService } = makeStage4Harness();
      const ctx = { actorId: 'user-admin' };

      const invalidDto = plainToInstance(UpdateSocialInsuranceSettingsDto, {
        fullTime: {
          socialInsuranceEmployeeRate: 101,
          socialInsuranceEmployerRate: -1,
          socialInsuranceBaseMode: 'INVALID_MODE',
          socialInsuranceFixedBase: -5000,
        },
        partTime: {
          socialInsuranceMinMonthlyHours: 0,
        },
      });
      const dtoErrors = await validate(invalidDto);
      expect(dtoErrors.length).toBeGreaterThan(0);

      await expect(
        payrollSettingsService.updateSocialInsurance(
          { fullTime: { socialInsuranceEmployeeRate: -0.5 } },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        payrollSettingsService.updateSocialInsurance(
          { fullTime: { socialInsuranceEmployerRate: 100.5 } },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        payrollSettingsService.updateSocialInsurance(
          { fullTime: { socialInsuranceFixedBase: -1 } },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        payrollSettingsService.updateSocialInsurance(
          { partTime: { socialInsuranceMinMonthlyHours: 0 } },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        payrollSettingsService.updateSocialInsurance(
          { partTime: { socialInsuranceMinMonthlyHours: 745 } },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('CompensationService default socialInsuranceApplies & PayslipCalculationEngine BHXH rules', () => {
    it('defaults socialInsuranceApplies from branch policy when omitted on compensation create, without affecting explicit values', async () => {
      const createdRows: Array<Record<string, unknown>> = [];
      const employees = [
        {
          id: 'emp-ft-1',
          employeeNo: 'FT01',
          fullName: 'FT Employee',
          employmentType: 'FULL_TIME',
        },
        {
          id: 'emp-pt-1',
          employeeNo: 'PT01',
          fullName: 'PT Employee',
          employmentType: 'PART_TIME',
        },
      ];
      const prisma = {
        employee: {
          findFirst: jest.fn(
            async ({ where }: { where: { id: string } }) =>
              employees.find((e) => e.id === where.id) ?? null,
          ),
        },
        payrollSettings: {
          findUnique: jest.fn(async () => ({
            defaultHoursPerWorkUnit: new Prisma.Decimal(5),
          })),
        },
        employmentTypePolicy: {
          findUnique: jest.fn(
            async ({
              where,
            }: {
              where: { employmentType: 'FULL_TIME' | 'PART_TIME' };
            }) => ({
              socialInsuranceDefaultEnabled: where.employmentType === 'FULL_TIME',
            }),
          ),
        },
        employeeCompensation: {
          findUnique: jest.fn(async () => null),
          create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
            const row = {
              id: `comp-${createdRows.length + 1}`,
              ...data,
              createdAt: new Date('2026-12-05T00:00:00.000Z'),
            };
            createdRows.push(row);
            return row;
          }),
        },
      };
      const audit = { record: jest.fn().mockResolvedValue(undefined) };
      const compService = new CompensationService(
        prisma as unknown as PrismaService,
        audit as unknown as AuditService,
      );

      const ftDefault = await compService.create(
        {
          employeeId: 'emp-ft-1',
          effectiveFrom: '2026-12-01',
          hourlyRate: 40000,
        },
        { actorId: 'user-hr' },
      );
      expect(ftDefault.socialInsuranceApplies).toBe(true);

      const ptDefault = await compService.create(
        {
          employeeId: 'emp-pt-1',
          effectiveFrom: '2026-12-01',
          hourlyRate: 30000,
        },
        { actorId: 'user-hr' },
      );
      expect(ptDefault.socialInsuranceApplies).toBe(false);

      const ftExplicitOff = await compService.create(
        {
          employeeId: 'emp-ft-1',
          effectiveFrom: '2026-12-15',
          hourlyRate: 45000,
          socialInsuranceApplies: false,
        },
        { actorId: 'user-hr' },
      );
      expect(ftExplicitOff.socialInsuranceApplies).toBe(false);
    });

    it('calculates SI across all 3 base modes, probation exemption, PT min-hours exemption, and keeps employer share out of netPay', () => {
      const engine = new PayslipCalculationEngine(
        {} as unknown as PrismaService,
        {} as unknown as DailyAttendanceCalculator,
        {} as unknown as PayrollSettingsService,
        {} as unknown as RewardPenaltyService,
      );
      const settings = makeBaseSettings();
      const baseEmployee: PayslipEngineEmployeeInput = {
        id: 'emp-1',
        employeeNo: 'NV01',
        fullName: 'Nguyen Van A',
        employmentType: 'FULL_TIME',
        workStatus: 'PERMANENT',
        joinDate: '2026-01-01',
        probationDays: 20,
        officialDate: '2026-01-21',
        primaryBranchId: 'br-1',
        primaryBranchName: 'CN1',
      };
      // 31 days * 5h * 40,000 = 6,200,000 baseSalary
      const comp: PayslipEngineCompensationInput = {
        id: 'comp-1',
        effectiveFrom: '2026-01-01',
        hourlyRate: 40000,
        hoursPerWorkUnit: 5,
        seniorityAllowance: 0,
        responsibilityAllowance: 0,
        salesBonusRate: 0,
        spaBonusRate: 0,
        socialInsuranceApplies: true,
        socialInsuranceSalary: 5000000,
      };
      const days = [
        makeWorkDay('emp-1', '2026-12-01'),
        makeWorkDay('emp-1', '2026-12-02'),
      ]; // 10 regular hours

      // 1) COMPENSATION_SI_SALARY (5,000,000 * 10.5% = 525,000; employer 21.5% = 1,075,000)
      const polComp: ResolvedEmploymentTypePolicy = {
        ...defaultEmploymentTypePolicy('FULL_TIME', null, settings),
        socialInsuranceBaseMode: 'COMPENSATION_SI_SALARY',
        socialInsuranceEmployeeRate: 10.5,
        socialInsuranceEmployerRate: 21.5,
      };
      const rComp = engine.calculate({
        payrollMonth: '2026-12',
        employee: baseEmployee,
        settings,
        compensations: [comp],
        dailyAttendances: days,
        policy: polComp,
      });
      expect(rComp.socialInsuranceSalary).toBe(5000000);
      expect(rComp.socialInsuranceDeduction).toBe(525000);
      expect(rComp.socialInsuranceEmployerAmount).toBe(1075000);
      expect(rComp.totalDeductions).toBe(525000); // employer share NOT included
      expect(rComp.netPay).toBe(rComp.grossPay - 525000);

      // 2) BASE_SALARY (6,200,000 * 10% = 620,000; employer 20% = 1,240,000)
      const polBase: ResolvedEmploymentTypePolicy = {
        ...polComp,
        socialInsuranceBaseMode: 'BASE_SALARY',
        socialInsuranceEmployeeRate: 10,
        socialInsuranceEmployerRate: 20,
      };
      const rBase = engine.calculate({
        payrollMonth: '2026-12',
        employee: baseEmployee,
        settings,
        compensations: [comp],
        dailyAttendances: days,
        policy: polBase,
      });
      expect(rBase.baseSalary).toBe(6200000);
      expect(rBase.socialInsuranceSalary).toBe(6200000);
      expect(rBase.socialInsuranceDeduction).toBe(620000);
      expect(rBase.socialInsuranceEmployerAmount).toBe(1240000);
      expect(rBase.totalDeductions).toBe(620000);

      // 3) FIXED_AMOUNT (4,500,000 * 10% = 450,000; employer 21.5% = 967,500)
      const polFixed: ResolvedEmploymentTypePolicy = {
        ...polComp,
        socialInsuranceBaseMode: 'FIXED_AMOUNT',
        socialInsuranceFixedBase: 4500000,
        socialInsuranceEmployeeRate: 10,
        socialInsuranceEmployerRate: 21.5,
      };
      const rFixed = engine.calculate({
        payrollMonth: '2026-12',
        employee: baseEmployee,
        settings,
        compensations: [comp],
        dailyAttendances: days,
        policy: polFixed,
      });
      expect(rFixed.socialInsuranceSalary).toBe(4500000);
      expect(rFixed.socialInsuranceDeduction).toBe(450000);
      expect(rFixed.socialInsuranceEmployerAmount).toBe(967500);
      expect(rFixed.policySnapshot?.policy.socialInsuranceBaseMode).toBe(
        'FIXED_AMOUNT',
      );
      expect(rFixed.policySnapshot?.policy.socialInsuranceFixedBase).toBe(
        4500000,
      );

      // 4) socialInsuranceApplies = false -> 0 / 0
      const rDisabled = engine.calculate({
        payrollMonth: '2026-12',
        employee: baseEmployee,
        settings,
        compensations: [{ ...comp, socialInsuranceApplies: false }],
        dailyAttendances: days,
        policy: polFixed,
      });
      expect(rDisabled.socialInsuranceDeduction).toBe(0);
      expect(rDisabled.socialInsuranceEmployerAmount).toBe(0);

      // 5) Full-month probation exemption when socialInsuranceApplyProbation = false
      const probationEmp: PayslipEngineEmployeeInput = {
        ...baseEmployee,
        workStatus: 'PROBATION',
        joinDate: '2026-12-01',
        probationDays: 60,
        officialDate: '2027-01-30',
      };
      const polExemptProb: ResolvedEmploymentTypePolicy = {
        ...polComp,
        socialInsuranceApplyProbation: false,
      };
      const rProbExempt = engine.calculate({
        payrollMonth: '2026-12',
        employee: probationEmp,
        settings,
        compensations: [comp],
        dailyAttendances: days,
        policy: polExemptProb,
      });
      expect(rProbExempt.socialInsuranceDeduction).toBe(0);
      expect(rProbExempt.socialInsuranceEmployerAmount).toBe(0);

      // Mid-month transition to official -> NOT exempt
      const midProbEmp: PayslipEngineEmployeeInput = {
        ...probationEmp,
        officialDate: '2026-12-15',
      };
      const rMidProb = engine.calculate({
        payrollMonth: '2026-12',
        employee: midProbEmp,
        settings,
        compensations: [comp],
        dailyAttendances: days,
        policy: polExemptProb,
      });
      expect(rMidProb.socialInsuranceDeduction).toBe(525000);
      expect(rMidProb.socialInsuranceEmployerAmount).toBe(1075000);

      // 6) PART_TIME minMonthlyHours exemption (< 80h exempt, >= 80h pays)
      const ptEmp: PayslipEngineEmployeeInput = {
        ...baseEmployee,
        employmentType: 'PART_TIME',
      };
      const polPtMinHours: ResolvedEmploymentTypePolicy = {
        ...defaultEmploymentTypePolicy('PART_TIME', null, settings),
        socialInsuranceEmployeeRate: 10.5,
        socialInsuranceEmployerRate: 21.5,
        socialInsuranceMinMonthlyHours: 80,
      };
      // 15 days * 5h = 75h < 80h -> exempt
      const days75h = Array.from({ length: 15 }, (_, idx) =>
        makeWorkDay(
          'emp-1',
          `2026-12-${String(idx + 1).padStart(2, '0')}`,
        ),
      );
      const rPtUnder = engine.calculate({
        payrollMonth: '2026-12',
        employee: ptEmp,
        settings,
        compensations: [comp],
        dailyAttendances: days75h,
        policy: polPtMinHours,
      });
      expect(rPtUnder.regularHours).toBe(75);
      expect(rPtUnder.socialInsuranceDeduction).toBe(0);
      expect(rPtUnder.socialInsuranceEmployerAmount).toBe(0);

      // 16 days * 5h = 80h >= 80h -> pays
      const days80h = [
        ...days75h,
        makeWorkDay('emp-1', '2026-12-16'),
      ];
      const rPtMeets = engine.calculate({
        payrollMonth: '2026-12',
        employee: ptEmp,
        settings,
        compensations: [comp],
        dailyAttendances: days80h,
        policy: polPtMinHours,
      });
      expect(rPtMeets.regularHours).toBe(80);
      expect(rPtMeets.socialInsuranceDeduction).toBe(525000);
      expect(rPtMeets.socialInsuranceEmployerAmount).toBe(1075000);
    });
  });

  describe('GET/PUT /payroll/settings/attendance-penalties — Partial Update, Caps, Audit & 2-Way Mirror with /settings/payroll', () => {
    it('supports partial updates per branch, nullable caps, audit logging, and 2-way sync with /settings/payroll', async () => {
      const {
        payrollSettingsService,
        settingsService,
        audit,
        payslipSync,
        getCompanyState,
      } = makeStage4Harness();
      const ctx = { actorId: 'user-hr-1', ip: '127.0.0.1', ua: 'jest' };

      const initial = await payrollSettingsService.getAttendancePenalties();
      expect(initial.fullTime.latePenaltyMode).toBe('PER_MINUTE');
      expect(initial.fullTime.latePenaltyAmount).toBe(2000);
      expect(initial.fullTime.latePenaltyMaxPerShift).toBeNull();
      expect(initial.fullTime.earlyLeavePenaltyAmount).toBe(0);
      expect(initial.fullTime.missingPunchPenalty).toBe(20000);
      expect(initial.fullTime.freeMissingPunchesPerMonth).toBe(0);

      const updated = await payrollSettingsService.updateAttendancePenalties(
        {
          fullTime: {
            latePenaltyMode: 'PER_MINUTE',
            latePenaltyAmount: 3000,
            latePenaltyMaxPerShift: 50000,
            earlyLeavePenaltyMode: 'FIXED_PER_OCCURRENCE',
            earlyLeavePenaltyAmount: 25000,
            earlyLeavePenaltyMaxPerShift: 40000,
            missingPunchPenalty: 35000,
            freeMissingPunchesPerMonth: 2,
          },
          partTime: {
            latePenaltyMode: 'FIXED_PER_OCCURRENCE',
            latePenaltyAmount: 15000,
            missingPunchPenalty: 10000,
            freeMissingPunchesPerMonth: 1,
          },
        },
        ctx,
      );

      expect(updated.fullTime.latePenaltyAmount).toBe(3000);
      expect(updated.fullTime.latePenaltyMaxPerShift).toBe(50000);
      expect(updated.fullTime.earlyLeavePenaltyMode).toBe(
        'FIXED_PER_OCCURRENCE',
      );
      expect(updated.fullTime.earlyLeavePenaltyAmount).toBe(25000);
      expect(updated.fullTime.earlyLeavePenaltyMaxPerShift).toBe(40000);
      expect(updated.fullTime.missingPunchPenalty).toBe(35000);
      expect(updated.fullTime.freeMissingPunchesPerMonth).toBe(2);
      expect(updated.partTime.latePenaltyMode).toBe('FIXED_PER_OCCURRENCE');
      expect(updated.partTime.latePenaltyAmount).toBe(15000);
      expect(updated.partTime.freeMissingPunchesPerMonth).toBe(1);

      // 2-way mirror to company_settings & GET /settings/payroll
      expect(Number(getCompanyState().latePenaltyPerMinute)).toBe(3000);
      expect(Number(getCompanyState().missingPunchPenalty)).toBe(35000);
      const legacySettingsPayroll = await settingsService.getPayroll();
      expect(legacySettingsPayroll.latePenaltyPerMinute).toBe(3000);
      expect(legacySettingsPayroll.missingPunchPenalty).toBe(35000);

      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          entity: 'AttendancePenaltySettings',
          entityId: 'default',
          ctx,
        }),
      );
      expect(payslipSync.markAllDraftsDirty).toHaveBeenCalledWith(
        'attendance-penalty-settings:update',
      );

      // Reset shift caps back to null
      const uncapped = await payrollSettingsService.updateAttendancePenalties(
        {
          fullTime: {
            latePenaltyMaxPerShift: null,
            earlyLeavePenaltyMaxPerShift: null,
          },
        },
        ctx,
      );
      expect(uncapped.fullTime.latePenaltyMaxPerShift).toBeNull();
      expect(uncapped.fullTime.earlyLeavePenaltyMaxPerShift).toBeNull();

      // Legacy PUT /settings/payroll syncs back to attendance-penalties
      await settingsService.updatePayroll(
        { latePenaltyPerMinute: 2500, missingPunchPenalty: 22000 },
        ctx,
      );
      const afterLegacy = await payrollSettingsService.getAttendancePenalties();
      expect(afterLegacy.fullTime.latePenaltyAmount).toBe(2500);
      expect(afterLegacy.fullTime.latePenaltyMode).toBe('PER_MINUTE');
      expect(afterLegacy.fullTime.missingPunchPenalty).toBe(22000);

      // No-op update does NOT trigger audit or payslip sync
      audit.record.mockClear();
      payslipSync.markAllDraftsDirty.mockClear();
      await payrollSettingsService.updateAttendancePenalties(
        { fullTime: { latePenaltyAmount: 2500 } },
        ctx,
      );
      expect(audit.record).not.toHaveBeenCalled();
      expect(payslipSync.markAllDraftsDirty).not.toHaveBeenCalled();
    });

    it('rejects invalid penalty bounds via DTO and service validation', async () => {
      const { payrollSettingsService } = makeStage4Harness();
      const ctx = { actorId: 'user-admin' };

      const invalidDto = plainToInstance(UpdateAttendancePenaltiesDto, {
        fullTime: {
          latePenaltyMode: 'INVALID',
          latePenaltyAmount: -100,
          latePenaltyMaxPerShift: -50,
          earlyLeavePenaltyAmount: -10,
          missingPunchPenalty: -1,
          freeMissingPunchesPerMonth: 32,
        },
      });
      const dtoErrors = await validate(invalidDto);
      expect(dtoErrors.length).toBeGreaterThan(0);

      await expect(
        payrollSettingsService.updateAttendancePenalties(
          { fullTime: { freeMissingPunchesPerMonth: -1 } },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        payrollSettingsService.updateAttendancePenalties(
          { fullTime: { freeMissingPunchesPerMonth: 32 } },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        payrollSettingsService.updateAttendancePenalties(
          { fullTime: { freeMissingPunchesPerMonth: 1.5 } },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        payrollSettingsService.updateAttendancePenalties(
          { partTime: { earlyLeavePenaltyMaxPerShift: -100 } },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('DailyAttendanceCalculator & PayslipCalculationEngine — Penalties, Shift Caps, Early-Leave Waiver & Free Missing Punches', () => {
    it('applies PER_MINUTE vs FIXED_PER_OCCURRENCE, shift caps, early-leave approval waiver, and chronological freeMissingPunchesPerMonth', async () => {
      const shift = {
        id: 'sched-1',
        name: 'Ca sáng',
        startTime: '08:00',
        endTime: '13:00',
        secondStartTime: null,
        secondEndTime: null,
      };
      const ftPolicy: PolicyRowState = {
        ...createPolicyRow('FULL_TIME'),
        latePenaltyMode: 'PER_MINUTE',
        latePenaltyAmount: new Prisma.Decimal(3000),
        latePenaltyMaxPerShift: new Prisma.Decimal(50000), // cap at 50k
        earlyLeavePenaltyMode: 'FIXED_PER_OCCURRENCE',
        earlyLeavePenaltyAmount: new Prisma.Decimal(40000),
        earlyLeavePenaltyMaxPerShift: new Prisma.Decimal(30000), // cap at 30k
        missingPunchPenalty: new Prisma.Decimal(25000),
        freeMissingPunchesPerMonth: 1,
      };
      const ptPolicy: PolicyRowState = {
        ...createPolicyRow('PART_TIME'),
        latePenaltyMode: 'FIXED_PER_OCCURRENCE',
        latePenaltyAmount: new Prisma.Decimal(15000),
        earlyLeavePenaltyMode: 'PER_MINUTE',
        earlyLeavePenaltyAmount: new Prisma.Decimal(1000),
        earlyLeavePenaltyMaxPerShift: new Prisma.Decimal(12000),
        missingPunchPenalty: new Prisma.Decimal(20000),
        freeMissingPunchesPerMonth: 1,
      };

      const prisma = {
        companySetting: {
          findUnique: jest.fn(async () => ({
            timezone: 'Asia/Ho_Chi_Minh',
            workUnitMode: 'DAILY',
            latePenaltyPerMinute: new Prisma.Decimal(2000),
            missingPunchPenalty: new Prisma.Decimal(20000),
            weekendDays: [0, 6],
            overtimeTriggerMinutes: 15,
          })),
        },
        employmentTypePolicy: {
          findMany: jest.fn(async () => [ftPolicy, ptPolicy]),
        },
        employee: {
          findMany: jest.fn(async () => [
            { id: 'emp-ft', employmentType: 'FULL_TIME' },
            { id: 'emp-pt', employmentType: 'PART_TIME' },
          ]),
        },
        attendance: {
          findMany: jest.fn(async () => [
            // FT Day 02: 30m late (30*3k=90k -> capped 50k), 15m early (fixed 40k -> capped 30k)
            {
              id: 'att-ft-02',
              employeeId: 'emp-ft',
              workDate: utcDate('2026-12-02'),
              approvalStatus: 'APPROVED',
              approvalUpdate: null,
              latePenaltyWaived: false,
              sessions: [
                {
                  checkInAt: vnTime('2026-12-02', '08:30'),
                  checkOutAt: vnTime('2026-12-02', '12:45'),
                  sequence: 1,
                },
              ],
            },
            // FT Day 03: 20m early WITH APPROVED EARLY_LEAVE correction -> earlyLeavePenalty = 0!
            {
              id: 'att-ft-03',
              employeeId: 'emp-ft',
              workDate: utcDate('2026-12-03'),
              approvalStatus: 'APPROVED',
              approvalUpdate: {
                items: [{ type: 'EARLY_LEAVE', decision: 'APPROVED' }],
              },
              latePenaltyWaived: false,
              sessions: [
                {
                  checkInAt: vnTime('2026-12-03', '08:00'),
                  checkOutAt: vnTime('2026-12-03', '12:40'),
                  sequence: 1,
                },
              ],
            },
            // FT Day 04: 1st missing punch in month -> FREE (0 VND)
            {
              id: 'att-ft-04',
              employeeId: 'emp-ft',
              workDate: utcDate('2026-12-04'),
              approvalStatus: 'APPROVED',
              approvalUpdate: null,
              latePenaltyWaived: false,
              sessions: [
                {
                  checkInAt: vnTime('2026-12-04', '08:00'),
                  checkOutAt: null,
                  sequence: 1,
                },
              ],
            },
            // FT Day 16: 2nd missing punch in month -> CHARGED 25,000 VND
            {
              id: 'att-ft-16',
              employeeId: 'emp-ft',
              workDate: utcDate('2026-12-16'),
              approvalStatus: 'APPROVED',
              approvalUpdate: null,
              latePenaltyWaived: false,
              sessions: [
                {
                  checkInAt: vnTime('2026-12-16', '08:00'),
                  checkOutAt: null,
                  sequence: 1,
                },
              ],
            },
            // PT Day 02: 5m late (fixed 15k), 20m early (20*1k=20k -> capped 12k)
            {
              id: 'att-pt-02',
              employeeId: 'emp-pt',
              workDate: utcDate('2026-12-02'),
              approvalStatus: 'APPROVED',
              approvalUpdate: null,
              latePenaltyWaived: false,
              sessions: [
                {
                  checkInAt: vnTime('2026-12-02', '08:05'),
                  checkOutAt: vnTime('2026-12-02', '12:40'),
                  sequence: 1,
                },
              ],
            },
          ]),
        },
        workRosterMonth: { findMany: jest.fn(async () => []) },
        employeeDailySchedule: {
          findMany: jest.fn(async () => [
            ...['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-16'].map(
              (d) => ({
                employeeId: 'emp-ft',
                workDate: utcDate(d),
                scheduleName: shift.name,
                workSchedule: shift,
                segments: [{ startTime: '08:00', endTime: '13:00' }],
              }),
            ),
            {
              employeeId: 'emp-pt',
              workDate: utcDate('2026-12-02'),
              scheduleName: shift.name,
              workSchedule: shift,
              segments: [{ startTime: '08:00', endTime: '13:00' }],
            },
          ]),
        },
        employeeScheduleOverride: { findMany: jest.fn(async () => []) },
        employeeWorkScheduleAssignment: { findMany: jest.fn(async () => []) },
        leaveRequest: { findMany: jest.fn(async () => []) },
        companyHoliday: { findMany: jest.fn(async () => []) },
        workSchedule: { findMany: jest.fn(async () => []) },
      };

      const calc = new DailyAttendanceCalculator(
        prisma as unknown as PrismaService,
      );
      const map = await calc.calculateRange({
        employeeIds: ['emp-ft', 'emp-pt'],
        startDate: '2026-12-01',
        endDate: '2026-12-16',
      });

      const ftDays = map.get('emp-ft')!;
      const ft02 = ftDays.find((d) => d.date === '2026-12-02')!;
      const ft03 = ftDays.find((d) => d.date === '2026-12-03')!;
      const ft04 = ftDays.find((d) => d.date === '2026-12-04')!;
      const ft16 = ftDays.find((d) => d.date === '2026-12-16')!;

      expect(ft02.lateMinutes).toBe(30);
      expect(ft02.latePenalty).toBe(50000); // capped from 90,000
      expect(ft02.earlyLeaveMinutes).toBe(15);
      expect(ft02.earlyLeavePenalty).toBe(30000); // fixed 40,000 capped to 30,000

      expect(ft03.earlyLeaveMinutes).toBe(20);
      expect(ft03.effectiveEarlyLeaveMinutes).toBe(0);
      expect(ft03.earlyLeavePenalty).toBe(0); // waived by APPROVED EARLY_LEAVE

      expect(ft04.missingPunch).toBe(true);
      expect(ft04.missingPunchPenalty).toBe(0); // 1st missing punch waived by freeMissingPunchesPerMonth=1
      expect(ft16.missingPunch).toBe(true);
      expect(ft16.missingPunchPenalty).toBe(25000); // 2nd missing punch charged

      // Also verify mid-month range still fetches day 01 prefix so day 16 sees day 04 used the free quota!
      const midMap = await calc.calculateRange({
        employeeIds: ['emp-ft'],
        startDate: '2026-12-15',
        endDate: '2026-12-16',
      });
      const midFt16 = midMap.get('emp-ft')!.find((d) => d.date === '2026-12-16')!;
      expect(midFt16.missingPunchPenalty).toBe(25000);

      const ptDays = map.get('emp-pt')!;
      const pt02 = ptDays.find((d) => d.date === '2026-12-02')!;
      expect(pt02.latePenalty).toBe(15000); // FIXED_PER_OCCURRENCE
      expect(pt02.earlyLeavePenalty).toBe(12000); // 20*1000=20,000 capped to 12,000

      // Feed FT days into PayslipCalculationEngine -> verify earlyLeavePenalty in totalDeductions & deductionBreakdown
      const engine = new PayslipCalculationEngine(
        {} as unknown as PrismaService,
        calc,
        {} as unknown as PayrollSettingsService,
        {} as unknown as RewardPenaltyService,
      );
      const settings = makeBaseSettings();
      const ftPayslip = engine.calculate({
        payrollMonth: '2026-12',
        employee: {
          id: 'emp-ft',
          employeeNo: 'FT01',
          fullName: 'FT Test',
          employmentType: 'FULL_TIME',
          workStatus: 'PERMANENT',
          joinDate: '2026-01-01',
          probationDays: 20,
          officialDate: '2026-01-21',
          primaryBranchId: 'br-1',
          primaryBranchName: 'CN1',
        },
        settings,
        compensations: [
          {
            id: 'c1',
            effectiveFrom: '2026-01-01',
            hourlyRate: 40000,
            hoursPerWorkUnit: 5,
            seniorityAllowance: 0,
            responsibilityAllowance: 0,
            salesBonusRate: 0,
            spaBonusRate: 0,
            socialInsuranceApplies: false,
            socialInsuranceSalary: 0,
          },
        ],
        dailyAttendances: ftDays,
      });

      expect(ftPayslip.latePenalty).toBe(50000);
      expect(ftPayslip.earlyLeaveMinutes).toBe(15); // day 03 was waived -> 0
      expect(ftPayslip.earlyLeavePenalty).toBe(30000);
      expect(ftPayslip.missingPunchCount).toBe(2);
      expect(ftPayslip.missingPunchPenalty).toBe(25000);
      expect(ftPayslip.totalDeductions).toBe(50000 + 30000 + 25000);
      expect(ftPayslip.netPay).toBe(ftPayslip.grossPay - 105000);
      expect(
        ftPayslip.deductionBreakdown?.find(
          (row) => row.code === 'EARLY_LEAVE_PENALTY',
        ),
      ).toEqual({
        code: 'EARLY_LEAVE_PENALTY',
        label: 'Phạt về sớm',
        amount: 30000,
      });

      // When earlyLeavePenalty === 0, EARLY_LEAVE_PENALTY line is omitted from deductionBreakdown
      const cleanPayslip = engine.calculate({
        payrollMonth: '2026-12',
        employee: {
          id: 'emp-ft',
          employeeNo: 'FT01',
          fullName: 'FT Test',
          employmentType: 'FULL_TIME',
          workStatus: 'PERMANENT',
          joinDate: '2026-01-01',
          probationDays: 20,
          officialDate: '2026-01-21',
          primaryBranchId: 'br-1',
          primaryBranchName: 'CN1',
        },
        settings,
        compensations: [
          {
            id: 'c1',
            effectiveFrom: '2026-01-01',
            hourlyRate: 40000,
            hoursPerWorkUnit: 5,
            seniorityAllowance: 0,
            responsibilityAllowance: 0,
            salesBonusRate: 0,
            spaBonusRate: 0,
            socialInsuranceApplies: false,
            socialInsuranceSalary: 0,
          },
        ],
        dailyAttendances: [makeWorkDay('emp-ft', '2026-12-01')],
      });
      expect(cleanPayslip.earlyLeavePenalty).toBe(0);
      expect(
        cleanPayslip.deductionBreakdown?.some(
          (row) => row.code === 'EARLY_LEAVE_PENALTY',
        ),
      ).toBe(false);
    });
  });

  describe('RBAC scope === ALL & Audit Log entityType filtering', () => {
    it('enforces scope === ALL for social-insurance and attendance-penalties (including alias controller)', async () => {
      const { payrollSettingsService } = makeStage4Harness();
      const payrollController = new PayrollSettingsController(
        payrollSettingsService,
      );
      const aliasController = new SettingsAttendancePenaltiesController(
        payrollSettingsService,
      );
      const guard = new PermissionsGuard(new Reflector());

      const admin: RequestUser = {
        id: 'u-admin',
        email: 'admin@test.local',
        isSuperAdmin: true,
        roles: ['admin'],
        permissions: [],
        permissionScopes: {},
      };
      const hr: RequestUser = {
        id: 'u-hr',
        email: 'hr@test.local',
        isSuperAdmin: false,
        roles: ['hr'],
        permissions: ['payroll:read', 'payroll:update'],
        permissionScopes: { 'payroll:read': 'ALL', 'payroll:update': 'ALL' },
      };
      const policyAdmin: RequestUser = {
        id: 'u-policy',
        email: 'policy@test.local',
        isSuperAdmin: false,
        roles: ['ops'],
        permissions: ['attendance-policy:read', 'attendance-policy:update'],
        permissionScopes: {
          'attendance-policy:read': 'ALL',
          'attendance-policy:update': 'ALL',
        },
      };
      const manager: RequestUser = {
        id: 'u-mgr',
        email: 'mgr@test.local',
        isSuperAdmin: false,
        roles: ['manager'],
        permissions: ['payroll:read', 'attendance-policy:read'],
        permissionScopes: {
          'payroll:read': 'ALL',
          'attendance-policy:read': 'ALL',
        },
      };
      const branchScoped: RequestUser = {
        id: 'u-branch',
        email: 'branch@test.local',
        isSuperAdmin: false,
        roles: ['branch-mgr'],
        permissions: [
          'payroll:read',
          'payroll:update',
          'attendance-policy:read',
          'attendance-policy:update',
        ],
        permissionScopes: {
          'payroll:read': 'BRANCH',
          'payroll:update': 'BRANCH',
          'attendance-policy:read': 'BRANCH',
          'attendance-policy:update': 'BRANCH',
        },
      };
      const employee: RequestUser = {
        id: 'u-emp',
        email: 'emp@test.local',
        isSuperAdmin: false,
        roles: ['employee'],
        permissions: ['payslip:read'],
        permissionScopes: { 'payslip:read': 'SELF' },
      };

      // Social insurance: payroll:read/update ALL only
      for (const user of [admin, hr, manager]) {
        expect(
          guard.canActivate(
            makeExecutionContext(
              PayrollSettingsController,
              PayrollSettingsController.prototype.getSocialInsurance,
              user,
            ),
          ),
        ).toBe(true);
        await expect(
          payrollController.getSocialInsurance(user),
        ).resolves.toHaveProperty('fullTime');
      }
      for (const user of [admin, hr]) {
        await expect(
          payrollController.updateSocialInsurance(
            { fullTime: { socialInsuranceEmployeeRate: 10.5 } },
            user,
          ),
        ).resolves.toHaveProperty('fullTime');
      }
      expect(() =>
        payrollController.updateSocialInsurance({}, manager),
      ).toThrow(ForbiddenException);
      expect(() => payrollController.getSocialInsurance(branchScoped)).toThrow(
        ForbiddenException,
      );
      expect(() =>
        payrollController.updateSocialInsurance({}, branchScoped),
      ).toThrow(ForbiddenException);
      expect(() => payrollController.getSocialInsurance(employee)).toThrow(
        ForbiddenException,
      );
      // Policy-only user without payroll:* cannot access social-insurance
      expect(() => payrollController.getSocialInsurance(policyAdmin)).toThrow(
        ForbiddenException,
      );

      // Attendance penalties (primary + alias): payroll:* ALL OR attendance-policy:* ALL
      for (const user of [admin, hr, policyAdmin, manager]) {
        await expect(
          payrollController.getAttendancePenalties(user),
        ).resolves.toHaveProperty('fullTime');
        await expect(
          aliasController.getAttendancePenalties(user),
        ).resolves.toHaveProperty('partTime');
      }
      for (const user of [admin, hr, policyAdmin]) {
        await expect(
          payrollController.updateAttendancePenalties({}, user),
        ).resolves.toHaveProperty('fullTime');
        await expect(
          aliasController.updateAttendancePenalties({}, user),
        ).resolves.toHaveProperty('partTime');
      }
      for (const blockedWrite of [manager, branchScoped, employee]) {
        expect(() =>
          payrollController.updateAttendancePenalties({}, blockedWrite),
        ).toThrow(ForbiddenException);
        expect(() =>
          aliasController.updateAttendancePenalties({}, blockedWrite),
        ).toThrow(ForbiddenException);
      }
      for (const blockedRead of [branchScoped, employee]) {
        expect(() =>
          payrollController.getAttendancePenalties(blockedRead),
        ).toThrow(ForbiddenException);
        expect(() =>
          aliasController.getAttendancePenalties(blockedRead),
        ).toThrow(ForbiddenException);
      }
    });

    it('forwards entityType=SocialInsuranceSettings and AttendancePenaltySettings in GET /audit-logs', () => {
      const dashboardService = { auditLogs: jest.fn().mockResolvedValue([]) };
      const dashboardController = new DashboardController(
        dashboardService as unknown as DashboardService,
        {} as never,
        {} as never,
        {} as never,
      );
      const admin: RequestUser = {
        id: 'u-admin',
        email: 'admin@test.local',
        isSuperAdmin: true,
        roles: ['admin'],
        permissions: ['audit:read'],
        permissionScopes: { 'audit:read': 'ALL' },
      };

      dashboardController.auditLogs(
        admin,
        undefined,
        'SocialInsuranceSettings',
        undefined,
        undefined,
        '20',
        '0',
      );
      expect(dashboardService.auditLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({ entity: 'SocialInsuranceSettings', limit: 20 }),
      );

      dashboardController.auditLogs(
        admin,
        undefined,
        'AttendancePenaltySettings',
        undefined,
        undefined,
        '20',
        '0',
      );
      expect(dashboardService.auditLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({
          entity: 'AttendancePenaltySettings',
          limit: 20,
        }),
      );
    });
  });
});
