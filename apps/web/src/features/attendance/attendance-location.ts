import { getDeviceIntegrityPlugin } from '@/lib/mobile-app';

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

export const ATTENDANCE_LOCATION_TTL_MS = 5 * 60 * 1000;

const STORAGE_KEY = 'nexus-attendance-location';
let pendingFix: Promise<AttendanceLocationFix> | null = null;
let pendingFixIsFresh = false;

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
      reject(new Error('Trình duyệt không hỗ trợ định vị GPS.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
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
    throw new Error('Vị trí GPS chưa đủ chính xác. Hãy thử lại ở nơi thoáng hơn.');
  }
  if (Date.now() - fix.timestamp > ATTENDANCE_LOCATION_TTL_MS) {
    throw new Error('Vị trí GPS đã cũ. Hãy thử định vị lại.');
  }
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(fix));
  } catch {
    // The in-memory fix remains usable if session storage is unavailable.
  }
  return fix;
}

async function locateNativeAndroid(forceFresh: boolean): Promise<AttendanceLocationFix | null> {
  const plugin = getDeviceIntegrityPlugin();
  if (!plugin) return null;

  const nativeFix = await plugin.getVerifiedLocation({
    forceFresh,
    timeoutMs: forceFresh ? 10_000 : 6_000,
  });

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
    throw new Error('Vị trí GPS chưa đủ chính xác. Hãy thử lại ở nơi thoáng hơn.');
  }
  if (Date.now() - fix.timestamp > ATTENDANCE_LOCATION_TTL_MS) {
    throw new Error('Vị trí GPS đã cũ. Hãy thử định vị lại.');
  }
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(fix));
  } catch {
    // Keep in-memory fix usable if session storage is unavailable.
  }
  return fix;
}

async function locate(forceFresh: boolean): Promise<AttendanceLocationFix> {
  const nativeFix = await locateNativeAndroid(forceFresh);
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
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 1) {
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

export function getAttendanceLocation(forceFresh = false): Promise<AttendanceLocationFix> {
  if (!forceFresh) {
    const cached = readAttendanceLocation();
    if (cached) return Promise.resolve(cached);
  }
  if (pendingFix) {
    if (!forceFresh || pendingFixIsFresh) return pendingFix;
    return pendingFix.catch(() => undefined).then(() => getAttendanceLocation(true));
  }

  const request = locate(forceFresh);
  pendingFix = request;
  pendingFixIsFresh = forceFresh;
  const clear = () => {
    if (pendingFix === request) {
      pendingFix = null;
      pendingFixIsFresh = false;
    }
  };
  void request.then(clear, clear);
  return request;
}
