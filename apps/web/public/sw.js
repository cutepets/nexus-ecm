/* eslint-disable no-restricted-globals */
/**
 * Nexus ECM Web Push Service Worker
 *
 * Apple WebKit rule (iOS/iPadOS >= 16.4): every `push` event MUST display a
 * user-visible notification (`userVisibleOnly: true`). Failing to call
 * `self.registration.showNotification()` causes WebKit to revoke the push
 * subscription automatically.
 */

const DEFAULT_TITLE = 'Thông báo mới';
const DEFAULT_BODY = 'Chạm để mở ứng dụng và xem chi tiết.';
const DEFAULT_URL = '/dashboard/thong-bao';
const DEFAULT_ICON = '/icons/icon-192.png';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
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
