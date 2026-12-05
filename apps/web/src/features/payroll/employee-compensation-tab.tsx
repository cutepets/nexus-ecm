"use client";

import { useMemo, useState } from "react";
import { Pencil, Plus, Wallet } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthStore } from "@/stores/auth-store";
import { formatVnDate, vnTodayIso } from "@/lib/vn-time";
import {
  type CompensationEmployee,
  type EmployeeCompensation,
  formatPayrollNumber,
  formatVnd,
  getPayrollPermissionScope,
  isForbiddenError,
  useEffectiveCompensation,
  usePayrollCalculationSettings,
  useCreateCompensation,
  useUpdateCompensation,
} from "./api";
import { CompensationDialog } from "./compensation-dialog";
import { EmployeePayslipsSection } from "./employee-payslips-section";
import { PAYSLIP_PERMISSIONS } from "./payslips-api";

export interface EmployeeBankDetails {
  bankName?: string | null;
  bankAccount?: string | null;
  taxCode?: string | null;
}

export function EmployeeCompensationTab({
  employee,
  bankDetails,
  initialPayslipId = null,
}: {
  employee: CompensationEmployee;
  bankDetails?: EmployeeBankDetails;
  initialPayslipId?: string | null;
}) {
  const user = useAuthStore((s) => s.user);
  const isOwnProfile = Boolean(
    user?.employeeId && user.employeeId === employee.id,
  );
  const readScope = getPayrollPermissionScope(user, "payroll:read");
  const canRead =
    readScope === "ALL" || (readScope === "SELF" && isOwnProfile);
  const payslipReadScope = getPayrollPermissionScope(
    user,
    PAYSLIP_PERMISSIONS.READ,
  );
  const payslipUpdateScope = getPayrollPermissionScope(
    user,
    PAYSLIP_PERMISSIONS.UPDATE,
  );
  const canReadPayslips =
    payslipReadScope === "ALL" ||
    payslipReadScope === "BRANCH" ||
    (payslipReadScope === "SELF" && isOwnProfile) ||
    payslipUpdateScope === "ALL" ||
    payslipUpdateScope === "BRANCH";
  const canCreate = getPayrollPermissionScope(user, "payroll:create") === "ALL";
  const canUpdate = getPayrollPermissionScope(user, "payroll:update") === "ALL";

  const todayIso = useMemo(() => vnTodayIso(), []);
  const effectiveQuery = useEffectiveCompensation(employee.id, todayIso, canRead);
  const settingsQuery = usePayrollCalculationSettings(canCreate || canUpdate);

  const createCompensation = useCreateCompensation();
  const updateCompensation = useUpdateCompensation();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<EmployeeCompensation | null>(null);

  const effective = effectiveQuery.data?.compensation ?? null;
  const showCompensationSections =
    canRead && !isForbiddenError(effectiveQuery.error);
  const showOwnBankOnly = !showCompensationSections && isOwnProfile;

  if (!showCompensationSections && !canReadPayslips && !showOwnBankOnly) {
    return null;
  }

  return (
    <div className="space-y-6">
      {showCompensationSections ? (
        <section className="rounded-card border border-border bg-card p-4 shadow-card sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="flex items-center gap-2 font-semibold text-ink">
                <Wallet className="size-4 text-ink-muted" aria-hidden="true" />
                Mức lương hiện hành
              </h3>
              {effective ? (
                <Badge tone="mint">
                  Hiệu lực từ {formatVnDate(effective.effectiveFrom)}
                </Badge>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canUpdate && effective ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11"
                  onClick={() => {
                    setEditing(effective);
                    setDialogOpen(true);
                  }}
                >
                  <Pencil /> Sửa
                </Button>
              ) : null}
              {canCreate ? (
                <Button
                  type="button"
                  className="min-h-11"
                  onClick={() => {
                    setEditing(null);
                    setDialogOpen(true);
                  }}
                >
                  <Plus /> Điều chỉnh lương
                </Button>
              ) : null}
            </div>
          </div>

          {effectiveQuery.isLoading ? (
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-16 rounded-xl" />
              ))}
            </div>
          ) : effective ? (
            <div className="mt-4 space-y-3">
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                <div className="rounded-xl border border-border bg-canvas/50 p-3">
                  <dt className="text-xs text-ink-muted">Đơn giá giờ</dt>
                  <dd className="mt-1 text-base font-bold tabular-nums text-ink">
                    {formatVnd(effective.hourlyRate)}
                  </dd>
                </div>
                <div className="rounded-xl border border-border bg-canvas/50 p-3">
                  <dt className="text-xs text-ink-muted">Giờ / công</dt>
                  <dd className="mt-1 text-base font-semibold tabular-nums text-ink">
                    {formatPayrollNumber(effective.hoursPerWorkUnit)}
                  </dd>
                </div>
                <div className="rounded-xl border border-border bg-canvas/50 p-3">
                  <dt className="text-xs text-ink-muted">Phụ cấp thâm niên</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">
                    {formatVnd(effective.seniorityAllowance)}
                  </dd>
                </div>
                <div className="rounded-xl border border-border bg-canvas/50 p-3">
                  <dt className="text-xs text-ink-muted">Phụ cấp trách nhiệm</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">
                    {formatVnd(effective.responsibilityAllowance)}
                  </dd>
                </div>
                <div className="rounded-xl border border-border bg-canvas/50 p-3">
                  <dt className="text-xs text-ink-muted">Thưởng doanh số</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">
                    {formatPayrollNumber(effective.salesBonusRate)}%
                  </dd>
                </div>
                <div className="rounded-xl border border-border bg-canvas/50 p-3">
                  <dt className="text-xs text-ink-muted">Thưởng SPA</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">
                    {formatPayrollNumber(effective.spaBonusRate)}%
                  </dd>
                </div>
                <div className="rounded-xl border border-border bg-canvas/50 p-3">
                  <dt className="text-xs text-ink-muted">Đóng BHXH</dt>
                  <dd className="mt-1">
                    {effective.socialInsuranceApplies ? (
                      <Badge tone="mint">Có</Badge>
                    ) : (
                      <Badge tone="neutral">Không</Badge>
                    )}
                  </dd>
                </div>
                <div className="rounded-xl border border-border bg-canvas/50 p-3">
                  <dt className="text-xs text-ink-muted">Lương BHXH</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">
                    {effective.socialInsuranceApplies
                      ? formatVnd(effective.socialInsuranceSalary)
                      : "Không áp dụng"}
                  </dd>
                </div>
                {effective.note ? (
                  <div className="rounded-xl border border-border bg-canvas/50 p-3">
                    <dt className="text-xs text-ink-muted">Ghi chú</dt>
                    <dd className="mt-1 text-sm text-ink">{effective.note}</dd>
                  </div>
                ) : null}
              </dl>
            </div>
          ) : (
            <div className="mt-4">
              <EmptyState
                icon={Wallet}
                title="Chưa có mức lương hiệu lực"
                className="border border-dashed border-border bg-canvas/40 py-8"
              />
            </div>
          )}

          <div className="mt-4 border-t border-border pt-4">
            <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-ink-muted">
              Tài khoản nhận lương
            </h4>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-border bg-canvas/40 p-3">
                <dt className="text-xs text-ink-muted">Ngân hàng</dt>
                <dd className="mt-1 text-sm font-medium text-ink">
                  {bankDetails?.bankName || "—"}
                </dd>
              </div>
              <div className="rounded-xl border border-border bg-canvas/40 p-3">
                <dt className="text-xs text-ink-muted">STK nhận lương</dt>
                <dd className="mt-1 font-mono text-sm font-medium text-ink">
                  {bankDetails?.bankAccount || "—"}
                </dd>
              </div>
              <div className="rounded-xl border border-border bg-canvas/40 p-3">
                <dt className="text-xs text-ink-muted">Mã số thuế</dt>
                <dd className="mt-1 font-mono text-sm font-medium text-ink">
                  {bankDetails?.taxCode || "—"}
                </dd>
              </div>
            </dl>
          </div>
        </section>
      ) : showOwnBankOnly ? (
        <section className="rounded-card border border-border bg-card p-4 shadow-card sm:p-5">
          <h3 className="flex items-center gap-2 font-semibold text-ink">
            <Wallet className="size-4 text-ink-muted" aria-hidden="true" />
            Tài khoản nhận lương
          </h3>
          <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border bg-canvas/40 p-3">
              <dt className="text-xs text-ink-muted">Ngân hàng</dt>
              <dd className="mt-1 text-sm font-medium text-ink">
                {bankDetails?.bankName || "—"}
              </dd>
            </div>
            <div className="rounded-xl border border-border bg-canvas/40 p-3">
              <dt className="text-xs text-ink-muted">STK nhận lương</dt>
              <dd className="mt-1 font-mono text-sm font-medium text-ink">
                {bankDetails?.bankAccount || "—"}
              </dd>
            </div>
          </dl>
        </section>
      ) : null}

      {canReadPayslips ? (
        <EmployeePayslipsSection
          employee={employee}
          initialPayslipId={initialPayslipId}
        />
      ) : null}

      <CompensationDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setEditing(null);
        }}
        editing={editing}
        lockedEmployee={employee}
        initialValues={effective}
        employees={[employee]}
        canReadEmployees
        defaultEmployeeId={employee.id}
        defaultHoursPerWorkUnit={
          settingsQuery.data?.defaultHoursPerWorkUnit ?? 5
        }
        pending={createCompensation.isPending || updateCompensation.isPending}
        onCreate={(payload) => {
          createCompensation.mutate(payload, {
            onSuccess: () => {
              setDialogOpen(false);
              setEditing(null);
            },
          });
        }}
        onUpdate={(id, payload) => {
          updateCompensation.mutate(
            { id, payload },
            {
              onSuccess: () => {
                setDialogOpen(false);
                setEditing(null);
              },
            },
          );
        }}
      />
    </div>
  );
}
