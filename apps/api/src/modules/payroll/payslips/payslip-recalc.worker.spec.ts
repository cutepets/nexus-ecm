import { vi } from 'vitest';
import { Prisma } from '@nexus/database';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { PayslipCalculationEngine } from './payslip-calculation.engine';
import type { PayslipCalculationResult } from './payslip-engine.types';
import { PayslipRecalcWorkerService } from './payslip-recalc.worker';
import { PayslipSyncService } from './payslip-sync.service';

function makeCalculationResult(
  overrides: Partial<PayslipCalculationResult> = {},
): PayslipCalculationResult {
  return {
    idLabel: '2612.NV001',
    payrollMonth: '2026-12',
    employeeId: 'emp-1',
    branchId: 'branch-1',
    employeeNoSnapshot: 'NV001',
    fullNameSnapshot: 'Nguyễn Văn A',
    employmentTypeSnapshot: 'FULL_TIME',
    branchNameSnapshot: 'Chi nhánh A',
    hoursPerWorkUnit: 5,
    standardWorkUnits: 31,
    regularHours: 160,
    overtimeHours: 0,
    overtimeWeightedHours: 0,
    totalHours: 160,
    actualWorkUnits: 32,
    probationDays: 0,
    probationWorkUnits: 0,
    probationHours: 0,
    officialDays: 20,
    officialWorkUnits: 32,
    officialHours: 160,
    probationRate: 80,
    probationPay: 0,
    officialPay: 3795000,
    hourlyRate: 23000,
    baseSalary: 3565000,
    seniorityAllowance: 100000,
    responsibilityAllowance: 0,
    totalBaseSalary: 3665000,
    salaryByWorkUnits: 3795000,
    attendanceBonus: 200000,
    attendanceBonusDetail: {
      achieved: true,
      actualValue: 29,
      targetValue: 29,
      unit: 'ngày',
      weekendRulePassed: true,
      missedScheduledWeekendDates: [],
      reason: 'Đạt chuyên cần',
      autoAmount: 200000,
    },
    pointBonus: 0,
    salesRevenue: 0,
    salesBonusRate: 0,
    salesBonus: 0,
    spaRevenue: 0,
    spaBonusRate: 0,
    spaBonus: 0,
    hotelBonus: 0,
    otherBonus: 0,
    totalBonus: 200000,
    grossPay: 3995000,
    lateMinutes: 0,
    latePenalty: 0,
    missingPunchCount: 0,
    missingPunchPenalty: 0,
    workPenalty: 0,
    workCompensationPenalty: 0,
    socialInsuranceApplies: false,
    socialInsuranceSalary: 0,
    socialInsuranceRate: 10.5,
    socialInsuranceDeduction: 0,
    otherDeduction: 0,
    advanceDeduction: 0,
    previousDebt: 0,
    previousBalance: 0,
    totalDeductions: 0,
    netPay: 3995000,
    note: null,
    segments: [],
    compensationSnapshot: { latest: null, effectiveSlices: [], segments: [] },
    dailyBreakdown: [],
    warnings: [],
    fieldSources: { attendanceBonus: 'MANUAL' },
    manualReasons: {},
    ...overrides,
  };
}

function makeCandidate(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ps-1',
    employeeId: 'emp-1',
    payrollMonth: '2026-12',
    recalcVersion: 3,
    calculatedAt: null as Date | null,
    totalHours: new Prisma.Decimal(0),
    actualWorkUnits: new Prisma.Decimal(0),
    salaryByWorkUnits: new Prisma.Decimal(0),
    probationPay: new Prisma.Decimal(0),
    officialPay: new Prisma.Decimal(0),
    totalBonus: new Prisma.Decimal(0),
    grossPay: new Prisma.Decimal(0),
    totalDeductions: new Prisma.Decimal(0),
    previousDebt: new Prisma.Decimal(0),
    netPay: new Prisma.Decimal(0),
    ...overrides,
  };
}

function createHarness() {
  const prisma = {
    payslip: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    payslipHistory: {
      create: vi.fn().mockResolvedValue({ id: 'hist-1' }),
    },
    attendance: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    payrollPeriod: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
  };

  const engine = {
    calculateForEmployeeMonth: vi.fn().mockResolvedValue(makeCalculationResult()),
  };

  const payslipSync = {
    ensureDraft: vi.fn().mockResolvedValue({
      created: true,
      payslipId: 'ps-new',
      markedDirty: true,
    }),
  };

  const worker = new PayslipRecalcWorkerService(
    prisma as unknown as PrismaService,
    engine as unknown as PayslipCalculationEngine,
    payslipSync as unknown as PayslipSyncService,
  );

  return { worker, prisma, engine, payslipSync };
}

describe('PayslipRecalcWorkerService', () => {
  const originalEnabled = process.env.PAYSLIP_WORKER_ENABLED;

  afterEach(() => {
    if (originalEnabled === undefined) {
      delete process.env.PAYSLIP_WORKER_ENABLED;
    } else {
      process.env.PAYSLIP_WORKER_ENABLED = originalEnabled;
    }
    vi.restoreAllMocks();
  });

  describe('lifecycle', () => {
    it('does not schedule timer when PAYSLIP_WORKER_ENABLED=false', () => {
      process.env.PAYSLIP_WORKER_ENABLED = 'false';
      const setIntervalSpy = vi.spyOn(global, 'setInterval');
      const { worker } = createHarness();

      worker.onModuleInit();

      expect(setIntervalSpy).not.toHaveBeenCalled();
      worker.onModuleDestroy();
    });
  });

  describe('processOnce — debounce, anti-starvation, atomic lock & CAS', () => {
    it('queries DRAFT dirty payslips using 30s debounce, 2m anti-starvation, and 5m stale lock lease', async () => {
      const { worker, prisma } = createHarness();
      const now = new Date('2026-12-04T10:00:00.000Z');

      await worker.processOnce({ now });

      expect(prisma.payslip.findMany).toHaveBeenCalledTimes(1);
      const where = prisma.payslip.findMany.mock.calls[0][0].where;
      expect(where.status).toBe('DRAFT');
      expect(where.needsRecalc).toBe(true);
      expect(where.AND).toEqual([
        {
          OR: [
            { recalcLockedAt: null },
            { recalcLockedAt: { lt: new Date(now.getTime() - 5 * 60_000) } },
          ],
        },
        {
          OR: [
            { recalcUpdatedAt: null },
            { recalcUpdatedAt: { lte: new Date(now.getTime() - 30_000) } },
            { dirtySince: { lte: new Date(now.getTime() - 2 * 60_000) } },
          ],
        },
      ]);
    });

    it('skips recalculation when atomic lock claim fails (another worker already claimed)', async () => {
      const { worker, prisma, engine } = createHarness();
      prisma.payslip.findMany.mockResolvedValueOnce([makeCandidate()]);
      prisma.payslip.updateMany.mockResolvedValueOnce({ count: 0 }); // lock lost

      const summary = await worker.processOnce();

      expect(summary).toEqual({
        processed: 0,
        succeeded: 0,
        failed: 0,
        skipped: false,
      });
      expect(engine.calculateForEmployeeMonth).not.toHaveBeenCalled();
    });

    it('clears needsRecalc and dirtySince when CAS recalcVersion matches, and records RECALCULATED history', async () => {
      const { worker, prisma, engine } = createHarness();
      prisma.payslip.findMany.mockResolvedValueOnce([makeCandidate()]);
      prisma.payslip.updateMany
        .mockResolvedValueOnce({ count: 1 }) // claim lock
        .mockResolvedValueOnce({ count: 1 }); // CAS commit

      const summary = await worker.processOnce();

      expect(summary).toEqual({
        processed: 1,
        succeeded: 1,
        failed: 0,
        skipped: false,
      });
      expect(engine.calculateForEmployeeMonth).toHaveBeenCalledWith('emp-1', '2026-12', {
        payslipId: 'ps-1',
      });

      const casCall = prisma.payslip.updateMany.mock.calls[1][0];
      expect(casCall.where).toEqual({
        id: 'ps-1',
        status: 'DRAFT',
        recalcVersion: 3,
      });
      expect(casCall.data.needsRecalc).toBe(false);
      expect(casCall.data.dirtySince).toBeNull();
      expect(casCall.data.recalcLockedAt).toBeNull();
      expect(casCall.data.recalcError).toBeNull();
      expect(Number(casCall.data.netPay)).toBe(3995000);

      expect(prisma.payslipHistory.create).toHaveBeenCalledTimes(1);
      expect(prisma.payslipHistory.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            payslipId: 'ps-1',
            action: 'RECALCULATED',
            fromStatus: 'DRAFT',
            toStatus: 'DRAFT',
          }),
        }),
      );
    });

    it('keeps needsRecalc=true when a concurrent event increments recalcVersion during calculation (CAS miss)', async () => {
      const { worker, prisma } = createHarness();
      prisma.payslip.findMany.mockResolvedValueOnce([makeCandidate()]);
      prisma.payslip.updateMany
        .mockResolvedValueOnce({ count: 1 }) // claim lock (version 3)
        .mockResolvedValueOnce({ count: 0 }) // CAS update fails because version is now 4
        .mockResolvedValueOnce({ count: 1 }); // fallback save & unlock without clearing needsRecalc

      const summary = await worker.processOnce();

      expect(summary).toEqual({
        processed: 1,
        succeeded: 1,
        failed: 0,
        skipped: false,
      });
      expect(prisma.payslip.updateMany).toHaveBeenCalledTimes(3);
      const fallbackCall = prisma.payslip.updateMany.mock.calls[2][0];
      expect(fallbackCall.where).toEqual({ id: 'ps-1', status: 'DRAFT' });
      expect(fallbackCall.data.recalcLockedAt).toBeNull();
      expect(fallbackCall.data.recalcError).toBeNull();
      expect(fallbackCall.data.needsRecalc).toBeUndefined();
      expect(fallbackCall.data.dirtySince).toBeUndefined();
    });

    it('skips duplicate RECALCULATED history when recalculated values are unchanged', async () => {
      const { worker, prisma } = createHarness();
      prisma.payslip.findMany.mockResolvedValueOnce([
        makeCandidate({
          calculatedAt: new Date('2026-12-04T09:00:00.000Z'),
          totalHours: new Prisma.Decimal(160),
          actualWorkUnits: new Prisma.Decimal(32),
          salaryByWorkUnits: new Prisma.Decimal(3795000),
          probationPay: new Prisma.Decimal(0),
          officialPay: new Prisma.Decimal(3795000),
          totalBonus: new Prisma.Decimal(200000),
          grossPay: new Prisma.Decimal(3995000),
          totalDeductions: new Prisma.Decimal(0),
          previousDebt: new Prisma.Decimal(0),
          netPay: new Prisma.Decimal(3995000),
        }),
      ]);
      prisma.payslip.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 1 });

      await worker.processOnce();

      expect(prisma.payslipHistory.create).not.toHaveBeenCalled();
    });

    it('records recalcError and releases recalcLockedAt when calculation fails', async () => {
      const { worker, prisma, engine } = createHarness();
      prisma.payslip.findMany.mockResolvedValueOnce([makeCandidate()]);
      prisma.payslip.updateMany
        .mockResolvedValueOnce({ count: 1 }) // claim
        .mockResolvedValueOnce({ count: 1 }); // error release
      engine.calculateForEmployeeMonth.mockRejectedValueOnce(new Error('Unexpected engine error'));

      const summary = await worker.processOnce();

      expect(summary).toEqual({
        processed: 1,
        succeeded: 0,
        failed: 1,
        skipped: false,
      });
      const errorUpdate = prisma.payslip.updateMany.mock.calls[1][0];
      expect(errorUpdate.where).toEqual({ id: 'ps-1', status: 'DRAFT' });
      expect(errorUpdate.data).toEqual({
        recalcLockedAt: null,
        recalcError: 'Unexpected engine error',
      });
    });
  });

  describe('maybeRunNightlySweep (01:00 Asia/Ho_Chi_Minh, max 1x/day)', () => {
    it('does not run before 01:00 VN time', async () => {
      const { worker, prisma, payslipSync } = createHarness();
      // 2026-12-04T17:30:00Z == 2026-12-05 00:30:00 Asia/Ho_Chi_Minh
      const res = await worker.maybeRunNightlySweep(new Date('2026-12-04T17:30:00.000Z'));

      expect(res.ran).toBe(false);
      expect(res.dateKey).toBe('2026-12-05');
      expect(prisma.attendance.findMany).not.toHaveBeenCalled();
      expect(payslipSync.ensureDraft).not.toHaveBeenCalled();
    });

    it('runs once per VN day at >= 01:00, scans current + previous month until its payroll period is locked, and skips repeat runs on same day', async () => {
      const { worker, prisma, payslipSync } = createHarness();

      // Day 05 at 01:05 VN == 2026-12-04T18:05:00Z
      prisma.attendance.findMany
        // 2026-12 attendances
        .mockResolvedValueOnce([{ employeeId: 'emp-1' }, { employeeId: 'emp-2' }])
        // 2026-11 attendances
        .mockResolvedValueOnce([{ employeeId: 'emp-3' }]);

      prisma.payslip.findMany
        // Existing payslips in 2026-12 (emp-1 already has one, emp-2 missing)
        .mockResolvedValueOnce([{ employeeId: 'emp-1' }])
        // Existing payslips in 2026-11 (emp-3 missing)
        .mockResolvedValueOnce([])
        // processOnce candidates
        .mockResolvedValueOnce([]);

      const firstRun = await worker.maybeRunNightlySweep(new Date('2026-12-04T18:05:00.000Z'));

      expect(firstRun).toEqual({
        ran: true,
        dateKey: '2026-12-05',
        months: ['2026-12', '2026-11'],
        ensured: 2,
        recalculated: 0,
      });
      expect(payslipSync.ensureDraft).toHaveBeenCalledTimes(2);
      expect(payslipSync.ensureDraft).toHaveBeenCalledWith(
        'emp-2',
        '2026-12',
        'worker:nightly-sweep',
      );
      expect(payslipSync.ensureDraft).toHaveBeenCalledWith(
        'emp-3',
        '2026-11',
        'worker:nightly-sweep',
      );

      // Same VN day at 02:30 VN -> must NOT run again
      const repeatSameDay = await worker.maybeRunNightlySweep(new Date('2026-12-04T19:30:00.000Z'));
      expect(repeatSameDay.ran).toBe(false);
      expect(payslipSync.ensureDraft).toHaveBeenCalledTimes(2);

      // Qua ngày 5 mà chưa khóa kỳ lương thì vẫn quét tháng trước
      const nextDayRun = await worker.maybeRunNightlySweep(new Date('2026-12-09T18:05:00.000Z'));
      expect(nextDayRun.ran).toBe(true);
      expect(nextDayRun.dateKey).toBe('2026-12-10');
      expect(nextDayRun.months).toEqual(['2026-12', '2026-11']);

      prisma.payrollPeriod.findUnique.mockResolvedValue({ status: 'LOCKED' });
      const lockedRun = await worker.maybeRunNightlySweep(new Date('2026-12-10T18:05:00.000Z'));
      expect(lockedRun.months).toEqual(['2026-12']);
    });
  });
});
