import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@nexus/database';
import {
  isoDateInTimeZone,
  resolveSafeTimezone,
  workDateFromIsoDate,
} from '../../../common/utils/company-time';
import { NotificationService } from '../../../core/notification/notification.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import type { CutoffMonthTargetValue } from './dto/payroll-settings.dto';

export type CutoffReminderKindValue =
  | 'TIMESHEET_UPCOMING'
  | 'TIMESHEET_OVERDUE'
  | 'PAYROLL_UPCOMING'
  | 'PAYROLL_OVERDUE';

const DEFAULT_INTERVAL_MS = 15 * 60_000;
const OVERDUE_WINDOW_DAYS = 14;
const MS_PER_DAY = 86_400_000;

const TIMESHEET_REMINDER_PERMISSIONS = [
  'timesheet:update',
  'attendance-policy:update',
];
const PAYROLL_REMINDER_PERMISSIONS = ['payroll:update', 'payslip:update'];

export interface CutoffReminderDispatchResult {
  kind: CutoffReminderKindValue;
  targetMonth: string;
  cutoffDate: string;
  diffDays: number;
  recipientCount: number;
}

export interface CutoffReminderRunSummary {
  skipped: boolean;
  todayIso: string;
  timezone: string;
  dispatched: CutoffReminderDispatchResult[];
  skippedAlreadyDispatched: number;
  skippedClosed: number;
}

/** Returns number of calendar days in a 1-indexed month (1..12). */
export function daysInCalendarMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Shifts a YYYY-MM month key by `deltaMonths` (e.g. -1 for previous month, +1 for next month). */
export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const [yStr, mStr] = monthKey.split('-');
  const shifted = new Date(
    Date.UTC(Number(yStr), Number(mStr) - 1 + deltaMonths, 1),
  );
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Computes the YYYY-MM-DD cutoff date for a target period month (`YYYY-MM`). */
export function resolveCutoffDateIso(
  targetMonth: string,
  cutoffDay: number,
  cutoffTarget: CutoffMonthTargetValue,
): string {
  const dueMonth =
    cutoffTarget === 'NEXT_MONTH'
      ? shiftMonthKey(targetMonth, 1)
      : targetMonth;
  const [dueYear, dueMonthNum] = dueMonth.split('-').map(Number);
  const clampedDay = Math.min(
    Math.max(1, Math.trunc(cutoffDay)),
    daysInCalendarMonth(dueYear, dueMonthNum),
  );
  return `${dueYear}-${String(dueMonthNum).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

/** Signed calendar-day difference: `toIso - fromIso` (positive = future, 0 = today, negative = overdue). */
export function calendarDayDiff(fromIso: string, toIso: string): number {
  const fromDate = workDateFromIsoDate(fromIso);
  const toDate = workDateFromIsoDate(toIso);
  return Math.round((toDate.getTime() - fromDate.getTime()) / MS_PER_DAY);
}

function formatMonthVi(monthKey: string): string {
  const [year, month] = monthKey.split('-');
  return `${month}/${year}`;
}

function formatDateVi(isoDate: string): string {
  const [year, month, day] = isoDate.split('-');
  return `${day}/${month}/${year}`;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

/**
 * Periodic, idempotent cutoff reminder service for Timesheet & Payroll deadlines.
 *
 * Strict business invariant:
 * - REMINDER ONLY: sends in-app notifications before/on/after cutoff deadlines
 *   when the target period is not yet finalized.
 * - NEVER modifies `TimesheetPeriod.status` or `Payslip.status` (never auto-locks).
 */
@Injectable()
export class CutoffReminderAutomationService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(CutoffReminderAutomationService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
  ) {}

  onModuleInit() {
    if (process.env.CUTOFF_REMINDER_ENABLED === 'false') {
      this.logger.log(
        'CutoffReminderAutomationService disabled via CUTOFF_REMINDER_ENABLED=false',
      );
      return;
    }
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    const configured = Number(
      process.env.CUTOFF_REMINDER_INTERVAL_MS ?? DEFAULT_INTERVAL_MS,
    );
    const intervalMs =
      Number.isFinite(configured) && configured >= 60_000
        ? configured
        : DEFAULT_INTERVAL_MS;

    void this.runOnce().catch((error: unknown) => {
      this.logger.warn(
        `Initial cutoff reminder check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });

    this.timer = setInterval(() => {
      void this.runOnce().catch((error: unknown) => {
        this.logger.warn(
          `Periodic cutoff reminder check failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }, intervalMs);
    this.timer.unref();

    this.logger.log(
      `CutoffReminderAutomationService started (interval=${intervalMs}ms, remind-only)`,
    );
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async runOnce(now = new Date()): Promise<CutoffReminderRunSummary> {
    if (this.running) {
      return {
        skipped: true,
        todayIso: '',
        timezone: '',
        dispatched: [],
        skippedAlreadyDispatched: 0,
        skippedClosed: 0,
      };
    }

    this.running = true;
    try {
      const setting = await this.prisma.companySetting.upsert({
        where: { id: 'default' },
        update: {},
        create: { id: 'default' },
        select: {
          timezone: true,
          timesheetCutoffDay: true,
          timesheetCutoffTarget: true,
          timesheetRemindEnabled: true,
          timesheetRemindDaysBefore: true,
          timesheetOverdueRemindEnabled: true,
          payrollCutoffDay: true,
          payrollCutoffTarget: true,
          payrollRemindEnabled: true,
          payrollRemindDaysBefore: true,
          payrollOverdueRemindEnabled: true,
        },
      });

      const timezone = resolveSafeTimezone(setting.timezone);
      const todayIso = isoDateInTimeZone(now, timezone);
      const triggerDate = workDateFromIsoDate(todayIso);
      const currentMonth = todayIso.slice(0, 7);
      const candidateMonths = [shiftMonthKey(currentMonth, -1), currentMonth];

      const summary: CutoffReminderRunSummary = {
        skipped: false,
        todayIso,
        timezone,
        dispatched: [],
        skippedAlreadyDispatched: 0,
        skippedClosed: 0,
      };

      const activeEmployeeCount = await this.prisma.employee.count({
        where: {
          deletedAt: null,
          workStatus: { notIn: ['INACTIVE', 'ABANDONED'] },
        },
      });

      if (activeEmployeeCount === 0) {
        return summary;
      }

      const timesheetTarget: CutoffMonthTargetValue =
        setting.timesheetCutoffTarget === 'SAME_MONTH'
          ? 'SAME_MONTH'
          : 'NEXT_MONTH';
      const payrollTarget: CutoffMonthTargetValue =
        setting.payrollCutoffTarget === 'SAME_MONTH'
          ? 'SAME_MONTH'
          : 'NEXT_MONTH';

      for (const targetMonth of candidateMonths) {
        await this.evaluateTimesheetMonth({
          targetMonth,
          todayIso,
          triggerDate,
          cutoffDay: setting.timesheetCutoffDay ?? 2,
          cutoffTarget: timesheetTarget,
          remindEnabled: setting.timesheetRemindEnabled ?? true,
          remindDaysBefore: setting.timesheetRemindDaysBefore ?? 2,
          overdueRemindEnabled: setting.timesheetOverdueRemindEnabled ?? true,
          summary,
        });

        await this.evaluatePayrollMonth({
          targetMonth,
          todayIso,
          triggerDate,
          cutoffDay: setting.payrollCutoffDay ?? 25,
          cutoffTarget: payrollTarget,
          remindEnabled: setting.payrollRemindEnabled ?? true,
          remindDaysBefore: setting.payrollRemindDaysBefore ?? 2,
          overdueRemindEnabled: setting.payrollOverdueRemindEnabled ?? true,
          summary,
        });
      }

      return summary;
    } catch (error) {
      this.logger.error(
        `Cutoff reminder automation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    } finally {
      this.running = false;
    }
  }

  private async evaluateTimesheetMonth(params: {
    targetMonth: string;
    todayIso: string;
    triggerDate: Date;
    cutoffDay: number;
    cutoffTarget: CutoffMonthTargetValue;
    remindEnabled: boolean;
    remindDaysBefore: number;
    overdueRemindEnabled: boolean;
    summary: CutoffReminderRunSummary;
  }) {
    const cutoffDate = resolveCutoffDateIso(
      params.targetMonth,
      params.cutoffDay,
      params.cutoffTarget,
    );
    const diffDays = calendarDayDiff(params.todayIso, cutoffDate);

    let kind: CutoffReminderKindValue | null = null;
    if (
      params.remindEnabled &&
      diffDays >= 0 &&
      diffDays <= params.remindDaysBefore
    ) {
      kind = 'TIMESHEET_UPCOMING';
    } else if (
      params.overdueRemindEnabled &&
      diffDays < 0 &&
      diffDays >= -OVERDUE_WINDOW_DAYS
    ) {
      kind = 'TIMESHEET_OVERDUE';
    }

    if (!kind) return;

    const alreadySent = await this.prisma.cutoffReminderDispatch.findUnique({
      where: {
        kind_targetMonth_triggerDate: {
          kind,
          targetMonth: params.targetMonth,
          triggerDate: params.triggerDate,
        },
      },
      select: { id: true },
    });
    if (alreadySent) {
      params.summary.skippedAlreadyDispatched += 1;
      return;
    }

    const [year, month] = params.targetMonth.split('-').map(Number);
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(
      Date.UTC(year, month - 1, daysInCalendarMonth(year, month)),
    );

    const lockedPeriod = await this.prisma.timesheetPeriod.findFirst({
      where: {
        status: 'LOCKED',
        startDate: { lte: monthStart },
        endDate: { gte: monthEnd },
      },
      select: { id: true },
    });

    if (lockedPeriod) {
      params.summary.skippedClosed += 1;
      return;
    }

    const recipientIds = await this.resolveRecipientIds(
      TIMESHEET_REMINDER_PERMISSIONS,
    );

    const created = await this.recordDispatch({
      kind,
      targetMonth: params.targetMonth,
      triggerDate: params.triggerDate,
      recipientCount: recipientIds.length,
      metadata: {
        cutoffDate,
        diffDays,
        link: '/dashboard/bang-cong',
      },
    });
    if (!created) {
      params.summary.skippedAlreadyDispatched += 1;
      return;
    }

    const monthVi = formatMonthVi(params.targetMonth);
    const cutoffVi = formatDateVi(cutoffDate);
    const isOverdue = kind === 'TIMESHEET_OVERDUE';
    const overdueDays = Math.abs(diffDays);

    const title = isOverdue
      ? `Quá hạn chốt công tháng ${monthVi} (${overdueDays} ngày)`
      : diffDays === 0
        ? `Hôm nay là hạn chốt công tháng ${monthVi}`
        : `Nhắc hạn chốt công tháng ${monthVi} (còn ${diffDays} ngày)`;

    const body = isOverdue
      ? `Kỳ bảng công tháng ${monthVi} đã quá hạn chốt ${overdueDays} ngày (hạn ${cutoffVi}) và vẫn chưa khóa. Hệ thống chỉ nhắc nhở, không tự động khóa kỳ.`
      : `Kỳ bảng công tháng ${monthVi} chưa được chốt (hạn ${cutoffVi}). Vui lòng kiểm tra và chốt công đúng hạn. Hệ thống chỉ nhắc nhở, không tự động khóa kỳ.`;

    await Promise.all(
      recipientIds.map((userId) =>
        this.notifications.notifyUser(userId, {
          type: kind,
          title,
          body,
          eventKey: 'CUTOFF_REMINDER',
          templateVars: {
            kindLabel: 'chốt công',
            targetMonth: monthVi,
            cutoffDate: cutoffVi,
          },
          preserveCallerWhenDefault: true,
          data: {
            kind,
            targetMonth: params.targetMonth,
            cutoffDate,
            diffDays,
            ...(isOverdue ? { overdueDays } : {}),
            link: '/dashboard/bang-cong',
          },
        }),
      ),
    );

    params.summary.dispatched.push({
      kind,
      targetMonth: params.targetMonth,
      cutoffDate,
      diffDays,
      recipientCount: recipientIds.length,
    });
  }

  private async evaluatePayrollMonth(params: {
    targetMonth: string;
    todayIso: string;
    triggerDate: Date;
    cutoffDay: number;
    cutoffTarget: CutoffMonthTargetValue;
    remindEnabled: boolean;
    remindDaysBefore: number;
    overdueRemindEnabled: boolean;
    summary: CutoffReminderRunSummary;
  }) {
    const cutoffDate = resolveCutoffDateIso(
      params.targetMonth,
      params.cutoffDay,
      params.cutoffTarget,
    );
    const diffDays = calendarDayDiff(params.todayIso, cutoffDate);

    let kind: CutoffReminderKindValue | null = null;
    if (
      params.remindEnabled &&
      diffDays >= 0 &&
      diffDays <= params.remindDaysBefore
    ) {
      kind = 'PAYROLL_UPCOMING';
    } else if (
      params.overdueRemindEnabled &&
      diffDays < 0 &&
      diffDays >= -OVERDUE_WINDOW_DAYS
    ) {
      kind = 'PAYROLL_OVERDUE';
    }

    if (!kind) return;

    const alreadySent = await this.prisma.cutoffReminderDispatch.findUnique({
      where: {
        kind_targetMonth_triggerDate: {
          kind,
          targetMonth: params.targetMonth,
          triggerDate: params.triggerDate,
        },
      },
      select: { id: true },
    });
    if (alreadySent) {
      params.summary.skippedAlreadyDispatched += 1;
      return;
    }

    const [totalPayslips, draftPayslips] = await Promise.all([
      this.prisma.payslip.count({
        where: { payrollMonth: params.targetMonth },
      }),
      this.prisma.payslip.count({
        where: { payrollMonth: params.targetMonth, status: 'DRAFT' },
      }),
    ]);

    if (totalPayslips > 0 && draftPayslips === 0) {
      params.summary.skippedClosed += 1;
      return;
    }

    const recipientIds = await this.resolveRecipientIds(
      PAYROLL_REMINDER_PERMISSIONS,
    );

    const created = await this.recordDispatch({
      kind,
      targetMonth: params.targetMonth,
      triggerDate: params.triggerDate,
      recipientCount: recipientIds.length,
      metadata: {
        cutoffDate,
        diffDays,
        totalPayslips,
        draftPayslips,
        link: '/dashboard/bang-luong',
      },
    });
    if (!created) {
      params.summary.skippedAlreadyDispatched += 1;
      return;
    }

    const monthVi = formatMonthVi(params.targetMonth);
    const cutoffVi = formatDateVi(cutoffDate);
    const isOverdue = kind === 'PAYROLL_OVERDUE';
    const overdueDays = Math.abs(diffDays);
    const statusHint =
      totalPayslips === 0
        ? 'chưa phát sinh phiếu lương'
        : `còn ${draftPayslips}/${totalPayslips} phiếu nháp`;

    const title = isOverdue
      ? `Quá hạn chốt lương tháng ${monthVi} (${overdueDays} ngày)`
      : diffDays === 0
        ? `Hôm nay là hạn chốt lương tháng ${monthVi}`
        : `Nhắc hạn chốt lương tháng ${monthVi} (còn ${diffDays} ngày)`;

    const body = isOverdue
      ? `Bảng lương tháng ${monthVi} đã quá hạn chốt ${overdueDays} ngày (hạn ${cutoffVi}, ${statusHint}). Hệ thống chỉ nhắc nhở, không tự động khóa kỳ.`
      : `Bảng lương tháng ${monthVi} chưa hoàn tất chốt (${statusHint}, hạn ${cutoffVi}). Vui lòng rà soát và chốt lương đúng hạn. Hệ thống chỉ nhắc nhở, không tự động khóa kỳ.`;

    await Promise.all(
      recipientIds.map((userId) =>
        this.notifications.notifyUser(userId, {
          type: kind,
          title,
          body,
          eventKey: 'CUTOFF_REMINDER',
          templateVars: {
            kindLabel: 'chốt lương',
            targetMonth: monthVi,
            cutoffDate: cutoffVi,
          },
          preserveCallerWhenDefault: true,
          data: {
            kind,
            targetMonth: params.targetMonth,
            cutoffDate,
            diffDays,
            totalPayslips,
            draftPayslips,
            ...(isOverdue ? { overdueDays } : {}),
            link: '/dashboard/bang-luong',
          },
        }),
      ),
    );

    params.summary.dispatched.push({
      kind,
      targetMonth: params.targetMonth,
      cutoffDate,
      diffDays,
      recipientCount: recipientIds.length,
    });
  }

  private async resolveRecipientIds(permissionKeys: string[]): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        roles: {
          some: {
            role: {
              OR: [
                { code: 'admin' },
                {
                  permissions: {
                    some: {
                      scope: 'ALL',
                      permission: { key: { in: permissionKeys } },
                    },
                  },
                },
              ],
            },
          },
        },
      },
      select: { id: true },
    });

    return [...new Set(users.map((user) => user.id))];
  }

  private async recordDispatch(input: {
    kind: CutoffReminderKindValue;
    targetMonth: string;
    triggerDate: Date;
    recipientCount: number;
    metadata: Record<string, unknown>;
  }): Promise<boolean> {
    try {
      await this.prisma.cutoffReminderDispatch.create({
        data: {
          kind: input.kind,
          targetMonth: input.targetMonth,
          triggerDate: input.triggerDate,
          recipientCount: input.recipientCount,
          metadata: input.metadata as Prisma.InputJsonValue,
        },
      });
      return true;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return false;
      }
      throw error;
    }
  }
}
