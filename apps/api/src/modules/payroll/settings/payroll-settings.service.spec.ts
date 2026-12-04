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
      }),
      after: expect.objectContaining({
        weekdayOtMultiplier: 1.75,
        defaultHoursPerWorkUnit: 8,
        roundingUnit: 500,
        roundingMode: 'UP',
        socialInsuranceRate: 8.5,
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

    expect(audit.record).not.toHaveBeenCalled();
  });

  it('validates UpdatePayrollSettingsDto via class-validator', async () => {
    const invalid = plainToInstance(UpdatePayrollSettingsDto, {
      weekdayOtMultiplier: 0.8,
      defaultHoursPerWorkUnit: 0,
      roundingUnit: -100,
      roundingMode: 'HALF_EVEN',
      socialInsuranceRate: 120,
    });
    const errors = await validate(invalid);
    expect(errors.map((e) => e.property)).toEqual(
      expect.arrayContaining([
        'weekdayOtMultiplier',
        'defaultHoursPerWorkUnit',
        'roundingUnit',
        'roundingMode',
        'socialInsuranceRate',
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
    });
    expect(await validate(valid)).toHaveLength(0);
  });
});
