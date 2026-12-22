import { vi } from 'vitest';
import { BadRequestException, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@nexus/database';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RequestUser } from '../../../common/decorators/current-user.decorator';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { AuditService } from '../../../core/audit/audit.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { DashboardController } from '../../dashboard/dashboard.controller';
import { DashboardService } from '../../dashboard/dashboard.service';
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
import { UpdatePayrollPoliciesDto } from './dto/payroll-settings.dto';
import { PayrollSettingsController } from './payroll-settings.controller';
import { PayrollSettingsService } from './payroll-settings.service';

function makeExecutionContext(
  handler: (...args: unknown[]) => unknown,
  user?: RequestUser,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => PayrollSettingsController,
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

function createPolicyRow(employmentType: 'FULL_TIME' | 'PART_TIME'): PolicyRowState {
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

function makePoliciesHarness() {
  let tick = 1;
  const nextDate = () => new Date(Date.parse('2026-12-05T00:00:00.000Z') + tick++ * 60_000);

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
      findUnique: vi.fn(async () => ({
        overtimeTriggerMinutes: 15,
        latePenaltyPerMinute: new Prisma.Decimal(2000),
        missingPunchPenalty: new Prisma.Decimal(20000),
      })),
    },
    payrollSettings: {
      upsert: vi.fn(async () => ({ ...payrollState })),
      update: vi.fn(async ({ data }: { data: Partial<typeof payrollState> }) => {
        payrollState = {
          ...payrollState,
          ...data,
          updatedAt: nextDate(),
        };
        return { ...payrollState };
      }),
    },
    employmentTypePolicy: {
      upsert: vi.fn(
        async ({ where }: { where: { employmentType: 'FULL_TIME' | 'PART_TIME' } }) => ({
          ...policies[where.employmentType],
        }),
      ),
      update: vi.fn(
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
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where?: { employmentType?: 'FULL_TIME' | 'PART_TIME' };
          data: Partial<PolicyRowState>;
        }) => {
          const targets: Array<'FULL_TIME' | 'PART_TIME'> = where?.employmentType
            ? [where.employmentType]
            : ['FULL_TIME', 'PART_TIME'];
          for (const branch of targets) {
            policies[branch] = {
              ...policies[branch],
              ...data,
              updatedAt: nextDate(),
            };
          }
          return { count: targets.length };
        },
      ),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
  };

  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const payslipSync = {
    markAllDraftsDirty: vi.fn().mockResolvedValue({ count: 10 }),
  };

  const service = new PayrollSettingsService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    payslipSync as unknown as PayslipSyncService,
  );

  return {
    service,
    prisma,
    audit,
    payslipSync,
    getPayrollState: () => payrollState,
    getPolicyState: (branch: 'FULL_TIME' | 'PART_TIME') => policies[branch],
  };
}

describe('Settings Phase 2 Stage 3 — Payroll Policies Controller RBAC', () => {
  const reflector = new Reflector();
  const guard = new PermissionsGuard(reflector);

  function createController() {
    const service = {
      getPolicies: vi.fn().mockResolvedValue({ fullTime: {}, partTime: {} }),
      updatePolicies: vi.fn().mockResolvedValue({ fullTime: {}, partTime: {} }),
      get: vi.fn(),
      update: vi.fn(),
    };
    const controller = new PayrollSettingsController(service as unknown as PayrollSettingsService);
    return { controller, service };
  }

  const adminUser: RequestUser = {
    id: 'u-admin',
    email: 'admin@demo.local',
    roles: ['admin'],
    permissions: ['payroll:read', 'payroll:update'],
    permissionScopes: { 'payroll:read': 'ALL', 'payroll:update': 'ALL' },
    isSuperAdmin: true,
  };
  const hrUser: RequestUser = {
    id: 'u-hr',
    email: 'hr@demo.local',
    roles: ['hr'],
    permissions: ['payroll:read', 'payroll:update'],
    permissionScopes: { 'payroll:read': 'ALL', 'payroll:update': 'ALL' },
  };
  const managerUser: RequestUser = {
    id: 'u-mgr',
    email: 'mgr@demo.local',
    roles: ['manager'],
    permissions: ['payroll:read'],
    permissionScopes: { 'payroll:read': 'ALL' },
  };
  const employeeUser: RequestUser = {
    id: 'u-emp',
    email: 'emp@demo.local',
    roles: ['employee'],
    permissions: ['payslip:read'],
    permissionScopes: { 'payslip:read': 'SELF' },
  };
  const branchScopedUser: RequestUser = {
    id: 'u-branch',
    email: 'branch@demo.local',
    roles: ['branch_hr'],
    permissions: ['payroll:read', 'payroll:update'],
    permissionScopes: { 'payroll:read': 'BRANCH', 'payroll:update': 'BRANCH' },
  };

  it('enforces payroll:read / payroll:update permissions across 4 roles in PermissionsGuard', () => {
    expect(
      guard.canActivate(
        makeExecutionContext(PayrollSettingsController.prototype.getPolicies as never, adminUser),
      ),
    ).toBe(true);
    expect(
      guard.canActivate(
        makeExecutionContext(
          PayrollSettingsController.prototype.updatePolicies as never,
          adminUser,
        ),
      ),
    ).toBe(true);

    expect(
      guard.canActivate(
        makeExecutionContext(PayrollSettingsController.prototype.getPolicies as never, hrUser),
      ),
    ).toBe(true);
    expect(
      guard.canActivate(
        makeExecutionContext(PayrollSettingsController.prototype.updatePolicies as never, hrUser),
      ),
    ).toBe(true);

    expect(
      guard.canActivate(
        makeExecutionContext(PayrollSettingsController.prototype.getPolicies as never, managerUser),
      ),
    ).toBe(true);
    expect(() =>
      guard.canActivate(
        makeExecutionContext(
          PayrollSettingsController.prototype.updatePolicies as never,
          managerUser,
        ),
      ),
    ).toThrow(ForbiddenException);

    expect(() =>
      guard.canActivate(
        makeExecutionContext(
          PayrollSettingsController.prototype.getPolicies as never,
          employeeUser,
        ),
      ),
    ).toThrow(ForbiddenException);
    expect(() =>
      guard.canActivate(
        makeExecutionContext(
          PayrollSettingsController.prototype.updatePolicies as never,
          employeeUser,
        ),
      ),
    ).toThrow(ForbiddenException);
  });

  it('hard-locks scope === ALL on GET and PUT /payroll/settings/policies (rejects BRANCH/SELF)', async () => {
    const { controller, service } = createController();

    expect(() => controller.getPolicies(branchScopedUser)).toThrow(ForbiddenException);
    expect(() =>
      controller.updatePolicies({ fullTime: { probationRate: 85 } }, branchScopedUser),
    ).toThrow(ForbiddenException);
    expect(service.getPolicies).not.toHaveBeenCalled();
    expect(service.updatePolicies).not.toHaveBeenCalled();

    await controller.getPolicies(managerUser);
    expect(service.getPolicies).toHaveBeenCalledTimes(1);

    await controller.updatePolicies({ partTime: { minMonthlyHoursForBonus: 90 } }, hrUser);
    expect(service.updatePolicies).toHaveBeenCalledWith(
      { partTime: { minMonthlyHoursForBonus: 90 } },
      { actorId: 'u-hr', ip: undefined, ua: undefined },
    );
  });
});

describe('Settings Phase 2 Stage 3 — PayrollSettingsService Policies & 2-way Adapter', () => {
  it('supports independent partial updates for FT & PT, minMonthlyHoursForBonus=100 -> null, AuditLog, and markAllDraftsDirty', async () => {
    const { service, audit, payslipSync } = makePoliciesHarness();
    const ctx = { actorId: 'u-hr', ip: '127.0.0.1', ua: 'jest' };

    const initial = await service.getPolicies();
    expect(initial.fullTime).toMatchObject({
      employmentType: 'FULL_TIME',
      standardHoursPerDay: 5,
      weekdayOtMultiplier: 1.5,
      weekendOtMultiplier: 2,
      holidayOtMultiplier: 3,
      roundingUnit: 1000,
      roundingMode: 'NEAREST',
      probationRate: 80,
      probationAppliesToAllowances: true,
      attendanceBonusAmount: 0,
      allowedOffDaysPerMonth: 2,
      minShiftRatioForAttendanceDay: 0.5,
      minMonthlyHoursForBonus: null,
      noWeekendOffCondition: true,
      approvedLeaveOnScheduledWeekendLosesBonus: true,
    });
    expect(initial.partTime).toMatchObject({
      employmentType: 'PART_TIME',
      standardHoursPerDay: 4,
      minMonthlyHoursForBonus: null,
    });

    // 1) Update PART_TIME only with minMonthlyHoursForBonus = 100
    const afterPt = await service.updatePolicies(
      {
        partTime: {
          weekdayOtMultiplier: 1.25,
          weekendOtMultiplier: 1.5,
          holidayOtMultiplier: 2.5,
          roundingUnit: 500,
          roundingMode: 'UP',
          probationRate: 90,
          probationAppliesToAllowances: false,
          attendanceBonusAmount: 300_000,
          minMonthlyHoursForBonus: 100,
          noWeekendOffCondition: false,
        },
      },
      ctx,
    );

    expect(afterPt.partTime).toMatchObject({
      weekdayOtMultiplier: 1.25,
      weekendOtMultiplier: 1.5,
      holidayOtMultiplier: 2.5,
      roundingUnit: 500,
      roundingMode: 'UP',
      probationRate: 90,
      probationAppliesToAllowances: false,
      attendanceBonusAmount: 300_000,
      minMonthlyHoursForBonus: 100,
      noWeekendOffCondition: false,
    });
    // FULL_TIME untouched
    expect(afterPt.fullTime.weekdayOtMultiplier).toBe(1.5);
    expect(afterPt.fullTime.probationRate).toBe(80);
    expect(afterPt.fullTime.roundingUnit).toBe(1000);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'UPDATE',
        entity: 'PayrollPolicySettings',
        entityId: 'default',
        ctx,
      }),
    );
    expect(payslipSync.markAllDraftsDirty).toHaveBeenCalledWith('payroll-policies:update');

    // 2) Reset partTime.minMonthlyHoursForBonus back to null
    audit.record.mockClear();
    payslipSync.markAllDraftsDirty.mockClear();
    const afterResetNull = await service.updatePolicies(
      { partTime: { minMonthlyHoursForBonus: null } },
      ctx,
    );
    expect(afterResetNull.partTime.minMonthlyHoursForBonus).toBeNull();
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(payslipSync.markAllDraftsDirty).toHaveBeenCalledTimes(1);

    // 3) No-op update (exact same value) does NOT dirty drafts or write audit
    audit.record.mockClear();
    payslipSync.markAllDraftsDirty.mockClear();
    const afterNoop = await service.updatePolicies(
      { partTime: { minMonthlyHoursForBonus: null, probationRate: 90 } },
      ctx,
    );
    expect(afterNoop.partTime.probationRate).toBe(90);
    expect(audit.record).not.toHaveBeenCalled();
    expect(payslipSync.markAllDraftsDirty).not.toHaveBeenCalled();
  });

  it('rejects out-of-range bounds via both class-validator DTO and service validation (400)', async () => {
    const invalidDto = plainToInstance(UpdatePayrollPoliciesDto, {
      fullTime: {
        standardHoursPerDay: 0.4,
        weekdayOtMultiplier: 0.9,
        weekendOtMultiplier: 10.5,
        holidayOtMultiplier: 0,
        roundingUnit: 0,
        roundingMode: 'HALF_EVEN',
        probationRate: 105,
        probationAppliesToAllowances: 'yes',
        attendanceBonusAmount: -1,
        allowedOffDaysPerMonth: 32,
        minShiftRatioForAttendanceDay: 0,
      },
      partTime: {
        minMonthlyHoursForBonus: 0,
      },
    });
    const dtoErrors = await validate(invalidDto);
    expect(dtoErrors.length).toBeGreaterThan(0);

    const invalidPtMax = plainToInstance(UpdatePayrollPoliciesDto, {
      partTime: { minMonthlyHoursForBonus: 745 },
    });
    expect((await validate(invalidPtMax)).length).toBeGreaterThan(0);

    const validNullDto = plainToInstance(UpdatePayrollPoliciesDto, {
      partTime: { minMonthlyHoursForBonus: null },
    });
    expect(await validate(validNullDto)).toHaveLength(0);
    expect(validNullDto.partTime?.minMonthlyHoursForBonus).toBeNull();

    const { service, audit, payslipSync } = makePoliciesHarness();
    const ctx = { actorId: 'u-admin' };

    await expect(
      service.updatePolicies({ fullTime: { weekdayOtMultiplier: 0.5 } }, ctx),
    ).rejects.toThrow(BadRequestException);
    await expect(service.updatePolicies({ fullTime: { probationRate: 101 } }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.updatePolicies({ fullTime: { roundingUnit: 0 } }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.updatePolicies({ fullTime: { standardHoursPerDay: 0.25 } }, ctx),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.updatePolicies({ partTime: { minMonthlyHoursForBonus: 0 } }, ctx),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.updatePolicies({ partTime: { minMonthlyHoursForBonus: 745 } }, ctx),
    ).rejects.toThrow(BadRequestException);
    await expect(service.updatePolicies({ fullTime: null as never }, ctx)).rejects.toThrow(
      BadRequestException,
    );

    expect(audit.record).not.toHaveBeenCalled();
    expect(payslipSync.markAllDraftsDirty).not.toHaveBeenCalled();
  });

  it('keeps bidirectional adapter consistent between /payroll/settings/policies and /payroll/settings', async () => {
    const { service, getPayrollState } = makePoliciesHarness();
    const ctx = { actorId: 'u-admin' };

    // Direction 1: PUT /payroll/settings/policies -> reflected in GET /payroll/settings & payroll_settings table
    await service.updatePolicies(
      {
        fullTime: {
          standardHoursPerDay: 8,
          weekdayOtMultiplier: 1.75,
          roundingUnit: 500,
          roundingMode: 'UP',
          probationRate: 85,
          attendanceBonusAmount: 600_000,
          allowedOffDaysPerMonth: 3,
          minShiftRatioForAttendanceDay: 0.6,
        },
        partTime: {
          standardHoursPerDay: 4.5,
          attendanceBonusAmount: 250_000,
          weekdayOtMultiplier: 1.25, // PT-only OT multiplier does not overwrite FT adapter
        },
      },
      ctx,
    );

    const legacyAfterPolicies = await service.get();
    expect(legacyAfterPolicies).toMatchObject({
      defaultHoursPerWorkUnit: 8,
      weekdayOtMultiplier: 1.75,
      roundingUnit: 500,
      roundingMode: 'UP',
      probationRate: 85,
      fullTimeAttendanceBonus: 600_000,
      fullTimeAllowedOffDays: 3,
      fullTimeMinShiftRatioForAttendanceDay: 0.6,
      partTimeStandardHoursPerDay: 4.5,
      partTimeAttendanceBonus: 250_000,
      socialInsuranceRate: 10.5,
    });
    expect(Number(getPayrollState().defaultHoursPerWorkUnit)).toBe(8);
    expect(Number(getPayrollState().partTimeStandardHoursPerDay)).toBe(4.5);
    expect(Number(getPayrollState().fullTimeAttendanceBonus)).toBe(600_000);
    expect(Number(getPayrollState().partTimeAttendanceBonus)).toBe(250_000);

    // Direction 2: PUT /payroll/settings -> updates both payroll_settings AND employment_type_policies
    await service.update(
      {
        defaultHoursPerWorkUnit: 6,
        partTimeStandardHoursPerDay: 3.5,
        fullTimeAttendanceBonus: 450_000,
        partTimeAttendanceBonus: 180_000,
        probationRate: 75,
        roundingUnit: 1000,
        roundingMode: 'DOWN',
        socialInsuranceRate: 9.5,
      },
      ctx,
    );

    const policiesAfterLegacy = await service.getPolicies();
    expect(policiesAfterLegacy.fullTime).toMatchObject({
      standardHoursPerDay: 6,
      attendanceBonusAmount: 450_000,
      probationRate: 75,
      roundingUnit: 1000,
      roundingMode: 'DOWN',
    });
    expect(policiesAfterLegacy.partTime).toMatchObject({
      standardHoursPerDay: 3.5,
      attendanceBonusAmount: 180_000,
      probationRate: 75,
      roundingUnit: 1000,
      roundingMode: 'DOWN',
    });
    expect((await service.get()).socialInsuranceRate).toBe(9.5);
  });

  it('supports filtering AuditLog by entityType=PayrollPolicySettings in DashboardController/Service', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'audit-1',
        entity: 'PayrollPolicySettings',
        action: 'UPDATE',
        before: { fullTime: { probationRate: 80 } },
        after: { fullTime: { probationRate: 85 } },
      },
    ]);
    const dashboardService = new DashboardService({
      auditLog: { findMany, count: vi.fn().mockResolvedValue(1) },
    } as unknown as PrismaService);
    const controller = new DashboardController(
      dashboardService,
      {} as never,
      {} as never,
      {} as never,
    );

    const admin: RequestUser = {
      id: 'u-admin',
      email: 'admin@demo.local',
      roles: ['admin'],
      permissions: ['audit:read'],
      permissionScopes: { 'audit:read': 'ALL' },
      isSuperAdmin: true,
    };

    const { items: rows } = await controller.auditLogs(admin, undefined, 'PayrollPolicySettings');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { entity: 'PayrollPolicySettings' },
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].entity).toBe('PayrollPolicySettings');
  });
});

describe('Settings Phase 2 Stage 3 — PayslipCalculationEngine 2-branch FT vs PT', () => {
  const engine = new PayslipCalculationEngine(
    {} as unknown as PrismaService,
    {} as unknown as DailyAttendanceCalculator,
    {} as unknown as PayrollSettingsService,
    {} as unknown as RewardPenaltyService,
  );

  const BASE_SETTINGS: PayslipEngineSettingsInput = {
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
    fullTimeAttendanceBonus: 500_000,
    fullTimeMinShiftRatioForAttendanceDay: 0.5,
    partTimeStandardHoursPerDay: 4,
    partTimeAttendanceBonus: 300_000,
    noWeekendOffCondition: true,
    approvedLeaveOnScheduledWeekendLosesBonus: true,
  };

  function makePolicy(
    employmentType: 'FULL_TIME' | 'PART_TIME',
    overrides: Partial<ResolvedEmploymentTypePolicy>,
  ): ResolvedEmploymentTypePolicy {
    return {
      ...defaultEmploymentTypePolicy(employmentType, null, BASE_SETTINGS),
      ...overrides,
    };
  }

  function makeDay(
    employeeId: string,
    dateIso: string,
    regularMinutes: number,
    overtimeApprovedMinutes = 0,
    opts?: Partial<DailyAttendanceDayResult>,
  ): DailyAttendanceDayResult {
    const workDate = new Date(`${dateIso}T00:00:00.000Z`);
    const dayOfWeek = workDate.getUTCDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const workedMinutes = regularMinutes + overtimeApprovedMinutes;
    return {
      employeeId,
      workDate,
      date: dateIso,
      dayOfWeek,
      isWeekend,
      isScheduledDay: true,
      scheduleSource: 'ASSIGNMENT',
      schedule: {
        id: 'sched-1',
        name: 'Ca chuẩn',
        startTime: '08:00',
        endTime: '13:00',
        secondStartTime: null,
        secondEndTime: null,
      },
      scheduledMinutes: 300,
      regularWorkedMinutes: regularMinutes,
      roundedRegularMinutes: regularMinutes,
      overtimeMinutes: overtimeApprovedMinutes,
      overtimeApprovedMinutes,
      workedMinutes,
      roundedWorkMinutes: workedMinutes,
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
      attendanceId: `att-${employeeId}-${dateIso}`,
      approvedAttendanceId: `att-${employeeId}-${dateIso}`,
      attendanceApprovalStatus: 'APPROVED',
      hasPendingAttendance: false,
      pendingAttendanceId: null,
      ...opts,
    };
  }

  it('computes FT and PT employees independently down to 1 VND and freezes branch policySnapshot', () => {
    // 2026-11 has 30 days.
    // Distinct policies for FT vs PT:
    const ftPolicy = makePolicy('FULL_TIME', {
      standardHoursPerDay: 5,
      weekdayOtMultiplier: 1.5,
      weekendOtMultiplier: 2.0,
      holidayOtMultiplier: 3.0,
      probationRate: 80,
      probationAppliesToAllowances: true,
      roundingUnit: 1000,
      roundingMode: 'NEAREST',
      attendanceBonusAmount: 500_000,
      allowedOffDaysPerMonth: 2,
      minShiftRatioForAttendanceDay: 0.5,
      noWeekendOffCondition: true,
      approvedLeaveOnScheduledWeekendLosesBonus: true,
    });

    const ptPolicyWithFixedThreshold = makePolicy('PART_TIME', {
      standardHoursPerDay: 4,
      weekdayOtMultiplier: 1.25,
      weekendOtMultiplier: 1.5,
      holidayOtMultiplier: 2.5,
      probationRate: 90,
      probationAppliesToAllowances: false,
      roundingUnit: 500,
      roundingMode: 'UP',
      attendanceBonusAmount: 300_000,
      minMonthlyHoursForBonus: 80,
      noWeekendOffCondition: false,
      approvedLeaveOnScheduledWeekendLosesBonus: false,
    });

    const ftEmployee: PayslipEngineEmployeeInput = {
      id: 'emp-ft',
      employeeNo: 'FT001',
      fullName: 'Nhân viên Full-time',
      employmentType: 'FULL_TIME',
      workStatus: 'PROBATION',
      joinDate: '2026-11-01',
      probationDays: 30,
      officialDate: '2026-12-01', // Entire Nov 2026 is probation
      primaryBranchId: 'br-1',
      primaryBranchName: 'Chi nhánh 1',
    };

    const ptEmployee: PayslipEngineEmployeeInput = {
      id: 'emp-pt',
      employeeNo: 'PT001',
      fullName: 'Nhân viên Part-time',
      employmentType: 'PART_TIME',
      workStatus: 'PROBATION',
      joinDate: '2026-11-01',
      probationDays: 30,
      officialDate: '2026-12-01', // Entire Nov 2026 is probation
      primaryBranchId: 'br-1',
      primaryBranchName: 'Chi nhánh 1',
    };

    // Identical compensation profile with allowances (hourlyRate=40,000, hoursPerWorkUnit=0 -> tests fallback to policy.standardHoursPerDay!)
    // Seniority 300k + Responsibility 300k = 600k allowances
    const sharedComp: PayslipEngineCompensationInput = {
      id: 'comp-1',
      effectiveFrom: '2026-11-01',
      hourlyRate: 40_000,
      hoursPerWorkUnit: 0, // triggers fallback to branch policy.standardHoursPerDay (FT=5h, PT=4h)
      seniorityAllowance: 300_000,
      responsibilityAllowance: 300_000,
      salesBonusRate: 0,
      spaBonusRate: 0,
      socialInsuranceApplies: false,
      socialInsuranceSalary: 0,
    };

    // Build attendance for Nov 2026:
    // - 2026-11-02 (Monday, weekday): 4h regular + 1h OT
    // - 2026-11-07 (Saturday, weekend): 4h regular + 1h OT
    // - 2026-11-10 (Tuesday, holiday with bonusPercent=0 so only holidayOtMultiplier is isolated): 4h regular + 1h OT
    // - Plus 25 more days x 4h regular (total 28 worked days; 112h regular + 3h OT = 115h worked)
    // - Day 2026-11-28 (Saturday, scheduled weekend): absent (0 worked) to verify FT loses bonus (noWeekendOffCondition=true) while PT keeps bonus (noWeekendOffCondition=false)!
    const holidays = [
      {
        date: '2026-11-10',
        name: 'Ngày lễ kiểm thử',
        bonusPercent: 0,
        isPaidForFullTime: false,
        isPaidForPartTime: false,
      },
    ];

    const buildDays = (empId: string): DailyAttendanceDayResult[] => {
      const days: DailyAttendanceDayResult[] = [];
      for (let d = 1; d <= 30; d++) {
        const iso = `2026-11-${String(d).padStart(2, '0')}`;
        if (iso === '2026-11-02' || iso === '2026-11-07' || iso === '2026-11-10') {
          days.push(makeDay(empId, iso, 240, 60));
        } else if (iso === '2026-11-28' || iso === '2026-11-29') {
          // Missed scheduled weekend (Sat 28, Sun 29)
          days.push(makeDay(empId, iso, 0, 0, { workedMinutes: 0 }));
        } else {
          days.push(makeDay(empId, iso, 240, 0));
        }
      }
      return days;
    };

    const ftResult = engine.calculate({
      payrollMonth: '2026-11',
      employee: ftEmployee,
      settings: BASE_SETTINGS,
      compensations: [sharedComp],
      dailyAttendances: buildDays('emp-ft'),
      policy: ftPolicy,
      holidays,
    });

    const ptResultFixed = engine.calculate({
      payrollMonth: '2026-11',
      employee: ptEmployee,
      settings: BASE_SETTINGS,
      compensations: [sharedComp],
      dailyAttendances: buildDays('emp-pt'),
      policy: ptPolicyWithFixedThreshold,
      holidays,
    });

    // --- Verify FULL_TIME math ---
    // Fallback hoursPerWorkUnit = ftPolicy.standardHoursPerDay = 5
    // baseSalary = 40,000 * 5 * 30 = 6,000,000; allowances = 600,000; totalBaseSalary = 6,600,000
    // Probation 80% applies to allowances -> effectiveMonthlyBase = 6,600,000 * 0.8 = 5,280,000 -> daily = 176,000 per workUnit
    // regularHours = 28 * 4 = 112h
    // OT weighted = 1*1.5 (weekday) + 1*2.0 (weekend) + 1*3.0 (holiday) = 6.5h
    // payableHours = 118.5h -> actualWorkUnits = 118.5 / 5 = 23.7
    // salaryByWorkUnits = round(176,000 * 23.7) = 4,171,200
    // Attendance bonus: attended 28/28 days, BUT missed scheduled weekend (2026-11-28, 2026-11-29) & noWeekendOffCondition=true -> 0đ!
    // grossPay = NEAREST 1000 of 4,171,200 = 4,171,000
    expect(ftResult.hoursPerWorkUnit).toBe(5);
    expect(ftResult.baseSalary).toBe(6_000_000);
    expect(ftResult.overtimeWeightedHours).toBe(6.5);
    expect(ftResult.actualWorkUnits).toBe(23.7);
    expect(ftResult.probationRate).toBe(80);
    expect(ftResult.salaryByWorkUnits).toBe(4_171_200);
    expect(ftResult.attendanceBonusDetail.achieved).toBe(false);
    expect(ftResult.attendanceBonus).toBe(0);
    expect(ftResult.grossPay).toBe(4_171_000);
    expect(ftResult.policySnapshot?.policy).toMatchObject({
      standardHoursPerDay: 5,
      weekdayOtMultiplier: 1.5,
      weekendOtMultiplier: 2,
      holidayOtMultiplier: 3,
      probationRate: 80,
      probationAppliesToAllowances: true,
      roundingUnit: 1000,
      roundingMode: 'NEAREST',
      attendanceBonusAmount: 500_000,
      allowedOffDaysPerMonth: 2,
      minShiftRatioForAttendanceDay: 0.5,
      noWeekendOffCondition: true,
    });

    // --- Verify PART_TIME math (minMonthlyHoursForBonus = 80) ---
    // Fallback hoursPerWorkUnit = ptPolicy.standardHoursPerDay = 4
    // baseSalary = 40,000 * 4 * 30 = 4,800,000; allowances = 600,000; totalBaseSalary = 5,400,000
    // Probation 90% does NOT apply to allowances -> effectiveMonthlyBase = 4,800,000 * 0.9 + 600,000 = 4,920,000 -> daily = 164,000 per workUnit
    // regularHours = 112h
    // OT weighted = 1*1.25 (weekday) + 1*1.5 (weekend) + 1*2.5 (holiday) = 5.25h
    // payableHours = 117.25h -> actualWorkUnits = 117.25 / 4 = 29.3125
    // salaryByWorkUnits = round(164,000 * 29.3125) = 4,807,250
    // Attendance bonus: totalActualWorkedMinutes = 115h >= 80h AND noWeekendOffCondition=false -> achieved = true -> +300,000đ!
    // rawGross = 4,807,250 + 300,000 = 5,107,250
    // grossPay = UP 500 of 5,107,250 = 5,107,500!
    expect(ptResultFixed.hoursPerWorkUnit).toBe(4);
    expect(ptResultFixed.baseSalary).toBe(4_800_000);
    expect(ptResultFixed.overtimeWeightedHours).toBe(5.25);
    expect(ptResultFixed.actualWorkUnits).toBe(29.3125);
    expect(ptResultFixed.probationRate).toBe(90);
    expect(ptResultFixed.salaryByWorkUnits).toBe(4_807_250);
    expect(ptResultFixed.attendanceBonusDetail).toMatchObject({
      achieved: true,
      actualValue: 115,
      targetValue: 80,
      unit: 'giờ',
      autoAmount: 300_000,
    });
    expect(ptResultFixed.attendanceBonus).toBe(300_000);
    expect(ptResultFixed.grossPay).toBe(5_107_500);
    expect(ptResultFixed.policySnapshot?.policy).toMatchObject({
      standardHoursPerDay: 4,
      weekdayOtMultiplier: 1.25,
      weekendOtMultiplier: 1.5,
      holidayOtMultiplier: 2.5,
      probationRate: 90,
      probationAppliesToAllowances: false,
      roundingUnit: 500,
      roundingMode: 'UP',
      attendanceBonusAmount: 300_000,
      minMonthlyHoursForBonus: 80,
      noWeekendOffCondition: false,
      approvedLeaveOnScheduledWeekendLosesBonus: false,
    });

    // --- Verify PART_TIME when minMonthlyHoursForBonus = null (auto = monthDays * standardHoursPerDay = 30 * 4 = 120h) ---
    const ptPolicyAutoThreshold = {
      ...ptPolicyWithFixedThreshold,
      minMonthlyHoursForBonus: null,
    };
    const ptResultAuto = engine.calculate({
      payrollMonth: '2026-11',
      employee: ptEmployee,
      settings: BASE_SETTINGS,
      compensations: [sharedComp],
      dailyAttendances: buildDays('emp-pt'),
      policy: ptPolicyAutoThreshold,
      holidays,
    });
    // 115h < 120h -> NOT achieved -> attendanceBonus = 0 -> rawGross = 4,807,250 -> UP 500 = 4,807,500
    expect(ptResultAuto.attendanceBonusDetail).toMatchObject({
      achieved: false,
      actualValue: 115,
      targetValue: 120,
      unit: 'giờ',
      autoAmount: 0,
    });
    expect(ptResultAuto.attendanceBonus).toBe(0);
    expect(ptResultAuto.grossPay).toBe(4_807_500);
    expect(ptResultAuto.policySnapshot?.policy.minMonthlyHoursForBonus).toBeNull();
  });
});
