import {
  Award,
  Bell,
  CalendarDays,
  CheckCircle2,
  Clock3,
  FileText,
  Megaphone,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { EffectiveAuthUser } from '@/stores/role-preview';
import { isRealAdminUser } from '@/stores/role-preview';

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body?: string | null;
  message?: string | null;
  link?: string | null;
  actionUrl?: string | null;
  data?: Record<string, unknown> | null;
  isRead: boolean;
  readAt?: string | null;
  createdAt: string;
}

export type NotificationBroadcastCapability = 'ALL' | 'BRANCH' | 'NONE';

export const REMOVED_NOTIFICATION_TYPES = new Set(['PAYROLL_UPCOMING', 'PAYROLL_OVERDUE']);

export function isRemovedNotification(notification: { type?: string | null }): boolean {
  const normalized =
    typeof notification.type === 'string' ? notification.type.trim().toUpperCase() : '';
  return REMOVED_NOTIFICATION_TYPES.has(normalized);
}

export function sanitizeNotificationLink(rawLink: unknown): string | null {
  if (typeof rawLink !== 'string') return null;
  const trimmed = rawLink.trim();
  if (!trimmed.startsWith('/dashboard/')) return null;
  if (trimmed === '/dashboard/chat' || trimmed.startsWith('/dashboard/chat/')) {
    return null;
  }
  return trimmed;
}

export function normalizeNotification(
  raw: Partial<NotificationItem> & { id: string },
): NotificationItem {
  const body =
    typeof raw.body === 'string' ? raw.body : typeof raw.message === 'string' ? raw.message : null;
  const message =
    typeof raw.message === 'string' ? raw.message : typeof raw.body === 'string' ? raw.body : null;

  const dataActionUrl =
    raw.data && typeof raw.data.actionUrl === 'string' ? raw.data.actionUrl : null;
  const dataLink = raw.data && typeof raw.data.link === 'string' ? raw.data.link : null;
  const safeLink =
    sanitizeNotificationLink(raw.link) ??
    sanitizeNotificationLink(raw.actionUrl) ??
    sanitizeNotificationLink(dataActionUrl) ??
    sanitizeNotificationLink(dataLink);

  return {
    id: raw.id,
    type: typeof raw.type === 'string' && raw.type.trim() ? raw.type : 'SYSTEM',
    title: typeof raw.title === 'string' ? raw.title : '',
    body,
    message,
    link: safeLink,
    actionUrl: safeLink,
    data: raw.data ?? null,
    isRead: Boolean(raw.isRead),
    readAt: raw.readAt ?? null,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
  };
}

export function getNotificationMessage(
  notification: Pick<NotificationItem, 'body' | 'message'>,
): string {
  const text = notification.message ?? notification.body ?? '';
  return text.trim();
}

export function resolveNotificationHref(notification: NotificationItem): string | null {
  const safeDirectLink =
    sanitizeNotificationLink(notification.link) ??
    sanitizeNotificationLink(notification.actionUrl) ??
    sanitizeNotificationLink(notification.data?.actionUrl) ??
    sanitizeNotificationLink(notification.data?.link);

  if (notification.type.startsWith('REWARD_PENALTY_')) {
    if (safeDirectLink) return safeDirectLink;
    const slipId =
      typeof notification.data?.slipId === 'string'
        ? notification.data.slipId.trim()
        : typeof notification.data?.rewardPenaltySlipId === 'string'
          ? notification.data.rewardPenaltySlipId.trim()
          : '';
    if (slipId) return `/dashboard/thuong-phat/${encodeURIComponent(slipId)}`;
    return '/dashboard/thuong-phat';
  }

  if (notification.type.startsWith('ATTENDANCE_CORRECTION_')) {
    if (safeDirectLink) return safeDirectLink;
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
    if (safeDirectLink) return safeDirectLink;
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
    if (safeDirectLink) return safeDirectLink;
    const requestId =
      typeof notification.data?.requestId === 'string' ? notification.data.requestId.trim() : '';
    if (requestId) {
      return `/dashboard/phe-duyet?leaveId=${encodeURIComponent(requestId)}`;
    }
    return '/dashboard/phe-duyet';
  }

  return safeDirectLink;
}

export function getNotificationActionLabel(notification: NotificationItem): string {
  if (notification.type.startsWith('REWARD_PENALTY_')) {
    return 'Xem phiếu';
  }
  if (
    notification.type.startsWith('ATTENDANCE_') ||
    notification.type.startsWith('LEAVE_') ||
    notification.type.includes('APPROV')
  ) {
    return 'Mở phiếu duyệt';
  }
  return 'Xem chi tiết';
}

export function getNotificationVisual(type: string): { icon: LucideIcon; tone: string } {
  const normalized = type.toUpperCase();
  if (normalized.startsWith('REWARD_PENALTY_')) {
    if (normalized.endsWith('_APPROVED')) {
      return { icon: Award, tone: 'bg-emerald-100 text-emerald-700' };
    }
    if (normalized.endsWith('_CANCELED')) {
      return { icon: Award, tone: 'bg-rose-100 text-rose-700' };
    }
    if (normalized.endsWith('_RETURNED')) {
      return { icon: Award, tone: 'bg-amber-100 text-amber-700' };
    }
    return { icon: Award, tone: 'bg-purple-100 text-purple-700' };
  }
  if (normalized.includes('BROADCAST') || normalized.includes('ANNOUNCEMENT')) {
    return { icon: Megaphone, tone: 'bg-accent-purple/15 text-purple-700' };
  }
  if (normalized.includes('ATTENDANCE')) {
    return { icon: Clock3, tone: 'bg-sky-100 text-sky-700' };
  }
  if (normalized.includes('LEAVE')) {
    return { icon: CalendarDays, tone: 'bg-rose-100 text-rose-700' };
  }
  if (normalized.includes('EMPLOYEE') || normalized.includes('CANDIDATE')) {
    return { icon: Users, tone: 'bg-violet-100 text-violet-700' };
  }
  if (normalized.includes('APPROV')) {
    return { icon: CheckCircle2, tone: 'bg-emerald-100 text-emerald-700' };
  }
  if (normalized.includes('SYSTEM') || normalized.includes('NOTIFY')) {
    return { icon: Bell, tone: 'bg-accent-purple/15 text-purple-700' };
  }
  return { icon: FileText, tone: 'bg-amber-100 text-amber-700' };
}

/**
 * Determine whether the effective user can broadcast internal notifications:
 * - Admin (`ALL` scope / super admin): `ALL` (company-wide or any branch)
 * - Branch Manager (`BRANCH` scope): `BRANCH` (locked to current branch)
 * - Staff (`SELF` scope): `NONE`
 */
export function getNotificationBroadcastCapability(
  user: EffectiveAuthUser | null | undefined,
): NotificationBroadcastCapability {
  if (!user) return 'NONE';
  if (isRealAdminUser(user)) return 'ALL';

  const scopes = user.permissionScopes ?? {};
  if (
    scopes['notification:create'] === 'ALL' ||
    scopes['notification:read'] === 'ALL' ||
    scopes['employee:read'] === 'ALL'
  ) {
    return 'ALL';
  }

  if (
    scopes['notification:create'] === 'BRANCH' ||
    scopes['notification:read'] === 'BRANCH' ||
    scopes['employee:read'] === 'BRANCH' ||
    scopes['attendance:review'] === 'BRANCH' ||
    scopes['leave:approve'] === 'BRANCH'
  ) {
    return 'BRANCH';
  }

  const normalizedRoles = (user.roles ?? []).map((role) => role.trim().toLowerCase());
  if (
    normalizedRoles.some(
      (role) => role === 'manager' || role === 'branch_manager' || role === 'quan_ly',
    )
  ) {
    return 'BRANCH';
  }

  return 'NONE';
}
