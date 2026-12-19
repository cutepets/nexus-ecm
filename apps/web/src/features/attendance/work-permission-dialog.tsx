'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { EvidencePhotoAddButton, EvidencePhotoGrid } from '@/components/shared/evidence-photo-grid';
import { useAuthStore } from '@/stores/auth-store';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TimeInput } from '@/components/ui/time-input';
import { MANUAL_SCHEDULE_OPTION_VALUE } from '@/features/approvals/correction-request-display';
import { extractActualPunchTimes } from '@/features/approvals/work-approval-edit-api';
import { useCreateLeave, useLeaveTypes } from '@/features/leave/api';
import {
  useAttendanceList,
  useAttendanceBranchOptions,
  useCreateAttendanceApprovalRequest,
  useCreateAttendanceCorrection,
  useManualAttendanceSuggestions,
  useManualAttendanceWorkSchedules,
} from '@/features/attendance/api';
import type { RosterEntry } from '@/features/attendance/work-roster-api';

type RequestKind =
  | 'MISSED_PUNCH'
  | 'WRONG_SCHEDULE'
  | 'OVERTIME'
  | 'LEAVE'
  | 'LATE_ARRIVAL'
  | 'EARLY_LEAVE';

function todayInVietnam() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

function isComplete24hTime(value: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

function timeToMinutes(value: string) {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function isoTime(date: string, time: string) {
  return isComplete24hTime(time)
    ? new Date(`${date}T${time.trim()}:00+07:00`).toISOString()
    : undefined;
}

function dateRange(from: string, to: string, maxDays: number) {
  if (!from || !to || from > to) return [];
  const dates: string[] = [];
  const cursor = new Date(`${from}T12:00:00+07:00`);
  const last = new Date(`${to}T12:00:00+07:00`);
  while (cursor <= last) {
    dates.push(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(cursor));
    if (dates.length > maxDays) return [];
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

export function WorkPermissionDialog({
  open,
  onOpenChange,
  employeeId,
  employeeName,
  workDate,
  entry,
  canRequestAttendance,
  canRequestLeave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employeeId: string;
  employeeName: string;
  workDate: string;
  entry: RosterEntry | null;
  canRequestAttendance: boolean;
  canRequestLeave: boolean;
}) {
  const [kind, setKind] = useState<RequestKind>('MISSED_PUNCH');
  const [targetWorkDate, setTargetWorkDate] = useState(workDate);
  const [fromDate, setFromDate] = useState(workDate);
  const [toDate, setToDate] = useState(workDate);
  const [note, setNote] = useState('');
  const [evidencePhotos, setEvidencePhotos] = useState<string[]>([]);
  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [lateArrivalTime, setLateArrivalTime] = useState('');
  const [earlyLeaveTime, setEarlyLeaveTime] = useState('');
  const [manualShowShift2, setManualShowShift2] = useState(false);
  const [manualStart1, setManualStart1] = useState('');
  const [manualEnd1, setManualEnd1] = useState('');
  const [manualStart2, setManualStart2] = useState('');
  const [manualEnd2, setManualEnd2] = useState('');
  const [workScheduleId, setWorkScheduleId] = useState('');
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [leaveTypeId, setLeaveTypeId] = useState('');

  const manualScheduleRef = useRef(false);
  const manualBranchRef = useRef(false);
  const manualPunchesRef = useRef({ in1: false, out1: false, late: false, early: false });
  const punchSyncKeyRef = useRef('');

  const ownEmployeeId = useAuthStore((state) => state.user?.employeeId ?? '');
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const isManagerOnBehalf = Boolean(
    employeeId &&
      employeeId !== ownEmployeeId &&
      (kind === 'LEAVE'
        ? hasPermission('leave:approve')
        : hasPermission('attendance:update') || hasPermission('attendance:review')),
  );
  const requiresEvidence = !isManagerOnBehalf;

  const today = todayInVietnam();
  const isHistorical = workDate <= today;
  const canRequestLateArrival = workDate >= today;
  const effectiveAttendanceDate = targetWorkDate || workDate;
  const attendance = useAttendanceList(effectiveAttendanceDate, open);
  const record = attendance.data?.find(
    (item) =>
      item.employee.id === employeeId &&
      !item.isScheduledPlaceholder &&
      !item.id.startsWith('scheduled:'),
  );
  const scheduledRow = attendance.data?.find((item) => item.employee.id === employeeId);
  const actualPunches = useMemo(() => extractActualPunchTimes(record), [record]);
  const schedules = useManualAttendanceWorkSchedules(open);
  const branches = useAttendanceBranchOptions(open);
  const suggestions = useManualAttendanceSuggestions(
    employeeId,
    open && Boolean(employeeId) && Boolean(effectiveAttendanceDate),
    effectiveAttendanceDate,
  );
  const leaveTypes = useLeaveTypes();
  const createApproval = useCreateAttendanceApprovalRequest();
  const createCorrection = useCreateAttendanceCorrection();
  const createLeave = useCreateLeave();
  const submittingRef = useRef(false);
  const isManualWrongSchedule =
    kind === 'WRONG_SCHEDULE' && workScheduleId === MANUAL_SCHEDULE_OPTION_VALUE;
  const usesManualTimes = kind === 'OVERTIME' || isManualWrongSchedule;
  const selectedSchedule = schedules.data?.find((item) => item.id === workScheduleId);
  const segmentCount = usesManualTimes
    ? manualShowShift2
      ? 2
      : 1
    : selectedSchedule?.secondStartTime && selectedSchedule.secondEndTime
      ? 2
      : 1;
  const manualTimesError = useMemo(() => {
    if (!usesManualTimes) return '';
    const reqFields = manualShowShift2
      ? [manualStart1, manualEnd1, manualStart2, manualEnd2]
      : [manualStart1, manualEnd1];
    if (reqFields.some((v) => !isComplete24hTime(v))) {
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
  }, [manualEnd1, manualEnd2, manualShowShift2, manualStart1, manualStart2, usesManualTimes]);
  const dates = useMemo(
    () => dateRange(fromDate, toDate, kind === 'LATE_ARRIVAL' ? 10 : 31),
    [fromDate, kind, toDate],
  );
  const isRangeKind = kind === 'LEAVE' || kind === 'LATE_ARRIVAL';
  const noteValid = note.trim().length >= 5;

  useEffect(() => {
    if (!open) {
      submittingRef.current = false;
      return;
    }
    submittingRef.current = false;
    manualScheduleRef.current = false;
    manualBranchRef.current = false;
    manualPunchesRef.current = { in1: false, out1: false, late: false, early: false };
    punchSyncKeyRef.current = '';
    setKind(isHistorical ? 'MISSED_PUNCH' : canRequestLeave ? 'LEAVE' : 'WRONG_SCHEDULE');
    setTargetWorkDate(workDate);
    setFromDate(workDate);
    setToDate(workDate);
    setNote('');
    setEvidencePhotos([]);
    setCheckIn('');
    setCheckOut('');
    setLateArrivalTime('');
    setEarlyLeaveTime('');
    setManualStart1(entry?.segments[0]?.startTime ?? '');
    setManualEnd1(entry?.segments[0]?.endTime ?? '');
    setManualStart2(entry?.segments[1]?.startTime ?? '');
    setManualEnd2(entry?.segments[1]?.endTime ?? '');
    setManualShowShift2((entry?.segments.length ?? 0) >= 2);
    setWorkScheduleId('');
    setBranchIds(entry?.segments.map((segment) => segment.branch.id) ?? []);
    setLeaveTypeId('');
  }, [canRequestLeave, entry, isHistorical, open, workDate]);

  // Prefill In/Out strictly from actual recorded punches so missing punches stay blank and mandatory
  useEffect(() => {
    if (!open) return;
    const syncKey = `${employeeId}:${effectiveAttendanceDate}:${record?.id ?? 'none'}:${actualPunches.in1}:${actualPunches.out1}`;
    if (punchSyncKeyRef.current === syncKey) return;
    const prevPrefix = `${employeeId}:${effectiveAttendanceDate}:`;
    if (!punchSyncKeyRef.current.startsWith(prevPrefix)) {
      manualPunchesRef.current = { in1: false, out1: false, late: false, early: false };
    }
    punchSyncKeyRef.current = syncKey;
    if (!manualPunchesRef.current.in1) setCheckIn(actualPunches.in1);
    if (!manualPunchesRef.current.out1) setCheckOut(actualPunches.out1);
    if (!manualPunchesRef.current.late) setLateArrivalTime(actualPunches.in1);
    if (!manualPunchesRef.current.early) setEarlyLeaveTime(actualPunches.out1);
    if (actualPunches.in1) setManualStart1(actualPunches.in1);
    if (actualPunches.out1) setManualEnd1(actualPunches.out1);
    if (actualPunches.hasShift2) {
      setManualShowShift2(true);
      if (actualPunches.in2) setManualStart2(actualPunches.in2);
      if (actualPunches.out2) setManualEnd2(actualPunches.out2);
    }
  }, [
    actualPunches.hasShift2,
    actualPunches.in1,
    actualPunches.in2,
    actualPunches.out1,
    actualPunches.out2,
    effectiveAttendanceDate,
    employeeId,
    open,
    record?.id,
  ]);

  // Prefill workScheduleId and branchIds from actual attendance record + roster entry + suggestions
  useEffect(() => {
    if (!open) return;

    if (!manualScheduleRef.current && schedules.data?.length) {
      const actualScheduleName =
        record?.manualWorkScheduleName ??
        record?.workScheduleName ??
        scheduledRow?.manualWorkScheduleName ??
        scheduledRow?.workScheduleName ??
        entry?.scheduleName ??
        '';
      const byNameId = actualScheduleName
        ? (schedules.data.find((s) => s.name === actualScheduleName)?.id ?? '')
        : '';
      const nextScheduleId =
        byNameId || suggestions.data?.workScheduleId || schedules.data[0]?.id || '';
      if (nextScheduleId) setWorkScheduleId(nextScheduleId);
    }

    if (!manualBranchRef.current && branches.data?.length) {
      const actualBranchName =
        record?.attendanceBranchName ?? scheduledRow?.attendanceBranchName ?? '';
      const byNameBranchId = actualBranchName
        ? (branches.data.find((b) => b.name === actualBranchName)?.id ?? '')
        : '';
      const rosterBranchIds =
        entry?.segments.map((segment) => segment.branch.id).filter(Boolean) ?? [];
      const primaryId =
        byNameBranchId ||
        rosterBranchIds[0] ||
        suggestions.data?.branchId ||
        branches.data[0]?.id ||
        '';
      const secondId = rosterBranchIds[1] || suggestions.data?.secondBranchId || primaryId;
      if (primaryId) {
        setBranchIds([primaryId, secondId]);
      }
    }
  }, [
    branches.data,
    entry?.scheduleName,
    entry?.segments,
    open,
    record?.attendanceBranchName,
    record?.manualWorkScheduleName,
    record?.workScheduleName,
    scheduledRow?.attendanceBranchName,
    scheduledRow?.manualWorkScheduleName,
    scheduledRow?.workScheduleName,
    schedules.data,
    suggestions.data?.branchId,
    suggestions.data?.secondBranchId,
    suggestions.data?.workScheduleId,
  ]);

  useEffect(() => {
    if (leaveTypeId || !leaveTypes.data?.length) return;
    setLeaveTypeId(leaveTypes.data[0].id);
  }, [leaveTypeId, leaveTypes.data]);

  useEffect(() => {
    if (kind !== 'WRONG_SCHEDULE' && workScheduleId === MANUAL_SCHEDULE_OPTION_VALUE) {
      manualScheduleRef.current = false;
      setWorkScheduleId('');
    }
  }, [kind, workScheduleId]);

  useEffect(() => {
    if (!selectedSchedule && !usesManualTimes) return;
    setBranchIds((current) =>
      Array.from(
        { length: segmentCount },
        (_, index) =>
          current[index] || entry?.segments[0]?.branch.id || branches.data?.[0]?.id || '',
      ),
    );
  }, [branches.data, entry?.segments, segmentCount, selectedSchedule, usesManualTimes]);

  const pending = createApproval.isPending || createCorrection.isPending || createLeave.isPending;

  const submit = async () => {
    if (submittingRef.current || pending || !noteValid) return;
    if (requiresEvidence && evidencePhotos.length < 1) {
      toast.error('Bắt buộc đính kèm ít nhất 1 ảnh minh chứng.');
      return;
    }
    if (isRangeKind && !dates.length) return;
    if (kind === 'OVERTIME' && manualTimesError) return;
    submittingRef.current = true;
    try {
      if (kind === 'LEAVE') {
        await createLeave.mutateAsync({
          ...(employeeId && employeeId !== ownEmployeeId ? { employeeId } : {}),
          leaveTypeId,
          startDate: fromDate,
          endDate: toDate,
          reason: note.trim(),
          ...(evidencePhotos.length ? { evidencePhotos } : {}),
        });
      } else if (kind === 'MISSED_PUNCH') {
        await createCorrection.mutateAsync({
          requestType: 'MISSED_PUNCH',
          ...(employeeId && employeeId !== ownEmployeeId ? { employeeId } : {}),
          ...(record ? { attendanceId: record.id } : {}),
          workDate: effectiveAttendanceDate,
          workScheduleId,
          branchId: branchIds[0],
          proposedCheckIn: isoTime(effectiveAttendanceDate, checkIn),
          proposedCheckOut: isoTime(effectiveAttendanceDate, checkOut),
          reason: note.trim(),
          ...(evidencePhotos[0] ? { evidencePhoto: evidencePhotos[0], evidencePhotos } : {}),
        });
      } else if (kind === 'EARLY_LEAVE') {
        await createCorrection.mutateAsync({
          requestType: 'EARLY_LEAVE',
          ...(employeeId && employeeId !== ownEmployeeId ? { employeeId } : {}),
          ...(record ? { attendanceId: record.id } : {}),
          workDate: effectiveAttendanceDate,
          workScheduleId,
          branchId: branchIds[0],
          proposedCheckOut: isoTime(effectiveAttendanceDate, earlyLeaveTime),
          reason: note.trim(),
          ...(evidencePhotos[0] ? { evidencePhoto: evidencePhotos[0], evidencePhotos } : {}),
        });
      } else if (kind === 'OVERTIME') {
        await createApproval.mutateAsync({
          employeeId,
          ...(record ? { attendanceId: record.id } : {}),
          workDate: effectiveAttendanceDate,
          action: 'REVIEW',
          exceptionType: 'OVERTIME',
          workScheduleBranchIds: branchIds.slice(0, segmentCount),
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
          note: note.trim(),
          evidencePhotos,
        });
      } else {
        const requestDates = kind === 'LATE_ARRIVAL' ? dates : [effectiveAttendanceDate];
        await Promise.all(
          requestDates.map((date) =>
            createApproval.mutateAsync({
              employeeId,
              ...(date === effectiveAttendanceDate && record ? { attendanceId: record.id } : {}),
              workDate: date,
              action: 'REVIEW',
              exceptionType: kind,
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
                : { workScheduleId }),
              workScheduleBranchIds: branchIds.slice(0, segmentCount),
              note: note.trim(),
              evidencePhotos,
              ...(kind === 'LATE_ARRIVAL'
                ? { proposedCheckIn: isoTime(date, lateArrivalTime) }
                : {}),
            }),
          ),
        );
      }
      onOpenChange(false);
    } catch {
      submittingRef.current = false;
      // Mutation hooks show the server's validation message and keep the form open.
    }
  };

  const invalid =
    pending ||
    !noteValid ||
    (isRangeKind && !dates.length) ||
    (requiresEvidence && evidencePhotos.length < 1) ||
    (kind === 'MISSED_PUNCH' &&
      (!effectiveAttendanceDate ||
        effectiveAttendanceDate > today ||
        !workScheduleId ||
        !branchIds[0] ||
        !isComplete24hTime(checkIn) ||
        !isComplete24hTime(checkOut) ||
        timeToMinutes(checkOut) <= timeToMinutes(checkIn))) ||
    (kind === 'WRONG_SCHEDULE' &&
      (!effectiveAttendanceDate ||
        !workScheduleId ||
        Boolean(manualTimesError) ||
        branchIds.slice(0, segmentCount).some((id) => !id))) ||
    (kind === 'OVERTIME' &&
      (!effectiveAttendanceDate ||
        Boolean(manualTimesError) ||
        branchIds.slice(0, segmentCount).some((id) => !id))) ||
    (kind === 'LATE_ARRIVAL' &&
      (!workScheduleId || !branchIds[0] || !isComplete24hTime(lateArrivalTime))) ||
    (kind === 'EARLY_LEAVE' &&
      (!effectiveAttendanceDate ||
        !workScheduleId ||
        !branchIds[0] ||
        !isComplete24hTime(earlyLeaveTime))) ||
    (kind === 'LEAVE' && !leaveTypeId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto border-amber-200 bg-amber-50/40 p-6">
        <DialogTitle>Xin phép</DialogTitle>
        <DialogDescription>
          {employeeName} · {workDate} · {entry?.scheduleName ?? 'Chưa xếp ca'}
        </DialogDescription>
        <div className="mt-5 space-y-4">
          <label className="block text-sm font-medium">
            Loại xin phép
            <Select
              className="mt-1"
              value={kind}
              onChange={(event) => setKind(event.target.value as RequestKind)}
            >
              {isHistorical ? (
                <>
                  {canRequestAttendance ? (
                    <>
                      <option value="MISSED_PUNCH">Báo quên chấm</option>
                      <option value="WRONG_SCHEDULE">Đổi/Bổ sung ca</option>
                      {canRequestLateArrival ? (
                        <option value="LATE_ARRIVAL">Xin đi muộn</option>
                      ) : null}
                      <option value="EARLY_LEAVE">Xin về sớm</option>
                      <option value="OVERTIME">Xin làm thêm</option>
                    </>
                  ) : null}
                </>
              ) : (
                <>
                  {canRequestLeave ? <option value="LEAVE">Xin nghỉ</option> : null}
                  {canRequestAttendance ? (
                    <>
                      <option value="WRONG_SCHEDULE">Đổi/Bổ sung ca</option>
                      <option value="LATE_ARRIVAL">Xin đi muộn</option>
                      <option value="EARLY_LEAVE">Xin về sớm</option>
                    </>
                  ) : null}
                </>
              )}
            </Select>
          </label>

          {isRangeKind ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                Từ ngày *
                <Input
                  className="mt-1"
                  type="date"
                  min={today}
                  value={fromDate}
                  onChange={(event) => setFromDate(event.target.value)}
                />
              </label>
              <label className="text-sm">
                Đến ngày *
                <Input
                  className="mt-1"
                  type="date"
                  min={fromDate}
                  value={toDate}
                  onChange={(event) => setToDate(event.target.value)}
                />
              </label>
            </div>
          ) : (
            <label className="block text-sm">
              Ngày làm *
              <Input
                className="mt-1"
                type="date"
                max={kind === 'MISSED_PUNCH' || kind === 'OVERTIME' ? today : undefined}
                value={targetWorkDate}
                onChange={(event) => setTargetWorkDate(event.target.value)}
              />
            </label>
          )}

          {kind !== 'LEAVE' ? (
            <div className="space-y-3">
              {kind !== 'OVERTIME' ? (
                <label className="block text-sm">
                  {kind === 'WRONG_SCHEDULE' ? 'Ca muốn đổi sang *' : 'Ca làm *'}
                  <Select
                    className="mt-1"
                    value={workScheduleId}
                    onChange={(event) => {
                      manualScheduleRef.current = true;
                      setWorkScheduleId(event.target.value);
                    }}
                  >
                    <option value="">— Chọn ca làm —</option>
                    {kind === 'WRONG_SCHEDULE' ? (
                      <option value={MANUAL_SCHEDULE_OPTION_VALUE}>
                        Ca thủ công (ca đặc biệt)
                      </option>
                    ) : null}
                    {(schedules.data ?? []).map((schedule) => (
                      <option key={schedule.id} value={schedule.id}>
                        {schedule.name} · {schedule.startTime}–{schedule.endTime}
                        {schedule.secondStartTime && schedule.secondEndTime
                          ? ` · ${schedule.secondStartTime}–${schedule.secondEndTime}`
                          : ''}
                      </option>
                    ))}
                  </Select>
                </label>
              ) : null}
              {usesManualTimes ? (
                <div className="space-y-2.5 rounded-xl border border-border bg-white/80 p-3">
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
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="text-sm">
                      {manualShowShift2 ? 'Bắt đầu ca 1 *' : 'Bắt đầu ca *'}
                      <TimeInput
                        aria-label="Bắt đầu ca 1"
                        showSeconds={false}
                        className="mt-1 h-10 bg-white"
                        value={manualStart1}
                        onChange={setManualStart1}
                      />
                    </label>
                    <label className="text-sm">
                      {manualShowShift2 ? 'Kết thúc ca 1 *' : 'Kết thúc ca *'}
                      <TimeInput
                        aria-label="Kết thúc ca 1"
                        showSeconds={false}
                        className="mt-1 h-10 bg-white"
                        value={manualEnd1}
                        onChange={setManualEnd1}
                      />
                    </label>
                  </div>
                  {manualShowShift2 ? (
                    <div className="space-y-2 rounded-lg border border-dashed border-border bg-white/70 p-2.5">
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
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="text-sm">
                          Bắt đầu ca 2 *
                          <TimeInput
                            aria-label="Bắt đầu ca 2"
                            showSeconds={false}
                            className="mt-1 h-10 bg-white"
                            value={manualStart2}
                            onChange={setManualStart2}
                          />
                        </label>
                        <label className="text-sm">
                          Kết thúc ca 2 *
                          <TimeInput
                            aria-label="Kết thúc ca 2"
                            showSeconds={false}
                            className="mt-1 h-10 bg-white"
                            value={manualEnd2}
                            onChange={setManualEnd2}
                          />
                        </label>
                      </div>
                    </div>
                  ) : null}
                  {manualTimesError ? (
                    <p className="text-xs text-rose-600">{manualTimesError}</p>
                  ) : null}
                </div>
              ) : null}
              <div className={segmentCount === 2 ? 'grid gap-3 sm:grid-cols-2' : 'space-y-3'}>
                {Array.from({ length: segmentCount }, (_, index) => (
                  <label className="block text-sm" key={index}>
                    {segmentCount === 2 ? `Chi nhánh ca ${index + 1} *` : 'Chi nhánh *'}
                    <Select
                      className="mt-1"
                      value={branchIds[index] ?? ''}
                      onChange={(event) => {
                        manualBranchRef.current = true;
                        setBranchIds((current) => {
                          const next = Array.from(
                            { length: segmentCount },
                            (_, i) => current[i] ?? branches.data?.[0]?.id ?? '',
                          );
                          next[index] = event.target.value;
                          return next;
                        });
                      }}
                    >
                      <option value="">— Chọn chi nhánh —</option>
                      {(branches.data ?? []).map((branch) => (
                        <option key={branch.id} value={branch.id}>
                          {branch.name}
                        </option>
                      ))}
                    </Select>
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          {kind === 'MISSED_PUNCH' ? (
            <div className="space-y-2">
              {actualPunches.hasAny ? (
                <p className="rounded-xl border border-border bg-white/80 px-3 py-2 text-xs text-ink-muted">
                  Đã chấm ngày này: In {actualPunches.in1 || '--:--'} · Out{' '}
                  {actualPunches.out1 || '--:--'}
                </p>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm">
                  In *
                  <TimeInput
                    aria-label="In"
                    showSeconds={false}
                    className="mt-1 h-10"
                    value={checkIn}
                    onChange={(val) => {
                      manualPunchesRef.current.in1 = true;
                      setCheckIn(val);
                    }}
                  />
                </label>
                <label className="text-sm">
                  Out *
                  <TimeInput
                    aria-label="Out"
                    showSeconds={false}
                    className="mt-1 h-10"
                    value={checkOut}
                    onChange={(val) => {
                      manualPunchesRef.current.out1 = true;
                      setCheckOut(val);
                    }}
                  />
                </label>
              </div>
              {isComplete24hTime(checkIn) &&
              isComplete24hTime(checkOut) &&
              timeToMinutes(checkOut) <= timeToMinutes(checkIn) ? (
                <p className="text-xs text-rose-600">Giờ Out phải sau giờ In.</p>
              ) : null}
            </div>
          ) : null}

          {kind === 'LATE_ARRIVAL' ? (
            <label className="block text-sm">
              Giờ dự kiến đến *
              <TimeInput
                aria-label="Giờ dự kiến đến"
                showSeconds={false}
                className="mt-1 h-10"
                value={lateArrivalTime}
                onChange={(val) => {
                  manualPunchesRef.current.late = true;
                  setLateArrivalTime(val);
                }}
              />
            </label>
          ) : null}

          {kind === 'EARLY_LEAVE' ? (
            <label className="block text-sm">
              Giờ dự kiến về *
              <TimeInput
                aria-label="Giờ dự kiến về"
                showSeconds={false}
                className="mt-1 h-10"
                value={earlyLeaveTime}
                onChange={(val) => {
                  manualPunchesRef.current.early = true;
                  setEarlyLeaveTime(val);
                }}
              />
            </label>
          ) : null}

          <label className="block text-sm font-medium">
            Nội dung *
            <textarea
              className="mt-1 min-h-28 w-full rounded-xl border border-border bg-card px-3 py-2"
              minLength={5}
              maxLength={1000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <div className="space-y-2">
            <span className="block text-sm font-medium">
              {isManagerOnBehalf
                ? `Ảnh minh chứng (Tùy chọn) · ${evidencePhotos.length}/5`
                : `Ảnh minh chứng * (${evidencePhotos.length}/5)`}
            </span>
            <EvidencePhotoAddButton
              remainingSlots={Math.max(0, 5 - evidencePhotos.length)}
              onAddPhotos={(photos) =>
                setEvidencePhotos((current) => [...current, ...photos].slice(0, 5))
              }
            />
            {requiresEvidence && evidencePhotos.length < 1 ? (
              <p role="alert" className="text-xs text-rose-600">
                Bắt buộc đính kèm ít nhất 1 ảnh minh chứng.
              </p>
            ) : null}
            <EvidencePhotoGrid
              photos={evidencePhotos}
              altPrefix="Ảnh chứng minh"
              columnsClassName="grid-cols-3 gap-2"
              onRemove={(index) =>
                setEvidencePhotos((current) => current.filter((_, item) => item !== index))
              }
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Hủy
            </Button>
            <Button disabled={invalid} onClick={() => void submit()}>
              {pending ? 'Đang gửi…' : 'Gửi xin phép'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
