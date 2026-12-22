import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { createHash } from 'node:crypto';
import { Prisma } from '@nexus/database';
import { AuditContext, AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  ListActiveSessionsQueryDto,
  RevokeAllSessionsDto,
  UpdatePasswordPolicyDto,
  UpdateSessionPolicySettingsDto,
} from './dto/security-policy.dto';
import {
  ActiveSessionsListResponse,
  ActiveUserSessionDto,
  DEFAULT_PASSWORD_POLICY,
  DEFAULT_SESSION_POLICY,
  isValidIdleTimeoutMinutes,
  PasswordPolicyConfig,
  PasswordPolicyResponse,
  PasswordRequirementsResponse,
  RevokeAllSessionsResponse,
  RevokeSessionResponse,
  SessionPolicyConfig,
  SessionPolicySettingsResponse,
} from './password-policy.validator';

const SINGLETON_ID = 'default';

@Injectable()
export class SecurityPolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async ensureRow() {
    return this.prisma.securityPolicySettings.upsert({
      where: { id: SINGLETON_ID },
      create: { id: SINGLETON_ID },
      update: {},
    });
  }

  async getSessionPolicyRaw(): Promise<SessionPolicyConfig> {
    const row = await this.prisma.securityPolicySettings.findUnique({
      where: { id: SINGLETON_ID },
      select: {
        accessTokenTtlMinutes: true,
        refreshTokenTtlDays: true,
        idleTimeoutMinutes: true,
        maxConcurrentSessions: true,
      },
    });
    if (!row) return { ...DEFAULT_SESSION_POLICY };
    return {
      accessTokenTtlMinutes: row.accessTokenTtlMinutes,
      refreshTokenTtlDays: row.refreshTokenTtlDays,
      idleTimeoutMinutes: row.idleTimeoutMinutes,
      maxConcurrentSessions: row.maxConcurrentSessions,
    };
  }

  async getPasswordPolicyRaw(): Promise<PasswordPolicyConfig> {
    const row = await this.prisma.securityPolicySettings.findUnique({
      where: { id: SINGLETON_ID },
      select: {
        passwordMinLength: true,
        passwordRequireUppercase: true,
        passwordRequireLowercase: true,
        passwordRequireNumbers: true,
        passwordRequireSpecial: true,
        passwordMaxAgeDays: true,
        forceChangeOnFirstLogin: true,
        forceChangeOnAdminReset: true,
      },
    });
    if (!row) return { ...DEFAULT_PASSWORD_POLICY };
    return {
      minLength: row.passwordMinLength,
      requireUppercase: row.passwordRequireUppercase,
      requireLowercase: row.passwordRequireLowercase,
      requireNumbers: row.passwordRequireNumbers,
      requireSpecialChars: row.passwordRequireSpecial,
      passwordMaxAgeDays: row.passwordMaxAgeDays,
      forceChangeOnFirstLogin: row.forceChangeOnFirstLogin,
      forceChangeOnAdminReset: row.forceChangeOnAdminReset,
    };
  }

  async getAuthPolicyHints(): Promise<{
    idleTimeoutMinutes: number;
    passwordMaxAgeDays: number;
  }> {
    const row = await this.prisma.securityPolicySettings.findUnique({
      where: { id: SINGLETON_ID },
      select: {
        idleTimeoutMinutes: true,
        passwordMaxAgeDays: true,
      },
    });
    return {
      idleTimeoutMinutes: row?.idleTimeoutMinutes ?? DEFAULT_SESSION_POLICY.idleTimeoutMinutes,
      passwordMaxAgeDays: row?.passwordMaxAgeDays ?? DEFAULT_PASSWORD_POLICY.passwordMaxAgeDays,
    };
  }

  async getSessionSettings(): Promise<SessionPolicySettingsResponse> {
    const now = new Date();
    const activeWhere: Prisma.RefreshTokenWhereInput = {
      revokedAt: null,
      expiresAt: { gt: now },
    };

    const [row, activeSessionCount, distinctUsers] = await Promise.all([
      this.ensureRow(),
      this.prisma.refreshToken.count({ where: activeWhere }),
      this.prisma.refreshToken.findMany({
        where: activeWhere,
        select: { userId: true },
        distinct: ['userId'],
      }),
    ]);

    return {
      accessTokenTtlMinutes: row.accessTokenTtlMinutes,
      refreshTokenTtlDays: row.refreshTokenTtlDays,
      idleTimeoutMinutes: row.idleTimeoutMinutes,
      maxConcurrentSessions: row.maxConcurrentSessions,
      activeSessionCount,
      activeUserCount: distinctUsers.length,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async updateSessionSettings(
    dto: UpdateSessionPolicySettingsDto,
    ctx: AuditContext,
  ): Promise<SessionPolicySettingsResponse> {
    if (dto.accessTokenTtlMinutes !== undefined) {
      if (
        !Number.isInteger(dto.accessTokenTtlMinutes) ||
        dto.accessTokenTtlMinutes < 5 ||
        dto.accessTokenTtlMinutes > 1440
      ) {
        throw new BadRequestException(
          'Thời hạn phiên truy cập phải là số nguyên từ 5 đến 1440 phút',
        );
      }
    }
    if (dto.refreshTokenTtlDays !== undefined) {
      if (
        !Number.isInteger(dto.refreshTokenTtlDays) ||
        dto.refreshTokenTtlDays < 1 ||
        dto.refreshTokenTtlDays > 90
      ) {
        throw new BadRequestException(
          'Thời hạn duy trì đăng nhập phải là số nguyên từ 1 đến 90 ngày',
        );
      }
    }
    if (dto.idleTimeoutMinutes !== undefined) {
      if (!isValidIdleTimeoutMinutes(dto.idleTimeoutMinutes)) {
        throw new BadRequestException(
          'Thời gian tự đăng xuất khi không thao tác phải là 0 (tắt) hoặc từ 5 đến 1440 phút',
        );
      }
    }
    if (dto.maxConcurrentSessions !== undefined) {
      if (
        !Number.isInteger(dto.maxConcurrentSessions) ||
        dto.maxConcurrentSessions < 0 ||
        dto.maxConcurrentSessions > 20
      ) {
        throw new BadRequestException('Số thiết bị đồng thời tối đa phải là số nguyên từ 0 đến 20');
      }
    }

    const current = await this.ensureRow();
    const before: SessionPolicyConfig = {
      accessTokenTtlMinutes: current.accessTokenTtlMinutes,
      refreshTokenTtlDays: current.refreshTokenTtlDays,
      idleTimeoutMinutes: current.idleTimeoutMinutes,
      maxConcurrentSessions: current.maxConcurrentSessions,
    };

    const next: SessionPolicyConfig = {
      accessTokenTtlMinutes: dto.accessTokenTtlMinutes ?? current.accessTokenTtlMinutes,
      refreshTokenTtlDays: dto.refreshTokenTtlDays ?? current.refreshTokenTtlDays,
      idleTimeoutMinutes: dto.idleTimeoutMinutes ?? current.idleTimeoutMinutes,
      maxConcurrentSessions: dto.maxConcurrentSessions ?? current.maxConcurrentSessions,
    };

    const changed =
      before.accessTokenTtlMinutes !== next.accessTokenTtlMinutes ||
      before.refreshTokenTtlDays !== next.refreshTokenTtlDays ||
      before.idleTimeoutMinutes !== next.idleTimeoutMinutes ||
      before.maxConcurrentSessions !== next.maxConcurrentSessions;

    if (changed) {
      await this.prisma.securityPolicySettings.update({
        where: { id: SINGLETON_ID },
        data: {
          accessTokenTtlMinutes: next.accessTokenTtlMinutes,
          refreshTokenTtlDays: next.refreshTokenTtlDays,
          idleTimeoutMinutes: next.idleTimeoutMinutes,
          maxConcurrentSessions: next.maxConcurrentSessions,
          updatedById: ctx.actorId ?? null,
        },
      });

      await this.audit.record({
        action: 'UPDATE',
        entity: 'SessionPolicySettings',
        entityId: SINGLETON_ID,
        before,
        after: next,
        ctx,
      });
    }

    return this.getSessionSettings();
  }

  async resolveCurrentSessionId(
    jwtSessionId?: string | null,
    rawRefreshToken?: string | null,
  ): Promise<string | null> {
    if (jwtSessionId) return jwtSessionId;
    if (!rawRefreshToken) return null;
    const tokenHash = createHash('sha256').update(rawRefreshToken).digest('hex');
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  async listActiveSessions(
    query: ListActiveSessionsQueryDto,
    currentSessionId?: string | null,
  ): Promise<ActiveSessionsListResponse> {
    const now = new Date();
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const search = query.search?.trim();
    const userId = query.userId?.trim();

    const where: Prisma.RefreshTokenWhereInput = {
      revokedAt: null,
      expiresAt: { gt: now },
      ...(userId ? { userId } : {}),
      ...(search
        ? {
            OR: [
              { ip: { contains: search, mode: 'insensitive' } },
              { deviceInfo: { contains: search, mode: 'insensitive' } },
              {
                user: {
                  is: {
                    OR: [
                      { username: { contains: search, mode: 'insensitive' } },
                      { email: { contains: search, mode: 'insensitive' } },
                      { fullName: { contains: search, mode: 'insensitive' } },
                      {
                        employee: {
                          is: {
                            OR: [
                              { employeeNo: { contains: search, mode: 'insensitive' } },
                              { fullName: { contains: search, mode: 'insensitive' } },
                            ],
                          },
                        },
                      },
                    ],
                  },
                },
              },
            ],
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.refreshToken.findMany({
        where,
        // id chốt thứ tự để phiên trùng thời điểm không lặp hoặc sót giữa các trang.
        orderBy: [
          { lastActivityAt: { sort: 'desc', nulls: 'last' } },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          userId: true,
          deviceInfo: true,
          ip: true,
          createdAt: true,
          lastActivityAt: true,
          expiresAt: true,
          user: {
            select: {
              username: true,
              email: true,
              fullName: true,
              employee: {
                select: {
                  employeeNo: true,
                  fullName: true,
                },
              },
              roles: {
                select: {
                  role: {
                    select: { code: true },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.refreshToken.count({ where }),
    ]);

    const items: ActiveUserSessionDto[] = rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      username: row.user.username,
      email: row.user.email,
      employeeCode: row.user.employee?.employeeNo ?? null,
      employeeName: row.user.employee?.fullName ?? row.user.fullName,
      roles: row.user.roles.map((r) => r.role.code),
      deviceInfo: row.deviceInfo ?? null,
      ip: row.ip ?? null,
      createdAt: row.createdAt.toISOString(),
      lastActivityAt: row.lastActivityAt ? row.lastActivityAt.toISOString() : null,
      expiresAt: row.expiresAt.toISOString(),
      isCurrentSession: Boolean(currentSessionId && row.id === currentSessionId),
    }));

    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  async revokeSession(sessionId: string, ctx: AuditContext): Promise<RevokeSessionResponse> {
    const existing = await this.prisma.refreshToken.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        userId: true,
        revokedAt: true,
        ip: true,
        deviceInfo: true,
      },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy phiên đăng nhập');
    }
    if (existing.revokedAt) {
      return { success: true, id: sessionId, alreadyRevoked: true };
    }

    const revokedAt = new Date();
    await this.prisma.refreshToken.update({
      where: { id: sessionId },
      data: { revokedAt },
    });

    await this.audit.record({
      action: 'DELETE',
      entity: 'UserSession',
      entityId: sessionId,
      before: {
        userId: existing.userId,
        ip: existing.ip,
        deviceInfo: existing.deviceInfo,
        revokedAt: null,
      },
      after: {
        userId: existing.userId,
        revokedAt: revokedAt.toISOString(),
      },
      ctx,
    });

    return { success: true, id: sessionId, alreadyRevoked: false };
  }

  async revokeAllSessions(
    dto: RevokeAllSessionsDto,
    actorId: string,
    currentSessionId: string | null,
    ctx: AuditContext,
  ): Promise<RevokeAllSessionsResponse> {
    if (dto.adminPassword !== undefined) {
      if (!dto.adminPassword) {
        throw new BadRequestException('Mật khẩu quản trị không chính xác');
      }
      const actor = await this.prisma.user.findFirst({
        where: { id: actorId, deletedAt: null, isActive: true },
        select: { passwordHash: true },
      });
      if (!actor || !(await argon2.verify(actor.passwordHash, dto.adminPassword))) {
        throw new BadRequestException('Mật khẩu quản trị không chính xác');
      }
    }

    const keepCurrentSession = dto.keepCurrentSession ?? true;
    const targetUserId = dto.userId?.trim() || undefined;
    const now = new Date();

    const where: Prisma.RefreshTokenWhereInput = {
      revokedAt: null,
      expiresAt: { gt: now },
      ...(targetUserId ? { userId: targetUserId } : {}),
      ...(keepCurrentSession && currentSessionId ? { id: { not: currentSessionId } } : {}),
    };

    const { count } = await this.prisma.refreshToken.updateMany({
      where,
      data: { revokedAt: now },
    });

    await this.audit.record({
      action: 'DELETE',
      entity: 'UserSession',
      entityId: targetUserId ?? 'ALL',
      after: {
        revokedCount: count,
        targetUserId: targetUserId ?? null,
        keepCurrentSession,
      },
      ctx,
    });

    return { success: true, revokedCount: count };
  }

  async getPasswordPolicy(): Promise<PasswordPolicyResponse> {
    const row = await this.ensureRow();
    return {
      minLength: row.passwordMinLength,
      requireUppercase: row.passwordRequireUppercase,
      requireLowercase: row.passwordRequireLowercase,
      requireNumbers: row.passwordRequireNumbers,
      requireSpecialChars: row.passwordRequireSpecial,
      passwordMaxAgeDays: row.passwordMaxAgeDays,
      forceChangeOnFirstLogin: row.forceChangeOnFirstLogin,
      forceChangeOnAdminReset: row.forceChangeOnAdminReset,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async getPasswordRequirements(): Promise<PasswordRequirementsResponse> {
    const policy = await this.getPasswordPolicyRaw();
    return {
      minLength: policy.minLength,
      requireUppercase: policy.requireUppercase,
      requireLowercase: policy.requireLowercase,
      requireNumbers: policy.requireNumbers,
      requireSpecialChars: policy.requireSpecialChars,
      passwordMaxAgeDays: policy.passwordMaxAgeDays,
    };
  }

  async updatePasswordPolicy(
    dto: UpdatePasswordPolicyDto,
    ctx: AuditContext,
  ): Promise<PasswordPolicyResponse> {
    if (dto.minLength !== undefined) {
      if (!Number.isInteger(dto.minLength) || dto.minLength < 6 || dto.minLength > 64) {
        throw new BadRequestException(
          'Độ dài mật khẩu tối thiểu phải là số nguyên từ 6 đến 64 ký tự',
        );
      }
    }
    if (dto.passwordMaxAgeDays !== undefined) {
      if (
        !Number.isInteger(dto.passwordMaxAgeDays) ||
        dto.passwordMaxAgeDays < 0 ||
        dto.passwordMaxAgeDays > 365
      ) {
        throw new BadRequestException('Thời hạn đổi mật khẩu phải là số nguyên từ 0 đến 365 ngày');
      }
    }

    const current = await this.ensureRow();
    const before: PasswordPolicyConfig = {
      minLength: current.passwordMinLength,
      requireUppercase: current.passwordRequireUppercase,
      requireLowercase: current.passwordRequireLowercase,
      requireNumbers: current.passwordRequireNumbers,
      requireSpecialChars: current.passwordRequireSpecial,
      passwordMaxAgeDays: current.passwordMaxAgeDays,
      forceChangeOnFirstLogin: current.forceChangeOnFirstLogin,
      forceChangeOnAdminReset: current.forceChangeOnAdminReset,
    };

    const next: PasswordPolicyConfig = {
      minLength: dto.minLength ?? current.passwordMinLength,
      requireUppercase: dto.requireUppercase ?? current.passwordRequireUppercase,
      requireLowercase: dto.requireLowercase ?? current.passwordRequireLowercase,
      requireNumbers: dto.requireNumbers ?? current.passwordRequireNumbers,
      requireSpecialChars: dto.requireSpecialChars ?? current.passwordRequireSpecial,
      passwordMaxAgeDays: dto.passwordMaxAgeDays ?? current.passwordMaxAgeDays,
      forceChangeOnFirstLogin: dto.forceChangeOnFirstLogin ?? current.forceChangeOnFirstLogin,
      forceChangeOnAdminReset: dto.forceChangeOnAdminReset ?? current.forceChangeOnAdminReset,
    };

    const changed =
      before.minLength !== next.minLength ||
      before.requireUppercase !== next.requireUppercase ||
      before.requireLowercase !== next.requireLowercase ||
      before.requireNumbers !== next.requireNumbers ||
      before.requireSpecialChars !== next.requireSpecialChars ||
      before.passwordMaxAgeDays !== next.passwordMaxAgeDays ||
      before.forceChangeOnFirstLogin !== next.forceChangeOnFirstLogin ||
      before.forceChangeOnAdminReset !== next.forceChangeOnAdminReset;

    if (changed) {
      await this.prisma.securityPolicySettings.update({
        where: { id: SINGLETON_ID },
        data: {
          passwordMinLength: next.minLength,
          passwordRequireUppercase: next.requireUppercase,
          passwordRequireLowercase: next.requireLowercase,
          passwordRequireNumbers: next.requireNumbers,
          passwordRequireSpecial: next.requireSpecialChars,
          passwordMaxAgeDays: next.passwordMaxAgeDays,
          forceChangeOnFirstLogin: next.forceChangeOnFirstLogin,
          forceChangeOnAdminReset: next.forceChangeOnAdminReset,
          updatedById: ctx.actorId ?? null,
        },
      });

      await this.audit.record({
        action: 'UPDATE',
        entity: 'PasswordPolicySettings',
        entityId: SINGLETON_ID,
        before,
        after: next,
        ctx,
      });
    }

    return this.getPasswordPolicy();
  }
}
