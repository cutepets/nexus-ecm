import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { detectPushEnvironment, urlBase64ToUint8Array } from '@/features/notifications/web-push';

describe('web-push client helpers', () => {
  it('converts base64url VAPID public keys to Uint8Array', () => {
    // "Hello" in base64url is "SGVsbG8" (no padding)
    const bytes = urlBase64ToUint8Array('SGVsbG8');
    assert.deepEqual(Array.from(bytes), [72, 101, 108, 108, 111]);
  });

  it('detects iPhone Safari tab as needing Home Screen installation', () => {
    const fakeIphoneTab = {
      isSecureContext: true,
      navigator: {
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        maxTouchPoints: 5,
        standalone: false,
        serviceWorker: {},
      },
      matchMedia: () => ({ matches: false }),
    } as unknown as typeof window;

    const env = detectPushEnvironment(fakeIphoneTab);
    assert.equal(env.isIos, true);
    assert.equal(env.isStandalone, false);
    assert.equal(env.needsHomeScreenInstall, true);
    assert.equal(env.isSupported, false);
  });

  it('detects iPhone Home Screen standalone PWA with PushManager + Notification as supported', () => {
    const fakeIphoneStandalone = {
      isSecureContext: true,
      PushManager: {},
      Notification: { permission: 'default' },
      navigator: {
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
        platform: 'iPhone',
        maxTouchPoints: 5,
        standalone: true,
        serviceWorker: {},
      },
      matchMedia: (query: string) => ({ matches: query === '(display-mode: standalone)' }),
    } as unknown as typeof window;

    const env = detectPushEnvironment(fakeIphoneStandalone);
    assert.equal(env.isIos, true);
    assert.equal(env.isStandalone, true);
    assert.equal(env.needsHomeScreenInstall, false);
    assert.equal(env.isSupported, true);
    assert.equal(env.permission, 'default');
  });
});
