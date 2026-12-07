import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
} from 'class-validator';

export type ConfigBackupSectionKey =
  | 'company'
  | 'employmentPolicies'
  | 'holidays'
  | 'workSchedules'
  | 'leaveTypes'
  | 'rewardPenaltyReasons'
  | 'security'
  | 'notifications'
  | 'integration';

export interface CompanyConfigBackupDto {
  companyName: string;
  taxCode: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  locale: string;
  timezone: string;
  currency: string;
  weekStartsOn: number;
  standardWorkWeekdays: number[];
  weekendDays: number[];
  requireGps: boolean;
  livenessMode: string;
  faceRecognitionEnabled: boolean;
  faceMatchThreshold?: number;
  faceDuplicateThreshold: number;
  attendanceMovementSensitivity: number;
  attendancePhotoEnhancementEnabled: boolean;
  auditRetentionDays: number;
  rosterAutoGenerateEnabled: boolean;
  rosterGenerationDay: number;
  defaultProbationDays: number;
  timesheetCutoffDay: number;
  timesheetCutoffTarget: 'SAME_MONTH' | 'NEXT_MONTH';
  timesheetRemindEnabled: boolean;
  timesheetRemindDaysBefore: number;
  timesheetOverdueRemindEnabled: boolean;
  attendanceIncidentThreshold?: number;
  retroactiveApprovalMaxDays?: number;
  payrollCutoffDay: number;
  payrollCutoffTarget: 'SAME_MONTH' | 'NEXT_MONTH';
  payrollRemindEnabled: boolean;
  payrollRemindDaysBefore: number;
  payrollOverdueRemindEnabled: boolean;
  payrollEmployeeConfirmDays: number;
  showCompanyTaxOnPayslip: boolean;
  payslipFooterNote: string | null;
  trustedWebOrigins: string[];
  storageProvider: 'MINIO' | 'GOOGLE_DRIVE' | null;
}

export interface EmploymentPolicyBackupBranchDto {
  workUnitMode: 'DAILY' | 'HOURLY';
  standardHoursPerDay: number;
  minBillableMinutesPerShift: number;
  graceMode: 'PER_SHIFT' | 'MONTHLY_POOL';
  graceExcessRule: 'EXCESS_ONLY' | 'FULL_MINUTES';
  lateGraceMinutesPerShift: number;
  earlyLeaveGraceMinutesPerShift: number;
  monthlyGracePoolMinutes: number;
  monthlyGraceIncludesEarlyLeave: boolean;
  workRoundingStepMinutes: number;
  workRoundingMode: 'NEAREST' | 'UP' | 'DOWN';
  overtimeTriggerMinutes: number;
  weekdayOtMultiplier: number;
  weekendOtMultiplier: number;
  holidayOtMultiplier: number;
  roundingUnit: number;
  roundingMode: 'NEAREST' | 'UP' | 'DOWN';
  probationRate: number;
  probationAppliesToAllowances: boolean;
  attendanceBonusAmount: number;
  allowedOffDaysPerMonth: number;
  minShiftRatioForAttendanceDay: number;
  minMonthlyHoursForBonus: number | null;
  noWeekendOffCondition: boolean;
  approvedLeaveOnScheduledWeekendLosesBonus: boolean;
  socialInsuranceDefaultEnabled: boolean;
  socialInsuranceEmployeeRate: number;
  socialInsuranceEmployerRate: number;
  socialInsuranceBaseMode:
    | 'COMPENSATION_SI_SALARY'
    | 'BASE_SALARY'
    | 'FIXED_AMOUNT';
  socialInsuranceFixedBase: number;
  socialInsuranceApplyProbation: boolean;
  socialInsuranceMinMonthlyHours: number | null;
  latePenaltyMode: 'PER_MINUTE' | 'FIXED_PER_OCCURRENCE';
  latePenaltyAmount: number;
  latePenaltyMaxPerShift: number | null;
  earlyLeavePenaltyMode: 'PER_MINUTE' | 'FIXED_PER_OCCURRENCE';
  earlyLeavePenaltyAmount: number;
  earlyLeavePenaltyMaxPerShift: number | null;
  missingPunchPenalty: number;
  freeMissingPunchesPerMonth: number;
}

export interface EmploymentPoliciesBackupDto {
  fullTime: EmploymentPolicyBackupBranchDto;
  partTime: EmploymentPolicyBackupBranchDto;
}

export interface HolidayBackupItemDto {
  date: string;
  year: number;
  name: string;
  isRecurringAnnual: boolean;
  isPaidForFullTime: boolean;
  isPaidForPartTime: boolean;
  bonusPercent: number;
  isActive: boolean;
  note: string | null;
}

export interface WorkScheduleBackupItemDto {
  name: string;
  startTime: string;
  endTime: string;
  secondStartTime: string | null;
  secondEndTime: string | null;
  displayOrder: number;
}

export interface LeaveTypeBackupItemDto {
  name: string;
  defaultQuota: number;
  requiresDoc: boolean;
  isPaid: boolean;
  isActive: boolean;
  sortOrder: number;
  description: string | null;
}

export type RewardPenaltyReasonBackupType =
  | 'POINT_BONUS'
  | 'OTHER_BONUS'
  | 'WORK_PENALTY'
  | 'DAMAGE_SHIP_COMPENSATION'
  | 'OTHER_DEDUCTION';

export interface RewardPenaltyReasonBackupItemDto {
  type: RewardPenaltyReasonBackupType;
  label: string;
  isActive: boolean;
  sortOrder: number;
}

export interface SecurityPolicyBackupDto {
  accessTokenTtlMinutes: number;
  refreshTokenTtlDays: number;
  idleTimeoutMinutes: number;
  maxConcurrentSessions: number;
  minLength: number;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireNumbers: boolean;
  requireSpecialChars: boolean;
  passwordMaxAgeDays: number;
  forceChangeOnFirstLogin: boolean;
  forceChangeOnAdminReset: boolean;
}

export interface IpSecurityBackupDto {
  allowlistOnly: boolean;
  autoUnblockMinutes: number;
  maxFailedAttempts?: number;
  failureWindowMinutes?: number;
}

export interface IpAllowlistBackupEntryDto {
  cidrOrIp: string;
  note: string | null;
}

export interface SecurityConfigBackupDto {
  sessionAndPasswordPolicy: SecurityPolicyBackupDto;
  ipSecurity: IpSecurityBackupDto;
  ipAllowlistEntries: IpAllowlistBackupEntryDto[];
}

export interface NotificationChannelBackupDto {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  smtpHost: string | null;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string | null;
  fromName: string | null;
  fromEmail: string | null;
  replyToEmail: string | null;
}

export interface NotificationTemplateBackupItemDto {
  eventKey: string;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  titleTemplate: string;
  bodyTemplate: string;
}

export interface NotificationsConfigBackupDto {
  channelSettings: NotificationChannelBackupDto;
  templates: NotificationTemplateBackupItemDto[];
}

export interface IntegrationKpiFieldBackupItemDto {
  key: string;
  label: string;
  fieldType: 'NUMBER' | 'TEXT' | 'BOOLEAN';
  required: boolean;
  isActive: boolean;
  sortOrder: number;
}

export interface IntegrationConfigBackupDto {
  integrationApiEnabled: boolean;
  integrationAllowedOrigins: string[];
  kpiFields: IntegrationKpiFieldBackupItemDto[];
}

export interface SystemConfigBundleSections {
  company: CompanyConfigBackupDto;
  employmentPolicies: EmploymentPoliciesBackupDto;
  holidays: HolidayBackupItemDto[];
  workSchedules: WorkScheduleBackupItemDto[];
  leaveTypes: LeaveTypeBackupItemDto[];
  rewardPenaltyReasons: RewardPenaltyReasonBackupItemDto[];
  security: SecurityConfigBackupDto;
  notifications: NotificationsConfigBackupDto;
  integration: IntegrationConfigBackupDto;
}

export interface SystemConfigBundleDto {
  schemaVersion: '1.0';
  app: 'nexus-ecm';
  exportedAt: string;
  sections: Partial<SystemConfigBundleSections>;
}

export interface ConfigBackupMaintenanceJobDto {
  id: string;
  reason: string;
  attempts: number;
  status: 'PENDING' | 'COMPLETED' | 'FAILED';
  createdAt: string;
  completedAt: string | null;
  requestedByName: string | null;
}

export interface ConfigBackupSummaryResponse {
  lastExportAt: string | null;
  lastExportBy: string | null;
  lastImportAt: string | null;
  lastImportBy: string | null;
  counts: {
    holidays: number;
    workSchedules: number;
    leaveTypes: number;
    rewardPenaltyReasons: number;
    notificationTemplates: number;
    ipAllowlistEntries: number;
    integrationKpiFields: number;
    branches: number;
    departments: number;
    positions: number;
  };
  recentMaintenanceJobs: ConfigBackupMaintenanceJobDto[];
}

export interface ImportConfigChangeSampleDto {
  path: string;
  before: unknown;
  after: unknown;
}

export interface ImportConfigSectionDiffDto {
  section: ConfigBackupSectionKey;
  label: string;
  presentInBundle: boolean;
  selected: boolean;
  hasChanges: boolean;
  changedFieldsCount: number;
  addedCount: number;
  updatedCount: number;
  unchangedCount: number;
  sampleChanges: ImportConfigChangeSampleDto[];
}

export interface ImportConfigPreviewResponse {
  valid: true;
  schemaVersion: '1.0';
  exportedAt: string | null;
  totalSectionsWithChanges: number;
  totalChangesCount: number;
  warnings: string[];
  sections: ImportConfigSectionDiffDto[];
}

export interface ImportConfigResultResponse {
  valid: true;
  schemaVersion: '1.0';
  exportedAt: string | null;
  dryRun: boolean;
  appliedSections: ConfigBackupSectionKey[];
  totalSectionsWithChanges: number;
  totalChangesCount: number;
  autoAddedAdminIp: string | null;
  emailForcedDisabled: boolean;
  markedPayslipsDirty: boolean;
  warnings: string[];
  sections: ImportConfigSectionDiffDto[];
  appliedAt: string | null;
}

export const ALL_CONFIG_BACKUP_SECTIONS: readonly ConfigBackupSectionKey[] = [
  'company',
  'employmentPolicies',
  'holidays',
  'workSchedules',
  'leaveTypes',
  'rewardPenaltyReasons',
  'security',
  'notifications',
  'integration',
] as const;

export const CONFIG_BACKUP_SECTION_LABELS: Record<ConfigBackupSectionKey, string> = {
  company: 'Thông tin công ty & lịch chuẩn',
  employmentPolicies: 'Chính sách công & lương (FT/PT)',
  holidays: 'Ngày nghỉ lễ',
  workSchedules: 'Ca làm việc',
  leaveTypes: 'Loại nghỉ phép',
  rewardPenaltyReasons: 'Lý do thưởng phạt',
  security: 'Bảo mật phiên, mật khẩu & IP',
  notifications: 'Kênh & mẫu thông báo',
  integration: 'Tích hợp & trường KPI',
};

export class ImportConfigPreviewDto {
  @ApiProperty({
    description: 'Gói cấu hình JSON xuất từ GET /api/v1/settings/export-config',
    type: Object,
  })
  @IsObject({ message: 'Gói cấu hình phải là một đối tượng JSON hợp lệ' })
  bundle!: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Danh sách nhóm cấu hình cần xem trước (mặc định kiểm tra tất cả nhóm có trong tệp)',
    type: [String],
    enum: ALL_CONFIG_BACKUP_SECTIONS,
  })
  @IsOptional()
  @IsArray({ message: 'Danh sách nhóm cấu hình phải là một mảng' })
  @IsString({ each: true, message: 'Tên nhóm cấu hình phải là chuỗi ký tự' })
  sections?: ConfigBackupSectionKey[];
}

export class ImportConfigDto extends ImportConfigPreviewDto {
  @ApiPropertyOptional({
    format: 'password',
    description: 'Mật khẩu tài khoản Quản trị viên xác nhận khôi phục cấu hình (bắt buộc khi dryRun !== true)',
  })
  @IsOptional()
  @IsString({ message: 'Mật khẩu quản trị phải là chuỗi ký tự' })
  adminPassword?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'Khi bật true, chỉ xem trước thay đổi mà không ghi vào cơ sở dữ liệu',
  })
  @IsOptional()
  @IsBoolean({ message: 'dryRun phải là kiểu đúng/sai' })
  dryRun?: boolean;
}
