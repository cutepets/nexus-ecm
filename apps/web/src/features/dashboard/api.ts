'use client';

import axios from 'axios';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PaginatedResult } from '@nexus/shared';
import { api } from '@/lib/api-client';
import {
  isRemovedNotification,
  normalizeNotification,
  type NotificationItem,
} from '@/features/notifications/notification-utils';

export interface DashboardSummary {
  totalEmployees: number;
  activeEmployees: number;
  presentToday: number;
  activeProjects: number;
  pendingTasks: number;
  pendingLeaves: number;
}
export interface ActivityItem {
  id: string;
  action: string;
  entity: string;
  createdAt: string;
  actor?: { id: string; fullName: string } | null;
}
export interface SearchHit {
  type: string;
  id: string;
  title: string;
  subtitle?: string;
  href: string;
}

export type Notification = NotificationItem;

export type NotificationFilter = 'all' | 'unread';

export interface NotificationFeedResponse {
  items: Notification[];
  total: number;
  unreadCount: number;
  page: number;
  limit: number;
}

export interface UnreadCountResponse {
  count: number;
  unreadCount: number;
}

export interface BroadcastNotificationPayload {
  title: string;
  message: string;
  body?: string;
  targetScope: 'ALL' | 'BRANCH';
  branchId?: string | null;
  link?: string | null;
}

export interface BroadcastNotificationResponse {
  recipientCount: number;
  targetScope: 'ALL' | 'BRANCH';
  branchId?: string | null;
}

export interface AuditLog {
  id: string;
  action: string;
  entity: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  createdAt: string;
  actor?: { id: string; fullName: string; email: string } | null;
}

type RawNotificationListPayload =
  | Array<Partial<Notification> & { id: string }>
  | {
      items?: Array<Partial<Notification> & { id: string }>;
      data?: Array<Partial<Notification> & { id: string }>;
      total?: number;
      unreadCount?: number;
      page?: number;
      limit?: number;
    };

export function normalizeNotificationFeedResponse(
  raw: RawNotificationListPayload,
  params: { filter?: NotificationFilter; page?: number; limit?: number } = {},
): NotificationFeedResponse {
  const page = params.page ?? 1;
  const limit = params.limit ?? 20;

  if (Array.isArray(raw)) {
    const normalized = raw
      .map(normalizeNotification)
      .filter((item) => !isRemovedNotification(item));
    const unreadCount = normalized.filter((item) => !item.isRead).length;
    const filtered =
      params.filter === 'unread' ? normalized.filter((item) => !item.isRead) : normalized;
    const start = (page - 1) * limit;
    const items = filtered.slice(start, start + limit);
    return {
      items,
      total: filtered.length,
      unreadCount,
      page,
      limit,
    };
  }

  const rawItems = Array.isArray(raw?.items) ? raw.items : Array.isArray(raw?.data) ? raw.data : [];
  const allNormalized = rawItems.map(normalizeNotification);
  const removedInPage = allNormalized.filter((item) => isRemovedNotification(item));
  const items = allNormalized.filter((item) => !isRemovedNotification(item));
  const removedUnreadInPage = removedInPage.filter((item) => !item.isRead).length;
  const total =
    typeof raw?.total === 'number' && Number.isFinite(raw.total)
      ? Math.max(0, raw.total - removedInPage.length)
      : items.length;
  const unreadCount =
    typeof raw?.unreadCount === 'number' && Number.isFinite(raw.unreadCount)
      ? Math.max(0, raw.unreadCount - removedUnreadInPage)
      : items.filter((item) => !item.isRead).length;

  return {
    items,
    total,
    unreadCount,
    page: typeof raw?.page === 'number' && Number.isFinite(raw.page) ? raw.page : page,
    limit: typeof raw?.limit === 'number' && Number.isFinite(raw.limit) ? raw.limit : limit,
  };
}

export function normalizeUnreadCountResponse(
  raw: { count?: number; unreadCount?: number } | null | undefined,
): UnreadCountResponse {
  const value = Number(raw?.unreadCount ?? raw?.count ?? 0);
  const safe = Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
  return { count: safe, unreadCount: safe };
}

async function patchWithPostFallback<T>(url: string): Promise<T> {
  try {
    return (await api.patch<T>(url)).data;
  } catch (error) {
    if (axios.isAxiosError(error)) {
      const status = error.response?.status;
      if (status === 404 || status === 405) {
        return (await api.post<T>(url)).data;
      }
    }
    throw error;
  }
}

export function useDashboardSummary() {
  return useQuery({
    queryKey: ['dashboard', 'summary'],
    queryFn: async () => (await api.get<DashboardSummary>('/dashboard/summary')).data,
  });
}
export function useActivity() {
  return useQuery({
    queryKey: ['dashboard', 'activity'],
    queryFn: async () => (await api.get<ActivityItem[]>('/dashboard/activity')).data,
  });
}

export async function globalSearch(q: string): Promise<SearchHit[]> {
  if (q.trim().length < 2) return [];
  return (await api.get<SearchHit[]>('/search', { params: { q } })).data;
}

export function useNotifications(enabled = true) {
  return useQuery({
    queryKey: ['notifications', 'topbar'],
    queryFn: async () => {
      const { data } = await api.get<RawNotificationListPayload>('/notifications', {
        params: { filter: 'all', page: 1, limit: 20 },
      });
      return normalizeNotificationFeedResponse(data, { filter: 'all', page: 1, limit: 20 }).items;
    },
    enabled,
    staleTime: 45_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
}

export function useNotificationFeed(
  params: { filter?: NotificationFilter; page?: number; limit?: number } = {},
  enabled = true,
) {
  const filter = params.filter ?? 'all';
  const page = params.page ?? 1;
  const limit = params.limit ?? 20;

  return useQuery({
    queryKey: ['notifications', 'feed', { filter, page, limit }],
    queryFn: async () => {
      const { data } = await api.get<RawNotificationListPayload>('/notifications', {
        params: {
          filter,
          ...(filter === 'unread' ? { unread: 'true' } : {}),
          page,
          limit,
        },
      });
      return normalizeNotificationFeedResponse(data, { filter, page, limit });
    },
    enabled,
    refetchInterval: 60_000,
  });
}

export function useUnreadCount(enabled = true) {
  return useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: async () => {
      const { data } = await api.get<{ count?: number; unreadCount?: number }>(
        '/notifications/unread-count',
      );
      return normalizeUnreadCountResponse(data);
    },
    enabled,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
}

export function useMarkAllRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => patchWithPostFallback('/notifications/read-all'),
    onMutate: () => {
      qc.setQueryData<UnreadCountResponse>(['notifications', 'unread'], {
        count: 0,
        unreadCount: 0,
      });
      qc.setQueryData<Notification[]>(['notifications', 'topbar'], (items) =>
        items?.map((item) => ({ ...item, isRead: true })),
      );
      qc.setQueriesData<NotificationFeedResponse>(
        { queryKey: ['notifications', 'feed'] },
        (feed) =>
          feed
            ? {
                ...feed,
                unreadCount: 0,
                items: feed.items.map((item) => ({ ...item, isRead: true })),
              }
            : feed,
      );
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => patchWithPostFallback(`/notifications/${id}/read`),
    onMutate: (id) => {
      let wasUnread = false;
      qc.setQueryData<Notification[]>(['notifications', 'topbar'], (items) =>
        items?.map((item) => {
          if (item.id === id && !item.isRead) {
            wasUnread = true;
            return { ...item, isRead: true };
          }
          return item;
        }),
      );
      qc.setQueriesData<NotificationFeedResponse>(
        { queryKey: ['notifications', 'feed'] },
        (feed) => {
          if (!feed) return feed;
          const target = feed.items.find((item) => item.id === id);
          if (target && !target.isRead) wasUnread = true;
          return {
            ...feed,
            unreadCount:
              target && !target.isRead ? Math.max(0, feed.unreadCount - 1) : feed.unreadCount,
            items: feed.items.map((item) => (item.id === id ? { ...item, isRead: true } : item)),
          };
        },
      );
      if (wasUnread) {
        qc.setQueryData<UnreadCountResponse>(['notifications', 'unread'], (current) => {
          const next = Math.max(0, (current?.count ?? 1) - 1);
          return { count: next, unreadCount: next };
        });
      }
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useBroadcastNotification() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: BroadcastNotificationPayload) => {
      const cleanMessage = (payload.message || payload.body || '').trim();
      const bodyPayload: BroadcastNotificationPayload = {
        title: payload.title.trim(),
        message: cleanMessage,
        body: cleanMessage,
        targetScope: payload.targetScope,
        branchId: payload.targetScope === 'BRANCH' ? (payload.branchId ?? null) : null,
        ...(payload.link ? { link: payload.link } : {}),
      };
      return (
        await api.post<BroadcastNotificationResponse>('/notifications/broadcast', bodyPayload)
      ).data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useAuditLogs(
  filters: {
    entity?: string;
    entityType?: string;
    action?: string;
    page?: number;
    pageSize?: number;
    search?: string;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
  } = {},
  enabled = true,
) {
  return useQuery({
    queryKey: ['audit-logs', filters],
    queryFn: async () =>
      (await api.get<PaginatedResult<AuditLog>>('/audit-logs', { params: filters })).data,
    enabled,
    placeholderData: keepPreviousData,
  });
}
