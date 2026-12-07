import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@nexus/database';
import {
  branchIdsForPeriod,
  permissionScope,
  type RequestUser,
} from '../../../common/decorators/current-user.decorator';
import {
  isoDateInTimeZone,
  loadCompanyTimezone,
} from '../../../common/utils/company-time';
import { AuditContext, AuditService } from '../../../core/audit/audit.service';
import { NotificationService } from '../../../core/notification/notification.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import {
  PAYSLIP_PERMISSIONS,
  PAYSLIP_STATUS_LABELS,
  type AutoConfirmRunResponse,
  type ConfirmBatchSkippedItem,
  type PayslipHistoryChangeItem,
  type PayslipStatus,
  type RemindConfirmPayslipsDto,
  type RemindConfirmPayslipsResponse,
} from './dto';

const DEFAULT_INTERVAL_MS = 15 * 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const PAYROLL_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

interface AutoConfirmPolicyConfig {
  autoConfirmEnabled: boolean;
  autoConfirmDays: number;
  confirmRemindAfterDays: number;
  confirmRemindIntervalHours: number;
}

@Injectable()
export class PayslipConfirmationAutomationService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(
    PayslipConfirmationAutomationService.name,
  );
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  onModuleInit() {
    if (process.env.PAYSLIP_AUTO_CONFIRM_ENABLED === 'false') {
      this.logger.log(
        'PayslipConfirmationAutomationService disabled via PAYSLIP_AUTO_CONFIRM_ENABLED=false',
      );
      return;
    }
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    const configured = Number(
      process.env.PAYSLIP_AUTO_CONFIRM_INTERVAL_MS ?? DEFAULT_INTERVAL_MS,
    );
    const intervalMs =
      Number.isFinite(configured) && configured >= 60_000
        ? configured
        : DEFAULT_INTERVAL_MS;

    void this.runOnce().catch((error: unknown) => {
      this.logger.warn(
        `Initial payslip auto-confirm check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });

    this.timer = setInterval(() => {
      void this.runOnce().catch((error: unknown) => {
        this.logger.warn(
          `Periodic payslip auto-confirm check failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }, intervalMs);
    this.timer.unref();

    this.logger.log(
      `PayslipConfirmationAutomationService started (interval=${intervalMs}ms)`,
    );
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async loadPolicyConfig(): Promise<AutoConfirmPolicyConfig> {
    try {
      const record = await this.prisma.payrollSettings?.findUnique?.({
        where: { id: 'default' },
        select: {
          autoConfirmEnabled: true,
          autoConfirmDays: true,
          confirmRemindAfterDays: true,
          confirmRemindIntervalHours: true,
        },
      });
      return {
        autoConfirmEnabled: record?.autoConfirmEnabled ?? true,
        autoConfirmDays: this.clampInt(record?.autoConfirmDays, 1, 30, 3),
        confirmRemindAfterDays: this.clampInt(
          record?.confirmRemindAfterDays,
          0,
          29,
          1,
        ),
        confirmRemindIntervalHours: this.clampInt(
          record?.confirmRemindIntervalHours,
          1,
          168,
          24,
        ),
      };
    } catch {
      return {
        autoConfirmEnabled: true,
        autoConfirmDays: 3,
        confirmRemindAfterDays: 1,
        confirmRemindIntervalHours: 24,
      };
    }
  }

  /**
   * Idempotent periodic runner:
   * 1. Auto-confirms PENDING_CONFIRM payslips past `autoConfirmDueAt` (or `timesheetConfirmedAt + autoConfirmDays`).
   * 2. Sends anti-spam confirmation reminders for remaining PENDING_CONFIRM payslips past `confirmRemindAfterDays`.
   */
  async runOnce(
    now = new Date(),
    ctx?: AuditContext,
  ): Promise<AutoConfirmRunResponse> {
    if (this.running) {
      const config = await this.loadPolicyConfig();
      return {
        skipped: true,
        autoConfirmEnabled: config.autoConfirmEnabled,
        autoConfirmDays: config.autoConfirmDays,
        confirmedIds: [],
        confirmedCount: 0,
        skippedLockedCount: 0,
        skippedDisputedCount: 0,
        remindedIds: [],
        remindedCount: 0,
        ranAt: now.toISOString(),
      };
    }

    this.running = true;
    try {
      const config = await this.loadPolicyConfig();
      const confirmedIds: string[] = [];
      let skippedLockedCount = 0;
      let skippedDisputedCount = 0;

      const lockedPeriods = await this.prisma.payrollPeriod.findMany({
        where: { status: 'LOCKED' },
        select: { payrollMonth: true },
      });
      const lockedMonths = new Set(lockedPeriods.map((p) => p.payrollMonth));

      const tz = await loadCompanyTimezone(this.prisma);

      if (config.autoConfirmEnabled) {
        const fallbackCutoff = new Date(
          now.getTime() - config.autoConfirmDays * MS_PER_DAY,
        );
        const dueCandidates = await this.prisma.payslip.findMany({
          where: {
            status: 'PENDING_CONFIRM',
            OR: [
              { autoConfirmDueAt: { lte: now } },
              {
                autoConfirmDueAt: null,
                timesheetConfirmedAt: { lte: fallbackCutoff },
              },
            ],
          },
          orderBy: [{ autoConfirmDueAt: 'asc' }, { timesheetConfirmedAt: 'asc' }],
          take: 500,
          select: {
            id: true,
            idLabel: true,
            payrollMonth: true,
            employeeId: true,
            employeeNoSnapshot: true,
            fullNameSnapshot: true,
            status: true,
            timesheetConfirmedAt: true,
            autoConfirmDueAt: true,
            disputeStatus: true,
            employee: { select: { userId: true } },
            disputes: {
              where: { status: { in: ['OPEN', 'IN_PROGRESS'] } },
              select: { id: true },
              take: 1,
            },
          },
        });

        for (const candidate of dueCandidates) {
          if (lockedMonths.has(candidate.payrollMonth)) {
            skippedLockedCount += 1;
            continue;
          }
          if (
            candidate.disputeStatus === 'OPEN' ||
            candidate.disputeStatus === 'IN_PROGRESS' ||
            (candidate.disputes && candidate.disputes.length > 0)
          ) {
            skippedDisputedCount += 1;
            continue;
          }

          const reason = `Hệ thống tự động xác nhận phiếu lương sau ${config.autoConfirmDays} ngày không có phản hồi`;
          const changes: PayslipHistoryChangeItem[] = [
            {
              field: 'status',
              label: 'Trạng thái',
              before: 'PENDING_CONFIRM',
              after: 'CONFIRMED',
            },
            {
              field: 'autoConfirmed',
              label: 'Tự động xác nhận',
              before: false,
              after: true,
            },
          ];

          const applied = await this.prisma.$transaction(async (tx) => {
            const updated = await tx.payslip.updateMany({
              where: { id: candidate.id, status: 'PENDING_CONFIRM' },
              data: {
                status: 'CONFIRMED',
                confirmedAt: now,
                confirmedById: null,
                confirmedOnBehalf: false,
                autoConfirmed: true,
                confirmReason: reason,
              },
            });
            if (updated.count === 0) {
              return false;
            }

            await tx.payslipHistory.create({
              data: {
                payslipId: candidate.id,
                action: 'AUTO_CONFIRMED',
                fromStatus: 'PENDING_CONFIRM',
                toStatus: 'CONFIRMED',
                isOnBehalf: false,
                beforeValue: {
                  status: 'PENDING_CONFIRM',
                  autoConfirmed: false,
                } as Prisma.InputJsonValue,
                afterValue: {
                  status: 'CONFIRMED',
                  autoConfirmed: true,
                  confirmedAt: now.toISOString(),
                } as Prisma.InputJsonValue,
                reason,
                note: reason,
                changes: changes as unknown as Prisma.InputJsonValue,
                metadata: {
                  autoConfirmed: true,
                  autoConfirmDays: config.autoConfirmDays,
                  autoConfirmDueAt:
                    candidate.autoConfirmDueAt?.toISOString() ?? null,
                  timesheetConfirmedAt:
                    candidate.timesheetConfirmedAt?.toISOString() ?? null,
                } as Prisma.InputJsonValue,
                actorId: null,
              },
            });
            return true;
          });

          if (!applied) continue;
          confirmedIds.push(candidate.id);

          await this.audit.record({
            action: 'APPROVE',
            entity: 'Payslip',
            entityId: candidate.id,
            before: { status: 'PENDING_CONFIRM', autoConfirmed: false },
            after: {
              status: 'CONFIRMED',
              autoConfirmed: true,
              confirmReason: reason,
              confirmedAt: now.toISOString(),
            },
            ctx: ctx ?? { actorId: undefined, ua: 'payslip-auto-confirm-worker' },
          });

          await this.notifyEmployeeSafe(candidate.employee?.userId, {
            type: 'PAYSLIP_AUTO_CONFIRMED',
            title: `Phiếu lương tháng ${this.formatMonthVn(candidate.payrollMonth)} đã tự động xác nhận`,
            body: `Phiếu lương ${candidate.idLabel} kỳ ${this.formatMonthVn(candidate.payrollMonth)} đã được hệ thống tự động xác nhận sau ${config.autoConfirmDays} ngày chờ phản hồi.`,
            data: {
              payslipId: candidate.id,
              idLabel: candidate.idLabel,
              payrollMonth: candidate.payrollMonth,
              status: 'CONFIRMED',
              autoConfirmed: true,
              autoConfirmDays: config.autoConfirmDays,
              actionUrl: `/dashboard/bang-luong?tab=my-payslips&payslipId=${candidate.id}`,
            },
          });
        }
      }

      // Periodic reminders for remaining PENDING_CONFIRM payslips past `confirmRemindAfterDays`
      const remindedIds: string[] = [];
      const remindThreshold = new Date(
        now.getTime() - config.confirmRemindAfterDays * MS_PER_DAY,
      );
      const cooldownThreshold = new Date(
        now.getTime() - config.confirmRemindIntervalHours * MS_PER_HOUR,
      );

      const reminderCandidates = await this.prisma.payslip.findMany({
        where: {
          status: 'PENDING_CONFIRM',
          timesheetConfirmedAt: { lte: remindThreshold },
          OR: [
            { lastConfirmReminderAt: null },
            { lastConfirmReminderAt: { lte: cooldownThreshold } },
          ],
        },
        orderBy: [{ timesheetConfirmedAt: 'asc' }],
        take: 500,
        select: {
          id: true,
          idLabel: true,
          payrollMonth: true,
          employeeId: true,
          employeeNoSnapshot: true,
          fullNameSnapshot: true,
          timesheetConfirmedAt: true,
          autoConfirmDueAt: true,
          lastConfirmReminderAt: true,
          confirmReminderCount: true,
          disputeStatus: true,
          employee: { select: { userId: true } },
        },
      });

      for (const candidate of reminderCandidates) {
        if (lockedMonths.has(candidate.payrollMonth)) continue;
        if (
          candidate.disputeStatus === 'OPEN' ||
          candidate.disputeStatus === 'IN_PROGRESS'
        ) {
          continue;
        }
        const ok = await this.dispatchReminderForPayslip({
          payslip: candidate,
          now,
          tz,
          config,
          actorId: null,
          source: 'AUTO_JOB',
        });
        if (ok) {
          remindedIds.push(candidate.id);
        }
      }

      return {
        skipped: false,
        autoConfirmEnabled: config.autoConfirmEnabled,
        autoConfirmDays: config.autoConfirmDays,
        confirmedIds,
        confirmedCount: confirmedIds.length,
        skippedLockedCount,
        skippedDisputedCount,
        remindedIds,
        remindedCount: remindedIds.length,
        ranAt: now.toISOString(),
      };
    } finally {
      this.running = false;
    }
  }

  /**
   * Admin/HR/Manager manual reminder API (`POST /payroll/payslips/remind-confirm`).
   * Respects `confirmRemindIntervalHours` anti-spam window unless Admin/HR passes `force: true`.
   */
  async remindPendingConfirmations(
    dto: RemindConfirmPayslipsDto,
    user: RequestUser,
    ctx: AuditContext,
    now = new Date(),
  ): Promise<RemindConfirmPayslipsResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.CONFIRM);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException(
        'Không có quyền gửi nhắc nhân viên xác nhận phiếu lương',
      );
    }

    const force = dto?.force === true;
    if (force && scope !== 'ALL') {
      throw new ForbiddenException(
        'Chỉ Admin hoặc Nhân sự (phạm vi toàn công ty) mới được bỏ qua giới hạn chống nhắc trùng lặp',
      );
    }

    const config = await this.loadPolicyConfig();
    const tz = await loadCompanyTimezone(this.prisma);

    let targets: Array<{
      id: string;
      idLabel: string;
      payrollMonth: string;
      employeeId: string;
      branchId: string | null;
      employeeNoSnapshot: string;
      fullNameSnapshot: string;
      status: PayslipStatus;
      timesheetConfirmedAt: Date | null;
      autoConfirmDueAt: Date | null;
      lastConfirmReminderAt: Date | null;
      confirmReminderCount: number;
      employee?: {
        userId: string | null;
        primaryBranchId: string | null;
      } | null;
    }> = [];

    if (Array.isArray(dto?.payslipIds) && dto.payslipIds.length > 0) {
      const uniqueIds = [
        ...new Set(dto.payslipIds.map((id) => id.trim()).filter(Boolean)),
      ];
      targets = await this.prisma.payslip.findMany({
        where: { id: { in: uniqueIds } },
        select: {
          id: true,
          idLabel: true,
          payrollMonth: true,
          employeeId: true,
          branchId: true,
          employeeNoSnapshot: true,
          fullNameSnapshot: true,
          status: true,
          timesheetConfirmedAt: true,
          autoConfirmDueAt: true,
          lastConfirmReminderAt: true,
          confirmReminderCount: true,
          employee: { select: { userId: true, primaryBranchId: true } },
        },
      });
      if (scope === 'BRANCH') {
        for (const target of targets) {
          this.assertTargetWithinManagedBranch(target, user);
        }
      }
    } else if (dto?.payrollMonth) {
      if (!PAYROLL_MONTH_PATTERN.test(dto.payrollMonth)) {
        throw new BadRequestException(
          'payrollMonth phải có định dạng YYYY-MM (ví dụ 2026-12)',
        );
      }
      const where: Prisma.PayslipWhereInput = {
        payrollMonth: dto.payrollMonth,
        status: 'PENDING_CONFIRM',
      };
      if (scope === 'BRANCH') {
        const managedIds = this.resolveManagedBranchIds(user, dto.payrollMonth);
        if (dto.branchId) {
          if (!managedIds.includes(dto.branchId)) {
            throw new ForbiddenException(
              'Không có quyền nhắc xác nhận phiếu lương ngoài chi nhánh quản lý',
            );
          }
          where.branchId = dto.branchId;
        } else {
          if (managedIds.length === 0) {
            return {
              remindedIds: [],
              remindedCount: 0,
              skippedCount: 0,
              skipped: [],
            };
          }
          where.branchId = { in: managedIds };
        }
      } else if (dto.branchId) {
        where.branchId = dto.branchId;
      }

      targets = await this.prisma.payslip.findMany({
        where,
        orderBy: [{ employeeNoSnapshot: 'asc' }],
        take: 200,
        select: {
          id: true,
          idLabel: true,
          payrollMonth: true,
          employeeId: true,
          branchId: true,
          employeeNoSnapshot: true,
          fullNameSnapshot: true,
          status: true,
          timesheetConfirmedAt: true,
          autoConfirmDueAt: true,
          lastConfirmReminderAt: true,
          confirmReminderCount: true,
          employee: { select: { userId: true, primaryBranchId: true } },
        },
      });
    } else {
      throw new BadRequestException(
        'Cần truyền payslipIds hoặc payrollMonth để gửi nhắc xác nhận phiếu lương',
      );
    }

    const months = [...new Set(targets.map((t) => t.payrollMonth))];
    const lockedPeriods =
      months.length > 0
        ? await this.prisma.payrollPeriod.findMany({
            where: { payrollMonth: { in: months }, status: 'LOCKED' },
            select: { payrollMonth: true },
          })
        : [];
    const lockedMonths = new Set(lockedPeriods.map((p) => p.payrollMonth));

    const cooldownMs = config.confirmRemindIntervalHours * MS_PER_HOUR;
    const remindedIds: string[] = [];
    const skipped: ConfirmBatchSkippedItem[] = [];

    for (const target of targets) {
      if (lockedMonths.has(target.payrollMonth)) {
        skipped.push({
          payslipId: target.id,
          employeeNo: target.employeeNoSnapshot,
          fullName: target.fullNameSnapshot,
          reason: `Kỳ lương ${this.formatMonthVn(target.payrollMonth)} đã bị khóa`,
        });
        continue;
      }
      if (target.status !== 'PENDING_CONFIRM') {
        skipped.push({
          payslipId: target.id,
          employeeNo: target.employeeNoSnapshot,
          fullName: target.fullNameSnapshot,
          reason: `Phiếu đang ở trạng thái ${PAYSLIP_STATUS_LABELS[target.status] ?? target.status}`,
        });
        continue;
      }
      if (!target.employee?.userId) {
        skipped.push({
          payslipId: target.id,
          employeeNo: target.employeeNoSnapshot,
          fullName: target.fullNameSnapshot,
          reason: 'Nhân viên chưa gắn tài khoản người dùng để nhận thông báo',
        });
        continue;
      }
      if (
        !force &&
        target.lastConfirmReminderAt &&
        now.getTime() - target.lastConfirmReminderAt.getTime() < cooldownMs
      ) {
        skipped.push({
          payslipId: target.id,
          employeeNo: target.employeeNoSnapshot,
          fullName: target.fullNameSnapshot,
          reason: `Đã gửi nhắc xác nhận trong vòng ${config.confirmRemindIntervalHours} giờ gần đây`,
        });
        continue;
      }

      const dispatched = await this.dispatchReminderForPayslip({
        payslip: target,
        now,
        tz,
        config,
        actorId: user.id,
        source: 'MANUAL',
      });
      if (dispatched) {
        remindedIds.push(target.id);
      } else {
        skipped.push({
          payslipId: target.id,
          employeeNo: target.employeeNoSnapshot,
          fullName: target.fullNameSnapshot,
          reason: 'Phiếu lương không còn ở trạng thái Chờ xác nhận',
        });
      }
    }

    if (remindedIds.length > 0) {
      await this.audit.record({
        action: 'UPDATE',
        entity: 'PayslipReminder',
        entityId: dto.payrollMonth ?? remindedIds[0],
        after: {
          remindedCount: remindedIds.length,
          skippedCount: skipped.length,
          remindedIds,
          force,
        },
        ctx,
      });
    }

    return {
      remindedIds,
      remindedCount: remindedIds.length,
      skippedCount: skipped.length,
      skipped,
    };
  }

  private async dispatchReminderForPayslip(params: {
    payslip: {
      id: string;
      idLabel: string;
      payrollMonth: string;
      employeeNoSnapshot: string;
      fullNameSnapshot: string;
      autoConfirmDueAt: Date | null;
      confirmReminderCount: number;
      employee?: { userId: string | null } | null;
    };
    now: Date;
    tz: string;
    config: AutoConfirmPolicyConfig;
    actorId: string | null;
    source: 'AUTO_JOB' | 'MANUAL';
  }): Promise<boolean> {
    const { payslip, now, tz, config, actorId, source } = params;
    const ownerUserId = payslip.employee?.userId;
    if (!ownerUserId) return false;

    const nextCount = (payslip.confirmReminderCount ?? 0) + 1;
    const dueDateHint = payslip.autoConfirmDueAt
      ? ` (hạn tự xác nhận: ${this.formatIsoToVnDate(isoDateInTimeZone(payslip.autoConfirmDueAt, tz))})`
      : '';
    const historyNote =
      source === 'MANUAL'
        ? `Quản lý gửi nhắc xác nhận phiếu lương lần ${nextCount}${dueDateHint}`
        : `Hệ thống tự động nhắc xác nhận phiếu lương lần ${nextCount}${dueDateHint}`;

    const applied = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payslip.updateMany({
        where: { id: payslip.id, status: 'PENDING_CONFIRM' },
        data: {
          lastConfirmReminderAt: now,
          confirmReminderCount: { increment: 1 },
        },
      });
      if (updated.count === 0) return false;

      await tx.payslipHistory.create({
        data: {
          payslipId: payslip.id,
          action: 'CONFIRM_REMINDED',
          fromStatus: 'PENDING_CONFIRM',
          toStatus: 'PENDING_CONFIRM',
          reason: historyNote,
          note: historyNote,
          metadata: {
            source,
            reminderCount: nextCount,
            autoConfirmDueAt: payslip.autoConfirmDueAt?.toISOString() ?? null,
          } as Prisma.InputJsonValue,
          actorId,
        },
      });
      return true;
    });

    if (!applied) return false;

    const monthVn = this.formatMonthVn(payslip.payrollMonth);
    const bodySuffix =
      config.autoConfirmEnabled && payslip.autoConfirmDueAt
        ? ` Nếu không có phản hồi, hệ thống sẽ tự động xác nhận sau ngày ${this.formatIsoToVnDate(isoDateInTimeZone(payslip.autoConfirmDueAt, tz))}.`
        : '';

    await this.notifyEmployeeSafe(ownerUserId, {
      type: 'PAYSLIP_CONFIRM_REMINDER',
      title: `Nhắc xác nhận phiếu lương tháng ${monthVn}`,
      body: `Phiếu lương ${payslip.idLabel} kỳ ${monthVn} đang chờ bạn xác nhận. Vui lòng kiểm tra và bấm Xác nhận hoặc gửi Khiếu nại nếu có sai sót.${bodySuffix}`,
      data: {
        payslipId: payslip.id,
        idLabel: payslip.idLabel,
        payrollMonth: payslip.payrollMonth,
        status: 'PENDING_CONFIRM',
        reminderCount: nextCount,
        autoConfirmDueAt: payslip.autoConfirmDueAt?.toISOString() ?? null,
        actionUrl: `/dashboard/bang-luong?tab=my-payslips&payslipId=${payslip.id}`,
      },
    });

    return true;
  }

  private async notifyEmployeeSafe(
    userId: string | null | undefined,
    payload: {
      type: string;
      title: string;
      body: string;
      data: Record<string, unknown>;
    },
  ): Promise<void> {
    if (!this.notifications || !userId) return;
    try {
      await this.notifications.notifyUser(userId, payload);
    } catch (error) {
      this.logger.warn(
        `Failed to dispatch ${payload.type} notification to user ${userId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private resolveManagedBranchIds(
    user: RequestUser,
    payrollMonth: string,
  ): string[] {
    const [year, month] = payrollMonth.split('-').map(Number);
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
    return branchIdsForPeriod(user, start, end);
  }

  private assertTargetWithinManagedBranch(
    target: {
      branchId: string | null;
      payrollMonth: string;
      employee?: { primaryBranchId: string | null } | null;
    },
    user: RequestUser,
  ): void {
    const managed = this.resolveManagedBranchIds(user, target.payrollMonth);
    const effectiveBranch =
      target.branchId ?? target.employee?.primaryBranchId ?? null;
    if (!effectiveBranch || !managed.includes(effectiveBranch)) {
      throw new ForbiddenException(
        'Không có quyền gửi nhắc xác nhận cho nhân viên ngoài chi nhánh quản lý',
      );
    }
  }

  private clampInt(
    value: number | null | undefined,
    min: number,
    max: number,
    fallback: number,
  ): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    const rounded = Math.trunc(value);
    if (rounded < min || rounded > max) return fallback;
    return rounded;
  }

  private formatMonthVn(payrollMonth: string): string {
    const [year, month] = payrollMonth.split('-');
    return `${month}/${year}`;
  }

  private formatIsoToVnDate(isoDate: string): string {
    const [year, month, day] = isoDate.split('-');
    return `${day}/${month}/${year}`;
  }
}
