import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@nexus/database';
import { resolveSafeTimezone } from '../../../common/utils/company-time';
import { AuditContext, AuditService } from '../../../core/audit/audit.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { serializeEmploymentTypePolicyRecord } from '../payslips/attendance-policy.util';
import { PayslipSyncService } from '../payslips/payslip-sync.service';
import {
  AttendancePenaltiesResponse,
  AttendancePenaltyBranchDto,
  CUTOFF_MONTH_TARGETS,
  CutoffMonthTargetValue,
  PAYROLL_ROUNDING_MODES,
  PENALTY_CALCULATION_MODES,
  PayrollCutoffSettingsResponse,
  PayrollPoliciesResponse,
  PayrollPolicyBranchDto,
  PayrollRoundingModeValue,
  SOCIAL_INSURANCE_BASE_MODES,
  SocialInsuranceBranchDto,
  SocialInsuranceSettingsResponse,
  UpdateAttendancePenaltiesDto,
  UpdateAttendancePenaltyBranchDto,
  UpdatePayrollCutoffSettingsDto,
  UpdatePayrollPoliciesDto,
  UpdatePayrollPolicyBranchDto,
  UpdatePayrollSettingsDto,
  UpdateSocialInsuranceBranchDto,
  UpdateSocialInsuranceSettingsDto,
} from './dto/payroll-settings.dto';

const SETTINGS_ID = 'default';

type EmploymentTypePolicyRow = Record<string, unknown> & {
  employmentType: 'FULL_TIME' | 'PART_TIME';
  updatedAt?: Date | string;
};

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
  maxSalaryAdvancePercent?: Prisma.Decimal | number | string | null;
  autoConfirmEnabled?: boolean | null;
  autoConfirmDays?: number | null;
  confirmRemindAfterDays?: number | null;
  confirmRemindIntervalHours?: number | null;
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
  maxSalaryAdvancePercent: number | null;
  autoConfirmEnabled: boolean;
  autoConfirmDays: number;
  confirmRemindAfterDays: number;
  confirmRemindIntervalHours: number;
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
    if (this.hasEmploymentTypePolicyDelegate()) {
      const { payroll, fullTime, partTime } = await this.ensurePolicies();
      return this.serializeAdapter(payroll, fullTime, partTime);
    }
    const record = await this.ensureRecord();
    return this.serialize(record);
  }

  async getPolicies(): Promise<PayrollPoliciesResponse> {
    const { fullTime, partTime } = await this.ensurePolicies();
    return {
      fullTime: this.serializePolicyBranch(fullTime),
      partTime: this.serializePolicyBranch(partTime),
    };
  }

  async updatePolicies(
    dto: UpdatePayrollPoliciesDto,
    ctx: AuditContext,
  ): Promise<PayrollPoliciesResponse> {
    this.validatePoliciesDto(dto);
    const before = await this.getPolicies();

    const ftUpdate = dto.fullTime
      ? this.buildBranchUpdateDiff(before.fullTime, dto.fullTime, ctx.actorId)
      : { data: {} as Prisma.EmploymentTypePolicyUncheckedUpdateInput, changed: false };
    const ptUpdate = dto.partTime
      ? this.buildBranchUpdateDiff(before.partTime, dto.partTime, ctx.actorId)
      : { data: {} as Prisma.EmploymentTypePolicyUncheckedUpdateInput, changed: false };

    if (!ftUpdate.changed && !ptUpdate.changed) {
      return before;
    }

    const payrollMirrorPatch = this.buildPayrollMirrorPatch(
      ftUpdate.changed ? dto.fullTime : undefined,
      ptUpdate.changed ? dto.partTime : undefined,
      ctx.actorId,
    );

    const applyUpdates = async (
      tx: Pick<PrismaService, 'employmentTypePolicy' | 'payrollSettings'>,
    ) => {
      if (ftUpdate.changed) {
        await tx.employmentTypePolicy.update({
          where: { employmentType: 'FULL_TIME' },
          data: ftUpdate.data,
        });
      }
      if (ptUpdate.changed) {
        await tx.employmentTypePolicy.update({
          where: { employmentType: 'PART_TIME' },
          data: ptUpdate.data,
        });
      }
      if (Object.keys(payrollMirrorPatch).length > 0) {
        await tx.payrollSettings.update({
          where: { id: SETTINGS_ID },
          data: payrollMirrorPatch,
        });
      }
    };

    if (typeof this.prisma.$transaction === 'function') {
      await this.prisma.$transaction(async (tx) => {
        await applyUpdates(tx);
      });
    } else {
      await applyUpdates(this.prisma);
    }

    const after = await this.getPolicies();
    await this.audit.record({
      action: 'UPDATE',
      entity: 'PayrollPolicySettings',
      entityId: SETTINGS_ID,
      before,
      after,
      ctx,
    });

    if (this.payslipSync) {
      try {
        await this.payslipSync.markAllDraftsDirty('payroll-policies:update');
      } catch (error) {
        this.logger.warn(
          `PayrollSettingsService payslip sync failed on policies update: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return after;
  }

  async getSocialInsurance(): Promise<SocialInsuranceSettingsResponse> {
    const { fullTime, partTime } = await this.ensurePolicies();
    return {
      fullTime: this.serializeSocialInsuranceBranch(fullTime),
      partTime: this.serializeSocialInsuranceBranch(partTime),
    };
  }

  async updateSocialInsurance(
    dto: UpdateSocialInsuranceSettingsDto,
    ctx: AuditContext,
  ): Promise<SocialInsuranceSettingsResponse> {
    this.validateSocialInsuranceDto(dto);
    const before = await this.getSocialInsurance();

    const ftUpdate = dto.fullTime
      ? this.buildSocialInsuranceBranchDiff(before.fullTime, dto.fullTime, ctx.actorId)
      : { data: {} as Prisma.EmploymentTypePolicyUncheckedUpdateInput, changed: false };
    const ptUpdate = dto.partTime
      ? this.buildSocialInsuranceBranchDiff(before.partTime, dto.partTime, ctx.actorId)
      : { data: {} as Prisma.EmploymentTypePolicyUncheckedUpdateInput, changed: false };

    if (!ftUpdate.changed && !ptUpdate.changed) {
      return before;
    }

    const shouldMirrorEmployeeRate =
      ftUpdate.changed &&
      dto.fullTime?.socialInsuranceEmployeeRate !== undefined &&
      dto.fullTime.socialInsuranceEmployeeRate !== before.fullTime.socialInsuranceEmployeeRate;

    const payrollMirrorPatch: Prisma.PayrollSettingsUncheckedUpdateInput =
      shouldMirrorEmployeeRate
        ? {
            socialInsuranceRate: new Prisma.Decimal(
              dto.fullTime!.socialInsuranceEmployeeRate!,
            ),
            ...(ctx.actorId !== undefined ? { updatedBy: ctx.actorId ?? null } : {}),
          }
        : {};

    const applyUpdates = async (
      tx: Pick<PrismaService, 'employmentTypePolicy' | 'payrollSettings'>,
    ) => {
      if (ftUpdate.changed) {
        await tx.employmentTypePolicy.update({
          where: { employmentType: 'FULL_TIME' },
          data: ftUpdate.data,
        });
      }
      if (ptUpdate.changed) {
        await tx.employmentTypePolicy.update({
          where: { employmentType: 'PART_TIME' },
          data: ptUpdate.data,
        });
      }
      if (Object.keys(payrollMirrorPatch).length > 0) {
        await tx.payrollSettings.update({
          where: { id: SETTINGS_ID },
          data: payrollMirrorPatch,
        });
      }
    };

    if (typeof this.prisma.$transaction === 'function') {
      await this.prisma.$transaction(async (tx) => {
        await applyUpdates(tx);
      });
    } else {
      await applyUpdates(this.prisma);
    }

    const after = await this.getSocialInsurance();
    await this.audit.record({
      action: 'UPDATE',
      entity: 'SocialInsuranceSettings',
      entityId: SETTINGS_ID,
      before,
      after,
      ctx,
    });

    if (this.payslipSync) {
      try {
        await this.payslipSync.markAllDraftsDirty('social-insurance-settings:update');
      } catch (error) {
        this.logger.warn(
          `PayrollSettingsService payslip sync failed on social-insurance update: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return after;
  }

  async getAttendancePenalties(): Promise<AttendancePenaltiesResponse> {
    const { fullTime, partTime } = await this.ensurePolicies();
    return {
      fullTime: this.serializeAttendancePenaltyBranch(fullTime),
      partTime: this.serializeAttendancePenaltyBranch(partTime),
    };
  }

  async updateAttendancePenalties(
    dto: UpdateAttendancePenaltiesDto,
    ctx: AuditContext,
  ): Promise<AttendancePenaltiesResponse> {
    this.validateAttendancePenaltiesDto(dto);
    const before = await this.getAttendancePenalties();

    const ftUpdate = dto.fullTime
      ? this.buildAttendancePenaltyBranchDiff(before.fullTime, dto.fullTime, ctx.actorId)
      : { data: {} as Prisma.EmploymentTypePolicyUncheckedUpdateInput, changed: false };
    const ptUpdate = dto.partTime
      ? this.buildAttendancePenaltyBranchDiff(before.partTime, dto.partTime, ctx.actorId)
      : { data: {} as Prisma.EmploymentTypePolicyUncheckedUpdateInput, changed: false };

    if (!ftUpdate.changed && !ptUpdate.changed) {
      return before;
    }

    const companyMirrorPatch: {
      latePenaltyPerMinute?: Prisma.Decimal;
      missingPunchPenalty?: Prisma.Decimal;
    } = {};
    if (
      ftUpdate.changed &&
      dto.fullTime?.latePenaltyAmount !== undefined &&
      dto.fullTime.latePenaltyAmount !== before.fullTime.latePenaltyAmount
    ) {
      companyMirrorPatch.latePenaltyPerMinute = new Prisma.Decimal(
        dto.fullTime.latePenaltyAmount,
      );
    }
    if (
      ftUpdate.changed &&
      dto.fullTime?.missingPunchPenalty !== undefined &&
      dto.fullTime.missingPunchPenalty !== before.fullTime.missingPunchPenalty
    ) {
      companyMirrorPatch.missingPunchPenalty = new Prisma.Decimal(
        dto.fullTime.missingPunchPenalty,
      );
    }

    const applyUpdates = async (
      tx: Pick<PrismaService, 'employmentTypePolicy' | 'companySetting'>,
    ) => {
      if (ftUpdate.changed) {
        await tx.employmentTypePolicy.update({
          where: { employmentType: 'FULL_TIME' },
          data: ftUpdate.data,
        });
      }
      if (ptUpdate.changed) {
        await tx.employmentTypePolicy.update({
          where: { employmentType: 'PART_TIME' },
          data: ptUpdate.data,
        });
      }
      if (Object.keys(companyMirrorPatch).length > 0 && tx.companySetting) {
        if (typeof tx.companySetting.upsert === 'function') {
          await tx.companySetting.upsert({
            where: { id: SETTINGS_ID },
            update: companyMirrorPatch,
            create: { id: SETTINGS_ID, ...companyMirrorPatch },
          });
        } else if (typeof tx.companySetting.update === 'function') {
          await tx.companySetting.update({
            where: { id: SETTINGS_ID },
            data: companyMirrorPatch,
          });
        }
      }
    };

    if (typeof this.prisma.$transaction === 'function') {
      await this.prisma.$transaction(async (tx) => {
        await applyUpdates(tx);
      });
    } else {
      await applyUpdates(this.prisma);
    }

    const after = await this.getAttendancePenalties();
    await this.audit.record({
      action: 'UPDATE',
      entity: 'AttendancePenaltySettings',
      entityId: SETTINGS_ID,
      before,
      after,
      ctx,
    });

    if (this.payslipSync) {
      try {
        await this.payslipSync.markAllDraftsDirty('attendance-penalty-settings:update');
      } catch (error) {
        this.logger.warn(
          `PayrollSettingsService payslip sync failed on attendance-penalties update: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return after;
  }

  async getPayrollCutoff(): Promise<PayrollCutoffSettingsResponse> {
    const company = await this.ensureCompanyRecord();
    return this.serializePayrollCutoff(company);
  }

  async updatePayrollCutoff(
    dto: UpdatePayrollCutoffSettingsDto,
    ctx: AuditContext,
  ): Promise<PayrollCutoffSettingsResponse> {
    const normalizedFooterNote = this.validatePayrollCutoffDto(dto);
    const company = await this.ensureCompanyRecord();
    const before = this.serializePayrollCutoff(company);

    const data: Prisma.CompanySettingUpdateInput = {};
    let changed = false;

    if (dto.cutoffDay !== undefined && dto.cutoffDay !== before.cutoffDay) {
      data.payrollCutoffDay = dto.cutoffDay;
      changed = true;
    }
    if (
      dto.cutoffTarget !== undefined &&
      dto.cutoffTarget !== before.cutoffTarget
    ) {
      data.payrollCutoffTarget = dto.cutoffTarget;
      changed = true;
    }
    if (
      dto.remindEnabled !== undefined &&
      dto.remindEnabled !== before.remindEnabled
    ) {
      data.payrollRemindEnabled = dto.remindEnabled;
      changed = true;
    }
    if (
      dto.remindDaysBefore !== undefined &&
      dto.remindDaysBefore !== before.remindDaysBefore
    ) {
      data.payrollRemindDaysBefore = dto.remindDaysBefore;
      changed = true;
    }
    if (
      dto.overdueRemindEnabled !== undefined &&
      dto.overdueRemindEnabled !== before.overdueRemindEnabled
    ) {
      data.payrollOverdueRemindEnabled = dto.overdueRemindEnabled;
      changed = true;
    }
    if (
      dto.employeeConfirmDays !== undefined &&
      dto.employeeConfirmDays !== before.employeeConfirmDays
    ) {
      data.payrollEmployeeConfirmDays = dto.employeeConfirmDays;
      changed = true;
    }
    if (
      dto.showCompanyTaxOnPayslip !== undefined &&
      dto.showCompanyTaxOnPayslip !== before.showCompanyTaxOnPayslip
    ) {
      data.showCompanyTaxOnPayslip = dto.showCompanyTaxOnPayslip;
      changed = true;
    }
    if (
      normalizedFooterNote !== undefined &&
      normalizedFooterNote !== before.payslipFooterNote
    ) {
      data.payslipFooterNote = normalizedFooterNote;
      changed = true;
    }

    if (!changed) {
      return before;
    }

    const updated = await this.prisma.companySetting.update({
      where: { id: SETTINGS_ID },
      data,
    });
    const after = this.serializePayrollCutoff(updated);

    await this.audit.record({
      action: 'UPDATE',
      entity: 'PayrollCutoffSettings',
      entityId: SETTINGS_ID,
      before,
      after,
      ctx,
    });

    return after;
  }

  private async ensureCompanyRecord() {
    return this.prisma.companySetting.upsert({
      where: { id: SETTINGS_ID },
      update: {},
      create: { id: SETTINGS_ID },
    });
  }

  private serializePayrollCutoff(company: {
    payrollCutoffDay?: number | null;
    payrollCutoffTarget?: string | null;
    payrollRemindEnabled?: boolean | null;
    payrollRemindDaysBefore?: number | null;
    payrollOverdueRemindEnabled?: boolean | null;
    payrollEmployeeConfirmDays?: number | null;
    showCompanyTaxOnPayslip?: boolean | null;
    payslipFooterNote?: string | null;
    timezone?: string | null;
    updatedAt?: Date | string;
  }): PayrollCutoffSettingsResponse {
    const cutoffTarget: CutoffMonthTargetValue =
      company.payrollCutoffTarget === 'SAME_MONTH'
        ? 'SAME_MONTH'
        : 'NEXT_MONTH';
    return {
      cutoffDay: company.payrollCutoffDay ?? 25,
      cutoffTarget,
      remindEnabled: company.payrollRemindEnabled ?? true,
      remindDaysBefore: company.payrollRemindDaysBefore ?? 2,
      overdueRemindEnabled: company.payrollOverdueRemindEnabled ?? true,
      employeeConfirmDays: company.payrollEmployeeConfirmDays ?? 2,
      showCompanyTaxOnPayslip: company.showCompanyTaxOnPayslip ?? true,
      payslipFooterNote: company.payslipFooterNote ?? null,
      timezone: resolveSafeTimezone(company.timezone),
      updatedAt: this.resolveUpdatedAtIso(company.updatedAt),
    };
  }

  private validatePayrollCutoffDto(
    dto: UpdatePayrollCutoffSettingsDto,
  ): string | null | undefined {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException(
        'Dữ liệu cập nhật cài đặt hạn chốt lương không hợp lệ',
      );
    }
    if (
      dto.cutoffDay !== undefined &&
      (typeof dto.cutoffDay !== 'number' ||
        !Number.isInteger(dto.cutoffDay) ||
        dto.cutoffDay < 1 ||
        dto.cutoffDay > 28)
    ) {
      throw new BadRequestException('cutoffDay phải là số nguyên từ 1 đến 28');
    }
    if (
      dto.cutoffTarget !== undefined &&
      !CUTOFF_MONTH_TARGETS.includes(dto.cutoffTarget)
    ) {
      throw new BadRequestException(
        'cutoffTarget phải là SAME_MONTH hoặc NEXT_MONTH',
      );
    }
    if (
      dto.remindEnabled !== undefined &&
      typeof dto.remindEnabled !== 'boolean'
    ) {
      throw new BadRequestException('remindEnabled phải là kiểu boolean');
    }
    if (
      dto.remindDaysBefore !== undefined &&
      (typeof dto.remindDaysBefore !== 'number' ||
        !Number.isInteger(dto.remindDaysBefore) ||
        dto.remindDaysBefore < 0 ||
        dto.remindDaysBefore > 14)
    ) {
      throw new BadRequestException(
        'remindDaysBefore phải là số nguyên từ 0 đến 14',
      );
    }
    if (
      dto.overdueRemindEnabled !== undefined &&
      typeof dto.overdueRemindEnabled !== 'boolean'
    ) {
      throw new BadRequestException(
        'overdueRemindEnabled phải là kiểu boolean',
      );
    }
    if (
      dto.employeeConfirmDays !== undefined &&
      (typeof dto.employeeConfirmDays !== 'number' ||
        !Number.isInteger(dto.employeeConfirmDays) ||
        dto.employeeConfirmDays < 1 ||
        dto.employeeConfirmDays > 15)
    ) {
      throw new BadRequestException(
        'employeeConfirmDays phải là số nguyên từ 1 đến 15',
      );
    }
    if (
      dto.showCompanyTaxOnPayslip !== undefined &&
      typeof dto.showCompanyTaxOnPayslip !== 'boolean'
    ) {
      throw new BadRequestException(
        'showCompanyTaxOnPayslip phải là kiểu boolean',
      );
    }
    if (dto.payslipFooterNote === undefined) {
      return undefined;
    }
    if (dto.payslipFooterNote === null) {
      return null;
    }
    if (typeof dto.payslipFooterNote !== 'string') {
      throw new BadRequestException(
        'payslipFooterNote phải là chuỗi ký tự hợp lệ',
      );
    }
    const trimmed = dto.payslipFooterNote.trim();
    if (!trimmed) {
      return null;
    }
    if (trimmed.length > 500) {
      throw new BadRequestException(
        'Ghi chú cuối phiếu lương không được vượt quá 500 ký tự',
      );
    }
    return trimmed;
  }

  async update(
    dto: UpdatePayrollSettingsDto,
    ctx: AuditContext,
  ): Promise<SerializedPayrollSettings> {
    this.validate(dto);
    const before = await this.get();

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
        ...(dto.maxSalaryAdvancePercent !== undefined
          ? {
              maxSalaryAdvancePercent:
                dto.maxSalaryAdvancePercent === null
                  ? null
                  : new Prisma.Decimal(dto.maxSalaryAdvancePercent),
            }
          : {}),
        ...(dto.autoConfirmEnabled !== undefined
          ? { autoConfirmEnabled: dto.autoConfirmEnabled }
          : {}),
        ...(dto.autoConfirmDays !== undefined
          ? { autoConfirmDays: dto.autoConfirmDays }
          : {}),
        ...(dto.confirmRemindAfterDays !== undefined
          ? { confirmRemindAfterDays: dto.confirmRemindAfterDays }
          : {}),
        ...(dto.confirmRemindIntervalHours !== undefined
          ? { confirmRemindIntervalHours: dto.confirmRemindIntervalHours }
          : {}),
        updatedBy: ctx.actorId ?? null,
      },
    });

    if (this.prisma.employmentTypePolicy?.updateMany) {
      try {
        const actorPatch = ctx.actorId ? { updatedById: ctx.actorId } : {};
        const sharedPatch: Prisma.EmploymentTypePolicyUncheckedUpdateManyInput = {
          ...(dto.weekdayOtMultiplier !== undefined
            ? { weekdayOtMultiplier: new Prisma.Decimal(dto.weekdayOtMultiplier) }
            : {}),
          ...(dto.weekendOtMultiplier !== undefined
            ? { weekendOtMultiplier: new Prisma.Decimal(dto.weekendOtMultiplier) }
            : {}),
          ...(dto.holidayOtMultiplier !== undefined
            ? { holidayOtMultiplier: new Prisma.Decimal(dto.holidayOtMultiplier) }
            : {}),
          ...(dto.roundingUnit !== undefined ? { roundingUnit: dto.roundingUnit } : {}),
          ...(dto.roundingMode !== undefined ? { roundingMode: dto.roundingMode } : {}),
          ...(dto.socialInsuranceRate !== undefined
            ? { socialInsuranceEmployeeRate: new Prisma.Decimal(dto.socialInsuranceRate) }
            : {}),
          ...(dto.probationRate !== undefined
            ? { probationRate: new Prisma.Decimal(dto.probationRate) }
            : {}),
          ...(dto.probationAppliesToAllowances !== undefined
            ? { probationAppliesToAllowances: dto.probationAppliesToAllowances }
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
        };
        if (Object.keys(sharedPatch).length > 0) {
          await this.prisma.employmentTypePolicy.updateMany({
            data: { ...sharedPatch, ...actorPatch },
          });
        }
        const ftPatch: Prisma.EmploymentTypePolicyUncheckedUpdateManyInput = {
          ...(dto.defaultHoursPerWorkUnit !== undefined
            ? { standardHoursPerDay: new Prisma.Decimal(dto.defaultHoursPerWorkUnit) }
            : {}),
          ...(dto.fullTimeAllowedOffDays !== undefined
            ? { allowedOffDaysPerMonth: dto.fullTimeAllowedOffDays }
            : {}),
          ...(dto.fullTimeAttendanceBonus !== undefined
            ? { attendanceBonusAmount: new Prisma.Decimal(dto.fullTimeAttendanceBonus) }
            : {}),
          ...(dto.fullTimeMinShiftRatioForAttendanceDay !== undefined
            ? {
                minShiftRatioForAttendanceDay: new Prisma.Decimal(
                  dto.fullTimeMinShiftRatioForAttendanceDay,
                ),
              }
            : {}),
        };
        if (Object.keys(ftPatch).length > 0) {
          await this.prisma.employmentTypePolicy.updateMany({
            where: { employmentType: 'FULL_TIME' },
            data: { ...ftPatch, ...actorPatch },
          });
        }
        const ptPatch: Prisma.EmploymentTypePolicyUncheckedUpdateManyInput = {
          ...(dto.partTimeStandardHoursPerDay !== undefined
            ? { standardHoursPerDay: new Prisma.Decimal(dto.partTimeStandardHoursPerDay) }
            : {}),
          ...(dto.partTimeAttendanceBonus !== undefined
            ? { attendanceBonusAmount: new Prisma.Decimal(dto.partTimeAttendanceBonus) }
            : {}),
        };
        if (Object.keys(ptPatch).length > 0) {
          await this.prisma.employmentTypePolicy.updateMany({
            where: { employmentType: 'PART_TIME' },
            data: { ...ptPatch, ...actorPatch },
          });
        }
      } catch (error) {
        this.logger.warn(
          `Sync PayrollSettings update to employment_type_policies failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const after = this.hasEmploymentTypePolicyDelegate()
      ? await this.get()
      : this.serialize(updatedRecord);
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

  private hasEmploymentTypePolicyDelegate(): boolean {
    return typeof this.prisma.employmentTypePolicy?.upsert === 'function';
  }

  private async ensurePolicies(): Promise<{
    payroll: PayrollSettingsRecord;
    fullTime: EmploymentTypePolicyRow;
    partTime: EmploymentTypePolicyRow;
  }> {
    const [payroll, company] = await Promise.all([
      this.ensureRecord(),
      this.prisma.companySetting?.findUnique
        ? this.prisma.companySetting.findUnique({
            where: { id: SETTINGS_ID },
            select: {
              overtimeTriggerMinutes: true,
              latePenaltyPerMinute: true,
              missingPunchPenalty: true,
            },
          })
        : Promise.resolve(null),
    ]);

    const [fullTime, partTime] = await Promise.all([
      this.prisma.employmentTypePolicy.upsert({
        where: { employmentType: 'FULL_TIME' },
        update: {},
        create: {
          employmentType: 'FULL_TIME',
          workUnitMode: 'DAILY',
          standardHoursPerDay: payroll.defaultHoursPerWorkUnit,
          overtimeTriggerMinutes: company?.overtimeTriggerMinutes ?? 15,
          weekdayOtMultiplier: payroll.weekdayOtMultiplier,
          weekendOtMultiplier: payroll.weekendOtMultiplier,
          holidayOtMultiplier: payroll.holidayOtMultiplier,
          roundingUnit: payroll.roundingUnit,
          roundingMode: payroll.roundingMode,
          probationRate: payroll.probationRate,
          probationAppliesToAllowances: payroll.probationAppliesToAllowances,
          attendanceBonusAmount: payroll.fullTimeAttendanceBonus,
          allowedOffDaysPerMonth: payroll.fullTimeAllowedOffDays,
          minShiftRatioForAttendanceDay:
            payroll.fullTimeMinShiftRatioForAttendanceDay,
          noWeekendOffCondition: payroll.noWeekendOffCondition,
          approvedLeaveOnScheduledWeekendLosesBonus:
            payroll.approvedLeaveOnScheduledWeekendLosesBonus,
          socialInsuranceDefaultEnabled: true,
          socialInsuranceEmployeeRate: payroll.socialInsuranceRate,
          latePenaltyAmount: company?.latePenaltyPerMinute ?? 0,
          missingPunchPenalty: company?.missingPunchPenalty ?? 0,
        },
      }),
      this.prisma.employmentTypePolicy.upsert({
        where: { employmentType: 'PART_TIME' },
        update: {},
        create: {
          employmentType: 'PART_TIME',
          workUnitMode: 'HOURLY',
          standardHoursPerDay: payroll.partTimeStandardHoursPerDay,
          overtimeTriggerMinutes: company?.overtimeTriggerMinutes ?? 15,
          weekdayOtMultiplier: payroll.weekdayOtMultiplier,
          weekendOtMultiplier: payroll.weekendOtMultiplier,
          holidayOtMultiplier: payroll.holidayOtMultiplier,
          roundingUnit: payroll.roundingUnit,
          roundingMode: payroll.roundingMode,
          probationRate: payroll.probationRate,
          probationAppliesToAllowances: payroll.probationAppliesToAllowances,
          attendanceBonusAmount: payroll.partTimeAttendanceBonus,
          allowedOffDaysPerMonth: 0,
          minShiftRatioForAttendanceDay: 0.5,
          noWeekendOffCondition: payroll.noWeekendOffCondition,
          approvedLeaveOnScheduledWeekendLosesBonus:
            payroll.approvedLeaveOnScheduledWeekendLosesBonus,
          socialInsuranceDefaultEnabled: false,
          socialInsuranceEmployeeRate: payroll.socialInsuranceRate,
          latePenaltyAmount: company?.latePenaltyPerMinute ?? 0,
          missingPunchPenalty: company?.missingPunchPenalty ?? 0,
        },
      }),
    ]);

    return {
      payroll,
      fullTime: fullTime as unknown as EmploymentTypePolicyRow,
      partTime: partTime as unknown as EmploymentTypePolicyRow,
    };
  }

  private serializePolicyBranch(
    row: EmploymentTypePolicyRow,
  ): PayrollPolicyBranchDto {
    const policy = serializeEmploymentTypePolicyRecord(row);
    const updatedAt = this.resolveUpdatedAtIso(row.updatedAt);

    return {
      employmentType: policy.employmentType,
      standardHoursPerDay: policy.standardHoursPerDay,
      weekdayOtMultiplier: policy.weekdayOtMultiplier,
      weekendOtMultiplier: policy.weekendOtMultiplier,
      holidayOtMultiplier: policy.holidayOtMultiplier,
      roundingUnit: policy.roundingUnit,
      roundingMode: policy.roundingMode,
      probationRate: policy.probationRate,
      probationAppliesToAllowances: policy.probationAppliesToAllowances,
      seniorityAllowancePerYear: policy.seniorityAllowancePerYear,
      attendanceBonusAmount: policy.attendanceBonusAmount,
      allowedOffDaysPerMonth: policy.allowedOffDaysPerMonth,
      minShiftRatioForAttendanceDay: policy.minShiftRatioForAttendanceDay,
      minMonthlyHoursForBonus: policy.minMonthlyHoursForBonus,
      noWeekendOffCondition: policy.noWeekendOffCondition,
      approvedLeaveOnScheduledWeekendLosesBonus:
        policy.approvedLeaveOnScheduledWeekendLosesBonus,
      updatedAt,
    };
  }

  private serializeSocialInsuranceBranch(
    row: EmploymentTypePolicyRow,
  ): SocialInsuranceBranchDto {
    const policy = serializeEmploymentTypePolicyRecord(row);
    return {
      employmentType: policy.employmentType,
      socialInsuranceDefaultEnabled: policy.socialInsuranceDefaultEnabled,
      socialInsuranceEmployeeRate: policy.socialInsuranceEmployeeRate,
      socialInsuranceEmployerRate: policy.socialInsuranceEmployerRate,
      socialInsuranceBaseMode: policy.socialInsuranceBaseMode,
      socialInsuranceFixedBase: policy.socialInsuranceFixedBase,
      socialInsuranceApplyProbation: policy.socialInsuranceApplyProbation,
      socialInsuranceMinMonthlyHours: policy.socialInsuranceMinMonthlyHours,
      updatedAt: this.resolveUpdatedAtIso(row.updatedAt),
    };
  }

  private serializeAttendancePenaltyBranch(
    row: EmploymentTypePolicyRow,
  ): AttendancePenaltyBranchDto {
    const policy = serializeEmploymentTypePolicyRecord(row);
    return {
      employmentType: policy.employmentType,
      latePenaltyMode: policy.latePenaltyMode,
      latePenaltyAmount: policy.latePenaltyAmount,
      latePenaltyMaxPerShift: policy.latePenaltyMaxPerShift,
      earlyLeavePenaltyMode: policy.earlyLeavePenaltyMode,
      earlyLeavePenaltyAmount: policy.earlyLeavePenaltyAmount,
      earlyLeavePenaltyMaxPerShift: policy.earlyLeavePenaltyMaxPerShift,
      missingPunchPenalty: policy.missingPunchPenalty,
      freeMissingPunchesPerMonth: policy.freeMissingPunchesPerMonth,
      updatedAt: this.resolveUpdatedAtIso(row.updatedAt),
    };
  }

  private resolveUpdatedAtIso(updatedAtRaw: Date | string | undefined): string {
    return updatedAtRaw instanceof Date
      ? updatedAtRaw.toISOString()
      : typeof updatedAtRaw === 'string' && updatedAtRaw
        ? updatedAtRaw
        : new Date().toISOString();
  }

  private serializeAdapter(
    payroll: PayrollSettingsRecord,
    fullTimeRow: EmploymentTypePolicyRow,
    partTimeRow: EmploymentTypePolicyRow,
  ): SerializedPayrollSettings {
    const ft = serializeEmploymentTypePolicyRecord(fullTimeRow);
    const pt = serializeEmploymentTypePolicyRecord(partTimeRow);
    const dates = [
      payroll.updatedAt,
      fullTimeRow.updatedAt instanceof Date ? fullTimeRow.updatedAt : null,
      partTimeRow.updatedAt instanceof Date ? partTimeRow.updatedAt : null,
    ].filter((d): d is Date => d instanceof Date && !Number.isNaN(d.getTime()));
    const latestUpdatedAt =
      dates.length > 0
        ? new Date(Math.max(...dates.map((d) => d.getTime())))
        : payroll.updatedAt;

    return {
      id: payroll.id,
      weekdayOtMultiplier: ft.weekdayOtMultiplier,
      weekendOtMultiplier: ft.weekendOtMultiplier,
      holidayOtMultiplier: ft.holidayOtMultiplier,
      defaultHoursPerWorkUnit: ft.standardHoursPerDay,
      roundingUnit: ft.roundingUnit,
      roundingMode: ft.roundingMode,
      socialInsuranceRate: ft.socialInsuranceEmployeeRate,
      probationRate: ft.probationRate,
      probationAppliesToAllowances: ft.probationAppliesToAllowances,
      fullTimeAllowedOffDays: ft.allowedOffDaysPerMonth,
      fullTimeAttendanceBonus: ft.attendanceBonusAmount,
      fullTimeMinShiftRatioForAttendanceDay: ft.minShiftRatioForAttendanceDay,
      partTimeStandardHoursPerDay: pt.standardHoursPerDay,
      partTimeAttendanceBonus: pt.attendanceBonusAmount,
      noWeekendOffCondition: ft.noWeekendOffCondition,
      approvedLeaveOnScheduledWeekendLosesBonus:
        ft.approvedLeaveOnScheduledWeekendLosesBonus,
      maxSalaryAdvancePercent:
        payroll.maxSalaryAdvancePercent !== undefined &&
        payroll.maxSalaryAdvancePercent !== null
          ? Number(payroll.maxSalaryAdvancePercent)
          : null,
      autoConfirmEnabled: payroll.autoConfirmEnabled ?? true,
      autoConfirmDays: payroll.autoConfirmDays ?? 3,
      confirmRemindAfterDays: payroll.confirmRemindAfterDays ?? 1,
      confirmRemindIntervalHours: payroll.confirmRemindIntervalHours ?? 24,
      updatedBy: payroll.updatedBy,
      createdAt: payroll.createdAt,
      updatedAt: latestUpdatedAt,
    };
  }

  private buildBranchUpdateDiff(
    before: PayrollPolicyBranchDto,
    dto: UpdatePayrollPolicyBranchDto,
    actorId?: string | null,
  ): {
    data: Prisma.EmploymentTypePolicyUncheckedUpdateInput;
    changed: boolean;
  } {
    const data: Prisma.EmploymentTypePolicyUncheckedUpdateInput = {};
    let changed = false;

    if (
      dto.standardHoursPerDay !== undefined &&
      dto.standardHoursPerDay !== before.standardHoursPerDay
    ) {
      data.standardHoursPerDay = new Prisma.Decimal(dto.standardHoursPerDay);
      changed = true;
    }
    if (
      dto.weekdayOtMultiplier !== undefined &&
      dto.weekdayOtMultiplier !== before.weekdayOtMultiplier
    ) {
      data.weekdayOtMultiplier = new Prisma.Decimal(dto.weekdayOtMultiplier);
      changed = true;
    }
    if (
      dto.weekendOtMultiplier !== undefined &&
      dto.weekendOtMultiplier !== before.weekendOtMultiplier
    ) {
      data.weekendOtMultiplier = new Prisma.Decimal(dto.weekendOtMultiplier);
      changed = true;
    }
    if (
      dto.holidayOtMultiplier !== undefined &&
      dto.holidayOtMultiplier !== before.holidayOtMultiplier
    ) {
      data.holidayOtMultiplier = new Prisma.Decimal(dto.holidayOtMultiplier);
      changed = true;
    }
    if (
      dto.roundingUnit !== undefined &&
      dto.roundingUnit !== before.roundingUnit
    ) {
      data.roundingUnit = dto.roundingUnit;
      changed = true;
    }
    if (
      dto.roundingMode !== undefined &&
      dto.roundingMode !== before.roundingMode
    ) {
      data.roundingMode = dto.roundingMode;
      changed = true;
    }
    if (
      dto.probationRate !== undefined &&
      dto.probationRate !== before.probationRate
    ) {
      data.probationRate = new Prisma.Decimal(dto.probationRate);
      changed = true;
    }
    if (
      dto.probationAppliesToAllowances !== undefined &&
      dto.probationAppliesToAllowances !== before.probationAppliesToAllowances
    ) {
      data.probationAppliesToAllowances = dto.probationAppliesToAllowances;
      changed = true;
    }
    if (
      dto.seniorityAllowancePerYear !== undefined &&
      dto.seniorityAllowancePerYear !== before.seniorityAllowancePerYear
    ) {
      data.seniorityAllowancePerYear = new Prisma.Decimal(
        dto.seniorityAllowancePerYear,
      );
      changed = true;
    }
    if (
      dto.attendanceBonusAmount !== undefined &&
      dto.attendanceBonusAmount !== before.attendanceBonusAmount
    ) {
      data.attendanceBonusAmount = new Prisma.Decimal(dto.attendanceBonusAmount);
      changed = true;
    }
    if (
      dto.allowedOffDaysPerMonth !== undefined &&
      dto.allowedOffDaysPerMonth !== before.allowedOffDaysPerMonth
    ) {
      data.allowedOffDaysPerMonth = dto.allowedOffDaysPerMonth;
      changed = true;
    }
    if (
      dto.minShiftRatioForAttendanceDay !== undefined &&
      dto.minShiftRatioForAttendanceDay !== before.minShiftRatioForAttendanceDay
    ) {
      data.minShiftRatioForAttendanceDay = new Prisma.Decimal(
        dto.minShiftRatioForAttendanceDay,
      );
      changed = true;
    }
    if (
      dto.minMonthlyHoursForBonus !== undefined &&
      dto.minMonthlyHoursForBonus !== before.minMonthlyHoursForBonus
    ) {
      data.minMonthlyHoursForBonus =
        dto.minMonthlyHoursForBonus === null
          ? null
          : new Prisma.Decimal(dto.minMonthlyHoursForBonus);
      changed = true;
    }
    if (
      dto.noWeekendOffCondition !== undefined &&
      dto.noWeekendOffCondition !== before.noWeekendOffCondition
    ) {
      data.noWeekendOffCondition = dto.noWeekendOffCondition;
      changed = true;
    }
    if (
      dto.approvedLeaveOnScheduledWeekendLosesBonus !== undefined &&
      dto.approvedLeaveOnScheduledWeekendLosesBonus !==
        before.approvedLeaveOnScheduledWeekendLosesBonus
    ) {
      data.approvedLeaveOnScheduledWeekendLosesBonus =
        dto.approvedLeaveOnScheduledWeekendLosesBonus;
      changed = true;
    }

    if (changed && actorId) {
      data.updatedById = actorId;
    }

    return { data, changed };
  }

  private buildPayrollMirrorPatch(
    fullTime?: UpdatePayrollPolicyBranchDto,
    partTime?: UpdatePayrollPolicyBranchDto,
    actorId?: string | null,
  ): Prisma.PayrollSettingsUncheckedUpdateInput {
    const patch: Prisma.PayrollSettingsUncheckedUpdateInput = {};

    if (fullTime) {
      if (fullTime.standardHoursPerDay !== undefined) {
        patch.defaultHoursPerWorkUnit = new Prisma.Decimal(
          fullTime.standardHoursPerDay,
        );
      }
      if (fullTime.weekdayOtMultiplier !== undefined) {
        patch.weekdayOtMultiplier = new Prisma.Decimal(
          fullTime.weekdayOtMultiplier,
        );
      }
      if (fullTime.weekendOtMultiplier !== undefined) {
        patch.weekendOtMultiplier = new Prisma.Decimal(
          fullTime.weekendOtMultiplier,
        );
      }
      if (fullTime.holidayOtMultiplier !== undefined) {
        patch.holidayOtMultiplier = new Prisma.Decimal(
          fullTime.holidayOtMultiplier,
        );
      }
      if (fullTime.roundingUnit !== undefined) {
        patch.roundingUnit = fullTime.roundingUnit;
      }
      if (fullTime.roundingMode !== undefined) {
        patch.roundingMode = fullTime.roundingMode;
      }
      if (fullTime.probationRate !== undefined) {
        patch.probationRate = new Prisma.Decimal(fullTime.probationRate);
      }
      if (fullTime.probationAppliesToAllowances !== undefined) {
        patch.probationAppliesToAllowances =
          fullTime.probationAppliesToAllowances;
      }
      if (fullTime.seniorityAllowancePerYear !== undefined) {
        patch.fullTimeSeniorityAllowancePerYear = new Prisma.Decimal(
          fullTime.seniorityAllowancePerYear,
        );
      }
      if (fullTime.attendanceBonusAmount !== undefined) {
        patch.fullTimeAttendanceBonus = new Prisma.Decimal(
          fullTime.attendanceBonusAmount,
        );
      }
      if (fullTime.allowedOffDaysPerMonth !== undefined) {
        patch.fullTimeAllowedOffDays = fullTime.allowedOffDaysPerMonth;
      }
      if (fullTime.minShiftRatioForAttendanceDay !== undefined) {
        patch.fullTimeMinShiftRatioForAttendanceDay = new Prisma.Decimal(
          fullTime.minShiftRatioForAttendanceDay,
        );
      }
      if (fullTime.noWeekendOffCondition !== undefined) {
        patch.noWeekendOffCondition = fullTime.noWeekendOffCondition;
      }
      if (fullTime.approvedLeaveOnScheduledWeekendLosesBonus !== undefined) {
        patch.approvedLeaveOnScheduledWeekendLosesBonus =
          fullTime.approvedLeaveOnScheduledWeekendLosesBonus;
      }
    }

    if (partTime) {
      if (partTime.standardHoursPerDay !== undefined) {
        patch.partTimeStandardHoursPerDay = new Prisma.Decimal(
          partTime.standardHoursPerDay,
        );
      }
      if (partTime.attendanceBonusAmount !== undefined) {
        patch.partTimeAttendanceBonus = new Prisma.Decimal(
          partTime.attendanceBonusAmount,
        );
      }
      if (partTime.seniorityAllowancePerYear !== undefined) {
        patch.partTimeSeniorityAllowancePerYear = new Prisma.Decimal(
          partTime.seniorityAllowancePerYear,
        );
      }
    }

    if (Object.keys(patch).length > 0 && actorId !== undefined) {
      patch.updatedBy = actorId ?? null;
    }

    return patch;
  }

  private validatePoliciesDto(dto: UpdatePayrollPoliciesDto) {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException('Dữ liệu cập nhật tham số lương không hợp lệ');
    }
    if (dto.fullTime !== undefined) {
      if (
        dto.fullTime === null ||
        typeof dto.fullTime !== 'object' ||
        Array.isArray(dto.fullTime)
      ) {
        throw new BadRequestException('fullTime phải là đối tượng hợp lệ');
      }
      this.validatePolicyBranch('fullTime', dto.fullTime);
    }
    if (dto.partTime !== undefined) {
      if (
        dto.partTime === null ||
        typeof dto.partTime !== 'object' ||
        Array.isArray(dto.partTime)
      ) {
        throw new BadRequestException('partTime phải là đối tượng hợp lệ');
      }
      this.validatePolicyBranch('partTime', dto.partTime);
    }
  }

  private validatePolicyBranch(
    branchName: 'fullTime' | 'partTime',
    dto: UpdatePayrollPolicyBranchDto,
  ) {
    if (
      dto.standardHoursPerDay !== undefined &&
      (typeof dto.standardHoursPerDay !== 'number' ||
        !Number.isFinite(dto.standardHoursPerDay) ||
        dto.standardHoursPerDay < 0.5 ||
        dto.standardHoursPerDay > 24)
    ) {
      throw new BadRequestException(
        `${branchName}.standardHoursPerDay phải nằm trong khoảng từ 0.5 đến 24`,
      );
    }

    const multipliers: Array<[string, number | undefined]> = [
      ['weekdayOtMultiplier', dto.weekdayOtMultiplier],
      ['weekendOtMultiplier', dto.weekendOtMultiplier],
      ['holidayOtMultiplier', dto.holidayOtMultiplier],
    ];
    for (const [field, value] of multipliers) {
      if (
        value !== undefined &&
        (typeof value !== 'number' || !Number.isFinite(value) || value < 1 || value > 10)
      ) {
        throw new BadRequestException(
          `${branchName}.${field} phải nằm trong khoảng từ 1 đến 10`,
        );
      }
    }

    if (
      dto.roundingUnit !== undefined &&
      (typeof dto.roundingUnit !== 'number' ||
        !Number.isInteger(dto.roundingUnit) ||
        dto.roundingUnit < 1 ||
        dto.roundingUnit > 1_000_000)
    ) {
      throw new BadRequestException(
        `${branchName}.roundingUnit phải là số nguyên từ 1 đến 1000000`,
      );
    }

    if (
      dto.roundingMode !== undefined &&
      !PAYROLL_ROUNDING_MODES.includes(dto.roundingMode)
    ) {
      throw new BadRequestException(`${branchName}.roundingMode không hợp lệ`);
    }

    if (
      dto.probationRate !== undefined &&
      (typeof dto.probationRate !== 'number' ||
        !Number.isFinite(dto.probationRate) ||
        dto.probationRate < 0 ||
        dto.probationRate > 100)
    ) {
      throw new BadRequestException(
        `${branchName}.probationRate phải nằm trong khoảng từ 0 đến 100`,
      );
    }

    if (
      dto.probationAppliesToAllowances !== undefined &&
      typeof dto.probationAppliesToAllowances !== 'boolean'
    ) {
      throw new BadRequestException(
        `${branchName}.probationAppliesToAllowances phải là kiểu boolean`,
      );
    }

    if (
      dto.seniorityAllowancePerYear !== undefined &&
      (typeof dto.seniorityAllowancePerYear !== 'number' ||
        !Number.isFinite(dto.seniorityAllowancePerYear) ||
        dto.seniorityAllowancePerYear < 0)
    ) {
      throw new BadRequestException(
        `${branchName}.seniorityAllowancePerYear phải lớn hơn hoặc bằng 0`,
      );
    }

    if (
      dto.attendanceBonusAmount !== undefined &&
      (typeof dto.attendanceBonusAmount !== 'number' ||
        !Number.isFinite(dto.attendanceBonusAmount) ||
        dto.attendanceBonusAmount < 0)
    ) {
      throw new BadRequestException(
        `${branchName}.attendanceBonusAmount phải lớn hơn hoặc bằng 0`,
      );
    }

    if (
      dto.allowedOffDaysPerMonth !== undefined &&
      (typeof dto.allowedOffDaysPerMonth !== 'number' ||
        !Number.isInteger(dto.allowedOffDaysPerMonth) ||
        dto.allowedOffDaysPerMonth < 0 ||
        dto.allowedOffDaysPerMonth > 31)
    ) {
      throw new BadRequestException(
        `${branchName}.allowedOffDaysPerMonth phải là số nguyên từ 0 đến 31`,
      );
    }

    if (
      dto.minShiftRatioForAttendanceDay !== undefined &&
      (typeof dto.minShiftRatioForAttendanceDay !== 'number' ||
        !Number.isFinite(dto.minShiftRatioForAttendanceDay) ||
        dto.minShiftRatioForAttendanceDay < 0.01 ||
        dto.minShiftRatioForAttendanceDay > 1)
    ) {
      throw new BadRequestException(
        `${branchName}.minShiftRatioForAttendanceDay phải nằm trong khoảng từ 0.01 đến 1`,
      );
    }

    if (
      dto.minMonthlyHoursForBonus !== undefined &&
      dto.minMonthlyHoursForBonus !== null &&
      (typeof dto.minMonthlyHoursForBonus !== 'number' ||
        !Number.isFinite(dto.minMonthlyHoursForBonus) ||
        dto.minMonthlyHoursForBonus <= 0 ||
        dto.minMonthlyHoursForBonus > 744)
    ) {
      throw new BadRequestException(
        `${branchName}.minMonthlyHoursForBonus phải là null hoặc lớn hơn 0 và không vượt quá 744`,
      );
    }

    if (
      dto.noWeekendOffCondition !== undefined &&
      typeof dto.noWeekendOffCondition !== 'boolean'
    ) {
      throw new BadRequestException(
        `${branchName}.noWeekendOffCondition phải là kiểu boolean`,
      );
    }

    if (
      dto.approvedLeaveOnScheduledWeekendLosesBonus !== undefined &&
      typeof dto.approvedLeaveOnScheduledWeekendLosesBonus !== 'boolean'
    ) {
      throw new BadRequestException(
        `${branchName}.approvedLeaveOnScheduledWeekendLosesBonus phải là kiểu boolean`,
      );
    }
  }

  private buildSocialInsuranceBranchDiff(
    before: SocialInsuranceBranchDto,
    dto: UpdateSocialInsuranceBranchDto,
    actorId?: string | null,
  ): {
    data: Prisma.EmploymentTypePolicyUncheckedUpdateInput;
    changed: boolean;
  } {
    const data: Prisma.EmploymentTypePolicyUncheckedUpdateInput = {};
    let changed = false;

    if (
      dto.socialInsuranceDefaultEnabled !== undefined &&
      dto.socialInsuranceDefaultEnabled !== before.socialInsuranceDefaultEnabled
    ) {
      data.socialInsuranceDefaultEnabled = dto.socialInsuranceDefaultEnabled;
      changed = true;
    }
    if (
      dto.socialInsuranceEmployeeRate !== undefined &&
      dto.socialInsuranceEmployeeRate !== before.socialInsuranceEmployeeRate
    ) {
      data.socialInsuranceEmployeeRate = new Prisma.Decimal(
        dto.socialInsuranceEmployeeRate,
      );
      changed = true;
    }
    if (
      dto.socialInsuranceEmployerRate !== undefined &&
      dto.socialInsuranceEmployerRate !== before.socialInsuranceEmployerRate
    ) {
      data.socialInsuranceEmployerRate = new Prisma.Decimal(
        dto.socialInsuranceEmployerRate,
      );
      changed = true;
    }
    if (
      dto.socialInsuranceBaseMode !== undefined &&
      dto.socialInsuranceBaseMode !== before.socialInsuranceBaseMode
    ) {
      data.socialInsuranceBaseMode = dto.socialInsuranceBaseMode;
      changed = true;
    }
    if (
      dto.socialInsuranceFixedBase !== undefined &&
      dto.socialInsuranceFixedBase !== before.socialInsuranceFixedBase
    ) {
      data.socialInsuranceFixedBase = new Prisma.Decimal(
        dto.socialInsuranceFixedBase,
      );
      changed = true;
    }
    if (
      dto.socialInsuranceApplyProbation !== undefined &&
      dto.socialInsuranceApplyProbation !== before.socialInsuranceApplyProbation
    ) {
      data.socialInsuranceApplyProbation = dto.socialInsuranceApplyProbation;
      changed = true;
    }
    if (
      dto.socialInsuranceMinMonthlyHours !== undefined &&
      dto.socialInsuranceMinMonthlyHours !== before.socialInsuranceMinMonthlyHours
    ) {
      data.socialInsuranceMinMonthlyHours =
        dto.socialInsuranceMinMonthlyHours === null
          ? null
          : new Prisma.Decimal(dto.socialInsuranceMinMonthlyHours);
      changed = true;
    }

    if (changed && actorId) {
      data.updatedById = actorId;
    }

    return { data, changed };
  }

  private validateSocialInsuranceDto(dto: UpdateSocialInsuranceSettingsDto) {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException('Dữ liệu cập nhật cấu hình BHXH không hợp lệ');
    }
    if (dto.fullTime !== undefined) {
      if (
        dto.fullTime === null ||
        typeof dto.fullTime !== 'object' ||
        Array.isArray(dto.fullTime)
      ) {
        throw new BadRequestException('fullTime phải là đối tượng hợp lệ');
      }
      this.validateSocialInsuranceBranch('fullTime', dto.fullTime);
    }
    if (dto.partTime !== undefined) {
      if (
        dto.partTime === null ||
        typeof dto.partTime !== 'object' ||
        Array.isArray(dto.partTime)
      ) {
        throw new BadRequestException('partTime phải là đối tượng hợp lệ');
      }
      this.validateSocialInsuranceBranch('partTime', dto.partTime);
    }
  }

  private validateSocialInsuranceBranch(
    branchName: 'fullTime' | 'partTime',
    dto: UpdateSocialInsuranceBranchDto,
  ) {
    if (
      dto.socialInsuranceDefaultEnabled !== undefined &&
      typeof dto.socialInsuranceDefaultEnabled !== 'boolean'
    ) {
      throw new BadRequestException(
        `${branchName}.socialInsuranceDefaultEnabled phải là kiểu boolean`,
      );
    }

    if (
      dto.socialInsuranceEmployeeRate !== undefined &&
      (typeof dto.socialInsuranceEmployeeRate !== 'number' ||
        !Number.isFinite(dto.socialInsuranceEmployeeRate) ||
        dto.socialInsuranceEmployeeRate < 0 ||
        dto.socialInsuranceEmployeeRate > 100)
    ) {
      throw new BadRequestException(
        `${branchName}.socialInsuranceEmployeeRate phải nằm trong khoảng từ 0 đến 100`,
      );
    }

    if (
      dto.socialInsuranceEmployerRate !== undefined &&
      (typeof dto.socialInsuranceEmployerRate !== 'number' ||
        !Number.isFinite(dto.socialInsuranceEmployerRate) ||
        dto.socialInsuranceEmployerRate < 0 ||
        dto.socialInsuranceEmployerRate > 100)
    ) {
      throw new BadRequestException(
        `${branchName}.socialInsuranceEmployerRate phải nằm trong khoảng từ 0 đến 100`,
      );
    }

    if (
      dto.socialInsuranceBaseMode !== undefined &&
      !SOCIAL_INSURANCE_BASE_MODES.includes(dto.socialInsuranceBaseMode)
    ) {
      throw new BadRequestException(
        `${branchName}.socialInsuranceBaseMode không hợp lệ`,
      );
    }

    if (
      dto.socialInsuranceFixedBase !== undefined &&
      (typeof dto.socialInsuranceFixedBase !== 'number' ||
        !Number.isFinite(dto.socialInsuranceFixedBase) ||
        dto.socialInsuranceFixedBase < 0)
    ) {
      throw new BadRequestException(
        `${branchName}.socialInsuranceFixedBase phải lớn hơn hoặc bằng 0`,
      );
    }

    if (
      dto.socialInsuranceApplyProbation !== undefined &&
      typeof dto.socialInsuranceApplyProbation !== 'boolean'
    ) {
      throw new BadRequestException(
        `${branchName}.socialInsuranceApplyProbation phải là kiểu boolean`,
      );
    }

    if (
      dto.socialInsuranceMinMonthlyHours !== undefined &&
      dto.socialInsuranceMinMonthlyHours !== null &&
      (typeof dto.socialInsuranceMinMonthlyHours !== 'number' ||
        !Number.isFinite(dto.socialInsuranceMinMonthlyHours) ||
        dto.socialInsuranceMinMonthlyHours <= 0 ||
        dto.socialInsuranceMinMonthlyHours > 744)
    ) {
      throw new BadRequestException(
        `${branchName}.socialInsuranceMinMonthlyHours phải là null hoặc lớn hơn 0 và không vượt quá 744`,
      );
    }
  }

  private buildAttendancePenaltyBranchDiff(
    before: AttendancePenaltyBranchDto,
    dto: UpdateAttendancePenaltyBranchDto,
    actorId?: string | null,
  ): {
    data: Prisma.EmploymentTypePolicyUncheckedUpdateInput;
    changed: boolean;
  } {
    const data: Prisma.EmploymentTypePolicyUncheckedUpdateInput = {};
    let changed = false;

    if (
      dto.latePenaltyMode !== undefined &&
      dto.latePenaltyMode !== before.latePenaltyMode
    ) {
      data.latePenaltyMode = dto.latePenaltyMode;
      changed = true;
    }
    if (
      dto.latePenaltyAmount !== undefined &&
      dto.latePenaltyAmount !== before.latePenaltyAmount
    ) {
      data.latePenaltyAmount = new Prisma.Decimal(dto.latePenaltyAmount);
      changed = true;
    }
    if (
      dto.latePenaltyMaxPerShift !== undefined &&
      dto.latePenaltyMaxPerShift !== before.latePenaltyMaxPerShift
    ) {
      data.latePenaltyMaxPerShift =
        dto.latePenaltyMaxPerShift === null
          ? null
          : new Prisma.Decimal(dto.latePenaltyMaxPerShift);
      changed = true;
    }
    if (
      dto.earlyLeavePenaltyMode !== undefined &&
      dto.earlyLeavePenaltyMode !== before.earlyLeavePenaltyMode
    ) {
      data.earlyLeavePenaltyMode = dto.earlyLeavePenaltyMode;
      changed = true;
    }
    if (
      dto.earlyLeavePenaltyAmount !== undefined &&
      dto.earlyLeavePenaltyAmount !== before.earlyLeavePenaltyAmount
    ) {
      data.earlyLeavePenaltyAmount = new Prisma.Decimal(
        dto.earlyLeavePenaltyAmount,
      );
      changed = true;
    }
    if (
      dto.earlyLeavePenaltyMaxPerShift !== undefined &&
      dto.earlyLeavePenaltyMaxPerShift !== before.earlyLeavePenaltyMaxPerShift
    ) {
      data.earlyLeavePenaltyMaxPerShift =
        dto.earlyLeavePenaltyMaxPerShift === null
          ? null
          : new Prisma.Decimal(dto.earlyLeavePenaltyMaxPerShift);
      changed = true;
    }
    if (
      dto.missingPunchPenalty !== undefined &&
      dto.missingPunchPenalty !== before.missingPunchPenalty
    ) {
      data.missingPunchPenalty = new Prisma.Decimal(dto.missingPunchPenalty);
      changed = true;
    }
    if (
      dto.freeMissingPunchesPerMonth !== undefined &&
      dto.freeMissingPunchesPerMonth !== before.freeMissingPunchesPerMonth
    ) {
      data.freeMissingPunchesPerMonth = dto.freeMissingPunchesPerMonth;
      changed = true;
    }

    if (changed && actorId) {
      data.updatedById = actorId;
    }

    return { data, changed };
  }

  private validateAttendancePenaltiesDto(dto: UpdateAttendancePenaltiesDto) {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException(
        'Dữ liệu cập nhật mức phạt chấm công không hợp lệ',
      );
    }
    if (dto.fullTime !== undefined) {
      if (
        dto.fullTime === null ||
        typeof dto.fullTime !== 'object' ||
        Array.isArray(dto.fullTime)
      ) {
        throw new BadRequestException('fullTime phải là đối tượng hợp lệ');
      }
      this.validateAttendancePenaltyBranch('fullTime', dto.fullTime);
    }
    if (dto.partTime !== undefined) {
      if (
        dto.partTime === null ||
        typeof dto.partTime !== 'object' ||
        Array.isArray(dto.partTime)
      ) {
        throw new BadRequestException('partTime phải là đối tượng hợp lệ');
      }
      this.validateAttendancePenaltyBranch('partTime', dto.partTime);
    }
  }

  private validateAttendancePenaltyBranch(
    branchName: 'fullTime' | 'partTime',
    dto: UpdateAttendancePenaltyBranchDto,
  ) {
    if (
      dto.latePenaltyMode !== undefined &&
      !PENALTY_CALCULATION_MODES.includes(dto.latePenaltyMode)
    ) {
      throw new BadRequestException(
        `${branchName}.latePenaltyMode không hợp lệ`,
      );
    }

    if (
      dto.latePenaltyAmount !== undefined &&
      (typeof dto.latePenaltyAmount !== 'number' ||
        !Number.isFinite(dto.latePenaltyAmount) ||
        dto.latePenaltyAmount < 0)
    ) {
      throw new BadRequestException(
        `${branchName}.latePenaltyAmount phải lớn hơn hoặc bằng 0`,
      );
    }

    if (
      dto.latePenaltyMaxPerShift !== undefined &&
      dto.latePenaltyMaxPerShift !== null &&
      (typeof dto.latePenaltyMaxPerShift !== 'number' ||
        !Number.isFinite(dto.latePenaltyMaxPerShift) ||
        dto.latePenaltyMaxPerShift < 0)
    ) {
      throw new BadRequestException(
        `${branchName}.latePenaltyMaxPerShift phải là null hoặc lớn hơn hoặc bằng 0`,
      );
    }

    if (
      dto.earlyLeavePenaltyMode !== undefined &&
      !PENALTY_CALCULATION_MODES.includes(dto.earlyLeavePenaltyMode)
    ) {
      throw new BadRequestException(
        `${branchName}.earlyLeavePenaltyMode không hợp lệ`,
      );
    }

    if (
      dto.earlyLeavePenaltyAmount !== undefined &&
      (typeof dto.earlyLeavePenaltyAmount !== 'number' ||
        !Number.isFinite(dto.earlyLeavePenaltyAmount) ||
        dto.earlyLeavePenaltyAmount < 0)
    ) {
      throw new BadRequestException(
        `${branchName}.earlyLeavePenaltyAmount phải lớn hơn hoặc bằng 0`,
      );
    }

    if (
      dto.earlyLeavePenaltyMaxPerShift !== undefined &&
      dto.earlyLeavePenaltyMaxPerShift !== null &&
      (typeof dto.earlyLeavePenaltyMaxPerShift !== 'number' ||
        !Number.isFinite(dto.earlyLeavePenaltyMaxPerShift) ||
        dto.earlyLeavePenaltyMaxPerShift < 0)
    ) {
      throw new BadRequestException(
        `${branchName}.earlyLeavePenaltyMaxPerShift phải là null hoặc lớn hơn hoặc bằng 0`,
      );
    }

    if (
      dto.missingPunchPenalty !== undefined &&
      (typeof dto.missingPunchPenalty !== 'number' ||
        !Number.isFinite(dto.missingPunchPenalty) ||
        dto.missingPunchPenalty < 0)
    ) {
      throw new BadRequestException(
        `${branchName}.missingPunchPenalty phải lớn hơn hoặc bằng 0`,
      );
    }

    if (
      dto.freeMissingPunchesPerMonth !== undefined &&
      (typeof dto.freeMissingPunchesPerMonth !== 'number' ||
        !Number.isInteger(dto.freeMissingPunchesPerMonth) ||
        dto.freeMissingPunchesPerMonth < 0 ||
        dto.freeMissingPunchesPerMonth > 31)
    ) {
      throw new BadRequestException(
        `${branchName}.freeMissingPunchesPerMonth phải là số nguyên từ 0 đến 31`,
      );
    }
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

    if (
      dto.maxSalaryAdvancePercent !== undefined &&
      dto.maxSalaryAdvancePercent !== null &&
      (!Number.isFinite(dto.maxSalaryAdvancePercent) ||
        dto.maxSalaryAdvancePercent < 0 ||
        dto.maxSalaryAdvancePercent > 100)
    ) {
      throw new BadRequestException(
        'maxSalaryAdvancePercent phải nằm trong khoảng từ 0 đến 100',
      );
    }

    if (
      dto.autoConfirmEnabled !== undefined &&
      typeof dto.autoConfirmEnabled !== 'boolean'
    ) {
      throw new BadRequestException('autoConfirmEnabled phải là kiểu boolean');
    }

    if (
      dto.autoConfirmDays !== undefined &&
      (!Number.isInteger(dto.autoConfirmDays) ||
        dto.autoConfirmDays < 1 ||
        dto.autoConfirmDays > 30)
    ) {
      throw new BadRequestException('autoConfirmDays phải là số nguyên từ 1 đến 30');
    }

    if (
      dto.confirmRemindAfterDays !== undefined &&
      (!Number.isInteger(dto.confirmRemindAfterDays) ||
        dto.confirmRemindAfterDays < 0 ||
        dto.confirmRemindAfterDays > 29)
    ) {
      throw new BadRequestException(
        'confirmRemindAfterDays phải là số nguyên từ 0 đến 29',
      );
    }

    if (
      dto.confirmRemindIntervalHours !== undefined &&
      (!Number.isInteger(dto.confirmRemindIntervalHours) ||
        dto.confirmRemindIntervalHours < 1 ||
        dto.confirmRemindIntervalHours > 168)
    ) {
      throw new BadRequestException(
        'confirmRemindIntervalHours phải là số nguyên từ 1 đến 168',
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
      maxSalaryAdvancePercent:
        record.maxSalaryAdvancePercent !== undefined &&
        record.maxSalaryAdvancePercent !== null
          ? Number(record.maxSalaryAdvancePercent)
          : null,
      autoConfirmEnabled: record.autoConfirmEnabled ?? true,
      autoConfirmDays: record.autoConfirmDays ?? 3,
      confirmRemindAfterDays: record.confirmRemindAfterDays ?? 1,
      confirmRemindIntervalHours: record.confirmRemindIntervalHours ?? 24,
      updatedBy: record.updatedBy,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }
}
