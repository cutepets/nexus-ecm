export interface WorkScheduleTimeShape {
  startTime: string;
  endTime: string;
  secondStartTime?: string | null;
  secondEndTime?: string | null;
}

function parseHHMMToMinutes(hhmm: string | null | undefined): number | null {
  if (!hhmm || typeof hhmm !== 'string') return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function segmentDurationMinutes(start: string, end: string): number {
  const s = parseHHMMToMinutes(start);
  const e = parseHHMMToMinutes(end);
  if (s === null || e === null) return 0;
  return e > s ? e - s : e + 1440 - s;
}

/**
 * Computes total hours of a fixed WorkSchedule (`(end1 - start1) + (end2 - start2)`).
 * Returns null if the schedule is missing or invalid.
 */
export function computeWorkScheduleHours(
  schedule: WorkScheduleTimeShape | null | undefined,
): number | null {
  if (!schedule) return null;
  let totalMinutes = segmentDurationMinutes(schedule.startTime, schedule.endTime);
  if (schedule.secondStartTime && schedule.secondEndTime) {
    totalMinutes += segmentDurationMinutes(
      schedule.secondStartTime,
      schedule.secondEndTime,
    );
  }
  if (totalMinutes <= 0) return null;
  return Math.round((totalMinutes / 60) * 100) / 100;
}

/**
 * Computes official date (`YYYY-MM-DD`) by adding `probationDays` to `joinDateIso`.
 */
export function computeOfficialDateIso(
  joinDateInput: Date | string,
  probationDays: number,
): string {
  const iso =
    joinDateInput instanceof Date
      ? joinDateInput.toISOString().slice(0, 10)
      : String(joinDateInput).slice(0, 10);
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + Math.max(0, Math.trunc(probationDays || 0)));
  return dt.toISOString().slice(0, 10);
}

export interface OnLeaveInterval {
  startIso: string; // YYYY-MM-DD (inclusive)
  endIso: string | null; // YYYY-MM-DD (exclusive: day employee returns to work)
}

function normalizeWorkStatusToken(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const upper = trimmed.toUpperCase();
  if (upper === 'ON_LEAVE' || trimmed === 'Tạm nghỉ') return 'ON_LEAVE';
  if (upper === 'PERMANENT' || trimmed === 'Chính thức') return 'PERMANENT';
  if (upper === 'PROBATION' || trimmed === 'Thử việc') return 'PROBATION';
  if (upper === 'INACTIVE' || trimmed === 'Thôi việc' || trimmed === 'Nghỉ việc') return 'INACTIVE';
  if (upper === 'ABANDONED' || trimmed === 'Bỏ việc') return 'ABANDONED';
  return upper;
}

/**
 * Extracts `ON_LEAVE` (`Tạm nghỉ`) intervals from `employment_history` entries
 * ordered ascending by `effectiveDate`.
 */
export function extractOnLeaveIntervalsFromHistory(
  entries: ReadonlyArray<{
    effectiveDate: Date | string;
    changeType?: string | null;
    changes?: unknown;
  }>,
  currentWorkStatus?: string | null,
): OnLeaveInterval[] {
  const sorted = [...entries].sort((a, b) => {
    const da =
      a.effectiveDate instanceof Date
        ? a.effectiveDate.toISOString().slice(0, 10)
        : String(a.effectiveDate).slice(0, 10);
    const db =
      b.effectiveDate instanceof Date
        ? b.effectiveDate.toISOString().slice(0, 10)
        : String(b.effectiveDate).slice(0, 10);
    return da.localeCompare(db);
  });

  const intervals: OnLeaveInterval[] = [];
  let activeLeaveStart: string | null = null;

  for (const entry of sorted) {
    const dateIso =
      entry.effectiveDate instanceof Date
        ? entry.effectiveDate.toISOString().slice(0, 10)
        : String(entry.effectiveDate).slice(0, 10);
    const changesArr = Array.isArray(entry.changes) ? entry.changes : [];
    for (const ch of changesArr) {
      if (!ch || typeof ch !== 'object') continue;
      const rec = ch as Record<string, unknown>;
      if (rec.field !== 'workStatus') continue;
      const nextStatus = normalizeWorkStatusToken(rec.after);
      if (nextStatus === 'ON_LEAVE') {
        if (!activeLeaveStart) {
          activeLeaveStart = dateIso;
        }
      } else if (nextStatus && activeLeaveStart) {
        if (dateIso > activeLeaveStart) {
          intervals.push({ startIso: activeLeaveStart, endIso: dateIso });
        }
        activeLeaveStart = null;
      }
    }
  }

  if (activeLeaveStart) {
    intervals.push({ startIso: activeLeaveStart, endIso: null });
  } else if (
    normalizeWorkStatusToken(currentWorkStatus) === 'ON_LEAVE' &&
    intervals.length === 0 &&
    sorted.length > 0
  ) {
    // Fallback if current status is ON_LEAVE without structured field diff
    const last = sorted[sorted.length - 1];
    const lastIso =
      last.effectiveDate instanceof Date
        ? last.effectiveDate.toISOString().slice(0, 10)
        : String(last.effectiveDate).slice(0, 10);
    intervals.push({ startIso: lastIso, endIso: null });
  }

  return intervals;
}

export interface SeniorityCalculationParams {
  joinDateIso: string; // YYYY-MM-DD
  targetDateIso: string; // YYYY-MM-DD
  exitDateIso?: string | null;
  terminatedAtIso?: string | null;
  onLeaveIntervals?: ReadonlyArray<OnLeaveInterval>;
  unpaidPayslipMonths?: ReadonlySet<string>; // YYYY-MM with 0 work & 0 pay
  seniorityAllowancePerYear: number;
}

export interface SeniorityCalculationResult {
  paidMonths: number;
  completedYears: number;
  seniorityAllowance: number;
}

function daysInUtcMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

/**
 * Computes active paid working months (`số tháng làm việc có hưởng lương`),
 * completed full years (`Math.floor(paidMonths / 12)`), and seniority allowance
 * (`completedYears * seniorityAllowancePerYear`).
 *
 * Excludes:
 * - Any `ON_LEAVE` (`Tạm nghỉ`) intervals (e.g., maternity leave).
 * - Any recorded payslip month with zero work units & zero pay.
 */
export function computeSeniorityFromPaidMonths(
  params: SeniorityCalculationParams,
): SeniorityCalculationResult {
  const joinIso = params.joinDateIso.slice(0, 10);
  let endIso = params.targetDateIso.slice(0, 10);
  for (const cap of [params.exitDateIso, params.terminatedAtIso]) {
    if (cap && cap.slice(0, 10) < endIso) {
      endIso = cap.slice(0, 10);
    }
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(joinIso) || !/^\d{4}-\d{2}-\d{2}$/.test(endIso) || endIso < joinIso) {
    return { paidMonths: 0, completedYears: 0, seniorityAllowance: 0 };
  }

  const intervals = params.onLeaveIntervals ?? [];
  const unpaidMonths = params.unpaidPayslipMonths ?? new Set<string>();

  const [startYear, startMonth] = joinIso.split('-').map(Number);
  const [endYear, endMonth] = endIso.split('-').map(Number);

  let paidMonthsRaw = 0;
  let y = startYear;
  let m = startMonth;

  while (y < endYear || (y === endYear && m <= endMonth)) {
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    const dim = daysInUtcMonth(y, m);
    if (!unpaidMonths.has(ym) && dim > 0) {
      const monthStartIso = `${ym}-01`;
      const monthEndIso = `${ym}-${String(dim).padStart(2, '0')}`;
      const fromDay = joinIso > monthStartIso ? Number(joinIso.slice(8, 10)) : 1;
      const toDay = endIso < monthEndIso ? Number(endIso.slice(8, 10)) : dim;

      if (toDay >= fromDay) {
        let activeDays = 0;
        for (let d = fromDay; d <= toDay; d += 1) {
          const dayIso = `${ym}-${String(d).padStart(2, '0')}`;
          const isOnLeave = intervals.some(
            (iv) => dayIso >= iv.startIso && (iv.endIso === null || dayIso < iv.endIso),
          );
          if (!isOnLeave) {
            activeDays += 1;
          }
        }
        paidMonthsRaw += activeDays / dim;
      }
    }

    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }

  const paidMonths = Math.round(paidMonthsRaw * 100) / 100;
  const completedYears = Math.max(0, Math.floor((paidMonthsRaw + 1e-6) / 12));
  const rate =
    Number.isFinite(params.seniorityAllowancePerYear) && params.seniorityAllowancePerYear > 0
      ? params.seniorityAllowancePerYear
      : 0;
  const seniorityAllowance = Math.round(completedYears * rate);

  return {
    paidMonths,
    completedYears,
    seniorityAllowance,
  };
}

const CP1252_UNICODE_TO_BYTE: ReadonlyMap<number, number> = new Map([
  [0x20ac, 0x80],
  [0x201a, 0x82],
  [0x0192, 0x83],
  [0x201e, 0x84],
  [0x2026, 0x85],
  [0x2020, 0x86],
  [0x2021, 0x87],
  [0x02c6, 0x88],
  [0x2030, 0x89],
  [0x0160, 0x8a],
  [0x2039, 0x8b],
  [0x0152, 0x8c],
  [0x017d, 0x8e],
  [0x2018, 0x91],
  [0x2019, 0x92],
  [0x201c, 0x93],
  [0x201d, 0x94],
  [0x2022, 0x95],
  [0x2013, 0x96],
  [0x2014, 0x97],
  [0x02dc, 0x98],
  [0x2122, 0x99],
  [0x0161, 0x9a],
  [0x203a, 0x9b],
  [0x0153, 0x9c],
  [0x017e, 0x9e],
  [0x0178, 0x9f],
]);

const MOJIBAKE_PATTERN = /(?:Ã[\u0080-\u00BF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]|Ä[\u0080-\u00BF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]|Æ[\u0080-\u00BF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]|á»|áº)/;

/**
 * Repairs UTF-8 strings that were accidentally decoded as Windows-1252 / Latin-1.
 */
export function repairUtf8Mojibake(input: string | null | undefined): string | null {
  if (input === null || input === undefined) return null;
  if (!MOJIBAKE_PATTERN.test(input)) return input;
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code <= 0xff) {
      bytes.push(code);
      continue;
    }
    const mapped = CP1252_UNICODE_TO_BYTE.get(code);
    if (mapped === undefined) {
      return input;
    }
    bytes.push(mapped);
  }
  const decoded = Buffer.from(bytes).toString('utf8');
  if (decoded.includes('\ufffd')) {
    return input;
  }
  return decoded;
}
