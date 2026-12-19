'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { EvidencePhotoAddButton, EvidencePhotoGrid } from '@/components/shared/evidence-photo-grid';
import { useAuthStore } from '@/stores/auth-store';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { TimeInput } from '@/components/ui/time-input';
import { MANUAL_SCHEDULE_OPTION_VALUE } from '@/features/approvals/correction-request-display';
import { extractActualPunchTimes } from '@/features/approvals/work-approval-edit-api';
import { useEmployees } from '@/features/employees/api';
import { vnIsoFromWorkDateAndTime, vnTodayIso } from '@/lib/vn-time';
import {
  type AttendanceCheckResult,
  useAttendanceBranchOptions,
  useCreateAttendanceApprovalRequest,
  useCreateAttendanceCorrection,
  useEligibleLocations,
  useManualAttendanceSuggestions,
  useManualAttendanceWorkSchedules,
} from './api';

const REVIEW_REASON_OPTIONS: Array<{
  value: NonNullable<AttendanceCheckResult['exceptionType']>;
  label: string;
}> = [
  { value: 'WRONG_SCHEDULE', label: 'Đổi ca / sai ca' },
  { value: 'GPS_UNAVAILABLE', label: 'Lỗi GPS hoặc vị trí' },
  { value: 'FACE_UNRECOGNIZED', label: 'Lỗi nhận diện khuôn mặt' },
  { value: 'MISSED_PUNCH', label: 'Quên chấm công' },
  { value: 'LATE_ARRIVAL', label: 'Xin đi muộn (miễn phạt)' },
];

interface AttendanceReviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: AttendanceCheckResult;
  employeeId?: string;
  kind: 'check-in' | 'check-out';
  coords: { lat: number; lng: number; accuracyMeters: number } | null;
  photo?: string;
  onSubmitted: () => void;
}

function inputTimeOf(value?: string | null) {
  return value
    ? new Date(value).toLocaleTimeString('en-GB', {
        timeZone: 'Asia/Ho_Chi_Minh',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '';
}

function isCompleteTime(value: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

function timeToMinutes(value: string) {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

export function AttendanceReviewDialog({
  open,
  onOpenChange,
  record,
  employeeId,
  kind,
  coords,
  photo,
  onSubmitted,
}: AttendanceReviewDialogProps) {
  const today = vnTodayIso();
  const initialWorkDate = record.workDate.slice(0, 10);
  const [reviewReason, setReviewReason] = useState<
    NonNullable<AttendanceCheckResult['exceptionType']> | ''
  >('');
  const [reviewWorkDate, setReviewWorkDate] = useState(initialWorkDate);
  const [reviewNote, setReviewNote] = useState('');
  const [reviewTargetEmployeeId, setReviewTargetEmployeeId] = useState('');
  const [reviewBranchLocationId, setReviewBranchLocationId] = useState('');
  const [reviewWorkScheduleId, setReviewWorkScheduleId] = useState('');
  const [reviewWorkScheduleBranchIds, setReviewWorkScheduleBranchIds] = useState<string[]>([]);
  const [reviewCheckInTime, setReviewCheckInTime] = useState('');
  const [reviewCheckOutTime, setReviewCheckOutTime] = useState('');
  const [reviewLateArrivalTime, setReviewLateArrivalTime] = useState('');
  const [manualShowShift2, setManualShowShift2] = useState(false);
  const [manualStart1, setManualStart1] = useState('');
  const [manualEnd1, setManualEnd1] = useState('');
  const [manualStart2, setManualStart2] = useState('');
  const [manualEnd2, setManualEnd2] = useState('');
  const [reviewEvidencePhotos, setReviewEvidencePhotos] = useState<string[]>([]);
  const [compressingPhotos, setCompressingPhotos] = useState(false);

  const manualScheduleRef = useRef(false);
  const manualBranchRef = useRef(false);
  const manualLocationRef = useRef(false);
  const manualCheckInRef = useRef(false);
  const manualCheckOutRef = useRef(false);
  const manualLateTimeRef = useRef(false);

  const requestApproval = useCreateAttendanceApprovalRequest();
  const createCorrection = useCreateAttendanceCorrection();
  const submittingRef = useRef(false);

  const actualPunches = useMemo(() => extractActualPunchTimes(record), [record]);

  useEffect(() => {
    if (!open) {
      submittingRef.current = false;
      setCompressingPhotos(false);
      return;
    }
    submittingRef.current = false;
    manualScheduleRef.current = false;
    manualBranchRef.current = false;
    manualLocationRef.current = false;
    manualCheckInRef.current = false;
    manualCheckOutRef.current = false;
    manualLateTimeRef.current = false;
    setReviewWorkDate(record.workDate.slice(0, 10));
    setReviewCheckInTime(actualPunches.in1);
    setReviewCheckOutTime(actualPunches.out1);
    setReviewLateArrivalTime(actualPunches.in1 || inputTimeOf(record.checkInAt));
    setManualStart1(actualPunches.in1);
    setManualEnd1(actualPunches.out1);
    setManualStart2(actualPunches.in2);
    setManualEnd2(actualPunches.out2);
    setManualShowShift2(actualPunches.hasShift2);
  }, [
    actualPunches.hasShift2,
    actualPunches.in1,
    actualPunches.in2,
    actualPunches.out1,
    actualPunches.out2,
    open,
    record.checkInAt,
    record.workDate,
  ]);

  const { data: employees } = useEmployees(
    { pageSize: 100, sortBy: 'fullName', sortOrder: 'asc' },
    open && reviewReason === 'FACE_UNRECOGNIZED',
  );
  const selectedEmployeeId = employeeId || record.employee.id;
  const ownEmployeeId = useAuthStore((state) => state.user?.employeeId ?? '');
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const isManagerOnBehalf = Boolean(
    selectedEmployeeId &&
      selectedEmployeeId !== ownEmployeeId &&
      (hasPermission('attendance:update') || hasPermission('attendance:review')),
  );
  const requiresEvidence = !isManagerOnBehalf;
  const { data: eligibleLocations } = useEligibleLocations(open ? selectedEmployeeId : '');
  const { data: workSchedules } = useManualAttendanceWorkSchedules(
    open && Boolean(selectedEmployeeId),
  );
  const { data: branches } = useAttendanceBranchOptions(open);
  const { data: suggestions } = useManualAttendanceSuggestions(
    selectedEmployeeId,
    open && Boolean(selectedEmployeeId) && Boolean(reviewWorkDate),
    reviewWorkDate,
  );

  const isManualWrongSchedule =
    reviewReason === 'WRONG_SCHEDULE' && reviewWorkScheduleId === MANUAL_SCHEDULE_OPTION_VALUE;
  const selectedSchedule = workSchedules?.find((schedule) => schedule.id === reviewWorkScheduleId);
  const scheduleSegmentCount = isManualWrongSchedule
    ? manualShowShift2
      ? 2
      : 1
    : selectedSchedule?.secondStartTime && selectedSchedule?.secondEndTime
      ? 2
      : 1;

  const manualTimesError = useMemo(() => {
    if (!isManualWrongSchedule) return '';
    const reqFields = manualShowShift2
      ? [manualStart1, manualEnd1, manualStart2, manualEnd2]
      : [manualStart1, manualEnd1];
    if (reqFields.some((v) => !isCompleteTime(v))) {
      return manualShowShift2
        ? 'Vui lòng điền đủ giờ bắt đầu và kết thúc cho Ca 1 và Ca 2.'
        : 'Vui lòng điền đủ giờ bắt đầu và kết thúc ca (HH:mm).';
    }
    if (timeToMinutes(manualEnd1) <= timeToMinutes(manualStart1)) {
      return manualShowShift2
        ? 'Giờ kết thúc Ca 1 phải sau giờ bắt đầu Ca 1.'
        : 'Giờ kết thúc ca phải sau giờ bắt đầu ca.';
    }
    if (manualShowShift2) {
      if (timeToMinutes(manualEnd2) <= timeToMinutes(manualStart2)) {
        return 'Giờ kết thúc Ca 2 phải sau giờ bắt đầu Ca 2.';
      }
      if (timeToMinutes(manualStart2) < timeToMinutes(manualEnd1)) {
        return 'Giờ bắt đầu Ca 2 không được trước giờ kết thúc Ca 1.';
      }
    }
    return '';
  }, [isManualWrongSchedule, manualEnd1, manualEnd2, manualShowShift2, manualStart1, manualStart2]);

  useEffect(() => {
    if (
      reviewReason !== 'WRONG_SCHEDULE' &&
      reviewWorkScheduleId === MANUAL_SCHEDULE_OPTION_VALUE
    ) {
      manualScheduleRef.current = false;
      setReviewWorkScheduleId('');
    }
  }, [reviewReason, reviewWorkScheduleId]);

  // Auto-prefill schedule, branch, and location from actual attendance record + suggestions
  useEffect(() => {
    if (!open) return;

    if (!manualScheduleRef.current && workSchedules?.length) {
      const actualScheduleName = record.manualWorkScheduleName ?? record.workScheduleName ?? '';
      const matchedScheduleId = actualScheduleName
        ? (workSchedules.find((s) => s.name === actualScheduleName)?.id ?? '')
        : '';
      const nextScheduleId =
        matchedScheduleId || suggestions?.workScheduleId || workSchedules[0]?.id || '';
      if (nextScheduleId) setReviewWorkScheduleId(nextScheduleId);
    }

    if (!manualBranchRef.current && branches?.length) {
      const actualBranchName = record.attendanceBranchName ?? '';
      const matchedBranchId = actualBranchName
        ? (branches.find((b) => b.name === actualBranchName)?.id ?? '')
        : '';
      const primaryBranchId = matchedBranchId || suggestions?.branchId || branches[0]?.id || '';
      const secondBranchId = suggestions?.secondBranchId || primaryBranchId;
      if (primaryBranchId) {
        setReviewWorkScheduleBranchIds([primaryBranchId, secondBranchId]);
      }
    }

    if (!manualLocationRef.current && eligibleLocations?.length) {
      const actualBranchName = record.attendanceBranchName ?? '';
      const matchedLocId = actualBranchName
        ? (eligibleLocations.find((loc) => loc.branchName === actualBranchName)?.id ?? '')
        : '';
      const nextLocId =
        matchedLocId || suggestions?.branchLocationId || eligibleLocations[0]?.id || '';
      if (nextLocId) setReviewBranchLocationId(nextLocId);
    }
  }, [
    branches,
    eligibleLocations,
    open,
    record.attendanceBranchName,
    record.manualWorkScheduleName,
    record.workScheduleName,
    suggestions?.branchId,
    suggestions?.branchLocationId,
    suggestions?.secondBranchId,
    suggestions?.workScheduleId,
    workSchedules,
  ]);

  useEffect(() => {
    if ((!selectedSchedule && !isManualWrongSchedule) || !branches?.length) return;
    setReviewWorkScheduleBranchIds((current) =>
      Array.from(
        { length: scheduleSegmentCount },
        (_, index) => current[index] || branches[0]?.id || '',
      ),
    );
  }, [branches, isManualWrongSchedule, scheduleSegmentCount, selectedSchedule]);

  useEffect(() => {
    if (reviewReason !== 'LATE_ARRIVAL' || manualLateTimeRef.current) return;
    setReviewLateArrivalTime(actualPunches.in1 || inputTimeOf(record.checkInAt) || '');
  }, [actualPunches.in1, record.checkInAt, reviewReason]);

  useEffect(() => {
    if (reviewReason !== 'MISSED_PUNCH') return;
    if (!manualCheckInRef.current) setReviewCheckInTime(actualPunches.in1);
    if (!manualCheckOutRef.current) setReviewCheckOutTime(actualPunches.out1);
  }, [actualPunches.in1, actualPunches.out1, reviewReason]);

  const hasAnyEvidence = reviewEvidencePhotos.length > 0 || Boolean(photo);

  const submitReviewRequest = () => {
    if (
      submittingRef.current ||
      requestApproval.isPending ||
      createCorrection.isPending ||
      !reviewReason ||
      reviewNote.trim().length < 5
    )
      return;
    if (requiresEvidence && !hasAnyEvidence) {
      toast.error('Bắt buộc đính kèm ít nhất 1 ảnh minh chứng.');
      return;
    }
    const workDate = reviewWorkDate || record.workDate.slice(0, 10);
    const toIso = (time: string) => vnIsoFromWorkDateAndTime(workDate, time);
    submittingRef.current = true;
    if (reviewReason === 'MISSED_PUNCH') {
      const mergedPhotos = reviewEvidencePhotos.length
        ? reviewEvidencePhotos
        : photo
          ? [photo]
          : [];
      createCorrection.mutate(
        {
          attendanceId: record.id,
          workDate,
          workScheduleId: reviewWorkScheduleId,
          branchId: reviewWorkScheduleBranchIds[0],
          proposedCheckIn: toIso(reviewCheckInTime),
          proposedCheckOut: toIso(reviewCheckOutTime),
          reason: reviewNote.trim(),
          ...(mergedPhotos[0]
            ? { evidencePhoto: mergedPhotos[0], evidencePhotos: mergedPhotos }
            : {}),
        },
        {
          onSuccess: () => {
            onOpenChange(false);
            onSubmitted();
          },
          onError: () => {
            submittingRef.current = false;
          },
        },
      );
      return;
    }
    requestApproval.mutate(
      {
        employeeId: record.employee.id,
        attendanceId: record.id,
        workDate,
        action: 'REVIEW',
        exceptionType: reviewReason,
        note: reviewNote.trim(),
        lat: coords?.lat,
        lng: coords?.lng,
        accuracyMeters: coords?.accuracyMeters,
        photo,
        ...(reviewEvidencePhotos.length ? { evidencePhotos: reviewEvidencePhotos } : {}),
        ...(reviewReason === 'FACE_UNRECOGNIZED' && reviewTargetEmployeeId
          ? { targetEmployeeId: reviewTargetEmployeeId }
          : {}),
        ...(reviewReason === 'GPS_UNAVAILABLE' && reviewBranchLocationId
          ? {
              branchLocationId: reviewBranchLocationId,
              ...(reviewWorkScheduleId ? { workScheduleId: reviewWorkScheduleId } : {}),
              appliesTo: kind === 'check-in' ? ('CHECK_IN' as const) : ('CHECK_OUT' as const),
            }
          : {}),
        ...((reviewReason === 'WRONG_SCHEDULE' || reviewReason === 'LATE_ARRIVAL') &&
        reviewWorkScheduleId
          ? {
              ...(isManualWrongSchedule
                ? {
                    manualScheduleTimes: {
                      startTime: manualStart1.trim(),
                      endTime: manualEnd1.trim(),
                      ...(manualShowShift2
                        ? {
                            secondStartTime: manualStart2.trim(),
                            secondEndTime: manualEnd2.trim(),
                          }
                        : {}),
                    },
                  }
                : { workScheduleId: reviewWorkScheduleId }),
              workScheduleBranchIds: reviewWorkScheduleBranchIds.slice(0, scheduleSegmentCount),
            }
          : {}),
        ...(reviewReason === 'LATE_ARRIVAL' && isCompleteTime(reviewLateArrivalTime)
          ? {
              proposedCheckIn: toIso(reviewLateArrivalTime),
            }
          : {}),
        deviceInfo: { userAgent: navigator.userAgent, attendanceId: record.id },
      },
      {
        onSuccess: () => {
          onOpenChange(false);
          onSubmitted();
        },
        onError: () => {
          submittingRef.current = false;
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto p-6 text-left">
        <DialogTitle>Xin duyệt chấm công</DialogTitle>
        <DialogDescription className="sr-only">
          Chọn lý do và nhập giải trình để gửi yêu cầu duyệt cho lượt chấm công này.
        </DialogDescription>
        <div className="mt-5 space-y-4">
          <fieldset>
            <legend className="text-sm font-medium">Lý do</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {REVIEW_REASON_OPTIONS.map((option) => (
                <label
                  key={option.value}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm"
                >
                  <input
                    type="radio"
                    name="attendance-review-reason"
                    checked={reviewReason === option.value}
                    onChange={() => setReviewReason(option.value)}
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
          {reviewReason === 'FACE_UNRECOGNIZED' ? (
            <div>
              <Label>Tài khoản cần ghi nhận lượt chấm</Label>
              <Select
                value={reviewTargetEmployeeId}
                onChange={(event) => setReviewTargetEmployeeId(event.target.value)}
              >
                <option value="">Chọn nhân viên</option>
                {employees?.items.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.fullName} · {employee.employeeNo}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
          {reviewReason === 'GPS_UNAVAILABLE' ? (
            <div>
              <Label>Chi nhánh *</Label>
              <Select
                value={reviewBranchLocationId}
                onChange={(event) => {
                  manualLocationRef.current = true;
                  setReviewBranchLocationId(event.target.value);
                }}
              >
                <option value="">Chọn điểm chấm công</option>
                {eligibleLocations?.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.branchName}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
          {reviewReason === 'WRONG_SCHEDULE' ? (
            <div className="space-y-3">
              <div>
                <Label htmlFor="review-work-schedule">Ca làm thay thế *</Label>
                <Select
                  id="review-work-schedule"
                  className="mt-1"
                  value={reviewWorkScheduleId}
                  onChange={(event) => {
                    manualScheduleRef.current = true;
                    setReviewWorkScheduleId(event.target.value);
                  }}
                >
                  <option value="">Chọn ca cần đổi sang</option>
                  <option value={MANUAL_SCHEDULE_OPTION_VALUE}>Ca thủ công (ca đặc biệt)</option>
                  {workSchedules?.map((schedule) => (
                    <option key={schedule.id} value={schedule.id}>
                      {schedule.name} · {schedule.startTime}–{schedule.endTime}
                      {schedule.secondStartTime && schedule.secondEndTime
                        ? ` · ${schedule.secondStartTime}–${schedule.secondEndTime}`
                        : ''}
                    </option>
                  ))}
                </Select>
              </div>
              {isManualWrongSchedule ? (
                <div className="space-y-2.5 rounded-xl border border-border bg-canvas/50 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-ink-muted">
                      Khung giờ ca thủ công
                    </span>
                    {!manualShowShift2 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="h-7 text-xs"
                        onClick={() => setManualShowShift2(true)}
                      >
                        <Plus className="size-3.5" /> Thêm ca 2
                      </Button>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="review-manual-s1-in">
                        {manualShowShift2 ? 'Bắt đầu ca 1 *' : 'Bắt đầu ca *'}
                      </Label>
                      <TimeInput
                        id="review-manual-s1-in"
                        showSeconds={false}
                        className="mt-1 h-10"
                        value={manualStart1}
                        onChange={setManualStart1}
                      />
                    </div>
                    <div>
                      <Label htmlFor="review-manual-s1-out">
                        {manualShowShift2 ? 'Kết thúc ca 1 *' : 'Kết thúc ca *'}
                      </Label>
                      <TimeInput
                        id="review-manual-s1-out"
                        showSeconds={false}
                        className="mt-1 h-10"
                        value={manualEnd1}
                        onChange={setManualEnd1}
                      />
                    </div>
                  </div>
                  {manualShowShift2 ? (
                    <div className="space-y-2 rounded-lg border border-dashed border-border bg-card p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-ink-muted">Ca 2</span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 text-xs text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                          onClick={() => {
                            setManualShowShift2(false);
                            setManualStart2('');
                            setManualEnd2('');
                          }}
                        >
                          <Trash2 className="size-3.5" /> Xóa ca 2
                        </Button>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <Label htmlFor="review-manual-s2-in">Bắt đầu ca 2 *</Label>
                          <TimeInput
                            id="review-manual-s2-in"
                            showSeconds={false}
                            className="mt-1 h-10"
                            value={manualStart2}
                            onChange={setManualStart2}
                          />
                        </div>
                        <div>
                          <Label htmlFor="review-manual-s2-out">Kết thúc ca 2 *</Label>
                          <TimeInput
                            id="review-manual-s2-out"
                            showSeconds={false}
                            className="mt-1 h-10"
                            value={manualEnd2}
                            onChange={setManualEnd2}
                          />
                        </div>
                      </div>
                    </div>
                  ) : null}
                  {manualTimesError ? (
                    <p className="text-xs text-rose-600">{manualTimesError}</p>
                  ) : null}
                </div>
              ) : null}
              {reviewWorkScheduleId ? (
                <div
                  className={scheduleSegmentCount === 2 ? 'grid gap-3 sm:grid-cols-2' : 'space-y-3'}
                >
                  {Array.from({ length: scheduleSegmentCount }, (_, index) => (
                    <div key={index}>
                      <Label htmlFor={`review-schedule-branch-${index}`}>
                        {scheduleSegmentCount === 2
                          ? `Chi nhánh ca ${index + 1} *`
                          : 'Chi nhánh làm việc *'}
                      </Label>
                      <Select
                        id={`review-schedule-branch-${index}`}
                        className="mt-1"
                        value={reviewWorkScheduleBranchIds[index] ?? branches?.[0]?.id ?? ''}
                        onChange={(event) => {
                          manualBranchRef.current = true;
                          setReviewWorkScheduleBranchIds((current) => {
                            const next = Array.from(
                              { length: scheduleSegmentCount },
                              (_, i) => current[i] ?? branches?.[0]?.id ?? '',
                            );
                            next[index] = event.target.value;
                            return next;
                          });
                        }}
                      >
                        <option value="">Chọn chi nhánh</option>
                        {branches?.map((branch) => (
                          <option key={branch.id} value={branch.id}>
                            {branch.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {reviewReason === 'LATE_ARRIVAL' ? (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="review-late-schedule">Ca làm *</Label>
                  <Select
                    id="review-late-schedule"
                    className="mt-1"
                    value={reviewWorkScheduleId}
                    onChange={(event) => {
                      manualScheduleRef.current = true;
                      setReviewWorkScheduleId(event.target.value);
                    }}
                  >
                    <option value="">Chọn ca làm</option>
                    {workSchedules?.map((schedule) => (
                      <option key={schedule.id} value={schedule.id}>
                        {schedule.name} · {schedule.startTime}–{schedule.endTime}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="review-late-branch">Chi nhánh *</Label>
                  <Select
                    id="review-late-branch"
                    className="mt-1"
                    value={reviewWorkScheduleBranchIds[0] ?? ''}
                    onChange={(event) => {
                      manualBranchRef.current = true;
                      setReviewWorkScheduleBranchIds((current) => [
                        event.target.value,
                        current[1] ?? event.target.value,
                      ]);
                    }}
                  >
                    <option value="">Chọn chi nhánh</option>
                    {branches?.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div>
                <Label htmlFor="review-late-time">Giờ dự kiến đến *</Label>
                <TimeInput
                  id="review-late-time"
                  aria-label="Giờ dự kiến đến"
                  showSeconds={false}
                  required
                  className="mt-1 h-10"
                  value={reviewLateArrivalTime}
                  onChange={(val) => {
                    manualLateTimeRef.current = true;
                    setReviewLateArrivalTime(val);
                  }}
                />
              </div>
            </div>
          ) : null}
          {reviewReason === 'MISSED_PUNCH' ? (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="review-missed-date">Ngày làm *</Label>
                  <Input
                    id="review-missed-date"
                    type="date"
                    max={today}
                    className="mt-1"
                    value={reviewWorkDate}
                    onChange={(event) => setReviewWorkDate(event.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="review-missed-schedule">Ca làm *</Label>
                  <Select
                    id="review-missed-schedule"
                    className="mt-1"
                    value={reviewWorkScheduleId}
                    onChange={(event) => {
                      manualScheduleRef.current = true;
                      setReviewWorkScheduleId(event.target.value);
                    }}
                  >
                    <option value="">Chọn ca làm</option>
                    {workSchedules?.map((schedule) => (
                      <option key={schedule.id} value={schedule.id}>
                        {schedule.name} · {schedule.startTime}–{schedule.endTime}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div>
                <Label htmlFor="review-missed-branch">Chi nhánh *</Label>
                <Select
                  id="review-missed-branch"
                  className="mt-1"
                  value={reviewWorkScheduleBranchIds[0] ?? ''}
                  onChange={(event) => {
                    manualBranchRef.current = true;
                    setReviewWorkScheduleBranchIds((current) => [
                      event.target.value,
                      current[1] ?? event.target.value,
                    ]);
                  }}
                >
                  <option value="">Chọn chi nhánh</option>
                  {branches?.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </Select>
              </div>
              {actualPunches.hasAny ? (
                <p className="rounded-xl border border-border bg-canvas/70 px-3 py-2 text-xs text-ink-muted">
                  Đã chấm: In {actualPunches.in1 || '--:--'} · Out {actualPunches.out1 || '--:--'}
                </p>
              ) : null}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="review-check-in">In *</Label>
                  <TimeInput
                    id="review-check-in"
                    aria-label="In"
                    showSeconds={false}
                    className="mt-1 h-10"
                    value={reviewCheckInTime}
                    onChange={(val) => {
                      manualCheckInRef.current = true;
                      setReviewCheckInTime(val);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="review-check-out">Out *</Label>
                  <TimeInput
                    id="review-check-out"
                    aria-label="Out"
                    showSeconds={false}
                    className="mt-1 h-10"
                    value={reviewCheckOutTime}
                    onChange={(val) => {
                      manualCheckOutRef.current = true;
                      setReviewCheckOutTime(val);
                    }}
                  />
                </div>
              </div>
              {isCompleteTime(reviewCheckInTime) &&
              isCompleteTime(reviewCheckOutTime) &&
              timeToMinutes(reviewCheckOutTime) <= timeToMinutes(reviewCheckInTime) ? (
                <p className="text-xs text-rose-600">Giờ Out phải sau giờ In.</p>
              ) : null}
            </div>
          ) : null}
          <div>
            <Label>Nội dung giải trình *</Label>
            <textarea
              value={reviewNote}
              onChange={(event) => setReviewNote(event.target.value)}
              minLength={5}
              maxLength={1000}
              placeholder="Nhập nội dung giải trình"
              className="min-h-24 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm"
            />
          </div>
          <div className="space-y-2">
            <Label>
              {isManagerOnBehalf
                ? `Ảnh minh chứng (Tùy chọn) · ${reviewEvidencePhotos.length}/5`
                : !photo
                  ? `Ảnh minh chứng * (${reviewEvidencePhotos.length}/5)`
                  : `Ảnh minh chứng (${reviewEvidencePhotos.length}/5)`}
            </Label>
            <EvidencePhotoAddButton
              remainingSlots={Math.max(0, 5 - reviewEvidencePhotos.length)}
              onAddPhotos={(photos) =>
                setReviewEvidencePhotos((current) => [...current, ...photos].slice(0, 5))
              }
              onProcessingChange={setCompressingPhotos}
            />
            {requiresEvidence && !hasAnyEvidence ? (
              <p role="alert" className="text-xs text-rose-600">
                Bắt buộc đính kèm ít nhất 1 ảnh minh chứng.
              </p>
            ) : null}
            <EvidencePhotoGrid
              photos={reviewEvidencePhotos}
              altPrefix="Ảnh chứng minh"
              columnsClassName="grid-cols-3 gap-2"
              onRemove={(index) =>
                setReviewEvidencePhotos((photos) =>
                  photos.filter((_, itemIndex) => itemIndex !== index),
                )
              }
            />
          </div>
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" variant="secondary">
                Hủy
              </Button>
            </DialogClose>
            <Button
              type="button"
              disabled={
                compressingPhotos ||
                requestApproval.isPending ||
                createCorrection.isPending ||
                !reviewReason ||
                reviewNote.trim().length < 5 ||
                (requiresEvidence && !hasAnyEvidence) ||
                (reviewReason === 'FACE_UNRECOGNIZED' && !reviewTargetEmployeeId) ||
                (reviewReason === 'GPS_UNAVAILABLE' && !reviewBranchLocationId) ||
                (reviewReason === 'WRONG_SCHEDULE' &&
                  (!reviewWorkScheduleId ||
                    Boolean(manualTimesError) ||
                    reviewWorkScheduleBranchIds
                      .slice(0, scheduleSegmentCount)
                      .some((id) => !id))) ||
                (reviewReason === 'LATE_ARRIVAL' &&
                  (!reviewWorkScheduleId ||
                    !reviewWorkScheduleBranchIds[0] ||
                    !isCompleteTime(reviewLateArrivalTime))) ||
                (reviewReason === 'MISSED_PUNCH' &&
                  (!reviewWorkDate ||
                    reviewWorkDate > today ||
                    !reviewWorkScheduleId ||
                    !reviewWorkScheduleBranchIds[0] ||
                    !isCompleteTime(reviewCheckInTime) ||
                    !isCompleteTime(reviewCheckOutTime) ||
                    timeToMinutes(reviewCheckOutTime) <= timeToMinutes(reviewCheckInTime)))
              }
              onClick={submitReviewRequest}
            >
              {requestApproval.isPending || createCorrection.isPending ? 'Đang gửi…' : 'Gửi phiếu'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
