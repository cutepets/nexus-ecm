import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@nexus/database';
import { AuditContext, AuditService } from '../../../core/audit/audit.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import {
  PAYROLL_ROUNDING_MODES,
  PayrollRoundingModeValue,
  UpdatePayrollSettingsDto,
} from './dto/payroll-settings.dto';

const SETTINGS_ID = 'default';

type PayrollSettingsRecord = {
  id: string;
  weekdayOtMultiplier: Prisma.Decimal | number | string;
  weekendOtMultiplier: Prisma.Decimal | number | string;
  holidayOtMultiplier: Prisma.Decimal | number | string;
  defaultHoursPerWorkUnit: Prisma.Decimal | number | string;
  roundingUnit: number;
  roundingMode: PayrollRoundingModeValue;
  socialInsuranceRate: Prisma.Decimal | number | string;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export interface SerializedPayrollSettings {
  id: string;
  weekdayOtMultiplier: number;
  weekendOtMultiplier: number;
  holidayOtMultiplier: number;
  defaultHoursPerWorkUnit: number;
  roundingUnit: number;
  roundingMode: PayrollRoundingModeValue;
  socialInsuranceRate: number;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class PayrollSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(): Promise<SerializedPayrollSettings> {
    const record = await this.ensureRecord();
    return this.serialize(record);
  }

  async update(
    dto: UpdatePayrollSettingsDto,
    ctx: AuditContext,
  ): Promise<SerializedPayrollSettings> {
    this.validate(dto);
    const beforeRecord = await this.ensureRecord();
    const before = this.serialize(beforeRecord);

    const updatedRecord = await this.prisma.payrollSettings.update({
      where: { id: SETTINGS_ID },
      data: {
        ...(dto.weekdayOtMultiplier !== undefined
          ? { weekdayOtMultiplier: new Prisma.Decimal(dto.weekdayOtMultiplier) }
          : {}),
        ...(dto.weekendOtMultiplier !== undefined
          ? { weekendOtMultiplier: new Prisma.Decimal(dto.weekendOtMultiplier) }
          : {}),
        ...(dto.holidayOtMultiplier !== undefined
          ? { holidayOtMultiplier: new Prisma.Decimal(dto.holidayOtMultiplier) }
          : {}),
        ...(dto.defaultHoursPerWorkUnit !== undefined
          ? { defaultHoursPerWorkUnit: new Prisma.Decimal(dto.defaultHoursPerWorkUnit) }
          : {}),
        ...(dto.roundingUnit !== undefined ? { roundingUnit: dto.roundingUnit } : {}),
        ...(dto.roundingMode !== undefined ? { roundingMode: dto.roundingMode } : {}),
        ...(dto.socialInsuranceRate !== undefined
          ? { socialInsuranceRate: new Prisma.Decimal(dto.socialInsuranceRate) }
          : {}),
        updatedBy: ctx.actorId ?? null,
      },
    });

    const after = this.serialize(updatedRecord);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'PayrollSettings',
      entityId: SETTINGS_ID,
      before,
      after,
      ctx,
    });
    return after;
  }

  private async ensureRecord(): Promise<PayrollSettingsRecord> {
    return this.prisma.payrollSettings.upsert({
      where: { id: SETTINGS_ID },
      update: {},
      create: { id: SETTINGS_ID },
    });
  }

  private validate(dto: UpdatePayrollSettingsDto) {
    const multipliers: Array<[string, number | undefined]> = [
      ['weekdayOtMultiplier', dto.weekdayOtMultiplier],
      ['weekendOtMultiplier', dto.weekendOtMultiplier],
      ['holidayOtMultiplier', dto.holidayOtMultiplier],
    ];
    for (const [field, value] of multipliers) {
      if (value !== undefined && (!Number.isFinite(value) || value < 1 || value > 10)) {
        throw new BadRequestException(`${field} phải nằm trong khoảng từ 1 đến 10`);
      }
    }

    if (
      dto.defaultHoursPerWorkUnit !== undefined &&
      (!Number.isFinite(dto.defaultHoursPerWorkUnit) ||
        dto.defaultHoursPerWorkUnit <= 0 ||
        dto.defaultHoursPerWorkUnit > 24)
    ) {
      throw new BadRequestException('defaultHoursPerWorkUnit phải lớn hơn 0 và không vượt quá 24');
    }

    if (
      dto.roundingUnit !== undefined &&
      (!Number.isInteger(dto.roundingUnit) ||
        dto.roundingUnit < 1 ||
        dto.roundingUnit > 1_000_000)
    ) {
      throw new BadRequestException('roundingUnit phải là số nguyên từ 1 đến 1000000');
    }

    if (
      dto.roundingMode !== undefined &&
      !PAYROLL_ROUNDING_MODES.includes(dto.roundingMode)
    ) {
      throw new BadRequestException('roundingMode không hợp lệ');
    }

    if (
      dto.socialInsuranceRate !== undefined &&
      (!Number.isFinite(dto.socialInsuranceRate) ||
        dto.socialInsuranceRate < 0 ||
        dto.socialInsuranceRate > 100)
    ) {
      throw new BadRequestException('socialInsuranceRate phải nằm trong khoảng từ 0 đến 100');
    }
  }

  private serialize(record: PayrollSettingsRecord): SerializedPayrollSettings {
    return {
      id: record.id,
      weekdayOtMultiplier: Number(record.weekdayOtMultiplier),
      weekendOtMultiplier: Number(record.weekendOtMultiplier),
      holidayOtMultiplier: Number(record.holidayOtMultiplier),
      defaultHoursPerWorkUnit: Number(record.defaultHoursPerWorkUnit),
      roundingUnit: record.roundingUnit,
      roundingMode: record.roundingMode,
      socialInsuranceRate: Number(record.socialInsuranceRate),
      updatedBy: record.updatedBy,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }
}
