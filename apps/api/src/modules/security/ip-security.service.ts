import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { GeoIpCountryService, type GeoIpStatusDto } from './geoip-country.service';
import {
  InvalidIpOrCidrError,
  canEnableStrictAllowlist,
  canRemoveAllowlistEntry,
  evaluateIpAccess,
  getTrustProxyHops,
  isIpInAllowlist,
  isLoopbackIp,
  isPrivateBridgeIp,
  isStrictAllowlistRescueDisabled,
  parseIpOrCidr,
  tryNormalizeIpAddress,
} from './ip-cidr';

export const DEFAULT_AUTO_UNBLOCK_MINUTES = 60;
export const DEFAULT_MAX_FAILED_ATTEMPTS = 5;
export const DEFAULT_FAILURE_WINDOW_MINUTES = 60;
export const DEFAULT_IP_DISTINCT_ACCOUNT_BLOCK_THRESHOLD = 20;
const ALLOWLIST_CACHE_TTL_MS = 5_000;

export interface AccountLoginLockStatus {
  locked: boolean;
  retryAfterSeconds: number;
}

export interface LockedAccountEntryDto {
  key: string;
  userId: string | null;
  username: string | null;
  fullName: string | null;
  employeeNo: string | null;
  identifier: string | null;
  ipAddress: string | null;
  failedAttempts: number;
  lockedAt: string;
  expiresAt: string;
  retryAfterSeconds: number;
}

export interface UnlockAccountInput {
  userId?: string | null;
  username?: string | null;
  email?: string | null;
  phone?: string | null;
  identifier?: string | null;
}

function expandPhoneVariants(phone: string | null | undefined): string[] {
  const raw = phone?.trim();
  if (!raw) return [];
  const variants = new Set<string>([raw.toLowerCase()]);
  if (raw.startsWith('+84') && raw.length > 3) {
    variants.add(`0${raw.slice(3)}`);
    variants.add(raw.slice(1));
  } else if (raw.startsWith('84') && raw.length > 2) {
    variants.add(`+${raw}`);
    variants.add(`0${raw.slice(2)}`);
  } else if (raw.startsWith('0') && raw.length > 1) {
    variants.add(`+84${raw.slice(1)}`);
    variants.add(`84${raw.slice(1)}`);
  }
  return [...variants];
}

export interface LoginFailureOutcome {
  accountLocked: boolean;
  retryAfterSeconds: number;
  ipBlocked: boolean;
}

export interface IpSecuritySettingsDto {
  autoUnblockMinutes: number;
  allowlistOnly: boolean;
  maxFailedAttempts: number;
  failureWindowMinutes: number;
  geoIp: GeoIpStatusDto;
}

export interface UpdateIpSecuritySettingsInput {
  autoUnblockMinutes?: number;
  allowlistOnly?: boolean;
  maxFailedAttempts?: number;
  failureWindowMinutes?: number;
}

function normalizeIpAddress(ip: string) {
  const normalized = tryNormalizeIpAddress(ip);
  if (!normalized) throw new BadRequestException('Invalid IP address');
  return normalized;
}

export interface AssertAccessOptions {
  ip: string | null | undefined;
  path?: string;
  isProduction?: boolean;
  geoIpEnabled?: boolean;
  countryCodeForIp?: (normalizedIp: string) => string | null;
}

@Injectable()
export class IpSecurityService {
  // Isolate failed-login counts per account so one mistyped password never locks
  // out colleagues on a shared store/office NAT IP; only block the IP when many
  // distinct accounts fail from it inside the configured failure window.
  private readonly scopedFailedAttempts = new Map<
    string,
    { count: number; windowStartedAt: number }
  >();
  private readonly accountFailures = new Map<
    string,
    {
      count: number;
      windowStartedAt: number;
      lockedAt: number | null;
      lockedUntil: number | null;
      accountId?: string | null;
      identifier?: string | null;
      ipAddress?: string | null;
    }
  >();
  private readonly loginThrottleEpoch = new Map<string, number>();
  private readonly ipDistinctFailedAccounts = new Map<string, Map<string, number>>();
  private allowlistCache: { patterns: string[]; expiresAt: number } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly geoIp?: GeoIpCountryService,
  ) {}

  private getGeoIpStatus(): GeoIpStatusDto {
    if (this.geoIp) {
      return this.geoIp.getStatus();
    }
    return {
      enabled: process.env.GEOIP_COUNTRY_FILTER_ENABLED === 'true',
      allowedCountries: ['VN'],
      databaseReady: false,
      source: 'ENV',
    };
  }

  private normalizePositiveInt(value: unknown, fallback: number, min: number, max: number): number {
    if (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max) {
      return value;
    }
    return fallback;
  }

  async assertAccessAllowed(options: AssertAccessOptions) {
    const preDecision = evaluateIpAccess({
      ip: options.ip,
      isHealthPath: Boolean(
        options.path &&
          (options.path === '/health' ||
            options.path.startsWith('/health/') ||
            options.path === '/api/v1/health' ||
            options.path.startsWith('/api/v1/health/')),
      ),
      isProduction: options.isProduction,
      isAllowlisted: false,
      strictAllowlistEnabled: false,
      isBlocked: false,
      geoIpEnabled: false,
    });
    if (
      preDecision.allowed &&
      (preDecision.reason === 'HEALTH' ||
        preDecision.reason === 'DEV_NO_IP' ||
        preDecision.reason === 'LOOPBACK')
    ) {
      return preDecision;
    }
    if (!preDecision.allowed) {
      throw new ForbiddenException(preDecision.code);
    }

    const ip = tryNormalizeIpAddress(options.ip)!;
    const now = new Date();
    const [settings, allowlistEntries, control] = await Promise.all([
      this.prisma.ipSecuritySettings.findUnique({
        where: { id: 'default' },
        select: { allowlistOnly: true },
      }),
      this.prisma.ipAllowlistEntry.findMany({
        select: { cidrOrIp: true },
      }),
      this.prisma.loginIpControl.findUnique({
        where: { ipAddress: ip },
      }),
    ]);

    const allowlistPatterns = allowlistEntries.map((entry) => entry.cidrOrIp);
    const isAllowlisted = isIpInAllowlist(ip, allowlistPatterns);
    const strictAllowlistEnabled = Boolean(settings?.allowlistOnly);
    const rescueDisableStrict = isStrictAllowlistRescueDisabled();

    const isBlocked = Boolean(
      control?.blockedAt && (control.isPermanent || (control.expiresAt && control.expiresAt > now)),
    );
    const isExpiredBlock = Boolean(control?.blockedAt && !isBlocked);
    if (isExpiredBlock) {
      await this.prisma.loginIpControl.update({
        where: { ipAddress: ip },
        data: {
          blockedAt: null,
          expiresAt: null,
          isPermanent: false,
          reason: null,
          failedAttempts: 0,
          failureWindowStartedAt: null,
        },
      });
    }

    const geoIpEnabled = Boolean(options.geoIpEnabled);
    const countryCode =
      geoIpEnabled &&
      !isAllowlisted &&
      !(strictAllowlistEnabled && !rescueDisableStrict) &&
      !isBlocked
        ? (options.countryCodeForIp?.(ip) ?? null)
        : null;

    const decision = evaluateIpAccess({
      ip,
      isHealthPath: false,
      isProduction: options.isProduction,
      isAllowlisted,
      strictAllowlistEnabled,
      rescueDisableStrict,
      isBlocked,
      geoIpEnabled,
      countryCode,
    });
    if (!decision.allowed) {
      throw new ForbiddenException(decision.code);
    }
    return decision;
  }

  async assertIpAllowed(ipAddress: string) {
    await this.assertAccessAllowed({
      ip: ipAddress,
      isProduction: true,
      geoIpEnabled: false,
    });
  }

  async isIpAllowlisted(ipAddress: string | null | undefined): Promise<boolean> {
    const ip = tryNormalizeIpAddress(ipAddress);
    if (!ip) return false;
    const now = Date.now();
    if (!this.allowlistCache || this.allowlistCache.expiresAt <= now) {
      const rows = await this.prisma.ipAllowlistEntry.findMany({
        select: { cidrOrIp: true },
      });
      this.allowlistCache = {
        patterns: rows.map((entry) => entry.cidrOrIp),
        expiresAt: now + ALLOWLIST_CACHE_TTL_MS,
      };
    }
    return (
      this.allowlistCache.patterns.length > 0 && isIpInAllowlist(ip, this.allowlistCache.patterns)
    );
  }

  checkAccountLoginLock(
    keys: readonly (string | null | undefined)[],
    nowMs = Date.now(),
  ): AccountLoginLockStatus {
    let maxRemainingMs = 0;
    for (const rawKey of keys) {
      const key = rawKey?.trim().toLowerCase();
      if (!key) continue;
      const entry = this.accountFailures.get(key);
      if (!entry) continue;
      if (entry.lockedUntil && entry.lockedUntil > nowMs) {
        maxRemainingMs = Math.max(maxRemainingMs, entry.lockedUntil - nowMs);
      } else if (entry.lockedUntil && entry.lockedUntil <= nowMs) {
        this.accountFailures.delete(key);
      }
    }
    if (maxRemainingMs > 0) {
      return {
        locked: true,
        retryAfterSeconds: Math.max(1, Math.ceil(maxRemainingMs / 1000)),
      };
    }
    return { locked: false, retryAfterSeconds: 0 };
  }

  clearAccountLoginFailures(keys: readonly (string | null | undefined)[]): void {
    for (const rawKey of keys) {
      const key = rawKey?.trim().toLowerCase();
      if (!key) continue;
      this.accountFailures.delete(key);
      if (key.startsWith('ident:')) {
        const ident = key.slice('ident:'.length);
        if (ident) {
          this.bumpLoginThrottleEpoch(ident);
        }
      }
    }
  }

  getLoginThrottleEpoch(identifier: string | null | undefined): number {
    const norm = identifier?.trim().toLowerCase();
    if (!norm) return 0;
    return this.loginThrottleEpoch.get(norm) ?? 0;
  }

  private bumpLoginThrottleEpoch(identifier: string): void {
    const norm = identifier.trim().toLowerCase();
    if (!norm) return;
    if (this.loginThrottleEpoch.size > 5000) {
      this.loginThrottleEpoch.clear();
    }
    this.loginThrottleEpoch.set(norm, (this.loginThrottleEpoch.get(norm) ?? 0) + 1);
  }

  unlockAccount(target: UnlockAccountInput): number {
    const userId = target.userId?.trim() || null;
    const rawIdents = new Set<string>();
    for (const candidate of [target.username, target.email, target.identifier]) {
      const norm = candidate?.trim().toLowerCase();
      if (norm) rawIdents.add(norm);
    }
    for (const phoneVar of expandPhoneVariants(target.phone)) {
      rawIdents.add(phoneVar);
    }
    if (target.identifier) {
      for (const phoneVar of expandPhoneVariants(target.identifier)) {
        rawIdents.add(phoneVar);
      }
    }

    let cleared = 0;
    if (userId) {
      const idKey = `id:${userId.toLowerCase()}`;
      if (this.accountFailures.delete(idKey)) cleared += 1;
    }

    for (const [key, entry] of this.accountFailures.entries()) {
      const matchesUser = Boolean(
        userId && entry.accountId && entry.accountId.toLowerCase() === userId.toLowerCase(),
      );
      const entryIdent = entry.identifier?.trim().toLowerCase();
      const matchesIdent = Boolean(entryIdent && rawIdents.has(entryIdent));
      if (matchesUser || matchesIdent) {
        if (entryIdent) rawIdents.add(entryIdent);
        if (key.startsWith('ident:')) rawIdents.add(key.slice('ident:'.length));
        this.accountFailures.delete(key);
        cleared += 1;
      }
    }

    for (const ident of rawIdents) {
      if (this.accountFailures.delete(`ident:${ident}`)) cleared += 1;
      this.bumpLoginThrottleEpoch(ident);
      for (const scopeKey of this.scopedFailedAttempts.keys()) {
        if (scopeKey.endsWith(`::${ident}`)) {
          this.scopedFailedAttempts.delete(scopeKey);
        }
      }
    }

    return cleared;
  }

  async listLockedAccounts(nowMs = Date.now()): Promise<LockedAccountEntryDto[]> {
    const grouped = new Map<
      string,
      {
        key: string;
        userId: string | null;
        identifier: string | null;
        ipAddress: string | null;
        failedAttempts: number;
        lockedAt: number;
        lockedUntil: number;
      }
    >();

    for (const [key, entry] of this.accountFailures.entries()) {
      if (!entry.lockedUntil || entry.lockedUntil <= nowMs) {
        if (entry.lockedUntil && entry.lockedUntil <= nowMs) {
          this.accountFailures.delete(key);
        }
        continue;
      }
      const groupKey = entry.accountId
        ? `id:${entry.accountId}`
        : key.startsWith('ident:')
          ? key
          : `ident:${entry.identifier ?? key}`;
      const prev = grouped.get(groupKey);
      const lockedAt = entry.lockedAt ?? entry.windowStartedAt;
      if (!prev) {
        grouped.set(groupKey, {
          key: groupKey,
          userId: entry.accountId ?? (key.startsWith('id:') ? key.slice(3) : null),
          identifier: entry.identifier ?? (key.startsWith('ident:') ? key.slice(6) : null),
          ipAddress: entry.ipAddress ?? null,
          failedAttempts: entry.count,
          lockedAt,
          lockedUntil: entry.lockedUntil,
        });
      } else {
        prev.failedAttempts = Math.max(prev.failedAttempts, entry.count);
        prev.lockedUntil = Math.max(prev.lockedUntil, entry.lockedUntil);
        prev.lockedAt = Math.min(prev.lockedAt, lockedAt);
        if (!prev.identifier && entry.identifier) prev.identifier = entry.identifier;
        if (!prev.ipAddress && entry.ipAddress) prev.ipAddress = entry.ipAddress;
      }
    }

    const items = [...grouped.values()];
    if (!items.length) return [];

    const userIds = [
      ...new Set(items.map((item) => item.userId).filter((id): id is string => Boolean(id))),
    ];
    const users =
      userIds.length && typeof this.prisma.user?.findMany === 'function'
        ? await this.prisma.user.findMany({
            where: { id: { in: userIds } },
            select: {
              id: true,
              username: true,
              fullName: true,
              employee: { select: { employeeNo: true } },
            },
          })
        : [];
    const userMap = new Map(users.map((u) => [u.id, u]));

    return items
      .sort((a, b) => b.lockedAt - a.lockedAt)
      .map((item) => {
        const u = item.userId ? userMap.get(item.userId) : undefined;
        return {
          key: item.key,
          userId: item.userId,
          username: u?.username ?? null,
          fullName: u?.fullName ?? null,
          employeeNo: u?.employee?.employeeNo ?? null,
          identifier: item.identifier,
          ipAddress: item.ipAddress,
          failedAttempts: item.failedAttempts,
          lockedAt: new Date(item.lockedAt).toISOString(),
          expiresAt: new Date(item.lockedUntil).toISOString(),
          retryAfterSeconds: Math.max(1, Math.ceil((item.lockedUntil - nowMs) / 1000)),
        };
      });
  }

  async unlockAccountByAdmin(
    rawKey: string,
    actorId: string,
    actorIp?: string,
  ): Promise<{ success: true; cleared: number }> {
    const trimmed = rawKey.trim();
    if (!trimmed) {
      throw new BadRequestException('Thiếu khóa tài khoản cần mở');
    }
    let cleared = 0;
    if (trimmed.startsWith('id:')) {
      const userId = trimmed.slice(3).trim();
      const user =
        userId && typeof this.prisma.user?.findFirst === 'function'
          ? await this.prisma.user.findFirst({
              where: { id: userId },
              select: { id: true, username: true, email: true, phone: true },
            })
          : null;
      cleared = this.unlockAccount({
        userId,
        username: user?.username,
        email: user?.email,
        phone: user?.phone,
      });
    } else {
      const identifier = trimmed.startsWith('ident:') ? trimmed.slice('ident:'.length) : trimmed;
      const user =
        identifier && typeof this.prisma.user?.findFirst === 'function'
          ? await this.prisma.user.findFirst({
              where: {
                OR: [
                  { username: identifier.toLowerCase() },
                  { email: { equals: identifier, mode: 'insensitive' } },
                  { phone: identifier },
                ],
              },
              select: { id: true, username: true, email: true, phone: true },
            })
          : null;
      cleared = this.unlockAccount({
        userId: user?.id,
        username: user?.username,
        email: user?.email,
        phone: user?.phone,
        identifier,
      });
    }

    await this.audit.record({
      action: 'UPDATE',
      entity: 'AccountLoginLock',
      entityId: trimmed,
      after: { unlocked: true, cleared },
      ctx: { actorId, ip: actorIp },
    });
    return { success: true, cleared };
  }

  async recordLoginAttemptFailure(input: {
    ipAddress: string;
    identifier?: string | null;
    accountId?: string | null;
    now?: Date;
  }): Promise<LoginFailureOutcome> {
    const now = input.now ?? new Date();
    const nowMs = now.getTime();
    const settings = await this.getSettings();
    const maxFailedAttempts = this.normalizePositiveInt(
      settings.maxFailedAttempts,
      DEFAULT_MAX_FAILED_ATTEMPTS,
      3,
      50,
    );
    const failureWindowMinutes = this.normalizePositiveInt(
      settings.failureWindowMinutes,
      DEFAULT_FAILURE_WINDOW_MINUTES,
      5,
      1440,
    );
    const autoUnblockMinutes = this.normalizePositiveInt(
      settings.autoUnblockMinutes,
      DEFAULT_AUTO_UNBLOCK_MINUTES,
      5,
      10080,
    );
    const failureWindowMs = failureWindowMinutes * 60_000;
    const lockDurationMs = autoUnblockMinutes * 60_000;

    const normalizedIdent = input.identifier?.trim().toLowerCase();
    const acctKeys = [
      input.accountId ? `id:${input.accountId}` : null,
      normalizedIdent ? `ident:${normalizedIdent}` : null,
    ].filter((value): value is string => Boolean(value));
    const distinctAcctKey = acctKeys[0] ?? 'ident:anonymous';

    if (this.accountFailures.size > 5000) {
      for (const [key, entry] of this.accountFailures) {
        const expiredWindow = nowMs - entry.windowStartedAt >= failureWindowMs;
        const expiredLock = !entry.lockedUntil || entry.lockedUntil <= nowMs;
        if (expiredWindow && expiredLock) {
          this.accountFailures.delete(key);
        }
      }
    }

    let accountLocked = false;
    let retryAfterSeconds = 0;
    for (const key of acctKeys) {
      const prev = this.accountFailures.get(key);
      if (prev?.lockedUntil && prev.lockedUntil > nowMs) {
        accountLocked = true;
        retryAfterSeconds = Math.max(
          retryAfterSeconds,
          Math.max(1, Math.ceil((prev.lockedUntil - nowMs) / 1000)),
        );
        continue;
      }
      const inWindow = Boolean(prev && nowMs - prev.windowStartedAt < failureWindowMs);
      const count = inWindow ? prev!.count + 1 : 1;
      const windowStartedAt = inWindow ? prev!.windowStartedAt : nowMs;
      const shouldLockAccount = count >= maxFailedAttempts;
      const lockedAt = shouldLockAccount ? (prev?.lockedAt ?? nowMs) : null;
      const lockedUntil = shouldLockAccount ? nowMs + lockDurationMs : null;
      const normalizedIp = tryNormalizeIpAddress(input.ipAddress) ?? input.ipAddress;
      this.accountFailures.set(key, {
        count,
        windowStartedAt,
        lockedAt,
        lockedUntil,
        accountId: input.accountId ?? prev?.accountId ?? null,
        identifier: normalizedIdent ?? prev?.identifier ?? null,
        ipAddress: normalizedIp,
      });
      if (shouldLockAccount) {
        accountLocked = true;
        retryAfterSeconds = Math.max(retryAfterSeconds, Math.ceil(lockDurationMs / 1000));
      }
    }

    const ip = normalizeIpAddress(input.ipAddress);
    const isAllowlisted = await this.isIpAllowlisted(ip);
    const isDevBridgeNat =
      process.env.NODE_ENV !== 'production' && getTrustProxyHops() === 0 && isPrivateBridgeIp(ip);

    if (isAllowlisted || isLoopbackIp(ip) || isDevBridgeNat) {
      return { accountLocked, retryAfterSeconds, ipBlocked: false };
    }

    let ipAccounts = this.ipDistinctFailedAccounts.get(ip);
    if (!ipAccounts) {
      ipAccounts = new Map<string, number>();
      this.ipDistinctFailedAccounts.set(ip, ipAccounts);
    }
    for (const [acct, ts] of ipAccounts) {
      if (nowMs - ts >= failureWindowMs) {
        ipAccounts.delete(acct);
      }
    }
    ipAccounts.set(distinctAcctKey, nowMs);
    if (this.ipDistinctFailedAccounts.size > 2000) {
      for (const [trackedIp, map] of this.ipDistinctFailedAccounts) {
        if (map.size === 0) this.ipDistinctFailedAccounts.delete(trackedIp);
      }
    }

    if (ipAccounts.size < DEFAULT_IP_DISTINCT_ACCOUNT_BLOCK_THRESHOLD) {
      return { accountLocked, retryAfterSeconds, ipBlocked: false };
    }

    const distinctCount = ipAccounts.size;
    const ipBlocked = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${ip}))::text AS lock_result`;
      const existing = await tx.loginIpControl.findUnique({ where: { ipAddress: ip } });
      if (existing?.isPermanent || (existing?.expiresAt && existing.expiresAt > now)) {
        return true;
      }
      const expiresAt = new Date(nowMs + lockDurationMs);
      const data = {
        failedAttempts: distinctCount,
        failureWindowStartedAt: now,
        blockedAt: now,
        expiresAt,
        isPermanent: false,
        reason: 'AUTO_MULTI_ACCOUNT_LOGIN_FAILURES',
      };
      await tx.loginIpControl.upsert({
        where: { ipAddress: ip },
        create: { ipAddress: ip, ...data },
        update: data,
      });
      return true;
    });

    return { accountLocked, retryAfterSeconds, ipBlocked };
  }

  async recordFailedLogin(ipAddress: string, identifier?: string) {
    const ip = normalizeIpAddress(ipAddress);
    const allowlistEntries = await this.prisma.ipAllowlistEntry.findMany({
      select: { cidrOrIp: true },
    });
    if (
      allowlistEntries.length > 0 &&
      isIpInAllowlist(
        ip,
        allowlistEntries.map((entry) => entry.cidrOrIp),
      )
    ) {
      // Allowlisted office/VPN IPs are exempt from auto-blocking so one mistyped
      // login never locks out colleagues sharing the same NAT address.
      return false;
    }

    if (
      process.env.NODE_ENV !== 'production' &&
      getTrustProxyHops() === 0 &&
      isPrivateBridgeIp(ip)
    ) {
      // Docker Desktop on Windows NATs all external dev traffic via 172.20.0.1;
      // auto-blocking that gateway would lock out every local and Tailscale user.
      return false;
    }

    const now = new Date();
    const settings = await this.getSettings();
    const maxFailedAttempts = this.normalizePositiveInt(
      settings.maxFailedAttempts,
      DEFAULT_MAX_FAILED_ATTEMPTS,
      3,
      50,
    );
    const failureWindowMinutes = this.normalizePositiveInt(
      settings.failureWindowMinutes,
      DEFAULT_FAILURE_WINDOW_MINUTES,
      5,
      1440,
    );
    const failureWindowMs = failureWindowMinutes * 60_000;

    const normalizedIdentifier = identifier?.trim().toLowerCase();
    if (normalizedIdentifier) {
      const existingBlock = await this.prisma.loginIpControl.findUnique({
        where: { ipAddress: ip },
      });
      if (
        existingBlock?.isPermanent ||
        (existingBlock?.expiresAt && existingBlock.expiresAt > now)
      ) {
        return true;
      }

      const nowMs = now.getTime();
      if (this.scopedFailedAttempts.size > 2000) {
        for (const [key, entry] of this.scopedFailedAttempts) {
          if (nowMs - entry.windowStartedAt >= failureWindowMs) {
            this.scopedFailedAttempts.delete(key);
          }
        }
      }

      const scopeKey = `${ip}::${normalizedIdentifier}`;
      const prev = this.scopedFailedAttempts.get(scopeKey);
      const inScopedWindow = Boolean(prev && nowMs - prev.windowStartedAt < failureWindowMs);
      const scopedCount = inScopedWindow ? prev!.count + 1 : 1;
      const scopedStart = inScopedWindow ? prev!.windowStartedAt : nowMs;
      this.scopedFailedAttempts.set(scopeKey, {
        count: scopedCount,
        windowStartedAt: scopedStart,
      });
      if (scopedCount < maxFailedAttempts) {
        return false;
      }
      this.scopedFailedAttempts.delete(scopeKey);
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${ip}))::text AS lock_result`;
      const existing = await tx.loginIpControl.findUnique({ where: { ipAddress: ip } });
      if (existing?.isPermanent || (existing?.expiresAt && existing.expiresAt > now)) return true;

      const inWindow = Boolean(
        existing?.failureWindowStartedAt &&
          now.getTime() - existing.failureWindowStartedAt.getTime() < failureWindowMs,
      );
      const failedAttempts = inWindow ? (existing?.failedAttempts ?? 0) + 1 : 1;
      const failureWindowStartedAt = inWindow ? existing!.failureWindowStartedAt! : now;
      const shouldBlock = failedAttempts >= maxFailedAttempts;
      const expiresAt = shouldBlock
        ? new Date(now.getTime() + settings.autoUnblockMinutes * 60_000)
        : null;
      const data = {
        failedAttempts,
        failureWindowStartedAt,
        ...(shouldBlock
          ? { blockedAt: now, expiresAt, isPermanent: false, reason: 'AUTO_LOGIN_FAILURES' }
          : {}),
      };
      await tx.loginIpControl.upsert({
        where: { ipAddress: ip },
        create: { ipAddress: ip, ...data },
        update: data,
      });
      return shouldBlock;
    });
  }

  async getSettings(): Promise<IpSecuritySettingsDto> {
    const row = await this.prisma.ipSecuritySettings.upsert({
      where: { id: 'default' },
      create: {
        id: 'default',
        autoUnblockMinutes: DEFAULT_AUTO_UNBLOCK_MINUTES,
        allowlistOnly: false,
        maxFailedAttempts: DEFAULT_MAX_FAILED_ATTEMPTS,
        failureWindowMinutes: DEFAULT_FAILURE_WINDOW_MINUTES,
      },
      update: {},
      select: {
        autoUnblockMinutes: true,
        allowlistOnly: true,
        maxFailedAttempts: true,
        failureWindowMinutes: true,
      },
    });
    return {
      autoUnblockMinutes: this.normalizePositiveInt(
        row?.autoUnblockMinutes,
        DEFAULT_AUTO_UNBLOCK_MINUTES,
        5,
        10080,
      ),
      allowlistOnly: Boolean(row?.allowlistOnly),
      maxFailedAttempts: this.normalizePositiveInt(
        row?.maxFailedAttempts,
        DEFAULT_MAX_FAILED_ATTEMPTS,
        3,
        50,
      ),
      failureWindowMinutes: this.normalizePositiveInt(
        row?.failureWindowMinutes,
        DEFAULT_FAILURE_WINDOW_MINUTES,
        5,
        1440,
      ),
      geoIp: this.getGeoIpStatus(),
    };
  }

  async updateSettings(
    input: number | UpdateIpSecuritySettingsInput,
    actorId: string,
    actorIp?: string,
  ): Promise<IpSecuritySettingsDto> {
    const patch: UpdateIpSecuritySettingsInput =
      typeof input === 'number' ? { autoUnblockMinutes: input } : (input ?? {});

    if (
      patch.autoUnblockMinutes !== undefined &&
      (typeof patch.autoUnblockMinutes !== 'number' ||
        !Number.isInteger(patch.autoUnblockMinutes) ||
        patch.autoUnblockMinutes < 5 ||
        patch.autoUnblockMinutes > 10080)
    ) {
      throw new BadRequestException('autoUnblockMinutes phải là số nguyên từ 5 đến 10080 phút');
    }
    if (patch.allowlistOnly !== undefined && typeof patch.allowlistOnly !== 'boolean') {
      throw new BadRequestException('allowlistOnly phải là kiểu đúng/sai');
    }
    if (
      patch.maxFailedAttempts !== undefined &&
      (typeof patch.maxFailedAttempts !== 'number' ||
        !Number.isInteger(patch.maxFailedAttempts) ||
        patch.maxFailedAttempts < 3 ||
        patch.maxFailedAttempts > 50)
    ) {
      throw new BadRequestException('maxFailedAttempts phải là số nguyên từ 3 đến 50 lần');
    }
    if (
      patch.failureWindowMinutes !== undefined &&
      (typeof patch.failureWindowMinutes !== 'number' ||
        !Number.isInteger(patch.failureWindowMinutes) ||
        patch.failureWindowMinutes < 5 ||
        patch.failureWindowMinutes > 1440)
    ) {
      throw new BadRequestException('failureWindowMinutes phải là số nguyên từ 5 đến 1440 phút');
    }

    if (patch.allowlistOnly === true) {
      const entries = await this.prisma.ipAllowlistEntry.findMany({
        select: { cidrOrIp: true },
      });
      const check = canEnableStrictAllowlist(
        actorIp,
        entries.map((entry) => entry.cidrOrIp),
      );
      if (!check.ok) {
        throw new BadRequestException(check.message);
      }
    }

    const current = await this.getSettings();
    const before = {
      autoUnblockMinutes: current.autoUnblockMinutes,
      allowlistOnly: current.allowlistOnly,
      maxFailedAttempts: current.maxFailedAttempts,
      failureWindowMinutes: current.failureWindowMinutes,
    };

    const next = {
      autoUnblockMinutes: patch.autoUnblockMinutes ?? before.autoUnblockMinutes,
      allowlistOnly: patch.allowlistOnly ?? before.allowlistOnly,
      maxFailedAttempts: patch.maxFailedAttempts ?? before.maxFailedAttempts,
      failureWindowMinutes: patch.failureWindowMinutes ?? before.failureWindowMinutes,
    };

    const changed =
      next.autoUnblockMinutes !== before.autoUnblockMinutes ||
      next.allowlistOnly !== before.allowlistOnly ||
      next.maxFailedAttempts !== before.maxFailedAttempts ||
      next.failureWindowMinutes !== before.failureWindowMinutes;

    if (!changed) {
      return current;
    }

    const updateData: {
      autoUnblockMinutes?: number;
      allowlistOnly?: boolean;
      maxFailedAttempts?: number;
      failureWindowMinutes?: number;
    } = {};
    if (patch.autoUnblockMinutes !== undefined) {
      updateData.autoUnblockMinutes = patch.autoUnblockMinutes;
    }
    if (patch.allowlistOnly !== undefined) {
      updateData.allowlistOnly = patch.allowlistOnly;
    }
    if (patch.maxFailedAttempts !== undefined) {
      updateData.maxFailedAttempts = patch.maxFailedAttempts;
    }
    if (patch.failureWindowMinutes !== undefined) {
      updateData.failureWindowMinutes = patch.failureWindowMinutes;
    }

    const setting = await this.prisma.ipSecuritySettings.upsert({
      where: { id: 'default' },
      create: {
        id: 'default',
        ...next,
      },
      update: updateData,
      select: {
        autoUnblockMinutes: true,
        allowlistOnly: true,
        maxFailedAttempts: true,
        failureWindowMinutes: true,
      },
    });

    const after = {
      autoUnblockMinutes: this.normalizePositiveInt(
        setting?.autoUnblockMinutes,
        next.autoUnblockMinutes,
        5,
        10080,
      ),
      allowlistOnly:
        typeof setting?.allowlistOnly === 'boolean' ? setting.allowlistOnly : next.allowlistOnly,
      maxFailedAttempts: this.normalizePositiveInt(
        setting?.maxFailedAttempts,
        next.maxFailedAttempts,
        3,
        50,
      ),
      failureWindowMinutes: this.normalizePositiveInt(
        setting?.failureWindowMinutes,
        next.failureWindowMinutes,
        5,
        1440,
      ),
    };

    await this.audit.record({
      action: 'UPDATE',
      entity: 'IpSecuritySettings',
      entityId: 'default',
      before,
      after,
      ctx: { actorId, ip: actorIp },
    });

    return {
      ...after,
      geoIp: this.getGeoIpStatus(),
    };
  }

  async disableStrictAllowlist(actorId: string, actorIp?: string): Promise<IpSecuritySettingsDto> {
    const setting = await this.prisma.ipSecuritySettings.upsert({
      where: { id: 'default' },
      create: {
        id: 'default',
        autoUnblockMinutes: DEFAULT_AUTO_UNBLOCK_MINUTES,
        allowlistOnly: false,
        maxFailedAttempts: DEFAULT_MAX_FAILED_ATTEMPTS,
        failureWindowMinutes: DEFAULT_FAILURE_WINDOW_MINUTES,
      },
      update: { allowlistOnly: false },
      select: {
        autoUnblockMinutes: true,
        allowlistOnly: true,
        maxFailedAttempts: true,
        failureWindowMinutes: true,
      },
    });
    const after = {
      autoUnblockMinutes: this.normalizePositiveInt(
        setting?.autoUnblockMinutes,
        DEFAULT_AUTO_UNBLOCK_MINUTES,
        5,
        10080,
      ),
      allowlistOnly: false,
      maxFailedAttempts: this.normalizePositiveInt(
        setting?.maxFailedAttempts,
        DEFAULT_MAX_FAILED_ATTEMPTS,
        3,
        50,
      ),
      failureWindowMinutes: this.normalizePositiveInt(
        setting?.failureWindowMinutes,
        DEFAULT_FAILURE_WINDOW_MINUTES,
        5,
        1440,
      ),
    };
    await this.audit.record({
      action: 'UPDATE',
      entity: 'IpSecuritySettings',
      entityId: 'default',
      after,
      ctx: { actorId, ip: actorIp },
    });
    return {
      ...after,
      geoIp: this.getGeoIpStatus(),
    };
  }

  getCurrentIp(actorIp?: string | null) {
    return { ip: tryNormalizeIpAddress(actorIp) };
  }

  async listAllowlistEntries() {
    return this.prisma.ipAllowlistEntry.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        cidrOrIp: true,
        note: true,
        createdById: true,
        createdAt: true,
        updatedAt: true,
        createdBy: { select: { id: true, fullName: true } },
      },
    });
  }

  async addAllowlistEntry(
    input: { ipOrCidr: string; note?: string },
    actorId: string | null,
    actorIp?: string,
  ) {
    let parsed;
    try {
      parsed = parseIpOrCidr(input.ipOrCidr);
    } catch (error) {
      if (error instanceof InvalidIpOrCidrError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    const existing = await this.prisma.ipAllowlistEntry.findUnique({
      where: { cidrOrIp: parsed.normalized },
      select: { id: true },
    });
    if (existing) {
      throw new BadRequestException('Địa chỉ IP hoặc dải CIDR này đã có trong danh sách trắng.');
    }

    const note = input.note?.trim() || null;
    const isRealUserActor = Boolean(actorId && !actorId.startsWith('cli:'));
    const entry = await this.prisma.ipAllowlistEntry.create({
      data: {
        cidrOrIp: parsed.normalized,
        note,
        createdById: isRealUserActor ? actorId : null,
      },
      select: {
        id: true,
        cidrOrIp: true,
        note: true,
        createdById: true,
        createdAt: true,
        updatedAt: true,
        createdBy: { select: { id: true, fullName: true } },
      },
    });

    this.allowlistCache = null;
    await this.audit.record({
      action: 'CREATE',
      entity: 'IpAllowlistEntry',
      entityId: entry.id,
      after: { cidrOrIp: entry.cidrOrIp, note: entry.note },
      ctx: { actorId: actorId ?? undefined, ip: actorIp },
    });
    return entry;
  }

  async removeAllowlistEntry(id: string, actorId: string, actorIp?: string) {
    const entries = await this.prisma.ipAllowlistEntry.findMany({
      select: { id: true, cidrOrIp: true, note: true },
    });
    const target = entries.find((entry) => entry.id === id);
    if (!target) {
      throw new NotFoundException('Không tìm thấy mục trong danh sách trắng.');
    }

    const settings = await this.getSettings();
    const remaining = entries.filter((entry) => entry.id !== id).map((entry) => entry.cidrOrIp);
    const check = canRemoveAllowlistEntry(actorIp, remaining, settings.allowlistOnly);
    if (!check.ok) {
      throw new BadRequestException(check.message);
    }

    await this.prisma.ipAllowlistEntry.delete({ where: { id } });
    this.allowlistCache = null;
    await this.audit.record({
      action: 'DELETE',
      entity: 'IpAllowlistEntry',
      entityId: id,
      before: { cidrOrIp: target.cidrOrIp, note: target.note },
      ctx: { actorId, ip: actorIp },
    });
    return { success: true };
  }

  async listBlockedIps() {
    const now = new Date();
    await this.prisma.loginIpControl.updateMany({
      where: { isPermanent: false, blockedAt: { not: null }, expiresAt: { lte: now } },
      data: {
        blockedAt: null,
        expiresAt: null,
        failedAttempts: 0,
        failureWindowStartedAt: null,
        isPermanent: false,
        reason: null,
      },
    });
    return this.prisma.loginIpControl.findMany({
      where: { blockedAt: { not: null }, OR: [{ isPermanent: true }, { expiresAt: { gt: now } }] },
      orderBy: { blockedAt: 'desc' },
      select: {
        ipAddress: true,
        blockedAt: true,
        expiresAt: true,
        isPermanent: true,
        reason: true,
      },
    });
  }

  async setManualBlock(
    ipAddress: string,
    options: { isPermanent: boolean },
    actorId: string,
    actorIp?: string,
  ) {
    const ip = normalizeIpAddress(ipAddress);
    if (actorIp && normalizeIpAddress(actorIp) === ip) {
      throw new BadRequestException('You cannot block your current IP address');
    }

    const allowlistEntries = await this.prisma.ipAllowlistEntry.findMany({
      select: { cidrOrIp: true },
    });
    if (
      allowlistEntries.length > 0 &&
      isIpInAllowlist(
        ip,
        allowlistEntries.map((entry) => entry.cidrOrIp),
      )
    ) {
      throw new BadRequestException(
        'IP này đang nằm trong danh sách trắng. Hãy gỡ khỏi danh sách trắng trước khi chặn.',
      );
    }

    const settings = await this.getSettings();
    const blockedAt = new Date();
    const result = await this.prisma.loginIpControl.upsert({
      where: { ipAddress: ip },
      create: {
        ipAddress: ip,
        failedAttempts: 0,
        blockedAt,
        expiresAt: options.isPermanent
          ? null
          : new Date(blockedAt.getTime() + settings.autoUnblockMinutes * 60_000),
        isPermanent: options.isPermanent,
        reason: 'ADMIN',
      },
      update: {
        blockedAt,
        expiresAt: options.isPermanent
          ? null
          : new Date(blockedAt.getTime() + settings.autoUnblockMinutes * 60_000),
        isPermanent: options.isPermanent,
        reason: 'ADMIN',
      },
    });
    await this.audit.record({
      action: 'UPDATE',
      entity: 'LoginIpControl',
      entityId: ip,
      after: { isPermanent: result.isPermanent, expiresAt: result.expiresAt },
      ctx: { actorId, ip: actorIp },
    });
    return result;
  }

  async unblockIp(ipAddress: string, actorId: string, actorIp?: string) {
    const ip = normalizeIpAddress(ipAddress);
    const result = await this.prisma.loginIpControl.updateMany({
      where: { ipAddress: ip },
      data: {
        failedAttempts: 0,
        failureWindowStartedAt: null,
        blockedAt: null,
        expiresAt: null,
        isPermanent: false,
        reason: null,
      },
    });
    await this.audit.record({
      action: 'UPDATE',
      entity: 'LoginIpControl',
      entityId: ip,
      after: { unblocked: result.count > 0 },
      ctx: { actorId, ip: actorIp },
    });
    return { success: true };
  }
}
