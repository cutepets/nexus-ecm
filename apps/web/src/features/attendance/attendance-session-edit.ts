import type { AttendanceRecord, EligibleLocation, UpdateAttendanceSessionPayload } from './api';

export interface AttendanceSessionEditDraft {
  checkInAt?: string;
  checkOutAt?: string;
  checkInLocationId?: string;
  checkOutLocationId?: string;
}

export function isValidAttendanceTimeInput(value: string): boolean {
  const match = /^(\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (!match) return false;
  const [, hour, minute, second] = match.map(Number);
  return hour <= 23 && minute <= 59 && second <= 59;
}

export function attendanceDateTimeToIso(workDate: string, time: string): string {
  const normalized = /^\d{2}:\d{2}$/.test(time) ? `${time}:00` : time;
  if (!isValidAttendanceTimeInput(normalized)) {
    throw new RangeError('Giờ phải đúng định dạng HH:mm:ss');
  }
  const [year, month, day] = workDate.slice(0, 10).split('-').map(Number);
  const [hour, minute, second] = normalized.split(':').map(Number);
  const desiredUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(desiredUtc));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((item) => item.type === type)?.value);
  const representedUtc = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
  return new Date(desiredUtc - (representedUtc - desiredUtc)).toISOString();
}

/**
 * Builds the PUT `/attendance/:attendanceId/sessions/:sessionId` payload.
 * When `checkOutAt` was edited to an empty string, explicitly sends `checkOutAt: null`
 * (never omitting the key or sending `""`) so the backend clears `attendance_sessions.checkOutAt`.
 */
export function buildUpdateAttendanceSessionPayload(
  attendanceId: string,
  sessionId: string,
  workDate: string,
  edit: AttendanceSessionEditDraft,
): UpdateAttendanceSessionPayload {
  const trimmedCheckIn = edit.checkInAt?.trim();
  const hasCheckOutEdit = edit.checkOutAt !== undefined;
  const trimmedCheckOut = edit.checkOutAt?.trim() ?? '';

  return {
    attendanceId,
    sessionId,
    ...(trimmedCheckIn
      ? {
          checkInAt: attendanceDateTimeToIso(workDate, trimmedCheckIn),
        }
      : {}),
    ...(hasCheckOutEdit
      ? {
          checkOutAt: trimmedCheckOut ? attendanceDateTimeToIso(workDate, trimmedCheckOut) : null,
        }
      : {}),
    ...(edit.checkInLocationId !== undefined
      ? { checkInLocationId: edit.checkInLocationId || null }
      : {}),
    ...(edit.checkOutLocationId !== undefined
      ? { checkOutLocationId: edit.checkOutLocationId || null }
      : {}),
  };
}

type AttendanceSession = NonNullable<AttendanceRecord['sessions']>[number];

/**
 * Applies a saved session update onto the in-memory AttendanceRecord shown in the modal,
 * keeping both per-session checkOutAt and day-level `checkOutAt` / `actual` synchronized.
 */
export function applyUpdatedSessionToRecord(
  current: AttendanceRecord,
  sessionId: string,
  updated: AttendanceSession,
  eligibleLocations?: EligibleLocation[],
): AttendanceRecord {
  const checkInBranchName =
    eligibleLocations?.find((location) => location.id === updated.checkInLocationId)?.branchName ??
    null;
  const checkOutBranchName =
    eligibleLocations?.find((location) => location.id === updated.checkOutLocationId)?.branchName ??
    null;
  const attendanceBranchName =
    [
      ...new Set(
        [checkInBranchName, checkOutBranchName].filter((name): name is string => Boolean(name)),
      ),
    ].join(', ') || null;

  const nextSessions = current.sessions?.map((session) =>
    session.id === sessionId
      ? {
          ...session,
          ...updated,
          checkInLocation: checkInBranchName,
          checkOutLocation: checkOutBranchName,
          attendanceBranchName,
        }
      : session,
  );

  const latestCheckOutSession = nextSessions
    ? [...nextSessions].reverse().find((session) => Boolean(session.checkOutAt))
    : undefined;
  const nextDayCheckOutAt = latestCheckOutSession?.checkOutAt ?? null;

  const nextActual = current.actual
    ? {
        ...current.actual,
        checkOutAt: nextDayCheckOutAt,
        sessions: current.actual.sessions.map((session) =>
          session.id === sessionId || session.sequence === updated.sequence
            ? {
                ...session,
                checkInAt: updated.checkInAt,
                checkOutAt: updated.checkOutAt ?? null,
                source: updated.source ?? session.source,
                checkInLocationId: updated.checkInLocationId ?? null,
                checkOutLocationId: updated.checkOutLocationId ?? null,
                attendanceBranchName,
              }
            : session,
        ),
      }
    : current.actual;

  return {
    ...current,
    checkOutAt: nextDayCheckOutAt,
    sessions: nextSessions,
    actual: nextActual,
  };
}
