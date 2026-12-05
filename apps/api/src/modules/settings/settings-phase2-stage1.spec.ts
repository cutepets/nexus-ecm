import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Prisma } from '@nexus/database';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RequestUser } from '../../common/decorators/current-user.decorator';
import {
  CopyHolidayYearDto,
  CreateCompanyHolidayDto,
  UpdateAttendanceRulesDto,
  UpdateWorkCalendarDto,
} from './dto/settings-phase2.dto';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

const allAdminUser: RequestUser = {
  id: 'u-admin',
  email: 'admin@demo.local',
  roles: ['admin'],
  permissions: [
    'company:read',
    'company:update',
    'attendance-policy:read',
    'attendance-policy:update',
  ],
  permissionScopes: {
    'company:read': 'ALL',
    'company:update': 'ALL',
    'attendance-policy:read': 'ALL',
    'attendance-policy:update': 'ALL',
  },
  isSuperAdmin: false,
};

const readOnlyManagerUser: RequestUser = {
  id: 'u-mgr',
  email: 'mgr@demo.local',
  roles: ['manager'],
  permissions: ['company:read', 'attendance-policy:read'],
  permissionScopes: {
    'company:read': 'ALL',
    'attendance-policy:read': 'ALL',
  },
  isSuperAdmin: false,
};

const branchScopedUser: RequestUser = {
  id: 'u-branch',
  email: 'branch@demo.local',
  roles: ['branch_mgr'],
  permissions: [
    'company:read',
    'company:update',
    'attendance-policy:read',
    'attendance-policy:update',
  ],
  permissionScopes: {
    'company:read': 'BRANCH',
    'company:update': 'BRANCH',
    'attendance-policy:read': 'BRANCH',
    'attendance-policy:update': 'BRANCH',
  },
  isSuperAdmin: false,
};

const employeeUser: RequestUser = {
  id: 'u-emp',
  email: 'emp@demo.local',
  roles: ['employee'],
  permissions: ['attendance:read'],
  permissionScopes: { 'attendance:read': 'SELF' },
  isSuperAdmin: false,
};

describe('Settings Phase 2 Stage 1 — Controller RBAC (scope === ALL)', () => {
  function createControllerHarness() {
    const service = {
      getAttendanceRules: jest.fn().mockResolvedValue({ fullTime: {}, partTime: {} }),
      updateAttendanceRules: jest.fn().mockResolvedValue({ fullTime: {}, partTime: {} }),
      getWorkCalendar: jest.fn().mockResolvedValue({
        standardWorkWeekdays: [1, 2, 3, 4, 5, 6],
        weekendDays: [0, 6],
      }),
      updateWorkCalendar: jest.fn().mockResolvedValue({
        standardWorkWeekdays: [1, 2, 3, 4, 5],
        weekendDays: [0, 6],
      }),
      listHolidays: jest.fn().mockResolvedValue({ year: 2026, items: [] }),
      createHoliday: jest.fn().mockResolvedValue({ id: 'h-1' }),
      updateHoliday: jest.fn().mockResolvedValue({ id: 'h-1' }),
      deleteHoliday: jest.fn().mockResolvedValue({ success: true }),
      copyHolidaysYear: jest.fn().mockResolvedValue({ copiedCount: 4, skippedCount: 0, items: [] }),
    };
    const controller = new SettingsController(service as unknown as SettingsService);
    return { controller, service };
  }

  it('blocks BRANCH and SELF/employee across attendance-rules, holidays, copy-year, and work-calendar', () => {
    const { controller } = createControllerHarness();

    for (const deniedUser of [branchScopedUser, employeeUser]) {
      expect(() => controller.getAttendanceRules(deniedUser)).toThrow(ForbiddenException);
      expect(() => controller.updateAttendanceRules({}, deniedUser)).toThrow(ForbiddenException);
      expect(() => controller.getWorkCalendar(deniedUser)).toThrow(ForbiddenException);
      expect(() => controller.updateWorkCalendar({ weekendDays: [0] }, deniedUser)).toThrow(
        ForbiddenException,
      );
      expect(() => controller.listHolidays({ year: 2026 }, deniedUser)).toThrow(ForbiddenException);
      expect(() =>
        controller.createHoliday({ date: '2026-12-25', name: 'Noel' }, deniedUser),
      ).toThrow(ForbiddenException);
      expect(() => controller.updateHoliday('h-1', { name: 'X' }, deniedUser)).toThrow(
        ForbiddenException,
      );
      expect(() => controller.deleteHoliday('h-1', deniedUser)).toThrow(ForbiddenException);
      expect(() =>
        controller.copyHolidaysYear({ fromYear: 2026, toYear: 2027 }, deniedUser),
      ).toThrow(ForbiddenException);
    }
  });

  it('allows read-only manager (ALL read) on GET but blocks writes with 403, and allows ALL admin on both', async () => {
    const { controller, service } = createControllerHarness();

    await controller.getAttendanceRules(readOnlyManagerUser);
    await controller.getWorkCalendar(readOnlyManagerUser);
    await controller.listHolidays({ year: 2026 }, readOnlyManagerUser);
    expect(() => controller.updateAttendanceRules({}, readOnlyManagerUser)).toThrow(
      ForbiddenException,
    );
    expect(() =>
      controller.createHoliday({ date: '2026-12-25', name: 'Noel' }, readOnlyManagerUser),
    ).toThrow(ForbiddenException);
    expect(() =>
      controller.updateWorkCalendar({ weekendDays: [0] }, readOnlyManagerUser),
    ).toThrow(ForbiddenException);

    await controller.updateAttendanceRules({ rosterGenerationDay: 22 }, allAdminUser);
    await controller.createHoliday({ date: '2026-12-25', name: 'Noel' }, allAdminUser);
    await controller.updateHoliday('h-1', { bonusPercent: 250 }, allAdminUser);
    await controller.deleteHoliday('h-1', allAdminUser);
    await controller.copyHolidaysYear({ fromYear: 2026, toYear: 2027 }, allAdminUser);
    await controller.updateWorkCalendar({ weekendDays: [0] }, allAdminUser);

    expect(service.updateAttendanceRules).toHaveBeenCalledTimes(1);
    expect(service.createHoliday).toHaveBeenCalledTimes(1);
    expect(service.copyHolidaysYear).toHaveBeenCalledTimes(1);
    expect(service.updateWorkCalendar).toHaveBeenCalledTimes(1);
  });
});

describe('Settings Phase 2 Stage 1 — DTO validation', () => {
  it('validates UpdateAttendanceRulesDto bounds strictly', async () => {
    const valid = plainToInstance(UpdateAttendanceRulesDto, {
      fullTime: {
        graceMode: 'MONTHLY_POOL',
        monthlyGracePoolMinutes: 60,
        monthlyGraceIncludesEarlyLeave: true,
        workRoundingStepMinutes: 15,
        workRoundingMode: 'NEAREST',
        overtimeTriggerMinutes: 20,
      },
      partTime: {
        workUnitMode: 'HOURLY',
        standardHoursPerDay: 4,
        lateGraceMinutesPerShift: 5,
      },
    });
    expect(await validate(valid)).toHaveLength(0);

    const invalidStep = plainToInstance(UpdateAttendanceRulesDto, {
      fullTime: { workRoundingStepMinutes: 7 as never },
    });
    expect((await validate(invalidStep)).length).toBeGreaterThan(0);

    const invalidPool = plainToInstance(UpdateAttendanceRulesDto, {
      fullTime: { monthlyGracePoolMinutes: 2000 },
    });
    expect((await validate(invalidPool)).length).toBeGreaterThan(0);
  });

  it('validates CreateCompanyHolidayDto, CopyHolidayYearDto, and UpdateWorkCalendarDto', async () => {
    const validHoliday = plainToInstance(CreateCompanyHolidayDto, {
      date: '2026-12-25',
      name: 'Giáng sinh',
      bonusPercent: 200,
    });
    expect(await validate(validHoliday)).toHaveLength(0);

    const badBonus = plainToInstance(CreateCompanyHolidayDto, {
      date: '2026-12-25',
      name: 'Giáng sinh',
      bonusPercent: 1500,
    });
    expect((await validate(badBonus)).length).toBeGreaterThan(0);

    const validCalendarEmptyWeekend = plainToInstance(UpdateWorkCalendarDto, {
      standardWorkWeekdays: [1, 2, 3, 4, 5, 6],
      weekendDays: [],
    });
    expect(await validate(validCalendarEmptyWeekend)).toHaveLength(0);

    const invalidCalendarEmptyWorkdays = plainToInstance(UpdateWorkCalendarDto, {
      standardWorkWeekdays: [],
      weekendDays: [0, 6],
    });
    expect((await validate(invalidCalendarEmptyWorkdays)).length).toBeGreaterThan(0);

    const validCopy = plainToInstance(CopyHolidayYearDto, {
      fromYear: 2026,
      toYear: 2027,
    });
    expect(await validate(validCopy)).toHaveLength(0);
  });
});

describe('Settings Phase 2 Stage 1 — Service business rules', () => {
  function createServiceHarness() {
    const holidays = new Map<string, Record<string, unknown>>();
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const payslipSync = {
      markAllDraftsDirty: jest.fn().mockResolvedValue(1),
      markDraftsForMonths: jest.fn().mockResolvedValue(1),
    };
    const companyRecord = {
      id: 'default',
      standardWorkWeekdays: [1, 2, 3, 4, 5, 6],
      weekendDays: [0, 6],
      rosterAutoGenerateEnabled: true,
      rosterGenerationDay: 20,
      overtimeTriggerMinutes: 15,
      latePenaltyPerMinute: new Prisma.Decimal(2000),
      missingPunchPenalty: new Prisma.Decimal(20000),
    };
    const prisma = {
      companySetting: {
        upsert: jest.fn().mockImplementation(async () => ({ ...companyRecord })),
        update: jest.fn().mockImplementation(async ({ data }) => {
          Object.assign(companyRecord, data);
          return { ...companyRecord };
        }),
      },
      companyHoliday: {
        findMany: jest.fn().mockImplementation(async ({ where }) => {
          return [...holidays.values()].filter((h) => {
            if (where?.year !== undefined && h.year !== where.year) return false;
            if (
              where?.isRecurringAnnual !== undefined &&
              h.isRecurringAnnual !== where.isRecurringAnnual
            ) {
              return false;
            }
            return true;
          });
        }),
        findUnique: jest.fn().mockImplementation(async ({ where }) => {
          if (where.id) return holidays.get(where.id) ?? null;
          if (where.date) {
            const iso = (where.date as Date).toISOString().slice(0, 10);
            return (
              [...holidays.values()].find(
                (h) => (h.date as Date).toISOString().slice(0, 10) === iso,
              ) ?? null
            );
          }
          return null;
        }),
        create: jest.fn().mockImplementation(async ({ data }) => {
          const id = `hol-${holidays.size + 1}`;
          const row = {
            id,
            ...data,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          holidays.set(id, row);
          return row;
        }),
        update: jest.fn().mockImplementation(async ({ where, data }) => {
          const existing = holidays.get(where.id);
          const updated = { ...existing, ...data, updatedAt: new Date() };
          holidays.set(where.id, updated);
          return updated;
        }),
        delete: jest.fn().mockImplementation(async ({ where }) => {
          const existing = holidays.get(where.id);
          holidays.delete(where.id);
          return existing;
        }),
      },
    };
    const service = new SettingsService(
      prisma as never,
      audit as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      payslipSync as never,
    );
    return { service, prisma, audit, payslipSync, holidays };
  }

  it('rejects duplicate holiday date with 409 Conflict and invalid calendar date with 400, and marks only affected month dirty', async () => {
    const { service, payslipSync, audit } = createServiceHarness();

    const created = await service.createHoliday(
      { date: '2026-09-02', name: 'Quốc khánh', isRecurringAnnual: true },
      { actorId: 'u-admin' },
    );
    expect(created.bonusPercent).toBe(200);
    expect(created.isPaidForFullTime).toBe(true);
    expect(created.isPaidForPartTime).toBe(false);
    expect(payslipSync.markDraftsForMonths).toHaveBeenCalledWith(
      ['2026-09'],
      'company-holiday:create',
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ entity: 'CompanyHoliday', action: 'CREATE' }),
    );

    await expect(
      service.createHoliday(
        { date: '2026-09-02', name: 'Trùng ngày' },
        { actorId: 'u-admin' },
      ),
    ).rejects.toThrow(ConflictException);

    await expect(
      service.createHoliday(
        { date: '2026-02-30', name: 'Ngày không tồn tại' },
        { actorId: 'u-admin' },
      ),
    ).rejects.toThrow(BadRequestException);

    // Moving date across months marks BOTH old and new month dirty
    await service.updateHoliday(
      created.id,
      { date: '2026-10-02' },
      { actorId: 'u-admin' },
    );
    expect(payslipSync.markDraftsForMonths).toHaveBeenCalledWith(
      ['2026-09', '2026-10'],
      'company-holiday:update',
    );
  });

  it('copies recurring annual holidays safely across years, skipping leap-day 02-29 on non-leap years and existing duplicates', async () => {
    const { service } = createServiceHarness();

    await service.createHoliday(
      { date: '2024-01-01', name: 'Tết Dương lịch', isRecurringAnnual: true },
      { actorId: 'u-admin' },
    );
    await service.createHoliday(
      { date: '2024-02-29', name: 'Ngày nhuận', isRecurringAnnual: true },
      { actorId: 'u-admin' },
    );
    await service.createHoliday(
      { date: '2024-04-30', name: '30/4', isRecurringAnnual: true },
      { actorId: 'u-admin' },
    );
    await service.createHoliday(
      { date: '2025-01-01', name: 'Đã có sẵn', isRecurringAnnual: true },
      { actorId: 'u-admin' },
    );

    const res = await service.copyHolidaysYear(
      { fromYear: 2024, toYear: 2025 },
      { actorId: 'u-admin' },
    );

    expect(res.copiedCount).toBe(1); // Only 2025-04-30
    expect(res.skippedCount).toBe(2); // 2025-01-01 (exists) + 2025-02-29 (non-leap)
    expect(res.items[0].date).toBe('2025-04-30');
  });

  it('updates work calendar (standardWorkWeekdays & weekendDays), audits, and marks drafts dirty', async () => {
    const { service, audit, payslipSync } = createServiceHarness();

    const updated = await service.updateWorkCalendar(
      { standardWorkWeekdays: [1, 2, 3, 4, 5], weekendDays: [0] },
      { actorId: 'u-admin' },
    );

    expect(updated).toEqual({
      standardWorkWeekdays: [1, 2, 3, 4, 5],
      weekendDays: [0],
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        entity: 'WorkCalendarSetting',
        action: 'UPDATE',
      }),
    );
    expect(payslipSync.markAllDraftsDirty).toHaveBeenCalledWith(
      'work-calendar:update',
    );
  });
});
