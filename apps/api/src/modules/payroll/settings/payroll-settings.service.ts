import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@nexus/database';
import { AuditContext, AuditService } from '../../../core/audit/audit.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { PayslipSyncService } from '../payslips/payslip-sync.service';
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
  probationRate: Prisma.Decimal | number | string;
  probationAppliesToAllowances: boolean;
  fullTimeAllowedOffDays: number;
  fullTimeAttendanceBonus: Prisma.Decimal | number | string;
  fullTimeMinShiftRatioForAttendanceDay: Prisma.Decimal | number | string;
  partTimeStandardHoursPerDay: Prisma.Decimal | number | string;
  partTimeAttendanceBonus: Prisma.Decimal | number | string;
  noWeekendOffCondition: boolean;
  approvedLeaveOnScheduledWeekendLosesBonus: boolean;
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
  probationRate: number;
  probationAppliesToAllowances: boolean;
  fullTimeAllowedOffDays: number;
  fullTimeAttendanceBonus: number;
  fullTimeMinShiftRatioForAttendanceDay: number;
  partTimeStandardHoursPerDay: number;
  partTimeAttendanceBonus: number;
  noWeekendOffCondition: boolean;
  approvedLeaveOnScheduledWeekendLosesBonus: boolean;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class PayrollSettingsService {
  private readonly logger = new Logger(PayrollSettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly payslipSync?: PayslipSyncService,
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
        ...(dto.probationRate !== undefined
          ? { probationRate: new Prisma.Decimal(dto.probationRate) }
          : {}),
        ...(dto.probationAppliesToAllowances !== undefined
          ? { probationAppliesToAllowances: dto.probationAppliesToAllowances }
          : {}),
        ...(dto.fullTimeAllowedOffDays !== undefined
          ? { fullTimeAllowedOffDays: dto.fullTimeAllowedOffDays }
          : {}),
        ...(dto.fullTimeAttendanceBonus !== undefined
          ? { fullTimeAttendanceBonus: new Prisma.Decimal(dto.fullTimeAttendanceBonus) }
          : {}),
        ...(dto.fullTimeMinShiftRatioForAttendanceDay !== undefined
          ? {
              fullTimeMinShiftRatioForAttendanceDay: new Prisma.Decimal(
                dto.fullTimeMinShiftRatioForAttendanceDay,
              ),
            }
          : {}),
        ...(dto.partTimeStandardHoursPerDay !== undefined
          ? { partTimeStandardHoursPerDay: new Prisma.Decimal(dto.partTimeStandardHoursPerDay) }
          : {}),
        ...(dto.partTimeAttendanceBonus !== undefined
          ? { partTimeAttendanceBonus: new Prisma.Decimal(dto.partTimeAttendanceBonus) }
          : {}),
        ...(dto.noWeekendOffCondition !== undefined
          ? { noWeekendOffCondition: dto.noWeekendOffCondition }
          : {}),
        ...(dto.approvedLeaveOnScheduledWeekendLosesBonus !== undefined
          ? {
              approvedLeaveOnScheduledWeekendLosesBonus:
                dto.approvedLeaveOnScheduledWeekendLosesBonus,
            }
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
    if (this.payslipSync) {
      try {
        await this.payslipSync.markAllDraftsDirty('payroll-settings:update');
      } catch (error) {
        this.logger.warn(
          `PayrollSettingsService payslip sync failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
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

    if (
      dto.probationRate !== undefined &&
      (!Number.isFinite(dto.probationRate) ||
        dto.probationRate < 0 ||
        dto.probationRate > 100)
    ) {
      throw new BadRequestException('probationRate phải nằm trong khoảng từ 0 đến 100');
    }

    if (
      dto.probationAppliesToAllowances !== undefined &&
      typeof dto.probationAppliesToAllowances !== 'boolean'
    ) {
      throw new BadRequestException('probationAppliesToAllowances phải là kiểu boolean');
    }

    if (
      dto.fullTimeAllowedOffDays !== undefined &&
      (!Number.isInteger(dto.fullTimeAllowedOffDays) ||
        dto.fullTimeAllowedOffDays < 0 ||
        dto.fullTimeAllowedOffDays > 31)
    ) {
      throw new BadRequestException('fullTimeAllowedOffDays phải là số nguyên từ 0 đến 31');
    }

    const bonusFields: Array<[string, number | undefined]> = [
      ['fullTimeAttendanceBonus', dto.fullTimeAttendanceBonus],
      ['partTimeAttendanceBonus', dto.partTimeAttendanceBonus],
    ];
    for (const [field, value] of bonusFields) {
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
        throw new BadRequestException(`${field} phải lớn hơn hoặc bằng 0`);
      }
    }

    if (
      dto.fullTimeMinShiftRatioForAttendanceDay !== undefined &&
      (!Number.isFinite(dto.fullTimeMinShiftRatioForAttendanceDay) ||
        dto.fullTimeMinShiftRatioForAttendanceDay <= 0 ||
        dto.fullTimeMinShiftRatioForAttendanceDay > 1)
    ) {
      throw new BadRequestException(
        'fullTimeMinShiftRatioForAttendanceDay phải lớn hơn 0 và không vượt quá 1',
      );
    }

    if (
      dto.partTimeStandardHoursPerDay !== undefined &&
      (!Number.isFinite(dto.partTimeStandardHoursPerDay) ||
        dto.partTimeStandardHoursPerDay <= 0 ||
        dto.partTimeStandardHoursPerDay > 24)
    ) {
      throw new BadRequestException(
        'partTimeStandardHoursPerDay phải lớn hơn 0 và không vượt quá 24',
      );
    }

    if (
      dto.noWeekendOffCondition !== undefined &&
      typeof dto.noWeekendOffCondition !== 'boolean'
    ) {
      throw new BadRequestException('noWeekendOffCondition phải là kiểu boolean');
    }

    if (
      dto.approvedLeaveOnScheduledWeekendLosesBonus !== undefined &&
      typeof dto.approvedLeaveOnScheduledWeekendLosesBonus !== 'boolean'
    ) {
      throw new BadRequestException(
        'approvedLeaveOnScheduledWeekendLosesBonus phải là kiểu boolean',
      );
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
      probationRate: Number(record.probationRate),
      probationAppliesToAllowances: record.probationAppliesToAllowances,
      fullTimeAllowedOffDays: record.fullTimeAllowedOffDays,
      fullTimeAttendanceBonus: Number(record.fullTimeAttendanceBonus),
      fullTimeMinShiftRatioForAttendanceDay: Number(
        record.fullTimeMinShiftRatioForAttendanceDay,
      ),
      partTimeStandardHoursPerDay: Number(record.partTimeStandardHoursPerDay),
      partTimeAttendanceBonus: Number(record.partTimeAttendanceBonus),
      noWeekendOffCondition: record.noWeekendOffCondition,
      approvedLeaveOnScheduledWeekendLosesBonus:
        record.approvedLeaveOnScheduledWeekendLosesBonus,
      updatedBy: record.updatedBy,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }
}
