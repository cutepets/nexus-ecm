import { vi } from 'vitest';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RequestUser } from '../../common/decorators/current-user.decorator';
import {
  TRUSTED_ORIGINS_CACHE_TTL_MS,
  getCachedTrustedOrigins,
  getTrustedOriginsCacheState,
  invalidateTrustedOriginsCache,
  normalizeAndValidateOrigin,
  normalizeAndValidateOriginList,
} from '../../core/config/cors-origin';
import { PrismaService } from '../../core/prisma/prisma.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { IntegrationAdminController } from '../integrations/integrations.controller';
import { IntegrationsService } from '../integrations/integrations.service';
import {
  INTEGRATION_API_KEY_SCOPE_OPTIONS,
  INTEGRATION_WEBHOOK_EVENT_OPTIONS,
  UpdateIntegrationWebhookDto,
} from '../integrations/dto/integration.dto';
import { UpdateIntegrationSettingDto } from './dto/company-setting.dto';
import { SettingsService } from './settings.service';

const ADMIN_USER: RequestUser = {
  id: 'u-admin',
  email: 'admin@demo.local',
  roles: ['admin'],
  permissions: [
    'integration:read',
    'integration:create',
    'integration:update',
    'integration:delete',
  ],
  permissionScopes: {
    'integration:read': 'ALL',
    'integration:create': 'ALL',
    'integration:update': 'ALL',
    'integration:delete': 'ALL',
  },
  isSuperAdmin: true,
};

const UPDATE_ONLY_ALL_USER: RequestUser = {
  id: 'u-integ-upd',
  email: 'integ-update@demo.local',
  roles: ['ops'],
  permissions: ['integration:read', 'integration:update'],
  permissionScopes: {
    'integration:read': 'ALL',
    'integration:update': 'ALL',
  },
  isSuperAdmin: false,
};

const MANAGER_READ_ONLY_USER: RequestUser = {
  id: 'u-manager',
  email: 'manager@demo.local',
  roles: ['manager'],
  permissions: ['integration:read'],
  permissionScopes: {
    'integration:read': 'ALL',
  },
  isSuperAdmin: false,
};

const BRANCH_SCOPED_USER: RequestUser = {
  id: 'u-branch',
  email: 'branch@demo.local',
  roles: ['branch_ops'],
  permissions: [
    'integration:read',
    'integration:create',
    'integration:update',
    'integration:delete',
  ],
  permissionScopes: {
    'integration:read': 'BRANCH',
    'integration:create': 'BRANCH',
    'integration:update': 'BRANCH',
    'integration:delete': 'BRANCH',
  },
  isSuperAdmin: false,
};

const HR_NO_INTEGRATION_USER: RequestUser = {
  id: 'u-hr',
  email: 'hr@demo.local',
  roles: ['hr'],
  permissions: ['employee:read'],
  permissionScopes: {
    'employee:read': 'ALL',
  },
  isSuperAdmin: false,
};

describe('Settings Phase 3 — Stage 6/6: Trusted Web Origins & Dynamic CORS Cache', () => {
  beforeEach(() => {
    invalidateTrustedOriginsCache();
  });

  it('normalizes valid HTTP/HTTPS origins, strips trailing slashes, and deduplicates', () => {
    expect(
      normalizeAndValidateOriginList([
        '  https://App.Example.VN/ ',
        'http://localhost:3100///',
        'https://app.example.vn',
        'https://pos.example.vn:8443/',
      ]),
    ).toEqual(['https://app.example.vn', 'http://localhost:3100', 'https://pos.example.vn:8443']);
  });

  it('rejects wildcard, subpath, query, hash, credentials, and non-HTTP(S) origins with 400', async () => {
    const invalidOrigins = [
      '*',
      'https://*.example.vn',
      'https://example.vn/dashboard',
      'https://example.vn?foo=bar',
      'https://example.vn#section',
      'ftp://example.vn',
      'https://user:pass@example.vn',
      'not-a-valid-origin',
      '   ',
    ];
    for (const bad of invalidOrigins) {
      expect(() => normalizeAndValidateOrigin(bad, 'Trusted Web Origins')).toThrow(
        BadRequestException,
      );
      const dto = plainToInstance(UpdateIntegrationSettingDto, {
        trustedWebOrigins: [bad],
      });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
    }
  });

  it('caches trusted origins for 15s TTL and reloads immediately after invalidateTrustedOriginsCache()', async () => {
    const loader = vi
      .fn<() => Promise<string[]>>()
      .mockResolvedValueOnce(['https://first.example.vn/'])
      .mockResolvedValueOnce(['https://second.example.vn'])
      .mockResolvedValueOnce(['https://third.example.vn']);

    const t0 = 1_700_000_000_000;
    const first = await getCachedTrustedOrigins(loader, t0);
    expect(first).toEqual(['https://first.example.vn']);
    expect(loader).toHaveBeenCalledTimes(1);

    // Within 15s TTL -> served from memory without DB hit
    const cached = await getCachedTrustedOrigins(loader, t0 + TRUSTED_ORIGINS_CACHE_TTL_MS - 1);
    expect(cached).toEqual(['https://first.example.vn']);
    expect(loader).toHaveBeenCalledTimes(1);

    // Explicit invalidation forces immediate reload even within TTL
    invalidateTrustedOriginsCache();
    expect(getTrustedOriginsCacheState()).toBeNull();
    const afterInvalidate = await getCachedTrustedOrigins(loader, t0 + 100);
    expect(afterInvalidate).toEqual(['https://second.example.vn']);
    expect(loader).toHaveBeenCalledTimes(2);

    // After TTL expires -> reloads again
    const afterTtl = await getCachedTrustedOrigins(
      loader,
      t0 + 100 + TRUSTED_ORIGINS_CACHE_TTL_MS + 1,
    );
    expect(afterTtl).toEqual(['https://third.example.vn']);
    expect(loader).toHaveBeenCalledTimes(3);
  });

  it('syncs trustedWebOrigins in GET/PUT /settings/integration, writes AuditLog only on real changes, and invalidates CORS cache', async () => {
    let dbState = {
      id: 'default',
      integrationApiEnabled: false,
      integrationAllowedOrigins: [] as string[],
      trustedWebOrigins: ['https://chamcong.petshophanoi.com'],
    };
    const prisma = {
      companySetting: {
        upsert: vi.fn(async () => ({ ...dbState })),
        findUnique: vi.fn(async () => ({ ...dbState })),
        findUniqueOrThrow: vi.fn(async () => ({
          integrationApiEnabled: dbState.integrationApiEnabled,
          integrationAllowedOrigins: [...dbState.integrationAllowedOrigins],
          trustedWebOrigins: [...dbState.trustedWebOrigins],
        })),
        create: vi.fn(async () => ({ ...dbState })),
        update: vi.fn(async ({ data }: { data: Partial<typeof dbState> }) => {
          dbState = { ...dbState, ...data };
          return { ...dbState };
        }),
      },
    };
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const service = new SettingsService(
      prisma as unknown as PrismaService,
      audit as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const initial = await service.getIntegration();
    expect(initial).toEqual({
      integrationApiEnabled: false,
      integrationAllowedOrigins: [],
      trustedWebOrigins: ['https://chamcong.petshophanoi.com'],
    });

    // Populate CORS cache before update
    await getCachedTrustedOrigins(async () => dbState.trustedWebOrigins, 1000);
    expect(getTrustedOriginsCacheState()?.origins).toEqual(['https://chamcong.petshophanoi.com']);

    // Real update normalizes origins, invalidates cache, and writes IntegrationSetting AuditLog
    const updated = await service.updateIntegration(
      {
        integrationApiEnabled: true,
        integrationAllowedOrigins: ['https://POS.Example.VN/'],
        trustedWebOrigins: [
          'https://chamcong.petshophanoi.com/',
          'https://portal.example.vn/',
          'https://portal.example.vn',
        ],
      },
      { actorId: 'u-admin' },
    );
    expect(updated).toEqual({
      integrationApiEnabled: true,
      integrationAllowedOrigins: ['https://pos.example.vn'],
      trustedWebOrigins: ['https://chamcong.petshophanoi.com', 'https://portal.example.vn'],
    });
    expect(getTrustedOriginsCacheState()).toBeNull();
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'UPDATE',
        entity: 'IntegrationSetting',
        entityId: 'default',
      }),
    );

    // No-op update does NOT touch DB or spam AuditLog
    const noop = await service.updateIntegration(
      {
        trustedWebOrigins: ['https://chamcong.petshophanoi.com', 'https://portal.example.vn/'],
      },
      { actorId: 'u-admin' },
    );
    expect(noop).toEqual(updated);
    expect(prisma.companySetting.update).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });
});

describe('Settings Phase 3 — Stage 6/6: Integration API Keys, Webhooks & RBAC', () => {
  function createIntegrationsHarness() {
    type KeyRow = {
      id: string;
      name: string;
      keyPrefix: string;
      secretHash: string;
      scopes: string[];
      branchIds: string[];
      expiresAt: Date | null;
      lastUsedAt: Date | null;
      revokedAt: Date | null;
      createdAt: Date;
      createdById?: string | null;
    };
    type WebhookRow = {
      id: string;
      url: string;
      eventTypes: string[];
      secretCiphertext: Buffer;
      isActive: boolean;
      createdById?: string | null;
      createdAt: Date;
      updatedAt: Date;
    };
    type DeliveryRow = {
      id: string;
      subscriptionId: string;
      eventType: string;
      payload: unknown;
      status: 'PENDING' | 'DELIVERED' | 'DEAD_LETTER';
      attempts: number;
      nextAttemptAt: Date;
      lastStatusCode: number | null;
      lastError: string | null;
      deliveredAt: Date | null;
      createdAt: Date;
      updatedAt: Date;
    };

    const keys: KeyRow[] = [];
    const webhooks: WebhookRow[] = [];
    const deliveries: DeliveryRow[] = [];
    const auditLogs: Array<Record<string, unknown>> = [];

    const prisma = {
      integrationApiKey: {
        findMany: vi.fn(async () =>
          keys.map((k) => ({
            id: k.id,
            name: k.name,
            keyPrefix: k.keyPrefix,
            scopes: k.scopes,
            branchIds: k.branchIds,
            expiresAt: k.expiresAt,
            lastUsedAt: k.lastUsedAt,
            revokedAt: k.revokedAt,
            createdAt: k.createdAt,
          })),
        ),
        findUnique: vi.fn(
          async ({ where }: { where: { id: string } }) =>
            keys.find((k) => k.id === where.id) ?? null,
        ),
        create: vi.fn(
          async ({
            data,
          }: {
            data: Omit<KeyRow, 'id' | 'createdAt' | 'lastUsedAt' | 'revokedAt'>;
          }) => {
            const row: KeyRow = {
              ...data,
              id: `ikey-${keys.length + 1}`,
              lastUsedAt: null,
              revokedAt: null,
              createdAt: new Date(),
            };
            keys.push(row);
            return {
              id: row.id,
              name: row.name,
              keyPrefix: row.keyPrefix,
              scopes: row.scopes,
              branchIds: row.branchIds,
              expiresAt: row.expiresAt,
              createdAt: row.createdAt,
            };
          },
        ),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<KeyRow> }) => {
          const idx = keys.findIndex((k) => k.id === where.id);
          keys[idx] = { ...keys[idx], ...data };
          return keys[idx];
        }),
      },
      integrationWebhookSubscription: {
        findMany: vi.fn(async () =>
          webhooks.map((w) => ({
            id: w.id,
            url: w.url,
            eventTypes: w.eventTypes,
            isActive: w.isActive,
            createdAt: w.createdAt,
            updatedAt: w.updatedAt,
            _count: {
              deliveries: deliveries.filter((d) => d.subscriptionId === w.id).length,
            },
          })),
        ),
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          const w = webhooks.find((item) => item.id === where.id);
          if (!w) return null;
          return {
            id: w.id,
            url: w.url,
            eventTypes: w.eventTypes,
            isActive: w.isActive,
            createdAt: w.createdAt,
            updatedAt: w.updatedAt,
            _count: {
              deliveries: deliveries.filter((d) => d.subscriptionId === w.id).length,
            },
          };
        }),
        create: vi.fn(
          async ({
            data,
          }: {
            data: Omit<WebhookRow, 'id' | 'isActive' | 'createdAt' | 'updatedAt'>;
          }) => {
            const now = new Date();
            const row: WebhookRow = {
              ...data,
              id: `wh-${webhooks.length + 1}`,
              isActive: true,
              createdAt: now,
              updatedAt: now,
            };
            webhooks.push(row);
            return {
              id: row.id,
              url: row.url,
              eventTypes: row.eventTypes,
              isActive: row.isActive,
              createdAt: row.createdAt,
            };
          },
        ),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Partial<WebhookRow> }) => {
            const idx = webhooks.findIndex((w) => w.id === where.id);
            webhooks[idx] = { ...webhooks[idx], ...data, updatedAt: new Date() };
            const w = webhooks[idx];
            return {
              id: w.id,
              url: w.url,
              eventTypes: w.eventTypes,
              isActive: w.isActive,
              createdAt: w.createdAt,
              updatedAt: w.updatedAt,
              _count: {
                deliveries: deliveries.filter((d) => d.subscriptionId === w.id).length,
              },
            };
          },
        ),
        delete: vi.fn(async ({ where }: { where: { id: string } }) => {
          const idx = webhooks.findIndex((w) => w.id === where.id);
          const [removed] = webhooks.splice(idx, 1);
          return removed;
        }),
      },
      integrationWebhookDelivery: {
        findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> }) => {
          return deliveries
            .filter((d) => {
              if (where?.subscriptionId && d.subscriptionId !== where.subscriptionId) {
                return false;
              }
              if (where?.status && d.status !== where.status) {
                return false;
              }
              if (Array.isArray(where?.OR)) {
                return (
                  d.status === 'DEAD_LETTER' || (d.status === 'PENDING' && d.lastError !== null)
                );
              }
              return true;
            })
            .map((d) => {
              const sub = webhooks.find((w) => w.id === d.subscriptionId);
              return {
                ...d,
                subscription: sub
                  ? { id: sub.id, url: sub.url, isActive: sub.isActive }
                  : undefined,
              };
            });
        }),
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          const d = deliveries.find((item) => item.id === where.id);
          if (!d) return null;
          const sub = webhooks.find((w) => w.id === d.subscriptionId);
          return {
            ...d,
            subscription: sub
              ? { id: sub.id, url: sub.url, isActive: sub.isActive }
              : { id: d.subscriptionId, url: '', isActive: false },
          };
        }),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Partial<DeliveryRow> }) => {
            const idx = deliveries.findIndex((d) => d.id === where.id);
            deliveries[idx] = { ...deliveries[idx], ...data, updatedAt: new Date() };
            return deliveries[idx];
          },
        ),
      },
    };

    const audit = {
      record: vi.fn(async (entry: Record<string, unknown>) => {
        auditLogs.push(entry);
      }),
    };
    const crypto = {
      encrypt: vi.fn((buf: Buffer) => Buffer.from(`enc:${buf.toString('hex')}`)),
      decrypt: vi.fn((buf: Buffer) => buf),
    };

    const service = new IntegrationsService(
      prisma as unknown as PrismaService,
      audit as never,
      crypto as never,
    );
    const controller = new IntegrationAdminController(service);

    return { service, controller, prisma, keys, webhooks, deliveries, auditLogs };
  }

  it('creates API key returning plaintext once, masks on GET without secretHash, and revokes cleanly', async () => {
    const { service, auditLogs } = createIntegrationsHarness();

    const created = await service.createKey(
      {
        name: '  POS Kho Hà Nội  ',
        scopes: ['employees:read', 'kpi-events:write'],
      },
      { actorId: 'u-admin' },
    );

    expect(created.name).toBe('POS Kho Hà Nội');
    expect(created.apiKey).toMatch(/^nxs_[0-9a-f]{12}\./);
    expect(created.maskedKey).toBe(`${created.keyPrefix}.••••••••`);
    expect(created.isActive).toBe(true);
    expect(created.isExpired).toBe(false);
    expect(created).not.toHaveProperty('secretHash');

    // Audit log must NEVER store plaintext apiKey or secretHash
    expect(JSON.stringify(auditLogs[0])).not.toContain(created.apiKey);
    expect(JSON.stringify(auditLogs[0])).not.toContain('secretHash');

    // GET list returns safe metadata only
    const listed = await service.listKeys();
    expect(listed).toHaveLength(1);
    expect(listed[0]).not.toHaveProperty('apiKey');
    expect(listed[0]).not.toHaveProperty('secretHash');
    expect(listed[0].maskedKey).toBe(`${created.keyPrefix}.••••••••`);
    expect(listed[0].isActive).toBe(true);

    // Revoke marks revokedAt and isActive=false
    const revoked = await service.revokeKey(created.id, { actorId: 'u-admin' });
    expect(revoked.success).toBe(true);
    expect(revoked.alreadyRevoked).toBe(false);
    expect(revoked.revokedAt).not.toBeNull();

    const afterRevoke = await service.listKeys();
    expect(afterRevoke[0].isActive).toBe(false);
    expect(afterRevoke[0].revokedAt).not.toBeNull();

    // Idempotent second revoke
    const revokedAgain = await service.revokeKey(created.id, { actorId: 'u-admin' });
    expect(revokedAgain.alreadyRevoked).toBe(true);
  });

  it('supports full webhook CRUD, blocks SSRF metadata IP 169.254.169.254, filters DEAD_LETTER/FAILED, and replays safely', async () => {
    const { service, webhooks, deliveries, auditLogs } = createIntegrationsHarness();

    // SSRF & invalid URLs rejected on create
    for (const badUrl of [
      'https://169.254.169.254/latest/meta-data',
      'http://pos.example.vn/hook',
      'https://localhost/hook',
      'https://10.0.0.1/hook',
      'https://[::ffff:169.254.169.254]/hook',
    ]) {
      await expect(
        service.createWebhook(badUrl, ['kpi.event.accepted'], { actorId: 'u-admin' }),
      ).rejects.toThrow(BadRequestException);
    }

    // Create valid webhook
    const created = await service.createWebhook(
      'https://pos.example.vn/webhooks/kpi',
      ['kpi.event.accepted'],
      { actorId: 'u-admin' },
    );
    expect(created.secret).toMatch(/^[0-9a-f]{64}$/);
    expect(created.hasSecret).toBe(true);
    expect(JSON.stringify(auditLogs[0])).not.toContain(created.secret);

    // GET never leaks secret or secretCiphertext
    const list = await service.listWebhooks();
    expect(list).toHaveLength(1);
    expect(list[0].hasSecret).toBe(true);
    expect(list[0].deliveryCount).toBe(0);
    expect(list[0]).not.toHaveProperty('secret');
    expect(list[0]).not.toHaveProperty('secretCiphertext');

    // PATCH/PUT update URL (blocks SSRF on update too!) & toggle isActive
    await expect(
      service.updateWebhook(
        created.id,
        { url: 'https://169.254.169.254/steal' },
        { actorId: 'u-admin' },
      ),
    ).rejects.toThrow(BadRequestException);

    const dtoCheck = plainToInstance(UpdateIntegrationWebhookDto, {
      url: 'https://pos.example.vn/webhooks/kpi-v2',
      eventTypes: ['kpi.event.accepted'],
      isActive: false,
    });
    expect(await validate(dtoCheck)).toHaveLength(0);

    const updated = await service.updateWebhook(
      created.id,
      {
        url: 'https://pos.example.vn/webhooks/kpi-v2',
        eventTypes: ['kpi.event.accepted'],
        isActive: false,
      },
      { actorId: 'u-admin' },
    );
    expect(updated.url).toBe('https://pos.example.vn/webhooks/kpi-v2');
    expect(updated.isActive).toBe(false);
    expect(updated.hasSecret).toBe(true);

    // Re-enable before replay test
    await service.updateWebhook(created.id, { isActive: true }, { actorId: 'u-admin' });

    // Seed deliveries: 1 DEAD_LETTER, 1 failed PENDING, 1 DELIVERED
    const now = new Date();
    deliveries.push(
      {
        id: 'del-dlq',
        subscriptionId: created.id,
        eventType: 'kpi.event.accepted',
        payload: { externalId: 'evt-1' },
        status: 'DEAD_LETTER',
        attempts: 5,
        nextAttemptAt: now,
        lastStatusCode: 502,
        lastError: 'HTTP 502',
        deliveredAt: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'del-failed-pending',
        subscriptionId: created.id,
        eventType: 'kpi.event.accepted',
        payload: { externalId: 'evt-2' },
        status: 'PENDING',
        attempts: 2,
        nextAttemptAt: now,
        lastStatusCode: 503,
        lastError: 'HTTP 503',
        deliveredAt: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'del-ok',
        subscriptionId: created.id,
        eventType: 'kpi.event.accepted',
        payload: { externalId: 'evt-3' },
        status: 'DELIVERED',
        attempts: 1,
        nextAttemptAt: now,
        lastStatusCode: 200,
        lastError: null,
        deliveredAt: now,
        createdAt: now,
        updatedAt: now,
      },
    );

    const dlqOnly = await service.listWebhookDeliveries({ status: 'DEAD_LETTER' });
    expect(dlqOnly.map((d) => d.id)).toEqual(['del-dlq']);

    const failedOnly = await service.listWebhookDeliveries({ status: 'FAILED' });
    expect(failedOnly.map((d) => d.id)).toEqual(['del-dlq', 'del-failed-pending']);

    // Replay DEAD_LETTER succeeds and resets status/attempts
    const replayedDlq = await service.replayWebhookDelivery('del-dlq', { actorId: 'u-admin' });
    expect(replayedDlq.status).toBe('PENDING');
    expect(replayedDlq.attempts).toBe(0);
    expect(replayedDlq.lastError).toBeNull();

    // Replay failed PENDING also succeeds
    const replayedFailed = await service.replayWebhookDelivery('del-failed-pending', {
      actorId: 'u-admin',
    });
    expect(replayedFailed.status).toBe('PENDING');
    expect(replayedFailed.attempts).toBe(0);

    // Replay DELIVERED -> 400, unknown ID -> 404
    await expect(service.replayWebhookDelivery('del-ok', { actorId: 'u-admin' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.replayWebhookDelivery('del-missing', { actorId: 'u-admin' }),
    ).rejects.toThrow(NotFoundException);

    // Delete webhook WITH deliveries -> soft DEACTIVATED (preserves delivery logs)
    const softDel = await service.deactivateWebhook(created.id, { actorId: 'u-admin' });
    expect(softDel).toEqual({
      success: true,
      id: created.id,
      mode: 'DEACTIVATED',
      deleted: false,
      deactivated: true,
    });
    expect(webhooks).toHaveLength(1);
    expect(webhooks[0].isActive).toBe(false);

    // Unused webhook -> HARD_DELETE
    const unused = await service.createWebhook('https://pos.example.vn/webhooks/unused', [], {
      actorId: 'u-admin',
    });
    const hardDel = await service.deactivateWebhook(unused.id, { actorId: 'u-admin' });
    expect(hardDel).toEqual({
      success: true,
      id: unused.id,
      mode: 'HARD_DELETE',
      deleted: true,
      deactivated: false,
    });
    expect(webhooks.find((w) => w.id === unused.id)).toBeUndefined();

    // Catalog returns exported constants matching @nexus/shared
    const catalog = service.listWebhookEvents();
    expect(catalog.availableEvents).toEqual([...INTEGRATION_WEBHOOK_EVENT_OPTIONS]);
    expect(catalog.availableScopes).toEqual([...INTEGRATION_API_KEY_SCOPE_OPTIONS]);
  });

  it('enforces scope=ALL RBAC: Admin=200, integration:update(ALL) can create/revoke keys, Manager=read-only, Branch/HR=403', async () => {
    const { controller } = createIntegrationsHarness();

    // Manager (integration:read ALL) can read, blocked from writes/replay
    await expect(controller.list(MANAGER_READ_ONLY_USER)).resolves.toEqual([]);
    await expect(controller.listWebhooks(MANAGER_READ_ONLY_USER)).resolves.toEqual([]);
    await expect(controller.listWebhookDeliveries({}, MANAGER_READ_ONLY_USER)).resolves.toEqual([]);
    expect(
      controller.listWebhookEvents(MANAGER_READ_ONLY_USER).availableEvents.length,
    ).toBeGreaterThan(0);

    expect(() =>
      controller.create({ name: 'Blocked', scopes: ['employees:read'] }, MANAGER_READ_ONLY_USER),
    ).toThrow(ForbiddenException);
    expect(() => controller.revoke('k1', MANAGER_READ_ONLY_USER)).toThrow(ForbiddenException);
    expect(() => controller.revokePost('k1', MANAGER_READ_ONLY_USER)).toThrow(ForbiddenException);
    expect(() =>
      controller.updateWebhook('w1', { isActive: false }, MANAGER_READ_ONLY_USER),
    ).toThrow(ForbiddenException);
    expect(() => controller.replayWebhookDelivery('d1', MANAGER_READ_ONLY_USER)).toThrow(
      ForbiddenException,
    );

    // Role with integration:update (ALL) (without separate integration:create/delete) can create & revoke API keys
    const createdByUpdateRole = await controller.create(
      { name: 'Ops Key', scopes: ['branches:read'] },
      UPDATE_ONLY_ALL_USER,
    );
    expect(createdByUpdateRole.apiKey).toMatch(/^nxs_/);
    const revokedByUpdateRole = await controller.revokePost(
      createdByUpdateRole.id,
      UPDATE_ONLY_ALL_USER,
    );
    expect(revokedByUpdateRole.success).toBe(true);

    // Branch-scoped & HR without integration permissions are blocked on every route
    for (const deniedUser of [BRANCH_SCOPED_USER, HR_NO_INTEGRATION_USER]) {
      expect(() => controller.list(deniedUser)).toThrow(ForbiddenException);
      expect(() =>
        controller.create({ name: 'X', scopes: ['employees:read'] }, deniedUser),
      ).toThrow(ForbiddenException);
      expect(() => controller.revoke('k1', deniedUser)).toThrow(ForbiddenException);
      expect(() => controller.revokePost('k1', deniedUser)).toThrow(ForbiddenException);
      expect(() => controller.listWebhooks(deniedUser)).toThrow(ForbiddenException);
      expect(() => controller.listWebhookEvents(deniedUser)).toThrow(ForbiddenException);
      expect(() => controller.updateWebhook('w1', { isActive: false }, deniedUser)).toThrow(
        ForbiddenException,
      );
      expect(() => controller.replaceWebhook('w1', { isActive: false }, deniedUser)).toThrow(
        ForbiddenException,
      );
      expect(() => controller.deactivateWebhook('w1', deniedUser)).toThrow(ForbiddenException);
      expect(() => controller.listWebhookDeliveries({}, deniedUser)).toThrow(ForbiddenException);
      expect(() => controller.replayWebhookDelivery('d1', deniedUser)).toThrow(ForbiddenException);
    }

    // Admin passes
    await expect(controller.list(ADMIN_USER)).resolves.toHaveLength(1);
  });

  it('redacts keyHash/rawKey/secret in GET /audit-logs while preserving boolean secretReturnedOnce/hasSecret and supporting all Phase 3 entities', async () => {
    const phase3Entities = [
      'IntegrationSetting',
      'IntegrationApiKey',
      'IntegrationKpiField',
      'IntegrationWebhookSubscription',
      'IntegrationWebhookDelivery',
      'SessionPolicySettings',
      'UserSession',
      'PasswordPolicySettings',
      'LeaveType',
      'NotificationChannelSettings',
      'SystemConfigBackup',
      'IpSecuritySettings',
    ];
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'audit-1',
        entity: 'IntegrationWebhookSubscription',
        action: 'CREATE',
        before: { keyHash: 'sha256-leaked', rawKey: 'nxs_raw_secret' },
        after: {
          url: 'https://pos.example.vn/hook',
          secretReturnedOnce: true,
          hasSecret: true,
          secret: 'hex-signing-secret',
        },
      },
    ]);
    const dashboard = new DashboardService({
      auditLog: { findMany },
    } as unknown as PrismaService);

    const rows = await dashboard.auditLogs({
      entity: phase3Entities.join(','),
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { entity: { in: phase3Entities } },
      }),
    );
    expect(rows[0].before).toEqual({
      keyHash: '[REDACTED]',
      rawKey: '[REDACTED]',
    });
    expect(rows[0].after).toEqual({
      url: 'https://pos.example.vn/hook',
      secretReturnedOnce: true,
      hasSecret: true,
      secret: '[REDACTED]',
    });
  });
});
