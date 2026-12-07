import { ConflictException } from '@nestjs/common';
import { Prisma } from '@nexus/database';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { PayslipSyncService } from './payslip-sync.service';

function createPrismaMock() {
  return {
    payslip: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    employee: {
      findFirst: jest.fn(),
    },
    payrollSettings: {
      findUnique: jest.fn(),
    },
    employeeCompensation: {
      findFirst: jest.fn(),
    },
    $executeRaw: jest.fn(),
  };
}

describe('PayslipSyncService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('date & month helpers', () => {
    it('extracts payrollMonth in Asia/Ho_Chi_Minh timezone across UTC day boundary', () => {
      const service = new PayslipSyncService(
        createPrismaMock() as unknown as PrismaService,
      );

      // 2026-11-30 17:30 UTC == 2026-12-01 00:30 Asia/Ho_Chi_Minh
      expect(
        service.payrollMonthFromDate(new Date('2026-11-30T17:30:00.000Z')),
      ).toBe('2026-12');
      // @db.Date UTC midnight stays on the same calendar date in VN (+07:00)
      expect(
        service.payrollMonthFromDate(new Date('2026-12-31T00:00:00.000Z')),
      ).toBe('2026-12');
      expect(service.payrollMonthFromDate('2026-12-15')).toBe('2026-12');
    });

    it('collects all payrollMonths overlapping a multi-month/cross-year range', () => {
      const service = new PayslipSyncService(
        createPrismaMock() as unknown as PrismaService,
      );

      expect(
        service.payrollMonthsInRange(
          new Date('2026-11-28T00:00:00.000Z'),
          new Date('2027-02-03T00:00:00.000Z'),
        ),
      ).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    });
  });

  describe('ensureDraft', () => {
    it('creates a new DRAFT payslip with employee/compensation snapshot, previousDebt carryover, dirty flags, and CREATED history', async () => {
      const prisma = createPrismaMock();
      const service = new PayslipSyncService(
        prisma as unknown as PrismaService,
      );

      prisma.payslip.findUnique
        // Current month does not exist yet
        .mockResolvedValueOnce(null)
        // Previous month (2026-11) is PAID with negative netPay (-657,000) and paidAmount = 0
        .mockResolvedValueOnce({
          status: 'PAID',
          netPay: new Prisma.Decimal(-657000),
          paidAmount: new Prisma.Decimal(0),
        });

      prisma.employee.findFirst.mockResolvedValueOnce({
        id: 'emp-1',
        employeeNo: 'NV001',
        fullName: 'Nguyễn Văn A',
        employmentType: 'FULL_TIME',
        primaryBranchId: 'branch-1',
        primaryBranch: { id: 'branch-1', name: 'Chi nhánh Cầu Giấy' },
      });
      prisma.payrollSettings.findUnique.mockResolvedValueOnce({
        defaultHoursPerWorkUnit: new Prisma.Decimal(5),
        probationRate: new Prisma.Decimal(80),
        socialInsuranceRate: new Prisma.Decimal(10.5),
      });
      prisma.employeeCompensation.findFirst.mockResolvedValueOnce({
        id: 'comp-1',
        effectiveFrom: new Date('2026-10-01T00:00:00.000Z'),
        hourlyRate: new Prisma.Decimal(23000),
        hoursPerWorkUnit: new Prisma.Decimal(5),
        seniorityAllowance: new Prisma.Decimal(100000),
        responsibilityAllowance: new Prisma.Decimal(200000),
        salesBonusRate: new Prisma.Decimal(2),
        spaBonusRate: new Prisma.Decimal(5),
        socialInsuranceApplies: true,
        socialInsuranceSalary: new Prisma.Decimal(5000000),
      });
      prisma.payslip.create.mockResolvedValueOnce({ id: 'ps-new-1' });

      const result = await service.ensureDraft(
        'emp-1',
        '2026-12',
        'attendance:check-in',
      );

      expect(result).toEqual({
        created: true,
        payslipId: 'ps-new-1',
        markedDirty: true,
      });

      expect(prisma.payslip.create).toHaveBeenCalledTimes(1);
      const createArg = prisma.payslip.create.mock.calls[0][0].data;
      expect(createArg.idLabel).toBe('2612.NV001');
      expect(createArg.status).toBe('DRAFT');
      expect(createArg.standardWorkUnits).toBe(31);
      expect(createArg.employeeNoSnapshot).toBe('NV001');
      expect(createArg.fullNameSnapshot).toBe('Nguyễn Văn A');
      expect(createArg.branchNameSnapshot).toBe('Chi nhánh Cầu Giấy');
      expect(Number(createArg.previousDebt)).toBe(-657000);
      expect(createArg.needsRecalc).toBe(true);
      expect(createArg.dirtySince).toBeInstanceOf(Date);
      expect(createArg.recalcUpdatedAt).toBeInstanceOf(Date);
      expect(createArg.recalcVersion).toBe(1);
      expect(createArg.inputs.create).toMatchObject({
        fieldKey: 'previousDebt',
        source: 'AUTO',
      });
      expect(Number(createArg.inputs.create.numericValue)).toBe(-657000);
      expect(createArg.histories.create).toMatchObject({
        action: 'CREATED',
        fromStatus: null,
        toStatus: 'DRAFT',
        reason: 'attendance:check-in',
      });
    });

    it('does NOT carry over previousDebt when previous month is still DRAFT or PAID in full', async () => {
      const prisma = createPrismaMock();
      const service = new PayslipSyncService(
        prisma as unknown as PrismaService,
      );

      prisma.payslip.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          status: 'DRAFT',
          netPay: new Prisma.Decimal(-400000),
          paidAmount: null,
        });
      prisma.employee.findFirst.mockResolvedValueOnce({
        id: 'emp-1',
        employeeNo: 'NV001',
        fullName: 'Nguyễn Văn A',
        employmentType: 'FULL_TIME',
        primaryBranchId: null,
        primaryBranch: null,
      });
      prisma.payrollSettings.findUnique.mockResolvedValueOnce(null);
      prisma.employeeCompensation.findFirst.mockResolvedValueOnce(null);
      prisma.payslip.create.mockResolvedValueOnce({ id: 'ps-new-2' });

      await service.ensureDraft('emp-1', '2026-12');

      const createArg = prisma.payslip.create.mock.calls[0][0].data;
      expect(Number(createArg.previousDebt)).toBe(0);
      expect(createArg.inputs).toBeUndefined();
    });

    it('carries over positive unpaid balance (Dư kỳ trước) when previous month is PENDING_CONFIRM or PAID with partial/zero paidAmount', async () => {
      const prisma = createPrismaMock();
      const service = new PayslipSyncService(
        prisma as unknown as PrismaService,
      );

      // Case A: previous month PENDING_CONFIRM (+450,000) -> 0 (not settled yet, no phantom carryover)
      prisma.payslip.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          status: 'PENDING_CONFIRM',
          netPay: new Prisma.Decimal(450000),
          paidAmount: null,
        });
      prisma.employee.findFirst.mockResolvedValueOnce({
        id: 'emp-1',
        employeeNo: 'NV001',
        fullName: 'Nguyễn Văn A',
        employmentType: 'FULL_TIME',
        primaryBranchId: null,
        primaryBranch: null,
      });
      prisma.payrollSettings.findUnique.mockResolvedValueOnce(null);
      prisma.employeeCompensation.findFirst.mockResolvedValueOnce(null);
      prisma.payslip.create.mockResolvedValueOnce({ id: 'ps-pos-pending' });

      await service.ensureDraft('emp-1', '2026-12');
      const createPending = prisma.payslip.create.mock.calls[0][0].data;
      expect(Number(createPending.previousDebt)).toBe(0);
      expect(createPending.inputs).toBeUndefined();

      // Case A2: previous month DEBT (+450,000, paidAmount 0) -> +450,000
      prisma.payslip.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          status: 'DEBT',
          netPay: new Prisma.Decimal(450000),
          paidAmount: new Prisma.Decimal(0),
        });
      prisma.employee.findFirst.mockResolvedValueOnce({
        id: 'emp-1b',
        employeeNo: 'NV001B',
        fullName: 'Nguyễn Văn A2',
        employmentType: 'FULL_TIME',
        primaryBranchId: null,
        primaryBranch: null,
      });
      prisma.payrollSettings.findUnique.mockResolvedValueOnce(null);
      prisma.employeeCompensation.findFirst.mockResolvedValueOnce(null);
      prisma.payslip.create.mockResolvedValueOnce({ id: 'ps-pos-debt' });

      await service.ensureDraft('emp-1b', '2026-12');
      const createDebt = prisma.payslip.create.mock.calls[1][0].data;
      expect(Number(createDebt.previousDebt)).toBe(450000);
      expect(Number(createDebt.inputs.create.numericValue)).toBe(450000);
      expect(createDebt.inputs.create.reason).toContain('Dư kỳ trước');

      // Case B: previous month PAID partial (netPay 450,000, paidAmount 200,000) -> +250,000
      prisma.payslip.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          status: 'PAID',
          netPay: new Prisma.Decimal(450000),
          paidAmount: new Prisma.Decimal(200000),
        });
      prisma.employee.findFirst.mockResolvedValueOnce({
        id: 'emp-2',
        employeeNo: 'NV002',
        fullName: 'Trần Thị B',
        employmentType: 'FULL_TIME',
        primaryBranchId: null,
        primaryBranch: null,
      });
      prisma.payrollSettings.findUnique.mockResolvedValueOnce(null);
      prisma.employeeCompensation.findFirst.mockResolvedValueOnce(null);
      prisma.payslip.create.mockResolvedValueOnce({ id: 'ps-pos-partial' });

      await service.ensureDraft('emp-2', '2026-12');
      const createPartial = prisma.payslip.create.mock.calls[2][0].data;
      expect(Number(createPartial.previousDebt)).toBe(250000);
      expect(Number(createPartial.inputs.create.numericValue)).toBe(250000);

      // Case C: previous month PAID with paidAmount = 0 (netPay 450,000) -> +450,000
      prisma.payslip.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          status: 'PAID',
          netPay: new Prisma.Decimal(450000),
          paidAmount: new Prisma.Decimal(0),
        });
      prisma.employee.findFirst.mockResolvedValueOnce({
        id: 'emp-3',
        employeeNo: 'NV003',
        fullName: 'Lê Văn C',
        employmentType: 'FULL_TIME',
        primaryBranchId: null,
        primaryBranch: null,
      });
      prisma.payrollSettings.findUnique.mockResolvedValueOnce(null);
      prisma.employeeCompensation.findFirst.mockResolvedValueOnce(null);
      prisma.payslip.create.mockResolvedValueOnce({ id: 'ps-pos-zero' });

      await service.ensureDraft('emp-3', '2026-12');
      const createZeroPaid = prisma.payslip.create.mock.calls[3][0].data;
      expect(Number(createZeroPaid.previousDebt)).toBe(450000);
      expect(Number(createZeroPaid.inputs.create.numericValue)).toBe(450000);
    });

    it('is idempotent when DRAFT already exists and marks it dirty via markNeedsRecalc', async () => {
      const prisma = createPrismaMock();
      const service = new PayslipSyncService(
        prisma as unknown as PrismaService,
      );

      prisma.payslip.findUnique.mockResolvedValueOnce({
        id: 'ps-existing',
        status: 'DRAFT',
      });
      prisma.$executeRaw.mockResolvedValueOnce(1);

      const result = await service.ensureDraft(
        'emp-1',
        '2026-12',
        'attendance:check-in',
      );

      expect(result).toEqual({
        created: false,
        payslipId: 'ps-existing',
        markedDirty: true,
      });
      expect(prisma.payslip.create).not.toHaveBeenCalled();
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it('does not touch existing PENDING_CONFIRM or PAID payslip', async () => {
      const prisma = createPrismaMock();
      const service = new PayslipSyncService(
        prisma as unknown as PrismaService,
      );

      prisma.payslip.findUnique.mockResolvedValueOnce({
        id: 'ps-confirmed',
        status: 'PENDING_CONFIRM',
      });

      const result = await service.ensureDraft('emp-1', '2026-12');

      expect(result).toEqual({
        created: false,
        payslipId: 'ps-confirmed',
        markedDirty: false,
      });
      expect(prisma.payslip.create).not.toHaveBeenCalled();
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('recovers cleanly from concurrent P2002 unique constraint race and marks DRAFT dirty', async () => {
      const prisma = createPrismaMock();
      const service = new PayslipSyncService(
        prisma as unknown as PrismaService,
      );

      prisma.payslip.findUnique
        .mockResolvedValueOnce(null) // initial check: not found
        .mockResolvedValueOnce(null) // previous month: none
        .mockResolvedValueOnce({ id: 'ps-raced', status: 'DRAFT' }); // re-query after P2002
      prisma.employee.findFirst.mockResolvedValueOnce({
        id: 'emp-1',
        employeeNo: 'NV001',
        fullName: 'Nguyễn Văn A',
        employmentType: 'FULL_TIME',
        primaryBranchId: 'branch-1',
        primaryBranch: { id: 'branch-1', name: 'CN 1' },
      });
      prisma.payrollSettings.findUnique.mockResolvedValueOnce(null);
      prisma.employeeCompensation.findFirst.mockResolvedValueOnce(null);
      prisma.payslip.create.mockRejectedValueOnce({ code: 'P2002' });
      prisma.$executeRaw.mockResolvedValueOnce(1);

      const result = await service.ensureDraft(
        'emp-1',
        '2026-12',
        'attendance:check-in',
      );

      expect(result).toEqual({
        created: false,
        payslipId: 'ps-raced',
        markedDirty: true,
      });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it('never throws if database errors occur during ensureDraft', async () => {
      const prisma = createPrismaMock();
      const service = new PayslipSyncService(
        prisma as unknown as PrismaService,
      );

      prisma.payslip.findUnique.mockRejectedValueOnce(new Error('DB offline'));

      await expect(
        service.ensureDraft('emp-1', '2026-12', 'attendance:check-in'),
      ).resolves.toEqual({
        created: false,
        payslipId: null,
        markedDirty: false,
      });
    });
  });

  describe('markNeedsRecalc & bulk dirty helpers', () => {
    it('atomically increments recalcVersion and preserves dirtySince only for DRAFT payslips', async () => {
      const prisma = createPrismaMock();
      const service = new PayslipSyncService(
        prisma as unknown as PrismaService,
      );

      prisma.$executeRaw.mockResolvedValueOnce(2);

      const count = await service.markNeedsRecalc(
        ['emp-1', 'emp-1', 'emp-2'],
        ['2026-12', '2026-12', 'bad-month'],
        'attendance:check-out',
      );

      expect(count).toBe(2);
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      const [sqlStrings, ...params] = prisma.$executeRaw.mock.calls[0];
      const fullSql = sqlStrings.join('?');
      expect(fullSql).toContain(`"needsRecalc" = true`);
      expect(fullSql).toContain(`COALESCE("dirtySince"`);
      expect(fullSql).toContain(`"recalcVersion" = "recalcVersion" + 1`);
      expect(fullSql).toContain(`"status" = 'DRAFT'::"PayslipStatus"`);
      expect(params).toContainEqual(['emp-1', 'emp-2']);
      expect(params).toContainEqual(['2026-12']);
    });

    it('skips DB call when employeeIds or valid payrollMonths are empty', async () => {
      const prisma = createPrismaMock();
      const service = new PayslipSyncService(
        prisma as unknown as PrismaService,
      );

      expect(await service.markNeedsRecalc([], ['2026-12'])).toBe(0);
      expect(await service.markNeedsRecalc(['emp-1'], ['invalid'])).toBe(0);
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('marks all DRAFTs dirty on settings update and swallows DB failures safely', async () => {
      const prisma = createPrismaMock();
      const service = new PayslipSyncService(
        prisma as unknown as PrismaService,
      );

      prisma.$executeRaw
        .mockResolvedValueOnce(5)
        .mockRejectedValueOnce(new Error('timeout'));

      expect(await service.markAllDraftsDirty('payroll-settings:update')).toBe(5);
      expect(await service.markAllDraftsDirty('payroll-settings:update')).toBe(0);
    });

    it('marks DRAFTs from effective month onwards for compensation changes', async () => {
      const prisma = createPrismaMock();
      const service = new PayslipSyncService(
        prisma as unknown as PrismaService,
      );

      prisma.$executeRaw.mockResolvedValueOnce(3);

      const updated = await service.markDraftsFromMonth(
        ['emp-1'],
        '2026-11',
        'compensation:update',
      );

      expect(updated).toBe(3);
      const [sqlStrings, ...params] = prisma.$executeRaw.mock.calls[0];
      const fullSql = sqlStrings.join('?');
      expect(fullSql).toContain(`"status" = 'DRAFT'::"PayslipStatus"`);
      expect(fullSql).toContain(`"payrollMonth" >=`);
      expect(params).toContain('2026-11');
    });
  });

  describe('assertPayrollMonthEditableForEmployees', () => {
    it('passes when no non-DRAFT payslip exists', async () => {
      const prisma = createPrismaMock();
      const service = new PayslipSyncService(
        prisma as unknown as PrismaService,
      );

      prisma.payslip.findFirst.mockResolvedValueOnce(null);

      await expect(
        service.assertPayrollMonthEditableForEmployees('2026-12', ['emp-1']),
      ).resolves.toBeUndefined();
      expect(prisma.payslip.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            payrollMonth: '2026-12',
            employeeId: { in: ['emp-1'] },
            status: { not: 'DRAFT' },
          },
        }),
      );
    });

    it('throws ConflictException (409) when an employee payslip is PENDING_CONFIRM', async () => {
      const prisma = createPrismaMock();
      const service = new PayslipSyncService(
        prisma as unknown as PrismaService,
      );

      prisma.payslip.findFirst.mockResolvedValueOnce({
        id: 'ps-1',
        payrollMonth: '2026-12',
        status: 'PENDING_CONFIRM',
        fullNameSnapshot: 'Trần Thị B',
        employeeNoSnapshot: 'NV002',
      });

      await expect(
        service.assertPayrollMonthEditableForEmployees('2026-12', ['emp-2']),
      ).rejects.toThrow(ConflictException);
    });

    it('throws ConflictException (409) when an employee payslip is PAID', async () => {
      const prisma = createPrismaMock();
      const service = new PayslipSyncService(
        prisma as unknown as PrismaService,
      );

      prisma.payslip.findFirst.mockResolvedValueOnce({
        id: 'ps-2',
        payrollMonth: '2026-12',
        status: 'PAID',
        fullNameSnapshot: 'Lê Văn C',
        employeeNoSnapshot: 'NV003',
      });

      await expect(
        service.assertPayrollMonthEditableForEmployees('2026-12', ['emp-3']),
      ).rejects.toThrow(/đã thanh toán/);
    });
  });
});
