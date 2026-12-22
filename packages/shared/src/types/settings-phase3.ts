/**
 * Settings Phase 3 — Stage 1/6: Shared types for Session Policy & Password Policy
 * - ?section=sessions (session TTLs, idle timeout, concurrent session limit, active sessions)
 * - ?section=password-policy (complexity rules, max age, first-login/admin-reset forcing)
 */

export interface SessionPolicySettingsResponse {
  accessTokenTtlMinutes: number;
  refreshTokenTtlDays: number;
  idleTimeoutMinutes: number;
  maxConcurrentSessions: number;
  activeSessionCount: number;
  activeUserCount: number;
  updatedAt: string;
}

export interface UpdateSessionPolicySettingsPayload {
  accessTokenTtlMinutes?: number;
  refreshTokenTtlDays?: number;
  idleTimeoutMinutes?: number;
  maxConcurrentSessions?: number;
}

export interface ActiveUserSessionDto {
  id: string;
  userId: string;
  username: string;
  email: string;
  employeeCode: string | null;
  employeeName: string;
  roles: string[];
  deviceInfo: string | null;
  ip: string | null;
  createdAt: string;
  lastActivityAt: string | null;
  expiresAt: string;
  isCurrentSession: boolean;
}

export interface ActiveSessionsListResponse {
  items: ActiveUserSessionDto[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface RevokeSessionResponse {
  success: true;
  id: string;
  alreadyRevoked: boolean;
}

export interface RevokeAllSessionsPayload {
  userId?: string;
  keepCurrentSession?: boolean;
  adminPassword?: string;
}

export interface RevokeAllSessionsResponse {
  success: true;
  revokedCount: number;
}

export interface PasswordPolicyResponse {
  minLength: number;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireNumbers: boolean;
  requireSpecialChars: boolean;
  passwordMaxAgeDays: number;
  forceChangeOnFirstLogin: boolean;
  forceChangeOnAdminReset: boolean;
  updatedAt: string;
}

export interface UpdatePasswordPolicyPayload {
  minLength?: number;
  requireUppercase?: boolean;
  requireLowercase?: boolean;
  requireNumbers?: boolean;
  requireSpecialChars?: boolean;
  passwordMaxAgeDays?: number;
  forceChangeOnFirstLogin?: boolean;
  forceChangeOnAdminReset?: boolean;
}

export interface PasswordRequirementsResponse {
  minLength: number;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireNumbers: boolean;
  requireSpecialChars: boolean;
  passwordMaxAgeDays: number;
}

export interface AuthSessionPolicyHint {
  idleTimeoutMinutes: number;
}

/**
 * Settings Phase 3 — Stage 2/6: Shared types for Leave Types & Default Probation Policy
 * - ?section=leave-types (leave type catalog, quota, paid flag, active toggle, ordering, default probation days)
 */

export interface LeaveTypeAdminDto {
  id: string;
  name: string;
  defaultQuota: number;
  requiresDoc: boolean;
  isPaid: boolean;
  isActive: boolean;
  sortOrder: number;
  description: string | null;
  usageCount: number;
  updatedAt: string;
}

export interface LeaveTypesSettingsResponse {
  items: LeaveTypeAdminDto[];
  defaultProbationDays: number;
  updatedAt: string;
}

export interface CreateLeaveTypePayload {
  name: string;
  defaultQuota?: number;
  requiresDoc?: boolean;
  isPaid?: boolean;
  isActive?: boolean;
  description?: string | null;
}

export interface UpdateLeaveTypePayload {
  name?: string;
  defaultQuota?: number;
  requiresDoc?: boolean;
  isPaid?: boolean;
  isActive?: boolean;
  description?: string | null;
}

export interface ToggleLeaveTypePayload {
  isActive?: boolean;
}

export interface ReorderLeaveTypesPayload {
  orderedIds: string[];
}

export interface ReorderLeaveTypesResponse {
  items: LeaveTypeAdminDto[];
}

export interface UpdateProbationPolicyPayload {
  defaultProbationDays: number;
}

export interface ProbationPolicyResponse {
  defaultProbationDays: number;
  updatedAt: string;
}

export type DeleteLeaveTypeMode = 'HARD_DELETE' | 'SOFT_HIDE';

export interface DeleteLeaveTypeResponse {
  id: string;
  deleted: boolean;
  deactivated: boolean;
  mode: DeleteLeaveTypeMode;
  usageCount: number;
  item?: LeaveTypeAdminDto;
}

/**
 * Settings Phase 3 — Stage 3/6: Shared types for Notification Channels & Templates
 * - ?section=notification-channels (In-App & Email/SMTP settings, SMTP test, event templates, preview & reset)
 */

export type NotificationEventKey =
  | 'APPROVAL_DECISION'
  | 'WORK_ROSTER_PUBLISHED'
  | 'REWARD_PENALTY_APPROVED'
  | 'PAYSLIP_PUBLISHED'
  | 'CUTOFF_REMINDER'
  | 'ACCOUNT_PASSWORD_RESET';

export type NotificationTemplateCategory =
  | 'APPROVALS'
  | 'ATTENDANCE'
  | 'PAYROLL'
  | 'SECURITY'
  | 'SYSTEM';

export interface NotificationChannelSettingsDto {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  smtpHost: string | null;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string | null;
  hasSmtpPassword: boolean;
  smtpConfigured: boolean;
  fromName: string | null;
  fromEmail: string | null;
  replyToEmail: string | null;
  lastTestedAt: string | null;
  lastTestSuccess: boolean | null;
  lastTestMessage: string | null;
  updatedAt: string;
}

export interface NotificationTemplateDto {
  id: string;
  eventKey: NotificationEventKey | string;
  category: NotificationTemplateCategory | string;
  name: string;
  description: string;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  titleTemplate: string;
  bodyTemplate: string;
  defaultTitleTemplate: string;
  defaultBodyTemplate: string;
  availableVariables: string[];
  sortOrder: number;
  isCustomized: boolean;
  updatedAt: string;
}

export interface NotificationChannelsSettingsResponse {
  settings: NotificationChannelSettingsDto;
  templates: NotificationTemplateDto[];
}

export interface UpdateNotificationChannelSettingsPayload {
  inAppEnabled?: boolean;
  emailEnabled?: boolean;
  smtpHost?: string | null;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string | null;
  smtpPassword?: string | null;
  clearSmtpPassword?: boolean;
  fromName?: string | null;
  fromEmail?: string | null;
  replyToEmail?: string | null;
}

export interface TestNotificationSmtpPayload {
  toEmail: string;
}

export interface TestNotificationSmtpResponse {
  success: boolean;
  message: string;
  testedAt: string;
}

export interface UpdateNotificationTemplatePayload {
  inAppEnabled?: boolean;
  emailEnabled?: boolean;
  titleTemplate?: string;
  bodyTemplate?: string;
}

export interface PreviewNotificationTemplatePayload {
  eventKey?: NotificationEventKey | string;
  titleTemplate: string;
  bodyTemplate: string;
  sampleVariables?: Record<string, string>;
}

export interface PreviewNotificationTemplateResponse {
  renderedTitle: string;
  renderedBody: string;
  variablesUsed: string[];
}

/**
 * Settings Phase 3 — Stage 4/6: Shared types for System Config Backup & Restore
 * - ?section=backup-maintenance (backup summary, JSON config export, diff preview, atomic restore)
 */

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
  socialInsuranceBaseMode: 'COMPENSATION_SI_SALARY' | 'BASE_SALARY' | 'FIXED_AMOUNT';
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
  eventKey: NotificationEventKey | string;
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

export interface ImportConfigPreviewPayload {
  bundle: SystemConfigBundleDto;
  sections?: ConfigBackupSectionKey[];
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

export interface ImportConfigPayload {
  bundle: SystemConfigBundleDto;
  sections?: ConfigBackupSectionKey[];
  adminPassword?: string;
  dryRun?: boolean;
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

/**
 * Settings Phase 3 — Stage 5/6: Shared types for IP Brute-Force Thresholds, GeoIP Status,
 * Attendance Incident Threshold & Retroactive Approval Window
 * - ?section=ip-security (GET/PUT /security/ip-settings + read-only GeoIP status)
 * - ?section=timesheet-cutoff & /settings/attendance-policy (attendanceIncidentThreshold, retroactiveApprovalMaxDays)
 */

export interface GeoIpStatusDto {
  enabled: boolean;
  allowedCountries: string[];
  databaseReady: boolean;
  source: 'ENV';
}

export interface IpSecuritySettingsResponse {
  autoUnblockMinutes: number;
  allowlistOnly: boolean;
  maxFailedAttempts: number;
  failureWindowMinutes: number;
  geoIp: GeoIpStatusDto;
}

export interface UpdateIpSecuritySettingsPayload {
  autoUnblockMinutes?: number;
  allowlistOnly?: boolean;
  maxFailedAttempts?: number;
  failureWindowMinutes?: number;
}

export interface AttendancePolicySettingsResponse {
  requireGps: boolean;
  livenessMode: 'NONE' | 'TURN_HEAD' | 'SMILE' | 'NOD' | 'RANDOM' | string;
  faceMatchThreshold: number;
  faceDuplicateThreshold: number;
  faceRecognitionEnabled: boolean;
  attendanceMovementSensitivity: number;
  attendancePhotoEnhancementEnabled: boolean;
  auditRetentionDays: number;
  rosterAutoGenerateEnabled: boolean;
  rosterGenerationDay: number;
  attendanceIncidentThreshold: number;
  retroactiveApprovalMaxDays: number;
}

export interface UpdateAttendancePolicySettingsPayload {
  livenessMode?: 'NONE' | 'TURN_HEAD' | 'SMILE' | 'NOD' | 'RANDOM';
  faceMatchThreshold?: number;
  faceDuplicateThreshold?: number;
  faceRecognitionEnabled?: boolean;
  attendanceMovementSensitivity?: number;
  attendancePhotoEnhancementEnabled?: boolean;
  auditRetentionDays?: number;
  rosterAutoGenerateEnabled?: boolean;
  rosterGenerationDay?: number;
  attendanceIncidentThreshold?: number;
  retroactiveApprovalMaxDays?: number;
}

/**
 * Settings Phase 3 — Stage 6/6: Shared types for Integrations
 * (API Keys, Webhooks, Deliveries/Replay, KPI Fields & Trusted Web Origins)
 * - ?section=integration
 */

export const INTEGRATION_API_KEY_SCOPE_KEYS = [
  'employees:read',
  'branches:read',
  'attendance:read',
  'payroll:read',
  'kpi-events:write',
] as const;

export type IntegrationApiKeyScope = (typeof INTEGRATION_API_KEY_SCOPE_KEYS)[number];

export interface IntegrationApiKeyScopeOptionDto {
  key: IntegrationApiKeyScope;
  label: string;
  description: string;
}

export const INTEGRATION_API_KEY_SCOPES: ReadonlyArray<IntegrationApiKeyScopeOptionDto> = [
  {
    key: 'employees:read',
    label: 'Đọc danh sách nhân viên',
    description: 'Cho phép đọc hồ sơ cơ bản nhân viên đang hoạt động qua API tích hợp.',
  },
  {
    key: 'branches:read',
    label: 'Đọc danh sách chi nhánh',
    description: 'Cho phép đọc danh sách chi nhánh và mã chi nhánh đang hoạt động.',
  },
  {
    key: 'attendance:read',
    label: 'Đọc dữ liệu chấm công',
    description: 'Cho phép đồng bộ bản ghi chấm công theo khoảng ngày và chi nhánh.',
  },
  {
    key: 'payroll:read',
    label: 'Đọc dữ liệu bảng lương',
    description:
      'Cho phép đọc kỳ lương, phiếu lương, bảo hiểm công ty đóng và chi tiết công theo chi nhánh (chỉ-đọc).',
  },
  {
    key: 'kpi-events:write',
    label: 'Gửi sự kiện KPI / POS',
    description: 'Cho phép hệ thống POS đẩy sự kiện doanh số và chỉ số KPI vào hệ thống.',
  },
];

export const INTEGRATION_WEBHOOK_EVENT_KEYS = [
  'kpi.event.accepted',
  'employee.updated',
  'employee.status_changed',
  'employee.terminated',
] as const;

export type IntegrationWebhookEventKey = (typeof INTEGRATION_WEBHOOK_EVENT_KEYS)[number];

export interface IntegrationWebhookEventOptionDto {
  key: IntegrationWebhookEventKey | string;
  label: string;
  description: string;
}

export const INTEGRATION_WEBHOOK_EVENTS: ReadonlyArray<IntegrationWebhookEventOptionDto> = [
  {
    key: 'kpi.event.accepted',
    label: 'Sự kiện KPI / POS được tiếp nhận',
    description: 'Kích hoạt mỗi khi hệ thống tiếp nhận thành công một sự kiện POS/KPI hợp lệ.',
  },
  {
    key: 'employee.updated',
    label: 'Cập nhật hồ sơ nhân viên',
    description: 'Kích hoạt khi thông tin hồ sơ hoặc chi nhánh chính của nhân viên được cập nhật.',
  },
  {
    key: 'employee.status_changed',
    label: 'Thay đổi trạng thái làm việc nhân viên',
    description: 'Kích hoạt khi trạng thái làm việc (workStatus) của nhân viên thay đổi.',
  },
  {
    key: 'employee.terminated',
    label: 'Nhân viên thôi việc / bị xóa',
    description: 'Kích hoạt khi nhân viên được cho thôi việc hoặc bị xóa khỏi hệ thống.',
  },
];

export interface IntegrationSettingsResponse {
  integrationApiEnabled: boolean;
  integrationAllowedOrigins: string[];
  trustedWebOrigins: string[];
}

export interface UpdateIntegrationSettingsPayload {
  integrationApiEnabled?: boolean;
  integrationAllowedOrigins?: string[];
  trustedWebOrigins?: string[];
}

export interface IntegrationKpiFieldDto {
  id: string;
  key: string;
  label: string;
  fieldType: 'NUMBER' | 'TEXT' | 'BOOLEAN';
  required: boolean;
  isActive: boolean;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateIntegrationKpiFieldPayload {
  key: string;
  label: string;
  fieldType: 'NUMBER' | 'TEXT' | 'BOOLEAN';
  required?: boolean;
  sortOrder?: number;
}

export interface IntegrationApiKeyDto {
  id: string;
  name: string;
  keyPrefix: string;
  maskedKey: string;
  scopes: IntegrationApiKeyScope[] | string[];
  branchIds: string[];
  isActive: boolean;
  isExpired: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreateIntegrationApiKeyPayload {
  name: string;
  scopes: IntegrationApiKeyScope[];
  branchIds?: string[];
  expiresAt?: string;
}

export interface CreatedIntegrationApiKeyResponse {
  id: string;
  name: string;
  keyPrefix: string;
  maskedKey: string;
  scopes: IntegrationApiKeyScope[] | string[];
  branchIds: string[];
  isActive: boolean;
  isExpired: boolean;
  expiresAt: string | null;
  createdAt: string;
  /** Plaintext API key returned ONCE only at creation time. */
  apiKey: string;
}

export interface RevokeIntegrationApiKeyResponse {
  success: true;
  id: string;
  revokedAt: string | null;
  alreadyRevoked: boolean;
}

export interface IntegrationWebhookSubscriptionDto {
  id: string;
  url: string;
  eventTypes: string[];
  isActive: boolean;
  hasSecret: boolean;
  deliveryCount: number;
  createdAt: string;
  updatedAt?: string;
  _count?: {
    deliveries: number;
  };
}

export interface CreateIntegrationWebhookPayload {
  url: string;
  eventTypes?: string[];
}

export interface CreatedIntegrationWebhookResponse {
  id: string;
  url: string;
  eventTypes: string[];
  isActive: boolean;
  hasSecret: boolean;
  createdAt: string;
  /** Signing secret (HMAC-SHA256) returned ONCE only at creation time. */
  secret: string;
}

export interface UpdateIntegrationWebhookPayload {
  url?: string;
  eventTypes?: string[];
  isActive?: boolean;
}

export interface DeleteIntegrationWebhookResponse {
  success: true;
  id: string;
  mode: 'HARD_DELETE' | 'DEACTIVATED';
  deleted: boolean;
  deactivated: boolean;
}

export type IntegrationWebhookDeliveryStatus = 'PENDING' | 'DELIVERED' | 'DEAD_LETTER';

export type IntegrationWebhookDeliveryFilterStatus = IntegrationWebhookDeliveryStatus | 'FAILED';

export interface IntegrationWebhookDeliveryDto {
  id: string;
  subscriptionId: string;
  eventType: string;
  payload: Record<string, unknown> | unknown;
  status: IntegrationWebhookDeliveryStatus;
  attempts: number;
  nextAttemptAt: string;
  lastStatusCode: number | null;
  lastError: string | null;
  deliveredAt: string | null;
  createdAt: string;
  updatedAt: string;
  subscription?: {
    id: string;
    url: string;
    isActive: boolean;
  };
}

export type ReplayWebhookDeliveryResponse = Omit<IntegrationWebhookDeliveryDto, 'subscription'>;

export interface IntegrationWebhookCatalogResponse {
  availableEvents: IntegrationWebhookEventOptionDto[];
  availableScopes: IntegrationApiKeyScopeOptionDto[];
}
