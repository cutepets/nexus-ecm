import { resolveSafeTimezone, zonedDateTimeToUtc } from '../../common/utils/company-time';

export const WRONG_SHIFT_THRESHOLD_MINUTES = 40;
export const FORGOT_CHECKOUT_GRACE_MINUTES = 15;
export const CHECKOUT_REMINDER_MAX_WINDOW_MINUTES = 360;

export const WRONG_SHIFT_THRESHOLD_MS = WRONG_SHIFT_THRESHOLD_MINUTES * 60_000;
export const FORGOT_CHECKOUT_GRACE_MS = FORGOT_CHECKOUT_GRACE_MINUTES * 60_000;

export type AttendanceStatusFlag = 'WRONG_SHIFT' | 'FORGOT_CHECKOUT';
export type CheckoutReminderStageValue = 'SHIFT_END' | 'OVERDUE_15M';

export interface ShiftSegmentTime {
  startTime: string;
  endTime: string;
}

export interface ShiftScheduleInput {
  startTime?: string | null;
  endTime?: string | null;
  secondStartTime?: string | null;
  secondEndTime?: string | null;
  segments?: readonly ShiftSegmentTime[] | null;
}

export interface ResolvedShiftSegment {
  sequence: number;
  startTime: string;
  endTime: string;
  startAt: Date;
  endAt: Date;
  isOvernight: boolean;
}

export interface AttendanceSessionLike {
  id?: string;
  sequence: number;
  checkInAt: Date | string;
  checkOutAt?: Date | string | null;
}

export interface EvaluatedSessionStatus {
  id?: string;
  sequence: number;
  matchedShiftSequence: number | null;
  matchedShiftStartTime: string | null;
  matchedShiftEndTime: string | null;
  matchedShiftStartAt: Date | null;
  matchedShiftEndAt: Date | null;
  isWrongShift: boolean;
  wrongShiftDeviationMinutes: number | null;
  isForgotCheckout: boolean;
}

export interface EvaluatedAttendanceFlags {
  isWrongShift: boolean;
  isForgotCheckout: boolean;
  wrongShiftMinutes: number | null;
  statusFlags: AttendanceStatusFlag[];
  sessions: EvaluatedSessionStatus[];
}

function parseClockTime(value: string | null | undefined): { hour: number; minute: number } | null {
  if (!value) return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function toUtcDateOnly(value: Date | string): Date {
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
    if (match) {
      return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    }
  }
  const dt = value instanceof Date ? value : new Date(value);
  return new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function extractRawSegments(schedule: ShiftScheduleInput | null | undefined): ShiftSegmentTime[] {
  if (!schedule) return [];
  if (schedule.segments && schedule.segments.length > 0) {
    return schedule.segments.filter((segment) =>
      Boolean(parseClockTime(segment.startTime) && parseClockTime(segment.endTime)),
    );
  }
  const list: ShiftSegmentTime[] = [];
  if (
    schedule.startTime &&
    schedule.endTime &&
    parseClockTime(schedule.startTime) &&
    parseClockTime(schedule.endTime)
  ) {
    list.push({
      startTime: schedule.startTime.trim(),
      endTime: schedule.endTime.trim(),
    });
  }
  if (
    schedule.secondStartTime &&
    schedule.secondEndTime &&
    parseClockTime(schedule.secondStartTime) &&
    parseClockTime(schedule.secondEndTime)
  ) {
    list.push({
      startTime: schedule.secondStartTime.trim(),
      endTime: schedule.secondEndTime.trim(),
    });
  }
  return list;
}

/**
 * Resolves a day's shift segments (Ca 1, Ca 2, multi-segment, and overnight shifts)
 * into concrete UTC `[startAt, endAt]` intervals in the company timezone.
 */
export function resolveShiftSegmentsForWorkDate(
  workDate: Date | string,
  schedule: ShiftScheduleInput | null | undefined,
  timezone: string,
): ResolvedShiftSegment[] {
  const rawSegments = extractRawSegments(schedule);
  if (!rawSegments.length) return [];

  const safeTz = resolveSafeTimezone(timezone);
  const baseDate = toUtcDateOnly(workDate);
  const baseYear = baseDate.getUTCFullYear();
  const baseMonth = baseDate.getUTCMonth();
  const baseDay = baseDate.getUTCDate();

  const resolved: ResolvedShiftSegment[] = [];
  let dayOffset = 0;

  for (const [index, segment] of rawSegments.entries()) {
    const startClock = parseClockTime(segment.startTime);
    const endClock = parseClockTime(segment.endTime);
    if (!startClock || !endClock) continue;

    let startDayDate = new Date(Date.UTC(baseYear, baseMonth, baseDay + dayOffset));
    let startAt = zonedDateTimeToUtc(
      startDayDate.getUTCFullYear(),
      startDayDate.getUTCMonth() + 1,
      startDayDate.getUTCDate(),
      startClock.hour,
      startClock.minute,
      safeTz,
    );

    const prev = resolved[index - 1];
    if (prev && startAt.getTime() < prev.endAt.getTime()) {
      dayOffset += 1;
      startDayDate = new Date(Date.UTC(baseYear, baseMonth, baseDay + dayOffset));
      startAt = zonedDateTimeToUtc(
        startDayDate.getUTCFullYear(),
        startDayDate.getUTCMonth() + 1,
        startDayDate.getUTCDate(),
        startClock.hour,
        startClock.minute,
        safeTz,
      );
    }

    const startMinutes = startClock.hour * 60 + startClock.minute;
    const endMinutes = endClock.hour * 60 + endClock.minute;
    const isOvernight = endMinutes <= startMinutes;
    const endDayOffset = isOvernight ? dayOffset + 1 : dayOffset;
    const endDayDate = new Date(Date.UTC(baseYear, baseMonth, baseDay + endDayOffset));
    const endAt = zonedDateTimeToUtc(
      endDayDate.getUTCFullYear(),
      endDayDate.getUTCMonth() + 1,
      endDayDate.getUTCDate(),
      endClock.hour,
      endClock.minute,
      safeTz,
    );

    resolved.push({
      sequence: resolved.length + 1,
      startTime: segment.startTime,
      endTime: segment.endTime,
      startAt,
      endAt,
      isOvernight,
    });
    dayOffset = endDayOffset;
  }

  return resolved;
}

/**
 * Matches attendance sessions to the closest scheduled shift segments (minimizing
 * total |checkInAt - shiftStartAt|), preventing false "Sai ca" when an employee
 * only clocks in for Ca 2 or clocks shifts out of nominal index order.
 */
export function matchSessionsToShiftSegments<TSession extends AttendanceSessionLike>(
  sessions: readonly TSession[],
  segments: readonly ResolvedShiftSegment[],
): Array<{ session: TSession; segment: ResolvedShiftSegment | null }> {
  if (!sessions.length) return [];
  if (!segments.length) {
    return sessions.map((session) => ({ session, segment: null }));
  }

  const checkInTimes = sessions.map((session) => toDate(session.checkInAt).getTime());

  // Optimal injective assignment when session count <= segment count and small (typical 1..2 shifts).
  if (sessions.length <= segments.length && segments.length <= 6) {
    let bestCost = Number.POSITIVE_INFINITY;
    let bestAssignment: number[] = [];
    const used = new Array<boolean>(segments.length).fill(false);
    const current = new Array<number>(sessions.length).fill(-1);

    const search = (sessionIdx: number, runningCost: number) => {
      if (runningCost >= bestCost) return;
      if (sessionIdx === sessions.length) {
        bestCost = runningCost;
        bestAssignment = [...current];
        return;
      }
      for (let segIdx = 0; segIdx < segments.length; segIdx += 1) {
        if (used[segIdx]) continue;
        used[segIdx] = true;
        current[sessionIdx] = segIdx;
        const cost = Math.abs(checkInTimes[sessionIdx] - segments[segIdx].startAt.getTime());
        search(sessionIdx + 1, runningCost + cost);
        used[segIdx] = false;
      }
    };

    search(0, 0);
    return sessions.map((session, idx) => ({
      session,
      segment: bestAssignment[idx] !== undefined ? segments[bestAssignment[idx]] : null,
    }));
  }

  // Fallback when more sessions than scheduled segments: pair each session to nearest segment.
  return sessions.map((session, idx) => {
    let bestSegment = segments[0];
    let bestDiff = Math.abs(checkInTimes[idx] - segments[0].startAt.getTime());
    for (let segIdx = 1; segIdx < segments.length; segIdx += 1) {
      const diff = Math.abs(checkInTimes[idx] - segments[segIdx].startAt.getTime());
      if (diff < bestDiff) {
        bestDiff = diff;
        bestSegment = segments[segIdx];
      }
    }
    return { session, segment: bestSegment };
  });
}

function deviationMinutes(diffMs: number, isWrongShift: boolean): number {
  if (!isWrongShift) return Math.round(diffMs / 60_000);
  // Ensure a strictly >40m deviation (e.g. 40m 15s) never rounds down to 40 in display metadata.
  return diffMs >= 0 ? Math.ceil(diffMs / 60_000) : Math.floor(diffMs / 60_000);
}

/**
 * Computes backend-authoritative WRONG_SHIFT (|checkIn - shiftStart| > 40m) and
 * FORGOT_CHECKOUT (no checkOut && now > shiftEnd + 15m) flags for a daily attendance record.
 */
export function evaluateAttendanceStatusFlags(params: {
  workDate: Date | string;
  status?: string | null;
  hasApprovedLeave?: boolean;
  schedule: ShiftScheduleInput | null | undefined;
  sessions?: readonly AttendanceSessionLike[] | null;
  fallbackCheckInAt?: Date | string | null;
  fallbackCheckOutAt?: Date | string | null;
  timezone: string;
  now?: Date;
}): EvaluatedAttendanceFlags {
  const now = params.now ?? new Date();
  const effectiveSessions: AttendanceSessionLike[] =
    params.sessions && params.sessions.length > 0
      ? [...params.sessions]
      : params.fallbackCheckInAt
        ? [
            {
              sequence: 1,
              checkInAt: params.fallbackCheckInAt,
              checkOutAt: params.fallbackCheckOutAt ?? null,
            },
          ]
        : [];

  if (
    params.hasApprovedLeave ||
    params.status === 'LEAVE' ||
    params.status === 'PERMIT' ||
    !effectiveSessions.length
  ) {
    return {
      isWrongShift: false,
      isForgotCheckout: false,
      wrongShiftMinutes: null,
      statusFlags: [],
      sessions: effectiveSessions.map((session) => ({
        id: session.id,
        sequence: session.sequence,
        matchedShiftSequence: null,
        matchedShiftStartTime: null,
        matchedShiftEndTime: null,
        matchedShiftStartAt: null,
        matchedShiftEndAt: null,
        isWrongShift: false,
        wrongShiftDeviationMinutes: null,
        isForgotCheckout: false,
      })),
    };
  }

  const segments = resolveShiftSegmentsForWorkDate(
    params.workDate,
    params.schedule,
    params.timezone,
  );
  if (!segments.length) {
    return {
      isWrongShift: false,
      isForgotCheckout: false,
      wrongShiftMinutes: null,
      statusFlags: [],
      sessions: effectiveSessions.map((session) => ({
        id: session.id,
        sequence: session.sequence,
        matchedShiftSequence: null,
        matchedShiftStartTime: null,
        matchedShiftEndTime: null,
        matchedShiftStartAt: null,
        matchedShiftEndAt: null,
        isWrongShift: false,
        wrongShiftDeviationMinutes: null,
        isForgotCheckout: false,
      })),
    };
  }

  const matched = matchSessionsToShiftSegments(effectiveSessions, segments);
  let anyWrongShift = false;
  let anyForgotCheckout = false;
  let maxAbsWrongShiftMinutes = 0;
  let signedWrongShiftMinutes: number | null = null;

  const evaluatedSessions: EvaluatedSessionStatus[] = matched.map(({ session, segment }) => {
    if (!segment) {
      return {
        id: session.id,
        sequence: session.sequence,
        matchedShiftSequence: null,
        matchedShiftStartTime: null,
        matchedShiftEndTime: null,
        matchedShiftStartAt: null,
        matchedShiftEndAt: null,
        isWrongShift: false,
        wrongShiftDeviationMinutes: null,
        isForgotCheckout: false,
      };
    }

    const checkInAt = toDate(session.checkInAt);
    const diffMs = checkInAt.getTime() - segment.startAt.getTime();
    const isWrongShift = Math.abs(diffMs) > WRONG_SHIFT_THRESHOLD_MS;
    const devMinutes = deviationMinutes(diffMs, isWrongShift);
    const isForgotCheckout =
      !session.checkOutAt && now.getTime() > segment.endAt.getTime() + FORGOT_CHECKOUT_GRACE_MS;

    if (isWrongShift) {
      anyWrongShift = true;
      if (Math.abs(devMinutes) >= maxAbsWrongShiftMinutes) {
        maxAbsWrongShiftMinutes = Math.abs(devMinutes);
        signedWrongShiftMinutes = devMinutes;
      }
    }
    if (isForgotCheckout) {
      anyForgotCheckout = true;
    }

    return {
      id: session.id,
      sequence: session.sequence,
      matchedShiftSequence: segment.sequence,
      matchedShiftStartTime: segment.startTime,
      matchedShiftEndTime: segment.endTime,
      matchedShiftStartAt: segment.startAt,
      matchedShiftEndAt: segment.endAt,
      isWrongShift,
      wrongShiftDeviationMinutes: devMinutes,
      isForgotCheckout,
    };
  });

  const statusFlags: AttendanceStatusFlag[] = [];
  if (anyWrongShift) statusFlags.push('WRONG_SHIFT');
  if (anyForgotCheckout) statusFlags.push('FORGOT_CHECKOUT');

  return {
    isWrongShift: anyWrongShift,
    isForgotCheckout: anyForgotCheckout,
    wrongShiftMinutes: anyWrongShift ? signedWrongShiftMinutes : null,
    statusFlags,
    sessions: evaluatedSessions,
  };
}

/**
 * Determines which checkout reminder stage is due for an open session at `now`:
 * - `SHIFT_END` (Lần 1): `shiftEndAt <= now <= shiftEndAt + 15m`
 * - `OVERDUE_15M` (Lần 2): `shiftEndAt + 15m < now <= shiftEndAt + maxWindowMinutes`
 * - `null`: before shift end or outside scan window (e.g. old shifts from previous days)
 */
export function resolveDueCheckoutReminderStage(
  shiftEndAt: Date,
  now: Date,
  maxWindowMinutes = CHECKOUT_REMINDER_MAX_WINDOW_MINUTES,
): CheckoutReminderStageValue | null {
  const elapsedMs = now.getTime() - shiftEndAt.getTime();
  if (elapsedMs < 0) return null;
  if (elapsedMs > maxWindowMinutes * 60_000) return null;
  if (elapsedMs > FORGOT_CHECKOUT_GRACE_MS) return 'OVERDUE_15M';
  return 'SHIFT_END';
}
