import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import {
  isoDateInTimeZone,
  minutesInTimeZone,
  workDateFromIsoDate,
} from '../../../common/utils/company-time';
import {
  DailyAttendanceApprovalUpdateInput,
  DailyAttendanceDayResult,
  DailyAttendanceRangeParams,
  DailyAttendanceRecordInput,
  DailyAttendanceSessionInput,
  ResolvedScheduleShape,
  ResolvedScheduleSource,
} from './payslip-engine.types';

const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';

interface ComputeDayConfig {
  timezone: string;
  workUnitMode: 'DAILY' | 'HOURLY';
  latePenaltyPerMinute: number;
  missingPunchPenalty: number;
}

interface ComputeDayLeave {
  id: string;
  leaveTypeName: string;
}

interface ComputeDayParams {
  employeeId: string;
  workDate: Date;
  schedule: ResolvedScheduleShape | null;
  scheduleSource: ResolvedScheduleSource | null;
  attendance?: DailyAttendanceRecordInput;
  leave?: ComputeDayLeave;
  config: ComputeDayConfig;
}

/**
 * Shared daily attendance calculator decoupled from TimesheetPeriod (26-25).
 * Loads all attendance, roster, override, assignment, and approved leave rows
 * in a fixed batch (0 N+1 queries) for any `(employeeIds, startDate, endDate)`.
 *
 * Fixes Phase 3 A0 defects:
 * 1) Reads `approvalUpdate.manualLatePenalty` at both top-level and MISSED_PUNCH item,
 *    respects `latePenaltyWaived`, and never double-counts `manualReward` with GĐ2.
 * 2) Counts days with `APPROVED` attendance even when no schedule exists, and does not
 *    exclude `INACTIVE`/`ABANDONED` employees who worked during the range.
 * 3) Only counts `APPROVED` attendance toward worked minutes/pay, while flagging
 *    `PENDING` attendance for warning visibility.
 * 4) When `WorkRosterMonth` exists for a calendar month, resolves shifts strictly from
 *    `EmployeeDailySchedule` (+ manual schedule / `EmployeeScheduleOverride`), never
 *    falling back to `EmployeeWorkScheduleAssignment` (`weekdays = []`) on deleted days.
 */
@Injectable()
export class DailyAttendanceCalculator {
  constructor(private readonly prisma: PrismaService) {}

  async calculateRange(
    params: DailyAttendanceRangeParams,
  ): Promise<Map<string, DailyAttendanceDayResult[]>> {
    const uniqueEmployeeIds = [...new Set(params.employeeIds.filter(Boolean))];
    const result = new Map<string, DailyAttendanceDayResult[]>();
    if (uniqueEmployeeIds.length === 0) {
      return result;
    }

    const startDateIso = this.normalizeIsoDate(params.startDate);
    const endDateIso = this.normalizeIsoDate(params.endDate);
    const startDateDb = workDateFromIsoDate(startDateIso);
    const endDateDb = workDateFromIsoDate(endDateIso);

    if (endDateDb < startDateDb) {
      for (const employeeId of uniqueEmployeeIds) {
        result.set(employeeId, []);
      }
      return result;
    }

    const needCompanySetting =
      params.timezone === undefined ||
      params.workUnitMode === undefined ||
      params.latePenaltyPerMinute === undefined ||
      params.missingPunchPenalty === undefined;

    const monthStarts = this.collectMonthStarts(startDateDb, endDateDb);
    const respectGeneratedRosterMonth = params.respectGeneratedRosterMonth ?? true;

    const [
      companySetting,
      attendances,
      rosterMonths,
      dailySchedules,
      scheduleOverrides,
      scheduleAssignments,
      approvedLeaves,
    ] = await Promise.all([
      needCompanySetting && this.prisma.companySetting?.findUnique
        ? this.prisma.companySetting.findUnique({
            where: { id: 'default' },
            select: {
              timezone: true,
              workUnitMode: true,
              latePenaltyPerMinute: true,
              missingPunchPenalty: true,
            },
          })
        : Promise.resolve(null),
      this.prisma.attendance.findMany({
        where: {
          employeeId: { in: uniqueEmployeeIds },
          workDate: { gte: startDateDb, lte: endDateDb },
        },
        include: {
          sessions: {
            select: { checkInAt: true, checkOutAt: true, sequence: true },
            orderBy: [{ sequence: 'asc' }, { checkInAt: 'asc' }],
          },
        },
      }),
      this.prisma.workRosterMonth?.findMany
        ? this.prisma.workRosterMonth.findMany({
            where: { monthStart: { in: monthStarts } },
            select: { id: true, monthStart: true },
          })
        : Promise.resolve([]),
      this.prisma.employeeDailySchedule?.findMany
        ? this.prisma.employeeDailySchedule.findMany({
            where: {
              employeeId: { in: uniqueEmployeeIds },
              workDate: { gte: startDateDb, lte: endDateDb },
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
      this.prisma.employeeScheduleOverride?.findMany
        ? this.prisma.employeeScheduleOverride.findMany({
            where: {
              employeeId: { in: uniqueEmployeeIds },
              workDate: { gte: startDateDb, lte: endDateDb },
            },
            include: { workSchedule: true },
          })
        : Promise.resolve([]),
      this.prisma.employeeWorkScheduleAssignment?.findMany
        ? this.prisma.employeeWorkScheduleAssignment.findMany({
            where: {
              employeeId: { in: uniqueEmployeeIds },
              effectiveFrom: { lte: endDateDb },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: startDateDb } }],
            },
            include: { workSchedule: true },
            orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
          })
        : Promise.resolve([]),
      this.prisma.leaveRequest?.findMany
        ? this.prisma.leaveRequest.findMany({
            where: {
              employeeId: { in: uniqueEmployeeIds },
              status: 'APPROVED',
              startDate: { lte: endDateDb },
              endDate: { gte: startDateDb },
            },
            select: {
              id: true,
              employeeId: true,
              startDate: true,
              endDate: true,
              leaveType: { select: { name: true } },
            },
          })
        : Promise.resolve([]),
    ]);

    const manualWorkScheduleIds = [
      ...new Set(
        attendances
          .map((item) => item.manualWorkScheduleId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const manualWorkSchedules = manualWorkScheduleIds.length
      ? await this.prisma.workSchedule.findMany({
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
      : [];

    const config: ComputeDayConfig = {
      timezone: params.timezone ?? companySetting?.timezone ?? DEFAULT_TIMEZONE,
      workUnitMode:
        params.workUnitMode ??
        (companySetting?.workUnitMode === 'HOURLY' ? 'HOURLY' : 'DAILY'),
      latePenaltyPerMinute:
        params.latePenaltyPerMinute ?? Number(companySetting?.latePenaltyPerMinute ?? 0),
      missingPunchPenalty:
        params.missingPunchPenalty ?? Number(companySetting?.missingPunchPenalty ?? 0),
    };

    const rosterMonthKeys = new Set(
      rosterMonths.map((item) => this.isoMonthFromUtcDate(item.monthStart)),
    );

    const attendanceByKey = new Map<string, DailyAttendanceRecordInput>();
    for (const att of attendances) {
      const key = `${att.employeeId}:${this.isoDayFromUtcDate(att.workDate)}`;
      attendanceByKey.set(key, {
        id: att.id,
        employeeId: att.employeeId,
        workDate: att.workDate,
        checkInAt: att.checkInAt,
        checkOutAt: att.checkOutAt,
        approvalStatus: att.approvalStatus,
        approvalUpdate: att.approvalUpdate,
        manualWorkScheduleId: att.manualWorkScheduleId,
        manualWorkScheduleName: att.manualWorkScheduleName,
        latePenaltyWaived: att.latePenaltyWaived,
        sessions: (att.sessions ?? []).map((s) => ({
          checkInAt: s.checkInAt,
          checkOutAt: s.checkOutAt,
        })),
      });
    }

    const dailyScheduleByKey = new Map<string, ResolvedScheduleShape>();
    for (const item of dailySchedules) {
      const key = `${item.employeeId}:${this.isoDayFromUtcDate(item.workDate)}`;
      const segments = item.segments ?? [];
      dailyScheduleByKey.set(key, {
        id: item.workSchedule.id,
        name: item.scheduleName,
        startTime: segments[0]?.startTime ?? item.workSchedule.startTime,
        endTime: segments[0]?.endTime ?? item.workSchedule.endTime,
        secondStartTime: segments[1]?.startTime ?? null,
        secondEndTime: segments[1]?.endTime ?? null,
      });
    }

    const overrideByKey = new Map<string, ResolvedScheduleShape>();
    for (const item of scheduleOverrides) {
      const key = `${item.employeeId}:${this.isoDayFromUtcDate(item.workDate)}`;
      overrideByKey.set(key, {
        id: item.workSchedule.id,
        name: item.workSchedule.name,
        startTime: item.workSchedule.startTime,
        endTime: item.workSchedule.endTime,
        secondStartTime: item.workSchedule.secondStartTime,
        secondEndTime: item.workSchedule.secondEndTime,
      });
    }

    const assignmentsByEmployee = new Map<string, typeof scheduleAssignments>();
    for (const assignment of scheduleAssignments) {
      const list = assignmentsByEmployee.get(assignment.employeeId) ?? [];
      list.push(assignment);
      assignmentsByEmployee.set(assignment.employeeId, list);
    }

    const manualScheduleById = new Map<string, ResolvedScheduleShape>(
      manualWorkSchedules.map((s) => [s.id, s]),
    );

    const leaveByKey = new Map<string, ComputeDayLeave>();
    for (const leave of approvedLeaves) {
      const clampedStart = leave.startDate < startDateDb ? startDateDb : leave.startDate;
      const clampedEnd = leave.endDate > endDateDb ? endDateDb : leave.endDate;
      for (
        let cur = new Date(clampedStart);
        cur <= clampedEnd;
        cur.setUTCDate(cur.getUTCDate() + 1)
      ) {
        const key = `${leave.employeeId}:${this.isoDayFromUtcDate(cur)}`;
        if (!leaveByKey.has(key)) {
          leaveByKey.set(key, {
            id: leave.id,
            leaveTypeName: leave.leaveType.name,
          });
        }
      }
    }

    const allDates: Date[] = [];
    for (
      let cursor = new Date(startDateDb);
      cursor <= endDateDb;
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    ) {
      allDates.push(new Date(cursor));
    }

    for (const employeeId of uniqueEmployeeIds) {
      const empAssignments = assignmentsByEmployee.get(employeeId) ?? [];
      const days: DailyAttendanceDayResult[] = [];

      for (const workDate of allDates) {
        const dateIso = this.isoDayFromUtcDate(workDate);
        const monthKey = dateIso.slice(0, 7);
        const key = `${employeeId}:${dateIso}`;
        const attendance = attendanceByKey.get(key);
        const leave = leaveByKey.get(key);

        const resolved = this.resolveScheduleForDay({
          workDate,
          monthKey,
          attendance,
          dailySchedule: dailyScheduleByKey.get(key),
          overrideSchedule: overrideByKey.get(key),
          assignments: empAssignments,
          manualScheduleById,
          rosterMonthExists: respectGeneratedRosterMonth && rosterMonthKeys.has(monthKey),
        });

        days.push(
          this.computeDay({
            employeeId,
            workDate,
            schedule: resolved.schedule,
            scheduleSource: resolved.source,
            attendance,
            leave,
            config,
          }),
        );
      }

      result.set(employeeId, days);
    }

    return result;
  }

  /**
   * Pure single-day calculation helper (testable independently of DB).
   */
  computeDay(params: ComputeDayParams): DailyAttendanceDayResult {
    const { employeeId, workDate, schedule, scheduleSource, attendance, leave, config } = params;
    const dateIso = this.isoDayFromUtcDate(workDate);
    const dayOfWeek = workDate.getUTCDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

    const hasPendingAttendance = attendance?.approvalStatus === 'PENDING';
    const approvedAttendance =
      attendance?.approvalStatus === 'APPROVED' ? attendance : undefined;

    const approvalUpdate = this.asApprovalUpdate(approvedAttendance?.approvalUpdate);
    const approvedItems = Array.isArray(approvalUpdate?.items) ? approvalUpdate.items : [];

    const overtimeApprovedMinutes = approvedItems.reduce(
      (total, item) =>
        item.type === 'OVERTIME' && item.decision === 'APPROVED'
          ? total + Math.max(0, Number(item.overtimeApprovedMinutes ?? item.overtimeMinutes ?? 0))
          : total,
      0,
    );

    const sessions = this.extractSessions(approvedAttendance);

    let scheduledMinutes = 0;
    let regularWorkedMinutes = 0;
    let overtimeMinutes = 0;
    let lateMinutes = 0;
    let earlyLeaveMinutes = 0;

    if (schedule) {
      const segments = [
        { start: schedule.startTime, end: schedule.endTime },
        ...(schedule.secondStartTime && schedule.secondEndTime
          ? [{ start: schedule.secondStartTime, end: schedule.secondEndTime }]
          : []),
      ];

      scheduledMinutes = segments.reduce(
        (sum, seg) => sum + this.segmentMinutes(seg.start, seg.end),
        0,
      );

      for (const [index, segment] of segments.entries()) {
        const session = sessions[index];
        if (!session) continue;
        const startMinute = this.timeMinutes(segment.start);
        const endMinute = this.timeMinutes(segment.end);
        const checkInMinute = minutesInTimeZone(session.checkInAt, config.timezone);
        lateMinutes += Math.max(0, checkInMinute - startMinute);

        if (!session.checkOutAt) continue;
        const checkOutMinute = minutesInTimeZone(session.checkOutAt, config.timezone);
        const effectiveStart = Math.max(checkInMinute, startMinute);
        const effectiveEnd = Math.min(checkOutMinute, endMinute);
        regularWorkedMinutes += Math.max(0, effectiveEnd - effectiveStart);

        if (index === segments.length - 1) {
          overtimeMinutes += Math.max(
            0,
            checkOutMinute - Math.max(checkInMinute, endMinute),
          );
        }
        earlyLeaveMinutes += Math.max(0, endMinute - checkOutMinute);
      }
    } else if (approvedAttendance) {
      // Bug fix 2: unscheduled day with APPROVED attendance still counts worked minutes
      for (const session of sessions) {
        if (!session.checkOutAt) continue;
        const diffMs = session.checkOutAt.getTime() - session.checkInAt.getTime();
        if (diffMs > 0) {
          regularWorkedMinutes += Math.round(diffMs / 60_000);
        }
      }
    }

    const workedMinutes = regularWorkedMinutes + overtimeApprovedMinutes;
    const roundedWorkMinutes = workedMinutes;

    const missingPunch = Boolean(
      approvedAttendance &&
        sessions.length > 0 &&
        sessions.some((session) => !session.checkOutAt),
    );

    const approvedMissedPunch = approvedItems.find(
      (item) => item.type === 'MISSED_PUNCH' && item.decision === 'APPROVED',
    );

    // Bug fix 1: read both top-level `approvalUpdate.manualLatePenalty` (written by
    // AttendanceService.updateAdjustment) and item-level `MISSED_PUNCH.manualLatePenalty`,
    // respect `latePenaltyWaived`, and never double-count `manualReward`.
    const latePenaltyWaived = Boolean(
      approvedAttendance?.latePenaltyWaived || approvalUpdate?.latePenaltyWaived,
    );
    const topLevelManualLatePenalty = this.finiteNonNegative(approvalUpdate?.manualLatePenalty);
    const itemManualLatePenalty = this.finiteNonNegative(approvedMissedPunch?.manualLatePenalty);

    let latePenalty = 0;
    if (!approvedAttendance || latePenaltyWaived) {
      latePenalty = 0;
    } else if (topLevelManualLatePenalty !== undefined) {
      latePenalty = topLevelManualLatePenalty;
    } else if (itemManualLatePenalty !== undefined) {
      latePenalty = itemManualLatePenalty;
    } else {
      latePenalty = lateMinutes * config.latePenaltyPerMinute;
    }

    const itemMissingPunchPenalty = this.finiteNonNegative(
      approvedMissedPunch?.missingPunchPenalty,
    );
    let missingPunchPenalty = 0;
    if (!approvedAttendance) {
      missingPunchPenalty = 0;
    } else if (itemMissingPunchPenalty !== undefined) {
      missingPunchPenalty = itemMissingPunchPenalty;
    } else if (missingPunch) {
      missingPunchPenalty = config.missingPunchPenalty;
    }

    const overtimeWorkUnits =
      scheduledMinutes > 0 ? overtimeApprovedMinutes / scheduledMinutes : 0;
    const timesheetWorkUnits =
      config.workUnitMode === 'HOURLY'
        ? roundedWorkMinutes / 60
        : scheduledMinutes > 0
          ? Math.min(1, regularWorkedMinutes / scheduledMinutes) + overtimeWorkUnits
          : roundedWorkMinutes / 60;

    return {
      employeeId,
      workDate,
      date: dateIso,
      dayOfWeek,
      isWeekend,
      isScheduledDay: Boolean(schedule),
      scheduleSource,
      schedule,
      scheduledMinutes,
      regularWorkedMinutes,
      overtimeMinutes,
      overtimeApprovedMinutes,
      workedMinutes,
      roundedWorkMinutes,
      timesheetWorkUnits,
      lateMinutes,
      earlyLeaveMinutes,
      latePenalty,
      latePenaltyWaived,
      missingPunch,
      missingPunchPenalty,
      hasApprovedLeave: Boolean(leave),
      leaveRequestId: leave?.id ?? null,
      leaveTypeName: leave?.leaveTypeName ?? null,
      attendanceId: attendance?.id ?? null,
      approvedAttendanceId: approvedAttendance?.id ?? null,
      attendanceApprovalStatus: attendance?.approvalStatus ?? null,
      hasPendingAttendance,
      pendingAttendanceId: hasPendingAttendance ? (attendance?.id ?? null) : null,
    };
  }

  private resolveScheduleForDay(params: {
    workDate: Date;
    monthKey: string;
    attendance?: DailyAttendanceRecordInput;
    dailySchedule?: ResolvedScheduleShape;
    overrideSchedule?: ResolvedScheduleShape;
    assignments: Array<{
      effectiveFrom: Date;
      effectiveTo: Date | null;
      weekdays: number[];
      workSchedule: ResolvedScheduleShape;
    }>;
    manualScheduleById: Map<string, ResolvedScheduleShape>;
    rosterMonthExists: boolean;
  }): { schedule: ResolvedScheduleShape | null; source: ResolvedScheduleSource | null } {
    const approvalUpdate = this.asApprovalUpdate(params.attendance?.approvalUpdate);
    const manualTimes = approvalUpdate?.manualScheduleTimes;
    if (manualTimes?.startTime && manualTimes?.endTime) {
      return {
        schedule: {
          id: 'manual',
          name: 'Thủ công',
          startTime: manualTimes.startTime,
          endTime: manualTimes.endTime,
          secondStartTime: manualTimes.secondStartTime ?? null,
          secondEndTime: manualTimes.secondEndTime ?? null,
        },
        source: 'MANUAL_TIMES',
      };
    }

    if (params.attendance?.manualWorkScheduleId) {
      const manualSchedule = params.manualScheduleById.get(
        params.attendance.manualWorkScheduleId,
      );
      if (manualSchedule) {
        return { schedule: manualSchedule, source: 'MANUAL_SCHEDULE' };
      }
    }

    if (params.dailySchedule) {
      return { schedule: params.dailySchedule, source: 'ROSTER' };
    }

    if (params.overrideSchedule) {
      return { schedule: params.overrideSchedule, source: 'OVERRIDE' };
    }

    // Bug fix 4: If WorkRosterMonth exists for this calendar month, do NOT fall back
    // to EmployeeWorkScheduleAssignment (which often has weekdays = [] for every day),
    // otherwise shifts deleted by a manager on Sat/Sun get resurrected as absent shifts.
    if (params.rosterMonthExists) {
      return { schedule: null, source: null };
    }

    const dayOfWeek = params.workDate.getUTCDay();
    const matchedAssignment = params.assignments.find((a) => {
      const weekdays = a.weekdays ?? [];
      return (
        a.effectiveFrom <= params.workDate &&
        (a.effectiveTo === null || a.effectiveTo >= params.workDate) &&
        (weekdays.length === 0 || weekdays.includes(dayOfWeek))
      );
    });

    if (matchedAssignment) {
      return { schedule: matchedAssignment.workSchedule, source: 'ASSIGNMENT' };
    }

    return { schedule: null, source: null };
  }

  private extractSessions(
    attendance?: DailyAttendanceRecordInput,
  ): DailyAttendanceSessionInput[] {
    if (!attendance) return [];
    if (attendance.sessions && attendance.sessions.length > 0) {
      return attendance.sessions;
    }
    if (attendance.checkInAt) {
      return [{ checkInAt: attendance.checkInAt, checkOutAt: attendance.checkOutAt ?? null }];
    }
    return [];
  }

  private asApprovalUpdate(value: unknown): DailyAttendanceApprovalUpdateInput | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    return value as DailyAttendanceApprovalUpdateInput;
  }

  private finiteNonNegative(value: unknown): number | undefined {
    if (value === undefined || value === null || value === '') return undefined;
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return undefined;
    return num;
  }

  private segmentMinutes(start: string, end: string): number {
    return Math.max(0, this.timeMinutes(end) - this.timeMinutes(start));
  }

  private timeMinutes(value: string): number {
    const [hours, minutes] = value.split(':').map(Number);
    return hours * 60 + minutes;
  }

  private normalizeIsoDate(value: Date | string): string {
    if (typeof value === 'string') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
      return isoDateInTimeZone(new Date(value), DEFAULT_TIMEZONE);
    }
    return this.isoDayFromUtcDate(value);
  }

  private isoDayFromUtcDate(value: Date): string {
    return value.toISOString().slice(0, 10);
  }

  private isoMonthFromUtcDate(value: Date): string {
    return value.toISOString().slice(0, 7);
  }

  private collectMonthStarts(startDateDb: Date, endDateDb: Date): Date[] {
    const months: Date[] = [];
    const cursor = new Date(Date.UTC(startDateDb.getUTCFullYear(), startDateDb.getUTCMonth(), 1));
    const endMonth = new Date(Date.UTC(endDateDb.getUTCFullYear(), endDateDb.getUTCMonth(), 1));
    while (cursor <= endMonth) {
      months.push(new Date(cursor));
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    return months;
  }
}
