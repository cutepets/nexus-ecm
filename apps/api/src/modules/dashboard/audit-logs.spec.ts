import { vi } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RequestUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../core/prisma/prisma.service';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

describe('Audit logs controller & service', () => {
  const adminUser: RequestUser = {
    id: 'admin-1',
    email: 'admin@demo.local',
    roles: ['admin'],
    permissions: ['audit:read'],
    permissionScopes: { 'audit:read': 'ALL' },
    isSuperAdmin: false,
  };

  const branchAuditUser: RequestUser = {
    id: 'mgr-1',
    email: 'mgr@demo.local',
    roles: ['manager'],
    permissions: ['audit:read'],
    permissionScopes: { 'audit:read': 'BRANCH' },
    isSuperAdmin: false,
  };

  it('rejects non-ALL audit:read scope in DashboardController and forwards entityType + pagination', () => {
    const dashboardService = {
      auditLogs: vi.fn().mockResolvedValue([]),
    };
    const controller = new DashboardController(
      dashboardService as unknown as DashboardService,
      {} as never,
      {} as never,
      {} as never,
    );

    expect(() => controller.auditLogs(branchAuditUser)).toThrow(ForbiddenException);
    expect(dashboardService.auditLogs).not.toHaveBeenCalled();

    controller.auditLogs(
      adminUser,
      undefined,
      'PayrollSettings,CompanySetting',
      'UPDATE',
      'u1',
      '50',
      '10',
    );
    expect(dashboardService.auditLogs).toHaveBeenCalledWith({
      entity: 'PayrollSettings,CompanySetting',
      action: 'UPDATE',
      actorId: 'u1',
      limit: 50,
      offset: 10,
    });
  });

  it('supports multi-entity filtering, clamps pagination, validates actions, and redacts sensitive fields', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'log-1',
        entity: 'StorageSettings',
        action: 'UPDATE',
        before: {
          storageProvider: 'MINIO',
          clientSecret: 'super-secret-value',
          nested: { refreshToken: 'rt-123', passwordHash: 'argon2-hash', safe: true },
        },
        after: {
          storageProvider: 'GOOGLE_DRIVE',
          googleDriveOAuthClientSecretEnc: 'encrypted-bytes',
          apiKey: 'nx_live_abc',
          auditRetentionDays: 30,
        },
      },
    ]);
    const service = new DashboardService({
      auditLog: { findMany },
    } as unknown as PrismaService);

    const rows = await service.auditLogs({
      entity: 'CompanySetting, PayrollSettings, StorageSettings',
      action: 'update',
      limit: 9999,
      offset: -5,
    });

    expect(findMany).toHaveBeenCalledWith({
      where: {
        entity: { in: ['CompanySetting', 'PayrollSettings', 'StorageSettings'] },
        action: 'UPDATE',
      },
      include: { actor: { select: { id: true, fullName: true, email: true } } },
      orderBy: { createdAt: 'desc' },
      take: 500,
      skip: 0,
    });

    expect(rows[0].before).toEqual({
      storageProvider: 'MINIO',
      clientSecret: '[REDACTED]',
      nested: { refreshToken: '[REDACTED]', passwordHash: '[REDACTED]', safe: true },
    });
    expect(rows[0].after).toEqual({
      storageProvider: 'GOOGLE_DRIVE',
      googleDriveOAuthClientSecretEnc: '[REDACTED]',
      apiKey: '[REDACTED]',
      auditRetentionDays: 30,
    });

    await expect(service.auditLogs({ action: 'INVALID_ACTION' })).rejects.toThrow(
      BadRequestException,
    );
  });
});
