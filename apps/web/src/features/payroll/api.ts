'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type {
  AttendancePenaltiesResponse,
  AttendancePenaltyBranchDto,
  AuthUser,
  CompensationEmployeeRef,
  CreateCompensationPayload,
  CutoffMonthTarget,
  EffectiveCompensationResponse,
  EmployeeCompensationProfile,
  PayrollCalculationSettings,
  PayrollCutoffSettingsResponse,
  PayrollPoliciesResponse,
  PayrollPolicyBranchDto,
  PayrollRoundingMode,
  PenaltyCalculationMode,
  SocialInsuranceBaseMode,
  SocialInsuranceBranchDto,
  SocialInsuranceSettingsResponse,
  UpdateAttendancePenaltiesPayload,
  UpdateAttendancePenaltyBranchPayload,
  UpdateCompensationPayload,
  UpdatePayrollCalculationSettingsPayload,
  UpdatePayrollCutoffSettingsPayload,
  UpdatePayrollPoliciesPayload,
  UpdatePayrollPolicyBranchPayload,
  UpdateSocialInsuranceBranchPayload,
  UpdateSocialInsuranceSettingsPayload,
} from '@nexus/shared';
import { api } from '@/lib/api-client';

export type PayrollPermissionScope = 'ALL' | 'BRANCH' | 'SELF' | 'NONE';

export type {
  AttendancePenaltiesResponse,
  AttendancePenaltyBranchDto,
  CreateCompensationPayload,
  CutoffMonthTarget,
  PayrollCalculationSettings,
  PayrollCutoffSettingsResponse,
  PayrollPoliciesResponse,
  PayrollPolicyBranchDto,
  PayrollRoundingMode,
  PenaltyCalculationMode,
  SocialInsuranceBaseMode,
  SocialInsuranceBranchDto,
  SocialInsuranceSettingsResponse,
  UpdateAttendancePenaltiesPayload,
  UpdateAttendancePenaltyBranchPayload,
  UpdateCompensationPayload,
  UpdatePayrollCalculationSettingsPayload,
  UpdatePayrollCutoffSettingsPayload,
  UpdatePayrollPoliciesPayload,
  UpdatePayrollPolicyBranchPayload,
  UpdateSocialInsuranceBranchPayload,
  UpdateSocialInsuranceSettingsPayload,
};

export interface CompensationEmployee extends CompensationEmployeeRef {
  branchName?: string | null;
  departmentName?: string | null;
  positionTitle?: string | null;
}

export interface EmployeeCompensation extends Omit<EmployeeCompensationProfile, 'employee'> {
  employee?: CompensationEmployee;
}

export interface EffectiveCompensationResult
  extends Omit<EffectiveCompensationResponse, 'compensation'> {
  compensation: EmployeeCompensation | null;
}

export const PAYROLL_ROUNDING_MODE_OPTIONS: ReadonlyArray<{
  value: PayrollRoundingMode;
  label: string;
}> = [
  { value: 'NEAREST', label: 'Gần nhất' },
  { value: 'UP', label: 'Làm tròn lên' },
  { value: 'DOWN', label: 'Làm tròn xuống' },
];

export const SOCIAL_INSURANCE_BASE_MODE_OPTIONS: ReadonlyArray<{
  value: SocialInsuranceBaseMode;
  label: string;
}> = [
  {
    value: 'COMPENSATION_SI_SALARY',
    label: 'Mức đóng riêng trong hồ sơ lương',
  },
  { value: 'BASE_SALARY', label: 'Lương cơ bản' },
  { value: 'FIXED_AMOUNT', label: 'Mức cố định toàn công ty' },
];

export const PENALTY_CALCULATION_MODE_OPTIONS: ReadonlyArray<{
  value: PenaltyCalculationMode;
  label: string;
}> = [
  { value: 'PER_MINUTE', label: 'Theo từng phút' },
  { value: 'FIXED_PER_OCCURRENCE', label: 'Cố định mỗi lần' },
];

export const CUTOFF_MONTH_TARGET_OPTIONS: ReadonlyArray<{
  value: CutoffMonthTarget;
  label: string;
}> = [
  { value: 'NEXT_MONTH', label: 'Tháng kế tiếp' },
  { value: 'SAME_MONTH', label: 'Cùng tháng' },
];

const vndFormatter = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 2,
});

const decimalFormatter = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 2,
});

export function formatVnd(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return '0đ';
  return `${vndFormatter.format(num)}đ`;
}

export function formatSignedVnd(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num) || num === 0) return '0đ';
  if (num > 0) return `+${vndFormatter.format(num)}đ`;
  return `-${vndFormatter.format(Math.abs(num))}đ`;
}

export function formatPayrollNumber(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return '0';
  return decimalFormatter.format(num);
}

export function getPayrollPermissionScope(
  user: AuthUser | null,
  permission: string,
): PayrollPermissionScope {
  if (!user) return 'NONE';
  if (user.isSuperAdmin || user.roles.some((role) => role.toLowerCase() === 'admin')) {
    return 'ALL';
  }
  return (
    user.permissionScopes?.[permission] ?? (user.permissions.includes(permission) ? 'ALL' : 'NONE')
  );
}

export function isForbiddenError(error: unknown): boolean {
  return (error as { response?: { status?: number } })?.response?.status === 403;
}

function errMsg(error: unknown, fallback: string): string {
  const msg = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data
    ?.message;
  if (Array.isArray(msg)) return msg.join(', ');
  return msg ?? fallback;
}

export function useCompensations(employeeId?: string, enabled = true) {
  return useQuery({
    queryKey: ['payroll', 'compensations', employeeId ?? 'all'],
    queryFn: async () =>
      (
        await api.get<EmployeeCompensation[]>('/payroll/compensations', {
          params: employeeId ? { employeeId } : undefined,
        })
      ).data,
    enabled,
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

/** Đơn giá giờ hiện hành của các nhân viên đang hiển thị (tối đa 100). */
export function useCurrentHourlyRates(employeeIds: string[], enabled = true) {
  const ids = [...employeeIds].sort().join(',');
  return useQuery({
    queryKey: ['payroll', 'compensations', 'current-rates', ids],
    queryFn: async () =>
      (
        await api.get<{ employeeId: string; hourlyRate: number }[]>(
          '/payroll/compensations/current-rates',
          { params: { employeeIds: ids } },
        )
      ).data,
    enabled: enabled && ids.length > 0,
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

export function useEffectiveCompensation(employeeId: string, date: string, enabled = true) {
  return useQuery({
    queryKey: ['payroll', 'compensations', 'effective', employeeId, date],
    queryFn: async () =>
      (
        await api.get<EffectiveCompensationResult>('/payroll/compensations/effective', {
          params: {
            employeeId,
            ...(date ? { date } : {}),
          },
        })
      ).data,
    enabled: enabled && Boolean(employeeId),
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

export function useCreateCompensation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateCompensationPayload) =>
      (await api.post<EmployeeCompensation>('/payroll/compensations', payload)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['payroll', 'compensations'] });
      void qc.invalidateQueries({ queryKey: ['employees'] });
      void qc.invalidateQueries({ queryKey: ['employee'] });
      toast.success('Đã lưu điều chỉnh lương');
    },
    onError: (error) => toast.error(errMsg(error, 'Không thể lưu điều chỉnh lương')),
  });
}

export function useUpdateCompensation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: UpdateCompensationPayload }) =>
      (await api.put<EmployeeCompensation>(`/payroll/compensations/${id}`, payload)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['payroll', 'compensations'] });
      void qc.invalidateQueries({ queryKey: ['employees'] });
      void qc.invalidateQueries({ queryKey: ['employee'] });
      toast.success('Đã cập nhật mức lương');
    },
    onError: (error) => toast.error(errMsg(error, 'Không thể cập nhật mức lương')),
  });
}

export function usePayrollCalculationSettings(enabled = true) {
  return useQuery({
    queryKey: ['payroll', 'settings'],
    queryFn: async () => (await api.get<PayrollCalculationSettings>('/payroll/settings')).data,
    enabled,
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

export function useUpdatePayrollCalculationSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdatePayrollCalculationSettingsPayload) =>
      (await api.put<PayrollCalculationSettings>('/payroll/settings', payload)).data,
    onSuccess: (updated) => {
      qc.setQueryData(['payroll', 'settings'], updated);
      void Promise.all([
        qc.invalidateQueries({ queryKey: ['payroll', 'settings'] }),
        qc.invalidateQueries({ queryKey: ['payroll', 'pre-lock-warnings'] }),
        qc.invalidateQueries({ queryKey: ['payroll', 'payslips'] }),
      ]);
      toast.success('Đã lưu cài đặt lương');
    },
    onError: (error) => toast.error(errMsg(error, 'Không thể lưu cài đặt lương')),
  });
}

export function usePayrollPolicies(enabled = true) {
  return useQuery({
    queryKey: ['payroll', 'policies'],
    queryFn: async () =>
      (await api.get<PayrollPoliciesResponse>('/payroll/settings/policies')).data,
    enabled,
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

export function useUpdatePayrollPolicies() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdatePayrollPoliciesPayload) =>
      (await api.put<PayrollPoliciesResponse>('/payroll/settings/policies', payload)).data,
    onSuccess: (updated) => {
      qc.setQueryData(['payroll', 'policies'], updated);
      void Promise.all([
        qc.invalidateQueries({ queryKey: ['payroll', 'policies'] }),
        qc.invalidateQueries({ queryKey: ['payroll', 'settings'] }),
        qc.invalidateQueries({ queryKey: ['settings', 'attendance-rules'] }),
      ]);
    },
  });
}

export function useSocialInsuranceSettings(enabled = true) {
  return useQuery({
    queryKey: ['payroll', 'social-insurance'],
    queryFn: async () =>
      (await api.get<SocialInsuranceSettingsResponse>('/payroll/settings/social-insurance')).data,
    enabled,
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

export function useUpdateSocialInsuranceSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdateSocialInsuranceSettingsPayload) =>
      (
        await api.put<SocialInsuranceSettingsResponse>(
          '/payroll/settings/social-insurance',
          payload,
        )
      ).data,
    onSuccess: (updated) => {
      qc.setQueryData(['payroll', 'social-insurance'], updated);
      void Promise.all([
        qc.invalidateQueries({ queryKey: ['payroll', 'social-insurance'] }),
        qc.invalidateQueries({ queryKey: ['payroll', 'settings'] }),
      ]);
    },
  });
}

export function useAttendancePenaltiesSettings(enabled = true) {
  return useQuery({
    queryKey: ['payroll', 'attendance-penalties'],
    queryFn: async () =>
      (await api.get<AttendancePenaltiesResponse>('/payroll/settings/attendance-penalties')).data,
    enabled,
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

export function useUpdateAttendancePenaltiesSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdateAttendancePenaltiesPayload) =>
      (
        await api.put<AttendancePenaltiesResponse>(
          '/payroll/settings/attendance-penalties',
          payload,
        )
      ).data,
    onSuccess: (updated) => {
      qc.setQueryData(['payroll', 'attendance-penalties'], updated);
      void Promise.all([
        qc.invalidateQueries({ queryKey: ['payroll', 'attendance-penalties'] }),
        qc.invalidateQueries({ queryKey: ['settings', 'payroll'] }),
      ]);
    },
  });
}

export function usePayrollCutoffSettings(enabled = true) {
  return useQuery({
    queryKey: ['payroll', 'cutoff'],
    queryFn: async () =>
      (await api.get<PayrollCutoffSettingsResponse>('/payroll/settings/cutoff')).data,
    enabled,
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

export function useUpdatePayrollCutoffSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdatePayrollCutoffSettingsPayload) =>
      (await api.put<PayrollCutoffSettingsResponse>('/payroll/settings/cutoff', payload)).data,
    onSuccess: (updated) => {
      qc.setQueryData(['payroll', 'cutoff'], updated);
      void Promise.all([
        qc.invalidateQueries({ queryKey: ['payroll', 'cutoff'] }),
        qc.invalidateQueries({ queryKey: ['settings', 'company'] }),
        qc.invalidateQueries({ queryKey: ['settings', 'payroll'] }),
        qc.invalidateQueries({ queryKey: ['payroll', 'payslips'] }),
      ]);
    },
  });
}
