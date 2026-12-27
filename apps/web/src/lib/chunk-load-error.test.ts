import { afterEach, describe, expect, it, vi } from 'vitest';
import { claimAutoReload, isChunkLoadError } from './chunk-load-error';

describe('isChunkLoadError', () => {
  it('nhận ra lỗi thiếu file JS/CSS của bản cũ', () => {
    const named = new Error('x');
    named.name = 'ChunkLoadError';
    expect(isChunkLoadError(named)).toBe(true);
    expect(isChunkLoadError(new Error('Loading chunk 4398 failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Loading CSS chunk app/dashboard/lich failed.'))).toBe(true);
  });

  it('không tải lại trang với lỗi thường', () => {
    expect(isChunkLoadError(new TypeError('Cannot read properties of undefined'))).toBe(false);
  });
});

describe('claimAutoReload', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('chỉ cho tự tải lại một lần, hết hạn thì cho lại', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
    });
    expect(claimAutoReload(1_000_000)).toBe(true);
    expect(claimAutoReload(1_000_000 + 60_000)).toBe(false);
    expect(claimAutoReload(1_000_000 + 5 * 60_000)).toBe(true);
  });

  it('không tự tải lại khi không ghi được cờ', () => {
    vi.stubGlobal('window', {});
    expect(claimAutoReload()).toBe(false);
  });
});
