"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  WORK_ROUNDING_STEPS,
  type AttendanceRuleBranchDto,
  type AttendanceRulesResponse,
  type GraceExcessRule,
  type GracePeriodMode,
  type PayrollRoundingMode,
  type UpdateAttendanceRuleBranchPayload,
  type UpdateAttendanceRulesPayload,
  type WorkRoundingStepMinutes,
  type WorkUnitMode,
  extractSettingsError,
  useAttendanceRules,
  useUpdateAttendanceRules,
} from "./api";
import {
  SettingsCard,
  SettingsField,
  SettingsSwitchRow,
  formatTimeHHMM,
  type RegisterSettingsForm,
} from "./ui";

type BranchKey = "fullTime" | "partTime";

interface BranchFormState {
  workUnitMode: WorkUnitMode;
  standardHoursPerDay: string;
  minBillableMinutesPerShift: string;
  graceMode: GracePeriodMode;
  graceExcessRule: GraceExcessRule;
  lateGraceMinutesPerShift: string;
  earlyLeaveGraceMinutesPerShift: string;
  monthlyGracePoolMinutes: string;
  monthlyGraceIncludesEarlyLeave: boolean;
  workRoundingStepMinutes: WorkRoundingStepMinutes;
  workRoundingMode: PayrollRoundingMode;
  overtimeTriggerMinutes: string;
}

interface AttendanceRulesFormState {
  fullTime: BranchFormState;
  partTime: BranchFormState;
  rosterAutoGenerateEnabled: boolean;
  rosterGenerationDay: string;
}

function toBranchForm(dto: AttendanceRuleBranchDto): BranchFormState {
  return {
    workUnitMode: dto.workUnitMode,
    standardHoursPerDay: String(dto.standardHoursPerDay),
    minBillableMinutesPerShift: String(dto.minBillableMinutesPerShift),
    graceMode: dto.graceMode,
    graceExcessRule: dto.graceExcessRule,
    lateGraceMinutesPerShift: String(dto.lateGraceMinutesPerShift),
    earlyLeaveGraceMinutesPerShift: String(dto.earlyLeaveGraceMinutesPerShift),
    monthlyGracePoolMinutes: String(dto.monthlyGracePoolMinutes),
    monthlyGraceIncludesEarlyLeave: dto.monthlyGraceIncludesEarlyLeave,
    workRoundingStepMinutes: dto.workRoundingStepMinutes,
    workRoundingMode: dto.workRoundingMode,
    overtimeTriggerMinutes: String(dto.overtimeTriggerMinutes),
  };
}

function toRulesForm(data: AttendanceRulesResponse): AttendanceRulesFormState {
  return {
    fullTime: toBranchForm(data.fullTime),
    partTime: toBranchForm(data.partTime),
    rosterAutoGenerateEnabled: data.rosterAutoGenerateEnabled,
    rosterGenerationDay: String(data.rosterGenerationDay),
  };
}

const DEFAULT_FULL_TIME_BRANCH: BranchFormState = {
  workUnitMode: "DAILY",
  standardHoursPerDay: "5",
  minBillableMinutesPerShift: "0",
  graceMode: "PER_SHIFT",
  graceExcessRule: "EXCESS_ONLY",
  lateGraceMinutesPerShift: "0",
  earlyLeaveGraceMinutesPerShift: "0",
  monthlyGracePoolMinutes: "0",
  monthlyGraceIncludesEarlyLeave: true,
  workRoundingStepMinutes: 0,
  workRoundingMode: "NEAREST",
  overtimeTriggerMinutes: "15",
};

const DEFAULT_PART_TIME_BRANCH: BranchFormState = {
  workUnitMode: "HOURLY",
  standardHoursPerDay: "4",
  minBillableMinutesPerShift: "0",
  graceMode: "PER_SHIFT",
  graceExcessRule: "EXCESS_ONLY",
  lateGraceMinutesPerShift: "0",
  earlyLeaveGraceMinutesPerShift: "0",
  monthlyGracePoolMinutes: "0",
  monthlyGraceIncludesEarlyLeave: true,
  workRoundingStepMinutes: 0,
  workRoundingMode: "NEAREST",
  overtimeTriggerMinutes: "15",
};

const DEFAULT_RULES_FORM: AttendanceRulesFormState = {
  fullTime: DEFAULT_FULL_TIME_BRANCH,
  partTime: DEFAULT_PART_TIME_BRANCH,
  rosterAutoGenerateEnabled: true,
  rosterGenerationDay: "20",
};

function isBranchEqual(a: BranchFormState, b: BranchFormState): boolean {
  return (
    a.workUnitMode === b.workUnitMode &&
    a.standardHoursPerDay === b.standardHoursPerDay &&
    a.minBillableMinutesPerShift === b.minBillableMinutesPerShift &&
    a.graceMode === b.graceMode &&
    a.graceExcessRule === b.graceExcessRule &&
    a.lateGraceMinutesPerShift === b.lateGraceMinutesPerShift &&
    a.earlyLeaveGraceMinutesPerShift === b.earlyLeaveGraceMinutesPerShift &&
    a.monthlyGracePoolMinutes === b.monthlyGracePoolMinutes &&
    a.monthlyGraceIncludesEarlyLeave === b.monthlyGraceIncludesEarlyLeave &&
    a.workRoundingStepMinutes === b.workRoundingStepMinutes &&
    a.workRoundingMode === b.workRoundingMode &&
    a.overtimeTriggerMinutes === b.overtimeTriggerMinutes
  );
}

function validateAndParseBranch(
  branch: BranchFormState,
  branchLabel: string,
): { ok: true; payload: UpdateAttendanceRuleBranchPayload } | { ok: false; error: string } {
  const standardHoursPerDay = Number(branch.standardHoursPerDay);
  if (
    !Number.isFinite(standardHoursPerDay) ||
    standardHoursPerDay < 0.5 ||
    standardHoursPerDay > 24
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Giờ chuẩn mỗi ngày công phải từ 0.5 đến 24 giờ.`,
    };
  }

  const minBillableMinutesPerShift = Number(branch.minBillableMinutesPerShift);
  if (
    !Number.isInteger(minBillableMinutesPerShift) ||
    minBillableMinutesPerShift < 0 ||
    minBillableMinutesPerShift > 480
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Phút tối thiểu tính công mỗi ca phải là số nguyên từ 0 đến 480.`,
    };
  }

  const overtimeTriggerMinutes = Number(branch.overtimeTriggerMinutes);
  if (
    !Number.isInteger(overtimeTriggerMinutes) ||
    overtimeTriggerMinutes < 0 ||
    overtimeTriggerMinutes > 240
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Ngưỡng bắt đầu tính tăng ca phải là số nguyên từ 0 đến 240 phút.`,
    };
  }

  const lateGraceMinutesPerShift = Number(branch.lateGraceMinutesPerShift);
  if (
    !Number.isInteger(lateGraceMinutesPerShift) ||
    lateGraceMinutesPerShift < 0 ||
    lateGraceMinutesPerShift > 120
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Ân hạn đi muộn (phút/ca) phải là số nguyên từ 0 đến 120.`,
    };
  }

  const earlyLeaveGraceMinutesPerShift = Number(
    branch.earlyLeaveGraceMinutesPerShift,
  );
  if (
    !Number.isInteger(earlyLeaveGraceMinutesPerShift) ||
    earlyLeaveGraceMinutesPerShift < 0 ||
    earlyLeaveGraceMinutesPerShift > 120
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Ân hạn về sớm (phút/ca) phải là số nguyên từ 0 đến 120.`,
    };
  }

  const monthlyGracePoolMinutes = Number(branch.monthlyGracePoolMinutes);
  if (
    !Number.isInteger(monthlyGracePoolMinutes) ||
    monthlyGracePoolMinutes < 0 ||
    monthlyGracePoolMinutes > 1440
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Quỹ ân hạn tháng phải là số nguyên từ 0 đến 1440 phút.`,
    };
  }

  return {
    ok: true,
    payload: {
      workUnitMode: branch.workUnitMode,
      standardHoursPerDay,
      minBillableMinutesPerShift,
      graceMode: branch.graceMode,
      graceExcessRule: branch.graceExcessRule,
      lateGraceMinutesPerShift,
      earlyLeaveGraceMinutesPerShift,
      monthlyGracePoolMinutes,
      monthlyGraceIncludesEarlyLeave: branch.monthlyGraceIncludesEarlyLeave,
      workRoundingStepMinutes: branch.workRoundingStepMinutes,
      workRoundingMode: branch.workRoundingMode,
      overtimeTriggerMinutes,
    },
  };
}

export function AttendanceRulesSettingsSection({
  canRead,
  canUpdate,
  registerForm,
}: {
  canRead: boolean;
  canUpdate: boolean;
  registerForm: RegisterSettingsForm;
}) {
  const rulesQuery = useAttendanceRules(canRead);
  const updateRules = useUpdateAttendanceRules();

  const [activeBranch, setActiveBranch] = useState<BranchKey>("fullTime");
  const [form, setForm] = useState<AttendanceRulesFormState>(DEFAULT_RULES_FORM);
  const [savedForm, setSavedForm] =
    useState<AttendanceRulesFormState>(DEFAULT_RULES_FORM);
  const [validationError, setValidationError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!rulesQuery.data) return;
    const next = toRulesForm(rulesQuery.data);
    setForm(next);
    setSavedForm(next);
    setValidationError("");
  }, [rulesQuery.data]);

  const fullTimeDirty = useMemo(
    () => !isBranchEqual(form.fullTime, savedForm.fullTime),
    [form.fullTime, savedForm.fullTime],
  );
  const partTimeDirty = useMemo(
    () => !isBranchEqual(form.partTime, savedForm.partTime),
    [form.partTime, savedForm.partTime],
  );
  const rosterDirty =
    form.rosterAutoGenerateEnabled !== savedForm.rosterAutoGenerateEnabled ||
    form.rosterGenerationDay !== savedForm.rosterGenerationDay;

  const isDirty = fullTimeDirty || partTimeDirty || rosterDirty;

  const formRef = useRef(form);
  formRef.current = form;

  const handleSave = useCallback(() => {
    if (!canUpdate || rulesQuery.isLoading || updateRules.isPending) return;
    const current = formRef.current;

    const fullTimeCheck = validateAndParseBranch(current.fullTime, "Full-time");
    if (!fullTimeCheck.ok) {
      setValidationError(fullTimeCheck.error);
      setActiveBranch("fullTime");
      toast.error(fullTimeCheck.error);
      return;
    }

    const partTimeCheck = validateAndParseBranch(current.partTime, "Part-time");
    if (!partTimeCheck.ok) {
      setValidationError(partTimeCheck.error);
      setActiveBranch("partTime");
      toast.error(partTimeCheck.error);
      return;
    }

    const rosterGenerationDay = Number(current.rosterGenerationDay);
    if (
      !Number.isInteger(rosterGenerationDay) ||
      rosterGenerationDay < 1 ||
      rosterGenerationDay > 28
    ) {
      const msg = "Ngày sinh lịch trong tháng phải là số nguyên từ 1 đến 28.";
      setValidationError(msg);
      toast.error(msg);
      return;
    }

    setValidationError("");
    const payload: UpdateAttendanceRulesPayload = {
      fullTime: fullTimeCheck.payload,
      partTime: partTimeCheck.payload,
      rosterAutoGenerateEnabled: current.rosterAutoGenerateEnabled,
      rosterGenerationDay,
    };

    updateRules.mutate(payload, {
      onSuccess: (updated) => {
        const next = toRulesForm(updated);
        setForm(next);
        setSavedForm(next);
        setSavedAt(formatTimeHHMM(new Date()));
        toast.success("Đã lưu quy tắc công.");
      },
      onError: (error) => {
        const msg = extractSettingsError(error, "Không thể lưu quy tắc công.");
        setValidationError(msg);
        toast.error(msg);
      },
    });
  }, [canUpdate, rulesQuery.isLoading, updateRules]);

  const handleReset = useCallback(() => {
    setForm(savedForm);
    setValidationError("");
  }, [savedForm]);

  useEffect(() => {
    registerForm({
      hasSaveBar: canUpdate && !rulesQuery.isError,
      isDirty: canUpdate && isDirty,
      isSaving: updateRules.isPending,
      savedAt,
      save: handleSave,
      reset: handleReset,
    });
  }, [
    canUpdate,
    handleReset,
    handleSave,
    isDirty,
    registerForm,
    rulesQuery.isError,
    savedAt,
    updateRules.isPending,
  ]);

  if (rulesQuery.isError) {
    return (
      <div className="rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
        Không thể tải cấu hình quy tắc công. Hãy kiểm tra quyền truy cập của tài
        khoản.
      </div>
    );
  }

  const disabled = !canUpdate || rulesQuery.isLoading;
  const branch = form[activeBranch];
  const derivedUnitLabel = branch.workUnitMode === "DAILY" ? "ngày" : "giờ";
  const isRoundingDisabled = branch.workRoundingStepMinutes === 0;

  const updateActiveBranch = (patch: Partial<BranchFormState>) => {
    setValidationError("");
    setForm((prev) => ({
      ...prev,
      [activeBranch]: {
        ...prev[activeBranch],
        ...patch,
      },
    }));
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
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 sm:text-sm"
        >
          {validationError}
        </div>
      ) : null}

      {/* Branch Switcher (kept outside disabled fieldset so read-only users can inspect both tabs) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-card p-3 shadow-card sm:px-4">
        <div
          role="tablist"
          aria-label="Chọn nhánh nhân viên"
          className="inline-flex w-full flex-wrap gap-1 rounded-xl border border-border bg-canvas p-1 sm:w-auto"
        >
          {(
            [
              {
                key: "fullTime" as const,
                label: "Full-time (Ngày công)",
                dirty: fullTimeDirty,
              },
              {
                key: "partTime" as const,
                label: "Part-time (Theo giờ)",
                dirty: partTimeDirty,
              },
            ] as const
          ).map((tab) => {
            const active = activeBranch === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveBranch(tab.key)}
                className={cn(
                  "inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors sm:flex-initial",
                  active
                    ? "bg-card text-ink shadow-sm"
                    : "text-ink-muted hover:text-ink",
                )}
              >
                <span>{tab.label}</span>
                {tab.dirty ? (
                  <span
                    title="Nhánh này có thay đổi chưa lưu"
                    className="size-2 shrink-0 rounded-full bg-amber-500"
                  />
                ) : null}
              </button>
            );
          })}
        </div>

        <span className="text-xs text-ink-muted">
          Hai nhánh lưu chung khi bấm <strong className="text-ink">Lưu</strong>.
        </span>
      </div>

      <fieldset disabled={disabled} className="min-w-0 space-y-4">
        {/* Card 1 — Quy đổi công & giờ chuẩn */}
        <SettingsCard
          title="Quy đổi công & giờ chuẩn"
          subtitle={`Áp dụng cho nhân viên ${activeBranch === "fullTime" ? "Full-time" : "Part-time"}.`}
          badge={
            <Badge tone="purple">Đơn vị: {derivedUnitLabel}</Badge>
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <SettingsField
              label="Đơn vị công"
              hint={`Nhãn hiển thị tự động trên bảng công & phiếu lương: "${derivedUnitLabel}".`}
            >
              <Select
                value={branch.workUnitMode}
                onChange={(event) =>
                  updateActiveBranch({
                    workUnitMode: event.target.value as WorkUnitMode,
                  })
                }
              >
                <option value="DAILY">Theo ngày công (ngày)</option>
                <option value="HOURLY">Theo giờ (giờ)</option>
              </Select>
            </SettingsField>

            <SettingsField
              label="Giờ chuẩn mỗi ngày công"
              hint="Từ 0.5 đến 24 giờ."
            >
              <Input
                type="number"
                step="0.5"
                min={0.5}
                max={24}
                required
                value={branch.standardHoursPerDay}
                onChange={(event) =>
                  updateActiveBranch({
                    standardHoursPerDay: event.target.value,
                  })
                }
              />
            </SettingsField>

            <SettingsField
              label="Phút tối thiểu tính công mỗi ca"
              hint="Ca làm ngắn hơn số phút này không tính công (0–480 phút)."
            >
              <Input
                type="number"
                step={1}
                min={0}
                max={480}
                required
                value={branch.minBillableMinutesPerShift}
                onChange={(event) =>
                  updateActiveBranch({
                    minBillableMinutesPerShift: event.target.value,
                  })
                }
              />
            </SettingsField>

            <SettingsField
              label="Ngưỡng bắt đầu tính tăng ca (phút)"
              hint="Số phút làm thêm tối thiểu sau ca để ghi nhận tăng ca (0–240 phút)."
            >
              <Input
                type="number"
                step={1}
                min={0}
                max={240}
                required
                value={branch.overtimeTriggerMinutes}
                onChange={(event) =>
                  updateActiveBranch({
                    overtimeTriggerMinutes: event.target.value,
                  })
                }
              />
            </SettingsField>
          </div>
        </SettingsCard>

        {/* Card 2 — Ân hạn đi muộn / về sớm */}
        <SettingsCard
          title="Ân hạn đi muộn / về sớm"
          subtitle="Chọn cơ chế miễn phạt theo từng ca làm hoặc dùng quỹ phút lũy kế trong tháng."
        >
          <div className="space-y-4">
            <div className="space-y-2">
              <p className="text-sm font-medium text-ink">Chế độ ân hạn</p>
              <div
                role="radiogroup"
                aria-label="Chế độ ân hạn"
                className="grid gap-2.5 sm:grid-cols-2"
              >
                {(
                  [
                    {
                      value: "PER_SHIFT" as const,
                      title: "Theo từng ca",
                      description:
                        "Áp dụng số phút ân hạn riêng cho từng ca đi muộn hoặc về sớm.",
                    },
                    {
                      value: "MONTHLY_POOL" as const,
                      title: "Theo tổng tháng",
                      description:
                        "Trừ dần vào quỹ phút ân hạn chung tính lũy kế từ đầu tháng.",
                    },
                  ] as const
                ).map((opt) => {
                  const selected = branch.graceMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={disabled}
                      onClick={() => updateActiveBranch({ graceMode: opt.value })}
                      className={cn(
                        "flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-70",
                        selected
                          ? "border-purple-600 bg-accent-purple/10 text-ink ring-1 ring-purple-600/30"
                          : "border-border bg-canvas/40 text-ink-muted hover:bg-canvas hover:text-ink",
                      )}
                    >
                      <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                        <span
                          className={cn(
                            "inline-flex size-4 items-center justify-center rounded-full border",
                            selected
                              ? "border-purple-600 bg-purple-600"
                              : "border-border bg-card",
                          )}
                        >
                          {selected ? (
                            <span className="size-1.5 rounded-full bg-white" />
                          ) : null}
                        </span>
                        {opt.title}
                      </span>
                      <span className="mt-1 pl-6 text-xs text-ink-muted">
                        {opt.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {branch.graceMode === "PER_SHIFT" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <SettingsField
                  label="Ân hạn đi muộn (phút/ca)"
                  hint="Số phút đi muộn miễn phạt mỗi ca (0–120 phút)."
                >
                  <Input
                    type="number"
                    step={1}
                    min={0}
                    max={120}
                    required
                    value={branch.lateGraceMinutesPerShift}
                    onChange={(event) =>
                      updateActiveBranch({
                        lateGraceMinutesPerShift: event.target.value,
                      })
                    }
                  />
                </SettingsField>

                <SettingsField
                  label="Ân hạn về sớm (phút/ca)"
                  hint="Số phút về sớm miễn phạt mỗi ca (0–120 phút)."
                >
                  <Input
                    type="number"
                    step={1}
                    min={0}
                    max={120}
                    required
                    value={branch.earlyLeaveGraceMinutesPerShift}
                    onChange={(event) =>
                      updateActiveBranch({
                        earlyLeaveGraceMinutesPerShift: event.target.value,
                      })
                    }
                  />
                </SettingsField>
              </div>
            ) : (
              <div className="space-y-3">
                <SettingsField
                  label="Quỹ ân hạn tháng (phút)"
                  hint="Tổng số phút miễn phạt lũy kế mỗi tháng (0–1440 phút)."
                  className="max-w-xs"
                >
                  <Input
                    type="number"
                    step={1}
                    min={0}
                    max={1440}
                    required
                    value={branch.monthlyGracePoolMinutes}
                    onChange={(event) =>
                      updateActiveBranch({
                        monthlyGracePoolMinutes: event.target.value,
                      })
                    }
                  />
                </SettingsField>

                <SettingsSwitchRow
                  label="Gộp đi muộn và về sớm"
                  description="Cả phút đi muộn và phút về sớm đều trừ chung vào quỹ ân hạn tháng."
                  checked={branch.monthlyGraceIncludesEarlyLeave}
                  disabled={disabled}
                  onCheckedChange={(checked) =>
                    updateActiveBranch({
                      monthlyGraceIncludesEarlyLeave: checked,
                    })
                  }
                />
              </div>
            )}

            <div className="space-y-2 border-t border-border/80 pt-4">
              <p className="text-sm font-medium text-ink">
                Quy tắc khi vượt ân hạn
              </p>
              <div
                role="radiogroup"
                aria-label="Quy tắc khi vượt ân hạn"
                className="grid gap-2.5 sm:grid-cols-2"
              >
                {(
                  [
                    {
                      value: "EXCESS_ONLY" as const,
                      title: "Chỉ phạt phần vượt",
                      description:
                        "Chỉ tính phút phạt vượt quá mức ân hạn được hưởng (mặc định).",
                    },
                    {
                      value: "FULL_MINUTES" as const,
                      title: "Phạt toàn bộ phút",
                      description:
                        "Khi vượt quá mức ân hạn sẽ tính phạt toàn bộ số phút muộn/sớm.",
                    },
                  ] as const
                ).map((opt) => {
                  const selected = branch.graceExcessRule === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={disabled}
                      onClick={() =>
                        updateActiveBranch({ graceExcessRule: opt.value })
                      }
                      className={cn(
                        "flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-70",
                        selected
                          ? "border-ink bg-canvas text-ink ring-1 ring-ink/15"
                          : "border-border bg-card text-ink-muted hover:bg-canvas/60 hover:text-ink",
                      )}
                    >
                      <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                        <span
                          className={cn(
                            "inline-flex size-4 items-center justify-center rounded-full border",
                            selected
                              ? "border-ink bg-ink"
                              : "border-border bg-card",
                          )}
                        >
                          {selected ? (
                            <span className="size-1.5 rounded-full bg-white" />
                          ) : null}
                        </span>
                        {opt.title}
                      </span>
                      <span className="mt-1 pl-6 text-xs text-ink-muted">
                        {opt.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </SettingsCard>

        {/* Card 3 — Làm tròn giờ công */}
        <SettingsCard
          title="Làm tròn giờ công"
          subtitle="Làm tròn số phút làm việc trong ca chuẩn trước khi quy đổi sang giờ công."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <SettingsField label="Bước làm tròn">
              <Select
                value={String(branch.workRoundingStepMinutes)}
                onChange={(event) =>
                  updateActiveBranch({
                    workRoundingStepMinutes: Number(
                      event.target.value,
                    ) as WorkRoundingStepMinutes,
                  })
                }
              >
                {WORK_ROUNDING_STEPS.map((step) => (
                  <option key={step} value={String(step)}>
                    {step === 0 ? "Không làm tròn" : `${step} phút`}
                  </option>
                ))}
              </Select>
            </SettingsField>

            <SettingsField
              label="Kiểu làm tròn"
              hint={
                isRoundingDisabled
                  ? "Đang tắt làm tròn giờ công; chọn bước phút để bật kiểu làm tròn."
                  : "Áp dụng theo bước làm tròn đã chọn."
              }
            >
              <Select
                disabled={disabled || isRoundingDisabled}
                value={branch.workRoundingMode}
                onChange={(event) =>
                  updateActiveBranch({
                    workRoundingMode: event.target.value as PayrollRoundingMode,
                  })
                }
              >
                <option value="NEAREST">Gần nhất</option>
                <option value="DOWN">Làm tròn xuống</option>
                <option value="UP">Làm tròn lên</option>
              </Select>
            </SettingsField>
          </div>
        </SettingsCard>

        {/* Card 4 — Sinh lịch làm việc tự động (chung cả 2 nhánh) */}
        <SettingsCard
          title="Sinh lịch làm việc tự động"
          subtitle="Áp dụng chung cho cả nhân viên Full-time và Part-time."
        >
          <div className="space-y-3">
            <SettingsSwitchRow
              label="Tự sinh lịch tháng kế tiếp"
              description="Hệ thống tự động chuẩn bị lịch làm việc tháng sau vào ngày đã chọn."
              checked={form.rosterAutoGenerateEnabled}
              disabled={disabled}
              onCheckedChange={(checked) =>
                setForm((prev) => ({
                  ...prev,
                  rosterAutoGenerateEnabled: checked,
                }))
              }
            />

            <SettingsField
              label="Ngày sinh lịch trong tháng"
              hint="Chọn ngày chạy hàng tháng từ 1 đến 28."
              className="max-w-xs"
            >
              <Input
                type="number"
                step={1}
                min={1}
                max={28}
                required
                disabled={disabled || !form.rosterAutoGenerateEnabled}
                value={form.rosterGenerationDay}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    rosterGenerationDay: event.target.value,
                  }))
                }
              />
            </SettingsField>
          </div>
        </SettingsCard>
      </fieldset>
    </form>
  );
}
