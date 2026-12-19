'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api-client';
import type {
  AttendanceSessionSourceType,
  EffectiveAppliedSource,
  ResolvedAttendanceActualLayer,
  ResolvedAttendanceEffectiveLayer,
} from '@nexus/shared';
import type {
  AttendanceCorrectionRequest,
  AttendanceDetail,
  AttendanceRecord,
} from '@/features/attendance/api';

export type TimesheetPeriodStatus = 'DRAFT' | 'REVIEW' | 'LOCKED';

export interface TimesheetPeriod {
  id: string;
  startDate: string;
  endDate: string;
  status: TimesheetPeriodStatus;
  lockedAt?: string | null;
  reopenedAt?: string | null;
  reopenReason?: string | null;
  createdAt: string;
  updatedAt: string;
  _count?: {
    entries: number;
  };
}

export interface TimesheetEntry {
  id: string;
  periodId: string;
  employeeId: string;
  workDate: string;
  attendanceId?: string | null;
  scheduledMinutes: number;
  workedMinutes: number;
  roundedWorkMinutes: number;
  workUnits: string | number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  latePenalty: string | number;
  missingPunch: boolean;
  missingPunchPenalty: string | number;
  overtimeMinutes: number;
  overtimeApprovedMinutes: number;
  notes?: string | null;
  employee: {
    id: string;
    employeeNo: string;
    fullName: string;
  };
}

export interface TimesheetSafeActor {
  id: string;
  fullName: string;
  email?: string;
}

export interface TimesheetSafeLocation {
  id: string;
  code: string;
  name: string;
  address?: string | null;
  branchId?: string;
  branchName?: string;
}

export interface TimesheetEntryDetailSession {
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
  checkOutUpdateCount?: number | null;
  checkInLocation?: string | null;
  checkOutLocation?: string | null;
  checkInLocationDetail?: TimesheetSafeLocation | null;
  checkOutLocationDetail?: TimesheetSafeLocation | null;
  attendanceBranchName?: string | null;
  checkInPhoto?: string | null;
  checkOutPhoto?: string | null;
  source?: AttendanceSessionSourceType;
  editedById?: string | null;
  editedAt?: string | null;
}

export interface TimesheetEntryApprovalItem {
  type: string;
  decision: string;
  note?: string | null;
  proposedCheckIn?: string | null;
  proposedCheckOut?: string | null;
  proposedCheckIn2?: string | null;
  proposedCheckOut2?: string | null;
  workScheduleId?: string | null;
  workScheduleName?: string | null;
  overtimeMinutes?: number | null;
  overtimeApprovedMinutes?: number | null;
  manualScheduleTimes?: {
    startTime: string;
    endTime: string;
    secondStartTime?: string | null;
    secondEndTime?: string | null;
  } | null;
  missingPunchPenalty?: number | null;
  manualLatePenalty?: number | null;
}

export interface TimesheetEntryScheduleInfo {
  name?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  secondStartTime?: string | null;
  secondEndTime?: string | null;
  times?: string[];
}

export interface TimesheetEntryCorrectionRequest
  extends Omit<AttendanceCorrectionRequest, 'evidencePhoto'> {
  evidencePhoto?: string | null;
  evidencePhotos?: string[];
  reviewedAt?: string | null;
  reviewedBy?: TimesheetSafeActor | null;
  approvedBy?: TimesheetSafeActor | null;
}

export interface TimesheetEntryDetailEntryPayload extends TimesheetEntry {
  latePenaltyWaived?: boolean;
  latePenaltyWaiverNote?: string | null;
  missingPunchPenaltyWaived?: boolean;
  penaltyNote?: string | null;
  manualReward?: string | number | null;
  branch?: { id: string; code: string; name: string } | null;
  employee: TimesheetEntry['employee'] & {
    jobTitle?: string | null;
    department?: { id: string; code?: string; name: string } | null;
  };
}

export interface TimesheetEntryAttendanceDetail
  extends Partial<
    Omit<AttendanceDetail, 'sessions' | 'approvalItems' | 'checkInLocation' | 'checkOutLocation'>
  > {
  id: string;
  checkInPhoto?: string | null;
  checkOutPhoto?: string | null;
  checkInLat?: number | null;
  checkInLng?: number | null;
  checkOutLat?: number | null;
  checkOutLng?: number | null;
  checkInAccuracyMeters?: number | null;
  checkOutAccuracyMeters?: number | null;
  checkInDistanceMeters?: number | null;
  checkOutDistanceMeters?: number | null;
  checkInLocation?: string | TimesheetSafeLocation | null;
  checkOutLocation?: string | TimesheetSafeLocation | null;
  approvalReviewedBy?: TimesheetSafeActor | null;
  sessions?: TimesheetEntryDetailSession[];
  approvalItems?: TimesheetEntryApprovalItem[];
  approvalUpdate?: {
    items?: TimesheetEntryApprovalItem[];
    note?: string | null;
    evidencePhotos?: string[];
    manualScheduleTimes?: {
      startTime: string;
      endTime: string;
      secondStartTime?: string;
      secondEndTime?: string;
    };
  } | null;
  correctionRequests?: TimesheetEntryCorrectionRequest[];
  notes?: string | null;
}

export interface TimesheetEntryDetailResponse extends Partial<TimesheetEntry> {
  timezone?: string;
  entry?: TimesheetEntryDetailEntryPayload;
  attendance?: TimesheetEntryAttendanceDetail | null;
  sessions?: TimesheetEntryDetailSession[];
  correctionRequests?: TimesheetEntryCorrectionRequest[];
  approvalItems?: TimesheetEntryApprovalItem[];
  approvalReasons?: string[];
  approvalStatus?: string | null;
  approvalDisplayStatus?: string | null;
  approvalRequestNote?: string | null;
  approvalReviewNote?: string | null;
  approvalCorrectionReason?: string | null;
  approvalReviewedAt?: string | null;
  approvalEvidencePhotos?: string[];
  geofenceReason?: string | null;
  latePenaltyWaived?: boolean;
  missingPunchPenaltyWaived?: boolean;
  manualReward?: string | number | null;
  schedule?: TimesheetEntryScheduleInfo | null;
  notes?: string | null;
  note?: string | null;
  actual?: ResolvedAttendanceActualLayer | null;
  effective?: ResolvedAttendanceEffectiveLayer | null;
  appliedSources?: EffectiveAppliedSource[];
}

export interface ResolvedTimesheetEntryDetail {
  entry: TimesheetEntry;
  source: 'endpoint' | 'fallback';
  attendanceId: string | null;
  departmentName: string | null;
  attendanceBranchName: string | null;
  attendanceStatus: string | null;
  approvalStatus: string | null;
  approvalDisplayStatus: string | null;
  approvalReviewedAt: string | null;
  approvalReviewedByName: string | null;
  approvalRequestNote: string | null;
  approvalReviewNote: string | null;
  approvalCorrectionReason: string | null;
  geofenceReason: string | null;
  latePenaltyWaiverNote: string | null;
  penaltyNote: string | null;
  note: string | null;
  checkInAt: string | null;
  checkOutAt: string | null;
  checkInPhoto: string | null;
  checkOutPhoto: string | null;
  checkInLat: number | null;
  checkInLng: number | null;
  checkOutLat: number | null;
  checkOutLng: number | null;
  checkInAccuracyMeters: number | null;
  checkOutAccuracyMeters: number | null;
  checkInDistanceMeters: number | null;
  checkOutDistanceMeters: number | null;
  checkInLocationLabel: string | null;
  checkOutLocationLabel: string | null;
  matchScore: number | null;
  livenessPassed: boolean | null;
  latePenaltyWaived: boolean;
  missingPunchPenaltyWaived: boolean;
  manualReward: number;
  schedule: TimesheetEntryScheduleInfo | null;
  sessions: TimesheetEntryDetailSession[];
  approvalItems: TimesheetEntryApprovalItem[];
  approvalReasons: string[];
  approvalEvidencePhotos: string[];
  correctionRequests: TimesheetEntryCorrectionRequest[];
  actual: ResolvedAttendanceActualLayer | null;
  effective: ResolvedAttendanceEffectiveLayer | null;
  appliedSources: EffectiveAppliedSource[];
}

function errMsg(error: unknown, fallback: string) {
  const msg = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data
    ?.message;
  if (Array.isArray(msg)) return msg.join(', ');
  return msg ?? fallback;
}

export function isForbiddenError(error: unknown) {
  return (error as { response?: { status?: number } })?.response?.status === 403;
}

export function useTimesheetPeriods(enabled = true) {
  return useQuery({
    queryKey: ['timesheets', 'periods'],
    queryFn: async () => (await api.get<TimesheetPeriod[]>('/timesheets')).data,
    enabled,
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

export function useTimesheetEntries(periodId: string, employeeId?: string, enabled = true) {
  return useQuery({
    queryKey: ['timesheets', 'entries', periodId, employeeId ?? 'all'],
    queryFn: async () =>
      (
        await api.get<TimesheetEntry[]>(`/timesheets/${periodId}/entries`, {
          params: employeeId ? { employeeId } : undefined,
        })
      ).data,
    enabled: enabled && Boolean(periodId),
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

function httpStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}

function toFiniteNumber(value: string | number | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatLocationLabel(value?: string | TimesheetSafeLocation | null): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  const parts = [value.branchName, value.name].filter(Boolean);
  const unique = [...new Set(parts)];
  return unique.join(' · ') || value.address || null;
}

function normalizeEntryDetail(
  baseEntry: TimesheetEntry,
  source: 'endpoint' | 'fallback',
  payload: TimesheetEntryDetailResponse | null,
  fallbackAttendance: AttendanceDetail | AttendanceRecord | null,
  fallbackCorrections: AttendanceCorrectionRequest[],
): ResolvedTimesheetEntryDetail {
  const payloadEntry = payload?.entry;
  const mergedEntry: TimesheetEntry = {
    ...baseEntry,
    ...(payloadEntry ?? payload ?? {}),
    employee: payloadEntry?.employee ?? payload?.employee ?? baseEntry.employee,
  };

  const attendance = payload?.attendance ?? fallbackAttendance ?? null;
  const attendanceWithUpdate = attendance as TimesheetEntryAttendanceDetail | null;
  const rawSessions = payload?.sessions ?? attendanceWithUpdate?.sessions ?? [];
  const sessions: TimesheetEntryDetailSession[] = [...rawSessions].sort(
    (a, b) => a.sequence - b.sequence,
  );

  const approvalItems: TimesheetEntryApprovalItem[] =
    payload?.approvalItems ??
    attendanceWithUpdate?.approvalItems ??
    attendanceWithUpdate?.approvalUpdate?.items ??
    [];

  const approvalReasons: string[] =
    payload?.approvalReasons ??
    attendanceWithUpdate?.approvalReasons ??
    (attendanceWithUpdate?.exceptionType ? [attendanceWithUpdate.exceptionType] : []);

  const approvalEvidencePhotos: string[] =
    payload?.approvalEvidencePhotos ??
    attendanceWithUpdate?.approvalEvidencePhotos ??
    attendanceWithUpdate?.approvalUpdate?.evidencePhotos ??
    [];

  const correctionRequests: TimesheetEntryCorrectionRequest[] =
    payload?.correctionRequests ?? attendanceWithUpdate?.correctionRequests ?? fallbackCorrections;

  const scheduleFromManual =
    attendanceWithUpdate?.manualScheduleTimes ??
    attendanceWithUpdate?.approvalUpdate?.manualScheduleTimes ??
    null;

  const schedule: TimesheetEntryScheduleInfo | null =
    payload?.schedule ??
    (scheduleFromManual ||
    attendanceWithUpdate?.manualWorkScheduleName ||
    attendanceWithUpdate?.workScheduleName ||
    attendanceWithUpdate?.workScheduleTimes?.length
      ? {
          name:
            attendanceWithUpdate?.manualWorkScheduleName ??
            attendanceWithUpdate?.workScheduleName ??
            null,
          startTime: scheduleFromManual?.startTime ?? null,
          endTime: scheduleFromManual?.endTime ?? null,
          secondStartTime: scheduleFromManual?.secondStartTime ?? null,
          secondEndTime: scheduleFromManual?.secondEndTime ?? null,
          times: attendanceWithUpdate?.workScheduleTimes,
        }
      : null);

  const firstSession = sessions[0];
  const lastSessionWithCheckout = [...sessions]
    .reverse()
    .find((session) => Boolean(session.checkOutAt));

  const departmentName =
    payloadEntry?.employee?.department?.name ??
    (attendanceWithUpdate?.employee as { department?: { name?: string } | null } | undefined)
      ?.department?.name ??
    null;

  return {
    entry: mergedEntry,
    source,
    attendanceId: attendanceWithUpdate?.id ?? mergedEntry.attendanceId ?? null,
    departmentName,
    attendanceBranchName:
      attendanceWithUpdate?.attendanceBranchName ?? payloadEntry?.branch?.name ?? null,
    attendanceStatus: attendanceWithUpdate?.status ?? null,
    approvalStatus: payload?.approvalStatus ?? attendanceWithUpdate?.approvalStatus ?? null,
    approvalDisplayStatus:
      payload?.approvalDisplayStatus ?? attendanceWithUpdate?.approvalDisplayStatus ?? null,
    approvalReviewedAt:
      payload?.approvalReviewedAt ?? attendanceWithUpdate?.approvalReviewedAt ?? null,
    approvalReviewedByName: attendanceWithUpdate?.approvalReviewedBy?.fullName ?? null,
    approvalRequestNote:
      payload?.approvalRequestNote ??
      attendanceWithUpdate?.approvalRequestNote ??
      attendanceWithUpdate?.approvalUpdate?.note ??
      null,
    approvalReviewNote:
      payload?.approvalReviewNote ?? attendanceWithUpdate?.approvalReviewNote ?? null,
    approvalCorrectionReason:
      payload?.approvalCorrectionReason ?? attendanceWithUpdate?.approvalCorrectionReason ?? null,
    geofenceReason: payload?.geofenceReason ?? attendanceWithUpdate?.geofenceReason ?? null,
    latePenaltyWaiverNote: payloadEntry?.latePenaltyWaiverNote ?? null,
    penaltyNote: payloadEntry?.penaltyNote ?? null,
    note:
      payload?.note ?? payload?.notes ?? mergedEntry.notes ?? attendanceWithUpdate?.notes ?? null,
    checkInAt: attendanceWithUpdate?.checkInAt ?? firstSession?.checkInAt ?? null,
    checkOutAt: attendanceWithUpdate?.checkOutAt ?? lastSessionWithCheckout?.checkOutAt ?? null,
    checkInPhoto: attendanceWithUpdate?.checkInPhoto ?? null,
    checkOutPhoto: attendanceWithUpdate?.checkOutPhoto ?? null,
    checkInLat: attendanceWithUpdate?.checkInLat ?? null,
    checkInLng: attendanceWithUpdate?.checkInLng ?? null,
    checkOutLat: attendanceWithUpdate?.checkOutLat ?? null,
    checkOutLng: attendanceWithUpdate?.checkOutLng ?? null,
    checkInAccuracyMeters: attendanceWithUpdate?.checkInAccuracyMeters ?? null,
    checkOutAccuracyMeters: attendanceWithUpdate?.checkOutAccuracyMeters ?? null,
    checkInDistanceMeters: attendanceWithUpdate?.checkInDistanceMeters ?? null,
    checkOutDistanceMeters: attendanceWithUpdate?.checkOutDistanceMeters ?? null,
    checkInLocationLabel: formatLocationLabel(attendanceWithUpdate?.checkInLocation),
    checkOutLocationLabel: formatLocationLabel(attendanceWithUpdate?.checkOutLocation),
    matchScore:
      typeof attendanceWithUpdate?.matchScore === 'number' ? attendanceWithUpdate.matchScore : null,
    livenessPassed:
      typeof attendanceWithUpdate?.livenessPassed === 'boolean'
        ? attendanceWithUpdate.livenessPassed
        : null,
    latePenaltyWaived: Boolean(
      payloadEntry?.latePenaltyWaived ??
        payload?.latePenaltyWaived ??
        attendanceWithUpdate?.latePenaltyWaived,
    ),
    missingPunchPenaltyWaived: Boolean(
      payloadEntry?.missingPunchPenaltyWaived ?? payload?.missingPunchPenaltyWaived,
    ),
    manualReward: toFiniteNumber(
      payloadEntry?.manualReward ?? payload?.manualReward ?? attendanceWithUpdate?.manualReward,
    ),
    schedule,
    sessions,
    approvalItems,
    approvalReasons,
    approvalEvidencePhotos,
    correctionRequests,
    actual: payload?.actual ?? attendanceWithUpdate?.actual ?? null,
    effective: payload?.effective ?? attendanceWithUpdate?.effective ?? null,
    appliedSources: payload?.appliedSources ?? attendanceWithUpdate?.appliedSources ?? [],
  };
}

export function useTimesheetEntryDetail(
  entry: TimesheetEntry | null,
  options?: { enabled?: boolean; canReadAttendance?: boolean },
) {
  const enabled = Boolean(entry) && (options?.enabled ?? true);
  const canReadAttendance = options?.canReadAttendance ?? false;

  return useQuery({
    queryKey: [
      'timesheets',
      'entry-detail',
      entry?.id ?? '',
      entry?.attendanceId ?? '',
      canReadAttendance,
    ],
    enabled,
    retry: false,
    queryFn: async (): Promise<ResolvedTimesheetEntryDetail> => {
      if (!entry) {
        throw new Error('Thiếu thông tin dòng bảng công');
      }

      try {
        const { data } = await api.get<TimesheetEntryDetailResponse>(
          `/timesheets/entries/${entry.id}`,
        );
        const resolvedAttendanceId =
          data.attendance?.id ?? data.attendanceId ?? entry.attendanceId ?? null;
        let extraCorrections: AttendanceCorrectionRequest[] = [];
        if (
          data.correctionRequests === undefined &&
          data.attendance?.correctionRequests === undefined &&
          resolvedAttendanceId &&
          canReadAttendance
        ) {
          extraCorrections = await api
            .get<AttendanceCorrectionRequest[]>(
              `/attendance/${resolvedAttendanceId}/correction-requests`,
            )
            .then((res) => res.data)
            .catch(() => []);
        }
        return normalizeEntryDetail(entry, 'endpoint', data, null, extraCorrections);
      } catch (error) {
        const status = httpStatus(error);
        if (status !== 404 && status !== 403 && status !== 405 && status !== 501) {
          // Even on transient errors, fall back gracefully to list entry data.
        }
      }

      let fallbackAttendance: AttendanceDetail | AttendanceRecord | null = null;
      let fallbackCorrections: AttendanceCorrectionRequest[] = [];

      if (canReadAttendance) {
        let attendanceId = entry.attendanceId ?? null;
        if (!attendanceId) {
          const workDay = entry.workDate.slice(0, 10);
          const dayList = await api
            .get<AttendanceRecord[]>('/attendance', {
              params: {
                employeeId: entry.employeeId,
                from: workDay,
                to: workDay,
              },
            })
            .then((res) => res.data)
            .catch(() => []);
          const matched = dayList.find(
            (item) =>
              item.workDate.slice(0, 10) === workDay &&
              !item.isScheduledPlaceholder &&
              Boolean(item.id),
          );
          if (matched) {
            fallbackAttendance = matched;
            attendanceId = matched.id;
          }
        }

        if (attendanceId) {
          const [detail, corrections] = await Promise.all([
            api
              .get<AttendanceDetail>(`/attendance/${attendanceId}`)
              .then((res) => res.data)
              .catch(() => fallbackAttendance),
            api
              .get<AttendanceCorrectionRequest[]>(`/attendance/${attendanceId}/correction-requests`)
              .then((res) => res.data)
              .catch(() => []),
          ]);
          fallbackAttendance = detail;
          fallbackCorrections = corrections;
        }
      }

      return normalizeEntryDetail(entry, 'fallback', null, fallbackAttendance, fallbackCorrections);
    },
  });
}

export function useCreateTimesheetPeriod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { startDate: string; endDate: string }) =>
      (await api.post<TimesheetPeriod>('/timesheets', payload)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['timesheets'] });
      toast.success('Đã tạo kỳ bảng công');
    },
    onError: (error) => toast.error(errMsg(error, 'Không thể tạo kỳ bảng công')),
  });
}

export function useRecalculateTimesheet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (periodId: string) =>
      (await api.post<{ success: boolean; entries: number }>(`/timesheets/${periodId}/recalculate`))
        .data,
    onSuccess: (result) => {
      void qc.invalidateQueries({ queryKey: ['timesheets'] });
      toast.success(`Đã tính lại ${result.entries} dòng bảng công`);
    },
    onError: (error) => toast.error(errMsg(error, 'Không thể tính lại bảng công')),
  });
}

export function useSubmitTimesheetReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (periodId: string) =>
      (await api.put<TimesheetPeriod>(`/timesheets/${periodId}/submit-review`)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['timesheets'] });
      toast.success('Đã chuyển kỳ bảng công sang chờ duyệt');
    },
    onError: (error) => toast.error(errMsg(error, 'Không thể gửi duyệt kỳ công')),
  });
}

export function useLockTimesheet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (periodId: string) =>
      (await api.put<TimesheetPeriod>(`/timesheets/${periodId}/lock`)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['timesheets'] });
      toast.success('Đã chốt kỳ bảng công');
    },
    onError: (error) => toast.error(errMsg(error, 'Không thể chốt kỳ bảng công')),
  });
}

export function useReopenTimesheet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ periodId, reason }: { periodId: string; reason: string }) =>
      (
        await api.put<TimesheetPeriod>(`/timesheets/${periodId}/reopen`, {
          reason,
        })
      ).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['timesheets'] });
      toast.success('Đã mở lại kỳ bảng công');
    },
    onError: (error) => toast.error(errMsg(error, 'Không thể mở lại kỳ bảng công')),
  });
}

export function useDeleteTimesheetPeriod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (periodId: string) =>
      (await api.delete<{ success: boolean }>(`/timesheets/${periodId}`)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['timesheets'] });
      toast.success('Đã xóa kỳ bảng công');
    },
    onError: (error) => toast.error(errMsg(error, 'Không thể xóa kỳ bảng công')),
  });
}
