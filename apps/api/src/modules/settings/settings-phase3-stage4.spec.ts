import { vi } from 'vitest';
import { BadRequestException, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as argon2 from 'argon2';
import type { Request } from 'express';
import { Prisma } from '@nexus/database';
import type { SystemConfigBundleDto } from './dto/config-backup.dto';
import { RequestUser } from '../../common/decorators/current-user.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { AuditService } from '../../core/audit/audit.service';
import { NotificationChannelsService } from '../../core/notification/notification-channels.service';
import { DEFAULT_NOTIFICATION_TEMPLATES } from '../../core/notification/notification-template.util';
import { PrismaService } from '../../core/prisma/prisma.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { PayslipSyncService } from '../payroll/payslips/payslip-sync.service';
import { ConfigBackupService } from './config-backup.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

const FORBIDDEN_SECRET_KEY_REGEX =
  /(secret|password|token|enc$|keyhash|secrethash|secretciphertext|googledrive)/i;
const ALLOWED_POLICY_KEY_NAMES = new Set([
  'sessionAndPasswordPolicy',
  'accessTokenTtlMinutes',
  'refreshTokenTtlDays',
  'passwordMaxAgeDays',
]);

function collectRecursiveSecretFindings(
  value: unknown,
  forbiddenValues: string[],
  path = 'root',
  findings: string[] = [],
): string[] {
  if (value === null || value === undefined) return findings;
  if (typeof value === 'string') {
    for (const secret of forbiddenValues) {
      if (secret && value.includes(secret)) {
        findings.push(`value-leak@${path}`);
      }
    }
    return findings;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) =>
      collectRecursiveSecretFindings(item, forbiddenValues, `${path}[${idx}]`, findings),
    );
    return findings;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!ALLOWED_POLICY_KEY_NAMES.has(k) && FORBIDDEN_SECRET_KEY_REGEX.test(k)) {
        findings.push(`key-leak@${path}.${k}`);
      }
      collectRecursiveSecretFindings(v, forbiddenValues, `${path}.${k}`, findings);
    }
  }
  return findings;
}

async function makeHarness(options?: {
  withSmtpPassword?: boolean;
  withGoogleDriveOAuth?: boolean;
}) {
  const now = new Date('2026-12-05T08:00:00.000Z');
  const adminPasswordPlain = 'AdminBackup!2026';
  const adminPasswordHash = await argon2.hash(adminPasswordPlain);

  const secrets = {
    driveClientSecret: 'GOCSPX-super-secret-drive-client',
    driveRefreshToken: '1//0g-super-secret-drive-refresh-token',
    smtpPasswordEnc: options?.withSmtpPassword ? 'ENC:super-secret-smtp-pass' : null,
  };

  let companyRow: Record<string, unknown> = {
    id: 'default',
    companyName: 'Công ty TNHH Nexus Petshop',
    taxCode: '0109998888',
    address: '123 Đường Láng, Hà Nội',
    phone: '0901234567',
    email: 'hr@nexus.vn',
    logoKey: 'company/brand/existing-logo.png',
    shareImageKey: 'company/share/existing-share.png',
    storageProvider: 'MINIO',
    googleDriveOAuthClientId: options?.withGoogleDriveOAuth ? 'client-id-123' : null,
    googleDriveOAuthClientSecretEnc: options?.withGoogleDriveOAuth
      ? Buffer.from(secrets.driveClientSecret)
      : null,
    googleDriveOAuthRefreshTokenEnc: options?.withGoogleDriveOAuth
      ? Buffer.from(secrets.driveRefreshToken)
      : null,
    googleDriveOAuthEmail: options?.withGoogleDriveOAuth ? 'drive@nexus.vn' : null,
    googleDriveFolderId: options?.withGoogleDriveOAuth ? 'folder-xyz' : null,
    locale: 'vi-VN',
    timezone: 'Asia/Ho_Chi_Minh',
    currency: 'VND',
    weekStartsOn: 1,
    standardWorkWeekdays: [1, 2, 3, 4, 5, 6],
    weekendDays: [0, 6],
    requireGps: true,
    livenessMode: 'RANDOM',
    faceRecognitionEnabled: true,
    faceDuplicateThreshold: 0.43,
    attendanceMovementSensitivity: 2,
    attendancePhotoEnhancementEnabled: false,
    auditRetentionDays: 90,
    rosterAutoGenerateEnabled: true,
    rosterGenerationDay: 20,
    defaultProbationDays: 20,
    timesheetCutoffDay: 2,
    timesheetCutoffTarget: 'NEXT_MONTH',
    timesheetRemindEnabled: true,
    timesheetRemindDaysBefore: 2,
    timesheetOverdueRemindEnabled: true,
    payrollCutoffDay: 25,
    payrollCutoffTarget: 'NEXT_MONTH',
    payrollRemindEnabled: true,
    payrollRemindDaysBefore: 2,
    payrollOverdueRemindEnabled: true,
    payrollEmployeeConfirmDays: 2,
    showCompanyTaxOnPayslip: true,
    payslipFooterNote: 'Liên hệ HR trong 2 ngày.',
    trustedWebOrigins: ['https://chamcong.petshophanoi.com'],
    integrationApiEnabled: false,
    integrationAllowedOrigins: ['https://pos.petshophanoi.com'],
    workUnitMode: 'DAILY',
    overtimeTriggerMinutes: 15,
    latePenaltyPerMinute: new Prisma.Decimal(0),
    missingPunchPenalty: new Prisma.Decimal(0),
    updatedAt: now,
  };

  let payrollRow: Record<string, unknown> = {
    id: 'default',
    weekdayOtMultiplier: new Prisma.Decimal(1.5),
    weekendOtMultiplier: new Prisma.Decimal(2.0),
    holidayOtMultiplier: new Prisma.Decimal(3.0),
    defaultHoursPerWorkUnit: new Prisma.Decimal(5.0),
    roundingUnit: 1000,
    roundingMode: 'NEAREST',
    socialInsuranceRate: new Prisma.Decimal(10.5),
    probationRate: new Prisma.Decimal(80.0),
    probationAppliesToAllowances: true,
    fullTimeAllowedOffDays: 2,
    fullTimeAttendanceBonus: new Prisma.Decimal(300000),
    fullTimeMinShiftRatioForAttendanceDay: new Prisma.Decimal(0.5),
    partTimeStandardHoursPerDay: new Prisma.Decimal(4.0),
    partTimeAttendanceBonus: new Prisma.Decimal(100000),
    noWeekendOffCondition: true,
    approvedLeaveOnScheduledWeekendLosesBonus: true,
    updatedBy: null,
  };

  const policyMap = new Map<'FULL_TIME' | 'PART_TIME', Record<string, unknown>>([
    [
      'FULL_TIME',
      {
        id: 'ep-ft',
        employmentType: 'FULL_TIME',
        workUnitMode: 'DAILY',
        standardHoursPerDay: new Prisma.Decimal(5.0),
        minBillableMinutesPerShift: 0,
        graceMode: 'PER_SHIFT',
        graceExcessRule: 'EXCESS_ONLY',
        lateGraceMinutesPerShift: 5,
        earlyLeaveGraceMinutesPerShift: 0,
        monthlyGracePoolMinutes: 0,
        monthlyGraceIncludesEarlyLeave: true,
        workRoundingStepMinutes: 0,
        workRoundingMode: 'NEAREST',
        overtimeTriggerMinutes: 15,
        weekdayOtMultiplier: new Prisma.Decimal(1.5),
        weekendOtMultiplier: new Prisma.Decimal(2.0),
        holidayOtMultiplier: new Prisma.Decimal(3.0),
        roundingUnit: 1000,
        roundingMode: 'NEAREST',
        probationRate: new Prisma.Decimal(80.0),
        probationAppliesToAllowances: true,
        attendanceBonusAmount: new Prisma.Decimal(300000),
        allowedOffDaysPerMonth: 2,
        minShiftRatioForAttendanceDay: new Prisma.Decimal(0.5),
        minMonthlyHoursForBonus: null,
        noWeekendOffCondition: true,
        approvedLeaveOnScheduledWeekendLosesBonus: true,
        socialInsuranceDefaultEnabled: true,
        socialInsuranceEmployeeRate: new Prisma.Decimal(10.5),
        socialInsuranceEmployerRate: new Prisma.Decimal(21.5),
        socialInsuranceBaseMode: 'COMPENSATION_SI_SALARY',
        socialInsuranceFixedBase: new Prisma.Decimal(0),
        socialInsuranceApplyProbation: true,
        socialInsuranceMinMonthlyHours: null,
        latePenaltyMode: 'PER_MINUTE',
        latePenaltyAmount: new Prisma.Decimal(1000),
        latePenaltyMaxPerShift: null,
        earlyLeavePenaltyMode: 'PER_MINUTE',
        earlyLeavePenaltyAmount: new Prisma.Decimal(0),
        earlyLeavePenaltyMaxPerShift: null,
        missingPunchPenalty: new Prisma.Decimal(50000),
        freeMissingPunchesPerMonth: 0,
      },
    ],
    [
      'PART_TIME',
      {
        id: 'ep-pt',
        employmentType: 'PART_TIME',
        workUnitMode: 'HOURLY',
        standardHoursPerDay: new Prisma.Decimal(4.0),
        minBillableMinutesPerShift: 0,
        graceMode: 'PER_SHIFT',
        graceExcessRule: 'EXCESS_ONLY',
        lateGraceMinutesPerShift: 0,
        earlyLeaveGraceMinutesPerShift: 0,
        monthlyGracePoolMinutes: 0,
        monthlyGraceIncludesEarlyLeave: true,
        workRoundingStepMinutes: 0,
        workRoundingMode: 'NEAREST',
        overtimeTriggerMinutes: 15,
        weekdayOtMultiplier: new Prisma.Decimal(1.5),
        weekendOtMultiplier: new Prisma.Decimal(2.0),
        holidayOtMultiplier: new Prisma.Decimal(3.0),
        roundingUnit: 1000,
        roundingMode: 'NEAREST',
        probationRate: new Prisma.Decimal(80.0),
        probationAppliesToAllowances: true,
        attendanceBonusAmount: new Prisma.Decimal(100000),
        allowedOffDaysPerMonth: 0,
        minShiftRatioForAttendanceDay: new Prisma.Decimal(0.5),
        minMonthlyHoursForBonus: null,
        noWeekendOffCondition: true,
        approvedLeaveOnScheduledWeekendLosesBonus: true,
        socialInsuranceDefaultEnabled: false,
        socialInsuranceEmployeeRate: new Prisma.Decimal(10.5),
        socialInsuranceEmployerRate: new Prisma.Decimal(21.5),
        socialInsuranceBaseMode: 'COMPENSATION_SI_SALARY',
        socialInsuranceFixedBase: new Prisma.Decimal(0),
        socialInsuranceApplyProbation: true,
        socialInsuranceMinMonthlyHours: null,
        latePenaltyMode: 'PER_MINUTE',
        latePenaltyAmount: new Prisma.Decimal(0),
        latePenaltyMaxPerShift: null,
        earlyLeavePenaltyMode: 'PER_MINUTE',
        earlyLeavePenaltyAmount: new Prisma.Decimal(0),
        earlyLeavePenaltyMaxPerShift: null,
        missingPunchPenalty: new Prisma.Decimal(0),
        freeMissingPunchesPerMonth: 0,
      },
    ],
  ]);

  const holidayMap = new Map<string, Record<string, unknown>>([
    [
      '2026-09-02',
      {
        id: 'hol-1',
        date: new Date('2026-09-02T00:00:00.000Z'),
        year: 2026,
        name: 'Quốc khánh 2/9',
        isRecurringAnnual: true,
        isPaidForFullTime: true,
        isPaidForPartTime: false,
        bonusPercent: new Prisma.Decimal(200),
        isActive: true,
        note: null,
      },
    ],
  ]);

  const scheduleMap = new Map<string, Record<string, unknown>>([
    [
      'Ca sáng',
      {
        id: 'ws-1',
        name: 'Ca sáng',
        startTime: '08:00',
        endTime: '12:00',
        secondStartTime: null,
        secondEndTime: null,
        displayOrder: 0,
      },
    ],
    [
      'Ca hiện hữu đang dùng',
      {
        id: 'ws-keep',
        name: 'Ca hiện hữu đang dùng',
        startTime: '13:00',
        endTime: '17:00',
        secondStartTime: null,
        secondEndTime: null,
        displayOrder: 1,
      },
    ],
  ]);

  const leaveTypeRows: Array<Record<string, unknown>> = [
    {
      id: 'lt-1',
      name: 'Nghỉ phép năm',
      defaultQuota: 12,
      requiresDoc: false,
      isPaid: true,
      isActive: true,
      sortOrder: 0,
      description: 'Phép năm tiêu chuẩn',
    },
    {
      id: 'lt-keep',
      name: 'Nghỉ thai sản',
      defaultQuota: 180,
      requiresDoc: true,
      isPaid: true,
      isActive: true,
      sortOrder: 1,
      description: 'Đang gắn với đơn nghỉ',
    },
  ];

  const reasonRows: Array<Record<string, unknown>> = [
    {
      id: 'rpr-1',
      type: 'POINT_BONUS',
      label: 'Đạt KPI tháng',
      isActive: true,
      sortOrder: 0,
      createdAt: now,
    },
  ];

  let securityPolicyRow: Record<string, unknown> = {
    id: 'default',
    accessTokenTtlMinutes: 15,
    refreshTokenTtlDays: 7,
    idleTimeoutMinutes: 0,
    maxConcurrentSessions: 0,
    passwordMinLength: 8,
    passwordRequireUppercase: false,
    passwordRequireLowercase: false,
    passwordRequireNumbers: false,
    passwordRequireSpecial: false,
    passwordMaxAgeDays: 0,
    forceChangeOnFirstLogin: false,
    forceChangeOnAdminReset: false,
  };

  let ipSecurityRow: Record<string, unknown> = {
    id: 'default',
    autoUnblockMinutes: 60,
    allowlistOnly: false,
  };

  const ipAllowlistMap = new Map<string, Record<string, unknown>>([
    ['203.0.113.10', { id: 'ip-1', cidrOrIp: '203.0.113.10', note: 'Văn phòng chính' }],
  ]);

  let notificationChannelRow: Record<string, unknown> = {
    id: 'default',
    inAppEnabled: true,
    emailEnabled: false,
    smtpHost: 'smtp.nexus.vn',
    smtpPort: 587,
    smtpSecure: false,
    smtpUser: 'mailer@nexus.vn',
    smtpPasswordEnc: secrets.smtpPasswordEnc,
    fromName: 'Nexus HR',
    fromEmail: 'noreply@nexus.vn',
    replyToEmail: 'hr@nexus.vn',
  };

  const notificationTemplateMap = new Map<string, Record<string, unknown>>(
    DEFAULT_NOTIFICATION_TEMPLATES.map((seed) => [
      seed.eventKey,
      {
        id: `nt-${seed.eventKey}`,
        eventKey: seed.eventKey,
        category: seed.category,
        name: seed.name,
        description: seed.description,
        inAppEnabled: true,
        emailEnabled: false,
        titleTemplate: seed.titleTemplate,
        bodyTemplate: seed.bodyTemplate,
        defaultTitleTemplate: seed.titleTemplate,
        defaultBodyTemplate: seed.bodyTemplate,
        availableVariables: [...seed.availableVariables],
        sortOrder: seed.sortOrder,
      },
    ]),
  );

  const kpiFieldMap = new Map<string, Record<string, unknown>>([
    [
      'salesTarget',
      {
        id: 'kpi-1',
        key: 'salesTarget',
        label: 'Doanh số mục tiêu',
        fieldType: 'NUMBER',
        required: true,
        isActive: true,
        sortOrder: 0,
      },
    ],
  ]);

  const auditLogs: Array<Record<string, unknown>> = [];
  const storageJobs = [
    {
      id: 'job-1',
      reason: 'Admin range cleanup 2026-01-01..2026-01-31',
      attempts: 1,
      createdAt: now,
      completedAt: now,
      lastError: null,
      requestedBy: { fullName: 'Quản trị viên' },
    },
  ];

  const dbDelegate = {
    companySetting: {
      findUnique: vi.fn(async () => ({ ...companyRow })),
      upsert: vi.fn(
        async ({
          update,
          create,
        }: {
          update: Record<string, unknown>;
          create: Record<string, unknown>;
        }) => {
          companyRow = { ...companyRow, ...(Object.keys(update).length ? update : create) };
          return { ...companyRow };
        },
      ),
    },
    payrollSettings: {
      findUnique: vi.fn(async () => ({ ...payrollRow })),
      upsert: vi.fn(
        async ({
          update,
          create,
        }: {
          update: Record<string, unknown>;
          create: Record<string, unknown>;
        }) => {
          payrollRow = { ...payrollRow, ...(Object.keys(update).length ? update : create) };
          return { ...payrollRow };
        },
      ),
    },
    employmentTypePolicy: {
      findMany: vi.fn(async () => Array.from(policyMap.values()).map((r) => ({ ...r }))),
      upsert: vi.fn(
        async ({
          where,
          update,
          create,
        }: {
          where: { employmentType: 'FULL_TIME' | 'PART_TIME' };
          update: Record<string, unknown>;
          create: Record<string, unknown>;
        }) => {
          const existing = policyMap.get(where.employmentType);
          const next = existing ? { ...existing, ...update } : { ...create };
          policyMap.set(where.employmentType, next);
          return { ...next };
        },
      ),
    },
    companyHoliday: {
      count: vi.fn(async () => holidayMap.size),
      findMany: vi.fn(async () =>
        Array.from(holidayMap.values()).sort(
          (a, b) => (a.date as Date).getTime() - (b.date as Date).getTime(),
        ),
      ),
      upsert: vi.fn(
        async ({
          where,
          update,
          create,
        }: {
          where: { date: Date };
          update: Record<string, unknown>;
          create: Record<string, unknown>;
        }) => {
          const iso = where.date.toISOString().slice(0, 10);
          const existing = holidayMap.get(iso);
          const next = existing ? { ...existing, ...update } : { id: `hol-${iso}`, ...create };
          holidayMap.set(iso, next);
          return { ...next };
        },
      ),
    },
    workSchedule: {
      count: vi.fn(async () => scheduleMap.size),
      findMany: vi.fn(async () =>
        Array.from(scheduleMap.values()).sort(
          (a, b) => Number(a.displayOrder) - Number(b.displayOrder),
        ),
      ),
      upsert: vi.fn(
        async ({
          where,
          update,
          create,
        }: {
          where: { name: string };
          update: Record<string, unknown>;
          create: Record<string, unknown>;
        }) => {
          const existing = scheduleMap.get(where.name);
          const next = existing
            ? { ...existing, ...update }
            : { id: `ws-${scheduleMap.size + 1}`, ...create };
          scheduleMap.set(where.name, next);
          return { ...next };
        },
      ),
    },
    leaveType: {
      count: vi.fn(async () => leaveTypeRows.length),
      findMany: vi.fn(async () =>
        [...leaveTypeRows].sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder)),
      ),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const idx = leaveTypeRows.findIndex((r) => r.id === where.id);
          if (idx === -1) throw new Error('LeaveType not found');
          leaveTypeRows[idx] = { ...leaveTypeRows[idx], ...data };
          return { ...leaveTypeRows[idx] };
        },
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = { id: `lt-${leaveTypeRows.length + 1}`, ...data };
        leaveTypeRows.push(created);
        return { ...created };
      }),
    },
    rewardPenaltyReason: {
      count: vi.fn(async () => reasonRows.length),
      findMany: vi.fn(async () => [...reasonRows]),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const idx = reasonRows.findIndex((r) => r.id === where.id);
          if (idx === -1) throw new Error('Reason not found');
          reasonRows[idx] = { ...reasonRows[idx], ...data };
          return { ...reasonRows[idx] };
        },
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = { id: `rpr-${reasonRows.length + 1}`, createdAt: new Date(), ...data };
        reasonRows.push(created);
        return { ...created };
      }),
    },
    securityPolicySettings: {
      findUnique: vi.fn(async () => ({ ...securityPolicyRow })),
      upsert: vi.fn(
        async ({
          update,
          create,
        }: {
          update: Record<string, unknown>;
          create: Record<string, unknown>;
        }) => {
          securityPolicyRow = {
            ...securityPolicyRow,
            ...(Object.keys(update).length ? update : create),
          };
          return { ...securityPolicyRow };
        },
      ),
    },
    ipSecuritySettings: {
      findUnique: vi.fn(async () => ({ ...ipSecurityRow })),
      upsert: vi.fn(
        async ({
          update,
          create,
        }: {
          update: Record<string, unknown>;
          create: Record<string, unknown>;
        }) => {
          ipSecurityRow = { ...ipSecurityRow, ...(Object.keys(update).length ? update : create) };
          return { ...ipSecurityRow };
        },
      ),
    },
    ipAllowlistEntry: {
      count: vi.fn(async () => ipAllowlistMap.size),
      findMany: vi.fn(async () =>
        Array.from(ipAllowlistMap.values()).sort((a, b) =>
          String(a.cidrOrIp).localeCompare(String(b.cidrOrIp)),
        ),
      ),
      upsert: vi.fn(
        async ({
          where,
          update,
          create,
        }: {
          where: { cidrOrIp: string };
          update: Record<string, unknown>;
          create: Record<string, unknown>;
        }) => {
          const existing = ipAllowlistMap.get(where.cidrOrIp);
          const next = existing
            ? { ...existing, ...update }
            : { id: `ip-${ipAllowlistMap.size + 1}`, ...create };
          ipAllowlistMap.set(where.cidrOrIp, next);
          return { ...next };
        },
      ),
    },
    notificationChannelSettings: {
      findUnique: vi.fn(async () => ({ ...notificationChannelRow })),
      upsert: vi.fn(
        async ({
          update,
          create,
        }: {
          update: Record<string, unknown>;
          create: Record<string, unknown>;
        }) => {
          notificationChannelRow = {
            ...notificationChannelRow,
            ...(Object.keys(update).length ? update : create),
          };
          return { ...notificationChannelRow };
        },
      ),
    },
    notificationTemplate: {
      count: vi.fn(async () => notificationTemplateMap.size),
      findMany: vi.fn(async () =>
        Array.from(notificationTemplateMap.values()).sort(
          (a, b) => Number(a.sortOrder) - Number(b.sortOrder),
        ),
      ),
      upsert: vi.fn(
        async ({
          where,
          update,
          create,
        }: {
          where: { eventKey: string };
          update: Record<string, unknown>;
          create: Record<string, unknown>;
        }) => {
          const existing = notificationTemplateMap.get(where.eventKey);
          const next = existing
            ? { ...existing, ...update }
            : { id: `nt-${where.eventKey}`, ...create };
          notificationTemplateMap.set(where.eventKey, next);
          return { ...next };
        },
      ),
    },
    integrationKpiField: {
      count: vi.fn(async () => kpiFieldMap.size),
      findMany: vi.fn(async () =>
        Array.from(kpiFieldMap.values()).sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder)),
      ),
      upsert: vi.fn(
        async ({
          where,
          update,
          create,
        }: {
          where: { key: string };
          update: Record<string, unknown>;
          create: Record<string, unknown>;
        }) => {
          const existing = kpiFieldMap.get(where.key);
          const next = existing
            ? { ...existing, ...update }
            : { id: `kpi-${kpiFieldMap.size + 1}`, ...create };
          kpiFieldMap.set(where.key, next);
          return { ...next };
        },
      ),
    },
    branch: { count: vi.fn(async () => 3) },
    department: { count: vi.fn(async () => 4) },
    position: { count: vi.fn(async () => 6) },
    storageDeletionJob: {
      findMany: vi.fn(async () => storageJobs),
    },
    auditLog: {
      findFirst: vi.fn(async ({ where }: { where: { entity: string; action: string } }) => {
        const matched = [...auditLogs]
          .reverse()
          .find((l) => l.entity === where.entity && l.action === where.action);
        if (!matched) return null;
        return {
          createdAt: matched.createdAt ?? now,
          actor: { fullName: 'Quản trị viên', email: 'admin@nexus.vn' },
        };
      }),
    },
    user: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) =>
        where.id === 'admin-1' ? { passwordHash: adminPasswordHash } : null,
      ),
    },
  };

  const prisma = {
    ...dbDelegate,
    $transaction: vi.fn(async (cb: (tx: typeof dbDelegate) => Promise<unknown>) => cb(dbDelegate)),
  };

  const audit = {
    record: vi.fn(async (entry: Record<string, unknown>) => {
      auditLogs.push({ ...entry, createdAt: new Date() });
    }),
  };

  const payslipSync = {
    markAllDraftsDirty: vi.fn(async () => undefined),
  };

  const notificationChannels = {
    clearCache: vi.fn(),
  };

  const service = new ConfigBackupService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    payslipSync as unknown as PayslipSyncService,
    notificationChannels as unknown as NotificationChannelsService,
  );

  return {
    service,
    prisma,
    audit,
    auditLogs,
    payslipSync,
    notificationChannels,
    adminPasswordPlain,
    secrets,
    getState: () => ({
      companyRow,
      payrollRow,
      policyMap,
      holidayMap,
      scheduleMap,
      leaveTypeRows,
      reasonRows,
      securityPolicyRow,
      ipSecurityRow,
      ipAllowlistMap,
      notificationChannelRow,
      notificationTemplateMap,
      kpiFieldMap,
    }),
  };
}

describe('Settings Phase 3 Stage 4 — System Config Backup & Restore', () => {
  describe('GET /settings/backup-summary & GET /settings/export-config', () => {
    it('exports all 9 sections with ZERO secret/password/token/enc/googleDrive keys or values and records AuditLog', async () => {
      const { service, auditLogs, secrets } = await makeHarness({
        withSmtpPassword: true,
        withGoogleDriveOAuth: true,
      });

      const bundle = await service.exportConfig({ actorId: 'admin-1', ip: '198.51.100.5' });

      expect(bundle.schemaVersion).toBe('1.0');
      expect(bundle.app).toBe('nexus-ecm');
      expect(typeof bundle.exportedAt).toBe('string');
      expect(Object.keys(bundle.sections).sort()).toEqual([
        'company',
        'employmentPolicies',
        'holidays',
        'integration',
        'leaveTypes',
        'notifications',
        'rewardPenaltyReasons',
        'security',
        'workSchedules',
      ]);

      // Recursive scan across the ENTIRE JSON tree for any secret key or value
      const findings = collectRecursiveSecretFindings(bundle, [
        secrets.driveClientSecret,
        secrets.driveRefreshToken,
        secrets.smtpPasswordEnc!,
      ]);
      expect(findings).toEqual([]);

      // Verify AuditLog entry
      expect(auditLogs).toHaveLength(1);
      expect(auditLogs[0]).toMatchObject({
        action: 'EXPORT',
        entity: 'SystemConfigBackup',
        entityId: 'default',
      });

      // Verify backup-summary reflects counts, recentMaintenanceJobs, and lastExport metadata
      const summary = await service.getBackupSummary();
      expect(summary.lastExportAt).toBeTruthy();
      expect(summary.lastExportBy).toBe('Quản trị viên');
      expect(summary.lastImportAt).toBeNull();
      expect(summary.counts).toEqual({
        holidays: 1,
        workSchedules: 2,
        leaveTypes: 2,
        rewardPenaltyReasons: 1,
        notificationTemplates: 6,
        ipAllowlistEntries: 1,
        integrationKpiFields: 1,
        branches: 3,
        departments: 4,
        positions: 6,
      });
      expect(summary.recentMaintenanceJobs).toHaveLength(1);
      expect(summary.recentMaintenanceJobs[0].status).toBe('COMPLETED');
    });
  });

  describe('POST /settings/import-config/preview (idempotency, diff, validation & safety warnings)', () => {
    it('returns totalChangesCount === 0 for an unmodified exported bundle (100% idempotent round-trip) with zero DB writes', async () => {
      const { service, prisma } = await makeHarness();
      const exported = await service.exportConfig({ actorId: 'admin-1' });

      const preview = await service.previewImport(
        { bundle: exported as unknown as Record<string, unknown> },
        '203.0.113.10',
      );

      expect(preview.valid).toBe(true);
      expect(preview.totalSectionsWithChanges).toBe(0);
      expect(preview.totalChangesCount).toBe(0);
      expect(preview.warnings).toEqual([]);
      expect(preview.sections).toHaveLength(9);
      expect(preview.sections.every((s) => s.selected && !s.hasChanges)).toBe(true);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('accurately computes diffs & sampleChanges without writing DB, and emits smart SMTP & IP warnings', async () => {
      const { service, prisma } = await makeHarness({
        withSmtpPassword: false,
        withGoogleDriveOAuth: false,
      });
      const exported = await service.exportConfig({ actorId: 'admin-1' });
      const modified: SystemConfigBundleDto = JSON.parse(JSON.stringify(exported));

      modified.sections.company!.companyName = 'Công ty Cổ phần Nexus Pro';
      modified.sections.company!.defaultProbationDays = 30;
      modified.sections.holidays!.push({
        date: '2026-04-30',
        year: 2026,
        name: 'Giải phóng miền Nam',
        isRecurringAnnual: true,
        isPaidForFullTime: true,
        isPaidForPartTime: false,
        bonusPercent: 200,
        isActive: true,
        note: null,
      });
      modified.sections.notifications!.channelSettings.emailEnabled = true;
      modified.sections.security!.ipSecurity.allowlistOnly = true;

      const preview = await service.previewImport(
        { bundle: modified as unknown as Record<string, unknown> },
        '198.51.100.77',
      );

      expect(preview.valid).toBe(true);
      expect(preview.totalSectionsWithChanges).toBeGreaterThanOrEqual(3);
      expect(preview.totalChangesCount).toBeGreaterThanOrEqual(4);
      expect(prisma.$transaction).not.toHaveBeenCalled();

      const companyDiff = preview.sections.find((s) => s.section === 'company')!;
      expect(companyDiff.hasChanges).toBe(true);
      expect(companyDiff.changedFieldsCount).toBe(2);
      expect(companyDiff.sampleChanges).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: 'company.companyName',
            before: 'Công ty TNHH Nexus Petshop',
            after: 'Công ty Cổ phần Nexus Pro',
          }),
          expect.objectContaining({
            path: 'company.defaultProbationDays',
            before: 20,
            after: 30,
          }),
        ]),
      );

      const holidayDiff = preview.sections.find((s) => s.section === 'holidays')!;
      expect(holidayDiff.addedCount).toBe(1);

      expect(preview.warnings).toEqual(
        expect.arrayContaining([
          expect.stringContaining('Mật khẩu SMTP không nằm trong tệp sao lưu'),
          expect.stringContaining('tự động thêm IP hiện tại của bạn vào Danh sách trắng IP'),
        ]),
      );
    });

    it('rejects invalid bundles (wrong app/version, bad timezone, cutoffDay=99, /0 CIDR, bad template variable) with 400', async () => {
      const { service } = await makeHarness();
      const exported = await service.exportConfig({ actorId: 'admin-1' });

      // Wrong app
      await expect(
        service.previewImport({ bundle: { ...exported, app: 'other-app' } }),
      ).rejects.toThrow(BadRequestException);

      // Wrong schemaVersion
      await expect(
        service.previewImport({ bundle: { ...exported, schemaVersion: '2.0' } }),
      ).rejects.toThrow(BadRequestException);

      // Invalid timezone
      const badTz = JSON.parse(JSON.stringify(exported));
      badTz.sections.company.timezone = 'Invalid/Zone';
      await expect(service.previewImport({ bundle: badTz })).rejects.toThrow(/IANA/);

      // Invalid cutoffDay=99
      const badCutoff = JSON.parse(JSON.stringify(exported));
      badCutoff.sections.company.timesheetCutoffDay = 99;
      await expect(service.previewImport({ bundle: badCutoff })).rejects.toThrow(/1 đến 28/);

      // Invalid /0 CIDR
      const badCidr = JSON.parse(JSON.stringify(exported));
      badCidr.sections.security.ipAllowlistEntries = [{ cidrOrIp: '0.0.0.0/0', note: null }];
      await expect(service.previewImport({ bundle: badCidr })).rejects.toThrow(BadRequestException);

      // Unknown template variable
      const badTpl = JSON.parse(JSON.stringify(exported));
      badTpl.sections.notifications.templates[0].titleTemplate = 'Hello {{illegalVar}}';
      await expect(service.previewImport({ bundle: badTpl })).rejects.toThrow(/illegalVar/);
    });
  });

  describe('POST /settings/import-config (password verification, atomic restore & safety guards)', () => {
    it('supports dryRun=true without adminPassword and rejects missing/wrong adminPassword when dryRun!=true', async () => {
      const { service, prisma } = await makeHarness();
      const exported = await service.exportConfig({ actorId: 'admin-1' });

      const dry = await service.importConfig(
        { bundle: exported as unknown as Record<string, unknown>, dryRun: true },
        { actorId: 'admin-1', actorRoles: ['admin'], isSuperAdmin: true },
      );
      expect(dry.dryRun).toBe(true);
      expect(dry.appliedSections).toEqual([]);
      expect(prisma.$transaction).not.toHaveBeenCalled();

      // Missing password -> 400
      await expect(
        service.importConfig(
          { bundle: exported as unknown as Record<string, unknown> },
          { actorId: 'admin-1', actorRoles: ['admin'], isSuperAdmin: true },
        ),
      ).rejects.toThrow(BadRequestException);

      // Wrong password -> 400
      await expect(
        service.importConfig(
          {
            bundle: exported as unknown as Record<string, unknown>,
            adminPassword: 'WrongPassword!',
          },
          { actorId: 'admin-1', actorRoles: ['admin'], isSuperAdmin: true },
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('applies changes atomically, protects secrets/IP/in-use records, mirrors payroll_settings, clears caches, marks drafts dirty & writes AuditLog', async () => {
      const {
        service,
        adminPasswordPlain,
        secrets,
        getState,
        payslipSync,
        notificationChannels,
        auditLogs,
      } = await makeHarness({
        withSmtpPassword: false,
        withGoogleDriveOAuth: true,
      });

      const exported = await service.exportConfig({ actorId: 'admin-1' });
      const nextBundle: SystemConfigBundleDto = JSON.parse(JSON.stringify(exported));

      // Mutate multiple sections
      nextBundle.sections.company!.companyName = 'Nexus Restored Co';
      nextBundle.sections.employmentPolicies!.fullTime.weekdayOtMultiplier = 1.75;
      nextBundle.sections.employmentPolicies!.partTime.standardHoursPerDay = 4.5;
      // Only include 1 schedule & 1 leaveType in bundle -> existing extra ones must NOT be hard-deleted!
      nextBundle.sections.workSchedules = [
        {
          name: 'Ca sáng',
          startTime: '08:30',
          endTime: '12:30',
          secondStartTime: null,
          secondEndTime: null,
          displayOrder: 0,
        },
      ];
      nextBundle.sections.leaveTypes = [
        {
          name: 'nghỉ phép năm', // case-insensitive match to existing "Nghỉ phép năm"
          defaultQuota: 14,
          requiresDoc: false,
          isPaid: true,
          isActive: true,
          sortOrder: 0,
          description: 'Cập nhật phép năm',
        },
      ];
      // Enable strict IP allowlist from a NEW admin IP not in allowlist
      nextBundle.sections.security!.ipSecurity.allowlistOnly = true;
      // Try enabling email while target has no smtpPasswordEnc & smtpUser is set -> must force false
      nextBundle.sections.notifications!.channelSettings.emailEnabled = true;

      const result = await service.importConfig(
        {
          bundle: nextBundle as unknown as Record<string, unknown>,
          adminPassword: adminPasswordPlain,
        },
        {
          actorId: 'admin-1',
          actorRoles: ['admin'],
          isSuperAdmin: false,
          actorIp: '198.51.100.88',
        },
      );

      expect(result.dryRun).toBe(false);
      expect(result.appliedSections).toHaveLength(9);
      expect(result.autoAddedAdminIp).toBe('198.51.100.88');
      expect(result.emailForcedDisabled).toBe(true);
      expect(result.markedPayslipsDirty).toBe(true);

      const state = getState();
      // Company updated while preserving logoKey, shareImageKey, and Google Drive OAuth secrets!
      expect(state.companyRow.companyName).toBe('Nexus Restored Co');
      expect(state.companyRow.logoKey).toBe('company/brand/existing-logo.png');
      expect(state.companyRow.googleDriveOAuthClientId).toBe('client-id-123');
      expect(
        Buffer.isBuffer(state.companyRow.googleDriveOAuthRefreshTokenEnc) &&
          state.companyRow.googleDriveOAuthRefreshTokenEnc.toString('utf8'),
      ).toBe(secrets.driveRefreshToken);

      // EmploymentTypePolicy mirrored cleanly to payroll_settings!
      expect(Number(state.payrollRow.weekdayOtMultiplier)).toBe(1.75);
      expect(Number(state.payrollRow.partTimeStandardHoursPerDay)).toBe(4.5);

      // Existing work schedule & leave type NOT in bundle were NEVER hard-deleted!
      expect(state.scheduleMap.has('Ca hiện hữu đang dùng')).toBe(true);
      expect(state.scheduleMap.get('Ca sáng')?.startTime).toBe('08:30');
      expect(state.leaveTypeRows).toHaveLength(2);
      expect(state.leaveTypeRows.some((lt) => lt.name === 'Nghỉ thai sản')).toBe(true);
      expect(state.leaveTypeRows.find((lt) => lt.id === 'lt-1')?.defaultQuota).toBe(14);

      // Admin IP auto-added inside transaction to prevent lockout!
      expect(state.ipAllowlistMap.has('198.51.100.88')).toBe(true);
      expect(state.ipSecurityRow.allowlistOnly).toBe(true);

      // Email safely forced disabled while preserving smtpPasswordEnc untouched!
      expect(state.notificationChannelRow.emailEnabled).toBe(false);
      expect(state.notificationChannelRow.smtpPasswordEnc).toBeNull();
      expect(notificationChannels.clearCache).toHaveBeenCalledTimes(1);

      // Draft payslips marked dirty + AuditLog recorded with UPDATE + operation:'IMPORT'
      expect(payslipSync.markAllDraftsDirty).toHaveBeenCalledWith('system-config:import');
      const importAudit = auditLogs.find(
        (l) => l.entity === 'SystemConfigBackup' && l.action === 'UPDATE',
      );
      expect(importAudit).toBeDefined();
      expect((importAudit!.after as Record<string, unknown>).operation).toBe('IMPORT');
    });

    it('preserves existing smtpPasswordEnc on target machine when restoring notifications', async () => {
      const { service, adminPasswordPlain, secrets, getState } = await makeHarness({
        withSmtpPassword: true,
      });
      const exported = await service.exportConfig({ actorId: 'admin-1' });
      const nextBundle: SystemConfigBundleDto = JSON.parse(JSON.stringify(exported));
      nextBundle.sections.notifications!.channelSettings.emailEnabled = true;

      const result = await service.importConfig(
        {
          bundle: nextBundle as unknown as Record<string, unknown>,
          sections: ['notifications'],
          adminPassword: adminPasswordPlain,
        },
        { actorId: 'admin-1', actorRoles: ['admin'], isSuperAdmin: true },
      );

      expect(result.emailForcedDisabled).toBe(false);
      expect(result.markedPayslipsDirty).toBe(false);
      expect(getState().notificationChannelRow.emailEnabled).toBe(true);
      expect(getState().notificationChannelRow.smtpPasswordEnc).toBe(secrets.smtpPasswordEnc);
    });
  });

  describe('RBAC enforcement (Admin + archive:update ALL only) & AuditLog filtering', () => {
    const reflector = new Reflector();
    const guard = new PermissionsGuard(reflector);

    const makeExecCtx = (handler: (...args: unknown[]) => unknown, user?: RequestUser) =>
      ({
        getHandler: () => handler,
        getClass: () => SettingsController,
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      }) as unknown as ExecutionContext;

    const superAdmin: RequestUser = {
      id: 'sa-1',
      email: 'sa@demo.local',
      roles: ['owner'],
      permissions: [],
      isSuperAdmin: true,
    };

    const regularAdmin: RequestUser = {
      id: 'admin-1',
      email: 'admin@demo.local',
      roles: ['admin'],
      permissions: ['archive:update'],
      permissionScopes: { 'archive:update': 'ALL' },
      isSuperAdmin: false,
    };

    const adminWithBranchScope: RequestUser = {
      id: 'admin-branch',
      email: 'admin-branch@demo.local',
      roles: ['admin'],
      permissions: ['archive:update'],
      permissionScopes: { 'archive:update': 'BRANCH' },
      isSuperAdmin: false,
    };

    const nonAdminWithArchiveAll: RequestUser = {
      id: 'hr-archive',
      email: 'hr-archive@demo.local',
      roles: ['hr'],
      permissions: ['archive:update'],
      permissionScopes: { 'archive:update': 'ALL' },
      isSuperAdmin: false,
    };

    const hrUser: RequestUser = {
      id: 'hr-1',
      email: 'hr@demo.local',
      roles: ['hr'],
      permissions: ['company:read', 'payroll:read'],
      permissionScopes: { 'company:read': 'ALL', 'payroll:read': 'ALL' },
      isSuperAdmin: false,
    };

    const managerUser: RequestUser = {
      id: 'mgr-1',
      email: 'mgr@demo.local',
      roles: ['manager'],
      permissions: ['storage:read', 'audit:read'],
      permissionScopes: { 'storage:read': 'ALL', 'audit:read': 'ALL' },
      isSuperAdmin: false,
    };

    const employeeUser: RequestUser = {
      id: 'emp-1',
      email: 'emp@demo.local',
      roles: ['employee'],
      permissions: ['attendance:read'],
      permissionScopes: { 'attendance:read': 'SELF' },
      isSuperAdmin: false,
    };

    it('allows only Admin + archive:update ALL and blocks HR, Manager, Employee, branch_scoped, and non-admin with 403', async () => {
      const mockBackup = {
        getBackupSummary: vi.fn().mockResolvedValue({ counts: {} }),
        exportConfig: vi.fn().mockResolvedValue({ schemaVersion: '1.0' }),
        previewImport: vi.fn().mockResolvedValue({ valid: true }),
        importConfig: vi.fn().mockResolvedValue({ valid: true, dryRun: false }),
      };
      const controller = new SettingsController(
        {} as unknown as SettingsService,
        undefined,
        undefined,
        mockBackup as unknown as ConfigBackupService,
      );
      const req = { headers: {}, ip: '198.51.100.1' } as unknown as Request;

      // Both superAdmin and regular admin with archive:update ALL succeed
      for (const allowed of [superAdmin, regularAdmin]) {
        expect(
          guard.canActivate(
            makeExecCtx(SettingsController.prototype.getBackupSummary as never, allowed),
          ),
        ).toBe(true);
        await controller.getBackupSummary(allowed);
        await controller.exportConfig(allowed, req);
        await controller.previewImportConfig({ bundle: {} }, allowed, req);
        await controller.importConfig({ bundle: {} }, allowed, req);
      }
      expect(mockBackup.getBackupSummary).toHaveBeenCalledTimes(2);
      expect(mockBackup.exportConfig).toHaveBeenCalledTimes(2);
      expect(mockBackup.previewImport).toHaveBeenCalledTimes(2);
      expect(mockBackup.importConfig).toHaveBeenCalledTimes(2);

      // All unauthorized personas blocked with ForbiddenException
      for (const denied of [
        hrUser,
        managerUser,
        employeeUser,
        adminWithBranchScope,
        nonAdminWithArchiveAll,
      ]) {
        expect(() => controller.getBackupSummary(denied)).toThrow(ForbiddenException);
        expect(() => controller.exportConfig(denied, req)).toThrow(ForbiddenException);
        expect(() => controller.previewImportConfig({ bundle: {} }, denied, req)).toThrow(
          ForbiddenException,
        );
        expect(() => controller.importConfig({ bundle: {} }, denied, req)).toThrow(
          ForbiddenException,
        );
      }

      // Guard also blocks users lacking archive:update
      for (const noPerm of [hrUser, managerUser, employeeUser]) {
        expect(() =>
          guard.canActivate(
            makeExecCtx(SettingsController.prototype.exportConfig as never, noPerm),
          ),
        ).toThrow(ForbiddenException);
      }
    });

    it('supports filtering SystemConfigBackup in GET /audit-logs without redacting safe backup metadata', async () => {
      const findMany = vi.fn().mockResolvedValue([
        {
          id: 'log-backup-1',
          entity: 'SystemConfigBackup',
          action: 'UPDATE',
          before: null,
          after: {
            operation: 'IMPORT',
            schemaVersion: '1.0',
            appliedSections: ['company', 'holidays'],
            totalChangesCount: 3,
            autoAddedAdminIp: null,
            emailForcedDisabled: false,
            warnings: [],
          },
        },
      ]);
      const dashboard = new DashboardService({
        auditLog: { findMany },
      } as unknown as PrismaService);

      const rows = await dashboard.auditLogs({ entity: 'SystemConfigBackup' });
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { entity: 'SystemConfigBackup' },
        }),
      );
      expect(rows[0].after).toEqual({
        operation: 'IMPORT',
        schemaVersion: '1.0',
        appliedSections: ['company', 'holidays'],
        totalChangesCount: 3,
        autoAddedAdminIp: null,
        emailForcedDisabled: false,
        warnings: [],
      });
    });
  });
});
