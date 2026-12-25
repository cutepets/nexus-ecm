'use client';

import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { toast } from 'sonner';
import {
  addStep,
  clientContextHeaders,
  flushErrorReports,
  isPageAway,
  reportWebError,
  routePattern,
  setErrorReportSender,
} from '@/lib/error-report';
import { useAuthStore } from '@/stores/auth-store';
import { getRolePreviewHeaders, ROLE_PREVIEW_HEADERS } from '@/stores/role-preview';

declare module 'axios' {
  export interface AxiosRequestConfig {
    /** Skip attaching X-View-As-* preview headers so the request runs with real Admin credentials. */
    skipRolePreview?: boolean;
  }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const INTERNAL_CONTAINER_HOSTS = new Set(['api', 'minio']);

/** Resolve API base URL for browser requests without hardcoding a LAN IP. */
export function resolveClientApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4100/api/v1';
  if (configured.startsWith('/')) return configured;
  if (typeof window === 'undefined') return configured;
  try {
    const parsed = new URL(configured);
    const browserHost = window.location.hostname;
    if (LOOPBACK_HOSTS.has(parsed.hostname) && browserHost && !LOOPBACK_HOSTS.has(browserHost)) {
      parsed.protocol = window.location.protocol;
      parsed.hostname = browserHost;
      return parsed.toString().replace(/\/$/, '');
    }
    return configured;
  } catch {
    return configured;
  }
}

/**
 * Rewrite signed storage/API URLs whose host is loopback or Docker-internal
 * so browsers on LAN or Tailscale reach the active API host directly.
 */
export function resolveClientUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) return rawUrl;
  if (typeof window === 'undefined') return rawUrl;

  const apiOrigin = (() => {
    try {
      return new URL(resolveClientApiBaseUrl(), window.location.origin).origin;
    } catch {
      return window.location.origin;
    }
  })();

  if (rawUrl.startsWith('/')) {
    return rawUrl.startsWith('/api/v1/') ? `${apiOrigin}${rawUrl}` : rawUrl;
  }

  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const browserHost = window.location.hostname;
    if (
      (LOOPBACK_HOSTS.has(host) || INTERNAL_CONTAINER_HOSTS.has(host)) &&
      browserHost &&
      !LOOPBACK_HOSTS.has(browserHost.toLowerCase())
    ) {
      parsed.protocol = window.location.protocol;
      parsed.hostname = browserHost;
      if (host === 'api' && parsed.port === '4000') {
        const apiPort = new URL(apiOrigin).port;
        if (apiPort) parsed.port = apiPort;
      }
      return parsed.toString();
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

export const api = axios.create({ baseURL: resolveClientApiBaseUrl(), withCredentials: false });

const vietnameseApiMessages: Record<string, string> = {
  'This face is already enrolled to another employee':
    'Khuôn mặt này đã được đăng ký cho một nhân viên khác',
  'Employee already has an enrolled face; a manager must delete it before re-enrollment':
    'Nhân viên này đã có dữ liệu khuôn mặt; quản lý cần xóa khuôn mặt cũ trước khi đăng ký lại',
  'Employee not found': 'Không tìm thấy nhân viên',
  'Employee has no enrolled face': 'Nhân viên chưa đăng ký khuôn mặt',
  'Face not recognized': 'Không nhận diện được khuôn mặt',
  'Already checked in today': 'Hôm nay đã chấm vào',
  'No check-in found for today': 'Chưa có lượt chấm vào hôm nay',
  'Already checked out today': 'Hôm nay đã chấm ra',
  'Schedule not found': 'Không tìm thấy ca làm',
  'Invalid credentials': 'Thông tin đăng nhập không chính xác',
  ACCOUNT_DISABLED: 'Tài khoản đã bị vô hiệu hóa. Vui lòng liên hệ quản trị viên để kích hoạt lại.',
  ACCOUNT_TEMPORARILY_LOCKED:
    'Tài khoản tạm thời bị khóa do nhập sai mật khẩu nhiều lần. Vui lòng thử lại sau.',
  IP_BLOCKED: 'Địa chỉ IP này đang bị chặn. Vui lòng liên hệ quản trị viên.',
  IP_NOT_ALLOWED: 'Địa chỉ IP này chưa được phép truy cập. Vui lòng liên hệ quản trị viên.',
  VIETNAM_ONLY: 'Ứng dụng chỉ cho phép truy cập từ Việt Nam.',
  'You cannot block your current IP address':
    'Không thể tự chặn IP đang dùng để quản trị. Hãy nhập IP khác.',
  'Invalid IP address': 'Địa chỉ IP không hợp lệ. Hãy nhập IPv4 hoặc IPv6.',
  'Invalid refresh token': 'Phiên đăng nhập không hợp lệ',
  'Refresh token expired': 'Phiên đăng nhập đã hết hạn',
  'Refresh token reuse detected': 'Phiên đăng nhập không còn hợp lệ',
  'Not authenticated': 'Bạn chưa đăng nhập',
  'Not a member of this conversation': 'Bạn không thuộc cuộc trò chuyện này',
  'Role already exists': 'Vai trò đã tồn tại',
  'Role not found': 'Không tìm thấy vai trò',
  'User not found': 'Không tìm thấy người dùng',
  'Department not found': 'Không tìm thấy phòng ban',
  'Department code already exists': 'Mã phòng ban đã tồn tại',
  'Position not found': 'Không tìm thấy chức vụ',
  'Project not found': 'Không tìm thấy dự án',
  'Project code already exists': 'Mã dự án đã tồn tại',
  'Task not found': 'Không tìm thấy công việc',
  'Attachment not found': 'Không tìm thấy tệp đính kèm',
  'Document not found': 'Không tìm thấy tài liệu',
  'Leave request not found': 'Không tìm thấy đơn nghỉ phép',
  'Leave type not found': 'Không tìm thấy loại nghỉ phép',
  'Insufficient leave balance': 'Số ngày phép còn lại không đủ',
  'Request already finalized': 'Đơn này đã được xử lý',
  'No pending approval step': 'Không có bước duyệt đang chờ',
  'Only pending requests can be withdrawn': 'Chỉ có thể rút đơn đang chờ duyệt',
  'Akun Anda tidak tertaut ke data karyawan': 'Tài khoản chưa được liên kết với hồ sơ nhân viên',
  'Tidak diizinkan': 'Bạn không có quyền thực hiện thao tác này',
  'Không được phép': 'Bạn không có quyền thực hiện thao tác này',
  'Email wajib diisi untuk membuat akun login': 'Cần có email để tạo tài khoản đăng nhập',
  'Email sudah digunakan oleh akun lain': 'Email đã được sử dụng bởi tài khoản khác',
  'Pengajuan ditarik': 'Đã rút đơn',
};

function localizeApiMessage(message: string) {
  if (vietnameseApiMessages[message]) return vietnameseApiMessages[message];
  // Validation libraries and legacy modules can still return English text.
  // Never surface that implementation text to a Vietnamese end user.
  if (
    /\b(must|should|required|invalid|not found|already|cannot|only|need|insufficient)\b/i.test(
      message,
    )
  )
    return 'Dữ liệu không hợp lệ hoặc không thể xử lý yêu cầu.';
  return message;
}

function localizeApiError(error: AxiosError) {
  const body = error.response?.data as
    | { message?: string | string[]; errorCode?: string }
    | undefined;
  if (!body?.message) return;
  if (!body.errorCode) {
    body.errorCode = Array.isArray(body.message) ? body.message[0] : body.message;
  }
  body.message = Array.isArray(body.message)
    ? body.message.map(localizeApiMessage)
    : localizeApiMessage(body.message);
}

/** Many mutations ignore errors, so a write blocked by role preview is always announced here. */
export function notifyRolePreviewWriteBlocked(error: AxiosError) {
  const body = error.response?.data as { message?: string; errorCode?: string } | undefined;
  const message = body?.message;
  if (body?.errorCode !== 'ROLE_PREVIEW_WRITE_FORBIDDEN' || !message) return;
  // Wait for the caller's own toast to render so the same message is not shown twice.
  // Sonner's getToasts() keeps expired toasts, so check what is really on screen.
  setTimeout(() => {
    const visible = [...document.querySelectorAll('[data-sonner-toast]')];
    if (visible.some((item) => item.textContent?.includes(message))) return;
    toast.error(message, { id: 'role-preview-write-blocked' });
  }, 100);
}

// Attach the access token and optional admin role-preview headers to every request.
export function applyRequestAuthHeaders(
  config: InternalAxiosRequestConfig,
): InternalAxiosRequestConfig {
  config.baseURL = resolveClientApiBaseUrl();
  const state = useAuthStore.getState();
  if (state.accessToken) config.headers.Authorization = `Bearer ${state.accessToken}`;

  const url = config.url ?? '';
  const isAuthRoute = /(^|\/)auth(\/|$|\?)/.test(url);
  if (config.skipRolePreview || isAuthRoute) {
    delete config.headers[ROLE_PREVIEW_HEADERS.ROLE];
    delete config.headers[ROLE_PREVIEW_HEADERS.BRANCH_ID];
    delete config.headers[ROLE_PREVIEW_HEADERS.USER_ID];
    return config;
  }

  const previewHeaders = getRolePreviewHeaders(state);
  if (previewHeaders[ROLE_PREVIEW_HEADERS.ROLE]) {
    config.headers[ROLE_PREVIEW_HEADERS.ROLE] = previewHeaders[ROLE_PREVIEW_HEADERS.ROLE];
  } else {
    delete config.headers[ROLE_PREVIEW_HEADERS.ROLE];
  }
  if (previewHeaders[ROLE_PREVIEW_HEADERS.BRANCH_ID]) {
    config.headers[ROLE_PREVIEW_HEADERS.BRANCH_ID] = previewHeaders[ROLE_PREVIEW_HEADERS.BRANCH_ID];
  } else {
    delete config.headers[ROLE_PREVIEW_HEADERS.BRANCH_ID];
  }
  if (previewHeaders[ROLE_PREVIEW_HEADERS.USER_ID]) {
    config.headers[ROLE_PREVIEW_HEADERS.USER_ID] = previewHeaders[ROLE_PREVIEW_HEADERS.USER_ID];
  } else {
    delete config.headers[ROLE_PREVIEW_HEADERS.USER_ID];
  }
  return config;
}

api.interceptors.request.use(applyRequestAuthHeaders);

// --- Log lỗi: mã yêu cầu, ngữ cảnh màn/thao tác, lỗi mạng ---
const ERROR_LOG_PATH = '/error-logs';
setErrorReportSender(async (body) => {
  if (!useAuthStore.getState().accessToken) return;
  await api.post(`${ERROR_LOG_PATH}/web`, body, { skipRolePreview: true });
});

api.interceptors.request.use((config) => {
  if (config.url?.startsWith(ERROR_LOG_PATH)) return config;
  config.headers['X-Request-Id'] = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-web`;
  Object.assign(config.headers, clientContextHeaders());
  addStep(`${(config.method ?? 'get').toUpperCase()} ${routePattern(config.url ?? '')}`);
  return config;
});

/** API trả 5xx đã được server ghi; web chỉ ghi lỗi mạng và lỗi cổng (không tới được API). */
function captureRequestFailure(error: AxiosError) {
  const config = error.config;
  if (!config || error.code === 'ERR_CANCELED' || config.url?.startsWith(ERROR_LOG_PATH)) return;
  // Trình duyệt tự hủy (rời trang, tải lại). Quá thời gian chờ cũng là ECONNABORTED nên so cả nội dung.
  if (error.code === 'ECONNABORTED' && error.message === 'Request aborted') return;
  const status = error.response?.status;
  if (status && ![502, 503, 504].includes(status)) return;
  const requestId = config.headers['X-Request-Id'];
  reportWebError({
    kind: status ? 'gateway' : 'network',
    message: error.message,
    errorName: error.code,
    requestId: typeof requestId === 'string' ? requestId : undefined,
    method: (config.method ?? 'get').toUpperCase(),
    path: routePattern(config.url ?? ''),
    httpStatus: status,
    ...(error.code === 'ERR_NETWORK' && isPageAway() && { level: 'warn' as const }),
  });
}

api.interceptors.response.use(
  (res) => {
    if (!res.config.url?.startsWith(ERROR_LOG_PATH)) void flushErrorReports();
    return res;
  },
  (error: AxiosError) => {
    captureRequestFailure(error);
    return Promise.reject(error);
  },
);

// --- Refresh-token rotation on 401 ---
let isRefreshing = false;
let queue: { resolve: (token: string) => void; reject: (err: unknown) => void }[] = [];
const refreshLockKey = 'nexus-auth-refresh-lock';

async function withRefreshLock<T>(work: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request('nexus-auth-refresh', work);
  }

  // Coordinate tabs on browsers without the Web Locks API. The persisted
  // tokens are re-read after acquiring the lease, so waiting tabs reuse the
  // token pair written by the tab that performed the rotation.
  if (typeof window === 'undefined') return work();
  const storage = window.localStorage;
  const owner = `${Date.now()}-${Math.random()}`;
  let heartbeat: ReturnType<typeof setInterval> | undefined;

  while (true) {
    const now = Date.now();
    let expiresAt = 0;
    try {
      expiresAt = Number(
        (JSON.parse(storage.getItem(refreshLockKey) ?? '{}') as { expiresAt?: number }).expiresAt ??
          0,
      );
    } catch {
      expiresAt = 0;
    }
    if (expiresAt <= now) {
      storage.setItem(refreshLockKey, JSON.stringify({ owner, expiresAt: now + 15_000 }));
      const lock = JSON.parse(storage.getItem(refreshLockKey) ?? '{}') as { owner?: string };
      if (lock.owner === owner) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }

  heartbeat = setInterval(() => {
    try {
      const lock = JSON.parse(storage.getItem(refreshLockKey) ?? '{}') as { owner?: string };
      if (lock.owner === owner) {
        storage.setItem(refreshLockKey, JSON.stringify({ owner, expiresAt: Date.now() + 15_000 }));
      }
    } catch {
      // The lease expires naturally if storage becomes unavailable.
    }
  }, 5_000);

  try {
    return await work();
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    try {
      const lock = JSON.parse(storage.getItem(refreshLockKey) ?? '{}') as { owner?: string };
      if (lock.owner === owner) storage.removeItem(refreshLockKey);
    } catch {
      // A failed release is bounded by the lease expiration.
    }
  }
}

function flushQueue(error: unknown, token: string | null) {
  queue.forEach((p) => (token ? p.resolve(token) : p.reject(error)));
  queue = [];
}

async function rotateRefreshToken(staleRefreshToken: string) {
  const rotate = async () => {
    const current = useAuthStore.getState();
    // Another tab may have completed rotation while this tab waited for the lock.
    if (current.refreshToken && current.refreshToken !== staleRefreshToken && current.accessToken) {
      return { accessToken: current.accessToken, refreshToken: current.refreshToken };
    }

    const { data } = await axios.post<{ accessToken: string; refreshToken: string }>(
      `${resolveClientApiBaseUrl()}/auth/refresh`,
      { refreshToken: staleRefreshToken },
    );
    current.setTokens(data);
    return data;
  };

  return withRefreshLock(rotate);
}

api.interceptors.response.use(
  (res) => res,
  async (error: AxiosError) => {
    localizeApiError(error);
    notifyRolePreviewWriteBlocked(error);
    const original = error.config as InternalAxiosRequestConfig & { _retry?: boolean };
    const { refreshToken, clear } = useAuthStore.getState();

    const isAuthRoute = original?.url?.includes('/auth/');
    if (error.response?.status !== 401 || original._retry || isAuthRoute || !refreshToken) {
      return Promise.reject(error);
    }

    if (isRefreshing) {
      // Wait for the in-flight refresh, then retry.
      return new Promise((resolve, reject) => {
        queue.push({
          resolve: (token) => {
            original.headers.Authorization = `Bearer ${token}`;
            resolve(api(original));
          },
          reject,
        });
      });
    }

    original._retry = true;
    isRefreshing = true;
    try {
      const tokens = await rotateRefreshToken(refreshToken);
      flushQueue(null, tokens.accessToken);
      original.headers.Authorization = `Bearer ${tokens.accessToken}`;
      return api(original);
    } catch (err) {
      const latest = useAuthStore.getState();
      if (latest.refreshToken !== refreshToken && latest.accessToken) {
        flushQueue(null, latest.accessToken);
        original.headers.Authorization = `Bearer ${latest.accessToken}`;
        return api(original);
      }
      flushQueue(err, null);
      clear();
      if (typeof window !== 'undefined') window.location.href = '/login';
      return Promise.reject(err);
    } finally {
      isRefreshing = false;
    }
  },
);
