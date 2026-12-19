import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { AuditContext, AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { StorageService, type StorageObjectCategory } from '../../core/storage/storage.service';
import { CryptoService } from '../../core/crypto/crypto.service';
import { GoogleDriveStorageProvider } from '../../core/storage/google-drive-storage.provider';
import { StorageCleanupService } from '../../core/storage/storage-cleanup.service';
import {
  invalidateCompanyTimezoneCache,
  isValidIanaTimeZone,
  resolveSafeTimezone,
} from '../../common/utils/company-time';
import { invalidateEffectiveAttendanceCache } from '../attendance/effective-attendance.resolver';
import {
  invalidateTrustedOriginsCache,
  normalizeAndValidateOriginList,
} from '../../core/config/cors-origin';
import { PayslipSyncService } from '../payroll/payslips/payslip-sync.service';
import { Prisma } from '@nexus/database';
import {
  DEFAULT_STANDARD_WORK_WEEKDAYS,
  DEFAULT_WEEKEND_DAYS,
  serializeEmploymentTypePolicyRecord,
  type WorkRoundingStepMinutes,
} from '../payroll/payslips/attendance-policy.util';
import {
  COMPANY_PHONE_REGEX,
  COMPANY_TAX_CODE_REGEX,
  CreateBranchDto,
  CreateEmployeeBranchAssignmentDto,
  ReorderBranchesDto,
  UpdateAttendancePolicyDto,
  UpdateBranchDto,
  UpdateCompanySettingDto,
  UpdateEmploymentTypesDto,
  UpdateIntegrationSettingDto,
  UpdatePayrollSettingDto,
  UpdateStorageSettingDto,
} from './dto/company-setting.dto';
import {
  type AttendanceRuleBranchDto,
  type AttendanceRulesResponse,
  type CompanyHolidayDto,
  type CompanyHolidayListResponse,
  CopyHolidayYearDto,
  type CopyHolidayYearResponse,
  CreateCompanyHolidayDto,
  CUTOFF_MONTH_TARGETS,
  type CutoffMonthTargetValue,
  type TimesheetCutoffSettingsResponse,
  UpdateAttendanceRuleBranchDto,
  UpdateAttendanceRulesDto,
  UpdateCompanyHolidayDto,
  UpdateTimesheetCutoffSettingsDto,
  UpdateWorkCalendarDto,
  type WorkCalendarResponse,
} from './dto/settings-phase2.dto';

@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly crypto: CryptoService,
    private readonly googleDrive: GoogleDriveStorageProvider,
    private readonly storageCleanup: StorageCleanupService,
    @Optional() private readonly payslipSync?: PayslipSyncService,
  ) {}

  private async companyRecord() {
    return this.prisma.companySetting.upsert({
      where: { id: 'default' },
      update: {},
      create: { id: 'default' },
    });
  }

  private async companyResponse(record: Awaited<ReturnType<SettingsService['companyRecord']>>) {
    const {
      logoKey,
      shareImageKey,
      googleDriveOAuthClientSecretEnc: _googleDriveOAuthClientSecretEnc,
      googleDriveOAuthRefreshTokenEnc: _googleDriveOAuthRefreshTokenEnc,
      googleDriveOAuthStateHash: _googleDriveOAuthStateHash,
      googleDriveOAuthStateExpiresAt: _googleDriveOAuthStateExpiresAt,
      googleDriveConfigFingerprint: _googleDriveConfigFingerprint,
      ...safe
    } = record;
    return {
      ...safe,
      taxCode: safe.taxCode ?? null,
      address: safe.address ?? null,
      phone: safe.phone ?? null,
      email: safe.email ?? null,
      timezone: resolveSafeTimezone(record.timezone),
      showCompanyTaxOnPayslip: safe.showCompanyTaxOnPayslip ?? true,
      payslipFooterNote: safe.payslipFooterNote ?? null,
      logoUrl: logoKey ? await this.storage.presignedDownload(logoKey, 3600) : null,
      shareImageUrl: shareImageKey
        ? await this.storage.presignedDownload(shareImageKey, 604800)
        : null,
    };
  }

  async getCompany() {
    return this.companyResponse(await this.companyRecord());
  }

  async getBranding() {
    const setting = await this.companyRecord();
    return {
      companyName: setting.companyName,
      logoUrl: setting.logoKey ? await this.storage.presignedDownload(setting.logoKey, 3600) : null,
      shareImageUrl: setting.shareImageKey
        ? await this.storage.presignedDownload(setting.shareImageKey, 604800)
        : null,
    };
  }

  private hasAdminAccess(ctx: { actorRoles: string[]; isSuperAdmin?: boolean }): boolean {
    return Boolean(
      ctx.isSuperAdmin || ctx.actorRoles.some((role) => role.toLowerCase() === 'admin'),
    );
  }

  async getStorageSettings() {
    await this.companyRecord();
    const [setting] = await this.prisma.$queryRaw<
      Array<{
        storageProvider: string | null;
        googleDriveFolderId: string | null;
        googleDriveOAuthClientId: string | null;
        googleDriveOAuthClientSecretEnc: Uint8Array | null;
        googleDriveOAuthRefreshTokenEnc: Uint8Array | null;
        googleDriveOAuthEmail: string | null;
        googleDriveConnectionVerifiedAt: Date | null;
        auditRetentionDays: number | null;
      }>
    >`SELECT "storageProvider"::text AS "storageProvider", "googleDriveFolderId", "googleDriveOAuthClientId", "googleDriveOAuthClientSecretEnc", "googleDriveOAuthRefreshTokenEnc", "googleDriveOAuthEmail", "googleDriveConnectionVerifiedAt", "auditRetentionDays" FROM "company_settings" WHERE id = 'default' LIMIT 1`;
    const [databaseSize] = await this.prisma.$queryRaw<Array<{ bytes: bigint }>>`
      SELECT pg_database_size(current_database())::bigint AS bytes`;
    const environmentProvider = process.env.STORAGE_PROVIDER?.trim().toUpperCase();
    const effectiveProvider =
      setting?.storageProvider ??
      (environmentProvider === 'GOOGLE_DRIVE' ? 'GOOGLE_DRIVE' : 'MINIO');
    const connectionVerified = await this.googleDrive.isConfigured();
    const googleDriveNeedsReconnect = effectiveProvider === 'GOOGLE_DRIVE' && !connectionVerified;
    const googleDriveLastError =
      typeof this.googleDrive.getLastConnectionFailure === 'function'
        ? this.googleDrive.getLastConnectionFailure()
        : null;
    const pendingDriveSync =
      typeof this.storage.getPendingGoogleDriveSyncUsage === 'function'
        ? await this.storage.getPendingGoogleDriveSyncUsage()
        : undefined;
    return {
      storageProvider: effectiveProvider,
      googleDriveFolderId: setting?.googleDriveFolderId ?? '',
      googleDriveOAuthClientId: setting?.googleDriveOAuthClientId ?? '',
      oauthClientSecretConfigured: Boolean(setting?.googleDriveOAuthClientSecretEnc),
      oauthConnected: Boolean(setting?.googleDriveOAuthRefreshTokenEnc),
      googleDriveOAuthEmail: setting?.googleDriveOAuthEmail ?? null,
      oauthRedirectUri: this.googleDrive.oauthRedirectUri(),
      connectionVerified,
      connectionVerifiedAt: setting?.googleDriveConnectionVerifiedAt,
      googleDriveNeedsReconnect,
      fallbackActive: googleDriveNeedsReconnect,
      googleDriveLastError,
      auditRetentionDays: setting?.auditRetentionDays ?? 90,
      usage: {
        databaseBytes: Number(databaseSize?.bytes ?? 0),
        minio: await this.storage.getMinioStorageUsage(),
        ...(pendingDriveSync ? { pendingDriveSync } : {}),
        orphans: await this.storageCleanup.getOrphanInventory(),
      },
    };
  }

  async updateStorageSettings(dto: UpdateStorageSettingDto, ctx: AuditContext) {
    const before = await this.companyRecord();
    if (dto.auditRetentionDays !== undefined) {
      await this.prisma.companySetting.update({
        where: { id: 'default' },
        data: { auditRetentionDays: dto.auditRetentionDays },
      });
      this.storage.invalidateStorageSettingsCache?.();
      await this.audit.record({
        action: 'UPDATE',
        entity: 'StorageSettings',
        entityId: 'default',
        before: { auditRetentionDays: before.auditRetentionDays },
        after: { auditRetentionDays: dto.auditRetentionDays },
        ctx,
      });
    }
    return this.getStorageSettings();
  }

  async cleanupOrphanStorage(
    currentPassword: string,
    ctx: AuditContext & { actorId: string; actorRoles: string[]; isSuperAdmin?: boolean },
  ) {
    if (!this.hasAdminAccess(ctx)) {
      throw new ForbiddenException('Chỉ admin được dọn dẹp tệp mồ côi.');
    }
    const actor = await this.prisma.user.findFirst({
      where: { id: ctx.actorId, deletedAt: null, isActive: true },
      select: { passwordHash: true },
    });
    if (!actor || !(await argon2.verify(actor.passwordHash, currentPassword))) {
      throw new ForbiddenException('Mật khẩu xác nhận không đúng.');
    }

    const result = await this.storageCleanup.cleanupOrphanObjects(ctx.actorId);
    await this.audit.record({
      action: 'DELETE',
      entity: 'StorageOrphans',
      entityId: 'all-unreferenced',
      after: result,
      ctx,
    });
    return result;
  }

  async bulkDeleteOperationalData(
    dto: {
      fromDate: string;
      toDate: string;
      attendance?: boolean;
      schedules?: boolean;
      files?: boolean;
      currentPassword: string;
    },
    ctx: AuditContext & { actorId: string; actorRoles: string[]; isSuperAdmin?: boolean },
  ) {
    if (!this.hasAdminAccess(ctx)) {
      throw new ForbiddenException('Chỉ admin được xóa dữ liệu hàng loạt.');
    }
    const actor = await this.prisma.user.findFirst({
      where: { id: ctx.actorId, deletedAt: null, isActive: true },
      select: { passwordHash: true },
    });
    if (!actor || !(await argon2.verify(actor.passwordHash, dto.currentPassword))) {
      throw new ForbiddenException('Mật khẩu xác nhận không đúng.');
    }

    const selected = {
      attendance: dto.attendance ?? false,
      schedules: dto.schedules ?? false,
      files: dto.files ?? false,
    };
    if (!selected.attendance && !selected.schedules && !selected.files) {
      throw new BadRequestException('Hãy chọn ít nhất một loại dữ liệu cần xóa.');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dto.fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(dto.toDate)) {
      throw new BadRequestException('Khoảng ngày không hợp lệ.');
    }
    const fromDate = new Date(`${dto.fromDate}T00:00:00.000Z`);
    const toDate = new Date(`${dto.toDate}T00:00:00.000Z`);
    if (
      Number.isNaN(fromDate.getTime()) ||
      Number.isNaN(toDate.getTime()) ||
      fromDate.toISOString().slice(0, 10) !== dto.fromDate ||
      toDate.toISOString().slice(0, 10) !== dto.toDate ||
      fromDate > toDate
    ) {
      throw new BadRequestException('Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc.');
    }
    const workDate = { gte: fromDate, lte: toDate };
    const keys = new Set<string>();
    const counts = await this.prisma.$transaction(async (tx) => {
      if (selected.files) {
        const [attendances, sessions, corrections, leaves] = await Promise.all([
          tx.attendance.findMany({
            where: { workDate },
            select: {
              checkInPhotoUrl: true,
              checkOutPhotoUrl: true,
              approvalEvidencePhotoUrls: true,
            },
          }),
          tx.attendanceSession.findMany({
            where: { attendance: { is: { workDate } } },
            select: { checkInPhotoUrl: true, checkOutPhotoUrl: true },
          }),
          tx.attendanceCorrectionRequest.findMany({
            where: { workDate },
            select: { evidencePhotoUrl: true, evidencePhotoUrls: true },
          }),
          tx.leaveRequest.findMany({
            where: { startDate: { lte: toDate }, endDate: { gte: fromDate } },
            select: { documentUrl: true, evidencePhotoUrls: true },
          }),
        ]);
        attendances.forEach((item) =>
          [item.checkInPhotoUrl, item.checkOutPhotoUrl, ...item.approvalEvidencePhotoUrls].forEach(
            (key) => key && keys.add(key),
          ),
        );
        sessions.forEach((item) =>
          [item.checkInPhotoUrl, item.checkOutPhotoUrl].forEach((key) => key && keys.add(key)),
        );
        corrections.forEach((item) =>
          [item.evidencePhotoUrl, ...item.evidencePhotoUrls].forEach((key) => key && keys.add(key)),
        );
        leaves.forEach((item) =>
          [item.documentUrl, ...item.evidencePhotoUrls].forEach((key) => key && keys.add(key)),
        );

        await Promise.all([
          tx.attendance.updateMany({
            where: { workDate },
            data: { checkInPhotoUrl: null, checkOutPhotoUrl: null, approvalEvidencePhotoUrls: [] },
          }),
          tx.attendanceSession.updateMany({
            where: { attendance: { is: { workDate } } },
            data: { checkInPhotoUrl: null, checkOutPhotoUrl: null },
          }),
          tx.attendanceCorrectionRequest.updateMany({
            where: { workDate },
            data: { evidencePhotoUrl: null, evidencePhotoUrls: [] },
          }),
          tx.leaveRequest.updateMany({
            where: { startDate: { lte: toDate }, endDate: { gte: fromDate } },
            data: { documentUrl: null, evidencePhotoUrls: [] },
          }),
        ]);
      }

      const [attendance, corrections, schedules, overrides] = await Promise.all([
        selected.attendance
          ? tx.attendance.deleteMany({ where: { workDate } })
          : Promise.resolve({ count: 0 }),
        selected.attendance
          ? tx.attendanceCorrectionRequest.deleteMany({ where: { workDate } })
          : Promise.resolve({ count: 0 }),
        selected.schedules
          ? tx.employeeDailySchedule.deleteMany({ where: { workDate } })
          : Promise.resolve({ count: 0 }),
        selected.schedules
          ? tx.employeeScheduleOverride.deleteMany({ where: { workDate } })
          : Promise.resolve({ count: 0 }),
      ]);
      return {
        attendance: attendance.count,
        corrections: corrections.count,
        schedules: schedules.count,
        overrides: overrides.count,
      };
    });

    if (selected.attendance || selected.schedules) {
      invalidateEffectiveAttendanceCache();
    }
    const queuedFiles = [...keys].filter(
      (key) => !/^https?:\/\//i.test(key) && !key.startsWith('data:'),
    );
    await this.storageCleanup.enqueueMany(
      queuedFiles,
      `Admin range cleanup ${dto.fromDate}..${dto.toDate}`,
      ctx.actorId,
    );
    await this.audit.record({
      action: 'DELETE',
      entity: 'OperationalDataRange',
      entityId: `${dto.fromDate}..${dto.toDate}`,
      after: { ...counts, queuedFiles: queuedFiles.length, selected },
      ctx,
    });
    return {
      ...counts,
      queuedFiles: queuedFiles.length,
      fromDate: dto.fromDate,
      toDate: dto.toDate,
    };
  }

  async migrateStorageCategory(category: StorageObjectCategory, ctx: AuditContext) {
    if (category !== 'photos' && category !== 'documents') {
      throw new BadRequestException('Loại dữ liệu cần chuyển không hợp lệ.');
    }
    const report = await this.storage.migrateMinioToGoogleDrive({
      dryRun: false,
      deleteMinio: true,
      category,
      skipMinioPreferred: true,
    });
    await this.audit.record({
      action: 'UPDATE',
      entity: 'StorageMigration',
      entityId: category,
      after: {
        category,
        scanned: report.scanned,
        migrated: report.migrated,
        alreadyPresent: report.alreadyPresent,
        deletedFromMinio: report.deletedFromMinio,
        failures: report.failures.length,
      },
      ctx,
    });
    return report;
  }

  async updateGoogleDriveOAuthSettings(
    dto: { clientId: string; clientSecret?: string; folderId: string },
    ctx: AuditContext,
  ) {
    await this.companyRecord();
    const clientId = dto.clientId?.trim();
    const folderId = dto.folderId?.trim();
    const clientSecret = dto.clientSecret?.trim();
    if (!clientId || !folderId)
      throw new BadRequestException('OAuth Client ID và folder ID là bắt buộc.');
    const [before] = await this.prisma.$queryRaw<
      Array<{
        storageProvider: string | null;
        googleDriveOAuthClientId: string | null;
        googleDriveOAuthClientSecretEnc: Uint8Array | null;
      }>
    >`SELECT "storageProvider"::text AS "storageProvider", "googleDriveOAuthClientId", "googleDriveOAuthClientSecretEnc" FROM "company_settings" WHERE id = 'default' LIMIT 1`;
    if (
      !clientSecret &&
      (!before?.googleDriveOAuthClientSecretEnc || before.googleDriveOAuthClientId !== clientId)
    ) {
      throw new BadRequestException('Cần nhập OAuth Client Secret cho Client ID mới.');
    }
    const secretEnc = clientSecret
      ? this.crypto.encrypt(Buffer.from(clientSecret, 'utf8'))
      : Buffer.from(before!.googleDriveOAuthClientSecretEnc!);
    const clientChanged = before?.googleDriveOAuthClientId !== clientId || Boolean(clientSecret);
    await this.prisma.$executeRaw`
      UPDATE "company_settings"
      SET "googleDriveOAuthClientId" = ${clientId},
          "googleDriveOAuthClientSecretEnc" = ${secretEnc},
          "googleDriveOAuthRefreshTokenEnc" = CASE WHEN ${clientChanged} THEN NULL ELSE "googleDriveOAuthRefreshTokenEnc" END,
          "googleDriveOAuthEmail" = CASE WHEN ${clientChanged} THEN NULL ELSE "googleDriveOAuthEmail" END,
          "googleDriveFolderId" = ${folderId},
          "googleDriveOAuthStateHash" = NULL,
          "googleDriveOAuthStateExpiresAt" = NULL,
          "googleDriveConnectionVerifiedAt" = NULL,
          "googleDriveConfigFingerprint" = NULL,
          "storageProvider" = CASE WHEN "storageProvider" = 'GOOGLE_DRIVE'::"StorageProvider"
            THEN 'MINIO'::"StorageProvider" ELSE "storageProvider" END
      WHERE id = 'default'`;
    this.storage.invalidateStorageSettingsCache?.();
    await this.audit.record({
      action: 'UPDATE',
      entity: 'StorageSettings',
      entityId: 'default',
      before: { storageProvider: before?.storageProvider ?? 'MINIO' },
      after: {
        authMode: 'OAUTH',
        googleDriveFolderId: folderId,
        oauthClientUpdated: clientChanged,
      },
      ctx,
    });
    return this.getStorageSettings();
  }

  async startGoogleDriveOAuth() {
    await this.companyRecord();
    const state = randomBytes(32).toString('base64url');
    const stateHash = createHash('sha256').update(state).digest('hex');
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await this.prisma.$executeRaw`
      UPDATE "company_settings"
      SET "googleDriveOAuthStateHash" = ${stateHash},
          "googleDriveOAuthStateExpiresAt" = ${expiresAt}
      WHERE id = 'default'`;
    return {
      url: await this.googleDrive.createOAuthAuthorizationUrl(state),
      redirectUri: this.googleDrive.oauthRedirectUri(),
    };
  }

  async completeGoogleDriveOAuth(state: string, code: string) {
    if (!state || !code) throw new BadRequestException('Thiếu mã xác thực hoặc trạng thái OAuth.');
    const stateHash = createHash('sha256').update(state).digest('hex');
    const consumed = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE "company_settings"
      SET "googleDriveOAuthStateHash" = NULL,
          "googleDriveOAuthStateExpiresAt" = NULL
      WHERE id = 'default'
        AND "googleDriveOAuthStateHash" = ${stateHash}
        AND "googleDriveOAuthStateExpiresAt" > NOW()
      RETURNING id`;
    if (!consumed.length)
      throw new BadRequestException(
        'Liên kết OAuth đã hết hạn hoặc đã được sử dụng. Hãy bắt đầu kết nối lại.',
      );

    const { refreshToken, email } = await this.googleDrive.exchangeOAuthCode(code);
    const refreshTokenEnc = this.crypto.encrypt(Buffer.from(refreshToken, 'utf8'));
    await this.prisma.$executeRaw`
      UPDATE "company_settings"
      SET "googleDriveOAuthRefreshTokenEnc" = ${refreshTokenEnc},
          "googleDriveOAuthEmail" = ${email},
          "googleDriveConnectionVerifiedAt" = NULL,
          "googleDriveConfigFingerprint" = NULL
      WHERE id = 'default'`;
    this.storage.invalidateStorageSettingsCache?.();
    const result = await this.googleDrive.testConnection();
    await this.prisma.$executeRaw`
      UPDATE "company_settings"
      SET "googleDriveConnectionVerifiedAt" = ${new Date()},
          "googleDriveConfigFingerprint" = ${result.configFingerprint}
      WHERE id = 'default'`;
    this.storage.invalidateStorageSettingsCache?.();
    return { email, folderName: result.folderName };
  }

  async testGoogleDriveConnection(ctx: AuditContext) {
    const result = await this.googleDrive.testConnection();
    await this.prisma.$executeRaw`
      UPDATE "company_settings"
      SET "googleDriveConnectionVerifiedAt" = ${new Date()},
          "googleDriveConfigFingerprint" = ${result.configFingerprint}
      WHERE id = 'default'`;
    this.storage.invalidateStorageSettingsCache?.();
    await this.audit.record({
      action: 'UPDATE',
      entity: 'StorageSettings',
      entityId: 'default',
      after: { googleDriveConnectionVerified: true, folderName: result.folderName },
      ctx,
    });
    const { configFingerprint: _fingerprint, ...safeResult } = result;
    return safeResult;
  }

  async selectStorageProvider(provider: string, ctx: AuditContext) {
    const normalized = provider.trim().toUpperCase();
    if (normalized !== 'MINIO' && normalized !== 'GOOGLE_DRIVE') {
      throw new BadRequestException('Chế độ lưu trữ phải là MINIO hoặc GOOGLE_DRIVE.');
    }
    await this.companyRecord();
    const [before] = await this.prisma.$queryRaw<
      Array<{
        storageProvider: string | null;
        googleDriveConnectionVerifiedAt: Date | null;
        googleDriveConfigFingerprint: string | null;
      }>
    >`SELECT "storageProvider"::text AS "storageProvider", "googleDriveConnectionVerifiedAt", "googleDriveConfigFingerprint" FROM "company_settings" WHERE id = 'default' LIMIT 1`;
    let verifiedAt = before?.googleDriveConnectionVerifiedAt ?? null;
    let configFingerprint = before?.googleDriveConfigFingerprint ?? null;
    if (normalized === 'GOOGLE_DRIVE') {
      const result = await this.googleDrive.testConnection();
      verifiedAt = new Date();
      configFingerprint = result.configFingerprint;
    }
    await this.prisma.$executeRaw`
      UPDATE "company_settings"
      SET "storageProvider" = CASE WHEN ${normalized} = 'GOOGLE_DRIVE'
            THEN 'GOOGLE_DRIVE'::"StorageProvider" ELSE 'MINIO'::"StorageProvider" END,
          "googleDriveConnectionVerifiedAt" = ${verifiedAt},
          "googleDriveConfigFingerprint" = ${configFingerprint}
      WHERE id = 'default'`;
    this.storage.invalidateStorageSettingsCache?.();
    await this.audit.record({
      action: 'UPDATE',
      entity: 'StorageSettings',
      entityId: 'default',
      before: { storageProvider: before?.storageProvider ?? 'MINIO' },
      after: { storageProvider: normalized },
      ctx,
    });
    return this.getStorageSettings();
  }

  private normalizeOptionalNullableString(
    value: string | null | undefined,
    options: {
      fieldLabel: string;
      maxLength: number;
      lowercase?: boolean;
      pattern?: RegExp;
      patternMessage?: string;
      emailCheck?: boolean;
    },
  ): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'string') {
      throw new BadRequestException(`${options.fieldLabel} phải là chuỗi ký tự hợp lệ`);
    }
    const normalized = options.lowercase ? value.trim().toLowerCase() : value.trim();
    if (!normalized) return null;
    if (normalized.length > options.maxLength) {
      throw new BadRequestException(
        `${options.fieldLabel} không được vượt quá ${options.maxLength} ký tự`,
      );
    }
    if (options.pattern && !options.pattern.test(normalized)) {
      throw new BadRequestException(
        options.patternMessage ?? `${options.fieldLabel} không đúng định dạng`,
      );
    }
    if (options.emailCheck && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      throw new BadRequestException(`${options.fieldLabel} không đúng định dạng`);
    }
    return normalized;
  }

  async updateCompany(dto: UpdateCompanySettingDto, ctx: AuditContext) {
    const before = await this.companyRecord();
    const {
      logo,
      removeLogo,
      shareImage,
      removeShareImage,
      companyName,
      taxCode,
      address,
      phone,
      email,
      timezone,
      showCompanyTaxOnPayslip,
      payslipFooterNote,
      trustedWebOrigins,
      ...restSettingData
    } = dto;

    const normalizedData: Prisma.CompanySettingUpdateInput = {
      ...restSettingData,
      requireGps: true,
    };

    if (companyName !== undefined) {
      const trimmedName = typeof companyName === 'string' ? companyName.trim() : '';
      if (!trimmedName) {
        throw new BadRequestException('Tên công ty không được để trống');
      }
      if (trimmedName.length > 120) {
        throw new BadRequestException('Tên công ty không được vượt quá 120 ký tự');
      }
      normalizedData.companyName = trimmedName;
    }

    const normalizedTaxCode = this.normalizeOptionalNullableString(taxCode, {
      fieldLabel: 'Mã số thuế',
      maxLength: 32,
      pattern: COMPANY_TAX_CODE_REGEX,
      patternMessage:
        'Mã số thuế chỉ được chứa chữ cái, chữ số, dấu gạch ngang hoặc khoảng trắng (tối đa 32 ký tự)',
    });
    if (normalizedTaxCode !== undefined) {
      normalizedData.taxCode = normalizedTaxCode;
    }

    const normalizedAddress = this.normalizeOptionalNullableString(address, {
      fieldLabel: 'Địa chỉ công ty',
      maxLength: 300,
    });
    if (normalizedAddress !== undefined) {
      normalizedData.address = normalizedAddress;
    }

    const normalizedPhone = this.normalizeOptionalNullableString(phone, {
      fieldLabel: 'Số điện thoại',
      maxLength: 32,
      pattern: COMPANY_PHONE_REGEX,
      patternMessage:
        'Số điện thoại không hợp lệ (6-32 ký tự, chỉ gồm chữ số và +, -, (), ., khoảng trắng)',
    });
    if (normalizedPhone !== undefined) {
      normalizedData.phone = normalizedPhone;
    }

    const normalizedEmail = this.normalizeOptionalNullableString(email, {
      fieldLabel: 'Email công ty',
      maxLength: 120,
      lowercase: true,
      emailCheck: true,
    });
    if (normalizedEmail !== undefined) {
      normalizedData.email = normalizedEmail;
    }

    if (timezone !== undefined) {
      if (typeof timezone !== 'string' || !isValidIanaTimeZone(timezone)) {
        throw new BadRequestException(
          'Múi giờ (timezone) không thuộc danh sách IANA hợp lệ (ví dụ: Asia/Ho_Chi_Minh, Asia/Tokyo)',
        );
      }
      normalizedData.timezone = timezone.trim();
    }

    if (showCompanyTaxOnPayslip !== undefined) {
      normalizedData.showCompanyTaxOnPayslip = Boolean(showCompanyTaxOnPayslip);
    }

    const normalizedFooterNote = this.normalizeOptionalNullableString(payslipFooterNote, {
      fieldLabel: 'Ghi chú cuối phiếu lương',
      maxLength: 500,
    });
    if (normalizedFooterNote !== undefined) {
      normalizedData.payslipFooterNote = normalizedFooterNote;
    }

    if (trustedWebOrigins !== undefined) {
      normalizedData.trustedWebOrigins = normalizeAndValidateOriginList(trustedWebOrigins, {
        fieldLabel: 'Trusted Web Origins',
        maxItems: 20,
      });
    }

    const nextLogoKey = logo
      ? await this.storage.putBase64Image('company/brand', logo)
      : removeLogo
        ? null
        : before.logoKey;
    const nextShareImageKey = shareImage
      ? await this.storage.putBase64Image('company/share', shareImage)
      : removeShareImage
        ? null
        : before.shareImageKey;

    normalizedData.logoKey = nextLogoKey;
    normalizedData.shareImageKey = nextShareImageKey;

    const updated = await this.prisma.companySetting.update({
      where: { id: 'default' },
      data: normalizedData,
    });
    invalidateCompanyTimezoneCache();
    this.storage.invalidateStorageSettingsCache?.();
    if (trustedWebOrigins !== undefined) {
      invalidateTrustedOriginsCache();
    }
    if (timezone !== undefined) {
      invalidateEffectiveAttendanceCache();
    }
    if (nextLogoKey !== before.logoKey && before.logoKey) await this.storage.remove(before.logoKey);
    if (nextShareImageKey !== before.shareImageKey && before.shareImageKey)
      await this.storage.remove(before.shareImageKey);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'CompanySetting',
      entityId: updated.id,
      before: this.auditSnapshot(before),
      after: this.auditSnapshot(updated),
      ctx,
    });

    const beforeTimezone = resolveSafeTimezone(before.timezone);
    const afterTimezone = resolveSafeTimezone(updated.timezone);
    if (beforeTimezone !== afterTimezone && this.payslipSync) {
      try {
        await this.payslipSync.markAllDraftsDirty('company-timezone:update');
      } catch (error) {
        this.logger.warn(
          `SettingsService timezone payslip sync failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return this.companyResponse(updated);
  }

  async getAttendancePolicy() {
    await this.companyRecord();
    const [setting] = await this.prisma.$queryRaw<
      Array<{
        requireGps: boolean;
        livenessMode: string;
        faceMatchThreshold?: number;
        faceDuplicateThreshold: number;
        faceRecognitionEnabled: boolean;
        attendanceMovementSensitivity: number;
        attendancePhotoEnhancementEnabled: boolean;
        auditRetentionDays: number;
        rosterAutoGenerateEnabled: boolean;
        rosterGenerationDay: number;
        attendanceIncidentThreshold: number;
        retroactiveApprovalMaxDays: number;
      }>
    >`SELECT
      "requireGps",
      "livenessMode"::text AS "livenessMode",
      "faceMatchThreshold",
      "faceDuplicateThreshold",
      "faceRecognitionEnabled",
      "attendanceMovementSensitivity",
      "attendancePhotoEnhancementEnabled",
      "auditRetentionDays",
      "rosterAutoGenerateEnabled",
      "rosterGenerationDay",
      "attendanceIncidentThreshold",
      "retroactiveApprovalMaxDays"
    FROM "company_settings" WHERE id = 'default' LIMIT 1`;
    if (!setting) throw new NotFoundException('Company settings not found');
    return {
      ...setting,
      faceMatchThreshold: setting.faceMatchThreshold ?? 0.55,
      attendanceIncidentThreshold: setting.attendanceIncidentThreshold ?? 3,
      retroactiveApprovalMaxDays: setting.retroactiveApprovalMaxDays ?? 0,
    };
  }

  async updateAttendancePolicy(dto: UpdateAttendancePolicyDto, ctx: AuditContext) {
    if (
      dto.attendanceIncidentThreshold !== undefined &&
      (typeof dto.attendanceIncidentThreshold !== 'number' ||
        !Number.isInteger(dto.attendanceIncidentThreshold) ||
        dto.attendanceIncidentThreshold < 1 ||
        dto.attendanceIncidentThreshold > 20)
    ) {
      throw new BadRequestException('attendanceIncidentThreshold phải là số nguyên từ 1 đến 20');
    }
    if (
      dto.retroactiveApprovalMaxDays !== undefined &&
      (typeof dto.retroactiveApprovalMaxDays !== 'number' ||
        !Number.isInteger(dto.retroactiveApprovalMaxDays) ||
        dto.retroactiveApprovalMaxDays < 0 ||
        dto.retroactiveApprovalMaxDays > 365)
    ) {
      throw new BadRequestException('retroactiveApprovalMaxDays phải là số nguyên từ 0 đến 365');
    }
    const before = await this.getAttendancePolicy();
    const { attendancePhotoEnhancementEnabled, attendanceMovementSensitivity, ...policyDto } = dto;
    const updated = await this.prisma.$transaction(async (tx) => {
      const record = await tx.companySetting.update({
        where: { id: 'default' },
        data: { ...policyDto, requireGps: true },
      });
      if (attendanceMovementSensitivity !== undefined) {
        await tx.$executeRaw`UPDATE "company_settings"
          SET "attendanceMovementSensitivity" = ${attendanceMovementSensitivity}
          WHERE id = 'default'`;
      }
      if (attendancePhotoEnhancementEnabled !== undefined) {
        await tx.$executeRaw`UPDATE "company_settings"
          SET "attendancePhotoEnhancementEnabled" = ${attendancePhotoEnhancementEnabled}
          WHERE id = 'default'`;
      }
      return record;
    });
    const after = {
      ...this.attendancePolicySnapshot(updated),
      attendanceMovementSensitivity:
        attendanceMovementSensitivity ?? before.attendanceMovementSensitivity,
      attendancePhotoEnhancementEnabled:
        attendancePhotoEnhancementEnabled ?? before.attendancePhotoEnhancementEnabled,
    };
    await this.audit.record({
      action: 'UPDATE',
      entity: 'AttendancePolicy',
      entityId: updated.id,
      before,
      after,
      ctx,
    });
    return after;
  }

  async getEmploymentTypes() {
    await this.companyRecord();
    return this.prisma.companySetting.findUniqueOrThrow({
      where: { id: 'default' },
      select: { employmentTypes: true },
    });
  }

  async updateEmploymentTypes(dto: UpdateEmploymentTypesDto, ctx: AuditContext) {
    const before = await this.getEmploymentTypes();
    const updated = await this.prisma.companySetting.update({
      where: { id: 'default' },
      data: dto,
    });
    const after = { employmentTypes: updated.employmentTypes };
    await this.audit.record({
      action: 'UPDATE',
      entity: 'EmploymentTypeSetting',
      entityId: updated.id,
      before,
      after,
      ctx,
    });
    return after;
  }

  async getPayroll() {
    await this.companyRecord();
    const [setting, ftPolicy] = await Promise.all([
      this.prisma.companySetting.findUniqueOrThrow({
        where: { id: 'default' },
        select: {
          payrollMode: true,
          workUnitMode: true,
          payrollCutoffDay: true,
          timesheetStartDay: true,
          timesheetEndDay: true,
          latePenaltyPerMinute: true,
          missingPunchPenalty: true,
          overtimeTriggerMinutes: true,
          overtimeMultiplier: true,
        },
      }),
      this.prisma.employmentTypePolicy?.findUnique
        ? this.prisma.employmentTypePolicy.findUnique({
            where: { employmentType: 'FULL_TIME' },
            select: {
              workUnitMode: true,
              latePenaltyAmount: true,
              missingPunchPenalty: true,
              overtimeTriggerMinutes: true,
            },
          })
        : Promise.resolve(null),
    ]);
    return this.payrollSnapshot({
      ...setting,
      ...(ftPolicy
        ? {
            workUnitMode: ftPolicy.workUnitMode,
            latePenaltyPerMinute: ftPolicy.latePenaltyAmount,
            missingPunchPenalty: ftPolicy.missingPunchPenalty,
            overtimeTriggerMinutes: ftPolicy.overtimeTriggerMinutes,
          }
        : {}),
    });
  }

  async updatePayroll(dto: UpdatePayrollSettingDto, ctx: AuditContext) {
    const before = await this.getPayroll();
    const updated = await this.prisma.companySetting.update({
      where: { id: 'default' },
      data: dto,
    });
    // Keep FULL_TIME / PART_TIME policies synchronized when legacy /settings/payroll is called
    if (this.prisma.employmentTypePolicy?.updateMany) {
      try {
        if (dto.workUnitMode !== undefined) {
          await this.prisma.employmentTypePolicy.updateMany({
            where: { employmentType: 'FULL_TIME' },
            data: { workUnitMode: dto.workUnitMode },
          });
        }
        const sharedPolicyPatch: Record<string, unknown> = {};
        if (dto.overtimeTriggerMinutes !== undefined) {
          sharedPolicyPatch.overtimeTriggerMinutes = dto.overtimeTriggerMinutes;
        }
        if (dto.latePenaltyPerMinute !== undefined) {
          sharedPolicyPatch.latePenaltyMode = 'PER_MINUTE';
          sharedPolicyPatch.latePenaltyAmount = new Prisma.Decimal(dto.latePenaltyPerMinute);
        }
        if (dto.missingPunchPenalty !== undefined) {
          sharedPolicyPatch.missingPunchPenalty = new Prisma.Decimal(dto.missingPunchPenalty);
        }
        if (Object.keys(sharedPolicyPatch).length > 0) {
          await this.prisma.employmentTypePolicy.updateMany({
            data: sharedPolicyPatch,
          });
        }
      } catch (error) {
        this.logger.warn(
          `Sync legacy payroll update to employment_type_policies failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    const after = this.payrollSnapshot(updated);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'PayrollSetting',
      entityId: updated.id,
      before,
      after,
      ctx,
    });
    if (this.payslipSync) {
      try {
        await this.payslipSync.markAllDraftsDirty('company-settings:update-payroll');
      } catch (error) {
        this.logger.warn(
          `SettingsService payslip sync failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return after;
  }

  // ===========================================================================
  // Phase 2 Stage 1 — Attendance Rules (2 branches: FULL_TIME / PART_TIME)
  // ===========================================================================

  private async ensureEmploymentTypePolicies() {
    const [company, payroll] = await Promise.all([
      this.companyRecord(),
      this.prisma.payrollSettings.upsert({
        where: { id: 'default' },
        update: {},
        create: { id: 'default' },
      }),
    ]);

    const [fullTime, partTime] = await Promise.all([
      this.prisma.employmentTypePolicy.upsert({
        where: { employmentType: 'FULL_TIME' },
        update: {},
        create: {
          employmentType: 'FULL_TIME',
          workUnitMode: 'DAILY',
          standardHoursPerDay: payroll.defaultHoursPerWorkUnit,
          overtimeTriggerMinutes: company.overtimeTriggerMinutes,
          weekdayOtMultiplier: payroll.weekdayOtMultiplier,
          weekendOtMultiplier: payroll.weekendOtMultiplier,
          holidayOtMultiplier: payroll.holidayOtMultiplier,
          roundingUnit: payroll.roundingUnit,
          roundingMode: payroll.roundingMode,
          probationRate: payroll.probationRate,
          probationAppliesToAllowances: payroll.probationAppliesToAllowances,
          attendanceBonusAmount: payroll.fullTimeAttendanceBonus,
          allowedOffDaysPerMonth: payroll.fullTimeAllowedOffDays,
          minShiftRatioForAttendanceDay: payroll.fullTimeMinShiftRatioForAttendanceDay,
          noWeekendOffCondition: payroll.noWeekendOffCondition,
          approvedLeaveOnScheduledWeekendLosesBonus:
            payroll.approvedLeaveOnScheduledWeekendLosesBonus,
          socialInsuranceDefaultEnabled: true,
          socialInsuranceEmployeeRate: payroll.socialInsuranceRate,
          latePenaltyAmount: company.latePenaltyPerMinute,
          missingPunchPenalty: company.missingPunchPenalty,
        },
      }),
      this.prisma.employmentTypePolicy.upsert({
        where: { employmentType: 'PART_TIME' },
        update: {},
        create: {
          employmentType: 'PART_TIME',
          workUnitMode: 'HOURLY',
          standardHoursPerDay: payroll.partTimeStandardHoursPerDay,
          overtimeTriggerMinutes: company.overtimeTriggerMinutes,
          weekdayOtMultiplier: payroll.weekdayOtMultiplier,
          weekendOtMultiplier: payroll.weekendOtMultiplier,
          holidayOtMultiplier: payroll.holidayOtMultiplier,
          roundingUnit: payroll.roundingUnit,
          roundingMode: payroll.roundingMode,
          probationRate: payroll.probationRate,
          probationAppliesToAllowances: payroll.probationAppliesToAllowances,
          attendanceBonusAmount: payroll.partTimeAttendanceBonus,
          allowedOffDaysPerMonth: 0,
          minShiftRatioForAttendanceDay: 0.5,
          noWeekendOffCondition: payroll.noWeekendOffCondition,
          approvedLeaveOnScheduledWeekendLosesBonus:
            payroll.approvedLeaveOnScheduledWeekendLosesBonus,
          socialInsuranceDefaultEnabled: false,
          socialInsuranceEmployeeRate: payroll.socialInsuranceRate,
          latePenaltyAmount: company.latePenaltyPerMinute,
          missingPunchPenalty: company.missingPunchPenalty,
        },
      }),
    ]);

    return { company, fullTime, partTime };
  }

  private serializeAttendanceRuleBranch(row: Record<string, unknown>): AttendanceRuleBranchDto {
    const p = serializeEmploymentTypePolicyRecord(row);
    const validSteps = [0, 5, 10, 15, 30, 60] as const;
    const step = (
      validSteps.includes(p.workRoundingStepMinutes as WorkRoundingStepMinutes)
        ? p.workRoundingStepMinutes
        : 0
    ) as WorkRoundingStepMinutes;
    return {
      employmentType: p.employmentType,
      workUnitMode: p.workUnitMode,
      workUnitLabel: p.workUnitMode === 'HOURLY' ? 'giờ' : 'ngày',
      standardHoursPerDay: p.standardHoursPerDay,
      minBillableMinutesPerShift: p.minBillableMinutesPerShift,
      graceMode: p.graceMode,
      graceExcessRule: p.graceExcessRule,
      lateGraceMinutesPerShift: p.lateGraceMinutesPerShift,
      earlyLeaveGraceMinutesPerShift: p.earlyLeaveGraceMinutesPerShift,
      monthlyGracePoolMinutes: p.monthlyGracePoolMinutes,
      monthlyGraceIncludesEarlyLeave: p.monthlyGraceIncludesEarlyLeave,
      workRoundingStepMinutes: step,
      workRoundingMode: p.workRoundingMode,
      overtimeTriggerMinutes: p.overtimeTriggerMinutes,
    };
  }

  private buildAttendanceRuleBranchUpdateData(
    dto: UpdateAttendanceRuleBranchDto,
    actorId?: string | null,
  ): Prisma.EmploymentTypePolicyUpdateInput {
    const data: Prisma.EmploymentTypePolicyUpdateInput = {};
    if (dto.workUnitMode !== undefined) data.workUnitMode = dto.workUnitMode;
    if (dto.standardHoursPerDay !== undefined) {
      data.standardHoursPerDay = new Prisma.Decimal(dto.standardHoursPerDay);
    }
    if (dto.minBillableMinutesPerShift !== undefined) {
      data.minBillableMinutesPerShift = dto.minBillableMinutesPerShift;
    }
    if (dto.graceMode !== undefined) data.graceMode = dto.graceMode;
    if (dto.graceExcessRule !== undefined) data.graceExcessRule = dto.graceExcessRule;
    if (dto.lateGraceMinutesPerShift !== undefined) {
      data.lateGraceMinutesPerShift = dto.lateGraceMinutesPerShift;
    }
    if (dto.earlyLeaveGraceMinutesPerShift !== undefined) {
      data.earlyLeaveGraceMinutesPerShift = dto.earlyLeaveGraceMinutesPerShift;
    }
    if (dto.monthlyGracePoolMinutes !== undefined) {
      data.monthlyGracePoolMinutes = dto.monthlyGracePoolMinutes;
    }
    if (dto.monthlyGraceIncludesEarlyLeave !== undefined) {
      data.monthlyGraceIncludesEarlyLeave = dto.monthlyGraceIncludesEarlyLeave;
    }
    if (dto.workRoundingStepMinutes !== undefined) {
      data.workRoundingStepMinutes = dto.workRoundingStepMinutes;
    }
    if (dto.workRoundingMode !== undefined) {
      data.workRoundingMode = dto.workRoundingMode;
    }
    if (dto.overtimeTriggerMinutes !== undefined) {
      data.overtimeTriggerMinutes = dto.overtimeTriggerMinutes;
    }
    if (actorId) {
      data.updatedBy = { connect: { id: actorId } };
    }
    return data;
  }

  async getAttendanceRules(): Promise<AttendanceRulesResponse> {
    const { company, fullTime, partTime } = await this.ensureEmploymentTypePolicies();
    return {
      fullTime: this.serializeAttendanceRuleBranch(fullTime as unknown as Record<string, unknown>),
      partTime: this.serializeAttendanceRuleBranch(partTime as unknown as Record<string, unknown>),
      rosterAutoGenerateEnabled: company.rosterAutoGenerateEnabled,
      rosterGenerationDay: company.rosterGenerationDay,
    };
  }

  async updateAttendanceRules(
    dto: UpdateAttendanceRulesDto,
    ctx: AuditContext,
  ): Promise<AttendanceRulesResponse> {
    const before = await this.getAttendanceRules();

    await this.prisma.$transaction(async (tx) => {
      if (dto.fullTime) {
        const data = this.buildAttendanceRuleBranchUpdateData(dto.fullTime, ctx.actorId);
        if (Object.keys(data).length > 0) {
          await tx.employmentTypePolicy.update({
            where: { employmentType: 'FULL_TIME' },
            data,
          });
        }
      }

      if (dto.partTime) {
        const data = this.buildAttendanceRuleBranchUpdateData(dto.partTime, ctx.actorId);
        if (Object.keys(data).length > 0) {
          await tx.employmentTypePolicy.update({
            where: { employmentType: 'PART_TIME' },
            data,
          });
        }
      }

      const companyPatch: Prisma.CompanySettingUpdateInput = {};
      if (dto.rosterAutoGenerateEnabled !== undefined) {
        companyPatch.rosterAutoGenerateEnabled = dto.rosterAutoGenerateEnabled;
      }
      if (dto.rosterGenerationDay !== undefined) {
        companyPatch.rosterGenerationDay = dto.rosterGenerationDay;
      }
      if (dto.fullTime?.workUnitMode !== undefined) {
        companyPatch.workUnitMode = dto.fullTime.workUnitMode;
      }
      if (dto.fullTime?.overtimeTriggerMinutes !== undefined) {
        companyPatch.overtimeTriggerMinutes = dto.fullTime.overtimeTriggerMinutes;
      }
      if (Object.keys(companyPatch).length > 0) {
        await tx.companySetting.update({
          where: { id: 'default' },
          data: companyPatch,
        });
      }
    });

    const after = await this.getAttendanceRules();
    await this.audit.record({
      action: 'UPDATE',
      entity: 'AttendanceRuleSettings',
      entityId: 'default',
      before,
      after,
      ctx,
    });

    if (this.payslipSync) {
      try {
        await this.payslipSync.markAllDraftsDirty('attendance-rules:update');
      } catch (error) {
        this.logger.warn(
          `SettingsService payslip sync failed on attendance-rules: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return after;
  }

  // ===========================================================================
  // Phase 2 Stage 1 — Company Holidays & Work Calendar
  // ===========================================================================

  private parseStrictIsoDate(value: string): {
    date: Date;
    year: number;
    iso: string;
    month: string;
  } {
    const trimmed = value.trim();
    if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(trimmed)) {
      throw new BadRequestException('Ngày nghỉ lễ phải đúng định dạng YYYY-MM-DD');
    }
    const [year, month, day] = trimmed.split('-').map(Number);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() + 1 !== month ||
      parsed.getUTCDate() !== day
    ) {
      throw new BadRequestException(`Ngày nghỉ lễ "${trimmed}" không tồn tại trên lịch`);
    }
    return {
      date: parsed,
      year,
      iso: trimmed,
      month: trimmed.slice(0, 7),
    };
  }

  private serializeHoliday(row: {
    id: string;
    date: Date;
    year: number;
    name: string;
    isRecurringAnnual: boolean;
    isPaidForFullTime: boolean;
    isPaidForPartTime: boolean;
    bonusPercent: Prisma.Decimal | number | string;
    isActive: boolean;
    note: string | null;
    createdById: string | null;
    updatedById: string | null;
    createdAt: Date;
    updatedAt: Date;
  }): CompanyHolidayDto {
    return {
      id: row.id,
      date: row.date.toISOString().slice(0, 10),
      year: row.year,
      name: row.name,
      isRecurringAnnual: row.isRecurringAnnual,
      isPaidForFullTime: row.isPaidForFullTime,
      isPaidForPartTime: row.isPaidForPartTime,
      bonusPercent: Number(row.bonusPercent),
      isActive: row.isActive,
      note: row.note ?? null,
      createdById: row.createdById ?? null,
      updatedById: row.updatedById ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listHolidays(year?: number): Promise<CompanyHolidayListResponse> {
    const company = await this.companyRecord();
    const targetYear =
      year !== undefined && Number.isInteger(year) ? year : new Date().getUTCFullYear();
    const rows = await this.prisma.companyHoliday.findMany({
      where: { year: targetYear },
      orderBy: [{ date: 'asc' }],
    });
    return {
      year: targetYear,
      standardWorkWeekdays:
        Array.isArray(company.standardWorkWeekdays) && company.standardWorkWeekdays.length > 0
          ? company.standardWorkWeekdays
          : [...DEFAULT_STANDARD_WORK_WEEKDAYS],
      weekendDays: Array.isArray(company.weekendDays)
        ? company.weekendDays
        : [...DEFAULT_WEEKEND_DAYS],
      items: rows.map((row) => this.serializeHoliday(row)),
    };
  }

  async createHoliday(dto: CreateCompanyHolidayDto, ctx: AuditContext): Promise<CompanyHolidayDto> {
    const parsed = this.parseStrictIsoDate(dto.date);
    const existing = await this.prisma.companyHoliday.findUnique({
      where: { date: parsed.date },
      select: { id: true, name: true },
    });
    if (existing) {
      throw new ConflictException(`Ngày nghỉ lễ ${parsed.iso} đã tồn tại (${existing.name})`);
    }

    const created = await this.prisma.companyHoliday.create({
      data: {
        date: parsed.date,
        year: parsed.year,
        name: dto.name.trim(),
        isRecurringAnnual: dto.isRecurringAnnual ?? false,
        isPaidForFullTime: dto.isPaidForFullTime ?? true,
        isPaidForPartTime: dto.isPaidForPartTime ?? false,
        bonusPercent: new Prisma.Decimal(dto.bonusPercent ?? 200),
        isActive: dto.isActive ?? true,
        note: dto.note ?? null,
        createdById: ctx.actorId ?? null,
        updatedById: ctx.actorId ?? null,
      },
    });

    const serialized = this.serializeHoliday(created);
    await this.audit.record({
      action: 'CREATE',
      entity: 'CompanyHoliday',
      entityId: created.id,
      after: serialized,
      ctx,
    });
    await this.markDraftMonthsDirty([parsed.month], 'company-holiday:create');
    return serialized;
  }

  async updateHoliday(
    id: string,
    dto: UpdateCompanyHolidayDto,
    ctx: AuditContext,
  ): Promise<CompanyHolidayDto> {
    const existing = await this.prisma.companyHoliday.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy ngày nghỉ lễ');
    }

    const oldIso = existing.date.toISOString().slice(0, 10);
    const oldMonth = oldIso.slice(0, 7);
    const parsedNew = dto.date !== undefined ? this.parseStrictIsoDate(dto.date) : null;

    if (parsedNew && parsedNew.iso !== oldIso) {
      const conflict = await this.prisma.companyHoliday.findUnique({
        where: { date: parsedNew.date },
        select: { id: true, name: true },
      });
      if (conflict && conflict.id !== id) {
        throw new ConflictException(`Ngày nghỉ lễ ${parsedNew.iso} đã tồn tại (${conflict.name})`);
      }
    }

    const before = this.serializeHoliday(existing);
    const updated = await this.prisma.companyHoliday.update({
      where: { id },
      data: {
        ...(parsedNew ? { date: parsedNew.date, year: parsedNew.year } : {}),
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.isRecurringAnnual !== undefined
          ? { isRecurringAnnual: dto.isRecurringAnnual }
          : {}),
        ...(dto.isPaidForFullTime !== undefined
          ? { isPaidForFullTime: dto.isPaidForFullTime }
          : {}),
        ...(dto.isPaidForPartTime !== undefined
          ? { isPaidForPartTime: dto.isPaidForPartTime }
          : {}),
        ...(dto.bonusPercent !== undefined
          ? { bonusPercent: new Prisma.Decimal(dto.bonusPercent) }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.note !== undefined ? { note: dto.note } : {}),
        updatedById: ctx.actorId ?? null,
      },
    });

    const after = this.serializeHoliday(updated);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'CompanyHoliday',
      entityId: updated.id,
      before,
      after,
      ctx,
    });
    const affectedMonths = [
      oldMonth,
      ...(parsedNew && parsedNew.month !== oldMonth ? [parsedNew.month] : []),
    ];
    await this.markDraftMonthsDirty(affectedMonths, 'company-holiday:update');
    return after;
  }

  async deleteHoliday(id: string, ctx: AuditContext) {
    const existing = await this.prisma.companyHoliday.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy ngày nghỉ lễ');
    }
    const before = this.serializeHoliday(existing);
    await this.prisma.companyHoliday.delete({ where: { id } });

    await this.audit.record({
      action: 'DELETE',
      entity: 'CompanyHoliday',
      entityId: id,
      before,
      ctx,
    });
    await this.markDraftMonthsDirty([before.date.slice(0, 7)], 'company-holiday:delete');
    return { success: true, id };
  }

  async copyHolidaysYear(
    dto: CopyHolidayYearDto,
    ctx: AuditContext,
  ): Promise<CopyHolidayYearResponse> {
    if (dto.fromYear === dto.toYear) {
      throw new BadRequestException('Năm đích phải khác năm nguồn');
    }
    const sourceRows = await this.prisma.companyHoliday.findMany({
      where: { year: dto.fromYear, isRecurringAnnual: true },
      orderBy: [{ date: 'asc' }],
    });

    const existingTargetRows = await this.prisma.companyHoliday.findMany({
      where: { year: dto.toYear },
      select: { date: true },
    });
    const existingDates = new Set(
      existingTargetRows.map((row) => row.date.toISOString().slice(0, 10)),
    );

    const copiedItems: CompanyHolidayDto[] = [];
    const affectedMonths = new Set<string>();
    let skippedCount = 0;

    for (const src of sourceRows) {
      const mmdd = src.date.toISOString().slice(5, 10);
      const targetIso = `${dto.toYear}-${mmdd}`;
      const [y, m, d] = targetIso.split('-').map(Number);
      const probe = new Date(Date.UTC(y, m - 1, d));
      // Safely skip invalid leap-year date (e.g. 02-29 copied to non-leap year)
      if (
        probe.getUTCFullYear() !== y ||
        probe.getUTCMonth() + 1 !== m ||
        probe.getUTCDate() !== d
      ) {
        skippedCount += 1;
        continue;
      }
      if (existingDates.has(targetIso)) {
        skippedCount += 1;
        continue;
      }

      const created = await this.prisma.companyHoliday.create({
        data: {
          date: probe,
          year: dto.toYear,
          name: src.name,
          isRecurringAnnual: true,
          isPaidForFullTime: src.isPaidForFullTime,
          isPaidForPartTime: src.isPaidForPartTime,
          bonusPercent: src.bonusPercent,
          isActive: src.isActive,
          note: src.note,
          createdById: ctx.actorId ?? null,
          updatedById: ctx.actorId ?? null,
        },
      });
      existingDates.add(targetIso);
      affectedMonths.add(targetIso.slice(0, 7));
      copiedItems.push(this.serializeHoliday(created));
    }

    const result: CopyHolidayYearResponse = {
      fromYear: dto.fromYear,
      toYear: dto.toYear,
      copiedCount: copiedItems.length,
      skippedCount,
      items: copiedItems,
    };

    await this.audit.record({
      action: 'CREATE',
      entity: 'CompanyHoliday',
      entityId: `copy:${dto.fromYear}->${dto.toYear}`,
      after: {
        fromYear: dto.fromYear,
        toYear: dto.toYear,
        copiedCount: copiedItems.length,
        skippedCount,
      },
      ctx,
    });
    if (affectedMonths.size > 0) {
      await this.markDraftMonthsDirty([...affectedMonths], 'company-holiday:copy-year');
    }
    return result;
  }

  async getWorkCalendar(): Promise<WorkCalendarResponse> {
    const company = await this.companyRecord();
    return {
      standardWorkWeekdays:
        Array.isArray(company.standardWorkWeekdays) && company.standardWorkWeekdays.length > 0
          ? [...company.standardWorkWeekdays].sort((a, b) => a - b)
          : [...DEFAULT_STANDARD_WORK_WEEKDAYS],
      weekendDays: Array.isArray(company.weekendDays)
        ? [...company.weekendDays].sort((a, b) => a - b)
        : [...DEFAULT_WEEKEND_DAYS],
    };
  }

  async updateWorkCalendar(
    dto: UpdateWorkCalendarDto,
    ctx: AuditContext,
  ): Promise<WorkCalendarResponse> {
    const before = await this.getWorkCalendar();
    const data: Prisma.CompanySettingUpdateInput = {};
    if (dto.standardWorkWeekdays !== undefined) {
      const normalized = [...new Set(dto.standardWorkWeekdays)].sort((a, b) => a - b);
      if (normalized.length === 0) {
        throw new BadRequestException('standardWorkWeekdays phải có ít nhất 1 ngày trong tuần');
      }
      data.standardWorkWeekdays = normalized;
    }
    if (dto.weekendDays !== undefined) {
      data.weekendDays = [...new Set(dto.weekendDays)].sort((a, b) => a - b);
    }

    if (Object.keys(data).length > 0) {
      await this.prisma.companySetting.update({
        where: { id: 'default' },
        data,
      });
    }

    const after = await this.getWorkCalendar();
    await this.audit.record({
      action: 'UPDATE',
      entity: 'WorkCalendarSetting',
      entityId: 'default',
      before,
      after,
      ctx,
    });
    if (this.payslipSync) {
      try {
        await this.payslipSync.markAllDraftsDirty('work-calendar:update');
      } catch (error) {
        this.logger.warn(
          `SettingsService payslip sync failed on work-calendar: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return after;
  }

  // ===========================================================================
  // Phase 2 Stage 5 — Timesheet Cutoff Settings (Remind Only, Never Auto-Lock)
  // ===========================================================================

  private serializeTimesheetCutoff(
    company: Awaited<ReturnType<SettingsService['companyRecord']>>,
  ): TimesheetCutoffSettingsResponse {
    const cutoffTarget: CutoffMonthTargetValue =
      company.timesheetCutoffTarget === 'SAME_MONTH' ? 'SAME_MONTH' : 'NEXT_MONTH';
    const updatedAt =
      company.updatedAt instanceof Date
        ? company.updatedAt.toISOString()
        : typeof company.updatedAt === 'string' && company.updatedAt
          ? company.updatedAt
          : new Date().toISOString();

    return {
      cutoffDay: company.timesheetCutoffDay ?? 2,
      cutoffTarget,
      remindEnabled: company.timesheetRemindEnabled ?? true,
      remindDaysBefore: company.timesheetRemindDaysBefore ?? 2,
      overdueRemindEnabled: company.timesheetOverdueRemindEnabled ?? true,
      attendanceIncidentThreshold: company.attendanceIncidentThreshold ?? 3,
      retroactiveApprovalMaxDays: company.retroactiveApprovalMaxDays ?? 0,
      timezone: resolveSafeTimezone(company.timezone),
      updatedAt,
    };
  }

  private validateTimesheetCutoffDto(dto: UpdateTimesheetCutoffSettingsDto) {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException('Dữ liệu cập nhật cài đặt hạn chốt công không hợp lệ');
    }
    if (
      dto.cutoffDay !== undefined &&
      (typeof dto.cutoffDay !== 'number' ||
        !Number.isInteger(dto.cutoffDay) ||
        dto.cutoffDay < 1 ||
        dto.cutoffDay > 28)
    ) {
      throw new BadRequestException('cutoffDay phải là số nguyên từ 1 đến 28');
    }
    if (dto.cutoffTarget !== undefined && !CUTOFF_MONTH_TARGETS.includes(dto.cutoffTarget)) {
      throw new BadRequestException('cutoffTarget phải là SAME_MONTH hoặc NEXT_MONTH');
    }
    if (dto.remindEnabled !== undefined && typeof dto.remindEnabled !== 'boolean') {
      throw new BadRequestException('remindEnabled phải là kiểu boolean');
    }
    if (
      dto.remindDaysBefore !== undefined &&
      (typeof dto.remindDaysBefore !== 'number' ||
        !Number.isInteger(dto.remindDaysBefore) ||
        dto.remindDaysBefore < 0 ||
        dto.remindDaysBefore > 14)
    ) {
      throw new BadRequestException('remindDaysBefore phải là số nguyên từ 0 đến 14');
    }
    if (dto.overdueRemindEnabled !== undefined && typeof dto.overdueRemindEnabled !== 'boolean') {
      throw new BadRequestException('overdueRemindEnabled phải là kiểu boolean');
    }
    if (
      dto.attendanceIncidentThreshold !== undefined &&
      (typeof dto.attendanceIncidentThreshold !== 'number' ||
        !Number.isInteger(dto.attendanceIncidentThreshold) ||
        dto.attendanceIncidentThreshold < 1 ||
        dto.attendanceIncidentThreshold > 20)
    ) {
      throw new BadRequestException('attendanceIncidentThreshold phải là số nguyên từ 1 đến 20');
    }
    if (
      dto.retroactiveApprovalMaxDays !== undefined &&
      (typeof dto.retroactiveApprovalMaxDays !== 'number' ||
        !Number.isInteger(dto.retroactiveApprovalMaxDays) ||
        dto.retroactiveApprovalMaxDays < 0 ||
        dto.retroactiveApprovalMaxDays > 365)
    ) {
      throw new BadRequestException('retroactiveApprovalMaxDays phải là số nguyên từ 0 đến 365');
    }
  }

  async getTimesheetCutoff(): Promise<TimesheetCutoffSettingsResponse> {
    const company = await this.companyRecord();
    return this.serializeTimesheetCutoff(company);
  }

  async updateTimesheetCutoff(
    dto: UpdateTimesheetCutoffSettingsDto,
    ctx: AuditContext,
  ): Promise<TimesheetCutoffSettingsResponse> {
    this.validateTimesheetCutoffDto(dto);
    const company = await this.companyRecord();
    const before = this.serializeTimesheetCutoff(company);

    const data: Prisma.CompanySettingUpdateInput = {};
    let changed = false;

    if (dto.cutoffDay !== undefined && dto.cutoffDay !== before.cutoffDay) {
      data.timesheetCutoffDay = dto.cutoffDay;
      changed = true;
    }
    if (dto.cutoffTarget !== undefined && dto.cutoffTarget !== before.cutoffTarget) {
      data.timesheetCutoffTarget = dto.cutoffTarget;
      changed = true;
    }
    if (dto.remindEnabled !== undefined && dto.remindEnabled !== before.remindEnabled) {
      data.timesheetRemindEnabled = dto.remindEnabled;
      changed = true;
    }
    if (dto.remindDaysBefore !== undefined && dto.remindDaysBefore !== before.remindDaysBefore) {
      data.timesheetRemindDaysBefore = dto.remindDaysBefore;
      changed = true;
    }
    if (
      dto.overdueRemindEnabled !== undefined &&
      dto.overdueRemindEnabled !== before.overdueRemindEnabled
    ) {
      data.timesheetOverdueRemindEnabled = dto.overdueRemindEnabled;
      changed = true;
    }
    if (
      dto.attendanceIncidentThreshold !== undefined &&
      dto.attendanceIncidentThreshold !== before.attendanceIncidentThreshold
    ) {
      data.attendanceIncidentThreshold = dto.attendanceIncidentThreshold;
      changed = true;
    }
    if (
      dto.retroactiveApprovalMaxDays !== undefined &&
      dto.retroactiveApprovalMaxDays !== before.retroactiveApprovalMaxDays
    ) {
      data.retroactiveApprovalMaxDays = dto.retroactiveApprovalMaxDays;
      changed = true;
    }

    if (!changed) {
      return before;
    }

    const updated = await this.prisma.companySetting.update({
      where: { id: 'default' },
      data,
    });
    const after = this.serializeTimesheetCutoff(updated);

    await this.audit.record({
      action: 'UPDATE',
      entity: 'TimesheetCutoffSettings',
      entityId: 'default',
      before,
      after,
      ctx,
    });

    return after;
  }

  private async markDraftMonthsDirty(months: string[], reason: string) {
    if (!this.payslipSync || months.length === 0) return;
    try {
      await this.payslipSync.markDraftsForMonths(months, reason);
    } catch (error) {
      this.logger.warn(
        `SettingsService payslip month sync failed (${reason}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async getIntegration() {
    await this.companyRecord();
    return this.prisma.companySetting.findUniqueOrThrow({
      where: { id: 'default' },
      select: {
        integrationApiEnabled: true,
        integrationAllowedOrigins: true,
        trustedWebOrigins: true,
      },
    });
  }

  async updateIntegration(dto: UpdateIntegrationSettingDto, ctx: AuditContext) {
    const before = await this.getIntegration();
    const data: Prisma.CompanySettingUpdateInput = {};

    if (dto.integrationApiEnabled !== undefined) {
      data.integrationApiEnabled = Boolean(dto.integrationApiEnabled);
    }
    if (dto.integrationAllowedOrigins !== undefined) {
      data.integrationAllowedOrigins = normalizeAndValidateOriginList(
        dto.integrationAllowedOrigins,
        { fieldLabel: 'Domain POS được phép', maxItems: 20 },
      );
    }
    if (dto.trustedWebOrigins !== undefined) {
      data.trustedWebOrigins = normalizeAndValidateOriginList(dto.trustedWebOrigins, {
        fieldLabel: 'Trusted Web Origins',
        maxItems: 20,
      });
    }

    const nextCandidate = {
      integrationApiEnabled:
        dto.integrationApiEnabled !== undefined
          ? Boolean(dto.integrationApiEnabled)
          : before.integrationApiEnabled,
      integrationAllowedOrigins:
        (data.integrationAllowedOrigins as string[] | undefined) ??
        before.integrationAllowedOrigins,
      trustedWebOrigins:
        (data.trustedWebOrigins as string[] | undefined) ?? before.trustedWebOrigins,
    };

    const arraysEqual = (a: string[], b: string[]) =>
      a.length === b.length && a.every((item, idx) => item === b[idx]);
    const hasChanges =
      nextCandidate.integrationApiEnabled !== before.integrationApiEnabled ||
      !arraysEqual(nextCandidate.integrationAllowedOrigins, before.integrationAllowedOrigins) ||
      !arraysEqual(nextCandidate.trustedWebOrigins, before.trustedWebOrigins);

    if (!hasChanges) {
      return before;
    }

    const updated = await this.prisma.companySetting.update({
      where: { id: 'default' },
      data,
    });
    invalidateTrustedOriginsCache();
    const after = this.integrationSnapshot(updated);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'IntegrationSetting',
      entityId: updated.id,
      before,
      after,
      ctx,
    });
    return after;
  }

  listBranches() {
    return this.prisma.branch.findMany({
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async createBranch(dto: CreateBranchDto, ctx: AuditContext) {
    const branch = await this.prisma.$transaction(async (tx) => {
      const last = await tx.branch.aggregate({ _max: { displayOrder: true } });
      const created = await tx.branch.create({
        data: { ...dto, displayOrder: (last._max.displayOrder ?? -1) + 1 },
      });
      await tx.branchLocation.create({
        data: {
          branchId: created.id,
          code: `${created.code}-MAIN`,
          name: `${created.name} - Điểm chính`,
          address: created.address,
          latitude: created.latitude,
          longitude: created.longitude,
          radiusMeters: created.radiusMeters,
          isActive: created.isActive,
        },
      });
      return created;
    });
    await this.audit.record({
      action: 'CREATE',
      entity: 'Branch',
      entityId: branch.id,
      after: branch,
      ctx,
    });
    return branch;
  }

  async reorderBranches(dto: ReorderBranchesDto, ctx: AuditContext) {
    const existing = await this.prisma.branch.findMany({ select: { id: true } });
    const existingIds = new Set(existing.map((branch) => branch.id));
    if (
      dto.branchIds.length !== existing.length ||
      dto.branchIds.some((id) => !existingIds.has(id))
    ) {
      throw new ConflictException('Danh sách sắp xếp chi nhánh không hợp lệ');
    }
    await this.prisma.$transaction(
      dto.branchIds.map((id, displayOrder) =>
        this.prisma.branch.update({ where: { id }, data: { displayOrder } }),
      ),
    );
    await this.audit.record({
      action: 'UPDATE',
      entity: 'BranchOrder',
      entityId: 'all',
      after: dto.branchIds,
      ctx,
    });
    return this.listBranches();
  }

  async updateBranch(id: string, dto: UpdateBranchDto, ctx: AuditContext) {
    const before = await this.prisma.branch.findUniqueOrThrow({
      where: { id },
    });
    const branch = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.branch.update({ where: { id }, data: dto });
      const primaryLocation = await tx.branchLocation.findFirst({
        where: { branchId: id },
        orderBy: { createdAt: 'asc' },
      });
      const locationData = {
        code: `${updated.code}-MAIN`,
        name: `${updated.name} - Điểm chấm`,
        address: updated.address,
        latitude: updated.latitude,
        longitude: updated.longitude,
        radiusMeters: updated.radiusMeters,
        isActive: updated.isActive,
        allowRemote: false,
      };
      if (primaryLocation) {
        await tx.branchLocation.update({
          where: { id: primaryLocation.id },
          data: locationData,
        });
        await tx.branchLocation.updateMany({
          where: { branchId: id, id: { not: primaryLocation.id } },
          data: { isActive: false, allowRemote: false },
        });
      } else {
        await tx.branchLocation.create({
          data: { ...locationData, branchId: id },
        });
      }
      return updated;
    });
    await this.audit.record({
      action: 'UPDATE',
      entity: 'Branch',
      entityId: id,
      before,
      after: branch,
      ctx,
    });
    return branch;
  }

  async removeBranch(
    id: string,
    currentPassword: string,
    ctx: AuditContext & { actorId: string; actorRoles: string[]; isSuperAdmin?: boolean },
  ) {
    if (!this.hasAdminAccess(ctx)) {
      throw new ForbiddenException('Chỉ admin mới được xóa cưỡng bức chi nhánh');
    }
    const actor = await this.prisma.user.findFirst({
      where: { id: ctx.actorId, deletedAt: null, isActive: true },
      select: { passwordHash: true },
    });
    if (!actor || !(await argon2.verify(actor.passwordHash, currentPassword))) {
      throw new ForbiddenException('Mật khẩu xác nhận không đúng');
    }

    const {
      branch,
      removedEmployeeLinks,
      removedAssignments,
      removedScheduleSegments,
      removedCandidatePreferences,
    } = await this.prisma.$transaction(async (tx) => {
      const branch = await tx.branch.findUnique({ where: { id } });
      if (!branch) throw new NotFoundException('Không tìm thấy chi nhánh');

      const employeeLinks = await tx.employee.updateMany({
        where: { primaryBranchId: id },
        data: { primaryBranchId: null },
      });
      const assignments = await tx.employeeBranchAssignment.deleteMany({ where: { branchId: id } });
      const scheduleSegments = await tx.employeeDailyScheduleSegment.deleteMany({
        where: { branchId: id },
      });
      const candidatePreferences = await tx.candidateBranchPreference.deleteMany({
        where: { branchId: id },
      });
      await tx.branch.delete({ where: { id } });

      return {
        branch,
        removedEmployeeLinks: employeeLinks.count,
        removedAssignments: assignments.count,
        removedScheduleSegments: scheduleSegments.count,
        removedCandidatePreferences: candidatePreferences.count,
      };
    });
    await this.audit.record({
      action: 'DELETE',
      entity: 'Branch',
      entityId: id,
      before: branch,
      after: {
        removedEmployeeLinks,
        removedAssignments,
        removedScheduleSegments,
        removedCandidatePreferences,
      },
      ctx,
    });
    return {
      success: true,
      removedEmployeeLinks,
      removedAssignments,
      removedScheduleSegments,
      removedCandidatePreferences,
    };
  }

  listEmployeeBranchAssignments(employeeId?: string) {
    return this.prisma.employeeBranchAssignment.findMany({
      where: employeeId ? { employeeId } : undefined,
      include: {
        employee: { select: { id: true, fullName: true, employeeNo: true } },
        branch: { select: { id: true, code: true, name: true } },
      },
      orderBy: { effectiveFrom: 'desc' },
    });
  }

  async createEmployeeBranchAssignment(dto: CreateEmployeeBranchAssignmentDto, ctx: AuditContext) {
    const assignment = await this.prisma.employeeBranchAssignment.create({
      data: {
        ...dto,
        effectiveFrom: new Date(dto.effectiveFrom),
        effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
      },
    });
    await this.audit.record({
      action: 'CREATE',
      entity: 'EmployeeBranchAssignment',
      entityId: assignment.id,
      after: assignment,
      ctx,
    });
    return assignment;
  }

  async removeEmployeeBranchAssignment(id: string, ctx: AuditContext) {
    const assignment = await this.prisma.employeeBranchAssignment.findUnique({
      where: { id },
      include: {
        employee: { select: { fullName: true } },
        branch: { select: { name: true } },
      },
    });
    if (!assignment) throw new NotFoundException('Không tìm thấy phân công chi nhánh');
    await this.prisma.employeeBranchAssignment.delete({ where: { id } });
    await this.audit.record({
      action: 'DELETE',
      entity: 'EmployeeBranchAssignment',
      entityId: id,
      before: assignment,
      ctx,
    });
    return { success: true };
  }

  private auditSnapshot(setting: {
    companyName: string;
    taxCode?: string | null;
    address?: string | null;
    phone?: string | null;
    email?: string | null;
    locale: string;
    timezone: string;
    currency: string;
    weekStartsOn: number;
    requireGps: boolean;
    livenessMode: string;
    faceMatchThreshold?: number;
    faceDuplicateThreshold: number;
    faceRecognitionEnabled: boolean;
    attendanceMovementSensitivity?: number;
    auditRetentionDays: number;
    showCompanyTaxOnPayslip?: boolean;
    payslipFooterNote?: string | null;
    trustedWebOrigins: string[];
  }) {
    return {
      companyName: setting.companyName,
      taxCode: setting.taxCode ?? null,
      address: setting.address ?? null,
      phone: setting.phone ?? null,
      email: setting.email ?? null,
      locale: setting.locale,
      timezone: resolveSafeTimezone(setting.timezone),
      currency: setting.currency,
      weekStartsOn: setting.weekStartsOn,
      requireGps: setting.requireGps,
      livenessMode: setting.livenessMode,
      faceMatchThreshold: setting.faceMatchThreshold ?? 0.55,
      faceDuplicateThreshold: setting.faceDuplicateThreshold,
      faceRecognitionEnabled: setting.faceRecognitionEnabled,
      attendanceMovementSensitivity: setting.attendanceMovementSensitivity ?? 2,
      auditRetentionDays: setting.auditRetentionDays,
      showCompanyTaxOnPayslip: setting.showCompanyTaxOnPayslip ?? true,
      payslipFooterNote: setting.payslipFooterNote ?? null,
      trustedWebOrigins: setting.trustedWebOrigins,
    };
  }

  private attendancePolicySnapshot(setting: {
    requireGps: boolean;
    livenessMode: string;
    faceMatchThreshold?: number;
    faceDuplicateThreshold: number;
    faceRecognitionEnabled: boolean;
    attendanceMovementSensitivity?: number;
    auditRetentionDays: number;
    rosterAutoGenerateEnabled: boolean;
    rosterGenerationDay: number;
    attendanceIncidentThreshold?: number;
    retroactiveApprovalMaxDays?: number;
  }) {
    return {
      requireGps: setting.requireGps,
      livenessMode: setting.livenessMode,
      faceMatchThreshold: setting.faceMatchThreshold ?? 0.55,
      faceDuplicateThreshold: setting.faceDuplicateThreshold,
      faceRecognitionEnabled: setting.faceRecognitionEnabled,
      attendanceMovementSensitivity: setting.attendanceMovementSensitivity ?? 2,
      auditRetentionDays: setting.auditRetentionDays,
      rosterAutoGenerateEnabled: setting.rosterAutoGenerateEnabled,
      rosterGenerationDay: setting.rosterGenerationDay,
      attendanceIncidentThreshold: setting.attendanceIncidentThreshold ?? 3,
      retroactiveApprovalMaxDays: setting.retroactiveApprovalMaxDays ?? 0,
    };
  }

  private payrollSnapshot(setting: {
    payrollMode: string;
    workUnitMode: string;
    payrollCutoffDay: number;
    timesheetStartDay: number;
    timesheetEndDay: number;
    latePenaltyPerMinute: unknown;
    missingPunchPenalty: unknown;
    overtimeTriggerMinutes: number;
    overtimeMultiplier: number;
  }) {
    return {
      payrollMode: setting.payrollMode,
      workUnitMode: setting.workUnitMode,
      payrollCutoffDay: setting.payrollCutoffDay,
      timesheetStartDay: setting.timesheetStartDay,
      timesheetEndDay: setting.timesheetEndDay,
      latePenaltyPerMinute: Number(setting.latePenaltyPerMinute),
      missingPunchPenalty: Number(setting.missingPunchPenalty),
      overtimeTriggerMinutes: setting.overtimeTriggerMinutes,
      overtimeMultiplier: setting.overtimeMultiplier,
    };
  }

  private integrationSnapshot(setting: {
    integrationApiEnabled: boolean;
    integrationAllowedOrigins: string[];
    trustedWebOrigins: string[];
  }) {
    return {
      integrationApiEnabled: setting.integrationApiEnabled,
      integrationAllowedOrigins: setting.integrationAllowedOrigins,
      trustedWebOrigins: setting.trustedWebOrigins,
    };
  }
}
