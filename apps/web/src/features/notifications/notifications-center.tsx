'use client';

import { useEffect, useMemo, useState } from 'react';
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import axios from 'axios';
import { Bell, Building2, CheckCheck, ChevronLeft, ChevronRight, Globe2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/shared/empty-state';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import {
  useBroadcastNotification,
  useMarkAllRead,
  useMarkNotificationRead,
  useNotificationFeed,
  useUnreadCount,
  type Notification,
  type NotificationFilter,
} from '@/features/dashboard/api';
import { useEmployeeBranches } from '@/features/employees/api';
import { useBranches } from '@/features/settings/api';
import {
  getNotificationActionLabel,
  getNotificationBroadcastCapability,
  getNotificationMessage,
  getNotificationVisual,
  resolveNotificationHref,
} from '@/features/notifications/notification-utils';
import { AndroidPushOnboardingCard } from '@/features/notifications/android-push-onboarding-card';
import { WebPushSettingsCard } from '@/features/notifications/web-push-card';
import { cn, formatDate } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';

const PAGE_LIMIT = 20;

function extractErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const raw = (error.response?.data as { message?: string | string[] } | undefined)?.message;
    if (Array.isArray(raw) && raw[0]) return raw[0];
    if (typeof raw === 'string' && raw.trim()) return raw.trim();
  }
  return fallback;
}

export function NotificationsCenter() {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const viewAsBranchId = useAuthStore((state) => state.viewAsBranchId);
  const viewAsBranchName = useAuthStore((state) => state.viewAsBranchName);

  const broadcastCapability = useMemo(() => getNotificationBroadcastCapability(user), [user]);
  const canCreateBroadcast = broadcastCapability !== 'NONE';
  const isAdminBroadcaster = broadcastCapability === 'ALL';

  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);

  const feedQuery = useNotificationFeed({ filter, page, limit: PAGE_LIMIT }, Boolean(user));
  const unreadQuery = useUnreadCount(Boolean(user));
  const markAll = useMarkAllRead();
  const markOne = useMarkNotificationRead();

  const items = feedQuery.data?.items ?? [];
  const total = feedQuery.data?.total ?? 0;
  const unreadCount = unreadQuery.data?.count ?? feedQuery.data?.unreadCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT));

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const handleSelectFilter = (nextFilter: NotificationFilter) => {
    if (nextFilter === filter) return;
    setFilter(nextFilter);
    setPage(1);
  };

  const handleNotificationClick = (notification: Notification) => {
    if (!notification.isRead) {
      markOne.mutate(notification.id);
    }
    const href = resolveNotificationHref(notification);
    if (href) {
      router.push(href);
    }
  };

  if (!user) return null;

  return (
    <div className="min-w-0 space-y-4">
      {/* Compact Workspace Toolbar */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">Thông báo</h1>
          <div
            role="tablist"
            aria-label="Lọc thông báo"
            className="inline-flex shrink-0 items-center rounded-xl border border-border bg-card p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              data-notifications-filter="all"
              onClick={() => handleSelectFilter('all')}
              className={cn(
                'inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-purple/30',
                filter === 'all'
                  ? 'bg-ink text-white'
                  : 'text-ink-muted hover:bg-canvas hover:text-ink',
              )}
            >
              <span>Tất cả</span>
              {filter === 'all' && feedQuery.data ? (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums',
                    filter === 'all' ? 'bg-white/20 text-white' : 'bg-canvas text-ink-muted',
                  )}
                >
                  {total}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'unread'}
              data-notifications-filter="unread"
              onClick={() => handleSelectFilter('unread')}
              className={cn(
                'inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-purple/30',
                filter === 'unread'
                  ? 'bg-ink text-white'
                  : 'text-ink-muted hover:bg-canvas hover:text-ink',
              )}
            >
              <span>Chưa đọc</span>
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums',
                  filter === 'unread'
                    ? 'bg-white/20 text-white'
                    : unreadCount > 0
                      ? 'bg-accent-purple/15 text-purple-800'
                      : 'bg-canvas text-ink-muted',
                )}
              >
                {unreadCount}
              </span>
            </button>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {unreadCount > 0 ? (
            <Button
              type="button"
              variant="secondary"
              data-notifications-mark-all
              disabled={markAll.isPending}
              onClick={() => markAll.mutate()}
              className="min-h-11 sm:min-h-9"
            >
              <CheckCheck className="size-4 shrink-0" aria-hidden="true" />
              <span>Đọc tất cả</span>
            </Button>
          ) : null}

          {canCreateBroadcast ? (
            <Button
              type="button"
              data-notifications-create-button
              onClick={() => setCreateOpen(true)}
              className="min-h-11 sm:min-h-9"
            >
              <Plus className="size-4 shrink-0" aria-hidden="true" />
              <span>Tạo thông báo</span>
            </Button>
          ) : null}
        </div>
      </header>

      <AndroidPushOnboardingCard />
      <WebPushSettingsCard />

      {/* Notification List */}
      <section
        aria-label="Danh sách thông báo"
        className="overflow-hidden rounded-card border border-border bg-card shadow-card"
      >
        {feedQuery.isLoading ? (
          <div className="divide-y divide-border">
            {['sk-1', 'sk-2', 'sk-3', 'sk-4', 'sk-5'].map((skeletonKey) => (
              <div key={skeletonKey} className="flex items-start gap-3 p-4 sm:px-5">
                <Skeleton className="size-10 shrink-0 rounded-xl" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3.5 w-full" />
                  <Skeleton className="h-3 w-28" />
                </div>
              </div>
            ))}
          </div>
        ) : items.length > 0 ? (
          <div className="divide-y divide-border">
            {items.map((notification) => {
              const { icon: Icon, tone } = getNotificationVisual(notification.type);
              const href = resolveNotificationHref(notification);
              const message = getNotificationMessage(notification);
              return (
                <button
                  key={notification.id}
                  type="button"
                  data-notification-item
                  data-notification-read={notification.isRead ? 'true' : 'false'}
                  onClick={() => handleNotificationClick(notification)}
                  className={cn(
                    'flex min-h-[68px] w-full items-start gap-3 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-canvas/70 focus-visible:bg-canvas focus-visible:outline-none sm:px-5 sm:py-4',
                    notification.isRead ? 'bg-card' : 'bg-accent-purple/[0.06]',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl',
                      tone,
                    )}
                  >
                    <Icon className="size-5" aria-hidden="true" />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <span
                        className={cn(
                          'min-w-0 text-sm leading-snug text-ink',
                          notification.isRead ? 'font-medium' : 'font-semibold',
                        )}
                      >
                        {notification.title}
                      </span>
                      <span className="flex shrink-0 items-center gap-2 pt-0.5">
                        <time
                          dateTime={notification.createdAt}
                          className="text-xs tabular-nums whitespace-nowrap text-ink-subtle"
                        >
                          {formatDate(notification.createdAt)}
                        </time>
                        {!notification.isRead ? (
                          <>
                            <span
                              aria-hidden="true"
                              title="Chưa đọc"
                              className="size-2 shrink-0 rounded-full bg-purple-600"
                            />
                            <span className="sr-only">Chưa đọc</span>
                          </>
                        ) : null}
                      </span>
                    </div>

                    {message ? (
                      <p className="mt-1 break-words text-sm leading-relaxed text-ink-muted">
                        {message}
                      </p>
                    ) : null}

                    {href ? (
                      <span className="mt-1.5 inline-block text-xs font-medium text-purple-700">
                        {getNotificationActionLabel(notification)}
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon={Bell}
            title={filter === 'unread' ? 'Không có thông báo chưa đọc' : 'Chưa có thông báo'}
            className="border-0 py-12"
          />
        )}

        {totalPages > 1 ? (
          <div className="flex items-center justify-between gap-3 border-t border-border bg-canvas/40 px-4 py-3 sm:px-5">
            <span className="text-xs tabular-nums whitespace-nowrap text-ink-muted">
              Trang {page} / {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                className="min-h-10 sm:min-h-8"
              >
                <ChevronLeft className="size-4 shrink-0" />
                <span>Trước</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
                className="min-h-10 sm:min-h-8"
              >
                <span>Sau</span>
                <ChevronRight className="size-4 shrink-0" />
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      {canCreateBroadcast ? (
        <BroadcastNotificationDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          isAdmin={isAdminBroadcaster}
          fixedBranchId={viewAsBranchId ?? user.branchId ?? null}
          fixedBranchName={viewAsBranchName ?? null}
        />
      ) : null}
    </div>
  );
}

interface BroadcastNotificationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isAdmin: boolean;
  fixedBranchId: string | null;
  fixedBranchName: string | null;
}

function BroadcastNotificationDialog({
  open,
  onOpenChange,
  isAdmin,
  fixedBranchId,
  fixedBranchName,
}: BroadcastNotificationDialogProps) {
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [targetScope, setTargetScope] = useState<'ALL' | 'BRANCH'>(isAdmin ? 'ALL' : 'BRANCH');
  const [selectedBranchId, setSelectedBranchId] = useState<string>(fixedBranchId ?? '');

  const adminBranchesQuery = useBranches(open && isAdmin);
  const employeeBranchesQuery = useEmployeeBranches(open && !isAdmin);
  const broadcastMutation = useBroadcastNotification();

  const branchOptions = useMemo(() => {
    if (isAdmin && adminBranchesQuery.data?.length) {
      const activeOnly = adminBranchesQuery.data.filter((branch) => branch.isActive !== false);
      const list = activeOnly.length > 0 ? activeOnly : adminBranchesQuery.data;
      return list.map((branch) => ({ id: branch.id, name: branch.name }));
    }
    return (employeeBranchesQuery.data ?? []).map((branch) => ({
      id: branch.id,
      name: branch.name,
    }));
  }, [adminBranchesQuery.data, employeeBranchesQuery.data, isAdmin]);

  const resolvedManagerBranch = useMemo(() => {
    if (fixedBranchName) {
      return { id: fixedBranchId, name: fixedBranchName };
    }
    if (fixedBranchId) {
      const matched = branchOptions.find((branch) => branch.id === fixedBranchId);
      if (matched) return matched;
    }
    if (branchOptions.length === 1) {
      return branchOptions[0];
    }
    return { id: fixedBranchId, name: 'Chi nhánh đang làm việc' };
  }, [branchOptions, fixedBranchId, fixedBranchName]);

  useEffect(() => {
    if (!open) return;
    setTargetScope(isAdmin ? 'ALL' : 'BRANCH');
    setTitle('');
    setMessage('');
  }, [isAdmin, open]);

  useEffect(() => {
    if (!open) return;
    if (isAdmin) {
      setSelectedBranchId((prev) =>
        prev && branchOptions.some((b) => b.id === prev) ? prev : (branchOptions[0]?.id ?? ''),
      );
      return;
    }
    setSelectedBranchId(resolvedManagerBranch.id ?? '');
  }, [branchOptions, isAdmin, open, resolvedManagerBranch.id]);

  const handleTitleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (broadcastMutation.isPending) return;

    const cleanTitle = title.trim();
    const cleanMessage = message.trim();
    if (!cleanTitle || !cleanMessage) {
      toast.error('Vui lòng nhập đầy đủ tiêu đề và nội dung.');
      return;
    }

    const effectiveScope: 'ALL' | 'BRANCH' = isAdmin ? targetScope : 'BRANCH';
    const effectiveBranchId =
      effectiveScope === 'BRANCH'
        ? isAdmin
          ? selectedBranchId || null
          : resolvedManagerBranch.id
        : null;

    if (isAdmin && effectiveScope === 'BRANCH' && !effectiveBranchId) {
      toast.error('Vui lòng chọn chi nhánh nhận thông báo.');
      return;
    }

    broadcastMutation.mutate(
      {
        title: cleanTitle,
        message: cleanMessage,
        body: cleanMessage,
        targetScope: effectiveScope,
        branchId: effectiveBranchId,
      },
      {
        onSuccess: (result) => {
          const count = Number(result?.recipientCount ?? 0);
          toast.success(
            count > 0 ? `Đã gửi thông báo tới ${count} tài khoản.` : 'Đã gửi thông báo.',
          );
          onOpenChange(false);
        },
        onError: (error) => {
          toast.error(extractErrorMessage(error, 'Không thể gửi thông báo.'));
        },
      },
    );
  };

  const canSubmit =
    Boolean(title.trim()) &&
    Boolean(message.trim()) &&
    (!isAdmin || targetScope === 'ALL' || Boolean(selectedBranchId)) &&
    !broadcastMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg rounded-card bg-card p-5 overscroll-contain sm:p-6">
        <DialogTitle className="text-lg font-semibold text-ink">Tạo thông báo</DialogTitle>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="broadcast-notification-title">Tiêu đề</Label>
            <Input
              id="broadcast-notification-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              onKeyDown={handleTitleKeyDown}
              placeholder="Nhập tiêu đề"
              maxLength={160}
              required
              className="min-h-11 sm:min-h-9"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="broadcast-notification-message">Nội dung</Label>
            <Textarea
              id="broadcast-notification-message"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="Nhập nội dung thông báo"
              rows={4}
              maxLength={2000}
              required
            />
          </div>

          <div className="space-y-2">
            <Label>Phạm vi</Label>
            {isAdmin ? (
              <div className="space-y-2.5">
                <fieldset
                  aria-label="Phạm vi thông báo"
                  className="grid grid-cols-2 gap-1 rounded-xl bg-canvas p-1"
                >
                  <button
                    type="button"
                    aria-pressed={targetScope === 'ALL'}
                    data-broadcast-scope="ALL"
                    onClick={() => setTargetScope('ALL')}
                    className={cn(
                      'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors duration-150 sm:min-h-9',
                      targetScope === 'ALL'
                        ? 'bg-card text-ink shadow-xs'
                        : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    <Globe2 className="size-4 shrink-0" aria-hidden="true" />
                    <span>Toàn công ty</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={targetScope === 'BRANCH'}
                    data-broadcast-scope="BRANCH"
                    onClick={() => setTargetScope('BRANCH')}
                    className={cn(
                      'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors duration-150 sm:min-h-9',
                      targetScope === 'BRANCH'
                        ? 'bg-card text-ink shadow-xs'
                        : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    <Building2 className="size-4 shrink-0" aria-hidden="true" />
                    <span>Chi nhánh</span>
                  </button>
                </fieldset>

                {targetScope === 'BRANCH' ? (
                  <Select
                    aria-label="Chọn chi nhánh"
                    data-broadcast-branch-select
                    value={selectedBranchId}
                    onChange={(event) => setSelectedBranchId(event.target.value)}
                    disabled={branchOptions.length === 0}
                    className="min-h-11 sm:min-h-9"
                  >
                    {branchOptions.length === 0 ? (
                      <option value="">Đang tải chi nhánh…</option>
                    ) : (
                      branchOptions.map((branch) => (
                        <option key={branch.id} value={branch.id}>
                          {branch.name}
                        </option>
                      ))
                    )}
                  </Select>
                ) : null}
              </div>
            ) : (
              <div
                data-broadcast-fixed-branch
                className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-canvas/60 px-3 text-sm font-medium text-ink sm:min-h-9"
              >
                <Building2 className="size-4 shrink-0 text-purple-700" aria-hidden="true" />
                <span className="truncate">{resolvedManagerBranch.name}</span>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
              disabled={broadcastMutation.isPending}
              className="min-h-11 sm:min-h-9"
            >
              Hủy
            </Button>
            <Button type="submit" disabled={!canSubmit} className="min-h-11 sm:min-h-9">
              {broadcastMutation.isPending ? 'Đang gửi…' : 'Gửi'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
