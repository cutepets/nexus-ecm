'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  REWARD_PENALTY_UPLOAD_LIMITS,
  type ApproveRewardPenaltySlipInput,
  type CancelRewardPenaltySlipInput,
  type CreateRewardPenaltyReasonPayload,
  type CreateRewardPenaltySlipInput,
  type CreateRewardPenaltyUploadInput,
  type DeleteRewardPenaltyReasonResponse,
  type MarkRewardPenaltyLineCollectedInput,
  type ReorderRewardPenaltyReasonsPayload,
  type ReorderRewardPenaltyReasonsResponse,
  type ReturnRewardPenaltySlipInput,
  type RewardPenaltyAllowedMimeType,
  type RewardPenaltyAttachmentInput,
  type RewardPenaltyPresignedUploadResponse,
  type RewardPenaltyReason,
  type RewardPenaltyReasonListQuery,
  type RewardPenaltyReasonListResponse,
  type RewardPenaltySlipDetailResponse,
  type RewardPenaltySlipListQuery,
  type RewardPenaltySlipListResponse,
  type RewardPenaltySummaryQuery,
  type RewardPenaltySummaryResponse,
  type SubmitRewardPenaltySlipInput,
  type UpdateRewardPenaltyReasonPayload,
  type UpdateRewardPenaltySlipInput,
} from '@nexus/shared';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { getPayrollAdjustmentScope } from './helpers';

const BASE_PATH = '/payroll/reward-penalty-slips';
const REASONS_BASE_PATH = '/payroll/reward-penalty-reasons';

export const rewardPenaltyKeys = {
  all: ['payroll', 'reward-penalty-slips'] as const,
  list: (query: RewardPenaltySlipListQuery, scope: string) =>
    ['payroll', 'reward-penalty-slips', 'list', scope, query] as const,
  detail: (id: string, scope: string) =>
    ['payroll', 'reward-penalty-slips', 'detail', scope, id] as const,
  summary: (query: RewardPenaltySummaryQuery) =>
    ['payroll', 'reward-penalty-slips', 'summary', query] as const,
};

export const rewardPenaltyReasonKeys = {
  all: ['payroll', 'reward-penalty-reasons'] as const,
  list: (query: RewardPenaltyReasonListQuery, scope: string) =>
    ['payroll', 'reward-penalty-reasons', 'list', scope, query] as const,
};

export function isNotFoundError(error: unknown): boolean {
  return (error as { response?: { status?: number } })?.response?.status === 404;
}

export function isForbiddenError(error: unknown): boolean {
  return (error as { response?: { status?: number } })?.response?.status === 403;
}

export function isConflictError(error: unknown): boolean {
  return (error as { response?: { status?: number } })?.response?.status === 409;
}

function errMsg(error: unknown, fallback: string): string {
  const msg = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data
    ?.message;
  if (Array.isArray(msg)) return msg.join(', ');
  return msg ?? fallback;
}

function cleanQueryParams(query: RewardPenaltySlipListQuery): Record<string, string | number> {
  const params: Record<string, string | number> = {};
  if (query.payrollMonth) params.payrollMonth = query.payrollMonth;
  if (query.branchId) params.branchId = query.branchId;
  if (query.employeeId) params.employeeId = query.employeeId;
  if (query.type) params.type = query.type;
  if (query.handling) params.handling = query.handling;
  if (query.status) params.status = query.status;
  if (query.displayStatus) params.displayStatus = query.displayStatus;
  if (query.search?.trim()) params.search = query.search.trim();
  if (query.page) params.page = query.page;
  if (query.pageSize) params.pageSize = query.pageSize;
  return params;
}

export function useRewardPenaltySlips(query: RewardPenaltySlipListQuery, enabled = true) {
  const user = useAuthStore((state) => state.user);
  const scope = getPayrollAdjustmentScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.READ);
  const sanitizedQuery: RewardPenaltySlipListQuery =
    scope === 'SELF' ? { ...query, employeeId: undefined } : query;

  return useQuery<RewardPenaltySlipListResponse>({
    queryKey: rewardPenaltyKeys.list(sanitizedQuery, scope),
    queryFn: async () =>
      (
        await api.get<RewardPenaltySlipListResponse>(BASE_PATH, {
          params: cleanQueryParams(sanitizedQuery),
        })
      ).data,
    enabled: enabled && scope !== 'NONE',
    retry: (failureCount, error) =>
      !isForbiddenError(error) && !isNotFoundError(error) && failureCount < 1,
  });
}

export function useRewardPenaltySlip(id: string, enabled = true) {
  const user = useAuthStore((state) => state.user);
  const scope = getPayrollAdjustmentScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.READ);

  return useQuery<RewardPenaltySlipDetailResponse>({
    queryKey: rewardPenaltyKeys.detail(id, scope),
    queryFn: async () =>
      (await api.get<RewardPenaltySlipDetailResponse>(`${BASE_PATH}/${id}`)).data,
    enabled: enabled && Boolean(id) && scope !== 'NONE',
    retry: (failureCount, error) =>
      !isForbiddenError(error) && !isNotFoundError(error) && failureCount < 1,
  });
}

export function useCreateRewardPenaltySlip(options?: { silent?: boolean }) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateRewardPenaltySlipInput) =>
      (await api.post<RewardPenaltySlipDetailResponse>(BASE_PATH, payload)).data,
    onSuccess: (created) => {
      void qc.invalidateQueries({ queryKey: rewardPenaltyKeys.all });
      void qc.invalidateQueries({ queryKey: rewardPenaltyReasonKeys.all });
      if (!options?.silent) {
        toast.success(`Đã lưu nháp phiếu ${created.code}`);
      }
    },
    onError: (error) => {
      if (!options?.silent) {
        toast.error(errMsg(error, 'Không thể lập phiếu thưởng phạt'));
      }
    },
  });
}

export function useUpdateRewardPenaltySlip(options?: { silent?: boolean }) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: UpdateRewardPenaltySlipInput }) =>
      (await api.put<RewardPenaltySlipDetailResponse>(`${BASE_PATH}/${id}`, payload)).data,
    onSuccess: (updated) => {
      void qc.invalidateQueries({ queryKey: rewardPenaltyKeys.all });
      void qc.invalidateQueries({ queryKey: rewardPenaltyReasonKeys.all });
      if (!options?.silent) {
        toast.success(`Đã cập nhật phiếu ${updated.code}`);
      }
    },
    onError: (error) => {
      if (!options?.silent) {
        toast.error(errMsg(error, 'Không thể cập nhật phiếu'));
      }
    },
  });
}

export function useSubmitRewardPenaltySlip(options?: { silent?: boolean }) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload?: SubmitRewardPenaltySlipInput }) =>
      (await api.post<RewardPenaltySlipDetailResponse>(`${BASE_PATH}/${id}/submit`, payload ?? {}))
        .data,
    onSuccess: (submitted) => {
      void qc.invalidateQueries({ queryKey: rewardPenaltyKeys.all });
      if (!options?.silent) {
        toast.success(`Đã gửi phiếu ${submitted.code} chờ kiểm tra`);
      }
    },
    onError: (error) => {
      if (!options?.silent) {
        toast.error(errMsg(error, 'Không thể gửi kiểm tra'));
      }
    },
  });
}

export function useReturnRewardPenaltySlip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: ReturnRewardPenaltySlipInput }) =>
      (await api.post<RewardPenaltySlipDetailResponse>(`${BASE_PATH}/${id}/return`, payload)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: rewardPenaltyKeys.all });
      toast.success('Đã trả lại phiếu');
    },
    onError: (error) => toast.error(errMsg(error, 'Không thể trả lại phiếu')),
  });
}

export function useApproveRewardPenaltySlip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload?: ApproveRewardPenaltySlipInput }) =>
      (await api.post<RewardPenaltySlipDetailResponse>(`${BASE_PATH}/${id}/approve`, payload ?? {}))
        .data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: rewardPenaltyKeys.all });
      toast.success('Đã duyệt phiếu');
    },
    onError: (error) => toast.error(errMsg(error, 'Không thể duyệt phiếu')),
  });
}

export function useCancelRewardPenaltySlip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload?: CancelRewardPenaltySlipInput }) =>
      (await api.post<RewardPenaltySlipDetailResponse>(`${BASE_PATH}/${id}/cancel`, payload ?? {}))
        .data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: rewardPenaltyKeys.all });
      toast.success('Đã hủy phiếu');
    },
    onError: (error) => toast.error(errMsg(error, 'Không thể hủy phiếu')),
  });
}

export function useMarkRewardPenaltyLineCollected() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      lineId,
      payload,
    }: {
      id: string;
      lineId: string;
      payload?: MarkRewardPenaltyLineCollectedInput;
    }) =>
      (
        await api.post<RewardPenaltySlipDetailResponse>(
          `${BASE_PATH}/${id}/lines/${lineId}/mark-collected`,
          payload ?? {},
        )
      ).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: rewardPenaltyKeys.all });
      toast.success('Đã xác nhận thu/chi tiền mặt');
    },
    onError: (error) => toast.error(errMsg(error, 'Không thể đánh dấu đã tất toán')),
  });
}

export function useRewardPenaltySummary(query: RewardPenaltySummaryQuery, enabled = true) {
  return useQuery({
    queryKey: rewardPenaltyKeys.summary(query),
    queryFn: async () =>
      (
        await api.get<RewardPenaltySummaryResponse>(`${BASE_PATH}/summary`, {
          params: query,
        })
      ).data,
    enabled: enabled && Boolean(query.payrollMonth),
    retry: (failureCount, error) =>
      !isForbiddenError(error) && !isNotFoundError(error) && failureCount < 1,
  });
}

export async function createRewardPenaltyUpload(
  input: CreateRewardPenaltyUploadInput,
): Promise<RewardPenaltyPresignedUploadResponse> {
  const { data } = await api.post<RewardPenaltyPresignedUploadResponse>(
    `${BASE_PATH}/uploads`,
    input,
  );
  return data;
}

export function validateRewardPenaltyImageFile(
  file: File,
): { ok: true; mimeType: RewardPenaltyAllowedMimeType } | { ok: false; error: string } {
  const allowed = REWARD_PENALTY_UPLOAD_LIMITS.ALLOWED_MIME_TYPES as readonly string[];
  if (!allowed.includes(file.type)) {
    return {
      ok: false,
      error: `${file.name}: chỉ chấp nhận ảnh JPG, PNG hoặc WEBP.`,
    };
  }
  if (file.size <= 0 || file.size > REWARD_PENALTY_UPLOAD_LIMITS.MAX_FILE_SIZE_BYTES) {
    return {
      ok: false,
      error: `${file.name}: dung lượng tối đa 5 MB.`,
    };
  }
  return { ok: true, mimeType: file.type as RewardPenaltyAllowedMimeType };
}

export async function uploadRewardPenaltyAttachmentFile(
  file: File,
): Promise<RewardPenaltyAttachmentInput> {
  const check = validateRewardPenaltyImageFile(file);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const presign = await createRewardPenaltyUpload({
    fileName: file.name,
    mimeType: check.mimeType,
    sizeBytes: file.size,
  });

  const response = await fetch(presign.uploadUrl, {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': check.mimeType },
  });

  if (!response.ok) {
    throw new Error(`Tải ảnh lên thất bại (${response.status})`);
  }

  return {
    storageKey: presign.storageKey,
    fileName: file.name,
    mimeType: check.mimeType,
    sizeBytes: file.size,
  };
}

export function getRewardPenaltyErrorMessage(error: unknown, fallback: string): string {
  return errMsg(error, fallback);
}

// =============================================================================
// Reward / Penalty Reason Templates API & Hooks
// =============================================================================

function cleanReasonQueryParams(
  query: RewardPenaltyReasonListQuery,
): Record<string, string | boolean> {
  const params: Record<string, string | boolean> = {};
  if (query.type) params.type = query.type;
  if (query.includeInactive !== undefined) {
    params.includeInactive = query.includeInactive;
  }
  return params;
}

export async function fetchRewardPenaltyReasons(
  query: RewardPenaltyReasonListQuery = {},
): Promise<RewardPenaltyReasonListResponse> {
  const { data } = await api.get<RewardPenaltyReasonListResponse>(REASONS_BASE_PATH, {
    params: cleanReasonQueryParams(query),
  });
  return data;
}

export async function createRewardPenaltyReason(
  payload: CreateRewardPenaltyReasonPayload,
): Promise<RewardPenaltyReason> {
  const { data } = await api.post<RewardPenaltyReason>(REASONS_BASE_PATH, payload);
  return data;
}

export async function updateRewardPenaltyReason(
  id: string,
  payload: UpdateRewardPenaltyReasonPayload,
  method: 'PUT' | 'PATCH' = 'PATCH',
): Promise<RewardPenaltyReason> {
  const response =
    method === 'PUT'
      ? await api.put<RewardPenaltyReason>(`${REASONS_BASE_PATH}/${id}`, payload)
      : await api.patch<RewardPenaltyReason>(`${REASONS_BASE_PATH}/${id}`, payload);
  return response.data;
}

export async function reorderRewardPenaltyReasons(
  payload: ReorderRewardPenaltyReasonsPayload,
): Promise<ReorderRewardPenaltyReasonsResponse> {
  const { data } = await api.put<ReorderRewardPenaltyReasonsResponse>(
    `${REASONS_BASE_PATH}/reorder`,
    payload,
  );
  return data;
}

export async function deleteRewardPenaltyReason(
  id: string,
): Promise<DeleteRewardPenaltyReasonResponse> {
  const { data } = await api.delete<DeleteRewardPenaltyReasonResponse>(
    `${REASONS_BASE_PATH}/${id}`,
  );
  return data;
}

export function useRewardPenaltyReasons(query: RewardPenaltyReasonListQuery = {}, enabled = true) {
  const user = useAuthStore((state) => state.user);
  const readScope = getPayrollAdjustmentScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.READ);
  const canReadReasons = readScope === 'ALL' || readScope === 'BRANCH';

  return useQuery<RewardPenaltyReasonListResponse>({
    queryKey: rewardPenaltyReasonKeys.list(query, readScope),
    queryFn: () => fetchRewardPenaltyReasons(query),
    enabled: enabled && canReadReasons,
    retry: (failureCount, error) =>
      !isForbiddenError(error) && !isNotFoundError(error) && failureCount < 1,
  });
}

export function useCreateRewardPenaltyReason(options?: { silent?: boolean }) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateRewardPenaltyReasonPayload) => createRewardPenaltyReason(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: rewardPenaltyReasonKeys.all });
      if (!options?.silent) {
        toast.success('Đã thêm lý do mẫu');
      }
    },
    onError: (error) => {
      if (!options?.silent) {
        const fallback = isConflictError(error)
          ? 'Lý do mẫu này đã tồn tại trong cùng loại phiếu'
          : 'Không thể thêm lý do mẫu';
        toast.error(errMsg(error, fallback));
      }
    },
  });
}

export function useUpdateRewardPenaltyReason(options?: { silent?: boolean }) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
      method = 'PATCH',
    }: {
      id: string;
      payload: UpdateRewardPenaltyReasonPayload;
      method?: 'PUT' | 'PATCH';
    }) => updateRewardPenaltyReason(id, payload, method),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: rewardPenaltyReasonKeys.all });
      if (!options?.silent) {
        toast.success('Đã cập nhật lý do mẫu');
      }
    },
    onError: (error) => {
      if (!options?.silent) {
        const fallback = isConflictError(error)
          ? 'Tên lý do bị trùng trong cùng loại phiếu'
          : 'Không thể cập nhật lý do mẫu';
        toast.error(errMsg(error, fallback));
      }
    },
  });
}

export function useReorderRewardPenaltyReasons(options?: { silent?: boolean }) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: ReorderRewardPenaltyReasonsPayload) =>
      reorderRewardPenaltyReasons(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: rewardPenaltyReasonKeys.all });
    },
    onError: (error) => {
      if (!options?.silent) {
        toast.error(errMsg(error, 'Không thể sắp xếp lại thứ tự lý do mẫu'));
      }
    },
  });
}

export function useDeleteRewardPenaltyReason(options?: { silent?: boolean }) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteRewardPenaltyReason(id),
    onSuccess: (result) => {
      void qc.invalidateQueries({ queryKey: rewardPenaltyReasonKeys.all });
      if (!options?.silent) {
        if (result.action === 'DEACTIVATED') {
          toast.info(
            result.message ||
              `Lý do đang được dùng trong ${result.usedCount} phiếu nên đã chuyển sang trạng thái Đã ẩn.`,
          );
        } else {
          toast.success(result.message || 'Đã xóa lý do mẫu.');
        }
      }
    },
    onError: (error) => {
      if (!options?.silent) {
        toast.error(errMsg(error, 'Không thể xóa lý do mẫu'));
      }
    },
  });
}
