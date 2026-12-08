'use client';

import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  Award,
  Bell,
  CalendarDays,
  CheckCircle2,
  Clock3,
  FileText,
  LogOut,
  Search,
  Settings,
  Store,
  User,
  Users,
  Volume2,
} from 'lucide-react';
import Image from 'next/image';
import { toast } from 'sonner';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  useNotifications,
  useUnreadCount,
  useMarkAllRead,
  useMarkNotificationRead,
  type Notification,
} from '@/features/dashboard/api';
import { formatDate } from '@/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuthStore } from '@/stores/auth-store';
import { canAccessNavItem, findNavItemForPath } from '@/lib/nav';
import { useLogout } from '@/features/auth/api';
import { useMyProfile } from '@/features/users/self-profile';
import { useCompanyBranding } from '@/features/settings/api';
import { globalSearch, type SearchHit } from '@/features/dashboard/api';
import {
  getAudioContextConstructor,
  playNotificationAudio,
  playNotificationTone,
} from '@/features/notifications/sound';
import { NotificationSoundDialog } from '@/features/notifications/notification-sound-dialog';
import { useNotificationPreferences } from '@/stores/notification-preferences';

/** Build initials from a full name, e.g. "Budi Santoso" → "BS". */
function initials(name?: string) {
  if (!name) return '?';
  return name
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
}

const ROLE_LABEL: Record<string, string> = {
  admin: 'Chủ cửa hàng',
  ADMIN: 'Chủ cửa hàng',
  employee: 'Nhân viên',
  manager: 'Quản lý',
};

const SEARCH_TYPE_LABEL: Record<string, string> = {
  employee: 'Nhân viên',
  project: 'Dự án',
  task: 'Công việc',
  document: 'Tài liệu',
};

function notificationVisual(type: string) {
  if (type.startsWith('REWARD_PENALTY_')) {
    if (type.endsWith('_APPROVED')) return { icon: Award, tone: 'bg-emerald-100 text-emerald-700' };
    if (type.endsWith('_CANCELED')) return { icon: Award, tone: 'bg-rose-100 text-rose-700' };
    if (type.endsWith('_RETURNED')) return { icon: Award, tone: 'bg-amber-100 text-amber-700' };
    return { icon: Award, tone: 'bg-purple-100 text-purple-700' };
  }
  if (type.includes('ATTENDANCE')) return { icon: Clock3, tone: 'bg-sky-100 text-sky-700' };
  if (type.includes('LEAVE')) return { icon: CalendarDays, tone: 'bg-rose-100 text-rose-700' };
  if (type.includes('EMPLOYEE') || type.includes('CANDIDATE'))
    return { icon: Users, tone: 'bg-violet-100 text-violet-700' };
  if (type.includes('APPROV'))
    return { icon: CheckCircle2, tone: 'bg-emerald-100 text-emerald-700' };
  return { icon: FileText, tone: 'bg-amber-100 text-amber-700' };
}

function notificationHref(notification: Notification) {
  const actionUrl =
    typeof notification.data?.actionUrl === 'string' ? notification.data.actionUrl.trim() : '';
  const safeInternalActionUrl = actionUrl.startsWith('/dashboard/') ? actionUrl : '';

  if (notification.type.startsWith('REWARD_PENALTY_')) {
    if (safeInternalActionUrl) {
      return safeInternalActionUrl;
    }
    const slipId =
      typeof notification.data?.slipId === 'string'
        ? notification.data.slipId.trim()
        : typeof notification.data?.rewardPenaltySlipId === 'string'
          ? notification.data.rewardPenaltySlipId.trim()
          : '';
    if (slipId) {
      return `/dashboard/thuong-phat/${encodeURIComponent(slipId)}`;
    }
    return '/dashboard/thuong-phat';
  }
  if (notification.type.startsWith('ATTENDANCE_CORRECTION_')) {
    if (safeInternalActionUrl) {
      return safeInternalActionUrl;
    }
    const correctionId =
      typeof notification.data?.correctionId === 'string'
        ? notification.data.correctionId.trim()
        : '';
    if (correctionId) {
      return `/dashboard/phe-duyet?correctionId=${encodeURIComponent(correctionId)}`;
    }
    return '/dashboard/phe-duyet';
  }
  if (notification.type.startsWith('ATTENDANCE_APPROVAL_')) {
    if (safeInternalActionUrl) {
      return safeInternalActionUrl;
    }
    const attendanceId =
      typeof notification.data?.attendanceId === 'string'
        ? notification.data.attendanceId.trim()
        : '';
    if (attendanceId) {
      return `/dashboard/phe-duyet?attendanceId=${encodeURIComponent(attendanceId)}`;
    }
    return '/dashboard/phe-duyet';
  }
  if (notification.type.startsWith('LEAVE_')) {
    if (safeInternalActionUrl) {
      return safeInternalActionUrl;
    }
    const requestId =
      typeof notification.data?.requestId === 'string' ? notification.data.requestId.trim() : '';
    if (requestId) {
      return `/dashboard/phe-duyet?leaveId=${encodeURIComponent(requestId)}`;
    }
    return '/dashboard/phe-duyet';
  }
  return null;
}

function notificationActionLabel(notification: Notification) {
  if (notification.type.startsWith('REWARD_PENALTY_')) {
    return 'Xem phiếu';
  }
  return 'Mở phiếu duyệt';
}

export function Topbar({ onMenuClick }: { onMenuClick?: () => void }) {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const setAuth = useAuthStore((s) => s.setAuth);
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const canReadNotifications = hasPermission('notification:read');
  const settingsRoute = findNavItemForPath('/dashboard/cai-dat');
  const canOpenSettings = Boolean(settingsRoute && canAccessNavItem(settingsRoute, hasPermission));
  const logout = useLogout();
  const { data: profile } = useMyProfile();
  const { data: branding } = useCompanyBranding();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [soundDialogOpen, setSoundDialogOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchContainer = useRef<HTMLDivElement>(null);
  const { data: notifications } = useNotifications(canReadNotifications);
  const { data: unread } = useUnreadCount(canReadNotifications);
  const markAll = useMarkAllRead();
  const markOne = useMarkNotificationRead();
  const soundEnabled = useNotificationPreferences((state) => state.soundEnabled);
  const browserNotificationsEnabled = useNotificationPreferences(
    (state) => state.browserNotificationsEnabled,
  );
  const notificationVolume = useNotificationPreferences((state) => state.volume);
  const notificationTone = useNotificationPreferences((state) => state.tone);
  const customSoundDataUrl = useNotificationPreferences((state) => state.customSoundDataUrl);
  const previousNotificationIds = useRef<Set<string>>(new Set());
  const initializedNotifications = useRef(false);
  const audioContext = useRef<AudioContext | null>(null);
  const [browserPermission, setBrowserPermission] = useState<
    NotificationPermission | 'unsupported'
  >('unsupported');

  useEffect(() => {
    if ('Notification' in window) setBrowserPermission(window.Notification.permission);

    const armAudio = () => {
      if (audioContext.current) return;
      const AudioContext = getAudioContextConstructor();
      if (!AudioContext) return;
      audioContext.current = new AudioContext();
      void audioContext.current.resume();
    };
    window.addEventListener('pointerdown', armAudio, { once: true });
    return () => window.removeEventListener('pointerdown', armAudio);
  }, []);

  useEffect(() => {
    if (!notifications) return;
    const previous = previousNotificationIds.current;
    const newlyAdded = notifications.filter((notification) => !previous.has(notification.id));
    previousNotificationIds.current = new Set(notifications.map((notification) => notification.id));
    if (!initializedNotifications.current) {
      initializedNotifications.current = true;
      return;
    }
    if (newlyAdded.length === 0) return;

    for (const notification of newlyAdded.slice(0, 5)) {
      const { icon: Icon, tone } = notificationVisual(notification.type);
      const href = notificationHref(notification);
      toast.custom(
        (toastId) => (
          <div className="flex w-[min(28rem,calc(100vw-2rem))] items-start gap-4 rounded-2xl border border-border bg-card p-5 text-ink shadow-xl">
            <span
              className={`flex size-12 shrink-0 items-center justify-center rounded-2xl ${tone}`}
            >
              <Icon className="size-6" />
            </span>
            <button
              type="button"
              className="min-w-0 flex-1 text-left"
              onClick={() => {
                if (href) {
                  markOne.mutate(notification.id);
                  toast.dismiss(toastId);
                  router.push(href);
                }
              }}
            >
              <span className="block text-base font-semibold leading-snug">
                {notification.title}
              </span>
              {notification.body ? (
                <span className="mt-1.5 block text-sm leading-relaxed text-ink-muted">
                  {notification.body}
                </span>
              ) : null}
              {href ? (
                <span className="mt-2 block text-sm font-medium text-purple-700">
                  {notificationActionLabel(notification)}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              aria-label="Đóng thông báo"
              className="rounded-md px-1 text-lg leading-none text-ink-subtle hover:text-ink"
              onClick={() => toast.dismiss(toastId)}
            >
              ×
            </button>
          </div>
        ),
        { duration: 9000 },
      );
    }
    if (soundEnabled) {
      if (notificationTone === 'CUSTOM')
        playNotificationAudio(customSoundDataUrl, notificationVolume);
      else playNotificationTone(audioContext.current, notificationTone, notificationVolume);
    }
    if (
      browserNotificationsEnabled &&
      document.hidden &&
      'Notification' in window &&
      window.Notification.permission === 'granted'
    ) {
      const notification = newlyAdded[0];
      const browserNotification = new window.Notification(notification.title, {
        body: notification.body ?? '',
        tag: notification.id,
      });
      browserNotification.onclick = () => {
        window.focus();
        const href = notificationHref(notification);
        if (href) router.push(href);
      };
    }
  }, [
    browserNotificationsEnabled,
    customSoundDataUrl,
    markOne,
    notificationTone,
    notificationVolume,
    notifications,
    router,
    soundEnabled,
  ]);

  useEffect(() => {
    const auth = useAuthStore.getState();
    if (!profile || !auth.user || !auth.accessToken || !auth.refreshToken) return;
    if (
      auth.user.fullName === profile.fullName &&
      auth.user.avatarUrl === profile.avatarUrl &&
      auth.user.avatarCropUrl === profile.avatarCropUrl
    )
      return;
    setAuth({
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
      user: {
        ...auth.user,
        fullName: profile.fullName,
        avatarUrl: profile.avatarUrl,
        avatarCropUrl: profile.avatarCropUrl,
      },
    });
  }, [profile, setAuth]);

  useEffect(() => {
    const query = searchQuery.trim();
    if (!searchOpen || query.length < 2) {
      setSearchHits([]);
      setSearching(false);
      return;
    }

    let active = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      globalSearch(query)
        .then((results) => {
          if (active) setSearchHits(results);
        })
        .catch(() => {
          if (active) setSearchHits([]);
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [searchOpen, searchQuery]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!searchContainer.current?.contains(event.target as Node)) setSearchOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInput.current?.focus();
        setSearchOpen(true);
      }
    };
    document.addEventListener('keydown', onShortcut);
    return () => document.removeEventListener('keydown', onShortcut);
  }, []);

  const goTo = (href: string) => {
    setSearchOpen(false);
    setSearchQuery('');
    router.push(href);
  };

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') setSearchOpen(false);
    if (event.key === 'Enter') {
      const firstHit = searchHits[0];
      if (firstHit) goTo(firstHit.href);
    }
  };

  const requestBrowserNotifications = async () => {
    if (!('Notification' in window)) return;
    const permission = await window.Notification.requestPermission();
    setBrowserPermission(permission);
    if (permission === 'granted') toast.success('Đã bật thông báo trình duyệt');
    else toast.error('Thông báo trình duyệt chưa được cấp quyền');
  };

  return (
    <header className="sticky top-0 z-10 flex h-16 shrink-0 min-w-0 items-center gap-2 border-b border-border bg-canvas/80 px-3 backdrop-blur sm:justify-between sm:gap-3 sm:px-6 print:hidden">
      <button
        type="button"
        aria-label="Mở danh mục"
        title="Danh mục"
        onClick={onMenuClick}
        className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-purple-800 transition-colors hover:bg-accent-purple/10 md:hidden"
      >
        {branding?.logoUrl ? (
          <Image
            src={branding.logoUrl}
            alt=""
            width={24}
            height={24}
            sizes="24px"
            unoptimized
            className="size-6 rounded-md object-contain"
          />
        ) : (
          <Store className="size-5" />
        )}
      </button>

      <div ref={searchContainer} className="relative min-w-0 flex-1 sm:w-96 sm:flex-none">
        <div className="flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm text-ink-subtle focus-within:border-purple-300 focus-within:ring-2 focus-within:ring-accent-purple/15">
          <Search className="size-4 shrink-0" />
          <input
            ref={searchInput}
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onFocus={() => setSearchOpen(true)}
            onKeyDown={handleSearchKeyDown}
            placeholder="Tìm kiếm..."
            aria-label="Tìm kiếm chức năng và dữ liệu"
            className="h-full min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-ink-subtle"
          />
          <kbd className="hidden rounded-md border border-border bg-canvas px-1.5 py-0.5 text-[10px] font-medium text-ink-subtle sm:inline">
            ⌘K
          </kbd>
        </div>
        {searchOpen && (
          <div className="absolute left-0 right-0 top-full z-20 mt-2 max-h-[min(70vh,28rem)] overflow-y-auto rounded-2xl border border-border bg-card p-2 shadow-xl">
            {searchHits.length > 0 && (
              <div>
                <p className="px-2.5 py-1.5 text-xs font-medium text-ink-subtle">
                  Kết quả tìm kiếm
                </p>
                {searchHits.map((hit) => (
                  <button
                    key={`${hit.type}-${hit.id}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => goTo(hit.href)}
                    className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm text-ink-muted hover:bg-canvas hover:text-ink"
                  >
                    <span className="min-w-0 truncate">
                      {hit.title}
                      {hit.subtitle ? ` · ${hit.subtitle}` : ''}
                    </span>
                    <span className="shrink-0 text-xs text-ink-subtle">
                      {SEARCH_TYPE_LABEL[hit.type] ?? hit.type}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {searching && <p className="px-2.5 py-2 text-sm text-ink-subtle">Đang tìm...</p>}
            {searchQuery.trim().length >= 2 && !searching && !searchHits.length && (
              <p className="px-2.5 py-2 text-sm text-ink-subtle">Không tìm thấy kết quả.</p>
            )}
            {searchQuery.trim().length < 2 && (
              <p className="px-2.5 py-2 text-sm text-ink-subtle">
                Nhập ít nhất 2 ký tự để tìm kiếm.
              </p>
            )}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {canReadNotifications && (
          <DropdownMenu open={notificationsOpen} onOpenChange={setNotificationsOpen}>
            <DropdownMenuTrigger asChild>
              <button
                aria-label="Thông báo"
                className="relative flex size-9 items-center justify-center rounded-xl border border-border bg-card text-ink-muted transition-colors hover:bg-canvas"
              >
                <Bell className="size-4" />
                {(unread?.count ?? 0) > 0 && (
                  <span className="absolute -right-1 -top-1 flex min-w-4 items-center justify-center rounded-full bg-accent-pink px-1 text-[10px] font-medium text-white">
                    {unread!.count > 9 ? '9+' : unread!.count}
                  </span>
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[min(24rem,calc(100vw-1rem))]">
              <div className="flex items-center justify-between px-2.5 py-1.5">
                <span className="text-xs font-medium text-ink-subtle">Thông báo</span>
                {(unread?.count ?? 0) > 0 && (
                  <button
                    onClick={() => markAll.mutate()}
                    className="text-xs text-purple-700 hover:underline"
                  >
                    Đánh dấu đã đọc
                  </button>
                )}
              </div>
              <DropdownMenuSeparator />
              {browserPermission !== 'unsupported' && browserPermission !== 'granted' && (
                <>
                  <DropdownMenuItem onSelect={requestBrowserNotifications}>
                    Bật thông báo trên trình duyệt
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <div className="max-h-80 overflow-y-auto">
                {notifications?.length ? (
                  notifications.slice(0, 12).map((n) =>
                    (() => {
                      const { icon: Icon, tone } = notificationVisual(n.type);
                      const href = notificationHref(n);
                      const content = (
                        <>
                          <span
                            className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl ${tone}`}
                          >
                            <Icon className="size-5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-semibold leading-snug">
                              {n.title}
                            </span>
                            {n.body && (
                              <span className="mt-1 block whitespace-normal text-sm leading-relaxed text-ink-muted">
                                {n.body}
                              </span>
                            )}
                            <span className="mt-1 block text-xs text-ink-subtle">
                              {formatDate(n.createdAt)}
                              {href ? ` · ${notificationActionLabel(n)}` : ''}
                            </span>
                          </span>
                        </>
                      );
                      return href ? (
                        <DropdownMenuItem
                          key={n.id}
                          className={`flex items-start gap-3 px-3 py-3 ${n.isRead ? '' : 'bg-canvas/60'}`}
                          onSelect={() => {
                            markOne.mutate(n.id);
                            router.push(href);
                          }}
                        >
                          {content}
                        </DropdownMenuItem>
                      ) : (
                        <div
                          key={n.id}
                          className={`flex items-start gap-3 px-3 py-3 ${n.isRead ? '' : 'bg-canvas/60'}`}
                        >
                          {content}
                        </div>
                      );
                    })(),
                  )
                ) : (
                  <div className="px-2.5 py-6 text-center text-sm text-ink-subtle">
                    Không có thông báo
                  </div>
                )}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {canOpenSettings && (
          <button
            type="button"
            aria-label="Cài đặt"
            title="Cài đặt"
            onClick={() => router.push('/dashboard/cai-dat')}
            className="flex size-9 items-center justify-center rounded-xl border border-border bg-card text-ink-muted transition-colors hover:bg-canvas hover:text-ink"
          >
            <Settings className="size-4" />
          </button>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="flex items-center gap-2.5 rounded-xl border border-border bg-card py-1 pl-1 pr-3 transition-colors hover:bg-canvas">
              <Avatar className="size-7">
                {user?.avatarCropUrl || user?.avatarUrl ? (
                  <AvatarImage
                    src={user.avatarCropUrl ?? user.avatarUrl ?? undefined}
                    alt={user.fullName}
                  />
                ) : null}
                <AvatarFallback className="text-xs">{initials(user?.fullName)}</AvatarFallback>
              </Avatar>
              <div className="hidden text-left sm:block">
                <div className="text-sm font-medium leading-tight">{user?.fullName}</div>
                <div className="text-xs leading-tight text-ink-subtle">
                  {user?.roles.map((role) => ROLE_LABEL[role] ?? role).join(', ')}
                </div>
              </div>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>{user?.email}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() =>
                router.push(
                  profile?.employee?.id
                    ? `/dashboard/nhan-vien/${profile.employee.id}`
                    : '/dashboard',
                )
              }
            >
              <User /> Hồ sơ
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setSoundDialogOpen(true)}>
              <Volume2 /> Âm thanh
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-red-600 focus:text-red-700"
              onSelect={() =>
                logout.mutate(undefined, { onSuccess: () => router.replace('/login') })
              }
            >
              <LogOut /> Đăng xuất
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <NotificationSoundDialog
        open={soundDialogOpen}
        onOpenChange={setSoundDialogOpen}
        onBrowserPermissionChange={setBrowserPermission}
      />
    </header>
  );
}
