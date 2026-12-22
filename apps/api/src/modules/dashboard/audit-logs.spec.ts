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
      auditLogsPage: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    };
    const controller = new DashboardController(
      dashboardService as unknown as DashboardService,
      {} as never,
      {} as never,
      {} as never,
    );

    expect(() => controller.auditLogs(branchAuditUser)).toThrow(ForbiddenException);
    expect(dashboardService.auditLogsPage).not.toHaveBeenCalled();

    controller.auditLogs(
      adminUser,
      undefined,
      'PayrollSettings,CompanySetting',
      'UPDATE',
      'u1',
      '3',
      '50',
      'an',
      'entity',
      'asc',
    );
    expect(dashboardService.auditLogsPage).toHaveBeenCalledWith({
      entity: 'PayrollSettings,CompanySetting',
      action: 'UPDATE',
      actorId: 'u1',
      search: 'an',
      page: 3,
      pageSize: 50,
      sortBy: 'entity',
      sortOrder: 'asc',
    });
  });

  it('returns one page of 20 by default with the total, searching and sorting in the database', async () => {
    const findMany = vi.fn().mockResolvedValue([{ id: 'log-1', before: null, after: null }]);
    const count = vi.fn().mockResolvedValue(431);
    const service = new DashboardService({
      auditLog: { findMany, count },
    } as unknown as PrismaService);

    const first = await service.auditLogsPage({});
    expect(first).toMatchObject({ total: 431, page: 1, pageSize: 20, totalPages: 22 });
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 20, skip: 0 }));

    await service.auditLogsPage({ page: 22, search: ' An ', sortBy: 'entity', sortOrder: 'asc' });
    const call = findMany.mock.lastCall![0];
    expect(call).toMatchObject({
      take: 20,
      skip: 420,
      orderBy: [{ entity: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
    });
    expect(call.where.OR).toContainEqual({ entity: { contains: 'An', mode: 'insensitive' } });
    expect(count).toHaveBeenLastCalledWith({ where: call.where });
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
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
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
