import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@nexus/database';
import {
  branchIdsForPeriod,
  permissionScope,
  type RequestUser,
} from '../../../common/decorators/current-user.decorator';
import { isoDateInTimeZone, loadCompanyTimezone } from '../../../common/utils/company-time';
import { PrismaService } from '../../../core/prisma/prisma.service';
import {
  buildExcludeDirectorEmployeeWhere,
  DIRECTOR_CHECK_EMPLOYEE_SELECT,
  isDirectorEmployee,
} from '../payroll-director.util';
import {
  PAYSLIP_PERMISSIONS,
  PAYSLIP_STATUSES,
  PayrollFundReportQueryDto,
  type PayrollFundAdvanceDebtSummary,
  type PayrollFundBranchAdvanceDebtItem,
  type PayrollFundBranchItem,
  type PayrollFundComparison,
  type PayrollFundDebtorItem,
  type PayrollFundPeriodTotals,
  type PayrollFundReportResponse,
  type PayrollFundTrendItem,
  type PayslipStatus,
} from '../payslips/dto';
import { computePreviousPeriodCarryover } from '../payslips/payslip-carryover.util';

const PAYROLL_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

type FundPayslipRow = {
  id: string;
  payrollMonth: string;
  employeeId: string;
  branchId: string | null;
  branchNameSnapshot: string | null;
  employmentTypeSnapshot: 'FULL_TIME' | 'PART_TIME';
  status: PayslipStatus;
  salaryByWorkUnits: Prisma.Decimal | number;
  totalBonus: Prisma.Decimal | number;
  grossPay: Prisma.Decimal | number;
  socialInsuranceDeduction: Prisma.Decimal | number;
  socialInsuranceEmployerAmount: Prisma.Decimal | number;
  totalDeductions: Prisma.Decimal | number;
  advanceDeduction: Prisma.Decimal | number;
  previousDebt: Prisma.Decimal | number;
  netPay: Prisma.Decimal | number;
  paidAmount: Prisma.Decimal | number | null;
  remainingDebtAmount: Prisma.Decimal | number;
  branch?: { id: string; code: string; name: string } | null;
};

@Injectable()
export class PayrollReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async getFundReport(
    query: PayrollFundReportQueryDto,
    user: RequestUser,
  ): Promise<PayrollFundReportResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException(
        'Chỉ Quản lý, Nhân sự hoặc Admin mới có quyền xem báo cáo quỹ lương',
      );
    }

    const payrollMonth = await this.resolvePayrollMonth(query);
    const previousMonth = this.shiftMonth(payrollMonth, -1);
    const monthsCount = Math.min(12, Math.max(1, query.months ?? 6));
    const trendMonths: string[] = [];
    for (let i = monthsCount - 1; i >= 0; i -= 1) {
      trendMonths.push(this.shiftMonth(payrollMonth, -i));
    }
    const allQueryMonths = [...new Set([...trendMonths, previousMonth, payrollMonth])];

    let scopedBranchIds: string[] | null = null;
    if (scope === 'BRANCH') {
      const managedIds = this.resolveManagedBranchIds(user, payrollMonth);
      if (query.branchId) {
        if (!managedIds.includes(query.branchId)) {
          throw new ForbiddenException(
            'Không có quyền xem báo cáo quỹ lương ngoài chi nhánh quản lý',
          );
        }
        scopedBranchIds = [query.branchId];
      } else {
        scopedBranchIds = managedIds;
      }
    } else if (query.branchId) {
      scopedBranchIds = [query.branchId];
    }

    if (scopedBranchIds !== null && scopedBranchIds.length === 0) {
      const emptyTotals = this.emptyTotals();
      return {
        payrollMonth,
        previousMonth,
        branchId: query.branchId ?? null,
        current: emptyTotals,
        previous: emptyTotals,
        comparison: this.computeComparison(emptyTotals, emptyTotals),
        byBranch: [],
        monthlyTrend: trendMonths.map((m) => ({
          payrollMonth: m,
          employeeCount: 0,
          totalGrossPay: 0,
          totalDeductions: 0,
          totalNetPay: 0,
          totalPaidAmount: 0,
          totalUnpaidAmount: 0,
        })),
        advanceDebtSummary: {
          totalActiveAdvanceInMonth: 0,
          totalPendingDraftAdvance: 0,
          totalEmployeeOwesAmount: 0,
          totalCompanyOwesAmount: 0,
          employeesWithDebtCount: 0,
          byBranch: [],
          topDebtors: [],
        },
      };
    }

    const payslipWhere: Prisma.PayslipWhereInput = {
      payrollMonth: { in: allQueryMonths },
      employee: buildExcludeDirectorEmployeeWhere(),
      ...(scopedBranchIds ? { branchId: { in: scopedBranchIds } } : {}),
    };

    const [rawPayslips, advanceDebtSummary] = await Promise.all([
      this.prisma.payslip.findMany({
        where: payslipWhere,
        select: {
          id: true,
          payrollMonth: true,
          employeeId: true,
          branchId: true,
          branchNameSnapshot: true,
          employmentTypeSnapshot: true,
          status: true,
          salaryByWorkUnits: true,
          totalBonus: true,
          grossPay: true,
          socialInsuranceDeduction: true,
          socialInsuranceEmployerAmount: true,
          totalDeductions: true,
          advanceDeduction: true,
          previousDebt: true,
          netPay: true,
          paidAmount: true,
          remainingDebtAmount: true,
          branch: { select: { id: true, code: true, name: true } },
          employee: { select: DIRECTOR_CHECK_EMPLOYEE_SELECT },
        },
      }),
      this.computeAdvanceDebtSummary(payrollMonth, scopedBranchIds),
    ]);
    const payslips = rawPayslips.filter((p) => !isDirectorEmployee(p.employee));

    const currentRows = payslips.filter((p) => p.payrollMonth === payrollMonth);
    const previousRows = payslips.filter((p) => p.payrollMonth === previousMonth);

    const current = this.aggregateTotals(currentRows);
    const previous = this.aggregateTotals(previousRows);
    const comparison = this.computeComparison(current, previous);

    // Branch breakdown (include all branches appearing in current, previous, or advance debt)
    const branchMetaMap = new Map<
      string,
      { branchId: string | null; branchCode: string | null; branchName: string }
    >();
    const branchKey = (id: string | null) => id ?? '__UNASSIGNED__';

    for (const row of [...currentRows, ...previousRows]) {
      const key = branchKey(row.branchId);
      if (!branchMetaMap.has(key)) {
        branchMetaMap.set(key, {
          branchId: row.branchId,
          branchCode: row.branch?.code ?? null,
          branchName: row.branch?.name ?? row.branchNameSnapshot ?? 'Chưa phân chi nhánh',
        });
      }
    }
    for (const advBranch of advanceDebtSummary.byBranch) {
      const key = branchKey(advBranch.branchId);
      if (!branchMetaMap.has(key)) {
        branchMetaMap.set(key, {
          branchId: advBranch.branchId,
          branchCode: null,
          branchName: advBranch.branchName,
        });
      }
    }

    const debtByBranchKey = new Map<string, PayrollFundBranchAdvanceDebtItem>();
    for (const item of advanceDebtSummary.byBranch) {
      debtByBranchKey.set(branchKey(item.branchId), item);
    }

    const byBranch: PayrollFundBranchItem[] = [];
    for (const [key, meta] of branchMetaMap.entries()) {
      const curBranchRows = currentRows.filter((r) => branchKey(r.branchId) === key);
      const prevBranchRows = previousRows.filter((r) => branchKey(r.branchId) === key);
      const curTotals = this.aggregateTotals(curBranchRows);
      const prevTotals = this.aggregateTotals(prevBranchRows);
      const netPayDiff = this.round2(curTotals.totalNetPay - prevTotals.totalNetPay);
      const debtInfo = debtByBranchKey.get(key);
      const outstandingAdvanceDebt = this.round2(
        (debtInfo?.employeeOwesAmount ?? 0) + (debtInfo?.pendingDraftAdvance ?? 0),
      );
      byBranch.push({
        branchId: meta.branchId,
        branchCode: meta.branchCode,
        branchName: meta.branchName,
        current: curTotals,
        previousNetPay: prevTotals.totalNetPay,
        netPayDiff,
        netPayChangePercent: this.computePercentChange(
          curTotals.totalNetPay,
          prevTotals.totalNetPay,
        ),
        outstandingAdvanceDebt,
      });
    }
    byBranch.sort((a, b) => b.current.totalNetPay - a.current.totalNetPay);

    const monthlyTrend: PayrollFundTrendItem[] = trendMonths.map((month) => {
      const monthRows = payslips.filter((p) => p.payrollMonth === month);
      const totals = this.aggregateTotals(monthRows);
      return {
        payrollMonth: month,
        employeeCount: totals.employeeCount,
        totalGrossPay: totals.totalGrossPay,
        totalDeductions: totals.totalDeductions,
        totalNetPay: totals.totalNetPay,
        totalPaidAmount: totals.totalPaidAmount,
        totalUnpaidAmount: totals.totalUnpaidAmount,
      };
    });

    return {
      payrollMonth,
      previousMonth,
      branchId: query.branchId ?? null,
      current,
      previous,
      comparison,
      byBranch,
      monthlyTrend,
      advanceDebtSummary,
    };
  }

  private async computeAdvanceDebtSummary(
    payrollMonth: string,
    scopedBranchIds: string[] | null,
  ): Promise<PayrollFundAdvanceDebtSummary> {
    const employeeWhere: Prisma.EmployeeWhereInput = {
      deletedAt: null,
      ...buildExcludeDirectorEmployeeWhere(),
      ...(scopedBranchIds ? { primaryBranchId: { in: scopedBranchIds } } : {}),
    };

    const rawEmployees = await this.prisma.employee.findMany({
      where: employeeWhere,
      select: {
        id: true,
        employeeNo: true,
        fullName: true,
        jobTitle: true,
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
    });
    const employees = rawEmployees.filter((e) => !isDirectorEmployee(e));
    if (employees.length === 0) {
      return {
        totalActiveAdvanceInMonth: 0,
        totalPendingDraftAdvance: 0,
        totalEmployeeOwesAmount: 0,
        totalCompanyOwesAmount: 0,
        employeesWithDebtCount: 0,
        byBranch: [],
        topDebtors: [],
      };
    }

    const employeeIds = employees.map((e) => e.id);
    const [activeAdvances, latestPayslips] = await Promise.all([
      this.prisma.salaryAdvance.findMany({
        where: {
          employeeId: { in: employeeIds },
          status: 'ACTIVE',
        },
        select: {
          employeeId: true,
          payrollMonth: true,
          amount: true,
          payslip: { select: { status: true } },
        },
      }),
      this.prisma.payslip.findMany({
        where: {
          employeeId: { in: employeeIds },
          payrollMonth: { lte: payrollMonth },
        },
        orderBy: [{ payrollMonth: 'desc' }],
        select: {
          employeeId: true,
          payrollMonth: true,
          status: true,
          netPay: true,
          paidAmount: true,
        },
      }),
    ]);

    const activeAdvanceInMonthByEmp = new Map<string, number>();
    const pendingDraftAdvanceByEmp = new Map<string, number>();
    for (const adv of activeAdvances) {
      const amt = Math.round(Number(adv.amount) || 0);
      if (adv.payrollMonth === payrollMonth) {
        activeAdvanceInMonthByEmp.set(
          adv.employeeId,
          (activeAdvanceInMonthByEmp.get(adv.employeeId) ?? 0) + amt,
        );
      }
      if (!adv.payslip || adv.payslip.status === 'DRAFT') {
        pendingDraftAdvanceByEmp.set(
          adv.employeeId,
          (pendingDraftAdvanceByEmp.get(adv.employeeId) ?? 0) + amt,
        );
      }
    }

    const latestPayslipByEmp = new Map<
      string,
      {
        payrollMonth: string;
        status: PayslipStatus;
        netPay: number;
        paidAmount: number | null;
      }
    >();
    const latestClosedByEmp = new Map<
      string,
      {
        payrollMonth: string;
        status: PayslipStatus;
        netPay: number;
        paidAmount: number | null;
      }
    >();
    for (const p of latestPayslips) {
      const entry = {
        payrollMonth: p.payrollMonth,
        status: p.status,
        netPay: Number(p.netPay) || 0,
        paidAmount: p.paidAmount !== null ? Number(p.paidAmount) : null,
      };
      if (!latestPayslipByEmp.has(p.employeeId)) {
        latestPayslipByEmp.set(p.employeeId, entry);
      }
      if (p.status !== 'DRAFT' && !latestClosedByEmp.has(p.employeeId)) {
        latestClosedByEmp.set(p.employeeId, entry);
      }
    }

    let totalActiveAdvanceInMonth = 0;
    let totalPendingDraftAdvance = 0;
    let totalEmployeeOwesAmount = 0;
    let totalCompanyOwesAmount = 0;
    let employeesWithDebtCount = 0;

    const branchMap = new Map<string, PayrollFundBranchAdvanceDebtItem>();
    const debtors: PayrollFundDebtorItem[] = [];

    for (const emp of employees) {
      const activeInMonth = activeAdvanceInMonthByEmp.get(emp.id) ?? 0;
      const pendingDraft = pendingDraftAdvanceByEmp.get(emp.id) ?? 0;
      const latestClosed = latestClosedByEmp.get(emp.id);
      const latestAny = latestPayslipByEmp.get(emp.id);

      const carryOverDebt = latestClosed
        ? computePreviousPeriodCarryover({
            status: latestClosed.status,
            netPay: latestClosed.netPay,
            paidAmount: latestClosed.paidAmount,
          })
        : 0;
      const employeeOwesAmount = carryOverDebt < 0 ? Math.abs(carryOverDebt) : 0;
      const companyOwesAmount = carryOverDebt > 0 ? carryOverDebt : 0;
      const hasDebt = pendingDraft > 0 || employeeOwesAmount > 0 || companyOwesAmount > 0;

      totalActiveAdvanceInMonth += activeInMonth;
      totalPendingDraftAdvance += pendingDraft;
      totalEmployeeOwesAmount += employeeOwesAmount;
      totalCompanyOwesAmount += companyOwesAmount;
      if (hasDebt) {
        employeesWithDebtCount += 1;
        debtors.push({
          employeeId: emp.id,
          employeeNo: emp.employeeNo,
          fullName: emp.fullName,
          branchId: emp.primaryBranchId,
          branchName: emp.primaryBranch?.name ?? null,
          pendingDraftAdvance: pendingDraft,
          carryOverDebt,
          employeeOwesAmount,
          companyOwesAmount,
          latestPayslipMonth: latestAny?.payrollMonth ?? null,
          latestPayslipStatus: latestAny?.status ?? null,
        });
      }

      if (activeInMonth > 0 || hasDebt) {
        const bKey = emp.primaryBranchId ?? '__UNASSIGNED__';
        const existing = branchMap.get(bKey) ?? {
          branchId: emp.primaryBranchId,
          branchName: emp.primaryBranch?.name ?? 'Chưa phân chi nhánh',
          activeAdvanceInMonth: 0,
          pendingDraftAdvance: 0,
          employeeOwesAmount: 0,
          companyOwesAmount: 0,
          employeesWithDebtCount: 0,
        };
        existing.activeAdvanceInMonth += activeInMonth;
        existing.pendingDraftAdvance += pendingDraft;
        existing.employeeOwesAmount += employeeOwesAmount;
        existing.companyOwesAmount += companyOwesAmount;
        if (hasDebt) existing.employeesWithDebtCount += 1;
        branchMap.set(bKey, existing);
      }
    }

    debtors.sort(
      (a, b) =>
        b.employeeOwesAmount +
        b.pendingDraftAdvance -
        (a.employeeOwesAmount + a.pendingDraftAdvance),
    );

    return {
      totalActiveAdvanceInMonth: this.round2(totalActiveAdvanceInMonth),
      totalPendingDraftAdvance: this.round2(totalPendingDraftAdvance),
      totalEmployeeOwesAmount: this.round2(totalEmployeeOwesAmount),
      totalCompanyOwesAmount: this.round2(totalCompanyOwesAmount),
      employeesWithDebtCount,
      byBranch: [...branchMap.values()].sort(
        (a, b) =>
          b.employeeOwesAmount +
          b.pendingDraftAdvance -
          (a.employeeOwesAmount + a.pendingDraftAdvance),
      ),
      topDebtors: debtors.slice(0, 50),
    };
  }

  private aggregateTotals(rows: FundPayslipRow[]): PayrollFundPeriodTotals {
    const totals = this.emptyTotals();
    for (const row of rows) {
      totals.employeeCount += 1;
      if (row.employmentTypeSnapshot === 'PART_TIME') {
        totals.partTimeCount += 1;
      } else {
        totals.fullTimeCount += 1;
      }
      totals.byStatus[row.status] = (totals.byStatus[row.status] ?? 0) + 1;

      const salary = Number(row.salaryByWorkUnits) || 0;
      const bonus = Number(row.totalBonus) || 0;
      const gross = Number(row.grossPay) || 0;
      const siEmp = Number(row.socialInsuranceDeduction) || 0;
      const siEmpr = Number(row.socialInsuranceEmployerAmount) || 0;
      const deductions = Number(row.totalDeductions) || 0;
      const adv = Number(row.advanceDeduction) || 0;
      const prevDebt = Number(row.previousDebt) || 0;
      const net = Number(row.netPay) || 0;
      const paid = row.paidAmount !== null ? Number(row.paidAmount) || 0 : 0;
      const remDebt = Number(row.remainingDebtAmount) || 0;

      totals.totalSalaryByWorkUnits += salary;
      totals.totalBonus += bonus;
      totals.totalGrossPay += gross;
      totals.totalSocialInsuranceEmployee += siEmp;
      totals.totalSocialInsuranceEmployer += siEmpr;
      totals.totalDeductions += deductions;
      totals.totalAdvanceDeduction += adv;
      totals.totalPreviousDebt += prevDebt;
      totals.totalNetPay += net;
      totals.totalPaidAmount += paid;
      totals.totalRemainingDebtAmount += remDebt;

      if (
        row.status === 'DRAFT' ||
        row.status === 'PENDING_CONFIRM' ||
        row.status === 'CONFIRMED'
      ) {
        if (net > 0) {
          totals.totalUnpaidAmount += net;
        }
      } else if (row.status === 'DEBT' && remDebt > 0) {
        totals.totalUnpaidAmount += remDebt;
      }
    }

    totals.totalSalaryByWorkUnits = this.round2(totals.totalSalaryByWorkUnits);
    totals.totalBonus = this.round2(totals.totalBonus);
    totals.totalGrossPay = this.round2(totals.totalGrossPay);
    totals.totalSocialInsuranceEmployee = this.round2(totals.totalSocialInsuranceEmployee);
    totals.totalSocialInsuranceEmployer = this.round2(totals.totalSocialInsuranceEmployer);
    totals.totalDeductions = this.round2(totals.totalDeductions);
    totals.totalAdvanceDeduction = this.round2(totals.totalAdvanceDeduction);
    totals.totalPreviousDebt = this.round2(totals.totalPreviousDebt);
    totals.totalNetPay = this.round2(totals.totalNetPay);
    totals.totalPaidAmount = this.round2(totals.totalPaidAmount);
    totals.totalUnpaidAmount = this.round2(totals.totalUnpaidAmount);
    totals.totalRemainingDebtAmount = this.round2(totals.totalRemainingDebtAmount);
    return totals;
  }

  private emptyTotals(): PayrollFundPeriodTotals {
    const byStatus = {} as Record<PayslipStatus, number>;
    for (const s of PAYSLIP_STATUSES) {
      byStatus[s] = 0;
    }
    return {
      employeeCount: 0,
      fullTimeCount: 0,
      partTimeCount: 0,
      totalSalaryByWorkUnits: 0,
      totalBonus: 0,
      totalGrossPay: 0,
      totalSocialInsuranceEmployee: 0,
      totalSocialInsuranceEmployer: 0,
      totalDeductions: 0,
      totalAdvanceDeduction: 0,
      totalPreviousDebt: 0,
      totalNetPay: 0,
      totalPaidAmount: 0,
      totalUnpaidAmount: 0,
      totalRemainingDebtAmount: 0,
      byStatus,
    };
  }

  private computeComparison(
    current: PayrollFundPeriodTotals,
    previous: PayrollFundPeriodTotals,
  ): PayrollFundComparison {
    return {
      employeeCountDiff: current.employeeCount - previous.employeeCount,
      employeeCountChangePercent: this.computePercentChange(
        current.employeeCount,
        previous.employeeCount,
      ),
      grossPayDiff: this.round2(current.totalGrossPay - previous.totalGrossPay),
      grossPayChangePercent: this.computePercentChange(
        current.totalGrossPay,
        previous.totalGrossPay,
      ),
      deductionsDiff: this.round2(current.totalDeductions - previous.totalDeductions),
      deductionsChangePercent: this.computePercentChange(
        current.totalDeductions,
        previous.totalDeductions,
      ),
      netPayDiff: this.round2(current.totalNetPay - previous.totalNetPay),
      netPayChangePercent: this.computePercentChange(current.totalNetPay, previous.totalNetPay),
      paidAmountDiff: this.round2(current.totalPaidAmount - previous.totalPaidAmount),
      paidAmountChangePercent: this.computePercentChange(
        current.totalPaidAmount,
        previous.totalPaidAmount,
      ),
    };
  }

  private computePercentChange(currentVal: number, previousVal: number): number | null {
    if (previousVal === 0) {
      return currentVal === 0 ? 0 : null;
    }
    return Math.round(((currentVal - previousVal) / Math.abs(previousVal)) * 10000) / 100;
  }

  private async resolvePayrollMonth(query: PayrollFundReportQueryDto): Promise<string> {
    if (query.payrollMonth) {
      if (!PAYROLL_MONTH_PATTERN.test(query.payrollMonth)) {
        throw new BadRequestException('payrollMonth phải có định dạng YYYY-MM (ví dụ 2026-12)');
      }
      return query.payrollMonth;
    }
    if (query.year !== undefined && query.month !== undefined) {
      const m = `${query.year}-${String(query.month).padStart(2, '0')}`;
      if (!PAYROLL_MONTH_PATTERN.test(m)) {
        throw new BadRequestException('year/month không hợp lệ');
      }
      return m;
    }
    const tz = await loadCompanyTimezone(this.prisma);
    return isoDateInTimeZone(new Date(), tz).slice(0, 7);
  }

  private shiftMonth(payrollMonth: string, delta: number): string {
    const [yStr, mStr] = payrollMonth.split('-');
    const shifted = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + delta, 1));
    return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  private resolveManagedBranchIds(user: RequestUser, payrollMonth: string): string[] {
    const [year, month] = payrollMonth.split('-').map(Number);
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
    return branchIdsForPeriod(user, start, end);
  }

  private round2(val: number): number {
    return Math.round((Number(val) || 0) * 100) / 100;
  }
}
