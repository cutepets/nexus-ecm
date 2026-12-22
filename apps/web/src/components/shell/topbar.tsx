'use client';

import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  Bell,
  Download,
  Eye,
  LogOut,
  Search,
  Settings,
  SlidersHorizontal,
  Smartphone,
  Store,
  User,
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
} from '@/features/dashboard/api';
import {
  getNotificationActionLabel,
  getNotificationMessage,
  getNotificationVisual,
  resolveNotificationHref,
} from '@/features/notifications/notification-utils';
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
import { syncAppBadge, unsubscribeCurrentDevice } from '@/features/notifications/web-push';
import { unregisterAndroidFcmToken } from '@/features/notifications/android-push-bridge';
import { MobileBottomNavSettingsDialog } from '@/components/layout/mobile-bottom-nav-settings';
import { RolePreviewSwitcher } from '@/components/layout/role-preview-switcher';
import { getRolePreviewLabel, isRealAdminUser } from '@/stores/role-preview';
import { useNotificationPreferences } from '@/stores/notification-preferences';
import { isRunningInNativeAndroidApp, requestManualAppUpdateCheck } from '@/lib/mobile-app';
import { isRenderableImageUrl } from '@/features/dashboard/layout-helpers';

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

export function Topbar({ onMenuClick }: { onMenuClick?: () => void }) {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const realUser = useAuthStore((s) => s.realUser ?? s.user);
  const viewAsRole = useAuthStore((s) => s.viewAsRole);
  const viewAsBranchId = useAuthStore((s) => s.viewAsBranchId);
  const viewAsBranchName = useAuthStore((s) => s.viewAsBranchName);
  const viewAsAccount = useAuthStore((s) => s.viewAsAccount);
  const setAuth = useAuthStore((s) => s.setAuth);
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const canPreviewRole = isRealAdminUser(realUser);
  const isRolePreviewActive = canPreviewRole && viewAsRole !== 'ADMIN';
  const previewRoleLabel = getRolePreviewLabel(viewAsRole);
  const previewBadgeLabel = viewAsAccount
    ? viewAsAccount.fullName
    : viewAsBranchName
      ? `${previewRoleLabel} · ${viewAsBranchName}`
      : viewAsRole === 'MANAGER'
        ? `${previewRoleLabel} · Tất cả chi nhánh`
        : previewRoleLabel;
  const canReadNotifications = hasPermission('notification:read');
  const settingsRoute = findNavItemForPath('/dashboard/cai-dat');
  const canOpenSettings = Boolean(
    settingsRoute && canAccessNavItem(settingsRoute, hasPermission, user),
  );
  const logout = useLogout();
  const { data: profile } = useMyProfile();
  const { data: branding } = useCompanyBranding();
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [soundDialogOpen, setSoundDialogOpen] = useState(false);
  const [mobileNavDialogOpen, setMobileNavDialogOpen] = useState(false);
  const [isNativeAndroidApp, setIsNativeAndroidApp] = useState(false);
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
    if (!canReadNotifications) {
      syncAppBadge(0);
      return;
    }
    if (unread) {
      syncAppBadge(unread.count);
    }
  }, [canReadNotifications, unread]);

  useEffect(() => {
    setIsNativeAndroidApp(isRunningInNativeAndroidApp());
  }, []);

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
      const { icon: Icon, tone } = getNotificationVisual(notification.type);
      const href = resolveNotificationHref(notification);
      const message = getNotificationMessage(notification);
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
                if (!notification.isRead) markOne.mutate(notification.id);
                toast.dismiss(toastId);
                if (href) {
                  router.push(href);
                }
              }}
            >
              <span className="block text-base font-semibold leading-snug">
                {notification.title}
              </span>
              {message ? (
                <span className="mt-1.5 block text-sm leading-relaxed text-ink-muted">
                  {message}
                </span>
              ) : null}
              {href ? (
                <span className="mt-2 block text-sm font-medium text-purple-700">
                  {getNotificationActionLabel(notification)}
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
        body: getNotificationMessage(notification),
        tag: notification.id,
      });
      browserNotification.onclick = () => {
        window.focus();
        const href = resolveNotificationHref(notification);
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
    const baseUser = auth.realUser ?? auth.user;
    if (!profile || !baseUser || !auth.accessToken || !auth.refreshToken) return;
    if (
      baseUser.fullName === profile.fullName &&
      baseUser.avatarUrl === profile.avatarUrl &&
      baseUser.avatarCropUrl === profile.avatarCropUrl
    )
      return;
    setAuth({
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
      user: {
        ...baseUser,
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
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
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
    <header className="sticky top-0 z-10 flex h-14 shrink-0 min-w-0 items-center gap-2 border-b border-border bg-card px-3 md:h-16 md:bg-canvas/90 md:backdrop-blur sm:justify-between sm:gap-3 sm:px-6 print:hidden">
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
            className="h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-ink-subtle md:text-sm"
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
                className="relative flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-ink-muted transition-colors hover:bg-canvas md:size-9"
              >
                <Bell className="size-4" />
                {(unread?.count ?? 0) > 0 && (
                  <span className="absolute -right-1 -top-1 flex min-w-4 items-center justify-center rounded-full bg-accent-pink px-1 text-[10px] font-medium tabular-nums text-white">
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
                      const { icon: Icon, tone } = getNotificationVisual(n.type);
                      const href = resolveNotificationHref(n);
                      const message = getNotificationMessage(n);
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
                            {message ? (
                              <span className="mt-1 block whitespace-normal text-sm leading-relaxed text-ink-muted">
                                {message}
                              </span>
                            ) : null}
                            <span className="mt-1 block text-xs tabular-nums text-ink-subtle">
                              {formatDate(n.createdAt)}
                              {href ? ` · ${getNotificationActionLabel(n)}` : ''}
                            </span>
                          </span>
                        </>
                      );
                      return (
                        <DropdownMenuItem
                          key={n.id}
                          className={`flex items-start gap-3 px-3 py-3 ${n.isRead ? '' : 'bg-canvas/60'}`}
                          onSelect={() => {
                            if (!n.isRead) markOne.mutate(n.id);
                            if (href) router.push(href);
                          }}
                        >
                          {content}
                        </DropdownMenuItem>
                      );
                    })(),
                  )
                ) : (
                  <div className="px-2.5 py-6 text-center text-sm text-ink-subtle">
                    Không có thông báo
                  </div>
                )}
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                data-topbar-notifications-view-all
                className="justify-center py-2 text-sm font-medium text-purple-700 focus:text-purple-800"
                onSelect={() => {
                  setNotificationsOpen(false);
                  router.push('/dashboard/thong-bao');
                }}
              >
                Xem tất cả
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {canOpenSettings && (
          <button
            type="button"
            aria-label="Cài đặt"
            title="Cài đặt"
            onClick={() => router.push('/dashboard/cai-dat')}
            className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-ink-muted transition-colors hover:bg-canvas hover:text-ink md:size-9"
          >
            <Settings className="size-4" />
          </button>
        )}

        {isRolePreviewActive ? (
          <button
            type="button"
            data-topbar-role-preview-badge
            data-preview-role={viewAsRole}
            data-preview-branch-id={viewAsBranchId ?? undefined}
            onClick={() => setAccountMenuOpen(true)}
            aria-label={`Đang xem quyền ${previewBadgeLabel}`}
            title={`Đang xem quyền ${previewBadgeLabel}`}
            className="inline-flex h-10 max-w-[10.5rem] shrink-0 items-center gap-1 rounded-full border border-purple-200 bg-accent-purple/15 px-2.5 text-xs font-medium text-purple-800 transition-colors hover:bg-accent-purple/25 sm:max-w-[14rem] md:h-9"
          >
            <Eye className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{previewBadgeLabel}</span>
          </button>
        ) : null}

        <DropdownMenu open={accountMenuOpen} onOpenChange={setAccountMenuOpen}>
          <DropdownMenuTrigger asChild>
            <button
              aria-label="Tài khoản"
              className="flex size-10 shrink-0 items-center justify-center gap-2.5 rounded-xl border border-border bg-card p-1 transition-colors hover:bg-canvas sm:h-10 sm:w-auto sm:justify-start sm:pl-1 sm:pr-3 md:h-9"
            >
              <Avatar className="size-7">
                {(() => {
                  const avatarSrc = isRenderableImageUrl(user?.avatarCropUrl)
                    ? user.avatarCropUrl
                    : isRenderableImageUrl(user?.avatarUrl)
                      ? user.avatarUrl
                      : null;
                  return avatarSrc ? (
                    <AvatarImage src={avatarSrc} alt={user?.fullName ?? ''} />
                  ) : null;
                })()}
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
          <DropdownMenuContent align="end" className="w-[17rem] max-w-[calc(100vw-1rem)]">
            <DropdownMenuLabel className="truncate">{user?.email}</DropdownMenuLabel>
            {canPreviewRole ? (
              <>
                <DropdownMenuSeparator />
                <RolePreviewSwitcher />
              </>
            ) : null}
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
            <DropdownMenuItem onSelect={() => setMobileNavDialogOpen(true)}>
              <SlidersHorizontal /> Thanh điều hướng
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => router.push('/tai-ung-dung')}>
              <Smartphone /> Tải ứng dụng
            </DropdownMenuItem>
            {isNativeAndroidApp ? (
              <DropdownMenuItem onSelect={() => requestManualAppUpdateCheck()}>
                <Download /> Kiểm tra cập nhật
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-red-600 focus:text-red-700"
              onSelect={() => {
                void Promise.allSettled([
                  unsubscribeCurrentDevice(),
                  unregisterAndroidFcmToken(),
                ]).finally(() => {
                  logout.mutate(undefined, { onSuccess: () => router.replace('/login') });
                });
              }}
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
      <MobileBottomNavSettingsDialog
        open={mobileNavDialogOpen}
        onOpenChange={setMobileNavDialogOpen}
      />
    </header>
  );
}
