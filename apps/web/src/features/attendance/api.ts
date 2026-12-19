'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ATTENDANCE_CORRECTION_TYPES,
  ATTENDANCE_EXCEPTION_APPROVAL_TYPES,
  WORK_APPROVAL_CATEGORIES,
  WORK_APPROVAL_REQUEST_TYPES,
  WORK_APPROVAL_SOURCES,
  WORK_APPROVAL_STATUSES,
  type AttendanceCorrectionType,
  type AttendanceExceptionApprovalType,
  type AttendanceSessionSourceType,
  type EffectiveAppliedSource,
  type ManualAttendanceSuggestion,
  type ResolvedAttendanceActualLayer,
  type ResolvedAttendanceEffectiveLayer,
  type ResolvedAttendanceLayers,
  type ResolvedAttendanceSessionLayer,
  type UnifiedAttendanceApprovalDetailItem,
  type UnifiedAttendanceApprovalMeta,
  type UnifiedWorkApprovalHistoryItem,
  type UnifiedWorkApprovalItem,
  type UnifiedWorkApprovalStatus,
  type WorkApprovalCategory,
  type WorkApprovalCountsByStatus,
  type WorkApprovalListResponse,
  type WorkApprovalRequestType,
  type WorkApprovalSource,
  type WorkApprovalViewMode,
} from '@nexus/shared';
import { api } from '@/lib/api-client';
import type { AttendanceLocationCandidate } from './attendance-location';
import type {
  AttendanceIncidentAppliesTo,
  AttendanceIncidentType,
  BackendAttendanceIncidentState,
  BackendAttendanceIncidentStatusResponse,
} from './incident-suggestion';

export {
  ATTENDANCE_CORRECTION_TYPES,
  ATTENDANCE_EXCEPTION_APPROVAL_TYPES,
  WORK_APPROVAL_CATEGORIES,
  WORK_APPROVAL_REQUEST_TYPES,
  WORK_APPROVAL_SOURCES,
  WORK_APPROVAL_STATUSES,
  type AttendanceCorrectionType,
  type AttendanceExceptionApprovalType,
  type AttendanceSessionSourceType,
  type EffectiveAppliedSource,
  type ManualAttendanceSuggestion,
  type ResolvedAttendanceActualLayer,
  type ResolvedAttendanceEffectiveLayer,
  type ResolvedAttendanceLayers,
  type ResolvedAttendanceSessionLayer,
  type UnifiedAttendanceApprovalDetailItem,
  type UnifiedAttendanceApprovalMeta,
  type UnifiedWorkApprovalHistoryItem,
  type UnifiedWorkApprovalItem,
  type UnifiedWorkApprovalStatus,
  type WorkApprovalCategory,
  type WorkApprovalCountsByStatus,
  type WorkApprovalListResponse,
  type WorkApprovalRequestType,
  type WorkApprovalSource,
  type WorkApprovalViewMode,
};

export interface AttendanceRecord {
  id: string;
  workDate: string;
  checkInAt?: string | null;
  checkOutAt?: string | null;
  status: string;
  isWrongShift?: boolean;
  isForgotCheckout?: boolean;
  wrongShiftMinutes?: number | null;
  statusFlags?: Array<'WRONG_SHIFT' | 'FORGOT_CHECKOUT'>;
  isRootedDevice?: boolean;
  isEmulatorDevice?: boolean;
  rootSignals?: string[];
  matchScore?: number | null;
  livenessPassed: boolean;
  approvalStatus: 'APPROVED' | 'PENDING' | 'REJECTED';
  approvalDisplayStatus?: 'PENDING' | 'NEEDS_MORE_INFO' | 'APPROVED' | 'REJECTED' | null;
  approvalCorrectionReason?: string | null;
  exceptionType?:
    | 'OUTSIDE_GEOFENCE'
    | 'WRONG_SCHEDULE'
    | 'FACE_UNRECOGNIZED'
    | 'GPS_UNAVAILABLE'
    | 'GPS_PERMISSION_DENIED'
    | 'CAMERA_PERMISSION_DENIED'
    | 'MISSED_PUNCH'
    | 'LATE_ARRIVAL'
    | 'OTHER'
    | null;
  approvalReasons?: Array<NonNullable<AttendanceRecord['exceptionType']>>;
  approvalItems?: Array<{
    type: string;
    decision: 'PENDING' | 'APPROVED' | 'REJECTED';
    note?: string;
    proposedCheckIn?: string;
    proposedCheckOut?: string;
    proposedCheckIn2?: string;
    proposedCheckOut2?: string;
    workScheduleId?: string;
    workScheduleBranchIds?: string[];
    workScheduleName?: string;
    branchLocationId?: string;
    targetEmployeeId?: string;
    overtimeMinutes?: number;
    overtimeApprovedMinutes?: number;
    manualScheduleTimes?: {
      startTime: string;
      endTime: string;
      secondStartTime?: string;
      secondEndTime?: string;
    };
    missingPunchPenalty?: number;
  }>;
  approvalRequestNote?: string | null;
  approvalEvidencePhotos?: string[];
  approvalReviewNote?: string | null;
  manualWorkScheduleName?: string | null;
  manualScheduleTimes?: {
    startTime: string;
    endTime: string;
    secondStartTime?: string;
    secondEndTime?: string;
  } | null;
  workScheduleName?: string | null;
  workScheduleTimes?: string[];
  isScheduledPlaceholder?: boolean;
  totalMinutes?: number;
  lateMinutes?: number | null;
  latePenaltyWaived?: boolean;
  latePenalty?: number | null;
  missingPunchPenalty?: number | null;
  manualReward?: number | null;
  attendanceBranchName?: string | null;
  sessions?: {
    id: string;
    sequence: number;
    checkInAt: string;
    checkOutAt?: string | null;
    checkOutUpdateCount: number;
    checkInLocationId?: string | null;
    checkOutLocationId?: string | null;
    checkInLocation?: string | null;
    checkOutLocation?: string | null;
    attendanceBranchName?: string | null;
    checkInPhoto?: string | null;
    checkOutPhoto?: string | null;
    matchedShiftSequence?: number | null;
    matchedShiftStartTime?: string | null;
    matchedShiftEndTime?: string | null;
    isWrongShift?: boolean;
    wrongShiftDeviationMinutes?: number | null;
    isForgotCheckout?: boolean;
    source?: AttendanceSessionSourceType;
    editedById?: string | null;
    editedAt?: string | null;
  }[];
  actual?: ResolvedAttendanceActualLayer | null;
  effective?: ResolvedAttendanceEffectiveLayer | null;
  appliedSources?: EffectiveAppliedSource[];
  employee: { id: string; fullName: string; employeeNo: string };
}

export interface AttendanceBranchOption {
  id: string;
  name: string;
}

export interface OvertimeEligibility {
  canRequest: boolean;
  eligibleMinutes: number;
  triggerMinutes?: number;
}

export interface AttendanceCheckResult extends AttendanceRecord {
  overtime?: OvertimeEligibility;
}

export interface AttendanceCorrectionRequest {
  id: string;
  requestType?: AttendanceCorrectionType;
  employeeId?: string;
  attendanceId?: string | null;
  workDate: string;
  workScheduleId?: string | null;
  workSchedule?: {
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    secondStartTime?: string | null;
    secondEndTime?: string | null;
  } | null;
  branchId?: string | null;
  branch?: { id: string; name: string } | null;
  branchLocationId?: string | null;
  branchLocation?: { id: string; name: string; branchId: string } | null;
  secondBranchId?: string | null;
  secondBranch?: { id: string; name: string } | null;
  secondBranchLocationId?: string | null;
  secondBranchLocation?: { id: string; name: string; branchId: string } | null;
  proposedCheckIn?: string | null;
  proposedCheckOut?: string | null;
  proposedCheckIn2?: string | null;
  proposedCheckOut2?: string | null;
  overtimeMinutes?: number | null;
  overtimeApprovedMinutes?: number | null;
  reason: string;
  status: 'PENDING' | 'NEEDS_MORE_INFO' | 'APPROVED' | 'REJECTED';
  reviewNote?: string | null;
  reviewedById?: string | null;
  reviewedBy?: { id: string; fullName: string } | null;
  reviewedAt?: string | null;
  evidencePhoto?: string | null;
  evidencePhotos?: string[];
  hasEvidencePhoto?: boolean;
  createdAt: string;
  updatedAt: string;
  history?: {
    id: string;
    action: string;
    note?: string | null;
    actorId?: string | null;
    actorName?: string | null;
    createdAt: string;
  }[];
  employee?: {
    id: string;
    fullName: string;
    employeeNo: string;
    primaryBranchId?: string | null;
  };
  actual?: ResolvedAttendanceActualLayer | null;
  effective?: ResolvedAttendanceEffectiveLayer | null;
  appliedSources?: EffectiveAppliedSource[];
}

export interface CreateAttendanceCorrectionPayload {
  requestType?: AttendanceCorrectionType;
  employeeId?: string;
  attendanceId?: string;
  workDate: string;
  workScheduleId?: string;
  branchId?: string;
  branchLocationId?: string;
  secondBranchId?: string;
  secondBranchLocationId?: string;
  proposedCheckIn?: string;
  proposedCheckOut?: string;
  proposedCheckIn2?: string;
  proposedCheckOut2?: string;
  lateArrivalTime?: string;
  overtimeMinutes?: number;
  reason: string;
  evidencePhoto?: string;
  evidencePhotos?: string[];
}

export interface UpdateAttendanceCorrectionPayload {
  id: string;
  requestType?: AttendanceCorrectionType;
  workScheduleId?: string | null;
  branchId?: string | null;
  branchLocationId?: string | null;
  secondBranchId?: string | null;
  secondBranchLocationId?: string | null;
  proposedCheckIn?: string | null;
  proposedCheckOut?: string | null;
  proposedCheckIn2?: string | null;
  proposedCheckOut2?: string | null;
  lateArrivalTime?: string | null;
  overtimeMinutes?: number | null;
  reason: string;
  evidencePhoto?: string;
  evidencePhotos?: string[];
  removeEvidencePhotoIndexes?: number[];
}

export interface AttendanceCorrectionListFilters {
  status?: 'PENDING' | 'NEEDS_MORE_INFO' | 'APPROVED' | 'REJECTED';
  requestType?: AttendanceCorrectionType;
  employeeId?: string;
  branchId?: string;
  from?: string;
  to?: string;
  search?: string;
}

export interface WorkApprovalListFilters {
  source?: string;
  status?: string;
  requestType?: string;
  category?: string;
  employeeId?: string;
  branchId?: string;
  from?: string;
  to?: string;
  search?: string;
  view?: WorkApprovalViewMode;
  mine?: 'true' | 'false' | '1' | '0';
  includeMeta?: 'true' | 'false' | '1' | '0';
  page?: number;
  pageSize?: number;
}

export interface AttendanceDetail extends AttendanceRecord {
  employee: AttendanceRecord['employee'] & {
    department?: { name: string } | null;
  };
  geofenceReason?: string | null;
  approvalReviewedAt?: string | null;
  sessions: {
    id: string;
    sequence: number;
    checkInAt: string;
    checkOutAt?: string | null;
    checkInLat?: number | null;
    checkInLng?: number | null;
    checkOutLat?: number | null;
    checkOutLng?: number | null;
    checkInAccuracyMeters?: number | null;
    checkOutAccuracyMeters?: number | null;
    checkInDistanceMeters?: number | null;
    checkOutDistanceMeters?: number | null;
    checkOutUpdateCount: number;
    checkInLocation?: string | null;
    checkOutLocation?: string | null;
    checkInPhoto?: string | null;
    checkOutPhoto?: string | null;
    matchedShiftSequence?: number | null;
    matchedShiftStartTime?: string | null;
    matchedShiftEndTime?: string | null;
    isWrongShift?: boolean;
    wrongShiftDeviationMinutes?: number | null;
    isForgotCheckout?: boolean;
    source?: AttendanceSessionSourceType;
    editedById?: string | null;
    editedAt?: string | null;
  }[];
}

export interface AttendanceApprovalHistoryEntry {
  id: string;
  action: 'CREATE' | 'UPDATE' | 'APPROVE' | 'REJECT' | 'DELETE' | 'EXPORT';
  detailAction?: string;
  createdAt: string;
  actor?: { fullName: string; email: string } | null;
}

export interface AttendanceSummary {
  date: string;
  totalActive: number;
  counts: Record<string, number>;
}

export interface EligibleLocation extends AttendanceLocationCandidate {
  allowRemote: boolean;
}

interface CheckPayload {
  employeeId?: string;
  embedding?: number[];
  livenessPassed?: boolean;
  livenessChallenge?: 'NONE' | 'TURN_LEFT' | 'TURN_RIGHT' | 'SMILE' | 'NOD';
  livenessToken?: string;
  lat?: number;
  lng?: number;
  accuracyMeters?: number;
  photo?: string;
  deviceInfo?: Record<string, unknown>;
  attemptKey?: string;
}

const keys = {
  list: (d?: string) => ['attendance', 'list', d ?? 'today'] as const,
  summary: (d?: string) => ['attendance', 'summary', d ?? 'today'] as const,
  faceStatus: (id: string) => ['attendance', 'face-status', id] as const,
};

export function useAttendanceList(date?: string, enabled = true) {
  return useQuery({
    queryKey: keys.list(date),
    queryFn: async () => {
      const { data } = await api.get<AttendanceRecord[]>('/attendance', {
        params: date ? { date } : undefined,
      });
      return data;
    },
    enabled,
  });
}

export function useAttendanceBranchOptions(enabled = true) {
  return useQuery({
    queryKey: ['attendance', 'request-branch-options'],
    queryFn: async () =>
      (await api.get<AttendanceBranchOption[]>('/attendance/request-branches')).data,
    enabled,
  });
}

export function useManualAttendanceLocations(employeeId: string, enabled = true) {
  return useQuery({
    queryKey: ['attendance', 'manual-request-locations', employeeId],
    queryFn: async () =>
      (await api.get<EligibleLocation[]>(`/attendance/employees/${employeeId}/manual-locations`))
        .data,
    enabled: enabled && Boolean(employeeId),
  });
}

export function useManualAttendanceSuggestions(
  employeeId: string,
  enabled = true,
  workDate?: string,
) {
  return useQuery({
    queryKey: ['attendance', 'manual-request-suggestions', employeeId, workDate ?? 'today'],
    queryFn: async () =>
      (
        await api.get<ManualAttendanceSuggestion>(
          `/attendance/employees/${employeeId}/manual-suggestions`,
          { params: workDate ? { workDate } : undefined },
        )
      ).data,
    enabled: enabled && Boolean(employeeId),
  });
}

export interface AttendanceHistoryFilters {
  employeeId?: string;
  branchId?: string;
  from?: string;
  to?: string;
  status?: string;
  approvalStatus?: 'APPROVED' | 'PENDING' | 'REJECTED';
  rootedOnly?: 'true' | 'false' | '1' | '0';
}

export async function downloadAttendanceExcel(filters: AttendanceHistoryFilters) {
  return (await api.get<Blob>('/attendance/export', { params: filters, responseType: 'blob' }))
    .data;
}

export function useAttendanceHistory(filters: AttendanceHistoryFilters, enabled = true) {
  return useQuery({
    queryKey: ['attendance', 'history', filters],
    queryFn: async () =>
      (await api.get<AttendanceRecord[]>('/attendance', { params: filters })).data,
    enabled,
  });
}
export function useAttendanceDetail(id: string) {
  return useQuery({
    queryKey: ['attendance', 'detail', id],
    queryFn: async () => (await api.get<AttendanceDetail>(`/attendance/${id}`)).data,
    enabled: Boolean(id),
  });
}

export interface MyAttendanceSummary {
  counts: Record<string, number>;
  today: {
    checkInAt?: string | null;
    checkOutAt?: string | null;
    status: string;
    isWrongShift?: boolean;
    isForgotCheckout?: boolean;
    wrongShiftMinutes?: number | null;
    statusFlags?: Array<'WRONG_SHIFT' | 'FORGOT_CHECKOUT'>;
    approvalStatus: AttendanceRecord['approvalStatus'];
    approvalDisplayStatus?: AttendanceRecord['approvalDisplayStatus'];
    sessions: {
      sequence: number;
      checkInAt: string;
      checkOutAt?: string | null;
      checkOutUpdateCount: number;
      matchedShiftSequence?: number | null;
      matchedShiftStartTime?: string | null;
      matchedShiftEndTime?: string | null;
      isWrongShift?: boolean;
      wrongShiftDeviationMinutes?: number | null;
      isForgotCheckout?: boolean;
    }[];
    actual?: ResolvedAttendanceActualLayer | null;
    effective?: ResolvedAttendanceEffectiveLayer | null;
    appliedSources?: EffectiveAppliedSource[];
  } | null;
  enrolled: boolean;
}

export function useMyAttendanceSummary(enabled = true) {
  return useQuery({
    queryKey: ['attendance', 'me-summary'],
    queryFn: async () => (await api.get<MyAttendanceSummary>('/attendance/me/summary')).data,
    enabled,
  });
}

export function useAttendanceSummary(date?: string) {
  return useQuery({
    queryKey: keys.summary(date),
    queryFn: async () => {
      const { data } = await api.get<AttendanceSummary>('/attendance/summary', {
        params: date ? { date } : undefined,
      });
      return data;
    },
  });
}

export interface FaceStatusResponse {
  employeeId?: string;
  enrolled: boolean;
  profiles: number;
  sampleImageUrl?: string | null;
  enrolledAt?: string | null;
}

export function useFaceStatus(employeeId: string, enabled = true) {
  return useQuery({
    queryKey: keys.faceStatus(employeeId),
    queryFn: async () => {
      const { data } = await api.get<FaceStatusResponse>(`/attendance/face/${employeeId}/status`);
      return data;
    },
    enabled: enabled && !!employeeId,
  });
}

export function useEligibleLocations(employeeId: string) {
  return useQuery({
    queryKey: ['attendance', 'eligible-locations', employeeId],
    queryFn: async () =>
      (await api.get<EligibleLocation[]>(`/attendance/employees/${employeeId}/eligible-locations`))
        .data,
    enabled: !!employeeId,
  });
}

export interface AttendanceCheckPolicy {
  requireGps: boolean;
  attendanceMovementSensitivity: number;
  livenessMode: 'NONE' | 'TURN_HEAD' | 'SMILE' | 'NOD' | 'RANDOM';
  faceRecognitionEnabled: boolean;
  attendancePhotoEnhancementEnabled: boolean;
}

export function useAttendanceCheckPolicy() {
  return useQuery({
    queryKey: ['attendance', 'check-policy'],
    queryFn: async () => (await api.get<AttendanceCheckPolicy>('/attendance/check-policy')).data,
  });
}

export interface AttendanceLivenessChallenge {
  challenge: 'TURN_LEFT' | 'TURN_RIGHT' | 'SMILE' | 'NOD';
  token: string;
  expiresAt: string;
}

export function useAttendanceLivenessChallenge() {
  return useMutation({
    mutationFn: async () =>
      (await api.post<AttendanceLivenessChallenge>('/attendance/liveness-challenge')).data,
  });
}

export interface RecordAttendanceIncidentPayload {
  incidentType: AttendanceIncidentType;
  appliesTo?: AttendanceIncidentAppliesTo;
  attemptKey?: string;
  branchId?: string;
  branchLocationId?: string;
  workScheduleId?: string;
  distanceMeters?: number;
  radiusMeters?: number;
  errorMessage?: string;
}

export async function recordAttendanceIncidentApi(
  payload: RecordAttendanceIncidentPayload,
): Promise<BackendAttendanceIncidentState> {
  const { data } = await api.post<BackendAttendanceIncidentState>(
    '/attendance/incidents/record',
    payload,
  );
  return data;
}

export function useRecordAttendanceIncident() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: recordAttendanceIncidentApi,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['attendance', 'incidents'] });
    },
  });
}

export function useAttendanceIncidentStatus(workDate?: string, enabled = true) {
  return useQuery({
    queryKey: ['attendance', 'incidents', 'status', workDate ?? 'today'],
    queryFn: async () =>
      (
        await api.get<BackendAttendanceIncidentStatusResponse>('/attendance/incidents/status', {
          params: workDate ? { workDate } : undefined,
        })
      ).data,
    enabled,
    retry: false,
  });
}

export interface ApprovalRequestPayload {
  employeeId: string;
  workDate?: string;
  attendanceId?: string;
  action: 'CHECK_IN' | 'CHECK_OUT' | 'REVIEW';
  exceptionType: NonNullable<AttendanceRecord['exceptionType']> | 'OVERTIME';
  note: string;
  lat?: number;
  lng?: number;
  accuracyMeters?: number;
  photo?: string;
  evidencePhotos?: string[];
  removeEvidencePhotoIndexes?: number[];
  targetEmployeeId?: string;
  branchLocationId?: string;
  workScheduleId?: string;
  workScheduleBranchIds?: string[];
  appliesTo?: 'CHECK_IN' | 'CHECK_OUT';
  proposedCheckIn?: string;
  proposedCheckOut?: string;
  proposedCheckIn2?: string;
  proposedCheckOut2?: string;
  overtimeMinutes?: number;
  manualScheduleTimes?: {
    startTime: string;
    endTime: string;
    secondStartTime?: string;
    secondEndTime?: string;
  };
  missingPunchPenalty?: number;
  deviceInfo?: Record<string, unknown>;
}

export interface ManualAttendancePayload {
  employeeId: string;
  action: 'CHECK_IN' | 'CHECK_OUT';
  workScheduleId: string;
  branchLocationId?: string;
  exceptionType:
    | 'GPS_UNAVAILABLE'
    | 'GPS_PERMISSION_DENIED'
    | 'OUTSIDE_GEOFENCE'
    | 'CAMERA_PERMISSION_DENIED'
    | 'FACE_UNRECOGNIZED';
  reason: string;
  photo: string;
  lat?: number;
  lng?: number;
  accuracyMeters?: number;
  deviceInfo?: Record<string, unknown>;
}

export interface ManualAttendanceWorkSchedule {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  secondStartTime?: string | null;
  secondEndTime?: string | null;
}

export function useManualAttendanceWorkSchedules(enabled = true) {
  return useQuery({
    queryKey: ['attendance', 'manual-work-schedules'],
    queryFn: async () =>
      (await api.get<ManualAttendanceWorkSchedule[]>('/attendance/manual-work-schedules')).data,
    enabled,
  });
}

export function useCreateManualAttendanceRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: ManualAttendancePayload) =>
      (await api.post<AttendanceRecord>('/attendance/manual-requests', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['attendance'] });
      toast.success('Đã gửi chấm công thủ công, phiên đang chờ duyệt');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể gửi chấm công thủ công')),
  });
}

export function useCreateAttendanceApprovalRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: ApprovalRequestPayload) =>
      (await api.post<AttendanceRecord>('/attendance/approval-requests', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['attendance'] });
      toast.success('Đã gửi yêu cầu chấm công, đang chờ duyệt');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể gửi yêu cầu duyệt')),
  });
}

export function usePendingAttendanceApprovals(enabled = true) {
  return useQuery({
    queryKey: ['attendance', 'pending-approvals'],
    queryFn: async () => (await api.get<AttendanceRecord[]>('/attendance/pending-approvals')).data,
    enabled,
  });
}

export function useReviewAttendanceApproval() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      decision,
      cancelApproval,
      note,
      proposedCheckIn,
      proposedCheckOut,
      proposedCheckIn2,
      proposedCheckOut2,
      workScheduleId,
      workScheduleBranchIds,
      branchLocationId,
      targetEmployeeId,
      overtimeApprovedMinutes,
      manualScheduleTimes,
      missingPunchPenalty,
    }: {
      id: string;
      decision?: 'APPROVED' | 'REJECTED' | 'NEEDS_MORE_INFO';
      cancelApproval?: boolean;
      note?: string;
      proposedCheckIn?: string;
      proposedCheckOut?: string;
      proposedCheckIn2?: string;
      proposedCheckOut2?: string;
      workScheduleId?: string;
      workScheduleBranchIds?: string[];
      branchLocationId?: string;
      targetEmployeeId?: string;
      overtimeApprovedMinutes?: number;
      manualScheduleTimes?: {
        startTime: string;
        endTime: string;
        secondStartTime?: string;
        secondEndTime?: string;
      };
      missingPunchPenalty?: number;
    }) =>
      (
        await api.put<AttendanceRecord>(`/attendance/${id}/review`, {
          decision,
          cancelApproval,
          note,
          proposedCheckIn,
          proposedCheckOut,
          proposedCheckIn2,
          proposedCheckOut2,
          workScheduleId,
          workScheduleBranchIds,
          branchLocationId,
          targetEmployeeId,
          overtimeApprovedMinutes,
          manualScheduleTimes,
          missingPunchPenalty,
        })
      ).data,
    onSuccess: (_record, variables) => {
      qc.invalidateQueries({ queryKey: ['attendance'] });
      toast.success(
        variables.decision === 'APPROVED'
          ? 'Đã duyệt chấm công'
          : variables.cancelApproval
            ? 'Đã mở duyệt lại đơn'
            : variables.decision === 'NEEDS_MORE_INFO'
              ? 'Đã yêu cầu nhân viên bổ sung'
              : 'Đã từ chối yêu cầu',
      );
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể xử lý yêu cầu')),
  });
}

export function useAttendanceApprovalHistory(id?: string, enabled = true) {
  return useQuery({
    queryKey: ['attendance', id, 'approval-history'],
    queryFn: async () =>
      (await api.get<AttendanceApprovalHistoryEntry[]>(`/attendance/${id}/approval-history`)).data,
    enabled: Boolean(id) && enabled,
  });
}

export function useDeleteAttendanceApprovalRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (
        await api.delete<AttendanceRecord | { success: true; removedAttendance: true }>(
          `/attendance/${id}/approval-request`,
        )
      ).data,
    onSuccess: (result) => {
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      void qc.invalidateQueries({
        queryKey: ['attendance', 'work-approval-requests'],
      });
      void qc.invalidateQueries({
        queryKey: ['attendance', 'pending-approvals'],
      });
      toast.success(
        'removedAttendance' in result
          ? 'Đã xóa bản ghi chấm công thủ công'
          : 'Đã xóa phiếu xin duyệt',
      );
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể xóa phiếu xin duyệt')),
  });
}

export function useWithdrawAttendanceApprovalRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (
        await api.delete<{ success: true; id: string; source: 'ATTENDANCE' }>(
          `/attendance/work-approval-requests/attendance/${encodeURIComponent(id)}`,
        )
      ).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      void qc.invalidateQueries({
        queryKey: ['attendance', 'work-approval-requests'],
      });
      void qc.invalidateQueries({
        queryKey: ['attendance', 'pending-approvals'],
      });
      toast.success('Đã rút đơn xin duyệt');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể rút đơn xin duyệt')),
  });
}

export function useUpdateAttendanceAdjustment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      ...payload
    }: {
      id: string;
      workScheduleId?: string;
      manualScheduleTimes?: {
        startTime: string;
        endTime: string;
        secondStartTime?: string;
        secondEndTime?: string;
      };
      latePenalty?: number;
      latePenaltyWaived?: boolean;
      reward?: number;
    }) => (await api.put<AttendanceRecord>(`/attendance/${id}/adjustment`, payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['attendance'] });
      toast.success('Đã cập nhật bản ghi chấm công');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể cập nhật bản ghi chấm công')),
  });
}

export interface UpdateAttendanceSessionPayload {
  attendanceId: string;
  sessionId: string;
  checkInAt?: string;
  checkOutAt?: string | null;
  checkInLocationId?: string | null;
  checkOutLocationId?: string | null;
}

type AttendanceSession = NonNullable<AttendanceRecord['sessions']>[number];

export function useUpdateAttendanceSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ attendanceId, sessionId, ...payload }: UpdateAttendanceSessionPayload) =>
      (
        await api.put<AttendanceSession>(
          `/attendance/${attendanceId}/sessions/${sessionId}`,
          payload,
        )
      ).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['attendance'] });
      qc.invalidateQueries({ queryKey: ['timesheets'] });
      toast.success('Đã cập nhật phiên chấm công');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể cập nhật phiên chấm công')),
  });
}

export function useCreateAttendanceSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      attendanceId,
      ...payload
    }: {
      attendanceId: string;
      checkInAt: string;
      checkOutAt?: string;
      checkInLocationId?: string | null;
      checkOutLocationId?: string | null;
    }) => (await api.post<AttendanceSession>(`/attendance/${attendanceId}/sessions`, payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['attendance'] });
      toast.success('Đã thêm ca chấm công');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể thêm ca chấm công')),
  });
}

export function useDeleteAttendanceSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      attendanceId,
      sessionId,
    }: Pick<UpdateAttendanceSessionPayload, 'attendanceId' | 'sessionId'>) =>
      (await api.delete(`/attendance/${attendanceId}/sessions/${sessionId}`)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['attendance'] });
      toast.success('Đã xóa phiên chấm công');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể xóa phiên chấm công')),
  });
}

export function useEnrollFace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      employeeId: string;
      embeddings?: number[][];
      sampleImages?: string[];
      sampleImage?: string;
      append?: boolean;
    }) => {
      const { data } = await api.post('/attendance/face/enroll', payload);
      return data;
    },
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: keys.faceStatus(v.employeeId) });
      qc.invalidateQueries({ queryKey: ['attendance', 'me-summary'] });
      qc.invalidateQueries({ queryKey: ['employees'] });
      qc.invalidateQueries({ queryKey: ['my-profile'] });
      qc.invalidateQueries({ queryKey: ['work-roster'] });
    },
  });
}

export function usePurgeFace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (employeeId: string) =>
      (await api.delete(`/attendance/face/${employeeId}`)).data,
    onSuccess: (_data, employeeId) => {
      void qc.invalidateQueries({ queryKey: keys.faceStatus(employeeId) });
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      void qc.invalidateQueries({ queryKey: ['employees'] });
      void qc.invalidateQueries({ queryKey: ['my-profile'] });
      void qc.invalidateQueries({ queryKey: ['work-roster'] });
      toast.success('Đã xóa dữ liệu khuôn mặt; nhân viên có thể đăng ký lại.');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể xóa khuôn mặt')),
  });
}

export function useCheck(kind: 'check-in' | 'check-out') {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CheckPayload) => {
      const { data } = await api.post(`/attendance/${kind}`, payload);
      return data as AttendanceCheckResult;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['attendance'] });
    },
    onError: (e) => toast.error(errMsg(e, 'Xác minh không thành công')),
  });
}

export function useCreateAttendanceCorrection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateAttendanceCorrectionPayload) =>
      (await api.post('/attendance/correction-requests', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['attendance'] });
      toast.success('Đã gửi yêu cầu duyệt công, chờ quản lý duyệt');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể gửi yêu cầu duyệt công')),
  });
}

export function useAttendanceCorrectionRequests(attendanceId: string) {
  return useQuery({
    queryKey: ['attendance', 'correction-requests', attendanceId],
    queryFn: async () =>
      (
        await api.get<AttendanceCorrectionRequest[]>(
          `/attendance/${attendanceId}/correction-requests`,
        )
      ).data,
    enabled: Boolean(attendanceId),
  });
}

export function useAttendanceCorrectionsList(
  filters: AttendanceCorrectionListFilters,
  enabled = true,
) {
  return useQuery({
    queryKey: ['attendance', 'correction-requests-list', filters],
    queryFn: async () =>
      (
        await api.get<AttendanceCorrectionRequest[]>('/attendance/correction-requests', {
          params: filters,
        })
      ).data,
    enabled,
  });
}

function cleanWorkApprovalParams(
  filters: WorkApprovalListFilters,
): Record<string, string | number> {
  const params: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === '') continue;
    params[key] = value;
  }
  return params;
}

export function useAttendanceCorrectionDetail(id: string, enabled = true) {
  return useQuery({
    queryKey: ['attendance', 'correction-requests', 'detail', id],
    queryFn: async () =>
      (
        await api.get<AttendanceCorrectionRequest>(
          `/attendance/correction-requests/${encodeURIComponent(id)}`,
        )
      ).data,
    enabled: enabled && Boolean(id),
  });
}

export function useWorkApprovalRequests(filters: WorkApprovalListFilters, enabled = true) {
  const params = cleanWorkApprovalParams(filters);
  return useQuery({
    queryKey: ['attendance', 'work-approval-requests', 'list', params],
    queryFn: async () =>
      (await api.get<UnifiedWorkApprovalItem[]>('/attendance/work-approval-requests', { params }))
        .data,
    enabled,
  });
}

export function useWorkApprovalRequestsSummary(filters: WorkApprovalListFilters, enabled = true) {
  const params = cleanWorkApprovalParams(filters);
  return useQuery({
    queryKey: ['attendance', 'work-approval-requests', 'summary', params],
    queryFn: async () =>
      (
        await api.get<WorkApprovalListResponse>('/attendance/work-approval-requests/summary', {
          params,
        })
      ).data,
    enabled,
  });
}

export function useWorkApprovalDetail(
  source: WorkApprovalSource | Lowercase<WorkApprovalSource> | '',
  id: string,
  enabled = true,
) {
  const normalizedSource = source.toLowerCase();
  return useQuery({
    queryKey: ['attendance', 'work-approval-requests', 'detail', normalizedSource, id],
    queryFn: async () =>
      (
        await api.get<UnifiedWorkApprovalItem>(
          `/attendance/work-approval-requests/${encodeURIComponent(normalizedSource)}/${encodeURIComponent(id)}`,
        )
      ).data,
    enabled: enabled && Boolean(normalizedSource) && Boolean(id),
  });
}

export function usePendingAttendanceCorrections(enabled = true) {
  return useQuery({
    queryKey: ['attendance', 'pending-correction-requests'],
    queryFn: async () =>
      (await api.get<AttendanceCorrectionRequest[]>('/attendance/correction-requests/pending'))
        .data,
    enabled,
  });
}

export function useUpdateAttendanceCorrection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }: UpdateAttendanceCorrectionPayload) =>
      (await api.put<AttendanceCorrectionRequest>(`/attendance/correction-requests/${id}`, payload))
        .data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['attendance'] });
      toast.success('Đã cập nhật yêu cầu và gửi lại chờ duyệt');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể cập nhật yêu cầu')),
  });
}

export function useDeleteAttendanceCorrection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await api.delete<{ success: true; id: string }>(`/attendance/correction-requests/${id}`))
        .data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['attendance'] });
      toast.success('Đã rút đơn xin duyệt công');
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể rút đơn')),
  });
}

export function useReviewAttendanceCorrection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      decision,
      note,
      overtimeApprovedMinutes,
    }: {
      id: string;
      decision: 'APPROVED' | 'REJECTED' | 'NEEDS_MORE_INFO' | 'CANCEL_APPROVAL';
      note?: string;
      overtimeApprovedMinutes?: number;
    }) =>
      (
        await api.put<AttendanceCorrectionRequest>(`/attendance/correction-requests/${id}/review`, {
          decision,
          note,
          overtimeApprovedMinutes,
        })
      ).data,
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: ['attendance'] });
      toast.success(
        variables.decision === 'APPROVED'
          ? 'Đã duyệt yêu cầu'
          : variables.decision === 'REJECTED'
            ? 'Đã từ chối yêu cầu'
            : variables.decision === 'CANCEL_APPROVAL'
              ? 'Đã mở duyệt lại đơn'
              : 'Đã yêu cầu nhân viên bổ sung thông tin',
      );
    },
    onError: (e) => toast.error(errMsg(e, 'Không thể xử lý yêu cầu')),
  });
}

export function extractAttendanceErrorMessage(e: unknown, fallback: string) {
  return errMsg(e, fallback);
}

function errMsg(e: unknown, fallback: string) {
  const msg = (e as { response?: { data?: { message?: string | string[] } } })?.response?.data
    ?.message;
  if (Array.isArray(msg)) return msg.join(', ');
  return msg ?? fallback;
}
