'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api-client';
import type { Department, EmployeeDetail, EmployeeListItem, Position } from '@nexus/shared';
import type { PaginatedResult } from '@nexus/shared';

export interface EmployeeFilters {
  page?: number;
  pageSize?: number;
  search?: string;
  departmentId?: string;
  branchId?: string;
  upcomingExit?: boolean;
  workStatus?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

const keys = {
  all: ['employees'] as const,
  list: (f: EmployeeFilters) => ['employees', 'list', f] as const,
  detail: (id: string) => ['employees', 'detail', id] as const,
  departments: ['departments'] as const,
  positions: (deptId?: string) => ['positions', deptId ?? 'all'] as const,
};

export function useEmployeeBranches(enabled = true) {
  return useQuery({
    queryKey: ['employees', 'branch-options'],
    queryFn: async () =>
      (await api.get<{ id: string; name: string }[]>('/employees/options/branches')).data,
    enabled,
  });
}

// ---- Employees ----

export function useEmployees(
  filters: EmployeeFilters,
  enabled = true,
  { keepPrevious = false }: { keepPrevious?: boolean } = {},
) {
  return useQuery({
    queryKey: keys.list(filters),
    queryFn: async () => {
      const { data } = await api.get<PaginatedResult<EmployeeListItem>>('/employees', {
        params: filters,
      });
      return data;
    },
    enabled,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
  });
}

export function useEmployee(id: string) {
  return useQuery({
    queryKey: keys.detail(id),
    queryFn: async () => {
      const { data } = await api.get<EmployeeDetail>(`/employees/${id}`);
      return data;
    },
    enabled: !!id,
  });
}

export interface EmployeeAssetRecord {
  id: string;
  employeeId: string;
  name: string;
  category: string | null;
  imageUrl: string | null;
  quantity: number;
  condition: string | null;
  note: string | null;
  issuedAt: string;
  returnedAt: string | null;
  issuedByUserId: string | null;
  returnedByUserId: string | null;
  issuedByUser: { id: string; fullName: string; username: string } | null;
  returnedByUser: { id: string; fullName: string; username: string } | null;
}

export function useEmployeeAssets(employeeId: string) {
  return useQuery({
    queryKey: ['employees', 'assets', employeeId],
    queryFn: async () =>
      (await api.get<EmployeeAssetRecord[]>(`/employees/${employeeId}/assets`)).data,
    enabled: !!employeeId,
  });
}

export function useCreateEmployeeAsset(employeeId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Record<string, unknown>) =>
      (await api.post(`/employees/${employeeId}/assets`, payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['employees', 'assets', employeeId] });
      toast.success('Đã ghi nhận cấp tài sản');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể cấp tài sản')),
  });
}

export function useUpdateEmployeeAsset(employeeId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      assetId,
      payload,
    }: {
      assetId: string;
      payload: Record<string, unknown>;
    }) => (await api.put(`/employees/${employeeId}/assets/${assetId}`, payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['employees', 'assets', employeeId] });
      toast.success('Đã cập nhật tài sản');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể cập nhật tài sản')),
  });
}

export function useReturnEmployeeAsset(employeeId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (assetId: string) =>
      (await api.post(`/employees/${employeeId}/assets/${assetId}/return`)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['employees', 'assets', employeeId] });
      toast.success('Đã ghi nhận trả tài sản');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể ghi nhận trả tài sản')),
  });
}

export interface EmployeeMutationPayload extends Record<string, unknown> {
  officialDate?: string | null;
}

export function useCreateEmployee() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: EmployeeMutationPayload) => {
      const { data } = await api.post<EmployeeListItem>('/employees', payload);
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.all });
      toast.success('Đã tạo nhân viên');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể tạo nhân viên')),
  });
}

export function useUpdateEmployee(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: EmployeeMutationPayload) => {
      const { data } = await api.put<EmployeeListItem>(`/employees/${id}`, payload);
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.all });
      qc.invalidateQueries({ queryKey: keys.detail(id) });
      toast.success('Đã lưu thay đổi');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể lưu thay đổi')),
  });
}

export function useResetEmployeePassword(employeeId: string, userId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { password: string; currentPassword: string }) =>
      (await api.post(`/users/${userId}/reset-password`, payload)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.detail(employeeId) });
      toast.success('Đã đặt lại mật khẩu. Nhân viên sẽ đổi mật khẩu khi đăng nhập.');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể đặt lại mật khẩu')),
  });
}

/** Upload the two identity-card images before the employee record is created. */
export async function uploadNewEmployeeIdentityCards(files: { front?: File; back?: File }) {
  const upload = async (file: File, kind: 'identity-front' | 'identity-back') => {
    const { data: presign } = await api.post<{ url: string; key: string }>(
      '/employees/uploads/create',
      { fileName: file.name, kind },
    );
    const response = await fetch(presign.url, {
      method: 'PUT',
      body: file,
      headers: { 'Content-Type': file.type || 'image/jpeg' },
    });
    if (!response.ok) throw new Error('Identity-card upload failed');
    return presign.key;
  };
  const [front, back] = await Promise.all([
    files.front ? upload(files.front, 'identity-front') : undefined,
    files.back ? upload(files.back, 'identity-back') : undefined,
  ]);
  return {
    ...(front ? { identityCardFrontUrl: front } : {}),
    ...(back ? { identityCardBackUrl: back } : {}),
  };
}

export const IDENTITY_CARD_DOCUMENT_NAMES = {
  front: 'CCCD mặt trước',
  back: 'CCCD mặt sau',
} as const;

function normalizeDocumentName(fileName: string): string {
  return fileName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .trim();
}

export function isIdentityCardDocument(fileName: string, side: 'front' | 'back'): boolean {
  const normalized = normalizeDocumentName(fileName);
  if (side === 'front') {
    return (
      normalized === 'can-cuoc-mat-truoc' ||
      normalized === 'cccd mat truoc' ||
      normalized.includes('mat truoc') ||
      normalized.includes('mat-truoc')
    );
  }
  return (
    normalized === 'can-cuoc-mat-sau' ||
    normalized === 'cccd mat sau' ||
    normalized.includes('mat sau') ||
    normalized.includes('mat-sau')
  );
}

export function findIdentityCardImageUrl(
  documents: ReadonlyArray<{ fileName: string; fileUrl: string }> | undefined,
  side: 'front' | 'back',
): string | undefined {
  return documents?.find((document) => isIdentityCardDocument(document.fileName, side))?.fileUrl;
}

export async function uploadEmployeeIdentityCards(
  employeeId: string,
  files: { front?: File; back?: File },
) {
  const upload = async (file: File, label: string) => {
    const { data: presign } = await api.post<{ url: string; key: string }>(
      `/employees/${employeeId}/uploads`,
      { fileName: file.name, kind: 'document' },
    );
    const response = await fetch(presign.url, {
      method: 'PUT',
      body: file,
      headers: { 'Content-Type': file.type || 'image/jpeg' },
    });
    if (!response.ok) throw new Error('Identity-card upload failed');
    await api.post(`/employees/${employeeId}/documents`, {
      docType: 'OTHER',
      fileUrl: presign.key,
      fileName: label,
    });
  };
  await Promise.all([
    files.front ? upload(files.front, IDENTITY_CARD_DOCUMENT_NAMES.front) : Promise.resolve(),
    files.back ? upload(files.back, IDENTITY_CARD_DOCUMENT_NAMES.back) : Promise.resolve(),
  ]);
}

export async function uploadEmploymentHistoryDocuments(employeeId: string, files: File[]) {
  return Promise.all(
    files.map(async (file) => {
      const { data: presign } = await api.post<{ url: string; key: string }>(
        `/employees/${employeeId}/uploads`,
        { fileName: file.name, kind: 'document' },
      );
      const response = await fetch(presign.url, { method: 'PUT', body: file });
      if (!response.ok) throw new Error(`Upload failed: ${file.name}`);
      return { fileUrl: presign.key, fileName: file.name };
    }),
  );
}

export function useDeleteEmployee() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, currentPassword }: { id: string; currentPassword: string }) => {
      await api.post(`/employees/${id}/permanent-delete`, { currentPassword });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.all });
      toast.success('Đã xóa vĩnh viễn nhân viên và dữ liệu liên quan');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể xóa nhân viên')),
  });
}

export interface DeletionEligibility {
  employeeId: string;
  fullName: string;
  canDelete: boolean;
  total: number;
  history: Record<string, number>;
}

export function useDeletionEligibility(id: string, enabled = true) {
  return useQuery({
    queryKey: [...keys.detail(id), 'deletion-eligibility'],
    queryFn: async () =>
      (await api.get<DeletionEligibility>(`/employees/${id}/deletion-eligibility`)).data,
    enabled: !!id && enabled,
  });
}

export function useTerminateEmployee() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      terminationDate,
      terminationReason,
      decisionNumber,
      historyDocuments,
    }: {
      id: string;
      terminationDate: string;
      terminationReason: string;
      decisionNumber?: string;
      historyDocuments?: { fileUrl: string; fileName: string }[];
    }) =>
      (
        await api.post<{ success: boolean; scheduled?: boolean; effectiveDate?: string }>(
          `/employees/${id}/terminate`,
          {
            terminationDate,
            terminationReason,
            decisionNumber,
            historyDocuments,
          },
        )
      ).data,
    onSuccess: (data, variables) => {
      qc.invalidateQueries({ queryKey: keys.all });
      qc.invalidateQueries({ queryKey: keys.detail(variables.id) });
      if (data?.scheduled) {
        toast.success('Đã lên lịch thôi việc. Tài khoản sẽ tự động khóa vào ngày hiệu lực');
      } else {
        toast.success('Đã cho thôi việc, khóa tài khoản và thu hồi phiên');
      }
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể cho thôi việc')),
  });
}

export function useReturnToWorkEmployee() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      effectiveDate,
      reason,
      decisionNumber,
      historyDocuments,
    }: {
      id: string;
      effectiveDate: string;
      reason?: string;
      decisionNumber?: string;
      historyDocuments?: { fileUrl: string; fileName: string }[];
    }) =>
      (
        await api.post<EmployeeListItem>(`/employees/${id}/return-to-work`, {
          effectiveDate,
          reason,
          decisionNumber,
          historyDocuments,
        })
      ).data,
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: keys.all });
      qc.invalidateQueries({ queryKey: keys.detail(variables.id) });
      toast.success('Đã cập nhật quay lại làm việc và mở khóa tài khoản');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể cập nhật quay lại làm việc')),
  });
}

// ---- Departments & positions (for form selects) ----

export function useDepartments() {
  return useQuery({
    queryKey: keys.departments,
    queryFn: async () => {
      const { data } = await api.get<Department[]>('/departments');
      return data;
    },
  });
}

export function usePositions(departmentId?: string) {
  return useQuery({
    queryKey: keys.positions(departmentId),
    queryFn: async () => {
      const { data } = await api.get<Position[]>('/positions', {
        params: departmentId ? { departmentId } : undefined,
      });
      return data;
    },
  });
}

export function useCreateDepartment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { name: string; code: string }) =>
      (await api.post<Department>('/departments', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.departments });
      toast.success('Đã thêm phòng ban');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể thêm phòng ban')),
  });
}

export function useUpdateDepartment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }: { id: string; name: string; code: string }) =>
      (await api.put<Department>(`/departments/${id}`, payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.departments });
      toast.success('Đã cập nhật phòng ban');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể cập nhật phòng ban')),
  });
}

export function useDeleteDepartment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await api.delete(`/departments/${id}`)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.departments });
      toast.success('Đã xóa phòng ban');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể xóa phòng ban đang được sử dụng')),
  });
}

export function useCreatePosition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { title: string; departmentId: string; level: number }) =>
      (await api.post<Position>('/positions', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['positions'] });
      toast.success('Đã thêm chức vụ');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể thêm chức vụ')),
  });
}

export function useUpdatePosition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      ...payload
    }: {
      id: string;
      title: string;
      departmentId: string;
      level: number;
    }) => (await api.put<Position>(`/positions/${id}`, payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['positions'] });
      toast.success('Đã cập nhật chức vụ');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể cập nhật chức vụ')),
  });
}

export function useDeletePosition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await api.delete(`/positions/${id}`)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['positions'] });
      toast.success('Đã xóa chức vụ');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể xóa chức vụ đang được nhân viên sử dụng')),
  });
}

// ---- History & documents ----

export function useAddSalaryHistory(employeeId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { amount: string; effectiveDate: string; reason?: string }) => {
      const { data } = await api.post(`/employees/${employeeId}/salary-history`, payload);
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.detail(employeeId) });
      toast.success('Đã thêm lịch sử lương');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể thêm lịch sử lương')),
  });
}

export function useDeleteDocument(employeeId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (docId: string) => {
      await api.delete(`/employees/${employeeId}/documents/${docId}`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.detail(employeeId) });
      toast.success('Đã xóa tài liệu');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể xóa tài liệu')),
  });
}

/**
 * Upload a document via the presigned-URL flow: presign → PUT to MinIO →
 * confirm so the API records it.
 */
export function useUploadDocument(employeeId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ file, docType }: { file: File; docType: string }) => {
      const { data: presign } = await api.post<{ url: string; key: string }>(
        `/employees/${employeeId}/uploads`,
        { fileName: file.name, kind: 'document' },
      );
      const response = await fetch(presign.url, { method: 'PUT', body: file });
      if (!response.ok) throw new Error(`Tải tệp lên không thành công: ${file.name}`);
      const { data } = await api.post(`/employees/${employeeId}/documents`, {
        docType,
        fileUrl: presign.key,
        fileName: file.name,
      });
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.detail(employeeId) });
      toast.success('Đã tải tài liệu lên');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể tải tài liệu lên')),
  });
}

function errMsg(e: unknown, fallback: string) {
  const msg = (e as { response?: { data?: { message?: string | string[] } } })?.response?.data
    ?.message;
  if (Array.isArray(msg)) return msg.join(', ');
  return msg ?? fallback;
}
