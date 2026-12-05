import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@nexus/database';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AuditService } from '../../../core/audit/audit.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { UpdatePayrollSettingsDto } from './dto/payroll-settings.dto';
import { PayrollSettingsService } from './payroll-settings.service';

function makeHarness() {
  let state = {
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
    createdAt: new Date('2026-12-04T00:00:00.000Z'),
    updatedAt: new Date('2026-12-04T00:00:00.000Z'),
  };

  const prisma = {
    payrollSettings: {
      upsert: jest.fn(async () => ({ ...state })),
      update: jest.fn(
        async ({
          data,
        }: {
          data: Partial<typeof state>;
        }) => {
          state = {
            ...state,
            ...data,
            updatedAt: new Date('2026-12-04T01:00:00.000Z'),
          };
          return { ...state };
        },
      ),
    },
  };

  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new PayrollSettingsService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
  );
  return { service, prisma, audit };
}

describe('PayrollSettingsService', () => {
  it('returns default singleton payroll settings matching spec defaults', async () => {
    const { service } = makeHarness();
    const settings = await service.get();

    expect(settings).toMatchObject({
      id: 'default',
      weekdayOtMultiplier: 1.5,
      weekendOtMultiplier: 2,
      holidayOtMultiplier: 3,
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
    });
  });

  it('updates settings and writes full before/after audit log', async () => {
    const { service, audit } = makeHarness();
    const ctx = { actorId: 'user-admin-1', ip: '127.0.0.1', ua: 'jest' };

    const updated = await service.update(
      {
        weekdayOtMultiplier: 1.75,
        weekendOtMultiplier: 2.25,
        holidayOtMultiplier: 3.5,
        defaultHoursPerWorkUnit: 8,
        roundingUnit: 500,
        roundingMode: 'UP',
        socialInsuranceRate: 8.5,
        probationRate: 85,
        probationAppliesToAllowances: false,
        fullTimeAllowedOffDays: 3,
        fullTimeAttendanceBonus: 500000,
        fullTimeMinShiftRatioForAttendanceDay: 0.75,
        partTimeStandardHoursPerDay: 4.5,
        partTimeAttendanceBonus: 300000,
        noWeekendOffCondition: false,
        approvedLeaveOnScheduledWeekendLosesBonus: false,
      },
      ctx,
    );

    expect(updated).toMatchObject({
      weekdayOtMultiplier: 1.75,
      weekendOtMultiplier: 2.25,
      holidayOtMultiplier: 3.5,
      defaultHoursPerWorkUnit: 8,
      roundingUnit: 500,
      roundingMode: 'UP',
      socialInsuranceRate: 8.5,
      probationRate: 85,
      probationAppliesToAllowances: false,
      fullTimeAllowedOffDays: 3,
      fullTimeAttendanceBonus: 500000,
      fullTimeMinShiftRatioForAttendanceDay: 0.75,
      partTimeStandardHoursPerDay: 4.5,
      partTimeAttendanceBonus: 300000,
      noWeekendOffCondition: false,
      approvedLeaveOnScheduledWeekendLosesBonus: false,
      updatedBy: 'user-admin-1',
    });

    expect(audit.record).toHaveBeenCalledWith({
      action: 'UPDATE',
      entity: 'PayrollSettings',
      entityId: 'default',
      before: expect.objectContaining({
        weekdayOtMultiplier: 1.5,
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
      }),
      after: expect.objectContaining({
        weekdayOtMultiplier: 1.75,
        defaultHoursPerWorkUnit: 8,
        roundingUnit: 500,
        roundingMode: 'UP',
        socialInsuranceRate: 8.5,
        probationRate: 85,
        probationAppliesToAllowances: false,
        fullTimeAllowedOffDays: 3,
        fullTimeAttendanceBonus: 500000,
        fullTimeMinShiftRatioForAttendanceDay: 0.75,
        partTimeStandardHoursPerDay: 4.5,
        partTimeAttendanceBonus: 300000,
        noWeekendOffCondition: false,
        approvedLeaveOnScheduledWeekendLosesBonus: false,
        updatedBy: 'user-admin-1',
      }),
      ctx,
    });
  });

  it('rejects out-of-range rates, multipliers, hours, and rounding rules without writing audit', async () => {
    const { service, audit } = makeHarness();
    const ctx = { actorId: 'user-admin-1' };

    await expect(service.update({ socialInsuranceRate: -1 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update({ socialInsuranceRate: 100.5 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update({ weekdayOtMultiplier: 0.5 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update({ weekendOtMultiplier: 12 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update({ holidayOtMultiplier: 0 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update({ defaultHoursPerWorkUnit: 0 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update({ defaultHoursPerWorkUnit: 25 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update({ roundingUnit: 0 }, ctx)).rejects.toThrow(BadRequestException);
    await expect(service.update({ roundingUnit: 10.5 }, ctx)).rejects.toThrow(BadRequestException);
    await expect(
      service.update({ roundingMode: 'INVALID' as never }, ctx),
    ).rejects.toThrow(BadRequestException);
    await expect(service.update({ probationRate: -0.01 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update({ probationRate: 100.01 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update({ fullTimeAllowedOffDays: -1 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update({ fullTimeAllowedOffDays: 32 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update({ fullTimeAllowedOffDays: 1.5 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update({ fullTimeAttendanceBonus: -1 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.update({ fullTimeMinShiftRatioForAttendanceDay: 0 }, ctx),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.update({ fullTimeMinShiftRatioForAttendanceDay: 1.01 }, ctx),
    ).rejects.toThrow(BadRequestException);
    await expect(service.update({ partTimeStandardHoursPerDay: 0 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update({ partTimeStandardHoursPerDay: 24.5 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update({ partTimeAttendanceBonus: -100 }, ctx)).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.update({ probationAppliesToAllowances: 'yes' as never }, ctx),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.update({ noWeekendOffCondition: 1 as never }, ctx),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.update({ approvedLeaveOnScheduledWeekendLosesBonus: 'true' as never }, ctx),
    ).rejects.toThrow(BadRequestException);

    expect(audit.record).not.toHaveBeenCalled();
  });

  it('validates UpdatePayrollSettingsDto via class-validator', async () => {
    const invalid = plainToInstance(UpdatePayrollSettingsDto, {
      weekdayOtMultiplier: 0.8,
      defaultHoursPerWorkUnit: 0,
      roundingUnit: -100,
      roundingMode: 'HALF_EVEN',
      socialInsuranceRate: 120,
      probationRate: 105,
      probationAppliesToAllowances: 'true',
      fullTimeAllowedOffDays: -1,
      fullTimeAttendanceBonus: -50,
      fullTimeMinShiftRatioForAttendanceDay: 0,
      partTimeStandardHoursPerDay: 0,
      partTimeAttendanceBonus: -10,
      noWeekendOffCondition: 'false',
      approvedLeaveOnScheduledWeekendLosesBonus: 0,
    });
    const errors = await validate(invalid);
    expect(errors.map((e) => e.property)).toEqual(
      expect.arrayContaining([
        'weekdayOtMultiplier',
        'defaultHoursPerWorkUnit',
        'roundingUnit',
        'roundingMode',
        'socialInsuranceRate',
        'probationRate',
        'probationAppliesToAllowances',
        'fullTimeAllowedOffDays',
        'fullTimeAttendanceBonus',
        'fullTimeMinShiftRatioForAttendanceDay',
        'partTimeStandardHoursPerDay',
        'partTimeAttendanceBonus',
        'noWeekendOffCondition',
        'approvedLeaveOnScheduledWeekendLosesBonus',
      ]),
    );

    const valid = plainToInstance(UpdatePayrollSettingsDto, {
      weekdayOtMultiplier: 1.5,
      weekendOtMultiplier: 2,
      holidayOtMultiplier: 3,
      defaultHoursPerWorkUnit: 5,
      roundingUnit: 1000,
      roundingMode: 'NEAREST',
      socialInsuranceRate: 10.5,
      probationRate: 80,
      probationAppliesToAllowances: true,
      fullTimeAllowedOffDays: 2,
      fullTimeAttendanceBonus: 500000,
      fullTimeMinShiftRatioForAttendanceDay: 0.5,
      partTimeStandardHoursPerDay: 4,
      partTimeAttendanceBonus: 300000,
      noWeekendOffCondition: true,
      approvedLeaveOnScheduledWeekendLosesBonus: true,
    });
    expect(await validate(valid)).toHaveLength(0);
  });
});
