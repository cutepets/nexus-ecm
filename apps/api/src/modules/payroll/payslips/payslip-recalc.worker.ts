import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@nexus/database';
import {
  isoDateInTimeZone,
  loadCompanyTimezone,
  workDateFromIsoDate,
  zonedDateParts,
} from '../../../common/utils/company-time';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { buildExcludeDirectorEmployeeWhere } from '../payroll-director.util';
import { PayslipCalculationEngine } from './payslip-calculation.engine';
import type { PayslipCalculationResult } from './payslip-engine.types';
import { PayslipSyncService } from './payslip-sync.service';
import { applySpaRevenue } from './spa-revenue.util';

const DEFAULT_INTERVAL_MS = 30_000;
const DEBOUNCE_MS = 30_000;
const ANTI_STARVATION_MS = 2 * 60_000;
const LOCK_TIMEOUT_MS = 5 * 60_000;
const DEFAULT_BATCH_LIMIT = 20;
const NIGHTLY_SWEEP_HOUR_VN = 1;

export interface ProcessOnceOptions {
  limit?: number;
  now?: Date;
  ignoreDebounce?: boolean;
}

export interface ProcessOnceSummary {
  processed: number;
  succeeded: number;
  failed: number;
  skipped: boolean;
}

export interface NightlySweepSummary {
  ran: boolean;
  dateKey: string;
  months: string[];
  ensured: number;
  recalculated: number;
}

/**
 * Background worker that recalculates dirty `DRAFT` payslips and performs a
 * nightly reconciliation sweep (`>= 01:00` Asia/Ho_Chi_Minh, max once/day).
 *
 * Follows the `StorageCleanupService` lifecycle pattern:
 * - Periodic `setInterval` (30s default) with `.unref()`
 * - Disabled when `process.env.PAYSLIP_WORKER_ENABLED === 'false'`
 * - Debounce (30s) + anti-starvation (2m)
 * - Atomic lock claim (5m lease) + CAS on `recalcVersion`
 * - Never overwrites `MANUAL` `PayslipInput` entries or non-`DRAFT` payslips
 */
@Injectable()
export class PayslipRecalcWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PayslipRecalcWorkerService.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  private nightlySweepRunning = false;
  private lastNightlySweepDateKey: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: PayslipCalculationEngine,
    private readonly payslipSync: PayslipSyncService,
  ) {}

  onModuleInit() {
    if (process.env.PAYSLIP_WORKER_ENABLED === 'false') {
      this.logger.log('PayslipRecalcWorkerService disabled via PAYSLIP_WORKER_ENABLED=false');
      return;
    }

    const configured = Number(process.env.PAYSLIP_WORKER_INTERVAL_MS ?? DEFAULT_INTERVAL_MS);
    const interval =
      Number.isFinite(configured) && configured >= 5_000 ? configured : DEFAULT_INTERVAL_MS;

    this.timer = setInterval(() => {
      void this.runCycle().catch((error: unknown) => {
        this.logger.warn(
          `Payslip recalculation cycle failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }, interval);
    this.timer.unref();

    this.logger.log(
      `PayslipRecalcWorkerService started (interval=${interval}ms, dynamic company timezone)`,
    );

    void this.processOnce().catch((error: unknown) => {
      this.logger.warn(
        `Initial payslip recalculation pass failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async runCycle(now = new Date()): Promise<{
    nightly: NightlySweepSummary;
    recalc: ProcessOnceSummary;
  }> {
    const nightly = await this.maybeRunNightlySweep(now);
    const recalc = await this.processOnce({ now });
    return { nightly, recalc };
  }

  /**
   * Claims and recalculates eligible `DRAFT` payslips with `needsRecalc = true`.
   * Debounce: `recalcUpdatedAt <= now - 30s` OR `dirtySince <= now - 2m`
   * (unless `ignoreDebounce = true`).
   * Atomic claim: `recalcLockedAt IS NULL OR recalcLockedAt < now - 5m`.
   * CAS: clears `needsRecalc = false, dirtySince = NULL` ONLY when
   * `recalcVersion` still equals the claimed version.
   */
  async processOnce(options?: ProcessOnceOptions): Promise<ProcessOnceSummary> {
    if (this.running) {
      return { processed: 0, succeeded: 0, failed: 0, skipped: true };
    }
    this.running = true;

    try {
      const now = options?.now ?? new Date();
      const limit = options?.limit ?? DEFAULT_BATCH_LIMIT;
      const ignoreDebounce = options?.ignoreDebounce ?? false;
      const debounceCutoff = new Date(now.getTime() - DEBOUNCE_MS);
      const antiStarvationCutoff = new Date(now.getTime() - ANTI_STARVATION_MS);
      const staleLockCutoff = new Date(now.getTime() - LOCK_TIMEOUT_MS);

      const andFilters: Prisma.PayslipWhereInput[] = [
        {
          OR: [{ recalcLockedAt: null }, { recalcLockedAt: { lt: staleLockCutoff } }],
        },
      ];

      if (!ignoreDebounce) {
        andFilters.push({
          OR: [
            { recalcUpdatedAt: null },
            { recalcUpdatedAt: { lte: debounceCutoff } },
            { dirtySince: { lte: antiStarvationCutoff } },
          ],
        });
      }

      const candidates = await this.prisma.payslip.findMany({
        where: {
          status: 'DRAFT',
          needsRecalc: true,
          employee: buildExcludeDirectorEmployeeWhere(),
          AND: andFilters,
        },
        select: {
          id: true,
          employeeId: true,
          payrollMonth: true,
          recalcVersion: true,
          calculatedAt: true,
          totalHours: true,
          actualWorkUnits: true,
          salaryByWorkUnits: true,
          probationPay: true,
          officialPay: true,
          totalBonus: true,
          grossPay: true,
          totalDeductions: true,
          previousDebt: true,
          netPay: true,
        },
        orderBy: [{ dirtySince: 'asc' }, { recalcUpdatedAt: 'asc' }, { id: 'asc' }],
        take: limit,
      });

      let processed = 0;
      let succeeded = 0;
      let failed = 0;

      for (const candidate of candidates) {
        const claimedAt = new Date();
        const claimStaleCutoff = new Date(claimedAt.getTime() - LOCK_TIMEOUT_MS);
        const claimed = await this.prisma.payslip.updateMany({
          where: {
            id: candidate.id,
            status: 'DRAFT',
            needsRecalc: true,
            recalcVersion: candidate.recalcVersion,
            OR: [{ recalcLockedAt: null }, { recalcLockedAt: { lt: claimStaleCutoff } }],
          },
          data: {
            recalcLockedAt: claimedAt,
          },
        });

        if (!claimed.count) {
          continue;
        }

        processed += 1;
        const claimedVersion = candidate.recalcVersion;

        try {
          // Phiếu mới tạo nhận doanh số Spa đã đến trước đó.
          await applySpaRevenue(this.prisma, candidate.employeeId, candidate.payrollMonth);
          const result = await this.engine.calculateForEmployeeMonth(
            candidate.employeeId,
            candidate.payrollMonth,
            { payslipId: candidate.id },
          );

          const finishedAt = new Date();
          const computedData = this.buildComputedUpdateData(result, finishedAt);

          // CAS: only clear needsRecalc & dirtySince if no newer event bumped recalcVersion
          const casUpdated = await this.prisma.payslip.updateMany({
            where: {
              id: candidate.id,
              status: 'DRAFT',
              recalcVersion: claimedVersion,
            },
            data: {
              ...computedData,
              needsRecalc: false,
              dirtySince: null,
              recalcLockedAt: null,
              recalcError: null,
            },
          });

          let persisted = casUpdated.count > 0;
          let stillDirty = false;

          if (!persisted) {
            // A concurrent event incremented recalcVersion during computation.
            // Persist fresh calculation & release lock, while keeping needsRecalc = true.
            const fallbackUpdated = await this.prisma.payslip.updateMany({
              where: {
                id: candidate.id,
                status: 'DRAFT',
              },
              data: {
                ...computedData,
                recalcLockedAt: null,
                recalcError: null,
              },
            });
            persisted = fallbackUpdated.count > 0;
            stillDirty = persisted;
          }

          if (persisted && this.hasMeaningfulChange(candidate, result)) {
            await this.prisma.payslipHistory.create({
              data: {
                payslipId: candidate.id,
                action: 'RECALCULATED',
                fromStatus: 'DRAFT',
                toStatus: 'DRAFT',
                beforeValue: {
                  totalHours: Number(candidate.totalHours),
                  actualWorkUnits: Number(candidate.actualWorkUnits),
                  salaryByWorkUnits: Number(candidate.salaryByWorkUnits),
                  probationPay: Number(candidate.probationPay),
                  officialPay: Number(candidate.officialPay),
                  totalBonus: Number(candidate.totalBonus),
                  grossPay: Number(candidate.grossPay),
                  totalDeductions: Number(candidate.totalDeductions),
                  previousDebt: Number(candidate.previousDebt),
                  netPay: Number(candidate.netPay),
                } as Prisma.InputJsonValue,
                afterValue: {
                  totalHours: result.totalHours,
                  actualWorkUnits: result.actualWorkUnits,
                  salaryByWorkUnits: result.salaryByWorkUnits,
                  probationPay: result.probationPay,
                  officialPay: result.officialPay,
                  totalBonus: result.totalBonus,
                  grossPay: result.grossPay,
                  totalDeductions: result.totalDeductions,
                  previousDebt: result.previousDebt,
                  netPay: result.netPay,
                } as Prisma.InputJsonValue,
                metadata: {
                  claimedVersion,
                  stillDirty,
                  warningCount: result.warnings.length,
                } as Prisma.InputJsonValue,
              },
            });
          }

          succeeded += 1;
        } catch (error) {
          failed += 1;
          const message = error instanceof Error ? error.message : String(error);
          this.logger.warn(
            `Payslip recalculation failed for payslip=${candidate.id} (${candidate.employeeId}/${candidate.payrollMonth}): ${message}`,
          );
          await this.prisma.payslip.updateMany({
            where: {
              id: candidate.id,
              status: 'DRAFT',
            },
            data: {
              recalcLockedAt: null,
              recalcError: message.slice(0, 1000),
            },
          });
        }
      }

      return { processed, succeeded, failed, skipped: false };
    } finally {
      this.running = false;
    }
  }

  /**
   * Nightly reconciliation sweep at >= 01:00 Asia/Ho_Chi_Minh (at most once per VN day).
   * - Scans current month (plus previous month until its payroll period is locked) for employees
   *   with attendance (`checkInAt != null` or `approvalStatus = 'APPROVED'`) who
   *   do not yet have a payslip, calling `ensureDraft`.
   * - Then triggers recalculation for dirty DRAFT payslips.
   */
  async maybeRunNightlySweep(now = new Date()): Promise<NightlySweepSummary> {
    const companyTimezone = await loadCompanyTimezone(this.prisma);
    const { year, month, day, hour } = zonedDateParts(now, companyTimezone);
    const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    if (
      hour < NIGHTLY_SWEEP_HOUR_VN ||
      this.lastNightlySweepDateKey === dateKey ||
      this.nightlySweepRunning
    ) {
      return { ran: false, dateKey, months: [], ensured: 0, recalculated: 0 };
    }

    this.nightlySweepRunning = true;
    try {
      const currentMonth = `${year}-${String(month).padStart(2, '0')}`;
      const months = [currentMonth];
      const prevDate = new Date(Date.UTC(year, month - 2, 1));
      const prevMonth = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}`;
      const prevPeriod = await this.prisma.payrollPeriod.findUnique({
        where: { payrollMonth: prevMonth },
        select: { status: true },
      });
      if (prevPeriod?.status !== 'LOCKED') months.push(prevMonth);

      let ensured = 0;

      for (const targetMonth of months) {
        const { monthStartDb, monthEndDb } = this.monthRangeDb(targetMonth);
        const [attendanceRows, approvedCorrections, approvedExceptions] = await Promise.all([
          this.prisma.attendance.findMany({
            where: {
              workDate: { gte: monthStartDb, lte: monthEndDb },
              OR: [{ checkInAt: { not: null } }, { approvalStatus: 'APPROVED' }],
              employee: { deletedAt: null },
            },
            select: { employeeId: true },
            distinct: ['employeeId'],
          }),
          typeof this.prisma.attendanceCorrectionRequest?.findMany === 'function'
            ? this.prisma.attendanceCorrectionRequest.findMany({
                where: {
                  workDate: { gte: monthStartDb, lte: monthEndDb },
                  status: 'APPROVED',
                  employee: { deletedAt: null },
                },
                select: { employeeId: true },
                distinct: ['employeeId'],
              })
            : Promise.resolve([]),
          typeof this.prisma.attendanceExceptionRequest?.findMany === 'function'
            ? this.prisma.attendanceExceptionRequest.findMany({
                where: {
                  workDate: { gte: monthStartDb, lte: monthEndDb },
                  status: 'APPROVED',
                  employee: { deletedAt: null },
                },
                select: { employeeId: true, targetEmployeeId: true },
              })
            : Promise.resolve([]),
        ]);

        const employeeIds = [
          ...new Set([
            ...attendanceRows.map((row) => row.employeeId),
            ...approvedCorrections.map((row) => row.employeeId),
            ...approvedExceptions.flatMap((row) =>
              row.targetEmployeeId ? [row.employeeId, row.targetEmployeeId] : [row.employeeId],
            ),
          ]),
        ];
        if (employeeIds.length === 0) continue;

        const existingPayslips = await this.prisma.payslip.findMany({
          where: {
            payrollMonth: targetMonth,
            employeeId: { in: employeeIds },
          },
          select: {
            employeeId: true,
            status: true,
            needsRecalc: true,
            calculatedAt: true,
          },
        });
        const existingSet = new Set(existingPayslips.map((row) => row.employeeId));
        const staleDraftEmployeeIds = existingPayslips
          .filter(
            (
              row,
            ): row is {
              employeeId: string;
              status: 'DRAFT';
              needsRecalc: boolean;
              calculatedAt: Date;
            } =>
              row.status === 'DRAFT' &&
              !row.needsRecalc &&
              row.calculatedAt instanceof Date &&
              isoDateInTimeZone(row.calculatedAt, companyTimezone) < dateKey,
          )
          .map((row) => row.employeeId);

        if (
          staleDraftEmployeeIds.length > 0 &&
          typeof this.payslipSync.markNeedsRecalc === 'function'
        ) {
          await this.payslipSync.markNeedsRecalc(
            staleDraftEmployeeIds,
            [targetMonth],
            'worker:nightly-sweep',
          );
        }

        for (const employeeId of employeeIds) {
          if (existingSet.has(employeeId)) continue;
          const ensuredResult = await this.payslipSync.ensureDraft(
            employeeId,
            targetMonth,
            'worker:nightly-sweep',
          );
          if (ensuredResult.created) {
            ensured += 1;
          }
        }
      }

      // Immediately process dirty DRAFT payslips (including newly ensured drafts)
      const recalcSummary = await this.processOnce({
        limit: 100,
        now,
        ignoreDebounce: true,
      });

      this.lastNightlySweepDateKey = dateKey;
      this.logger.log(
        `Nightly payslip sweep (${dateKey}) completed: months=[${months.join(', ')}], ensured=${ensured}, recalculated=${recalcSummary.succeeded}`,
      );

      return {
        ran: true,
        dateKey,
        months,
        ensured,
        recalculated: recalcSummary.succeeded,
      };
    } catch (error) {
      this.logger.warn(
        `Nightly payslip sweep (${dateKey}) failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { ran: false, dateKey, months: [], ensured: 0, recalculated: 0 };
    } finally {
      this.nightlySweepRunning = false;
    }
  }

  private buildComputedUpdateData(
    result: PayslipCalculationResult,
    calculatedAt: Date,
  ): Prisma.PayslipUncheckedUpdateManyInput {
    return {
      idLabel: result.idLabel,
      branchId: result.branchId,
      employeeNoSnapshot: result.employeeNoSnapshot,
      fullNameSnapshot: result.fullNameSnapshot,
      employmentTypeSnapshot: result.employmentTypeSnapshot,
      branchNameSnapshot: result.branchNameSnapshot,

      hoursPerWorkUnit: new Prisma.Decimal(result.hoursPerWorkUnit),
      standardWorkUnits: result.standardWorkUnits,
      regularHours: new Prisma.Decimal(result.regularHours),
      overtimeHours: new Prisma.Decimal(result.overtimeHours),
      overtimeWeightedHours: new Prisma.Decimal(result.overtimeWeightedHours),
      totalHours: new Prisma.Decimal(result.totalHours),
      actualWorkUnits: new Prisma.Decimal(result.actualWorkUnits),
      probationDays: result.probationDays,
      probationWorkUnits: new Prisma.Decimal(result.probationWorkUnits),
      probationHours: new Prisma.Decimal(result.probationHours),
      officialDays: result.officialDays,
      officialWorkUnits: new Prisma.Decimal(result.officialWorkUnits),
      officialHours: new Prisma.Decimal(result.officialHours),
      probationRate: new Prisma.Decimal(result.probationRate),
      probationPay: new Prisma.Decimal(result.probationPay),
      officialPay: new Prisma.Decimal(result.officialPay),

      hourlyRate: new Prisma.Decimal(result.hourlyRate),
      baseSalary: new Prisma.Decimal(result.baseSalary),
      seniorityAllowance: new Prisma.Decimal(result.seniorityAllowance),
      responsibilityAllowance: new Prisma.Decimal(result.responsibilityAllowance),
      totalBaseSalary: new Prisma.Decimal(result.totalBaseSalary),
      salaryByWorkUnits: new Prisma.Decimal(result.salaryByWorkUnits),

      attendanceBonus: new Prisma.Decimal(result.attendanceBonus),
      attendanceBonusDetail: result.attendanceBonusDetail as unknown as Prisma.InputJsonValue,
      pointBonus: new Prisma.Decimal(result.pointBonus),
      salesRevenue: new Prisma.Decimal(result.salesRevenue),
      salesBonusRate: new Prisma.Decimal(result.salesBonusRate),
      salesBonus: new Prisma.Decimal(result.salesBonus),
      spaRevenue: new Prisma.Decimal(result.spaRevenue),
      spaBonusRate: new Prisma.Decimal(result.spaBonusRate),
      spaBonus: new Prisma.Decimal(result.spaBonus),
      hotelBonus: new Prisma.Decimal(result.hotelBonus),
      holidayBonus: new Prisma.Decimal(result.holidayBonus ?? 0),
      otherBonus: new Prisma.Decimal(result.otherBonus),
      totalBonus: new Prisma.Decimal(result.totalBonus),
      grossPay: new Prisma.Decimal(result.grossPay),

      lateMinutes: result.lateMinutes,
      latePenalty: new Prisma.Decimal(result.latePenalty),
      earlyLeaveMinutes: result.earlyLeaveMinutes ?? 0,
      earlyLeavePenalty: new Prisma.Decimal(result.earlyLeavePenalty ?? 0),
      missingPunchCount: result.missingPunchCount,
      missingPunchPenalty: new Prisma.Decimal(result.missingPunchPenalty),
      workPenalty: new Prisma.Decimal(result.workPenalty),
      workCompensationPenalty: new Prisma.Decimal(result.workCompensationPenalty),
      socialInsuranceApplies: result.socialInsuranceApplies,
      socialInsuranceSalary: new Prisma.Decimal(result.socialInsuranceSalary),
      socialInsuranceRate: new Prisma.Decimal(result.socialInsuranceRate),
      socialInsuranceDeduction: new Prisma.Decimal(result.socialInsuranceDeduction),
      socialInsuranceEmployerAmount: new Prisma.Decimal(result.socialInsuranceEmployerAmount ?? 0),
      otherDeduction: new Prisma.Decimal(result.otherDeduction),
      advanceDeduction: new Prisma.Decimal(result.advanceDeduction),
      previousDebt: new Prisma.Decimal(result.previousDebt),
      totalDeductions: new Prisma.Decimal(result.totalDeductions),

      netPay: new Prisma.Decimal(result.netPay),
      ...(result.fieldSources.note === 'MANUAL' ? { note: result.note } : {}),

      compensationSnapshot: result.compensationSnapshot as unknown as Prisma.InputJsonValue,
      dailyBreakdown: result.dailyBreakdown as unknown as Prisma.InputJsonValue,
      warnings: result.warnings as unknown as Prisma.InputJsonValue,
      gracePoolSummary: result.gracePoolSummary
        ? (result.gracePoolSummary as unknown as Prisma.InputJsonValue)
        : Prisma.JsonNull,
      policySnapshot: result.policySnapshot
        ? (result.policySnapshot as unknown as Prisma.InputJsonValue)
        : Prisma.JsonNull,
      calculatedAt,
    };
  }

  private hasMeaningfulChange(
    before: {
      calculatedAt: Date | null;
      totalHours: Prisma.Decimal | number | string;
      actualWorkUnits: Prisma.Decimal | number | string;
      salaryByWorkUnits: Prisma.Decimal | number | string;
      probationPay: Prisma.Decimal | number | string;
      officialPay: Prisma.Decimal | number | string;
      totalBonus: Prisma.Decimal | number | string;
      grossPay: Prisma.Decimal | number | string;
      totalDeductions: Prisma.Decimal | number | string;
      previousDebt: Prisma.Decimal | number | string;
      netPay: Prisma.Decimal | number | string;
    },
    after: PayslipCalculationResult,
  ): boolean {
    if (before.calculatedAt === null) return true;
    return (
      Number(before.totalHours) !== after.totalHours ||
      Number(before.actualWorkUnits) !== after.actualWorkUnits ||
      Number(before.salaryByWorkUnits) !== after.salaryByWorkUnits ||
      Number(before.probationPay) !== after.probationPay ||
      Number(before.officialPay) !== after.officialPay ||
      Number(before.totalBonus) !== after.totalBonus ||
      Number(before.grossPay) !== after.grossPay ||
      Number(before.totalDeductions) !== after.totalDeductions ||
      Number(before.previousDebt) !== after.previousDebt ||
      Number(before.netPay) !== after.netPay
    );
  }

  private monthRangeDb(payrollMonth: string) {
    const [year, month] = payrollMonth.split('-').map(Number);
    const monthDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthStartIso = `${year}-${String(month).padStart(2, '0')}-01`;
    const monthEndIso = `${year}-${String(month).padStart(2, '0')}-${String(monthDays).padStart(2, '0')}`;
    return {
      monthStartDb: workDateFromIsoDate(monthStartIso),
      monthEndDb: workDateFromIsoDate(monthEndIso),
    };
  }
}
