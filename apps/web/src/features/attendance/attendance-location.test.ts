import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AttendanceLocationError,
  classifyAttendanceLocationError,
  getAttendanceLocation,
} from './attendance-location';

describe('attendance-location error classification & native Android prompt', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    if (typeof window !== 'undefined') {
      delete (window as { Capacitor?: unknown }).Capacitor;
    }
  });

  it('distinguishes permission denied vs system location service disabled/denied', () => {
    expect(
      classifyAttendanceLocationError({ code: 'PERMISSION_DENIED', message: 'Denied' }).code,
    ).toBe('PERMISSION_DENIED');
    expect(classifyAttendanceLocationError({ code: 1, message: 'Geo denied' }).code).toBe(
      'PERMISSION_DENIED',
    );
    expect(
      classifyAttendanceLocationError({ code: 'LOCATION_SERVICES_DENIED', message: '' }).code,
    ).toBe('LOCATION_SERVICES_DENIED');
    expect(
      classifyAttendanceLocationError({ code: 'LOCATION_SERVICES_DISABLED', message: '' }).code,
    ).toBe('LOCATION_SERVICES_DISABLED');
    expect(classifyAttendanceLocationError({ code: 'GPS_DISABLED', message: '' }).code).toBe(
      'LOCATION_SERVICES_DISABLED',
    );
    expect(classifyAttendanceLocationError({ code: 3, message: '' }).code).toBe('TIMEOUT');
  });

  it('passes promptEnableLocation flag to native DeviceIntegrity plugin and normalizes rejection', async () => {
    const getVerifiedLocation = vi.fn().mockRejectedValue({
      code: 'LOCATION_SERVICES_DENIED',
      message: 'Bạn đã từ chối bật Dịch vụ định vị (GPS).',
    });

    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: () => null,
        setItem: () => undefined,
        removeItem: () => undefined,
      },
      Capacitor: {
        Plugins: {
          DeviceIntegrity: {
            checkDeviceIntegrity: vi.fn(),
            getVerifiedLocation,
          },
        },
      },
    });

    let caught: unknown;
    try {
      await getAttendanceLocation(true, { promptEnableLocation: true });
    } catch (err) {
      caught = err;
    }

    expect(getVerifiedLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        forceFresh: true,
        promptEnableLocation: true,
      }),
    );
    expect(caught).toBeInstanceOf(AttendanceLocationError);
    expect((caught as AttendanceLocationError).code).toBe('LOCATION_SERVICES_DENIED');

    vi.unstubAllGlobals();
  });
});
