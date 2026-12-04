import { createHash } from "node:crypto";
import { IntegrationsService } from "./integrations.service";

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
describe("IntegrationsService.createKpiEvent atomic KPI outbox regression", () => {
  const rawApiKey = "nxs_aabbccddeeff.synthetic-secret-for-unit-test-only";
  const keyPrefix = "nxs_aabbccddeeff";
  const secretHash = createHash("sha256").update(rawApiKey).digest("hex");

  const dto = {
    externalId: "pos-outbox-atomic-001",
    employeeId: "emp-pilot-01",
    branchId: "branch-pilot-hn",
    occurredAt: "2026-12-01T09:00:00.000Z",
    salesAmount: 550000,
    orderCount: 2,
    currency: "VND",
    payload: { customerCount: 2 },
  };

  function createTransactionalPrismaMock(options: {
    failDeliveryOnce: boolean;
  }) {
    let kpiEvents: StoredKpiEvent[] = [];
    let idempotencyRecords: StoredIdempotencyRecord[] = [];
    let webhookDeliveries: StoredWebhookDelivery[] = [];
    let failNextDelivery = options.failDeliveryOnce;
    let deliveryWriteUsedTx = false;

    const makeClient = (inTx: boolean) => ({
      companySetting: {
        findUnique: jest.fn(async () => ({ integrationApiEnabled: true })),
      },
      integrationApiKey: {
        findUnique: jest.fn(async ({ where }: { where: { keyPrefix: string } }) =>
          where.keyPrefix === keyPrefix
            ? {
                id: "ikey-pilot-01",
                keyPrefix,
                secretHash,
                scopes: ["kpi-events:write"],
                branchIds: ["branch-pilot-hn"],
                expiresAt: null,
                revokedAt: null,
                createdById: "user-admin-01",
              }
            : null,
        ),
        update: jest.fn(async () => ({ id: "ikey-pilot-01" })),
      },
      integrationKpiField: {
        findMany: jest.fn(async () => []),
      },
      integrationIdempotencyRecord: {
        findUnique: jest.fn(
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
        create: jest.fn(async ({ data }: { data: StoredIdempotencyRecord }) => {
          idempotencyRecords.push({ ...data });
          return data;
        }),
      },
      employee: {
        findFirst: jest.fn(async () => ({ id: dto.employeeId })),
      },
      branch: {
        findFirst: jest.fn(async () => ({ id: dto.branchId })),
      },
      integrationKpiEvent: {
        findUnique: jest.fn(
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
        create: jest.fn(async ({ data }: { data: StoredKpiEvent }) => {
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
        findMany: jest.fn(async () => [{ id: "wh-sub-01" }]),
      },
      integrationWebhookDelivery: {
        create: jest.fn(async ({ data }: { data: StoredWebhookDelivery }) => {
          deliveryWriteUsedTx = deliveryWriteUsedTx || inTx;
          if (failNextDelivery) {
            failNextDelivery = false;
            throw new Error("Simulated IntegrationWebhookDelivery write failure");
          }
          webhookDeliveries.push({ ...data });
          return data;
        }),
        createMany: jest.fn(
          async ({ data }: { data: StoredWebhookDelivery[] }) => {
            deliveryWriteUsedTx = deliveryWriteUsedTx || inTx;
            if (failNextDelivery) {
              failNextDelivery = false;
              throw new Error(
                "Simulated IntegrationWebhookDelivery write failure",
              );
            }
            for (const row of data) webhookDeliveries.push({ ...row });
            return { count: data.length };
          },
        ),
      },
    });

    const rootClient = makeClient(false);
    const prisma = {
      ...rootClient,
      $transaction: jest.fn(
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

  it("rolls back IntegrationKpiEvent and IntegrationIdempotencyRecord when IntegrationWebhookDelivery creation fails, so retry queues the outbound webhook", async () => {
    const { prisma, getState } = createTransactionalPrismaMock({
      failDeliveryOnce: true,
    });
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const crypto = {
      encrypt: jest.fn((b: Buffer) => b),
      decrypt: jest.fn((b: Buffer) => b),
    };
    const service = new IntegrationsService(
      prisma as never,
      audit as never,
      crypto as never,
    );

    // 1. First call fails during IntegrationWebhookDelivery persistence.
    await expect(
      service.createKpiEvent(rawApiKey, "idem-atomic-001", dto),
    ).rejects.toThrow("Simulated IntegrationWebhookDelivery write failure");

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
    const retryResult = await service.createKpiEvent(
      rawApiKey,
      "idem-atomic-001",
      dto,
    );
    expect(retryResult).toEqual({
      accepted: true,
      externalId: dto.externalId,
    });
    const afterRetry = getState();
    expect(afterRetry.kpiEvents).toHaveLength(1);
    expect(afterRetry.idempotencyRecords).toHaveLength(1);
    expect(afterRetry.webhookDeliveries).toHaveLength(1);
  });

  it("does not return a false idempotent replay with zero outbound webhooks when retrying after a delivery-write failure", async () => {
    const { prisma, getState } = createTransactionalPrismaMock({
      failDeliveryOnce: true,
    });
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const crypto = {
      encrypt: jest.fn((b: Buffer) => b),
      decrypt: jest.fn((b: Buffer) => b),
    };
    const service = new IntegrationsService(
      prisma as never,
      audit as never,
      crypto as never,
    );

    await expect(
      service.createKpiEvent(rawApiKey, "idem-atomic-retry-002", dto),
    ).rejects.toThrow("Simulated IntegrationWebhookDelivery write failure");

    // Retry once transient error clears: webhook MUST be enqueued (count = 1).
    const retryResult = await service.createKpiEvent(
      rawApiKey,
      "idem-atomic-retry-002",
      dto,
    );
    expect(retryResult).toEqual({
      accepted: true,
      externalId: dto.externalId,
    });
    expect(getState().webhookDeliveries).toHaveLength(1);
  });
});
