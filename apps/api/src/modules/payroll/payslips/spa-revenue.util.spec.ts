import { describe, expect, it, vi } from 'vitest';
import { applySpaRevenue, loadSpaLedger } from './spa-revenue.util';

const event = (branchId: string, amount: number, version: number) => ({
  employeeId: 'emp-1',
  branchId,
  salesAmount: amount,
  orderCount: 1,
  payload: { type: 'spa_monthly', month: '2026-12', version, tickets: [] },
});

function fakePrisma(options: {
  input?: { source: string; numericValue: number };
  status?: string;
  periodStatus?: string;
}) {
  return {
    integrationKpiEvent: {
      findMany: vi
        .fn()
        .mockResolvedValue([
          event('b1', 100_000, 1),
          event('b1', 70_000, 2),
          event('b2', 30_000, 1),
        ]),
    },
    payslip: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'p1',
        status: options.status ?? 'DRAFT',
        inputs: options.input ? [options.input] : [],
      }),
      updateMany: vi.fn(),
    },
    payslipInput: { upsert: vi.fn() },
    payrollPeriod: {
      findUnique: vi.fn().mockResolvedValue({ status: options.periodStatus ?? 'OPEN' }),
    },
  };
}

const run = (prisma: ReturnType<typeof fakePrisma>, month = '2026-12') =>
  applySpaRevenue(prisma as never, 'emp-1', month);

describe('spa revenue from SAPO', () => {
  it('keeps only the newest version per branch', async () => {
    const entries = await loadSpaLedger(fakePrisma({}) as never, '2026-12');
    expect(entries.map((e) => e.salesAmount)).toEqual([70_000, 30_000]);
  });

  it('writes the sum of branches into a draft payslip as API and marks it for recalc', async () => {
    const prisma = fakePrisma({});
    expect(await run(prisma)).toBe(true);
    const { create } = prisma.payslipInput.upsert.mock.calls[0][0];
    expect(create.source).toBe('API');
    expect(Number(create.numericValue)).toBe(100_000);
    expect(prisma.payslip.updateMany).toHaveBeenCalled();
  });

  it('replaces a manual number but keeps it for reference', async () => {
    const prisma = fakePrisma({ input: { source: 'MANUAL', numericValue: 5 } });
    expect(await run(prisma)).toBe(true);
    const { update } = prisma.payslipInput.upsert.mock.calls[0][0];
    expect(update).toMatchObject({ source: 'API', textValue: 'manual:5' });
  });

  it.each([
    ['the same number again', { input: { source: 'API', numericValue: 100_000 } }],
    ['a confirmed payslip', { status: 'PENDING_CONFIRM' }],
    ['a locked period', { periodStatus: 'LOCKED' }],
  ])('does not write over %s', async (_name, options) => {
    const prisma = fakePrisma(options);
    expect(await run(prisma)).toBe(false);
    expect(prisma.payslipInput.upsert).not.toHaveBeenCalled();
  });

  it('ignores months before the first sync month', async () => {
    expect(await run(fakePrisma({}), '2026-11')).toBe(false);
  });
});
