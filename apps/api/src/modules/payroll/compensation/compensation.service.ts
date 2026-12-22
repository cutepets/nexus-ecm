import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@nexus/database';
import { AuditContext, AuditService } from '../../../core/audit/audit.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { loadCompanyTimezone, workDateInTimeZone } from '../../../common/utils/company-time';
import { PayslipSyncService } from '../payslips/payslip-sync.service';
import {
  computeSeniorityFromPaidMonths,
  computeWorkScheduleHours,
  extractOnLeaveIntervalsFromHistory,
  repairUtf8Mojibake,
} from '../seniority-and-shift.util';
import { CreateCompensationDto, UpdateCompensationDto } from './dto/compensation.dto';

const DEFAULT_HOURS_PER_WORK_UNIT = 5;

type CompensationRecord = {
  id: string;
  employeeId: string;
  effectiveFrom: Date;
  hourlyRate: Prisma.Decimal | number | string;
  monthlySalary?: Prisma.Decimal | number | string | null;
  hoursPerWorkUnit: Prisma.Decimal | number | string;
  seniorityAllowance: Prisma.Decimal | number | string;
  responsibilityAllowance: Prisma.Decimal | number | string;
  salesBonusRate: Prisma.Decimal | number | string;
  spaBonusRate: Prisma.Decimal | number | string;
  socialInsuranceApplies: boolean;
  socialInsuranceSalary: Prisma.Decimal | number | string;
  note: string | null;
  createdBy: string | null;
  createdAt: Date;
  employee?: {
    id: string;
    employeeNo: string;
    fullName: string;
    employmentType?: 'FULL_TIME' | 'PART_TIME';
  };
};

export interface SerializedCompensation {
  id: string;
  employeeId: string;
  effectiveFrom: string;
  hourlyRate: number;
  monthlySalary: number | null;
  hoursPerWorkUnit: number;
  seniorityAllowance: number;
  seniorityYears?: number;
  paidMonths?: number;
  responsibilityAllowance: number;
  salesBonusRate: number;
  spaBonusRate: number;
  socialInsuranceApplies: boolean;
  socialInsuranceSalary: number;
  note: string | null;
  createdBy: string | null;
  createdAt: Date;
  employee?: {
    id: string;
    employeeNo: string;
    fullName: string;
    employmentType?: 'FULL_TIME' | 'PART_TIME';
  };
}

@Injectable()
export class CompensationService {
  private readonly logger = new Logger(CompensationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly payslipSync?: PayslipSyncService,
  ) {}

  async list(employeeId?: string): Promise<SerializedCompensation[]> {
    const records = await this.prisma.employeeCompensation.findMany({
      where: employeeId ? { employeeId } : undefined,
      include: {
        employee: { select: { id: true, employeeNo: true, fullName: true, employmentType: true } },
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    const serialized = records.map((record) => this.serialize(record));
    if (employeeId && serialized.length > 0) {
      const enriched = await this.enrichWithAutoFields(employeeId, serialized);
      return enriched;
    }
    return serialized;
  }

  async create(dto: CreateCompensationDto, ctx: AuditContext): Promise<SerializedCompensation> {
    if (!dto.employeeId?.trim()) {
      throw new BadRequestException('employeeId là bắt buộc');
    }
    if (
      dto.hourlyRate === undefined &&
      (dto.monthlySalary === undefined || dto.monthlySalary === null)
    ) {
      throw new BadRequestException('Cần nhập Lương cơ bản (Giờ) hoặc Lương cơ bản (Tháng)');
    }
    const effectiveFrom = this.parseIsoDate(dto.effectiveFrom, 'effectiveFrom');
    this.validateNumericFields({
      hourlyRate: dto.hourlyRate,
      monthlySalary: dto.monthlySalary ?? undefined,
      hoursPerWorkUnit: dto.hoursPerWorkUnit,
      seniorityAllowance: dto.seniorityAllowance ?? 0,
      responsibilityAllowance: dto.responsibilityAllowance ?? 0,
      salesBonusRate: dto.salesBonusRate ?? 0,
      spaBonusRate: dto.spaBonusRate ?? 0,
      socialInsuranceSalary: dto.socialInsuranceSalary ?? 0,
    });

    const employee = await this.assertEmployeeExists(dto.employeeId);

    const existing = await this.prisma.employeeCompensation.findUnique({
      where: {
        employeeId_effectiveFrom: {
          employeeId: dto.employeeId,
          effectiveFrom,
        },
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Nhân viên đã có hồ sơ lương có hiệu lực từ ngày này');
    }

    const [fixedShiftHours, defaultHours, socialInsuranceApplies, autoSeniority] =
      await Promise.all([
        this.resolveEmployeeFixedShiftHours(dto.employeeId),
        dto.hoursPerWorkUnit !== undefined
          ? Promise.resolve(dto.hoursPerWorkUnit)
          : this.resolveDefaultHoursPerWorkUnit(),
        dto.socialInsuranceApplies !== undefined
          ? Promise.resolve(dto.socialInsuranceApplies)
          : this.resolveDefaultSocialInsuranceEnabled(employee.employmentType),
        this.resolveAutoSeniority(dto.employeeId, dto.effectiveFrom),
      ]);
    const hoursPerWorkUnit = fixedShiftHours ?? defaultHours;
    const resolvedSeniorityAllowance =
      autoSeniority !== null ? autoSeniority.seniorityAllowance : (dto.seniorityAllowance ?? 0);
    const cleanedNote = repairUtf8Mojibake(dto.note)?.trim() || null;

    const hasMonthlyInput = dto.monthlySalary !== undefined && dto.monthlySalary !== null;
    const resolvedMonthlySalary =
      employee.employmentType === 'FULL_TIME' && hasMonthlyInput ? dto.monthlySalary! : null;
    const resolvedHourlyRate =
      dto.hourlyRate !== undefined
        ? dto.hourlyRate
        : Math.round(((dto.monthlySalary ?? 0) / (30 * hoursPerWorkUnit)) * 100) / 100;

    let created: CompensationRecord;
    try {
      created = await this.prisma.employeeCompensation.create({
        data: {
          employeeId: dto.employeeId,
          effectiveFrom,
          hourlyRate: new Prisma.Decimal(resolvedHourlyRate),
          ...(resolvedMonthlySalary !== null
            ? { monthlySalary: new Prisma.Decimal(resolvedMonthlySalary) }
            : {}),
          hoursPerWorkUnit: new Prisma.Decimal(hoursPerWorkUnit),
          seniorityAllowance: new Prisma.Decimal(resolvedSeniorityAllowance),
          responsibilityAllowance: new Prisma.Decimal(dto.responsibilityAllowance ?? 0),
          salesBonusRate: new Prisma.Decimal(dto.salesBonusRate ?? 0),
          spaBonusRate: new Prisma.Decimal(dto.spaBonusRate ?? 0),
          socialInsuranceApplies,
          socialInsuranceSalary: new Prisma.Decimal(dto.socialInsuranceSalary ?? 0),
          note: cleanedNote,
          createdBy: ctx.actorId ?? null,
        },
        include: {
          employee: {
            select: { id: true, employeeNo: true, fullName: true, employmentType: true },
          },
        },
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Nhân viên đã có hồ sơ lương có hiệu lực từ ngày này');
      }
      throw error;
    }

    await this.syncEmployeeSummaryFields(
      dto.employeeId,
      resolvedMonthlySalary ?? resolvedHourlyRate,
      dto.spaBonusRate,
    );

    const serialized = this.serialize(created);
    await this.audit.record({
      action: 'CREATE',
      entity: 'EmployeeCompensation',
      entityId: created.id,
      after: this.auditSnapshot(serialized),
      ctx,
    });
    await this.safeMarkDraftsFromMonth(
      created.employeeId,
      serialized.effectiveFrom.slice(0, 7),
      'compensation:create',
    );
    return serialized;
  }

  async update(
    id: string,
    dto: UpdateCompensationDto,
    ctx: AuditContext,
  ): Promise<SerializedCompensation> {
    const existing = await this.prisma.employeeCompensation.findUnique({
      where: { id },
      include: {
        employee: { select: { id: true, employeeNo: true, fullName: true } },
      },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy hồ sơ lương');
    }

    const nextEffectiveFrom =
      dto.effectiveFrom !== undefined
        ? this.parseIsoDate(dto.effectiveFrom, 'effectiveFrom')
        : undefined;

    this.validateNumericFields({
      hourlyRate: dto.hourlyRate,
      monthlySalary: dto.monthlySalary ?? undefined,
      hoursPerWorkUnit: dto.hoursPerWorkUnit,
      seniorityAllowance: dto.seniorityAllowance,
      responsibilityAllowance: dto.responsibilityAllowance,
      salesBonusRate: dto.salesBonusRate,
      spaBonusRate: dto.spaBonusRate,
      socialInsuranceSalary: dto.socialInsuranceSalary,
    });

    if (
      nextEffectiveFrom &&
      this.isoDay(nextEffectiveFrom) !== this.isoDay(existing.effectiveFrom)
    ) {
      const duplicate = await this.prisma.employeeCompensation.findUnique({
        where: {
          employeeId_effectiveFrom: {
            employeeId: existing.employeeId,
            effectiveFrom: nextEffectiveFrom,
          },
        },
        select: { id: true },
      });
      if (duplicate && duplicate.id !== id) {
        throw new ConflictException('Nhân viên đã có hồ sơ lương có hiệu lực từ ngày này');
      }
    }

    const fixedShiftHours = await this.resolveEmployeeFixedShiftHours(existing.employeeId);
    const autoSeniority = await this.resolveAutoSeniority(
      existing.employeeId,
      dto.effectiveFrom ?? this.isoDay(existing.effectiveFrom),
    );
    const nextHoursPerWorkUnit =
      fixedShiftHours ??
      (dto.hoursPerWorkUnit !== undefined
        ? dto.hoursPerWorkUnit
        : Number(existing.hoursPerWorkUnit));
    const computedHourlyFromMonthly =
      dto.hourlyRate === undefined && dto.monthlySalary !== undefined && dto.monthlySalary !== null
        ? Math.round((dto.monthlySalary / (30 * nextHoursPerWorkUnit)) * 100) / 100
        : undefined;
    const effectiveHourlyRate = dto.hourlyRate ?? computedHourlyFromMonthly;

    let updated: CompensationRecord;
    try {
      updated = await this.prisma.employeeCompensation.update({
        where: { id },
        data: {
          ...(nextEffectiveFrom !== undefined ? { effectiveFrom: nextEffectiveFrom } : {}),
          ...(effectiveHourlyRate !== undefined
            ? { hourlyRate: new Prisma.Decimal(effectiveHourlyRate) }
            : {}),
          ...(dto.monthlySalary !== undefined
            ? {
                monthlySalary:
                  dto.monthlySalary === null ? null : new Prisma.Decimal(dto.monthlySalary),
              }
            : {}),
          ...(fixedShiftHours !== null
            ? { hoursPerWorkUnit: new Prisma.Decimal(fixedShiftHours) }
            : dto.hoursPerWorkUnit !== undefined
              ? { hoursPerWorkUnit: new Prisma.Decimal(dto.hoursPerWorkUnit) }
              : {}),
          ...(autoSeniority !== null
            ? { seniorityAllowance: new Prisma.Decimal(autoSeniority.seniorityAllowance) }
            : dto.seniorityAllowance !== undefined
              ? { seniorityAllowance: new Prisma.Decimal(dto.seniorityAllowance) }
              : {}),
          ...(dto.responsibilityAllowance !== undefined
            ? { responsibilityAllowance: new Prisma.Decimal(dto.responsibilityAllowance) }
            : {}),
          ...(dto.salesBonusRate !== undefined
            ? { salesBonusRate: new Prisma.Decimal(dto.salesBonusRate) }
            : {}),
          ...(dto.spaBonusRate !== undefined
            ? { spaBonusRate: new Prisma.Decimal(dto.spaBonusRate) }
            : {}),
          ...(dto.socialInsuranceApplies !== undefined
            ? { socialInsuranceApplies: dto.socialInsuranceApplies }
            : {}),
          ...(dto.socialInsuranceSalary !== undefined
            ? { socialInsuranceSalary: new Prisma.Decimal(dto.socialInsuranceSalary) }
            : {}),
          ...(dto.note !== undefined ? { note: repairUtf8Mojibake(dto.note)?.trim() || null } : {}),
        },
        include: {
          employee: {
            select: { id: true, employeeNo: true, fullName: true, employmentType: true },
          },
        },
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Nhân viên đã có hồ sơ lương có hiệu lực từ ngày này');
      }
      throw error;
    }

    const beforeSerialized = this.serialize(existing);
    const afterSerialized = this.serialize(updated);
    await this.syncEmployeeSummaryFields(
      updated.employeeId,
      afterSerialized.monthlySalary ?? afterSerialized.hourlyRate,
      afterSerialized.spaBonusRate,
    );
    await this.audit.record({
      action: 'UPDATE',
      entity: 'EmployeeCompensation',
      entityId: updated.id,
      before: this.auditSnapshot(beforeSerialized),
      after: this.auditSnapshot(afterSerialized),
      ctx,
    });
    const minEffectiveMonth =
      beforeSerialized.effectiveFrom <= afterSerialized.effectiveFrom
        ? beforeSerialized.effectiveFrom.slice(0, 7)
        : afterSerialized.effectiveFrom.slice(0, 7);
    await this.safeMarkDraftsFromMonth(
      updated.employeeId,
      minEffectiveMonth,
      'compensation:update',
    );
    return afterSerialized;
  }

  /** Mức lương giờ đang hiệu lực của từng nhân viên, không trả lịch sử lương. */
  async currentRates(
    employeeIds: string[],
  ): Promise<Array<{ employeeId: string; hourlyRate: number }>> {
    const today = workDateInTimeZone(new Date(), await loadCompanyTimezone(this.prisma));
    const records = await this.prisma.employeeCompensation.findMany({
      where: { employeeId: { in: employeeIds }, effectiveFrom: { lte: today } },
      select: { employeeId: true, hourlyRate: true },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      distinct: ['employeeId'],
    });
    return records.map((record) => ({
      employeeId: record.employeeId,
      hourlyRate: Number(record.hourlyRate),
    }));
  }

  async getEffective(
    employeeId: string,
    date?: string,
  ): Promise<{ employeeId: string; date: string; compensation: SerializedCompensation | null }> {
    if (!employeeId?.trim()) {
      throw new BadRequestException('employeeId là bắt buộc');
    }
    const companyTimezone = date ? undefined : await loadCompanyTimezone(this.prisma);
    const targetDate = date
      ? this.parseIsoDate(date, 'date')
      : workDateInTimeZone(new Date(), companyTimezone!);

    await this.assertEmployeeExists(employeeId);

    const record = await this.prisma.employeeCompensation.findFirst({
      where: {
        employeeId,
        effectiveFrom: { lte: targetDate },
      },
      include: {
        employee: { select: { id: true, employeeNo: true, fullName: true, employmentType: true } },
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });

    const targetIso = this.isoDay(targetDate);
    let serialized: SerializedCompensation | null = record ? this.serialize(record) : null;
    if (serialized) {
      const [enriched] = await this.enrichWithAutoFields(employeeId, [serialized], targetIso);
      serialized = enriched;
    }

    return {
      employeeId,
      date: targetIso,
      compensation: serialized,
    };
  }

  private async assertEmployeeExists(
    employeeId: string,
  ): Promise<{ id: string; employmentType: 'FULL_TIME' | 'PART_TIME' }> {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      select: { id: true, employmentType: true },
    });
    if (!employee) {
      throw new NotFoundException('Không tìm thấy nhân viên');
    }
    return {
      id: employee.id,
      employmentType: employee.employmentType === 'PART_TIME' ? 'PART_TIME' : 'FULL_TIME',
    };
  }

  private async resolveDefaultSocialInsuranceEnabled(
    employmentType: 'FULL_TIME' | 'PART_TIME',
  ): Promise<boolean> {
    if (!this.prisma.employmentTypePolicy?.findUnique) {
      return false;
    }
    const policy = await this.prisma.employmentTypePolicy.findUnique({
      where: { employmentType },
      select: { socialInsuranceDefaultEnabled: true },
    });
    if (!policy) {
      return false;
    }
    return Boolean(policy.socialInsuranceDefaultEnabled);
  }

  private async resolveDefaultHoursPerWorkUnit(): Promise<number> {
    const settings = await this.prisma.payrollSettings?.findUnique({
      where: { id: 'default' },
      select: { defaultHoursPerWorkUnit: true },
    });
    const configured = settings ? Number(settings.defaultHoursPerWorkUnit) : NaN;
    return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_HOURS_PER_WORK_UNIT;
  }

  private validateNumericFields(values: {
    hourlyRate?: number;
    monthlySalary?: number;
    hoursPerWorkUnit?: number;
    seniorityAllowance?: number;
    responsibilityAllowance?: number;
    salesBonusRate?: number;
    spaBonusRate?: number;
    socialInsuranceSalary?: number;
  }) {
    const moneyFields: Array<[string, number | undefined]> = [
      ['hourlyRate', values.hourlyRate],
      ['monthlySalary', values.monthlySalary],
      ['seniorityAllowance', values.seniorityAllowance],
      ['responsibilityAllowance', values.responsibilityAllowance],
      ['socialInsuranceSalary', values.socialInsuranceSalary],
    ];
    for (const [field, value] of moneyFields) {
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
        throw new BadRequestException(`${field} phải lớn hơn hoặc bằng 0`);
      }
    }

    if (
      values.hoursPerWorkUnit !== undefined &&
      (!Number.isFinite(values.hoursPerWorkUnit) ||
        values.hoursPerWorkUnit <= 0 ||
        values.hoursPerWorkUnit > 24)
    ) {
      throw new BadRequestException('hoursPerWorkUnit phải lớn hơn 0 và không vượt quá 24');
    }

    const rateFields: Array<[string, number | undefined]> = [
      ['salesBonusRate', values.salesBonusRate],
      ['spaBonusRate', values.spaBonusRate],
    ];
    for (const [field, value] of rateFields) {
      if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 100)) {
        throw new BadRequestException(`${field} phải nằm trong khoảng từ 0 đến 100`);
      }
    }
  }

  private parseIsoDate(value: string, fieldName: string): Date {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new BadRequestException(`${fieldName} phải có định dạng YYYY-MM-DD`);
    }
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime()) || this.isoDay(parsed) !== value) {
      throw new BadRequestException(`${fieldName} không phải ngày hợp lệ`);
    }
    return parsed;
  }

  private isoDay(value: Date): string {
    return value.toISOString().slice(0, 10);
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }

  private serialize(record: CompensationRecord): SerializedCompensation {
    return {
      id: record.id,
      employeeId: record.employeeId,
      effectiveFrom: this.isoDay(record.effectiveFrom),
      hourlyRate: Number(record.hourlyRate),
      monthlySalary:
        record.monthlySalary !== null && record.monthlySalary !== undefined
          ? Number(record.monthlySalary)
          : null,
      hoursPerWorkUnit: Number(record.hoursPerWorkUnit),
      seniorityAllowance: Number(record.seniorityAllowance),
      responsibilityAllowance: Number(record.responsibilityAllowance),
      salesBonusRate: Number(record.salesBonusRate),
      spaBonusRate: Number(record.spaBonusRate),
      socialInsuranceApplies: record.socialInsuranceApplies,
      socialInsuranceSalary: Number(record.socialInsuranceSalary),
      note: repairUtf8Mojibake(record.note),
      createdBy: record.createdBy,
      createdAt: record.createdAt,
      ...(record.employee ? { employee: record.employee } : {}),
    };
  }

  private auditSnapshot(record: SerializedCompensation) {
    const { employee: _employee, ...snapshot } = record;
    return snapshot;
  }

  private async resolveEmployeeFixedShiftHours(employeeId: string): Promise<number | null> {
    if (typeof this.prisma.employeeWorkScheduleAssignment?.findFirst !== 'function') {
      return null;
    }
    const assignment = await this.prisma.employeeWorkScheduleAssignment.findFirst({
      where: { employeeId, effectiveTo: null },
      include: {
        workSchedule: {
          select: {
            startTime: true,
            endTime: true,
            secondStartTime: true,
            secondEndTime: true,
          },
        },
      },
      orderBy: [{ priority: 'desc' }, { effectiveFrom: 'desc' }],
    });
    return computeWorkScheduleHours(assignment?.workSchedule ?? null);
  }

  private async resolveAutoSeniority(
    employeeId: string,
    targetDateIso?: string,
  ): Promise<{ paidMonths: number; completedYears: number; seniorityAllowance: number } | null> {
    if (typeof this.prisma.employee?.findFirst !== 'function') {
      return null;
    }
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      select: {
        id: true,
        employmentType: true,
        workStatus: true,
        joinDate: true,
        exitDate: true,
        terminatedAt: true,
      },
    });
    if (!employee?.joinDate) {
      return null;
    }

    const employmentType = employee.employmentType === 'PART_TIME' ? 'PART_TIME' : 'FULL_TIME';
    const policyRow =
      typeof this.prisma.employmentTypePolicy?.findUnique === 'function'
        ? await this.prisma.employmentTypePolicy.findUnique({
            where: { employmentType },
            select: { seniorityAllowancePerYear: true },
          })
        : null;
    const seniorityAllowancePerYear = Number(policyRow?.seniorityAllowancePerYear ?? 0);

    const effectiveTargetIso =
      targetDateIso && /^\d{4}-\d{2}-\d{2}$/.test(targetDateIso)
        ? targetDateIso
        : this.isoDay(workDateInTimeZone(new Date(), await loadCompanyTimezone(this.prisma)));

    const [historyRows, payslipRows] = await Promise.all([
      typeof this.prisma.employmentHistory?.findMany === 'function'
        ? this.prisma.employmentHistory.findMany({
            where: { employeeId },
            select: { effectiveDate: true, changeType: true, changes: true },
            orderBy: [{ effectiveDate: 'asc' }, { createdAt: 'asc' }],
          })
        : Promise.resolve([]),
      typeof this.prisma.payslip?.findMany === 'function'
        ? this.prisma.payslip.findMany({
            where: {
              employeeId,
              status: { not: 'DRAFT' },
              payrollMonth: { lt: effectiveTargetIso.slice(0, 7) },
            },
            select: {
              payrollMonth: true,
              actualWorkUnits: true,
              totalHours: true,
              netPay: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const onLeaveIntervals = extractOnLeaveIntervalsFromHistory(historyRows, employee.workStatus);
    const unpaidPayslipMonths = new Set<string>();
    for (const p of payslipRows) {
      if (Number(p.actualWorkUnits) <= 0 && Number(p.totalHours) <= 0 && Number(p.netPay) <= 0) {
        unpaidPayslipMonths.add(p.payrollMonth);
      }
    }

    return computeSeniorityFromPaidMonths({
      joinDateIso: this.isoDay(employee.joinDate),
      targetDateIso: effectiveTargetIso,
      exitDateIso: employee.exitDate ? this.isoDay(employee.exitDate) : null,
      terminatedAtIso: employee.terminatedAt ? this.isoDay(employee.terminatedAt) : null,
      onLeaveIntervals,
      unpaidPayslipMonths,
      seniorityAllowancePerYear:
        Number.isFinite(seniorityAllowancePerYear) && seniorityAllowancePerYear > 0
          ? seniorityAllowancePerYear
          : 0,
    });
  }

  private async enrichWithAutoFields(
    employeeId: string,
    items: SerializedCompensation[],
    targetDateIso?: string,
  ): Promise<SerializedCompensation[]> {
    const [fixedShiftHours, autoSeniority] = await Promise.all([
      this.resolveEmployeeFixedShiftHours(employeeId),
      this.resolveAutoSeniority(employeeId, targetDateIso),
    ]);
    return items.map((item) => ({
      ...item,
      ...(fixedShiftHours !== null ? { hoursPerWorkUnit: fixedShiftHours } : {}),
      ...(autoSeniority !== null
        ? {
            seniorityAllowance: autoSeniority.seniorityAllowance,
            seniorityYears: autoSeniority.completedYears,
            paidMonths: autoSeniority.paidMonths,
          }
        : {}),
    }));
  }

  private async syncEmployeeSummaryFields(
    employeeId: string,
    basicSalary: number,
    spaBonusRate?: number,
  ): Promise<void> {
    if (typeof this.prisma.employee?.update !== 'function') return;
    try {
      await this.prisma.employee.update({
        where: { id: employeeId },
        data: {
          basicSalary: new Prisma.Decimal(basicSalary),
          ...(spaBonusRate !== undefined
            ? { spaBonusPercent: new Prisma.Decimal(spaBonusRate) }
            : {}),
        },
      });
    } catch {
      // Non-blocking legacy summary sync
    }
  }

  private async safeMarkDraftsFromMonth(
    employeeId: string,
    fromPayrollMonth: string,
    reason: string,
  ): Promise<void> {
    if (!this.payslipSync) return;
    try {
      await this.payslipSync.markDraftsFromMonth([employeeId], fromPayrollMonth, reason);
    } catch (error) {
      this.logger.warn(
        `CompensationService payslip sync failed (${reason}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
