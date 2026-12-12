export interface WebPushNotificationInput {
  type: string;
  eventKey?: string | null;
  title: string;
  body?: string | null;
  data?: Record<string, unknown> | null;
}

export interface WebPushPayloadOptions {
  webUrl?: string | null;
  unreadCount?: number | null;
}

export interface WebPushPayload {
  web_push?: 8030;
  notification: {
    title: string;
    body: string;
    lang: 'vi';
    dir: 'ltr';
    icon: string;
    badge: string;
    tag: string;
    silent: false;
    navigate?: string;
    app_badge?: string;
    data: {
      url: string;
      type: string;
      unreadCount?: number;
    };
  };
}

const MAX_TITLE_LENGTH = 80;
const MAX_BODY_LENGTH = 140;
const DEFAULT_TARGET_URL = '/dashboard/thong-bao';
const LEGACY_CHAT_REGEX = /^\/dashboard\/chat(?:\/|\?|$)/i;
const SENSITIVE_TYPE_PATTERNS = [
  'PAYSLIP',
  'PAYROLL',
  'SALARY',
  'ADVANCE',
  'REWARD_PENALTY',
  'COMPENSATION',
  'PASSWORD',
  'SECURITY',
];
const CURRENCY_AMOUNT_REGEX = /\d{1,3}(?:[.,]\d{3})+\s*(?:đ|₫|vnd|vnđ)\b/gi;

function collapseWhitespace(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

export function isSensitivePushNotification(
  type: string | null | undefined,
  eventKey?: string | null,
): boolean {
  const combined = `${type ?? ''} ${eventKey ?? ''}`.toUpperCase();
  return SENSITIVE_TYPE_PATTERNS.some((pattern) => combined.includes(pattern));
}

function sanitizeInternalPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/dashboard/')) return null;
  if (trimmed.startsWith('//')) return null;
  if (LEGACY_CHAT_REGEX.test(trimmed)) return null;
  return trimmed;
}

export function resolvePushTargetUrl(type: string, data?: Record<string, unknown> | null): string {
  const safeDirect =
    sanitizeInternalPath(data?.actionUrl) ??
    sanitizeInternalPath(data?.link) ??
    sanitizeInternalPath(data?.href) ??
    sanitizeInternalPath(data?.url);
  if (safeDirect) return safeDirect;

  const normalizedType = type.trim().toUpperCase();
  if (normalizedType.startsWith('REWARD_PENALTY_')) {
    const slipId =
      typeof data?.slipId === 'string'
        ? data.slipId.trim()
        : typeof data?.rewardPenaltySlipId === 'string'
          ? data.rewardPenaltySlipId.trim()
          : '';
    return slipId
      ? `/dashboard/thuong-phat/${encodeURIComponent(slipId)}`
      : '/dashboard/thuong-phat';
  }
  if (normalizedType.startsWith('PAYSLIP_') || normalizedType.startsWith('PAYROLL_')) {
    return '/dashboard/bang-luong';
  }
  if (normalizedType.startsWith('ATTENDANCE_CORRECTION_')) {
    const correctionId = typeof data?.correctionId === 'string' ? data.correctionId.trim() : '';
    return correctionId
      ? `/dashboard/phe-duyet?correctionId=${encodeURIComponent(correctionId)}`
      : '/dashboard/phe-duyet';
  }
  if (normalizedType.startsWith('ATTENDANCE_APPROVAL_')) {
    const attendanceId = typeof data?.attendanceId === 'string' ? data.attendanceId.trim() : '';
    return attendanceId
      ? `/dashboard/phe-duyet?attendanceId=${encodeURIComponent(attendanceId)}`
      : '/dashboard/phe-duyet';
  }
  if (normalizedType.startsWith('LEAVE_')) {
    const requestId = typeof data?.requestId === 'string' ? data.requestId.trim() : '';
    return requestId
      ? `/dashboard/phe-duyet?leaveId=${encodeURIComponent(requestId)}`
      : '/dashboard/phe-duyet';
  }

  return DEFAULT_TARGET_URL;
}

function resolveSensitiveTitle(type: string, eventKey?: string | null): string {
  const combined = `${type} ${eventKey ?? ''}`.toUpperCase();
  if (combined.includes('PAYSLIP') || combined.includes('PAYROLL') || combined.includes('SALARY')) {
    return 'Thông báo bảng lương mới';
  }
  if (combined.includes('ADVANCE')) {
    return 'Thông báo ứng lương mới';
  }
  if (combined.includes('REWARD_PENALTY')) {
    return 'Thông báo thưởng phạt mới';
  }
  if (combined.includes('PASSWORD') || combined.includes('SECURITY')) {
    return 'Thông báo bảo mật tài khoản';
  }
  return 'Bạn có thông báo mới';
}

function resolveHttpsOrigin(webUrl?: string | null): string | null {
  const raw = webUrl?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Build a Web Push payload that:
 * 1) Never leaks sensitive details (salary/amounts/security) on the lock screen.
 * 2) Uses RFC 8030 Declarative Web Push envelope on HTTPS origins (iOS 18.4+)
 *    while staying 100% compatible with Service Worker push handlers (iOS 16.4+, Android, Desktop).
 */
export function buildWebPushPayload(
  input: WebPushNotificationInput,
  options: WebPushPayloadOptions = {},
): WebPushPayload {
  const type = collapseWhitespace(input.type) || 'SYSTEM';
  const sensitive = isSensitivePushNotification(type, input.eventKey);
  const url = resolvePushTargetUrl(type, input.data);

  const rawTitle = collapseWhitespace(input.title);
  const rawBody = collapseWhitespace(input.body);

  const safeTitle = sensitive
    ? resolveSensitiveTitle(type, input.eventKey)
    : truncateText(
        rawTitle.replace(CURRENCY_AMOUNT_REGEX, '').trim() || 'Thông báo mới',
        MAX_TITLE_LENGTH,
      );

  const safeBody = sensitive
    ? 'Chạm để mở ứng dụng và xem chi tiết.'
    : truncateText(
        rawBody.replace(CURRENCY_AMOUNT_REGEX, '[chi tiết trong ứng dụng]').trim() ||
          'Chạm để xem chi tiết.',
        MAX_BODY_LENGTH,
      );

  const httpsOrigin = resolveHttpsOrigin(options.webUrl);
  const unreadCount =
    typeof options.unreadCount === 'number' &&
    Number.isFinite(options.unreadCount) &&
    options.unreadCount > 0
      ? Math.floor(options.unreadCount)
      : undefined;

  const tag = `nexus-${type
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .slice(0, 48)}`;

  return {
    ...(httpsOrigin ? { web_push: 8030 as const } : {}),
    notification: {
      title: safeTitle,
      body: safeBody,
      lang: 'vi',
      dir: 'ltr',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag,
      silent: false,
      ...(httpsOrigin ? { navigate: new URL(url, httpsOrigin).toString() } : {}),
      ...(unreadCount !== undefined ? { app_badge: String(unreadCount) } : {}),
      data: {
        url,
        type,
        ...(unreadCount !== undefined ? { unreadCount } : {}),
      },
    },
  };
}
