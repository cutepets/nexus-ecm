export const COMPANY_TIMEZONE = "Asia/Ho_Chi_Minh";

function toDate(value?: string | Date | null): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsed = new Date(`${trimmed}T12:00:00+07:00`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatVnDate(value?: string | Date | null): string {
  const date = toDate(value);
  if (!date) return "";
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: COMPANY_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

export function formatVnTime(
  value?: string | Date | null,
  options?: { seconds?: boolean },
): string {
  const date = toDate(value);
  if (!date) return "";
  const seconds = options?.seconds ?? true;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: COMPANY_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
    hourCycle: "h23",
  }).format(date);
}

export function formatVnDateTime(
  value?: string | Date | null,
  dateStyle: "short" | "medium" = "short",
): string {
  const date = toDate(value);
  if (!date) return "";
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: COMPANY_TIMEZONE,
    dateStyle,
    timeStyle: "short",
    hourCycle: "h23",
  }).format(date);
}

export function formatVnShortDate(value: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: COMPANY_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  }).formatToParts(value);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("day")}/${get("month")}/${get("year")}`;
}

export function vnTodayIso(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: COMPANY_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function vnIsoFromWorkDateAndTime(
  workDate: string,
  time: string,
): string | undefined {
  const normalized = time.trim();
  if (!normalized) return undefined;
  if (normalized.includes("T")) {
    const parsed = new Date(normalized);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
  }
  const withSeconds = /^\d{2}:\d{2}$/.test(normalized)
    ? `${normalized}:00`
    : normalized;
  const parsed = new Date(`${workDate.slice(0, 10)}T${withSeconds}+07:00`);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}
