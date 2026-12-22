import { vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { createHash } from 'node:crypto';
import { RequestUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuthController } from '../auth/auth.controller';
import { AuthService } from '../auth/auth.service';
import { DashboardService } from '../dashboard/dashboard.service';
import {
  ChangeMyPasswordDto,
  CreateUserAccountDto,
  ResetUserPasswordDto,
} from '../users/dto/user-account.dto';
import { ResolvedUser, UsersService } from '../users/users.service';
import {
  ListActiveSessionsQueryDto,
  UpdatePasswordPolicyDto,
  UpdateSessionPolicySettingsDto,
} from './dto/security-policy.dto';
import {
  assertValidPassword,
  DEFAULT_PASSWORD_POLICY,
  DEFAULT_SESSION_POLICY,
  isPasswordExpired,
} from './password-policy.validator';
import { SecurityPolicyService } from './security-policy.service';
import { SecurityController } from './security.controller';

const adminAllUser: RequestUser = {
  id: 'u-admin',
  email: 'admin@demo.local',
  roles: ['admin'],
  permissions: ['security:read', 'security:update'],
  permissionScopes: { 'security:read': 'ALL', 'security:update': 'ALL' },
  isSuperAdmin: false,
  sessionId: 'sess-admin-current',
};

const superAdminUser: RequestUser = {
  id: 'u-super',
  email: 'super@demo.local',
  roles: ['owner'],
  permissions: [],
  permissionScopes: {},
  isSuperAdmin: true,
  sessionId: 'sess-super-current',
};

const nonAdminSecurityAllUser: RequestUser = {
  id: 'u-sec-ops',
  email: 'secops@demo.local',
  roles: ['manager'],
  permissions: ['security:read', 'security:update'],
  permissionScopes: { 'security:read': 'ALL', 'security:update': 'ALL' },
  isSuperAdmin: false,
  sessionId: 'sess-mgr-current',
};

const managerReadOnlyUser: RequestUser = {
  id: 'u-mgr',
  email: 'mgr@demo.local',
  roles: ['manager'],
  permissions: ['security:read'],
  permissionScopes: { 'security:read': 'ALL' },
  isSuperAdmin: false,
};

const branchScopedUser: RequestUser = {
  id: 'u-branch',
  email: 'branch@demo.local',
  roles: ['branch_mgr'],
  permissions: ['security:read', 'security:update'],
  permissionScopes: { 'security:read': 'BRANCH', 'security:update': 'BRANCH' },
  isSuperAdmin: false,
};

const hrNoSecPermUser: RequestUser = {
  id: 'u-hr',
  email: 'hr@demo.local',
  roles: ['hr'],
  permissions: ['employee:read'],
  permissionScopes: { 'employee:read': 'ALL' },
  isSuperAdmin: false,
};

const employeeSelfUser: RequestUser = {
  id: 'u-emp',
  email: 'emp@demo.local',
  employeeId: 'emp-1',
  roles: ['employee'],
  permissions: ['attendance:read'],
  permissionScopes: { 'attendance:read': 'SELF' },
  isSuperAdmin: false,
};

function makePolicyRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'default',
    accessTokenTtlMinutes: DEFAULT_SESSION_POLICY.accessTokenTtlMinutes,
    refreshTokenTtlDays: DEFAULT_SESSION_POLICY.refreshTokenTtlDays,
    idleTimeoutMinutes: DEFAULT_SESSION_POLICY.idleTimeoutMinutes,
    maxConcurrentSessions: DEFAULT_SESSION_POLICY.maxConcurrentSessions,
    passwordMinLength: DEFAULT_PASSWORD_POLICY.minLength,
    passwordRequireUppercase: DEFAULT_PASSWORD_POLICY.requireUppercase,
    passwordRequireLowercase: DEFAULT_PASSWORD_POLICY.requireLowercase,
    passwordRequireNumbers: DEFAULT_PASSWORD_POLICY.requireNumbers,
    passwordRequireSpecial: DEFAULT_PASSWORD_POLICY.requireSpecialChars,
    passwordMaxAgeDays: DEFAULT_PASSWORD_POLICY.passwordMaxAgeDays,
    forceChangeOnFirstLogin: DEFAULT_PASSWORD_POLICY.forceChangeOnFirstLogin,
    forceChangeOnAdminReset: DEFAULT_PASSWORD_POLICY.forceChangeOnAdminReset,
    updatedById: null,
    createdAt: new Date('2026-12-05T00:00:00.000Z'),
    updatedAt: new Date('2026-12-05T00:00:00.000Z'),
    ...overrides,
  };
}

describe('Settings Phase 3 Stage 1 — SecurityController RBAC & Scope ALL', () => {
  function createController() {
    const policy = {
      getSessionSettings: vi.fn().mockResolvedValue({ ...DEFAULT_SESSION_POLICY }),
      updateSessionSettings: vi.fn().mockResolvedValue({ ...DEFAULT_SESSION_POLICY }),
      resolveCurrentSessionId: vi.fn(async (sid?: string | null) => sid ?? null),
      listActiveSessions: vi
        .fn()
        .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 0 }),
      revokeSession: vi.fn().mockResolvedValue({ success: true, id: 's1', alreadyRevoked: false }),
      revokeAllSessions: vi.fn().mockResolvedValue({ success: true, revokedCount: 2 }),
      getPasswordPolicy: vi.fn().mockResolvedValue({ ...DEFAULT_PASSWORD_POLICY }),
      updatePasswordPolicy: vi.fn().mockResolvedValue({ ...DEFAULT_PASSWORD_POLICY }),
    };
    const controller = new SecurityController(
      {} as never,
      policy as unknown as SecurityPolicyService,
    );
    return { controller, policy };
  }

  it('blocks BRANCH, HR, and Employee with 403 Forbidden across all session & password policy routes', async () => {
    const { controller } = createController();
    for (const denied of [branchScopedUser, hrNoSecPermUser, employeeSelfUser]) {
      expect(() => controller.getSessionSettings(denied)).toThrow(ForbiddenException);
      expect(() => controller.updateSessionSettings({}, denied)).toThrow(ForbiddenException);
      await expect(controller.listActiveSessions({}, denied)).rejects.toThrow(ForbiddenException);
      expect(() => controller.revokeSession('s1', denied)).toThrow(ForbiddenException);
      await expect(controller.revokeAllSessions({}, denied)).rejects.toThrow(ForbiddenException);
      expect(() => controller.getPasswordPolicy(denied)).toThrow(ForbiddenException);
      expect(() => controller.updatePasswordPolicy({}, denied)).toThrow(ForbiddenException);
    }
  });

  it('allows read-only manager on GET but blocks PUT/DELETE/POST, and enforces isAdminUser on revoke-all', async () => {
    const { controller, policy } = createController();

    await controller.getSessionSettings(managerReadOnlyUser);
    await controller.listActiveSessions({}, managerReadOnlyUser);
    await controller.getPasswordPolicy(managerReadOnlyUser);

    expect(() =>
      controller.updateSessionSettings({ idleTimeoutMinutes: 30 }, managerReadOnlyUser),
    ).toThrow(ForbiddenException);
    expect(() => controller.revokeSession('s1', managerReadOnlyUser)).toThrow(ForbiddenException);
    await expect(controller.revokeAllSessions({}, managerReadOnlyUser)).rejects.toThrow(
      ForbiddenException,
    );
    expect(() => controller.updatePasswordPolicy({ minLength: 10 }, managerReadOnlyUser)).toThrow(
      ForbiddenException,
    );

    // Non-admin with security:update ALL can update settings, but cannot call revoke-all
    await controller.updateSessionSettings({ idleTimeoutMinutes: 30 }, nonAdminSecurityAllUser);
    await expect(controller.revokeAllSessions({}, nonAdminSecurityAllUser)).rejects.toThrow(
      ForbiddenException,
    );

    // Admin and SuperAdmin pass revoke-all
    await controller.revokeAllSessions({}, adminAllUser);
    await controller.revokeAllSessions({}, superAdminUser);
    expect(policy.revokeAllSessions).toHaveBeenCalledTimes(2);
  });
});

describe('Settings Phase 3 Stage 1 — DTO Validation', () => {
  it('validates UpdateSessionPolicySettingsDto boundaries and rejects idleTimeoutMinutes in 1..4', async () => {
    const validZero = plainToInstance(UpdateSessionPolicySettingsDto, {
      accessTokenTtlMinutes: 15,
      refreshTokenTtlDays: 7,
      idleTimeoutMinutes: 0,
      maxConcurrentSessions: 0,
    });
    expect(await validate(validZero)).toHaveLength(0);

    const validBoundary = plainToInstance(UpdateSessionPolicySettingsDto, {
      accessTokenTtlMinutes: 5,
      refreshTokenTtlDays: 90,
      idleTimeoutMinutes: 5,
      maxConcurrentSessions: 20,
    });
    expect(await validate(validBoundary)).toHaveLength(0);

    const invalidIdle = plainToInstance(UpdateSessionPolicySettingsDto, {
      idleTimeoutMinutes: 3,
    });
    const idleErrors = await validate(invalidIdle);
    expect(idleErrors.length).toBeGreaterThan(0);
    expect(Object.values(idleErrors[0].constraints ?? {}).join(' ')).toContain('0 (tắt)');

    const invalidBounds = plainToInstance(UpdateSessionPolicySettingsDto, {
      accessTokenTtlMinutes: 4,
      refreshTokenTtlDays: 91,
      idleTimeoutMinutes: -5,
      maxConcurrentSessions: 21,
    });
    expect((await validate(invalidBounds)).length).toBe(4);
  });

  it('validates UpdatePasswordPolicyDto and allows minLength=6 on account password DTOs', async () => {
    const validPolicy = plainToInstance(UpdatePasswordPolicyDto, {
      minLength: 6,
      requireUppercase: true,
      passwordMaxAgeDays: 90,
      forceChangeOnFirstLogin: true,
    });
    expect(await validate(validPolicy)).toHaveLength(0);

    const invalidPolicy = plainToInstance(UpdatePasswordPolicyDto, {
      minLength: 5,
      passwordMaxAgeDays: 400,
    });
    expect((await validate(invalidPolicy)).length).toBe(2);

    // 6-char passwords pass DTO floor so dynamic policy minLength=6 works end-to-end
    const createDto = plainToInstance(CreateUserAccountDto, {
      username: 'qa.user',
      email: 'qa@demo.local',
      fullName: 'QA User',
      password: 'abc123',
      roleIds: ['role-1'],
      currentPassword: 'AdminPassword1!',
    });
    expect(await validate(createDto)).toHaveLength(0);

    const changeDto = plainToInstance(ChangeMyPasswordDto, {
      currentPassword: 'oldpassword',
      newPassword: 'abc123',
    });
    expect(await validate(changeDto)).toHaveLength(0);

    const resetDto = plainToInstance(ResetUserPasswordDto, {
      password: 'abc123',
      currentPassword: 'AdminPassword1!',
    });
    expect(await validate(resetDto)).toHaveLength(0);
  });
});

describe('Settings Phase 3 Stage 1 — SecurityPolicyService (Sessions & Password Policy)', () => {
  function createHarness(initialRow = makePolicyRow()) {
    let row = { ...initialRow };
    const sessions = [
      {
        id: 'sess-admin-current',
        userId: 'u-admin',
        tokenHash: 'secret-hash-must-never-leak',
        deviceInfo: 'Chrome/130',
        ip: '127.0.0.1',
        createdAt: new Date('2026-12-05T08:00:00.000Z'),
        lastActivityAt: new Date('2026-12-05T09:30:00.000Z'),
        expiresAt: new Date('2099-12-12T08:00:00.000Z'),
        revokedAt: null as Date | null,
        user: {
          username: 'admin',
          email: 'admin@nexus.local',
          fullName: 'Chủ cửa hàng',
          employee: { employeeNo: 'ADMIN-001', fullName: 'Chủ cửa hàng' },
          roles: [{ role: { code: 'admin' } }],
        },
      },
      {
        id: 'sess-emp-1',
        userId: 'u-emp',
        tokenHash: 'secret-hash-emp',
        deviceInfo: 'Safari Mobile',
        ip: '10.0.0.5',
        createdAt: new Date('2026-12-05T07:00:00.000Z'),
        lastActivityAt: new Date('2026-12-05T08:00:00.000Z'),
        expiresAt: new Date('2099-12-12T07:00:00.000Z'),
        revokedAt: null as Date | null,
        user: {
          username: 'nv01',
          email: 'nv01@nexus.local',
          fullName: 'Nguyễn Văn A',
          employee: { employeeNo: 'NV0001', fullName: 'Nguyễn Văn A' },
          roles: [{ role: { code: 'employee' } }],
        },
      },
    ];

    const prisma = {
      securityPolicySettings: {
        upsert: vi.fn(async () => ({ ...row })),
        findUnique: vi.fn(async () => ({ ...row })),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          row = { ...row, ...data, updatedAt: new Date('2026-12-05T10:00:00.000Z') };
          return { ...row };
        }),
      },
      refreshToken: {
        count: vi.fn(async () => sessions.filter((s) => !s.revokedAt).length),
        findMany: vi.fn(
          async (args: { distinct?: string[]; skip?: number; take?: number } = {}) => {
            const { distinct, skip = 0, take } = args;
            const active = sessions.filter((s) => !s.revokedAt);
            if (distinct?.includes('userId')) {
              return [...new Set(active.map((s) => s.userId))].map((userId) => ({ userId }));
            }
            return active
              .slice(skip, take === undefined ? undefined : skip + take)
              .map(({ tokenHash: _omit, ...safe }) => safe);
          },
        ),
        findUnique: vi.fn(async ({ where }: { where: { id?: string; tokenHash?: string } }) => {
          if (where.id) return sessions.find((s) => s.id === where.id) ?? null;
          if (where.tokenHash) return sessions.find((s) => s.tokenHash === where.tokenHash) ?? null;
          return null;
        }),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: { revokedAt: Date } }) => {
            const target = sessions.find((s) => s.id === where.id);
            if (target) target.revokedAt = data.revokedAt;
            return target;
          },
        ),
        updateMany: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { id?: { not?: string }; userId?: string };
            data: { revokedAt: Date };
          }) => {
            let count = 0;
            for (const s of sessions) {
              if (s.revokedAt) continue;
              if (where.userId && s.userId !== where.userId) continue;
              if (where.id?.not && s.id === where.id.not) continue;
              s.revokedAt = data.revokedAt;
              count += 1;
            }
            return { count };
          },
        ),
      },
      user: {
        findFirst: vi.fn(),
      },
    };
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const service = new SecurityPolicyService(prisma as unknown as PrismaService, audit as never);
    return { service, prisma, audit, sessions };
  }

  it('returns safe defaults, applies partial updates, audits only on real change, and never revokes active sessions', async () => {
    const { service, prisma, audit, sessions } = createHarness();

    const defaults = await service.getSessionSettings();
    expect(defaults).toMatchObject({
      accessTokenTtlMinutes: 15,
      refreshTokenTtlDays: 7,
      idleTimeoutMinutes: 0,
      maxConcurrentSessions: 0,
      activeSessionCount: 2,
      activeUserCount: 2,
    });

    // Reject idleTimeoutMinutes = 3 defensively in service too
    await expect(
      service.updateSessionSettings({ idleTimeoutMinutes: 3 }, { actorId: 'u-admin' }),
    ).rejects.toThrow(BadRequestException);

    // Partial update
    const updated = await service.updateSessionSettings(
      { idleTimeoutMinutes: 30, maxConcurrentSessions: 3 },
      { actorId: 'u-admin', ip: '127.0.0.1' },
    );
    expect(updated).toMatchObject({
      accessTokenTtlMinutes: 15,
      refreshTokenTtlDays: 7,
      idleTimeoutMinutes: 30,
      maxConcurrentSessions: 3,
      activeSessionCount: 2,
    });
    expect(sessions.every((s) => s.revokedAt === null)).toBe(true);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'UPDATE',
        entity: 'SessionPolicySettings',
        entityId: 'default',
        before: DEFAULT_SESSION_POLICY,
        after: {
          accessTokenTtlMinutes: 15,
          refreshTokenTtlDays: 7,
          idleTimeoutMinutes: 30,
          maxConcurrentSessions: 3,
        },
      }),
    );

    // No-op update does not touch DB or AuditLog
    await service.updateSessionSettings({ idleTimeoutMinutes: 30 }, { actorId: 'u-admin' });
    expect(prisma.securityPolicySettings.update).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('lists active sessions safely with isCurrentSession, revokes single idempotently, and preserves current admin session on revoke-all', async () => {
    const { service, prisma, audit, sessions } = createHarness();

    const list = await service.listActiveSessions({}, 'sess-admin-current');
    expect(list.total).toBe(2);
    expect(list.items[0]).toMatchObject({
      id: 'sess-admin-current',
      employeeCode: 'ADMIN-001',
      isCurrentSession: true,
    });
    expect(list.items[1]).toMatchObject({
      id: 'sess-emp-1',
      employeeCode: 'NV0001',
      isCurrentSession: false,
    });
    // Ensure tokenHash is never exposed
    for (const item of list.items) {
      expect((item as unknown as Record<string, unknown>).tokenHash).toBeUndefined();
    }

    // Revoke non-existent -> 404
    await expect(service.revokeSession('missing', { actorId: 'u-admin' })).rejects.toThrow(
      NotFoundException,
    );

    // Revoke single -> ok, second call -> idempotent alreadyRevoked
    const firstRevoke = await service.revokeSession('sess-emp-1', { actorId: 'u-admin' });
    expect(firstRevoke).toEqual({ success: true, id: 'sess-emp-1', alreadyRevoked: false });
    const secondRevoke = await service.revokeSession('sess-emp-1', { actorId: 'u-admin' });
    expect(secondRevoke).toEqual({ success: true, id: 'sess-emp-1', alreadyRevoked: true });
    expect(audit.record).toHaveBeenCalledTimes(1);

    // Re-activate emp session for revoke-all test
    sessions[1].revokedAt = null;

    // Optional adminPassword check rejects wrong password
    const adminHash = await argon2.hash('CorrectAdmin#1', { type: argon2.argon2id });
    prisma.user.findFirst.mockResolvedValue({ passwordHash: adminHash });
    await expect(
      service.revokeAllSessions(
        { adminPassword: 'WrongPassword' },
        'u-admin',
        'sess-admin-current',
        { actorId: 'u-admin' },
      ),
    ).rejects.toThrow(BadRequestException);

    // Revoke all with default keepCurrentSession=true preserves admin's session
    const revokeAllRes = await service.revokeAllSessions(
      { adminPassword: 'CorrectAdmin#1' },
      'u-admin',
      'sess-admin-current',
      { actorId: 'u-admin' },
    );
    expect(revokeAllRes).toEqual({ success: true, revokedCount: 1 });
    expect(sessions[0].revokedAt).toBeNull(); // Admin's current session preserved!
    expect(sessions[1].revokedAt).not.toBeNull(); // Employee session revoked
  });

  it('paginates active sessions with default page size 20, total count, stable order and the same filter', async () => {
    const { service, prisma, sessions } = createHarness();
    const template = sessions[1];
    for (let i = 2; i <= 44; i += 1) {
      sessions.push({ ...template, id: `sess-emp-${i}`, tokenHash: `secret-hash-emp-${i}` });
    }

    const first = await service.listActiveSessions({}, 'sess-admin-current');
    expect(first).toMatchObject({ total: 45, page: 1, pageSize: 20, totalPages: 3 });
    expect(first.items).toHaveLength(20);

    const second = await service.listActiveSessions({ page: 2 });
    const third = await service.listActiveSessions({ page: 3 });
    expect(third.items).toHaveLength(5);
    const ids = [first, second, third].flatMap((res) => res.items.map((item) => item.id));
    expect(new Set(ids).size).toBe(45);

    const beyond = await service.listActiveSessions({ page: 4 });
    expect(beyond).toMatchObject({ items: [], total: 45, page: 4, totalPages: 3 });

    await service.listActiveSessions({ page: 2, pageSize: 10, search: 'safari', userId: 'u-emp' });
    const args = prisma.refreshToken.findMany.mock.lastCall?.[0] as unknown as {
      where: Record<string, unknown>;
      orderBy: unknown[];
    };
    expect(args).toMatchObject({ skip: 10, take: 10, where: { userId: 'u-emp', revokedAt: null } });
    expect(args.where.OR).toEqual(
      expect.arrayContaining([{ deviceInfo: { contains: 'safari', mode: 'insensitive' } }]),
    );
    expect(args.orderBy.at(-1)).toEqual({ id: 'desc' });
    expect(prisma.refreshToken.count).toHaveBeenLastCalledWith({ where: args.where });
  });

  it('validates page and pageSize query params', async () => {
    const check = (query: Record<string, string>) =>
      validate(plainToInstance(ListActiveSessionsQueryDto, query));
    expect(await check({})).toHaveLength(0);
    expect(await check({ page: '2', pageSize: '100' })).toHaveLength(0);
    const invalid: Record<string, string>[] = [
      { page: '0' },
      { page: 'x' },
      { pageSize: '0' },
      { pageSize: '101' },
    ];
    for (const bad of invalid) {
      expect(await check(bad)).toHaveLength(1);
    }
  });

  it('updates password policy partially, audits only on real change, and exposes public-to-auth requirements', async () => {
    const { service, audit } = createHarness();

    const initial = await service.getPasswordPolicy();
    expect(initial).toMatchObject(DEFAULT_PASSWORD_POLICY);

    const updated = await service.updatePasswordPolicy(
      {
        minLength: 10,
        requireUppercase: true,
        requireNumbers: true,
        requireSpecialChars: true,
        passwordMaxAgeDays: 90,
        forceChangeOnFirstLogin: true,
      },
      { actorId: 'u-admin' },
    );
    expect(updated).toMatchObject({
      minLength: 10,
      requireUppercase: true,
      requireLowercase: false,
      requireNumbers: true,
      requireSpecialChars: true,
      passwordMaxAgeDays: 90,
      forceChangeOnFirstLogin: true,
      forceChangeOnAdminReset: false,
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'UPDATE',
        entity: 'PasswordPolicySettings',
        entityId: 'default',
      }),
    );

    const reqs = await service.getPasswordRequirements();
    expect(reqs).toEqual({
      minLength: 10,
      requireUppercase: true,
      requireLowercase: false,
      requireNumbers: true,
      requireSpecialChars: true,
      passwordMaxAgeDays: 90,
    });
  });
});

describe('Settings Phase 3 Stage 1 — AuthService (FIFO Max Sessions, Idle Timeout, Safe Legacy Login, /me Hints)', () => {
  function createAuthHarness(
    policyOverrides: {
      session?: Partial<typeof DEFAULT_SESSION_POLICY>;
      password?: Partial<typeof DEFAULT_PASSWORD_POLICY>;
      passwordChangedAt?: Date | null;
    } = {},
  ) {
    const sessionPolicy = { ...DEFAULT_SESSION_POLICY, ...policyOverrides.session };
    const passwordPolicy = { ...DEFAULT_PASSWORD_POLICY, ...policyOverrides.password };

    const activeUser: ResolvedUser = {
      id: 'u-qa',
      email: 'qa@nexus.local',
      fullName: 'QA User',
      avatarUrl: null,
      passwordHash: 'argon-hash',
      isActive: true,
      mustChangePassword: false,
      passwordChangedAt:
        policyOverrides.passwordChangedAt !== undefined
          ? policyOverrides.passwordChangedAt
          : new Date(),
      roles: ['employee'],
      permissions: ['attendance:read'],
      permissionScopes: { 'attendance:read': 'SELF' },
      branchAssignments: [],
      employeeId: 'emp-qa',
      isSuperAdmin: false,
    };

    const storedTokens: Array<{
      id: string;
      userId: string;
      tokenHash: string;
      expiresAt: Date;
      createdAt: Date;
      lastActivityAt: Date | null;
      revokedAt: Date | null;
    }> = [];

    let seq = 0;
    const prisma = {
      user: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      refreshToken: {
        create: vi.fn(async ({ data }: { data: (typeof storedTokens)[number] }) => {
          const rec = {
            ...data,
            createdAt: new Date(Date.now() + seq * 1000),
            lastActivityAt: data.lastActivityAt ?? new Date(Date.now() + seq * 1000),
            revokedAt: null,
          };
          seq += 1;
          storedTokens.push(rec);
          return rec;
        }),
        findMany: vi.fn(async ({ where }: { where: { userId: string } }) =>
          storedTokens
            .filter((t) => t.userId === where.userId && !t.revokedAt)
            .sort((a, b) => (a.lastActivityAt?.getTime() ?? 0) - (b.lastActivityAt?.getTime() ?? 0))
            .map((t) => ({ id: t.id })),
        ),
        findUnique: vi.fn(
          async ({ where }: { where: { tokenHash: string } }) =>
            storedTokens.find((t) => t.tokenHash === where.tokenHash) ?? null,
        ),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: { revokedAt: Date } }) => {
            const found = storedTokens.find((t) => t.id === where.id);
            if (found) found.revokedAt = data.revokedAt;
            return found;
          },
        ),
        updateMany: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { id?: { in: string[] }; userId?: string };
            data: { revokedAt: Date };
          }) => {
            let count = 0;
            for (const t of storedTokens) {
              if (t.revokedAt) continue;
              if (where.id?.in && !where.id.in.includes(t.id)) continue;
              if (where.userId && t.userId !== where.userId) continue;
              t.revokedAt = data.revokedAt;
              count += 1;
            }
            return { count };
          },
        ),
      },
    };

    const jwt = {
      signAsync: vi.fn(async (payload: Record<string, unknown>, opts: { expiresIn: number }) =>
        JSON.stringify({ payload, exp: Math.floor(Date.now() / 1000) + opts.expiresIn }),
      ),
      verifyAsync: vi.fn(async (token: string) => JSON.parse(token).payload),
      decode: vi.fn((token: string) => JSON.parse(token)),
    };

    const users = {
      findByLoginIdentifier: vi.fn().mockResolvedValue(activeUser),
      findById: vi.fn().mockResolvedValue(activeUser),
    };
    const passwordSvc = { verify: vi.fn().mockResolvedValue(true) };
    const ipSecurity = { recordFailedLogin: vi.fn().mockResolvedValue(false) };
    const securityPolicy = {
      getSessionPolicyRaw: vi.fn().mockResolvedValue(sessionPolicy),
      getPasswordPolicyRaw: vi.fn().mockResolvedValue(passwordPolicy),
      getPasswordRequirements: vi.fn().mockResolvedValue({
        minLength: passwordPolicy.minLength,
        requireUppercase: passwordPolicy.requireUppercase,
        requireLowercase: passwordPolicy.requireLowercase,
        requireNumbers: passwordPolicy.requireNumbers,
        requireSpecialChars: passwordPolicy.requireSpecialChars,
        passwordMaxAgeDays: passwordPolicy.passwordMaxAgeDays,
      }),
      getAuthPolicyHints: vi.fn().mockResolvedValue({
        idleTimeoutMinutes: sessionPolicy.idleTimeoutMinutes,
        passwordMaxAgeDays: passwordPolicy.passwordMaxAgeDays,
      }),
    };

    const service = new AuthService(
      users as never,
      prisma as never,
      passwordSvc as never,
      jwt as never,
      ipSecurity as never,
      securityPolicy as unknown as SecurityPolicyService,
    );

    return { service, prisma, jwt, storedTokens, securityPolicy };
  }

  it('enforces maxConcurrentSessions=2 by revoking oldest session FIFO without blocking the 3rd login', async () => {
    const { service, storedTokens } = createAuthHarness({
      session: { maxConcurrentSessions: 2, accessTokenTtlMinutes: 30, refreshTokenTtlDays: 14 },
    });

    const l1 = await service.login('qa@nexus.local', '123456', { ip: '127.0.0.1', ua: 'Device 1' });
    const l2 = await service.login('qa@nexus.local', '123456', { ip: '127.0.0.1', ua: 'Device 2' });
    const l3 = await service.login('qa@nexus.local', '123456', { ip: '127.0.0.1', ua: 'Device 3' });

    expect(l1.accessToken).toBeTruthy();
    expect(l2.accessToken).toBeTruthy();
    expect(l3.accessToken).toBeTruthy();
    expect(storedTokens).toHaveLength(3);
    expect(storedTokens[0].revokedAt).not.toBeNull(); // Oldest session revoked FIFO
    expect(storedTokens[1].revokedAt).toBeNull(); // Session 2 alive
    expect(storedTokens[2].revokedAt).toBeNull(); // Session 3 alive

    // Verify JWT carries sid claim
    const decodedAccess = JSON.parse(l3.accessToken);
    expect(decodedAccess.payload.sid).toBe(storedTokens[2].id);
  });

  it('enforces idleTimeoutMinutes on refresh when > 0, and skips idle check when = 0', async () => {
    // 1. idleTimeoutMinutes = 10 -> expired after 15 mins idle
    const hIdle = createAuthHarness({ session: { idleTimeoutMinutes: 10 } });
    const loginRes = await hIdle.service.login('qa@nexus.local', 'secret', { ip: '127.0.0.1' });
    // Simulate lastActivityAt = 15 minutes ago
    hIdle.storedTokens[0].lastActivityAt = new Date(Date.now() - 15 * 60_000);

    await expect(hIdle.service.refresh(loginRes.refreshToken, { ip: '127.0.0.1' })).rejects.toThrow(
      new UnauthorizedException('Phiên đăng nhập đã hết hạn do không thao tác'),
    );
    expect(hIdle.storedTokens[0].revokedAt).not.toBeNull();

    // 2. idleTimeoutMinutes = 0 -> allowed even if lastActivityAt was 48 hours ago
    const hDisabled = createAuthHarness({ session: { idleTimeoutMinutes: 0 } });
    const loginRes2 = await hDisabled.service.login('qa@nexus.local', 'secret', {
      ip: '127.0.0.1',
    });
    hDisabled.storedTokens[0].lastActivityAt = new Date(Date.now() - 48 * 3600_000);

    const refreshed = await hDisabled.service.refresh(loginRes2.refreshToken, { ip: '127.0.0.1' });
    expect(refreshed.accessToken).toBeTruthy();
    expect(refreshed.refreshToken).not.toBe(loginRes2.refreshToken);
  });

  it('never blocks legacy password login when strict password policy is enabled, and returns /me policy hints + passwordExpired', async () => {
    const oldDate = new Date(Date.now() - 45 * 86_400_000);
    const { service } = createAuthHarness({
      session: { idleTimeoutMinutes: 20 },
      password: {
        minLength: 12,
        requireUppercase: true,
        requireLowercase: true,
        requireNumbers: true,
        requireSpecialChars: true,
        passwordMaxAgeDays: 30,
      },
      passwordChangedAt: oldDate,
    });

    // Legacy user with weak '123456' password STILL logs in successfully!
    const login = await service.login('qa@nexus.local', '123456', { ip: '127.0.0.1' });
    expect(login.accessToken).toBeTruthy();

    const me = await service.me('u-qa');
    expect(me.sessionPolicy).toEqual({ idleTimeoutMinutes: 20 });
    expect(me.passwordExpired).toBe(true);

    // AuthController /auth/password-requirements returns requirements without permission guard
    const authController = new AuthController(service);
    const requirements = await authController.passwordRequirements();
    expect(requirements).toMatchObject({
      minLength: 12,
      requireUppercase: true,
      requireNumbers: true,
      requireSpecialChars: true,
      passwordMaxAgeDays: 30,
    });
  });
});

describe('Settings Phase 3 Stage 1 — PasswordPolicy Enforcement in UsersService', () => {
  it('validates complexity rules with clear Vietnamese message and handles password expiry math', () => {
    expect(() =>
      assertValidPassword('abc', {
        minLength: 10,
        requireUppercase: true,
        requireLowercase: true,
        requireNumbers: true,
        requireSpecialChars: true,
      }),
    ).toThrow(
      'Mật khẩu phải có ít nhất 10 ký tự, ít nhất 1 chữ in hoa, ít nhất 1 chữ số, ít nhất 1 ký tự đặc biệt',
    );

    expect(() =>
      assertValidPassword('StrongPass9!', {
        minLength: 10,
        requireUppercase: true,
        requireLowercase: true,
        requireNumbers: true,
        requireSpecialChars: true,
      }),
    ).not.toThrow();

    expect(isPasswordExpired(new Date(Date.now() - 10 * 86_400_000), 0)).toBe(false);
    expect(isPasswordExpired(new Date(Date.now() - 10 * 86_400_000), 30)).toBe(false);
    expect(isPasswordExpired(new Date(Date.now() - 31 * 86_400_000), 30)).toBe(true);
  });

  it('enforces policy on createAccount, resetPassword, and changeMyPassword with forceChange flags & passwordChangedAt', async () => {
    const currentHash = await argon2.hash('OldPass123!', { type: argon2.argon2id });
    const policy = {
      ...DEFAULT_PASSWORD_POLICY,
      minLength: 10,
      requireUppercase: true,
      requireNumbers: true,
      requireSpecialChars: true,
      forceChangeOnFirstLogin: true,
      forceChangeOnAdminReset: true,
    };

    const userUpdate = vi.fn().mockResolvedValue({});
    const userCreate = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'new-user',
      ...data,
      employee: null,
      roles: [{ role: { id: 'r1', code: 'employee', name: 'Nhân viên', description: null } }],
    }));

    const prisma = {
      user: {
        findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
          if (where.id === 'u-target') {
            return {
              id: 'u-target',
              username: 'target',
              email: 'target@demo.local',
              phone: null,
              fullName: 'Target',
              avatarUrl: null,
              avatarPortraitUrl: null,
              avatarCropUrl: null,
              passwordHash: currentHash,
              isActive: true,
              mustChangePassword: true,
              passwordChangedAt: new Date('2026-01-01T00:00:00.000Z'),
              roles: [],
              employee: null,
            };
          }
          return null;
        }),
        create: userCreate,
        update: userUpdate,
      },
      role: {
        findMany: vi.fn().mockResolvedValue([{ id: 'r1', code: 'employee', name: 'Nhân viên' }]),
      },
      refreshToken: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };

    const securityPolicy = {
      getPasswordPolicyRaw: vi.fn().mockResolvedValue(policy),
    };

    const usersService = new UsersService(
      prisma as unknown as PrismaService,
      { record: vi.fn() } as never,
      {} as never,
      undefined,
      securityPolicy as unknown as SecurityPolicyService,
    );

    // 1. Weak password rejected in createAccount
    await expect(
      usersService.createAccount(
        {
          username: 'new.qa',
          email: 'new.qa@demo.local',
          fullName: 'New QA',
          password: 'weakpassword',
          roleIds: ['r1'],
          currentPassword: 'AdminPassword1!',
        },
        { actorId: 'u-admin' },
      ),
    ).rejects.toThrow(BadRequestException);

    // 2. Strong password accepted in createAccount with forceChangeOnFirstLogin=true
    await usersService.createAccount(
      {
        username: 'new.qa',
        email: 'new.qa@demo.local',
        fullName: 'New QA',
        password: 'ValidPass123!',
        roleIds: ['r1'],
        currentPassword: 'AdminPassword1!',
      },
      { actorId: 'u-admin' },
    );
    expect(userCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          mustChangePassword: true,
          passwordChangedAt: expect.any(Date),
        }),
      }),
    );

    // 3. Weak password rejected in resetPassword; strong accepted with forceChangeOnAdminReset=true
    await expect(
      usersService.resetPassword('u-target', 'weak1234', { actorId: 'u-admin' }),
    ).rejects.toThrow(BadRequestException);

    await usersService.resetPassword('u-target', 'ResetPass123!', { actorId: 'u-admin' });
    expect(userUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u-target' },
        data: expect.objectContaining({
          mustChangePassword: true,
          passwordChangedAt: expect.any(Date),
        }),
      }),
    );

    // 4. Weak password rejected in changeMyPassword; strong accepted with mustChangePassword=false
    await expect(
      usersService.changeMyPassword('u-target', 'OldPass123!', 'weakpass', { actorId: 'u-target' }),
    ).rejects.toThrow(BadRequestException);

    await usersService.changeMyPassword('u-target', 'OldPass123!', 'NewStrong99!', {
      actorId: 'u-target',
    });
    expect(userUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 'u-target' },
        data: expect.objectContaining({
          mustChangePassword: false,
          passwordChangedAt: expect.any(Date),
        }),
      }),
    );
  });
});

describe('Settings Phase 3 Stage 1 — Audit Log Filtering & Redaction', () => {
  it('preserves non-secret session/password policy fields while still redacting secrets', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'audit-1',
        entity: 'SessionPolicySettings',
        action: 'UPDATE',
        before: { accessTokenTtlMinutes: 15, refreshTokenTtlDays: 7, idleTimeoutMinutes: 0 },
        after: {
          accessTokenTtlMinutes: 30,
          refreshTokenTtlDays: 14,
          idleTimeoutMinutes: 60,
          tokenHash: createHash('sha256').update('secret').digest('hex'),
        },
      },
      {
        id: 'audit-2',
        entity: 'PasswordPolicySettings',
        action: 'UPDATE',
        before: { minLength: 8, passwordMaxAgeDays: 0 },
        after: { minLength: 10, passwordMaxAgeDays: 90, adminPassword: 'raw-password' },
      },
    ]);

    const dashboardService = new DashboardService({
      auditLog: { findMany },
    } as unknown as PrismaService);

    const rows = await dashboardService.auditLogs({
      entity: 'SessionPolicySettings,UserSession,PasswordPolicySettings',
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          entity: {
            in: ['SessionPolicySettings', 'UserSession', 'PasswordPolicySettings'],
          },
        },
      }),
    );

    expect(rows[0].after).toEqual({
      accessTokenTtlMinutes: 30,
      refreshTokenTtlDays: 14,
      idleTimeoutMinutes: 60,
      tokenHash: '[REDACTED]',
    });
    expect(rows[1].after).toEqual({
      minLength: 10,
      passwordMaxAgeDays: 90,
      adminPassword: '[REDACTED]',
    });
  });
});
