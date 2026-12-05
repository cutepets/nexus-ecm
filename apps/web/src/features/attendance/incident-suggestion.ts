export const ATTENDANCE_INCIDENT_THRESHOLD = 3 as const;

export const ATTENDANCE_INCIDENT_TYPES = [
  "GPS_UNAVAILABLE",
  "GPS_PERMISSION_DENIED",
  "OUTSIDE_GEOFENCE",
  "CAMERA_PERMISSION_DENIED",
  "FACE_UNRECOGNIZED",
  "OTHER",
] as const;

export type AttendanceIncidentType = (typeof ATTENDANCE_INCIDENT_TYPES)[number];

export type AttendanceIncidentAppliesTo = "CHECK_IN" | "CHECK_OUT";

export const ATTENDANCE_INCIDENT_LABELS: Record<AttendanceIncidentType, string> = {
  GPS_UNAVAILABLE: "Lỗi GPS",
  GPS_PERMISSION_DENIED: "Chưa cấp quyền GPS",
  OUTSIDE_GEOFENCE: "Ngoài điểm chấm công",
  CAMERA_PERMISSION_DENIED: "Không cấp quyền camera",
  FACE_UNRECOGNIZED: "Lỗi nhận diện khuôn mặt",
  OTHER: "Sự cố chấm công khác",
};

export const ATTENDANCE_INCIDENT_GUIDANCE: Record<AttendanceIncidentType, string> = {
  GPS_UNAVAILABLE: "Bật Dịch vụ định vị ở nơi thoáng hơn rồi thử lại.",
  GPS_PERMISSION_DENIED: "Bật quyền Vị trí cho trình duyệt rồi thử lại.",
  OUTSIDE_GEOFENCE: "Di chuyển vào phạm vi điểm chấm công rồi thử lại.",
  CAMERA_PERMISSION_DENIED: "Cho phép quyền Camera trong cài đặt trình duyệt rồi thử lại.",
  FACE_UNRECOGNIZED: "Đặt khuôn mặt rõ sáng giữa khung hình rồi thử lại.",
  OTHER: "Kiểm tra kết nối, camera và thử chấm công lại.",
};

const GPS_INCIDENT_SET = new Set<AttendanceIncidentType>([
  "GPS_UNAVAILABLE",
  "GPS_PERMISSION_DENIED",
  "OUTSIDE_GEOFENCE",
]);

export function isGpsAttendanceIncident(type: AttendanceIncidentType): boolean {
  return GPS_INCIDENT_SET.has(type);
}

export function isAttendanceIncidentType(
  value: unknown,
): value is AttendanceIncidentType {
  return (
    typeof value === "string" &&
    (ATTENDANCE_INCIDENT_TYPES as readonly string[]).includes(value)
  );
}

export interface AttendanceIncidentPrefill {
  exceptionType: AttendanceIncidentType;
  workDate: string;
  appliesTo: AttendanceIncidentAppliesTo;
  workScheduleId?: string;
  workScheduleName?: string;
  branchId?: string;
  branchLocationId?: string;
  branchName?: string;
  branchLocationName?: string;
  occurredTime: string;
  reason: string;
  failureCount: number;
  threshold: number;
  targetEmployeeId?: string;
  lat?: number;
  lng?: number;
  accuracyMeters?: number;
  initialEvidencePhoto?: string;
}

export interface AttendanceIncidentCounterResult {
  employeeId: string;
  workDate: string;
  exceptionType: AttendanceIncidentType;
  appliesTo: AttendanceIncidentAppliesTo;
  failureCount: number;
  threshold: number;
  remainingAttempts: number;
  suggestApproval: boolean;
  deduplicated: boolean;
  lastFailedAt: string;
  errorMessage?: string;
  prefill: AttendanceIncidentPrefill | null;
}

export interface BackendAttendanceIncidentPrefill {
  source?: "ATTENDANCE";
  requestType?: AttendanceIncidentType;
  incidentType: AttendanceIncidentType;
  incidentLabel?: string;
  workDate: string;
  appliesTo: AttendanceIncidentAppliesTo;
  workScheduleId?: string | null;
  workScheduleName?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  secondStartTime?: string | null;
  secondEndTime?: string | null;
  isSplitShift?: boolean;
  branchId?: string | null;
  branchName?: string | null;
  branchLocationId?: string | null;
  branchLocationName?: string | null;
  targetEmployeeId?: string | null;
  proposedTime?: string | null;
  proposedDateTime?: string | null;
  proposedCheckIn?: string | null;
  proposedCheckOut?: string | null;
  reason?: string | null;
}

export interface BackendAttendanceIncidentState {
  incidentType: AttendanceIncidentType;
  incidentLabel?: string;
  workDate: string;
  appliesTo?: AttendanceIncidentAppliesTo;
  failureCount: number;
  threshold?: number;
  remainingAttempts?: number;
  deduplicated?: boolean;
  suggestApprovalRequest?: boolean;
  suggestApproval?: boolean;
  lastFailedAt?: string;
  prefill?: BackendAttendanceIncidentPrefill | null;
}

export interface BackendAttendanceIncidentStatusResponse {
  workDate: string;
  threshold?: number;
  items: BackendAttendanceIncidentState[];
  suggestions: BackendAttendanceIncidentState[];
  eligibleIncidentTypes?: AttendanceIncidentType[];
}

export interface IncidentStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface IncidentContextInput {
  workScheduleId?: string;
  workScheduleName?: string;
  branchId?: string;
  branchLocationId?: string;
  branchName?: string;
  branchLocationName?: string;
  occurredTime?: string;
  detail?: string;
  distanceMeters?: number;
  radiusMeters?: number;
  targetEmployeeId?: string;
  lat?: number;
  lng?: number;
  accuracyMeters?: number;
  initialEvidencePhoto?: string;
}

export interface RecordClientIncidentInput extends IncidentContextInput {
  employeeId: string;
  exceptionType: AttendanceIncidentType;
  appliesTo: AttendanceIncidentAppliesTo;
  workDate?: string;
  attemptKey?: string;
  threshold?: number;
  now?: Date;
}

interface StoredIncidentEntry {
  employeeId: string;
  workDate: string;
  exceptionType: AttendanceIncidentType;
  appliesTo: AttendanceIncidentAppliesTo;
  failureCount: number;
  threshold?: number;
  lastFailedAt: string;
  lastAttemptKey?: string;
  occurredTime: string;
  reasonOverride?: string;
  detail?: string;
  distanceMeters?: number;
  radiusMeters?: number;
  workScheduleId?: string;
  workScheduleName?: string;
  branchId?: string;
  branchLocationId?: string;
  branchName?: string;
  branchLocationName?: string;
  targetEmployeeId?: string;
  lat?: number;
  lng?: number;
  accuracyMeters?: number;
  initialEvidencePhoto?: string;
}

const STORAGE_KEY = "nexus:attendance-incidents:v1";
const STORAGE_THRESHOLD_KEY = "nexus:attendance-incidents:threshold:v1";
const VN_TIMEZONE = "Asia/Ho_Chi_Minh";

function normalizeIncidentThreshold(value?: number | null): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    const floored = Math.floor(value);
    if (floored >= 1) return floored;
  }
  return ATTENDANCE_INCIDENT_THRESHOLD;
}

function readCachedThreshold(storage?: IncidentStorageLike): number | null {
  const resolved = resolveStorage(storage);
  if (!resolved) return null;
  try {
    const raw = resolved.getItem(STORAGE_THRESHOLD_KEY);
    if (!raw) return null;
    const num = Number(raw);
    if (Number.isFinite(num) && Math.floor(num) >= 1) {
      return Math.floor(num);
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedThreshold(
  threshold: number | undefined,
  storage?: IncidentStorageLike,
): void {
  if (typeof threshold !== "number" || !Number.isFinite(threshold)) return;
  const normalized = Math.floor(threshold);
  if (normalized < 1) return;
  const resolved = resolveStorage(storage);
  if (!resolved) return;
  try {
    resolved.setItem(STORAGE_THRESHOLD_KEY, String(normalized));
  } catch {
    // Ignore quota or storage restriction errors in private browsing modes.
  }
}

export function createMemoryIncidentStorage(): IncidentStorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

function resolveStorage(storage?: IncidentStorageLike): IncidentStorageLike | null {
  if (storage) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function getVnWorkDate(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: VN_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function getVnOccurredTime(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: VN_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

function formatWorkDateVnDisplay(workDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(workDate.trim());
  if (!match) return workDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function buildIncidentCounterKey(
  employeeId: string,
  workDate: string,
  exceptionType: AttendanceIncidentType,
): string {
  return `${employeeId}::${workDate.slice(0, 10)}::${exceptionType}`;
}

export function createIncidentAttemptKey(prefix = "inc"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function buildIncidentPrefillReason(params: {
  exceptionType: AttendanceIncidentType;
  appliesTo: AttendanceIncidentAppliesTo;
  workDate: string;
  occurredTime: string;
  failureCount: number;
  detail?: string;
  distanceMeters?: number;
  radiusMeters?: number;
  branchName?: string;
}): string {
  const label = ATTENDANCE_INCIDENT_LABELS[params.exceptionType];
  const turnText = params.appliesTo === "CHECK_OUT" ? "ra" : "vào";
  const dateDisplay = formatWorkDateVnDisplay(params.workDate);
  const timeDisplay = params.occurredTime.trim() || getVnOccurredTime();
  const attempts = Math.max(1, Math.floor(params.failureCount));

  const details: string[] = [];
  if (
    params.exceptionType === "OUTSIDE_GEOFENCE" &&
    typeof params.distanceMeters === "number" &&
    Number.isFinite(params.distanceMeters)
  ) {
    const dist = Math.round(params.distanceMeters);
    if (
      typeof params.radiusMeters === "number" &&
      Number.isFinite(params.radiusMeters)
    ) {
      details.push(`cách điểm chấm ~${dist}m, bán kính cho phép ${Math.round(params.radiusMeters)}m`);
    } else {
      details.push(`cách điểm chấm ~${dist}m`);
    }
  }
  if (params.branchName?.trim()) {
    details.push(`tại ${params.branchName.trim()}`);
  }
  const cleanDetail = params.detail?.trim().replace(/\.+$/, "");
  if (cleanDetail) {
    details.push(cleanDetail);
  }

  const suffix = details.length ? ` (${details.join("; ")})` : "";
  const text = `Chấm công ${turnText} ngày ${dateDisplay} lúc ${timeDisplay} gặp sự cố ${attempts} lần liên tiếp: ${label}${suffix}.`;
  return text.slice(0, 1000);
}

function readAllEntries(
  storage?: IncidentStorageLike,
): Record<string, StoredIncidentEntry> {
  const resolved = resolveStorage(storage);
  if (!resolved) return {};
  try {
    const raw = resolved.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<string, StoredIncidentEntry>;
  } catch {
    return {};
  }
}

function writeAllEntries(
  entries: Record<string, StoredIncidentEntry>,
  storage?: IncidentStorageLike,
): void {
  const resolved = resolveStorage(storage);
  if (!resolved) return;
  try {
    const keys = Object.keys(entries);
    if (!keys.length) {
      resolved.removeItem(STORAGE_KEY);
      return;
    }
    resolved.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore quota or storage restriction errors in private browsing modes.
  }
}

function entryToResult(
  entry: StoredIncidentEntry,
  deduplicated: boolean,
  options?: {
    thresholdOverride?: number;
    remainingAttemptsOverride?: number;
    suggestApprovalOverride?: boolean;
  },
): AttendanceIncidentCounterResult {
  const threshold = normalizeIncidentThreshold(
    options?.thresholdOverride ?? entry.threshold,
  );
  const failureCount = Math.max(0, Math.floor(entry.failureCount));
  const suggestApproval =
    options?.suggestApprovalOverride !== undefined
      ? Boolean(options.suggestApprovalOverride)
      : failureCount >= threshold;
  const remainingAttempts =
    typeof options?.remainingAttemptsOverride === "number" &&
    Number.isFinite(options.remainingAttemptsOverride)
      ? Math.max(0, Math.floor(options.remainingAttemptsOverride))
      : Math.max(0, threshold - failureCount);

  const prefill: AttendanceIncidentPrefill | null = suggestApproval
    ? {
        exceptionType: entry.exceptionType,
        workDate: entry.workDate,
        appliesTo: entry.appliesTo,
        ...(entry.workScheduleId ? { workScheduleId: entry.workScheduleId } : {}),
        ...(entry.workScheduleName
          ? { workScheduleName: entry.workScheduleName }
          : {}),
        ...(entry.branchId ? { branchId: entry.branchId } : {}),
        ...(entry.branchLocationId
          ? { branchLocationId: entry.branchLocationId }
          : {}),
        ...(entry.branchName ? { branchName: entry.branchName } : {}),
        ...(entry.branchLocationName
          ? { branchLocationName: entry.branchLocationName }
          : {}),
        occurredTime: entry.occurredTime,
        reason:
          entry.reasonOverride?.trim() ||
          buildIncidentPrefillReason({
            exceptionType: entry.exceptionType,
            appliesTo: entry.appliesTo,
            workDate: entry.workDate,
            occurredTime: entry.occurredTime,
            failureCount,
            detail: entry.detail,
            distanceMeters: entry.distanceMeters,
            radiusMeters: entry.radiusMeters,
            branchName: entry.branchName,
          }),
        failureCount,
        threshold,
        targetEmployeeId:
          entry.targetEmployeeId ??
          (entry.exceptionType === "FACE_UNRECOGNIZED"
            ? entry.employeeId
            : undefined),
        ...(entry.lat !== undefined ? { lat: entry.lat } : {}),
        ...(entry.lng !== undefined ? { lng: entry.lng } : {}),
        ...(entry.accuracyMeters !== undefined
          ? { accuracyMeters: entry.accuracyMeters }
          : {}),
        ...(entry.initialEvidencePhoto
          ? { initialEvidencePhoto: entry.initialEvidencePhoto }
          : {}),
      }
    : null;

  return {
    employeeId: entry.employeeId,
    workDate: entry.workDate,
    exceptionType: entry.exceptionType,
    appliesTo: entry.appliesTo,
    failureCount,
    threshold,
    remainingAttempts,
    suggestApproval,
    deduplicated,
    lastFailedAt: entry.lastFailedAt,
    ...(entry.detail ? { errorMessage: entry.detail } : {}),
    prefill,
  };
}

export function recordClientIncidentFailure(
  input: RecordClientIncidentInput,
  storage?: IncidentStorageLike,
): AttendanceIncidentCounterResult {
  const now = input.now ?? new Date();
  const workDate = (input.workDate ?? getVnWorkDate(now)).slice(0, 10);
  const occurredTime = input.occurredTime?.trim() || getVnOccurredTime(now);
  const key = buildIncidentCounterKey(
    input.employeeId,
    workDate,
    input.exceptionType,
  );

  const entries = readAllEntries(storage);
  const existing = entries[key];

  if (
    existing &&
    input.attemptKey &&
    existing.lastAttemptKey &&
    existing.lastAttemptKey === input.attemptKey
  ) {
    return entryToResult(existing, true);
  }

  const resolvedThreshold = normalizeIncidentThreshold(
    input.threshold ?? existing?.threshold ?? readCachedThreshold(storage),
  );

  const nextEntry: StoredIncidentEntry = {
    employeeId: input.employeeId,
    workDate,
    exceptionType: input.exceptionType,
    appliesTo: input.appliesTo,
    failureCount: (existing?.failureCount ?? 0) + 1,
    threshold: resolvedThreshold,
    lastFailedAt: now.toISOString(),
    lastAttemptKey: input.attemptKey ?? existing?.lastAttemptKey,
    occurredTime,
    detail: input.detail ?? existing?.detail,
    distanceMeters: input.distanceMeters ?? existing?.distanceMeters,
    radiusMeters: input.radiusMeters ?? existing?.radiusMeters,
    workScheduleId: input.workScheduleId ?? existing?.workScheduleId,
    workScheduleName: input.workScheduleName ?? existing?.workScheduleName,
    branchId: input.branchId ?? existing?.branchId,
    branchLocationId: input.branchLocationId ?? existing?.branchLocationId,
    branchName: input.branchName ?? existing?.branchName,
    branchLocationName:
      input.branchLocationName ?? existing?.branchLocationName,
    targetEmployeeId:
      input.targetEmployeeId ??
      existing?.targetEmployeeId ??
      (input.exceptionType === "FACE_UNRECOGNIZED"
        ? input.employeeId
        : undefined),
    lat: input.lat ?? existing?.lat,
    lng: input.lng ?? existing?.lng,
    accuracyMeters: input.accuracyMeters ?? existing?.accuracyMeters,
    initialEvidencePhoto:
      input.initialEvidencePhoto ?? existing?.initialEvidencePhoto,
  };

  entries[key] = nextEntry;
  writeAllEntries(entries, storage);
  return entryToResult(nextEntry, false);
}

export function getEmployeeIncidentState(
  employeeId: string,
  exceptionType: AttendanceIncidentType,
  workDate: string = getVnWorkDate(),
  storage?: IncidentStorageLike,
): AttendanceIncidentCounterResult | null {
  if (!employeeId) return null;
  const key = buildIncidentCounterKey(employeeId, workDate, exceptionType);
  const entries = readAllEntries(storage);
  const found = entries[key];
  if (!found || found.failureCount <= 0) return null;
  return entryToResult(found, false);
}

export function getEmployeeIncidentSuggestions(
  employeeId: string,
  workDate: string = getVnWorkDate(),
  storage?: IncidentStorageLike,
): AttendanceIncidentCounterResult[] {
  if (!employeeId) return [];
  const normalizedDate = workDate.slice(0, 10);
  const entries = readAllEntries(storage);
  return Object.values(entries)
    .filter(
      (entry) =>
        entry.employeeId === employeeId &&
        entry.workDate === normalizedDate &&
        entry.failureCount >=
          normalizeIncidentThreshold(
            entry.threshold ?? readCachedThreshold(storage),
          ),
    )
    .sort((a, b) => b.lastFailedAt.localeCompare(a.lastFailedAt))
    .map((entry) => entryToResult(entry, false));
}

export function resetEmployeeIncidentCounters(
  employeeId: string,
  workDate: string = getVnWorkDate(),
  exceptionType?: AttendanceIncidentType,
  storage?: IncidentStorageLike,
): void {
  if (!employeeId) return;
  const normalizedDate = workDate.slice(0, 10);
  const entries = readAllEntries(storage);
  let changed = false;

  for (const key of Object.keys(entries)) {
    const entry = entries[key];
    if (!entry) continue;
    if (entry.employeeId !== employeeId) continue;
    if (entry.workDate !== normalizedDate) continue;
    if (exceptionType && entry.exceptionType !== exceptionType) continue;
    delete entries[key];
    changed = true;
  }

  if (changed) {
    writeAllEntries(entries, storage);
  }
}

function isBackendIncidentStateShape(
  value: unknown,
): value is BackendAttendanceIncidentState {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    isAttendanceIncidentType(candidate.incidentType) &&
    typeof candidate.failureCount === "number" &&
    Number.isFinite(candidate.failureCount)
  );
}

/**
 * Single adapter point to extract backend incident counter state from:
 * - POST /attendance/incidents/record response
 * - POST /attendance/check-in or /check-out error response (`error.response.data.incident`)
 * - Any wrapper object containing `{ incident: ... }`
 */
export function extractBackendIncidentState(
  payload: unknown,
): BackendAttendanceIncidentState | null {
  if (!payload || typeof payload !== "object") return null;
  if (isBackendIncidentStateShape(payload)) return payload;

  const obj = payload as Record<string, unknown>;
  if (isBackendIncidentStateShape(obj.incident)) {
    return obj.incident;
  }

  const response = obj.response as Record<string, unknown> | undefined;
  const responseData = response?.data as Record<string, unknown> | undefined;
  if (responseData) {
    if (isBackendIncidentStateShape(responseData)) return responseData;
    if (isBackendIncidentStateShape(responseData.incident)) {
      return responseData.incident;
    }
  }

  return null;
}

export function syncBackendIncidentState(
  employeeId: string,
  backendState: BackendAttendanceIncidentState,
  fallbackContext?: IncidentContextInput & {
    appliesTo?: AttendanceIncidentAppliesTo;
    attemptKey?: string;
  },
  storage?: IncidentStorageLike,
): AttendanceIncidentCounterResult {
  const workDate = (
    backendState.prefill?.workDate ??
    backendState.workDate ??
    getVnWorkDate()
  ).slice(0, 10);
  const appliesTo: AttendanceIncidentAppliesTo =
    backendState.prefill?.appliesTo ??
    backendState.appliesTo ??
    fallbackContext?.appliesTo ??
    "CHECK_IN";
  const key = buildIncidentCounterKey(
    employeeId,
    workDate,
    backendState.incidentType,
  );
  const entries = readAllEntries(storage);
  const existing = entries[key];

  const failureCount = Math.max(0, Math.floor(backendState.failureCount));
  const threshold = normalizeIncidentThreshold(
    backendState.threshold ?? existing?.threshold ?? readCachedThreshold(storage),
  );
  if (typeof backendState.threshold === "number") {
    writeCachedThreshold(backendState.threshold, storage);
  }
  const lastFailedAt =
    backendState.lastFailedAt ?? new Date().toISOString();
  const occurredTime =
    backendState.prefill?.proposedTime?.trim() ||
    fallbackContext?.occurredTime?.trim() ||
    existing?.occurredTime ||
    getVnOccurredTime(new Date(lastFailedAt));

  if (failureCount === 0) {
    if (existing) {
      delete entries[key];
      writeAllEntries(entries, storage);
    }
    const zeroRemaining =
      typeof backendState.remainingAttempts === "number" &&
      Number.isFinite(backendState.remainingAttempts)
        ? Math.max(0, Math.floor(backendState.remainingAttempts))
        : threshold;
    return {
      employeeId,
      workDate,
      exceptionType: backendState.incidentType,
      appliesTo,
      failureCount: 0,
      threshold,
      remainingAttempts: zeroRemaining,
      suggestApproval: false,
      deduplicated: Boolean(backendState.deduplicated),
      lastFailedAt,
      prefill: null,
    };
  }

  const backendPrefill = backendState.prefill ?? null;
  const nextEntry: StoredIncidentEntry = {
    employeeId,
    workDate,
    exceptionType: backendState.incidentType,
    appliesTo,
    failureCount,
    threshold,
    lastFailedAt,
    lastAttemptKey: fallbackContext?.attemptKey ?? existing?.lastAttemptKey,
    occurredTime,
    reasonOverride: backendPrefill?.reason?.trim() || existing?.reasonOverride,
    detail: fallbackContext?.detail ?? existing?.detail,
    distanceMeters: fallbackContext?.distanceMeters ?? existing?.distanceMeters,
    radiusMeters: fallbackContext?.radiusMeters ?? existing?.radiusMeters,
    workScheduleId:
      backendPrefill?.workScheduleId ??
      fallbackContext?.workScheduleId ??
      existing?.workScheduleId,
    workScheduleName:
      backendPrefill?.workScheduleName ??
      fallbackContext?.workScheduleName ??
      existing?.workScheduleName,
    branchId:
      backendPrefill?.branchId ??
      fallbackContext?.branchId ??
      existing?.branchId,
    branchLocationId:
      backendPrefill?.branchLocationId ??
      fallbackContext?.branchLocationId ??
      existing?.branchLocationId,
    branchName:
      backendPrefill?.branchName ??
      fallbackContext?.branchName ??
      existing?.branchName,
    branchLocationName:
      backendPrefill?.branchLocationName ??
      fallbackContext?.branchLocationName ??
      existing?.branchLocationName,
    targetEmployeeId:
      backendPrefill?.targetEmployeeId ??
      fallbackContext?.targetEmployeeId ??
      existing?.targetEmployeeId ??
      (backendState.incidentType === "FACE_UNRECOGNIZED"
        ? employeeId
        : undefined),
    lat: fallbackContext?.lat ?? existing?.lat,
    lng: fallbackContext?.lng ?? existing?.lng,
    accuracyMeters: fallbackContext?.accuracyMeters ?? existing?.accuracyMeters,
    initialEvidencePhoto:
      fallbackContext?.initialEvidencePhoto ?? existing?.initialEvidencePhoto,
  };

  entries[key] = nextEntry;
  writeAllEntries(entries, storage);

  const backendSuggests =
    backendState.suggestApprovalRequest ??
    backendState.suggestApproval ??
    failureCount >= threshold;
  const result = entryToResult(nextEntry, Boolean(backendState.deduplicated), {
    thresholdOverride: threshold,
    remainingAttemptsOverride: backendState.remainingAttempts,
    suggestApprovalOverride: Boolean(backendSuggests),
  });

  return result;
}

export function syncBackendIncidentStatus(
  employeeId: string,
  statusResponse: BackendAttendanceIncidentStatusResponse,
  storage?: IncidentStorageLike,
): AttendanceIncidentCounterResult[] {
  if (!employeeId) return [];
  if (typeof statusResponse.threshold === "number") {
    writeCachedThreshold(statusResponse.threshold, storage);
  }
  const workDate = (statusResponse.workDate || getVnWorkDate()).slice(0, 10);
  const existingEntries = readAllEntries(storage);
  const activeTypes = new Set<AttendanceIncidentType>(
    (statusResponse.items ?? []).map((item) => item.incidentType),
  );

  // Remove stale counters for this employee + date that backend already reset
  let cleaned = false;
  for (const key of Object.keys(existingEntries)) {
    const entry = existingEntries[key];
    if (!entry) continue;
    if (entry.employeeId !== employeeId || entry.workDate !== workDate) continue;
    if (!activeTypes.has(entry.exceptionType)) {
      delete existingEntries[key];
      cleaned = true;
    }
  }
  if (cleaned) {
    writeAllEntries(existingEntries, storage);
  }

  const syncedSuggestions: AttendanceIncidentCounterResult[] = [];
  for (const item of statusResponse.items ?? []) {
    const itemWithThreshold =
      item.threshold === undefined && statusResponse.threshold !== undefined
        ? { ...item, threshold: statusResponse.threshold }
        : item;
    const synced = syncBackendIncidentState(
      employeeId,
      itemWithThreshold,
      undefined,
      storage,
    );
    if (synced.suggestApproval && synced.prefill) {
      syncedSuggestions.push(synced);
    }
  }

  return syncedSuggestions.sort((a, b) =>
    b.lastFailedAt.localeCompare(a.lastFailedAt),
  );
}

export function classifyAttendanceErrorToIncidentType(
  message: string,
  fallback: AttendanceIncidentType = "OTHER",
): AttendanceIncidentType {
  const normalized = message.trim().toLowerCase();
  if (!normalized) return fallback;

  if (
    /quyền\s*(truy cập\s*)?camera|camera.*(từ chối|bị chặn|permission|notallowed)/i.test(
      normalized,
    )
  ) {
    return "CAMERA_PERMISSION_DENIED";
  }
  if (
    /quyền\s*(truy cập\s*)?(vị trí|gps)|vị trí.*(từ chối|bị chặn|permission)/i.test(
      normalized,
    )
  ) {
    return "GPS_PERMISSION_DENIED";
  }
  if (/ngoài\s*(phạm vi|vùng|điểm chấm)|geofence|quá xa/i.test(normalized)) {
    return "OUTSIDE_GEOFENCE";
  }
  if (/gps|định vị|tọa độ|vị trí/i.test(normalized)) {
    return "GPS_UNAVAILABLE";
  }
  if (/khuôn mặt|nhận diện|liveness|xác minh sống|face/i.test(normalized)) {
    return "FACE_UNRECOGNIZED";
  }
  return fallback;
}
