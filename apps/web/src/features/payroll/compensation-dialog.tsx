"use client";

import { FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { vnTodayIso } from "@/lib/vn-time";
import {
  type CompensationEmployee,
  type CreateCompensationPayload,
  type EmployeeCompensation,
  type UpdateCompensationPayload,
} from "./api";

const MANUAL_EMPLOYEE_OPTION = "__manual__";

interface CompensationFormState {
  employeeId: string;
  manualEmployeeId: string;
  effectiveFrom: string;
  hourlyRate: string;
  hoursPerWorkUnit: string;
  seniorityAllowance: string;
  responsibilityAllowance: string;
  salesBonusRate: string;
  spaBonusRate: string;
  socialInsuranceApplies: boolean;
  socialInsuranceSalary: string;
  note: string;
}

function moneyToInput(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "0";
  return String(Math.round(value));
}

function buildInitialState(
  editing: EmployeeCompensation | null,
  defaultEmployeeId: string,
  defaultHoursPerWorkUnit: number,
  canReadEmployees: boolean,
  hasOptions: boolean,
  initialValues?: EmployeeCompensation | null,
): CompensationFormState {
  if (editing) {
    return {
      employeeId: editing.employeeId,
      manualEmployeeId: "",
      effectiveFrom: editing.effectiveFrom.slice(0, 10),
      hourlyRate: moneyToInput(editing.hourlyRate),
      hoursPerWorkUnit: String(editing.hoursPerWorkUnit),
      seniorityAllowance: moneyToInput(editing.seniorityAllowance),
      responsibilityAllowance: moneyToInput(editing.responsibilityAllowance),
      salesBonusRate: String(editing.salesBonusRate),
      spaBonusRate: String(editing.spaBonusRate),
      socialInsuranceApplies: editing.socialInsuranceApplies,
      socialInsuranceSalary: moneyToInput(editing.socialInsuranceSalary),
      note: editing.note ?? "",
    };
  }
  const initialEmployeeId =
    defaultEmployeeId || (!canReadEmployees && !hasOptions ? MANUAL_EMPLOYEE_OPTION : "");
  return {
    employeeId: initialEmployeeId,
    manualEmployeeId: "",
    effectiveFrom: vnTodayIso(),
    hourlyRate: initialValues ? moneyToInput(initialValues.hourlyRate) : "",
    hoursPerWorkUnit: String(
      initialValues?.hoursPerWorkUnit ?? defaultHoursPerWorkUnit,
    ),
    seniorityAllowance: initialValues
      ? moneyToInput(initialValues.seniorityAllowance)
      : "0",
    responsibilityAllowance: initialValues
      ? moneyToInput(initialValues.responsibilityAllowance)
      : "0",
    salesBonusRate: String(initialValues?.salesBonusRate ?? 0),
    spaBonusRate: String(initialValues?.spaBonusRate ?? 0),
    socialInsuranceApplies: initialValues?.socialInsuranceApplies ?? false,
    socialInsuranceSalary: initialValues
      ? moneyToInput(initialValues.socialInsuranceSalary)
      : "0",
    note: "",
  };
}

export interface CompensationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: EmployeeCompensation | null;
  lockedEmployee?: CompensationEmployee;
  initialValues?: EmployeeCompensation | null;
  employees: CompensationEmployee[];
  canReadEmployees: boolean;
  defaultEmployeeId?: string;
  defaultHoursPerWorkUnit: number;
  pending: boolean;
  onCreate: (payload: CreateCompensationPayload) => void;
  onUpdate: (id: string, payload: UpdateCompensationPayload) => void;
}

export function CompensationDialog({
  open,
  onOpenChange,
  editing,
  lockedEmployee,
  initialValues,
  employees,
  canReadEmployees,
  defaultEmployeeId = "",
  defaultHoursPerWorkUnit,
  pending,
  onCreate,
  onUpdate,
}: CompensationDialogProps) {
  const effectiveDefaultEmployeeId = lockedEmployee?.id ?? defaultEmployeeId;
  const [form, setForm] = useState<CompensationFormState>(() =>
    buildInitialState(
      editing,
      effectiveDefaultEmployeeId,
      defaultHoursPerWorkUnit,
      canReadEmployees,
      employees.length > 0,
      initialValues,
    ),
  );
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setForm(
      buildInitialState(
        editing,
        effectiveDefaultEmployeeId,
        defaultHoursPerWorkUnit,
        canReadEmployees,
        employees.length > 0,
        initialValues,
      ),
    );
    setError("");
  }, [
    open,
    editing,
    effectiveDefaultEmployeeId,
    defaultHoursPerWorkUnit,
    canReadEmployees,
    employees.length,
    initialValues,
  ]);

  const resolvedEmployeeId = lockedEmployee
    ? lockedEmployee.id
    : form.employeeId === MANUAL_EMPLOYEE_OPTION
      ? form.manualEmployeeId.trim()
      : form.employeeId.trim();

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");

    if (!editing && !resolvedEmployeeId) {
      setError("Vui lòng chọn nhân viên");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.effectiveFrom)) {
      setError("Ngày hiệu lực không hợp lệ");
      return;
    }

    const hourlyRate = Number(form.hourlyRate);
    const hoursPerWorkUnit = Number(form.hoursPerWorkUnit);
    const seniorityAllowance = Number(form.seniorityAllowance || 0);
    const responsibilityAllowance = Number(form.responsibilityAllowance || 0);
    const salesBonusRate = Number(form.salesBonusRate || 0);
    const spaBonusRate = Number(form.spaBonusRate || 0);
    const socialInsuranceSalary = form.socialInsuranceApplies
      ? Number(form.socialInsuranceSalary || 0)
      : 0;

    if (!Number.isFinite(hourlyRate) || hourlyRate < 0 || form.hourlyRate === "") {
      setError("Đơn giá giờ phải lớn hơn hoặc bằng 0");
      return;
    }
    if (!Number.isFinite(hoursPerWorkUnit) || hoursPerWorkUnit <= 0 || hoursPerWorkUnit > 24) {
      setError("Giờ/công phải lớn hơn 0 và tối đa 24");
      return;
    }
    if (
      !Number.isFinite(seniorityAllowance) ||
      seniorityAllowance < 0 ||
      !Number.isFinite(responsibilityAllowance) ||
      responsibilityAllowance < 0
    ) {
      setError("Phụ cấp phải lớn hơn hoặc bằng 0");
      return;
    }
    if (
      !Number.isFinite(salesBonusRate) ||
      salesBonusRate < 0 ||
      salesBonusRate > 100 ||
      !Number.isFinite(spaBonusRate) ||
      spaBonusRate < 0 ||
      spaBonusRate > 100
    ) {
      setError("Tỷ lệ thưởng phải từ 0 đến 100%");
      return;
    }
    if (!Number.isFinite(socialInsuranceSalary) || socialInsuranceSalary < 0) {
      setError("Lương BHXH phải lớn hơn hoặc bằng 0");
      return;
    }

    if (editing) {
      onUpdate(editing.id, {
        effectiveFrom: form.effectiveFrom,
        hourlyRate,
        hoursPerWorkUnit,
        seniorityAllowance,
        responsibilityAllowance,
        salesBonusRate,
        spaBonusRate,
        socialInsuranceApplies: form.socialInsuranceApplies,
        socialInsuranceSalary,
        note: form.note.trim(),
      });
      return;
    }

    onCreate({
      employeeId: resolvedEmployeeId,
      effectiveFrom: form.effectiveFrom,
      hourlyRate,
      hoursPerWorkUnit,
      seniorityAllowance,
      responsibilityAllowance,
      salesBonusRate,
      spaBonusRate,
      socialInsuranceApplies: form.socialInsuranceApplies,
      socialInsuranceSalary,
      note: form.note.trim() || undefined,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto p-6">
        <DialogTitle>
          {editing
            ? "Cập nhật mức lương"
            : lockedEmployee
              ? "Điều chỉnh lương"
              : "Tạo hồ sơ lương"}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Biểu mẫu cấu hình mức lương nhân viên
        </DialogDescription>
        <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
          <div className="grid gap-4 sm:grid-cols-2">
            {editing || lockedEmployee ? (
              <div className="space-y-1.5">
                <span className="text-sm font-medium text-ink">Nhân viên</span>
                <div className="flex h-10 items-center rounded-xl border border-border bg-canvas px-3 text-sm text-ink">
                  {lockedEmployee
                    ? `${lockedEmployee.fullName} · ${lockedEmployee.employeeNo}`
                    : editing?.employee
                      ? `${editing.employee.fullName} · ${editing.employee.employeeNo}`
                      : editing?.employeeId}
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-ink">
                  Nhân viên
                  {employees.length > 0 ? (
                    <Select
                      className="mt-1.5"
                      aria-label="Chọn nhân viên"
                      required={form.employeeId !== MANUAL_EMPLOYEE_OPTION}
                      value={form.employeeId}
                      onChange={(event) =>
                        setForm({ ...form, employeeId: event.target.value })
                      }
                    >
                      <option value="">Chọn nhân viên</option>
                      {employees.map((employee) => (
                        <option key={employee.id} value={employee.id}>
                          {employee.fullName} · {employee.employeeNo}
                        </option>
                      ))}
                      {!canReadEmployees ? (
                        <option value={MANUAL_EMPLOYEE_OPTION}>
                          Nhập mã định danh nhân viên…
                        </option>
                      ) : null}
                    </Select>
                  ) : (
                    <Input
                      className="mt-1.5"
                      required
                      placeholder="ID nhân viên"
                      value={form.manualEmployeeId}
                      onChange={(event) =>
                        setForm({
                          ...form,
                          employeeId: MANUAL_EMPLOYEE_OPTION,
                          manualEmployeeId: event.target.value,
                        })
                      }
                    />
                  )}
                </label>
                {employees.length > 0 && form.employeeId === MANUAL_EMPLOYEE_OPTION ? (
                  <Input
                    required
                    placeholder="ID nhân viên"
                    aria-label="ID nhân viên"
                    value={form.manualEmployeeId}
                    onChange={(event) =>
                      setForm({ ...form, manualEmployeeId: event.target.value })
                    }
                  />
                ) : null}
              </div>
            )}

            <label className="space-y-1.5">
              <span className="text-sm font-medium text-ink">Ngày hiệu lực</span>
              <Input
                type="date"
                required
                value={form.effectiveFrom}
                onChange={(event) =>
                  setForm({ ...form, effectiveFrom: event.target.value })
                }
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-sm font-medium text-ink">
                Đơn giá giờ (VND)
              </span>
              <MoneyInput
                required
                placeholder="45.000"
                value={form.hourlyRate}
                onValueChange={(value) =>
                  setForm({ ...form, hourlyRate: value })
                }
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-sm font-medium text-ink">Giờ / công</span>
              <Input
                type="number"
                step="0.01"
                min={0.01}
                max={24}
                required
                value={form.hoursPerWorkUnit}
                onChange={(event) =>
                  setForm({ ...form, hoursPerWorkUnit: event.target.value })
                }
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-sm font-medium text-ink">
                Phụ cấp thâm niên (VND)
              </span>
              <MoneyInput
                value={form.seniorityAllowance}
                onValueChange={(value) =>
                  setForm({ ...form, seniorityAllowance: value })
                }
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-sm font-medium text-ink">
                Phụ cấp trách nhiệm (VND)
              </span>
              <MoneyInput
                value={form.responsibilityAllowance}
                onValueChange={(value) =>
                  setForm({ ...form, responsibilityAllowance: value })
                }
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-sm font-medium text-ink">
                Thưởng doanh số (%)
              </span>
              <Input
                type="number"
                step="0.01"
                min={0}
                max={100}
                value={form.salesBonusRate}
                onChange={(event) =>
                  setForm({ ...form, salesBonusRate: event.target.value })
                }
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-sm font-medium text-ink">
                Thưởng SPA (%)
              </span>
              <Input
                type="number"
                step="0.01"
                min={0}
                max={100}
                value={form.spaBonusRate}
                onChange={(event) =>
                  setForm({ ...form, spaBonusRate: event.target.value })
                }
              />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex items-center gap-2.5 rounded-xl border border-border px-3 py-2.5 text-sm font-medium text-ink">
              <input
                type="checkbox"
                className="size-4 accent-ink"
                checked={form.socialInsuranceApplies}
                onChange={(event) =>
                  setForm({
                    ...form,
                    socialInsuranceApplies: event.target.checked,
                  })
                }
              />
              <span>Áp dụng BHXH</span>
            </label>

            <label className="space-y-1.5">
              <span className="text-sm font-medium text-ink">
                Lương BHXH (VND)
              </span>
              <MoneyInput
                placeholder="5.500.000"
                disabled={!form.socialInsuranceApplies}
                value={form.socialInsuranceSalary}
                onValueChange={(value) =>
                  setForm({ ...form, socialInsuranceSalary: value })
                }
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-ink">Ghi chú</span>
            <Textarea
              rows={2}
              maxLength={500}
              value={form.note}
              onChange={(event) =>
                setForm({ ...form, note: event.target.value })
              }
            />
          </label>

          {error ? <p className="text-sm text-rose-600">{error}</p> : null}

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              Hủy
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Đang lưu…" : editing ? "Lưu" : lockedEmployee ? "Lưu điều chỉnh" : "Tạo"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
