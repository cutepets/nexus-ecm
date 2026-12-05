/**
 * Allow local-network (RFC 1918 + loopback) HTTP web origins during non-production
 * development so LAN devices (e.g. phones on the same Wi-Fi) can reach the API
 * without hardcoding a machine IP.
 */
export function isLocalDevLanOrigin(
  origin: string,
  webPort: string,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): boolean {
  if (nodeEnv === 'production') return false;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' || parsed.origin !== origin) return false;
    const port = parsed.port || '80';
    if (port !== webPort && port !== '3000' && port !== '3100') return false;
    const host = parsed.hostname;
    if (host === 'localhost' || host === '127.0.0.1') return true;
    const octets = host.split('.').map(Number);
    if (
      octets.length !== 4 ||
      octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
    ) {
      return false;
    }
    const [a, b] = octets;
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  } catch {
    return false;
  }
}
