"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, CalendarClock, Globe2, GripVertical, Info, Pencil, Plus, X } from "lucide-react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { toast } from "sonner";
import { ATTENDANCE_POLICY_PERMISSIONS } from "@nexus/shared";
import { ConfirmDeleteDialog } from "@/components/shared/confirm-delete-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { TimeInput } from "@/components/ui/time-input";
import { useAuthStore } from "@/stores/auth-store";
import {
  type AttendancePolicy,
  type CutoffMonthTarget,
  type TimesheetCutoffSettingsResponse,
  type UpdateTimesheetCutoffSettingsPayload,
  type WorkSchedule,
  getSettingsErrorStatus,
  useAttendancePolicy,
  useCreateWorkSchedule,
  useDeleteWorkSchedule,
  useReorderWorkSchedules,
  useTimesheetCutoffSettings,
  useUpdateAttendancePolicy,
  useUpdateTimesheetCutoffSettings,
  useUpdateWorkSchedule,
  useWorkSchedules,
} from "./api";
import { hasScopeAll } from "./permissions";
import {
  SettingsCard,
  SettingsField,
  SettingsSwitchRow,
  extractApiErrorMessage,
  formatTimeHHMM,
  type RegisterSettingsForm,
} from "./ui";

// ============================================================================
// 1. CA LÀM (`schedules`)
// ============================================================================

export function SchedulesSettingsSection({ canRead }: { canRead: boolean }) {
  const user = useAuthStore((state) => state.user);
  const canCreate = hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.CREATE);
  const canUpdate = hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.UPDATE);
  const canDelete = hasScopeAll(user, ATTENDANCE_POLICY_PERMISSIONS.DELETE);

  const { data: schedules, isLoading } = useWorkSchedules(canRead);
  const create = useCreateWorkSchedule();
  const update = useUpdateWorkSchedule();
  const remove = useDeleteWorkSchedule();
  const reorder = useReorderWorkSchedules();

  const [form, setForm] = useState({
    name: "",
    startTime: "08:00",
    endTime: "17:00",
    secondStartTime: "",
    secondEndTime: "",
  });
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<WorkSchedule | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const reorderSchedules = (event: DragEndEvent) => {
    if (!canUpdate) return;
    const { active, over } = event;
    if (!over || active.id === over.id || !schedules) return;
    const from = schedules.findIndex((schedule) => schedule.id === active.id);
    const to = schedules.findIndex((schedule) => schedule.id === over.id);
    if (from < 0 || to < 0) return;
    reorder.mutate(
      arrayMove(schedules, from, to).map((schedule) => schedule.id),
    );
  };

  const submitCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canCreate) return;
    create.mutate(
      {
        ...form,
        name: form.name.trim(),
        secondStartTime: form.secondStartTime || undefined,
        secondEndTime: form.secondEndTime || undefined,
      },
      {
        onSuccess: () => {
          setForm({
            name: "",
            startTime: "08:00",
            endTime: "17:00",
            secondStartTime: "",
            secondEndTime: "",
          });
          setCreateOpen(false);
          toast.success("Đã thêm ca làm.");
        },
        onError: (error) => {
          toast.error(
            extractApiErrorMessage(error, "Không thể thêm ca làm."),
          );
        },
      },
    );
  };

  return (
    <SettingsCard
      title="Danh sách ca làm"
      subtitle="Thứ tự hiển thị ở đây dùng cho màn hình Xếp ca."
      action={
        canCreate ? (
          <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus /> Thêm
          </Button>
        ) : null
      }
    >
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-2xl p-5 sm:p-6">
          <DialogTitle>Thêm ca làm</DialogTitle>
          <form onSubmit={submitCreate} className="mt-5 grid gap-3 sm:grid-cols-2">
            <SettingsField label="Tên ca" className="sm:col-span-2">
              <Input
                required
                placeholder="Ví dụ: Ca sáng"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </SettingsField>
            <SettingsField label="Bắt đầu khung 1">
              <TimeInput
                required
                showSeconds={false}
                aria-label="Bắt đầu khung 1"
                value={form.startTime}
                onChange={(startTime) => setForm({ ...form, startTime })}
              />
            </SettingsField>
            <SettingsField label="Kết thúc khung 1">
              <TimeInput
                required
                showSeconds={false}
                aria-label="Kết thúc khung 1"
                value={form.endTime}
                onChange={(endTime) => setForm({ ...form, endTime })}
              />
            </SettingsField>
            <SettingsField label="Bắt đầu khung 2 (nếu ca gãy)">
              <TimeInput
                showSeconds={false}
                aria-label="Bắt đầu khung 2"
                value={form.secondStartTime}
                onChange={(secondStartTime) =>
                  setForm({ ...form, secondStartTime })
                }
              />
            </SettingsField>
            <SettingsField label="Kết thúc khung 2 (nếu ca gãy)">
              <TimeInput
                showSeconds={false}
                aria-label="Kết thúc khung 2"
                value={form.secondEndTime}
                onChange={(secondEndTime) =>
                  setForm({ ...form, secondEndTime })
                }
              />
            </SettingsField>
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCreateOpen(false)}
                disabled={create.isPending}
              >
                Hủy
              </Button>
              <Button type="submit" disabled={create.isPending}>
                {create.isPending ? "Đang lưu…" : "Thêm"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {isLoading ? (
        <p className="text-sm text-ink-muted">Đang tải ca làm…</p>
      ) : !schedules?.length ? (
        <p className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-ink-muted">
          Chưa có ca làm nào.
        </p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={reorderSchedules}
        >
          <SortableContext
            items={schedules.map((schedule) => schedule.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="space-y-2">
              {schedules.map((schedule, index) =>
                editing === schedule.id && canUpdate ? (
                  <ScheduleEditor
                    key={schedule.id}
                    schedule={schedule}
                    pending={update.isPending}
                    onSave={(value) =>
                      update.mutate(value, {
                        onSuccess: () => {
                          setEditing(null);
                          toast.success("Đã cập nhật ca làm.");
                        },
                        onError: (error) =>
                          toast.error(
                            extractApiErrorMessage(
                              error,
                              "Không thể cập nhật ca làm.",
                            ),
                          ),
                      })
                    }
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <SortableScheduleCard
                    key={schedule.id}
                    schedule={schedule}
                    canUpdate={canUpdate}
                    canDelete={canDelete}
                    disabled={!canUpdate || reorder.isPending}
                    canMoveUp={index > 0}
                    canMoveDown={index < schedules.length - 1}
                    onMove={(offset) => {
                      if (!canUpdate) return;
                      reorder.mutate(
                        arrayMove(schedules, index, index + offset).map(
                          (item) => item.id,
                        ),
                      );
                    }}
                    onEdit={() => setEditing(schedule.id)}
                    onDelete={() => setDeleting(schedule)}
                  />
                ),
              )}
            </div>
          </SortableContext>
        </DndContext>
      )}

      <ConfirmDeleteDialog
        open={Boolean(deleting)}
        title="Xóa ca làm"
        description={`Xóa ca “${deleting?.name ?? ""}”?`}
        pending={remove.isPending}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        onConfirm={() => {
          if (!deleting || !canDelete) return;
          remove.mutate(deleting.id, {
            onSuccess: () => {
              setDeleting(null);
              toast.success("Đã xóa ca làm.");
            },
            onError: (error) =>
              toast.error(
                extractApiErrorMessage(error, "Không thể xóa ca làm."),
              ),
          });
        }}
      />
    </SettingsCard>
  );
}

function SortableScheduleCard({
  schedule,
  canUpdate,
  canDelete,
  disabled,
  canMoveUp,
  canMoveDown,
  onMove,
  onEdit,
  onDelete,
}: {
  schedule: WorkSchedule;
  canUpdate: boolean;
  canDelete: boolean;
  disabled: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (offset: -1 | 1) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: schedule.id, disabled });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-sm ${
        isDragging ? "relative z-10 opacity-70 shadow-card-hover" : ""
      }`}
    >
      <div className="flex min-w-0 items-center gap-2">
        {canUpdate ? (
          <button
            type="button"
            className="touch-none cursor-grab rounded-lg p-1 text-ink-subtle hover:bg-canvas active:cursor-grabbing"
            aria-label={`Kéo để sắp xếp ca ${schedule.name}`}
            {...attributes}
            {...listeners}
          >
            <GripVertical className="size-4" />
          </button>
        ) : null}
        <div className="min-w-0">
          <span className="font-medium text-ink">{schedule.name}</span>
          <span className="ml-2 text-ink-muted">
            {schedule.startTime} – {schedule.endTime}
            {schedule.secondStartTime && schedule.secondEndTime
              ? ` · ${schedule.secondStartTime} – ${schedule.secondEndTime}`
              : ""}
          </span>
        </div>
      </div>
      {canUpdate || canDelete ? (
        <div className="flex shrink-0 gap-1">
          {canUpdate ? (
            <>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={`Đưa ca ${schedule.name} lên trên`}
                disabled={disabled || !canMoveUp}
                onClick={() => onMove(-1)}
              >
                <ArrowUp />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={`Đưa ca ${schedule.name} xuống dưới`}
                disabled={disabled || !canMoveDown}
                onClick={() => onMove(1)}
              >
                <ArrowDown />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label="Sửa ca"
                onClick={onEdit}
              >
                <Pencil />
              </Button>
            </>
          ) : null}
          {canDelete ? (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
              aria-label="Xóa ca"
              title="Xóa ca"
              onClick={onDelete}
            >
              <X />
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ScheduleEditor({
  schedule,
  pending,
  onSave,
  onCancel,
}: {
  schedule: WorkSchedule;
  pending: boolean;
  onSave: (value: WorkSchedule) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState(schedule);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave({
          ...form,
          name: form.name.trim(),
          secondStartTime: form.secondStartTime || null,
          secondEndTime: form.secondEndTime || null,
        });
      }}
      className="grid gap-2 rounded-xl border border-ink bg-canvas p-3 sm:grid-cols-4"
    >
      <Input
        required
        value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
      />
      <TimeInput
        required
        showSeconds={false}
        aria-label="Bắt đầu khung 1"
        value={form.startTime}
        onChange={(startTime) => setForm({ ...form, startTime })}
      />
      <TimeInput
        required
        showSeconds={false}
        aria-label="Kết thúc khung 1"
        value={form.endTime}
        onChange={(endTime) => setForm({ ...form, endTime })}
      />
      <TimeInput
        showSeconds={false}
        aria-label="Bắt đầu khung 2"
        value={form.secondStartTime ?? ""}
        onChange={(secondStartTime) =>
          setForm({ ...form, secondStartTime: secondStartTime || null })
        }
      />
      <TimeInput
        showSeconds={false}
        aria-label="Kết thúc khung 2"
        value={form.secondEndTime ?? ""}
        onChange={(secondEndTime) =>
          setForm({ ...form, secondEndTime: secondEndTime || null })
        }
      />
      <div className="flex gap-2 sm:col-span-4">
        <Button type="submit" size="sm" disabled={pending}>
          Lưu
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={onCancel}>
          Hủy
        </Button>
      </div>
    </form>
  );
}

// ============================================================================
// 2. XÁC THỰC (`attendance-verify`)
// ============================================================================

interface VerifyFormState {
  livenessMode: AttendancePolicy["livenessMode"];
  attendanceMovementSensitivity: number;
  faceRecognitionEnabled: boolean;
  attendancePhotoEnhancementEnabled: boolean;
  faceMatchThreshold: number;
  faceDuplicateThreshold: number;
}

const DEFAULT_VERIFY_FORM: VerifyFormState = {
  livenessMode: "RANDOM",
  attendanceMovementSensitivity: 2,
  faceRecognitionEnabled: true,
  attendancePhotoEnhancementEnabled: false,
  faceMatchThreshold: 0.55,
  faceDuplicateThreshold: 0.43,
};

export function AttendanceVerifySettingsSection({
  canRead,
  canUpdate,
  registerForm,
}: {
  canRead: boolean;
  canUpdate: boolean;
  registerForm: RegisterSettingsForm;
}) {
  const { data, isLoading, isError } = useAttendancePolicy(canRead);
  const update = useUpdateAttendancePolicy();

  const [form, setForm] = useState<VerifyFormState>(DEFAULT_VERIFY_FORM);
  const [savedForm, setSavedForm] =
    useState<VerifyFormState>(DEFAULT_VERIFY_FORM);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    const next: VerifyFormState = {
      livenessMode: data.livenessMode,
      attendanceMovementSensitivity: data.attendanceMovementSensitivity,
      faceRecognitionEnabled: data.faceRecognitionEnabled,
      attendancePhotoEnhancementEnabled: data.attendancePhotoEnhancementEnabled,
      faceMatchThreshold: data.faceMatchThreshold ?? 0.55,
      faceDuplicateThreshold: data.faceDuplicateThreshold,
    };
    setForm(next);
    setSavedForm(next);
  }, [data]);

  const isDirty = useMemo(
    () =>
      form.livenessMode !== savedForm.livenessMode ||
      form.attendanceMovementSensitivity !==
        savedForm.attendanceMovementSensitivity ||
      form.faceRecognitionEnabled !== savedForm.faceRecognitionEnabled ||
      form.attendancePhotoEnhancementEnabled !==
        savedForm.attendancePhotoEnhancementEnabled ||
      Math.round(form.faceMatchThreshold * 100) !==
        Math.round(savedForm.faceMatchThreshold * 100) ||
      Math.round(form.faceDuplicateThreshold * 100) !==
        Math.round(savedForm.faceDuplicateThreshold * 100),
    [form, savedForm],
  );

  const formRef = useRef(form);
  formRef.current = form;

  const handleSave = useCallback(() => {
    if (!canUpdate || isLoading || update.isPending) return;
    const current = formRef.current;
    const matchPercent = Math.round(current.faceMatchThreshold * 100);
    if (matchPercent < 40 || matchPercent > 70) {
      toast.error("Ngưỡng nhận diện khi chấm công phải từ 40% đến 70%.");
      return;
    }
    const thresholdPercent = Math.round(current.faceDuplicateThreshold * 100);
    if (thresholdPercent < 30 || thresholdPercent > 65) {
      toast.error("Ngưỡng chống trùng khi đăng ký phải từ 30% đến 65%.");
      return;
    }
    const payload = {
      livenessMode: current.livenessMode,
      attendanceMovementSensitivity: current.attendanceMovementSensitivity,
      faceRecognitionEnabled: current.faceRecognitionEnabled,
      attendancePhotoEnhancementEnabled:
        current.attendancePhotoEnhancementEnabled,
      faceMatchThreshold: Number((matchPercent / 100).toFixed(2)),
      faceDuplicateThreshold: Number((thresholdPercent / 100).toFixed(2)),
    };
    update.mutate(payload, {
      onSuccess: () => {
        setSavedForm(payload);
        setForm(payload);
        setSavedAt(formatTimeHHMM(new Date()));
        toast.success("Đã lưu cấu hình xác thực chấm công.");
      },
      onError: (error) => {
        toast.error(
          extractApiErrorMessage(error, "Không thể lưu cấu hình xác thực."),
        );
      },
    });
  }, [canUpdate, isLoading, update]);

  const handleReset = useCallback(() => {
    setForm(savedForm);
  }, [savedForm]);

  useEffect(() => {
    registerForm({
      hasSaveBar: canUpdate && !isError,
      isDirty: canUpdate && isDirty,
      isSaving: update.isPending,
      savedAt,
      save: handleSave,
      reset: handleReset,
    });
  }, [
    canUpdate,
    handleReset,
    handleSave,
    isDirty,
    isError,
    registerForm,
    savedAt,
    update.isPending,
  ]);

  if (isError) {
    return (
      <div className="rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
        Không thể tải cấu hình xác thực chấm công.
      </div>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        handleSave();
      }}
      className="space-y-4"
    >
      <fieldset disabled={!canUpdate || isLoading} className="min-w-0 space-y-4">
        <SettingsCard
          title="Nhận diện khuôn mặt & chống gian lận"
          subtitle="Thời hạn lưu ảnh audit đã chuyển sang Hệ thống → Lưu trữ."
        >
          <div className="space-y-3">
            <SettingsSwitchRow
              label="Nhận diện khuôn mặt khi chấm công"
              description={
                form.faceRecognitionEnabled
                  ? "Bật nhận diện tự động khi nhân viên chấm công."
                  : "Tắt nhận diện; chụp ảnh và chuyển quản lý kiểm tra thủ công."
              }
              checked={form.faceRecognitionEnabled}
              disabled={!canUpdate || isLoading}
              onCheckedChange={(checked) =>
                setForm((prev) => ({ ...prev, faceRecognitionEnabled: checked }))
              }
            />

            <SettingsSwitchRow
              label="Làm đẹp ảnh"
              description="Cân bằng ánh sáng và làm mịn nhẹ ảnh chụp chấm công trước khi lưu."
              checked={form.attendancePhotoEnhancementEnabled}
              disabled={!canUpdate || isLoading}
              onCheckedChange={(checked) =>
                setForm((prev) => ({
                  ...prev,
                  attendancePhotoEnhancementEnabled: checked,
                }))
              }
            />
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <SettingsField label="Chống gian lận">
              <Select
                value={form.livenessMode}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    livenessMode: event.target
                      .value as AttendancePolicy["livenessMode"],
                  }))
                }
              >
                <option value="NONE">Tắt chống gian lận</option>
                <option value="RANDOM">Ngẫu nhiên (mỗi lần một yêu cầu)</option>
                <option value="TURN_HEAD">Quay đầu trái / phải</option>
                <option value="NOD">Gật đầu</option>
                <option value="SMILE">Mỉm cười</option>
              </Select>
            </SettingsField>

            <SettingsField
              label="Độ nhạy rung tay khi chấm công"
              hint="Mức thấp giúp bộ đếm ít đặt lại khi tay rung nhẹ; mức cao yêu cầu giữ mặt ổn định hơn."
            >
              <Select
                value={String(form.attendanceMovementSensitivity)}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    attendanceMovementSensitivity: Number(event.target.value),
                  }))
                }
              >
                <option value="1">1 · Ít nhạy (cho phép rung nhẹ)</option>
                <option value="2">2 · Hơi ít nhạy</option>
                <option value="3">3 · Trung bình</option>
                <option value="4">4 · Nhạy</option>
                <option value="5">5 · Rất nhạy</option>
              </Select>
            </SettingsField>

            <SettingsField
              label="Ngưỡng nhận diện khi chấm công"
              hint="Khoảng cách tối đa chấp nhận cùng 1 người (40% – 70%). Mặc định 55%."
            >
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={40}
                  max={70}
                  step={1}
                  className="w-28"
                  value={Math.round(form.faceMatchThreshold * 100)}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      faceMatchThreshold: Number(event.target.value) / 100,
                    }))
                  }
                />
                <span className="text-sm text-ink-muted">%</span>
              </div>
            </SettingsField>

            <SettingsField
              label="Ngưỡng chống trùng khi đăng ký"
              hint="Khoảng cách tối đa báo trùng nhân viên khác (30% – 65%). Mặc định 43%."
            >
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={30}
                  max={65}
                  step={1}
                  className="w-28"
                  value={Math.round(form.faceDuplicateThreshold * 100)}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      faceDuplicateThreshold: Number(event.target.value) / 100,
                    }))
                  }
                />
                <span className="text-sm text-ink-muted">%</span>
              </div>
            </SettingsField>
          </div>
        </SettingsCard>
      </fieldset>
    </form>
  );
}

// ============================================================================
// 3. QUY TẮC CÔNG (`attendance-rules`)
// ============================================================================

export { AttendanceRulesSettingsSection } from "./attendance-rules-settings";

// ============================================================================
// 4. CHỐT CÔNG (`timesheet-cutoff`)
// ============================================================================

const TIMESHEET_CUTOFF_TARGET_OPTIONS: ReadonlyArray<{
  value: CutoffMonthTarget;
  label: string;
}> = [
  { value: "NEXT_MONTH", label: "Tháng kế tiếp" },
  { value: "SAME_MONTH", label: "Cùng tháng" },
];

interface TimesheetCutoffFormState {
  cutoffDay: string;
  cutoffTarget: CutoffMonthTarget;
  remindEnabled: boolean;
  remindDaysBefore: string;
  overdueRemindEnabled: boolean;
  attendanceIncidentThreshold: string;
  retroactiveApprovalMaxDays: string;
}

const DEFAULT_TIMESHEET_CUTOFF_FORM: TimesheetCutoffFormState = {
  cutoffDay: "2",
  cutoffTarget: "NEXT_MONTH",
  remindEnabled: true,
  remindDaysBefore: "2",
  overdueRemindEnabled: true,
  attendanceIncidentThreshold: "3",
  retroactiveApprovalMaxDays: "0",
};

function toTimesheetCutoffForm(
  data: TimesheetCutoffSettingsResponse,
): TimesheetCutoffFormState {
  return {
    cutoffDay: String(data.cutoffDay),
    cutoffTarget: data.cutoffTarget,
    remindEnabled: data.remindEnabled,
    remindDaysBefore: String(data.remindDaysBefore),
    overdueRemindEnabled: data.overdueRemindEnabled,
    attendanceIncidentThreshold: String(data.attendanceIncidentThreshold ?? 3),
    retroactiveApprovalMaxDays: String(data.retroactiveApprovalMaxDays ?? 0),
  };
}

function isTimesheetCutoffEqual(
  a: TimesheetCutoffFormState,
  b: TimesheetCutoffFormState,
): boolean {
  return (
    a.cutoffDay === b.cutoffDay &&
    a.cutoffTarget === b.cutoffTarget &&
    a.remindEnabled === b.remindEnabled &&
    a.remindDaysBefore === b.remindDaysBefore &&
    a.overdueRemindEnabled === b.overdueRemindEnabled &&
    a.attendanceIncidentThreshold === b.attendanceIncidentThreshold &&
    a.retroactiveApprovalMaxDays === b.retroactiveApprovalMaxDays
  );
}

function validateAndParseTimesheetCutoff(
  form: TimesheetCutoffFormState,
):
  | { ok: true; payload: UpdateTimesheetCutoffSettingsPayload }
  | { ok: false; error: string } {
  const cutoffDayRaw = form.cutoffDay.trim();
  const cutoffDay = Number(cutoffDayRaw);
  if (
    !cutoffDayRaw ||
    !Number.isInteger(cutoffDay) ||
    cutoffDay < 1 ||
    cutoffDay > 28
  ) {
    return {
      ok: false,
      error: "Ngày chốt công hàng tháng phải là số nguyên từ 1 đến 28.",
    };
  }

  const remindDaysRaw = form.remindDaysBefore.trim();
  let parsedRemindDays: number | undefined;
  if (form.remindEnabled) {
    const remindDays = Number(remindDaysRaw);
    if (
      !remindDaysRaw ||
      !Number.isInteger(remindDays) ||
      remindDays < 0 ||
      remindDays > 14
    ) {
      return {
        ok: false,
        error: "Số ngày nhắc trước hạn phải là số nguyên từ 0 đến 14 ngày.",
      };
    }
    parsedRemindDays = remindDays;
  } else if (remindDaysRaw) {
    const remindDays = Number(remindDaysRaw);
    if (!Number.isInteger(remindDays) || remindDays < 0 || remindDays > 14) {
      return {
        ok: false,
        error: "Số ngày nhắc trước hạn phải là số nguyên từ 0 đến 14 ngày.",
      };
    }
    parsedRemindDays = remindDays;
  }

  const incidentThresholdRaw = form.attendanceIncidentThreshold.trim();
  const attendanceIncidentThreshold = Number(incidentThresholdRaw);
  if (
    !incidentThresholdRaw ||
    !Number.isInteger(attendanceIncidentThreshold) ||
    attendanceIncidentThreshold < 1 ||
    attendanceIncidentThreshold > 20
  ) {
    return {
      ok: false,
      error: "Ngưỡng sự cố chấm công phải là số nguyên từ 1 đến 20 lần.",
    };
  }

  const retroactiveDaysRaw = form.retroactiveApprovalMaxDays.trim();
  const retroactiveApprovalMaxDays = Number(retroactiveDaysRaw);
  if (
    !retroactiveDaysRaw ||
    !Number.isInteger(retroactiveApprovalMaxDays) ||
    retroactiveApprovalMaxDays < 0 ||
    retroactiveApprovalMaxDays > 365
  ) {
    return {
      ok: false,
      error:
        "Hạn gửi đơn chỉnh công quá khứ phải là số nguyên từ 0 đến 365 ngày.",
    };
  }

  return {
    ok: true,
    payload: {
      cutoffDay,
      cutoffTarget: form.cutoffTarget,
      remindEnabled: form.remindEnabled,
      ...(parsedRemindDays !== undefined
        ? { remindDaysBefore: parsedRemindDays }
        : {}),
      overdueRemindEnabled: form.overdueRemindEnabled,
      attendanceIncidentThreshold,
      retroactiveApprovalMaxDays,
    },
  };
}

export function TimesheetCutoffSettingsSection({
  canRead,
  canUpdate,
  registerForm,
}: {
  canRead: boolean;
  canUpdate: boolean;
  registerForm: RegisterSettingsForm;
}) {
  const cutoffQuery = useTimesheetCutoffSettings(canRead);
  const updateCutoff = useUpdateTimesheetCutoffSettings();

  const [form, setForm] = useState<TimesheetCutoffFormState>(
    DEFAULT_TIMESHEET_CUTOFF_FORM,
  );
  const [savedForm, setSavedForm] = useState<TimesheetCutoffFormState>(
    DEFAULT_TIMESHEET_CUTOFF_FORM,
  );
  const [validationError, setValidationError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!cutoffQuery.data) return;
    const next = toTimesheetCutoffForm(cutoffQuery.data);
    setForm(next);
    setSavedForm(next);
    setValidationError("");
    setSavedAt(formatTimeHHMM(cutoffQuery.data.updatedAt));
  }, [cutoffQuery.data]);

  const isDirty = useMemo(
    () => !isTimesheetCutoffEqual(form, savedForm),
    [form, savedForm],
  );

  const formRef = useRef(form);
  formRef.current = form;

  const handleSave = useCallback(() => {
    if (!canUpdate || cutoffQuery.isLoading || updateCutoff.isPending) return;
    const check = validateAndParseTimesheetCutoff(formRef.current);
    if (!check.ok) {
      setValidationError(check.error);
      toast.error(check.error);
      return;
    }

    setValidationError("");
    updateCutoff.mutate(check.payload, {
      onSuccess: (updated) => {
        const next = toTimesheetCutoffForm(updated);
        setForm(next);
        setSavedForm(next);
        setSavedAt(formatTimeHHMM(new Date()));
        toast.success("Đã lưu cài đặt chốt công.");
      },
      onError: (error) => {
        const msg = extractApiErrorMessage(
          error,
          "Không thể lưu cài đặt chốt công.",
        );
        setValidationError(msg);
        toast.error(msg);
      },
    });
  }, [canUpdate, cutoffQuery.isLoading, updateCutoff]);

  const handleReset = useCallback(() => {
    setForm(savedForm);
    setValidationError("");
  }, [savedForm]);

  const isForbidden = getSettingsErrorStatus(cutoffQuery.error) === 403;
  const isError = cutoffQuery.isError && !isForbidden;

  useEffect(() => {
    registerForm({
      hasSaveBar: canUpdate && !isError && !isForbidden,
      isDirty: canUpdate && isDirty,
      isSaving: updateCutoff.isPending,
      savedAt,
      save: handleSave,
      reset: handleReset,
    });
  }, [
    canUpdate,
    handleReset,
    handleSave,
    isDirty,
    isError,
    isForbidden,
    registerForm,
    savedAt,
    updateCutoff.isPending,
  ]);

  if (isForbidden || isError) {
    return (
      <div className="rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
        Không thể tải cài đặt chốt công. Hãy kiểm tra quyền truy cập của tài
        khoản.
      </div>
    );
  }

  const disabled = !canUpdate || cutoffQuery.isLoading;
  const parsedDay = Number(form.cutoffDay.trim());
  const isDayValid =
    form.cutoffDay.trim() !== "" &&
    Number.isInteger(parsedDay) &&
    parsedDay >= 1 &&
    parsedDay <= 28;
  const previewDate = isDayValid
    ? `${String(parsedDay).padStart(2, "0")}/${form.cutoffTarget === "NEXT_MONTH" ? "12" : "11"}`
    : null;
  const effectiveTimezone = cutoffQuery.data?.timezone || "Asia/Ho_Chi_Minh";
  const parsedIncidentThreshold = Number(
    form.attendanceIncidentThreshold.trim(),
  );
  const isIncidentThresholdValid =
    form.attendanceIncidentThreshold.trim() !== "" &&
    Number.isInteger(parsedIncidentThreshold) &&
    parsedIncidentThreshold >= 1 &&
    parsedIncidentThreshold <= 20;
  const parsedRetroactiveDays = Number(form.retroactiveApprovalMaxDays.trim());
  const isRetroactiveDaysValid =
    form.retroactiveApprovalMaxDays.trim() !== "" &&
    Number.isInteger(parsedRetroactiveDays) &&
    parsedRetroactiveDays >= 0 &&
    parsedRetroactiveDays <= 365;

  const updateField = (patch: Partial<TimesheetCutoffFormState>) => {
    setValidationError("");
    setForm((prev) => ({ ...prev, ...patch }));
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        handleSave();
      }}
      className="space-y-4"
    >
      {validationError ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
        >
          {validationError}
        </div>
      ) : null}

      <fieldset disabled={disabled} className="min-w-0 space-y-4">
        {/* Card 1 — Lịch hạn chốt công */}
        <SettingsCard
          title="Lịch hạn chốt công"
          subtitle="Thiết lập ngày hạn chốt bảng công hàng tháng và tháng áp dụng hạn chốt."
        >
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <SettingsField
                label="Ngày chốt công hàng tháng"
                hint="Số nguyên từ 1 đến 28 để hợp lệ cho mọi tháng trong năm."
              >
                <Input
                  type="number"
                  min={1}
                  max={28}
                  step={1}
                  required
                  value={form.cutoffDay}
                  onChange={(event) =>
                    updateField({ cutoffDay: event.target.value })
                  }
                />
              </SettingsField>

              <SettingsField
                label="Tháng áp dụng hạn chốt"
                hint="Chọn chốt trong cùng tháng làm việc hay sang tháng kế tiếp."
              >
                <Select
                  value={form.cutoffTarget}
                  onChange={(event) =>
                    updateField({
                      cutoffTarget: event.target.value as CutoffMonthTarget,
                    })
                  }
                >
                  {TIMESHEET_CUTOFF_TARGET_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </SettingsField>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-canvas/60 px-3.5 py-2.5 text-xs text-ink-muted sm:text-sm">
              <div className="flex items-start gap-2">
                <CalendarClock
                  className="mt-0.5 size-4 shrink-0 text-purple-600"
                  aria-hidden="true"
                />
                <span>
                  {previewDate ? (
                    <>
                      Ví dụ: Kỳ công tháng 11 có hạn chốt vào ngày{" "}
                      <strong className="text-ink">{previewDate}</strong> (
                      {form.cutoffTarget === "NEXT_MONTH"
                        ? "Tháng kế tiếp"
                        : "Cùng tháng"}
                      ).
                    </>
                  ) : (
                    "Nhập ngày chốt công hợp lệ từ 1 đến 28 để xem ví dụ minh họa."
                  )}
                </span>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs font-medium text-ink">
                <Globe2 className="size-3.5 text-ink-subtle" aria-hidden="true" />
                Múi giờ: {effectiveTimezone}
              </span>
            </div>
          </div>
        </SettingsCard>

        {/* Card 2 — Thông báo nhắc hạn */}
        <SettingsCard
          title="Thông báo nhắc hạn"
          subtitle="Cấu hình nhắc việc tự động trước hạn chốt và khi quá hạn chưa chốt bảng công."
        >
          <div className="space-y-4">
            <SettingsSwitchRow
              label="Nhắc trước hạn chốt"
              description="Gửi thông báo nhắc HR và quản lý trước khi đến ngày chốt công."
              checked={form.remindEnabled}
              disabled={disabled}
              onCheckedChange={(checked) =>
                updateField({ remindEnabled: checked })
              }
            />

            <SettingsField
              label="Số ngày nhắc trước"
              hint={
                form.remindEnabled
                  ? "Số nguyên từ 0 đến 14 ngày (0 = nhắc đúng ngày chốt)."
                  : "Bật Nhắc trước hạn chốt để điều chỉnh số ngày nhắc."
              }
            >
              <Input
                type="number"
                min={0}
                max={14}
                step={1}
                disabled={disabled || !form.remindEnabled}
                className="sm:max-w-xs"
                value={form.remindDaysBefore}
                onChange={(event) =>
                  updateField({ remindDaysBefore: event.target.value })
                }
              />
            </SettingsField>

            <SettingsSwitchRow
              label="Nhắc khi quá hạn chốt"
              description="Gửi thông báo nhắc nếu đã qua ngày chốt mà kỳ công vẫn chưa được chốt."
              checked={form.overdueRemindEnabled}
              disabled={disabled}
              onCheckedChange={(checked) =>
                updateField({ overdueRemindEnabled: checked })
              }
            />

            <div className="flex items-start gap-2.5 rounded-xl border border-cyan-200 bg-accent-cyan/15 px-3.5 py-2.5 text-xs text-cyan-950 sm:text-sm">
              <Info className="mt-0.5 size-4 shrink-0 text-cyan-700" aria-hidden="true" />
              <span>
                Quá hạn chỉ gửi thông báo nhắc HR và quản lý, hệ thống không tự
                động khóa kỳ công.
              </span>
            </div>
          </div>
        </SettingsCard>

        {/* Card 3 — Sự cố chấm công & hạn gửi đơn quá khứ */}
        <SettingsCard
          title="Sự cố chấm công & hạn gửi đơn quá khứ"
          subtitle="Cấu hình ngưỡng lỗi chấm công liên tiếp để gợi ý mở đơn và giới hạn gửi đơn chỉnh công cho ngày quá khứ."
        >
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <SettingsField
                label="Ngưỡng sự cố chấm công (lần)"
                hint="Số lần lỗi chấm công liên tiếp (1–20, mặc định 3) để gợi ý mở đơn Xin duyệt công."
              >
                <Input
                  type="number"
                  min={1}
                  max={20}
                  step={1}
                  required
                  value={form.attendanceIncidentThreshold}
                  onChange={(event) =>
                    updateField({
                      attendanceIncidentThreshold: event.target.value,
                    })
                  }
                />
              </SettingsField>

              <SettingsField
                label="Hạn gửi đơn chỉnh công quá khứ (ngày)"
                hint="0 = không giới hạn số ngày quá khứ khi kỳ công chưa khóa (0–365 ngày). Không chặn đơn tương lai hoặc quản trị nộp hộ."
              >
                <Input
                  type="number"
                  min={0}
                  max={365}
                  step={1}
                  required
                  value={form.retroactiveApprovalMaxDays}
                  onChange={(event) =>
                    updateField({
                      retroactiveApprovalMaxDays: event.target.value,
                    })
                  }
                />
              </SettingsField>
            </div>

            <div className="flex items-start gap-2.5 rounded-xl border border-border/80 bg-canvas/60 px-3.5 py-2.5 text-xs text-ink-muted sm:text-sm">
              <Info
                className="mt-0.5 size-4 shrink-0 text-purple-600"
                aria-hidden="true"
              />
              <span>
                {isIncidentThresholdValid ? (
                  <>
                    Gợi ý mở đơn Xin duyệt công sau{" "}
                    <strong className="text-ink">
                      {parsedIncidentThreshold} lần
                    </strong>{" "}
                    lỗi liên tiếp.{" "}
                  </>
                ) : null}
                {isRetroactiveDaysValid
                  ? parsedRetroactiveDays === 0
                    ? "Không giới hạn số ngày quá khứ khi gửi đơn (miễn kỳ công chưa khóa)."
                    : `Nhân viên chỉ được tự gửi đơn cho ngày quá khứ trong vòng ${parsedRetroactiveDays} ngày gần nhất; đơn ngày tương lai và quản trị nộp hộ không bị chặn.`
                  : "Nhập giá trị hợp lệ từ 0 đến 365 ngày để xem quy tắc áp dụng."}
              </span>
            </div>
          </div>
        </SettingsCard>
      </fieldset>
    </form>
  );
}
