import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import {
  DEFAULT_COMPANY_TIMEZONE,
  isoDateInTimeZone,
  minutesInTimeZone,
  resolveSafeTimezone,
  workDateFromIsoDate,
} from '../../../common/utils/company-time';
import {
  applyPerShiftGrace,
  computePenaltyAmount,
  DEFAULT_WEEKEND_DAYS,
  defaultEmploymentTypePolicy,
  GracePoolSummary,
  isWeekendDay,
  ResolvedEmploymentTypePolicy,
  roundWorkMinutes,
  serializeEmploymentTypePolicyRecord,
} from './attendance-policy.util';
import {
  DailyAttendanceApprovalUpdateInput,
  DailyAttendanceDayResult,
  DailyAttendanceRangeParams,
  DailyAttendanceRecordInput,
  DailyAttendanceSessionInput,
  PayslipEngineHolidayInput,
  ResolvedScheduleShape,
  ResolvedScheduleSource,
} from './payslip-engine.types';

const DEFAULT_TIMEZONE = DEFAULT_COMPANY_TIMEZONE;

interface ComputeDayConfig {
  timezone: string;
  asOfDate?: Date | string;
  joinDate?: Date | string | null;
  exitDate?: Date | string | null;
  workUnitMode: 'DAILY' | 'HOURLY';
  latePenaltyPerMinute: number;
  missingPunchPenalty: number;
  weekendDays?: readonly number[];
  policy?: ResolvedEmploymentTypePolicy;
  employmentType?: 'FULL_TIME' | 'PART_TIME';
  holiday?: PayslipEngineHolidayInput | null;
}

interface ComputeDayLeave {
  id: string;
  leaveTypeName: string;
  leaveIsPaid: boolean;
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

interface InternalComputedDay {
  day: DailyAttendanceDayResult;
  hasApprovedAttendance: boolean;
  hasManualLateOverride: boolean;
  earlyLeavePenaltyWaived: boolean;
  topLevelManualLatePenalty: number | undefined;
  itemManualLatePenalty: number | undefined;
  itemMissingPunchPenalty: number | undefined;
}

/**
 * Shared daily attendance calculator decoupled from TimesheetPeriod (26-25).
 * Loads all attendance, roster, override, assignment, approved leave, policy,
 * and holiday rows in a fixed batch (0 N+1 queries) for any `(employeeIds, startDate, endDate)`.
 *
 * Phase 2 Stage 1 enhancements:
 * - Two-branch `EmploymentTypePolicy` (`FULL_TIME` vs `PART_TIME`) for `workUnitMode`,
 *   work-minute rounding (`workRoundingStepMinutes` + `workRoundingMode`), grace periods
 *   (`PER_SHIFT` with `EXCESS_ONLY`/`FULL_MINUTES`, and `MONTHLY_POOL` with optional early leave),
 *   and penalties (`latePenalty`, `earlyLeavePenalty`, `freeMissingPunchesPerMonth`).
 * - Configurable `weekendDays` (default `[0, 6]`) and `CompanyHoliday` tagging.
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
      params.missingPunchPenalty === undefined ||
      params.weekendDays === undefined;

    const [companySetting, policyRows, employeeRows] = await Promise.all([
      needCompanySetting && this.prisma.companySetting?.findUnique
        ? this.prisma.companySetting.findUnique({
            where: { id: 'default' },
            select: {
              timezone: true,
              workUnitMode: true,
              latePenaltyPerMinute: true,
              missingPunchPenalty: true,
              weekendDays: true,
              overtimeTriggerMinutes: true,
            },
          })
        : Promise.resolve(null),
      this.prisma.employmentTypePolicy?.findMany
        ? this.prisma.employmentTypePolicy.findMany()
        : Promise.resolve([]),
      this.prisma.employee?.findMany
        ? this.prisma.employee.findMany({
            where: { id: { in: uniqueEmployeeIds } },
            select: {
              id: true,
              employmentType: true,
              joinDate: true,
              exitDate: true,
              terminatedAt: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const employeeTypeById = new Map<string, 'FULL_TIME' | 'PART_TIME'>();
    const employeeJoinDateById = new Map<string, Date | string | null>();
    const employeeExitDateById = new Map<string, Date | string | null>();
    for (const emp of employeeRows as Array<{
      id: string;
      employmentType?: string;
      joinDate?: Date | string | null;
      exitDate?: Date | string | null;
      terminatedAt?: Date | string | null;
    }>) {
      employeeTypeById.set(emp.id, emp.employmentType === 'PART_TIME' ? 'PART_TIME' : 'FULL_TIME');
      employeeJoinDateById.set(emp.id, emp.joinDate ?? null);
      employeeExitDateById.set(emp.id, emp.exitDate ?? emp.terminatedAt ?? null);
    }

    const dbPolicies = new Map<'FULL_TIME' | 'PART_TIME', ResolvedEmploymentTypePolicy>();
    for (const row of policyRows as Array<Record<string, unknown>>) {
      const serialized = serializeEmploymentTypePolicyRecord(row);
      dbPolicies.set(serialized.employmentType, serialized);
    }

    const resolvePolicyForType = (
      employmentType: 'FULL_TIME' | 'PART_TIME',
    ): ResolvedEmploymentTypePolicy => {
      const base =
        dbPolicies.get(employmentType) ??
        defaultEmploymentTypePolicy(employmentType, companySetting);
      return {
        ...base,
        ...(params.workUnitMode !== undefined ? { workUnitMode: params.workUnitMode } : {}),
        ...(params.latePenaltyPerMinute !== undefined
          ? {
              latePenaltyMode: 'PER_MINUTE' as const,
              latePenaltyAmount: params.latePenaltyPerMinute,
            }
          : {}),
        ...(params.missingPunchPenalty !== undefined
          ? { missingPunchPenalty: params.missingPunchPenalty }
          : {}),
      };
    };

    const fullTimePolicy = resolvePolicyForType('FULL_TIME');
    const partTimePolicy = resolvePolicyForType('PART_TIME');
    const needsMonthPrefix =
      startDateDb.getUTCDate() > 1 &&
      (fullTimePolicy.graceMode === 'MONTHLY_POOL' ||
        partTimePolicy.graceMode === 'MONTHLY_POOL' ||
        fullTimePolicy.freeMissingPunchesPerMonth > 0 ||
        partTimePolicy.freeMissingPunchesPerMonth > 0);

    const fetchStartDateDb = needsMonthPrefix
      ? new Date(Date.UTC(startDateDb.getUTCFullYear(), startDateDb.getUTCMonth(), 1))
      : startDateDb;

    const monthStarts = this.collectMonthStarts(fetchStartDateDb, endDateDb);
    const respectGeneratedRosterMonth = params.respectGeneratedRosterMonth ?? true;

    const [
      attendances,
      rosterMonths,
      dailySchedules,
      scheduleOverrides,
      scheduleAssignments,
      approvedLeaves,
      companyHolidays,
    ] = await Promise.all([
      this.prisma.attendance.findMany({
        where: {
          employeeId: { in: uniqueEmployeeIds },
          workDate: { gte: fetchStartDateDb, lte: endDateDb },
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
              workDate: { gte: fetchStartDateDb, lte: endDateDb },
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
              workDate: { gte: fetchStartDateDb, lte: endDateDb },
            },
            include: { workSchedule: true },
          })
        : Promise.resolve([]),
      this.prisma.employeeWorkScheduleAssignment?.findMany
        ? this.prisma.employeeWorkScheduleAssignment.findMany({
            where: {
              employeeId: { in: uniqueEmployeeIds },
              effectiveFrom: { lte: endDateDb },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: fetchStartDateDb } }],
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
              endDate: { gte: fetchStartDateDb },
            },
            select: {
              id: true,
              employeeId: true,
              startDate: true,
              endDate: true,
              leaveType: { select: { name: true, isPaid: true } },
            },
          })
        : Promise.resolve([]),
      this.prisma.companyHoliday?.findMany
        ? this.prisma.companyHoliday.findMany({
            where: {
              isActive: true,
              date: { gte: fetchStartDateDb, lte: endDateDb },
            },
            select: {
              date: true,
              name: true,
              bonusPercent: true,
              isPaidForFullTime: true,
              isPaidForPartTime: true,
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

    const timezone = resolveSafeTimezone(params.timezone ?? companySetting?.timezone);
    const weekendDays = Array.isArray(params.weekendDays)
      ? params.weekendDays
      : Array.isArray(companySetting?.weekendDays)
        ? companySetting.weekendDays
        : DEFAULT_WEEKEND_DAYS;

    const holidayByDate = new Map<string, PayslipEngineHolidayInput>();
    for (const h of companyHolidays as Array<{
      date: Date;
      name: string;
      bonusPercent: unknown;
      isPaidForFullTime: boolean;
      isPaidForPartTime: boolean;
    }>) {
      const dateIso = this.isoDayFromUtcDate(h.date);
      holidayByDate.set(dateIso, {
        date: dateIso,
        name: h.name,
        bonusPercent: Number(h.bonusPercent ?? 0),
        isPaidForFullTime: Boolean(h.isPaidForFullTime),
        isPaidForPartTime: Boolean(h.isPaidForPartTime),
      });
    }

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
      const clampedStart = leave.startDate < fetchStartDateDb ? fetchStartDateDb : leave.startDate;
      const clampedEnd = leave.endDate > endDateDb ? endDateDb : leave.endDate;
      for (
        let cur = new Date(clampedStart);
        cur <= clampedEnd;
        cur.setUTCDate(cur.getUTCDate() + 1)
      ) {
        const key = `${leave.employeeId}:${this.isoDayFromUtcDate(cur)}`;
        if (!leaveByKey.has(key)) {
          const rawIsPaid = (leave.leaveType as { name: string; isPaid?: boolean }).isPaid;
          const leaveIsPaid =
            typeof rawIsPaid === 'boolean'
              ? rawIsPaid
              : !/không lương|khong luong|unpaid/i.test(leave.leaveType.name);
          leaveByKey.set(key, {
            id: leave.id,
            leaveTypeName: leave.leaveType.name,
            leaveIsPaid,
          });
        }
      }
    }

    const allDates: Date[] = [];
    for (
      let cursor = new Date(fetchStartDateDb);
      cursor <= endDateDb;
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    ) {
      allDates.push(new Date(cursor));
    }

    for (const employeeId of uniqueEmployeeIds) {
      const employmentType = employeeTypeById.get(employeeId) ?? 'FULL_TIME';
      const policy = employmentType === 'PART_TIME' ? partTimePolicy : fullTimePolicy;
      const empAssignments = assignmentsByEmployee.get(employeeId) ?? [];
      const computedEntries: InternalComputedDay[] = [];

      for (const workDate of allDates) {
        const dateIso = this.isoDayFromUtcDate(workDate);
        const monthKey = dateIso.slice(0, 7);
        const key = `${employeeId}:${dateIso}`;
        const attendance = attendanceByKey.get(key);
        const leave = leaveByKey.get(key);
        const holiday = holidayByDate.get(dateIso) ?? null;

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

        computedEntries.push(
          this.computeDayInternal({
            employeeId,
            workDate,
            schedule: resolved.schedule,
            scheduleSource: resolved.source,
            attendance,
            leave,
            config: {
              timezone,
              asOfDate: params.asOfDate,
              joinDate: employeeJoinDateById.get(employeeId) ?? null,
              exitDate: employeeExitDateById.get(employeeId) ?? null,
              workUnitMode: policy.workUnitMode,
              latePenaltyPerMinute: policy.latePenaltyAmount,
              missingPunchPenalty: policy.missingPunchPenalty,
              weekendDays,
              policy,
              employmentType,
              holiday,
            },
          }),
        );
      }

      // Monthly cumulative pass for MONTHLY_POOL grace & freeMissingPunchesPerMonth
      this.applyMonthlyCumulativeRules(computedEntries, policy);

      // Slice back to requested [startDateIso..endDateIso]
      const slicedDays = computedEntries
        .filter((entry) => entry.day.date >= startDateIso && entry.day.date <= endDateIso)
        .map((entry) => entry.day);

      result.set(employeeId, slicedDays);
    }

    return result;
  }

  /**
   * Pure single-day calculation helper (testable independently of DB).
   */
  computeDay(params: ComputeDayParams): DailyAttendanceDayResult {
    return this.computeDayInternal(params).day;
  }

  private computeDayInternal(params: ComputeDayParams): InternalComputedDay {
    const { employeeId, workDate, schedule, scheduleSource, attendance, leave, config } = params;
    const dateIso = this.isoDayFromUtcDate(workDate);
    const dayOfWeek = workDate.getUTCDay();
    const isWeekend = isWeekendDay(dayOfWeek, config.weekendDays);

    const policy: ResolvedEmploymentTypePolicy =
      config.policy ??
      defaultEmploymentTypePolicy(config.employmentType ?? 'FULL_TIME', {
        workUnitMode: config.workUnitMode,
        latePenaltyPerMinute: config.latePenaltyPerMinute,
        missingPunchPenalty: config.missingPunchPenalty,
      });

    const employmentType = config.employmentType ?? policy.employmentType;
    const holiday = config.holiday ?? null;
    const isHoliday = Boolean(holiday);
    const holidayName = holiday?.name ?? null;
    const holidayBonusPercent = holiday ? holiday.bonusPercent : 0;
    const isPaidHoliday = Boolean(
      holiday &&
        (employmentType === 'FULL_TIME' ? holiday.isPaidForFullTime : holiday.isPaidForPartTime),
    );

    const hasPendingAttendance = attendance?.approvalStatus === 'PENDING';
    const approvedAttendance = attendance?.approvalStatus === 'APPROVED' ? attendance : undefined;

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
    let perShiftEffectiveLateMinutes = 0;
    let perShiftEffectiveEarlyLeaveMinutes = 0;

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
        const segLate = Math.max(0, checkInMinute - startMinute);
        lateMinutes += segLate;
        perShiftEffectiveLateMinutes += applyPerShiftGrace(
          segLate,
          policy.lateGraceMinutesPerShift,
          policy.graceExcessRule,
        );

        if (!session.checkOutAt) continue;
        const checkOutMinute = minutesInTimeZone(session.checkOutAt, config.timezone);
        const effectiveStart = Math.max(checkInMinute, startMinute);
        const effectiveEnd = Math.min(checkOutMinute, endMinute);
        regularWorkedMinutes += Math.max(0, effectiveEnd - effectiveStart);

        if (index === segments.length - 1) {
          overtimeMinutes += Math.max(0, checkOutMinute - Math.max(checkInMinute, endMinute));
        }
        const segEarly = Math.max(0, endMinute - checkOutMinute);
        earlyLeaveMinutes += segEarly;
        perShiftEffectiveEarlyLeaveMinutes += applyPerShiftGrace(
          segEarly,
          policy.earlyLeaveGraceMinutesPerShift,
          policy.graceExcessRule,
        );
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

    const roundedRegularMinutes = roundWorkMinutes(
      regularWorkedMinutes,
      policy.workRoundingStepMinutes,
      policy.workRoundingMode,
    );
    const workedMinutes = regularWorkedMinutes + overtimeApprovedMinutes;
    const roundedWorkMinutes = roundedRegularMinutes + overtimeApprovedMinutes;

    const asOfDateIso = this.resolveAsOfDateIso(config.asOfDate, config.timezone);
    const joinDateIso = this.resolveCalendarBoundaryIso(config.joinDate);
    const exitDateIso = this.resolveCalendarBoundaryIso(config.exitDate);
    const isBeforeJoinDate = Boolean(joinDateIso && dateIso < joinDateIso);
    const isAfterExitDate = Boolean(exitDateIso && dateIso > exitDateIso);
    const isDayStillOpen = Boolean(asOfDateIso && dateIso >= asOfDateIso);
    const isExcludedFaultDay = isBeforeJoinDate || isAfterExitDate || isDayStillOpen;

    if (isExcludedFaultDay) {
      lateMinutes = 0;
      earlyLeaveMinutes = 0;
      perShiftEffectiveLateMinutes = 0;
      perShiftEffectiveEarlyLeaveMinutes = 0;
    }

    const missingPunch = Boolean(
      !isExcludedFaultDay &&
        approvedAttendance &&
        sessions.length > 0 &&
        sessions.some((session) => !session.checkOutAt),
    );

    const approvedMissedPunch = approvedItems.find(
      (item) => item.type === 'MISSED_PUNCH' && item.decision === 'APPROVED',
    );

    const latePenaltyWaived = Boolean(
      approvedAttendance?.latePenaltyWaived || approvalUpdate?.latePenaltyWaived,
    );
    const earlyLeavePenaltyWaived = Boolean(
      approvalUpdate?.earlyLeavePenaltyWaived ||
        approvedItems.some((item) => item.type === 'EARLY_LEAVE' && item.decision === 'APPROVED'),
    );
    const topLevelManualLatePenalty = isExcludedFaultDay
      ? undefined
      : this.finiteNonNegative(approvalUpdate?.manualLatePenalty);
    const itemManualLatePenalty = isExcludedFaultDay
      ? undefined
      : this.finiteNonNegative(approvedMissedPunch?.manualLatePenalty);
    const hasManualLateOverride =
      !isExcludedFaultDay &&
      (latePenaltyWaived ||
        topLevelManualLatePenalty !== undefined ||
        itemManualLatePenalty !== undefined);

    const effectiveLateMinutes = isExcludedFaultDay
      ? 0
      : policy.graceMode === 'PER_SHIFT'
        ? perShiftEffectiveLateMinutes
        : lateMinutes;
    const effectiveEarlyLeaveMinutes =
      isExcludedFaultDay || earlyLeavePenaltyWaived
        ? 0
        : policy.graceMode === 'PER_SHIFT'
          ? perShiftEffectiveEarlyLeaveMinutes
          : earlyLeaveMinutes;

    let latePenalty = 0;
    if (isExcludedFaultDay || !approvedAttendance || latePenaltyWaived) {
      latePenalty = 0;
    } else if (topLevelManualLatePenalty !== undefined) {
      latePenalty = topLevelManualLatePenalty;
    } else if (itemManualLatePenalty !== undefined) {
      latePenalty = itemManualLatePenalty;
    } else {
      latePenalty = computePenaltyAmount(
        effectiveLateMinutes,
        policy.latePenaltyMode,
        policy.latePenaltyAmount,
        policy.latePenaltyMaxPerShift,
      );
    }

    const earlyLeavePenalty =
      isExcludedFaultDay || !approvedAttendance || earlyLeavePenaltyWaived
        ? 0
        : computePenaltyAmount(
            effectiveEarlyLeaveMinutes,
            policy.earlyLeavePenaltyMode,
            policy.earlyLeavePenaltyAmount,
            policy.earlyLeavePenaltyMaxPerShift,
          );

    const itemMissingPunchPenalty = isExcludedFaultDay
      ? undefined
      : this.finiteNonNegative(approvedMissedPunch?.missingPunchPenalty);
    let missingPunchPenalty = 0;
    if (isExcludedFaultDay || !approvedAttendance) {
      missingPunchPenalty = 0;
    } else if (itemMissingPunchPenalty !== undefined) {
      missingPunchPenalty = itemMissingPunchPenalty;
    } else if (missingPunch) {
      missingPunchPenalty = policy.missingPunchPenalty;
    }

    const workUnitMode = policy.workUnitMode;
    const workUnitLabel: 'ngày' | 'giờ' = workUnitMode === 'HOURLY' ? 'giờ' : 'ngày';
    const overtimeWorkUnits = scheduledMinutes > 0 ? overtimeApprovedMinutes / scheduledMinutes : 0;
    const timesheetWorkUnits =
      workUnitMode === 'HOURLY'
        ? roundedWorkMinutes / 60
        : scheduledMinutes > 0
          ? Math.min(1, roundedRegularMinutes / scheduledMinutes) + overtimeWorkUnits
          : roundedWorkMinutes / 60;

    const gracePoolSummary: GracePoolSummary = {
      mode: policy.graceMode,
      poolMinutes: policy.graceMode === 'MONTHLY_POOL' ? policy.monthlyGracePoolMinutes : 0,
      usedMinutes: 0,
      remainingMinutes: policy.graceMode === 'MONTHLY_POOL' ? policy.monthlyGracePoolMinutes : 0,
      includesEarlyLeave: policy.monthlyGraceIncludesEarlyLeave,
    };

    return {
      day: {
        employeeId,
        workDate,
        date: dateIso,
        dayOfWeek,
        isWeekend,
        isHoliday,
        holidayName,
        holidayBonusPercent,
        isPaidHoliday,
        isScheduledDay: Boolean(schedule),
        scheduleSource,
        schedule,
        scheduledMinutes,
        regularWorkedMinutes,
        roundedRegularMinutes,
        overtimeMinutes,
        overtimeApprovedMinutes,
        workedMinutes,
        roundedWorkMinutes,
        timesheetWorkUnits,
        workUnitMode,
        workUnitLabel,
        lateMinutes,
        earlyLeaveMinutes,
        effectiveLateMinutes,
        effectiveEarlyLeaveMinutes,
        latePenalty,
        earlyLeavePenalty,
        latePenaltyWaived,
        missingPunch,
        missingPunchPenalty,
        gracePoolSummary,
        hasApprovedLeave: Boolean(leave),
        leaveRequestId: leave?.id ?? null,
        leaveTypeName: leave?.leaveTypeName ?? null,
        leaveIsPaid: leave ? leave.leaveIsPaid : null,
        attendanceId: attendance?.id ?? null,
        approvedAttendanceId: approvedAttendance?.id ?? null,
        attendanceApprovalStatus: attendance?.approvalStatus ?? null,
        hasPendingAttendance,
        pendingAttendanceId: hasPendingAttendance ? (attendance?.id ?? null) : null,
      },
      hasApprovedAttendance: Boolean(approvedAttendance),
      hasManualLateOverride,
      earlyLeavePenaltyWaived,
      topLevelManualLatePenalty,
      itemManualLatePenalty,
      itemMissingPunchPenalty,
    };
  }

  private applyMonthlyCumulativeRules(
    entries: InternalComputedDay[],
    policy: ResolvedEmploymentTypePolicy,
  ): void {
    const byMonth = new Map<string, InternalComputedDay[]>();
    for (const entry of entries) {
      const monthKey = entry.day.date.slice(0, 7);
      const bucket = byMonth.get(monthKey) ?? [];
      bucket.push(entry);
      byMonth.set(monthKey, bucket);
    }

    for (const monthEntries of byMonth.values()) {
      monthEntries.sort((a, b) => a.day.date.localeCompare(b.day.date));

      let remainingPool = policy.graceMode === 'MONTHLY_POOL' ? policy.monthlyGracePoolMinutes : 0;
      let usedPool = 0;
      let freeMissingPunchesRemaining = policy.freeMissingPunchesPerMonth;

      for (const item of monthEntries) {
        const { day } = item;

        if (policy.graceMode === 'MONTHLY_POOL') {
          if (!item.hasApprovedAttendance) {
            day.effectiveLateMinutes = 0;
            day.effectiveEarlyLeaveMinutes = 0;
            day.latePenalty = 0;
            day.earlyLeavePenalty = 0;
          } else {
            if (item.hasManualLateOverride) {
              // Do NOT deduct from monthly grace pool when late penalty is waived or manually overridden
              day.effectiveLateMinutes = day.latePenaltyWaived ? 0 : day.lateMinutes;
            } else {
              const rawLate = day.lateMinutes;
              const usedLate = Math.min(rawLate, remainingPool);
              remainingPool -= usedLate;
              usedPool += usedLate;
              const effectiveLate = rawLate - usedLate;
              day.effectiveLateMinutes = effectiveLate;
              day.latePenalty = computePenaltyAmount(
                effectiveLate,
                policy.latePenaltyMode,
                policy.latePenaltyAmount,
                policy.latePenaltyMaxPerShift,
              );
            }

            if (item.earlyLeavePenaltyWaived) {
              // Do NOT deduct from monthly grace pool when early leave is approved/waived
              day.effectiveEarlyLeaveMinutes = 0;
              day.earlyLeavePenalty = 0;
            } else {
              let effectiveEarly = day.earlyLeaveMinutes;
              if (policy.monthlyGraceIncludesEarlyLeave) {
                const rawEarly = day.earlyLeaveMinutes;
                const usedEarly = Math.min(rawEarly, remainingPool);
                remainingPool -= usedEarly;
                usedPool += usedEarly;
                effectiveEarly = rawEarly - usedEarly;
              }
              day.effectiveEarlyLeaveMinutes = effectiveEarly;
              day.earlyLeavePenalty = computePenaltyAmount(
                effectiveEarly,
                policy.earlyLeavePenaltyMode,
                policy.earlyLeavePenaltyAmount,
                policy.earlyLeavePenaltyMaxPerShift,
              );
            }
          }
        }

        // Apply freeMissingPunchesPerMonth chronologically when not manually overridden
        if (
          item.hasApprovedAttendance &&
          day.missingPunch &&
          item.itemMissingPunchPenalty === undefined &&
          policy.freeMissingPunchesPerMonth > 0
        ) {
          if (freeMissingPunchesRemaining > 0) {
            freeMissingPunchesRemaining -= 1;
            day.missingPunchPenalty = 0;
          } else {
            day.missingPunchPenalty = policy.missingPunchPenalty;
          }
        }
      }

      const monthSummary: GracePoolSummary = {
        mode: policy.graceMode,
        poolMinutes: policy.graceMode === 'MONTHLY_POOL' ? policy.monthlyGracePoolMinutes : 0,
        usedMinutes: usedPool,
        remainingMinutes: remainingPool,
        includesEarlyLeave: policy.monthlyGraceIncludesEarlyLeave,
      };
      for (const item of monthEntries) {
        item.day.gracePoolSummary = { ...monthSummary };
      }
    }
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
      const manualSchedule = params.manualScheduleById.get(params.attendance.manualWorkScheduleId);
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

  private extractSessions(attendance?: DailyAttendanceRecordInput): DailyAttendanceSessionInput[] {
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

  private resolveCalendarBoundaryIso(value: Date | string | null | undefined): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) return undefined;
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
      return this.isoDayFromUtcDate(new Date(trimmed));
    }
    return this.isoDayFromUtcDate(value);
  }

  private resolveAsOfDateIso(
    value: Date | string | undefined,
    timeZone = DEFAULT_TIMEZONE,
  ): string | undefined {
    if (value === undefined) return undefined;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) return undefined;
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
      return isoDateInTimeZone(new Date(trimmed), resolveSafeTimezone(timeZone));
    }
    return isoDateInTimeZone(value, resolveSafeTimezone(timeZone));
  }

  private normalizeIsoDate(value: Date | string, timeZone = DEFAULT_TIMEZONE): string {
    if (typeof value === 'string') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
      return isoDateInTimeZone(new Date(value), resolveSafeTimezone(timeZone));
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
