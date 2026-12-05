import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  InvalidIpOrCidrError,
  canEnableStrictAllowlist,
  canRemoveAllowlistEntry,
  evaluateIpAccess,
  isIpInAllowlist,
  isStrictAllowlistRescueDisabled,
  parseIpOrCidr,
  tryNormalizeIpAddress,
} from './ip-cidr';

const FAILURE_LIMIT = 5;
const FAILURE_WINDOW_MS = 60 * 60 * 1000;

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
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async assertAccessAllowed(options: AssertAccessOptions) {
    const preDecision = evaluateIpAccess({
      ip: options.ip,
      isHealthPath: Boolean(options.path && (options.path === '/health' || options.path.startsWith('/health/') || options.path === '/api/v1/health' || options.path.startsWith('/api/v1/health/'))),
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
      control?.blockedAt &&
        (control.isPermanent || (control.expiresAt && control.expiresAt > now)),
    );
    const isExpiredBlock = Boolean(
      control?.blockedAt && !isBlocked,
    );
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

  async recordFailedLogin(ipAddress: string) {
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

    const now = new Date();
    const settings = await this.getSettings();
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${ip}))::text AS lock_result`;
      const existing = await tx.loginIpControl.findUnique({ where: { ipAddress: ip } });
      if (existing?.isPermanent || (existing?.expiresAt && existing.expiresAt > now)) return true;

      const inWindow = Boolean(
        existing?.failureWindowStartedAt &&
        now.getTime() - existing.failureWindowStartedAt.getTime() < FAILURE_WINDOW_MS,
      );
      const failedAttempts = inWindow ? (existing?.failedAttempts ?? 0) + 1 : 1;
      const failureWindowStartedAt = inWindow ? existing!.failureWindowStartedAt! : now;
      const shouldBlock = failedAttempts >= FAILURE_LIMIT;
      const expiresAt = shouldBlock
        ? new Date(now.getTime() + settings.autoUnblockMinutes * 60_000)
        : null;
      const data = {
        failedAttempts,
        failureWindowStartedAt,
        ...(shouldBlock ? { blockedAt: now, expiresAt, isPermanent: false, reason: 'AUTO_LOGIN_FAILURES' } : {}),
      };
      await tx.loginIpControl.upsert({
        where: { ipAddress: ip },
        create: { ipAddress: ip, ...data },
        update: data,
      });
      return shouldBlock;
    });
  }

  async getSettings() {
    return this.prisma.ipSecuritySettings.upsert({
      where: { id: 'default' },
      create: { id: 'default', autoUnblockMinutes: 60, allowlistOnly: false },
      update: {},
      select: { autoUnblockMinutes: true, allowlistOnly: true },
    });
  }

  async updateSettings(
    input: number | { autoUnblockMinutes: number; allowlistOnly?: boolean },
    actorId: string,
    actorIp?: string,
  ) {
    const autoUnblockMinutes =
      typeof input === 'number' ? input : input.autoUnblockMinutes;
    const requestedAllowlistOnly =
      typeof input === 'number' ? undefined : input.allowlistOnly;

    if (requestedAllowlistOnly === true) {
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

    const setting = await this.prisma.ipSecuritySettings.upsert({
      where: { id: 'default' },
      create: {
        id: 'default',
        autoUnblockMinutes,
        allowlistOnly: requestedAllowlistOnly ?? false,
      },
      update: {
        autoUnblockMinutes,
        ...(requestedAllowlistOnly !== undefined
          ? { allowlistOnly: requestedAllowlistOnly }
          : {}),
      },
      select: { autoUnblockMinutes: true, allowlistOnly: true },
    });
    await this.audit.record({
      action: 'UPDATE',
      entity: 'IpSecuritySettings',
      entityId: 'default',
      after: setting,
      ctx: { actorId, ip: actorIp },
    });
    return setting;
  }

  async disableStrictAllowlist(actorId: string, actorIp?: string) {
    const setting = await this.prisma.ipSecuritySettings.upsert({
      where: { id: 'default' },
      create: { id: 'default', autoUnblockMinutes: 60, allowlistOnly: false },
      update: { allowlistOnly: false },
      select: { autoUnblockMinutes: true, allowlistOnly: true },
    });
    await this.audit.record({
      action: 'UPDATE',
      entity: 'IpSecuritySettings',
      entityId: 'default',
      after: setting,
      ctx: { actorId, ip: actorIp },
    });
    return setting;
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
      throw new BadRequestException(
        'Địa chỉ IP hoặc dải CIDR này đã có trong danh sách trắng.',
      );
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
    const remaining = entries
      .filter((entry) => entry.id !== id)
      .map((entry) => entry.cidrOrIp);
    const check = canRemoveAllowlistEntry(
      actorIp,
      remaining,
      settings.allowlistOnly,
    );
    if (!check.ok) {
      throw new BadRequestException(check.message);
    }

    await this.prisma.ipAllowlistEntry.delete({ where: { id } });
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
      data: { blockedAt: null, expiresAt: null, failedAttempts: 0, failureWindowStartedAt: null, isPermanent: false, reason: null },
    });
    return this.prisma.loginIpControl.findMany({
      where: { blockedAt: { not: null }, OR: [{ isPermanent: true }, { expiresAt: { gt: now } }] },
      orderBy: { blockedAt: 'desc' },
      select: { ipAddress: true, blockedAt: true, expiresAt: true, isPermanent: true, reason: true },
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
        ipAddress: ip, failedAttempts: 0, blockedAt,
        expiresAt: options.isPermanent ? null : new Date(blockedAt.getTime() + settings.autoUnblockMinutes * 60_000),
        isPermanent: options.isPermanent, reason: 'ADMIN',
      },
      update: {
        blockedAt,
        expiresAt: options.isPermanent ? null : new Date(blockedAt.getTime() + settings.autoUnblockMinutes * 60_000),
        isPermanent: options.isPermanent,
        reason: 'ADMIN',
      },
    });
    await this.audit.record({
      action: 'UPDATE', entity: 'LoginIpControl', entityId: ip,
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
        failedAttempts: 0, failureWindowStartedAt: null, blockedAt: null,
        expiresAt: null, isPermanent: false, reason: null,
      },
    });
    await this.audit.record({
      action: 'UPDATE', entity: 'LoginIpControl', entityId: ip,
      after: { unblocked: result.count > 0 }, ctx: { actorId, ip: actorIp },
    });
    return { success: true };
  }
}
