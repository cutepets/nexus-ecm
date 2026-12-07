"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, Globe2, Info } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  CUTOFF_MONTH_TARGET_OPTIONS,
  PAYROLL_ROUNDING_MODE_OPTIONS,
  PENALTY_CALCULATION_MODE_OPTIONS,
  SOCIAL_INSURANCE_BASE_MODE_OPTIONS,
  isForbiddenError,
  type AttendancePenaltiesResponse,
  type AttendancePenaltyBranchDto,
  type CutoffMonthTarget,
  type PayrollCutoffSettingsResponse,
  type PayrollPoliciesResponse,
  type PayrollPolicyBranchDto,
  type PayrollRoundingMode,
  type PenaltyCalculationMode,
  type SocialInsuranceBaseMode,
  type SocialInsuranceBranchDto,
  type SocialInsuranceSettingsResponse,
  type UpdateAttendancePenaltiesPayload,
  type UpdateAttendancePenaltyBranchPayload,
  type UpdatePayrollCutoffSettingsPayload,
  type UpdatePayrollPoliciesPayload,
  type UpdatePayrollPolicyBranchPayload,
  type UpdateSocialInsuranceBranchPayload,
  type UpdateSocialInsuranceSettingsPayload,
  useAttendancePenaltiesSettings,
  usePayrollCalculationSettings,
  usePayrollCutoffSettings,
  usePayrollPolicies,
  useSocialInsuranceSettings,
  useUpdateAttendancePenaltiesSettings,
  useUpdatePayrollCalculationSettings,
  useUpdatePayrollCutoffSettings,
  useUpdatePayrollPolicies,
  useUpdateSocialInsuranceSettings,
} from "@/features/payroll/api";
import { PAYROLL_MESSAGES } from "@/features/payroll/payroll-messages";
import {
  validatePayrollAdvanceLimit,
  validatePayrollAutoConfirmSettings,
} from "@/features/payroll/payslip-stage3c-utils";
import {
  SettingsCard,
  SettingsField,
  SettingsSwitchRow,
  extractApiErrorMessage,
  formatTimeHHMM,
  type RegisterSettingsForm,
} from "./ui";

// ============================================================================
// 1. THAM SỐ LƯƠNG (`payroll-params`)
// ============================================================================

type PayrollBranchKey = "fullTime" | "partTime";

interface PayrollPolicyBranchFormState {
  standardHoursPerDay: string;
  roundingUnit: string;
  roundingMode: PayrollRoundingMode;
  weekdayOtMultiplier: string;
  weekendOtMultiplier: string;
  holidayOtMultiplier: string;
  probationRate: string;
  probationAppliesToAllowances: boolean;
  seniorityAllowancePerYear: string;
  attendanceBonusAmount: string;
  allowedOffDaysPerMonth: string;
  minShiftRatioForAttendanceDay: string;
  minMonthlyHoursForBonus: string;
  noWeekendOffCondition: boolean;
  approvedLeaveOnScheduledWeekendLosesBonus: boolean;
}

interface PayrollPoliciesFormState {
  fullTime: PayrollPolicyBranchFormState;
  partTime: PayrollPolicyBranchFormState;
}

const DEFAULT_FULL_TIME_POLICY: PayrollPolicyBranchFormState = {
  standardHoursPerDay: "5",
  roundingUnit: "1000",
  roundingMode: "NEAREST",
  weekdayOtMultiplier: "1.5",
  weekendOtMultiplier: "2",
  holidayOtMultiplier: "3",
  probationRate: "80",
  probationAppliesToAllowances: true,
  seniorityAllowancePerYear: "0",
  attendanceBonusAmount: "0",
  allowedOffDaysPerMonth: "2",
  minShiftRatioForAttendanceDay: "0.5",
  minMonthlyHoursForBonus: "",
  noWeekendOffCondition: true,
  approvedLeaveOnScheduledWeekendLosesBonus: true,
};

const DEFAULT_PART_TIME_POLICY: PayrollPolicyBranchFormState = {
  standardHoursPerDay: "4",
  roundingUnit: "1000",
  roundingMode: "NEAREST",
  weekdayOtMultiplier: "1.5",
  weekendOtMultiplier: "2",
  holidayOtMultiplier: "3",
  probationRate: "80",
  probationAppliesToAllowances: true,
  seniorityAllowancePerYear: "0",
  attendanceBonusAmount: "0",
  allowedOffDaysPerMonth: "0",
  minShiftRatioForAttendanceDay: "0.5",
  minMonthlyHoursForBonus: "",
  noWeekendOffCondition: true,
  approvedLeaveOnScheduledWeekendLosesBonus: true,
};

const DEFAULT_PAYROLL_POLICIES_FORM: PayrollPoliciesFormState = {
  fullTime: DEFAULT_FULL_TIME_POLICY,
  partTime: DEFAULT_PART_TIME_POLICY,
};

function moneyToInput(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return String(Math.round(value));
}

function toPolicyBranchForm(
  dto: PayrollPolicyBranchDto,
): PayrollPolicyBranchFormState {
  return {
    standardHoursPerDay: String(dto.standardHoursPerDay),
    roundingUnit: moneyToInput(dto.roundingUnit),
    roundingMode: dto.roundingMode,
    weekdayOtMultiplier: String(dto.weekdayOtMultiplier ?? 1.5),
    weekendOtMultiplier: String(dto.weekendOtMultiplier ?? 2),
    holidayOtMultiplier: String(dto.holidayOtMultiplier ?? 3),
    probationRate: String(dto.probationRate),
    probationAppliesToAllowances: dto.probationAppliesToAllowances,
    seniorityAllowancePerYear: moneyToInput(dto.seniorityAllowancePerYear ?? 0),
    attendanceBonusAmount: moneyToInput(dto.attendanceBonusAmount),
    allowedOffDaysPerMonth: String(dto.allowedOffDaysPerMonth),
    minShiftRatioForAttendanceDay: String(dto.minShiftRatioForAttendanceDay),
    minMonthlyHoursForBonus:
      dto.minMonthlyHoursForBonus === null ||
      dto.minMonthlyHoursForBonus === undefined
        ? ""
        : String(dto.minMonthlyHoursForBonus),
    noWeekendOffCondition: dto.noWeekendOffCondition,
    approvedLeaveOnScheduledWeekendLosesBonus:
      dto.approvedLeaveOnScheduledWeekendLosesBonus,
  };
}

function toPoliciesForm(
  data: PayrollPoliciesResponse,
): PayrollPoliciesFormState {
  return {
    fullTime: toPolicyBranchForm(data.fullTime),
    partTime: toPolicyBranchForm(data.partTime),
  };
}

function getLatestPolicyUpdatedAt(
  data: PayrollPoliciesResponse,
): string | null {
  const ftTime = data.fullTime.updatedAt
    ? new Date(data.fullTime.updatedAt).getTime()
    : 0;
  const ptTime = data.partTime.updatedAt
    ? new Date(data.partTime.updatedAt).getTime()
    : 0;
  const latest = Math.max(
    Number.isFinite(ftTime) ? ftTime : 0,
    Number.isFinite(ptTime) ? ptTime : 0,
  );
  return latest > 0 ? formatTimeHHMM(new Date(latest)) : null;
}

function isPolicyBranchEqual(
  a: PayrollPolicyBranchFormState,
  b: PayrollPolicyBranchFormState,
  branchKey: PayrollBranchKey,
): boolean {
  const commonEqual =
    a.standardHoursPerDay === b.standardHoursPerDay &&
    a.roundingUnit === b.roundingUnit &&
    a.roundingMode === b.roundingMode &&
    a.weekdayOtMultiplier === b.weekdayOtMultiplier &&
    a.weekendOtMultiplier === b.weekendOtMultiplier &&
    a.holidayOtMultiplier === b.holidayOtMultiplier &&
    a.probationRate === b.probationRate &&
    a.probationAppliesToAllowances === b.probationAppliesToAllowances &&
    a.seniorityAllowancePerYear === b.seniorityAllowancePerYear &&
    a.attendanceBonusAmount === b.attendanceBonusAmount &&
    a.noWeekendOffCondition === b.noWeekendOffCondition &&
    a.approvedLeaveOnScheduledWeekendLosesBonus ===
      b.approvedLeaveOnScheduledWeekendLosesBonus;

  if (!commonEqual) return false;

  if (branchKey === "fullTime") {
    return (
      a.allowedOffDaysPerMonth === b.allowedOffDaysPerMonth &&
      a.minShiftRatioForAttendanceDay === b.minShiftRatioForAttendanceDay
    );
  }

  return a.minMonthlyHoursForBonus === b.minMonthlyHoursForBonus;
}

function validateAndParsePolicyBranch(
  branch: PayrollPolicyBranchFormState,
  branchKey: PayrollBranchKey,
):
  | { ok: true; payload: UpdatePayrollPolicyBranchPayload }
  | { ok: false; error: string } {
  const branchLabel = branchKey === "fullTime" ? "Full-time" : "Part-time";

  const standardHoursRaw = branch.standardHoursPerDay.trim();
  const standardHoursPerDay = Number(standardHoursRaw);
  if (
    !standardHoursRaw ||
    !Number.isFinite(standardHoursPerDay) ||
    standardHoursPerDay < 0.5 ||
    standardHoursPerDay > 24
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Giờ chuẩn / ngày công phải từ 0.5 đến 24 giờ.`,
    };
  }

  const roundingUnitRaw = branch.roundingUnit.trim();
  const roundingUnit = Number(roundingUnitRaw);
  if (
    !roundingUnitRaw ||
    !Number.isInteger(roundingUnit) ||
    roundingUnit < 1 ||
    roundingUnit > 1_000_000
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Đơn vị làm tròn phải là số nguyên từ 1 đến 1.000.000 VND.`,
    };
  }

  const weekdayOtRaw = branch.weekdayOtMultiplier.trim();
  const weekdayOtMultiplier = Number(weekdayOtRaw);
  if (
    !weekdayOtRaw ||
    !Number.isFinite(weekdayOtMultiplier) ||
    weekdayOtMultiplier < 1 ||
    weekdayOtMultiplier > 10
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Hệ số tăng ca ngày thường phải từ 1 đến 10.`,
    };
  }

  const weekendOtRaw = branch.weekendOtMultiplier.trim();
  const weekendOtMultiplier = Number(weekendOtRaw);
  if (
    !weekendOtRaw ||
    !Number.isFinite(weekendOtMultiplier) ||
    weekendOtMultiplier < 1 ||
    weekendOtMultiplier > 10
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Hệ số tăng ca cuối tuần phải từ 1 đến 10.`,
    };
  }

  const holidayOtRaw = branch.holidayOtMultiplier.trim();
  const holidayOtMultiplier = Number(holidayOtRaw);
  if (
    !holidayOtRaw ||
    !Number.isFinite(holidayOtMultiplier) ||
    holidayOtMultiplier < 1 ||
    holidayOtMultiplier > 10
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Hệ số tăng ca ngày lễ phải từ 1 đến 10.`,
    };
  }

  const probationRateRaw = branch.probationRate.trim();
  const probationRate = Number(probationRateRaw);
  if (
    !probationRateRaw ||
    !Number.isFinite(probationRate) ||
    probationRate < 0 ||
    probationRate > 100
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Tỷ lệ lương thử việc phải từ 0 đến 100%.`,
    };
  }

  const seniorityPerYearRaw = branch.seniorityAllowancePerYear.trim();
  const seniorityAllowancePerYear = seniorityPerYearRaw
    ? Number(seniorityPerYearRaw)
    : 0;
  if (
    !Number.isFinite(seniorityAllowancePerYear) ||
    seniorityAllowancePerYear < 0
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Phụ cấp thâm niên / năm phải lớn hơn hoặc bằng 0.`,
    };
  }

  const attendanceBonusRaw = branch.attendanceBonusAmount.trim();
  const attendanceBonusAmount = attendanceBonusRaw
    ? Number(attendanceBonusRaw)
    : 0;
  if (
    !Number.isFinite(attendanceBonusAmount) ||
    attendanceBonusAmount < 0
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Tiền thưởng chuyên cần phải lớn hơn hoặc bằng 0.`,
    };
  }

  const basePayload: UpdatePayrollPolicyBranchPayload = {
    standardHoursPerDay,
    roundingUnit,
    roundingMode: branch.roundingMode,
    weekdayOtMultiplier,
    weekendOtMultiplier,
    holidayOtMultiplier,
    probationRate,
    probationAppliesToAllowances: branch.probationAppliesToAllowances,
    seniorityAllowancePerYear,
    attendanceBonusAmount,
    noWeekendOffCondition: branch.noWeekendOffCondition,
    approvedLeaveOnScheduledWeekendLosesBonus:
      branch.approvedLeaveOnScheduledWeekendLosesBonus,
  };

  if (branchKey === "fullTime") {
    const allowedOffRaw = branch.allowedOffDaysPerMonth.trim();
    const allowedOffDaysPerMonth = Number(allowedOffRaw);
    if (
      !allowedOffRaw ||
      !Number.isInteger(allowedOffDaysPerMonth) ||
      allowedOffDaysPerMonth < 0 ||
      allowedOffDaysPerMonth > 31
    ) {
      return {
        ok: false,
        error:
          "Full-time: Số ngày nghỉ cho phép / tháng phải là số nguyên từ 0 đến 31.",
      };
    }

    const minShiftRatioRaw = branch.minShiftRatioForAttendanceDay.trim();
    const minShiftRatioForAttendanceDay = Number(minShiftRatioRaw);
    if (
      !minShiftRatioRaw ||
      !Number.isFinite(minShiftRatioForAttendanceDay) ||
      minShiftRatioForAttendanceDay < 0.01 ||
      minShiftRatioForAttendanceDay > 1
    ) {
      return {
        ok: false,
        error:
          "Full-time: Tỷ lệ ca tối thiểu tính công chuyên cần phải từ 0.01 đến 1.00.",
      };
    }

    return {
      ok: true,
      payload: {
        ...basePayload,
        allowedOffDaysPerMonth,
        minShiftRatioForAttendanceDay,
      },
    };
  }

  const minMonthlyHoursRaw = branch.minMonthlyHoursForBonus.trim();
  let minMonthlyHoursForBonus: number | null = null;
  if (minMonthlyHoursRaw !== "") {
    const parsed = Number(minMonthlyHoursRaw);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 744) {
      return {
        ok: false,
        error:
          "Part-time: Ngưỡng giờ tối thiểu / tháng phải lớn hơn 0 và tối đa 744 (hoặc để trống).",
      };
    }
    minMonthlyHoursForBonus = parsed;
  }

  return {
    ok: true,
    payload: {
      ...basePayload,
      minMonthlyHoursForBonus,
    },
  };
}

export function PayrollParamsSettingsSection({
  canRead,
  canUpdate,
  registerForm,
}: {
  canRead: boolean;
  canUpdate: boolean;
  registerForm: RegisterSettingsForm;
}) {
  const policiesQuery = usePayrollPolicies(canRead);
  const updatePolicies = useUpdatePayrollPolicies();
  const calcSettingsQuery = usePayrollCalculationSettings(canRead);
  const updateCalcSettings = useUpdatePayrollCalculationSettings();

  const [activeBranch, setActiveBranch] =
    useState<PayrollBranchKey>("fullTime");
  const [form, setForm] = useState<PayrollPoliciesFormState>(
    DEFAULT_PAYROLL_POLICIES_FORM,
  );
  const [savedForm, setSavedForm] = useState<PayrollPoliciesFormState>(
    DEFAULT_PAYROLL_POLICIES_FORM,
  );
  const [maxSalaryAdvancePercent, setMaxSalaryAdvancePercent] = useState("50");
  const [savedMaxAdvancePercent, setSavedMaxAdvancePercent] = useState("50");
  const [validationError, setValidationError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!policiesQuery.data) return;
    const next = toPoliciesForm(policiesQuery.data);
    setForm(next);
    setSavedForm(next);
    setValidationError("");
    setSavedAt(getLatestPolicyUpdatedAt(policiesQuery.data));
  }, [policiesQuery.data]);

  useEffect(() => {
    if (!calcSettingsQuery.data) return;
    const raw = calcSettingsQuery.data.maxSalaryAdvancePercent;
    const formatted = raw === null || raw === undefined ? "" : String(raw);
    setMaxSalaryAdvancePercent(formatted);
    setSavedMaxAdvancePercent(formatted);
  }, [calcSettingsQuery.data]);

  const fullTimeDirty = useMemo(
    () => isPolicyBranchEqual(form.fullTime, savedForm.fullTime, "fullTime") === false,
    [form.fullTime, savedForm.fullTime],
  );
  const partTimeDirty = useMemo(
    () => isPolicyBranchEqual(form.partTime, savedForm.partTime, "partTime") === false,
    [form.partTime, savedForm.partTime],
  );
  const advanceLimitDirty = maxSalaryAdvancePercent !== savedMaxAdvancePercent;
  const isDirty = fullTimeDirty || partTimeDirty || advanceLimitDirty;

  const formRef = useRef(form);
  formRef.current = form;
  const maxAdvanceRef = useRef(maxSalaryAdvancePercent);
  maxAdvanceRef.current = maxSalaryAdvancePercent;
  const policiesDirtyRef = useRef(fullTimeDirty || partTimeDirty);
  policiesDirtyRef.current = fullTimeDirty || partTimeDirty;
  const advanceDirtyRef = useRef(advanceLimitDirty);
  advanceDirtyRef.current = advanceLimitDirty;

  const isSaving = updatePolicies.isPending || updateCalcSettings.isPending;

  const handleSave = useCallback(async () => {
    if (
      !canUpdate ||
      policiesQuery.isLoading ||
      calcSettingsQuery.isLoading ||
      updatePolicies.isPending ||
      updateCalcSettings.isPending
    ) {
      return;
    }
    const current = formRef.current;

    const fullTimeCheck = validateAndParsePolicyBranch(
      current.fullTime,
      "fullTime",
    );
    if (!fullTimeCheck.ok) {
      setValidationError(fullTimeCheck.error);
      setActiveBranch("fullTime");
      toast.error(fullTimeCheck.error);
      return;
    }

    const partTimeCheck = validateAndParsePolicyBranch(
      current.partTime,
      "partTime",
    );
    if (!partTimeCheck.ok) {
      setValidationError(partTimeCheck.error);
      setActiveBranch("partTime");
      toast.error(partTimeCheck.error);
      return;
    }

    const advanceLimitCheck = validatePayrollAdvanceLimit(maxAdvanceRef.current);
    if (!advanceLimitCheck.ok) {
      setValidationError(advanceLimitCheck.error);
      toast.error(advanceLimitCheck.error);
      return;
    }

    setValidationError("");
    const shouldSavePolicies = policiesDirtyRef.current || !advanceDirtyRef.current;
    const shouldSaveAdvance = advanceDirtyRef.current;

    try {
      if (shouldSavePolicies) {
        const payload: UpdatePayrollPoliciesPayload = {
          fullTime: fullTimeCheck.payload,
          partTime: partTimeCheck.payload,
        };
        const updated = await updatePolicies.mutateAsync(payload);
        const next = toPoliciesForm(updated);
        setForm(next);
        setSavedForm(next);
      }

      if (shouldSaveAdvance) {
        const updatedSettings = await updateCalcSettings.mutateAsync({
          maxSalaryAdvancePercent: advanceLimitCheck.value,
        });
        const formatted =
          updatedSettings.maxSalaryAdvancePercent === null ||
          updatedSettings.maxSalaryAdvancePercent === undefined
            ? ""
            : String(updatedSettings.maxSalaryAdvancePercent);
        setMaxSalaryAdvancePercent(formatted);
        setSavedMaxAdvancePercent(formatted);
      }

      setSavedAt(formatTimeHHMM(new Date()));
      if (shouldSavePolicies && !shouldSaveAdvance) {
        toast.success("Đã lưu tham số lương.");
      }
    } catch (error) {
      const msg = extractApiErrorMessage(
        error,
        "Không thể lưu tham số lương.",
      );
      setValidationError(msg);
      if (shouldSavePolicies && !shouldSaveAdvance) {
        toast.error(msg);
      }
    }
  }, [
    canUpdate,
    calcSettingsQuery.isLoading,
    policiesQuery.isLoading,
    updateCalcSettings,
    updatePolicies,
  ]);

  const handleReset = useCallback(() => {
    setForm(savedForm);
    setMaxSalaryAdvancePercent(savedMaxAdvancePercent);
    setValidationError("");
  }, [savedForm, savedMaxAdvancePercent]);

  const isError =
    policiesQuery.isError && !isForbiddenError(policiesQuery.error);

  useEffect(() => {
    registerForm({
      hasSaveBar: canUpdate && !isError && !isForbiddenError(policiesQuery.error),
      isDirty: canUpdate && isDirty,
      isSaving,
      savedAt,
      save: () => void handleSave(),
      reset: handleReset,
    });
  }, [
    canUpdate,
    handleReset,
    handleSave,
    isDirty,
    isError,
    isSaving,
    policiesQuery.error,
    registerForm,
    savedAt,
  ]);

  if (isForbiddenError(policiesQuery.error) || isError) {
    return (
      <div className="rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
        Không thể tải tham số tính lương. Hãy kiểm tra quyền truy cập của tài
        khoản.
      </div>
    );
  }

  const disabled = !canUpdate || policiesQuery.isLoading;
  const branch = form[activeBranch];
  const branchLabel = activeBranch === "fullTime" ? "Full-time" : "Part-time";

  const updateActiveBranch = (patch: Partial<PayrollPolicyBranchFormState>) => {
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
      noValidate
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
        {/* Card 1 — Giờ chuẩn & Làm tròn lương */}
        <SettingsCard
          title="Giờ chuẩn & Làm tròn lương"
          subtitle={`Áp dụng cho nhân viên ${branchLabel} khi quy đổi giờ chuẩn và làm tròn tiền lương.`}
          badge={<Badge tone="purple">{branchLabel}</Badge>}
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <SettingsField
              label="Giờ chuẩn / ngày công"
              hint="Từ 0.5 đến 24 giờ · đồng bộ 2 chiều với Quy tắc công."
            >
              <Input
                type="number"
                step="0.01"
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
              label="Đơn vị làm tròn (VND)"
              hint="Số nguyên từ 1 đến 1.000.000 (ví dụ: 1.000)."
            >
              <MoneyInput
                required
                disabled={disabled}
                value={branch.roundingUnit}
                onValueChange={(value) =>
                  updateActiveBranch({ roundingUnit: value })
                }
              />
            </SettingsField>

            <SettingsField label="Kiểu làm tròn">
              <Select
                value={branch.roundingMode}
                onChange={(event) =>
                  updateActiveBranch({
                    roundingMode: event.target.value as PayrollRoundingMode,
                  })
                }
              >
                {PAYROLL_ROUNDING_MODE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </SettingsField>
          </div>
        </SettingsCard>

        {/* Card 2 — Hệ số tăng ca (3 mức) */}
        <SettingsCard
          title="Hệ số tăng ca"
          subtitle={`Hệ số nhân đơn giá giờ công tăng ca theo loại ngày cho nhánh ${branchLabel} (từ 1 đến 10).`}
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <SettingsField label="Ngày thường" hint="Mặc định 1.5">
              <Input
                type="number"
                step="0.01"
                min={1}
                max={10}
                required
                value={branch.weekdayOtMultiplier}
                onChange={(event) =>
                  updateActiveBranch({
                    weekdayOtMultiplier: event.target.value,
                  })
                }
              />
            </SettingsField>

            <SettingsField label="Cuối tuần" hint="Mặc định 2.0">
              <Input
                type="number"
                step="0.01"
                min={1}
                max={10}
                required
                value={branch.weekendOtMultiplier}
                onChange={(event) =>
                  updateActiveBranch({
                    weekendOtMultiplier: event.target.value,
                  })
                }
              />
            </SettingsField>

            <SettingsField label="Ngày lễ" hint="Mặc định 3.0">
              <Input
                type="number"
                step="0.01"
                min={1}
                max={10}
                required
                value={branch.holidayOtMultiplier}
                onChange={(event) =>
                  updateActiveBranch({
                    holidayOtMultiplier: event.target.value,
                  })
                }
              />
            </SettingsField>
          </div>
        </SettingsCard>

        {/* Card 3 — Tỷ lệ lương thử việc */}
        <SettingsCard
          title="Tỷ lệ lương thử việc"
          subtitle={`Tỷ lệ hưởng lương trong thời gian thử việc cho nhánh ${branchLabel}.`}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <SettingsField
              label="Tỷ lệ lương thử việc (%)"
              hint="Từ 0 đến 100%."
            >
              <Input
                type="number"
                step="0.01"
                min={0}
                max={100}
                required
                value={branch.probationRate}
                onChange={(event) =>
                  updateActiveBranch({ probationRate: event.target.value })
                }
              />
            </SettingsField>

            <div className="self-end">
              <SettingsSwitchRow
                label="Áp dụng cho phụ cấp"
                description="Tính tỷ lệ thử việc cho phụ cấp thâm niên và trách nhiệm."
                checked={branch.probationAppliesToAllowances}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  updateActiveBranch({
                    probationAppliesToAllowances: checked,
                  })
                }
              />
            </div>
          </div>
        </SettingsCard>

        {/* Card 3B — Bộ tính phụ cấp thâm niên */}
        <SettingsCard
          title="Bộ tính phụ cấp thâm niên"
          subtitle={`Tự động tính hàng tháng theo công thức: Số năm làm việc thực tế đủ (⌊Tổng tháng có lương ÷ 12⌋, tự trừ các tháng Tạm nghỉ / không hưởng lương) × Mức phụ cấp / năm cho nhánh ${branchLabel}.`}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <SettingsField
              label="Mức phụ cấp / 1 năm làm việc đủ (VND/tháng)"
              hint="Ví dụ: cài 50.000đ/năm → làm đủ 2 năm = 100.000đ/tháng; cài 100.000đ/năm → đủ 2 năm = 200.000đ/tháng."
            >
              <MoneyInput
                disabled={disabled}
                value={branch.seniorityAllowancePerYear}
                onValueChange={(value) =>
                  updateActiveBranch({ seniorityAllowancePerYear: value })
                }
              />
            </SettingsField>
          </div>
        </SettingsCard>

        {/* Card 4 — Thưởng chuyên cần & Điều kiện cuối tuần */}
        <SettingsCard
          title="Thưởng chuyên cần & Điều kiện cuối tuần"
          subtitle={
            activeBranch === "fullTime"
              ? "Mức thưởng, số ngày nghỉ cho phép, tỷ lệ ca tối thiểu và điều kiện cuối tuần cho Full-time."
              : "Mức thưởng, ngưỡng giờ tháng tối thiểu và điều kiện cuối tuần cho Part-time."
          }
        >
          <div className="space-y-4">
            {activeBranch === "fullTime" ? (
              <div className="grid gap-4 sm:grid-cols-3">
                <SettingsField
                  label="Tiền thưởng chuyên cần (VND)"
                  hint="Lớn hơn hoặc bằng 0 VND."
                >
                  <MoneyInput
                    disabled={disabled}
                    value={branch.attendanceBonusAmount}
                    onValueChange={(value) =>
                      updateActiveBranch({ attendanceBonusAmount: value })
                    }
                  />
                </SettingsField>

                <SettingsField
                  label="Số ngày nghỉ cho phép / tháng"
                  hint="Số nguyên từ 0 đến 31 ngày."
                >
                  <Input
                    type="number"
                    step={1}
                    min={0}
                    max={31}
                    required
                    value={branch.allowedOffDaysPerMonth}
                    onChange={(event) =>
                      updateActiveBranch({
                        allowedOffDaysPerMonth: event.target.value,
                      })
                    }
                  />
                </SettingsField>

                <SettingsField
                  label="Tỷ lệ ca tối thiểu tính công chuyên cần"
                  hint="Từ 0.01 đến 1.00 (mặc định 0.5 — đủ nửa ca tính 1 ngày)."
                >
                  <Input
                    type="number"
                    step="0.01"
                    min={0.01}
                    max={1}
                    required
                    value={branch.minShiftRatioForAttendanceDay}
                    onChange={(event) =>
                      updateActiveBranch({
                        minShiftRatioForAttendanceDay: event.target.value,
                      })
                    }
                  />
                </SettingsField>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <SettingsField
                  label="Tiền thưởng chuyên cần (VND)"
                  hint="Lớn hơn hoặc bằng 0 VND."
                >
                  <MoneyInput
                    disabled={disabled}
                    value={branch.attendanceBonusAmount}
                    onValueChange={(value) =>
                      updateActiveBranch({ attendanceBonusAmount: value })
                    }
                  />
                </SettingsField>

                <SettingsField
                  label="Ngưỡng giờ tối thiểu / tháng"
                  hint="Để trống = tự tính theo số ngày trong tháng × giờ chuẩn/ngày"
                >
                  <Input
                    type="number"
                    step="0.01"
                    min={0.01}
                    max={744}
                    placeholder="Tự động theo tháng"
                    value={branch.minMonthlyHoursForBonus}
                    onChange={(event) =>
                      updateActiveBranch({
                        minMonthlyHoursForBonus: event.target.value,
                      })
                    }
                  />
                </SettingsField>
              </div>
            )}

            <div className="space-y-3 border-t border-border/80 pt-4">
              <SettingsSwitchRow
                label="Không nghỉ cuối tuần"
                description="Chỉ áp dụng với những ngày cuối tuần nhân viên được xếp ca."
                checked={branch.noWeekendOffCondition}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  updateActiveBranch({ noWeekendOffCondition: checked })
                }
              />
              <SettingsSwitchRow
                label="Nghỉ có phép vào ca cuối tuần vẫn mất chuyên cần"
                description="Nếu nghỉ vào ngày cuối tuần đã xếp ca dù có đơn duyệt vẫn không nhận thưởng."
                checked={branch.approvedLeaveOnScheduledWeekendLosesBonus}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  updateActiveBranch({
                    approvedLeaveOnScheduledWeekendLosesBonus: checked,
                  })
                }
              />
            </div>
          </div>
        </SettingsCard>

        {/* Card 5 — Hạn mức ứng lương (Toàn công ty, đồng bộ với /payroll/settings) */}
        <SettingsCard
          title={PAYROLL_MESSAGES.automation.advanceLimitCardTitle}
          subtitle={PAYROLL_MESSAGES.automation.advanceLimitCardSubtitle}
          badge={
            <Badge tone="cyan">
              {PAYROLL_MESSAGES.automation.advanceLimitBadge}
            </Badge>
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <SettingsField
              label={PAYROLL_MESSAGES.salaryAdvance.settingsLimitLabel}
              hint={PAYROLL_MESSAGES.salaryAdvance.settingsLimitHint}
            >
              <Input
                type="number"
                step="1"
                min={0}
                max={100}
                placeholder="50"
                disabled={disabled || calcSettingsQuery.isLoading}
                value={maxSalaryAdvancePercent}
                onChange={(event) => {
                  setValidationError("");
                  setMaxSalaryAdvancePercent(event.target.value);
                }}
              />
            </SettingsField>
          </div>
        </SettingsCard>
      </fieldset>
    </form>
  );
}

// ============================================================================
// 2. BHXH (`social-insurance`)
// ============================================================================

interface SocialInsuranceBranchFormState {
  socialInsuranceDefaultEnabled: boolean;
  socialInsuranceEmployeeRate: string;
  socialInsuranceEmployerRate: string;
  socialInsuranceBaseMode: SocialInsuranceBaseMode;
  socialInsuranceFixedBase: string;
  socialInsuranceApplyProbation: boolean;
  socialInsuranceMinMonthlyHours: string;
}

interface SocialInsuranceFormState {
  fullTime: SocialInsuranceBranchFormState;
  partTime: SocialInsuranceBranchFormState;
}

const DEFAULT_FULL_TIME_SI: SocialInsuranceBranchFormState = {
  socialInsuranceDefaultEnabled: true,
  socialInsuranceEmployeeRate: "10.5",
  socialInsuranceEmployerRate: "21.5",
  socialInsuranceBaseMode: "COMPENSATION_SI_SALARY",
  socialInsuranceFixedBase: "0",
  socialInsuranceApplyProbation: false,
  socialInsuranceMinMonthlyHours: "",
};

const DEFAULT_PART_TIME_SI: SocialInsuranceBranchFormState = {
  socialInsuranceDefaultEnabled: false,
  socialInsuranceEmployeeRate: "10.5",
  socialInsuranceEmployerRate: "21.5",
  socialInsuranceBaseMode: "COMPENSATION_SI_SALARY",
  socialInsuranceFixedBase: "0",
  socialInsuranceApplyProbation: false,
  socialInsuranceMinMonthlyHours: "",
};

const DEFAULT_SI_FORM: SocialInsuranceFormState = {
  fullTime: DEFAULT_FULL_TIME_SI,
  partTime: DEFAULT_PART_TIME_SI,
};

function toSocialInsuranceBranchForm(
  dto: SocialInsuranceBranchDto,
): SocialInsuranceBranchFormState {
  return {
    socialInsuranceDefaultEnabled: dto.socialInsuranceDefaultEnabled,
    socialInsuranceEmployeeRate: String(dto.socialInsuranceEmployeeRate),
    socialInsuranceEmployerRate: String(dto.socialInsuranceEmployerRate),
    socialInsuranceBaseMode: dto.socialInsuranceBaseMode,
    socialInsuranceFixedBase: moneyToInput(dto.socialInsuranceFixedBase),
    socialInsuranceApplyProbation: dto.socialInsuranceApplyProbation,
    socialInsuranceMinMonthlyHours:
      dto.socialInsuranceMinMonthlyHours === null ||
      dto.socialInsuranceMinMonthlyHours === undefined
        ? ""
        : String(dto.socialInsuranceMinMonthlyHours),
  };
}

function toSocialInsuranceForm(
  data: SocialInsuranceSettingsResponse,
): SocialInsuranceFormState {
  return {
    fullTime: toSocialInsuranceBranchForm(data.fullTime),
    partTime: toSocialInsuranceBranchForm(data.partTime),
  };
}

function getLatestBranchesUpdatedAt(
  fullTimeUpdatedAt?: string | null,
  partTimeUpdatedAt?: string | null,
): string | null {
  const ftTime = fullTimeUpdatedAt ? new Date(fullTimeUpdatedAt).getTime() : 0;
  const ptTime = partTimeUpdatedAt ? new Date(partTimeUpdatedAt).getTime() : 0;
  const latest = Math.max(
    Number.isFinite(ftTime) ? ftTime : 0,
    Number.isFinite(ptTime) ? ptTime : 0,
  );
  return latest > 0 ? formatTimeHHMM(new Date(latest)) : null;
}

function isSocialInsuranceBranchEqual(
  a: SocialInsuranceBranchFormState,
  b: SocialInsuranceBranchFormState,
  branchKey: PayrollBranchKey,
): boolean {
  const commonEqual =
    a.socialInsuranceDefaultEnabled === b.socialInsuranceDefaultEnabled &&
    a.socialInsuranceEmployeeRate === b.socialInsuranceEmployeeRate &&
    a.socialInsuranceEmployerRate === b.socialInsuranceEmployerRate &&
    a.socialInsuranceBaseMode === b.socialInsuranceBaseMode &&
    a.socialInsuranceFixedBase === b.socialInsuranceFixedBase &&
    a.socialInsuranceApplyProbation === b.socialInsuranceApplyProbation;

  if (!commonEqual) return false;
  if (branchKey === "partTime") {
    return (
      a.socialInsuranceMinMonthlyHours === b.socialInsuranceMinMonthlyHours
    );
  }
  return true;
}

function validateAndParseSocialInsuranceBranch(
  branch: SocialInsuranceBranchFormState,
  branchKey: PayrollBranchKey,
):
  | { ok: true; payload: UpdateSocialInsuranceBranchPayload }
  | { ok: false; error: string } {
  const branchLabel = branchKey === "fullTime" ? "Full-time" : "Part-time";

  const employeeRateRaw = branch.socialInsuranceEmployeeRate.trim();
  const socialInsuranceEmployeeRate = Number(employeeRateRaw);
  if (
    !employeeRateRaw ||
    !Number.isFinite(socialInsuranceEmployeeRate) ||
    socialInsuranceEmployeeRate < 0 ||
    socialInsuranceEmployeeRate > 100
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Tỷ lệ nhân viên đóng BHXH phải từ 0 đến 100%.`,
    };
  }

  const employerRateRaw = branch.socialInsuranceEmployerRate.trim();
  const socialInsuranceEmployerRate = Number(employerRateRaw);
  if (
    !employerRateRaw ||
    !Number.isFinite(socialInsuranceEmployerRate) ||
    socialInsuranceEmployerRate < 0 ||
    socialInsuranceEmployerRate > 100
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Tỷ lệ doanh nghiệp đóng BHXH phải từ 0 đến 100%.`,
    };
  }

  const fixedBaseRaw = branch.socialInsuranceFixedBase.trim();
  const socialInsuranceFixedBase = fixedBaseRaw ? Number(fixedBaseRaw) : 0;
  if (
    !Number.isFinite(socialInsuranceFixedBase) ||
    socialInsuranceFixedBase < 0
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Mức lương đóng cố định phải lớn hơn hoặc bằng 0 VND.`,
    };
  }

  const basePayload: UpdateSocialInsuranceBranchPayload = {
    socialInsuranceDefaultEnabled: branch.socialInsuranceDefaultEnabled,
    socialInsuranceEmployeeRate,
    socialInsuranceEmployerRate,
    socialInsuranceBaseMode: branch.socialInsuranceBaseMode,
    socialInsuranceFixedBase,
    socialInsuranceApplyProbation: branch.socialInsuranceApplyProbation,
  };

  if (branchKey === "partTime") {
    const minHoursRaw = branch.socialInsuranceMinMonthlyHours.trim();
    let socialInsuranceMinMonthlyHours: number | null = null;
    if (minHoursRaw !== "") {
      const parsed = Number(minHoursRaw);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 744) {
        return {
          ok: false,
          error:
            "Part-time: Ngưỡng giờ tối thiểu / tháng để đóng BHXH phải lớn hơn 0 và tối đa 744 (hoặc để trống).",
        };
      }
      socialInsuranceMinMonthlyHours = parsed;
    }

    return {
      ok: true,
      payload: {
        ...basePayload,
        socialInsuranceMinMonthlyHours,
      },
    };
  }

  return {
    ok: true,
    payload: basePayload,
  };
}

function PayrollBranchSwitcher({
  activeBranch,
  onSelectBranch,
  fullTimeDirty,
  partTimeDirty,
}: {
  activeBranch: PayrollBranchKey;
  onSelectBranch: (next: PayrollBranchKey) => void;
  fullTimeDirty: boolean;
  partTimeDirty: boolean;
}) {
  return (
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
              onClick={() => onSelectBranch(tab.key)}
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
  );
}

export function SocialInsuranceSettingsSection({
  canRead,
  canUpdate,
  registerForm,
}: {
  canRead: boolean;
  canUpdate: boolean;
  registerForm: RegisterSettingsForm;
}) {
  const settingsQuery = useSocialInsuranceSettings(canRead);
  const updateSettings = useUpdateSocialInsuranceSettings();

  const [activeBranch, setActiveBranch] =
    useState<PayrollBranchKey>("fullTime");
  const [form, setForm] = useState<SocialInsuranceFormState>(DEFAULT_SI_FORM);
  const [savedForm, setSavedForm] =
    useState<SocialInsuranceFormState>(DEFAULT_SI_FORM);
  const [validationError, setValidationError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!settingsQuery.data) return;
    const next = toSocialInsuranceForm(settingsQuery.data);
    setForm(next);
    setSavedForm(next);
    setValidationError("");
    setSavedAt(
      getLatestBranchesUpdatedAt(
        settingsQuery.data.fullTime.updatedAt,
        settingsQuery.data.partTime.updatedAt,
      ),
    );
  }, [settingsQuery.data]);

  const fullTimeDirty = useMemo(
    () =>
      !isSocialInsuranceBranchEqual(
        form.fullTime,
        savedForm.fullTime,
        "fullTime",
      ),
    [form.fullTime, savedForm.fullTime],
  );
  const partTimeDirty = useMemo(
    () =>
      !isSocialInsuranceBranchEqual(
        form.partTime,
        savedForm.partTime,
        "partTime",
      ),
    [form.partTime, savedForm.partTime],
  );
  const isDirty = fullTimeDirty || partTimeDirty;

  const formRef = useRef(form);
  formRef.current = form;

  const handleSave = useCallback(() => {
    if (!canUpdate || settingsQuery.isLoading || updateSettings.isPending) {
      return;
    }
    const current = formRef.current;

    const fullTimeCheck = validateAndParseSocialInsuranceBranch(
      current.fullTime,
      "fullTime",
    );
    if (!fullTimeCheck.ok) {
      setValidationError(fullTimeCheck.error);
      setActiveBranch("fullTime");
      toast.error(fullTimeCheck.error);
      return;
    }

    const partTimeCheck = validateAndParseSocialInsuranceBranch(
      current.partTime,
      "partTime",
    );
    if (!partTimeCheck.ok) {
      setValidationError(partTimeCheck.error);
      setActiveBranch("partTime");
      toast.error(partTimeCheck.error);
      return;
    }

    setValidationError("");
    const payload: UpdateSocialInsuranceSettingsPayload = {
      fullTime: fullTimeCheck.payload,
      partTime: partTimeCheck.payload,
    };

    updateSettings.mutate(payload, {
      onSuccess: (updated) => {
        const next = toSocialInsuranceForm(updated);
        setForm(next);
        setSavedForm(next);
        setSavedAt(formatTimeHHMM(new Date()));
        toast.success("Đã lưu cấu hình BHXH.");
      },
      onError: (error) => {
        const msg = extractApiErrorMessage(
          error,
          "Không thể lưu cấu hình BHXH.",
        );
        setValidationError(msg);
        toast.error(msg);
      },
    });
  }, [canUpdate, settingsQuery.isLoading, updateSettings]);

  const handleReset = useCallback(() => {
    setForm(savedForm);
    setValidationError("");
  }, [savedForm]);

  const isError =
    settingsQuery.isError && !isForbiddenError(settingsQuery.error);

  useEffect(() => {
    registerForm({
      hasSaveBar:
        canUpdate && !isError && !isForbiddenError(settingsQuery.error),
      isDirty: canUpdate && isDirty,
      isSaving: updateSettings.isPending,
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
    settingsQuery.error,
    updateSettings.isPending,
  ]);

  if (isForbiddenError(settingsQuery.error) || isError) {
    return (
      <div className="rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
        Không thể tải cấu hình BHXH. Hãy kiểm tra quyền truy cập của tài khoản.
      </div>
    );
  }

  const disabled = !canUpdate || settingsQuery.isLoading;
  const branch = form[activeBranch];
  const branchLabel = activeBranch === "fullTime" ? "Full-time" : "Part-time";

  const updateActiveBranch = (
    patch: Partial<SocialInsuranceBranchFormState>,
  ) => {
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
      noValidate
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

      <PayrollBranchSwitcher
        activeBranch={activeBranch}
        onSelectBranch={setActiveBranch}
        fullTimeDirty={fullTimeDirty}
        partTimeDirty={partTimeDirty}
      />

      <fieldset disabled={disabled} className="min-w-0 space-y-4">
        {/* Card 1 — Phạm vi & Tỷ lệ đóng */}
        <SettingsCard
          title="Phạm vi & Tỷ lệ đóng"
          subtitle={`Áp dụng mặc định và tỷ lệ trích đóng bảo hiểm xã hội cho nhân viên ${branchLabel}.`}
          badge={<Badge tone="purple">{branchLabel}</Badge>}
        >
          <div className="space-y-4">
            <SettingsSwitchRow
              label="Mặc định đóng BHXH cho nhân viên mới"
              description={`Tự động bật đóng BHXH khi tạo hồ sơ lương mới cho nhánh ${branchLabel}. Không làm thay đổi hồ sơ đã có.`}
              checked={branch.socialInsuranceDefaultEnabled}
              disabled={disabled}
              onCheckedChange={(checked) =>
                updateActiveBranch({ socialInsuranceDefaultEnabled: checked })
              }
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <SettingsField
                label="Tỷ lệ nhân viên đóng (%)"
                hint="Từ 0 đến 100% — trừ trực tiếp vào thực lĩnh."
              >
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  max={100}
                  required
                  value={branch.socialInsuranceEmployeeRate}
                  onChange={(event) =>
                    updateActiveBranch({
                      socialInsuranceEmployeeRate: event.target.value,
                    })
                  }
                />
              </SettingsField>

              <SettingsField
                label="Tỷ lệ doanh nghiệp đóng (%)"
                hint="Từ 0 đến 100% — chỉ thống kê chi phí doanh nghiệp, không trừ lương nhân viên."
              >
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  max={100}
                  required
                  value={branch.socialInsuranceEmployerRate}
                  onChange={(event) =>
                    updateActiveBranch({
                      socialInsuranceEmployerRate: event.target.value,
                    })
                  }
                />
              </SettingsField>
            </div>
          </div>
        </SettingsCard>

        {/* Card 2 — Cơ sở tính & Điều kiện áp dụng */}
        <SettingsCard
          title="Cơ sở tính & Điều kiện áp dụng"
          subtitle={`Chọn mức lương làm căn cứ tính BHXH và điều kiện miễn đóng cho nhánh ${branchLabel}.`}
        >
          <div className="space-y-4">
            <div
              className={cn(
                "grid gap-4",
                branch.socialInsuranceBaseMode === "FIXED_AMOUNT"
                  ? "sm:grid-cols-2"
                  : "sm:max-w-md",
              )}
            >
              <SettingsField label="Cơ sở tính đóng BHXH">
                <Select
                  value={branch.socialInsuranceBaseMode}
                  onChange={(event) =>
                    updateActiveBranch({
                      socialInsuranceBaseMode: event.target
                        .value as SocialInsuranceBaseMode,
                    })
                  }
                >
                  {SOCIAL_INSURANCE_BASE_MODE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </SettingsField>

              {branch.socialInsuranceBaseMode === "FIXED_AMOUNT" ? (
                <SettingsField
                  label="Mức lương đóng cố định (VND)"
                  hint="Lớn hơn hoặc bằng 0 VND — áp dụng đồng nhất cho toàn công ty."
                >
                  <MoneyInput
                    required
                    disabled={disabled}
                    value={branch.socialInsuranceFixedBase}
                    onValueChange={(value) =>
                      updateActiveBranch({ socialInsuranceFixedBase: value })
                    }
                  />
                </SettingsField>
              ) : null}
            </div>

            <SettingsSwitchRow
              label="Đóng BHXH trong thời gian thử việc"
              description="Tắt = miễn BHXH nếu nhân viên thử việc trọn tháng."
              checked={branch.socialInsuranceApplyProbation}
              disabled={disabled}
              onCheckedChange={(checked) =>
                updateActiveBranch({ socialInsuranceApplyProbation: checked })
              }
            />

            {activeBranch === "partTime" ? (
              <SettingsField
                label="Ngưỡng giờ tối thiểu / tháng để đóng BHXH"
                hint="Để trống = không áp dụng ngưỡng giờ tối thiểu (nếu nhập phải lớn hơn 0 và tối đa 744 giờ)."
                className="sm:max-w-md"
              >
                <Input
                  type="number"
                  step="0.01"
                  min={0.01}
                  max={744}
                  placeholder="Không yêu cầu ngưỡng giờ"
                  value={branch.socialInsuranceMinMonthlyHours}
                  onChange={(event) =>
                    updateActiveBranch({
                      socialInsuranceMinMonthlyHours: event.target.value,
                    })
                  }
                />
              </SettingsField>
            ) : null}
          </div>
        </SettingsCard>
      </fieldset>
    </form>
  );
}

// ============================================================================
// 3. PHẠT CHẤM CÔNG (`attendance-penalties`)
// ============================================================================

interface AttendancePenaltyBranchFormState {
  latePenaltyMode: PenaltyCalculationMode;
  latePenaltyAmount: string;
  latePenaltyMaxPerShift: string;
  earlyLeavePenaltyMode: PenaltyCalculationMode;
  earlyLeavePenaltyAmount: string;
  earlyLeavePenaltyMaxPerShift: string;
  missingPunchPenalty: string;
  freeMissingPunchesPerMonth: string;
}

interface AttendancePenaltiesFormState {
  fullTime: AttendancePenaltyBranchFormState;
  partTime: AttendancePenaltyBranchFormState;
}

const DEFAULT_ATTENDANCE_PENALTY_BRANCH: AttendancePenaltyBranchFormState = {
  latePenaltyMode: "PER_MINUTE",
  latePenaltyAmount: "0",
  latePenaltyMaxPerShift: "",
  earlyLeavePenaltyMode: "PER_MINUTE",
  earlyLeavePenaltyAmount: "0",
  earlyLeavePenaltyMaxPerShift: "",
  missingPunchPenalty: "0",
  freeMissingPunchesPerMonth: "0",
};

const DEFAULT_ATTENDANCE_PENALTIES_FORM: AttendancePenaltiesFormState = {
  fullTime: DEFAULT_ATTENDANCE_PENALTY_BRANCH,
  partTime: DEFAULT_ATTENDANCE_PENALTY_BRANCH,
};

function nullableMoneyToInput(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "";
  }
  return String(Math.round(value));
}

function toAttendancePenaltyBranchForm(
  dto: AttendancePenaltyBranchDto,
): AttendancePenaltyBranchFormState {
  return {
    latePenaltyMode: dto.latePenaltyMode,
    latePenaltyAmount: moneyToInput(dto.latePenaltyAmount),
    latePenaltyMaxPerShift: nullableMoneyToInput(dto.latePenaltyMaxPerShift),
    earlyLeavePenaltyMode: dto.earlyLeavePenaltyMode,
    earlyLeavePenaltyAmount: moneyToInput(dto.earlyLeavePenaltyAmount),
    earlyLeavePenaltyMaxPerShift: nullableMoneyToInput(
      dto.earlyLeavePenaltyMaxPerShift,
    ),
    missingPunchPenalty: moneyToInput(dto.missingPunchPenalty),
    freeMissingPunchesPerMonth: String(dto.freeMissingPunchesPerMonth),
  };
}

function toAttendancePenaltiesForm(
  data: AttendancePenaltiesResponse,
): AttendancePenaltiesFormState {
  return {
    fullTime: toAttendancePenaltyBranchForm(data.fullTime),
    partTime: toAttendancePenaltyBranchForm(data.partTime),
  };
}

function isAttendancePenaltyBranchEqual(
  a: AttendancePenaltyBranchFormState,
  b: AttendancePenaltyBranchFormState,
): boolean {
  return (
    a.latePenaltyMode === b.latePenaltyMode &&
    a.latePenaltyAmount === b.latePenaltyAmount &&
    a.latePenaltyMaxPerShift === b.latePenaltyMaxPerShift &&
    a.earlyLeavePenaltyMode === b.earlyLeavePenaltyMode &&
    a.earlyLeavePenaltyAmount === b.earlyLeavePenaltyAmount &&
    a.earlyLeavePenaltyMaxPerShift === b.earlyLeavePenaltyMaxPerShift &&
    a.missingPunchPenalty === b.missingPunchPenalty &&
    a.freeMissingPunchesPerMonth === b.freeMissingPunchesPerMonth
  );
}

function validateAndParseAttendancePenaltyBranch(
  branch: AttendancePenaltyBranchFormState,
  branchKey: PayrollBranchKey,
):
  | { ok: true; payload: UpdateAttendancePenaltyBranchPayload }
  | { ok: false; error: string } {
  const branchLabel = branchKey === "fullTime" ? "Full-time" : "Part-time";

  const lateAmountRaw = branch.latePenaltyAmount.trim();
  const latePenaltyAmount = lateAmountRaw ? Number(lateAmountRaw) : 0;
  if (!Number.isFinite(latePenaltyAmount) || latePenaltyAmount < 0) {
    return {
      ok: false,
      error: `${branchLabel}: Mức phạt đi muộn phải lớn hơn hoặc bằng 0.`,
    };
  }

  const lateMaxRaw = branch.latePenaltyMaxPerShift.trim();
  let latePenaltyMaxPerShift: number | null = null;
  if (lateMaxRaw !== "") {
    const parsed = Number(lateMaxRaw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return {
        ok: false,
        error: `${branchLabel}: Trần phạt đi muộn / ca phải lớn hơn hoặc bằng 0 (hoặc để trống).`,
      };
    }
    latePenaltyMaxPerShift = parsed;
  }

  const earlyAmountRaw = branch.earlyLeavePenaltyAmount.trim();
  const earlyLeavePenaltyAmount = earlyAmountRaw ? Number(earlyAmountRaw) : 0;
  if (
    !Number.isFinite(earlyLeavePenaltyAmount) ||
    earlyLeavePenaltyAmount < 0
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Mức phạt về sớm phải lớn hơn hoặc bằng 0.`,
    };
  }

  const earlyMaxRaw = branch.earlyLeavePenaltyMaxPerShift.trim();
  let earlyLeavePenaltyMaxPerShift: number | null = null;
  if (earlyMaxRaw !== "") {
    const parsed = Number(earlyMaxRaw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return {
        ok: false,
        error: `${branchLabel}: Trần phạt về sớm / ca phải lớn hơn hoặc bằng 0 (hoặc để trống).`,
      };
    }
    earlyLeavePenaltyMaxPerShift = parsed;
  }

  const missingPenaltyRaw = branch.missingPunchPenalty.trim();
  const missingPunchPenalty = missingPenaltyRaw ? Number(missingPenaltyRaw) : 0;
  if (!Number.isFinite(missingPunchPenalty) || missingPunchPenalty < 0) {
    return {
      ok: false,
      error: `${branchLabel}: Mức phạt quên chấm công phải lớn hơn hoặc bằng 0.`,
    };
  }

  const freeMissingRaw = branch.freeMissingPunchesPerMonth.trim();
  const freeMissingPunchesPerMonth = Number(freeMissingRaw);
  if (
    !freeMissingRaw ||
    !Number.isInteger(freeMissingPunchesPerMonth) ||
    freeMissingPunchesPerMonth < 0 ||
    freeMissingPunchesPerMonth > 31
  ) {
    return {
      ok: false,
      error: `${branchLabel}: Số lần miễn phạt quên chấm / tháng phải là số nguyên từ 0 đến 31.`,
    };
  }

  return {
    ok: true,
    payload: {
      latePenaltyMode: branch.latePenaltyMode,
      latePenaltyAmount,
      latePenaltyMaxPerShift,
      earlyLeavePenaltyMode: branch.earlyLeavePenaltyMode,
      earlyLeavePenaltyAmount,
      earlyLeavePenaltyMaxPerShift,
      missingPunchPenalty,
      freeMissingPunchesPerMonth,
    },
  };
}

export function AttendancePenaltiesSettingsSection({
  canRead,
  canUpdate,
  registerForm,
}: {
  canRead: boolean;
  canUpdate: boolean;
  registerForm: RegisterSettingsForm;
}) {
  const penaltiesQuery = useAttendancePenaltiesSettings(canRead);
  const updatePenalties = useUpdateAttendancePenaltiesSettings();

  const [activeBranch, setActiveBranch] =
    useState<PayrollBranchKey>("fullTime");
  const [form, setForm] = useState<AttendancePenaltiesFormState>(
    DEFAULT_ATTENDANCE_PENALTIES_FORM,
  );
  const [savedForm, setSavedForm] = useState<AttendancePenaltiesFormState>(
    DEFAULT_ATTENDANCE_PENALTIES_FORM,
  );
  const [validationError, setValidationError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!penaltiesQuery.data) return;
    const next = toAttendancePenaltiesForm(penaltiesQuery.data);
    setForm(next);
    setSavedForm(next);
    setValidationError("");
    setSavedAt(
      getLatestBranchesUpdatedAt(
        penaltiesQuery.data.fullTime.updatedAt,
        penaltiesQuery.data.partTime.updatedAt,
      ),
    );
  }, [penaltiesQuery.data]);

  const fullTimeDirty = useMemo(
    () => !isAttendancePenaltyBranchEqual(form.fullTime, savedForm.fullTime),
    [form.fullTime, savedForm.fullTime],
  );
  const partTimeDirty = useMemo(
    () => !isAttendancePenaltyBranchEqual(form.partTime, savedForm.partTime),
    [form.partTime, savedForm.partTime],
  );
  const isDirty = fullTimeDirty || partTimeDirty;

  const formRef = useRef(form);
  formRef.current = form;

  const handleSave = useCallback(() => {
    if (!canUpdate || penaltiesQuery.isLoading || updatePenalties.isPending) {
      return;
    }
    const current = formRef.current;

    const fullTimeCheck = validateAndParseAttendancePenaltyBranch(
      current.fullTime,
      "fullTime",
    );
    if (!fullTimeCheck.ok) {
      setValidationError(fullTimeCheck.error);
      setActiveBranch("fullTime");
      toast.error(fullTimeCheck.error);
      return;
    }

    const partTimeCheck = validateAndParseAttendancePenaltyBranch(
      current.partTime,
      "partTime",
    );
    if (!partTimeCheck.ok) {
      setValidationError(partTimeCheck.error);
      setActiveBranch("partTime");
      toast.error(partTimeCheck.error);
      return;
    }

    setValidationError("");
    const payload: UpdateAttendancePenaltiesPayload = {
      fullTime: fullTimeCheck.payload,
      partTime: partTimeCheck.payload,
    };

    updatePenalties.mutate(payload, {
      onSuccess: (updated) => {
        const next = toAttendancePenaltiesForm(updated);
        setForm(next);
        setSavedForm(next);
        setSavedAt(formatTimeHHMM(new Date()));
        toast.success("Đã lưu mức phạt chấm công.");
      },
      onError: (error) => {
        const msg = extractApiErrorMessage(
          error,
          "Không thể lưu mức phạt chấm công.",
        );
        setValidationError(msg);
        toast.error(msg);
      },
    });
  }, [canUpdate, penaltiesQuery.isLoading, updatePenalties]);

  const handleReset = useCallback(() => {
    setForm(savedForm);
    setValidationError("");
  }, [savedForm]);

  const isError =
    penaltiesQuery.isError && !isForbiddenError(penaltiesQuery.error);

  useEffect(() => {
    registerForm({
      hasSaveBar:
        canUpdate && !isError && !isForbiddenError(penaltiesQuery.error),
      isDirty: canUpdate && isDirty,
      isSaving: updatePenalties.isPending,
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
    penaltiesQuery.error,
    registerForm,
    savedAt,
    updatePenalties.isPending,
  ]);

  if (isForbiddenError(penaltiesQuery.error) || isError) {
    return (
      <div className="rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
        Không thể tải mức phạt chấm công. Hãy kiểm tra quyền truy cập của tài
        khoản.
      </div>
    );
  }

  const disabled = !canUpdate || penaltiesQuery.isLoading;
  const branch = form[activeBranch];
  const branchLabel = activeBranch === "fullTime" ? "Full-time" : "Part-time";

  const lateUnitLabel =
    branch.latePenaltyMode === "PER_MINUTE" ? "VND / phút" : "VND / lần";
  const earlyLeaveUnitLabel =
    branch.earlyLeavePenaltyMode === "PER_MINUTE" ? "VND / phút" : "VND / lần";

  const updateActiveBranch = (
    patch: Partial<AttendancePenaltyBranchFormState>,
  ) => {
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
      noValidate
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

      <PayrollBranchSwitcher
        activeBranch={activeBranch}
        onSelectBranch={setActiveBranch}
        fullTimeDirty={fullTimeDirty}
        partTimeDirty={partTimeDirty}
      />

      <fieldset disabled={disabled} className="min-w-0 space-y-4">
        {/* Card 1 — Phạt đi muộn */}
        <SettingsCard
          title="Phạt đi muộn"
          subtitle={`Áp dụng cho nhân viên ${branchLabel} khi đi muộn vượt quá thời gian ân hạn.`}
          badge={<Badge tone="purple">{branchLabel}</Badge>}
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <SettingsField label="Kiểu tính">
              <Select
                value={branch.latePenaltyMode}
                onChange={(event) =>
                  updateActiveBranch({
                    latePenaltyMode: event.target
                      .value as PenaltyCalculationMode,
                  })
                }
              >
                {PENALTY_CALCULATION_MODE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </SettingsField>

            <SettingsField
              label={`Mức phạt (${lateUnitLabel})`}
              hint="Lớn hơn hoặc bằng 0 VND."
            >
              <MoneyInput
                disabled={disabled}
                value={branch.latePenaltyAmount}
                onValueChange={(value) =>
                  updateActiveBranch({ latePenaltyAmount: value })
                }
              />
            </SettingsField>

            <SettingsField
              label="Trần phạt tối đa / ca (VND)"
              hint="Để trống = không giới hạn trần."
            >
              <MoneyInput
                disabled={disabled}
                placeholder="Không giới hạn"
                value={branch.latePenaltyMaxPerShift}
                onValueChange={(value) =>
                  updateActiveBranch({ latePenaltyMaxPerShift: value })
                }
              />
            </SettingsField>
          </div>
        </SettingsCard>

        {/* Card 2 — Phạt về sớm */}
        <SettingsCard
          title="Phạt về sớm"
          subtitle={`Áp dụng cho nhân viên ${branchLabel} khi về sớm vượt ân hạn và không có đơn xin về sớm được duyệt.`}
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <SettingsField label="Kiểu tính">
              <Select
                value={branch.earlyLeavePenaltyMode}
                onChange={(event) =>
                  updateActiveBranch({
                    earlyLeavePenaltyMode: event.target
                      .value as PenaltyCalculationMode,
                  })
                }
              >
                {PENALTY_CALCULATION_MODE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </SettingsField>

            <SettingsField
              label={`Mức phạt (${earlyLeaveUnitLabel})`}
              hint="Lớn hơn hoặc bằng 0 VND."
            >
              <MoneyInput
                disabled={disabled}
                value={branch.earlyLeavePenaltyAmount}
                onValueChange={(value) =>
                  updateActiveBranch({ earlyLeavePenaltyAmount: value })
                }
              />
            </SettingsField>

            <SettingsField
              label="Trần phạt tối đa / ca (VND)"
              hint="Để trống = không giới hạn trần."
            >
              <MoneyInput
                disabled={disabled}
                placeholder="Không giới hạn"
                value={branch.earlyLeavePenaltyMaxPerShift}
                onValueChange={(value) =>
                  updateActiveBranch({ earlyLeavePenaltyMaxPerShift: value })
                }
              />
            </SettingsField>
          </div>
        </SettingsCard>

        {/* Card 3 — Phạt quên chấm công */}
        <SettingsCard
          title="Phạt quên chấm công"
          subtitle={`Mức phạt mỗi lần thiếu lượt chấm vào/ra và hạn mức miễn phạt theo tháng cho nhánh ${branchLabel}.`}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <SettingsField
              label="Mức phạt mỗi lần quên chấm (VND / lần)"
              hint="Lớn hơn hoặc bằng 0 VND."
            >
              <MoneyInput
                disabled={disabled}
                value={branch.missingPunchPenalty}
                onValueChange={(value) =>
                  updateActiveBranch({ missingPunchPenalty: value })
                }
              />
            </SettingsField>

            <SettingsField
              label="Số lần miễn phạt quên chấm / tháng"
              hint="Số nguyên từ 0 đến 31 lần / tháng (tính từ ngày đầu tháng)."
            >
              <Input
                type="number"
                step={1}
                min={0}
                max={31}
                required
                value={branch.freeMissingPunchesPerMonth}
                onChange={(event) =>
                  updateActiveBranch({
                    freeMissingPunchesPerMonth: event.target.value,
                  })
                }
              />
            </SettingsField>
          </div>
        </SettingsCard>
      </fieldset>
    </form>
  );
}

// ============================================================================
// 4. CHỐT LƯƠNG (`payroll-cutoff`)
// ============================================================================

const MAX_PAYSLIP_FOOTER_NOTE_LENGTH = 500;

interface PayrollCutoffFormState {
  cutoffDay: string;
  cutoffTarget: CutoffMonthTarget;
  employeeConfirmDays: string;
  remindEnabled: boolean;
  remindDaysBefore: string;
  overdueRemindEnabled: boolean;
  showCompanyTaxOnPayslip: boolean;
  payslipFooterNote: string;
}

const DEFAULT_PAYROLL_CUTOFF_FORM: PayrollCutoffFormState = {
  cutoffDay: "5",
  cutoffTarget: "NEXT_MONTH",
  employeeConfirmDays: "2",
  remindEnabled: true,
  remindDaysBefore: "2",
  overdueRemindEnabled: true,
  showCompanyTaxOnPayslip: true,
  payslipFooterNote: "",
};

function toPayrollCutoffForm(
  data: PayrollCutoffSettingsResponse,
): PayrollCutoffFormState {
  return {
    cutoffDay: String(data.cutoffDay),
    cutoffTarget: data.cutoffTarget,
    employeeConfirmDays: String(data.employeeConfirmDays),
    remindEnabled: data.remindEnabled,
    remindDaysBefore: String(data.remindDaysBefore),
    overdueRemindEnabled: data.overdueRemindEnabled,
    showCompanyTaxOnPayslip: data.showCompanyTaxOnPayslip,
    payslipFooterNote: data.payslipFooterNote ?? "",
  };
}

function isPayrollCutoffEqual(
  a: PayrollCutoffFormState,
  b: PayrollCutoffFormState,
): boolean {
  return (
    a.cutoffDay === b.cutoffDay &&
    a.cutoffTarget === b.cutoffTarget &&
    a.employeeConfirmDays === b.employeeConfirmDays &&
    a.remindEnabled === b.remindEnabled &&
    a.remindDaysBefore === b.remindDaysBefore &&
    a.overdueRemindEnabled === b.overdueRemindEnabled &&
    a.showCompanyTaxOnPayslip === b.showCompanyTaxOnPayslip &&
    a.payslipFooterNote === b.payslipFooterNote
  );
}

function validateAndParsePayrollCutoff(
  form: PayrollCutoffFormState,
):
  | { ok: true; payload: UpdatePayrollCutoffSettingsPayload }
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
      error: "Ngày chốt lương hàng tháng phải là số nguyên từ 1 đến 28.",
    };
  }

  const confirmDaysRaw = form.employeeConfirmDays.trim();
  const employeeConfirmDays = Number(confirmDaysRaw);
  if (
    !confirmDaysRaw ||
    !Number.isInteger(employeeConfirmDays) ||
    employeeConfirmDays < 1 ||
    employeeConfirmDays > 15
  ) {
    return {
      ok: false,
      error:
        "Thời hạn nhân viên xác nhận phiếu phải là số nguyên từ 1 đến 15 ngày.",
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

  const trimmedFooterNote = form.payslipFooterNote.trim();
  if (trimmedFooterNote.length > MAX_PAYSLIP_FOOTER_NOTE_LENGTH) {
    return {
      ok: false,
      error: `Ghi chú chân phiếu lương không được vượt quá ${MAX_PAYSLIP_FOOTER_NOTE_LENGTH} ký tự.`,
    };
  }

  return {
    ok: true,
    payload: {
      cutoffDay,
      cutoffTarget: form.cutoffTarget,
      employeeConfirmDays,
      remindEnabled: form.remindEnabled,
      ...(parsedRemindDays !== undefined
        ? { remindDaysBefore: parsedRemindDays }
        : {}),
      overdueRemindEnabled: form.overdueRemindEnabled,
      showCompanyTaxOnPayslip: form.showCompanyTaxOnPayslip,
      payslipFooterNote: trimmedFooterNote,
    },
  };
}

interface AutoConfirmSettingsFormState {
  autoConfirmEnabled: boolean;
  autoConfirmDays: string;
  confirmRemindAfterDays: string;
  confirmRemindIntervalHours: string;
}

const DEFAULT_AUTO_CONFIRM_FORM: AutoConfirmSettingsFormState = {
  autoConfirmEnabled: true,
  autoConfirmDays: "3",
  confirmRemindAfterDays: "1",
  confirmRemindIntervalHours: "24",
};

function isAutoConfirmEqual(
  a: AutoConfirmSettingsFormState,
  b: AutoConfirmSettingsFormState,
): boolean {
  return (
    a.autoConfirmEnabled === b.autoConfirmEnabled &&
    a.autoConfirmDays === b.autoConfirmDays &&
    a.confirmRemindAfterDays === b.confirmRemindAfterDays &&
    a.confirmRemindIntervalHours === b.confirmRemindIntervalHours
  );
}

export function PayrollCutoffSettingsSection({
  canRead,
  canUpdate,
  registerForm,
}: {
  canRead: boolean;
  canUpdate: boolean;
  registerForm: RegisterSettingsForm;
}) {
  const cutoffQuery = usePayrollCutoffSettings(canRead);
  const updateCutoff = useUpdatePayrollCutoffSettings();
  const calcSettingsQuery = usePayrollCalculationSettings(canRead);
  const updateCalcSettings = useUpdatePayrollCalculationSettings();

  const [form, setForm] = useState<PayrollCutoffFormState>(
    DEFAULT_PAYROLL_CUTOFF_FORM,
  );
  const [savedForm, setSavedForm] = useState<PayrollCutoffFormState>(
    DEFAULT_PAYROLL_CUTOFF_FORM,
  );
  const [autoForm, setAutoForm] = useState<AutoConfirmSettingsFormState>(
    DEFAULT_AUTO_CONFIRM_FORM,
  );
  const [savedAutoForm, setSavedAutoForm] =
    useState<AutoConfirmSettingsFormState>(DEFAULT_AUTO_CONFIRM_FORM);
  const [validationError, setValidationError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!cutoffQuery.data) return;
    const next = toPayrollCutoffForm(cutoffQuery.data);
    setForm(next);
    setSavedForm(next);
    setValidationError("");
    setSavedAt(formatTimeHHMM(cutoffQuery.data.updatedAt));
  }, [cutoffQuery.data]);

  useEffect(() => {
    if (!calcSettingsQuery.data) return;
    const nextAuto: AutoConfirmSettingsFormState = {
      autoConfirmEnabled: calcSettingsQuery.data.autoConfirmEnabled ?? true,
      autoConfirmDays: String(calcSettingsQuery.data.autoConfirmDays ?? 3),
      confirmRemindAfterDays: String(
        calcSettingsQuery.data.confirmRemindAfterDays ?? 1,
      ),
      confirmRemindIntervalHours: String(
        calcSettingsQuery.data.confirmRemindIntervalHours ?? 24,
      ),
    };
    setAutoForm(nextAuto);
    setSavedAutoForm(nextAuto);
  }, [calcSettingsQuery.data]);

  const cutoffDirty = useMemo(
    () => !isPayrollCutoffEqual(form, savedForm),
    [form, savedForm],
  );
  const autoDirty = useMemo(
    () => !isAutoConfirmEqual(autoForm, savedAutoForm),
    [autoForm, savedAutoForm],
  );
  const isDirty = cutoffDirty || autoDirty;

  const formRef = useRef(form);
  formRef.current = form;
  const autoFormRef = useRef(autoForm);
  autoFormRef.current = autoForm;
  const cutoffDirtyRef = useRef(cutoffDirty);
  cutoffDirtyRef.current = cutoffDirty;
  const autoDirtyRef = useRef(autoDirty);
  autoDirtyRef.current = autoDirty;

  const isSaving = updateCutoff.isPending || updateCalcSettings.isPending;

  const handleSave = useCallback(async () => {
    if (
      !canUpdate ||
      cutoffQuery.isLoading ||
      calcSettingsQuery.isLoading ||
      updateCutoff.isPending ||
      updateCalcSettings.isPending
    ) {
      return;
    }
    const check = validateAndParsePayrollCutoff(formRef.current);
    if (!check.ok) {
      setValidationError(check.error);
      toast.error(check.error);
      return;
    }

    const autoCheck = validatePayrollAutoConfirmSettings(autoFormRef.current);
    if (!autoCheck.ok) {
      setValidationError(autoCheck.error);
      toast.error(autoCheck.error);
      return;
    }

    setValidationError("");
    const shouldSaveCutoff = cutoffDirtyRef.current || !autoDirtyRef.current;
    const shouldSaveAuto = autoDirtyRef.current;

    try {
      if (shouldSaveCutoff) {
        const updated = await updateCutoff.mutateAsync(check.payload);
        const next = toPayrollCutoffForm(updated);
        setForm(next);
        setSavedForm(next);
      }

      if (shouldSaveAuto) {
        const updatedSettings = await updateCalcSettings.mutateAsync(
          autoCheck.payload,
        );
        const nextAuto: AutoConfirmSettingsFormState = {
          autoConfirmEnabled: updatedSettings.autoConfirmEnabled ?? true,
          autoConfirmDays: String(updatedSettings.autoConfirmDays ?? 3),
          confirmRemindAfterDays: String(
            updatedSettings.confirmRemindAfterDays ?? 1,
          ),
          confirmRemindIntervalHours: String(
            updatedSettings.confirmRemindIntervalHours ?? 24,
          ),
        };
        setAutoForm(nextAuto);
        setSavedAutoForm(nextAuto);
      }

      setSavedAt(formatTimeHHMM(new Date()));
      if (shouldSaveCutoff && !shouldSaveAuto) {
        toast.success("Đã lưu cài đặt chốt lương.");
      }
    } catch (error) {
      const msg = extractApiErrorMessage(
        error,
        "Không thể lưu cài đặt chốt lương.",
      );
      setValidationError(msg);
      if (shouldSaveCutoff && !shouldSaveAuto) {
        toast.error(msg);
      }
    }
  }, [
    canUpdate,
    calcSettingsQuery.isLoading,
    cutoffQuery.isLoading,
    updateCalcSettings,
    updateCutoff,
  ]);

  const handleReset = useCallback(() => {
    setForm(savedForm);
    setAutoForm(savedAutoForm);
    setValidationError("");
  }, [savedAutoForm, savedForm]);

  const isForbidden = isForbiddenError(cutoffQuery.error);
  const isError = cutoffQuery.isError && !isForbidden;

  useEffect(() => {
    registerForm({
      hasSaveBar: canUpdate && !isError && !isForbidden,
      isDirty: canUpdate && isDirty,
      isSaving,
      savedAt,
      save: () => void handleSave(),
      reset: handleReset,
    });
  }, [
    canUpdate,
    handleReset,
    handleSave,
    isDirty,
    isError,
    isForbidden,
    isSaving,
    registerForm,
    savedAt,
  ]);

  if (isForbidden || isError) {
    return (
      <div className="rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
        Không thể tải cài đặt chốt lương. Hãy kiểm tra quyền truy cập của tài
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

  const updateField = (patch: Partial<PayrollCutoffFormState>) => {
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
        {/* Card 1 — Lịch hạn chốt lương & Xác nhận phiếu */}
        <SettingsCard
          title="Lịch hạn chốt lương & Xác nhận phiếu"
          subtitle="Thiết lập ngày hạn chốt bảng lương hàng tháng và thời hạn nhân viên phản hồi phiếu lương."
        >
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <SettingsField
                label="Ngày chốt lương hàng tháng"
                hint="Số nguyên từ 1 đến 28."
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
                hint="Chốt cùng tháng hay sang tháng kế tiếp."
              >
                <Select
                  value={form.cutoffTarget}
                  onChange={(event) =>
                    updateField({
                      cutoffTarget: event.target.value as CutoffMonthTarget,
                    })
                  }
                >
                  {CUTOFF_MONTH_TARGET_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </SettingsField>

              <SettingsField
                label="Thời hạn nhân viên xác nhận phiếu (ngày)"
                hint="Số nguyên từ 1 đến 15 ngày."
              >
                <Input
                  type="number"
                  min={1}
                  max={15}
                  step={1}
                  required
                  value={form.employeeConfirmDays}
                  onChange={(event) =>
                    updateField({ employeeConfirmDays: event.target.value })
                  }
                />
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
                      Ví dụ: Bảng lương tháng 11 có hạn chốt vào ngày{" "}
                      <strong className="text-ink">{previewDate}</strong> (
                      {form.cutoffTarget === "NEXT_MONTH"
                        ? "Tháng kế tiếp"
                        : "Cùng tháng"}
                      ).
                    </>
                  ) : (
                    "Nhập ngày chốt lương hợp lệ từ 1 đến 28 để xem ví dụ minh họa."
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

        {/* Card 1B — Tự động xác nhận & Nhắc phiếu lương (N ngày, mặc định 3) */}
        <SettingsCard
          title={PAYROLL_MESSAGES.automation.settingsCardTitle}
          subtitle={PAYROLL_MESSAGES.automation.settingsCardSubtitle}
        >
          <div className="space-y-4">
            <SettingsSwitchRow
              label={PAYROLL_MESSAGES.automation.autoConfirmEnabledLabel}
              description={PAYROLL_MESSAGES.automation.autoConfirmEnabledDesc}
              checked={autoForm.autoConfirmEnabled}
              disabled={disabled || calcSettingsQuery.isLoading}
              onCheckedChange={(checked) => {
                setValidationError("");
                setAutoForm((prev) => ({
                  ...prev,
                  autoConfirmEnabled: checked,
                }));
              }}
            />

            <div className="grid gap-4 sm:grid-cols-3">
              <SettingsField
                label={PAYROLL_MESSAGES.automation.autoConfirmDaysLabel}
                hint={PAYROLL_MESSAGES.automation.autoConfirmDaysHint}
              >
                <Input
                  type="number"
                  min={1}
                  max={30}
                  step={1}
                  required
                  disabled={disabled || calcSettingsQuery.isLoading}
                  value={autoForm.autoConfirmDays}
                  onChange={(event) => {
                    setValidationError("");
                    setAutoForm((prev) => ({
                      ...prev,
                      autoConfirmDays: event.target.value,
                    }));
                  }}
                />
              </SettingsField>

              <SettingsField
                label={PAYROLL_MESSAGES.automation.remindAfterDaysLabel}
                hint={PAYROLL_MESSAGES.automation.remindAfterDaysHint}
              >
                <Input
                  type="number"
                  min={0}
                  max={29}
                  step={1}
                  required
                  disabled={disabled || calcSettingsQuery.isLoading}
                  value={autoForm.confirmRemindAfterDays}
                  onChange={(event) => {
                    setValidationError("");
                    setAutoForm((prev) => ({
                      ...prev,
                      confirmRemindAfterDays: event.target.value,
                    }));
                  }}
                />
              </SettingsField>

              <SettingsField
                label={PAYROLL_MESSAGES.automation.remindIntervalHoursLabel}
                hint={PAYROLL_MESSAGES.automation.remindIntervalHoursHint}
              >
                <Input
                  type="number"
                  min={1}
                  max={168}
                  step={1}
                  required
                  disabled={disabled || calcSettingsQuery.isLoading}
                  value={autoForm.confirmRemindIntervalHours}
                  onChange={(event) => {
                    setValidationError("");
                    setAutoForm((prev) => ({
                      ...prev,
                      confirmRemindIntervalHours: event.target.value,
                    }));
                  }}
                />
              </SettingsField>
            </div>
          </div>
        </SettingsCard>

        {/* Card 2 — Thông báo nhắc hạn */}
        <SettingsCard
          title="Thông báo nhắc hạn"
          subtitle="Cấu hình nhắc việc tự động trước hạn chốt và khi quá hạn chưa hoàn tất bảng lương."
        >
          <div className="space-y-4">
            <SettingsSwitchRow
              label="Nhắc trước hạn chốt"
              description="Gửi thông báo nhắc HR và người phụ trách trước khi đến ngày chốt lương."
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
              description="Gửi thông báo nhắc nếu đã qua ngày chốt mà bảng lương vẫn còn phiếu nháp hoặc chưa lập."
              checked={form.overdueRemindEnabled}
              disabled={disabled}
              onCheckedChange={(checked) =>
                updateField({ overdueRemindEnabled: checked })
              }
            />

            <div className="flex items-start gap-2.5 rounded-xl border border-cyan-200 bg-accent-cyan/15 px-3.5 py-2.5 text-xs text-cyan-950 sm:text-sm">
              <Info className="mt-0.5 size-4 shrink-0 text-cyan-700" aria-hidden="true" />
              <span>
                Quá hạn chỉ gửi thông báo nhắc, hệ thống không tự động khóa bảng
                lương.
              </span>
            </div>
          </div>
        </SettingsCard>

        {/* Card 3 — Hiển thị trên phiếu lương */}
        <SettingsCard
          title="Hiển thị trên phiếu lương"
          subtitle="Đồng bộ 2 chiều với mục Chung → Công ty khi xem hoặc in phiếu lương."
        >
          <div className="space-y-4">
            <SettingsSwitchRow
              label="Hiển thị MST trên phiếu lương"
              description="Khi tắt, mã số thuế công ty sẽ tự động ẩn khỏi mẫu in phiếu lương."
              checked={form.showCompanyTaxOnPayslip}
              disabled={disabled}
              onCheckedChange={(checked) =>
                updateField({ showCompanyTaxOnPayslip: checked })
              }
            />

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="payroll-cutoff-payslip-footer-note"
                  className="text-sm font-medium text-ink"
                >
                  Ghi chú chân phiếu lương
                </label>
                <span className="text-xs tabular-nums text-ink-subtle">
                  {form.payslipFooterNote.length}/
                  {MAX_PAYSLIP_FOOTER_NOTE_LENGTH}
                </span>
              </div>
              <Textarea
                id="payroll-cutoff-payslip-footer-note"
                rows={3}
                maxLength={MAX_PAYSLIP_FOOTER_NOTE_LENGTH}
                value={form.payslipFooterNote}
                onChange={(event) =>
                  updateField({ payslipFooterNote: event.target.value })
                }
                placeholder="VD: Mọi thắc mắc về phiếu lương vui lòng liên hệ phòng Nhân sự trong vòng 3 ngày làm việc."
              />
              <p className="text-xs text-ink-subtle">
                Tối đa {MAX_PAYSLIP_FOOTER_NOTE_LENGTH} ký tự. Để trống nếu
                không hiển thị ghi chú cuối phiếu.
              </p>
            </div>
          </div>
        </SettingsCard>
      </fieldset>
    </form>
  );
}
