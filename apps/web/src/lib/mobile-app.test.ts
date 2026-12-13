import { describe, expect, it } from 'vitest';
import { isUnsupportedEmbeddedBrowser, parseOfficialAppUserAgent } from './mobile-app';
import { shouldPersistQueryKey } from './query-persister';

describe('mobile-app UA detection', () => {
  it('allows official NexusECMApp Android WebView UA', () => {
    const ua =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/128.0.0.0 Mobile Safari/537.36 NexusECMApp/1.0.0 (1)';
    expect(isUnsupportedEmbeddedBrowser(ua)).toBe(false);
    expect(parseOfficialAppUserAgent(ua)).toEqual({
      appId: 'com.petshophanoi.hr',
      versionName: '1.0.0',
      versionCode: 1,
      platform: 'android',
      isNativeApp: true,
    });
  });

  it('allows official CutepetsPosApp Android WebView UA', () => {
    const ua =
      'Mozilla/5.0 (Linux; Android 13; SM-A546E; wv) AppleWebKit/537.36 Chrome/125.0.0.0 Mobile Safari/537.36 CutepetsPosApp/1.1.2 (5)';
    expect(isUnsupportedEmbeddedBrowser(ua)).toBe(false);
    expect(parseOfficialAppUserAgent(ua)?.appId).toBe('com.petshophanoi.pos');
  });

  it('flags Zalo and generic Android WebView as unsupported embedded browsers', () => {
    expect(
      isUnsupportedEmbeddedBrowser(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/128.0.0.0 Mobile Safari/537.36',
      ),
    ).toBe(true);
    expect(isUnsupportedEmbeddedBrowser('Mozilla/5.0 Zalo/24.10.01')).toBe(true);
    expect(
      isUnsupportedEmbeddedBrowser(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/128.0.0.0 Mobile Safari/537.36',
      ),
    ).toBe(false);
  });
});

describe('query-persister selective keys', () => {
  it('persists only allowlisted hot queries', () => {
    expect(shouldPersistQueryKey(['attendance', 'summary', '2026-12-13'])).toBe(true);
    expect(shouldPersistQueryKey(['attendance', 'me-summary'])).toBe(true);
    expect(shouldPersistQueryKey(['attendance', 'eligible-locations', 'emp-1'])).toBe(true);
    expect(shouldPersistQueryKey(['notifications', 'topbar'])).toBe(true);
    expect(shouldPersistQueryKey(['auth', 'me', 'token-1'])).toBe(true);
    expect(shouldPersistQueryKey(['settings', 'branding'])).toBe(true);

    expect(shouldPersistQueryKey(['payroll', 'payslips'])).toBe(false);
    expect(shouldPersistQueryKey(['audit-logs', {}])).toBe(false);
  });
});
