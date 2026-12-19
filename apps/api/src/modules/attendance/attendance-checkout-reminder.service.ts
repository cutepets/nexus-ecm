import {
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  isoDateInTimeZone,
  loadCompanyTimezone,
  workDateInTimeZone,
} from '../../common/utils/company-time';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  type CheckoutReminderStageValue,
  matchSessionsToShiftSegments,
  resolveDueCheckoutReminderStage,
  resolveShiftSegmentsForWorkDate,
  type ShiftScheduleInput,
} from './attendance-status.util';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import {
  CheckoutReminderDispatcher,
  type CheckoutReminderPayload,
  reminderDispatchKey,
} from './checkout-reminder-channel';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { EffectiveAttendanceResolver } from './effective-attendance.resolver';

const DEFAULT_INTERVAL_MS = 60_000;

export interface CheckoutReminderCycleResult {
  checked: number;
  sent: number;
  skipped: number;
}

type AttendanceApprovalScheduleMeta = {
  manualScheduleTimes?: {
    startTime?: string;
    endTime?: string;
    secondStartTime?: string;
    secondEndTime?: string;
  };
};

/**
 * 1-minute background job that reminds employees who checked in without
 * checking out yet:
 * - Stage 1 (`SHIFT_END`): at shift end time (`now >= shiftEndAt`)
 * - Stage 2 (`OVERDUE_15M`): more than 15 minutes past shift end (`now > shiftEndAt + 15m`)
 *
 * Strictly bounded to at most 2 reminders per open shift session via durable DB
 * idempotency (`attendance_checkout_reminder_dispatches`) and routed through
 * `CheckoutReminderDispatcher` channel adapters (`in-app` active now; future
 * channels like Zalo can be plugged in without changing this scheduler).
 */
@Injectable()
export class AttendanceCheckoutReminderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AttendanceCheckoutReminderService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatcher: CheckoutReminderDispatcher,
    @Optional() private readonly effectiveResolver?: EffectiveAttendanceResolver,
  ) {}

  private getEffectiveResolver(): EffectiveAttendanceResolver {
    return this.effectiveResolver ?? new EffectiveAttendanceResolver(this.prisma);
  }

  onModuleInit() {
    if (process.env.CHECKOUT_REMINDER_ENABLED === 'false' || process.env.NODE_ENV === 'test') {
      return;
    }
    const configured = Number(process.env.CHECKOUT_REMINDER_INTERVAL_MS ?? DEFAULT_INTERVAL_MS);
    const interval =
      Number.isFinite(configured) && configured >= 10_000 ? configured : DEFAULT_INTERVAL_MS;
    this.timer = setInterval(() => {
      void this.runOnce().catch((error: unknown) => {
        this.logger.warn(`Checkout reminder cycle failed: ${(error as Error).message}`);
      });
    }, interval);
    this.timer.unref();
    void this.runOnce().catch((error: unknown) => {
      this.logger.warn(`Initial checkout reminder cycle failed: ${(error as Error).message}`);
    });
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async runOnce(now = new Date()): Promise<CheckoutReminderCycleResult> {
    if (this.running) {
      return { checked: 0, sent: 0, skipped: 0 };
    }
    this.running = true;
    let checked = 0;
    let sent = 0;
    let skipped = 0;

    try {
      const timezone = await loadCompanyTimezone(this.prisma);
      const todayWorkDate = workDateInTimeZone(now, timezone);
      const yesterdayWorkDate = new Date(todayWorkDate.getTime() - 86_400_000);

      // Scan open sessions from yesterday and today (covers overnight shifts while
      // never re-triggering old unclosed sessions from previous days).
      const openSessions = await this.prisma.attendanceSession.findMany({
        where: {
          checkOutAt: null,
          attendance: {
            workDate: { gte: yesterdayWorkDate, lte: todayWorkDate },
            status: { notIn: ['LEAVE', 'PERMIT', 'ABSENT'] },
            employee: {
              deletedAt: null,
              user: { isActive: true },
            },
          },
        },
        select: {
          id: true,
          attendanceId: true,
          sequence: true,
          checkInAt: true,
          checkOutAt: true,
          attendance: {
            select: {
              id: true,
              employeeId: true,
              workDate: true,
              status: true,
              approvalStatus: true,
              approvalUpdate: true,
              manualWorkScheduleId: true,
              manualWorkScheduleName: true,
              employee: {
                select: {
                  id: true,
                  userId: true,
                  fullName: true,
                  phone: true,
                },
              },
              sessions: {
                select: {
                  id: true,
                  sequence: true,
                  checkInAt: true,
                  checkOutAt: true,
                },
                orderBy: { sequence: 'asc' },
              },
            },
          },
        },
      });

      if (!openSessions.length) {
        return { checked: 0, sent: 0, skipped: 0 };
      }

      const attendanceMap = new Map<string, (typeof openSessions)[number]['attendance']>();
      for (const session of openSessions) {
        attendanceMap.set(session.attendance.id, session.attendance);
      }
      const attendances = [...attendanceMap.values()];
      const employeeIds = [...new Set(attendances.map((item) => item.employeeId))];
      const workDates = [
        ...new Map(attendances.map((item) => [item.workDate.getTime(), item.workDate])).values(),
      ];
      const monthStarts = [
        ...new Map(
          workDates.map((d) => {
            const ms = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
            return [ms.getTime(), ms] as const;
          }),
        ).values(),
      ];
      const manualWorkScheduleIds = [
        ...new Set(
          attendances
            .map((item) => item.manualWorkScheduleId)
            .filter((id): id is string => Boolean(id)),
        ),
      ];
      const openSessionIds = openSessions.map((item) => item.id);

      const [
        approvedLeaves,
        dailySchedules,
        overrides,
        assignments,
        rosterMonths,
        manualWorkSchedules,
        existingDispatches,
      ] = await Promise.all([
        typeof this.prisma.leaveRequest?.findMany === 'function'
          ? this.prisma.leaveRequest.findMany({
              where: {
                employeeId: { in: employeeIds },
                status: 'APPROVED',
                startDate: { lte: todayWorkDate },
                endDate: { gte: yesterdayWorkDate },
              },
              select: { employeeId: true, startDate: true, endDate: true },
            })
          : Promise.resolve([]),
        typeof this.prisma.employeeDailySchedule?.findMany === 'function'
          ? this.prisma.employeeDailySchedule.findMany({
              where: {
                employeeId: { in: employeeIds },
                workDate: { in: workDates },
              },
              include: {
                workSchedule: true,
                segments: {
                  orderBy: { sequence: 'asc' },
                  select: { startTime: true, endTime: true },
                },
              },
            })
          : Promise.resolve([]),
        typeof this.prisma.employeeScheduleOverride?.findMany === 'function'
          ? this.prisma.employeeScheduleOverride.findMany({
              where: {
                employeeId: { in: employeeIds },
                workDate: { in: workDates },
              },
              include: { workSchedule: true },
            })
          : Promise.resolve([]),
        typeof this.prisma.employeeWorkScheduleAssignment?.findMany === 'function'
          ? this.prisma.employeeWorkScheduleAssignment.findMany({
              where: {
                employeeId: { in: employeeIds },
                effectiveFrom: { lte: todayWorkDate },
                OR: [{ effectiveTo: null }, { effectiveTo: { gte: yesterdayWorkDate } }],
              },
              include: { workSchedule: true },
              orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
            })
          : Promise.resolve([]),
        typeof this.prisma.workRosterMonth?.findMany === 'function'
          ? this.prisma.workRosterMonth.findMany({
              where: { monthStart: { in: monthStarts } },
              select: { monthStart: true },
            })
          : Promise.resolve([]),
        manualWorkScheduleIds.length && typeof this.prisma.workSchedule?.findMany === 'function'
          ? this.prisma.workSchedule.findMany({
              where: { id: { in: manualWorkScheduleIds } },
              select: {
                id: true,
                name: true,
                startTime: true,
                endTime: true,
                secondStartTime: true,
                secondEndTime: true,
              },
            })
          : Promise.resolve(
              [] as Array<{
                id: string;
                name: string;
                startTime: string;
                endTime: string;
                secondStartTime: string | null;
                secondEndTime: string | null;
              }>,
            ),
        typeof this.prisma.attendanceCheckoutReminderDispatch?.findMany === 'function'
          ? this.prisma.attendanceCheckoutReminderDispatch.findMany({
              where: { attendanceSessionId: { in: openSessionIds } },
              select: { attendanceSessionId: true, stage: true, channel: true },
            })
          : Promise.resolve([]),
      ]);

      const generatedRosterMonthTimes = new Set(
        rosterMonths.map((item) => item.monthStart.getTime()),
      );
      const manualScheduleById = new Map(manualWorkSchedules.map((item) => [item.id, item]));
      const preloadedSentKeys = new Set(
        existingDispatches.map((item) =>
          reminderDispatchKey(
            item.attendanceSessionId,
            item.stage as CheckoutReminderStageValue,
            item.channel,
          ),
        ),
      );
      const resolvedEffectiveByKey = await this.getEffectiveResolver().resolveKeys(
        attendances.map((item) => ({ employeeId: item.employeeId, workDate: item.workDate })),
        { timezone, now },
      );

      for (const attendance of attendances) {
        const workDateIso = isoDateInTimeZone(attendance.workDate, 'UTC');
        const resolvedDay = resolvedEffectiveByKey.get(`${attendance.employeeId}:${workDateIso}`);
        const hasApprovedLeave =
          resolvedDay?.effective.hasApprovedLeave ||
          approvedLeaves.some(
            (leave) =>
              leave.employeeId === attendance.employeeId &&
              leave.startDate <= attendance.workDate &&
              leave.endDate >= attendance.workDate,
          );
        if (hasApprovedLeave || !attendance.employee?.userId) {
          skipped += attendance.sessions.filter((s) => !s.checkOutAt).length;
          continue;
        }

        const effectiveSchedule = resolvedDay?.effective.schedule;
        const scheduleInfo = effectiveSchedule
          ? { name: effectiveSchedule.name, schedule: effectiveSchedule }
          : this.resolveScheduleForAttendance(attendance, {
              dailySchedules,
              overrides,
              assignments,
              generatedRosterMonthTimes,
              manualScheduleById,
            });
        if (!scheduleInfo) {
          skipped += attendance.sessions.filter((s) => !s.checkOutAt).length;
          continue;
        }

        const segments = resolveShiftSegmentsForWorkDate(
          attendance.workDate,
          scheduleInfo.schedule,
          timezone,
        );
        if (!segments.length) {
          skipped += attendance.sessions.filter((s) => !s.checkOutAt).length;
          continue;
        }

        const matchedSessions = matchSessionsToShiftSegments(attendance.sessions, segments);

        for (const { session, segment } of matchedSessions) {
          if (session.checkOutAt) continue;
          // Exclude open actual sessions that already have an APPROVED checkout overlay
          // (e.g. APPROVED MISSED_PUNCH / MANUAL_ATTENDANCE / exception request).
          const effectiveMatchingSession = resolvedDay?.effective.sessions.find(
            (es) => (es.id && es.id === session.id) || es.sequence === session.sequence,
          );
          if (effectiveMatchingSession?.checkOutAt) {
            skipped += 1;
            continue;
          }
          checked += 1;
          if (!segment) {
            skipped += 1;
            continue;
          }

          const stage = resolveDueCheckoutReminderStage(segment.endAt, now);
          if (!stage) {
            skipped += 1;
            continue;
          }

          const payload = this.buildPayload({
            attendanceId: attendance.id,
            attendanceSessionId: session.id,
            employeeId: attendance.employee.id,
            userId: attendance.employee.userId,
            employeeName: attendance.employee.fullName,
            employeePhone: attendance.employee.phone,
            workDateIso,
            shiftSequence: segment.sequence,
            shiftName: scheduleInfo.name,
            shiftStartTime: segment.startTime,
            shiftEndTime: segment.endTime,
            shiftEndAt: segment.endAt,
            stage,
          });

          const outcomes = await this.dispatcher.dispatch(payload, preloadedSentKeys);
          const deliveredCount = outcomes.filter((item) => item.status === 'sent').length;
          if (deliveredCount > 0) {
            sent += deliveredCount;
          } else {
            skipped += 1;
          }
        }
      }

      return { checked, sent, skipped };
    } catch (error) {
      this.logger.error(`Checkout reminder job failed: ${(error as Error).message}`);
      return { checked, sent, skipped };
    } finally {
      this.running = false;
    }
  }

  private resolveScheduleForAttendance(
    attendance: {
      employeeId: string;
      workDate: Date;
      approvalStatus: string;
      approvalUpdate: unknown;
      manualWorkScheduleId: string | null;
      manualWorkScheduleName: string | null;
    },
    ctx: {
      dailySchedules: Array<{
        employeeId: string;
        workDate: Date;
        scheduleName: string;
        workSchedule: {
          startTime: string;
          endTime: string;
          secondStartTime: string | null;
          secondEndTime: string | null;
        };
        segments: Array<{ startTime: string; endTime: string }>;
      }>;
      overrides: Array<{
        employeeId: string;
        workDate: Date;
        workSchedule: {
          name: string;
          startTime: string;
          endTime: string;
          secondStartTime: string | null;
          secondEndTime: string | null;
        };
      }>;
      assignments: Array<{
        employeeId: string;
        effectiveFrom: Date;
        effectiveTo: Date | null;
        weekdays: number[];
        workSchedule: {
          name: string;
          startTime: string;
          endTime: string;
          secondStartTime: string | null;
          secondEndTime: string | null;
        };
      }>;
      generatedRosterMonthTimes: Set<number>;
      manualScheduleById: Map<
        string,
        {
          name: string;
          startTime: string;
          endTime: string;
          secondStartTime: string | null;
          secondEndTime: string | null;
        }
      >;
    },
  ): { schedule: ShiftScheduleInput; name: string | null } | null {
    const approvalUpdate = (attendance.approvalUpdate ?? {}) as AttendanceApprovalScheduleMeta;
    if (
      attendance.approvalStatus === 'APPROVED' &&
      approvalUpdate.manualScheduleTimes?.startTime &&
      approvalUpdate.manualScheduleTimes?.endTime
    ) {
      return {
        name: attendance.manualWorkScheduleName ?? 'Thủ công',
        schedule: {
          startTime: approvalUpdate.manualScheduleTimes.startTime,
          endTime: approvalUpdate.manualScheduleTimes.endTime,
          secondStartTime: approvalUpdate.manualScheduleTimes.secondStartTime ?? null,
          secondEndTime: approvalUpdate.manualScheduleTimes.secondEndTime ?? null,
        },
      };
    }

    if (attendance.manualWorkScheduleId) {
      const manual = ctx.manualScheduleById.get(attendance.manualWorkScheduleId);
      if (manual) {
        return {
          name: attendance.manualWorkScheduleName ?? manual.name,
          schedule: manual,
        };
      }
    }

    const daily = ctx.dailySchedules.find(
      (item) =>
        item.employeeId === attendance.employeeId &&
        item.workDate.getTime() === attendance.workDate.getTime(),
    );
    if (daily) {
      return {
        name: daily.scheduleName,
        schedule: daily.segments.length > 0 ? { segments: daily.segments } : daily.workSchedule,
      };
    }

    const override = ctx.overrides.find(
      (item) =>
        item.employeeId === attendance.employeeId &&
        item.workDate.getTime() === attendance.workDate.getTime(),
    );
    if (override) {
      return {
        name: override.workSchedule.name,
        schedule: override.workSchedule,
      };
    }

    const monthStartTime = Date.UTC(
      attendance.workDate.getUTCFullYear(),
      attendance.workDate.getUTCMonth(),
      1,
    );
    if (ctx.generatedRosterMonthTimes.has(monthStartTime)) {
      return null;
    }

    const assignment = ctx.assignments.find(
      (item) =>
        item.employeeId === attendance.employeeId &&
        item.effectiveFrom <= attendance.workDate &&
        (!item.effectiveTo || item.effectiveTo >= attendance.workDate) &&
        (!item.weekdays.length || item.weekdays.includes(attendance.workDate.getUTCDay())),
    );
    if (assignment) {
      return {
        name: assignment.workSchedule.name,
        schedule: assignment.workSchedule,
      };
    }
    return null;
  }

  private buildPayload(input: {
    attendanceId: string;
    attendanceSessionId: string;
    employeeId: string;
    userId: string;
    employeeName: string;
    employeePhone?: string | null;
    workDateIso: string;
    shiftSequence: number;
    shiftName: string | null;
    shiftStartTime: string;
    shiftEndTime: string;
    shiftEndAt: Date;
    stage: CheckoutReminderStageValue;
  }): CheckoutReminderPayload {
    const shiftLabel = `Ca ${input.shiftSequence}`;
    if (input.stage === 'SHIFT_END') {
      return {
        attendanceId: input.attendanceId,
        attendanceSessionId: input.attendanceSessionId,
        employeeId: input.employeeId,
        userId: input.userId,
        employeeName: input.employeeName,
        employeePhone: input.employeePhone,
        workDate: input.workDateIso,
        shiftSequence: input.shiftSequence,
        shiftName: input.shiftName,
        shiftStartTime: input.shiftStartTime,
        shiftEndTime: input.shiftEndTime,
        shiftEndAt: input.shiftEndAt,
        stage: input.stage,
        title: `Nhắc chấm ra ${shiftLabel}`,
        body: `Đã đến giờ kết thúc ${shiftLabel} (${input.shiftStartTime}–${input.shiftEndTime}). Vui lòng chấm ra ngay để ghi nhận đủ công.`,
        actionUrl: '/dashboard/cham-cong',
      };
    }

    return {
      attendanceId: input.attendanceId,
      attendanceSessionId: input.attendanceSessionId,
      employeeId: input.employeeId,
      userId: input.userId,
      employeeName: input.employeeName,
      employeePhone: input.employeePhone,
      workDate: input.workDateIso,
      shiftSequence: input.shiftSequence,
      shiftName: input.shiftName,
      shiftStartTime: input.shiftStartTime,
      shiftEndTime: input.shiftEndTime,
      shiftEndAt: input.shiftEndAt,
      stage: input.stage,
      title: `Cảnh báo quên chấm ra ${shiftLabel}`,
      body: `Đã quá 15 phút sau giờ kết thúc ${shiftLabel} (${input.shiftEndTime}) nhưng bạn chưa chấm ra. Hệ thống đã đánh dấu Quên checkout — hãy gửi đơn xin duyệt sửa giờ.`,
      actionUrl: `/dashboard/cham-cong?requestCorrection=1&workDate=${input.workDateIso}`,
    };
  }
}
