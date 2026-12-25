import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

import { api } from './api-client';
import { flushErrorReports, installGlobalErrorCapture, setErrorReportSender } from './error-report';

const sent: Record<string, unknown>[] = [];
let online = true;

const fail = (url: string, message: string, code: string) =>
  api
    .get(url, {
      adapter: (config: InternalAxiosRequestConfig) =>
        Promise.reject(new AxiosError(message, code, config)),
    })
    .catch(() => undefined);

describe('ghi lỗi mạng', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sent.length = 0;
    online = true;
    setErrorReportSender(async (body) => {
      if (!online) throw new Error('offline');
      sent.push(body as Record<string, unknown>);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('bỏ qua request bị trình duyệt hủy, vẫn ghi quá thời gian chờ', async () => {
    await fail('/aborted', 'Request aborted', 'ECONNABORTED');
    await fail('/slow', 'timeout of 15000ms exceeded', 'ECONNABORTED');
    await flushErrorReports();
    expect(sent.map((body) => body.path)).toEqual(['/slow']);
  });

  it('báo cáo gửi trễ kèm tuổi của lỗi', async () => {
    online = false;
    await fail('/late', 'Network Error', 'ERR_NETWORK');
    await vi.advanceTimersByTimeAsync(6_000_000);
    online = true;
    await flushErrorReports();
    expect(sent[0]).toMatchObject({ path: '/late', ageMs: 6_000_000 });
    expect(sent[0]).not.toHaveProperty('level');
  });

  it.each([
    ['trang ẩn', 'hidden', true],
    ['mất mạng', 'visible', false],
  ])('%s thì chỉ là cảnh báo', async (_name, visibilityState, onLine) => {
    vi.stubGlobal('document', { visibilityState, querySelectorAll: () => [] });
    vi.stubGlobal('navigator', { onLine });
    await fail(`/${visibilityState}-${onLine}`, 'Network Error', 'ERR_NETWORK');
    await flushErrorReports();
    expect(sent[0]).toMatchObject({ level: 'warn' });
  });

  it('sau pagehide là cảnh báo', async () => {
    const target = Object.assign(new EventTarget(), { location: { pathname: '/test' } });
    vi.stubGlobal('window', target);
    const uninstall = installGlobalErrorCapture();
    target.dispatchEvent(new Event('pagehide'));
    await fail('/left', 'Network Error', 'ERR_NETWORK');
    target.dispatchEvent(new Event('pageshow'));
    await fail('/back', 'Network Error', 'ERR_NETWORK');
    uninstall();
    vi.unstubAllGlobals();
    await flushErrorReports();
    expect(sent.map((body) => body.level)).toEqual(['warn', undefined]);
  });
});
