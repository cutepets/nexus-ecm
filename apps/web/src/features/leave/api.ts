'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { PaginatedResult } from '@nexus/shared';
import { api, resolveClientUrl } from '@/lib/api-client';
import { compressImageToFile } from '@/lib/image-upload';

export interface LeaveType {
  id: string;
  name: string;
  defaultQuota: number;
  requiresDoc: boolean;
}

export function formatLeaveTypeName(name?: string | null): string {
  return name?.trim() ?? '';
}

export interface LeaveBalance {
  id: string;
  year: number;
  allocated: number;
  used: number;
  remaining: number;
  leaveType: { id: string; name: string };
}

export interface LeaveApproval {
  id: string;
  step: number;
  role: string;
  decision: 'PENDING' | 'APPROVED' | 'REJECTED';
  comment?: string | null;
  decidedAt?: string | null;
  approver?: { id: string; fullName: string } | null;
}

export interface LeaveRequestEvent {
  id: string;
  action: string;
  actorUserId?: string | null;
  actor?: { id: string; fullName: string } | null;
  comment?: string | null;
  details?: Record<string, unknown> | null;
  createdAt: string;
}

export interface LeaveRequest {
  id: string;
  startDate: string;
  endDate: string;
  reason: string;
  documentUrl?: string | null;
  documentDownloadUrl?: string | null;
  evidencePhotos?: string[];
  status: 'PENDING' | 'NEEDS_MORE_INFO' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN' | 'DELETED';
  currentStep: number;
  createdAt: string;
  employee: { id: string; fullName: string; employeeNo: string };
  leaveType: { id: string; name: string; requiresDoc: boolean };
  events: LeaveRequestEvent[];
}

const keys = {
  types: ['leave', 'types'] as const,
  balances: (id: string) => ['leave', 'balances', id] as const,
  requests: (f: object) => ['leave', 'requests', f] as const,
  inbox: (f: object) => ['leave', 'inbox', f] as const,
  detail: (id: string) => ['leave', 'detail', id] as const,
};

export function useLeaveTypes(enabled = true) {
  return useQuery({
    queryKey: keys.types,
    queryFn: async () => (await api.get<LeaveType[]>('/leave/types')).data,
    enabled,
  });
}

export function useLeaveBalances(employeeId: string) {
  return useQuery({
    queryKey: keys.balances(employeeId),
    queryFn: async () => (await api.get<LeaveBalance[]>(`/leave/balances/${employeeId}`)).data,
    enabled: !!employeeId,
  });
}

export function useLeaveRequests(
  filters: { employeeId?: string; status?: string; page?: number; pageSize?: number } = {},
  enabled = true,
) {
  return useQuery({
    queryKey: keys.requests(filters),
    queryFn: async () =>
      (await api.get<PaginatedResult<LeaveRequest>>('/leave/requests', { params: filters })).data,
    enabled,
  });
}

export function useLeaveInbox(filters: { page?: number; pageSize?: number } = {}, enabled = true) {
  return useQuery({
    queryKey: keys.inbox(filters),
    queryFn: async () =>
      (await api.get<PaginatedResult<LeaveRequest>>('/leave/requests/inbox', { params: filters }))
        .data,
    enabled,
  });
}

export function useLeaveRequest(id: string) {
  return useQuery({
    queryKey: keys.detail(id),
    queryFn: async () => (await api.get<LeaveRequest>(`/leave/requests/${id}`)).data,
    enabled: !!id,
  });
}

export function useCreateLeave() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Record<string, unknown>) =>
      (await api.post<LeaveRequest>('/leave/requests', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['leave'] });
      qc.invalidateQueries({ queryKey: ['attendance', 'work-approval-requests'] });
      toast.success('Đã gửi đơn nghỉ phép');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể gửi đơn nghỉ phép')),
  });
}

export function useDecideLeave(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      decision: 'APPROVED' | 'REJECTED' | 'NEEDS_MORE_INFO' | 'CANCEL_APPROVAL';
      comment?: string;
    }) => (await api.post<LeaveRequest>(`/leave/requests/${id}/decision`, payload)).data,
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ['leave'] });
      qc.invalidateQueries({ queryKey: ['attendance', 'roster'] });
      qc.invalidateQueries({ queryKey: ['attendance', 'work-approval-requests'] });
      toast.success(
        v.decision === 'APPROVED'
          ? 'Đã duyệt đơn'
          : v.decision === 'REJECTED'
            ? 'Đã từ chối đơn'
            : v.decision === 'NEEDS_MORE_INFO'
              ? 'Đã yêu cầu nhân viên bổ sung'
              : 'Đã mở duyệt lại đơn',
      );
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể xử lý quyết định')),
  });
}

export function useDeleteLeaveAsManager() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await api.delete<LeaveRequest>(`/leave/requests/${id}/manage`)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['leave'] });
      qc.invalidateQueries({ queryKey: ['attendance', 'roster'] });
      qc.invalidateQueries({ queryKey: ['attendance', 'work-approval-requests'] });
      toast.success('Đã xóa phiếu chờ xử lý');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể xóa phiếu')),
  });
}

export function useUpdateLeave(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      startDate?: string;
      endDate?: string;
      reason?: string;
      evidencePhotos?: string[];
    }) => (await api.patch<LeaveRequest>(`/leave/requests/${id}`, payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['leave'] });
      qc.invalidateQueries({ queryKey: ['attendance', 'work-approval-requests'] });
      toast.success('Đã cập nhật đơn xin phép');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể cập nhật đơn xin phép')),
  });
}

export function useWithdrawLeave() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/leave/requests/${id}`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['leave'] });
      qc.invalidateQueries({ queryKey: ['attendance', 'work-approval-requests'] });
      toast.success('Đã rút đơn');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể rút đơn')),
  });
}

/** Upload a supporting document via presign → PUT; returns the object key. */
export async function uploadLeaveDoc(file: File): Promise<string> {
  const preparedFile = await compressImageToFile(file);
  const { data } = await api.post<{ url: string; key: string }>('/leave/uploads', {
    fileName: preparedFile.name,
  });
  const uploadUrl = resolveClientUrl(data.url);
  const response = await fetch(uploadUrl, {
    method: 'PUT',
    body: preparedFile,
    headers: {
      'Content-Type': preparedFile.type || 'application/octet-stream',
    },
  });
  if (!response.ok) throw new Error('Tải tệp đính kèm lên không thành công');
  return data.key;
}

function errMsg(e: unknown, fallback: string) {
  const msg = (e as { response?: { data?: { message?: string | string[] } } })?.response?.data
    ?.message;
  if (Array.isArray(msg)) return msg.join(', ');
  return msg ?? fallback;
}
