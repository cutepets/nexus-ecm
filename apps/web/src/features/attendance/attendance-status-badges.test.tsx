import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  ATTENDANCE_STATUS_FILTER_OPTIONS,
  AttendanceStatusBadges,
} from './attendance-status-badges';

describe('AttendanceStatusBadges', () => {
  it('renders base status together with Sai ca and Quên checkout simultaneously', () => {
    const html = renderToStaticMarkup(
      React.createElement(AttendanceStatusBadges, {
        status: 'LATE',
        isWrongShift: true,
        isForgotCheckout: true,
        statusFlags: ['WRONG_SHIFT', 'FORGOT_CHECKOUT'],
      }),
    );

    expect(html).toContain('Đi muộn');
    expect(html).toContain('Sai ca');
    expect(html).toContain('Quên checkout');
    expect(html).toContain('bg-orange-100');
    expect(html).toContain('bg-red-100');
  });

  it('renders only base status when no exception flags are active', () => {
    const html = renderToStaticMarkup(
      React.createElement(AttendanceStatusBadges, {
        status: 'PRESENT',
        isWrongShift: false,
        isForgotCheckout: false,
      }),
    );

    expect(html).toContain('Có mặt');
    expect(html).not.toContain('Sai ca');
    expect(html).not.toContain('Quên checkout');
  });

  it('exposes WRONG_SHIFT and FORGOT_CHECKOUT in status filter options', () => {
    const values = ATTENDANCE_STATUS_FILTER_OPTIONS.map((item) => item.value);
    expect(values).toContain('WRONG_SHIFT');
    expect(values).toContain('FORGOT_CHECKOUT');
  });

  it('renders Cảnh báo Root badge only when isRootedDevice is true', () => {
    const rootedHtml = renderToStaticMarkup(
      React.createElement(AttendanceStatusBadges, {
        status: 'PRESENT',
        isRootedDevice: true,
      }),
    );
    expect(rootedHtml).toContain('Có mặt');
    expect(rootedHtml).toContain('Cảnh báo Root');

    const cleanHtml = renderToStaticMarkup(
      React.createElement(AttendanceStatusBadges, {
        status: 'PRESENT',
        isRootedDevice: false,
      }),
    );
    expect(cleanHtml).not.toContain('Cảnh báo Root');
  });
});
