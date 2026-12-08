import { AsyncLocalStorage } from 'node:async_hooks';
import type { IncomingMessage } from 'node:http';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const SAFE_HOST_HEADER = /^[a-z0-9.\-:[\]]+$/i;
const storageRequestOrigin = new AsyncLocalStorage<string>();

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.trim().toLowerCase());
}

/**
 * Derive an HTTP/HTTPS origin from the incoming request's Host headers so
 * non-production dev environments (LAN, Tailscale IP, MagicDNS) receive
 * reachable signed storage URLs without hardcoding an IP.
 */
export function resolveStorageRequestOrigin(request: IncomingMessage): string | undefined {
  const rawForwardedHost = request.headers['x-forwarded-host'];
  const forwardedHost = Array.isArray(rawForwardedHost) ? rawForwardedHost[0] : rawForwardedHost;
  const hostHeader = (forwardedHost ?? request.headers.host ?? '').split(',')[0]?.trim();
  if (!hostHeader || !SAFE_HOST_HEADER.test(hostHeader)) return undefined;

  const rawForwardedProto = request.headers['x-forwarded-proto'];
  const forwardedProto = Array.isArray(rawForwardedProto)
    ? rawForwardedProto[0]
    : rawForwardedProto;
  const proto = forwardedProto?.split(',')[0]?.trim().toLowerCase() === 'https' ? 'https' : 'http';

  try {
    const parsed = new URL(`${proto}://${hostHeader}`);
    if (!parsed.hostname || isLoopbackHostname(parsed.hostname)) return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

export function runWithStorageRequestOrigin(origin: string | undefined, fn: () => void): void {
  if (!origin) {
    fn();
    return;
  }
  storageRequestOrigin.run(origin, fn);
}

export function getStorageRequestOrigin(): string | undefined {
  return storageRequestOrigin.getStore();
}
