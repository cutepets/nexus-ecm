/* eslint-disable no-restricted-globals */
/**
 * Nexus ECM Service Worker — Caching + Web Push
 *
 * Caching strategy:
 * - Cache-First: /_next/static/*, /models/v1/*, /icons/*, fonts, manifest
 * - Network-First (cache fallback offline): branding — its logoUrl is a
 *   time-limited signed link, so serving a stale copy showed a broken logo
 * - Stale-While-Revalidate: other public read-mostly APIs
 * - Network-First (3.5s timeout): HTML page navigations
 *
 * Apple WebKit rule (iOS/iPadOS >= 16.4): every `push` event MUST display a
 * user-visible notification (`userVisibleOnly: true`). Failing to call
 * `self.registration.showNotification()` causes WebKit to revoke the push
 * subscription automatically.
 */

const CACHE_VERSION = 'v1';
const STATIC_CACHE = `nexus-static-${CACHE_VERSION}`;
const MODELS_CACHE = `nexus-models-${CACHE_VERSION}`;
// v2 drops old SWR copies of /settings/branding that hold expired signed logo URLs.
const API_SWR_VERSION = 'v2';
const API_SWR_CACHE = `nexus-api-swr-${API_SWR_VERSION}`;
const PAGES_CACHE = `nexus-pages-${CACHE_VERSION}`;
const ACTIVE_CACHES = new Set([STATIC_CACHE, MODELS_CACHE, API_SWR_CACHE, PAGES_CACHE]);

const NAVIGATION_TIMEOUT_MS = 3500;

const DEFAULT_TITLE = 'Thông báo mới';
const DEFAULT_BODY = 'Chạm để mở ứng dụng và xem chi tiết.';
const DEFAULT_URL = '/dashboard/thong-bao';
const DEFAULT_ICON = '/icons/icon-192.png';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) =>
        cache
          .addAll(['/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'])
          .catch(() => undefined),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('nexus-') && !ACTIVE_CACHES.has(key))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isBypassPath(pathname) {
  return (
    pathname.startsWith('/api/v1/auth/') ||
    pathname.startsWith('/backend/auth/') ||
    pathname.startsWith('/api/v1/app/version') ||
    pathname.startsWith('/backend/app/version') ||
    pathname.startsWith('/api/v1/health') ||
    pathname.startsWith('/backend/health') ||
    pathname === '/sw.js'
  );
}

function isCacheFirstAsset(pathname) {
  return (
    pathname.startsWith('/_next/static/') ||
    pathname.startsWith('/icons/') ||
    pathname === '/apple-touch-icon.png' ||
    pathname === '/manifest.webmanifest' ||
    /\.(?:woff2?|ttf|otf)$/i.test(pathname)
  );
}

function isFaceModelAsset(pathname) {
  return pathname.startsWith('/models/v1/');
}

function isBrandingEndpoint(pathname) {
  return pathname === '/api/v1/settings/branding' || pathname === '/backend/settings/branding';
}

function isSwrEndpoint(pathname) {
  return (
    pathname === '/api/v1/settings/public' ||
    pathname === '/backend/settings/public' ||
    pathname.startsWith('/_next/image')
  );
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response?.ok && response.status === 200) {
    cache.put(request, response.clone()).catch(() => undefined);
  }
  return response;
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);

  const networkPromise = fetch(request)
    .then((response) => {
      if (response?.ok && response.status === 200) {
        cache.put(request, response.clone()).catch(() => undefined);
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    return cached;
  }

  const fresh = await networkPromise;
  if (fresh) return fresh;
  return new Response('', { status: 503, statusText: 'Service Unavailable' });
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response?.ok && response.status === 200) {
      cache.put(request, response.clone()).catch(() => undefined);
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response('', { status: 503, statusText: 'Service Unavailable' });
  }
}

function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(PAGES_CACHE);
  try {
    const response = await fetchWithTimeout(request, NAVIGATION_TIMEOUT_MS);
    if (response?.ok && response.status === 200) {
      cache.put(request, response.clone()).catch(() => undefined);
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    const dashboardCached = await cache.match('/dashboard/cham-cong');
    if (dashboardCached) return dashboardCached;
    return fetch(request);
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.headers.has('range')) return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.origin !== self.location.origin) {
    if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
      event.respondWith(cacheFirst(request, STATIC_CACHE));
    }
    return;
  }

  if (isBypassPath(url.pathname)) return;

  if (isFaceModelAsset(url.pathname)) {
    event.respondWith(cacheFirst(request, MODELS_CACHE));
    return;
  }

  if (isCacheFirstAsset(url.pathname)) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  if (isBrandingEndpoint(url.pathname)) {
    event.respondWith(networkFirst(request, API_SWR_CACHE));
    return;
  }

  if (isSwrEndpoint(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request, API_SWR_CACHE));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request));
  }
});

function sanitizeTargetPath(rawUrl) {
  if (typeof rawUrl !== 'string') return DEFAULT_URL;
  const trimmed = rawUrl.trim();
  if (!trimmed) return DEFAULT_URL;

  try {
    const parsed = new URL(trimmed, self.location.origin);
    if (parsed.origin !== self.location.origin) return DEFAULT_URL;
    if (!parsed.pathname.startsWith('/dashboard/')) return DEFAULT_URL;
    if (parsed.pathname === '/dashboard/chat' || parsed.pathname.startsWith('/dashboard/chat/')) {
      return DEFAULT_URL;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return DEFAULT_URL;
  }
}

function parsePushPayload(event) {
  if (!event.data) {
    return {
      title: DEFAULT_TITLE,
      body: DEFAULT_BODY,
      icon: DEFAULT_ICON,
      badge: DEFAULT_ICON,
      tag: 'nexus-general',
      url: DEFAULT_URL,
      unreadCount: null,
    };
  }

  try {
    const raw = event.data.json();
    const source =
      raw && typeof raw.notification === 'object' && raw.notification ? raw.notification : raw;
    const dataBlock =
      source && typeof source.data === 'object' && source.data
        ? source.data
        : raw && typeof raw.data === 'object' && raw.data
          ? raw.data
          : {};

    const title =
      typeof source?.title === 'string' && source.title.trim()
        ? source.title.trim()
        : DEFAULT_TITLE;
    const body =
      typeof source?.body === 'string' && source.body.trim() ? source.body.trim() : DEFAULT_BODY;
    const icon =
      typeof source?.icon === 'string' && source.icon.trim() ? source.icon.trim() : DEFAULT_ICON;
    const badge =
      typeof source?.badge === 'string' && source.badge.trim() ? source.badge.trim() : DEFAULT_ICON;
    const tag =
      typeof source?.tag === 'string' && source.tag.trim() ? source.tag.trim() : 'nexus-general';
    const rawUrl = dataBlock?.url || source?.navigate || raw?.url;
    const rawBadgeCount = dataBlock?.unreadCount ?? source?.app_badge;
    const parsedCount = Number(rawBadgeCount);
    const unreadCount =
      Number.isFinite(parsedCount) && parsedCount >= 0 ? Math.floor(parsedCount) : null;

    return {
      title,
      body,
      icon,
      badge,
      tag,
      url: sanitizeTargetPath(rawUrl),
      unreadCount,
    };
  } catch {
    let fallbackBody = DEFAULT_BODY;
    try {
      const text = event.data.text();
      if (text?.trim()) fallbackBody = text.trim().slice(0, 140);
    } catch {
      // Ignore unreadable payload and use default body.
    }
    return {
      title: DEFAULT_TITLE,
      body: fallbackBody,
      icon: DEFAULT_ICON,
      badge: DEFAULT_ICON,
      tag: 'nexus-general',
      url: DEFAULT_URL,
      unreadCount: null,
    };
  }
}

self.addEventListener('push', (event) => {
  const payload = parsePushPayload(event);

  const tasks = [
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: payload.icon,
      badge: payload.badge,
      tag: payload.tag,
      data: { url: payload.url },
    }),
  ];

  if (
    payload.unreadCount !== null &&
    self.navigator &&
    typeof self.navigator.setAppBadge === 'function'
  ) {
    tasks.push(
      (payload.unreadCount > 0
        ? self.navigator.setAppBadge(payload.unreadCount)
        : typeof self.navigator.clearAppBadge === 'function'
          ? self.navigator.clearAppBadge()
          : Promise.resolve()
      ).catch(() => undefined),
    );
  }

  event.waitUntil(Promise.all(tasks));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath = sanitizeTargetPath(event.notification?.data?.url);
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (!client.url?.startsWith(self.location.origin)) continue;
        if ('focus' in client) {
          return Promise.resolve(
            'navigate' in client ? client.navigate(targetUrl).catch(() => client) : client,
          ).then((activeClient) =>
            activeClient && 'focus' in activeClient ? activeClient.focus() : undefined,
          );
        }
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
