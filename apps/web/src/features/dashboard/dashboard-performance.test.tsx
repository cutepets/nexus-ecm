import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AuthUser } from '@nexus/shared';
import DashboardLoading from '@/app/dashboard/loading';
import {
  DASHBOARD_AUTH_ME_QUERY_OPTIONS,
  DASHBOARD_DB_HEALTH_QUERY_OPTIONS,
  isRenderableImageUrl,
  mergeSyncedAuthUser,
  shouldWarmupAttendanceLocation,
} from './layout-helpers';

const BASE_USER: AuthUser = {
  id: 'user-1',
  email: 'demo@example.com',
  fullName: 'Nhân viên mẫu',
  avatarUrl: 'https://hr.petshophanoi.com/api/v1/storage/download?key=avatars%2Fu1%2Favatar.jpg',
  avatarCropUrl: 'https://hr.petshophanoi.com/api/v1/storage/download?key=avatars%2Fu1%2Fcrop.jpg',
  roles: ['employee'],
  permissions: ['attendance:read'],
};

describe('Dashboard performance helpers', () => {
  it('only warms up GPS location on attendance routes', () => {
    expect(shouldWarmupAttendanceLocation('/dashboard/cham-cong')).toBe(true);
    expect(shouldWarmupAttendanceLocation('/dashboard/cham-cong/check-in')).toBe(true);
    expect(shouldWarmupAttendanceLocation('/dashboard')).toBe(false);
    expect(shouldWarmupAttendanceLocation('/dashboard/bang-luong')).toBe(false);
    expect(shouldWarmupAttendanceLocation('/dashboard/phe-duyet')).toBe(false);
    expect(shouldWarmupAttendanceLocation(null)).toBe(false);
  });

  it('disables background and window-focus polling for dashboard shell queries', () => {
    expect(DASHBOARD_AUTH_ME_QUERY_OPTIONS.refetchIntervalInBackground).toBe(false);
    expect(DASHBOARD_AUTH_ME_QUERY_OPTIONS.refetchOnWindowFocus).toBe(false);
    expect(DASHBOARD_AUTH_ME_QUERY_OPTIONS.staleTime).toBeGreaterThanOrEqual(180_000);
    expect(DASHBOARD_AUTH_ME_QUERY_OPTIONS.refetchInterval).toBeGreaterThanOrEqual(300_000);

    expect(DASHBOARD_DB_HEALTH_QUERY_OPTIONS.refetchIntervalInBackground).toBe(false);
    expect(DASHBOARD_DB_HEALTH_QUERY_OPTIONS.refetchOnWindowFocus).toBe(false);
    expect(DASHBOARD_DB_HEALTH_QUERY_OPTIONS.staleTime).toBeGreaterThanOrEqual(60_000);
    expect(DASHBOARD_DB_HEALTH_QUERY_OPTIONS.refetchInterval).toBeGreaterThanOrEqual(120_000);
  });

  it('rejects raw storage keys and preserves signed avatar URLs across /auth/me sync', () => {
    expect(isRenderableImageUrl('avatars/u1/crop.jpg')).toBe(false);
    expect(isRenderableImageUrl('  ')).toBe(false);
    expect(isRenderableImageUrl(null)).toBe(false);
    expect(isRenderableImageUrl('/api/v1/storage/download?key=avatars%2Fu1%2Fcrop.jpg')).toBe(true);
    expect(isRenderableImageUrl('https://hr.petshophanoi.com/api/v1/storage/download?key=a')).toBe(
      true,
    );
    expect(isRenderableImageUrl('data:image/png;base64,abc')).toBe(true);

    const synced = mergeSyncedAuthUser(BASE_USER, {
      ...BASE_USER,
      avatarUrl: 'avatars/u1/avatar.jpg',
      avatarCropUrl: 'avatars/u1/crop.jpg',
    });
    expect(synced.avatarUrl).toBe(BASE_USER.avatarUrl);
    expect(synced.avatarCropUrl).toBe(BASE_USER.avatarCropUrl);

    const cleared = mergeSyncedAuthUser(BASE_USER, {
      ...BASE_USER,
      avatarUrl: null,
      avatarCropUrl: null,
    });
    expect(cleared.avatarUrl).toBeNull();
    expect(cleared.avatarCropUrl).toBeNull();
  });

  it('renders DashboardLoading cleanly without crashing', () => {
    const html = renderToStaticMarkup(React.createElement(DashboardLoading));
    expect(html).toContain('role="status"');
    expect(html).toContain('Đang tải nội dung');
    expect(html).toContain('animate-pulse');
  });
});
