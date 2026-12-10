import { vi } from 'vitest';
import * as argon2 from 'argon2';
import { createHash, createHmac } from 'node:crypto';
import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IntegrationsService } from './integrations.service';
import {
  IntegrationDataController,
  resolveAuthVerifyThrottleTracker,
} from './integrations.controller';
import {
  CreateIntegrationWebhookDto,
  INTEGRATION_API_KEY_SCOPE_OPTIONS,
  INTEGRATION_SCOPES,
  INTEGRATION_WEBHOOK_EVENT_OPTIONS,
  UpdateIntegrationWebhookDto,
  VerifyIntegrationAuthDto,
} from './dto/integration.dto';
import { IpSecurityService } from '../security/ip-security.service';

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
        userId: 'user-01',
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
        user: { id: 'user-01', username: 'anh.thu' },
        updatedAt,
        deletedAt: null,
      },
      {
        id: 'emp-02',
        userId: null,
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

  it('returns all 15 mapped employee fields (including userId) and preserves cursor pagination envelope by default (includeInactive=false)', async () => {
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
          userId: true,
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
          user: { select: { id: true, username: true } },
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
          userId: 'user-01',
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

  it('falls back to row.user.id for userId when row.userId is omitted', async () => {
    const { controller } = makeEmployeesHarness({
      rows: [
        {
          id: 'emp-fallback',
          userId: undefined,
          employeeNo: 'NV099',
          fullName: 'Nhân viên mẫu',
          jobTitle: null,
          photoUrl: null,
          email: 'nv099@example.com',
          phone: null,
          workStatus: 'PROBATION',
          primaryBranch: null,
          department: null,
          position: null,
          user: { id: 'user-fallback-99', username: 'nv099' },
          updatedAt: new Date('2026-12-08T08:00:00.000Z'),
          deletedAt: null,
        },
      ],
    });

    const result = await controller.employees(rawApiKey, undefined, 10);
    expect(result.items[0]?.userId).toBe('user-fallback-99');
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
      userId: null,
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

describe('IntegrationsService.verifyEmployeeCredentials (federated auth verify)', () => {
  const validPassword = 'SyntheticPassword#2026!';
  const passwordChangedAt = new Date('2026-12-01T08:00:00.000Z');
  let validPasswordHash = '';

  const authVerifyKey = 'nxs_authverify01.synthetic-auth-verify-secret-for-test';
  const authVerifyPrefix = 'nxs_authverify01';
  const authVerifyHash = createHash('sha256').update(authVerifyKey).digest('hex');

  const employeesReadKey = 'nxs_empreadkey01.synthetic-employees-read-secret-for-test';
  const employeesReadPrefix = 'nxs_empreadkey01';
  const employeesReadHash = createHash('sha256').update(employeesReadKey).digest('hex');

  const branchesOnlyKey = 'nxs_branchonly01.synthetic-branches-only-secret-for-test';
  const branchesOnlyPrefix = 'nxs_branchonly01';
  const branchesOnlyHash = createHash('sha256').update(branchesOnlyKey).digest('hex');

  const revokedKey = 'nxs_revokedkey01.synthetic-revoked-secret-for-test';
  const revokedPrefix = 'nxs_revokedkey01';
  const revokedHash = createHash('sha256').update(revokedKey).digest('hex');

  beforeAll(async () => {
    validPasswordHash = await argon2.hash(validPassword, { type: argon2.argon2id });
  });

  type MockUserRecord = {
    id: string;
    username: string;
    email: string;
    phone: string | null;
    passwordHash: string;
    isActive: boolean;
    mustChangePassword: boolean;
    passwordChangedAt: Date | null;
    deletedAt: Date | null;
    employee: {
      id: string;
      employeeNo: string;
      email: string | null;
      phone: string | null;
      workStatus: string;
      deletedAt: Date | null;
    } | null;
  };

  function makeDefaultUser(overrides?: Partial<MockUserRecord>): MockUserRecord {
    return {
      id: 'user-demo-01',
      username: 'an.nguyen',
      email: 'an@petshophanoi.com',
      phone: '+84901234567',
      passwordHash: validPasswordHash,
      isActive: true,
      mustChangePassword: false,
      passwordChangedAt,
      deletedAt: null,
      employee: {
        id: 'emp-demo-01',
        employeeNo: 'NV0001',
        email: 'an@petshophanoi.com',
        phone: '0901234567',
        workStatus: 'PERMANENT',
        deletedAt: null,
      },
      ...overrides,
    };
  }

  function createAuthVerifyHarness(options?: {
    users?: MockUserRecord[];
    useRealIpSecurity?: boolean;
    maxFailedAttempts?: number;
    injectUsersService?: boolean;
  }) {
    const records = options?.users ?? [makeDefaultUser()];
    const auditLogs: Array<Record<string, unknown>> = [];
    const apiKeys = new Map([
      [
        authVerifyPrefix,
        {
          id: 'ikey-auth-01',
          keyPrefix: authVerifyPrefix,
          secretHash: authVerifyHash,
          scopes: ['auth:verify'],
          branchIds: [],
          expiresAt: null,
          revokedAt: null,
          createdById: 'user-admin',
        },
      ],
      [
        employeesReadPrefix,
        {
          id: 'ikey-emp-01',
          keyPrefix: employeesReadPrefix,
          secretHash: employeesReadHash,
          scopes: ['employees:read'],
          branchIds: [],
          expiresAt: null,
          revokedAt: null,
          createdById: 'user-admin',
        },
      ],
      [
        branchesOnlyPrefix,
        {
          id: 'ikey-br-01',
          keyPrefix: branchesOnlyPrefix,
          secretHash: branchesOnlyHash,
          scopes: ['branches:read'],
          branchIds: [],
          expiresAt: null,
          revokedAt: null,
          createdById: 'user-admin',
        },
      ],
      [
        revokedPrefix,
        {
          id: 'ikey-rev-01',
          keyPrefix: revokedPrefix,
          secretHash: revokedHash,
          scopes: ['auth:verify'],
          branchIds: [],
          expiresAt: null,
          revokedAt: new Date('2026-12-01T00:00:00.000Z'),
          createdById: 'user-admin',
        },
      ],
    ]);

    const loginIpControlUpsert = vi.fn();
    const refreshTokenMock = {
      create: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
    };

    const prisma = {
      companySetting: {
        findUnique: vi.fn().mockResolvedValue({ integrationApiEnabled: true }),
      },
      ipSecuritySettings: {
        upsert: vi.fn().mockResolvedValue({
          autoUnblockMinutes: 30,
          allowlistOnly: false,
          maxFailedAttempts: options?.maxFailedAttempts ?? 5,
          failureWindowMinutes: 60,
        }),
      },
      ipAllowlistEntry: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      loginIpControl: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: loginIpControlUpsert,
      },
      integrationApiKey: {
        findUnique: vi.fn(
          async ({ where }: { where: { keyPrefix: string } }) =>
            apiKeys.get(where.keyPrefix) ?? null,
        ),
        update: vi.fn().mockResolvedValue({}),
      },
      user: {
        findUnique: vi.fn(
          async ({ where }: { where: { id?: string; username?: string; phone?: string } }) => {
            if (where.id) return records.find((u) => u.id === where.id) ?? null;
            if (where.username) {
              return (
                records.find((u) => u.username.toLowerCase() === where.username?.toLowerCase()) ??
                null
              );
            }
            if (where.phone) return records.find((u) => u.phone === where.phone) ?? null;
            return null;
          },
        ),
        findFirst: vi.fn(
          async ({ where }: { where: { email?: { equals: string; mode?: string } } }) => {
            const target = where.email?.equals?.toLowerCase();
            if (!target) return null;
            return records.find((u) => u.email.toLowerCase() === target) ?? null;
          },
        ),
      },
      employee: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          const matched = records.find((u) => u.employee?.id === where.id);
          if (!matched?.employee) return null;
          return {
            ...matched.employee,
            user: matched,
          };
        }),
        findFirst: vi.fn(
          async ({ where }: { where: { employeeNo?: { equals: string; mode?: string } } }) => {
            const code = where.employeeNo?.equals?.toLowerCase();
            if (!code) return null;
            const matched = records.find((u) => u.employee?.employeeNo.toLowerCase() === code);
            if (!matched?.employee) return null;
            return {
              ...matched.employee,
              user: matched,
            };
          },
        ),
      },
      auditLog: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          auditLogs.push(data);
          return { id: `audit-${auditLogs.length}`, ...data };
        }),
      },
      refreshToken: refreshTokenMock,
      $transaction: vi.fn(async <T>(fn: (tx: unknown) => Promise<T>) => fn(prisma)),
    };

    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const crypto = {
      encrypt: vi.fn((b: Buffer) => b),
      decrypt: vi.fn((b: Buffer) => b),
    };

    const ipSecurityMock = options?.useRealIpSecurity
      ? new IpSecurityService(prisma as never, audit as never)
      : {
          checkAccountLoginLock: vi.fn().mockReturnValue({ locked: false, retryAfterSeconds: 0 }),
          recordLoginAttemptFailure: vi
            .fn()
            .mockResolvedValue({ accountLocked: false, retryAfterSeconds: 0, ipBlocked: false }),
          clearAccountLoginFailures: vi.fn(),
        };

    const usersServiceMock =
      options?.injectUsersService === true
        ? {
            findByLoginIdentifier: vi.fn(async (ident: string) => {
              const lower = ident.trim().toLowerCase();
              const normalizedPhone = lower.startsWith('0')
                ? `+84${lower.slice(1)}`
                : lower.startsWith('84')
                  ? `+${lower}`
                  : lower;
              const found = records.find(
                (u) =>
                  u.username.toLowerCase() === lower ||
                  u.email.toLowerCase() === lower ||
                  u.phone === normalizedPhone,
              );
              return found ? { id: found.id } : null;
            }),
          }
        : undefined;

    const service = new IntegrationsService(
      prisma as never,
      audit as never,
      crypto as never,
      ipSecurityMock as never,
      usersServiceMock as never,
    );
    const controller = new IntegrationDataController(service);

    return {
      prisma,
      audit,
      auditLogs,
      refreshTokenMock,
      loginIpControlUpsert,
      ipSecurityMock,
      usersServiceMock,
      service,
      controller,
    };
  }

  it('registers auth:verify in INTEGRATION_SCOPES and scope options, and validates VerifyIntegrationAuthDto', async () => {
    expect(INTEGRATION_SCOPES).toContain('auth:verify');
    expect(INTEGRATION_API_KEY_SCOPE_OPTIONS.map((item) => item.key)).toContain('auth:verify');

    const validDto = plainToInstance(VerifyIntegrationAuthDto, {
      employeeId: 'emp-demo-01',
      identifier: '0901234567',
      password: validPassword,
      clientIp: '203.0.113.10',
      userAgent: 'Cutepets-SAPO/1.0',
    });
    expect(await validate(validDto)).toHaveLength(0);

    const invalidDto = plainToInstance(VerifyIntegrationAuthDto, {
      identifier: '',
      password: '',
    });
    const errors = await validate(invalidDto);
    expect(errors.map((e) => e.property)).toEqual(
      expect.arrayContaining(['identifier', 'password']),
    );
  });

  it('configures isolated throttle (100/min), skips ipBurst, and derives custom tracker by API key prefix or IP', () => {
    const reflector = new Reflector();
    const handler = IntegrationDataController.prototype.verifyAuth;

    expect(reflector.get('THROTTLER:SKIPipBurst', handler)).toBe(true);
    expect(reflector.get('THROTTLER:LIMITdefault', handler)).toBe(100);
    expect(reflector.get('THROTTLER:TTLdefault', handler)).toBe(60_000);

    expect(
      resolveAuthVerifyThrottleTracker({
        headers: { 'x-api-key': authVerifyKey },
        ip: '198.51.100.25',
      }),
    ).toBe(`integrations:auth:verify:key:${authVerifyPrefix}`);

    expect(
      resolveAuthVerifyThrottleTracker({
        headers: {},
        ip: '198.51.100.25',
      }),
    ).toBe('integrations:auth:verify:ip:198.51.100.25');
  });

  it.each<readonly [string, { employeeId?: string; identifier: string }]>([
    ['VN phone 0...', { identifier: '0901234567' }],
    ['VN phone +84...', { identifier: '+84901234567' }],
    ['email (case-insensitive)', { identifier: 'AN@PetShopHanoi.com' }],
    ['username (case-insensitive)', { identifier: 'An.Nguyen' }],
    ['employeeId + employeeNo', { employeeId: 'emp-demo-01', identifier: 'NV0001' }],
    ['employeeId + local VN phone', { employeeId: 'emp-demo-01', identifier: '0901234567' }],
    ['employeeId + E.164 phone', { employeeId: 'emp-demo-01', identifier: '+84901234567' }],
    ['employeeId + email', { employeeId: 'emp-demo-01', identifier: 'an@petshophanoi.com' }],
    ['employeeId + username', { employeeId: 'emp-demo-01', identifier: 'an.nguyen' }],
  ])(
    'verifies valid credentials via %s without creating RefreshToken or leaking secrets',
    async (_label, query) => {
      const { controller, auditLogs, refreshTokenMock, ipSecurityMock } = createAuthVerifyHarness({
        injectUsersService: !query.employeeId,
      });

      const result = await controller.verifyAuth(authVerifyKey, {
        ...query,
        password: validPassword,
        clientIp: '203.0.113.42',
        userAgent: 'Cutepets-POS-Web/2.0',
      });

      expect(result).toEqual({
        verified: true,
        employeeId: 'emp-demo-01',
        employeeNo: 'NV0001',
        userId: 'user-demo-01',
        username: 'an.nguyen',
        email: 'an@petshophanoi.com',
        phone: '+84901234567',
        workStatus: 'PERMANENT',
        passwordChangedAt: passwordChangedAt.toISOString(),
        mustChangePassword: false,
      });
      expect(result).not.toHaveProperty('passwordHash');
      expect(result).not.toHaveProperty('accessToken');
      expect(result).not.toHaveProperty('refreshToken');

      // Must NEVER touch RefreshToken (no session created, no enforceConcurrentSessionLimit).
      expect(refreshTokenMock.create).not.toHaveBeenCalled();
      expect(refreshTokenMock.findMany).not.toHaveBeenCalled();
      expect(refreshTokenMock.updateMany).not.toHaveBeenCalled();

      // Clears account failure counter and records sanitized audit log without password.
      expect(ipSecurityMock.clearAccountLoginFailures).toHaveBeenCalled();
      expect(auditLogs).toHaveLength(1);
      expect(auditLogs[0]).toMatchObject({
        actorId: 'user-demo-01',
        action: 'LOGIN',
        entity: 'FEDERATED_LOGIN_VERIFY',
        entityId: 'user-demo-01',
        ip: '203.0.113.42',
        userAgent: 'Cutepets-POS-Web/2.0',
        after: {
          action: 'FEDERATED_LOGIN_VERIFY',
          apiKeyId: 'ikey-auth-01',
          apiKeyPrefix: authVerifyPrefix,
          employeeId: 'emp-demo-01',
          identifier: query.identifier,
          clientIp: '203.0.113.42',
          userAgent: 'Cutepets-POS-Web/2.0',
        },
      });
      expect(JSON.stringify(auditLogs[0])).not.toContain(validPassword);
      expect(JSON.stringify(auditLogs[0])).not.toContain(validPasswordHash);
    },
  );

  it('rejects wrong password with 401 INVALID_CREDENTIALS and records account-only failure (loopback IP)', async () => {
    const { controller, ipSecurityMock, auditLogs, refreshTokenMock } = createAuthVerifyHarness();

    await expect(
      controller.verifyAuth(authVerifyKey, {
        identifier: '0901234567',
        password: 'WrongPassword#999',
        clientIp: '198.51.100.77',
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(UnauthorizedException);
      const response = (err as UnauthorizedException).getResponse() as Record<string, unknown>;
      expect(response).toMatchObject({
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        errorCode: 'INVALID_CREDENTIALS',
      });
      return true;
    });

    expect(ipSecurityMock.recordLoginAttemptFailure).toHaveBeenCalledWith({
      ipAddress: '127.0.0.1',
      identifier: '+84901234567',
      accountId: 'user-demo-01',
    });
    expect(auditLogs).toHaveLength(0);
    expect(refreshTokenMock.create).not.toHaveBeenCalled();
  });

  it('rejects mismatched employeeId + identifier with 401 INVALID_CREDENTIALS', async () => {
    const { controller } = createAuthVerifyHarness();

    await expect(
      controller.verifyAuth(authVerifyKey, {
        employeeId: 'emp-demo-01',
        identifier: 'other.person',
        password: validPassword,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('locks individual account after max failed attempts (403 ACCOUNT_TEMPORARILY_LOCKED) without ever blocking integration server IP', async () => {
    const manyUsers = Array.from({ length: 22 }, (_, i) =>
      makeDefaultUser({
        id: `user-bulk-${i + 1}`,
        username: `staff_${i + 1}`,
        email: `staff_${i + 1}@petshophanoi.com`,
        phone: `+849012345${String(i).padStart(2, '0')}`,
        employee: {
          id: `emp-bulk-${i + 1}`,
          employeeNo: `NV${String(i + 100)}`,
          email: `staff_${i + 1}@petshophanoi.com`,
          phone: null,
          workStatus: 'PERMANENT',
          deletedAt: null,
        },
      }),
    );

    const { controller, loginIpControlUpsert } = createAuthVerifyHarness({
      users: manyUsers,
      useRealIpSecurity: true,
      maxFailedAttempts: 3,
    });

    // 1. Trigger 1 wrong password across 22 distinct accounts -> MUST NEVER block server IP.
    for (const user of manyUsers) {
      await expect(
        controller.verifyAuth(authVerifyKey, {
          identifier: user.username,
          password: 'BadPassword#1',
          clientIp: '203.0.113.99',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    }
    expect(loginIpControlUpsert).not.toHaveBeenCalled();

    // 2. Two more wrong passwords on staff_1 (total 3 = maxFailedAttempts) -> locks staff_1 only.
    await expect(
      controller.verifyAuth(authVerifyKey, {
        identifier: 'staff_1',
        password: 'BadPassword#2',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    await expect(
      controller.verifyAuth(authVerifyKey, {
        identifier: 'staff_1',
        password: 'BadPassword#3',
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(ForbiddenException);
      const response = (err as ForbiddenException).getResponse() as Record<string, unknown>;
      expect(response).toMatchObject({
        statusCode: 403,
        code: 'ACCOUNT_TEMPORARILY_LOCKED',
        errorCode: 'ACCOUNT_TEMPORARILY_LOCKED',
      });
      expect(Number(response.retryAfterSeconds)).toBeGreaterThan(0);
      return true;
    });

    // 3. Even with the CORRECT password, staff_1 stays locked (403)...
    await expect(
      controller.verifyAuth(authVerifyKey, {
        identifier: 'staff_1',
        password: validPassword,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // 4. ...while staff_2 still verifies cleanly!
    const otherResult = await controller.verifyAuth(authVerifyKey, {
      identifier: 'staff_2',
      password: validPassword,
    });
    expect(otherResult.verified).toBe(true);
    expect(otherResult.username).toBe('staff_2');
    expect(loginIpControlUpsert).not.toHaveBeenCalled();
  });

  it.each([
    ['inactive user (isActive=false)', { isActive: false }, 'ACCOUNT_DISABLED'],
    [
      'soft-deleted user (deletedAt!=null)',
      { deletedAt: new Date('2026-12-05T00:00:00.000Z') },
      'ACCOUNT_DISABLED',
    ],
    [
      'employee workStatus=INACTIVE',
      {
        employee: {
          id: 'emp-demo-01',
          employeeNo: 'NV0001',
          email: 'an@petshophanoi.com',
          phone: '0901234567',
          workStatus: 'INACTIVE',
          deletedAt: null,
        },
      },
      'EMPLOYEE_INACTIVE',
    ],
    [
      'employee workStatus=ABANDONED',
      {
        employee: {
          id: 'emp-demo-01',
          employeeNo: 'NV0001',
          email: 'an@petshophanoi.com',
          phone: '0901234567',
          workStatus: 'ABANDONED',
          deletedAt: null,
        },
      },
      'EMPLOYEE_INACTIVE',
    ],
    [
      'employee workStatus=RESIGNED',
      {
        employee: {
          id: 'emp-demo-01',
          employeeNo: 'NV0001',
          email: 'an@petshophanoi.com',
          phone: '0901234567',
          workStatus: 'RESIGNED',
          deletedAt: null,
        },
      },
      'EMPLOYEE_INACTIVE',
    ],
    [
      'employee workStatus=TERMINATED',
      {
        employee: {
          id: 'emp-demo-01',
          employeeNo: 'NV0001',
          email: 'an@petshophanoi.com',
          phone: '0901234567',
          workStatus: 'TERMINATED',
          deletedAt: null,
        },
      },
      'EMPLOYEE_INACTIVE',
    ],
    [
      'soft-deleted employee',
      {
        employee: {
          id: 'emp-demo-01',
          employeeNo: 'NV0001',
          email: 'an@petshophanoi.com',
          phone: '0901234567',
          workStatus: 'PERMANENT',
          deletedAt: new Date('2026-12-05T00:00:00.000Z'),
        },
      },
      'EMPLOYEE_INACTIVE',
    ],
  ])('rejects %s with 403', async (_label, overrides, expectedCode) => {
    const { controller } = createAuthVerifyHarness({
      users: [makeDefaultUser(overrides)],
    });

    await expect(
      controller.verifyAuth(authVerifyKey, {
        identifier: 'an.nguyen',
        password: validPassword,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(ForbiddenException);
      const response = (err as ForbiddenException).getResponse() as Record<string, unknown>;
      expect(response).toMatchObject({
        statusCode: 403,
        code: expectedCode,
        errorCode: expectedCode,
      });
      return true;
    });
  });

  it('enforces x-api-key authentication & scopes, and maintains backward compatibility for employees:read keys', async () => {
    const { controller } = createAuthVerifyHarness();
    const payload = { identifier: 'an.nguyen', password: validPassword };

    // Missing API key -> 401
    await expect(controller.verifyAuth(undefined, payload)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    // Invalid API key -> 401
    await expect(controller.verifyAuth('nxs_unknown.badsecret', payload)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    // Revoked API key -> 403
    await expect(controller.verifyAuth(revokedKey, payload)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    // Wrong scope (branches:read only) -> 403
    await expect(controller.verifyAuth(branchesOnlyKey, payload)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    // Backward-compatible: API key with ONLY 'employees:read' succeeds on auth/verify
    const compatResult = await controller.verifyAuth(employeesReadKey, payload);
    expect(compatResult.verified).toBe(true);
    expect(compatResult.employeeId).toBe('emp-demo-01');
  });
});
