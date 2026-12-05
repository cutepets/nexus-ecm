import { formatVnDate } from "@/lib/vn-time";
import type { TimesheetPeriod } from "./api";

export function isoDateKey(value: string): string {
  return value.slice(0, 10);
}

/**
 * Returns the exact number of days in a calendar month (month: 1..12),
 * properly handling 28/29/30/31-day months and leap years.
 */
export function daysInCalendarMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export interface CalendarMonthRange {
  year: number;
  month: number;
  yearMonth: string;
  startDate: string;
  endDate: string;
  dayCount: number;
}

export function calendarMonthDateRange(yearMonth: string): CalendarMonthRange | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(yearMonth.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const mm = String(month).padStart(2, "0");
  const dayCount = daysInCalendarMonth(year, month);
  return {
    year,
    month,
    yearMonth: `${year}-${mm}`,
    startDate: `${year}-${mm}-01`,
    endDate: `${year}-${mm}-${String(dayCount).padStart(2, "0")}`,
    dayCount,
  };
}

export function parseCalendarMonthPeriod(
  startDate: string,
  endDate: string,
): { year: number; month: number; yearMonth: string } | null {
  const start = isoDateKey(startDate);
  const end = isoDateKey(endDate);
  const startMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(start);
  const endMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(end);
  if (!startMatch || !endMatch) return null;

  const startYear = Number(startMatch[1]);
  const startMonth = Number(startMatch[2]);
  const startDay = Number(startMatch[3]);
  const endYear = Number(endMatch[1]);
  const endMonth = Number(endMatch[2]);
  const endDay = Number(endMatch[3]);

  if (startYear !== endYear || startMonth !== endMonth || startDay !== 1) {
    return null;
  }
  if (endDay !== daysInCalendarMonth(startYear, startMonth)) {
    return null;
  }

  return {
    year: startYear,
    month: startMonth,
    yearMonth: `${startYear}-${String(startMonth).padStart(2, "0")}`,
  };
}

export function formatCalendarMonthTitle(year: number, month: number): string {
  return `Tháng ${String(month).padStart(2, "0")} năm ${year}`;
}

export function formatPeriodDateRange(
  period: Pick<TimesheetPeriod, "startDate" | "endDate">,
): string {
  return `${formatVnDate(period.startDate)} – ${formatVnDate(period.endDate)}`;
}

export interface DescribedTimesheetPeriod {
  isLegacy: boolean;
  title: string;
  dateRange: string;
  yearMonth: string | null;
}

export function describeTimesheetPeriod(
  period: Pick<TimesheetPeriod, "startDate" | "endDate">,
): DescribedTimesheetPeriod {
  const calendar = parseCalendarMonthPeriod(period.startDate, period.endDate);
  const dateRange = formatPeriodDateRange(period);
  if (calendar) {
    return {
      isLegacy: false,
      title: formatCalendarMonthTitle(calendar.year, calendar.month),
      dateRange,
      yearMonth: calendar.yearMonth,
    };
  }
  return {
    isLegacy: true,
    title: dateRange,
    dateRange,
    yearMonth: null,
  };
}

export function findOverlappingLockedPeriods(
  periods: readonly TimesheetPeriod[],
  from?: string,
  to?: string,
): TimesheetPeriod[] {
  const cleanFrom = from?.trim() ?? "";
  const cleanTo = to?.trim() ?? "";
  if (!cleanFrom && !cleanTo) return [];

  const rangeStart = cleanFrom || "0000-01-01";
  const rangeEnd = cleanTo || "9999-12-31";
  if (rangeStart > rangeEnd) return [];

  return periods.filter((period) => {
    if (period.status !== "LOCKED") return false;
    const pStart = isoDateKey(period.startDate);
    const pEnd = isoDateKey(period.endDate);
    return rangeStart <= pEnd && rangeEnd >= pStart;
  });
}
