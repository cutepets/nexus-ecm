import assert from 'node:assert/strict';
import { afterEach, describe, it, vi } from 'vitest';

vi.mock('next/font/google', () => ({
  Inter: () => ({ variable: '--font-inter' }),
}));

vi.mock('@/app/globals.css', () => ({}));

import { viewport } from '@/app/layout';
import { isTouchViewport } from '@/components/layout/mobile-zoom-lock';

const originalWindow = globalThis.window;
const originalNavigator = globalThis.navigator;

describe('Mobile zoom lock & viewport config', () => {
  afterEach(() => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: originalWindow,
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: originalNavigator,
    });
  });

  it('khóa phóng to/thu nhỏ và bật viewport-fit=cover trong viewport export', () => {
    assert.equal(viewport.width, 'device-width');
    assert.equal(viewport.initialScale, 1);
    assert.equal(viewport.maximumScale, 1);
    assert.equal(viewport.userScalable, false);
    assert.equal(viewport.viewportFit, 'cover');
  });

  it('nhận diện đúng thiết bị cảm ứng cho MobileZoomLock', () => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        matchMedia: () => ({ matches: false }),
      },
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: { maxTouchPoints: 5 },
    });
    assert.equal(isTouchViewport(), true);

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: { maxTouchPoints: 0 },
    });
    assert.equal(isTouchViewport(), false);
  });
});
