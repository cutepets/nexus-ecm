import { createHash } from 'node:crypto';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { IpSecurityService } from '../security/ip-security.service';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  const refreshToken = 'refresh-token-for-session-a';
  const userId = 'authenticated-user';

  function createService() {
    const prisma = {
      refreshToken: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    const service = new AuthService(
      {} as never,
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, prisma };
  }

  it('revokes only a refresh token belonging to the authenticated user', async () => {
    const { service, prisma } = createService();

    await service.logout(refreshToken, userId, { ip: '127.0.0.1', ua: 'jest' });

    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: {
        tokenHash: createHash('sha256').update(refreshToken).digest('hex'),
        userId,
        revokedAt: null,
      },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('locks only the failing account on 5 wrong passwords and lets coworkers on the same NAT IP log in', async () => {
    const controls = new Map<string, Record<string, unknown>>();
    const prisma = {
      ipSecuritySettings: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'default',
          autoUnblockMinutes: 60,
          allowlistOnly: false,
          maxFailedAttempts: 5,
          failureWindowMinutes: 60,
        }),
        upsert: vi.fn().mockResolvedValue({
          id: 'default',
          autoUnblockMinutes: 60,
          allowlistOnly: false,
          maxFailedAttempts: 5,
          failureWindowMinutes: 60,
        }),
      },
      ipAllowlistEntry: { findMany: vi.fn().mockResolvedValue([]) },
      loginIpControl: {
        findUnique: vi.fn(
          async (args: { where: { ipAddress: string } }) =>
            controls.get(args.where.ipAddress) ?? null,
        ),
        upsert: vi.fn(
          async (args: { where: { ipAddress: string }; create: Record<string, unknown> }) => {
            controls.set(args.where.ipAddress, args.create);
            return args.create;
          },
        ),
      },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([]),
          loginIpControl: prisma.loginIpControl,
        }),
      ),
      user: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      refreshToken: { create: vi.fn().mockResolvedValue({ id: 'rt-1' }) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    const ipSecurity = new IpSecurityService(prisma as never, { record: vi.fn() } as never);

    const accounts: Record<
      string,
      { id: string; email: string; isActive: boolean; passwordHash: string; roles: string[] }
    > = {
      'alice@store.vn': {
        id: 'u-alice',
        email: 'alice@store.vn',
        isActive: true,
        passwordHash: 'h1',
        roles: [],
      },
      'bob@store.vn': {
        id: 'u-bob',
        email: 'bob@store.vn',
        isActive: true,
        passwordHash: 'h2',
        roles: [],
      },
    };
    const users = {
      findByLoginIdentifier: vi.fn(async (id: string) => accounts[id] ?? null),
    };
    const password = {
      verify: vi.fn(async (_hash: string, plain: string) => plain === 'correct-pass'),
    };
    const jwt = {
      signAsync: vi.fn().mockResolvedValue('signed-token'),
      decode: vi.fn().mockReturnValue(null),
    };

    const service = new AuthService(
      users as never,
      prisma as never,
      password as never,
      jwt as never,
      ipSecurity,
    );

    const origEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const storeIp = '203.0.113.50';
      // Alice fails 4 times -> Unauthorized, 5th fails -> ACCOUNT_TEMPORARILY_LOCKED
      for (let i = 1; i <= 4; i += 1) {
        await expect(
          service.login('alice@store.vn', 'wrong', { ip: storeIp }),
        ).rejects.toBeInstanceOf(UnauthorizedException);
      }
      await expect(
        service.login('alice@store.vn', 'wrong', { ip: storeIp }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      // Subsequent attempt even with right password still says temporarily locked for Alice
      await expect(
        service.login('alice@store.vn', 'correct-pass', { ip: storeIp }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ message: 'ACCOUNT_TEMPORARILY_LOCKED' }),
      });

      // Store IP is NOT blocked, and Bob on the exact same NAT IP logs in cleanly
      expect(controls.has(storeIp)).toBe(false);
      const bobSession = await service.login('bob@store.vn', 'correct-pass', { ip: storeIp });
      expect(bobSession.accessToken).toBe('signed-token');
    } finally {
      process.env.NODE_ENV = origEnv;
    }
  });
});
