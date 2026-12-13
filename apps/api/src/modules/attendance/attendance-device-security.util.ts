import { ForbiddenException } from '@nestjs/common';

export const MOCK_LOCATION_ERROR_CODE = 'MOCK_LOCATION_DETECTED';
export const MOCK_LOCATION_BLOCK_MESSAGE =
  'Phát hiện vị trí giả lập (Fake GPS). Vui lòng tắt ứng dụng giả lập vị trí và chấm công lại.';

export interface AttendanceDeviceSecuritySummary {
  isMockLocation: boolean;
  isRooted: boolean;
  isEmulator: boolean;
  rootSignals: string[];
  checkedOnNativeApp: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asBoolean(value: unknown): boolean {
  return value === true;
}

function collectStringArray(...candidates: unknown[]): string[] {
  const out = new Set<string>();
  for (const candidate of candidates) {
    if (!Array.isArray(candidate)) continue;
    for (const item of candidate) {
      if (typeof item === 'string') {
        const trimmed = item.trim();
        if (trimmed) out.add(trimmed.slice(0, 80));
      }
    }
  }
  return Array.from(out).slice(0, 20);
}

/**
 * Extracts normalized anti-fake-GPS and root/tamper telemetry from `Attendance.deviceInfo`.
 * Supports both flat keys (`isMock`, `isRooted`) and nested `security` / `integrity` / `location` blocks.
 */
export function extractDeviceSecurity(deviceInfo: unknown): AttendanceDeviceSecuritySummary {
  const root = asRecord(deviceInfo);
  if (!root) {
    return {
      isMockLocation: false,
      isRooted: false,
      isEmulator: false,
      rootSignals: [],
      checkedOnNativeApp: false,
    };
  }

  const security = asRecord(root.security);
  const integrity = asRecord(root.integrity);
  const location = asRecord(root.location);

  const isMockLocation =
    asBoolean(root.isMock) ||
    asBoolean(root.isMockLocation) ||
    asBoolean(root.mockLocation) ||
    asBoolean(location?.isMock) ||
    asBoolean(location?.isMockLocation) ||
    asBoolean(security?.isMock) ||
    asBoolean(security?.isMockLocation) ||
    asBoolean(integrity?.isMock);

  const isRooted =
    asBoolean(root.isRooted) ||
    asBoolean(root.rootDetected) ||
    asBoolean(security?.isRooted) ||
    asBoolean(security?.rootDetected) ||
    asBoolean(integrity?.isRooted);

  const isEmulator =
    asBoolean(root.isEmulator) ||
    asBoolean(security?.isEmulator) ||
    asBoolean(integrity?.isEmulator);

  const rootSignals = collectStringArray(
    root.rootSignals,
    security?.rootSignals,
    security?.signals,
    integrity?.rootSignals,
    integrity?.signals,
  );

  const checkedOnNativeApp =
    asBoolean(root.nativeVerified) ||
    asBoolean(security?.checkedOnNativeApp) ||
    asBoolean(integrity?.nativeVerified) ||
    (typeof root.userAgent === 'string' &&
      /\b(?:NexusECMApp|CutepetsPosApp)\//i.test(root.userAgent));

  return {
    isMockLocation,
    isRooted,
    isEmulator,
    rootSignals,
    checkedOnNativeApp,
  };
}

/**
 * Hard-blocks attendance check-in/check-out when mock GPS / fake location is detected.
 */
export function assertNotMockLocation(deviceInfo: unknown): void {
  const summary = extractDeviceSecurity(deviceInfo);
  if (summary.isMockLocation) {
    throw new ForbiddenException({
      statusCode: 403,
      code: MOCK_LOCATION_ERROR_CODE,
      error: 'Forbidden',
      message: MOCK_LOCATION_BLOCK_MESSAGE,
    });
  }
}

/**
 * Merges incoming check-in/check-out deviceInfo with existing record metadata,
 * preserving any root warning flag detected during either check-in or check-out.
 */
export function mergeAttendanceDeviceInfo(
  existingDeviceInfo: unknown,
  incomingDeviceInfo: unknown,
  checkedAt: Date = new Date(),
): Record<string, unknown> | undefined {
  const existing = asRecord(existingDeviceInfo);
  const incoming = asRecord(incomingDeviceInfo);
  if (!existing && !incoming) return undefined;

  const existingSec = extractDeviceSecurity(existing);
  const incomingSec = extractDeviceSecurity(incoming);

  const isRooted = existingSec.isRooted || incomingSec.isRooted;
  const isEmulator = existingSec.isEmulator || incomingSec.isEmulator;
  const rootSignals = Array.from(new Set([...existingSec.rootSignals, ...incomingSec.rootSignals]));
  const checkedOnNativeApp = existingSec.checkedOnNativeApp || incomingSec.checkedOnNativeApp;

  return {
    ...(existing ?? {}),
    ...(incoming ?? {}),
    isMock: false,
    isRooted,
    isEmulator,
    ...(rootSignals.length > 0 ? { rootSignals } : {}),
    security: {
      isMockLocation: false,
      isRooted,
      isEmulator,
      rootSignals,
      checkedOnNativeApp,
      lastCheckedAt: checkedAt.toISOString(),
    },
  };
}
