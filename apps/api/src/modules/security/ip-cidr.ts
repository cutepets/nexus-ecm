import { BlockList, isIP } from 'node:net';

export type IpFamily = 4 | 6;

export interface ParsedIpOrCidr {
  kind: 'ip' | 'cidr';
  family: IpFamily;
  /** Canonical IP (or canonical network/prefix for CIDR). */
  normalized: string;
  /** Canonical IP / network IP without prefix. */
  address: string;
  prefix: number;
}

export interface ClientIpSource {
  directIp?: string | null;
  forwardedFor?: string | string[] | null;
  trustProxyHops?: number;
}

export interface EvaluateIpAccessInput {
  ip: string | null | undefined;
  isHealthPath?: boolean;
  isProduction?: boolean;
  isAllowlisted: boolean;
  strictAllowlistEnabled: boolean;
  rescueDisableStrict?: boolean;
  isBlocked: boolean;
  geoIpEnabled: boolean;
  countryCode?: string | null;
}

export type IpAccessDecision =
  | {
      allowed: true;
      reason: 'HEALTH' | 'DEV_NO_IP' | 'LOOPBACK' | 'ALLOWLIST' | 'ALLOWED';
    }
  | {
      allowed: false;
      code:
        | 'IP_ADDRESS_UNAVAILABLE'
        | 'IP_NOT_ALLOWED'
        | 'IP_BLOCKED'
        | 'VIETNAM_ONLY';
    };

export class InvalidIpOrCidrError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidIpOrCidrError';
  }
}

const IPV4_MAPPED_PREFIX = 0xffffn << 32n;
const IPV4_MAX = 0xffff_ffffn;
const IPV6_MAX = (1n << 128n) - 1n;

function ipv4ToBigInt(ip: string): bigint {
  const parts = ip.split('.').map(Number);
  return (
    (BigInt(parts[0]) << 24n) |
    (BigInt(parts[1]) << 16n) |
    (BigInt(parts[2]) << 8n) |
    BigInt(parts[3])
  );
}

function bigIntToIpv4(value: bigint): string {
  return [
    Number((value >> 24n) & 0xffn),
    Number((value >> 16n) & 0xffn),
    Number((value >> 8n) & 0xffn),
    Number(value & 0xffn),
  ].join('.');
}

function ipv6ToBigInt(ip: string): bigint {
  // Expand embedded IPv4 tail if present (e.g. ::ffff:192.0.2.1).
  let working = ip;
  const lastColon = working.lastIndexOf(':');
  if (lastColon !== -1 && working.slice(lastColon + 1).includes('.')) {
    const v4Part = working.slice(lastColon + 1);
    const v4Val = ipv4ToBigInt(v4Part);
    const hi = Number((v4Val >> 16n) & 0xffffn).toString(16);
    const lo = Number(v4Val & 0xffffn).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const sides = working.split('::');
  const left = sides[0] ? sides[0].split(':').filter(Boolean) : [];
  const right =
    sides.length === 2 && sides[1] ? sides[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  const groups = [
    ...left,
    ...Array.from({ length: Math.max(0, missing) }, () => '0'),
    ...right,
  ];

  let result = 0n;
  for (const group of groups) {
    result = (result << 16n) | BigInt(parseInt(group, 16));
  }
  return result;
}

function bigIntToIpv6(value: bigint): string {
  const groups: number[] = [];
  for (let i = 7; i >= 0; i--) {
    groups.push(Number((value >> BigInt(i * 16)) & 0xffffn));
  }

  // RFC 5952: compress longest run of >= 2 zero groups (first wins on tie).
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < 8; i++) {
    if (groups[i] === 0) {
      if (curStart === -1) curStart = i;
      curLen++;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }
  if (bestLen < 2) {
    bestStart = -1;
    bestLen = 0;
  }

  const hex = groups.map((g) => g.toString(16));
  if (bestStart === -1) return hex.join(':');

  const prefix = hex.slice(0, bestStart).join(':');
  const suffix = hex.slice(bestStart + bestLen).join(':');
  return `${prefix}::${suffix}`;
}

function maskBigInt(value: bigint, prefix: number, totalBits: number): bigint {
  if (prefix === 0) return 0n;
  const shift = BigInt(totalBits - prefix);
  const max = totalBits === 32 ? IPV4_MAX : IPV6_MAX;
  const mask = ((max >> shift) << shift) & max;
  return value & mask;
}

/**
 * Normalize a single IPv4/IPv6 address (unwrapping IPv4-mapped IPv6 such as
 * `::ffff:192.0.2.1` or `0:0:0:0:0:ffff:192.0.2.1`). Returns `null` if invalid.
 */
export function tryNormalizeIpAddress(ip: string | null | undefined): string | null {
  if (typeof ip !== 'string') return null;
  const trimmed = ip.trim();
  if (!trimmed) return null;

  const unwrapped = trimmed.replace(/^::ffff:/i, '');
  const family = isIP(unwrapped);
  if (family === 4) {
    return bigIntToIpv4(ipv4ToBigInt(unwrapped));
  }
  if (family === 6) {
    const bits = ipv6ToBigInt(unwrapped);
    if ((bits & ~0xffff_ffffn) === IPV4_MAPPED_PREFIX) {
      return bigIntToIpv4(bits & 0xffff_ffffn);
    }
    return bigIntToIpv6(bits);
  }
  return null;
}

export function normalizeIpAddressOrThrow(ip: string): string {
  const normalized = tryNormalizeIpAddress(ip);
  if (!normalized) {
    throw new InvalidIpOrCidrError('Địa chỉ IP không hợp lệ.');
  }
  return normalized;
}

/**
 * Parse and canonicalize either a single IP or a CIDR subnet.
 * Rejects `/0` subnets (e.g. `0.0.0.0/0`, `::/0`) to prevent accidental
 * allow-all rules, and masks host bits down to the canonical network address.
 */
export function parseIpOrCidr(rawInput: string): ParsedIpOrCidr {
  if (typeof rawInput !== 'string') {
    throw new InvalidIpOrCidrError('Địa chỉ IP hoặc dải CIDR không hợp lệ.');
  }
  const input = rawInput.trim();
  if (!input) {
    throw new InvalidIpOrCidrError('Vui lòng nhập địa chỉ IP hoặc dải CIDR.');
  }

  const slashIndex = input.indexOf('/');
  if (slashIndex === -1) {
    const normalized = normalizeIpAddressOrThrow(input);
    const family = isIP(normalized) as IpFamily;
    return {
      kind: 'ip',
      family,
      normalized,
      address: normalized,
      prefix: family === 4 ? 32 : 128,
    };
  }

  const rest = input.slice(slashIndex + 1);
  if (rest.includes('/') || !/^\d+$/.test(rest)) {
    throw new InvalidIpOrCidrError('Định dạng CIDR không hợp lệ.');
  }

  const rawAddress = input.slice(0, slashIndex).trim();
  const normalizedIp = tryNormalizeIpAddress(rawAddress);
  if (!normalizedIp) {
    throw new InvalidIpOrCidrError('Địa chỉ IP trong dải CIDR không hợp lệ.');
  }

  const family = isIP(normalizedIp) as IpFamily;
  const maxPrefix = family === 4 ? 32 : 128;
  const prefix = Number(rest);

  if (!Number.isInteger(prefix) || prefix < 0 || prefix > maxPrefix) {
    throw new InvalidIpOrCidrError(
      `Prefix CIDR phải từ 1 đến ${maxPrefix}.`,
    );
  }
  if (prefix === 0) {
    throw new InvalidIpOrCidrError(
      'Không cho phép dải /0 vì sẽ mở truy cập toàn bộ Internet.',
    );
  }

  if (family === 4) {
    const network = bigIntToIpv4(maskBigInt(ipv4ToBigInt(normalizedIp), prefix, 32));
    return {
      kind: 'cidr',
      family: 4,
      address: network,
      prefix,
      normalized: `${network}/${prefix}`,
    };
  }

  const network = bigIntToIpv6(maskBigInt(ipv6ToBigInt(normalizedIp), prefix, 128));
  return {
    kind: 'cidr',
    family: 6,
    address: network,
    prefix,
    normalized: `${network}/${prefix}`,
  };
}

export function buildIpBlockList(entries: readonly string[]): BlockList {
  const blockList = new BlockList();
  for (const entry of entries) {
    const parsed = parseIpOrCidr(entry);
    const netType = parsed.family === 4 ? 'ipv4' : 'ipv6';
    if (parsed.kind === 'ip') {
      blockList.addAddress(parsed.address, netType);
    } else {
      blockList.addSubnet(parsed.address, parsed.prefix, netType);
    }
  }
  return blockList;
}

export function isIpInAllowlist(
  ip: string | null | undefined,
  entriesOrBlockList: readonly string[] | BlockList,
): boolean {
  const normalized = tryNormalizeIpAddress(ip);
  if (!normalized) return false;
  const family = isIP(normalized);
  if (family !== 4 && family !== 6) return false;
  const blockList =
    entriesOrBlockList instanceof BlockList
      ? entriesOrBlockList
      : buildIpBlockList(entriesOrBlockList);
  return blockList.check(normalized, family === 4 ? 'ipv4' : 'ipv6');
}

export function isLoopbackIp(ip: string | null | undefined): boolean {
  const normalized = tryNormalizeIpAddress(ip);
  if (!normalized) return false;
  return normalized === '::1' || normalized.startsWith('127.');
}

const DOCKER_BRIDGE_BLOCK_LIST = (() => {
  const list = new BlockList();
  list.addSubnet('172.16.0.0', 12, 'ipv4');
  return list;
})();

/** Checks whether an IP belongs to RFC 1918 172.16.0.0/12 (Docker bridge NAT). */
export function isPrivateBridgeIp(ip: string | null | undefined): boolean {
  const normalized = tryNormalizeIpAddress(ip);
  if (!normalized) return false;
  return isIP(normalized) === 4 && DOCKER_BRIDGE_BLOCK_LIST.check(normalized, 'ipv4');
}

export function isHealthCheckPath(path: string | null | undefined): boolean {
  if (!path) return false;
  const clean = path.split('?', 1)[0];
  return (
    clean === '/health' ||
    clean.startsWith('/health/') ||
    clean === '/api/v1/health' ||
    clean.startsWith('/api/v1/health/')
  );
}

/**
 * Shared real-IP resolver for both HTTP (after proxy) and Socket.IO gateways.
 * Reads from the right of `X-Forwarded-For` by `trustProxyHops` so spoofed
 * left-hand client headers cannot bypass IP controls.
 */
export function extractClientIp(source: ClientIpSource): string | null {
  const hops =
    typeof source.trustProxyHops === 'number' &&
    Number.isInteger(source.trustProxyHops) &&
    source.trustProxyHops > 0
      ? source.trustProxyHops
      : 0;

  if (hops > 0 && source.forwardedFor) {
    const rawHeader = Array.isArray(source.forwardedFor)
      ? source.forwardedFor.join(',')
      : source.forwardedFor;
    const chain = rawHeader
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (chain.length >= hops) {
      const candidate = tryNormalizeIpAddress(chain[chain.length - hops]);
      if (candidate) return candidate;
    }
  }

  return tryNormalizeIpAddress(source.directIp);
}

export function getTrustProxyHops(env: NodeJS.ProcessEnv = process.env): number {
  const hops = Number(env.TRUST_PROXY_HOPS ?? 0);
  if (!Number.isInteger(hops) || hops < 0 || hops > 5) return 0;
  return hops;
}

export function isStrictAllowlistRescueDisabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.IP_ALLOWLIST_RESCUE_DISABLE_STRICT === 'true';
}

export function extractHttpClientIp(
  request: {
    ip?: string | null;
    headers?: Record<string, string | string[] | undefined>;
    socket?: { remoteAddress?: string | null };
  },
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const directIp = request.socket?.remoteAddress ?? request.ip;
  const forwardedFor =
    request.headers?.['x-forwarded-for'] ?? request.headers?.['x-real-ip'];
  return (
    extractClientIp({
      directIp,
      forwardedFor,
      trustProxyHops: getTrustProxyHops(env),
    }) ?? tryNormalizeIpAddress(request.ip)
  );
}

export function extractWsClientIp(
  client: {
    handshake: {
      address?: string | null;
      headers?: Record<string, string | string[] | undefined>;
    };
  },
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  return extractClientIp({
    directIp: client.handshake.address,
    forwardedFor: client.handshake.headers?.['x-forwarded-for'],
    trustProxyHops: getTrustProxyHops(env),
  });
}

/**
 * Pure IP access evaluation order:
 *   1. Health probe
 *   2. Missing/invalid IP (allowed only outside production)
 *   3. Loopback (`127.0.0.0/8`, `::1`)
 *   4. Allowlist (Mode A: bypasses auto/manual blocks and GeoIP VN)
 *   5. Strict allowlist (Mode B: rejects any non-allowlisted IP unless rescue flag disables strict)
 *   6. Blocklist (`LoginIpControl`)
 *   7. GeoIP country filter (`VN`)
 */
export function evaluateIpAccess(input: EvaluateIpAccessInput): IpAccessDecision {
  if (input.isHealthPath) {
    return { allowed: true, reason: 'HEALTH' };
  }

  const normalized = tryNormalizeIpAddress(input.ip);
  if (!normalized) {
    if (!input.isProduction) {
      return { allowed: true, reason: 'DEV_NO_IP' };
    }
    return { allowed: false, code: 'IP_ADDRESS_UNAVAILABLE' };
  }

  if (isLoopbackIp(normalized)) {
    return { allowed: true, reason: 'LOOPBACK' };
  }

  if (input.isAllowlisted) {
    return { allowed: true, reason: 'ALLOWLIST' };
  }

  if (input.strictAllowlistEnabled && !input.rescueDisableStrict) {
    return { allowed: false, code: 'IP_NOT_ALLOWED' };
  }

  if (input.isBlocked) {
    return { allowed: false, code: 'IP_BLOCKED' };
  }

  if (input.geoIpEnabled && input.countryCode !== 'VN') {
    return { allowed: false, code: 'VIETNAM_ONLY' };
  }

  return { allowed: true, reason: 'ALLOWED' };
}

export function canEnableStrictAllowlist(
  adminIp: string | null | undefined,
  entries: readonly string[],
): { ok: true } | { ok: false; message: string } {
  if (entries.length === 0) {
    return {
      ok: false,
      message:
        'Cần thêm ít nhất một địa chỉ IP hoặc dải CIDR khớp IP hiện tại của bạn trước khi bật chế độ Nghiêm ngặt.',
    };
  }
  const normalizedAdminIp = tryNormalizeIpAddress(adminIp);
  if (!normalizedAdminIp) {
    return {
      ok: false,
      message:
        'Không xác định được IP hiện tại của phiên quản trị nên không thể bật chế độ Nghiêm ngặt.',
    };
  }
  if (!isIpInAllowlist(normalizedAdminIp, entries)) {
    return {
      ok: false,
      message: `IP hiện tại (${normalizedAdminIp}) chưa có trong danh sách trắng. Hãy thêm IP hiện tại trước khi bật chế độ Nghiêm ngặt.`,
    };
  }
  return { ok: true };
}

export function canRemoveAllowlistEntry(
  adminIp: string | null | undefined,
  remainingEntries: readonly string[],
  strictAllowlistEnabled: boolean,
): { ok: true } | { ok: false; message: string } {
  if (!strictAllowlistEnabled) {
    return { ok: true };
  }
  if (remainingEntries.length === 0) {
    return {
      ok: false,
      message:
        'Không thể xóa mục cuối cùng khi chế độ Nghiêm ngặt đang bật. Hãy tắt chế độ Nghiêm ngặt trước.',
    };
  }
  const normalizedAdminIp = tryNormalizeIpAddress(adminIp);
  if (!normalizedAdminIp || !isIpInAllowlist(normalizedAdminIp, remainingEntries)) {
    return {
      ok: false,
      message:
        'Không thể xóa mục đang khớp với IP hiện tại của bạn khi chế độ Nghiêm ngặt đang bật.',
    };
  }
  return { ok: true };
}
