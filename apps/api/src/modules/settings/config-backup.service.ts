import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { Prisma } from '@nexus/database';
import { AuditContext, AuditService } from '../../core/audit/audit.service';
import { invalidateTrustedOriginsCache } from '../../core/config/cors-origin';
import { PrismaService } from '../../core/prisma/prisma.service';
import { NotificationChannelsService } from '../../core/notification/notification-channels.service';
import {
  DEFAULT_NOTIFICATION_TEMPLATES,
  findInvalidTemplateVariables,
} from '../../core/notification/notification-template.util';
import {
  isValidIanaTimeZone,
  resolveSafeTimezone,
} from '../../common/utils/company-time';
import {
  DEFAULT_STANDARD_WORK_WEEKDAYS,
  DEFAULT_WEEKEND_DAYS,
  defaultEmploymentTypePolicy,
  serializeEmploymentTypePolicyRecord,
} from '../payroll/payslips/attendance-policy.util';
import { PayslipSyncService } from '../payroll/payslips/payslip-sync.service';
import {
  InvalidIpOrCidrError,
  isIpInAllowlist,
  parseIpOrCidr,
  tryNormalizeIpAddress,
} from '../security/ip-cidr';
import {
  DEFAULT_PASSWORD_POLICY,
  DEFAULT_SESSION_POLICY,
  isValidIdleTimeoutMinutes,
} from '../security/password-policy.validator';
import {
  COMPANY_PHONE_REGEX,
  COMPANY_TAX_CODE_REGEX,
} from './dto/company-setting.dto';
import {
  ALL_CONFIG_BACKUP_SECTIONS,
  CONFIG_BACKUP_SECTION_LABELS,
  type CompanyConfigBackupDto,
  type ConfigBackupMaintenanceJobDto,
  type ConfigBackupSectionKey,
  type ConfigBackupSummaryResponse,
  type EmploymentPoliciesBackupDto,
  type EmploymentPolicyBackupBranchDto,
  type HolidayBackupItemDto,
  type ImportConfigChangeSampleDto,
  ImportConfigDto,
  ImportConfigPreviewDto,
  type ImportConfigPreviewResponse,
  type ImportConfigResultResponse,
  type ImportConfigSectionDiffDto,
  type IntegrationConfigBackupDto,
  type IntegrationKpiFieldBackupItemDto,
  type IpAllowlistBackupEntryDto,
  type LeaveTypeBackupItemDto,
  type NotificationChannelBackupDto,
  type NotificationsConfigBackupDto,
  type NotificationTemplateBackupItemDto,
  type RewardPenaltyReasonBackupItemDto,
  type RewardPenaltyReasonBackupType,
  type SecurityConfigBackupDto,
  type SecurityPolicyBackupDto,
  type SystemConfigBundleDto,
  type SystemConfigBundleSections,
  type WorkScheduleBackupItemDto,
} from './dto/config-backup.dto';

const SCHEMA_VERSION = '1.0' as const;
const APP_IDENTIFIER = 'nexus-ecm' as const;
const MAX_SAMPLE_CHANGES = 15;
const VALID_SECTION_SET = new Set<string>(ALL_CONFIG_BACKUP_SECTIONS);
const VALID_LOCALES = new Set(['vi-VN', 'en-US']);
const VALID_CURRENCIES = new Set(['VND', 'USD']);
const VALID_LIVENESS_MODES = new Set([
  'NONE',
  'BLINK',
  'TURN_HEAD',
  'RANDOM',
  'SMILE',
  'NOD',
  'THUMB_UP',
  'PEACE',
]);
const VALID_CUTOFF_TARGETS = new Set(['SAME_MONTH', 'NEXT_MONTH']);
const VALID_STORAGE_PROVIDERS = new Set(['MINIO', 'GOOGLE_DRIVE']);
const VALID_WORK_UNIT_MODES = new Set(['DAILY', 'HOURLY']);
const VALID_GRACE_MODES = new Set(['PER_SHIFT', 'MONTHLY_POOL']);
const VALID_GRACE_EXCESS_RULES = new Set(['EXCESS_ONLY', 'FULL_MINUTES']);
const VALID_ROUNDING_STEPS = new Set([0, 5, 10, 15, 30, 60]);
const VALID_ROUNDING_MODES = new Set(['NEAREST', 'UP', 'DOWN']);
const VALID_SI_BASE_MODES = new Set([
  'COMPENSATION_SI_SALARY',
  'BASE_SALARY',
  'FIXED_AMOUNT',
]);
const VALID_PENALTY_MODES = new Set(['PER_MINUTE', 'FIXED_PER_OCCURRENCE']);
const VALID_RP_TYPES = new Set<RewardPenaltyReasonBackupType>([
  'POINT_BONUS',
  'OTHER_BONUS',
  'WORK_PENALTY',
  'DAMAGE_SHIP_COMPENSATION',
  'OTHER_DEDUCTION',
]);
const VALID_KPI_FIELD_TYPES = new Set(['NUMBER', 'TEXT', 'BOOLEAN']);
const ISO_DATE_REGEX = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const KPI_KEY_REGEX = /^[a-z][a-zA-Z0-9_]{1,63}$/;

const PAYROLL_IMPACTING_SECTIONS = new Set<ConfigBackupSectionKey>([
  'company',
  'employmentPolicies',
  'holidays',
  'leaveTypes',
]);

const WARNING_SMTP_PASSWORD_MISSING =
  'Mật khẩu SMTP không nằm trong tệp sao lưu; kênh Email sẽ giữ trạng thái Tắt cho tới khi bạn nhập lại mật khẩu SMTP';
const WARNING_AUTO_ADD_ADMIN_IP =
  'Để tránh tự khóa truy cập, hệ thống sẽ tự động thêm IP hiện tại của bạn vào Danh sách trắng IP khi khôi phục';
const WARNING_GOOGLE_DRIVE_UNCONFIGURED =
  'Thông tin xác thực Google Drive OAuth không nằm trong tệp sao lưu; hệ thống giữ nguyên nhà cung cấp lưu trữ hiện tại cho tới khi bạn kết nối Google Drive';

interface CurrentSystemSnapshot {
  sections: SystemConfigBundleSections;
  hasSmtpPassword: boolean;
  hasGoogleDriveOAuth: boolean;
  notificationTemplateMeta: Map<
    string,
    {
      eventKey: string;
      availableVariables: string[];
      existsInDb: boolean;
    }
  >;
}

interface NormalizedBundleInput {
  schemaVersion: '1.0';
  app: 'nexus-ecm';
  exportedAt: string | null;
  selectedSections: ConfigBackupSectionKey[];
  presentSections: Set<ConfigBackupSectionKey>;
  sections: Partial<SystemConfigBundleSections>;
}

interface ComputedImportPlan {
  preview: ImportConfigPreviewResponse;
  normalized: NormalizedBundleInput;
  current: CurrentSystemSnapshot;
  autoAddAdminIp: string | null;
  emailForcedDisabled: boolean;
  keepTargetStorageProvider: boolean;
  keepStrictAllowlistDisabled: boolean;
}

export interface BackupActorContext extends AuditContext {
  actorId: string;
  actorRoles: string[];
  isSuperAdmin?: boolean;
  actorIp?: string | null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) {
    return (a ?? null) === (b ?? null);
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!valuesEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const keysA = Object.keys(a as Record<string, unknown>);
    const keysB = Object.keys(b as Record<string, unknown>);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) =>
      valuesEqual(
        (a as Record<string, unknown>)[k],
        (b as Record<string, unknown>)[k],
      ),
    );
  }
  return false;
}

function assertBoolean(value: unknown, fieldPath: string): boolean {
  if (typeof value !== 'boolean') {
    throw new BadRequestException(`Trường ${fieldPath} phải có giá trị đúng hoặc sai`);
  }
  return value;
}

function assertIntInRange(
  value: unknown,
  fieldPath: string,
  min: number,
  max: number,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new BadRequestException(
      `Trường ${fieldPath} phải là số nguyên từ ${min} đến ${max}`,
    );
  }
  return value;
}

function assertNumberInRange(
  value: unknown,
  fieldPath: string,
  min: number,
  max: number,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    throw new BadRequestException(
      `Trường ${fieldPath} phải là số hợp lệ từ ${min} đến ${max}`,
    );
  }
  return Number(value);
}

function assertNullableNumberInRange(
  value: unknown,
  fieldPath: string,
  min: number,
  max: number,
): number | null {
  if (value === null || value === undefined) return null;
  return assertNumberInRange(value, fieldPath, min, max);
}

function assertRequiredString(
  value: unknown,
  fieldPath: string,
  maxLength: number,
): string {
  if (typeof value !== 'string') {
    throw new BadRequestException(`Trường ${fieldPath} phải là chuỗi ký tự`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new BadRequestException(`Trường ${fieldPath} không được để trống`);
  }
  if (trimmed.length > maxLength) {
    throw new BadRequestException(
      `Trường ${fieldPath} không được vượt quá ${maxLength} ký tự`,
    );
  }
  return trimmed;
}

function assertNullableString(
  value: unknown,
  fieldPath: string,
  maxLength: number,
  options?: {
    lowercase?: boolean;
    pattern?: RegExp;
    patternMessage?: string;
    emailCheck?: boolean;
  },
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw new BadRequestException(`Trường ${fieldPath} phải là chuỗi ký tự hoặc rỗng`);
  }
  const normalized = options?.lowercase ? value.trim().toLowerCase() : value.trim();
  if (!normalized) return null;
  if (normalized.length > maxLength) {
    throw new BadRequestException(
      `Trường ${fieldPath} không được vượt quá ${maxLength} ký tự`,
    );
  }
  if (options?.pattern && !options.pattern.test(normalized)) {
    throw new BadRequestException(
      options.patternMessage ?? `Trường ${fieldPath} không đúng định dạng`,
    );
  }
  if (options?.emailCheck && !EMAIL_REGEX.test(normalized)) {
    throw new BadRequestException(`Trường ${fieldPath} không đúng định dạng email`);
  }
  return normalized;
}

function parseStrictIsoDate(value: unknown, fieldPath: string): {
  iso: string;
  year: number;
  date: Date;
} {
  if (typeof value !== 'string') {
    throw new BadRequestException(`Trường ${fieldPath} phải có định dạng YYYY-MM-DD`);
  }
  const trimmed = value.trim();
  if (!ISO_DATE_REGEX.test(trimmed)) {
    throw new BadRequestException(`Trường ${fieldPath} phải có định dạng YYYY-MM-DD`);
  }
  const [year, month, day] = trimmed.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) {
    throw new BadRequestException(`Ngày ${trimmed} tại ${fieldPath} không tồn tại trên lịch`);
  }
  return { iso: trimmed, year, date };
}

function validateWeekdayArray(
  value: unknown,
  fieldPath: string,
  allowEmpty: boolean,
): number[] {
  if (!Array.isArray(value)) {
    throw new BadRequestException(`Trường ${fieldPath} phải là mảng các ngày trong tuần (0..6)`);
  }
  if (!allowEmpty && value.length === 0) {
    throw new BadRequestException(`Trường ${fieldPath} phải có ít nhất 1 ngày`);
  }
  if (value.length > 7) {
    throw new BadRequestException(`Trường ${fieldPath} có tối đa 7 ngày`);
  }
  const seen = new Set<number>();
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 0 || item > 6) {
      throw new BadRequestException(`Giá trị trong ${fieldPath} phải là số nguyên từ 0 đến 6`);
    }
    if (seen.has(item)) {
      throw new BadRequestException(`Trường ${fieldPath} không được chứa ngày trùng lặp`);
    }
    seen.add(item);
  }
  return [...seen].sort((a, b) => a - b);
}

function validateOriginArray(
  value: unknown,
  fieldPath: string,
  maxItems: number,
  requireUrl: boolean,
): string[] {
  if (!Array.isArray(value)) {
    throw new BadRequestException(`Trường ${fieldPath} phải là mảng chuỗi`);
  }
  if (value.length > maxItems) {
    throw new BadRequestException(`Trường ${fieldPath} có tối đa ${maxItems} phần tử`);
  }
  const out: string[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const raw = value[i];
    if (typeof raw !== 'string') {
      throw new BadRequestException(`Phần tử ${fieldPath}[${i}] phải là chuỗi ký tự`);
    }
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 200) {
      throw new BadRequestException(
        `Phần tử ${fieldPath}[${i}] phải có độ dài từ 1 đến 200 ký tự`,
      );
    }
    if (requireUrl) {
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new BadRequestException(
          `Địa chỉ ${fieldPath}[${i}] không đúng định dạng URL`,
        );
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new BadRequestException(
          `Địa chỉ ${fieldPath}[${i}] phải bắt đầu bằng https:// hoặc http://`,
        );
      }
    }
    if (!out.includes(trimmed)) {
      out.push(trimmed);
    }
  }
  return out;
}

@Injectable()
export class ConfigBackupService {
  private readonly logger = new Logger(ConfigBackupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly payslipSync?: PayslipSyncService,
    @Optional() private readonly notificationChannels?: NotificationChannelsService,
  ) {}

  private hasAdminAccess(ctx: { actorRoles: string[]; isSuperAdmin?: boolean }): boolean {
    return Boolean(
      ctx.isSuperAdmin ||
        ctx.actorRoles.some((role) => role.toLowerCase() === 'admin'),
    );
  }

  // ===========================================================================
  // 1. GET /api/v1/settings/backup-summary
  // ===========================================================================

  async getBackupSummary(): Promise<ConfigBackupSummaryResponse> {
    const [
      lastExport,
      lastImport,
      holidays,
      workSchedules,
      leaveTypes,
      rewardPenaltyReasons,
      notificationTemplates,
      ipAllowlistEntries,
      integrationKpiFields,
      branches,
      departments,
      positions,
      jobs,
    ] = await Promise.all([
      this.prisma.auditLog.findFirst({
        where: { entity: 'SystemConfigBackup', action: 'EXPORT' },
        orderBy: { createdAt: 'desc' },
        select: {
          createdAt: true,
          actor: { select: { fullName: true, email: true } },
        },
      }),
      this.prisma.auditLog.findFirst({
        where: { entity: 'SystemConfigBackup', action: 'UPDATE' },
        orderBy: { createdAt: 'desc' },
        select: {
          createdAt: true,
          actor: { select: { fullName: true, email: true } },
        },
      }),
      this.prisma.companyHoliday.count(),
      this.prisma.workSchedule.count(),
      this.prisma.leaveType.count(),
      this.prisma.rewardPenaltyReason.count(),
      this.prisma.notificationTemplate.count(),
      this.prisma.ipAllowlistEntry.count(),
      this.prisma.integrationKpiField.count(),
      this.prisma.branch.count(),
      this.prisma.department.count(),
      this.prisma.position.count(),
      this.prisma.storageDeletionJob.findMany({
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          reason: true,
          attempts: true,
          createdAt: true,
          completedAt: true,
          lastError: true,
          requestedBy: { select: { fullName: true } },
        },
      }),
    ]);

    const recentMaintenanceJobs: ConfigBackupMaintenanceJobDto[] = jobs.map((job) => ({
      id: job.id,
      reason: job.reason,
      attempts: job.attempts,
      status: job.completedAt ? 'COMPLETED' : job.lastError ? 'FAILED' : 'PENDING',
      createdAt: job.createdAt.toISOString(),
      completedAt: job.completedAt ? job.completedAt.toISOString() : null,
      requestedByName: job.requestedBy?.fullName ?? null,
    }));

    return {
      lastExportAt: lastExport ? lastExport.createdAt.toISOString() : null,
      lastExportBy:
        lastExport?.actor?.fullName ?? lastExport?.actor?.email ?? null,
      lastImportAt: lastImport ? lastImport.createdAt.toISOString() : null,
      lastImportBy:
        lastImport?.actor?.fullName ?? lastImport?.actor?.email ?? null,
      counts: {
        holidays,
        workSchedules,
        leaveTypes,
        rewardPenaltyReasons,
        notificationTemplates,
        ipAllowlistEntries,
        integrationKpiFields,
        branches,
        departments,
        positions,
      },
      recentMaintenanceJobs,
    };
  }

  // ===========================================================================
  // 2. GET /api/v1/settings/export-config
  // ===========================================================================

  async exportConfig(ctx: AuditContext): Promise<SystemConfigBundleDto> {
    const snapshot = await this.loadCurrentSnapshot();
    const bundle: SystemConfigBundleDto = {
      schemaVersion: SCHEMA_VERSION,
      app: APP_IDENTIFIER,
      exportedAt: new Date().toISOString(),
      sections: snapshot.sections,
    };

    await this.audit.record({
      action: 'EXPORT',
      entity: 'SystemConfigBackup',
      entityId: 'default',
      after: {
        operation: 'EXPORT',
        schemaVersion: SCHEMA_VERSION,
        sectionsExported: [...ALL_CONFIG_BACKUP_SECTIONS],
      },
      ctx,
    });

    return bundle;
  }

  // ===========================================================================
  // 3. POST /api/v1/settings/import-config/preview
  // ===========================================================================

  async previewImport(
    dto: ImportConfigPreviewDto,
    actorIp?: string | null,
  ): Promise<ImportConfigPreviewResponse> {
    const plan = await this.computeImportPlan(dto, actorIp);
    return plan.preview;
  }

  // ===========================================================================
  // 4. POST /api/v1/settings/import-config
  // ===========================================================================

  async importConfig(
    dto: ImportConfigDto,
    ctx: BackupActorContext,
  ): Promise<ImportConfigResultResponse> {
    if (!this.hasAdminAccess(ctx)) {
      throw new ForbiddenException(
        'Chỉ Quản trị viên mới được phép nhập khôi phục cấu hình hệ thống',
      );
    }

    const plan = await this.computeImportPlan(dto, ctx.actorIp ?? ctx.ip);

    if (dto.dryRun === true) {
      return {
        ...plan.preview,
        dryRun: true,
        appliedSections: [],
        autoAddedAdminIp: null,
        emailForcedDisabled: plan.emailForcedDisabled,
        markedPayslipsDirty: false,
        appliedAt: null,
      };
    }

    const rawPassword = typeof dto.adminPassword === 'string' ? dto.adminPassword : '';
    if (!rawPassword.trim()) {
      throw new BadRequestException(
        'Vui lòng nhập mật khẩu quản trị để xác nhận khôi phục cấu hình',
      );
    }
    const actor = await this.prisma.user.findFirst({
      where: { id: ctx.actorId, deletedAt: null, isActive: true },
      select: { passwordHash: true },
    });
    if (!actor || !(await argon2.verify(actor.passwordHash, rawPassword))) {
      throw new BadRequestException('Mật khẩu quản trị không chính xác');
    }

    const appliedSections: ConfigBackupSectionKey[] = [];
    const { normalized } = plan;

    await this.prisma.$transaction(async (tx) => {
      // 1. company
      if (
        normalized.selectedSections.includes('company') &&
        normalized.sections.company
      ) {
        const c = normalized.sections.company;
        const companyData: Prisma.CompanySettingUpdateInput = {
          companyName: c.companyName,
          taxCode: c.taxCode,
          address: c.address,
          phone: c.phone,
          email: c.email,
          locale: c.locale,
          timezone: c.timezone,
          currency: c.currency,
          weekStartsOn: c.weekStartsOn,
          standardWorkWeekdays: c.standardWorkWeekdays,
          weekendDays: c.weekendDays,
          requireGps: c.requireGps,
          livenessMode: c.livenessMode as Prisma.EnumLivenessModeFieldUpdateOperationsInput['set'],
          faceRecognitionEnabled: c.faceRecognitionEnabled,
          ...(c.faceMatchThreshold !== undefined
            ? { faceMatchThreshold: c.faceMatchThreshold }
            : {}),
          faceDuplicateThreshold: c.faceDuplicateThreshold,
          attendanceMovementSensitivity: c.attendanceMovementSensitivity,
          attendancePhotoEnhancementEnabled: c.attendancePhotoEnhancementEnabled,
          auditRetentionDays: c.auditRetentionDays,
          rosterAutoGenerateEnabled: c.rosterAutoGenerateEnabled,
          rosterGenerationDay: c.rosterGenerationDay,
          defaultProbationDays: c.defaultProbationDays,
          timesheetCutoffDay: c.timesheetCutoffDay,
          timesheetCutoffTarget: c.timesheetCutoffTarget,
          timesheetRemindEnabled: c.timesheetRemindEnabled,
          timesheetRemindDaysBefore: c.timesheetRemindDaysBefore,
          timesheetOverdueRemindEnabled: c.timesheetOverdueRemindEnabled,
          attendanceIncidentThreshold: c.attendanceIncidentThreshold ?? 3,
          retroactiveApprovalMaxDays: c.retroactiveApprovalMaxDays ?? 0,
          payrollCutoffDay: c.payrollCutoffDay,
          payrollCutoffTarget: c.payrollCutoffTarget,
          payrollRemindEnabled: c.payrollRemindEnabled,
          payrollRemindDaysBefore: c.payrollRemindDaysBefore,
          payrollOverdueRemindEnabled: c.payrollOverdueRemindEnabled,
          payrollEmployeeConfirmDays: c.payrollEmployeeConfirmDays,
          showCompanyTaxOnPayslip: c.showCompanyTaxOnPayslip,
          payslipFooterNote: c.payslipFooterNote,
          trustedWebOrigins: c.trustedWebOrigins,
          ...(plan.keepTargetStorageProvider
            ? {}
            : { storageProvider: c.storageProvider }),
        };
        await tx.companySetting.upsert({
          where: { id: 'default' },
          create: {
            id: 'default',
            companyName: c.companyName,
            taxCode: c.taxCode,
            address: c.address,
            phone: c.phone,
            email: c.email,
            locale: c.locale,
            timezone: c.timezone,
            currency: c.currency,
            weekStartsOn: c.weekStartsOn,
            standardWorkWeekdays: c.standardWorkWeekdays,
            weekendDays: c.weekendDays,
            requireGps: c.requireGps,
            livenessMode: c.livenessMode as never,
            faceRecognitionEnabled: c.faceRecognitionEnabled,
            ...(c.faceMatchThreshold !== undefined
              ? { faceMatchThreshold: c.faceMatchThreshold }
              : {}),
            faceDuplicateThreshold: c.faceDuplicateThreshold,
            attendanceMovementSensitivity: c.attendanceMovementSensitivity,
            attendancePhotoEnhancementEnabled: c.attendancePhotoEnhancementEnabled,
            auditRetentionDays: c.auditRetentionDays,
            rosterAutoGenerateEnabled: c.rosterAutoGenerateEnabled,
            rosterGenerationDay: c.rosterGenerationDay,
            defaultProbationDays: c.defaultProbationDays,
            timesheetCutoffDay: c.timesheetCutoffDay,
            timesheetCutoffTarget: c.timesheetCutoffTarget,
            timesheetRemindEnabled: c.timesheetRemindEnabled,
            timesheetRemindDaysBefore: c.timesheetRemindDaysBefore,
            timesheetOverdueRemindEnabled: c.timesheetOverdueRemindEnabled,
            attendanceIncidentThreshold: c.attendanceIncidentThreshold ?? 3,
            retroactiveApprovalMaxDays: c.retroactiveApprovalMaxDays ?? 0,
            payrollCutoffDay: c.payrollCutoffDay,
            payrollCutoffTarget: c.payrollCutoffTarget,
            payrollRemindEnabled: c.payrollRemindEnabled,
            payrollRemindDaysBefore: c.payrollRemindDaysBefore,
            payrollOverdueRemindEnabled: c.payrollOverdueRemindEnabled,
            payrollEmployeeConfirmDays: c.payrollEmployeeConfirmDays,
            showCompanyTaxOnPayslip: c.showCompanyTaxOnPayslip,
            payslipFooterNote: c.payslipFooterNote,
            trustedWebOrigins: c.trustedWebOrigins,
            storageProvider: plan.keepTargetStorageProvider
              ? null
              : c.storageProvider,
          },
          update: companyData,
        });
        appliedSections.push('company');
      }

      // 2. employmentPolicies (upsert FT & PT + mirror payroll_settings + mirror legacy company_settings)
      if (
        normalized.selectedSections.includes('employmentPolicies') &&
        normalized.sections.employmentPolicies
      ) {
        const ep = normalized.sections.employmentPolicies;
        const ftData = this.toEmploymentPolicyDbPayload(ep.fullTime, ctx.actorId);
        const ptData = this.toEmploymentPolicyDbPayload(ep.partTime, ctx.actorId);

        await tx.employmentTypePolicy.upsert({
          where: { employmentType: 'FULL_TIME' },
          create: { employmentType: 'FULL_TIME', ...ftData },
          update: ftData,
        });
        await tx.employmentTypePolicy.upsert({
          where: { employmentType: 'PART_TIME' },
          create: { employmentType: 'PART_TIME', ...ptData },
          update: ptData,
        });

        // Mirror synchronized fields to payroll_settings (id = 'default')
        const payrollMirror = {
          weekdayOtMultiplier: new Prisma.Decimal(ep.fullTime.weekdayOtMultiplier),
          weekendOtMultiplier: new Prisma.Decimal(ep.fullTime.weekendOtMultiplier),
          holidayOtMultiplier: new Prisma.Decimal(ep.fullTime.holidayOtMultiplier),
          defaultHoursPerWorkUnit: new Prisma.Decimal(ep.fullTime.standardHoursPerDay),
          roundingUnit: ep.fullTime.roundingUnit,
          roundingMode: ep.fullTime.roundingMode,
          socialInsuranceRate: new Prisma.Decimal(
            ep.fullTime.socialInsuranceEmployeeRate,
          ),
          probationRate: new Prisma.Decimal(ep.fullTime.probationRate),
          probationAppliesToAllowances: ep.fullTime.probationAppliesToAllowances,
          fullTimeAllowedOffDays: ep.fullTime.allowedOffDaysPerMonth,
          fullTimeAttendanceBonus: new Prisma.Decimal(
            ep.fullTime.attendanceBonusAmount,
          ),
          fullTimeMinShiftRatioForAttendanceDay: new Prisma.Decimal(
            ep.fullTime.minShiftRatioForAttendanceDay,
          ),
          partTimeStandardHoursPerDay: new Prisma.Decimal(
            ep.partTime.standardHoursPerDay,
          ),
          partTimeAttendanceBonus: new Prisma.Decimal(
            ep.partTime.attendanceBonusAmount,
          ),
          noWeekendOffCondition: ep.fullTime.noWeekendOffCondition,
          approvedLeaveOnScheduledWeekendLosesBonus:
            ep.fullTime.approvedLeaveOnScheduledWeekendLosesBonus,
          updatedBy: ctx.actorId ?? null,
        };
        await tx.payrollSettings.upsert({
          where: { id: 'default' },
          create: { id: 'default', ...payrollMirror },
          update: payrollMirror,
        });

        // Mirror legacy payroll/attendance fields on company_settings
        await tx.companySetting.upsert({
          where: { id: 'default' },
          create: {
            id: 'default',
            workUnitMode: ep.fullTime.workUnitMode,
            overtimeTriggerMinutes: ep.fullTime.overtimeTriggerMinutes,
            latePenaltyPerMinute: new Prisma.Decimal(ep.fullTime.latePenaltyAmount),
            missingPunchPenalty: new Prisma.Decimal(ep.fullTime.missingPunchPenalty),
          },
          update: {
            workUnitMode: ep.fullTime.workUnitMode,
            overtimeTriggerMinutes: ep.fullTime.overtimeTriggerMinutes,
            latePenaltyPerMinute: new Prisma.Decimal(ep.fullTime.latePenaltyAmount),
            missingPunchPenalty: new Prisma.Decimal(ep.fullTime.missingPunchPenalty),
          },
        });

        appliedSections.push('employmentPolicies');
      }

      // 3. holidays (upsert by natural key date; NEVER hard-delete)
      if (
        normalized.selectedSections.includes('holidays') &&
        normalized.sections.holidays
      ) {
        for (const item of normalized.sections.holidays) {
          const parsedDate = parseStrictIsoDate(item.date, 'holidays.date');
          await tx.companyHoliday.upsert({
            where: { date: parsedDate.date },
            create: {
              date: parsedDate.date,
              year: parsedDate.year,
              name: item.name,
              isRecurringAnnual: item.isRecurringAnnual,
              isPaidForFullTime: item.isPaidForFullTime,
              isPaidForPartTime: item.isPaidForPartTime,
              bonusPercent: new Prisma.Decimal(item.bonusPercent),
              isActive: item.isActive,
              note: item.note,
              createdById: ctx.actorId ?? null,
              updatedById: ctx.actorId ?? null,
            },
            update: {
              year: parsedDate.year,
              name: item.name,
              isRecurringAnnual: item.isRecurringAnnual,
              isPaidForFullTime: item.isPaidForFullTime,
              isPaidForPartTime: item.isPaidForPartTime,
              bonusPercent: new Prisma.Decimal(item.bonusPercent),
              isActive: item.isActive,
              note: item.note,
              updatedById: ctx.actorId ?? null,
            },
          });
        }
        appliedSections.push('holidays');
      }

      // 4. workSchedules (upsert by name; NEVER hard-delete)
      if (
        normalized.selectedSections.includes('workSchedules') &&
        normalized.sections.workSchedules
      ) {
        for (const item of normalized.sections.workSchedules) {
          await tx.workSchedule.upsert({
            where: { name: item.name },
            create: {
              name: item.name,
              startTime: item.startTime,
              endTime: item.endTime,
              secondStartTime: item.secondStartTime,
              secondEndTime: item.secondEndTime,
              displayOrder: item.displayOrder,
            },
            update: {
              startTime: item.startTime,
              endTime: item.endTime,
              secondStartTime: item.secondStartTime,
              secondEndTime: item.secondEndTime,
              displayOrder: item.displayOrder,
            },
          });
        }
        appliedSections.push('workSchedules');
      }

      // 5. leaveTypes (case-insensitive upsert by name; NEVER hard-delete)
      if (
        normalized.selectedSections.includes('leaveTypes') &&
        normalized.sections.leaveTypes
      ) {
        const existingLeaveTypes = await tx.leaveType.findMany();
        const byLowerName = new Map(
          existingLeaveTypes.map((row) => [row.name.trim().toLowerCase(), row]),
        );

        for (const item of normalized.sections.leaveTypes) {
          const key = item.name.trim().toLowerCase();
          const existing = byLowerName.get(key);
          if (existing) {
            await tx.leaveType.update({
              where: { id: existing.id },
              data: {
                name: item.name,
                defaultQuota: item.defaultQuota,
                requiresDoc: item.requiresDoc,
                isPaid: item.isPaid,
                isActive: item.isActive,
                sortOrder: item.sortOrder,
                description: item.description,
              },
            });
          } else {
            const created = await tx.leaveType.create({
              data: {
                name: item.name,
                defaultQuota: item.defaultQuota,
                requiresDoc: item.requiresDoc,
                isPaid: item.isPaid,
                isActive: item.isActive,
                sortOrder: item.sortOrder,
                description: item.description,
              },
            });
            byLowerName.set(key, created);
          }
        }
        appliedSections.push('leaveTypes');
      }

      // 6. rewardPenaltyReasons (upsert by (type, label case-insensitive); NEVER hard-delete)
      if (
        normalized.selectedSections.includes('rewardPenaltyReasons') &&
        normalized.sections.rewardPenaltyReasons
      ) {
        const existingReasons = await tx.rewardPenaltyReason.findMany();
        const byCompositeKey = new Map(
          existingReasons.map((row) => [
            `${row.type}::${row.label.trim().toLowerCase()}`,
            row,
          ]),
        );

        for (const item of normalized.sections.rewardPenaltyReasons) {
          const key = `${item.type}::${item.label.trim().toLowerCase()}`;
          const existing = byCompositeKey.get(key);
          if (existing) {
            await tx.rewardPenaltyReason.update({
              where: { id: existing.id },
              data: {
                label: item.label,
                isActive: item.isActive,
                sortOrder: item.sortOrder,
                updatedById: ctx.actorId ?? null,
              },
            });
          } else {
            const created = await tx.rewardPenaltyReason.create({
              data: {
                type: item.type,
                label: item.label,
                isActive: item.isActive,
                sortOrder: item.sortOrder,
                createdById: ctx.actorId ?? null,
                updatedById: ctx.actorId ?? null,
              },
            });
            byCompositeKey.set(key, created);
          }
        }
        appliedSections.push('rewardPenaltyReasons');
      }

      // 7. security (session/password policy + ipAllowlistEntries + auto-protect admin IP + ipSecuritySettings)
      if (
        normalized.selectedSections.includes('security') &&
        normalized.sections.security
      ) {
        const sec = normalized.sections.security;
        const sp = sec.sessionAndPasswordPolicy;
        await tx.securityPolicySettings.upsert({
          where: { id: 'default' },
          create: {
            id: 'default',
            accessTokenTtlMinutes: sp.accessTokenTtlMinutes,
            refreshTokenTtlDays: sp.refreshTokenTtlDays,
            idleTimeoutMinutes: sp.idleTimeoutMinutes,
            maxConcurrentSessions: sp.maxConcurrentSessions,
            passwordMinLength: sp.minLength,
            passwordRequireUppercase: sp.requireUppercase,
            passwordRequireLowercase: sp.requireLowercase,
            passwordRequireNumbers: sp.requireNumbers,
            passwordRequireSpecial: sp.requireSpecialChars,
            passwordMaxAgeDays: sp.passwordMaxAgeDays,
            forceChangeOnFirstLogin: sp.forceChangeOnFirstLogin,
            forceChangeOnAdminReset: sp.forceChangeOnAdminReset,
            updatedById: ctx.actorId ?? null,
          },
          update: {
            accessTokenTtlMinutes: sp.accessTokenTtlMinutes,
            refreshTokenTtlDays: sp.refreshTokenTtlDays,
            idleTimeoutMinutes: sp.idleTimeoutMinutes,
            maxConcurrentSessions: sp.maxConcurrentSessions,
            passwordMinLength: sp.minLength,
            passwordRequireUppercase: sp.requireUppercase,
            passwordRequireLowercase: sp.requireLowercase,
            passwordRequireNumbers: sp.requireNumbers,
            passwordRequireSpecial: sp.requireSpecialChars,
            passwordMaxAgeDays: sp.passwordMaxAgeDays,
            forceChangeOnFirstLogin: sp.forceChangeOnFirstLogin,
            forceChangeOnAdminReset: sp.forceChangeOnAdminReset,
            updatedById: ctx.actorId ?? null,
          },
        });

        for (const entry of sec.ipAllowlistEntries) {
          await tx.ipAllowlistEntry.upsert({
            where: { cidrOrIp: entry.cidrOrIp },
            create: {
              cidrOrIp: entry.cidrOrIp,
              note: entry.note,
              createdById: ctx.actorId ?? null,
            },
            update: {
              note: entry.note,
            },
          });
        }

        if (plan.autoAddAdminIp) {
          await tx.ipAllowlistEntry.upsert({
            where: { cidrOrIp: plan.autoAddAdminIp },
            create: {
              cidrOrIp: plan.autoAddAdminIp,
              note: 'Tự động thêm khi khôi phục cấu hình để tránh tự khóa IP',
              createdById: ctx.actorId ?? null,
            },
            update: {},
          });
        }

        const effectiveAllowlistOnly = plan.keepStrictAllowlistDisabled
          ? false
          : sec.ipSecurity.allowlistOnly;
        await tx.ipSecuritySettings.upsert({
          where: { id: 'default' },
          create: {
            id: 'default',
            autoUnblockMinutes: sec.ipSecurity.autoUnblockMinutes,
            allowlistOnly: effectiveAllowlistOnly,
            maxFailedAttempts: sec.ipSecurity.maxFailedAttempts ?? 5,
            failureWindowMinutes: sec.ipSecurity.failureWindowMinutes ?? 60,
          },
          update: {
            autoUnblockMinutes: sec.ipSecurity.autoUnblockMinutes,
            allowlistOnly: effectiveAllowlistOnly,
            maxFailedAttempts: sec.ipSecurity.maxFailedAttempts ?? 5,
            failureWindowMinutes: sec.ipSecurity.failureWindowMinutes ?? 60,
          },
        });

        appliedSections.push('security');
      }

      // 8. notifications (NEVER overwrite smtpPasswordEnc; preserve safety for emailEnabled)
      if (
        normalized.selectedSections.includes('notifications') &&
        normalized.sections.notifications
      ) {
        const notif = normalized.sections.notifications;
        const ch = notif.channelSettings;
        const effectiveEmailEnabled = plan.emailForcedDisabled
          ? false
          : ch.emailEnabled;

        await tx.notificationChannelSettings.upsert({
          where: { id: 'default' },
          create: {
            id: 'default',
            inAppEnabled: ch.inAppEnabled,
            emailEnabled: effectiveEmailEnabled,
            smtpHost: ch.smtpHost,
            smtpPort: ch.smtpPort,
            smtpSecure: ch.smtpSecure,
            smtpUser: ch.smtpUser,
            fromName: ch.fromName,
            fromEmail: ch.fromEmail,
            replyToEmail: ch.replyToEmail,
            updatedById: ctx.actorId ?? null,
          },
          update: {
            inAppEnabled: ch.inAppEnabled,
            emailEnabled: effectiveEmailEnabled,
            smtpHost: ch.smtpHost,
            smtpPort: ch.smtpPort,
            smtpSecure: ch.smtpSecure,
            smtpUser: ch.smtpUser,
            fromName: ch.fromName,
            fromEmail: ch.fromEmail,
            replyToEmail: ch.replyToEmail,
            updatedById: ctx.actorId ?? null,
          },
        });

        const defaultByEventKey = new Map<
          string,
          (typeof DEFAULT_NOTIFICATION_TEMPLATES)[number]
        >(DEFAULT_NOTIFICATION_TEMPLATES.map((seed) => [seed.eventKey, seed]));

        for (const tpl of notif.templates) {
          const seed = defaultByEventKey.get(tpl.eventKey);
          await tx.notificationTemplate.upsert({
            where: { eventKey: tpl.eventKey },
            create: {
              eventKey: tpl.eventKey,
              category: seed?.category ?? 'SYSTEM',
              name: seed?.name ?? tpl.eventKey,
              description: seed?.description ?? '',
              inAppEnabled: tpl.inAppEnabled,
              emailEnabled: tpl.emailEnabled,
              titleTemplate: tpl.titleTemplate,
              bodyTemplate: tpl.bodyTemplate,
              defaultTitleTemplate: seed?.titleTemplate ?? tpl.titleTemplate,
              defaultBodyTemplate: seed?.bodyTemplate ?? tpl.bodyTemplate,
              availableVariables: seed?.availableVariables ?? [],
              sortOrder: seed?.sortOrder ?? 0,
              updatedById: ctx.actorId ?? null,
            },
            update: {
              inAppEnabled: tpl.inAppEnabled,
              emailEnabled: tpl.emailEnabled,
              titleTemplate: tpl.titleTemplate,
              bodyTemplate: tpl.bodyTemplate,
              updatedById: ctx.actorId ?? null,
            },
          });
        }

        appliedSections.push('notifications');
      }

      // 9. integration (upsert kpiFields by key; NEVER delete API Keys or Webhooks)
      if (
        normalized.selectedSections.includes('integration') &&
        normalized.sections.integration
      ) {
        const integ = normalized.sections.integration;
        await tx.companySetting.upsert({
          where: { id: 'default' },
          create: {
            id: 'default',
            integrationApiEnabled: integ.integrationApiEnabled,
            integrationAllowedOrigins: integ.integrationAllowedOrigins,
          },
          update: {
            integrationApiEnabled: integ.integrationApiEnabled,
            integrationAllowedOrigins: integ.integrationAllowedOrigins,
          },
        });

        for (const field of integ.kpiFields) {
          await tx.integrationKpiField.upsert({
            where: { key: field.key },
            create: {
              key: field.key,
              label: field.label,
              fieldType: field.fieldType,
              required: field.required,
              isActive: field.isActive,
              sortOrder: field.sortOrder,
            },
            update: {
              label: field.label,
              fieldType: field.fieldType,
              required: field.required,
              isActive: field.isActive,
              sortOrder: field.sortOrder,
            },
          });
        }

        appliedSections.push('integration');
      }
    });

    if (appliedSections.includes('notifications')) {
      this.notificationChannels?.clearCache();
    }
    if (
      appliedSections.includes('company') ||
      appliedSections.includes('integration')
    ) {
      invalidateTrustedOriginsCache();
    }

    const shouldMarkPayslipsDirty = plan.preview.sections.some(
      (sectionDiff) =>
        sectionDiff.selected &&
        sectionDiff.hasChanges &&
        PAYROLL_IMPACTING_SECTIONS.has(sectionDiff.section),
    );
    let markedPayslipsDirty = false;
    if (shouldMarkPayslipsDirty && this.payslipSync) {
      try {
        await this.payslipSync.markAllDraftsDirty('system-config:import');
        markedPayslipsDirty = true;
      } catch (error) {
        this.logger.warn(
          `ConfigBackupService payslip sync failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const appliedAt = new Date().toISOString();
    await this.audit.record({
      action: 'UPDATE',
      entity: 'SystemConfigBackup',
      entityId: 'default',
      after: {
        operation: 'IMPORT',
        schemaVersion: SCHEMA_VERSION,
        appliedSections,
        totalSectionsWithChanges: plan.preview.totalSectionsWithChanges,
        totalChangesCount: plan.preview.totalChangesCount,
        autoAddedAdminIp: plan.autoAddAdminIp,
        emailForcedDisabled: plan.emailForcedDisabled,
        markedPayslipsDirty,
        warnings: plan.preview.warnings,
      },
      ctx,
    });

    return {
      ...plan.preview,
      dryRun: false,
      appliedSections,
      autoAddedAdminIp: plan.autoAddAdminIp,
      emailForcedDisabled: plan.emailForcedDisabled,
      markedPayslipsDirty,
      appliedAt,
    };
  }

  // ===========================================================================
  // Snapshot Loading (Read-Only, Zero Secrets)
  // ===========================================================================

  private async loadCurrentSnapshot(): Promise<CurrentSystemSnapshot> {
    const [
      companyRow,
      payrollRow,
      policyRows,
      holidayRows,
      scheduleRows,
      leaveTypeRows,
      reasonRows,
      securityPolicyRow,
      ipSecurityRow,
      ipAllowlistRows,
      notificationChannelRow,
      notificationTemplateRows,
      kpiFieldRows,
    ] = await Promise.all([
      this.prisma.companySetting.findUnique({ where: { id: 'default' } }),
      this.prisma.payrollSettings.findUnique({ where: { id: 'default' } }),
      this.prisma.employmentTypePolicy.findMany(),
      this.prisma.companyHoliday.findMany({ orderBy: [{ date: 'asc' }] }),
      this.prisma.workSchedule.findMany({
        orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.leaveType.findMany({
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.rewardPenaltyReason.findMany({
        orderBy: [{ type: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.securityPolicySettings.findUnique({ where: { id: 'default' } }),
      this.prisma.ipSecuritySettings.findUnique({ where: { id: 'default' } }),
      this.prisma.ipAllowlistEntry.findMany({ orderBy: [{ cidrOrIp: 'asc' }] }),
      this.prisma.notificationChannelSettings.findUnique({
        where: { id: 'default' },
      }),
      this.prisma.notificationTemplate.findMany({
        orderBy: [{ sortOrder: 'asc' }, { eventKey: 'asc' }],
      }),
      this.prisma.integrationKpiField.findMany({
        orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }],
      }),
    ]);

    const company: CompanyConfigBackupDto = {
      companyName: companyRow?.companyName ?? 'Nexus ECM',
      taxCode: companyRow?.taxCode ?? null,
      address: companyRow?.address ?? null,
      phone: companyRow?.phone ?? null,
      email: companyRow?.email ?? null,
      locale: companyRow?.locale ?? 'vi-VN',
      timezone: resolveSafeTimezone(companyRow?.timezone),
      currency: companyRow?.currency ?? 'VND',
      weekStartsOn: companyRow?.weekStartsOn ?? 1,
      standardWorkWeekdays:
        Array.isArray(companyRow?.standardWorkWeekdays) &&
        companyRow.standardWorkWeekdays.length > 0
          ? [...new Set(companyRow.standardWorkWeekdays)].sort((a, b) => a - b)
          : [...DEFAULT_STANDARD_WORK_WEEKDAYS],
      weekendDays: Array.isArray(companyRow?.weekendDays)
        ? [...new Set(companyRow.weekendDays)].sort((a, b) => a - b)
        : [...DEFAULT_WEEKEND_DAYS],
      requireGps: companyRow?.requireGps ?? true,
      livenessMode: companyRow?.livenessMode ?? 'RANDOM',
      faceRecognitionEnabled: companyRow?.faceRecognitionEnabled ?? true,
      ...(companyRow?.faceMatchThreshold !== undefined
        ? { faceMatchThreshold: companyRow.faceMatchThreshold }
        : {}),
      faceDuplicateThreshold: companyRow?.faceDuplicateThreshold ?? 0.43,
      attendanceMovementSensitivity:
        companyRow?.attendanceMovementSensitivity ?? 2,
      attendancePhotoEnhancementEnabled:
        companyRow?.attendancePhotoEnhancementEnabled ?? false,
      auditRetentionDays: companyRow?.auditRetentionDays ?? 90,
      rosterAutoGenerateEnabled: companyRow?.rosterAutoGenerateEnabled ?? true,
      rosterGenerationDay: companyRow?.rosterGenerationDay ?? 20,
      defaultProbationDays: companyRow?.defaultProbationDays ?? 20,
      timesheetCutoffDay: companyRow?.timesheetCutoffDay ?? 2,
      timesheetCutoffTarget:
        companyRow?.timesheetCutoffTarget === 'SAME_MONTH'
          ? 'SAME_MONTH'
          : 'NEXT_MONTH',
      timesheetRemindEnabled: companyRow?.timesheetRemindEnabled ?? true,
      timesheetRemindDaysBefore: companyRow?.timesheetRemindDaysBefore ?? 2,
      timesheetOverdueRemindEnabled:
        companyRow?.timesheetOverdueRemindEnabled ?? true,
      attendanceIncidentThreshold: companyRow?.attendanceIncidentThreshold ?? 3,
      retroactiveApprovalMaxDays: companyRow?.retroactiveApprovalMaxDays ?? 0,
      payrollCutoffDay: companyRow?.payrollCutoffDay ?? 25,
      payrollCutoffTarget:
        companyRow?.payrollCutoffTarget === 'SAME_MONTH'
          ? 'SAME_MONTH'
          : 'NEXT_MONTH',
      payrollRemindEnabled: companyRow?.payrollRemindEnabled ?? true,
      payrollRemindDaysBefore: companyRow?.payrollRemindDaysBefore ?? 2,
      payrollOverdueRemindEnabled:
        companyRow?.payrollOverdueRemindEnabled ?? true,
      payrollEmployeeConfirmDays: companyRow?.payrollEmployeeConfirmDays ?? 2,
      showCompanyTaxOnPayslip: companyRow?.showCompanyTaxOnPayslip ?? true,
      payslipFooterNote: companyRow?.payslipFooterNote ?? null,
      trustedWebOrigins: Array.isArray(companyRow?.trustedWebOrigins)
        ? [...companyRow.trustedWebOrigins]
        : ['https://chamcong.petshophanoi.com'],
      storageProvider: companyRow?.storageProvider ?? null,
    };

    const ftPolicyRow = policyRows.find((r) => r.employmentType === 'FULL_TIME');
    const ptPolicyRow = policyRows.find((r) => r.employmentType === 'PART_TIME');
    const resolvedFt = ftPolicyRow
      ? serializeEmploymentTypePolicyRecord(
          ftPolicyRow as unknown as Record<string, unknown>,
        )
      : defaultEmploymentTypePolicy('FULL_TIME', companyRow, payrollRow);
    const resolvedPt = ptPolicyRow
      ? serializeEmploymentTypePolicyRecord(
          ptPolicyRow as unknown as Record<string, unknown>,
        )
      : defaultEmploymentTypePolicy('PART_TIME', companyRow, payrollRow);

    const { employmentType: _ftType, ...ftBranch } = resolvedFt;
    const { employmentType: _ptType, ...ptBranch } = resolvedPt;

    const employmentPolicies: EmploymentPoliciesBackupDto = {
      fullTime: ftBranch,
      partTime: ptBranch,
    };

    const holidays: HolidayBackupItemDto[] = holidayRows.map((row) => ({
      date: row.date.toISOString().slice(0, 10),
      year: row.year,
      name: row.name,
      isRecurringAnnual: row.isRecurringAnnual,
      isPaidForFullTime: row.isPaidForFullTime,
      isPaidForPartTime: row.isPaidForPartTime,
      bonusPercent: Number(row.bonusPercent),
      isActive: row.isActive,
      note: row.note ?? null,
    }));

    const workSchedules: WorkScheduleBackupItemDto[] = scheduleRows.map((row) => ({
      name: row.name,
      startTime: row.startTime,
      endTime: row.endTime,
      secondStartTime: row.secondStartTime ?? null,
      secondEndTime: row.secondEndTime ?? null,
      displayOrder: row.displayOrder,
    }));

    const leaveTypes: LeaveTypeBackupItemDto[] = leaveTypeRows.map((row) => ({
      name: row.name,
      defaultQuota: row.defaultQuota,
      requiresDoc: row.requiresDoc,
      isPaid: row.isPaid,
      isActive: row.isActive,
      sortOrder: row.sortOrder,
      description: row.description ?? null,
    }));

    const rewardPenaltyReasons: RewardPenaltyReasonBackupItemDto[] = reasonRows.map(
      (row) => ({
        type: row.type as RewardPenaltyReasonBackupType,
        label: row.label,
        isActive: row.isActive,
        sortOrder: row.sortOrder,
      }),
    );

    const sessionAndPasswordPolicy: SecurityPolicyBackupDto = {
      accessTokenTtlMinutes:
        securityPolicyRow?.accessTokenTtlMinutes ??
        DEFAULT_SESSION_POLICY.accessTokenTtlMinutes,
      refreshTokenTtlDays:
        securityPolicyRow?.refreshTokenTtlDays ??
        DEFAULT_SESSION_POLICY.refreshTokenTtlDays,
      idleTimeoutMinutes:
        securityPolicyRow?.idleTimeoutMinutes ??
        DEFAULT_SESSION_POLICY.idleTimeoutMinutes,
      maxConcurrentSessions:
        securityPolicyRow?.maxConcurrentSessions ??
        DEFAULT_SESSION_POLICY.maxConcurrentSessions,
      minLength:
        securityPolicyRow?.passwordMinLength ?? DEFAULT_PASSWORD_POLICY.minLength,
      requireUppercase:
        securityPolicyRow?.passwordRequireUppercase ??
        DEFAULT_PASSWORD_POLICY.requireUppercase,
      requireLowercase:
        securityPolicyRow?.passwordRequireLowercase ??
        DEFAULT_PASSWORD_POLICY.requireLowercase,
      requireNumbers:
        securityPolicyRow?.passwordRequireNumbers ??
        DEFAULT_PASSWORD_POLICY.requireNumbers,
      requireSpecialChars:
        securityPolicyRow?.passwordRequireSpecial ??
        DEFAULT_PASSWORD_POLICY.requireSpecialChars,
      passwordMaxAgeDays:
        securityPolicyRow?.passwordMaxAgeDays ??
        DEFAULT_PASSWORD_POLICY.passwordMaxAgeDays,
      forceChangeOnFirstLogin:
        securityPolicyRow?.forceChangeOnFirstLogin ??
        DEFAULT_PASSWORD_POLICY.forceChangeOnFirstLogin,
      forceChangeOnAdminReset:
        securityPolicyRow?.forceChangeOnAdminReset ??
        DEFAULT_PASSWORD_POLICY.forceChangeOnAdminReset,
    };

    const security: SecurityConfigBackupDto = {
      sessionAndPasswordPolicy,
      ipSecurity: {
        allowlistOnly: ipSecurityRow?.allowlistOnly ?? false,
        autoUnblockMinutes: ipSecurityRow?.autoUnblockMinutes ?? 60,
        maxFailedAttempts: ipSecurityRow?.maxFailedAttempts ?? 5,
        failureWindowMinutes: ipSecurityRow?.failureWindowMinutes ?? 60,
      },
      ipAllowlistEntries: ipAllowlistRows.map((entry) => ({
        cidrOrIp: entry.cidrOrIp,
        note: entry.note ?? null,
      })),
    };

    const channelSettings: NotificationChannelBackupDto = {
      inAppEnabled: notificationChannelRow?.inAppEnabled ?? true,
      emailEnabled: notificationChannelRow?.emailEnabled ?? false,
      smtpHost: notificationChannelRow?.smtpHost ?? null,
      smtpPort: notificationChannelRow?.smtpPort ?? 587,
      smtpSecure: notificationChannelRow?.smtpSecure ?? false,
      smtpUser: notificationChannelRow?.smtpUser ?? null,
      fromName: notificationChannelRow?.fromName ?? null,
      fromEmail: notificationChannelRow?.fromEmail ?? null,
      replyToEmail: notificationChannelRow?.replyToEmail ?? null,
    };

    const dbTemplateByKey = new Map(
      notificationTemplateRows.map((row) => [row.eventKey, row]),
    );
    const notificationTemplateMeta = new Map<
      string,
      { eventKey: string; availableVariables: string[]; existsInDb: boolean }
    >();
    const templates: NotificationTemplateBackupItemDto[] = [];

    for (const seed of DEFAULT_NOTIFICATION_TEMPLATES) {
      const dbRow = dbTemplateByKey.get(seed.eventKey);
      if (dbRow) {
        templates.push({
          eventKey: dbRow.eventKey,
          inAppEnabled: dbRow.inAppEnabled,
          emailEnabled: dbRow.emailEnabled,
          titleTemplate: dbRow.titleTemplate,
          bodyTemplate: dbRow.bodyTemplate,
        });
        notificationTemplateMeta.set(dbRow.eventKey, {
          eventKey: dbRow.eventKey,
          availableVariables: dbRow.availableVariables,
          existsInDb: true,
        });
      } else {
        templates.push({
          eventKey: seed.eventKey,
          inAppEnabled: true,
          emailEnabled: false,
          titleTemplate: seed.titleTemplate,
          bodyTemplate: seed.bodyTemplate,
        });
        notificationTemplateMeta.set(seed.eventKey, {
          eventKey: seed.eventKey,
          availableVariables: seed.availableVariables,
          existsInDb: false,
        });
      }
    }

    // Include any additional non-default DB templates if present
    for (const dbRow of notificationTemplateRows) {
      if (!notificationTemplateMeta.has(dbRow.eventKey)) {
        templates.push({
          eventKey: dbRow.eventKey,
          inAppEnabled: dbRow.inAppEnabled,
          emailEnabled: dbRow.emailEnabled,
          titleTemplate: dbRow.titleTemplate,
          bodyTemplate: dbRow.bodyTemplate,
        });
        notificationTemplateMeta.set(dbRow.eventKey, {
          eventKey: dbRow.eventKey,
          availableVariables: dbRow.availableVariables,
          existsInDb: true,
        });
      }
    }

    const notifications: NotificationsConfigBackupDto = {
      channelSettings,
      templates,
    };

    const integration: IntegrationConfigBackupDto = {
      integrationApiEnabled: companyRow?.integrationApiEnabled ?? false,
      integrationAllowedOrigins: Array.isArray(companyRow?.integrationAllowedOrigins)
        ? [...companyRow.integrationAllowedOrigins]
        : [],
      kpiFields: kpiFieldRows.map((field) => ({
        key: field.key,
        label: field.label,
        fieldType: (VALID_KPI_FIELD_TYPES.has(field.fieldType)
          ? field.fieldType
          : 'NUMBER') as 'NUMBER' | 'TEXT' | 'BOOLEAN',
        required: field.required,
        isActive: field.isActive,
        sortOrder: field.sortOrder,
      })),
    };

    return {
      sections: {
        company,
        employmentPolicies,
        holidays,
        workSchedules,
        leaveTypes,
        rewardPenaltyReasons,
        security,
        notifications,
        integration,
      },
      hasSmtpPassword: Boolean(notificationChannelRow?.smtpPasswordEnc),
      hasGoogleDriveOAuth: Boolean(companyRow?.googleDriveOAuthRefreshTokenEnc),
      notificationTemplateMeta,
    };
  }

  // ===========================================================================
  // Validation & Diff Computation (Zero DB Writes)
  // ===========================================================================

  private async computeImportPlan(
    dto: ImportConfigPreviewDto,
    actorIp?: string | null,
  ): Promise<ComputedImportPlan> {
    const current = await this.loadCurrentSnapshot();
    const normalized = this.validateAndNormalizeBundle(dto, current);

    const warnings: string[] = [];
    let autoAddAdminIp: string | null = null;
    let emailForcedDisabled = false;
    let keepTargetStorageProvider = false;
    let keepStrictAllowlistDisabled = false;

    // Evaluate safety warnings before computing diffs
    if (
      normalized.selectedSections.includes('company') &&
      normalized.sections.company?.storageProvider === 'GOOGLE_DRIVE' &&
      !current.hasGoogleDriveOAuth
    ) {
      keepTargetStorageProvider = true;
      warnings.push(WARNING_GOOGLE_DRIVE_UNCONFIGURED);
    }

    if (
      normalized.selectedSections.includes('notifications') &&
      normalized.sections.notifications
    ) {
      const ch = normalized.sections.notifications.channelSettings;
      if (ch.emailEnabled) {
        if (!current.hasSmtpPassword && Boolean(ch.smtpUser)) {
          emailForcedDisabled = true;
          warnings.push(WARNING_SMTP_PASSWORD_MISSING);
        } else if (!ch.smtpHost || !ch.fromEmail) {
          emailForcedDisabled = true;
          warnings.push(
            'Thiếu máy chủ SMTP hoặc email gửi đi; kênh Email sẽ giữ trạng thái Tắt cho tới khi bạn hoàn thiện cấu hình SMTP',
          );
        }
      }
    }

    if (
      normalized.selectedSections.includes('security') &&
      normalized.sections.security?.ipSecurity.allowlistOnly === true
    ) {
      const bundleEntries = normalized.sections.security.ipAllowlistEntries.map(
        (e) => e.cidrOrIp,
      );
      const currentEntries = current.sections.security.ipAllowlistEntries.map(
        (e) => e.cidrOrIp,
      );
      const combinedEntries = [...new Set([...currentEntries, ...bundleEntries])];
      const normalizedAdminIp = tryNormalizeIpAddress(actorIp);

      if (normalizedAdminIp) {
        if (
          combinedEntries.length === 0 ||
          !isIpInAllowlist(normalizedAdminIp, combinedEntries)
        ) {
          autoAddAdminIp = normalizedAdminIp;
          warnings.push(WARNING_AUTO_ADD_ADMIN_IP);
        }
      } else if (combinedEntries.length === 0) {
        keepStrictAllowlistDisabled = true;
        warnings.push(
          'Không xác định được IP hiện tại và danh sách trắng IP đang trống; chế độ Nghiêm ngặt sẽ giữ trạng thái Tắt để tránh khóa truy cập',
        );
      }
    }

    const sectionDiffs: ImportConfigSectionDiffDto[] = [];
    for (const section of ALL_CONFIG_BACKUP_SECTIONS) {
      const presentInBundle = normalized.presentSections.has(section);
      const selected =
        presentInBundle && normalized.selectedSections.includes(section);

      if (!presentInBundle || !selected) {
        sectionDiffs.push({
          section,
          label: CONFIG_BACKUP_SECTION_LABELS[section],
          presentInBundle,
          selected: false,
          hasChanges: false,
          changedFieldsCount: 0,
          addedCount: 0,
          updatedCount: 0,
          unchangedCount: 0,
          sampleChanges: [],
        });
        continue;
      }

      sectionDiffs.push(
        this.computeSectionDiff(section, current.sections, normalized.sections, {
          emailForcedDisabled,
          keepTargetStorageProvider,
          keepStrictAllowlistDisabled,
          autoAddAdminIp,
        }),
      );
    }

    const totalSectionsWithChanges = sectionDiffs.filter(
      (s) => s.selected && s.hasChanges,
    ).length;
    const totalChangesCount = sectionDiffs.reduce(
      (sum, s) => sum + (s.selected ? s.changedFieldsCount : 0),
      0,
    );

    const preview: ImportConfigPreviewResponse = {
      valid: true,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: normalized.exportedAt,
      totalSectionsWithChanges,
      totalChangesCount,
      warnings,
      sections: sectionDiffs,
    };

    return {
      preview,
      normalized,
      current,
      autoAddAdminIp,
      emailForcedDisabled,
      keepTargetStorageProvider,
      keepStrictAllowlistDisabled,
    };
  }

  private validateAndNormalizeBundle(
    dto: ImportConfigPreviewDto,
    current: CurrentSystemSnapshot,
  ): NormalizedBundleInput {
    if (!dto || !isPlainObject(dto.bundle)) {
      throw new BadRequestException(
        'Gói cấu hình không hợp lệ: cần một đối tượng JSON hợp lệ',
      );
    }

    const raw = dto.bundle;
    if (raw.app !== APP_IDENTIFIER) {
      throw new BadRequestException(
        'Tệp cấu hình không thuộc ứng dụng nexus-ecm',
      );
    }
    if (raw.schemaVersion !== SCHEMA_VERSION) {
      throw new BadRequestException(
        `Phiên bản tệp cấu hình không được hỗ trợ (yêu cầu phiên bản ${SCHEMA_VERSION})`,
      );
    }

    const exportedAt =
      typeof raw.exportedAt === 'string' && raw.exportedAt.trim()
        ? raw.exportedAt.trim()
        : null;

    if (!isPlainObject(raw.sections)) {
      throw new BadRequestException(
        'Tệp cấu hình thiếu mục sections hợp lệ',
      );
    }
    const rawSections = raw.sections;

    const presentSections = new Set<ConfigBackupSectionKey>();
    for (const key of ALL_CONFIG_BACKUP_SECTIONS) {
      if (rawSections[key] !== undefined) {
        presentSections.add(key);
      }
    }
    if (presentSections.size === 0) {
      throw new BadRequestException(
        'Tệp cấu hình không chứa nhóm cấu hình hợp lệ nào để khôi phục',
      );
    }

    let selectedSections: ConfigBackupSectionKey[];
    if (dto.sections !== undefined) {
      if (!Array.isArray(dto.sections) || dto.sections.length === 0) {
        throw new BadRequestException(
          'Danh sách nhóm cấu hình cần khôi phục không được để trống',
        );
      }
      const deduped: ConfigBackupSectionKey[] = [];
      for (const sec of dto.sections) {
        if (typeof sec !== 'string' || !VALID_SECTION_SET.has(sec)) {
          throw new BadRequestException(
            `Nhóm cấu hình không hợp lệ: ${String(sec)}`,
          );
        }
        const typedSec = sec as ConfigBackupSectionKey;
        if (!deduped.includes(typedSec)) {
          deduped.push(typedSec);
        }
      }
      const intersection = deduped.filter((sec) => presentSections.has(sec));
      if (intersection.length === 0) {
        throw new BadRequestException(
          'Các nhóm cấu hình bạn chọn đều không có trong tệp sao lưu',
        );
      }
      selectedSections = intersection;
    } else {
      selectedSections = ALL_CONFIG_BACKUP_SECTIONS.filter((sec) =>
        presentSections.has(sec),
      );
    }

    const sections: Partial<SystemConfigBundleSections> = {};
    for (const sec of selectedSections) {
      switch (sec) {
        case 'company':
          sections.company = this.validateCompanySection(
            rawSections.company,
            current.sections.company,
          );
          break;
        case 'employmentPolicies':
          sections.employmentPolicies = this.validateEmploymentPoliciesSection(
            rawSections.employmentPolicies,
          );
          break;
        case 'holidays':
          sections.holidays = this.validateHolidaysSection(rawSections.holidays);
          break;
        case 'workSchedules':
          sections.workSchedules = this.validateWorkSchedulesSection(
            rawSections.workSchedules,
          );
          break;
        case 'leaveTypes':
          sections.leaveTypes = this.validateLeaveTypesSection(
            rawSections.leaveTypes,
          );
          break;
        case 'rewardPenaltyReasons':
          sections.rewardPenaltyReasons = this.validateRewardPenaltyReasonsSection(
            rawSections.rewardPenaltyReasons,
          );
          break;
        case 'security':
          sections.security = this.validateSecuritySection(
            rawSections.security,
            current.sections.security,
          );
          break;
        case 'notifications':
          sections.notifications = this.validateNotificationsSection(
            rawSections.notifications,
            current,
          );
          break;
        case 'integration':
          sections.integration = this.validateIntegrationSection(
            rawSections.integration,
          );
          break;
      }
    }

    return {
      schemaVersion: SCHEMA_VERSION,
      app: APP_IDENTIFIER,
      exportedAt,
      selectedSections,
      presentSections,
      sections,
    };
  }

  private validateCompanySection(
    raw: unknown,
    current: CompanyConfigBackupDto,
  ): CompanyConfigBackupDto {
    if (!isPlainObject(raw)) {
      throw new BadRequestException('Nhóm cấu hình company phải là đối tượng JSON');
    }

    const locale = assertRequiredString(raw.locale, 'company.locale', 16);
    if (!VALID_LOCALES.has(locale)) {
      throw new BadRequestException('company.locale phải là vi-VN hoặc en-US');
    }

    const timezone = assertRequiredString(raw.timezone, 'company.timezone', 64);
    if (!isValidIanaTimeZone(timezone)) {
      throw new BadRequestException(
        'Múi giờ (company.timezone) không thuộc danh sách IANA hợp lệ (ví dụ: Asia/Ho_Chi_Minh)',
      );
    }

    const currency = assertRequiredString(raw.currency, 'company.currency', 8);
    if (!VALID_CURRENCIES.has(currency)) {
      throw new BadRequestException('company.currency phải là VND hoặc USD');
    }

    const livenessMode = assertRequiredString(
      raw.livenessMode,
      'company.livenessMode',
      32,
    );
    if (!VALID_LIVENESS_MODES.has(livenessMode)) {
      throw new BadRequestException(
        `Chế độ chống gian lận (${livenessMode}) không hợp lệ`,
      );
    }

    const timesheetCutoffTarget = assertRequiredString(
      raw.timesheetCutoffTarget,
      'company.timesheetCutoffTarget',
      16,
    );
    if (!VALID_CUTOFF_TARGETS.has(timesheetCutoffTarget)) {
      throw new BadRequestException(
        'company.timesheetCutoffTarget phải là SAME_MONTH hoặc NEXT_MONTH',
      );
    }

    const payrollCutoffTarget = assertRequiredString(
      raw.payrollCutoffTarget,
      'company.payrollCutoffTarget',
      16,
    );
    if (!VALID_CUTOFF_TARGETS.has(payrollCutoffTarget)) {
      throw new BadRequestException(
        'company.payrollCutoffTarget phải là SAME_MONTH hoặc NEXT_MONTH',
      );
    }

    let storageProvider: 'MINIO' | 'GOOGLE_DRIVE' | null = null;
    if (raw.storageProvider !== null && raw.storageProvider !== undefined) {
      if (
        typeof raw.storageProvider !== 'string' ||
        !VALID_STORAGE_PROVIDERS.has(raw.storageProvider)
      ) {
        throw new BadRequestException(
          'company.storageProvider phải là MINIO, GOOGLE_DRIVE hoặc rỗng',
        );
      }
      storageProvider = raw.storageProvider as 'MINIO' | 'GOOGLE_DRIVE';
    }

    return {
      companyName: assertRequiredString(
        raw.companyName,
        'company.companyName',
        120,
      ),
      taxCode: assertNullableString(raw.taxCode, 'company.taxCode', 32, {
        pattern: COMPANY_TAX_CODE_REGEX,
        patternMessage:
          'Mã số thuế chỉ được chứa chữ cái, chữ số, dấu gạch ngang hoặc khoảng trắng (tối đa 32 ký tự)',
      }),
      address: assertNullableString(raw.address, 'company.address', 300),
      phone: assertNullableString(raw.phone, 'company.phone', 32, {
        pattern: COMPANY_PHONE_REGEX,
        patternMessage:
          'Số điện thoại công ty không đúng định dạng (6-32 ký tự)',
      }),
      email: assertNullableString(raw.email, 'company.email', 120, {
        lowercase: true,
        emailCheck: true,
      }),
      locale,
      timezone,
      currency,
      weekStartsOn: assertIntInRange(
        raw.weekStartsOn,
        'company.weekStartsOn',
        0,
        6,
      ),
      standardWorkWeekdays: validateWeekdayArray(
        raw.standardWorkWeekdays,
        'company.standardWorkWeekdays',
        false,
      ),
      weekendDays: validateWeekdayArray(
        raw.weekendDays,
        'company.weekendDays',
        true,
      ),
      requireGps: assertBoolean(raw.requireGps, 'company.requireGps'),
      livenessMode,
      faceRecognitionEnabled: assertBoolean(
        raw.faceRecognitionEnabled,
        'company.faceRecognitionEnabled',
      ),
      ...(raw.faceMatchThreshold !== undefined
        ? {
            faceMatchThreshold: assertNumberInRange(
              raw.faceMatchThreshold,
              'company.faceMatchThreshold',
              0.4,
              0.7,
            ),
          }
        : current.faceMatchThreshold !== undefined
          ? { faceMatchThreshold: current.faceMatchThreshold }
          : {}),
      faceDuplicateThreshold: assertNumberInRange(
        raw.faceDuplicateThreshold,
        'company.faceDuplicateThreshold',
        0.3,
        0.65,
      ),
      attendanceMovementSensitivity:
        raw.attendanceMovementSensitivity !== undefined
          ? assertIntInRange(
              raw.attendanceMovementSensitivity,
              'company.attendanceMovementSensitivity',
              1,
              5,
            )
          : current.attendanceMovementSensitivity,
      attendancePhotoEnhancementEnabled:
        raw.attendancePhotoEnhancementEnabled !== undefined
          ? assertBoolean(
              raw.attendancePhotoEnhancementEnabled,
              'company.attendancePhotoEnhancementEnabled',
            )
          : current.attendancePhotoEnhancementEnabled,
      auditRetentionDays: assertIntInRange(
        raw.auditRetentionDays,
        'company.auditRetentionDays',
        7,
        3650,
      ),
      rosterAutoGenerateEnabled: assertBoolean(
        raw.rosterAutoGenerateEnabled,
        'company.rosterAutoGenerateEnabled',
      ),
      rosterGenerationDay: assertIntInRange(
        raw.rosterGenerationDay,
        'company.rosterGenerationDay',
        1,
        28,
      ),
      defaultProbationDays: assertIntInRange(
        raw.defaultProbationDays,
        'company.defaultProbationDays',
        0,
        365,
      ),
      timesheetCutoffDay: assertIntInRange(
        raw.timesheetCutoffDay,
        'company.timesheetCutoffDay',
        1,
        28,
      ),
      timesheetCutoffTarget: timesheetCutoffTarget as 'SAME_MONTH' | 'NEXT_MONTH',
      timesheetRemindEnabled: assertBoolean(
        raw.timesheetRemindEnabled,
        'company.timesheetRemindEnabled',
      ),
      timesheetRemindDaysBefore: assertIntInRange(
        raw.timesheetRemindDaysBefore,
        'company.timesheetRemindDaysBefore',
        0,
        14,
      ),
      timesheetOverdueRemindEnabled: assertBoolean(
        raw.timesheetOverdueRemindEnabled,
        'company.timesheetOverdueRemindEnabled',
      ),
      attendanceIncidentThreshold:
        raw.attendanceIncidentThreshold !== undefined
          ? assertIntInRange(
              raw.attendanceIncidentThreshold,
              'company.attendanceIncidentThreshold',
              1,
              20,
            )
          : (current.attendanceIncidentThreshold ?? 3),
      retroactiveApprovalMaxDays:
        raw.retroactiveApprovalMaxDays !== undefined
          ? assertIntInRange(
              raw.retroactiveApprovalMaxDays,
              'company.retroactiveApprovalMaxDays',
              0,
              365,
            )
          : (current.retroactiveApprovalMaxDays ?? 0),
      payrollCutoffDay: assertIntInRange(
        raw.payrollCutoffDay,
        'company.payrollCutoffDay',
        1,
        28,
      ),
      payrollCutoffTarget: payrollCutoffTarget as 'SAME_MONTH' | 'NEXT_MONTH',
      payrollRemindEnabled: assertBoolean(
        raw.payrollRemindEnabled,
        'company.payrollRemindEnabled',
      ),
      payrollRemindDaysBefore: assertIntInRange(
        raw.payrollRemindDaysBefore,
        'company.payrollRemindDaysBefore',
        0,
        14,
      ),
      payrollOverdueRemindEnabled: assertBoolean(
        raw.payrollOverdueRemindEnabled,
        'company.payrollOverdueRemindEnabled',
      ),
      payrollEmployeeConfirmDays: assertIntInRange(
        raw.payrollEmployeeConfirmDays,
        'company.payrollEmployeeConfirmDays',
        1,
        15,
      ),
      showCompanyTaxOnPayslip: assertBoolean(
        raw.showCompanyTaxOnPayslip,
        'company.showCompanyTaxOnPayslip',
      ),
      payslipFooterNote: assertNullableString(
        raw.payslipFooterNote,
        'company.payslipFooterNote',
        500,
      ),
      trustedWebOrigins: validateOriginArray(
        raw.trustedWebOrigins,
        'company.trustedWebOrigins',
        20,
        true,
      ),
      storageProvider,
    };
  }

  private validateEmploymentPoliciesSection(
    raw: unknown,
  ): EmploymentPoliciesBackupDto {
    if (!isPlainObject(raw)) {
      throw new BadRequestException(
        'Nhóm cấu hình employmentPolicies phải là đối tượng JSON gồm fullTime và partTime',
      );
    }
    return {
      fullTime: this.validateEmploymentPolicyBranch(
        raw.fullTime,
        'employmentPolicies.fullTime',
      ),
      partTime: this.validateEmploymentPolicyBranch(
        raw.partTime,
        'employmentPolicies.partTime',
      ),
    };
  }

  private validateEmploymentPolicyBranch(
    raw: unknown,
    prefix: string,
  ): EmploymentPolicyBackupBranchDto {
    if (!isPlainObject(raw)) {
      throw new BadRequestException(`Nhánh ${prefix} phải là đối tượng JSON`);
    }

    const workUnitMode = assertRequiredString(
      raw.workUnitMode,
      `${prefix}.workUnitMode`,
      16,
    );
    if (!VALID_WORK_UNIT_MODES.has(workUnitMode)) {
      throw new BadRequestException(`${prefix}.workUnitMode phải là DAILY hoặc HOURLY`);
    }

    const graceMode = assertRequiredString(raw.graceMode, `${prefix}.graceMode`, 24);
    if (!VALID_GRACE_MODES.has(graceMode)) {
      throw new BadRequestException(
        `${prefix}.graceMode phải là PER_SHIFT hoặc MONTHLY_POOL`,
      );
    }

    const graceExcessRule = assertRequiredString(
      raw.graceExcessRule,
      `${prefix}.graceExcessRule`,
      24,
    );
    if (!VALID_GRACE_EXCESS_RULES.has(graceExcessRule)) {
      throw new BadRequestException(
        `${prefix}.graceExcessRule phải là EXCESS_ONLY hoặc FULL_MINUTES`,
      );
    }

    const workRoundingStepMinutes = assertIntInRange(
      raw.workRoundingStepMinutes,
      `${prefix}.workRoundingStepMinutes`,
      0,
      60,
    );
    if (!VALID_ROUNDING_STEPS.has(workRoundingStepMinutes)) {
      throw new BadRequestException(
        `${prefix}.workRoundingStepMinutes phải là một trong các giá trị: 0, 5, 10, 15, 30, 60`,
      );
    }

    const workRoundingMode = assertRequiredString(
      raw.workRoundingMode,
      `${prefix}.workRoundingMode`,
      16,
    );
    if (!VALID_ROUNDING_MODES.has(workRoundingMode)) {
      throw new BadRequestException(
        `${prefix}.workRoundingMode phải là NEAREST, UP hoặc DOWN`,
      );
    }

    const roundingMode = assertRequiredString(
      raw.roundingMode,
      `${prefix}.roundingMode`,
      16,
    );
    if (!VALID_ROUNDING_MODES.has(roundingMode)) {
      throw new BadRequestException(
        `${prefix}.roundingMode phải là NEAREST, UP hoặc DOWN`,
      );
    }

    const socialInsuranceBaseMode = assertRequiredString(
      raw.socialInsuranceBaseMode,
      `${prefix}.socialInsuranceBaseMode`,
      32,
    );
    if (!VALID_SI_BASE_MODES.has(socialInsuranceBaseMode)) {
      throw new BadRequestException(
        `${prefix}.socialInsuranceBaseMode không hợp lệ`,
      );
    }

    const latePenaltyMode = assertRequiredString(
      raw.latePenaltyMode,
      `${prefix}.latePenaltyMode`,
      32,
    );
    if (!VALID_PENALTY_MODES.has(latePenaltyMode)) {
      throw new BadRequestException(
        `${prefix}.latePenaltyMode phải là PER_MINUTE hoặc FIXED_PER_OCCURRENCE`,
      );
    }

    const earlyLeavePenaltyMode = assertRequiredString(
      raw.earlyLeavePenaltyMode,
      `${prefix}.earlyLeavePenaltyMode`,
      32,
    );
    if (!VALID_PENALTY_MODES.has(earlyLeavePenaltyMode)) {
      throw new BadRequestException(
        `${prefix}.earlyLeavePenaltyMode phải là PER_MINUTE hoặc FIXED_PER_OCCURRENCE`,
      );
    }

    return {
      workUnitMode: workUnitMode as 'DAILY' | 'HOURLY',
      standardHoursPerDay: assertNumberInRange(
        raw.standardHoursPerDay,
        `${prefix}.standardHoursPerDay`,
        0.5,
        24,
      ),
      minBillableMinutesPerShift: assertIntInRange(
        raw.minBillableMinutesPerShift,
        `${prefix}.minBillableMinutesPerShift`,
        0,
        480,
      ),
      graceMode: graceMode as 'PER_SHIFT' | 'MONTHLY_POOL',
      graceExcessRule: graceExcessRule as 'EXCESS_ONLY' | 'FULL_MINUTES',
      lateGraceMinutesPerShift: assertIntInRange(
        raw.lateGraceMinutesPerShift,
        `${prefix}.lateGraceMinutesPerShift`,
        0,
        120,
      ),
      earlyLeaveGraceMinutesPerShift: assertIntInRange(
        raw.earlyLeaveGraceMinutesPerShift,
        `${prefix}.earlyLeaveGraceMinutesPerShift`,
        0,
        120,
      ),
      monthlyGracePoolMinutes: assertIntInRange(
        raw.monthlyGracePoolMinutes,
        `${prefix}.monthlyGracePoolMinutes`,
        0,
        1440,
      ),
      monthlyGraceIncludesEarlyLeave: assertBoolean(
        raw.monthlyGraceIncludesEarlyLeave,
        `${prefix}.monthlyGraceIncludesEarlyLeave`,
      ),
      workRoundingStepMinutes,
      workRoundingMode: workRoundingMode as 'NEAREST' | 'UP' | 'DOWN',
      overtimeTriggerMinutes: assertIntInRange(
        raw.overtimeTriggerMinutes,
        `${prefix}.overtimeTriggerMinutes`,
        0,
        240,
      ),
      weekdayOtMultiplier: assertNumberInRange(
        raw.weekdayOtMultiplier,
        `${prefix}.weekdayOtMultiplier`,
        1,
        10,
      ),
      weekendOtMultiplier: assertNumberInRange(
        raw.weekendOtMultiplier,
        `${prefix}.weekendOtMultiplier`,
        1,
        10,
      ),
      holidayOtMultiplier: assertNumberInRange(
        raw.holidayOtMultiplier,
        `${prefix}.holidayOtMultiplier`,
        1,
        10,
      ),
      roundingUnit: assertIntInRange(
        raw.roundingUnit,
        `${prefix}.roundingUnit`,
        1,
        1_000_000,
      ),
      roundingMode: roundingMode as 'NEAREST' | 'UP' | 'DOWN',
      probationRate: assertNumberInRange(
        raw.probationRate,
        `${prefix}.probationRate`,
        0,
        100,
      ),
      probationAppliesToAllowances: assertBoolean(
        raw.probationAppliesToAllowances,
        `${prefix}.probationAppliesToAllowances`,
      ),
      attendanceBonusAmount: assertNumberInRange(
        raw.attendanceBonusAmount,
        `${prefix}.attendanceBonusAmount`,
        0,
        1_000_000_000,
      ),
      allowedOffDaysPerMonth: assertIntInRange(
        raw.allowedOffDaysPerMonth,
        `${prefix}.allowedOffDaysPerMonth`,
        0,
        31,
      ),
      minShiftRatioForAttendanceDay: assertNumberInRange(
        raw.minShiftRatioForAttendanceDay,
        `${prefix}.minShiftRatioForAttendanceDay`,
        0,
        1,
      ),
      minMonthlyHoursForBonus: assertNullableNumberInRange(
        raw.minMonthlyHoursForBonus,
        `${prefix}.minMonthlyHoursForBonus`,
        0,
        744,
      ),
      noWeekendOffCondition: assertBoolean(
        raw.noWeekendOffCondition,
        `${prefix}.noWeekendOffCondition`,
      ),
      approvedLeaveOnScheduledWeekendLosesBonus: assertBoolean(
        raw.approvedLeaveOnScheduledWeekendLosesBonus,
        `${prefix}.approvedLeaveOnScheduledWeekendLosesBonus`,
      ),
      socialInsuranceDefaultEnabled: assertBoolean(
        raw.socialInsuranceDefaultEnabled,
        `${prefix}.socialInsuranceDefaultEnabled`,
      ),
      socialInsuranceEmployeeRate: assertNumberInRange(
        raw.socialInsuranceEmployeeRate,
        `${prefix}.socialInsuranceEmployeeRate`,
        0,
        50,
      ),
      socialInsuranceEmployerRate: assertNumberInRange(
        raw.socialInsuranceEmployerRate,
        `${prefix}.socialInsuranceEmployerRate`,
        0,
        50,
      ),
      socialInsuranceBaseMode: socialInsuranceBaseMode as
        | 'COMPENSATION_SI_SALARY'
        | 'BASE_SALARY'
        | 'FIXED_AMOUNT',
      socialInsuranceFixedBase: assertNumberInRange(
        raw.socialInsuranceFixedBase,
        `${prefix}.socialInsuranceFixedBase`,
        0,
        1_000_000_000,
      ),
      socialInsuranceApplyProbation: assertBoolean(
        raw.socialInsuranceApplyProbation,
        `${prefix}.socialInsuranceApplyProbation`,
      ),
      socialInsuranceMinMonthlyHours: assertNullableNumberInRange(
        raw.socialInsuranceMinMonthlyHours,
        `${prefix}.socialInsuranceMinMonthlyHours`,
        0,
        744,
      ),
      latePenaltyMode: latePenaltyMode as 'PER_MINUTE' | 'FIXED_PER_OCCURRENCE',
      latePenaltyAmount: assertNumberInRange(
        raw.latePenaltyAmount,
        `${prefix}.latePenaltyAmount`,
        0,
        1_000_000_000,
      ),
      latePenaltyMaxPerShift: assertNullableNumberInRange(
        raw.latePenaltyMaxPerShift,
        `${prefix}.latePenaltyMaxPerShift`,
        0,
        1_000_000_000,
      ),
      earlyLeavePenaltyMode: earlyLeavePenaltyMode as
        | 'PER_MINUTE'
        | 'FIXED_PER_OCCURRENCE',
      earlyLeavePenaltyAmount: assertNumberInRange(
        raw.earlyLeavePenaltyAmount,
        `${prefix}.earlyLeavePenaltyAmount`,
        0,
        1_000_000_000,
      ),
      earlyLeavePenaltyMaxPerShift: assertNullableNumberInRange(
        raw.earlyLeavePenaltyMaxPerShift,
        `${prefix}.earlyLeavePenaltyMaxPerShift`,
        0,
        1_000_000_000,
      ),
      missingPunchPenalty: assertNumberInRange(
        raw.missingPunchPenalty,
        `${prefix}.missingPunchPenalty`,
        0,
        1_000_000_000,
      ),
      freeMissingPunchesPerMonth: assertIntInRange(
        raw.freeMissingPunchesPerMonth,
        `${prefix}.freeMissingPunchesPerMonth`,
        0,
        31,
      ),
    };
  }

  private validateHolidaysSection(raw: unknown): HolidayBackupItemDto[] {
    if (!Array.isArray(raw)) {
      throw new BadRequestException('Nhóm cấu hình holidays phải là một mảng');
    }
    if (raw.length > 500) {
      throw new BadRequestException('Danh sách ngày nghỉ lễ vượt quá giới hạn 500 mục');
    }
    const seenDates = new Set<string>();
    const items: HolidayBackupItemDto[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      const entry = raw[i];
      if (!isPlainObject(entry)) {
        throw new BadRequestException(`holidays[${i}] phải là đối tượng JSON`);
      }
      const parsed = parseStrictIsoDate(entry.date, `holidays[${i}].date`);
      if (entry.year !== undefined) {
        const year = assertIntInRange(entry.year, `holidays[${i}].year`, 2000, 2100);
        if (year !== parsed.year) {
          throw new BadRequestException(
            `holidays[${i}].year (${year}) không khớp với ngày ${parsed.iso}`,
          );
        }
      }
      if (seenDates.has(parsed.iso)) {
        throw new BadRequestException(
          `Ngày nghỉ lễ ${parsed.iso} bị trùng lặp trong tệp cấu hình`,
        );
      }
      seenDates.add(parsed.iso);

      items.push({
        date: parsed.iso,
        year: parsed.year,
        name: assertRequiredString(entry.name, `holidays[${i}].name`, 120),
        isRecurringAnnual: assertBoolean(
          entry.isRecurringAnnual,
          `holidays[${i}].isRecurringAnnual`,
        ),
        isPaidForFullTime: assertBoolean(
          entry.isPaidForFullTime,
          `holidays[${i}].isPaidForFullTime`,
        ),
        isPaidForPartTime: assertBoolean(
          entry.isPaidForPartTime,
          `holidays[${i}].isPaidForPartTime`,
        ),
        bonusPercent: assertNumberInRange(
          entry.bonusPercent,
          `holidays[${i}].bonusPercent`,
          0,
          1000,
        ),
        isActive: assertBoolean(entry.isActive, `holidays[${i}].isActive`),
        note: assertNullableString(entry.note, `holidays[${i}].note`, 250),
      });
    }
    return items;
  }

  private validateWorkSchedulesSection(raw: unknown): WorkScheduleBackupItemDto[] {
    if (!Array.isArray(raw)) {
      throw new BadRequestException('Nhóm cấu hình workSchedules phải là một mảng');
    }
    if (raw.length > 200) {
      throw new BadRequestException('Danh sách ca làm việc vượt quá giới hạn 200 mục');
    }
    const seenNames = new Set<string>();
    const items: WorkScheduleBackupItemDto[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      const entry = raw[i];
      if (!isPlainObject(entry)) {
        throw new BadRequestException(`workSchedules[${i}] phải là đối tượng JSON`);
      }
      const name = assertRequiredString(entry.name, `workSchedules[${i}].name`, 120);
      const lower = name.toLowerCase();
      if (seenNames.has(lower)) {
        throw new BadRequestException(
          `Ca làm việc "${name}" bị trùng lặp trong tệp cấu hình`,
        );
      }
      seenNames.add(lower);

      const startTime = assertRequiredString(
        entry.startTime,
        `workSchedules[${i}].startTime`,
        5,
      );
      const endTime = assertRequiredString(
        entry.endTime,
        `workSchedules[${i}].endTime`,
        5,
      );
      if (!HHMM_REGEX.test(startTime) || !HHMM_REGEX.test(endTime)) {
        throw new BadRequestException(
          `Giờ bắt đầu/kết thúc của ca "${name}" phải có định dạng HH:mm`,
        );
      }

      const secondStartTime = assertNullableString(
        entry.secondStartTime,
        `workSchedules[${i}].secondStartTime`,
        5,
      );
      const secondEndTime = assertNullableString(
        entry.secondEndTime,
        `workSchedules[${i}].secondEndTime`,
        5,
      );
      if (Boolean(secondStartTime) !== Boolean(secondEndTime)) {
        throw new BadRequestException(
          `Ca gãy "${name}" phải có đầy đủ cả giờ bắt đầu và kết thúc ca thứ hai`,
        );
      }
      if (
        secondStartTime &&
        secondEndTime &&
        (!HHMM_REGEX.test(secondStartTime) || !HHMM_REGEX.test(secondEndTime))
      ) {
        throw new BadRequestException(
          `Khung giờ thứ hai của ca "${name}" phải có định dạng HH:mm`,
        );
      }

      const rawOrder =
        entry.displayOrder !== undefined ? entry.displayOrder : entry.sortOrder;
      const displayOrder =
        rawOrder !== undefined
          ? assertIntInRange(rawOrder, `workSchedules[${i}].displayOrder`, 0, 10000)
          : i;

      items.push({
        name,
        startTime,
        endTime,
        secondStartTime,
        secondEndTime,
        displayOrder,
      });
    }
    return items;
  }

  private validateLeaveTypesSection(raw: unknown): LeaveTypeBackupItemDto[] {
    if (!Array.isArray(raw)) {
      throw new BadRequestException('Nhóm cấu hình leaveTypes phải là một mảng');
    }
    if (raw.length > 200) {
      throw new BadRequestException('Danh sách loại nghỉ phép vượt quá giới hạn 200 mục');
    }
    const seenNames = new Set<string>();
    const items: LeaveTypeBackupItemDto[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      const entry = raw[i];
      if (!isPlainObject(entry)) {
        throw new BadRequestException(`leaveTypes[${i}] phải là đối tượng JSON`);
      }
      const name = assertRequiredString(entry.name, `leaveTypes[${i}].name`, 120);
      const lower = name.toLowerCase();
      if (seenNames.has(lower)) {
        throw new BadRequestException(
          `Loại nghỉ phép "${name}" bị trùng lặp trong tệp cấu hình`,
        );
      }
      seenNames.add(lower);

      items.push({
        name,
        defaultQuota: assertIntInRange(
          entry.defaultQuota,
          `leaveTypes[${i}].defaultQuota`,
          0,
          365,
        ),
        requiresDoc: assertBoolean(entry.requiresDoc, `leaveTypes[${i}].requiresDoc`),
        isPaid: assertBoolean(entry.isPaid, `leaveTypes[${i}].isPaid`),
        isActive: assertBoolean(entry.isActive, `leaveTypes[${i}].isActive`),
        sortOrder:
          entry.sortOrder !== undefined
            ? assertIntInRange(entry.sortOrder, `leaveTypes[${i}].sortOrder`, 0, 10000)
            : i,
        description: assertNullableString(
          entry.description,
          `leaveTypes[${i}].description`,
          250,
        ),
      });
    }
    return items;
  }

  private validateRewardPenaltyReasonsSection(
    raw: unknown,
  ): RewardPenaltyReasonBackupItemDto[] {
    if (!Array.isArray(raw)) {
      throw new BadRequestException(
        'Nhóm cấu hình rewardPenaltyReasons phải là một mảng',
      );
    }
    if (raw.length > 500) {
      throw new BadRequestException(
        'Danh sách lý do thưởng phạt vượt quá giới hạn 500 mục',
      );
    }
    const seen = new Set<string>();
    const items: RewardPenaltyReasonBackupItemDto[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      const entry = raw[i];
      if (!isPlainObject(entry)) {
        throw new BadRequestException(
          `rewardPenaltyReasons[${i}] phải là đối tượng JSON`,
        );
      }
      const type = assertRequiredString(
        entry.type,
        `rewardPenaltyReasons[${i}].type`,
        32,
      ) as RewardPenaltyReasonBackupType;
      if (!VALID_RP_TYPES.has(type)) {
        throw new BadRequestException(
          `Loại lý do thưởng phạt "${type}" tại rewardPenaltyReasons[${i}] không hợp lệ`,
        );
      }
      const rawLabel = entry.label !== undefined ? entry.label : entry.name;
      const label = assertRequiredString(
        rawLabel,
        `rewardPenaltyReasons[${i}].label`,
        200,
      );
      const compositeKey = `${type}::${label.toLowerCase()}`;
      if (seen.has(compositeKey)) {
        throw new BadRequestException(
          `Lý do "${label}" (${type}) bị trùng lặp trong tệp cấu hình`,
        );
      }
      seen.add(compositeKey);

      items.push({
        type,
        label,
        isActive: assertBoolean(
          entry.isActive,
          `rewardPenaltyReasons[${i}].isActive`,
        ),
        sortOrder:
          entry.sortOrder !== undefined
            ? assertIntInRange(
                entry.sortOrder,
                `rewardPenaltyReasons[${i}].sortOrder`,
                0,
                10000,
              )
            : i,
      });
    }
    return items;
  }

  private validateSecuritySection(
    raw: unknown,
    current: SecurityConfigBackupDto,
  ): SecurityConfigBackupDto {
    if (!isPlainObject(raw)) {
      throw new BadRequestException('Nhóm cấu hình security phải là đối tượng JSON');
    }
    if (!isPlainObject(raw.sessionAndPasswordPolicy)) {
      throw new BadRequestException(
        'security.sessionAndPasswordPolicy phải là đối tượng JSON',
      );
    }
    if (!isPlainObject(raw.ipSecurity)) {
      throw new BadRequestException('security.ipSecurity phải là đối tượng JSON');
    }
    if (!Array.isArray(raw.ipAllowlistEntries)) {
      throw new BadRequestException(
        'security.ipAllowlistEntries phải là một mảng',
      );
    }
    if (raw.ipAllowlistEntries.length > 500) {
      throw new BadRequestException(
        'Danh sách trắng IP vượt quá giới hạn 500 mục',
      );
    }

    const sp = raw.sessionAndPasswordPolicy;
    const idleTimeoutMinutes = assertIntInRange(
      sp.idleTimeoutMinutes,
      'security.sessionAndPasswordPolicy.idleTimeoutMinutes',
      0,
      1440,
    );
    if (!isValidIdleTimeoutMinutes(idleTimeoutMinutes)) {
      throw new BadRequestException(
        'Thời gian tự đăng xuất khi không thao tác phải là 0 (tắt) hoặc từ 5 đến 1440 phút',
      );
    }

    const sessionAndPasswordPolicy: SecurityPolicyBackupDto = {
      accessTokenTtlMinutes: assertIntInRange(
        sp.accessTokenTtlMinutes,
        'security.sessionAndPasswordPolicy.accessTokenTtlMinutes',
        5,
        1440,
      ),
      refreshTokenTtlDays: assertIntInRange(
        sp.refreshTokenTtlDays,
        'security.sessionAndPasswordPolicy.refreshTokenTtlDays',
        1,
        90,
      ),
      idleTimeoutMinutes,
      maxConcurrentSessions: assertIntInRange(
        sp.maxConcurrentSessions,
        'security.sessionAndPasswordPolicy.maxConcurrentSessions',
        0,
        20,
      ),
      minLength: assertIntInRange(
        sp.minLength,
        'security.sessionAndPasswordPolicy.minLength',
        6,
        64,
      ),
      requireUppercase: assertBoolean(
        sp.requireUppercase,
        'security.sessionAndPasswordPolicy.requireUppercase',
      ),
      requireLowercase: assertBoolean(
        sp.requireLowercase,
        'security.sessionAndPasswordPolicy.requireLowercase',
      ),
      requireNumbers: assertBoolean(
        sp.requireNumbers,
        'security.sessionAndPasswordPolicy.requireNumbers',
      ),
      requireSpecialChars: assertBoolean(
        sp.requireSpecialChars,
        'security.sessionAndPasswordPolicy.requireSpecialChars',
      ),
      passwordMaxAgeDays: assertIntInRange(
        sp.passwordMaxAgeDays,
        'security.sessionAndPasswordPolicy.passwordMaxAgeDays',
        0,
        365,
      ),
      forceChangeOnFirstLogin: assertBoolean(
        sp.forceChangeOnFirstLogin,
        'security.sessionAndPasswordPolicy.forceChangeOnFirstLogin',
      ),
      forceChangeOnAdminReset: assertBoolean(
        sp.forceChangeOnAdminReset,
        'security.sessionAndPasswordPolicy.forceChangeOnAdminReset',
      ),
    };

    const ipSec = raw.ipSecurity;
    const ipSecurity = {
      allowlistOnly: assertBoolean(
        ipSec.allowlistOnly,
        'security.ipSecurity.allowlistOnly',
      ),
      autoUnblockMinutes: assertIntInRange(
        ipSec.autoUnblockMinutes,
        'security.ipSecurity.autoUnblockMinutes',
        5,
        10080,
      ),
      maxFailedAttempts:
        ipSec.maxFailedAttempts !== undefined
          ? assertIntInRange(
              ipSec.maxFailedAttempts,
              'security.ipSecurity.maxFailedAttempts',
              3,
              50,
            )
          : (current.ipSecurity.maxFailedAttempts ?? 5),
      failureWindowMinutes:
        ipSec.failureWindowMinutes !== undefined
          ? assertIntInRange(
              ipSec.failureWindowMinutes,
              'security.ipSecurity.failureWindowMinutes',
              5,
              1440,
            )
          : (current.ipSecurity.failureWindowMinutes ?? 60),
    };

    const seenCidrs = new Set<string>();
    const ipAllowlistEntries: IpAllowlistBackupEntryDto[] = [];
    for (let i = 0; i < raw.ipAllowlistEntries.length; i += 1) {
      const entry = raw.ipAllowlistEntries[i];
      if (!isPlainObject(entry)) {
        throw new BadRequestException(
          `security.ipAllowlistEntries[${i}] phải là đối tượng JSON`,
        );
      }
      const rawIp = assertRequiredString(
        entry.cidrOrIp,
        `security.ipAllowlistEntries[${i}].cidrOrIp`,
        64,
      );
      let normalizedCidr: string;
      try {
        normalizedCidr = parseIpOrCidr(rawIp).normalized;
      } catch (err) {
        if (err instanceof InvalidIpOrCidrError) {
          throw new BadRequestException(
            `security.ipAllowlistEntries[${i}]: ${err.message}`,
          );
        }
        throw err;
      }
      if (seenCidrs.has(normalizedCidr)) {
        throw new BadRequestException(
          `Địa chỉ IP/CIDR "${normalizedCidr}" bị trùng lặp trong tệp cấu hình`,
        );
      }
      seenCidrs.add(normalizedCidr);
      ipAllowlistEntries.push({
        cidrOrIp: normalizedCidr,
        note: assertNullableString(
          entry.note,
          `security.ipAllowlistEntries[${i}].note`,
          250,
        ),
      });
    }

    return {
      sessionAndPasswordPolicy,
      ipSecurity,
      ipAllowlistEntries,
    };
  }

  private validateNotificationsSection(
    raw: unknown,
    current: CurrentSystemSnapshot,
  ): NotificationsConfigBackupDto {
    if (!isPlainObject(raw)) {
      throw new BadRequestException(
        'Nhóm cấu hình notifications phải là đối tượng JSON',
      );
    }
    if (!isPlainObject(raw.channelSettings)) {
      throw new BadRequestException(
        'notifications.channelSettings phải là đối tượng JSON',
      );
    }
    if (!Array.isArray(raw.templates)) {
      throw new BadRequestException('notifications.templates phải là một mảng');
    }
    if (raw.templates.length > 50) {
      throw new BadRequestException(
        'Danh sách mẫu thông báo vượt quá giới hạn 50 mục',
      );
    }

    const ch = raw.channelSettings;
    const smtpHost = assertNullableString(
      ch.smtpHost,
      'notifications.channelSettings.smtpHost',
      180,
    );
    if (smtpHost && /[\s\r\n\0]/.test(smtpHost)) {
      throw new BadRequestException(
        'Địa chỉ máy chủ SMTP không được chứa khoảng trắng hoặc ký tự điều khiển',
      );
    }

    const channelSettings: NotificationChannelBackupDto = {
      inAppEnabled: assertBoolean(
        ch.inAppEnabled,
        'notifications.channelSettings.inAppEnabled',
      ),
      emailEnabled: assertBoolean(
        ch.emailEnabled,
        'notifications.channelSettings.emailEnabled',
      ),
      smtpHost,
      smtpPort: assertIntInRange(
        ch.smtpPort,
        'notifications.channelSettings.smtpPort',
        1,
        65535,
      ),
      smtpSecure: assertBoolean(
        ch.smtpSecure,
        'notifications.channelSettings.smtpSecure',
      ),
      smtpUser: assertNullableString(
        ch.smtpUser,
        'notifications.channelSettings.smtpUser',
        180,
      ),
      fromName: assertNullableString(
        ch.fromName,
        'notifications.channelSettings.fromName',
        120,
      ),
      fromEmail: assertNullableString(
        ch.fromEmail,
        'notifications.channelSettings.fromEmail',
        180,
        { lowercase: true, emailCheck: true },
      ),
      replyToEmail: assertNullableString(
        ch.replyToEmail,
        'notifications.channelSettings.replyToEmail',
        180,
        { lowercase: true, emailCheck: true },
      ),
    };

    const seenKeys = new Set<string>();
    const templates: NotificationTemplateBackupItemDto[] = [];
    for (let i = 0; i < raw.templates.length; i += 1) {
      const entry = raw.templates[i];
      if (!isPlainObject(entry)) {
        throw new BadRequestException(
          `notifications.templates[${i}] phải là đối tượng JSON`,
        );
      }
      const eventKey = assertRequiredString(
        entry.eventKey,
        `notifications.templates[${i}].eventKey`,
        64,
      ).toUpperCase();
      if (seenKeys.has(eventKey)) {
        throw new BadRequestException(
          `Mẫu thông báo "${eventKey}" bị trùng lặp trong tệp cấu hình`,
        );
      }
      seenKeys.add(eventKey);

      const meta = current.notificationTemplateMeta.get(eventKey);
      if (!meta) {
        throw new BadRequestException(
          `Mã sự kiện thông báo "${eventKey}" không tồn tại trong hệ thống`,
        );
      }

      const titleTemplate = assertRequiredString(
        entry.titleTemplate,
        `notifications.templates[${i}].titleTemplate`,
        250,
      );
      const bodyTemplate = assertRequiredString(
        entry.bodyTemplate,
        `notifications.templates[${i}].bodyTemplate`,
        4000,
      );
      const invalidVars = findInvalidTemplateVariables(
        [titleTemplate, bodyTemplate],
        meta.availableVariables,
      );
      if (invalidVars.length > 0) {
        throw new BadRequestException(
          `Mẫu thông báo "${eventKey}" chứa biến không hợp lệ: ${invalidVars.map((v) => `{{${v}}}`).join(', ')}`,
        );
      }

      templates.push({
        eventKey,
        inAppEnabled: assertBoolean(
          entry.inAppEnabled,
          `notifications.templates[${i}].inAppEnabled`,
        ),
        emailEnabled: assertBoolean(
          entry.emailEnabled,
          `notifications.templates[${i}].emailEnabled`,
        ),
        titleTemplate,
        bodyTemplate,
      });
    }

    return {
      channelSettings,
      templates,
    };
  }

  private validateIntegrationSection(raw: unknown): IntegrationConfigBackupDto {
    if (!isPlainObject(raw)) {
      throw new BadRequestException(
        'Nhóm cấu hình integration phải là đối tượng JSON',
      );
    }
    if (!Array.isArray(raw.kpiFields)) {
      throw new BadRequestException('integration.kpiFields phải là một mảng');
    }
    if (raw.kpiFields.length > 200) {
      throw new BadRequestException(
        'Danh sách trường KPI vượt quá giới hạn 200 mục',
      );
    }

    const seenKeys = new Set<string>();
    const kpiFields: IntegrationKpiFieldBackupItemDto[] = [];
    for (let i = 0; i < raw.kpiFields.length; i += 1) {
      const entry = raw.kpiFields[i];
      if (!isPlainObject(entry)) {
        throw new BadRequestException(
          `integration.kpiFields[${i}] phải là đối tượng JSON`,
        );
      }
      const key = assertRequiredString(
        entry.key,
        `integration.kpiFields[${i}].key`,
        64,
      );
      if (!KPI_KEY_REGEX.test(key)) {
        throw new BadRequestException(
          `Mã trường KPI "${key}" phải bắt đầu bằng chữ thường và chỉ gồm chữ cái, số hoặc dấu gạch dưới`,
        );
      }
      if (seenKeys.has(key)) {
        throw new BadRequestException(
          `Mã trường KPI "${key}" bị trùng lặp trong tệp cấu hình`,
        );
      }
      seenKeys.add(key);

      const fieldType = assertRequiredString(
        entry.fieldType,
        `integration.kpiFields[${i}].fieldType`,
        16,
      );
      if (!VALID_KPI_FIELD_TYPES.has(fieldType)) {
        throw new BadRequestException(
          `Kiểu trường KPI "${fieldType}" phải là NUMBER, TEXT hoặc BOOLEAN`,
        );
      }

      kpiFields.push({
        key,
        label: assertRequiredString(
          entry.label,
          `integration.kpiFields[${i}].label`,
          120,
        ),
        fieldType: fieldType as 'NUMBER' | 'TEXT' | 'BOOLEAN',
        required: assertBoolean(
          entry.required,
          `integration.kpiFields[${i}].required`,
        ),
        isActive:
          entry.isActive !== undefined
            ? assertBoolean(entry.isActive, `integration.kpiFields[${i}].isActive`)
            : true,
        sortOrder:
          entry.sortOrder !== undefined
            ? assertIntInRange(
                entry.sortOrder,
                `integration.kpiFields[${i}].sortOrder`,
                0,
                10000,
              )
            : i,
      });
    }

    return {
      integrationApiEnabled: assertBoolean(
        raw.integrationApiEnabled,
        'integration.integrationApiEnabled',
      ),
      integrationAllowedOrigins: validateOriginArray(
        raw.integrationAllowedOrigins,
        'integration.integrationAllowedOrigins',
        20,
        false,
      ),
      kpiFields,
    };
  }

  // ===========================================================================
  // Diff Helpers
  // ===========================================================================

  private computeSectionDiff(
    section: ConfigBackupSectionKey,
    current: SystemConfigBundleSections,
    incoming: Partial<SystemConfigBundleSections>,
    safety: {
      emailForcedDisabled: boolean;
      keepTargetStorageProvider: boolean;
      keepStrictAllowlistDisabled: boolean;
      autoAddAdminIp: string | null;
    },
  ): ImportConfigSectionDiffDto {
    const sampleChanges: ImportConfigChangeSampleDto[] = [];
    const pushSample = (path: string, before: unknown, after: unknown) => {
      if (sampleChanges.length < MAX_SAMPLE_CHANGES) {
        sampleChanges.push({ path, before, after });
      }
    };

    let changedFieldsCount = 0;
    let addedCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;

    const diffRecord = (
      prefix: string,
      curObj: Record<string, unknown>,
      nextObj: Record<string, unknown>,
    ) => {
      for (const key of Object.keys(nextObj)) {
        const curVal = curObj[key];
        const nextVal = nextObj[key];
        if (!valuesEqual(curVal, nextVal)) {
          changedFieldsCount += 1;
          updatedCount += 1;
          pushSample(`${prefix}.${key}`, curVal, nextVal);
        } else {
          unchangedCount += 1;
        }
      }
    };

    const diffCollection = <T extends Record<string, unknown>>(
      prefix: string,
      curList: T[],
      nextList: T[],
      keyFn: (item: T) => string,
      labelFn: (item: T) => string,
    ) => {
      const curMap = new Map(curList.map((item) => [keyFn(item), item]));
      for (const nextItem of nextList) {
        const k = keyFn(nextItem);
        const curItem = curMap.get(k);
        if (!curItem) {
          addedCount += 1;
          changedFieldsCount += 1;
          pushSample(`${prefix}[${labelFn(nextItem)}]`, null, nextItem);
          continue;
        }
        let itemChanged = false;
        for (const field of Object.keys(nextItem)) {
          if (!valuesEqual(curItem[field], nextItem[field])) {
            itemChanged = true;
            changedFieldsCount += 1;
            pushSample(
              `${prefix}[${labelFn(nextItem)}].${field}`,
              curItem[field],
              nextItem[field],
            );
          }
        }
        if (itemChanged) {
          updatedCount += 1;
        } else {
          unchangedCount += 1;
        }
      }
    };

    switch (section) {
      case 'company': {
        const nextCompany = { ...incoming.company! };
        if (safety.keepTargetStorageProvider) {
          nextCompany.storageProvider = current.company.storageProvider;
        }
        diffRecord(
          'company',
          current.company as unknown as Record<string, unknown>,
          nextCompany as unknown as Record<string, unknown>,
        );
        break;
      }
      case 'employmentPolicies': {
        diffRecord(
          'employmentPolicies.fullTime',
          current.employmentPolicies.fullTime as unknown as Record<string, unknown>,
          incoming.employmentPolicies!.fullTime as unknown as Record<string, unknown>,
        );
        diffRecord(
          'employmentPolicies.partTime',
          current.employmentPolicies.partTime as unknown as Record<string, unknown>,
          incoming.employmentPolicies!.partTime as unknown as Record<string, unknown>,
        );
        break;
      }
      case 'holidays': {
        diffCollection(
          'holidays',
          current.holidays as unknown as Array<Record<string, unknown>>,
          incoming.holidays! as unknown as Array<Record<string, unknown>>,
          (item) => String(item.date),
          (item) => String(item.date),
        );
        break;
      }
      case 'workSchedules': {
        diffCollection(
          'workSchedules',
          current.workSchedules as unknown as Array<Record<string, unknown>>,
          incoming.workSchedules! as unknown as Array<Record<string, unknown>>,
          (item) => String(item.name),
          (item) => String(item.name),
        );
        break;
      }
      case 'leaveTypes': {
        diffCollection(
          'leaveTypes',
          current.leaveTypes as unknown as Array<Record<string, unknown>>,
          incoming.leaveTypes! as unknown as Array<Record<string, unknown>>,
          (item) => String(item.name).trim().toLowerCase(),
          (item) => String(item.name),
        );
        break;
      }
      case 'rewardPenaltyReasons': {
        diffCollection(
          'rewardPenaltyReasons',
          current.rewardPenaltyReasons as unknown as Array<Record<string, unknown>>,
          incoming.rewardPenaltyReasons! as unknown as Array<Record<string, unknown>>,
          (item) => `${String(item.type)}::${String(item.label).trim().toLowerCase()}`,
          (item) => `${String(item.type)}:${String(item.label)}`,
        );
        break;
      }
      case 'security': {
        const nextSec = incoming.security!;
        diffRecord(
          'security.sessionAndPasswordPolicy',
          current.security.sessionAndPasswordPolicy as unknown as Record<
            string,
            unknown
          >,
          nextSec.sessionAndPasswordPolicy as unknown as Record<string, unknown>,
        );
        const effectiveIpSecurity = {
          ...nextSec.ipSecurity,
          allowlistOnly: safety.keepStrictAllowlistDisabled
            ? false
            : nextSec.ipSecurity.allowlistOnly,
        };
        diffRecord(
          'security.ipSecurity',
          current.security.ipSecurity as unknown as Record<string, unknown>,
          effectiveIpSecurity as unknown as Record<string, unknown>,
        );
        const effectiveAllowlist = [...nextSec.ipAllowlistEntries];
        if (
          safety.autoAddAdminIp &&
          !effectiveAllowlist.some((e) => e.cidrOrIp === safety.autoAddAdminIp)
        ) {
          effectiveAllowlist.push({
            cidrOrIp: safety.autoAddAdminIp,
            note: 'Tự động thêm khi khôi phục cấu hình để tránh tự khóa IP',
          });
        }
        diffCollection(
          'security.ipAllowlistEntries',
          current.security.ipAllowlistEntries as unknown as Array<
            Record<string, unknown>
          >,
          effectiveAllowlist as unknown as Array<Record<string, unknown>>,
          (item) => String(item.cidrOrIp),
          (item) => String(item.cidrOrIp),
        );
        break;
      }
      case 'notifications': {
        const nextNotif = incoming.notifications!;
        const effectiveChannelSettings = {
          ...nextNotif.channelSettings,
          emailEnabled: safety.emailForcedDisabled
            ? false
            : nextNotif.channelSettings.emailEnabled,
        };
        diffRecord(
          'notifications.channelSettings',
          current.notifications.channelSettings as unknown as Record<
            string,
            unknown
          >,
          effectiveChannelSettings as unknown as Record<string, unknown>,
        );
        diffCollection(
          'notifications.templates',
          current.notifications.templates as unknown as Array<
            Record<string, unknown>
          >,
          nextNotif.templates as unknown as Array<Record<string, unknown>>,
          (item) => String(item.eventKey),
          (item) => String(item.eventKey),
        );
        break;
      }
      case 'integration': {
        const nextInteg = incoming.integration!;
        diffRecord(
          'integration',
          {
            integrationApiEnabled: current.integration.integrationApiEnabled,
            integrationAllowedOrigins:
              current.integration.integrationAllowedOrigins,
          },
          {
            integrationApiEnabled: nextInteg.integrationApiEnabled,
            integrationAllowedOrigins: nextInteg.integrationAllowedOrigins,
          },
        );
        diffCollection(
          'integration.kpiFields',
          current.integration.kpiFields as unknown as Array<
            Record<string, unknown>
          >,
          nextInteg.kpiFields as unknown as Array<Record<string, unknown>>,
          (item) => String(item.key),
          (item) => String(item.key),
        );
        break;
      }
    }

    return {
      section,
      label: CONFIG_BACKUP_SECTION_LABELS[section],
      presentInBundle: true,
      selected: true,
      hasChanges: changedFieldsCount > 0,
      changedFieldsCount,
      addedCount,
      updatedCount,
      unchangedCount,
      sampleChanges,
    };
  }

  private toEmploymentPolicyDbPayload(
    branch: EmploymentPolicyBackupBranchDto,
    actorId?: string | null,
  ) {
    return {
      workUnitMode: branch.workUnitMode,
      standardHoursPerDay: new Prisma.Decimal(branch.standardHoursPerDay),
      minBillableMinutesPerShift: branch.minBillableMinutesPerShift,
      graceMode: branch.graceMode,
      graceExcessRule: branch.graceExcessRule,
      lateGraceMinutesPerShift: branch.lateGraceMinutesPerShift,
      earlyLeaveGraceMinutesPerShift: branch.earlyLeaveGraceMinutesPerShift,
      monthlyGracePoolMinutes: branch.monthlyGracePoolMinutes,
      monthlyGraceIncludesEarlyLeave: branch.monthlyGraceIncludesEarlyLeave,
      workRoundingStepMinutes: branch.workRoundingStepMinutes,
      workRoundingMode: branch.workRoundingMode,
      overtimeTriggerMinutes: branch.overtimeTriggerMinutes,
      weekdayOtMultiplier: new Prisma.Decimal(branch.weekdayOtMultiplier),
      weekendOtMultiplier: new Prisma.Decimal(branch.weekendOtMultiplier),
      holidayOtMultiplier: new Prisma.Decimal(branch.holidayOtMultiplier),
      roundingUnit: branch.roundingUnit,
      roundingMode: branch.roundingMode,
      probationRate: new Prisma.Decimal(branch.probationRate),
      probationAppliesToAllowances: branch.probationAppliesToAllowances,
      attendanceBonusAmount: new Prisma.Decimal(branch.attendanceBonusAmount),
      allowedOffDaysPerMonth: branch.allowedOffDaysPerMonth,
      minShiftRatioForAttendanceDay: new Prisma.Decimal(
        branch.minShiftRatioForAttendanceDay,
      ),
      minMonthlyHoursForBonus:
        branch.minMonthlyHoursForBonus === null
          ? null
          : new Prisma.Decimal(branch.minMonthlyHoursForBonus),
      noWeekendOffCondition: branch.noWeekendOffCondition,
      approvedLeaveOnScheduledWeekendLosesBonus:
        branch.approvedLeaveOnScheduledWeekendLosesBonus,
      socialInsuranceDefaultEnabled: branch.socialInsuranceDefaultEnabled,
      socialInsuranceEmployeeRate: new Prisma.Decimal(
        branch.socialInsuranceEmployeeRate,
      ),
      socialInsuranceEmployerRate: new Prisma.Decimal(
        branch.socialInsuranceEmployerRate,
      ),
      socialInsuranceBaseMode: branch.socialInsuranceBaseMode,
      socialInsuranceFixedBase: new Prisma.Decimal(
        branch.socialInsuranceFixedBase,
      ),
      socialInsuranceApplyProbation: branch.socialInsuranceApplyProbation,
      socialInsuranceMinMonthlyHours:
        branch.socialInsuranceMinMonthlyHours === null
          ? null
          : new Prisma.Decimal(branch.socialInsuranceMinMonthlyHours),
      latePenaltyMode: branch.latePenaltyMode,
      latePenaltyAmount: new Prisma.Decimal(branch.latePenaltyAmount),
      latePenaltyMaxPerShift:
        branch.latePenaltyMaxPerShift === null
          ? null
          : new Prisma.Decimal(branch.latePenaltyMaxPerShift),
      earlyLeavePenaltyMode: branch.earlyLeavePenaltyMode,
      earlyLeavePenaltyAmount: new Prisma.Decimal(
        branch.earlyLeavePenaltyAmount,
      ),
      earlyLeavePenaltyMaxPerShift:
        branch.earlyLeavePenaltyMaxPerShift === null
          ? null
          : new Prisma.Decimal(branch.earlyLeavePenaltyMaxPerShift),
      missingPunchPenalty: new Prisma.Decimal(branch.missingPunchPenalty),
      freeMissingPunchesPerMonth: branch.freeMissingPunchesPerMonth,
      updatedById: actorId ?? null,
    };
  }
}
