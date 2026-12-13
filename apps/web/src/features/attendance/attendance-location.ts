import { getDeviceIntegrityPlugin, type NativeVerifiedLocationResult } from '@/lib/mobile-app';

export interface AttendanceLocationFix {
  lat: number;
  lng: number;
  accuracyMeters: number;
  timestamp: number;
  isMock?: boolean;
  isRooted?: boolean;
  isEmulator?: boolean;
  rootSignals?: string[];
  provider?: string;
  nativeVerified?: boolean;
}

export interface AttendanceLocationTarget {
  latitude: number;
  longitude: number;
  radiusMeters: number;
}

export interface AttendanceLocationCandidate extends AttendanceLocationTarget {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  isPrimaryBranch: boolean;
}

export interface PreferredAttendanceLocation {
  location: AttendanceLocationCandidate;
  distanceMeters: number;
  inRange: boolean;
}

export type AttendanceLocationErrorCode =
  | 'PERMISSION_DENIED'
  | 'LOCATION_SERVICES_DISABLED'
  | 'LOCATION_SERVICES_DENIED'
  | 'TIMEOUT'
  | 'INACCURATE'
  | 'UNAVAILABLE';

export class AttendanceLocationError extends Error {
  readonly code: AttendanceLocationErrorCode;
  readonly geoCode?: number;

  constructor(code: AttendanceLocationErrorCode, message: string, geoCode?: number) {
    super(message);
    this.name = 'AttendanceLocationError';
    this.code = code;
    this.geoCode = geoCode;
  }
}

export interface AttendanceLocationOptions {
  /**
   * When running inside the native Android app and device Location Services (GPS) are OFF,
   * show the Android system "Turn on device location" dialog (default `true`).
   * Pass `false` for silent background prefetches (e.g. dashboard layout mount).
   */
  promptEnableLocation?: boolean;
}

export const ATTENDANCE_LOCATION_TTL_MS = 5 * 60 * 1000;

const STORAGE_KEY = 'nexus-attendance-location';
let pendingFix: Promise<AttendanceLocationFix> | null = null;
let pendingFixIsFresh = false;
let pendingFixPromptsLocation = false;

export function classifyAttendanceLocationError(error: unknown): {
  code: AttendanceLocationErrorCode;
  message: string;
} {
  if (error instanceof AttendanceLocationError) {
    return { code: error.code, message: error.message };
  }

  const rawCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? (error as { code?: unknown }).code
      : undefined;
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'message' in error
        ? String((error as { message?: unknown }).message ?? '')
        : '';

  if (rawCode === 1 || rawCode === 'PERMISSION_DENIED') {
    return {
      code: 'PERMISSION_DENIED',
      message:
        rawMessage.trim() ||
        'Quyền Vị trí đang bị từ chối. Hãy bật quyền Vị trí cho trình duyệt rồi thử lại.',
    };
  }

  if (rawCode === 'LOCATION_SERVICES_DENIED') {
    return {
      code: 'LOCATION_SERVICES_DENIED',
      message:
        rawMessage.trim() ||
        'Bạn đã từ chối bật Dịch vụ định vị (GPS). Hãy bật Vị trí trên điện thoại để chấm công.',
    };
  }

  if (rawCode === 'LOCATION_SERVICES_DISABLED' || rawCode === 'GPS_DISABLED') {
    return {
      code: 'LOCATION_SERVICES_DISABLED',
      message:
        rawMessage.trim() ||
        'Dịch vụ định vị (GPS) trên điện thoại đang tắt. Hãy bật Vị trí để chấm công.',
    };
  }

  if (rawCode === 3 || rawCode === 'TIMEOUT') {
    return {
      code: 'TIMEOUT',
      message: rawMessage.trim() || 'Hết thời gian định vị GPS. Hãy thử lại ở nơi thoáng hơn.',
    };
  }

  if (/quyền\s*vị\s*trí|permission\s*denied/i.test(rawMessage)) {
    return {
      code: 'PERMISSION_DENIED',
      message: rawMessage.trim(),
    };
  }

  if (/từ\s*chối\s*bật\s*dịch\s*vụ\s*định\s*vị/i.test(rawMessage)) {
    return {
      code: 'LOCATION_SERVICES_DENIED',
      message: rawMessage.trim(),
    };
  }

  if (/dịch\s*vụ\s*định\s*vị.*tắt|bật\s*dịch\s*vụ\s*định\s*vị/i.test(rawMessage)) {
    return {
      code: 'LOCATION_SERVICES_DISABLED',
      message: rawMessage.trim(),
    };
  }

  return {
    code: 'UNAVAILABLE',
    message: rawMessage.trim() || 'Không lấy được vị trí GPS. Hãy bật Dịch vụ định vị và thử lại.',
  };
}

export async function openNativeLocationSettings(): Promise<boolean> {
  const plugin = getDeviceIntegrityPlugin();
  if (!plugin?.openLocationSettings) return false;
  try {
    const result = await plugin.openLocationSettings();
    return Boolean(result?.opened);
  } catch {
    return false;
  }
}

export function readAttendanceLocation(): AttendanceLocationFix | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as AttendanceLocationFix;
    const age = Date.now() - value.timestamp;
    if (
      !Number.isFinite(value.lat) ||
      !Number.isFinite(value.lng) ||
      !Number.isFinite(value.accuracyMeters) ||
      !Number.isFinite(value.timestamp) ||
      age < 0 ||
      age > ATTENDANCE_LOCATION_TTL_MS
    ) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

export function isNearAttendanceLocation(
  fix: Pick<AttendanceLocationFix, 'lat' | 'lng'>,
  targets: AttendanceLocationTarget[],
) {
  const toRadians = (value: number) => (value * Math.PI) / 180;
  return targets.some((target) => {
    const dLat = toRadians(target.latitude - fix.lat);
    const dLng = toRadians(target.longitude - fix.lng);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRadians(fix.lat)) * Math.cos(toRadians(target.latitude)) * Math.sin(dLng / 2) ** 2;
    const distanceMeters = 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return distanceMeters <= target.radiusMeters;
  });
}

export function findPreferredAttendanceLocation(
  fix: Pick<AttendanceLocationFix, 'lat' | 'lng'>,
  locations: AttendanceLocationCandidate[],
): PreferredAttendanceLocation | null {
  const toRadians = (value: number) => (value * Math.PI) / 180;
  const measured = locations
    .map((location) => {
      const dLat = toRadians(location.latitude - fix.lat);
      const dLng = toRadians(location.longitude - fix.lng);
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRadians(fix.lat)) *
          Math.cos(toRadians(location.latitude)) *
          Math.sin(dLng / 2) ** 2;
      const distanceMeters = 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      return { location, distanceMeters };
    })
    .sort((a, b) => a.distanceMeters - b.distanceMeters);
  if (!measured.length) return null;

  const withinRange = measured.filter(
    ({ location, distanceMeters }) => distanceMeters <= location.radiusMeters,
  );
  const selected =
    withinRange.find(({ location }) => location.isPrimaryBranch) ??
    withinRange.find(({ location }) => !location.isPrimaryBranch) ??
    measured[0];
  return {
    ...selected,
    inRange: selected.distanceMeters <= selected.location.radiusMeters,
  };
}

function getPosition(options: PositionOptions) {
  return new Promise<GeolocationPosition>((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new AttendanceLocationError('UNAVAILABLE', 'Trình duyệt không hỗ trợ định vị GPS.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      resolve,
      (geoError) => {
        if (geoError.code === geoError.PERMISSION_DENIED) {
          reject(
            new AttendanceLocationError(
              'PERMISSION_DENIED',
              'Quyền Vị trí đang bị từ chối. Hãy bật quyền Vị trí cho trình duyệt rồi thử lại.',
              geoError.code,
            ),
          );
          return;
        }
        if (geoError.code === geoError.TIMEOUT) {
          reject(
            new AttendanceLocationError(
              'TIMEOUT',
              'Hết thời gian định vị GPS. Hãy thử lại ở nơi thoáng hơn.',
              geoError.code,
            ),
          );
          return;
        }
        reject(
          new AttendanceLocationError(
            'UNAVAILABLE',
            'Không lấy được vị trí GPS. Hãy bật Dịch vụ định vị và thử lại.',
            geoError.code,
          ),
        );
      },
      options,
    );
  });
}

function cachePosition(position: GeolocationPosition): AttendanceLocationFix {
  const fix = {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    accuracyMeters: position.coords.accuracy,
    timestamp: position.timestamp || Date.now(),
  };
  if (fix.accuracyMeters > 200) {
    throw new AttendanceLocationError(
      'INACCURATE',
      'Vị trí GPS chưa đủ chính xác. Hãy thử lại ở nơi thoáng hơn.',
    );
  }
  if (Date.now() - fix.timestamp > ATTENDANCE_LOCATION_TTL_MS) {
    throw new AttendanceLocationError('UNAVAILABLE', 'Vị trí GPS đã cũ. Hãy thử định vị lại.');
  }
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(fix));
  } catch {
    // The in-memory fix remains usable if session storage is unavailable.
  }
  return fix;
}

async function locateNativeAndroid(
  forceFresh: boolean,
  promptEnableLocation: boolean,
): Promise<AttendanceLocationFix | null> {
  const plugin = getDeviceIntegrityPlugin();
  if (!plugin) return null;

  let nativeFix: NativeVerifiedLocationResult;
  try {
    nativeFix = await plugin.getVerifiedLocation({
      forceFresh,
      timeoutMs: forceFresh ? 12_000 : 8_000,
      promptEnableLocation,
    });
  } catch (caught) {
    const classified = classifyAttendanceLocationError(caught);
    throw new AttendanceLocationError(
      classified.code,
      classified.message,
      classified.code === 'PERMISSION_DENIED' ? 1 : undefined,
    );
  }

  const fix: AttendanceLocationFix = {
    lat: nativeFix.lat,
    lng: nativeFix.lng,
    accuracyMeters: nativeFix.accuracyMeters,
    timestamp: nativeFix.timestamp || Date.now(),
    isMock: Boolean(nativeFix.isMock),
    isRooted: Boolean(nativeFix.isRooted),
    isEmulator: Boolean(nativeFix.isEmulator),
    rootSignals: Array.isArray(nativeFix.rootSignals) ? nativeFix.rootSignals : [],
    provider: nativeFix.provider,
    nativeVerified: true,
  };

  if (fix.isMock) {
    try {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
    return fix;
  }

  if (fix.accuracyMeters > 200) {
    throw new AttendanceLocationError(
      'INACCURATE',
      'Vị trí GPS chưa đủ chính xác. Hãy thử lại ở nơi thoáng hơn.',
    );
  }
  if (Date.now() - fix.timestamp > ATTENDANCE_LOCATION_TTL_MS) {
    throw new AttendanceLocationError('UNAVAILABLE', 'Vị trí GPS đã cũ. Hãy thử định vị lại.');
  }
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(fix));
  } catch {
    // Keep in-memory fix usable if session storage is unavailable.
  }
  return fix;
}

async function locate(
  forceFresh: boolean,
  promptEnableLocation: boolean,
): Promise<AttendanceLocationFix> {
  const nativeFix = await locateNativeAndroid(forceFresh, promptEnableLocation);
  if (nativeFix) return nativeFix;

  if (forceFresh) {
    const precise = await getPosition({
      enableHighAccuracy: true,
      timeout: 10_000,
      maximumAge: 0,
    });
    return cachePosition(precise);
  }

  try {
    const recent = await getPosition({
      enableHighAccuracy: false,
      timeout: 3_000,
      maximumAge: ATTENDANCE_LOCATION_TTL_MS,
    });
    if (recent.coords.accuracy <= 200) return cachePosition(recent);
  } catch (error) {
    const classified = classifyAttendanceLocationError(error);
    if (classified.code === 'PERMISSION_DENIED') {
      throw error;
    }
  }

  const precise = await getPosition({
    enableHighAccuracy: true,
    timeout: 10_000,
    maximumAge: 0,
  });
  return cachePosition(precise);
}

export function getAttendanceLocation(
  forceFresh = false,
  options?: AttendanceLocationOptions,
): Promise<AttendanceLocationFix> {
  const promptEnableLocation = options?.promptEnableLocation ?? true;

  if (!forceFresh) {
    const cached = readAttendanceLocation();
    if (cached) return Promise.resolve(cached);
  }
  if (pendingFix) {
    const canReuse =
      (!forceFresh || pendingFixIsFresh) && (!promptEnableLocation || pendingFixPromptsLocation);
    if (canReuse) return pendingFix;
    return pendingFix
      .catch(() => undefined)
      .then(() => getAttendanceLocation(forceFresh, { promptEnableLocation }));
  }

  const request = locate(forceFresh, promptEnableLocation);
  pendingFix = request;
  pendingFixIsFresh = forceFresh;
  pendingFixPromptsLocation = promptEnableLocation;
  const clear = () => {
    if (pendingFix === request) {
      pendingFix = null;
      pendingFixIsFresh = false;
      pendingFixPromptsLocation = false;
    }
  };
  void request.then(clear, clear);
  return request;
}
