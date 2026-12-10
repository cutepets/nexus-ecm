import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@nexus/database';
import {
  DEFAULT_COMPANY_TIMEZONE,
  isoDateInTimeZone,
  loadCompanyTimezone,
  resolveSafeTimezone,
  workDateFromIsoDate,
} from '../../../common/utils/company-time';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { DIRECTOR_CHECK_EMPLOYEE_SELECT, isDirectorEmployee } from '../payroll-director.util';
import { buildCarryoverAutoReason, computePreviousPeriodCarryover } from './payslip-carryover.util';
import type {
  PayslipCompensationSliceSnapshot,
  PayslipCompensationSnapshot,
} from './payslip-engine.types';

const PAYROLL_TIMEZONE = DEFAULT_COMPANY_TIMEZONE;
const PAYROLL_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
const DEFAULT_HOURS_PER_WORK_UNIT = 5;
const DEFAULT_PROBATION_RATE = 80;
const DEFAULT_SOCIAL_INSURANCE_RATE = 10.5;
const MAX_RANGE_MONTHS = 60;

export interface EnsureDraftResult {
  created: boolean;
  payslipId: string | null;
  markedDirty: boolean;
}

/**
 * Coordinates automatic DRAFT payslip creation, atomic dirty-marking for
 * background recalculation, and edit-locks for confirmed/paid payroll months.
 *
 * All event-hook methods (`ensureDraft`, `markNeedsRecalc`, `markAllDraftsDirty`,
 * `markDraftsForEmployees`, `markDraftsFromMonth`) catch internal errors and log
 * warnings so upstream attendance/leave/roster/HR flows are never disrupted.
 */
@Injectable()
export class PayslipSyncService {
  private readonly logger = new Logger(PayslipSyncService.name);

  constructor(private readonly prisma: PrismaService) {}

  async resolveCompanyTimezone(): Promise<string> {
    return loadCompanyTimezone(this.prisma);
  }

  payrollMonthFromDate(date: Date | string, timeZone: string = PAYROLL_TIMEZONE): string {
    const safeTz = resolveSafeTimezone(timeZone);
    if (typeof date === 'string') {
      const trimmed = date.trim();
      if (PAYROLL_MONTH_REGEX.test(trimmed)) return trimmed;
      if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 7);
      const parsed = new Date(trimmed);
      if (!Number.isNaN(parsed.getTime())) {
        return isoDateInTimeZone(parsed, safeTz).slice(0, 7);
      }
      return '';
    }
    return isoDateInTimeZone(date, safeTz).slice(0, 7);
  }

  payrollMonthsInRange(
    startDate: Date | string,
    endDate: Date | string,
    timeZone: string = PAYROLL_TIMEZONE,
  ): string[] {
    const safeTz = resolveSafeTimezone(timeZone);
    const startMonth = this.payrollMonthFromDate(startDate, safeTz);
    const endMonth = this.payrollMonthFromDate(endDate, safeTz);
    if (!PAYROLL_MONTH_REGEX.test(startMonth) || !PAYROLL_MONTH_REGEX.test(endMonth)) {
      return [];
    }
    if (startMonth > endMonth) return [];

    const [startYear, startM] = startMonth.split('-').map(Number);
    const [endYear, endM] = endMonth.split('-').map(Number);
    const months: string[] = [];
    let y = startYear;
    let m = startM;

    while ((y < endYear || (y === endYear && m <= endM)) && months.length < MAX_RANGE_MONTHS) {
      months.push(`${y}-${String(m).padStart(2, '0')}`);
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    return months;
  }

  /**
   * Idempotently ensures a DRAFT payslip exists for `(employeeId, payrollMonth)`.
   * - Concurrency-safe via unique constraint `(employeeId, payrollMonth)` (`P2002` recovery).
   * - Snapshots employee/branch/latest compensation at creation time.
   * - Carries over signed balance (`Nợ/Dư kỳ trước`: `< 0` nợ, `> 0` dư chưa trả) from
   *   previous month's `PENDING_CONFIRM`/`PAID` payslip into `previousDebt` (`AUTO` row in `payslip_inputs`).
   * - Marks `needsRecalc = true`, `dirtySince = NOW()`, `recalcUpdatedAt = NOW()`,
   *   `recalcVersion = 1`, and appends `PayslipHistory` (`CREATED`).
   * - If a `DRAFT` already exists, transitions to `markNeedsRecalc`.
   */
  async ensureDraft(
    employeeId: string,
    payrollMonth: string,
    reason?: string,
  ): Promise<EnsureDraftResult> {
    if (!employeeId || !PAYROLL_MONTH_REGEX.test(payrollMonth)) {
      this.logger.warn(
        `Skipping ensureDraft due to invalid arguments: employeeId="${employeeId}", payrollMonth="${payrollMonth}"`,
      );
      return { created: false, payslipId: null, markedDirty: false };
    }

    try {
      const existing = await this.prisma.payslip.findUnique({
        where: { employeeId_payrollMonth: { employeeId, payrollMonth } },
        select: {
          id: true,
          status: true,
          employee: { select: DIRECTOR_CHECK_EMPLOYEE_SELECT },
        },
      });

      if (existing) {
        if (isDirectorEmployee(existing.employee)) {
          return { created: false, payslipId: null, markedDirty: false };
        }
        if (existing.status === 'DRAFT') {
          await this.markNeedsRecalc([employeeId], [payrollMonth], reason);
          return { created: false, payslipId: existing.id, markedDirty: true };
        }
        return { created: false, payslipId: existing.id, markedDirty: false };
      }

      const { monthDays, monthEndIso, previousMonth } = this.getMonthBoundaries(payrollMonth);
      const monthEndDb = workDateFromIsoDate(monthEndIso);

      const [employee, settings, latestComp, previousPayslip, activeAdvances] = await Promise.all([
        this.prisma.employee.findFirst({
          where: { id: employeeId, deletedAt: null },
          select: {
            id: true,
            employeeNo: true,
            fullName: true,
            jobTitle: true,
            employmentType: true,
            primaryBranchId: true,
            primaryBranch: { select: { id: true, name: true } },
            position: { select: { title: true } },
            user: {
              select: {
                roles: {
                  select: {
                    role: { select: { code: true, name: true } },
                  },
                },
              },
            },
          },
        }),
        this.prisma.payrollSettings?.findUnique
          ? this.prisma.payrollSettings.findUnique({
              where: { id: 'default' },
              select: {
                defaultHoursPerWorkUnit: true,
                probationRate: true,
                socialInsuranceRate: true,
              },
            })
          : Promise.resolve(null),
        this.prisma.employeeCompensation?.findFirst
          ? this.prisma.employeeCompensation.findFirst({
              where: {
                employeeId,
                effectiveFrom: { lte: monthEndDb },
              },
              orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
            })
          : Promise.resolve(null),
        this.prisma.payslip.findUnique({
          where: {
            employeeId_payrollMonth: {
              employeeId,
              payrollMonth: previousMonth,
            },
          },
          select: { status: true, netPay: true, paidAmount: true },
        }),
        this.prisma.salaryAdvance?.findMany
          ? this.prisma.salaryAdvance.findMany({
              where: {
                employeeId,
                payrollMonth,
                status: 'ACTIVE',
              },
              orderBy: [{ advanceDate: 'asc' }, { createdAt: 'asc' }],
              select: {
                id: true,
                amount: true,
                reason: true,
                advanceDate: true,
                createdById: true,
              },
            })
          : Promise.resolve([]),
      ]);

      if (!employee) {
        this.logger.warn(
          `Cannot ensure draft payslip: employee "${employeeId}" not found or deleted`,
        );
        return { created: false, payslipId: null, markedDirty: false };
      }

      if (isDirectorEmployee(employee)) {
        return { created: false, payslipId: null, markedDirty: false };
      }

      const defaultHoursPerWorkUnit =
        settings && Number(settings.defaultHoursPerWorkUnit) > 0
          ? Number(settings.defaultHoursPerWorkUnit)
          : DEFAULT_HOURS_PER_WORK_UNIT;
      const hoursPerWorkUnit =
        latestComp && Number(latestComp.hoursPerWorkUnit) > 0
          ? Number(latestComp.hoursPerWorkUnit)
          : defaultHoursPerWorkUnit;
      const probationRate = settings ? Number(settings.probationRate) : DEFAULT_PROBATION_RATE;
      const socialInsuranceRate = settings
        ? Number(settings.socialInsuranceRate)
        : DEFAULT_SOCIAL_INSURANCE_RATE;

      const hourlyRate = latestComp ? Number(latestComp.hourlyRate) : 0;
      const baseSalary = Math.round(hourlyRate * hoursPerWorkUnit * monthDays);
      const seniorityAllowance = latestComp ? Number(latestComp.seniorityAllowance) : 0;
      const responsibilityAllowance = latestComp ? Number(latestComp.responsibilityAllowance) : 0;
      const totalBaseSalary = baseSalary + seniorityAllowance + responsibilityAllowance;
      const salesBonusRate = latestComp ? Number(latestComp.salesBonusRate) : 0;
      const spaBonusRate = latestComp ? Number(latestComp.spaBonusRate) : 0;
      const socialInsuranceApplies = latestComp?.socialInsuranceApplies ?? false;
      const socialInsuranceSalary = latestComp ? Number(latestComp.socialInsuranceSalary) : 0;

      const latestSlice: PayslipCompensationSliceSnapshot | null = latestComp
        ? {
            id: latestComp.id,
            effectiveFrom: latestComp.effectiveFrom.toISOString().slice(0, 10),
            hourlyRate,
            hoursPerWorkUnit,
            seniorityAllowance,
            responsibilityAllowance,
            salesBonusRate,
            spaBonusRate,
            socialInsuranceApplies,
            socialInsuranceSalary,
          }
        : null;

      const compensationSnapshot: PayslipCompensationSnapshot = {
        latest: latestSlice,
        effectiveSlices: latestSlice ? [latestSlice] : [],
        segments: [],
      };

      const autoPreviousBalance = computePreviousPeriodCarryover(previousPayslip);
      const initialAdvanceDeduction = (activeAdvances ?? []).reduce(
        (sum, adv) => sum + Math.round(Number(adv.amount) || 0),
        0,
      );

      const now = new Date();
      const idLabel = `${this.shortMonthCode(payrollMonth)}.${employee.employeeNo}`;

      try {
        const created = await this.prisma.payslip.create({
          data: {
            idLabel,
            payrollMonth,
            employeeId: employee.id,
            branchId: employee.primaryBranchId,
            employeeNoSnapshot: employee.employeeNo,
            fullNameSnapshot: employee.fullName,
            employmentTypeSnapshot: employee.employmentType,
            branchNameSnapshot: employee.primaryBranch?.name ?? null,
            status: 'DRAFT',
            hoursPerWorkUnit: new Prisma.Decimal(hoursPerWorkUnit),
            standardWorkUnits: monthDays,
            probationRate: new Prisma.Decimal(probationRate),
            hourlyRate: new Prisma.Decimal(hourlyRate),
            baseSalary: new Prisma.Decimal(baseSalary),
            seniorityAllowance: new Prisma.Decimal(seniorityAllowance),
            responsibilityAllowance: new Prisma.Decimal(responsibilityAllowance),
            totalBaseSalary: new Prisma.Decimal(totalBaseSalary),
            salesBonusRate: new Prisma.Decimal(salesBonusRate),
            spaBonusRate: new Prisma.Decimal(spaBonusRate),
            socialInsuranceApplies,
            socialInsuranceSalary: new Prisma.Decimal(socialInsuranceSalary),
            socialInsuranceRate: new Prisma.Decimal(socialInsuranceRate),
            ...(initialAdvanceDeduction > 0
              ? { advanceDeduction: new Prisma.Decimal(initialAdvanceDeduction) }
              : {}),
            previousDebt: new Prisma.Decimal(autoPreviousBalance),
            compensationSnapshot: compensationSnapshot as unknown as Prisma.InputJsonValue,
            needsRecalc: true,
            dirtySince: now,
            recalcUpdatedAt: now,
            recalcVersion: 1,
            ...(autoPreviousBalance !== 0
              ? {
                  inputs: {
                    create: {
                      fieldKey: 'previousDebt',
                      numericValue: new Prisma.Decimal(autoPreviousBalance),
                      source: 'AUTO',
                      reason: buildCarryoverAutoReason(autoPreviousBalance, previousMonth),
                    },
                  },
                }
              : {}),
            ...(activeAdvances && activeAdvances.length > 0
              ? {
                  lineItems: {
                    create: activeAdvances.map((adv, idx) => ({
                      type: 'SALARY_ADVANCE' as const,
                      salaryAdvanceId: adv.id,
                      amount: Math.round(Number(adv.amount)),
                      reason: adv.reason,
                      advanceDate: adv.advanceDate,
                      sortOrder: idx,
                      createdById: adv.createdById ?? null,
                      updatedById: adv.createdById ?? null,
                    })),
                  },
                }
              : {}),
            histories: {
              create: {
                action: 'CREATED',
                fromStatus: null,
                toStatus: 'DRAFT',
                reason: reason ?? 'Tự tạo phiếu lương khi phát sinh chấm công đầu tháng',
                metadata: {
                  reason: reason ?? null,
                  autoPreviousDebt: autoPreviousBalance,
                  autoPreviousBalance,
                  previousMonth: autoPreviousBalance !== 0 ? previousMonth : null,
                  syncedSalaryAdvanceCount: activeAdvances?.length ?? 0,
                } as Prisma.InputJsonValue,
              },
            },
          },
          select: { id: true },
        });
        if (activeAdvances && activeAdvances.length > 0 && this.prisma.salaryAdvance?.updateMany) {
          await this.prisma.salaryAdvance.updateMany({
            where: { id: { in: activeAdvances.map((adv) => adv.id) } },
            data: { payslipId: created.id },
          });
        }
        return { created: true, payslipId: created.id, markedDirty: true };
      } catch (createError) {
        if (!this.isUniqueConstraintError(createError)) {
          throw createError;
        }
        const raced = await this.prisma.payslip.findUnique({
          where: { employeeId_payrollMonth: { employeeId, payrollMonth } },
          select: { id: true, status: true },
        });
        if (raced?.status === 'DRAFT') {
          await this.markNeedsRecalc([employeeId], [payrollMonth], reason);
          return { created: false, payslipId: raced.id, markedDirty: true };
        }
        return {
          created: false,
          payslipId: raced?.id ?? null,
          markedDirty: false,
        };
      }
    } catch (error) {
      this.logger.warn(
        `PayslipSyncService.ensureDraft failed for employee="${employeeId}" month="${payrollMonth}" (${reason ?? 'no-reason'}): ${error instanceof Error ? error.message : String(error)}`,
      );
      return { created: false, payslipId: null, markedDirty: false };
    }
  }

  /**
   * Atomically marks matching `DRAFT` payslips dirty for background recalculation.
   * Never touches `PENDING_CONFIRM` or `PAID` payslips.
   */
  async markNeedsRecalc(
    employeeIds: string[],
    payrollMonths: string[],
    reason?: string,
  ): Promise<number> {
    const uniqueEmployeeIds = [...new Set(employeeIds.filter(Boolean))];
    const uniqueMonths = [...new Set(payrollMonths.filter((m) => PAYROLL_MONTH_REGEX.test(m)))];
    if (uniqueEmployeeIds.length === 0 || uniqueMonths.length === 0) {
      return 0;
    }

    try {
      const now = new Date();
      const updated = await this.prisma.$executeRaw`
        UPDATE "payslips"
        SET "needsRecalc" = true,
            "dirtySince" = COALESCE("dirtySince", ${now}),
            "recalcUpdatedAt" = ${now},
            "recalcVersion" = "recalcVersion" + 1,
            "updatedAt" = ${now}
        WHERE "status" = 'DRAFT'::"PayslipStatus"
          AND "employeeId" = ANY(${uniqueEmployeeIds}::text[])
          AND "payrollMonth" = ANY(${uniqueMonths}::text[])
      `;
      return Number(updated ?? 0);
    } catch (error) {
      this.logger.warn(
        `PayslipSyncService.markNeedsRecalc failed (${reason ?? 'no-reason'}): ${error instanceof Error ? error.message : String(error)}`,
      );
      return 0;
    }
  }

  /**
   * Atomically marks all `DRAFT` payslips dirty for the given payroll months (`YYYY-MM`).
   * Used when company holidays change for specific month(s).
   */
  async markDraftsForMonths(payrollMonths: string[], reason?: string): Promise<number> {
    const uniqueMonths = [...new Set(payrollMonths.filter((m) => PAYROLL_MONTH_REGEX.test(m)))];
    if (uniqueMonths.length === 0) {
      return 0;
    }

    try {
      const now = new Date();
      const updated = await this.prisma.$executeRaw`
        UPDATE "payslips"
        SET "needsRecalc" = true,
            "dirtySince" = COALESCE("dirtySince", ${now}),
            "recalcUpdatedAt" = ${now},
            "recalcVersion" = "recalcVersion" + 1,
            "updatedAt" = ${now}
        WHERE "status" = 'DRAFT'::"PayslipStatus"
          AND "payrollMonth" = ANY(${uniqueMonths}::text[])
      `;
      return Number(updated ?? 0);
    } catch (error) {
      this.logger.warn(
        `PayslipSyncService.markDraftsForMonths failed (${reason ?? 'no-reason'}): ${error instanceof Error ? error.message : String(error)}`,
      );
      return 0;
    }
  }

  /**
   * Atomically marks all `DRAFT` payslips dirty across all employees and months.
   * Used when global `PayrollSettings` or `CompanySetting` payroll fields change.
   */
  async markAllDraftsDirty(reason?: string): Promise<number> {
    try {
      const now = new Date();
      const updated = await this.prisma.$executeRaw`
        UPDATE "payslips"
        SET "needsRecalc" = true,
            "dirtySince" = COALESCE("dirtySince", ${now}),
            "recalcUpdatedAt" = ${now},
            "recalcVersion" = "recalcVersion" + 1,
            "updatedAt" = ${now}
        WHERE "status" = 'DRAFT'::"PayslipStatus"
      `;
      return Number(updated ?? 0);
    } catch (error) {
      this.logger.warn(
        `PayslipSyncService.markAllDraftsDirty failed (${reason ?? 'no-reason'}): ${error instanceof Error ? error.message : String(error)}`,
      );
      return 0;
    }
  }

  /**
   * Atomically marks all `DRAFT` payslips for the given employees dirty.
   */
  async markDraftsForEmployees(employeeIds: string[], reason?: string): Promise<number> {
    const uniqueEmployeeIds = [...new Set(employeeIds.filter(Boolean))];
    if (uniqueEmployeeIds.length === 0) {
      return 0;
    }

    try {
      const now = new Date();
      const updated = await this.prisma.$executeRaw`
        UPDATE "payslips"
        SET "needsRecalc" = true,
            "dirtySince" = COALESCE("dirtySince", ${now}),
            "recalcUpdatedAt" = ${now},
            "recalcVersion" = "recalcVersion" + 1,
            "updatedAt" = ${now}
        WHERE "status" = 'DRAFT'::"PayslipStatus"
          AND "employeeId" = ANY(${uniqueEmployeeIds}::text[])
      `;
      return Number(updated ?? 0);
    } catch (error) {
      this.logger.warn(
        `PayslipSyncService.markDraftsForEmployees failed (${reason ?? 'no-reason'}): ${error instanceof Error ? error.message : String(error)}`,
      );
      return 0;
    }
  }

  /**
   * Atomically marks `DRAFT` payslips for the given employees whose `payrollMonth >= fromPayrollMonth`.
   */
  async markDraftsFromMonth(
    employeeIds: string[],
    fromPayrollMonth: string,
    reason?: string,
  ): Promise<number> {
    const uniqueEmployeeIds = [...new Set(employeeIds.filter(Boolean))];
    if (uniqueEmployeeIds.length === 0 || !PAYROLL_MONTH_REGEX.test(fromPayrollMonth)) {
      return 0;
    }

    try {
      const now = new Date();
      const updated = await this.prisma.$executeRaw`
        UPDATE "payslips"
        SET "needsRecalc" = true,
            "dirtySince" = COALESCE("dirtySince", ${now}),
            "recalcUpdatedAt" = ${now},
            "recalcVersion" = "recalcVersion" + 1,
            "updatedAt" = ${now}
        WHERE "status" = 'DRAFT'::"PayslipStatus"
          AND "employeeId" = ANY(${uniqueEmployeeIds}::text[])
          AND "payrollMonth" >= ${fromPayrollMonth}
      `;
      return Number(updated ?? 0);
    } catch (error) {
      this.logger.warn(
        `PayslipSyncService.markDraftsFromMonth failed (${reason ?? 'no-reason'}): ${error instanceof Error ? error.message : String(error)}`,
      );
      return 0;
    }
  }

  /**
   * Guard: throws `ConflictException` (409) if any employee in `employeeIds`
   * already has a `Payslip` in `payrollMonth` whose status is not `DRAFT`
   * (`PENDING_CONFIRM` or `PAID`).
   */
  async assertPayrollMonthEditableForEmployees(
    payrollMonth: string,
    employeeIds: string[],
  ): Promise<void> {
    await this.assertPayrollMonthsEditableForEmployees([payrollMonth], employeeIds);
  }

  /**
   * Guard across multiple payroll months (e.g. a leave request spanning month boundary).
   */
  async assertPayrollMonthsEditableForEmployees(
    payrollMonths: string[],
    employeeIds: string[],
  ): Promise<void> {
    const uniqueMonths = [...new Set(payrollMonths.filter((m) => PAYROLL_MONTH_REGEX.test(m)))];
    const uniqueEmployeeIds = [...new Set(employeeIds.filter(Boolean))];
    if (uniqueMonths.length === 0 || uniqueEmployeeIds.length === 0) {
      return;
    }

    if (this.prisma.payrollPeriod?.findFirst) {
      const lockedPeriod = await this.prisma.payrollPeriod.findFirst({
        where: {
          payrollMonth: uniqueMonths.length === 1 ? uniqueMonths[0] : { in: uniqueMonths },
          status: 'LOCKED',
        },
        select: { payrollMonth: true },
      });
      if (lockedPeriod) {
        throw new ConflictException(
          `Kỳ lương tháng ${lockedPeriod.payrollMonth} đã khóa (LOCKED); vui lòng mở khóa kỳ lương trước khi chỉnh sửa.`,
        );
      }
    }

    const locked = await this.prisma.payslip.findFirst({
      where: {
        payrollMonth: uniqueMonths.length === 1 ? uniqueMonths[0] : { in: uniqueMonths },
        employeeId: { in: uniqueEmployeeIds },
        status: { not: 'DRAFT' },
      },
      select: {
        id: true,
        payrollMonth: true,
        status: true,
        fullNameSnapshot: true,
        employeeNoSnapshot: true,
      },
    });

    if (locked) {
      const statusLabelMap: Record<string, string> = {
        PENDING_CONFIRM: 'đã chốt chờ xác nhận',
        CONFIRMED: 'đã được xác nhận',
        PAID: 'đã thanh toán',
        DEBT: 'đã chốt ghi nợ',
        NOT_PAID: 'đã đánh dấu không thanh toán',
      };
      const statusLabel = statusLabelMap[locked.status] ?? locked.status;
      throw new ConflictException(
        `Phiếu lương tháng ${locked.payrollMonth} của nhân viên ${locked.fullNameSnapshot} (${locked.employeeNoSnapshot}) ${statusLabel}; vui lòng mở lại phiếu lương về Dự tính trước khi chỉnh sửa.`,
      );
    }
  }

  private getMonthBoundaries(payrollMonth: string) {
    const [year, month] = payrollMonth.split('-').map(Number);
    const monthDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthEndIso = `${year}-${String(month).padStart(2, '0')}-${String(monthDays).padStart(2, '0')}`;
    const prevDate = new Date(Date.UTC(year, month - 2, 1));
    const previousMonth = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}`;
    return { monthDays, monthEndIso, previousMonth };
  }

  private shortMonthCode(payrollMonth: string): string {
    const [year, month] = payrollMonth.split('-');
    return `${year.slice(-2)}${month}`;
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }
}
