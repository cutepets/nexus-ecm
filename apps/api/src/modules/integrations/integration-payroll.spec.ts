import { vi } from 'vitest';
import { createHash } from 'node:crypto';
import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IntegrationsService } from './integrations.service';
import { IntegrationDataController } from './integrations.controller';
import {
  CreateIntegrationApiKeyDto,
  INTEGRATION_API_KEY_SCOPE_OPTIONS,
  INTEGRATION_SCOPES,
} from './dto/integration.dto';
import { resolvePayrollMonthsQuery, resolveVnDateString } from './integration-payroll.util';

describe('IntegrationsService.payroll (payroll:read scope & read-only Accrual endpoint)', () => {
  const payrollKey = 'nxs_payroll00001.synthetic-payroll-read-secret-for-unit-test';
  const payrollPrefix = 'nxs_payroll00001';
  const payrollHash = createHash('sha256').update(payrollKey).digest('hex');

  const noPayrollKey = 'nxs_nopayroll001.synthetic-no-payroll-scope-secret-for-test';
  const noPayrollPrefix = 'nxs_nopayroll001';
  const noPayrollHash = createHash('sha256').update(noPayrollKey).digest('hex');

  const branchScopedKey = 'nxs_branchpay001.synthetic-branch-scoped-payroll-secret-test';
  const branchScopedPrefix = 'nxs_branchpay001';
  const branchScopedHash = createHash('sha256').update(branchScopedKey).digest('hex');

  const revokedKey = 'nxs_revpay000001.synthetic-revoked-payroll-secret-for-test';
  const revokedPrefix = 'nxs_revpay000001';
  const revokedHash = createHash('sha256').update(revokedKey).digest('hex');

  const branchNK = { id: 'br-nk', code: 'NK', name: 'Nguyễn Khang' };
  const branchTH = { id: 'br-th', code: 'TH', name: 'Tô Hiệu' };
  const branchKT = { id: 'br-kt', code: 'KT', name: 'Khâm Thiên' };

  function buildSampleFixtures() {
    const periods = [
      {
        id: 'period-2026-12',
        payrollMonth: '2026-12',
        status: 'OPEN',
        lockedAt: null,
        updatedAt: new Date('2026-12-16T08:00:00.000Z'),
      },
    ];

    const payslips = [
      {
        id: 'ps-emp-01',
        idLabel: 'BL-202612-001',
        payrollMonth: '2026-12',
        employeeId: 'emp-01',
        branchId: branchNK.id,
        employeeNoSnapshot: 'NV001',
        fullNameSnapshot: 'Nguyễn Thị An',
        employmentTypeSnapshot: 'FULL_TIME',
        branchNameSnapshot: branchNK.name,
        status: 'DEBT',
        hoursPerWorkUnit: 5,
        standardWorkUnits: 26,
        regularHours: 20,
        overtimeHours: 2,
        overtimeWeightedHours: 3,
        totalHours: 22,
        actualWorkUnits: 4,
        probationDays: 0,
        officialDays: 4,
        probationPay: 0,
        officialPay: 7_500_000,
        baseSalary: 7_000_000,
        seniorityAllowance: 200_000,
        responsibilityAllowance: 300_000,
        totalBaseSalary: 7_500_000,
        salaryByWorkUnits: 7_500_000,
        attendanceBonus: 200_000,
        pointBonus: 0,
        salesBonus: 500_000,
        spaBonus: 0,
        hotelBonus: 0,
        holidayBonus: 0,
        otherBonus: 0,
        totalBonus: 700_000,
        grossPay: 8_200_000,
        latePenalty: 50_000,
        earlyLeavePenalty: 0,
        missingPunchPenalty: 0,
        workPenalty: 50_000,
        workCompensationPenalty: 0,
        otherDeduction: 0,
        socialInsuranceApplies: true,
        socialInsuranceSalary: 5_500_000,
        socialInsuranceRate: 10.5,
        socialInsuranceDeduction: 577_500,
        socialInsuranceEmployerAmount: 1_182_500,
        advanceDeduction: 1_000_000,
        previousDebt: -200_000,
        totalDeductions: 1_877_500,
        netPay: 6_322_500,
        paidAmount: 4_000_000,
        remainingDebtAmount: 2_322_500,
        isPartialPayment: true,
        paymentMethod: 'BANK_TRANSFER',
        paymentNote: 'Chi đợt 1',
        paidAt: new Date('2027-01-10T03:00:00.000Z'),
        confirmedAt: new Date('2027-01-05T03:00:00.000Z'),
        calculatedAt: new Date('2027-01-02T03:00:00.000Z'),
        updatedAt: new Date('2027-01-10T03:00:00.000Z'),
        dailyBreakdown: [
          {
            date: '2026-12-01',
            attendanceId: 'att-01-d1',
            attendanceApprovalStatus: 'APPROVED',
            workUnits: 1.5,
            payableHours: 7.5,
            regularHours: 7.5,
            overtimeHours: 0,
            dailyPay: 2_500_000,
            missingPunch: false,
            hasApprovedLeave: false,
          },
          {
            date: '2026-12-02',
            attendanceId: 'att-01-d2',
            attendanceApprovalStatus: 'APPROVED',
            workUnits: 1.5,
            payableHours: 7.5,
            regularHours: 7.5,
            overtimeHours: 0,
            dailyPay: 2_500_000,
            missingPunch: false,
            hasApprovedLeave: false,
          },
          {
            date: '2026-12-03',
            attendanceId: 'att-01-d3-rejected',
            attendanceApprovalStatus: 'REJECTED',
            workUnits: 1,
            payableHours: 5,
            regularHours: 5,
            overtimeHours: 0,
            dailyPay: 0,
            missingPunch: false,
            hasApprovedLeave: false,
          },
          // Day 4 intentionally omitted from dailyBreakdown to verify Attendance fallback + UTC+7 boundary
        ],
        policySnapshot: {
          policy: {
            socialInsuranceEmployeeRate: 10.5,
            socialInsuranceEmployerRate: 21.5,
          },
        },
        branch: branchNK,
        employee: {
          id: 'emp-01',
          employeeNo: 'NV001',
          fullName: 'Nguyễn Thị An',
          jobTitle: 'Nhân viên bán hàng',
          primaryBranchId: branchNK.id,
          primaryBranch: branchNK,
          position: { title: 'Nhân viên bán hàng' },
          user: { isSuperAdmin: false, roles: [] },
        },
      },
      {
        id: 'ps-emp-02',
        idLabel: 'BL-202612-002',
        payrollMonth: '2026-12',
        employeeId: 'emp-02',
        branchId: branchKT.id,
        employeeNoSnapshot: 'NV002',
        fullNameSnapshot: 'Trần Văn Bình',
        employmentTypeSnapshot: 'PART_TIME',
        branchNameSnapshot: branchKT.name,
        status: 'DRAFT',
        hoursPerWorkUnit: 4,
        standardWorkUnits: 20,
        regularHours: 0,
        overtimeHours: 0,
        overtimeWeightedHours: 0,
        totalHours: 0,
        actualWorkUnits: 0,
        probationDays: 0,
        officialDays: 0,
        probationPay: 0,
        officialPay: 0,
        baseSalary: 0,
        seniorityAllowance: 0,
        responsibilityAllowance: 0,
        totalBaseSalary: 0,
        salaryByWorkUnits: 0,
        attendanceBonus: 0,
        pointBonus: 0,
        salesBonus: 0,
        spaBonus: 0,
        hotelBonus: 0,
        holidayBonus: 0,
        otherBonus: 350_000,
        totalBonus: 350_000,
        grossPay: 350_000,
        latePenalty: 0,
        earlyLeavePenalty: 0,
        missingPunchPenalty: 0,
        workPenalty: 0,
        workCompensationPenalty: 0,
        otherDeduction: 0,
        socialInsuranceApplies: false,
        socialInsuranceSalary: 0,
        socialInsuranceRate: 10.5,
        socialInsuranceDeduction: 0,
        socialInsuranceEmployerAmount: 0,
        advanceDeduction: 0,
        previousDebt: 0,
        totalDeductions: 0,
        netPay: 350_000,
        paidAmount: null,
        remainingDebtAmount: 0,
        isPartialPayment: false,
        paymentMethod: null,
        paymentNote: null,
        paidAt: null,
        confirmedAt: null,
        calculatedAt: new Date('2026-12-15T05:00:00.000Z'),
        updatedAt: new Date('2026-12-15T05:00:00.000Z'),
        dailyBreakdown: [],
        policySnapshot: null,
        branch: branchKT,
        employee: {
          id: 'emp-02',
          employeeNo: 'NV002',
          fullName: 'Trần Văn Bình',
          jobTitle: 'Nhân viên Spa',
          primaryBranchId: branchKT.id,
          primaryBranch: branchKT,
          position: { title: 'Nhân viên Spa' },
          user: { isSuperAdmin: false, roles: [] },
        },
      },
      {
        id: 'ps-director',
        idLabel: 'BL-202612-DIR',
        payrollMonth: '2026-12',
        employeeId: 'emp-dir',
        branchId: branchNK.id,
        employeeNoSnapshot: 'ADMIN-001',
        fullNameSnapshot: 'Giám đốc hệ thống',
        employmentTypeSnapshot: 'FULL_TIME',
        branchNameSnapshot: branchNK.name,
        status: 'PAID',
        hoursPerWorkUnit: 5,
        standardWorkUnits: 26,
        regularHours: 100,
        overtimeHours: 0,
        overtimeWeightedHours: 0,
        totalHours: 100,
        actualWorkUnits: 20,
        probationDays: 0,
        officialDays: 20,
        probationPay: 0,
        officialPay: 20_000_000,
        baseSalary: 20_000_000,
        seniorityAllowance: 0,
        responsibilityAllowance: 0,
        totalBaseSalary: 20_000_000,
        salaryByWorkUnits: 20_000_000,
        attendanceBonus: 0,
        pointBonus: 0,
        salesBonus: 0,
        spaBonus: 0,
        hotelBonus: 0,
        holidayBonus: 0,
        otherBonus: 0,
        totalBonus: 0,
        grossPay: 20_000_000,
        latePenalty: 0,
        earlyLeavePenalty: 0,
        missingPunchPenalty: 0,
        workPenalty: 0,
        workCompensationPenalty: 0,
        otherDeduction: 0,
        socialInsuranceApplies: false,
        socialInsuranceSalary: 0,
        socialInsuranceRate: 10.5,
        socialInsuranceDeduction: 0,
        socialInsuranceEmployerAmount: 0,
        advanceDeduction: 0,
        previousDebt: 0,
        totalDeductions: 0,
        netPay: 20_000_000,
        paidAmount: 20_000_000,
        remainingDebtAmount: 0,
        isPartialPayment: false,
        paymentMethod: 'BANK_TRANSFER',
        paymentNote: null,
        paidAt: new Date('2027-01-10T04:00:00.000Z'),
        confirmedAt: new Date('2027-01-05T04:00:00.000Z'),
        calculatedAt: new Date('2027-01-02T04:00:00.000Z'),
        updatedAt: new Date('2027-01-10T04:00:00.000Z'),
        dailyBreakdown: [],
        policySnapshot: null,
        branch: branchNK,
        employee: {
          id: 'emp-dir',
          employeeNo: 'ADMIN-001',
          fullName: 'Giám đốc hệ thống',
          jobTitle: 'Giám đốc',
          primaryBranchId: branchNK.id,
          primaryBranch: branchNK,
          position: { title: 'Giám đốc' },
          user: {
            isSuperAdmin: true,
            roles: [{ role: { code: 'SUPER_ADMIN', name: 'Super Admin' } }],
          },
        },
      },
    ];

    const attendances = [
      {
        id: 'att-01-d1',
        employeeId: 'emp-01',
        workDate: new Date('2026-12-01T00:00:00.000Z'),
        checkInAt: new Date('2026-12-01T01:00:00.000Z'),
        checkOutAt: new Date('2026-12-01T08:30:00.000Z'),
        status: 'PRESENT',
        approvalStatus: 'APPROVED',
        checkInLocation: { branch: branchNK },
        checkOutLocation: { branch: branchNK },
      },
      {
        id: 'att-01-d2',
        employeeId: 'emp-01',
        workDate: new Date('2026-12-02T00:00:00.000Z'),
        checkInAt: new Date('2026-12-02T01:00:00.000Z'),
        checkOutAt: new Date('2026-12-02T08:30:00.000Z'),
        status: 'PRESENT',
        approvalStatus: 'APPROVED',
        checkInLocation: { branch: branchNK },
        checkOutLocation: { branch: branchNK },
      },
      {
        id: 'att-01-d3-rejected',
        employeeId: 'emp-01',
        workDate: new Date('2026-12-03T00:00:00.000Z'),
        checkInAt: new Date('2026-12-03T01:00:00.000Z'),
        checkOutAt: new Date('2026-12-03T06:00:00.000Z'),
        status: 'PRESENT',
        approvalStatus: 'REJECTED',
        checkInLocation: { branch: branchTH },
        checkOutLocation: { branch: branchTH },
      },
      {
        id: 'att-01-d4-utc7-boundary',
        employeeId: 'emp-01',
        // 2026-12-03T18:00:00Z = 2026-12-04 01:00:00 +07:00 -> MUST resolve to 2026-12-04 in Asia/Ho_Chi_Minh
        workDate: new Date('2026-12-03T18:00:00.000Z'),
        checkInAt: new Date('2026-12-04T01:00:00.000Z'),
        checkOutAt: new Date('2026-12-04T06:00:00.000Z'), // 5 hours -> 1 workUnit (hoursPerWorkUnit = 5)
        status: 'PRESENT',
        approvalStatus: 'APPROVED',
        checkInLocation: { branch: branchTH },
        checkOutLocation: { branch: branchTH },
      },
    ];

    const paymentHistories = [
      {
        id: 'hist-01',
        payslipId: 'ps-emp-01',
        action: 'PARTIAL_PAID',
        fromStatus: 'CONFIRMED',
        toStatus: 'DEBT',
        paidAmount: 4_000_000,
        note: 'Chi đợt 1',
        reason: null,
        createdAt: new Date('2027-01-10T03:00:00.000Z'),
      },
    ];

    return { periods, payslips, attendances, paymentHistories };
  }

  function createHarness(options?: {
    periods?: ReturnType<typeof buildSampleFixtures>['periods'];
    payslips?: ReturnType<typeof buildSampleFixtures>['payslips'];
    attendances?: ReturnType<typeof buildSampleFixtures>['attendances'];
    paymentHistories?: ReturnType<typeof buildSampleFixtures>['paymentHistories'];
  }) {
    const fixtures = buildSampleFixtures();
    const periods = options?.periods ?? fixtures.periods;
    const payslips = options?.payslips ?? fixtures.payslips;
    const attendances = options?.attendances ?? fixtures.attendances;
    const paymentHistories = options?.paymentHistories ?? fixtures.paymentHistories;

    const apiKeys = new Map([
      [
        payrollPrefix,
        {
          id: 'ikey-pay-01',
          keyPrefix: payrollPrefix,
          secretHash: payrollHash,
          scopes: ['employees:read', 'branches:read', 'attendance:read', 'payroll:read'],
          branchIds: [],
          expiresAt: null,
          revokedAt: null,
          createdById: 'admin-1',
        },
      ],
      [
        noPayrollPrefix,
        {
          id: 'ikey-nopay-01',
          keyPrefix: noPayrollPrefix,
          secretHash: noPayrollHash,
          scopes: ['employees:read', 'branches:read', 'attendance:read'],
          branchIds: [],
          expiresAt: null,
          revokedAt: null,
          createdById: 'admin-1',
        },
      ],
      [
        branchScopedPrefix,
        {
          id: 'ikey-branchpay-01',
          keyPrefix: branchScopedPrefix,
          secretHash: branchScopedHash,
          scopes: ['payroll:read'],
          branchIds: [branchTH.id],
          expiresAt: null,
          revokedAt: null,
          createdById: 'admin-1',
        },
      ],
      [
        revokedPrefix,
        {
          id: 'ikey-revpay-01',
          keyPrefix: revokedPrefix,
          secretHash: revokedHash,
          scopes: ['payroll:read'],
          branchIds: [],
          expiresAt: null,
          revokedAt: new Date('2026-12-01T00:00:00.000Z'),
          createdById: 'admin-1',
        },
      ],
    ]);

    const prisma = {
      companySetting: {
        findUnique: vi.fn(async ({ select }: { select?: Record<string, boolean> }) => {
          if (select?.timezone) return { timezone: 'Asia/Ho_Chi_Minh' };
          return { integrationApiEnabled: true };
        }),
      },
      integrationApiKey: {
        findUnique: vi.fn(
          async ({ where }: { where: { keyPrefix: string } }) =>
            apiKeys.get(where.keyPrefix) ?? null,
        ),
        update: vi.fn().mockResolvedValue({}),
      },
      payrollPeriod: {
        findMany: vi.fn(async ({ where }: { where?: { payrollMonth?: { in?: string[] } } }) => {
          const months = where?.payrollMonth?.in;
          return months ? periods.filter((p) => months.includes(p.payrollMonth)) : periods;
        }),
      },
      payslip: {
        findMany: vi.fn(
          async ({
            where,
          }: {
            where?: { payrollMonth?: { in?: string[] }; status?: { in?: string[] } };
          }) => {
            const months = where?.payrollMonth?.in;
            const statuses = where?.status?.in;
            return payslips.filter(
              (p) =>
                (!months || months.includes(p.payrollMonth)) &&
                (!statuses || statuses.includes(p.status)),
            );
          },
        ),
      },
      attendance: {
        findMany: vi.fn(async ({ where }: { where?: { employeeId?: { in?: string[] } } }) => {
          const empIds = where?.employeeId?.in;
          return empIds ? attendances.filter((a) => empIds.includes(a.employeeId)) : attendances;
        }),
      },
      payslipHistory: {
        findMany: vi.fn(async ({ where }: { where?: { payslipId?: { in?: string[] } } }) => {
          const psIds = where?.payslipId?.in;
          return psIds
            ? paymentHistories.filter((h) => psIds.includes(h.payslipId))
            : paymentHistories;
        }),
      },
    };

    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const crypto = {
      encrypt: vi.fn((b: Buffer) => b),
      decrypt: vi.fn((b: Buffer) => b),
    };
    const service = new IntegrationsService(prisma as never, audit as never, crypto as never);
    const controller = new IntegrationDataController(service);
    return { prisma, service, controller };
  }

  it('registers payroll:read in INTEGRATION_SCOPES, scope catalog, and DTO validation', async () => {
    expect(INTEGRATION_SCOPES).toContain('payroll:read');
    expect(INTEGRATION_API_KEY_SCOPE_OPTIONS.map((item) => item.key)).toContain('payroll:read');

    const { service } = createHarness();
    const catalog = service.listWebhookEvents();
    expect(catalog.availableScopes.map((item) => item.key)).toContain('payroll:read');

    const dto = plainToInstance(CreateIntegrationApiKeyDto, {
      name: 'Cutepets-SAPO Payroll Sync',
      scopes: ['payroll:read'],
    });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('enforces 401 for missing/invalid key and 403 for missing payroll:read scope, revoked key, or disallowed branchId', async () => {
    const { controller } = createHarness();

    await expect(controller.payroll(undefined, '2026-12')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(controller.payroll('nxs_unknown.badsecret', '2026-12')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(controller.payroll(noPayrollKey, '2026-12')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(controller.payroll(revokedKey, '2026-12')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      controller.payroll(branchScopedKey, '2026-12', undefined, undefined, undefined, branchNK.id),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects malformed payrollMonth, invalid range, mixed params, bad status, or bad includeDirectors with 400', async () => {
    const { controller } = createHarness();

    await expect(controller.payroll(payrollKey, '2026-13')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(controller.payroll(payrollKey, '2026-00')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(controller.payroll(payrollKey, '2026/12')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(controller.payroll(payrollKey, '')).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.payroll(payrollKey, '2026-12', '2026-11')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      controller.payroll(payrollKey, undefined, '2026-12', '2026-11'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.payroll(payrollKey, undefined, '2025-01', '2026-02'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.payroll(payrollKey, '2026-12', undefined, undefined, 'PAID,UNKNOWN_STATUS'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.payroll(
        payrollKey,
        '2026-12',
        undefined,
        undefined,
        undefined,
        undefined,
        'yes' as never,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('returns Accrual payroll periods, payslips with separated employer insurance, paid/remaining debt, payment history, and VN UTC+7 daily/branch attendance allocation', async () => {
    const { controller } = createHarness();

    const result = await controller.payroll(payrollKey, '2026-12');

    expect(result.integration).toBe(payrollPrefix);
    expect(result.timezone).toBe('Asia/Ho_Chi_Minh');
    expect(result.currency).toBe('VND');
    expect(result.query).toEqual({
      fromMonth: '2026-12',
      toMonth: '2026-12',
      months: ['2026-12'],
      statuses: null,
      branchId: null,
      includeDirectors: false,
    });

    // Director (ADMIN-001) excluded by default -> 2 payslips returned
    expect(result.payslips).toHaveLength(2);
    expect(result.payslips.map((p) => p.employeeCode)).toEqual(['NV001', 'NV002']);

    // Verify NV001: partial payment, separated employer insurance, Accrual employer cost, multi-branch allocation & UTC+7 date
    const nv001 = result.payslips[0];
    expect(nv001.homeBranchId).toBe(branchNK.id);
    expect(nv001.homeBranchCode).toBe('NK');
    expect(nv001.status).toBe('DEBT');
    expect(nv001.paymentStatus).toBe('PARTIAL');

    // Employer insurance (21.5% = 1,182,500) strictly separated from employee deduction (10.5% = 577,500)
    expect(nv001.employerInsurance).toEqual({
      applies: true,
      salaryBase: 5_500_000,
      employerRatePercent: 21.5,
      socialInsuranceAmount: 1_182_500,
      unionFeeAmount: 0,
      totalEmployerInsurance: 1_182_500,
      employeeRatePercent: 10.5,
      employeeDeductionAmount: 577_500,
    });

    // Accrual cost = (grossPay 8,200,000 - workPenalties 100,000) + employerInsurance 1,182,500 = 9,282,500
    // Does NOT subtract advanceDeduction (1,000,000), employeeSocialInsurance (577,500), or include previousDebt (-200,000)
    expect(nv001.deductions.totalWorkPenalties).toBe(100_000);
    expect(nv001.deductions.employeeSocialInsurance).toBe(577_500);
    expect(nv001.deductions.advanceDeduction).toBe(1_000_000);
    expect(nv001.accrualCost).toEqual({
      grossPay: 8_200_000,
      totalWorkPenalties: 100_000,
      netEmployerWage: 8_100_000,
      employerInsuranceAmount: 1_182_500,
      totalEmployerCost: 9_282_500,
    });

    // Paid / Remaining debt & payment history
    expect(nv001.netPay).toBe(6_322_500);
    expect(nv001.paidAmount).toBe(4_000_000);
    expect(nv001.remainingAmount).toBe(2_322_500);
    expect(nv001.payment.isPartialPayment).toBe(true);
    expect(nv001.payment.paymentMethod).toBe('BANK_TRANSFER');
    expect(nv001.payment.paidAt).toBe('2027-01-10T03:00:00.000Z');
    expect(nv001.payment.history).toHaveLength(1);
    expect(nv001.payment.history[0]).toMatchObject({
      action: 'PARTIAL_PAID',
      fromStatus: 'CONFIRMED',
      toStatus: 'DEBT',
      paidAmount: 4_000_000,
    });

    // Daily attendance: 4 rows sorted by VN date; day 4 (2026-12-03T18:00:00Z) MUST map to 2026-12-04 in Asia/Ho_Chi_Minh
    expect(nv001.dailyAttendance.map((d) => d.date)).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
    ]);
    const day3Rejected = nv001.dailyAttendance[2];
    expect(day3Rejected.approvalStatus).toBe('REJECTED');
    expect(day3Rejected.workUnits).toBe(0);
    expect(day3Rejected.workDays).toBe(0);

    const day4Boundary = nv001.dailyAttendance[3];
    expect(day4Boundary).toMatchObject({
      date: '2026-12-04',
      attendanceId: 'att-01-d4-utc7-boundary',
      branchId: branchTH.id,
      branchCode: 'TH',
      branchSource: 'CHECK_IN_LOCATION',
      workDays: 1,
      workUnits: 1,
      workHours: 5,
    });

    // Branch summary: NK = 3.0 workUnits (75%), TH = 1.0 workUnits (25%) — rejected day excluded!
    expect(nv001.attendanceSummaryByBranch).toEqual([
      {
        branchId: branchNK.id,
        branchCode: 'NK',
        branchName: 'Nguyễn Khang',
        workDays: 2,
        workUnits: 3,
        workHours: 15,
        dailyPay: 5_000_000,
        allocationRatio: 0.75,
        allocationSource: 'ATTENDANCE',
        allocatedAccrualEmployerCost: 6_961_875,
      },
      {
        branchId: branchTH.id,
        branchCode: 'TH',
        branchName: 'Tô Hiệu',
        workDays: 1,
        workUnits: 1,
        workHours: 5,
        dailyPay: 0,
        allocationRatio: 0.25,
        allocationSource: 'ATTENDANCE',
        allocatedAccrualEmployerCost: 2_320_625,
      },
    ]);

    // Verify NV002: no attendance -> HOME_BRANCH_FALLBACK (100% KT) and DRAFT remainingAmount = netPay
    const nv002 = result.payslips[1];
    expect(nv002.paidAmount).toBe(0);
    expect(nv002.remainingAmount).toBe(350_000);
    expect(nv002.attendanceSummaryByBranch).toEqual([
      {
        branchId: branchKT.id,
        branchCode: 'KT',
        branchName: 'Khâm Thiên',
        workDays: 0,
        workUnits: 0,
        workHours: 0,
        dailyPay: 0,
        allocationRatio: 1,
        allocationSource: 'HOME_BRANCH_FALLBACK',
        allocatedAccrualEmployerCost: 350_000,
      },
    ]);

    // Verify Period aggregation
    expect(result.periods).toHaveLength(1);
    const period = result.periods[0];
    expect(period).toMatchObject({
      id: 'period-2026-12',
      payrollMonth: '2026-12',
      name: 'Kỳ lương tháng 12/2026',
      periodType: 'MONTHLY',
      lockStatus: 'OPEN',
      status: 'PARTIALLY_PAID',
    });
    expect(period.summary).toMatchObject({
      employeeCount: 2,
      totalGrossPay: 8_550_000,
      totalWorkPenalties: 100_000,
      totalEmployeeSocialInsurance: 577_500,
      totalEmployerInsurance: 1_182_500,
      totalAccrualEmployerCost: 9_632_500,
      totalAdvanceDeduction: 1_000_000,
      totalNetPay: 6_672_500,
      totalPaidAmount: 4_000_000,
      totalRemainingAmount: 2_672_500,
    });
    const allocatedBranchSum = period.summary.branchTotals.reduce(
      (sum, item) => sum + item.allocatedAccrualEmployerCost,
      0,
    );
    expect(allocatedBranchSum).toBe(9_632_500);
  });

  it('supports branch-scoped API keys (matching worked branch even if home branch differs), includeDirectors=true, and multi-month range', async () => {
    const { controller } = createHarness();

    // Branch-scoped key for TH includes NV001 (worked at TH on 2026-12-04) and excludes NV002 (KT only)
    const scoped = await controller.payroll(branchScopedKey, '2026-12');
    expect(scoped.payslips.map((p) => p.employeeCode)).toEqual(['NV001']);

    // includeDirectors=true includes ADMIN-001
    const withDirectors = await controller.payroll(
      payrollKey,
      '2026-12',
      undefined,
      undefined,
      undefined,
      undefined,
      'true',
    );
    expect(withDirectors.payslips.map((p) => p.employeeCode)).toEqual([
      'ADMIN-001',
      'NV001',
      'NV002',
    ]);

    // Multi-month range returns all months in ascending order
    const rangeResult = await controller.payroll(payrollKey, undefined, '2026-11', '2026-12');
    expect(rangeResult.periods.map((p) => p.payrollMonth)).toEqual(['2026-11', '2026-12']);
    expect(rangeResult.periods[0].summary.employeeCount).toBe(0);
    expect(rangeResult.periods[1].summary.employeeCount).toBe(2);
  });

  it('normalizes VN UTC+7 date boundaries and defaults omitted month query to VN current month', () => {
    expect(resolveVnDateString(new Date('2026-12-15T18:00:00.000Z'), 'Asia/Ho_Chi_Minh')).toBe(
      '2026-12-16',
    );
    expect(resolveVnDateString(new Date('2026-12-15T16:59:59.000Z'), 'Asia/Ho_Chi_Minh')).toBe(
      '2026-12-15',
    );
    expect(resolveVnDateString(new Date('2026-12-16T00:00:00.000Z'), 'Asia/Ho_Chi_Minh')).toBe(
      '2026-12-16',
    );

    const defaulted = resolvePayrollMonthsQuery(
      {},
      'Asia/Ho_Chi_Minh',
      new Date('2026-11-30T17:30:00.000Z'), // 2026-12-01 00:30+07
    );
    expect(defaulted.months).toEqual(['2026-12']);
    expect(defaulted.fromMonth).toBe('2026-12');
    expect(defaulted.toMonth).toBe('2026-12');
  });
});
