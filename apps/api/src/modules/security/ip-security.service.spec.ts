import { vi } from 'vitest';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { IpSecurityService } from './ip-security.service';

function createMockDeps() {
  const prisma = {
    ipSecuritySettings: {
      findUnique: vi.fn().mockResolvedValue({ allowlistOnly: false }),
      upsert: vi.fn().mockResolvedValue({ autoUnblockMinutes: 60, allowlistOnly: false }),
    },
    ipAllowlistEntry: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
      delete: vi.fn(),
    },
    loginIpControl: {
      findUnique: vi.fn().mockResolvedValue(null),
      update: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
    $transaction: vi.fn(),
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const service = new IpSecurityService(prisma as never, audit as never);
  return { prisma, audit, service };
}

describe('IpSecurityService (allowlist + strict mode)', () => {
  const originalRescue = process.env.IP_ALLOWLIST_RESCUE_DISABLE_STRICT;

  afterEach(() => {
    if (originalRescue === undefined) {
      delete process.env.IP_ALLOWLIST_RESCUE_DISABLE_STRICT;
    } else {
      process.env.IP_ALLOWLIST_RESCUE_DISABLE_STRICT = originalRescue;
    }
  });

  it('allows allowlisted IP even when blocked and outside VN GeoIP', async () => {
    const { prisma, service } = createMockDeps();
    prisma.ipAllowlistEntry.findMany.mockResolvedValue([{ cidrOrIp: '203.0.113.0/24' }]);
    prisma.loginIpControl.findUnique.mockResolvedValue({
      ipAddress: '203.0.113.55',
      blockedAt: new Date(),
      isPermanent: true,
      expiresAt: null,
    });

    const decision = await service.assertAccessAllowed({
      ip: '::ffff:203.0.113.55',
      isProduction: true,
      geoIpEnabled: true,
      countryCodeForIp: () => 'US',
    });

    expect(decision).toEqual({ allowed: true, reason: 'ALLOWLIST' });
  });

  it('rejects non-allowlisted IP with IP_NOT_ALLOWED in strict mode unless rescue flag is enabled', async () => {
    const { prisma, service } = createMockDeps();
    prisma.ipSecuritySettings.findUnique.mockResolvedValue({ allowlistOnly: true });
    prisma.ipAllowlistEntry.findMany.mockResolvedValue([{ cidrOrIp: '198.51.100.10' }]);

    await expect(
      service.assertAccessAllowed({
        ip: '203.0.113.10',
        isProduction: true,
        geoIpEnabled: true,
        countryCodeForIp: () => 'VN',
      }),
    ).rejects.toThrow(new ForbiddenException('IP_NOT_ALLOWED'));

    process.env.IP_ALLOWLIST_RESCUE_DISABLE_STRICT = 'true';
    const rescued = await service.assertAccessAllowed({
      ip: '203.0.113.10',
      isProduction: true,
      geoIpEnabled: true,
      countryCodeForIp: () => 'VN',
    });
    expect(rescued).toEqual({ allowed: true, reason: 'ALLOWED' });
  });

  it('skips failed-login auto-blocking for allowlisted IPs', async () => {
    const { prisma, service } = createMockDeps();
    prisma.ipAllowlistEntry.findMany.mockResolvedValue([{ cidrOrIp: '10.10.0.0/16' }]);

    const blocked = await service.recordFailedLogin('10.10.5.9');

    expect(blocked).toBe(false);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('blocks enabling strict mode when admin IP is missing from allowlist', async () => {
    const { prisma, service } = createMockDeps();
    prisma.ipAllowlistEntry.findMany.mockResolvedValue([{ cidrOrIp: '198.51.100.10' }]);

    await expect(
      service.updateSettings(
        { autoUnblockMinutes: 60, allowlistOnly: true },
        'admin-1',
        '203.0.113.10',
      ),
    ).rejects.toThrow(BadRequestException);

    await service.updateSettings(
      { autoUnblockMinutes: 60, allowlistOnly: true },
      'admin-1',
      '198.51.100.10',
    );
    expect(prisma.ipSecuritySettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ allowlistOnly: true }),
      }),
    );
  });

  it('prevents removing the entry covering admin IP while strict mode is enabled', async () => {
    const { prisma, service } = createMockDeps();
    prisma.ipSecuritySettings.upsert.mockResolvedValue({
      autoUnblockMinutes: 60,
      allowlistOnly: true,
    });
    prisma.ipAllowlistEntry.findMany.mockResolvedValue([
      { id: 'e1', cidrOrIp: '203.0.113.0/24', note: 'Office' },
    ]);

    await expect(service.removeAllowlistEntry('e1', 'admin-1', '203.0.113.5')).rejects.toThrow(
      BadRequestException,
    );

    await expect(service.removeAllowlistEntry('missing', 'admin-1', '203.0.113.5')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('normalizes CIDR on add, rejects duplicates, and refuses manual block on allowlisted IP', async () => {
    const { prisma, service } = createMockDeps();
    prisma.ipAllowlistEntry.create.mockResolvedValue({
      id: 'e1',
      cidrOrIp: '203.0.113.0/24',
      note: 'Office',
      createdById: 'admin-1',
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: { id: 'admin-1', fullName: 'Admin' },
    });

    const created = await service.addAllowlistEntry(
      { ipOrCidr: '203.0.113.99/24', note: ' Office ' },
      'admin-1',
    );
    expect(created.cidrOrIp).toBe('203.0.113.0/24');

    prisma.ipAllowlistEntry.findMany.mockResolvedValue([{ cidrOrIp: '203.0.113.0/24' }]);
    await expect(
      service.setManualBlock('203.0.113.42', { isPermanent: false }, 'admin-1', '198.51.100.2'),
    ).rejects.toThrow(BadRequestException);
  });

  it('skips auto-blocking Docker bridge NAT gateway in dev and isolates failed attempts per account', async () => {
    const origEnv = process.env.NODE_ENV;
    const origHops = process.env.TRUST_PROXY_HOPS;
    try {
      process.env.NODE_ENV = 'development';
      delete process.env.TRUST_PROXY_HOPS;
      const { prisma, service } = createMockDeps();
      expect(await service.recordFailedLogin('172.20.0.1', 'qa@test.local')).toBe(false);
      expect(prisma.$transaction).not.toHaveBeenCalled();

      process.env.NODE_ENV = 'production';
      prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<boolean>) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([]),
          loginIpControl: {
            findUnique: vi
              .fn()
              .mockResolvedValue({ failedAttempts: 4, failureWindowStartedAt: new Date() }),
            upsert: vi.fn().mockResolvedValue({}),
          },
        }),
      );
      // One failure on alice + one failure on bob on the same NAT IP stay isolated
      expect(await service.recordFailedLogin('198.51.100.10', 'alice@co.vn')).toBe(false);
      expect(await service.recordFailedLogin('198.51.100.10', 'bob@co.vn')).toBe(false);
      expect(prisma.$transaction).not.toHaveBeenCalled();

      // Multi-account spray: <20 distinct accounts does not block IP; 20th blocks IP
      const upserted: Array<{ where: { ipAddress: string }; create: Record<string, unknown> }> = [];
      prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<boolean>) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([]),
          loginIpControl: {
            findUnique: vi.fn().mockResolvedValue(null),
            upsert: vi.fn(
              async (args: { where: { ipAddress: string }; create: Record<string, unknown> }) => {
                upserted.push(args);
                return args.create;
              },
            ),
          },
        }),
      );
      for (let i = 1; i <= 19; i += 1) {
        const res = await service.recordLoginAttemptFailure({
          ipAddress: '198.51.100.22',
          identifier: `spray${i}@co.vn`,
        });
        expect(res.ipBlocked).toBe(false);
      }
      expect(upserted).toHaveLength(0);

      const res20 = await service.recordLoginAttemptFailure({
        ipAddress: '198.51.100.22',
        identifier: 'spray20@co.vn',
      });
      expect(res20.ipBlocked).toBe(true);
      expect(upserted).toHaveLength(1);
      expect(upserted[0].create.reason).toBe('AUTO_MULTI_ACCOUNT_LOGIN_FAILURES');
    } finally {
      process.env.NODE_ENV = origEnv;
      if (origHops === undefined) delete process.env.TRUST_PROXY_HOPS;
      else process.env.TRUST_PROXY_HOPS = origHops;
    }
  });

  it('lists locked accounts and unlocks all identifier variants + bumps throttle epoch', async () => {
    const { prisma, service } = createMockDeps();
    (prisma as Record<string, unknown>).user = {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'u-lthuong',
          username: 'lthuong',
          fullName: 'Lê Thị Hương',
          employee: { employeeNo: 'NV025' },
        },
      ]),
      findFirst: vi.fn().mockResolvedValue({
        id: 'u-lthuong',
        username: 'lthuong',
        email: 'lthuong@petshop.vn',
        phone: '+84912345678',
      }),
    };

    for (let i = 0; i < 5; i += 1) {
      await service.recordLoginAttemptFailure({
        ipAddress: '127.0.0.1',
        identifier: 'lthuong',
        accountId: 'u-lthuong',
      });
    }

    expect(service.checkAccountLoginLock(['ident:lthuong', 'id:u-lthuong']).locked).toBe(true);

    const locked = await service.listLockedAccounts();
    expect(locked).toHaveLength(1);
    expect(locked[0]).toMatchObject({
      key: 'id:u-lthuong',
      userId: 'u-lthuong',
      username: 'lthuong',
      fullName: 'Lê Thị Hương',
      employeeNo: 'NV025',
      failedAttempts: 5,
    });

    const epochBefore = service.getLoginThrottleEpoch('lthuong');
    await service.unlockAccountByAdmin('id:u-lthuong', 'admin-1', '127.0.0.1');

    expect(service.checkAccountLoginLock(['ident:lthuong', 'id:u-lthuong']).locked).toBe(false);
    expect(service.getLoginThrottleEpoch('lthuong')).toBeGreaterThan(epochBefore);
    expect(service.getLoginThrottleEpoch('0912345678')).toBeGreaterThan(0);
    expect(await service.listLockedAccounts()).toHaveLength(0);
  });
});
