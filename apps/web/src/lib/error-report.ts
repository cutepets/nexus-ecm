/** Gom ngữ cảnh và gửi lỗi web về mục Log lỗi. Không import api-client để tránh vòng lặp. */

export interface WebErrorReport {
  kind: 'crash' | 'script' | 'rejection' | 'network' | 'gateway';
  message: string;
  errorName?: string;
  stack?: string;
  requestId?: string;
  method?: string;
  path?: string;
  httpStatus?: number;
  level?: 'warn';
}

type Sender = (body: Record<string, unknown>) => Promise<unknown>;

export const WEB_RELEASE = `${process.env.NEXT_PUBLIC_APP_VERSION ?? '?'}+${process.env.NEXT_PUBLIC_GIT_SHA || 'dev'}`;

const MAX_STEPS = 10;
const MAX_PER_MINUTE = 10;
const steps: string[] = [];
const recent = new Map<string, number>();
const pending: { body: Record<string, unknown>; at: number }[] = [];
/** Giới hạn tuổi báo cáo server nhận, bằng thời gian lưu log (30 ngày). */
const MAX_AGE_MS = 30 * 86_400_000;
let action = '';
let pageLeft = false;
let sender: Sender | undefined;

export function setErrorReportSender(next: Sender) {
  sender = next;
}

/** Đường dẫn thành mẫu: bỏ query, thay đoạn giống ID bằng `:id`. */
export function routePattern(path: string): string {
  return path
    .split(/[?#]/, 1)[0]!
    .split('/')
    .map((part) => (/^(c[a-z0-9]{20,}|[0-9a-f-]{32,36}|\d+)$/i.test(part) ? ':id' : part))
    .join('/');
}

export function addStep(step: string) {
  if (steps.at(-1) === step) return;
  steps.push(step.slice(0, 200));
  if (steps.length > MAX_STEPS) steps.shift();
}

const currentScreen = () =>
  typeof window === 'undefined' ? '' : routePattern(window.location.pathname);

/** Bỏ bước cũ nhất cho vừa giới hạn; cắt giữa chuỗi mã hóa sẽ làm server không giải mã được. */
function encodedSteps(): string {
  for (let from = 0; from < steps.length; from++) {
    const value = encodeURIComponent(steps.slice(from).join('\n'));
    if (value.length <= 1000) return value;
  }
  return '';
}

/** Trang đang ẩn, đã rời hoặc máy mất mạng: lỗi mạng lúc này thường do phía người dùng. */
export function isPageAway(): boolean {
  return (
    pageLeft ||
    (typeof document !== 'undefined' && document.visibilityState === 'hidden') ||
    (typeof navigator !== 'undefined' && navigator.onLine === false)
  );
}

/** Header gửi kèm mọi request để lỗi phía API biết màn và thao tác. */
export function clientContextHeaders(): Record<string, string> {
  const screen = currentScreen();
  if (screen) addStep(screen);
  return {
    'X-Client-Release': WEB_RELEASE,
    ...(screen && { 'X-Client-Screen': encodeURIComponent(screen) }),
    ...(action && { 'X-Client-Action': encodeURIComponent(action) }),
    'X-Client-Steps': encodedSteps(),
  };
}

export function reportWebError(report: WebErrorReport) {
  const now = Date.now();
  const key = `${report.kind}|${report.message}|${report.path ?? ''}`;
  for (const [entry, at] of recent) if (now - at > 60_000) recent.delete(entry);
  if (recent.has(key) || recent.size >= MAX_PER_MINUTE) return;
  recent.set(key, now);
  const body = {
    ...report,
    message: report.message.slice(0, 2000) || 'Lỗi không rõ',
    errorName: report.errorName?.slice(0, 100),
    stack: report.stack?.slice(0, 8000),
    screen: currentScreen() || undefined,
    action: action || undefined,
    webRelease: WEB_RELEASE,
    steps: [...steps],
  };
  pending.push({ body, at: now });
  if (pending.length > 5) pending.shift();
  void flushErrorReports();
}

/** Lỗi gửi chưa được (mất mạng) được gửi lại khi có request thành công. */
export async function flushErrorReports() {
  if (!sender) return;
  for (const entry of pending.splice(0)) {
    try {
      // Gửi tuổi của lỗi thay vì giờ máy: server tự trừ, không lệ thuộc đồng hồ máy người dùng.
      const ageMs = Math.min(Math.max(Date.now() - entry.at, 0), MAX_AGE_MS);
      await sender({ ...entry.body, ageMs });
    } catch {
      pending.push(entry);
      return;
    }
  }
}

export function reportThrown(kind: WebErrorReport['kind'], reason: unknown) {
  const error = reason instanceof Error ? reason : undefined;
  reportWebError({
    kind,
    message: error?.message ?? String(reason),
    errorName: error?.name,
    stack: error?.stack,
  });
}

export function installGlobalErrorCapture(): () => void {
  const onError = (event: ErrorEvent) => {
    if (event.message?.startsWith('ResizeObserver loop')) return;
    reportThrown('script', event.error ?? event.message);
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    // Lỗi gọi API đã được ghi ở api-client hoặc phía server.
    if ((event.reason as { isAxiosError?: boolean } | undefined)?.isAxiosError) return;
    reportThrown('rejection', event.reason);
  };
  const onClick = (event: MouseEvent) => {
    const button = (event.target as Element | null)?.closest?.('button, [role="button"]');
    if (!button) return;
    const label = (button.getAttribute('aria-label') ?? button.textContent ?? '').trim();
    action = label.length <= 30 && !/\d/.test(label) ? label : '';
  };
  const onPageHide = () => {
    pageLeft = true;
  };
  const onPageShow = () => {
    pageLeft = false;
  };
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  window.addEventListener('click', onClick, true);
  return () => {
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    window.removeEventListener('click', onClick, true);
  };
}
