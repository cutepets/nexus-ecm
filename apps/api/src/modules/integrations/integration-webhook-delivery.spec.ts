import { afterEach, describe, expect, it, vi } from 'vitest';
import { IntegrationsService } from './integrations.service';

type StoredDelivery = {
  id: string;
  eventType: string;
  payload: Record<string, unknown>;
  status: string;
  attempts: number;
  subscription: { url: string; secretCiphertext: Buffer };
  update?: Record<string, unknown>;
};

function makeDelivery(id: string, attempts = 0, secret = 'synthetic-secret'): StoredDelivery {
  return {
    id,
    eventType: 'employee.updated',
    payload: { employeeId: `emp-${id}`, updatedAt: '2026-12-22T00:00:00.000Z' },
    status: 'PENDING',
    attempts,
    subscription: {
      url: 'https://petshop.example.vn/api/staff/webhooks/nexus-ecm',
      secretCiphertext: Buffer.from(secret, 'utf8'),
    },
  };
}

function makeService(deliveries: StoredDelivery[], decrypt?: (b: Buffer) => Buffer) {
  const prisma = {
    integrationWebhookDelivery: {
      findMany: vi.fn(async () => deliveries.filter((d) => d.status === 'PENDING')),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const item = deliveries.find((d) => d.id === where.id);
          if (item) {
            item.update = data;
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
    decrypt: vi.fn(decrypt ?? ((b: Buffer) => b)),
  };
  const service = new IntegrationsService(prisma as never, audit as never, crypto as never);
  const run = () =>
    (service as unknown as { processDueWebhooks: () => Promise<void> }).processDueWebhooks();
  return { service, prisma, audit, run };
}

function mockFetchStatus(status: number) {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(null, { status }));
}

describe('IntegrationsService webhook delivery retry policy', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends with redirect: manual and dead-letters a 3xx response immediately', async () => {
    const deliveries = [makeDelivery('d-302')];
    const { run, audit } = makeService(deliveries);
    const fetchSpy = mockFetchStatus(302);
    await run();
    expect(fetchSpy.mock.calls[0]?.[1]).toMatchObject({ redirect: 'manual' });
    expect(deliveries[0].status).toBe('DEAD_LETTER');
    expect(deliveries[0].update).toMatchObject({ attempts: 1, lastStatusCode: 302 });
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('dead-letters a permanent 4xx (e.g. 401 bad signature) on the first attempt', async () => {
    const deliveries = [makeDelivery('d-401')];
    const { run } = makeService(deliveries);
    mockFetchStatus(401);
    await run();
    expect(deliveries[0].status).toBe('DEAD_LETTER');
    expect(deliveries[0].update).toMatchObject({ attempts: 1, lastStatusCode: 401 });
  });

  it.each([408, 429, 500, 503])('keeps retrying transient HTTP %i', async (status) => {
    const deliveries = [makeDelivery(`d-${status}`)];
    const { run } = makeService(deliveries);
    mockFetchStatus(status);
    const before = Date.now();
    await run();
    expect(deliveries[0].status).toBe('PENDING');
    expect(deliveries[0].update).toMatchObject({ attempts: 1, lastStatusCode: status });
    const next = (deliveries[0].update as { nextAttemptAt: Date }).nextAttemptAt.getTime();
    expect(next - before).toBeGreaterThanOrEqual(60_000);
  });

  it('allows 8 attempts in total: attempt 7 stays PENDING, attempt 8 dead-letters', async () => {
    const seventh = [makeDelivery('d-7', 6)];
    const a = makeService(seventh);
    mockFetchStatus(503);
    await a.run();
    expect(seventh[0].status).toBe('PENDING');
    expect(seventh[0].update).toMatchObject({ attempts: 7 });

    const eighth = [makeDelivery('d-8', 7)];
    const b = makeService(eighth);
    await b.run();
    expect(eighth[0].status).toBe('DEAD_LETTER');
    expect(eighth[0].update).toMatchObject({ attempts: 8 });
  });

  it('caps the backoff at 6 hours', async () => {
    const deliveries = [makeDelivery('d-cap', 6)];
    const { run } = makeService(deliveries);
    mockFetchStatus(503);
    const before = Date.now();
    await run();
    const next = new Date(deliveries[0].update?.nextAttemptAt as Date).getTime();
    expect(next - before).toBeLessThanOrEqual(6 * 60 * 60 * 1000 + 1_000);
  });

  it('dead-letters a delivery whose secret cannot be decrypted without blocking the rest of the queue', async () => {
    const deliveries = [makeDelivery('d-bad', 0, 'BROKEN'), makeDelivery('d-good')];
    const { run } = makeService(deliveries, (b) => {
      if (b.toString('utf8') === 'BROKEN')
        throw new Error('Unsupported state or unable to authenticate data');
      return b;
    });
    const fetchSpy = mockFetchStatus(200);
    await run();
    expect(deliveries[0].status).toBe('DEAD_LETTER');
    expect(String(deliveries[0].update?.lastError)).not.toContain('BROKEN');
    expect(deliveries[1].status).toBe('DELIVERED');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('keeps processing later deliveries when one status update throws', async () => {
    const deliveries = [makeDelivery('d-1'), makeDelivery('d-2')];
    const { run, prisma } = makeService(deliveries);
    mockFetchStatus(200);
    prisma.integrationWebhookDelivery.update.mockRejectedValueOnce(new Error('db down'));
    await expect(run()).resolves.toBeUndefined();
    expect(deliveries[1].status).toBe('DELIVERED');
  });
});
