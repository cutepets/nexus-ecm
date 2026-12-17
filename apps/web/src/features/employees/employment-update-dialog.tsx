'use client';

import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Upload } from 'lucide-react';
import { toast } from 'sonner';
import type { AuthUser } from '@nexus/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { useBranches, useWorkSchedules } from '@/features/settings/api';
import { getPermissionScope, isAdminUser } from '@/features/settings/permissions';
import { formatVnDate, vnTodayIso } from '@/lib/vn-time';
import {
  uploadEmploymentHistoryDocuments,
  useDepartments,
  usePositions,
  useReturnToWorkEmployee,
  useTerminateEmployee,
  useUpdateEmployee,
} from './api';
import { canReturnToWork, hasUpcomingExit } from './employee-date-marker';
import { useAuthStore } from '@/stores/auth-store';

export type EmploymentChangeType =
  | 'PROMOTION'
  | 'SCHEDULE'
  | 'EMPLOYMENT_TYPE'
  | 'WORK_STATUS'
  | 'RETURN_TO_WORK'
  | 'TERMINATION';

const MANAGER_ALLOWED_TYPES: ReadonlySet<EmploymentChangeType> = new Set([
  'SCHEDULE',
  'EMPLOYMENT_TYPE',
  'WORK_STATUS',
  'RETURN_TO_WORK',
  'TERMINATION',
]);

export function canFullEmploymentHistoryUpdate(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  if (isAdminUser(user)) return true;
  const isHrOnly =
    Boolean(user.roles?.some((role) => role.toLowerCase() === 'hr')) &&
    !user.roles?.some((role) => role.toLowerCase() === 'manager');
  return isHrOnly && getPermissionScope(user, 'employee:manage:update') === 'ALL';
}

export function getEmploymentUpdateChoices(params: {
  canFullEmployment: boolean;
  currentStatus: string;
  currentExitDate?: string | null;
  now?: Date;
}): { value: EmploymentChangeType; label: string }[] {
  const showReturnToWork = canReturnToWork(
    params.currentStatus,
    params.currentExitDate,
    params.now,
  );
  if (params.canFullEmployment) {
    return [
      { value: 'PROMOTION', label: 'Bổ nhiệm / điều chỉnh chức vụ, chi nhánh' },
      { value: 'SCHEDULE', label: 'Đổi ca làm mặc định' },
      { value: 'EMPLOYMENT_TYPE', label: 'Đổi loại hình làm việc' },
      { value: 'WORK_STATUS', label: 'Đổi trạng thái làm việc' },
      ...(showReturnToWork
        ? [{ value: 'RETURN_TO_WORK' as const, label: 'Quay lại làm việc' }]
        : []),
      { value: 'TERMINATION', label: 'Cho thôi việc' },
    ];
  }
  return [
    { value: 'SCHEDULE', label: 'Đổi ca làm mặc định' },
    { value: 'EMPLOYMENT_TYPE', label: 'Đổi loại hình làm việc' },
    { value: 'WORK_STATUS', label: 'Tạm nghỉ' },
    ...(showReturnToWork ? [{ value: 'RETURN_TO_WORK' as const, label: 'Quay lại làm việc' }] : []),
    { value: 'TERMINATION', label: 'Cho thôi việc' },
  ];
}

export function EmploymentUpdateDialog({
  employeeId,
  currentStatus,
  currentExitDate,
  currentEmploymentType,
  probationDays,
  onOpen,
  onClose,
  onSaved,
}: {
  employeeId: string;
  currentStatus: string;
  currentExitDate?: string | null;
  currentEmploymentType?: 'FULL_TIME' | 'PART_TIME';
  probationDays: number;
  onOpen: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const user = useAuthStore((state) => state.user);
  const canFullEmployment = canFullEmploymentHistoryUpdate(user);
  const canManageBranchAssignments = useAuthStore(
    (state) =>
      state.hasPermission('branch:read') &&
      state.hasPermission('branch:create') &&
      state.hasPermission('attendance-policy:update'),
  );
  const availableChoices = useMemo(
    () =>
      getEmploymentUpdateChoices({
        canFullEmployment,
        currentStatus,
        currentExitDate,
      }),
    [canFullEmployment, currentStatus, currentExitDate],
  );
  const defaultChangeType: EmploymentChangeType = canFullEmployment ? 'PROMOTION' : 'SCHEDULE';
  const [changeType, setChangeType] = useState<EmploymentChangeType>(defaultChangeType);
  const [effectiveDateValue, setEffectiveDateValue] = useState(() => vnTodayIso());
  const [selectedWorkStatus, setSelectedWorkStatus] = useState<string>(
    canFullEmployment ? (currentStatus === 'ON_LEAVE' ? 'PERMANENT' : currentStatus) : 'ON_LEAVE',
  );
  const [departmentId, setDepartmentId] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  useEffect(() => {
    if (!onOpen) return;
    setEffectiveDateValue(vnTodayIso());
    setSelectedWorkStatus(
      canFullEmployment ? (currentStatus === 'ON_LEAVE' ? 'PERMANENT' : currentStatus) : 'ON_LEAVE',
    );
    setChangeType((prev) =>
      availableChoices.some((choice) => choice.value === prev) ? prev : defaultChangeType,
    );
  }, [availableChoices, canFullEmployment, currentStatus, defaultChangeType, onOpen]);
  const update = useUpdateEmployee(employeeId);
  const terminate = useTerminateEmployee();
  const returnToWork = useReturnToWorkEmployee();
  const { data: branches } = useBranches(onOpen && canFullEmployment && canManageBranchAssignments);
  const { data: schedules } = useWorkSchedules(onOpen);
  const { data: departments } = useDepartments();
  const { data: positions } = usePositions(
    canFullEmployment && departmentId ? departmentId : undefined,
  );
  const busy = update.isPending || terminate.isPending || returnToWork.isPending;
  const isFutureDate = Boolean(effectiveDateValue) && effectiveDateValue > vnTodayIso();
  const isUpcomingExit = hasUpcomingExit(currentStatus, currentExitDate);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const effectiveDate = String(fd.get('effectiveDate') || '');
    const details = String(fd.get('details') || '').trim();
    const decisionNumber = String(fd.get('decisionNumber') || '').trim();
    if (!effectiveDate) {
      toast.error('Nhập ngày hiệu lực.');
      return;
    }
    if (!canFullEmployment && !MANAGER_ALLOWED_TYPES.has(changeType)) {
      toast.error(
        'Quản lý chỉ được đổi ca làm mặc định, đổi loại hình làm việc, tạm nghỉ, quay lại làm việc hoặc cho thôi việc.',
      );
      return;
    }
    if (!canFullEmployment && changeType === 'WORK_STATUS' && currentStatus === 'ON_LEAVE') {
      toast.error('Nhân viên đang ở trạng thái Tạm nghỉ.');
      return;
    }

    try {
      const historyDocuments = files.length
        ? await uploadEmploymentHistoryDocuments(employeeId, files)
        : [];
      const fallbackReason =
        changeType === 'TERMINATION'
          ? 'Cho thôi việc'
          : changeType === 'RETURN_TO_WORK'
            ? 'Quay lại làm việc'
            : changeType === 'SCHEDULE'
              ? 'Đổi ca làm mặc định'
              : changeType === 'EMPLOYMENT_TYPE'
                ? 'Đổi loại hình làm việc'
                : !canFullEmployment
                  ? 'Tạm nghỉ'
                  : 'Cập nhật thông tin nhân sự';
      const metadata = {
        effectiveDate,
        changeReason: details || fallbackReason,
        decisionNumber,
        historyDocuments,
      };
      if (changeType === 'TERMINATION') {
        terminate.mutate(
          {
            id: employeeId,
            terminationDate: effectiveDate,
            terminationReason: metadata.changeReason,
            decisionNumber,
            historyDocuments,
          },
          {
            onSuccess: () => {
              onClose();
              onSaved();
            },
          },
        );
        return;
      }

      if (changeType === 'RETURN_TO_WORK') {
        returnToWork.mutate(
          {
            id: employeeId,
            effectiveDate,
            reason: metadata.changeReason,
            decisionNumber,
            historyDocuments,
          },
          {
            onSuccess: () => {
              onClose();
              onSaved();
            },
          },
        );
        return;
      }

      const payload: Record<string, unknown> = { ...metadata };
      if (changeType === 'PROMOTION') {
        const newDepartmentId = String(fd.get('departmentId') || '');
        const newPositionId = String(fd.get('positionId') || '');
        const branchId = String(fd.get('primaryBranchId') || '');
        const newProbationDays = String(fd.get('probationDays') ?? '');
        const hasProbationChange =
          newProbationDays !== '' && Number(newProbationDays) !== probationDays;
        if (hasProbationChange) payload.probationDays = Number(newProbationDays);
        if (newDepartmentId) payload.departmentId = newDepartmentId;
        if (newPositionId) payload.positionId = newPositionId;
        if (branchId) {
          payload.primaryBranchId = branchId;
          payload.branchIds = [branchId];
        }
        if (!newDepartmentId && !newPositionId && !branchId && !hasProbationChange) {
          toast.error('Chọn chức vụ, phòng ban hoặc chi nhánh cần cập nhật.');
          return;
        }
      } else if (changeType === 'SCHEDULE') {
        const selectedWorkSchedule = String(fd.get('workScheduleId') || '');
        if (!selectedWorkSchedule) {
          toast.error('Chọn ca làm mặc định mới.');
          return;
        }
        payload.workScheduleId = selectedWorkSchedule === '__EMPTY__' ? '' : selectedWorkSchedule;
      } else if (changeType === 'EMPLOYMENT_TYPE') {
        payload.employmentType = String(fd.get('employmentType'));
      } else if (changeType === 'WORK_STATUS') {
        payload.workStatus = canFullEmployment ? String(fd.get('workStatus')) : 'ON_LEAVE';
      }

      update.mutate(payload, {
        onSuccess: () => {
          onClose();
          onSaved();
        },
      });
    } catch {
      toast.error('Không tải được tài liệu đính kèm. Vui lòng thử lại.');
    }
  };

  return (
    <Dialog
      open={onOpen}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto p-5 sm:p-6">
        <DialogTitle>Cập nhật quá trình làm việc</DialogTitle>
        <DialogDescription className="sr-only">
          Cập nhật quá trình làm việc của nhân viên
        </DialogDescription>
        <form className="mt-5 space-y-4" onSubmit={submit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label>Loại cập nhật</Label>
              <Select
                value={changeType}
                onChange={(event) => setChangeType(event.target.value as EmploymentChangeType)}
              >
                {availableChoices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label className="flex items-center gap-2">
                <CalendarDays size={15} />
                Ngày hiệu lực
              </Label>
              <Input
                name="effectiveDate"
                type="date"
                value={effectiveDateValue}
                onChange={(event) => setEffectiveDateValue(event.target.value)}
                required
              />
            </div>
            {canFullEmployment && changeType === 'PROMOTION' && (
              <>
                <div>
                  <Label>Phòng ban mới</Label>
                  <Select
                    value={departmentId}
                    onChange={(event) => setDepartmentId(event.target.value)}
                  >
                    <option value="">Giữ nguyên</option>
                    {departments?.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label>Chức vụ mới</Label>
                  <Select name="positionId">
                    <option value="">Giữ nguyên</option>
                    {positions?.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title}
                      </option>
                    ))}
                  </Select>
                  <input type="hidden" name="departmentId" value={departmentId} />
                </div>
                {canManageBranchAssignments && (
                  <div className="sm:col-span-2">
                    <Label>Chi nhánh chính mới</Label>
                    <Select name="primaryBranchId" defaultValue="">
                      <option value="">Giữ nguyên</option>
                      {branches
                        ?.filter((item) => item.isActive)
                        .map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                    </Select>
                  </div>
                )}
                <div>
                  <Label>Số ngày thử việc</Label>
                  <Input
                    name="probationDays"
                    type="number"
                    min={0}
                    step={1}
                    defaultValue={probationDays}
                  />
                </div>
              </>
            )}
            {changeType === 'SCHEDULE' && (
              <div className="sm:col-span-2">
                <Label>Ca làm mặc định mới</Label>
                <Select name="workScheduleId" defaultValue="">
                  <option value="">Chọn ca</option>
                  <option value="__EMPTY__">Trống</option>
                  {[...(schedules ?? [])]
                    .sort((left, right) => left.displayOrder - right.displayOrder)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} · {item.startTime}–{item.endTime}
                        {item.secondStartTime && item.secondEndTime
                          ? ` · ${item.secondStartTime}–${item.secondEndTime}`
                          : ''}
                      </option>
                    ))}
                </Select>
              </div>
            )}
            {changeType === 'EMPLOYMENT_TYPE' && (
              <div className="sm:col-span-2">
                <Label>Loại hình mới</Label>
                <Select
                  key={currentEmploymentType ?? 'default'}
                  name="employmentType"
                  defaultValue={
                    currentEmploymentType === 'FULL_TIME'
                      ? 'PART_TIME'
                      : currentEmploymentType === 'PART_TIME'
                        ? 'FULL_TIME'
                        : 'FULL_TIME'
                  }
                >
                  <option value="FULL_TIME">Full Time</option>
                  <option value="PART_TIME">Part Time</option>
                </Select>
              </div>
            )}
            {changeType === 'WORK_STATUS' &&
              (canFullEmployment ? (
                <div className="sm:col-span-2">
                  <Label>Trạng thái làm việc</Label>
                  <Select
                    name="workStatus"
                    value={selectedWorkStatus}
                    onChange={(event) => setSelectedWorkStatus(event.target.value)}
                  >
                    <option value="PROBATION">Thử việc</option>
                    <option value="PERMANENT">Chính thức</option>
                    <option value="ON_LEAVE">Tạm nghỉ</option>
                    <option value="ABANDONED">Bỏ việc</option>
                  </Select>
                </div>
              ) : (
                <div className="sm:col-span-2">
                  <Label>Trạng thái làm việc</Label>
                  <Select name="workStatus" value="ON_LEAVE" onChange={() => undefined}>
                    <option value="ON_LEAVE">Tạm nghỉ</option>
                  </Select>
                </div>
              ))}
            {changeType === 'WORK_STATUS' &&
              (selectedWorkStatus === 'ON_LEAVE' || !canFullEmployment) &&
              isFutureDate && (
                <p className="sm:col-span-2 rounded-xl bg-orange-50 p-3 text-sm text-orange-800">
                  Lịch tạm nghỉ sẽ tự động có hiệu lực vào ngày {formatVnDate(effectiveDateValue)}.
                  Trước ngày này, nhân viên vẫn hoạt động và đăng nhập bình thường.
                </p>
              )}
            {changeType === 'RETURN_TO_WORK' && (
              <p className="sm:col-span-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">
                {isUpcomingExit && currentExitDate
                  ? `Hủy lịch sắp nghỉ ngày ${formatVnDate(currentExitDate)}, giữ nguyên trạng thái làm việc và tài khoản đang hoạt động.`
                  : 'Khôi phục trạng thái làm việc, mở khóa tài khoản đăng nhập và xóa lịch nghỉ việc.'}
              </p>
            )}
            {changeType === 'TERMINATION' && (
              <p
                className={
                  isFutureDate
                    ? 'sm:col-span-2 rounded-xl bg-orange-50 p-3 text-sm text-orange-800'
                    : 'sm:col-span-2 rounded-xl bg-red-50 p-3 text-sm text-red-700'
                }
              >
                {isFutureDate
                  ? `Lịch thôi việc sẽ tự động có hiệu lực vào ngày ${formatVnDate(effectiveDateValue)}. Trước ngày này, nhân viên vẫn hoạt động và đăng nhập bình thường.`
                  : 'Tài khoản nhân viên sẽ bị khóa và các phiên đăng nhập sẽ bị thu hồi ngay.'}
              </p>
            )}
            <div className="sm:col-span-2">
              <Label>Nội dung bổ sung</Label>
              <Textarea
                name="details"
                rows={3}
                placeholder="Ghi thêm nội dung, căn cứ hoặc phạm vi thay đổi"
              />
            </div>
            <div>
              <Label>Số quyết định</Label>
              <Input name="decisionNumber" placeholder="Không bắt buộc" />
            </div>
            <div>
              <Label className="flex items-center gap-2">
                <Upload size={15} />
                Tài liệu liên quan
              </Label>
              <Input
                type="file"
                multiple
                onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <DialogClose asChild>
              <Button type="button" variant="secondary" disabled={busy}>
                Hủy
              </Button>
            </DialogClose>
            <Button type="submit" disabled={busy}>
              {busy
                ? 'Đang lưu…'
                : changeType === 'TERMINATION' || changeType === 'RETURN_TO_WORK'
                  ? 'Xác nhận'
                  : 'Lưu'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
