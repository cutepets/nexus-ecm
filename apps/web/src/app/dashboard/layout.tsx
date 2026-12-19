'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { WifiOff } from 'lucide-react';
import { useAuthStore } from '@/stores/auth-store';
import { Sidebar } from '@/components/shell/sidebar';
import { Topbar } from '@/components/shell/topbar';
import { MobileBottomNav } from '@/components/layout/mobile-bottom-nav';
import { DashboardShellSkeleton } from '@/components/shared/page-skeletons';
import { AppUpdateDialog } from '@/features/app-update/app-update-dialog';
import { AndroidPushBridgeSync } from '@/features/notifications/android-push-onboarding-card';
import { api } from '@/lib/api-client';
import { PasswordExpiredBanner } from '@/features/auth/password-expired-banner';
import { PasswordOnboardingDialog } from '@/features/auth/password-onboarding-dialog';
import { getAttendanceLocation } from '@/features/attendance/attendance-location';
import {
  DASHBOARD_AUTH_ME_QUERY_OPTIONS,
  DASHBOARD_DB_HEALTH_QUERY_OPTIONS,
  mergeSyncedAuthUser,
  shouldWarmupAttendanceLocation,
} from '@/features/dashboard/layout-helpers';
import { canAccessNavItem, findNavItemForPath } from '@/lib/nav';
import type { AuthUser } from '@nexus/shared';

const HOT_DASHBOARD_ROUTES = [
  '/dashboard/cham-cong',
  '/dashboard/thong-bao',
  '/dashboard/phe-duyet',
  '/dashboard/bang-luong',
] as const;

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const user = useAuthStore((s) => s.user);
  const accessToken = useAuthStore((s) => s.accessToken);
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const setAuth = useAuthStore((s) => s.setAuth);
  const [hydrated, setHydrated] = useState(() => useAuthStore.persist.hasHydrated());
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const routeItem = findNavItemForPath(pathname);
  const canViewRoute = !routeItem || canAccessNavItem(routeItem, hasPermission, user);
  const database = useQuery({
    queryKey: ['system', 'database-health'],
    queryFn: async () =>
      (await api.get<{ db: 'up' | 'down' }>('/health/ready', { timeout: 3000 })).data,
    enabled: hydrated && Boolean(accessToken) && canViewRoute,
    ...DASHBOARD_DB_HEALTH_QUERY_OPTIONS,
  });
  const refetchDb = database.refetch;
  const currentUser = useQuery({
    queryKey: ['auth', 'me', accessToken],
    queryFn: async () => (await api.get<AuthUser>('/auth/me')).data,
    enabled: hydrated && Boolean(accessToken),
    ...DASHBOARD_AUTH_ME_QUERY_OPTIONS,
  });

  useEffect(() => {
    // The auth store can restore from sessionStorage or localStorage. Do not
    // treat the first client render as ready: it may still contain the server
    // defaults and cause the dashboard to get stuck behind the loading state.
    const finishHydration = () => setHydrated(true);
    const unsubscribe = useAuthStore.persist.onFinishHydration(finishHydration);
    if (useAuthStore.persist.hasHydrated()) finishHydration();
    else {
      void Promise.resolve(useAuthStore.persist.rehydrate()).catch(() => {
        // A manually edited/corrupt browser value must not permanently block
        // the dashboard; discard it and let the normal login redirect run.
        useAuthStore.persist.clearStorage();
        finishHydration();
      });
    }
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!hydrated || !accessToken || !currentUser.data) return;
    const auth = useAuthStore.getState();
    // Ignore a response from a session that was logged out or replaced while
    // the request was in flight.
    if (auth.accessToken !== accessToken || !auth.refreshToken) return;
    const baseRealUser = auth.realUser ?? auth.user;
    const syncedUser = mergeSyncedAuthUser(baseRealUser, currentUser.data);
    if (JSON.stringify(baseRealUser) === JSON.stringify(syncedUser)) return;
    setAuth({
      user: syncedUser,
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
    });
  }, [accessToken, currentUser.data, hydrated, setAuth]);

  useEffect(() => {
    if (!hydrated || accessToken) return;
    // Prefer App Router navigation. The page-load fallback is needed for
    // embedded previews where client-side navigation can be intercepted.
    router.replace('/login');
    const fallback = window.setTimeout(() => {
      if (window.location.pathname.startsWith('/dashboard')) window.location.assign('/login');
    }, 500);
    return () => window.clearTimeout(fallback);
  }, [accessToken, hydrated, router]);

  useEffect(() => {
    if (!hydrated || !accessToken || canViewRoute) return;
    if (pathname === '/dashboard/bang-cong') {
      const params = new URLSearchParams(window.location.search);
      if (
        params.get('view') === 'corrections' ||
        params.get('correctionId') ||
        params.get('create') === '1'
      ) {
        const nextParams = new URLSearchParams();
        for (const key of ['correctionId', 'create', 'date', 'type']) {
          const value = params.get(key);
          if (value) nextParams.set(key, value);
        }
        const qs = nextParams.toString();
        router.replace(qs ? `/dashboard/phe-duyet?${qs}` : '/dashboard/phe-duyet');
        return;
      }
    }
    router.replace('/dashboard');
  }, [accessToken, canViewRoute, hydrated, pathname, router]);

  const isAttendanceRoute = shouldWarmupAttendanceLocation(pathname);

  useEffect(() => {
    if (!hydrated || !accessToken || !isAttendanceRoute) return;
    void getAttendanceLocation(false, { promptEnableLocation: false }).catch(() => undefined);
  }, [accessToken, hydrated, isAttendanceRoute]);

  useEffect(() => {
    if (!hydrated || !accessToken) return;
    for (const route of HOT_DASHBOARD_ROUTES) {
      router.prefetch(route);
    }
  }, [accessToken, hydrated, router]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void refetchDb();
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [refetchDb]);

  if (!hydrated) {
    return <DashboardShellSkeleton />;
  }

  if (!accessToken) {
    return (
      <main
        className="flex min-h-screen flex-col items-center justify-center gap-3 p-6"
        aria-live="polite"
      >
        <p className="text-sm text-ink-muted">
          Phiên đăng nhập không còn. Đang chuyển đến trang đăng nhập…
        </p>
        <Link href="/login" className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white">
          Đăng nhập ngay
        </Link>
      </main>
    );
  }

  if (!canViewRoute) return null;

  const isConnectionDegraded =
    !isOnline || database.isError || (database.data !== undefined && database.data.db !== 'up');

  return (
    <div className="flex h-dvh min-h-0 overflow-hidden print:block print:h-auto print:overflow-visible">
      <Sidebar open={mobileNavOpen} onClose={() => setMobileNavOpen(false)} />
      <PasswordOnboardingDialog />
      <AppUpdateDialog />
      <AndroidPushBridgeSync />
      <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden md:ml-60 print:ml-0 print:block print:h-auto print:overflow-visible">
        <Topbar onMenuClick={() => setMobileNavOpen(true)} />
        {isConnectionDegraded ? (
          <div
            role="status"
            aria-live="polite"
            className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-950 sm:px-6 print:hidden"
          >
            <span className="flex min-w-0 items-center gap-1.5 truncate">
              <WifiOff className="size-3.5 shrink-0 text-amber-700" aria-hidden="true" />
              <span className="truncate">
                {!isOnline
                  ? 'Đang ngoại tuyến — hiển thị dữ liệu gần nhất'
                  : 'Mất kết nối máy chủ — đang hiển thị dữ liệu gần nhất'}
              </span>
            </span>
            <button
              type="button"
              onClick={() => void database.refetch()}
              disabled={database.isFetching}
              className="shrink-0 rounded-md border border-amber-300 bg-white px-2 py-0.5 text-xs font-medium text-amber-900 transition hover:bg-amber-100 disabled:opacity-60"
            >
              {database.isFetching ? 'Đang thử…' : 'Thử lại'}
            </button>
          </div>
        ) : null}
        <main className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-4 pb-[calc(92px+env(safe-area-inset-bottom))] sm:p-6 sm:pb-[calc(92px+env(safe-area-inset-bottom))] md:pb-6 print:overflow-visible print:p-0">
          <PasswordExpiredBanner />
          {children}
        </main>
      </div>
      <MobileBottomNav />
    </div>
  );
}
