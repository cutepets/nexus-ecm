'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { EvidencePhotoAddButton, EvidencePhotoGrid } from '@/components/shared/evidence-photo-grid';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TimeInput } from '@/components/ui/time-input';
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

type RequestKind = 'MISSED_PUNCH' | 'WRONG_SCHEDULE' | 'OVERTIME' | 'LEAVE' | 'LATE_ARRIVAL';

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
  const [overtimeMinutes, setOvertimeMinutes] = useState('');
  const [workScheduleId, setWorkScheduleId] = useState('');
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [leaveTypeId, setLeaveTypeId] = useState('');

  const manualScheduleRef = useRef(false);
  const manualBranchRef = useRef(false);
  const manualPunchesRef = useRef({ in1: false, out1: false, late: false });
  const punchSyncKeyRef = useRef('');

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
  const selectedSchedule = schedules.data?.find((item) => item.id === workScheduleId);
  const selectedLeaveType = leaveTypes.data?.find((item) => item.id === leaveTypeId);
  const segmentCount = selectedSchedule?.secondStartTime && selectedSchedule.secondEndTime ? 2 : 1;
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
    manualPunchesRef.current = { in1: false, out1: false, late: false };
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
    setOvertimeMinutes('');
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
      manualPunchesRef.current = { in1: false, out1: false, late: false };
    }
    punchSyncKeyRef.current = syncKey;
    if (!manualPunchesRef.current.in1) setCheckIn(actualPunches.in1);
    if (!manualPunchesRef.current.out1) setCheckOut(actualPunches.out1);
    if (!manualPunchesRef.current.late) setLateArrivalTime(actualPunches.in1);
  }, [
    actualPunches.in1,
    actualPunches.out1,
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
    if (!selectedSchedule) return;
    const count = selectedSchedule.secondStartTime && selectedSchedule.secondEndTime ? 2 : 1;
    setBranchIds((current) =>
      Array.from(
        { length: count },
        (_, index) =>
          current[index] || entry?.segments[0]?.branch.id || branches.data?.[0]?.id || '',
      ),
    );
  }, [branches.data, entry?.segments, selectedSchedule]);

  const pending = createApproval.isPending || createCorrection.isPending || createLeave.isPending;

  const submit = async () => {
    if (submittingRef.current || pending || !noteValid) return;
    if (isRangeKind && !dates.length) return;
    if (kind === 'OVERTIME' && (!record?.checkOutAt || Number(overtimeMinutes) < 1)) return;
    submittingRef.current = true;
    try {
      if (kind === 'LEAVE') {
        await createLeave.mutateAsync({
          leaveTypeId,
          startDate: fromDate,
          endDate: toDate,
          reason: note.trim(),
          evidencePhotos,
        });
      } else if (kind === 'MISSED_PUNCH') {
        await createCorrection.mutateAsync({
          ...(record ? { attendanceId: record.id } : {}),
          workDate: effectiveAttendanceDate,
          workScheduleId,
          branchId: branchIds[0],
          proposedCheckIn: isoTime(effectiveAttendanceDate, checkIn),
          proposedCheckOut: isoTime(effectiveAttendanceDate, checkOut),
          reason: note.trim(),
          ...(evidencePhotos[0] ? { evidencePhoto: evidencePhotos[0], evidencePhotos } : {}),
        });
      } else if (kind === 'OVERTIME') {
        if (!record?.checkOutAt) return;
        await createApproval.mutateAsync({
          employeeId,
          attendanceId: record.id,
          workDate: effectiveAttendanceDate,
          action: 'REVIEW',
          exceptionType: 'OVERTIME',
          workScheduleId,
          workScheduleBranchIds: branchIds.slice(0, segmentCount),
          overtimeMinutes: Number(overtimeMinutes),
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
              workScheduleId,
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

  const requiresAttendanceEvidence = kind !== 'LEAVE';

  const invalid =
    pending ||
    !noteValid ||
    (isRangeKind && !dates.length) ||
    (requiresAttendanceEvidence && evidencePhotos.length < 1) ||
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
        branchIds.slice(0, segmentCount).some((id) => !id))) ||
    (kind === 'OVERTIME' &&
      (!effectiveAttendanceDate ||
        !workScheduleId ||
        !branchIds[0] ||
        !record?.checkOutAt ||
        Number(overtimeMinutes) < 1)) ||
    (kind === 'LATE_ARRIVAL' &&
      (!workScheduleId || !branchIds[0] || !isComplete24hTime(lateArrivalTime))) ||
    (kind === 'LEAVE' &&
      (!leaveTypeId || (selectedLeaveType?.requiresDoc && !evidencePhotos.length)));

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
              In (Giờ đến) *
              <TimeInput
                aria-label="In"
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

          {kind === 'OVERTIME' ? (
            <label className="block text-sm">
              Số phút xin làm thêm *
              <Input
                className="mt-1"
                type="number"
                min="1"
                max="1440"
                value={overtimeMinutes}
                onChange={(event) => setOvertimeMinutes(event.target.value)}
              />
              {!record?.checkOutAt ? (
                <span className="mt-1 block text-xs text-ink-muted">
                  Cần có lượt Out trong ngày để gửi xin làm thêm.
                </span>
              ) : null}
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
              {requiresAttendanceEvidence || selectedLeaveType?.requiresDoc
                ? `Ảnh minh chứng * (${evidencePhotos.length}/5 ảnh)`
                : `Ảnh minh chứng (${evidencePhotos.length}/5 ảnh)`}
            </span>
            <EvidencePhotoAddButton
              remainingSlots={Math.max(0, 5 - evidencePhotos.length)}
              onAddPhotos={(photos) =>
                setEvidencePhotos((current) => [...current, ...photos].slice(0, 5))
              }
            />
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
