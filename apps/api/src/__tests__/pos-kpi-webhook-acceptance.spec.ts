import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Module,
  UnauthorizedException,
  ValidationPipe,
} from "@nestjs/common";
import { APP_GUARD, NestFactory, Reflector } from "@nestjs/core";
import { Prisma } from "@nexus/database";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { AddressInfo } from "node:net";
import { RequestUser } from "../common/decorators/current-user.decorator";
import { IS_PUBLIC_KEY } from "../common/decorators/public.decorator";
import { PermissionsGuard } from "../common/guards/permissions.guard";
import { AuditContext, AuditService } from "../core/audit/audit.service";
import { CryptoService } from "../core/crypto/crypto.service";
import { PrismaService } from "../core/prisma/prisma.service";
import {
  IntegrationAdminController,
  IntegrationDataController,
} from "../modules/integrations/integrations.controller";
import { IntegrationsService } from "../modules/integrations/integrations.service";

const SYNTHETIC_TEST_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const PILOT_IDS = {
  branchHn: "branch-pilot-hn",
  branchHcm: "branch-pilot-hcm",
  emp1: "emp-pilot-01",
  userAdmin: "user-pilot-admin",
} as const;

const ADMIN_USER: RequestUser = {
  id: PILOT_IDS.userAdmin,
  email: "pilot.admin@example.test",
  roles: ["admin"],
  permissions: [],
  employeeId: null,
  isSuperAdmin: true,
};

type FakeApiKey = {
  id: string;
  name: string;
  keyPrefix: string;
  secretHash: string;
  scopes: string[];
  branchIds: string[];
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdById: string | null;
  createdAt: Date;
};

type FakeKpiField = {
  id: string;
  key: string;
  label: string;
  fieldType: string;
  required: boolean;
  isActive: boolean;
  sortOrder: number;
};

type FakeKpiEvent = {
  id: string;
  apiKeyId: string;
  externalId: string;
  employeeId: string;
  branchId: string;
  occurredAt: Date;
  salesAmount: Prisma.Decimal;
  orderCount: number;
  currency: string;
  payload: Prisma.JsonValue | null;
  createdAt: Date;
};

type FakeIdempotencyRecord = {
  id: string;
  apiKeyId: string;
  endpoint: string;
  idempotencyKey: string;
  requestHash: string;
  response: Prisma.JsonValue;
  createdAt: Date;
};

type FakeWebhookSubscription = {
  id: string;
  url: string;
  eventTypes: string[];
  secretCiphertext: Buffer;
  isActive: boolean;
  createdById: string | null;
  createdAt: Date;
};

type FakeWebhookDelivery = {
  id: string;
  subscriptionId: string;
  eventType: string;
  payload: Prisma.JsonValue;
  status: "PENDING" | "DELIVERED" | "DEAD_LETTER";
  attempts: number;
  nextAttemptAt: Date;
  lastStatusCode: number | null;
  lastError: string | null;
  deliveredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type FakeAuditLog = {
  id: string;
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  before: Prisma.JsonValue | null;
  after: Prisma.JsonValue | null;
  createdAt: Date;
};

type IntegrationStore = {
  setting: {
    id: string;
    integrationApiEnabled: boolean;
    integrationAllowedOrigins: string[];
  } | null;
  apiKeys: FakeApiKey[];
  kpiFields: FakeKpiField[];
  kpiEvents: FakeKpiEvent[];
  idempotencyRecords: FakeIdempotencyRecord[];
  webhookSubscriptions: FakeWebhookSubscription[];
  webhookDeliveries: FakeWebhookDelivery[];
  auditLogs: FakeAuditLog[];
};

type CapturedWebhookCall = {
  url: string;
  headers: Record<string, string>;
  body: string;
};

function p2002(target: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(
    `Unique constraint failed on ${target}`,
    {
      code: "P2002",
      clientVersion: "5.22.0",
      meta: { target: [target] },
    },
  );
}

@Injectable()
class SyntheticAdminAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    const req = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      user?: RequestUser;
    }>();
    if (req.headers["x-test-user"] !== "admin") {
      throw new UnauthorizedException("Synthetic test auth required");
    }
    req.user = ADMIN_USER;
    return true;
  }
}

async function createIntegrationHttpHarness() {
  process.env.FACE_ENCRYPTION_KEY = SYNTHETIC_TEST_ENCRYPTION_KEY;

  const store: IntegrationStore = {
    setting: {
      id: "default",
      integrationApiEnabled: true,
      integrationAllowedOrigins: [],
    },
    apiKeys: [],
    kpiFields: [],
    kpiEvents: [],
    idempotencyRecords: [],
    webhookSubscriptions: [],
    webhookDeliveries: [],
    auditLogs: [],
  };

  const branches = [
    { id: PILOT_IDS.branchHn, code: "HN-PILOT", name: "Chi nhánh Pilot HN", address: null, isActive: true },
    { id: PILOT_IDS.branchHcm, code: "HCM-PILOT", name: "Chi nhánh Pilot Phụ", address: null, isActive: true },
  ];
  const employees = [
    {
      id: PILOT_IDS.emp1,
      employeeNo: "PILOT-001",
      fullName: "Nhân viên Pilot 01",
      email: "pilot.emp01@example.test",
      phone: "0900000001",
      workStatus: "PERMANENT",
      deletedAt: null,
      department: { code: "STORE", name: "Cửa hàng" },
      position: { title: "Nhân viên bán hàng" },
    },
  ];

  const fakePrisma = {
    $transaction: async <T>(fn: (tx: typeof fakePrisma) => Promise<T>): Promise<T> => fn(fakePrisma),
    companySetting: {
      findUnique: async () => (store.setting ? { ...store.setting } : null),
      findUniqueOrThrow: async () => {
        if (!store.setting) throw new Error("CompanySetting not found");
        return { ...store.setting };
      },
    },
    attendance: {
      findMany: async () => [],
    },
    branch: {
      findFirst: async ({ where }: { where: { id?: string; isActive?: boolean } }) =>
        branches.find(
          (b) =>
            (!where.id || b.id === where.id) &&
            (where.isActive === undefined || b.isActive === where.isActive),
        ) ?? null,
      findMany: async () => [...branches],
    },
    employee: {
      findFirst: async ({ where }: { where: { id?: string; deletedAt?: null } }) =>
        employees.find(
          (e) =>
            (!where.id || e.id === where.id) &&
            (where.deletedAt !== null || e.deletedAt === null),
        ) ?? null,
      findMany: async () => [...employees],
    },
    integrationApiKey: {
      findMany: async ({ select }: { select?: Record<string, boolean> } = {}) =>
        store.apiKeys.map((k) => {
          if (!select) return { ...k };
          const projected: Record<string, unknown> = {};
          for (const [field, enabled] of Object.entries(select)) {
            if (enabled && field in k) {
              projected[field] = k[field as keyof FakeApiKey];
            }
          }
          return projected;
        }),
      findUnique: async ({ where }: { where: { id?: string; keyPrefix?: string } }) =>
        store.apiKeys.find((k) =>
          where.id ? k.id === where.id : k.keyPrefix === where.keyPrefix,
        ) ?? null,
      create: async ({
        data,
      }: {
        data: Omit<FakeApiKey, "id" | "lastUsedAt" | "revokedAt" | "createdAt">;
      }) => {
        const created: FakeApiKey = {
          id: `ikey-${randomUUID()}`,
          name: data.name,
          keyPrefix: data.keyPrefix,
          secretHash: data.secretHash,
          scopes: [...data.scopes],
          branchIds: [...(data.branchIds ?? [])],
          expiresAt: data.expiresAt ?? null,
          lastUsedAt: null,
          revokedAt: null,
          createdById: data.createdById ?? null,
          createdAt: new Date(),
        };
        store.apiKeys.push(created);
        return {
          id: created.id,
          name: created.name,
          keyPrefix: created.keyPrefix,
          scopes: created.scopes,
          branchIds: created.branchIds,
          expiresAt: created.expiresAt,
          createdAt: created.createdAt,
        };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<FakeApiKey> }) => {
        const idx = store.apiKeys.findIndex((k) => k.id === where.id);
        store.apiKeys[idx] = { ...store.apiKeys[idx], ...data };
        return store.apiKeys[idx];
      },
    },
    integrationKpiField: {
      findMany: async ({ where }: { where?: { isActive?: boolean } } = {}) =>
        store.kpiFields.filter(
          (f) => where?.isActive === undefined || f.isActive === where.isActive,
        ),
      findUnique: async ({ where }: { where: { id: string } }) =>
        store.kpiFields.find((f) => f.id === where.id) ?? null,
      create: async ({ data }: { data: Omit<FakeKpiField, "id" | "isActive"> }) => {
        const created: FakeKpiField = {
          id: `kf-${randomUUID()}`,
          key: data.key,
          label: data.label,
          fieldType: data.fieldType,
          required: data.required ?? false,
          isActive: true,
          sortOrder: data.sortOrder ?? 0,
        };
        store.kpiFields.push(created);
        return created;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        store.kpiFields = store.kpiFields.filter((f) => f.id !== where.id);
        return { id: where.id };
      },
    },
    integrationKpiEvent: {
      findUnique: async ({
        where,
      }: {
        where: { apiKeyId_externalId: { apiKeyId: string; externalId: string } };
      }) =>
        store.kpiEvents.find(
          (e) =>
            e.apiKeyId === where.apiKeyId_externalId.apiKeyId &&
            e.externalId === where.apiKeyId_externalId.externalId,
        ) ?? null,
      create: async ({ data }: { data: Omit<FakeKpiEvent, "id" | "createdAt"> }) => {
        if (
          store.kpiEvents.some(
            (e) => e.apiKeyId === data.apiKeyId && e.externalId === data.externalId,
          )
        ) {
          throw p2002("apiKeyId_externalId");
        }
        const created: FakeKpiEvent = {
          id: `kevt-${randomUUID()}`,
          ...data,
          payload: data.payload ?? null,
          createdAt: new Date(),
        };
        store.kpiEvents.push(created);
        return created;
      },
    },
    integrationIdempotencyRecord: {
      findUnique: async ({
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
          store.idempotencyRecords.find(
            (r) =>
              r.apiKeyId === k.apiKeyId &&
              r.endpoint === k.endpoint &&
              r.idempotencyKey === k.idempotencyKey,
          ) ?? null
        );
      },
      create: async ({
        data,
      }: {
        data: Omit<FakeIdempotencyRecord, "id" | "createdAt">;
      }) => {
        if (
          store.idempotencyRecords.some(
            (r) =>
              r.apiKeyId === data.apiKeyId &&
              r.endpoint === data.endpoint &&
              r.idempotencyKey === data.idempotencyKey,
          )
        ) {
          throw p2002("apiKeyId_endpoint_idempotencyKey");
        }
        const created: FakeIdempotencyRecord = {
          id: `idem-${randomUUID()}`,
          ...data,
          createdAt: new Date(),
        };
        store.idempotencyRecords.push(created);
        return created;
      },
    },
    integrationWebhookSubscription: {
      findMany: async ({
        where,
        select,
      }: {
        where?: {
          isActive?: boolean;
          OR?: Array<{ eventTypes?: { isEmpty?: boolean; has?: string } }>;
        };
        select?: Record<string, unknown>;
      } = {}) =>
        store.webhookSubscriptions
          .filter((s) => {
            if (where?.isActive !== undefined && s.isActive !== where.isActive)
              return false;
            if (where?.OR) {
              return where.OR.some((clause) => {
                if (clause.eventTypes?.isEmpty) return s.eventTypes.length === 0;
                if (clause.eventTypes?.has)
                  return s.eventTypes.includes(clause.eventTypes.has);
                return false;
              });
            }
            return true;
          })
          .map((s) =>
            select && !select.secretCiphertext
              ? {
                  id: s.id,
                  url: s.url,
                  eventTypes: s.eventTypes,
                  isActive: s.isActive,
                  createdAt: s.createdAt,
                  ...(select._count
                    ? {
                        _count: {
                          deliveries: store.webhookDeliveries.filter(
                            (d) => d.subscriptionId === s.id,
                          ).length,
                        },
                      }
                    : {}),
                }
              : s,
          ),
      findUnique: async ({ where }: { where: { id: string } }) =>
        store.webhookSubscriptions.find((s) => s.id === where.id) ?? null,
      create: async ({
        data,
      }: {
        data: {
          url: string;
          eventTypes: string[];
          secretCiphertext: Buffer;
          createdById?: string;
        };
      }) => {
        const created: FakeWebhookSubscription = {
          id: `wh-${randomUUID()}`,
          url: data.url,
          eventTypes: [...data.eventTypes],
          secretCiphertext: Buffer.from(data.secretCiphertext),
          isActive: true,
          createdById: data.createdById ?? null,
          createdAt: new Date(),
        };
        store.webhookSubscriptions.push(created);
        return {
          id: created.id,
          url: created.url,
          eventTypes: created.eventTypes,
          isActive: created.isActive,
          createdAt: created.createdAt,
        };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<FakeWebhookSubscription>;
      }) => {
        const idx = store.webhookSubscriptions.findIndex((s) => s.id === where.id);
        store.webhookSubscriptions[idx] = {
          ...store.webhookSubscriptions[idx],
          ...data,
        };
        return store.webhookSubscriptions[idx];
      },
    },
    integrationWebhookDelivery: {
      createMany: async ({
        data,
      }: {
        data: Array<{
          subscriptionId: string;
          eventType: string;
          payload: Prisma.JsonValue;
        }>;
      }) => {
        for (const row of data) {
          store.webhookDeliveries.push({
            id: `whd-${randomUUID()}`,
            subscriptionId: row.subscriptionId,
            eventType: row.eventType,
            payload: row.payload,
            status: "PENDING",
            attempts: 0,
            nextAttemptAt: new Date(),
            lastStatusCode: null,
            lastError: null,
            deliveredAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }
        return { count: data.length };
      },
      findUnique: async ({
        where,
        select,
      }: {
        where: { id: string };
        select?: Record<string, unknown>;
      }) => {
        const found = store.webhookDeliveries.find((d) => d.id === where.id);
        if (!found) return null;
        const sub = store.webhookSubscriptions.find(
          (s) => s.id === found.subscriptionId,
        );
        if (!select) return { ...found, subscription: sub };
        const out: Record<string, unknown> = {};
        for (const [field, cfg] of Object.entries(select)) {
          if (field === "subscription" && sub) {
            const subSel = (cfg as { select?: Record<string, boolean> })?.select;
            if (subSel) {
              const projectedSub: Record<string, unknown> = {};
              for (const [sk, sv] of Object.entries(subSel)) {
                if (sv && sk in sub) {
                  projectedSub[sk] = sub[sk as keyof FakeWebhookSubscription];
                }
              }
              out.subscription = projectedSub;
            } else {
              out.subscription = sub;
            }
          } else if (cfg && field in found) {
            out[field] = found[field as keyof FakeWebhookDelivery];
          }
        }
        return out;
      },
      findMany: async ({
        where,
        include,
        select,
      }: {
        where?: {
          status?: string;
          subscriptionId?: string;
          nextAttemptAt?: { lte?: Date };
          subscription?: { isActive?: boolean };
        };
        include?: { subscription?: unknown };
        select?: Record<string, unknown>;
      } = {}) =>
        store.webhookDeliveries
          .filter((d) => {
            if (where?.status && d.status !== where.status) return false;
            if (
              where?.subscriptionId &&
              d.subscriptionId !== where.subscriptionId
            )
              return false;
            if (
              where?.nextAttemptAt?.lte &&
              d.nextAttemptAt > where.nextAttemptAt.lte
            )
              return false;
            if (where?.subscription?.isActive !== undefined) {
              const sub = store.webhookSubscriptions.find(
                (s) => s.id === d.subscriptionId,
              );
              if (!sub || sub.isActive !== where.subscription.isActive)
                return false;
            }
            return true;
          })
          .map((d) => {
            const sub = store.webhookSubscriptions.find(
              (s) => s.id === d.subscriptionId,
            );
            if (select) {
              const out: Record<string, unknown> = {};
              for (const [field, cfg] of Object.entries(select)) {
                if (field === "subscription" && sub) {
                  const subSel = (cfg as { select?: Record<string, boolean> })
                    ?.select;
                  if (subSel) {
                    const projectedSub: Record<string, unknown> = {};
                    for (const [sk, sv] of Object.entries(subSel)) {
                      if (sv && sk in sub) {
                        projectedSub[sk] =
                          sub[sk as keyof FakeWebhookSubscription];
                      }
                    }
                    out.subscription = projectedSub;
                  } else {
                    out.subscription = sub;
                  }
                } else if (cfg && field in d) {
                  out[field] = d[field as keyof FakeWebhookDelivery];
                }
              }
              return out;
            }
            return {
              ...d,
              ...(include?.subscription ? { subscription: sub! } : {}),
            };
          }),
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const idx = store.webhookDeliveries.findIndex((d) => d.id === where.id);
        const current = store.webhookDeliveries[idx];
        const next: Record<string, unknown> = { ...current, updatedAt: new Date() };
        for (const [k, v] of Object.entries(data)) {
          if (v === undefined) continue;
          if (
            k === "attempts" &&
            typeof v === "object" &&
            v !== null &&
            "increment" in v
          ) {
            next[k] =
              current.attempts + Number((v as { increment: number }).increment);
          } else {
            next[k] = v;
          }
        }
        store.webhookDeliveries[idx] = next as unknown as FakeWebhookDelivery;
        return store.webhookDeliveries[idx];
      },
    },
  };

  const fakeAudit = {
    record: async (entry: {
      action: string;
      entity: string;
      entityId?: string;
      before?: unknown;
      after?: unknown;
      ctx?: AuditContext;
    }) => {
      store.auditLogs.push({
        id: `aud-${randomUUID()}`,
        actorId: entry.ctx?.actorId ?? null,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        before: (entry.before ?? null) as Prisma.JsonValue | null,
        after: (entry.after ?? null) as Prisma.JsonValue | null,
        createdAt: new Date(),
      });
    },
  };

  @Module({
    controllers: [IntegrationAdminController, IntegrationDataController],
    providers: [
      { provide: PrismaService, useValue: fakePrisma },
      { provide: AuditService, useValue: fakeAudit },
      CryptoService,
      IntegrationsService,
      { provide: APP_GUARD, useClass: SyntheticAdminAuthGuard },
      { provide: APP_GUARD, useClass: PermissionsGuard },
    ],
  })
  class IntegrationAcceptanceModule {}

  const app = await NestFactory.create(IntegrationAcceptanceModule, {
    logger: false,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.setGlobalPrefix("api/v1");
  await app.listen(0, "127.0.0.1");

  const address = app.getHttpServer().address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const request = async <T = unknown>(
    method: string,
    path: string,
    options: {
      as?: "admin" | "none";
      headers?: Record<string, string>;
      body?: unknown;
      rawBody?: string;
    } = {},
  ): Promise<{ status: number; body: T; text: string }> => {
    const headers: Record<string, string> = {
      ...(options.as === "admin" ? { "x-test-user": "admin" } : {}),
      ...(options.body !== undefined || options.rawBody !== undefined
        ? { "content-type": "application/json" }
        : {}),
      ...(options.headers ?? {}),
    };
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body:
        options.rawBody !== undefined
          ? options.rawBody
          : options.body !== undefined
            ? JSON.stringify(options.body)
            : undefined,
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed as T, text };
  };

  return {
    store,
    baseUrl,
    integrationsService: app.get(IntegrationsService),
    cryptoService: app.get(CryptoService),
    request,
    close: async () => {
      await app.close();
    },
  };
}

describe("POS / KPI Integration & Webhook Acceptance (DEV-NEXT)", () => {
  let harness: Awaited<ReturnType<typeof createIntegrationHttpHarness>>;
  const originalFetch = global.fetch;

  const triggerDueWebhooks = async () => {
    const svc = harness.integrationsService as unknown as {
      processDueWebhooks: () => Promise<void>;
    };
    await svc.processDueWebhooks();
  };

  beforeEach(async () => {
    harness = await createIntegrationHttpHarness();
  });

  afterEach(async () => {
    global.fetch = originalFetch;
    jest.useRealTimers();
    await harness.close();
  });

  async function createScopedApiKey(
    scopes: string[] = ["kpi-events:write", "attendance:read"],
    branchIds?: string[],
  ) {
    const res = await harness.request<{
      id: string;
      keyPrefix: string;
      apiKey: string;
    }>("POST", "/api/v1/integrations/api-keys", {
      as: "admin",
      body: {
        name: "Synthetic POS Client",
        scopes,
        ...(branchIds ? { branchIds } : {}),
      },
    });
    expect(res.status).toBe(201);
    return res.body;
  }

  async function createOutboundWebhook(
    url = "https://pos-receiver.example.test/webhooks/nexus",
    eventTypes: string[] = ["kpi.event.accepted"],
  ) {
    const res = await harness.request<{
      id: string;
      url: string;
      secret: string;
      eventTypes: string[];
    }>("POST", "/api/v1/integrations/api-keys/webhooks", {
      as: "admin",
      body: { url, eventTypes },
    });
    expect(res.status).toBe(201);
    return res.body;
  }

  function interceptOutboundWebhook(
    handler: (call: CapturedWebhookCall) => Response | Promise<Response>,
  ) {
    const captured: CapturedWebhookCall[] = [];
    global.fetch = (async (
      input: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1],
    ) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.startsWith(harness.baseUrl)) {
        return originalFetch(input, init);
      }
      const headers: Record<string, string> = {};
      if (init?.headers && !Array.isArray(init.headers)) {
        for (const [k, v] of Object.entries(
          init.headers as Record<string, string>,
        )) {
          headers[k.toLowerCase()] = String(v);
        }
      }
      const call: CapturedWebhookCall = {
        url,
        headers,
        body: typeof init?.body === "string" ? init.body : "",
      };
      captured.push(call);
      return handler(call);
    }) as typeof fetch;
    return captured;
  }

  describe("1. Integration API Key Auth & Kill-Switch", () => {
    it("TC-WH-01: enforces API key creation (plaintext once), scopes, branch restriction, expiry, and revocation", async () => {
      const key = await createScopedApiKey(
        ["kpi-events:write"],
        [PILOT_IDS.branchHn],
      );
      expect(key.apiKey.startsWith(`${key.keyPrefix}.`)).toBe(true);

      const listed = await harness.request<Array<Record<string, unknown>>>(
        "GET",
        "/api/v1/integrations/api-keys",
        { as: "admin" },
      );
      expect(listed.status).toBe(200);
      expect(listed.body[0]).not.toHaveProperty("apiKey");
      expect(listed.body[0]).not.toHaveProperty("secretHash");

      const noKey = await harness.request("GET", "/api/v1/integrations/employees");
      expect(noKey.status).toBe(401);

      const wrongScope = await harness.request(
        "GET",
        "/api/v1/integrations/employees",
        { headers: { "x-api-key": key.apiKey } },
      );
      expect(wrongScope.status).toBe(403);

      const wrongBranch = await harness.request(
        "POST",
        "/api/v1/integrations/kpi-events",
        {
          headers: {
            "x-api-key": key.apiKey,
            "idempotency-key": "idem-wrong-branch",
          },
          body: {
            externalId: "pos-evt-wrong-branch",
            employeeId: PILOT_IDS.emp1,
            branchId: PILOT_IDS.branchHcm,
            occurredAt: "2026-12-01T08:00:00.000Z",
            salesAmount: 500000,
            orderCount: 3,
          },
        },
      );
      expect(wrongBranch.status).toBe(403);

      const revoked = await harness.request(
        "DELETE",
        `/api/v1/integrations/api-keys/${key.id}`,
        { as: "admin" },
      );
      expect(revoked.status).toBe(200);

      const afterRevoke = await harness.request(
        "POST",
        "/api/v1/integrations/kpi-events",
        {
          headers: {
            "x-api-key": key.apiKey,
            "idempotency-key": "idem-after-revoke",
          },
          body: {
            externalId: "pos-evt-after-revoke",
            employeeId: PILOT_IDS.emp1,
            branchId: PILOT_IDS.branchHn,
            occurredAt: "2026-12-01T08:00:00.000Z",
          },
        },
      );
      expect(afterRevoke.status).toBe(403);
    });

    it("TC-WH-04: enforces CompanySetting.integrationApiEnabled across all 4 endpoints (true/null allowed; false -> 403 INTEGRATION_API_DISABLED)", async () => {
      const key = await createScopedApiKey([
        "employees:read",
        "branches:read",
        "attendance:read",
        "kpi-events:write",
      ]);

      const callAllFour = async (suffix: string) => ({
        employees: await harness.request<{ code?: string }>(
          "GET",
          "/api/v1/integrations/employees",
          { headers: { "x-api-key": key.apiKey } },
        ),
        branches: await harness.request<{ code?: string }>(
          "GET",
          "/api/v1/integrations/branches",
          { headers: { "x-api-key": key.apiKey } },
        ),
        attendance: await harness.request<{ code?: string }>(
          "GET",
          "/api/v1/integrations/attendance",
          { headers: { "x-api-key": key.apiKey } },
        ),
        kpiEvents: await harness.request<{ code?: string }>(
          "POST",
          "/api/v1/integrations/kpi-events",
          {
            headers: {
              "x-api-key": key.apiKey,
              "idempotency-key": `idem-toggle-${suffix}`,
            },
            body: {
              externalId: `pos-evt-toggle-${suffix}`,
              employeeId: PILOT_IDS.emp1,
              branchId: PILOT_IDS.branchHn,
              occurredAt: "2026-12-01T09:00:00.000Z",
              salesAmount: 100000,
              orderCount: 1,
            },
          },
        ),
      });

      // 1. Enabled (integrationApiEnabled: true) -> all 4 endpoints succeed
      harness.store.setting = {
        id: "default",
        integrationApiEnabled: true,
        integrationAllowedOrigins: [],
      };
      const whenEnabled = await callAllFour("enabled");
      expect(whenEnabled.employees.status).toBe(200);
      expect(whenEnabled.branches.status).toBe(200);
      expect(whenEnabled.attendance.status).toBe(200);
      expect(whenEnabled.kpiEvents.status).toBe(201);

      // 2. Missing CompanySetting row (null) -> legacy-safe default allows all 4
      harness.store.setting = null;
      const whenMissing = await callAllFour("null-setting");
      expect(whenMissing.employees.status).toBe(200);
      expect(whenMissing.branches.status).toBe(200);
      expect(whenMissing.attendance.status).toBe(200);
      expect(whenMissing.kpiEvents.status).toBe(201);

      // 3. Explicitly disabled (integrationApiEnabled: false) -> all 4 return 403 INTEGRATION_API_DISABLED
      harness.store.setting = {
        id: "default",
        integrationApiEnabled: false,
        integrationAllowedOrigins: [],
      };
      const whenDisabled = await callAllFour("disabled");
      for (const res of Object.values(whenDisabled)) {
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("INTEGRATION_API_DISABLED");
      }

      // 4. Invalid API key still returns 401 before the integrationApiEnabled check
      const invalidKey = await harness.request(
        "GET",
        "/api/v1/integrations/employees",
        { headers: { "x-api-key": "nxs_invalid.wrongsecret" } },
      );
      expect(invalidKey.status).toBe(401);
    });
  });

  describe("2. POS / KPI Event Idempotency", () => {
    it("TC-WH-02: enforces Idempotency-Key presence/length and custom KPI field schema, then queues outbound webhook", async () => {
      const key = await createScopedApiKey(["kpi-events:write"]);
      await createOutboundWebhook();

      const field = await harness.request(
        "POST",
        "/api/v1/integrations/api-keys/kpi-fields",
        {
          as: "admin",
          body: {
            key: "customerCount",
            label: "Số khách phục vụ",
            fieldType: "NUMBER",
            required: true,
          },
        },
      );
      expect(field.status).toBe(201);

      const noIdem = await harness.request(
        "POST",
        "/api/v1/integrations/kpi-events",
        {
          headers: { "x-api-key": key.apiKey },
          body: {
            externalId: "pos-evt-no-idem",
            employeeId: PILOT_IDS.emp1,
            branchId: PILOT_IDS.branchHn,
            occurredAt: "2026-12-01T09:00:00.000Z",
            payload: { customerCount: 5 },
          },
        },
      );
      expect(noIdem.status).toBe(400);

      const longIdem = await harness.request(
        "POST",
        "/api/v1/integrations/kpi-events",
        {
          headers: {
            "x-api-key": key.apiKey,
            "idempotency-key": "k".repeat(201),
          },
          body: {
            externalId: "pos-evt-long-idem",
            employeeId: PILOT_IDS.emp1,
            branchId: PILOT_IDS.branchHn,
            occurredAt: "2026-12-01T09:00:00.000Z",
            payload: { customerCount: 5 },
          },
        },
      );
      expect(longIdem.status).toBe(400);

      const missingField = await harness.request(
        "POST",
        "/api/v1/integrations/kpi-events",
        {
          headers: {
            "x-api-key": key.apiKey,
            "idempotency-key": "idem-missing-kpi",
          },
          body: {
            externalId: "pos-evt-missing-kpi",
            employeeId: PILOT_IDS.emp1,
            branchId: PILOT_IDS.branchHn,
            occurredAt: "2026-12-01T09:00:00.000Z",
            payload: {},
          },
        },
      );
      expect(missingField.status).toBe(400);

      const accepted = await harness.request<{
        accepted: boolean;
        externalId: string;
      }>("POST", "/api/v1/integrations/kpi-events", {
        headers: {
          "x-api-key": key.apiKey,
          "idempotency-key": "idem-valid-001",
        },
        body: {
          externalId: "pos-evt-valid-001",
          employeeId: PILOT_IDS.emp1,
          branchId: PILOT_IDS.branchHn,
          occurredAt: "2026-12-01T09:00:00.000Z",
          salesAmount: 1250000,
          orderCount: 4,
          currency: "vnd",
          payload: { customerCount: 4 },
        },
      });
      expect(accepted.status).toBe(201);
      expect(accepted.body).toEqual({
        accepted: true,
        externalId: "pos-evt-valid-001",
      });
      expect(harness.store.kpiEvents).toHaveLength(1);
      expect(harness.store.webhookDeliveries).toHaveLength(1);
      expect(harness.store.webhookDeliveries[0].eventType).toBe(
        "kpi.event.accepted",
      );
    });

    it("TC-WH-03: replays identical Idempotency-Key without duplicate event/webhook, rejects mutated body, and deduplicates by externalId", async () => {
      const key = await createScopedApiKey(["kpi-events:write"]);
      await createOutboundWebhook();

      const payload = {
        externalId: "pos-evt-idem-001",
        employeeId: PILOT_IDS.emp1,
        branchId: PILOT_IDS.branchHn,
        occurredAt: "2026-12-01T10:00:00.000Z",
        salesAmount: 750000,
        orderCount: 2,
      };

      const first = await harness.request<{
        accepted: boolean;
        externalId: string;
      }>("POST", "/api/v1/integrations/kpi-events", {
        headers: {
          "x-api-key": key.apiKey,
          "idempotency-key": "idem-replay-001",
        },
        body: payload,
      });
      expect(first.status).toBe(201);

      const replay = await harness.request<{
        accepted: boolean;
        externalId: string;
      }>("POST", "/api/v1/integrations/kpi-events", {
        headers: {
          "x-api-key": key.apiKey,
          "idempotency-key": "idem-replay-001",
        },
        body: payload,
      });
      expect(replay.status).toBe(201);
      expect(replay.body).toEqual(first.body);
      expect(harness.store.kpiEvents).toHaveLength(1);
      expect(harness.store.webhookDeliveries).toHaveLength(1);

      const conflict = await harness.request(
        "POST",
        "/api/v1/integrations/kpi-events",
        {
          headers: {
            "x-api-key": key.apiKey,
            "idempotency-key": "idem-replay-001",
          },
          body: { ...payload, salesAmount: 999999 },
        },
      );
      expect(conflict.status).toBe(400);

      const dupExt = await harness.request<{
        accepted: boolean;
        externalId: string;
        duplicate: boolean;
      }>("POST", "/api/v1/integrations/kpi-events", {
        headers: {
          "x-api-key": key.apiKey,
          "idempotency-key": "idem-replay-002-new-key",
        },
        body: payload,
      });
      expect(dupExt.status).toBe(201);
      expect(dupExt.body).toEqual({
        accepted: true,
        externalId: "pos-evt-idem-001",
        duplicate: true,
      });
      expect(harness.store.kpiEvents).toHaveLength(1);
      expect(harness.store.webhookDeliveries).toHaveLength(1);
    });

    it("TC-WH-05 [RED]: idempotency request hash must treat semantically identical JSON payloads with reordered keys as the same retry", async () => {
      const key = await createScopedApiKey(["kpi-events:write"]);

      const rawFirst = JSON.stringify({
        externalId: "pos-evt-canon-001",
        employeeId: PILOT_IDS.emp1,
        branchId: PILOT_IDS.branchHn,
        occurredAt: "2026-12-01T11:00:00.000Z",
        salesAmount: 500000,
        orderCount: 2,
        payload: { alpha: 1, beta: "ok" },
      });
      const rawReordered = JSON.stringify({
        payload: { beta: "ok", alpha: 1 },
        orderCount: 2,
        salesAmount: 500000,
        occurredAt: "2026-12-01T11:00:00.000Z",
        branchId: PILOT_IDS.branchHn,
        employeeId: PILOT_IDS.emp1,
        externalId: "pos-evt-canon-001",
      });

      const first = await harness.request<{ accepted: boolean }>(
        "POST",
        "/api/v1/integrations/kpi-events",
        {
          headers: {
            "x-api-key": key.apiKey,
            "idempotency-key": "idem-canon-001",
          },
          rawBody: rawFirst,
        },
      );
      expect(first.status).toBe(201);

      const retry = await harness.request<{ accepted: boolean }>(
        "POST",
        "/api/v1/integrations/kpi-events",
        {
          headers: {
            "x-api-key": key.apiKey,
            "idempotency-key": "idem-canon-001",
          },
          rawBody: rawReordered,
        },
      );
      expect(retry.status).toBe(201);
      expect(retry.body.accepted).toBe(true);
    });
  });

  describe("3. Outbound Webhook HMAC & SSRF Protection", () => {
    it("TC-WH-06: encrypts webhook signing secret at rest, never leaks it on GET, and rejects HTTP/RFC1918/localhost URLs", async () => {
      const created = await createOutboundWebhook();
      expect(created.secret).toMatch(/^[0-9a-f]{64}$/);

      const storedSub = harness.store.webhookSubscriptions[0];
      expect(storedSub.secretCiphertext.toString("utf8")).not.toContain(
        created.secret,
      );
      expect(
        harness.cryptoService
          .decrypt(storedSub.secretCiphertext)
          .toString("utf8"),
      ).toBe(created.secret);

      const listed = await harness.request<Array<Record<string, unknown>>>(
        "GET",
        "/api/v1/integrations/api-keys/webhooks",
        { as: "admin" },
      );
      expect(listed.status).toBe(200);
      expect(listed.body[0]).not.toHaveProperty("secret");
      expect(listed.body[0]).not.toHaveProperty("secretCiphertext");

      const forbiddenUrls = [
        "http://pos-receiver.example.test/hook",
        "https://localhost/hook",
        "https://127.0.0.1/hook",
        "https://10.0.0.5/hook",
        "https://192.168.1.10/hook",
        "https://172.16.0.8/hook",
        "https://internal.local/hook",
      ];
      for (const badUrl of forbiddenUrls) {
        const res = await harness.request(
          "POST",
          "/api/v1/integrations/api-keys/webhooks",
          {
            as: "admin",
            body: { url: badUrl },
          },
        );
        expect(res.status).toBe(400);
      }
    });

    it("TC-WH-07: signs outbound webhook payload with HMAC-SHA256 (sha256=HMAC(secret, timestamp.body)) and marks DELIVERED on 200", async () => {
      const key = await createScopedApiKey(["kpi-events:write"]);
      const webhook = await createOutboundWebhook();
      const captured = interceptOutboundWebhook(
        async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      );

      await harness.request("POST", "/api/v1/integrations/kpi-events", {
        headers: {
          "x-api-key": key.apiKey,
          "idempotency-key": "idem-hmac-001",
        },
        body: {
          externalId: "pos-evt-hmac-001",
          employeeId: PILOT_IDS.emp1,
          branchId: PILOT_IDS.branchHn,
          occurredAt: "2026-12-01T12:00:00.000Z",
          salesAmount: 350000,
          orderCount: 1,
        },
      });

      await triggerDueWebhooks();

      expect(captured).toHaveLength(1);
      const call = captured[0];
      expect(call.url).toBe(webhook.url);
      expect(call.headers["x-nexus-event"]).toBe("kpi.event.accepted");
      expect(call.headers["x-nexus-delivery"]).toBe(
        harness.store.webhookDeliveries[0].id,
      );
      const timestamp = call.headers["x-nexus-timestamp"];
      const receivedSig = call.headers["x-nexus-signature"];
      expect(timestamp).toMatch(/^\d+$/);
      expect(receivedSig).toMatch(/^sha256=[0-9a-f]{64}$/);

      const expectedHex = createHmac("sha256", webhook.secret)
        .update(`${timestamp}.${call.body}`)
        .digest("hex");
      const receivedBuf = Buffer.from(receivedSig);
      const expectedBuf = Buffer.from(`sha256=${expectedHex}`);
      expect(receivedBuf.length).toBe(expectedBuf.length);
      expect(timingSafeEqual(receivedBuf, expectedBuf)).toBe(true);

      expect(harness.store.webhookDeliveries[0].status).toBe("DELIVERED");
      expect(harness.store.webhookDeliveries[0].attempts).toBe(1);
      expect(harness.store.webhookDeliveries[0].lastStatusCode).toBe(200);
      expect(harness.store.webhookDeliveries[0].deliveredAt).not.toBeNull();
    });

    it("TC-WH-08: SSRF guard blocks cloud metadata IP (169.254.169.254), 0.0.0.0, IPv6 loopback/private, and IPv4-mapped IPv6", async () => {
      const ssrfUrls = [
        "https://169.254.169.254/latest/meta-data",
        "https://0.0.0.0/webhook",
        "https://[::1]/webhook",
        "https://[::]/webhook",
        "https://[fe80::1]/webhook",
        "https://[fc00::1]/webhook",
        "https://[::ffff:127.0.0.1]/webhook",
        "https://[::ffff:169.254.169.254]/webhook",
      ];
      for (const badUrl of ssrfUrls) {
        const res = await harness.request(
          "POST",
          "/api/v1/integrations/api-keys/webhooks",
          {
            as: "admin",
            body: { url: badUrl },
          },
        );
        expect(res.status).toBe(400);
      }
    });
  });

  describe("4. Webhook Retry Backoff & Dead-Letter Handling", () => {
    it("TC-WH-09: retries failed deliveries with exponential backoff (60s, 120s, 240s, 480s) and recovers on later 200", async () => {
      const key = await createScopedApiKey(["kpi-events:write"]);
      await createOutboundWebhook();

      let callCount = 0;
      interceptOutboundWebhook(async () => {
        callCount++;
        if (callCount <= 2) {
          return new Response("upstream down", { status: 503 });
        }
        return new Response("recovered", { status: 200 });
      });

      await harness.request("POST", "/api/v1/integrations/kpi-events", {
        headers: {
          "x-api-key": key.apiKey,
          "idempotency-key": "idem-retry-recover",
        },
        body: {
          externalId: "pos-evt-retry-001",
          employeeId: PILOT_IDS.emp1,
          branchId: PILOT_IDS.branchHn,
          occurredAt: "2026-12-01T13:00:00.000Z",
          salesAmount: 200000,
          orderCount: 1,
        },
      });

      const baseMs = Date.parse("2026-12-01T13:01:00.000Z");
      jest.useFakeTimers({
        doNotFake: ["nextTick", "setImmediate", "setTimeout", "clearTimeout"],
      });
      jest.setSystemTime(baseMs);
      harness.store.webhookDeliveries[0].nextAttemptAt = new Date(baseMs);

      await triggerDueWebhooks();
      expect(harness.store.webhookDeliveries[0].status).toBe("PENDING");
      expect(harness.store.webhookDeliveries[0].attempts).toBe(1);
      expect(harness.store.webhookDeliveries[0].lastStatusCode).toBe(503);
      expect(harness.store.webhookDeliveries[0].nextAttemptAt.getTime()).toBe(
        baseMs + 60_000,
      );

      jest.setSystemTime(baseMs + 30_000);
      await triggerDueWebhooks();
      expect(callCount).toBe(1);

      jest.setSystemTime(baseMs + 60_000);
      await triggerDueWebhooks();
      expect(harness.store.webhookDeliveries[0].status).toBe("PENDING");
      expect(harness.store.webhookDeliveries[0].attempts).toBe(2);
      expect(harness.store.webhookDeliveries[0].nextAttemptAt.getTime()).toBe(
        baseMs + 60_000 + 120_000,
      );

      jest.setSystemTime(baseMs + 180_000);
      await triggerDueWebhooks();
      expect(harness.store.webhookDeliveries[0].status).toBe("DELIVERED");
      expect(harness.store.webhookDeliveries[0].attempts).toBe(3);
      expect(harness.store.webhookDeliveries[0].lastError).toBeNull();
    });

    it("TC-WH-10: moves delivery to DEAD_LETTER after 5 consecutive failures, records audit log, and stops polling", async () => {
      const key = await createScopedApiKey(["kpi-events:write"]);
      await createOutboundWebhook();

      let callCount = 0;
      interceptOutboundWebhook(async () => {
        callCount++;
        return new Response("internal error", { status: 500 });
      });

      await harness.request("POST", "/api/v1/integrations/kpi-events", {
        headers: {
          "x-api-key": key.apiKey,
          "idempotency-key": "idem-dlq-001",
        },
        body: {
          externalId: "pos-evt-dlq-001",
          employeeId: PILOT_IDS.emp1,
          branchId: PILOT_IDS.branchHn,
          occurredAt: "2026-12-01T14:00:00.000Z",
          salesAmount: 900000,
          orderCount: 5,
        },
      });

      const expectedDelaysMs = [60_000, 120_000, 240_000, 480_000];
      let nowMs = Date.parse("2026-12-01T14:01:00.000Z");
      jest.useFakeTimers({
        doNotFake: ["nextTick", "setImmediate", "setTimeout", "clearTimeout"],
      });

      for (let attempt = 1; attempt <= 5; attempt++) {
        jest.setSystemTime(nowMs);
        harness.store.webhookDeliveries[0].nextAttemptAt = new Date(nowMs);
        await triggerDueWebhooks();
        expect(harness.store.webhookDeliveries[0].attempts).toBe(attempt);
        if (attempt < 5) {
          expect(harness.store.webhookDeliveries[0].status).toBe("PENDING");
          expect(
            harness.store.webhookDeliveries[0].nextAttemptAt.getTime() - nowMs,
          ).toBe(expectedDelaysMs[attempt - 1]);
          nowMs += expectedDelaysMs[attempt - 1];
        } else {
          expect(harness.store.webhookDeliveries[0].status).toBe("DEAD_LETTER");
        }
      }

      const dlqAudit = harness.store.auditLogs.find(
        (log) =>
          log.entity === "IntegrationWebhookDelivery" &&
          log.entityId === harness.store.webhookDeliveries[0].id,
      );
      expect(dlqAudit).toBeDefined();
      expect(dlqAudit?.after).toEqual(
        expect.objectContaining({ status: "DEAD_LETTER", attempts: 5 }),
      );

      jest.setSystemTime(nowMs + 86_400_000);
      await triggerDueWebhooks();
      expect(callCount).toBe(5);
    });

    it("TC-WH-11: provides admin API GET /api/v1/integrations/api-keys/webhooks/deliveries?status=DEAD_LETTER without leaking webhook secret", async () => {
      const sub = await createOutboundWebhook();
      harness.store.webhookDeliveries.push({
        id: "whd-dead-001",
        subscriptionId: sub.id,
        eventType: "kpi.event.accepted",
        payload: { externalId: "pos-evt-dead-001" },
        status: "DEAD_LETTER",
        attempts: 5,
        nextAttemptAt: new Date("2026-12-01T15:00:00.000Z"),
        lastStatusCode: 500,
        lastError: "HTTP 500",
        deliveredAt: null,
        createdAt: new Date("2026-12-01T14:00:00.000Z"),
        updatedAt: new Date("2026-12-01T14:16:00.000Z"),
      });

      const res = await harness.request<
        Array<{
          id: string;
          status: string;
          attempts: number;
          subscription?: Record<string, unknown>;
        }>
      >(
        "GET",
        "/api/v1/integrations/api-keys/webhooks/deliveries?status=DEAD_LETTER",
        { as: "admin" },
      );
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body).toContainEqual(
        expect.objectContaining({
          id: "whd-dead-001",
          status: "DEAD_LETTER",
          attempts: 5,
        }),
      );
      expect(res.body[0].subscription).not.toHaveProperty("secretCiphertext");
      expect(res.body[0].subscription).not.toHaveProperty("secret");
    });

    it("TC-WH-12: POST /api/v1/integrations/api-keys/webhooks/deliveries/:id/replay requeues DEAD_LETTER with audit log, rejects non-DEAD_LETTER (400) and unknown ID (404)", async () => {
      const sub = await createOutboundWebhook();
      harness.store.webhookDeliveries.push(
        {
          id: "whd-dead-replay-001",
          subscriptionId: sub.id,
          eventType: "kpi.event.accepted",
          payload: { externalId: "pos-evt-dead-replay-001" },
          status: "DEAD_LETTER",
          attempts: 5,
          nextAttemptAt: new Date("2026-12-01T15:00:00.000Z"),
          lastStatusCode: 502,
          lastError: "HTTP 502",
          deliveredAt: null,
          createdAt: new Date("2026-12-01T14:00:00.000Z"),
          updatedAt: new Date("2026-12-01T14:16:00.000Z"),
        },
        {
          id: "whd-delivered-002",
          subscriptionId: sub.id,
          eventType: "kpi.event.accepted",
          payload: { externalId: "pos-evt-delivered-002" },
          status: "DELIVERED",
          attempts: 1,
          nextAttemptAt: new Date("2026-12-01T15:00:00.000Z"),
          lastStatusCode: 200,
          lastError: null,
          deliveredAt: new Date("2026-12-01T14:01:00.000Z"),
          createdAt: new Date("2026-12-01T14:00:00.000Z"),
          updatedAt: new Date("2026-12-01T14:01:00.000Z"),
        },
      );

      // Unknown delivery ID -> 404
      const missing = await harness.request(
        "POST",
        "/api/v1/integrations/api-keys/webhooks/deliveries/whd-does-not-exist/replay",
        { as: "admin" },
      );
      expect(missing.status).toBe(404);

      // Non-DEAD_LETTER (DELIVERED) -> 400
      const notDead = await harness.request(
        "POST",
        "/api/v1/integrations/api-keys/webhooks/deliveries/whd-delivered-002/replay",
        { as: "admin" },
      );
      expect(notDead.status).toBe(400);

      // Valid DEAD_LETTER replay -> 201, resets to PENDING with attempts=0 and records AuditLog
      const replay = await harness.request<{ status: string; attempts: number }>(
        "POST",
        "/api/v1/integrations/api-keys/webhooks/deliveries/whd-dead-replay-001/replay",
        { as: "admin" },
      );
      expect([200, 201]).toContain(replay.status);
      expect(harness.store.webhookDeliveries[0].status).toBe("PENDING");
      expect(harness.store.webhookDeliveries[0].attempts).toBe(0);
      expect(harness.store.webhookDeliveries[0].lastError).toBeNull();

      const replayAudit = harness.store.auditLogs.find(
        (log) =>
          log.entity === "IntegrationWebhookDelivery" &&
          log.entityId === "whd-dead-replay-001" &&
          (log.after as Record<string, unknown> | null)?.replayed === true,
      );
      expect(replayAudit).toBeDefined();
      expect(replayAudit?.actorId).toBe(PILOT_IDS.userAdmin);
    });
  });
});
