import { formatVnDate, vnTodayIso } from '@/lib/vn-time';

export type EmployeeDateMarker = { value: number; tone: 'amber' | 'rose'; title: string };

const ACTIVE_EMPLOYEE_STATUSES = new Set(['PROBATION', 'PERMANENT', 'ACTIVE']);
const OFFBOARDED_OR_LEAVE_STATUSES = new Set(['INACTIVE', 'ON_LEAVE', 'ABANDONED']);

function dateOnly(value: string) {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return year && month && day ? new Date(Date.UTC(year, month - 1, day)) : null;
}

export function isActiveEmployeeStatus(workStatus?: string | null): boolean {
  if (!workStatus) return false;
  return ACTIVE_EMPLOYEE_STATUSES.has(workStatus.toUpperCase());
}

export function isFutureExitDateVn(exitDate?: string | null, now = new Date()): boolean {
  if (!exitDate) return false;
  const exitDay = exitDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(exitDay)) return false;
  return exitDay > vnTodayIso(now);
}

export function hasUpcomingExit(
  workStatus?: string | null,
  exitDate?: string | null,
  now = new Date(),
): boolean {
  return isActiveEmployeeStatus(workStatus) && isFutureExitDateVn(exitDate, now);
}

export function canReturnToWork(
  workStatus?: string | null,
  exitDate?: string | null,
  now = new Date(),
): boolean {
  const normalized = String(workStatus ?? '').toUpperCase();
  return OFFBOARDED_OR_LEAVE_STATUSES.has(normalized) || hasUpcomingExit(workStatus, exitDate, now);
}

export function formatUpcomingExitBadgeLabel(exitDate: string): string {
  return `Sắp nghỉ: ${formatVnDate(exitDate)}`;
}

export function employeeDateMarker(
  joinDate: string,
  exitDate?: string | null,
): EmployeeDateMarker | null {
  const today = dateOnly(vnTodayIso());
  const join = dateOnly(joinDate);
  const exit = exitDate ? dateOnly(exitDate) : null;
  if (!today || !join) return null;

  if (exit && exit.getTime() > today.getTime()) {
    return {
      value: Math.floor((exit.getTime() - today.getTime()) / 86_400_000),
      tone: 'rose',
      title: 'Số ngày đến ngày nghỉ việc',
    };
  }

  const end = exit && exit.getTime() < today.getTime() ? exit : today;
  if (end.getTime() < join.getTime()) return null;
  let months =
    (end.getUTCFullYear() - join.getUTCFullYear()) * 12 + end.getUTCMonth() - join.getUTCMonth();
  if (end.getUTCDate() < join.getUTCDate()) months -= 1;
  if (months !== 0) return null;
  return {
    value: Math.floor((end.getTime() - join.getTime()) / 86_400_000),
    tone: 'amber',
    title: 'Số ngày làm việc',
  };
}
