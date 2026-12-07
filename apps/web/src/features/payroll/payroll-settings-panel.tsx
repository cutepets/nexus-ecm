"use client";

import { FormEvent, useEffect, useState } from "react";
import { RotateCcw, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { useAuthStore } from "@/stores/auth-store";
import {
  getPayrollPermissionScope,
  isForbiddenError,
  PAYROLL_ROUNDING_MODE_OPTIONS,
  type PayrollCalculationSettings,
  type PayrollRoundingMode,
  type UpdatePayrollCalculationSettingsPayload,
  usePayrollCalculationSettings,
  useUpdatePayrollCalculationSettings,
} from "@/features/payroll/api";
import { formatVnDateTime } from "@/lib/vn-time";
import { PAYROLL_MESSAGES } from "./payroll-messages";
import {
  validatePayrollAdvanceLimit,
  validatePayrollAutoConfirmSettings,
} from "./payslip-stage3c-utils";

interface SettingsFormState {
  defaultHoursPerWorkUnit: string;
  roundingUnit: string;
  roundingMode: PayrollRoundingMode;
  socialInsuranceRate: string;
  probationRate: string;
  probationAppliesToAllowances: boolean;
  fullTimeAllowedOffDays: string;
  fullTimeAttendanceBonus: string;
  fullTimeMinShiftRatioForAttendanceDay: string;
  partTimeStandardHoursPerDay: string;
  partTimeAttendanceBonus: string;
  noWeekendOffCondition: boolean;
  approvedLeaveOnScheduledWeekendLosesBonus: boolean;
  maxSalaryAdvancePercent: string;
  autoConfirmEnabled: boolean;
  autoConfirmDays: string;
  confirmRemindAfterDays: string;
  confirmRemindIntervalHours: string;
}

const DEFAULT_FORM: SettingsFormState = {
  defaultHoursPerWorkUnit: "5",
  roundingUnit: "1000",
  roundingMode: "NEAREST",
  socialInsuranceRate: "10.5",
  probationRate: "80",
  probationAppliesToAllowances: true,
  fullTimeAllowedOffDays: "2",
  fullTimeAttendanceBonus: "0",
  fullTimeMinShiftRatioForAttendanceDay: "0.5",
  partTimeStandardHoursPerDay: "4",
  partTimeAttendanceBonus: "0",
  noWeekendOffCondition: true,
  approvedLeaveOnScheduledWeekendLosesBonus: true,
  maxSalaryAdvancePercent: "50",
  autoConfirmEnabled: true,
  autoConfirmDays: "3",
  confirmRemindAfterDays: "1",
  confirmRemindIntervalHours: "24",
};

function moneyToInput(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return String(Math.round(value));
}

function toFormState(data: PayrollCalculationSettings): SettingsFormState {
  return {
    defaultHoursPerWorkUnit: String(data.defaultHoursPerWorkUnit),
    roundingUnit: moneyToInput(data.roundingUnit),
    roundingMode: data.roundingMode,
    socialInsuranceRate: String(data.socialInsuranceRate),
    probationRate: String(data.probationRate),
    probationAppliesToAllowances: data.probationAppliesToAllowances,
    fullTimeAllowedOffDays: String(data.fullTimeAllowedOffDays),
    fullTimeAttendanceBonus: moneyToInput(data.fullTimeAttendanceBonus),
    fullTimeMinShiftRatioForAttendanceDay: String(
      data.fullTimeMinShiftRatioForAttendanceDay,
    ),
    partTimeStandardHoursPerDay: String(data.partTimeStandardHoursPerDay),
    partTimeAttendanceBonus: moneyToInput(data.partTimeAttendanceBonus),
    noWeekendOffCondition: data.noWeekendOffCondition,
    approvedLeaveOnScheduledWeekendLosesBonus:
      data.approvedLeaveOnScheduledWeekendLosesBonus,
    maxSalaryAdvancePercent:
      data.maxSalaryAdvancePercent === null ||
      data.maxSalaryAdvancePercent === undefined
        ? ""
        : String(data.maxSalaryAdvancePercent),
    autoConfirmEnabled: data.autoConfirmEnabled ?? true,
    autoConfirmDays: String(data.autoConfirmDays ?? 3),
    confirmRemindAfterDays: String(data.confirmRemindAfterDays ?? 1),
    confirmRemindIntervalHours: String(data.confirmRemindIntervalHours ?? 24),
  };
}

export function PayrollSettingsPanel() {
  const user = useAuthStore((s) => s.user);
  const canRead = getPayrollPermissionScope(user, "payroll:read") === "ALL";
  const canUpdate = getPayrollPermissionScope(user, "payroll:update") === "ALL";

  const settingsQuery = usePayrollCalculationSettings(canRead);
  const updateSettings = useUpdatePayrollCalculationSettings();

  const [form, setForm] = useState<SettingsFormState>(DEFAULT_FORM);
  const [validationError, setValidationError] = useState("");

  useEffect(() => {
    if (settingsQuery.data) {
      setForm(toFormState(settingsQuery.data));
      setValidationError("");
    }
  }, [settingsQuery.data]);

  if (!canRead || isForbiddenError(settingsQuery.error)) {
    return null;
  }

  const disabled =
    !canUpdate || settingsQuery.isLoading || updateSettings.isPending;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canUpdate) return;
    setValidationError("");

    const defaultHoursPerWorkUnit = Number(form.defaultHoursPerWorkUnit);
    const roundingUnit = Number(form.roundingUnit);
    const socialInsuranceRate = Number(form.socialInsuranceRate);
    const probationRate = Number(form.probationRate);
    const fullTimeAllowedOffDays = Number(form.fullTimeAllowedOffDays);
    const fullTimeAttendanceBonus = Number(form.fullTimeAttendanceBonus || 0);
    const fullTimeMinShiftRatioForAttendanceDay = Number(
      form.fullTimeMinShiftRatioForAttendanceDay,
    );
    const partTimeStandardHoursPerDay = Number(
      form.partTimeStandardHoursPerDay,
    );
    const partTimeAttendanceBonus = Number(form.partTimeAttendanceBonus || 0);

    if (
      !Number.isFinite(defaultHoursPerWorkUnit) ||
      defaultHoursPerWorkUnit < 0.01 ||
      defaultHoursPerWorkUnit > 24
    ) {
      setValidationError("Giờ/công mặc định phải lớn hơn 0 và tối đa 24");
      return;
    }

    if (
      !Number.isInteger(roundingUnit) ||
      roundingUnit < 1 ||
      roundingUnit > 1_000_000
    ) {
      setValidationError(
        "Đơn vị làm tròn phải là số nguyên từ 1 đến 1.000.000 VND",
      );
      return;
    }

    if (
      !Number.isFinite(probationRate) ||
      probationRate < 0 ||
      probationRate > 100
    ) {
      setValidationError("Tỷ lệ lương thử việc phải từ 0 đến 100%");
      return;
    }

    if (
      !Number.isInteger(fullTimeAllowedOffDays) ||
      fullTimeAllowedOffDays < 0 ||
      fullTimeAllowedOffDays > 31
    ) {
      setValidationError(
        "Số ngày nghỉ cho phép / tháng phải là số nguyên từ 0 đến 31",
      );
      return;
    }

    if (
      !Number.isFinite(fullTimeAttendanceBonus) ||
      fullTimeAttendanceBonus < 0
    ) {
      setValidationError(
        "Tiền thưởng chuyên cần Full-time phải lớn hơn hoặc bằng 0",
      );
      return;
    }

    if (
      !Number.isFinite(fullTimeMinShiftRatioForAttendanceDay) ||
      fullTimeMinShiftRatioForAttendanceDay < 0.01 ||
      fullTimeMinShiftRatioForAttendanceDay > 1
    ) {
      setValidationError(
        "Tỷ lệ ca tối thiểu tính ngày chuyên cần phải lớn hơn 0 và tối đa 1",
      );
      return;
    }

    if (
      !Number.isFinite(partTimeStandardHoursPerDay) ||
      partTimeStandardHoursPerDay < 0.01 ||
      partTimeStandardHoursPerDay > 24
    ) {
      setValidationError(
        "Giờ chuẩn mỗi ngày Part-time phải lớn hơn 0 và tối đa 24",
      );
      return;
    }

    if (
      !Number.isFinite(partTimeAttendanceBonus) ||
      partTimeAttendanceBonus < 0
    ) {
      setValidationError(
        "Tiền thưởng chuyên cần Part-time phải lớn hơn hoặc bằng 0",
      );
      return;
    }

    if (
      !Number.isFinite(socialInsuranceRate) ||
      socialInsuranceRate < 0 ||
      socialInsuranceRate > 100
    ) {
      setValidationError("Tỷ lệ BHXH phải từ 0 đến 100%");
      return;
    }

    const advanceLimitCheck = validatePayrollAdvanceLimit(
      form.maxSalaryAdvancePercent,
    );
    if (!advanceLimitCheck.ok) {
      setValidationError(advanceLimitCheck.error);
      return;
    }

    const autoConfirmCheck = validatePayrollAutoConfirmSettings({
      autoConfirmEnabled: form.autoConfirmEnabled,
      autoConfirmDays: form.autoConfirmDays,
      confirmRemindAfterDays: form.confirmRemindAfterDays,
      confirmRemindIntervalHours: form.confirmRemindIntervalHours,
    });
    if (!autoConfirmCheck.ok) {
      setValidationError(autoConfirmCheck.error);
      return;
    }

    const payload: UpdatePayrollCalculationSettingsPayload = {
      defaultHoursPerWorkUnit,
      roundingUnit,
      roundingMode: form.roundingMode,
      socialInsuranceRate,
      probationRate,
      probationAppliesToAllowances: form.probationAppliesToAllowances,
      fullTimeAllowedOffDays,
      fullTimeAttendanceBonus,
      fullTimeMinShiftRatioForAttendanceDay,
      partTimeStandardHoursPerDay,
      partTimeAttendanceBonus,
      noWeekendOffCondition: form.noWeekendOffCondition,
      approvedLeaveOnScheduledWeekendLosesBonus:
        form.approvedLeaveOnScheduledWeekendLosesBonus,
      maxSalaryAdvancePercent: advanceLimitCheck.value,
      ...autoConfirmCheck.payload,
    };

    updateSettings.mutate(payload);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-6 rounded-card border border-border bg-card p-4 shadow-card sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-ink">Tham số tính lương</h2>
        {settingsQuery.data?.updatedAt ? (
          <span className="text-xs text-ink-muted">
            Cập nhật: {formatVnDateTime(settingsQuery.data.updatedAt)}
          </span>
        ) : null}
      </div>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-ink">Giờ công & làm tròn</h3>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">
              Giờ / công mặc định
            </span>
            <Input
              type="number"
              step="0.01"
              min={0.01}
              max={24}
              required
              disabled={disabled}
              value={form.defaultHoursPerWorkUnit}
              onChange={(event) =>
                setForm({
                  ...form,
                  defaultHoursPerWorkUnit: event.target.value,
                })
              }
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">
              Đơn vị làm tròn (VND)
            </span>
            <MoneyInput
              required
              disabled={disabled}
              value={form.roundingUnit}
              onValueChange={(value) =>
                setForm({ ...form, roundingUnit: value })
              }
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">Kiểu làm tròn</span>
            <Select
              disabled={disabled}
              value={form.roundingMode}
              onChange={(event) =>
                setForm({
                  ...form,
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
          </label>
        </div>
      </section>

      <section className="space-y-3 border-t border-border pt-5">
        <h3 className="text-sm font-semibold text-ink">Lương thử việc</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">
              Tỷ lệ lương thử việc (%)
            </span>
            <Input
              type="number"
              step="0.01"
              min={0}
              max={100}
              required
              disabled={disabled}
              value={form.probationRate}
              onChange={(event) =>
                setForm({ ...form, probationRate: event.target.value })
              }
            />
          </label>
          <label className="flex items-center gap-2.5 self-end rounded-xl border border-border px-3 py-2.5 text-sm text-ink">
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-ink"
              disabled={disabled}
              checked={form.probationAppliesToAllowances}
              onChange={(event) =>
                setForm({
                  ...form,
                  probationAppliesToAllowances: event.target.checked,
                })
              }
            />
            <span>Áp dụng tỷ lệ thử việc cho cả phụ cấp (thâm niên &amp; trách nhiệm)</span>
          </label>
        </div>
      </section>

      <section className="space-y-3 border-t border-border pt-5">
        <h3 className="text-sm font-semibold text-ink">
          Chuyên cần Full-time
        </h3>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">
              Số ngày nghỉ cho phép / tháng
            </span>
            <Input
              type="number"
              step="1"
              min={0}
              max={31}
              required
              disabled={disabled}
              value={form.fullTimeAllowedOffDays}
              onChange={(event) =>
                setForm({
                  ...form,
                  fullTimeAllowedOffDays: event.target.value,
                })
              }
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">
              Tiền thưởng chuyên cần Full-time (VND)
            </span>
            <MoneyInput
              disabled={disabled}
              value={form.fullTimeAttendanceBonus}
              onValueChange={(value) =>
                setForm({ ...form, fullTimeAttendanceBonus: value })
              }
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">
              Tỷ lệ ca tối thiểu tính 1 ngày chuyên cần
            </span>
            <Input
              type="number"
              step="0.01"
              min={0.01}
              max={1}
              required
              disabled={disabled}
              value={form.fullTimeMinShiftRatioForAttendanceDay}
              onChange={(event) =>
                setForm({
                  ...form,
                  fullTimeMinShiftRatioForAttendanceDay: event.target.value,
                })
              }
            />
            <span className="block text-xs text-ink-muted">
              Mặc định 0.5 — làm đủ ít nhất nửa ca tính 1 ngày chuyên cần.
            </span>
          </label>
        </div>
      </section>

      <section className="space-y-3 border-t border-border pt-5">
        <h3 className="text-sm font-semibold text-ink">
          Chuyên cần Part-time
        </h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">
              Giờ chuẩn mỗi ngày
            </span>
            <Input
              type="number"
              step="0.01"
              min={0.01}
              max={24}
              required
              disabled={disabled}
              value={form.partTimeStandardHoursPerDay}
              onChange={(event) =>
                setForm({
                  ...form,
                  partTimeStandardHoursPerDay: event.target.value,
                })
              }
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">
              Tiền thưởng chuyên cần Part-time (VND)
            </span>
            <MoneyInput
              disabled={disabled}
              value={form.partTimeAttendanceBonus}
              onValueChange={(value) =>
                setForm({ ...form, partTimeAttendanceBonus: value })
              }
            />
          </label>
        </div>
      </section>

      <section className="space-y-3 border-t border-border pt-5">
        <h3 className="text-sm font-semibold text-ink">
          Điều kiện cuối tuần &amp; BHXH
        </h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex items-center gap-2.5 rounded-xl border border-border px-3 py-2.5 text-sm text-ink">
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-ink"
              disabled={disabled}
              checked={form.noWeekendOffCondition}
              onChange={(event) =>
                setForm({
                  ...form,
                  noWeekendOffCondition: event.target.checked,
                })
              }
            />
            <span>Không nghỉ thứ 7 &amp; Chủ nhật (chỉ ngày được xếp ca)</span>
          </label>
          <label className="flex items-center gap-2.5 rounded-xl border border-border px-3 py-2.5 text-sm text-ink">
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-ink"
              disabled={disabled}
              checked={form.approvedLeaveOnScheduledWeekendLosesBonus}
              onChange={(event) =>
                setForm({
                  ...form,
                  approvedLeaveOnScheduledWeekendLosesBonus:
                    event.target.checked,
                })
              }
            />
            <span>
              Nghỉ phép đã duyệt vào T7/CN có xếp ca vẫn mất chuyên cần
            </span>
          </label>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">
              Tỷ lệ BHXH (%) — tính trên Lương BHXH
            </span>
            <Input
              type="number"
              step="0.01"
              min={0}
              max={100}
              required
              disabled={disabled}
              value={form.socialInsuranceRate}
              onChange={(event) =>
                setForm({ ...form, socialInsuranceRate: event.target.value })
              }
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">
              {PAYROLL_MESSAGES.salaryAdvance.settingsLimitLabel}
            </span>
            <Input
              type="number"
              step="1"
              min={0}
              max={100}
              disabled={disabled}
              placeholder="50"
              value={form.maxSalaryAdvancePercent}
              onChange={(event) =>
                setForm({
                  ...form,
                  maxSalaryAdvancePercent: event.target.value,
                })
              }
            />
            <span className="block text-xs text-ink-muted">
              {PAYROLL_MESSAGES.salaryAdvance.settingsLimitHint}
            </span>
          </label>
        </div>
      </section>

      <section className="space-y-3 border-t border-border pt-5">
        <h3 className="text-sm font-semibold text-ink">
          {PAYROLL_MESSAGES.automation.settingsCardTitle}
        </h3>
        <label className="flex items-center gap-2.5 rounded-xl border border-border px-3 py-2.5 text-sm text-ink">
          <input
            type="checkbox"
            className="size-4 shrink-0 accent-ink"
            disabled={disabled}
            checked={form.autoConfirmEnabled}
            onChange={(event) =>
              setForm({
                ...form,
                autoConfirmEnabled: event.target.checked,
              })
            }
          />
          <span>{PAYROLL_MESSAGES.automation.autoConfirmEnabledLabel}</span>
        </label>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">
              {PAYROLL_MESSAGES.automation.autoConfirmDaysLabel}
            </span>
            <Input
              type="number"
              step="1"
              min={1}
              max={30}
              required
              disabled={disabled}
              value={form.autoConfirmDays}
              onChange={(event) =>
                setForm({ ...form, autoConfirmDays: event.target.value })
              }
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">
              {PAYROLL_MESSAGES.automation.remindAfterDaysLabel}
            </span>
            <Input
              type="number"
              step="1"
              min={0}
              max={29}
              required
              disabled={disabled}
              value={form.confirmRemindAfterDays}
              onChange={(event) =>
                setForm({
                  ...form,
                  confirmRemindAfterDays: event.target.value,
                })
              }
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">
              {PAYROLL_MESSAGES.automation.remindIntervalHoursLabel}
            </span>
            <Input
              type="number"
              step="1"
              min={1}
              max={168}
              required
              disabled={disabled}
              value={form.confirmRemindIntervalHours}
              onChange={(event) =>
                setForm({
                  ...form,
                  confirmRemindIntervalHours: event.target.value,
                })
              }
            />
          </label>
        </div>
      </section>

      {validationError ? (
        <p className="text-sm text-rose-600">{validationError}</p>
      ) : null}

      {canUpdate ? (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          <Button
            type="button"
            variant="secondary"
            className="min-h-11"
            disabled={disabled || !settingsQuery.data}
            onClick={() => {
              if (!settingsQuery.data) return;
              setForm(toFormState(settingsQuery.data));
              setValidationError("");
            }}
          >
            <RotateCcw /> Đặt lại
          </Button>
          <Button type="submit" className="min-h-11" disabled={disabled}>
            <Save /> {updateSettings.isPending ? "Đang lưu…" : "Lưu"}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
