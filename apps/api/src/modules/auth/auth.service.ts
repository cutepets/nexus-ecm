import { ForbiddenException, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../core/prisma/prisma.service';
import { UsersService, type ResolvedUser } from '../users/users.service';
import { PasswordService } from './password.service';
import type { AccessTokenPayload } from './strategies/jwt.strategy';
import { IpSecurityService } from '../security/ip-security.service';
import { SecurityPolicyService } from '../security/security-policy.service';
import {
  DEFAULT_PASSWORD_POLICY,
  DEFAULT_SESSION_POLICY,
  isPasswordExpired,
  type PasswordRequirementsResponse,
  type SessionPolicyConfig,
} from '../security/password-policy.validator';
import {
  isActiveWorkStatus,
  isDueEffectiveDateVn,
  reconcileDueScheduledExitForEmployee,
  reconcileDueScheduledExitForUser,
} from '../../common/utils/scheduled-exit.util';

interface RefreshPayload {
  sub: string;
  sid?: string;
}

function loginLockKeys(identifier: string, userId?: string): string[] {
  const keys: string[] = [];
  const norm = identifier.trim().toLowerCase();
  if (norm) keys.push(`ident:${norm}`);
  if (userId) keys.push(`id:${userId}`);
  return keys;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly prisma: PrismaService,
    private readonly password: PasswordService,
    private readonly jwt: JwtService,
    private readonly ipSecurity: IpSecurityService,
    @Optional() private readonly securityPolicy?: SecurityPolicyService,
  ) {}

  // ---- Public API ----

  async login(identifier: string, plainPassword: string, ctx: { ip?: string; ua?: string }) {
    const user = await this.users.findByLoginIdentifier(identifier);
    const lockKeys = loginLockKeys(identifier, user?.id);
    const lockState = this.ipSecurity.checkAccountLoginLock?.(lockKeys);
    if (lockState?.locked) {
      throw new ForbiddenException({
        statusCode: 403,
        errorCode: 'ACCOUNT_TEMPORARILY_LOCKED',
        message: 'ACCOUNT_TEMPORARILY_LOCKED',
        retryAfterSeconds: lockState.retryAfterSeconds,
      });
    }

    if (!user) {
      const outcome = this.ipSecurity.recordLoginAttemptFailure
        ? await this.ipSecurity.recordLoginAttemptFailure({
            ipAddress: ctx.ip ?? '127.0.0.1',
            identifier,
          })
        : {
            accountLocked: false,
            retryAfterSeconds: 0,
            ipBlocked: await this.ipSecurity.recordFailedLogin(ctx.ip ?? '127.0.0.1', identifier),
          };
      if (outcome.ipBlocked) {
        throw new ForbiddenException('IP_BLOCKED');
      }
      if (outcome.accountLocked) {
        throw new ForbiddenException({
          statusCode: 403,
          errorCode: 'ACCOUNT_TEMPORARILY_LOCKED',
          message: 'ACCOUNT_TEMPORARILY_LOCKED',
          retryAfterSeconds: outcome.retryAfterSeconds,
        });
      }
      throw new UnauthorizedException('Invalid credentials');
    }
    if (user.isActive) {
      if (
        user.employeeId &&
        user.employeeExitDate &&
        isActiveWorkStatus(user.employeeWorkStatus) &&
        isDueEffectiveDateVn(user.employeeExitDate)
      ) {
        const outcome = await reconcileDueScheduledExitForEmployee(this.prisma, user.employeeId);
        if (outcome.activated) throw new ForbiddenException('ACCOUNT_DISABLED');
      } else if (user.employeeExitDate === undefined) {
        const outcome = await reconcileDueScheduledExitForUser(this.prisma, user.id);
        if (outcome?.activated) throw new ForbiddenException('ACCOUNT_DISABLED');
      }
    }
    if (!user.isActive) throw new ForbiddenException('ACCOUNT_DISABLED');

    // Never enforce password complexity rules on login so existing accounts are never locked out.
    const ok = await this.password.verify(user.passwordHash, plainPassword);
    if (!ok) {
      const outcome = this.ipSecurity.recordLoginAttemptFailure
        ? await this.ipSecurity.recordLoginAttemptFailure({
            ipAddress: ctx.ip ?? '127.0.0.1',
            identifier,
            accountId: user.id,
          })
        : {
            accountLocked: false,
            retryAfterSeconds: 0,
            ipBlocked: await this.ipSecurity.recordFailedLogin(ctx.ip ?? '127.0.0.1', identifier),
          };
      if (outcome.ipBlocked) throw new ForbiddenException('IP_BLOCKED');
      if (outcome.accountLocked) {
        throw new ForbiddenException({
          statusCode: 403,
          errorCode: 'ACCOUNT_TEMPORARILY_LOCKED',
          message: 'ACCOUNT_TEMPORARILY_LOCKED',
          retryAfterSeconds: outcome.retryAfterSeconds,
        });
      }
      throw new UnauthorizedException('Invalid credentials');
    }

    this.ipSecurity.clearAccountLoginFailures?.(lockKeys);

    const activated = await this.prisma.user.updateMany({
      where: { id: user.id, isActive: true },
      data: { lastLoginAt: new Date() },
    });
    if (!activated.count) throw new ForbiddenException('ACCOUNT_DISABLED');
    await this.audit(user.id, 'LOGIN', 'User', user.id, ctx);

    return this.issueTokens(user, ctx);
  }

  async refresh(refreshToken: string, ctx: { ip?: string; ua?: string }) {
    let payload: RefreshPayload;
    try {
      payload = await this.jwt.verifyAsync<RefreshPayload>(refreshToken, {
        secret: process.env.JWT_REFRESH_SECRET,
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const tokenHash = this.sha256(refreshToken);
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
    const now = new Date();

    // Reuse / unknown token detection: signature valid but token not in store (already rotated)
    if (!stored) {
      await this.revokeAllForUser(payload.sub);
      throw new ForbiddenException('Refresh token reuse detected');
    }
    if (stored.revokedAt) {
      await this.revokeAllForUser(stored.userId);
      throw new ForbiddenException('Refresh token reuse detected');
    }
    if (stored.expiresAt < now) {
      throw new UnauthorizedException('Refresh token expired');
    }

    const sessionPolicy = await this.loadSessionPolicy();
    if (sessionPolicy.idleTimeoutMinutes > 0) {
      const lastRef = stored.lastActivityAt ?? stored.createdAt;
      if (now.getTime() - lastRef.getTime() > sessionPolicy.idleTimeoutMinutes * 60_000) {
        await this.prisma.refreshToken.update({
          where: { id: stored.id },
          data: { revokedAt: now },
        });
        throw new UnauthorizedException('Phiên đăng nhập đã hết hạn do không thao tác');
      }
    }

    // Rotate: revoke the used token, issue a new pair.
    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: now },
    });

    const user = await this.users.findById(stored.userId);
    if (!user || !user.isActive) throw new UnauthorizedException();
    if (
      user.employeeId &&
      user.employeeExitDate &&
      isActiveWorkStatus(user.employeeWorkStatus) &&
      isDueEffectiveDateVn(user.employeeExitDate)
    ) {
      const outcome = await reconcileDueScheduledExitForEmployee(this.prisma, user.employeeId);
      if (outcome.activated) throw new UnauthorizedException();
    } else if (user.employeeExitDate === undefined) {
      const outcome = await reconcileDueScheduledExitForUser(this.prisma, user.id);
      if (outcome?.activated) throw new UnauthorizedException();
    }

    return this.issueTokens(user, ctx, sessionPolicy);
  }

  async logout(refreshToken: string, userId: string, ctx: { ip?: string; ua?: string }) {
    const tokenHash = this.sha256(refreshToken);
    await this.prisma.refreshToken.updateMany({
      // A valid access token must never be able to revoke a different user's
      // refresh session when that token value is supplied by a malicious client.
      where: { tokenHash, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit(userId, 'LOGOUT', 'User', userId, ctx);
    return { success: true };
  }

  async me(userId: string) {
    const user = await this.users.findById(userId);
    if (!user) throw new UnauthorizedException();
    return this.buildAuthUser(user);
  }

  async getPasswordRequirements(): Promise<PasswordRequirementsResponse> {
    if (this.securityPolicy) {
      return this.securityPolicy.getPasswordRequirements();
    }
    return {
      minLength: DEFAULT_PASSWORD_POLICY.minLength,
      requireUppercase: DEFAULT_PASSWORD_POLICY.requireUppercase,
      requireLowercase: DEFAULT_PASSWORD_POLICY.requireLowercase,
      requireNumbers: DEFAULT_PASSWORD_POLICY.requireNumbers,
      requireSpecialChars: DEFAULT_PASSWORD_POLICY.requireSpecialChars,
      passwordMaxAgeDays: DEFAULT_PASSWORD_POLICY.passwordMaxAgeDays,
    };
  }

  // ---- Internals ----

  private async loadSessionPolicy(): Promise<SessionPolicyConfig> {
    if (!this.securityPolicy) {
      return { ...DEFAULT_SESSION_POLICY };
    }
    return this.securityPolicy.getSessionPolicyRaw();
  }

  private async issueTokens(
    user: ResolvedUser,
    ctx: { ip?: string; ua?: string },
    preloadedPolicy?: SessionPolicyConfig,
  ) {
    const sessionPolicy = preloadedPolicy ?? (await this.loadSessionPolicy());
    const sessionId = randomUUID();
    const now = new Date();

    const accessPayload: AccessTokenPayload = {
      sub: user.id,
      email: user.email,
      roles: user.roles,
      permissions: user.permissions,
      permissionScopes: user.permissionScopes,
      employeeId: user.employeeId,
      isSuperAdmin: user.isSuperAdmin,
      sid: sessionId,
    };

    const accessToken = await this.jwt.signAsync(accessPayload, {
      secret: process.env.JWT_ACCESS_SECRET,
      expiresIn: sessionPolicy.accessTokenTtlMinutes * 60,
    });

    const refreshToken = await this.jwt.signAsync(
      { sub: user.id, sid: sessionId },
      {
        secret: process.env.JWT_REFRESH_SECRET,
        expiresIn: sessionPolicy.refreshTokenTtlDays * 86_400,
      },
    );

    const decoded = this.jwt.decode(refreshToken) as { exp?: number } | null;
    const expiresAt = decoded?.exp
      ? new Date(decoded.exp * 1000)
      : new Date(now.getTime() + sessionPolicy.refreshTokenTtlDays * 86_400_000);

    await this.prisma.refreshToken.create({
      data: {
        id: sessionId,
        userId: user.id,
        tokenHash: this.sha256(refreshToken),
        expiresAt,
        lastActivityAt: now,
        deviceInfo: ctx.ua,
        ip: ctx.ip,
      },
    });

    if (sessionPolicy.maxConcurrentSessions > 0) {
      await this.enforceConcurrentSessionLimit(
        user.id,
        sessionId,
        sessionPolicy.maxConcurrentSessions,
        now,
      );
    }

    return { accessToken, refreshToken, user: await this.buildAuthUser(user) };
  }

  private async enforceConcurrentSessionLimit(
    userId: string,
    keepSessionId: string,
    maxConcurrentSessions: number,
    now: Date,
  ) {
    const activeSessions = await this.prisma.refreshToken.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: [{ lastActivityAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
      select: { id: true },
    });

    const excessCount = activeSessions.length - maxConcurrentSessions;
    if (excessCount <= 0) return;

    const revocableIds = activeSessions
      .filter((item) => item.id !== keepSessionId)
      .slice(0, excessCount)
      .map((item) => item.id);

    if (revocableIds.length > 0) {
      await this.prisma.refreshToken.updateMany({
        where: { id: { in: revocableIds }, revokedAt: null },
        data: { revokedAt: now },
      });
    }
  }

  private async revokeAllForUser(userId: string) {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async buildAuthUser(user: ResolvedUser) {
    const hints = this.securityPolicy
      ? await this.securityPolicy.getAuthPolicyHints()
      : {
          idleTimeoutMinutes: DEFAULT_SESSION_POLICY.idleTimeoutMinutes,
          passwordMaxAgeDays: DEFAULT_PASSWORD_POLICY.passwordMaxAgeDays,
        };
    return {
      ...this.toAuthUser(user),
      sessionPolicy: { idleTimeoutMinutes: hints.idleTimeoutMinutes },
      passwordExpired: isPasswordExpired(user.passwordChangedAt, hints.passwordMaxAgeDays),
    };
  }

  private toAuthUser(user: ResolvedUser) {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarPortraitUrl ?? user.avatarUrl,
      avatarPortraitUrl: user.avatarPortraitUrl,
      avatarCropUrl: user.avatarCropUrl,
      roles: user.roles,
      permissions: user.permissions,
      permissionScopes: user.permissionScopes,
      employeeId: user.employeeId,
      mustChangePassword: user.mustChangePassword,
      isSuperAdmin: user.isSuperAdmin,
    };
  }

  private sha256(value: string) {
    return createHash('sha256').update(value).digest('hex');
  }

  private async audit(
    actorId: string,
    action: 'LOGIN' | 'LOGOUT',
    entity: string,
    entityId: string,
    ctx: { ip?: string; ua?: string },
  ) {
    await this.prisma.auditLog.create({
      data: { actorId, action, entity, entityId, ip: ctx.ip, userAgent: ctx.ua },
    });
  }
}
