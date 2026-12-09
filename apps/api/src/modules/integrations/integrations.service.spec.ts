import { vi } from 'vitest';
import { createHash, createHmac } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IntegrationsService } from './integrations.service';
import { IntegrationDataController } from './integrations.controller';
import {
  CreateIntegrationWebhookDto,
  INTEGRATION_WEBHOOK_EVENT_OPTIONS,
  UpdateIntegrationWebhookDto,
} from './dto/integration.dto';

type StoredKpiEvent = {
  apiKeyId: string;
  externalId: string;
  employeeId: string;
  branchId: string;
};

type StoredIdempotencyRecord = {
  apiKeyId: string;
  endpoint: string;
  idempotencyKey: string;
  requestHash: string;
  response: unknown;
};

type StoredWebhookDelivery = {
  subscriptionId: string;
  eventType: string;
  payload: unknown;
};

/**
 * Regression test requested by codex 6 luna:
 * Verifies atomic outbox persistence in IntegrationsService.createKpiEvent.
 *
 * When writing IntegrationWebhookDelivery fails, the entire transaction must
 * roll back both IntegrationKpiEvent and IntegrationIdempotencyRecord so a
 * subsequent POS retry with the same Idempotency-Key never replays a false
 * `{ accepted: true }` response while silently losing the outbound webhook.
 */
describe('IntegrationsService.createKpiEvent atomic KPI outbox regression', () => {
  const rawApiKey = 'nxs_aabbccddeeff.synthetic-secret-for-unit-test-only';
  const keyPrefix = 'nxs_aabbccddeeff';
  const secretHash = createHash('sha256').update(rawApiKey).digest('hex');

  const dto = {
    externalId: 'pos-outbox-atomic-001',
    employeeId: 'emp-pilot-01',
    branchId: 'branch-pilot-hn',
    occurredAt: '2026-12-01T09:00:00.000Z',
    salesAmount: 550000,
    orderCount: 2,
    currency: 'VND',
    payload: { customerCount: 2 },
  };

  function createTransactionalPrismaMock(options: { failDeliveryOnce: boolean }) {
    let kpiEvents: StoredKpiEvent[] = [];
    let idempotencyRecords: StoredIdempotencyRecord[] = [];
    let webhookDeliveries: StoredWebhookDelivery[] = [];
    let failNextDelivery = options.failDeliveryOnce;
    let deliveryWriteUsedTx = false;

    const makeClient = (inTx: boolean) => ({
      companySetting: {
        findUnique: vi.fn(async () => ({ integrationApiEnabled: true })),
      },
      integrationApiKey: {
        findUnique: vi.fn(async ({ where }: { where: { keyPrefix: string } }) =>
          where.keyPrefix === keyPrefix
            ? {
                id: 'ikey-pilot-01',
                keyPrefix,
                secretHash,
                scopes: ['kpi-events:write'],
                branchIds: ['branch-pilot-hn'],
                expiresAt: null,
                revokedAt: null,
                createdById: 'user-admin-01',
              }
            : null,
        ),
        update: vi.fn(async () => ({ id: 'ikey-pilot-01' })),
      },
      integrationKpiField: {
        findMany: vi.fn(async () => []),
      },
      integrationIdempotencyRecord: {
        findUnique: vi.fn(
          async ({
            where,
          }: {
            where: {
              apiKeyId_endpoint_idempotencyKey: {
                apiKeyId: string;
                endpoint: string;
                idempotencyKey: string;
              };
            };
          }) => {
            const k = where.apiKeyId_endpoint_idempotencyKey;
            return (
              idempotencyRecords.find(
                (r) =>
                  r.apiKeyId === k.apiKeyId &&
                  r.endpoint === k.endpoint &&
                  r.idempotencyKey === k.idempotencyKey,
              ) ?? null
            );
          },
        ),
        create: vi.fn(async ({ data }: { data: StoredIdempotencyRecord }) => {
          idempotencyRecords.push({ ...data });
          return data;
        }),
      },
      employee: {
        findFirst: vi.fn(async () => ({ id: dto.employeeId })),
      },
      branch: {
        findFirst: vi.fn(async () => ({ id: dto.branchId })),
      },
      integrationKpiEvent: {
        findUnique: vi.fn(
          async ({
            where,
          }: {
            where: { apiKeyId_externalId: { apiKeyId: string; externalId: string } };
          }) =>
            kpiEvents.find(
              (e) =>
                e.apiKeyId === where.apiKeyId_externalId.apiKeyId &&
                e.externalId === where.apiKeyId_externalId.externalId,
            ) ?? null,
        ),
        create: vi.fn(async ({ data }: { data: StoredKpiEvent }) => {
          kpiEvents.push({
            apiKeyId: data.apiKeyId,
            externalId: data.externalId,
            employeeId: data.employeeId,
            branchId: data.branchId,
          });
          return data;
        }),
      },
      integrationWebhookSubscription: {
        findMany: vi.fn(async () => [{ id: 'wh-sub-01' }]),
      },
      integrationWebhookDelivery: {
        create: vi.fn(async ({ data }: { data: StoredWebhookDelivery }) => {
          deliveryWriteUsedTx = deliveryWriteUsedTx || inTx;
          if (failNextDelivery) {
            failNextDelivery = false;
            throw new Error('Simulated IntegrationWebhookDelivery write failure');
          }
          webhookDeliveries.push({ ...data });
          return data;
        }),
        createMany: vi.fn(async ({ data }: { data: StoredWebhookDelivery[] }) => {
          deliveryWriteUsedTx = deliveryWriteUsedTx || inTx;
          if (failNextDelivery) {
            failNextDelivery = false;
            throw new Error('Simulated IntegrationWebhookDelivery write failure');
          }
          for (const row of data) webhookDeliveries.push({ ...row });
          return { count: data.length };
        }),
      },
    });

    const rootClient = makeClient(false);
    const prisma = {
      ...rootClient,
      $transaction: vi.fn(
        async <T>(callback: (tx: ReturnType<typeof makeClient>) => Promise<T>) => {
          // Snapshot state before transaction so thrown errors roll back atomically.
          const snapEvents = [...kpiEvents];
          const snapIdem = [...idempotencyRecords];
          const snapDeliveries = [...webhookDeliveries];
          const txClient = makeClient(true);
          try {
            return await callback(txClient);
          } catch (error) {
            kpiEvents = snapEvents;
            idempotencyRecords = snapIdem;
            webhookDeliveries = snapDeliveries;
            throw error;
          }
        },
      ),
    };

    return {
      prisma,
      getState: () => ({
        kpiEvents: [...kpiEvents],
        idempotencyRecords: [...idempotencyRecords],
        webhookDeliveries: [...webhookDeliveries],
        deliveryWriteUsedTx,
      }),
    };
  }

  it('rolls back IntegrationKpiEvent and IntegrationIdempotencyRecord when IntegrationWebhookDelivery creation fails, so retry queues the outbound webhook', async () => {
    const { prisma, getState } = createTransactionalPrismaMock({
      failDeliveryOnce: true,
    });
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const crypto = {
      encrypt: vi.fn((b: Buffer) => b),
      decrypt: vi.fn((b: Buffer) => b),
    };
    const service = new IntegrationsService(prisma as never, audit as never, crypto as never);

    // 1. First call fails during IntegrationWebhookDelivery persistence.
    await expect(service.createKpiEvent(rawApiKey, 'idem-atomic-001', dto)).rejects.toThrow(
      'Simulated IntegrationWebhookDelivery write failure',
    );

    // All three writes must share the same transaction; failure must roll back
    // IntegrationKpiEvent and IntegrationIdempotencyRecord completely.
    const afterFailure = getState();
    expect({
      deliveryWriteUsedTx: afterFailure.deliveryWriteUsedTx,
      kpiEventCount: afterFailure.kpiEvents.length,
      idempotencyRecordCount: afterFailure.idempotencyRecords.length,
      webhookDeliveryCount: afterFailure.webhookDeliveries.length,
    }).toEqual({
      deliveryWriteUsedTx: true,
      kpiEventCount: 0,
      idempotencyRecordCount: 0,
      webhookDeliveryCount: 0,
    });

    // 2. Retry with the SAME Idempotency-Key after DB recovers must NOT replay
    // a stale accepted response without enqueuing the outbound webhook.
    const retryResult = await service.createKpiEvent(rawApiKey, 'idem-atomic-001', dto);
    expect(retryResult).toEqual({
      accepted: true,
      externalId: dto.externalId,
    });
    const afterRetry = getState();
    expect(afterRetry.kpiEvents).toHaveLength(1);
    expect(afterRetry.idempotencyRecords).toHaveLength(1);
    expect(afterRetry.webhookDeliveries).toHaveLength(1);
  });

  it('does not return a false idempotent replay with zero outbound webhooks when retrying after a delivery-write failure', async () => {
    const { prisma, getState } = createTransactionalPrismaMock({
      failDeliveryOnce: true,
    });
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const crypto = {
      encrypt: vi.fn((b: Buffer) => b),
      decrypt: vi.fn((b: Buffer) => b),
    };
    const service = new IntegrationsService(prisma as never, audit as never, crypto as never);

    await expect(service.createKpiEvent(rawApiKey, 'idem-atomic-retry-002', dto)).rejects.toThrow(
      'Simulated IntegrationWebhookDelivery write failure',
    );

    // Retry once transient error clears: webhook MUST be enqueued (count = 1).
    const retryResult = await service.createKpiEvent(rawApiKey, 'idem-atomic-retry-002', dto);
    expect(retryResult).toEqual({
      accepted: true,
      externalId: dto.externalId,
    });
    expect(getState().webhookDeliveries).toHaveLength(1);
  });
});

describe('IntegrationsService.employees Petshop sync extension', () => {
  const rawApiKey = 'nxs_112233445566.synthetic-employees-secret-for-test';
  const keyPrefix = 'nxs_112233445566';
  const secretHash = createHash('sha256').update(rawApiKey).digest('hex');

  function makeEmployeesHarness(options?: {
    branchIds?: string[];
    rows?: Array<Record<string, unknown>>;
  }) {
    const updatedAt = new Date('2026-12-08T07:00:00.000Z');
    const defaultRows = options?.rows ?? [
      {
        id: 'emp-01',
        employeeNo: 'NV001',
        fullName: 'Hoàng Thị Anh Thư',
        jobTitle: 'Nhân viên bán hàng',
        photoUrl: 'https://hr.petshophanoi.com/photos/nv001.jpg',
        email: 'thu@example.com',
        phone: '0339876138',
        workStatus: 'PERMANENT',
        primaryBranch: { id: 'br-1', code: 'KT202', name: '202 Khâm Thiên' },
        department: { code: 'SALES', name: 'Bán hàng' },
        position: { title: 'Nhân viên bán hàng' },
        user: { username: 'anh.thu' },
        updatedAt,
        deletedAt: null,
      },
      {
        id: 'emp-02',
        employeeNo: 'NV002',
        fullName: 'Nguyễn Văn B',
        jobTitle: 'Thu ngân',
        photoUrl: null,
        email: 'b@example.com',
        phone: null,
        workStatus: 'INACTIVE',
        primaryBranch: null,
        department: null,
        position: null,
        user: null,
        updatedAt,
        deletedAt: new Date('2026-12-08T07:30:00.000Z'),
      },
    ];

    const prisma = {
      companySetting: {
        findUnique: vi.fn().mockResolvedValue({ integrationApiEnabled: true }),
      },
      integrationApiKey: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'ikey-emp-01',
          keyPrefix,
          secretHash,
          scopes: ['employees:read'],
          branchIds: options?.branchIds ?? [],
          expiresAt: null,
          revokedAt: null,
          createdById: 'u-admin',
        }),
        update: vi.fn().mockResolvedValue({ id: 'ikey-emp-01' }),
      },
      employee: {
        findMany: vi.fn().mockResolvedValue(defaultRows),
      },
    };
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const crypto = {
      encrypt: vi.fn((b: Buffer) => b),
      decrypt: vi.fn((b: Buffer) => b),
    };
    const service = new IntegrationsService(prisma as never, audit as never, crypto as never);
    const controller = new IntegrationDataController(service);
    return { prisma, service, controller, updatedAt };
  }

  it('returns all 14 mapped employee fields and preserves cursor pagination envelope by default (includeInactive=false)', async () => {
    const { prisma, controller, updatedAt } = makeEmployeesHarness();

    const page = await controller.employees(rawApiKey, undefined, 1);

    expect(prisma.employee.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          deletedAt: null,
          workStatus: { notIn: ['INACTIVE', 'ABANDONED'] },
        },
        select: expect.objectContaining({
          id: true,
          employeeNo: true,
          fullName: true,
          jobTitle: true,
          photoUrl: true,
          email: true,
          phone: true,
          workStatus: true,
          primaryBranch: { select: { id: true, code: true, name: true } },
          department: { select: { code: true, name: true } },
          position: { select: { title: true } },
          user: { select: { username: true } },
          updatedAt: true,
          deletedAt: true,
        }),
        take: 2,
      }),
    );

    expect(page).toEqual({
      items: [
        {
          id: 'emp-01',
          employeeNo: 'NV001',
          username: 'anh.thu',
          fullName: 'Hoàng Thị Anh Thư',
          jobTitle: 'Nhân viên bán hàng',
          photoUrl: 'https://hr.petshophanoi.com/photos/nv001.jpg',
          email: 'thu@example.com',
          phone: '0339876138',
          workStatus: 'PERMANENT',
          primaryBranch: { id: 'br-1', code: 'KT202', name: '202 Khâm Thiên' },
          department: { code: 'SALES', name: 'Bán hàng' },
          position: { title: 'Nhân viên bán hàng' },
          updatedAt,
          deletedAt: null,
        },
      ],
      nextCursor: 'emp-01',
      integration: keyPrefix,
    });
    expect(page.items[0]).not.toHaveProperty('user');
  });

  it('supports includeInactive=true, updatedSince ISO-8601 filter, and key.branchIds scoping', async () => {
    const { prisma, controller } = makeEmployeesHarness({
      branchIds: ['br-1', 'br-2'],
    });
    const since = '2026-12-08T00:00:00.000Z';

    const result = await controller.employees(rawApiKey, undefined, 50, 'true', since);

    expect(prisma.employee.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          updatedAt: { gte: new Date(since) },
          primaryBranchId: { in: ['br-1', 'br-2'] },
        },
      }),
    );
    expect(result.items).toHaveLength(2);
    expect(result.items[1]).toMatchObject({
      id: 'emp-02',
      username: null,
      workStatus: 'INACTIVE',
      primaryBranch: null,
      department: null,
      position: null,
    });
    expect(result.items[1].deletedAt).toEqual(new Date('2026-12-08T07:30:00.000Z'));
  });

  it('rejects invalid updatedSince or includeInactive query parameters with BadRequestException', async () => {
    const { service } = makeEmployeesHarness();

    await expect(
      service.employees(rawApiKey, undefined, 50, { updatedSince: 'not-a-date' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.employees(rawApiKey, undefined, 50, { updatedSince: '2026-02-31' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.employees(rawApiKey, undefined, 50, {
        includeInactive: 'yes' as unknown as 'true',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('IntegrationsService employee webhook events & HMAC-SHA256 signing', () => {
  it('registers employee.updated, employee.status_changed, and employee.terminated in options & DTO validation', async () => {
    const keys = INTEGRATION_WEBHOOK_EVENT_OPTIONS.map((item) => item.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'kpi.event.accepted',
        'employee.updated',
        'employee.status_changed',
        'employee.terminated',
      ]),
    );

    const validCreate = plainToInstance(CreateIntegrationWebhookDto, {
      url: 'https://petshop.example.vn/api/staff/webhooks/nexus-ecm',
      eventTypes: ['employee.updated', 'employee.status_changed', 'employee.terminated'],
    });
    expect(await validate(validCreate)).toHaveLength(0);

    const validUpdate = plainToInstance(UpdateIntegrationWebhookDto, {
      eventTypes: ['employee.terminated'],
      isActive: true,
    });
    expect(await validate(validUpdate)).toHaveLength(0);

    const invalidCreate = plainToInstance(CreateIntegrationWebhookDto, {
      url: 'https://petshop.example.vn/api/staff/webhooks/nexus-ecm',
      eventTypes: ['employee.unknown_event'],
    });
    const errors = await validate(invalidCreate);
    expect(errors.map((e) => e.property)).toContain('eventTypes');
  });

  it('emits employee webhook events via emitWebhookEvent (with optional tx) and signs deliveries with HMAC-SHA256 headers', async () => {
    const signingSecret = 'synthetic-hmac-secret-for-employee-webhook-test';
    const storedDeliveries: Array<{
      id: string;
      subscriptionId: string;
      eventType: string;
      payload: Record<string, unknown>;
      status: string;
      attempts: number;
      subscription: { url: string; secretCiphertext: Buffer };
    }> = [];

    const tx = {
      integrationWebhookSubscription: {
        findMany: vi.fn().mockResolvedValue([{ id: 'sub-petshop-1' }]),
      },
      integrationWebhookDelivery: {
        createMany: vi.fn(
          async ({
            data,
          }: {
            data: Array<{
              subscriptionId: string;
              eventType: string;
              payload: Record<string, unknown>;
            }>;
          }) => {
            for (const row of data) {
              storedDeliveries.push({
                id: `del-${storedDeliveries.length + 1}`,
                subscriptionId: row.subscriptionId,
                eventType: row.eventType,
                payload: row.payload,
                status: 'PENDING',
                attempts: 0,
                subscription: {
                  url: 'https://petshop.example.vn/api/staff/webhooks/nexus-ecm',
                  secretCiphertext: Buffer.from(signingSecret, 'utf8'),
                },
              });
            }
            return { count: data.length };
          },
        ),
      },
    };

    const prisma = {
      integrationWebhookSubscription: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      integrationWebhookDelivery: {
        findMany: vi.fn(async () => storedDeliveries.filter((d) => d.status === 'PENDING')),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const item = storedDeliveries.find((d) => d.id === where.id);
            if (item) {
              item.status = (data.status as string) ?? item.status;
            }
            return item;
          },
        ),
      },
    };
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const crypto = {
      encrypt: vi.fn((b: Buffer) => b),
      decrypt: vi.fn((b: Buffer) => b),
    };
    const service = new IntegrationsService(prisma as never, audit as never, crypto as never);

    const payload = {
      employeeId: 'emp-01',
      employeeNo: 'NV001',
      fullName: 'Hoàng Thị Anh Thư',
      workStatus: 'INACTIVE',
      previousWorkStatus: 'PERMANENT',
      primaryBranchCode: 'KT202',
      updatedAt: '2026-12-08T07:30:00.000Z',
      deletedAt: null,
    };

    await service.emitWebhookEvent('employee.terminated', payload, tx as never);

    expect(tx.integrationWebhookSubscription.findMany).toHaveBeenCalledWith({
      where: {
        isActive: true,
        OR: [{ eventTypes: { isEmpty: true } }, { eventTypes: { has: 'employee.terminated' } }],
      },
      select: { id: true },
    });
    expect(storedDeliveries).toHaveLength(1);
    expect(storedDeliveries[0]).toMatchObject({
      subscriptionId: 'sub-petshop-1',
      eventType: 'employee.terminated',
      payload,
    });

    let capturedRequest: { url: string; headers: Record<string, string>; body: string } | undefined;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      capturedRequest = {
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: String(init?.body ?? ''),
      };
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    try {
      await (
        service as unknown as { processDueWebhooks: () => Promise<void> }
      ).processDueWebhooks();
    } finally {
      fetchSpy.mockRestore();
    }

    expect(capturedRequest).toBeDefined();
    expect(capturedRequest?.url).toBe('https://petshop.example.vn/api/staff/webhooks/nexus-ecm');
    expect(capturedRequest?.headers['x-nexus-event']).toBe('employee.terminated');
    expect(capturedRequest?.headers['x-nexus-delivery']).toBe('del-1');
    const timestamp = capturedRequest?.headers['x-nexus-timestamp'] ?? '';
    expect(timestamp).toMatch(/^\d+$/);
    const expectedSig = `sha256=${createHmac('sha256', signingSecret)
      .update(`${timestamp}.${capturedRequest?.body ?? ''}`)
      .digest('hex')}`;
    expect(capturedRequest?.headers['x-nexus-signature']).toBe(expectedSig);
    expect(JSON.parse(capturedRequest?.body ?? '{}')).toEqual(payload);
    expect(storedDeliveries[0].status).toBe('DELIVERED');
  });
});
