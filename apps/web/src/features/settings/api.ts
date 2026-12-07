"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  INTEGRATION_API_KEY_SCOPES,
  INTEGRATION_WEBHOOK_EVENTS,
  WORK_ROUNDING_STEPS,
  type ActiveSessionsListResponse,
  type ActiveUserSessionDto,
  type AttendancePolicySettingsResponse,
  type AttendanceRuleBranchDto,
  type AttendanceRulesResponse,
  type CompanyBrandingDto,
  type CompanyHolidayDto,
  type CompanyHolidayListResponse,
  type CompanySettingResponse,
  type ConfigBackupMaintenanceJobDto,
  type ConfigBackupSectionKey,
  type ConfigBackupSummaryResponse,
  type CopyHolidayYearPayload,
  type CopyHolidayYearResponse,
  type CreateCompanyHolidayPayload,
  type CreateIntegrationApiKeyPayload,
  type CreateIntegrationKpiFieldPayload,
  type CreateIntegrationWebhookPayload,
  type CreateLeaveTypePayload,
  type CreatedIntegrationApiKeyResponse,
  type CreatedIntegrationWebhookResponse,
  type CutoffMonthTarget,
  type DeleteIntegrationWebhookResponse,
  type DeleteLeaveTypeMode,
  type DeleteLeaveTypeResponse,
  type GeoIpStatusDto,
  type GraceExcessRule,
  type GracePeriodMode,
  type ImportConfigChangeSampleDto,
  type ImportConfigPayload,
  type ImportConfigPreviewPayload,
  type ImportConfigPreviewResponse,
  type ImportConfigResultResponse,
  type ImportConfigSectionDiffDto,
  type IntegrationApiKeyDto,
  type IntegrationApiKeyScope,
  type IntegrationApiKeyScopeOptionDto,
  type IntegrationKpiFieldDto,
  type IntegrationSettingsResponse,
  type IntegrationWebhookCatalogResponse,
  type IntegrationWebhookDeliveryDto,
  type IntegrationWebhookDeliveryFilterStatus,
  type IntegrationWebhookDeliveryStatus,
  type IntegrationWebhookEventKey,
  type IntegrationWebhookEventOptionDto,
  type IntegrationWebhookSubscriptionDto,
  type IpSecuritySettingsResponse,
  type LeaveTypeAdminDto,
  type LeaveTypesSettingsResponse,
  type NotificationChannelSettingsDto,
  type NotificationChannelsSettingsResponse,
  type NotificationEventKey,
  type NotificationTemplateCategory,
  type NotificationTemplateDto,
  type PasswordPolicyResponse,
  type PasswordRequirementsResponse,
  type PayrollRoundingMode,
  type PreviewNotificationTemplatePayload,
  type PreviewNotificationTemplateResponse,
  type ProbationPolicyResponse,
  type ReorderLeaveTypesPayload,
  type ReorderLeaveTypesResponse,
  type ReplayWebhookDeliveryResponse,
  type RevokeAllSessionsPayload,
  type RevokeAllSessionsResponse,
  type RevokeIntegrationApiKeyResponse,
  type RevokeSessionResponse,
  type SessionPolicySettingsResponse,
  type SystemConfigBundleDto,
  type SystemConfigBundleSections,
  type TestNotificationSmtpPayload,
  type TestNotificationSmtpResponse,
  type TimesheetCutoffSettingsResponse,
  type ToggleLeaveTypePayload,
  type UpdateAttendancePolicySettingsPayload,
  type UpdateAttendanceRuleBranchPayload,
  type UpdateAttendanceRulesPayload,
  type UpdateCompanyHolidayPayload,
  type UpdateCompanySettingPayload,
  type UpdateIntegrationSettingsPayload,
  type UpdateIntegrationWebhookPayload,
  type UpdateIpSecuritySettingsPayload,
  type UpdateLeaveTypePayload,
  type UpdateNotificationChannelSettingsPayload,
  type UpdateNotificationTemplatePayload,
  type UpdatePasswordPolicyPayload,
  type UpdateProbationPolicyPayload,
  type UpdateSessionPolicySettingsPayload,
  type UpdateTimesheetCutoffSettingsPayload,
  type UpdateWorkCalendarPayload,
  type WorkCalendarResponse,
  type WorkRoundingStepMinutes,
  type WorkUnitMode,
} from "@nexus/shared";
import { api, resolveClientApiBaseUrl } from "@/lib/api-client";

export {
  INTEGRATION_API_KEY_SCOPES,
  INTEGRATION_WEBHOOK_EVENTS,
  WORK_ROUNDING_STEPS,
};
export type {
  ActiveSessionsListResponse,
  ActiveUserSessionDto,
  AttendancePolicySettingsResponse,
  AttendanceRuleBranchDto,
  AttendanceRulesResponse,
  CompanyBrandingDto,
  CompanyHolidayDto,
  CompanyHolidayListResponse,
  CompanySettingResponse,
  ConfigBackupMaintenanceJobDto,
  ConfigBackupSectionKey,
  ConfigBackupSummaryResponse,
  CopyHolidayYearPayload,
  CopyHolidayYearResponse,
  CreateCompanyHolidayPayload,
  CreateIntegrationApiKeyPayload,
  CreateIntegrationKpiFieldPayload,
  CreateIntegrationWebhookPayload,
  CreateLeaveTypePayload,
  CreatedIntegrationApiKeyResponse,
  CreatedIntegrationWebhookResponse,
  CutoffMonthTarget,
  DeleteIntegrationWebhookResponse,
  DeleteLeaveTypeMode,
  DeleteLeaveTypeResponse,
  GeoIpStatusDto,
  GraceExcessRule,
  GracePeriodMode,
  ImportConfigChangeSampleDto,
  ImportConfigPayload,
  ImportConfigPreviewPayload,
  ImportConfigPreviewResponse,
  ImportConfigResultResponse,
  ImportConfigSectionDiffDto,
  IntegrationApiKeyDto,
  IntegrationApiKeyScope,
  IntegrationApiKeyScopeOptionDto,
  IntegrationKpiFieldDto,
  IntegrationSettingsResponse,
  IntegrationWebhookCatalogResponse,
  IntegrationWebhookDeliveryDto,
  IntegrationWebhookDeliveryFilterStatus,
  IntegrationWebhookDeliveryStatus,
  IntegrationWebhookEventKey,
  IntegrationWebhookEventOptionDto,
  IntegrationWebhookSubscriptionDto,
  IpSecuritySettingsResponse,
  LeaveTypeAdminDto,
  LeaveTypesSettingsResponse,
  NotificationChannelSettingsDto,
  NotificationChannelsSettingsResponse,
  NotificationEventKey,
  NotificationTemplateCategory,
  NotificationTemplateDto,
  PasswordPolicyResponse,
  PasswordRequirementsResponse,
  PayrollRoundingMode,
  PreviewNotificationTemplatePayload,
  PreviewNotificationTemplateResponse,
  ProbationPolicyResponse,
  ReorderLeaveTypesPayload,
  ReorderLeaveTypesResponse,
  ReplayWebhookDeliveryResponse,
  RevokeAllSessionsPayload,
  RevokeAllSessionsResponse,
  RevokeIntegrationApiKeyResponse,
  RevokeSessionResponse,
  SessionPolicySettingsResponse,
  SystemConfigBundleDto,
  SystemConfigBundleSections,
  TestNotificationSmtpPayload,
  TestNotificationSmtpResponse,
  TimesheetCutoffSettingsResponse,
  ToggleLeaveTypePayload,
  UpdateAttendancePolicySettingsPayload,
  UpdateAttendanceRuleBranchPayload,
  UpdateAttendanceRulesPayload,
  UpdateCompanyHolidayPayload,
  UpdateCompanySettingPayload,
  UpdateIntegrationSettingsPayload,
  UpdateIntegrationWebhookPayload,
  UpdateIpSecuritySettingsPayload,
  UpdateLeaveTypePayload,
  UpdateNotificationChannelSettingsPayload,
  UpdateNotificationTemplatePayload,
  UpdatePasswordPolicyPayload,
  UpdateProbationPolicyPayload,
  UpdateSessionPolicySettingsPayload,
  UpdateTimesheetCutoffSettingsPayload,
  UpdateWorkCalendarPayload,
  WorkCalendarResponse,
  WorkRoundingStepMinutes,
  WorkUnitMode,
};

export type CompanySetting = CompanySettingResponse;

export type UpdateCompanySetting = UpdateCompanySettingPayload;

export type CompanyBranding = CompanyBrandingDto;

export interface StorageSettings {
  storageProvider: "MINIO" | "GOOGLE_DRIVE";
  googleDriveFolderId: string;
  googleDriveOAuthClientId: string;
  oauthClientSecretConfigured: boolean;
  oauthConnected: boolean;
  googleDriveOAuthEmail?: string | null;
  oauthRedirectUri: string;
  connectionVerified: boolean;
  connectionVerifiedAt?: string | null;
  googleDriveNeedsReconnect?: boolean;
  fallbackActive?: boolean;
  googleDriveLastError?: {
    code: string;
    message: string;
    occurredAt: string;
  } | null;
  auditRetentionDays?: number;
  usage?: {
    databaseBytes: number;
    orphans?: { available: boolean; total: number; photos: number; documents: number };
    minio: {
      available: boolean;
      totalBytes: number;
      totalFiles: number;
      photos: { bytes: number; files: number };
      documents: { bytes: number; files: number };
      other: { bytes: number; files: number };
    };
    pendingDriveSync?: {
      available: boolean;
      totalBytes: number;
      totalFiles: number;
      photos: { bytes: number; files: number };
      documents: { bytes: number; files: number };
      other: { bytes: number; files: number };
    };
  };
}

export interface OperationalDataDeleteInput {
  fromDate: string;
  toDate: string;
  attendance: boolean;
  schedules: boolean;
  files: boolean;
  currentPassword: string;
}

export interface OperationalDataDeleteReport {
  attendance: number;
  corrections: number;
  schedules: number;
  overrides: number;
  queuedFiles: number;
  fromDate: string;
  toDate: string;
}

export interface OrphanStorageCleanupReport {
  queued: number;
  photos: number;
  documents: number;
}

export interface StorageMigrationReport {
  scanned: number;
  bytesScanned: number;
  migrated: number;
  alreadyPresent: number;
  deletedFromMinio: number;
  failures: Array<{ key: string; message: string }>;
}

export function useStorageSettings(enabled = true) {
  return useQuery({
    queryKey: ["settings", "storage"],
    queryFn: async () => (await api.get<StorageSettings>("/settings/storage")).data,
    enabled,
  });
}

export function useUpdateStorageSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (settings: { auditRetentionDays: number }) =>
      (await api.put<StorageSettings>("/settings/storage", settings)).data,
    onSuccess: (settings) => {
      queryClient.setQueryData(["settings", "storage"], settings);
      void queryClient.invalidateQueries({ queryKey: ["settings", "storage"] });
    },
  });
}

export function useUpdateGoogleDriveOAuthSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (settings: { clientId: string; clientSecret?: string; folderId: string }) =>
      (await api.put<StorageSettings>("/settings/storage/google-drive/oauth", settings)).data,
    onSuccess: (settings) => queryClient.setQueryData(["settings", "storage"], settings),
  });
}

export function useStartGoogleDriveOAuth() {
  return useMutation({
    mutationFn: async () =>
      (await api.post<{ url: string; redirectUri: string }>("/settings/storage/google-drive/oauth/start")).data,
  });
}

export function useTestGoogleDriveConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.post<{ connected: boolean; folderName: string; clientEmail: string }>("/settings/storage/google-drive/test")).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["settings", "storage"] }),
  });
}

export function useSelectStorageProvider() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (provider: "MINIO" | "GOOGLE_DRIVE") =>
      (await api.put<StorageSettings>("/settings/storage/provider", { provider })).data,
    onSuccess: (settings) => queryClient.setQueryData(["settings", "storage"], settings),
  });
}

export function useMigrateStorageCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (category: "photos" | "documents") =>
      (await api.post<StorageMigrationReport>("/settings/storage/migrate", { category })).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["settings", "storage"] }),
  });
}

export function useCleanupOrphanStorage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (currentPassword: string) =>
      (await api.post<OrphanStorageCleanupReport>("/settings/storage/orphans/cleanup", { currentPassword })).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["settings", "storage"] }),
  });
}

export function useBulkDeleteOperationalData() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: OperationalDataDeleteInput) =>
      (await api.post<OperationalDataDeleteReport>("/settings/maintenance/bulk-delete", input)).data,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["attendance"] }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
        queryClient.invalidateQueries({ queryKey: ["settings", "storage"] }),
        queryClient.invalidateQueries({ queryKey: ["settings", "backup-summary"] }),
      ]);
    },
  });
}

function resolveAssetUrl(raw?: string | null): string | null {
  if (!raw) return null;
  if (/^(https?:|data:|blob:)/i.test(raw)) return raw;
  try {
    const base = `${resolveClientApiBaseUrl()}/`;
    const origin =
      typeof window !== "undefined" ? window.location.origin : "http://localhost";
    const resolvedBase = base.startsWith("/")
      ? new URL(base, origin).toString()
      : base;
    return new URL(raw, resolvedBase).toString();
  } catch {
    return raw;
  }
}

function resolveBrandingUrls<
  T extends { logoUrl?: string | null; shareImageUrl?: string | null },
>(value: T): T {
  return {
    ...value,
    ...(value.logoUrl ? { logoUrl: resolveAssetUrl(value.logoUrl) } : {}),
    ...(value.shareImageUrl
      ? { shareImageUrl: resolveAssetUrl(value.shareImageUrl) }
      : {}),
  };
}
export interface Branch {
  id: string;
  code: string;
  name: string;
  address?: string | null;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  isActive: boolean;
  displayOrder: number;
}
export type CreateBranch = Omit<Branch, "id" | "displayOrder"> & { displayOrder?: number };
export interface BranchLocation {
  id: string;
  branchId: string;
  code: string;
  name: string;
  address?: string | null;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  allowRemote: boolean;
  isActive: boolean;
}
export type CreateBranchLocation = Omit<BranchLocation, "id" | "branchId">;
export interface AttendancePolicy {
  requireGps: boolean;
  attendanceMovementSensitivity: number;
  livenessMode: CompanySetting["livenessMode"];
  faceMatchThreshold?: number;
  faceDuplicateThreshold: number;
  faceRecognitionEnabled: boolean;
  attendancePhotoEnhancementEnabled: boolean;
  auditRetentionDays: number;
  rosterAutoGenerateEnabled: boolean;
  rosterGenerationDay: number;
  attendanceIncidentThreshold?: number;
  retroactiveApprovalMaxDays?: number;
}
export interface PayrollSetting {
  payrollMode: "MONTHLY" | "HOURLY" | "SHIFT" | "HYBRID";
  workUnitMode: "DAILY" | "HOURLY";
  payrollCutoffDay: number;
  timesheetStartDay: number;
  timesheetEndDay: number;
  latePenaltyPerMinute: number;
  missingPunchPenalty: number;
  overtimeTriggerMinutes: number;
  overtimeMultiplier: number;
}
export interface IntegrationSetting {
  integrationApiEnabled: boolean;
  integrationAllowedOrigins: string[];
  trustedWebOrigins?: string[];
}
export type IntegrationKpiField = IntegrationKpiFieldDto;
export interface WorkSchedule {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  secondStartTime?: string | null;
  secondEndTime?: string | null;
  displayOrder: number;
}
export type WorkScheduleInput = Omit<WorkSchedule, "id" | "displayOrder"> & { displayOrder?: number };
export type EmploymentType =
  | "VAN_PHONG"
  | "CUA_HANG_POS"
  | "CONG_TRUONG"
  | "TU_XA"
  | "CA_KIP";

export function useCompanySetting(enabled = true) {
  return useQuery({
    queryKey: ["settings", "company"],
    queryFn: async () =>
      resolveBrandingUrls((await api.get<CompanySetting>("/settings/company")).data),
    enabled,
  });
}

export function useCompanyBranding() {
  return useQuery({
    queryKey: ["settings", "branding"],
    queryFn: async () =>
      resolveBrandingUrls((await api.get<CompanyBranding>("/settings/branding")).data),
    staleTime: 30 * 60 * 1000,
  });
}

export function useUpdateCompanySetting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (setting: UpdateCompanySettingPayload) =>
      resolveBrandingUrls(
        (await api.put<CompanySettingResponse>("/settings/company", setting))
          .data,
      ),
    onSuccess: (setting) => {
      queryClient.setQueryData(["settings", "company"], setting);
      queryClient.setQueryData(["settings", "branding"], {
        companyName: setting.companyName,
        logoUrl: setting.logoUrl,
        shareImageUrl: setting.shareImageUrl,
      });
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ["payroll", "payslips"] }),
        queryClient.invalidateQueries({ queryKey: ["payroll", "cutoff"] }),
        queryClient.invalidateQueries({
          queryKey: settingsPhase2Keys.timesheetCutoff,
        }),
      ]);
    },
  });
}

export function useBranches(enabled = true) {
  return useQuery({
    queryKey: ["settings", "branches"],
    queryFn: async () => (await api.get<Branch[]>("/settings/branches")).data,
    enabled,
  });
}
export function useCreateBranch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (branch: CreateBranch) =>
      (await api.post<Branch>("/settings/branches", branch)).data,
    onSuccess: (branch) => {
      queryClient.setQueryData<Branch[]>(
        ["settings", "branches"],
        (items = []) => [...items, branch],
      );
      queryClient.invalidateQueries({ queryKey: ["settings", "branches"] });
    },
  });
}
export function useUpdateBranch(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (branch: Partial<CreateBranch>) =>
      (await api.put<Branch>(`/settings/branches/${id}`, branch)).data,
    onSuccess: (branch) => {
      queryClient.setQueryData<Branch[]>(
        ["settings", "branches"],
        (items = []) =>
          items.map((item) => (item.id === branch.id ? branch : item)),
      );
      queryClient.invalidateQueries({ queryKey: ["settings", "branches"] });
    },
  });
}
export function useDeleteBranch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, currentPassword }: { id: string; currentPassword: string }) =>
      (await api.delete(`/settings/branches/${id}`, { data: { currentPassword } })).data,
    onSuccess: (_result, { id }) => {
      queryClient.setQueryData<Branch[]>(
        ["settings", "branches"],
        (items = []) => items.filter((item) => item.id !== id),
      );
      queryClient.invalidateQueries({ queryKey: ["settings", "branches"] });
      queryClient.invalidateQueries({ queryKey: ["employees"] });
    },
  });
}
export function useReorderBranches() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (branchIds: string[]) =>
      (await api.put<Branch[]>("/settings/branches/order", { branchIds })).data,
    onSuccess: (branches) => {
      queryClient.setQueryData(["settings", "branches"], branches);
      toast.success("Đã lưu thứ tự chi nhánh.");
    },
    onError: () => toast.error("Không thể lưu thứ tự chi nhánh."),
  });
}
function useSettingMutation<T>(path: string, queryKey: string[]) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (value: T) => (await api.put(path, value)).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });
}

export function useAttendancePolicy(enabled = true) {
  return useQuery({
    queryKey: ["settings", "attendance-policy"],
    queryFn: async () =>
      (await api.get<AttendancePolicy>("/settings/attendance-policy")).data,
    enabled,
  });
}
export function useUpdateAttendancePolicy() {
  return useSettingMutation<Partial<AttendancePolicy>>(
    "/settings/attendance-policy",
    ["settings", "attendance-policy"],
  );
}
export function useEmploymentTypes() {
  return useQuery({
    queryKey: ["settings", "employment-types"],
    queryFn: async () =>
      (
        await api.get<{ employmentTypes: EmploymentType[] }>(
          "/settings/employment-types",
        )
      ).data,
  });
}
export function useUpdateEmploymentTypes() {
  return useSettingMutation<{ employmentTypes: EmploymentType[] }>(
    "/settings/employment-types",
    ["settings", "employment-types"],
  );
}
export function usePayrollSetting(enabled = true) {
  return useQuery({
    queryKey: ["settings", "payroll"],
    queryFn: async () =>
      (await api.get<PayrollSetting>("/settings/payroll")).data,
    enabled,
  });
}
export function useUpdatePayrollSetting() {
  return useSettingMutation<Partial<PayrollSetting>>("/settings/payroll", [
    "settings",
    "payroll",
  ]);
}
export function useIntegrationSettings(enabled = true) {
  return useQuery({
    queryKey: ["settings", "integration"],
    queryFn: async () =>
      (await api.get<IntegrationSettingsResponse>("/settings/integration"))
        .data,
    enabled,
  });
}
export function useUpdateIntegrationSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdateIntegrationSettingsPayload) =>
      (
        await api.put<IntegrationSettingsResponse>(
          "/settings/integration",
          payload,
        )
      ).data,
    onSuccess: (updated) => {
      queryClient.setQueryData(["settings", "integration"], updated);
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ["settings", "integration"] }),
        queryClient.invalidateQueries({ queryKey: ["settings", "company"] }),
      ]);
    },
  });
}
export function useIntegrationSetting(enabled = true) {
  return useIntegrationSettings(enabled);
}
export function useUpdateIntegrationSetting() {
  return useUpdateIntegrationSettings();
}
export function useIntegrationKpiFields(enabled = true) {
  return useQuery({
    queryKey: ["integrations", "kpi-fields"],
    queryFn: async () =>
      (
        await api.get<IntegrationKpiFieldDto[]>(
          "/integrations/api-keys/kpi-fields",
        )
      ).data,
    enabled,
  });
}
export function useCreateIntegrationKpiField() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      field: CreateIntegrationKpiFieldPayload & { isActive?: boolean },
    ) =>
      (
        await api.post<IntegrationKpiFieldDto>(
          "/integrations/api-keys/kpi-fields",
          field,
        )
      ).data,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["integrations", "kpi-fields"],
      }),
  });
}
export function useDeleteIntegrationKpiField() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (
        await api.delete<{ success: true }>(
          `/integrations/api-keys/kpi-fields/${encodeURIComponent(id)}`,
        )
      ).data,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["integrations", "kpi-fields"],
      }),
  });
}
export function useWorkSchedules(enabled = true) {
  return useQuery({
    queryKey: ["settings", "work-schedules"],
    queryFn: async () =>
      (await api.get<WorkSchedule[]>("/attendance/schedules")).data,
    enabled,
  });
}
export function useCreateWorkSchedule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (schedule: WorkScheduleInput) =>
      (await api.post<WorkSchedule>("/attendance/schedules", schedule)).data,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["settings", "work-schedules"],
      }),
  });
}
export function useUpdateWorkSchedule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...schedule }: WorkSchedule) =>
      (await api.put<WorkSchedule>(`/attendance/schedules/${id}`, schedule))
        .data,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["settings", "work-schedules"],
      }),
  });
}
export function useDeleteWorkSchedule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await api.delete(`/attendance/schedules/${id}`)).data,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["settings", "work-schedules"],
      }),
  });
}
export function useReorderWorkSchedules() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (scheduleIds: string[]) =>
      (await api.put<WorkSchedule[]>("/attendance/schedules/order", { scheduleIds })).data,
    onSuccess: (schedules) => {
      queryClient.setQueryData(["settings", "work-schedules"], schedules);
      toast.success("Đã lưu thứ tự ca làm.");
    },
    onError: () => toast.error("Không thể lưu thứ tự ca làm."),
  });
}

// ============================================================================
// PHA 2 — CHẶNG 1: QUY TẮC CÔNG FT/PT, NGÀY NGHỈ LỄ & LỊCH LÀM VIỆC CHUẨN
// ============================================================================

export function getSettingsErrorStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}

export function extractSettingsError(
  error: unknown,
  fallback: string,
  options?: { conflictMessage?: string },
): string {
  const status = getSettingsErrorStatus(error);
  const rawMessage = (
    error as { response?: { data?: { message?: string | string[] } } }
  )?.response?.data?.message;
  const joined = Array.isArray(rawMessage)
    ? rawMessage.filter(Boolean).join(", ")
    : typeof rawMessage === "string"
      ? rawMessage.trim()
      : "";

  if (status === 409 && options?.conflictMessage) {
    if (joined && /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(joined)) {
      return joined;
    }
    return options.conflictMessage;
  }

  return joined || fallback;
}

export const settingsPhase2Keys = {
  attendanceRules: ["settings", "attendance-rules"] as const,
  workCalendar: ["settings", "work-calendar"] as const,
  holidaysAll: ["settings", "holidays"] as const,
  holidaysByYear: (year: number) => ["settings", "holidays", year] as const,
  timesheetCutoff: ["settings", "timesheet-cutoff"] as const,
};

export async function fetchAttendanceRules(): Promise<AttendanceRulesResponse> {
  const { data } = await api.get<AttendanceRulesResponse>(
    "/settings/attendance-rules",
  );
  return data;
}

export async function updateAttendanceRules(
  payload: UpdateAttendanceRulesPayload,
): Promise<AttendanceRulesResponse> {
  const { data } = await api.put<AttendanceRulesResponse>(
    "/settings/attendance-rules",
    payload,
  );
  return data;
}

export function useAttendanceRules(enabled = true) {
  return useQuery({
    queryKey: settingsPhase2Keys.attendanceRules,
    queryFn: fetchAttendanceRules,
    enabled,
  });
}

export function useUpdateAttendanceRules() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateAttendanceRules,
    onSuccess: (updated) => {
      queryClient.setQueryData(settingsPhase2Keys.attendanceRules, updated);
      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: settingsPhase2Keys.attendanceRules,
        }),
        queryClient.invalidateQueries({
          queryKey: ["settings", "attendance-policy"],
        }),
        queryClient.invalidateQueries({ queryKey: ["settings", "payroll"] }),
        queryClient.invalidateQueries({ queryKey: ["payroll", "settings"] }),
        queryClient.invalidateQueries({ queryKey: ["payroll", "policies"] }),
      ]);
    },
  });
}

export async function fetchWorkCalendar(): Promise<WorkCalendarResponse> {
  const { data } = await api.get<WorkCalendarResponse>(
    "/settings/work-calendar",
  );
  return data;
}

export async function updateWorkCalendar(
  payload: UpdateWorkCalendarPayload,
): Promise<WorkCalendarResponse> {
  const { data } = await api.put<WorkCalendarResponse>(
    "/settings/work-calendar",
    payload,
  );
  return data;
}

export function useWorkCalendar(enabled = true) {
  return useQuery({
    queryKey: settingsPhase2Keys.workCalendar,
    queryFn: fetchWorkCalendar,
    enabled,
  });
}

export function useUpdateWorkCalendar() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateWorkCalendar,
    onSuccess: (updated) => {
      queryClient.setQueryData(settingsPhase2Keys.workCalendar, updated);
      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: settingsPhase2Keys.workCalendar,
        }),
        queryClient.invalidateQueries({
          queryKey: settingsPhase2Keys.holidaysAll,
        }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
      ]);
    },
  });
}

export async function fetchCompanyHolidays(
  year?: number,
): Promise<CompanyHolidayListResponse> {
  const { data } = await api.get<CompanyHolidayListResponse>(
    "/settings/holidays",
    { params: year ? { year } : undefined },
  );
  return data;
}

export async function createCompanyHoliday(
  payload: CreateCompanyHolidayPayload,
): Promise<CompanyHolidayDto> {
  const { data } = await api.post<CompanyHolidayDto>(
    "/settings/holidays",
    payload,
  );
  return data;
}

export async function updateCompanyHoliday(
  id: string,
  payload: UpdateCompanyHolidayPayload,
): Promise<CompanyHolidayDto> {
  const { data } = await api.put<CompanyHolidayDto>(
    `/settings/holidays/${id}`,
    payload,
  );
  return data;
}

export async function deleteCompanyHoliday(
  id: string,
): Promise<{ success: boolean; id: string }> {
  const { data } = await api.delete<{ success: boolean; id: string }>(
    `/settings/holidays/${id}`,
  );
  return data;
}

export async function copyCompanyHolidayYear(
  payload: CopyHolidayYearPayload,
): Promise<CopyHolidayYearResponse> {
  const { data } = await api.post<CopyHolidayYearResponse>(
    "/settings/holidays/copy-year",
    payload,
  );
  return data;
}

export function useCompanyHolidays(year: number, enabled = true) {
  return useQuery({
    queryKey: settingsPhase2Keys.holidaysByYear(year),
    queryFn: () => fetchCompanyHolidays(year),
    enabled,
  });
}

export function useCreateCompanyHoliday() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createCompanyHoliday,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: settingsPhase2Keys.holidaysAll,
        }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
      ]),
  });
}

export function useUpdateCompanyHoliday() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: UpdateCompanyHolidayPayload;
    }) => updateCompanyHoliday(id, payload),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: settingsPhase2Keys.holidaysAll,
        }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
      ]),
  });
}

export function useDeleteCompanyHoliday() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteCompanyHoliday,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: settingsPhase2Keys.holidaysAll,
        }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
      ]),
  });
}

export function useCopyCompanyHolidayYear() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: copyCompanyHolidayYear,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: settingsPhase2Keys.holidaysAll,
        }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
      ]),
  });
}

// ============================================================================
// PHA 2 — CHẶNG 5: CHỐT CÔNG (CHỈ NHẮC HẠN, KHÔNG TỰ KHÓA KỲ)
// ============================================================================

export async function fetchTimesheetCutoffSettings(): Promise<TimesheetCutoffSettingsResponse> {
  const { data } = await api.get<TimesheetCutoffSettingsResponse>(
    "/settings/timesheet-cutoff",
  );
  return data;
}

export async function updateTimesheetCutoffSettings(
  payload: UpdateTimesheetCutoffSettingsPayload,
): Promise<TimesheetCutoffSettingsResponse> {
  const { data } = await api.put<TimesheetCutoffSettingsResponse>(
    "/settings/timesheet-cutoff",
    payload,
  );
  return data;
}

export function useTimesheetCutoffSettings(enabled = true) {
  return useQuery({
    queryKey: settingsPhase2Keys.timesheetCutoff,
    queryFn: fetchTimesheetCutoffSettings,
    enabled,
    retry: (failureCount, error) =>
      getSettingsErrorStatus(error) !== 403 && failureCount < 1,
  });
}

export function useUpdateTimesheetCutoffSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateTimesheetCutoffSettings,
    onSuccess: (updated) => {
      queryClient.setQueryData(settingsPhase2Keys.timesheetCutoff, updated);
      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: settingsPhase2Keys.timesheetCutoff,
        }),
        queryClient.invalidateQueries({
          queryKey: ["settings", "attendance-policy"],
        }),
        queryClient.invalidateQueries({
          queryKey: ["attendance", "incidents"],
        }),
      ]);
    },
  });
}

// ============================================================================
// PHA 3 — CHẶNG 1/6: PHIÊN ĐĂNG NHẬP & CHÍNH SÁCH MẬT KHẨU
// ============================================================================

export const securityPhase3Keys = {
  sessionSettings: ["security", "session-settings"] as const,
  sessionsAll: ["security", "sessions"] as const,
  sessions: (params?: { search?: string; userId?: string; limit?: number }) =>
    ["security", "sessions", params ?? {}] as const,
  passwordPolicy: ["security", "password-policy"] as const,
  passwordRequirements: ["auth", "password-requirements"] as const,
};

export function useSessionSettings(enabled = true) {
  return useQuery({
    queryKey: securityPhase3Keys.sessionSettings,
    queryFn: async () =>
      (await api.get<SessionPolicySettingsResponse>("/security/session-settings"))
        .data,
    enabled,
    retry: (failureCount, error) =>
      getSettingsErrorStatus(error) !== 403 && failureCount < 1,
  });
}

export function useUpdateSessionSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdateSessionPolicySettingsPayload) =>
      (
        await api.put<SessionPolicySettingsResponse>(
          "/security/session-settings",
          payload,
        )
      ).data,
    onSuccess: (updated) => {
      queryClient.setQueryData(securityPhase3Keys.sessionSettings, updated);
      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: securityPhase3Keys.sessionSettings,
        }),
        queryClient.invalidateQueries({
          queryKey: securityPhase3Keys.sessionsAll,
        }),
      ]);
    },
  });
}

export function useActiveSessions(
  params?: { search?: string; userId?: string; limit?: number },
  enabled = true,
) {
  const normalizedParams = {
    search: params?.search?.trim() || undefined,
    userId: params?.userId?.trim() || undefined,
    limit: params?.limit ?? 100,
  };
  return useQuery({
    queryKey: securityPhase3Keys.sessions(normalizedParams),
    queryFn: async () =>
      (
        await api.get<ActiveSessionsListResponse>("/security/sessions", {
          params: normalizedParams,
        })
      ).data,
    enabled,
    retry: (failureCount, error) =>
      getSettingsErrorStatus(error) !== 403 && failureCount < 1,
  });
}

export function useRevokeSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (sessionId: string) =>
      (
        await api.delete<RevokeSessionResponse>(
          `/security/sessions/${encodeURIComponent(sessionId)}`,
        )
      ).data,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: securityPhase3Keys.sessionsAll,
        }),
        queryClient.invalidateQueries({
          queryKey: securityPhase3Keys.sessionSettings,
        }),
      ]),
  });
}

export function useRevokeAllSessions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: RevokeAllSessionsPayload) =>
      (
        await api.post<RevokeAllSessionsResponse>(
          "/security/sessions/revoke-all",
          payload,
        )
      ).data,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: securityPhase3Keys.sessionsAll,
        }),
        queryClient.invalidateQueries({
          queryKey: securityPhase3Keys.sessionSettings,
        }),
      ]),
  });
}

export function usePasswordPolicy(enabled = true) {
  return useQuery({
    queryKey: securityPhase3Keys.passwordPolicy,
    queryFn: async () =>
      (await api.get<PasswordPolicyResponse>("/security/password-policy"))
        .data,
    enabled,
    retry: (failureCount, error) =>
      getSettingsErrorStatus(error) !== 403 && failureCount < 1,
  });
}

export function useUpdatePasswordPolicy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdatePasswordPolicyPayload) =>
      (
        await api.put<PasswordPolicyResponse>(
          "/security/password-policy",
          payload,
        )
      ).data,
    onSuccess: (updated) => {
      queryClient.setQueryData(securityPhase3Keys.passwordPolicy, updated);
      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: securityPhase3Keys.passwordPolicy,
        }),
        queryClient.invalidateQueries({
          queryKey: securityPhase3Keys.passwordRequirements,
        }),
      ]);
    },
  });
}

export function usePasswordRequirements(enabled = true) {
  return useQuery({
    queryKey: securityPhase3Keys.passwordRequirements,
    queryFn: async () =>
      (
        await api.get<PasswordRequirementsResponse>(
          "/auth/password-requirements",
        )
      ).data,
    enabled,
    staleTime: 60_000,
  });
}

// ============================================================================
// PHA 3 — CHẶNG 2/6: LOẠI NGHỈ PHÉP & CHÍNH SÁCH THỬ VIỆC MẶC ĐỊNH
// ============================================================================

export const leaveTypesPhase3Keys = {
  settings: ["settings", "leave-types"] as const,
  leaveTypes: ["leave", "types"] as const,
};

export function useLeaveTypesSettings(enabled = true) {
  return useQuery({
    queryKey: leaveTypesPhase3Keys.settings,
    queryFn: async () =>
      (await api.get<LeaveTypesSettingsResponse>("/settings/leave-types")).data,
    enabled,
    retry: (failureCount, error) =>
      getSettingsErrorStatus(error) !== 403 && failureCount < 1,
  });
}

export function useCreateLeaveType() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateLeaveTypePayload) =>
      (await api.post<LeaveTypeAdminDto>("/settings/leave-types", payload))
        .data,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: leaveTypesPhase3Keys.settings,
        }),
        queryClient.invalidateQueries({
          queryKey: leaveTypesPhase3Keys.leaveTypes,
        }),
      ]),
  });
}

export function useUpdateLeaveType() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: string;
      payload: UpdateLeaveTypePayload;
    }) =>
      (
        await api.put<LeaveTypeAdminDto>(
          `/settings/leave-types/${encodeURIComponent(id)}`,
          payload,
        )
      ).data,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: leaveTypesPhase3Keys.settings,
        }),
        queryClient.invalidateQueries({
          queryKey: leaveTypesPhase3Keys.leaveTypes,
        }),
        queryClient.invalidateQueries({ queryKey: ["payroll", "payslips"] }),
      ]),
  });
}

export function useToggleLeaveType() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      isActive,
    }: {
      id: string;
      isActive?: boolean;
    }) => {
      const body: ToggleLeaveTypePayload =
        typeof isActive === "boolean" ? { isActive } : {};
      return (
        await api.patch<LeaveTypeAdminDto>(
          `/settings/leave-types/${encodeURIComponent(id)}/toggle`,
          body,
        )
      ).data;
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<LeaveTypesSettingsResponse>(
        leaveTypesPhase3Keys.settings,
        (prev) =>
          prev
            ? {
                ...prev,
                items: prev.items.map((item) =>
                  item.id === updated.id ? updated : item,
                ),
              }
            : prev,
      );
      return Promise.all([
        queryClient.invalidateQueries({
          queryKey: leaveTypesPhase3Keys.settings,
        }),
        queryClient.invalidateQueries({
          queryKey: leaveTypesPhase3Keys.leaveTypes,
        }),
      ]);
    },
  });
}

export function useReorderLeaveTypes() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (orderedIds: string[]) => {
      const body: ReorderLeaveTypesPayload = { orderedIds };
      return (
        await api.put<ReorderLeaveTypesResponse>(
          "/settings/leave-types/reorder",
          body,
        )
      ).data;
    },
    onSuccess: (result) => {
      queryClient.setQueryData<LeaveTypesSettingsResponse>(
        leaveTypesPhase3Keys.settings,
        (prev) =>
          prev
            ? {
                ...prev,
                items: result.items,
              }
            : prev,
      );
      return Promise.all([
        queryClient.invalidateQueries({
          queryKey: leaveTypesPhase3Keys.settings,
        }),
        queryClient.invalidateQueries({
          queryKey: leaveTypesPhase3Keys.leaveTypes,
        }),
      ]);
    },
  });
}

export function useDeleteLeaveType() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (
        await api.delete<DeleteLeaveTypeResponse>(
          `/settings/leave-types/${encodeURIComponent(id)}`,
        )
      ).data,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: leaveTypesPhase3Keys.settings,
        }),
        queryClient.invalidateQueries({
          queryKey: leaveTypesPhase3Keys.leaveTypes,
        }),
      ]),
  });
}

export function useUpdateProbationPolicy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdateProbationPolicyPayload) =>
      (
        await api.put<ProbationPolicyResponse>(
          "/settings/leave-types/probation-policy",
          payload,
        )
      ).data,
    onSuccess: (updated) => {
      queryClient.setQueryData<LeaveTypesSettingsResponse>(
        leaveTypesPhase3Keys.settings,
        (prev) =>
          prev
            ? {
                ...prev,
                defaultProbationDays: updated.defaultProbationDays,
                updatedAt: updated.updatedAt,
              }
            : prev,
      );
      return queryClient.invalidateQueries({
        queryKey: leaveTypesPhase3Keys.settings,
      });
    },
  });
}

// ============================================================================
// PHA 3 — CHẶNG 3/6: KÊNH THÔNG BÁO (SMTP) & MẪU THÔNG BÁO SỰ KIỆN
// ============================================================================

export const notificationChannelsPhase3Keys = {
  settings: ["settings", "notification-channels"] as const,
};

export function useNotificationChannelsSettings(enabled = true) {
  return useQuery({
    queryKey: notificationChannelsPhase3Keys.settings,
    queryFn: async () =>
      (
        await api.get<NotificationChannelsSettingsResponse>(
          "/settings/notification-channels",
        )
      ).data,
    enabled,
    retry: (failureCount, error) =>
      getSettingsErrorStatus(error) !== 403 && failureCount < 1,
  });
}

export function useUpdateNotificationChannelsSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdateNotificationChannelSettingsPayload) =>
      (
        await api.put<NotificationChannelSettingsDto>(
          "/settings/notification-channels",
          payload,
        )
      ).data,
    onSuccess: (updated) => {
      queryClient.setQueryData<NotificationChannelsSettingsResponse>(
        notificationChannelsPhase3Keys.settings,
        (prev) => (prev ? { ...prev, settings: updated } : prev),
      );
      return queryClient.invalidateQueries({
        queryKey: notificationChannelsPhase3Keys.settings,
      });
    },
  });
}

export function useTestNotificationSmtp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: TestNotificationSmtpPayload) =>
      (
        await api.post<TestNotificationSmtpResponse>(
          "/settings/notification-channels/test-smtp",
          payload,
        )
      ).data,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: notificationChannelsPhase3Keys.settings,
      }),
  });
}

export function usePreviewNotificationTemplate() {
  return useMutation({
    mutationFn: async (payload: PreviewNotificationTemplatePayload) =>
      (
        await api.post<PreviewNotificationTemplateResponse>(
          "/settings/notification-templates/preview",
          payload,
        )
      ).data,
  });
}

export function useUpdateNotificationTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      eventKey,
      payload,
    }: {
      eventKey: string;
      payload: UpdateNotificationTemplatePayload;
    }) =>
      (
        await api.put<NotificationTemplateDto>(
          `/settings/notification-templates/${encodeURIComponent(eventKey)}`,
          payload,
        )
      ).data,
    onSuccess: (updated) => {
      queryClient.setQueryData<NotificationChannelsSettingsResponse>(
        notificationChannelsPhase3Keys.settings,
        (prev) =>
          prev
            ? {
                ...prev,
                templates: prev.templates.map((item) =>
                  item.eventKey === updated.eventKey ? updated : item,
                ),
              }
            : prev,
      );
      return queryClient.invalidateQueries({
        queryKey: notificationChannelsPhase3Keys.settings,
      });
    },
  });
}

export function useResetNotificationTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (eventKey: string) =>
      (
        await api.post<NotificationTemplateDto>(
          `/settings/notification-templates/${encodeURIComponent(eventKey)}/reset`,
        )
      ).data,
    onSuccess: (updated) => {
      queryClient.setQueryData<NotificationChannelsSettingsResponse>(
        notificationChannelsPhase3Keys.settings,
        (prev) =>
          prev
            ? {
                ...prev,
                templates: prev.templates.map((item) =>
                  item.eventKey === updated.eventKey ? updated : item,
                ),
              }
            : prev,
      );
      return queryClient.invalidateQueries({
        queryKey: notificationChannelsPhase3Keys.settings,
      });
    },
  });
}

// ============================================================================
// PHA 3 — CHẶNG 4/6: SAO LƯU & KHÔI PHỤC CẤU HÌNH HỆ THỐNG (JSON)
// ============================================================================

export const backupPhase3Keys = {
  summary: ["settings", "backup-summary"] as const,
};

export function useBackupSummary(enabled = true) {
  return useQuery({
    queryKey: backupPhase3Keys.summary,
    queryFn: async () =>
      (await api.get<ConfigBackupSummaryResponse>("/settings/backup-summary"))
        .data,
    enabled,
    retry: (failureCount, error) =>
      getSettingsErrorStatus(error) !== 403 && failureCount < 1,
  });
}

export function useExportSystemConfig() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      (await api.get<SystemConfigBundleDto>("/settings/export-config")).data,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: backupPhase3Keys.summary,
      }),
  });
}

export function usePreviewImportConfig() {
  return useMutation({
    mutationFn: async (payload: ImportConfigPreviewPayload) =>
      (
        await api.post<ImportConfigPreviewResponse>(
          "/settings/import-config/preview",
          payload,
        )
      ).data,
  });
}

export function useImportSystemConfig() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: ImportConfigPayload) =>
      (
        await api.post<ImportConfigResultResponse>(
          "/settings/import-config",
          payload,
        )
      ).data,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["settings"] }),
        queryClient.invalidateQueries({ queryKey: ["payroll"] }),
        queryClient.invalidateQueries({ queryKey: ["security"] }),
        queryClient.invalidateQueries({ queryKey: ["integrations"] }),
        queryClient.invalidateQueries({ queryKey: ["leave"] }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
      ]),
  });
}

// ============================================================================
// PHA 3 — CHẶNG 5/6: BẢO MẬT IP (NGƯỠNG ĐĂNG NHẬP SAI & TRẠNG THÁI GEOIP)
// ============================================================================

export const ipSecurityPhase3Keys = {
  settings: ["security", "ip-settings"] as const,
};

export function useIpSecuritySettings(enabled = true) {
  return useQuery({
    queryKey: ipSecurityPhase3Keys.settings,
    queryFn: async () =>
      (await api.get<IpSecuritySettingsResponse>("/security/ip-settings")).data,
    enabled,
  });
}

export function useUpdateIpSecuritySettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdateIpSecuritySettingsPayload) =>
      (
        await api.put<IpSecuritySettingsResponse>(
          "/security/ip-settings",
          payload,
        )
      ).data,
    onSuccess: (updated) => {
      queryClient.setQueryData(ipSecurityPhase3Keys.settings, updated);
      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: ipSecurityPhase3Keys.settings,
        }),
        queryClient.invalidateQueries({ queryKey: ["security", "ip-blocks"] }),
        queryClient.invalidateQueries({
          queryKey: ["security", "ip-allowlist"],
        }),
        queryClient.invalidateQueries({
          queryKey: ["security", "current-ip"],
        }),
      ]);
    },
  });
}

// ============================================================================
// PHA 3 — CHẶNG 6/6: TÍCH HỢP (API KEYS, WEBHOOKS, DELIVERIES & REPLAY)
// ============================================================================

export interface IntegrationWebhookDeliveriesParams {
  status?: IntegrationWebhookDeliveryFilterStatus | "";
  subscriptionId?: string;
  limit?: number;
}

export const integrationPhase3Keys = {
  settings: ["settings", "integration"] as const,
  apiKeys: ["integrations", "api-keys"] as const,
  kpiFields: ["integrations", "kpi-fields"] as const,
  webhookCatalog: ["integrations", "webhook-catalog"] as const,
  webhooks: ["integrations", "webhooks"] as const,
  webhookDeliveriesAll: ["integrations", "webhook-deliveries"] as const,
  webhookDeliveries: (params: IntegrationWebhookDeliveriesParams = {}) =>
    [
      "integrations",
      "webhook-deliveries",
      params.status || "",
      params.subscriptionId || "",
      params.limit ?? 100,
    ] as const,
};

export function useIntegrationApiKeys(enabled = true) {
  return useQuery({
    queryKey: integrationPhase3Keys.apiKeys,
    queryFn: async () =>
      (await api.get<IntegrationApiKeyDto[]>("/integrations/api-keys")).data,
    enabled,
  });
}

export function useCreateIntegrationApiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateIntegrationApiKeyPayload) =>
      (
        await api.post<CreatedIntegrationApiKeyResponse>(
          "/integrations/api-keys",
          payload,
        )
      ).data,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: integrationPhase3Keys.apiKeys,
      }),
  });
}

export function useRevokeIntegrationApiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (
        await api.post<RevokeIntegrationApiKeyResponse>(
          `/integrations/api-keys/${encodeURIComponent(id)}/revoke`,
        )
      ).data,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: integrationPhase3Keys.apiKeys,
      }),
  });
}

export function useIntegrationWebhookCatalog(enabled = true) {
  return useQuery({
    queryKey: integrationPhase3Keys.webhookCatalog,
    queryFn: async () =>
      (
        await api.get<IntegrationWebhookCatalogResponse>(
          "/integrations/api-keys/webhooks/events",
        )
      ).data,
    enabled,
    staleTime: 10 * 60 * 1000,
  });
}

export function useIntegrationWebhooks(enabled = true) {
  return useQuery({
    queryKey: integrationPhase3Keys.webhooks,
    queryFn: async () =>
      (
        await api.get<IntegrationWebhookSubscriptionDto[]>(
          "/integrations/api-keys/webhooks",
        )
      ).data,
    enabled,
  });
}

export function useCreateIntegrationWebhook() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateIntegrationWebhookPayload) =>
      (
        await api.post<CreatedIntegrationWebhookResponse>(
          "/integrations/api-keys/webhooks",
          payload,
        )
      ).data,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: integrationPhase3Keys.webhooks,
      }),
  });
}

export function useUpdateIntegrationWebhook() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: string;
      payload: UpdateIntegrationWebhookPayload;
    }) =>
      (
        await api.patch<IntegrationWebhookSubscriptionDto>(
          `/integrations/api-keys/webhooks/${encodeURIComponent(id)}`,
          payload,
        )
      ).data,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: integrationPhase3Keys.webhooks,
        }),
        queryClient.invalidateQueries({
          queryKey: integrationPhase3Keys.webhookDeliveriesAll,
        }),
      ]),
  });
}

export function useDeleteIntegrationWebhook() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      input: string | { id: string; force?: boolean },
    ) => {
      const id = typeof input === "string" ? input : input.id;
      const force = typeof input === "string" ? false : Boolean(input.force);
      return (
        await api.delete<DeleteIntegrationWebhookResponse>(
          `/integrations/api-keys/webhooks/${encodeURIComponent(id)}`,
          { params: force ? { force: "true" } : undefined },
        )
      ).data;
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: integrationPhase3Keys.webhooks,
        }),
        queryClient.invalidateQueries({
          queryKey: integrationPhase3Keys.webhookDeliveriesAll,
        }),
      ]),
  });
}

export function useIntegrationWebhookDeliveries(
  params: IntegrationWebhookDeliveriesParams = {},
  enabled = true,
) {
  const normalized: IntegrationWebhookDeliveriesParams = {
    status: params.status || undefined,
    subscriptionId: params.subscriptionId || undefined,
    limit: params.limit ?? 100,
  };
  return useQuery({
    queryKey: integrationPhase3Keys.webhookDeliveries(normalized),
    queryFn: async () =>
      (
        await api.get<IntegrationWebhookDeliveryDto[]>(
          "/integrations/api-keys/webhooks/deliveries",
          {
            params: {
              ...(normalized.status ? { status: normalized.status } : {}),
              ...(normalized.subscriptionId
                ? { subscriptionId: normalized.subscriptionId }
                : {}),
              limit: normalized.limit ?? 100,
            },
          },
        )
      ).data,
    enabled,
  });
}

export function useReplayWebhookDelivery() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (
        await api.post<ReplayWebhookDeliveryResponse>(
          `/integrations/api-keys/webhooks/deliveries/${encodeURIComponent(id)}/replay`,
        )
      ).data,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: integrationPhase3Keys.webhookDeliveriesAll,
        }),
        queryClient.invalidateQueries({
          queryKey: integrationPhase3Keys.webhooks,
        }),
      ]),
  });
}
