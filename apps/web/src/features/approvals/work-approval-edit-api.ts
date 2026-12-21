'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type {
  AttendanceSessionSourceType,
  AuthUser,
  ResolvedAttendanceActualLayer,
  ResolvedAttendanceEffectiveLayer,
  UpdateWorkApprovalRequestInput,
  UpdateWorkApprovalRequestResponse,
  WorkApprovalHistoryChange,
  WorkApprovalSource,
} from '@nexus/shared';
import { api } from '@/lib/api-client';
import type { AttendanceRecord } from '@/features/attendance/api';
import { formatVnTime } from '@/lib/vn-time';

export interface ActualAttendanceShiftTimes {
  in1: string;
  out1: string;
  in2: string;
  out2: string;
  hasAny: boolean;
  hasShift2: boolean;
}

const EMPTY_SHIFT_TIMES: ActualAttendanceShiftTimes = {
  in1: '',
  out1: '',
  in2: '',
  out2: '',
  hasAny: false,
  hasShift2: false,
};

function extractShiftTimesFromSessions(params: {
  sessions?: ReadonlyArray<{
    sequence: number;
    checkInAt?: string | null;
    checkOutAt?: string | null;
    source?: string;
  }> | null;
  checkInAt?: string | null;
  checkOutAt?: string | null;
  excludeOverlay?: boolean;
}): ActualAttendanceShiftTimes {
  const rawSessions = params.sessions ?? [];
  const filtered = params.excludeOverlay
    ? rawSessions.filter((session) => session.source !== 'APPROVED_OVERLAY')
    : rawSessions;
  const ordered = [...filtered].sort((a, b) => a.sequence - b.sequence);
  const s1 = ordered.find((s) => s.sequence === 1) ?? ordered[0];
  const s2 = ordered.find((s) => s.sequence === 2) ?? (ordered.length > 1 ? ordered[1] : undefined);

  const in1 = formatVnTime(s1 ? s1.checkInAt : params.checkInAt, {
    seconds: false,
  });
  const out1 = formatVnTime(s1 ? s1.checkOutAt : params.checkOutAt, {
    seconds: false,
  });
  const in2 = formatVnTime(s2?.checkInAt, { seconds: false });
  const out2 = formatVnTime(s2?.checkOutAt, { seconds: false });
  const hasShift2 = Boolean(in2 || out2);
  const hasAny = Boolean(in1 || out1 || hasShift2);
  return { in1, out1, in2, out2, hasAny, hasShift2 };
}

export function extractActualPunchTimes(
  record?:
    | (Pick<AttendanceRecord, 'checkInAt' | 'checkOutAt' | 'sessions'> & {
        actual?: ResolvedAttendanceActualLayer | null;
      })
    | ResolvedAttendanceActualLayer
    | null,
): ActualAttendanceShiftTimes {
  if (!record) return EMPTY_SHIFT_TIMES;
  const actualLayer = 'actual' in record && record.actual ? record.actual : null;
  if (actualLayer) {
    return extractShiftTimesFromSessions({
      sessions: actualLayer.sessions,
      checkInAt: actualLayer.checkInAt,
      checkOutAt: actualLayer.checkOutAt,
      excludeOverlay: true,
    });
  }
  return extractShiftTimesFromSessions({
    sessions: record.sessions,
    checkInAt: record.checkInAt,
    checkOutAt: record.checkOutAt,
    excludeOverlay: true,
  });
}

export function extractEffectivePunchTimes(
  effective?: ResolvedAttendanceEffectiveLayer | null,
): ActualAttendanceShiftTimes {
  if (!effective) return EMPTY_SHIFT_TIMES;
  return extractShiftTimesFromSessions({
    sessions: effective.sessions,
    checkInAt: effective.checkInAt,
    checkOutAt: effective.checkOutAt,
    excludeOverlay: false,
  });
}

export function formatAttendanceSessionSourceLabel(
  source?: AttendanceSessionSourceType | 'APPROVED_OVERLAY' | null,
): string | null {
  if (source === 'ADMIN_EDIT') return 'Quản lý sửa';
  if (source === 'ACTUAL_PUNCH') return 'Chấm thật';
  if (source === 'APPROVED_OVERLAY') return 'Từ đơn duyệt';
  return null;
}

export function formatActualShiftHint(inTime: string, outTime: string): string {
  if (!inTime && !outTime) return '';
  return `Chấm thật: In ${inTime || '--:--'} · Out ${outTime || '--:--'}`;
}

export interface WorkApprovalEditHistoryMeta {
  editedByManager?: boolean;
  editNote?: string | null;
  changes?: WorkApprovalHistoryChange[];
}

export interface UpdateWorkApprovalMutationVariables {
  source: WorkApprovalSource;
  id: string;
  payload: UpdateWorkApprovalRequestInput;
}

export function getWorkApprovalEditScope(
  user: AuthUser | null | undefined,
  source: WorkApprovalSource,
): 'ALL' | 'BRANCH' | 'SELF' | 'NONE' {
  if (!user) return 'NONE';
  if (user.isSuperAdmin) return 'ALL';
  const key = source === 'LEAVE' ? 'leave:update' : 'attendance-correction:update';
  if (user.permissionScopes && key in user.permissionScopes) {
    return user.permissionScopes[key] ?? 'NONE';
  }
  return user.permissions?.includes(key) ? 'ALL' : 'NONE';
}

export function canEditApprovalReason(user: AuthUser | null | undefined): boolean {
  if (user?.isSuperAdmin) return true;
  const key = 'work-approval:edit-reason';
  if (!user?.permissions?.includes(key)) return false;
  const scope = user.permissionScopes?.[key] ?? 'ALL';
  return scope === 'ALL' || scope === 'BRANCH';
}

export function canManagerEditWorkApproval(
  user: AuthUser | null | undefined,
  source: WorkApprovalSource,
  status?: string | null,
): boolean {
  if (status !== 'PENDING' && status !== 'NEEDS_MORE_INFO') return false;
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  const key = source === 'LEAVE' ? 'leave:update' : 'attendance-correction:update';
  if (!user.permissions?.includes(key)) return false;
  const scope = getWorkApprovalEditScope(user, source);
  return scope === 'ALL' || scope === 'BRANCH';
}

export function formatHistoryChangeLine(change: WorkApprovalHistoryChange): string {
  return `${change.label}: ${change.before ?? '—'} → ${change.after ?? '—'}`;
}

function extractApiErrorMessage(error: unknown, fallback: string): string {
  const msg = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data
    ?.message;
  if (Array.isArray(msg)) {
    const joined = msg.filter(Boolean).join('. ');
    return joined || fallback;
  }
  if (typeof msg === 'string' && msg.trim()) {
    return msg;
  }
  return fallback;
}

export function useUpdateWorkApprovalRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ source, id, payload }: UpdateWorkApprovalMutationVariables) => {
      const normalizedSource = source.toLowerCase();
      const { data } = await api.put<UpdateWorkApprovalRequestResponse>(
        `/attendance/work-approval-requests/${encodeURIComponent(normalizedSource)}/${encodeURIComponent(id)}`,
        payload,
      );
      return data;
    },
    onSuccess: (data, variables) => {
      if (variables.source === 'ATTENDANCE' && data.previousId && data.previousId !== data.id) {
        qc.removeQueries({
          queryKey: ['attendance', 'detail', data.previousId],
        });
        qc.removeQueries({
          queryKey: ['attendance', data.previousId, 'approval-history'],
        });
        qc.removeQueries({
          queryKey: [
            'attendance',
            'work-approval-requests',
            'detail',
            'attendance',
            data.previousId,
          ],
        });
      }
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      if (variables.source === 'LEAVE') {
        void qc.invalidateQueries({ queryKey: ['leave'] });
      }
      toast.success('Đã lưu thay đổi phiếu duyệt');
    },
    onError: (error) => {
      toast.error(extractApiErrorMessage(error, 'Không thể lưu thay đổi phiếu duyệt'));
    },
  });
}
