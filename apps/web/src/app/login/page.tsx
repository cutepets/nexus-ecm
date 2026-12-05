'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLogin } from '@/features/auth/api';
import { useCompanyBranding } from '@/features/settings/api';

function parseRetryAfterSeconds(error: unknown): number | null {
  const err = error as {
    response?: {
      data?: { retryAfterSeconds?: unknown };
      headers?: Record<string, unknown> & { get?: (name: string) => string | null };
    };
  } | null;
  const fromBody = Number(err?.response?.data?.retryAfterSeconds);
  if (Number.isFinite(fromBody) && fromBody > 0) {
    return Math.ceil(fromBody);
  }
  const headers = err?.response?.headers;
  if (!headers) return null;
  const raw =
    typeof headers.get === 'function'
      ? headers.get('retry-after')
      : (headers['retry-after'] ?? headers['Retry-After']);
  if (raw === undefined || raw === null || raw === '') return null;
  const rawText = String(raw).trim();
  if (/^\d+(\.\d+)?$/.test(rawText)) {
    const secs = Math.ceil(Number(rawText));
    return secs > 0 ? secs : null;
  }
  const targetMs = Date.parse(rawText);
  if (!Number.isFinite(targetMs)) return null;
  const diffSecs = Math.ceil((targetMs - Date.now()) / 1000);
  return diffSecs > 0 ? diffSecs : null;
}

function formatRetryWaitDuration(seconds: number): string {
  const safe = Math.max(1, Math.ceil(seconds));
  if (safe < 60) return `${safe} giây`;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return secs > 0 ? `${mins} phút ${secs} giây` : `${mins} phút`;
}

function getLoginErrorMessage(error: unknown, countdownSeconds?: number | null): string {
  const err = error as {
    response?: {
      status?: number;
      data?: { message?: string | string[]; retryAfterSeconds?: unknown };
      headers?: Record<string, unknown> & { get?: (name: string) => string | null };
    };
  } | null;
  if (!err?.response) {
    return 'Không thể kết nối tới máy chủ API. Vui lòng kiểm tra mạng hoặc cấu hình máy chủ.';
  }
  const raw = err.response.data?.message;
  const code = Array.isArray(raw) ? raw[0] : raw;
  if (code === 'ACCOUNT_DISABLED' || code?.includes('Tài khoản đã bị vô hiệu hóa')) {
    return 'Tài khoản đã bị vô hiệu hóa. Vui lòng liên hệ quản trị viên.';
  }
  if (code === 'ACCOUNT_TEMPORARILY_LOCKED') {
    if (countdownSeconds === 0) {
      return 'Đã hết thời gian tạm khóa tài khoản. Bạn có thể thử đăng nhập lại ngay bây giờ.';
    }
    const waitSeconds = countdownSeconds ?? parseRetryAfterSeconds(error);
    if (waitSeconds && waitSeconds > 0) {
      return `Tài khoản tạm thời bị khóa do nhập sai mật khẩu nhiều lần. Vui lòng thử lại sau ${formatRetryWaitDuration(waitSeconds)}.`;
    }
    return 'Tài khoản tạm thời bị khóa do nhập sai mật khẩu nhiều lần. Vui lòng thử lại sau.';
  }
  if (code === 'IP_BLOCKED' || code?.includes('Địa chỉ IP này đang bị chặn')) {
    return 'Địa chỉ IP này đang bị chặn. Vui lòng liên hệ quản trị viên.';
  }
  if (code === 'IP_NOT_ALLOWED' || code?.includes('không nằm trong danh sách')) {
    return 'Địa chỉ IP này chưa được phép truy cập. Vui lòng liên hệ quản trị viên.';
  }
  if (code === 'VIETNAM_ONLY' || code?.includes('chỉ cho phép truy cập từ Việt Nam')) {
    return 'Ứng dụng chỉ cho phép đăng nhập từ Việt Nam.';
  }
  if (err.response.status === 429) {
    if (countdownSeconds === 0) {
      return 'Đã hết thời gian chờ. Bạn có thể thử đăng nhập lại ngay bây giờ.';
    }
    const waitSeconds = countdownSeconds ?? parseRetryAfterSeconds(error);
    if (waitSeconds && waitSeconds > 0) {
      return `Bạn thao tác quá nhanh. Vui lòng đợi ${formatRetryWaitDuration(waitSeconds)} rồi thử lại.`;
    }
    return 'Bạn thao tác quá nhanh. Vui lòng đợi một lát rồi thử lại.';
  }
  if (
    err.response.status === 401 ||
    code === 'Invalid credentials' ||
    code?.includes('Thông tin đăng nhập không chính xác')
  ) {
    return 'Thông tin đăng nhập hoặc mật khẩu không đúng.';
  }
  if (err.response.status && err.response.status >= 500) {
    return 'Máy chủ đang gặp sự cố. Vui lòng thử lại sau.';
  }
  return 'Không thể đăng nhập lúc này. Vui lòng thử lại.';
}

export default function LoginPage() {
  const router = useRouter();
  const login = useLogin();
  const { data: branding } = useCompanyBranding();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [isEmbeddedBrowser, setIsEmbeddedBrowser] = useState(false);
  const [retryCountdownSeconds, setRetryCountdownSeconds] = useState<number | null>(null);
  const loginErrorMessage = login.isError
    ? getLoginErrorMessage(login.error, retryCountdownSeconds)
    : null;

  useEffect(() => {
    setIsEmbeddedBrowser(/Zalo|FBAN|FBAV|Instagram|Messenger|Line\/|TikTok|;\s?wv\)/i.test(navigator.userAgent));
  }, []);

  useEffect(() => {
    if (!login.isError) {
      setRetryCountdownSeconds(null);
      return;
    }
    const initial = parseRetryAfterSeconds(login.error);
    setRetryCountdownSeconds(initial);
    if (!initial || initial <= 0) return;

    const timer = window.setInterval(() => {
      setRetryCountdownSeconds((prev) => {
        if (prev === null || prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [login.isError, login.error]);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    login.mutate(
      { identifier: identifier.trim(), password, rememberMe },
      { onSuccess: () => router.replace('/dashboard/cham-cong') },
    );
  };

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-md p-8">
        <div className="mb-6 text-center">
          {branding?.logoUrl ? (
            // The company logo is served from storage and may use a tenant-specific URL.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={branding.logoUrl} alt={branding.companyName} className="mx-auto mb-4 size-20 rounded-2xl object-contain" />
          ) : (
            <div className="mx-auto mb-4 flex size-20 items-center justify-center rounded-2xl bg-ink text-2xl font-bold text-white">
              {(branding?.companyName || 'Nexus ECM').trim().charAt(0).toUpperCase()}
            </div>
          )}
          <h1 className="text-2xl font-bold tracking-tight">{branding?.companyName || 'Nexus ECM'}</h1>
          <p className="mt-1 text-sm text-ink-muted">Phần mềm quản lý nhân sự &amp; chấm công</p>
          <p className="mt-1 text-sm text-ink-muted">Đăng nhập vào tài khoản của bạn</p>
        </div>

        {isEmbeddedBrowser ? (
          <div role="alert" className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <p className="font-semibold">Trình duyệt bạn đang dùng không đạt chuẩn.</p>
            <p className="mt-1">Vui lòng sao chép liên kết này và mở bằng Chrome, Cốc Cốc hoặc Safari để đăng nhập.</p>
            <p className="mt-1">Khi chấm công, hãy cấp đủ quyền sử dụng camera và vị trí.</p>
          </div>
        ) : null}

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium text-ink-muted">
              Tên đăng nhập, số điện thoại hoặc email
            </label>
            <input
              type="text"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              className="w-full rounded-xl border border-border bg-white px-3 py-2.5 text-sm outline-none transition focus:border-accent-purple focus:ring-2 focus:ring-accent-purple/20"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-ink-muted">Mật khẩu</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-border bg-white px-3 py-2.5 text-sm outline-none transition focus:border-accent-purple focus:ring-2 focus:ring-accent-purple/20"
              required
              autoComplete="current-password"
            />
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-muted">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(event) => setRememberMe(event.target.checked)}
              className="size-4 rounded border-border text-accent-purple focus:ring-accent-purple/30"
            />
            Nhớ đăng nhập trên thiết bị này
          </label>

          {loginErrorMessage ? (
            <p className="rounded-lg bg-accent-pink/15 px-3 py-2 text-sm text-pink-700">
              {loginErrorMessage}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={login.isPending}
            className="w-full rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {login.isPending ? 'Đang đăng nhập…' : 'Đăng nhập'}
          </button>
        </form>
      </div>
    </main>
  );
}
