import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { IosPermissionGuideCard } from '@/components/shared/ios-permission-guide-card';
import {
  getIosPermissionGuideContent,
  isCameraPermissionDeniedError,
  isIosDevice,
  isLocationPermissionDeniedError,
} from './ios-permission-guide';

describe('ios-permission-guide helpers', () => {
  it('detects iPhone/iPad user agents accurately', () => {
    const iphoneUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 Version/18.4 Mobile/15E148 Safari/604.1';
    const ipadDesktopUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
    const androidUa =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/128.0.0.0 Mobile Safari/537.36';

    expect(isIosDevice(iphoneUa, 5)).toBe(true);
    expect(isIosDevice(ipadDesktopUa, 5)).toBe(true);
    expect(isIosDevice(ipadDesktopUa, 0)).toBe(false);
    expect(isIosDevice(androidUa, 5)).toBe(false);
  });

  it('identifies camera and location permission denial errors', () => {
    const notAllowed = new DOMException('Permission denied', 'NotAllowedError');
    const notFound = new DOMException('No camera', 'NotFoundError');

    expect(isCameraPermissionDeniedError(notAllowed)).toBe(true);
    expect(isCameraPermissionDeniedError(notFound)).toBe(false);
    expect(isCameraPermissionDeniedError('Quyền camera đang bị từ chối.')).toBe(true);

    expect(isLocationPermissionDeniedError({ code: 1, message: 'User denied' })).toBe(true);
    expect(isLocationPermissionDeniedError({ code: 'PERMISSION_DENIED' })).toBe(true);
    expect(isLocationPermissionDeniedError({ code: 'LOCATION_SERVICES_DISABLED' })).toBe(false);
  });

  it('provides step-by-step Safari and PWA instructions for location and camera', () => {
    const safariLoc = getIosPermissionGuideContent('location', false);
    expect(safariLoc.steps.join(' ')).toContain('aA');
    expect(safariLoc.steps.join(' ')).toContain('Cài đặt trang web');
    expect(safariLoc.steps.join(' ')).toContain('Cài đặt → Safari → Vị trí');
    expect(safariLoc.steps.join(' ')).toContain('Dịch vụ định vị');

    const pwaLoc = getIosPermissionGuideContent('location', true);
    expect(pwaLoc.steps.join(' ')).toContain('xóa biểu tượng ứng dụng');
    expect(pwaLoc.steps.join(' ')).toContain('Thêm vào Màn hình chính');

    const safariCam = getIosPermissionGuideContent('camera', false);
    expect(safariCam.steps.join(' ')).toContain('aA');
    expect(safariCam.steps.join(' ')).toContain('Cài đặt → Safari → Camera');

    const pwaCam = getIosPermissionGuideContent('camera', true);
    expect(pwaCam.steps.join(' ')).toContain('xóa biểu tượng ứng dụng');
  });

  it('renders IosPermissionGuideCard with steps and Thử lại button', () => {
    const html = renderToStaticMarkup(
      React.createElement(IosPermissionGuideCard, {
        permission: 'location',
        isStandalonePwa: true,
        variant: 'dark',
        onRetry: vi.fn(),
      }),
    );

    expect(html).toContain('Bật lại quyền Vị trí trên iPhone');
    expect(html).toContain('Dịch vụ định vị');
    expect(html).toContain('Thử lại');
  });
});
