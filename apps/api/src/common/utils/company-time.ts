/**
 * Dates are persisted as UTC, while a work date belongs to the company's
 * configured IANA timezone. Keep this conversion in one place so midnight
 * does not split a workday when the server runs in another zone.
 */

import { registerPrismaModelWriteHook } from '../../core/prisma/prisma-write-hooks';

export const DEFAULT_COMPANY_TIMEZONE: string = 'Asia/Ho_Chi_Minh';

const COMPANY_TIMEZONE_CACHE_TTL_MS = 60_000;
let companyTimezoneCacheVersion = 0;
const companyTimezoneCache = new WeakMap<
  object,
  { timezone: string; expiresAt: number; version: number }
>();

/** Invalidates the in-memory `company_settings.timezone` cache immediately. */
export function invalidateCompanyTimezoneCache(): void {
  companyTimezoneCacheVersion += 1;
}

registerPrismaModelWriteHook(['CompanySetting'], () => {
  invalidateCompanyTimezoneCache();
});

let cachedSupportedTimeZones: Set<string> | null = null;

function getSupportedTimeZoneSet(): Set<string> | null {
  if (cachedSupportedTimeZones !== null) return cachedSupportedTimeZones;
  try {
    const intlWithSupported = Intl as unknown as {
      supportedValuesOf?: (key: string) => string[];
    };
    if (typeof intlWithSupported.supportedValuesOf === 'function') {
      const supported = new Set(intlWithSupported.supportedValuesOf('timeZone'));
      supported.add('UTC');
      cachedSupportedTimeZones = supported;
      return cachedSupportedTimeZones;
    }
  } catch {
    // Fallback to Intl.DateTimeFormat validation below.
  }
  return null;
}

const IANA_TIMEZONE_SHAPE_REGEX =
  /^(UTC|[A-Za-z][A-Za-z0-9_-]*\/[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*)$/;

/**
 * Validates whether a string is a recognized IANA timezone identifier
 * (e.g. `Asia/Ho_Chi_Minh`, `Asia/Tokyo`, `UTC`).
 * Note: V8/ICU `Intl.supportedValuesOf('timeZone')` lists CLDR canonical IDs
 * (e.g. `Asia/Saigon`) and omits IANA links like `Asia/Ho_Chi_Minh`, so we
 * accept canonical IDs as well as valid IANA slash-shaped links verified by
 * `Intl.DateTimeFormat` while rejecting offset strings (`+07:00`, `UTC+7`).
 */
export function isValidIanaTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string') return false;
  const trimmed = tz.trim();
  if (!trimmed || trimmed.length > 64) return false;
  const supported = getSupportedTimeZoneSet();
  if (supported?.has(trimmed)) {
    return true;
  }
  if (!IANA_TIMEZONE_SHAPE_REGEX.test(trimmed)) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns a verified IANA timezone string, falling back safely to
 * `Asia/Ho_Chi_Minh` when empty or invalid.
 */
export function resolveSafeTimezone(tz?: string | null): string {
  if (typeof tz === 'string') {
    const trimmed = tz.trim();
    if (isValidIanaTimeZone(trimmed)) {
      return trimmed;
    }
  }
  return DEFAULT_COMPANY_TIMEZONE;
}

/**
 * Reads `company_settings.timezone` from Prisma safely and falls back to
 * `Asia/Ho_Chi_Minh` if unavailable or invalid.
 */
export async function loadCompanyTimezone(
  prisma?: {
    companySetting?: {
      findUnique?: (args: {
        where: { id: string };
        select: { timezone: true };
      }) => Promise<{ timezone?: string | null } | null>;
    };
  } | null,
): Promise<string> {
  if (!prisma?.companySetting?.findUnique) {
    return DEFAULT_COMPANY_TIMEZONE;
  }
  const now = Date.now();
  const cached = companyTimezoneCache.get(prisma);
  if (cached && cached.version === companyTimezoneCacheVersion && now < cached.expiresAt) {
    return cached.timezone;
  }
  try {
    const setting = await prisma.companySetting.findUnique({
      where: { id: 'default' },
      select: { timezone: true },
    });
    const resolved = resolveSafeTimezone(setting?.timezone);
    companyTimezoneCache.set(prisma, {
      timezone: resolved,
      expiresAt: Date.now() + COMPANY_TIMEZONE_CACHE_TTL_MS,
      version: companyTimezoneCacheVersion,
    });
    return resolved;
  } catch {
    return DEFAULT_COMPANY_TIMEZONE;
  }
}

export function zonedDateParts(at: Date, timeZone: string) {
  const safeTimeZone = resolveSafeTimezone(timeZone);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTimeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);

  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
  };
}

export function workDateInTimeZone(at: Date, timeZone: string) {
  const { year, month, day } = zonedDateParts(at, timeZone);
  return new Date(Date.UTC(year, month - 1, day));
}

export function isoDateInTimeZone(at: Date, timeZone: string) {
  const { year, month, day } = zonedDateParts(at, timeZone);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function minutesInTimeZone(at: Date, timeZone: string) {
  const { hour, minute } = zonedDateParts(at, timeZone);
  return hour * 60 + minute;
}

export function monthStartInTimeZone(at: Date, timeZone: string) {
  const { year, month } = zonedDateParts(at, timeZone);
  return new Date(Date.UTC(year, month - 1, 1));
}

/** Converts a local calendar wall-clock time in an IANA timezone to its UTC Date. */
export function zonedDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const safeTz = resolveSafeTimezone(timeZone);
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const parts = zonedDateParts(new Date(utcGuess), safeTz);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0, 0);
  const offsetMs = asUtc - utcGuess;
  const candidate = utcGuess - offsetMs;
  const check = zonedDateParts(new Date(candidate), safeTz);
  const checkUtc = Date.UTC(check.year, check.month - 1, check.day, check.hour, check.minute, 0, 0);
  const offsetMs2 = checkUtc - candidate;
  return new Date(utcGuess - offsetMs2);
}

/** Returns UTC `[start, end)` bounds for a YYYY-MM-DD local date in the given IANA timezone. */
export function zonedDayBoundsUtc(isoDate: string, timeZone: string): { start: Date; end: Date } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) throw new Error('Invalid work date');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const nextUtc = new Date(Date.UTC(year, month - 1, day + 1));
  return {
    start: zonedDateTimeToUtc(year, month, day, 0, 0, timeZone),
    end: zonedDateTimeToUtc(
      nextUtc.getUTCFullYear(),
      nextUtc.getUTCMonth() + 1,
      nextUtc.getUTCDate(),
      0,
      0,
      timeZone,
    ),
  };
}

/** Converts a YYYY-MM-DD company work date to the database's UTC date-only representation. */
export function workDateFromIsoDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error('Invalid work date');
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}
