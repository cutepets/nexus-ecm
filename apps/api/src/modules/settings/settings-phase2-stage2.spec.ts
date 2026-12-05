import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@nexus/database';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RequestUser } from '../../common/decorators/current-user.decorator';
import {
  DEFAULT_COMPANY_TIMEZONE,
  isValidIanaTimeZone,
  loadCompanyTimezone,
  resolveSafeTimezone,
  zonedDayBoundsUtc,
} from '../../common/utils/company-time';
import { PayslipRecalcWorkerService } from '../payroll/payslips/payslip-recalc.worker';
import { PayslipsService } from '../payroll/payslips/payslips.service';
import { UpdateCompanySettingDto } from './dto/company-setting.dto';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

const adminAllUser: RequestUser = {
  id: 'u-admin',
  email: 'admin@demo.local',
  roles: ['admin'],
  permissions: ['company:read', 'company:update'],
  permissionScopes: {
    'company:read': 'ALL',
    'company:update': 'ALL',
  },
  isSuperAdmin: false,
};

const managerReadOnlyUser: RequestUser = {
  id: 'u-mgr',
  email: 'mgr@demo.local',
  roles: ['manager'],
  permissions: ['company:read'],
  permissionScopes: {
    'company:read': 'ALL',
  },
  isSuperAdmin: false,
};

const branchScopedCompanyUser: RequestUser = {
  id: 'u-branch',
  email: 'branch@demo.local',
  roles: ['branch_mgr'],
  permissions: ['company:read', 'company:update'],
  permissionScopes: {
    'company:read': 'BRANCH',
    'company:update': 'BRANCH',
  },
  isSuperAdmin: false,
};

const hrWithoutCompanyPerm: RequestUser = {
  id: 'u-hr',
  email: 'hr@demo.local',
  roles: ['hr'],
  permissions: ['payslip:read'],
  permissionScopes: {
    'payslip:read': 'ALL',
  },
  isSuperAdmin: false,
};

const employeeSelfUser: RequestUser = {
  id: 'u-emp',
  email: 'emp@demo.local',
  employeeId: 'emp-1',
  roles: ['employee'],
  permissions: ['payslip:read'],
  permissionScopes: {
    'payslip:read': 'SELF',
  },
  isSuperAdmin: false,
};

describe('Settings Phase 2 Stage 2 — Controller RBAC (company:read / company:update ALL)', () => {
  function createControllerHarness() {
    const service = {
      getCompany: jest.fn().mockResolvedValue({ id: 'default', companyName: 'Cutepets' }),
      updateCompany: jest.fn().mockResolvedValue({ id: 'default', companyName: 'Cutepets' }),
      getBranding: jest.fn().mockResolvedValue({
        companyName: 'Cutepets',
        logoUrl: null,
        shareImageUrl: null,
      }),
    };
    const controller = new SettingsController(service as unknown as SettingsService);
    return { controller, service };
  }

  it('blocks BRANCH, HR, and Employee on GET/PUT /settings/company with 403 Forbidden', () => {
    const { controller } = createControllerHarness();
    for (const denied of [branchScopedCompanyUser, hrWithoutCompanyPerm, employeeSelfUser]) {
      expect(() => controller.getCompany(denied)).toThrow(ForbiddenException);
      expect(() => controller.updateCompany({ address: 'Hà Nội' }, denied)).toThrow(
        ForbiddenException,
      );
    }
  });

  it('allows read-only Manager (ALL company:read) on GET but blocks PUT with 403, and allows Admin on both', async () => {
    const { controller, service } = createControllerHarness();

    await controller.getCompany(managerReadOnlyUser);
    expect(() =>
      controller.updateCompany({ address: 'Hà Nội' }, managerReadOnlyUser),
    ).toThrow(ForbiddenException);

    await controller.getCompany(adminAllUser);
    await controller.updateCompany({ address: 'Hà Nội', timezone: 'Asia/Tokyo' }, adminAllUser);

    expect(service.getCompany).toHaveBeenCalledTimes(2);
    expect(service.updateCompany).toHaveBeenCalledTimes(1);
  });
});

describe('Settings Phase 2 Stage 2 — UpdateCompanySettingDto validation & normalization', () => {
  it('accepts valid full and partial legal/timezone/payslip payloads and normalizes empty strings to null', async () => {
    const full = plainToInstance(UpdateCompanySettingDto, {
      companyName: '  Cutepets JSC  ',
      taxCode: '  0101-234567  ',
      address: '  123 Đường Láng, Hà Nội  ',
      phone: '  +84 (024) 3888-9999  ',
      email: '  KeToan@Cutepets.VN  ',
      timezone: '  Asia/Tokyo  ',
      showCompanyTaxOnPayslip: false,
      payslipFooterNote: '  Liên hệ HR trong 2 ngày làm việc  ',
    });
    expect(await validate(full)).toHaveLength(0);
    expect(full.companyName).toBe('Cutepets JSC');
    expect(full.taxCode).toBe('0101-234567');
    expect(full.address).toBe('123 Đường Láng, Hà Nội');
    expect(full.phone).toBe('+84 (024) 3888-9999');
    expect(full.email).toBe('ketoan@cutepets.vn');
    expect(full.timezone).toBe('Asia/Tokyo');
    expect(full.showCompanyTaxOnPayslip).toBe(false);
    expect(full.payslipFooterNote).toBe('Liên hệ HR trong 2 ngày làm việc');

    const cleared = plainToInstance(UpdateCompanySettingDto, {
      taxCode: '   ',
      address: '',
      phone: '',
      email: '  ',
      payslipFooterNote: '',
    });
    expect(await validate(cleared)).toHaveLength(0);
    expect(cleared.taxCode).toBeNull();
    expect(cleared.address).toBeNull();
    expect(cleared.phone).toBeNull();
    expect(cleared.email).toBeNull();
    expect(cleared.payslipFooterNote).toBeNull();

    const partial = plainToInstance(UpdateCompanySettingDto, {
      address: 'Số 10 Kim Mã',
    });
    expect(await validate(partial)).toHaveLength(0);
    expect(partial.taxCode).toBeUndefined();
    expect(partial.timezone).toBeUndefined();
  });

  it('rejects invalid timezone, invalid email, invalid taxCode, invalid phone, and oversized strings', async () => {
    for (const badTz of ['Mars/Olympus', 'UTC+7', '+07:00', '', null]) {
      const dto = plainToInstance(UpdateCompanySettingDto, { timezone: badTz });
      expect((await validate(dto)).length).toBeGreaterThan(0);
    }

    const badEmail = plainToInstance(UpdateCompanySettingDto, {
      email: 'not-an-email',
    });
    expect((await validate(badEmail)).length).toBeGreaterThan(0);

    const badTaxCode = plainToInstance(UpdateCompanySettingDto, {
      taxCode: '0101<script>!',
    });
    expect((await validate(badTaxCode)).length).toBeGreaterThan(0);

    const badPhoneShort = plainToInstance(UpdateCompanySettingDto, {
      phone: '123',
    });
    expect((await validate(badPhoneShort)).length).toBeGreaterThan(0);

    const badPhoneAlpha = plainToInstance(UpdateCompanySettingDto, {
      phone: '090123abc',
    });
    expect((await validate(badPhoneAlpha)).length).toBeGreaterThan(0);

    const tooLongAddress = plainToInstance(UpdateCompanySettingDto, {
      address: 'A'.repeat(301),
    });
    expect((await validate(tooLongAddress)).length).toBeGreaterThan(0);

    const tooLongFooter = plainToInstance(UpdateCompanySettingDto, {
      payslipFooterNote: 'F'.repeat(501),
    });
    expect((await validate(tooLongFooter)).length).toBeGreaterThan(0);
  });
});

describe('Settings Phase 2 Stage 2 — SettingsService company, timezone & branding', () => {
  function createSettingsHarness(initialOverrides?: Record<string, unknown>) {
    const record: Record<string, unknown> = {
      id: 'default',
      companyName: 'Cutepets',
      taxCode: null,
      address: null,
      phone: null,
      email: null,
      logoKey: 'company/brand/logo.png',
      shareImageKey: null,
      locale: 'vi-VN',
      timezone: 'Asia/Ho_Chi_Minh',
      currency: 'VND',
      weekStartsOn: 1,
      standardWorkWeekdays: [1, 2, 3, 4, 5, 6],
      weekendDays: [0, 6],
      requireGps: true,
      livenessMode: 'RANDOM',
      faceDuplicateThreshold: 0.43,
      faceRecognitionEnabled: true,
      attendanceMovementSensitivity: 2,
      auditRetentionDays: 90,
      rosterAutoGenerateEnabled: true,
      rosterGenerationDay: 20,
      showCompanyTaxOnPayslip: true,
      payslipFooterNote: null,
      trustedWebOrigins: ['https://chamcong.petshophanoi.com'],
      googleDriveOAuthClientSecretEnc: Buffer.from('secret'),
      googleDriveOAuthRefreshTokenEnc: null,
      googleDriveOAuthStateHash: null,
      googleDriveOAuthStateExpiresAt: null,
      googleDriveConfigFingerprint: null,
      updatedAt: new Date('2026-12-05T05:00:00.000Z'),
      ...initialOverrides,
    };

    const prisma = {
      companySetting: {
        upsert: jest.fn().mockImplementation(async () => ({ ...record })),
        update: jest.fn().mockImplementation(async ({ data }) => {
          Object.assign(record, data, { updatedAt: new Date() });
          return { ...record };
        }),
      },
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const storage = {
      presignedDownload: jest
        .fn()
        .mockImplementation(async (key: string) => `https://cdn.local/${key}`),
      putBase64Image: jest.fn().mockResolvedValue('company/brand/new.png'),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const payslipSync = {
      markAllDraftsDirty: jest.fn().mockResolvedValue(10),
    };

    const service = new SettingsService(
      prisma as never,
      audit as never,
      storage as never,
      {} as never,
      {} as never,
      {} as never,
      payslipSync as never,
    );

    return { service, prisma, audit, storage, payslipSync, record };
  }

  it('reads/updates legal fields & dynamic timezone, preserves untouched fields on partial update, and only marks drafts dirty when timezone changes', async () => {
    const { service, audit, payslipSync } = createSettingsHarness();

    // 1. Update legal fields + timezone -> Asia/Tokyo
    const updated1 = await service.updateCompany(
      {
        taxCode: ' 0109998887 ',
        address: ' 123 Phố Huế, Hà Nội ',
        phone: ' 0901 234 567 ',
        email: ' HR@Cutepets.VN ',
        timezone: 'Asia/Tokyo',
        showCompanyTaxOnPayslip: false,
        payslipFooterNote: '  Ghi chú kiểm tra  ',
      },
      { actorId: 'u-admin' },
    );

    expect(updated1.taxCode).toBe('0109998887');
    expect(updated1.address).toBe('123 Phố Huế, Hà Nội');
    expect(updated1.phone).toBe('0901 234 567');
    expect(updated1.email).toBe('hr@cutepets.vn');
    expect(updated1.timezone).toBe('Asia/Tokyo');
    expect(updated1.showCompanyTaxOnPayslip).toBe(false);
    expect(updated1.payslipFooterNote).toBe('Ghi chú kiểm tra');
    expect(payslipSync.markAllDraftsDirty).toHaveBeenCalledTimes(1);
    expect(payslipSync.markAllDraftsDirty).toHaveBeenCalledWith(
      'company-timezone:update',
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'UPDATE',
        entity: 'CompanySetting',
        entityId: 'default',
        before: expect.objectContaining({ timezone: 'Asia/Ho_Chi_Minh', taxCode: null }),
        after: expect.objectContaining({
          timezone: 'Asia/Tokyo',
          taxCode: '0109998887',
          email: 'hr@cutepets.vn',
          showCompanyTaxOnPayslip: false,
          payslipFooterNote: 'Ghi chú kiểm tra',
        }),
      }),
    );

    // 2. GET /settings/company reads Asia/Tokyo from DB (no longer hardcoded!)
    const fetched = await service.getCompany();
    expect(fetched.timezone).toBe('Asia/Tokyo');
    expect(fetched.taxCode).toBe('0109998887');

    // 3. Partial update (address only) preserves all other fields & does NOT mark drafts dirty
    payslipSync.markAllDraftsDirty.mockClear();
    const updated2 = await service.updateCompany(
      { address: '456 Cầu Giấy, Hà Nội' },
      { actorId: 'u-admin' },
    );
    expect(updated2.address).toBe('456 Cầu Giấy, Hà Nội');
    expect(updated2.taxCode).toBe('0109998887');
    expect(updated2.phone).toBe('0901 234 567');
    expect(updated2.email).toBe('hr@cutepets.vn');
    expect(updated2.timezone).toBe('Asia/Tokyo');
    expect(updated2.showCompanyTaxOnPayslip).toBe(false);
    expect(payslipSync.markAllDraftsDirty).not.toHaveBeenCalled();

    // 4. Setting same timezone again does NOT trigger markAllDraftsDirty
    await service.updateCompany({ timezone: 'Asia/Tokyo' }, { actorId: 'u-admin' });
    expect(payslipSync.markAllDraftsDirty).not.toHaveBeenCalled();

    // 5. Clearing optional fields with "" normalizes to null, and switching timezone back triggers markAllDraftsDirty
    const updated3 = await service.updateCompany(
      {
        taxCode: '',
        address: '   ',
        phone: '',
        email: '',
        payslipFooterNote: '',
        timezone: 'Asia/Ho_Chi_Minh',
      },
      { actorId: 'u-admin' },
    );
    expect(updated3.taxCode).toBeNull();
    expect(updated3.address).toBeNull();
    expect(updated3.phone).toBeNull();
    expect(updated3.email).toBeNull();
    expect(updated3.payslipFooterNote).toBeNull();
    expect(updated3.timezone).toBe('Asia/Ho_Chi_Minh');
    expect(payslipSync.markAllDraftsDirty).toHaveBeenCalledTimes(1);
    expect(payslipSync.markAllDraftsDirty).toHaveBeenCalledWith(
      'company-timezone:update',
    );
  });

  it('rejects invalid timezone and invalid email at service layer with 400 BadRequestException', async () => {
    const { service } = createSettingsHarness();

    await expect(
      service.updateCompany({ timezone: 'Not/A_Timezone' }, { actorId: 'u-admin' }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.updateCompany({ email: 'bad-email-format' }, { actorId: 'u-admin' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('GET /settings/branding returns ONLY public brand fields and never leaks taxCode, address, phone, email, or trustedWebOrigins', async () => {
    const { service } = createSettingsHarness({
      companyName: 'Cutepets Official',
      taxCode: '0101234567',
      address: '123 Đường Láng',
      phone: '0901234567',
      email: 'finance@cutepets.vn',
      payslipFooterNote: 'Confidential internal footer',
      trustedWebOrigins: ['https://chamcong.petshophanoi.com'],
    });

    const branding = (await service.getBranding()) as Record<string, unknown>;
    expect(branding).toEqual({
      companyName: 'Cutepets Official',
      logoUrl: 'https://cdn.local/company/brand/logo.png',
      shareImageUrl: null,
    });
    expect(branding.taxCode).toBeUndefined();
    expect(branding.address).toBeUndefined();
    expect(branding.phone).toBeUndefined();
    expect(branding.email).toBeUndefined();
    expect(branding.trustedWebOrigins).toBeUndefined();
    expect(branding.payslipFooterNote).toBeUndefined();
  });
});

describe('Settings Phase 2 Stage 2 — Safe timezone helpers & dynamic worker timezone', () => {
  it('validates IANA timezones, falls back safely, and computes timezone-aware day bounds', async () => {
    expect(isValidIanaTimeZone('Asia/Ho_Chi_Minh')).toBe(true);
    expect(isValidIanaTimeZone('Asia/Tokyo')).toBe(true);
    expect(isValidIanaTimeZone('UTC')).toBe(true);
    expect(isValidIanaTimeZone('Invalid/Zone')).toBe(false);
    expect(isValidIanaTimeZone('UTC+7')).toBe(false);
    expect(isValidIanaTimeZone('')).toBe(false);

    expect(resolveSafeTimezone('Asia/Tokyo')).toBe('Asia/Tokyo');
    expect(resolveSafeTimezone('Broken/Zone')).toBe(DEFAULT_COMPANY_TIMEZONE);
    expect(resolveSafeTimezone(null)).toBe(DEFAULT_COMPANY_TIMEZONE);

    const tzFromDb = await loadCompanyTimezone({
      companySetting: {
        findUnique: jest.fn().mockResolvedValue({ timezone: 'Asia/Tokyo' }),
      },
    });
    expect(tzFromDb).toBe('Asia/Tokyo');

    const vnBounds = zonedDayBoundsUtc('2026-12-05', 'Asia/Ho_Chi_Minh');
    expect(vnBounds.start.toISOString()).toBe('2026-12-04T17:00:00.000Z');
    expect(vnBounds.end.toISOString()).toBe('2026-12-05T17:00:00.000Z');

    const tokyoBounds = zonedDayBoundsUtc('2026-12-05', 'Asia/Tokyo');
    expect(tokyoBounds.start.toISOString()).toBe('2026-12-04T15:00:00.000Z');
    expect(tokyoBounds.end.toISOString()).toBe('2026-12-05T15:00:00.000Z');
  });

  it('PayslipRecalcWorkerService nightly sweep reads company_settings.timezone dynamically', async () => {
    const prisma = {
      companySetting: {
        findUnique: jest.fn().mockResolvedValue({ timezone: 'Asia/Tokyo' }),
      },
      attendance: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      payslip: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const worker = new PayslipRecalcWorkerService(
      prisma as never,
      {} as never,
      {} as never,
    );

    // 2026-12-04T16:05:00Z = 2026-12-05 01:05 in Asia/Tokyo (+09:00), while only 2026-12-04 23:05 in Asia/Ho_Chi_Minh (+07:00)
    const summary = await worker.maybeRunNightlySweep(
      new Date('2026-12-04T16:05:00.000Z'),
    );
    expect(summary.ran).toBe(true);
    expect(summary.dateKey).toBe('2026-12-05');
  });
});

describe('Settings Phase 2 Stage 2 — PayslipsService companyInfo (getById, printBatch, /me)', () => {
  function makePayslipRow(id: string, employeeId: string) {
    const now = new Date('2026-12-05T05:00:00.000Z');
    return {
      id,
      idLabel: `2612.${employeeId}`,
      payrollMonth: '2026-12',
      employeeId,
      branchId: 'branch-1',
      employeeNoSnapshot: 'NV001',
      fullNameSnapshot: 'Nguyễn Văn A',
      employmentTypeSnapshot: 'FULL_TIME',
      branchNameSnapshot: 'Cơ sở 1',
      status: 'DRAFT',
      hoursPerWorkUnit: new Prisma.Decimal(5),
      standardWorkUnits: 31,
      regularHours: new Prisma.Decimal(100),
      overtimeHours: new Prisma.Decimal(0),
      overtimeWeightedHours: new Prisma.Decimal(0),
      totalHours: new Prisma.Decimal(100),
      actualWorkUnits: new Prisma.Decimal(20),
      probationDays: 0,
      probationWorkUnits: new Prisma.Decimal(0),
      probationHours: new Prisma.Decimal(0),
      officialDays: 20,
      officialWorkUnits: new Prisma.Decimal(20),
      officialHours: new Prisma.Decimal(100),
      probationRate: new Prisma.Decimal(80),
      probationPay: new Prisma.Decimal(0),
      officialPay: new Prisma.Decimal(5000000),
      hourlyRate: new Prisma.Decimal(50000),
      baseSalary: new Prisma.Decimal(7750000),
      seniorityAllowance: new Prisma.Decimal(0),
      responsibilityAllowance: new Prisma.Decimal(0),
      totalBaseSalary: new Prisma.Decimal(7750000),
      salaryByWorkUnits: new Prisma.Decimal(5000000),
      attendanceBonus: new Prisma.Decimal(0),
      attendanceBonusDetail: null,
      holidayBonus: new Prisma.Decimal(0),
      pointBonus: new Prisma.Decimal(0),
      salesRevenue: new Prisma.Decimal(0),
      salesBonusRate: new Prisma.Decimal(0),
      salesBonus: new Prisma.Decimal(0),
      spaRevenue: new Prisma.Decimal(0),
      spaBonusRate: new Prisma.Decimal(0),
      spaBonus: new Prisma.Decimal(0),
      hotelBonus: new Prisma.Decimal(0),
      otherBonus: new Prisma.Decimal(0),
      totalBonus: new Prisma.Decimal(0),
      grossPay: new Prisma.Decimal(5000000),
      lateMinutes: 0,
      latePenalty: new Prisma.Decimal(0),
      earlyLeaveMinutes: 0,
      earlyLeavePenalty: new Prisma.Decimal(0),
      missingPunchCount: 0,
      missingPunchPenalty: new Prisma.Decimal(0),
      workPenalty: new Prisma.Decimal(0),
      workCompensationPenalty: new Prisma.Decimal(0),
      socialInsuranceApplies: false,
      socialInsuranceSalary: new Prisma.Decimal(0),
      socialInsuranceRate: new Prisma.Decimal(10.5),
      socialInsuranceDeduction: new Prisma.Decimal(0),
      socialInsuranceEmployerAmount: new Prisma.Decimal(0),
      otherDeduction: new Prisma.Decimal(0),
      advanceDeduction: new Prisma.Decimal(0),
      previousDebt: new Prisma.Decimal(0),
      totalDeductions: new Prisma.Decimal(0),
      netPay: new Prisma.Decimal(5000000),
      paidAmount: null,
      note: null,
      compensationSnapshot: null,
      dailyBreakdown: [],
      warnings: [],
      gracePoolSummary: null,
      policySnapshot: null,
      calculatedAt: now,
      timesheetConfirmedAt: null,
      timesheetConfirmedById: null,
      timesheetConfirmedBy: null,
      paidAt: null,
      paidById: null,
      paidBy: null,
      reopenedAt: null,
      reopenedById: null,
      reopenedBy: null,
      reopenReason: null,
      needsRecalc: false,
      recalcVersion: 1,
      recalcError: null,
      createdAt: now,
      updatedAt: now,
      employee: {
        id: employeeId,
        employeeNo: 'NV001',
        fullName: 'Nguyễn Văn A',
        userId: 'u-emp',
        primaryBranchId: 'branch-1',
        jobTitle: 'Nhân viên',
        department: { id: 'dept-1', name: 'Bán hàng' },
        position: { id: 'pos-1', title: 'Nhân viên' },
      },
      branch: { id: 'branch-1', code: 'CS1', name: 'Cơ sở 1' },
      inputs: [],
      lineItems: [],
      histories: [],
    };
  }

  function createPayslipsHarness(companyOverrides?: Record<string, unknown>) {
    const companySetting = {
      companyName: 'Cutepets Co., Ltd',
      logoKey: 'company/brand/logo.png',
      taxCode: '0101234567',
      address: '123 Đường Láng, Hà Nội',
      phone: '0901234567',
      email: 'ketoan@cutepets.vn',
      timezone: 'Asia/Ho_Chi_Minh',
      showCompanyTaxOnPayslip: true,
      payslipFooterNote: 'Mọi thắc mắc vui lòng liên hệ HR trong 02 ngày.',
      ...companyOverrides,
    };
    const row1 = makePayslipRow('ps-1', 'emp-1');
    const row2 = makePayslipRow('ps-2', 'emp-2');

    const prisma = {
      companySetting: {
        findUnique: jest.fn().mockResolvedValue(companySetting),
      },
      payslip: {
        findUnique: jest.fn().mockImplementation(async ({ where }) => {
          if (where.id === 'ps-1') return row1;
          if (where.id === 'ps-2') return row2;
          return null;
        }),
        findMany: jest.fn().mockImplementation(async ({ where }) => {
          if (where?.id?.in) {
            return [row1, row2].filter((r) => where.id.in.includes(r.id));
          }
          if (where?.employeeId === 'emp-1') return [row1];
          return [row1, row2];
        }),
        count: jest.fn().mockResolvedValue(1),
      },
      payslipHistory: {
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      rewardPenaltyLine: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const storage = {
      presignedDownload: jest
        .fn()
        .mockImplementation(async (key: string) => `https://cdn.local/${key}`),
    };

    const service = new PayslipsService(
      prisma as never,
      {} as never,
      {} as never,
      audit as never,
      undefined,
      storage as never,
    );

    return { service, prisma, storage, audit };
  }

  it('returns full companyInfo on getDetailById, printBatch, and listMyPayslips for HR and Employee without company:read permission', async () => {
    const { service, prisma } = createPayslipsHarness();

    // HR (no company:read) calls getDetailById
    const hrDetail = await service.getDetailById('ps-1', hrWithoutCompanyPerm);
    expect(hrDetail.companyInfo).toEqual({
      companyName: 'Cutepets Co., Ltd',
      logoUrl: 'https://cdn.local/company/brand/logo.png',
      taxCode: '0101234567',
      address: '123 Đường Láng, Hà Nội',
      phone: '0901234567',
      email: 'ketoan@cutepets.vn',
      timezone: 'Asia/Ho_Chi_Minh',
      showCompanyTaxOnPayslip: true,
      payslipFooterNote: 'Mọi thắc mắc vui lòng liên hệ HR trong 02 ngày.',
    });

    // Employee (SELF, no company:read) calls getDetailById on own payslip
    const empDetail = await service.getDetailById('ps-1', employeeSelfUser);
    expect(empDetail.companyInfo.companyName).toBe('Cutepets Co., Ltd');
    expect(empDetail.companyInfo.taxCode).toBe('0101234567');

    // Employee calls /me
    const myPayslips = await service.listMyPayslips({}, employeeSelfUser);
    expect(myPayslips.items).toHaveLength(1);
    expect(myPayslips.companyInfo?.companyName).toBe('Cutepets Co., Ltd');
    expect(myPayslips.companyInfo?.taxCode).toBe('0101234567');

    // HR calls printBatch (loads companySetting only once for the entire batch!)
    prisma.companySetting.findUnique.mockClear();
    const batch = await service.printBatch(
      { payslipIds: ['ps-1', 'ps-2'] },
      hrWithoutCompanyPerm,
      { actorId: hrWithoutCompanyPerm.id },
    );
    expect(batch.items).toHaveLength(2);
    expect(batch.companyInfo?.taxCode).toBe('0101234567');
    expect(batch.items[0].companyInfo).toEqual(batch.companyInfo);
    expect(batch.items[1].companyInfo).toEqual(batch.companyInfo);
    expect(prisma.companySetting.findUnique).toHaveBeenCalledTimes(1);
  });

  it('hides taxCode (returns null) in companyInfo when showCompanyTaxOnPayslip is false', async () => {
    const { service } = createPayslipsHarness({
      taxCode: '0101234567',
      showCompanyTaxOnPayslip: false,
      timezone: 'Asia/Tokyo',
    });

    const detail = await service.getDetailById('ps-1', employeeSelfUser);
    expect(detail.companyInfo).toEqual({
      companyName: 'Cutepets Co., Ltd',
      logoUrl: 'https://cdn.local/company/brand/logo.png',
      taxCode: null,
      address: '123 Đường Láng, Hà Nội',
      phone: '0901234567',
      email: 'ketoan@cutepets.vn',
      timezone: 'Asia/Tokyo',
      showCompanyTaxOnPayslip: false,
      payslipFooterNote: 'Mọi thắc mắc vui lòng liên hệ HR trong 02 ngày.',
    });
  });
});
