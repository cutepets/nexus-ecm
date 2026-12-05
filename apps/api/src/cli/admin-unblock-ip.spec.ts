import { AuditService } from '../core/audit/audit.service';
import type { PrismaService } from '../core/prisma/prisma.service';
import { IpSecurityService } from '../modules/security/ip-security.service';
import {
  CLI_ACTOR,
  CliAuditService,
  formatBlockedIpsList,
  parseCliArgs,
  parseEnvFile,
  runCli,
  sanitizeErrorMessage,
  type BlockedIpEntry,
  type IpSecurityPort,
} from './admin-unblock-ip';

function createIo() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (message: string) => out.push(message),
      stderr: (message: string) => err.push(message),
    },
  };
}

describe('admin-unblock-ip CLI', () => {
  describe('parseCliArgs', () => {
    it('accepts valid IPv4, IPv6 loopback, and IPv4-mapped IPv6 addresses', () => {
      expect(parseCliArgs(['127.0.0.1'])).toEqual({
        ok: true,
        command: { mode: 'unblock', ip: '127.0.0.1' },
      });
      expect(parseCliArgs(['::1'])).toEqual({
        ok: true,
        command: { mode: 'unblock', ip: '::1' },
      });
      expect(parseCliArgs(['::ffff:127.0.0.1'])).toEqual({
        ok: true,
        command: { mode: 'unblock', ip: '127.0.0.1' },
      });
      expect(parseCliArgs(['::FFFF:203.0.113.10'])).toEqual({
        ok: true,
        command: { mode: 'unblock', ip: '203.0.113.10' },
      });
      expect(parseCliArgs(['2001:DB8::1'])).toEqual({
        ok: true,
        command: { mode: 'unblock', ip: '2001:db8::1' },
      });
    });

    it('accepts --list and strips leading -- separators', () => {
      expect(parseCliArgs(['--list'])).toEqual({ ok: true, command: { mode: 'list' } });
      expect(parseCliArgs(['--', '--list'])).toEqual({ ok: true, command: { mode: 'list' } });
      expect(parseCliArgs(['--', '--', '127.0.0.1'])).toEqual({
        ok: true,
        command: { mode: 'unblock', ip: '127.0.0.1' },
      });
    });

    it('accepts --all only when --yes is explicitly provided', () => {
      expect(parseCliArgs(['--all', '--yes'])).toEqual({
        ok: true,
        command: { mode: 'unblock-all' },
      });
      expect(parseCliArgs(['--', '--yes', '--all'])).toEqual({
        ok: true,
        command: { mode: 'unblock-all' },
      });
      expect(parseCliArgs(['--all']).ok).toBe(false);
      expect(parseCliArgs(['--yes']).ok).toBe(false);
    });

    it('rejects empty args, invalid IPs, unknown flags, and conflicting combinations', () => {
      const invalidCases = [
        [],
        ['--'],
        ['not-an-ip'],
        ['999.999.999.999'],
        ['127.0.0.1:4100'],
        ['--unknown'],
        ['--list', '127.0.0.1'],
        ['--list', '--all', '--yes'],
        ['--list', '--yes'],
        ['--all', '--yes', '127.0.0.1'],
        ['127.0.0.1', '203.0.113.10'],
        ['--list', '--list'],
      ];

      for (const argv of invalidCases) {
        expect(parseCliArgs(argv).ok).toBe(false);
      }
    });
  });

  describe('formatBlockedIpsList', () => {
    it('formats empty and populated blocked IP lists concisely', () => {
      expect(formatBlockedIpsList([])).toBe('No blocked IPs found.');

      const sample: BlockedIpEntry[] = [
        {
          ipAddress: '127.0.0.1',
          blockedAt: new Date('2026-12-04T09:30:00.000Z'),
          expiresAt: new Date('2026-12-04T10:30:00.000Z'),
          isPermanent: false,
          reason: 'AUTO_LOGIN_FAILURES',
        },
        {
          ipAddress: '203.0.113.10',
          blockedAt: new Date('2026-12-04T08:15:00.000Z'),
          expiresAt: null,
          isPermanent: true,
          reason: 'ADMIN',
        },
      ];

      expect(formatBlockedIpsList(sample)).toBe(
        [
          'Blocked IPs (2):',
          '- 127.0.0.1 | temporary (expires 2026-12-04T10:30:00.000Z) | blocked: 2026-12-04T09:30:00.000Z | reason: AUTO_LOGIN_FAILURES',
          '- 203.0.113.10 | permanent | blocked: 2026-12-04T08:15:00.000Z | reason: ADMIN',
        ].join('\n'),
      );
    });
  });

  describe('runCli', () => {
    it('returns exitCode 1 with usage on invalid args without connecting to DB', async () => {
      const { out, err, io } = createIo();
      const createService = jest.fn();

      const code = await runCli({
        argv: ['--all'],
        io,
        env: {},
        loadEnv: () => undefined,
        createService,
      });

      expect(code).toBe(1);
      expect(createService).not.toHaveBeenCalled();
      expect(out).toEqual([]);
      expect(err[0]).toContain('Refusing bulk unblock without explicit --yes confirmation.');
      expect(err[0]).toContain('pnpm admin:unblock-ip --list');
    });

    it('lists blocked IPs via IpSecurityService.listBlockedIps and disconnects', async () => {
      const { out, err, io } = createIo();
      const close = jest.fn().mockResolvedValue(undefined);
      const service: IpSecurityPort = {
        listBlockedIps: jest.fn().mockResolvedValue([
          {
            ipAddress: '127.0.0.1',
            blockedAt: new Date('2026-12-04T09:30:00.000Z'),
            expiresAt: new Date('2026-12-04T10:30:00.000Z'),
            isPermanent: false,
            reason: 'AUTO_LOGIN_FAILURES',
          },
          {
            ipAddress: '203.0.113.10',
            blockedAt: new Date('2026-12-04T08:15:00.000Z'),
            expiresAt: null,
            isPermanent: true,
            reason: 'ADMIN',
          },
        ]),
        unblockIp: jest.fn(),
      };

      const code = await runCli({
        argv: ['--', '--list'],
        io,
        env: { DATABASE_URL: 'postgresql://user:super-secret@localhost:5440/nexus_ecm' },
        loadEnv: () => undefined,
        createService: async () => ({ service, close }),
      });

      expect(code).toBe(0);
      expect(err).toEqual([]);
      expect(service.listBlockedIps).toHaveBeenCalledTimes(1);
      expect(service.unblockIp).not.toHaveBeenCalled();
      expect(close).toHaveBeenCalledTimes(1);
      expect(out[0]).toContain('Blocked IPs (2):');
      expect(out[0]).toContain('127.0.0.1');
      expect(out[0]).toContain('203.0.113.10');
      expect(out.join('\n')).not.toContain('super-secret');
      expect(out.join('\n')).not.toContain('postgresql://');
    });

    it('prints empty message when --list finds no blocked IPs', async () => {
      const { out, err, io } = createIo();
      const close = jest.fn().mockResolvedValue(undefined);
      const service: IpSecurityPort = {
        listBlockedIps: jest.fn().mockResolvedValue([]),
        unblockIp: jest.fn(),
      };

      const code = await runCli({
        argv: ['--list'],
        io,
        env: {},
        loadEnv: () => undefined,
        createService: async () => ({ service, close }),
      });

      expect(code).toBe(0);
      expect(err).toEqual([]);
      expect(out).toEqual(['No blocked IPs found.']);
      expect(close).toHaveBeenCalledTimes(1);
    });

    it('unblocks a single IP via real IpSecurityService + CliAuditService with FK-safe audit trail', async () => {
      const { out, err, io } = createIo();
      const close = jest.fn().mockResolvedValue(undefined);
      const prisma = {
        loginIpControl: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        auditLog: {
          create: jest.fn().mockResolvedValue({ id: 'audit-1' }),
        },
      };
      const audit: AuditService = new CliAuditService(prisma as unknown as PrismaService);
      const service = new IpSecurityService(prisma as unknown as PrismaService, audit);

      const code = await runCli({
        argv: ['::ffff:127.0.0.1'],
        io,
        env: {},
        loadEnv: () => undefined,
        createService: async () => ({ service, close }),
      });

      expect(code).toBe(0);
      expect(err).toEqual([]);
      expect(prisma.loginIpControl.updateMany).toHaveBeenCalledWith({
        where: { ipAddress: '127.0.0.1' },
        data: {
          failedAttempts: 0,
          failureWindowStartedAt: null,
          blockedAt: null,
          expiresAt: null,
          isPermanent: false,
          reason: null,
        },
      });
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: {
          actorId: undefined,
          action: 'UPDATE',
          entity: 'LoginIpControl',
          entityId: '127.0.0.1',
          before: undefined,
          after: { unblocked: true, actor: CLI_ACTOR },
          ip: undefined,
          userAgent: CLI_ACTOR,
        },
      });
      expect(out).toEqual([`Unblocked IP: 127.0.0.1 (audit: ${CLI_ACTOR})`]);
      expect(close).toHaveBeenCalledTimes(1);
    });

    it('unblocks all currently blocked IPs when --all --yes is passed', async () => {
      const { out, err, io } = createIo();
      const close = jest.fn().mockResolvedValue(undefined);
      const service: IpSecurityPort = {
        listBlockedIps: jest.fn().mockResolvedValue([
          {
            ipAddress: '127.0.0.1',
            blockedAt: new Date('2026-12-04T09:30:00.000Z'),
            expiresAt: new Date('2026-12-04T10:30:00.000Z'),
            isPermanent: false,
            reason: 'AUTO_LOGIN_FAILURES',
          },
          {
            ipAddress: '::1',
            blockedAt: new Date('2026-12-04T09:35:00.000Z'),
            expiresAt: null,
            isPermanent: true,
            reason: 'ADMIN',
          },
        ]),
        unblockIp: jest.fn().mockResolvedValue({ success: true }),
      };

      const code = await runCli({
        argv: ['--all', '--yes'],
        io,
        env: {},
        loadEnv: () => undefined,
        createService: async () => ({ service, close }),
      });

      expect(code).toBe(0);
      expect(err).toEqual([]);
      expect(service.listBlockedIps).toHaveBeenCalledTimes(1);
      expect(service.unblockIp).toHaveBeenNthCalledWith(1, '127.0.0.1', CLI_ACTOR);
      expect(service.unblockIp).toHaveBeenNthCalledWith(2, '::1', CLI_ACTOR);
      expect(out).toEqual([`Unblocked 2 IP(s): 127.0.0.1, ::1 (audit: ${CLI_ACTOR})`]);
      expect(close).toHaveBeenCalledTimes(1);
    });

    it('fails cleanly when DATABASE_URL is missing and never prints secrets on error', async () => {
      const missingIo = createIo();
      const missingCode = await runCli({
        argv: ['--list'],
        io: missingIo.io,
        env: {},
        loadEnv: () => undefined,
      });

      expect(missingCode).toBe(1);
      expect(missingIo.out).toEqual([]);
      expect(missingIo.err[0]).toContain('DATABASE_URL is not set');

      const secretUrl = 'postgresql://nexus:top-secret-password@db.internal:5440/nexus_ecm';
      const errorIo = createIo();
      const close = jest.fn().mockResolvedValue(undefined);
      const service: IpSecurityPort = {
        listBlockedIps: jest
          .fn()
          .mockRejectedValue(new Error(`Can't reach database server at ${secretUrl}`)),
        unblockIp: jest.fn(),
      };

      const errorCode = await runCli({
        argv: ['--list'],
        io: errorIo.io,
        env: { DATABASE_URL: secretUrl },
        loadEnv: () => undefined,
        createService: async () => ({ service, close }),
      });

      expect(errorCode).toBe(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(errorIo.err[0]).toContain('[REDACTED_DATABASE_URL]');
      expect(errorIo.err[0]).not.toContain('top-secret-password');
      expect(errorIo.err[0]).not.toContain(secretUrl);
    });

    it('supports --disable-allowlist and --allow <ip-or-cidr> rescue commands', async () => {
      expect(parseCliArgs(['--disable-allowlist'])).toEqual({
        ok: true,
        command: { mode: 'disable-allowlist' },
      });
      expect(parseCliArgs(['--allow', '203.0.113.45/24'])).toEqual({
        ok: true,
        command: { mode: 'allow', ipOrCidr: '203.0.113.0/24' },
      });
      expect(parseCliArgs(['--allow', '0.0.0.0/0']).ok).toBe(false);
      expect(parseCliArgs(['--disable-allowlist', '--list']).ok).toBe(false);

      const { out, err, io } = createIo();
      const close = jest.fn().mockResolvedValue(undefined);
      const service: IpSecurityPort = {
        listBlockedIps: jest.fn(),
        unblockIp: jest.fn(),
        disableStrictAllowlist: jest.fn().mockResolvedValue({
          autoUnblockMinutes: 60,
          allowlistOnly: false,
        }),
        addAllowlistEntry: jest.fn().mockResolvedValue({
          cidrOrIp: '203.0.113.0/24',
        }),
      };

      const disableCode = await runCli({
        argv: ['--disable-allowlist'],
        io,
        env: {},
        loadEnv: () => undefined,
        createService: async () => ({ service, close }),
      });
      expect(disableCode).toBe(0);
      expect(service.disableStrictAllowlist).toHaveBeenCalledWith(CLI_ACTOR);

      const allowCode = await runCli({
        argv: ['--allow', '203.0.113.45/24'],
        io,
        env: {},
        loadEnv: () => undefined,
        createService: async () => ({ service, close }),
      });
      expect(allowCode).toBe(0);
      expect(err).toEqual([]);
      expect(out.join('\n')).toContain('Disabled strict IP allowlist mode');
      expect(out.join('\n')).toContain('Added to IP allowlist: 203.0.113.0/24');
    });
  });

  describe('helpers', () => {
    it('parses .env lines with comments and quotes', () => {
      const parsed = parseEnvFile(
        [
          '# comment',
          'DATABASE_URL="postgresql://user:pass@localhost:5440/db"',
          "SINGLE='hello world'",
          'export PLAIN=value # inline comment',
        ].join('\n'),
      );

      expect(parsed).toEqual({
        DATABASE_URL: 'postgresql://user:pass@localhost:5440/db',
        SINGLE: 'hello world',
        PLAIN: 'value',
      });
    });

    it('redacts postgres connection strings in sanitizeErrorMessage', () => {
      const redacted = sanitizeErrorMessage(
        new Error('Failed for postgres://admin:s3cr3t@10.0.0.5:5432/prod'),
      );
      expect(redacted).toBe('Failed for [REDACTED_DATABASE_URL]');
    });
  });
});
