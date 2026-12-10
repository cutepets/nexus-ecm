'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '@/stores/auth-store';
import { Sidebar } from '@/components/shell/sidebar';
import { Topbar } from '@/components/shell/topbar';
import { MobileBottomNav } from '@/components/layout/mobile-bottom-nav';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api-client';
import { PasswordExpiredBanner } from '@/features/auth/password-expired-banner';
import { PasswordOnboardingDialog } from '@/features/auth/password-onboarding-dialog';
import { getAttendanceLocation } from '@/features/attendance/attendance-location';
import { canAccessNavItem, findNavItemForPath } from '@/lib/nav';
import type { AuthUser } from '@nexus/shared';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const user = useAuthStore((s) => s.user);
  const accessToken = useAuthStore((s) => s.accessToken);
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const setAuth = useAuthStore((s) => s.setAuth);
  const [hydrated, setHydrated] = useState(() => useAuthStore.persist.hasHydrated());
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const routeItem = findNavItemForPath(pathname);
  const canViewRoute = !routeItem || canAccessNavItem(routeItem, hasPermission, user);
  const database = useQuery({
    queryKey: ['system', 'database-health'],
    queryFn: async () =>
      (await api.get<{ db: 'up' | 'down' }>('/health/ready', { timeout: 3000 })).data,
    enabled: hydrated && Boolean(accessToken) && canViewRoute,
    retry: 0,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
  const currentUser = useQuery({
    queryKey: ['auth', 'me', accessToken],
    queryFn: async () => (await api.get<AuthUser>('/auth/me')).data,
    enabled: hydrated && Boolean(accessToken),
    retry: false,
    staleTime: 0,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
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
    if (JSON.stringify(baseRealUser) === JSON.stringify(currentUser.data)) return;
    setAuth({
      user: currentUser.data,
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

  useEffect(() => {
    if (!hydrated || !accessToken) return;
    void getAttendanceLocation().catch(() => undefined);
  }, [accessToken, hydrated]);

  if (!hydrated) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6" aria-live="polite">
        <p className="text-sm text-ink-muted">Đang kiểm tra phiên đăng nhập…</p>
      </main>
    );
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

  if (database.isLoading && !database.data) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <p className="text-sm text-ink-muted">Đang kiểm tra kết nối cơ sở dữ liệu…</p>
      </main>
    );
  }

  if (!database.data || database.isError || database.data.db !== 'up') {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <section
          role="alert"
          className="w-full max-w-md rounded-2xl border border-red-200 bg-card p-6 text-center shadow-card"
        >
          <h1 className="text-lg font-semibold text-ink">Không kết nối được cơ sở dữ liệu</h1>
          <p className="mt-2 text-sm text-ink-muted">
            Để tránh hiển thị dữ liệu cũ, nội dung hệ thống đang được ẩn. Kiểm tra kết nối rồi thử
            lại.
          </p>
          <Button className="mt-4" onClick={() => void database.refetch()}>
            Thử lại
          </Button>
        </section>
      </main>
    );
  }

  return (
    <div className="flex h-dvh min-h-0 overflow-hidden print:block print:h-auto print:overflow-visible">
      <Sidebar open={mobileNavOpen} onClose={() => setMobileNavOpen(false)} />
      <PasswordOnboardingDialog />
      <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden md:ml-60 print:ml-0 print:block print:h-auto print:overflow-visible">
        <Topbar onMenuClick={() => setMobileNavOpen(true)} />
        <main className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-4 pb-[calc(68px+env(safe-area-inset-bottom))] sm:p-6 sm:pb-[calc(68px+env(safe-area-inset-bottom))] md:pb-6 print:overflow-visible print:p-0">
          <PasswordExpiredBanner />
          {children}
        </main>
      </div>
      <MobileBottomNav />
    </div>
  );
}
