"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Eye, Printer, Receipt } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import {
  type CompensationEmployee,
  formatPayrollNumber,
  formatVnd,
  getPayrollPermissionScope,
} from "@/features/payroll/api";
import { formatMonthLabel } from "./mock/calculations";
import { buildEmployeeSelfMockPayslips } from "./mock/payslips";
import type { MockPayslip } from "./mock/types";
import {
  PayrollPrintPreviewDialog,
  type PayrollPrintJob,
} from "./payroll-print-preview";
import { PayslipDetailDialog } from "./payslip-detail-dialog";
import { PayslipStatusBadge, SketchBadge } from "./sketch-badge";

export function EmployeePayslipsSketch({
  employee,
}: {
  employee: CompensationEmployee;
}) {
  const user = useAuthStore((s) => s.user);
  const readScope = getPayrollPermissionScope(user, "payroll:read");
  const isOwnProfile = Boolean(user?.employeeId && user.employeeId === employee.id);
  const canPrint =
    isOwnProfile || readScope === "ALL" || readScope === "BRANCH";
  const actorName = user?.fullName || employee.fullName;

  const payslips = useMemo(
    () => buildEmployeeSelfMockPayslips(employee),
    [employee],
  );
  const [selected, setSelected] = useState<MockPayslip | null>(null);
  const [printJob, setPrintJob] = useState<PayrollPrintJob | null>(null);

  const openPrintSingle = (slip: MockPayslip) => {
    if (!canPrint) return;
    setPrintJob({
      mode: "single",
      month: slip.payrollMonth,
      payslips: [slip],
      preparerName: actorName,
    });
  };

  return (
    <section className="space-y-3 rounded-card border border-border bg-card p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="flex items-center gap-2 font-semibold text-ink">
            <Receipt className="size-4 text-ink-muted" aria-hidden="true" />
            Phiếu lương theo tháng
          </h3>
          <SketchBadge />
        </div>
        <span className="text-xs text-ink-muted">
          {payslips.length} kỳ gần nhất
        </span>
      </div>

      {/* Mobile list */}
      <div className="space-y-2.5 md:hidden">
        {payslips.map((slip) => (
          <div
            key={slip.id}
            role="button"
            tabIndex={0}
            onClick={() => setSelected(slip)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                setSelected(slip);
              }
            }}
            className="w-full cursor-pointer rounded-xl border border-border bg-canvas/40 p-3 text-left transition-colors active:bg-canvas"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-ink">
                  {formatMonthLabel(slip.payrollMonth)}
                </p>
                <p className="text-xs tabular-nums text-ink-muted">
                  {slip.idLabel} · Công {formatPayrollNumber(slip.actualWorkUnits)}/
                  {formatPayrollNumber(slip.standardWorkUnits)}
                </p>
              </div>
              <PayslipStatusBadge status={slip.status} />
            </div>
            <div className="mt-2.5 flex items-center justify-between border-t border-border/60 pt-2 text-xs">
              <span className="text-ink-muted">Thực nhận</span>
              <span
                className={cn(
                  "font-bold tabular-nums",
                  slip.netPay < 0 ? "text-red-600" : "text-ink",
                )}
              >
                {formatVnd(slip.netPay)}
              </span>
            </div>
            {slip.netPay < 0 ? (
              <div className="mt-1.5">
                <Badge tone="red" className="text-[10px]">
                  <AlertTriangle className="size-3" aria-hidden="true" />
                  ghi nợ sang tháng sau
                </Badge>
              </div>
            ) : null}
            {canPrint ? (
              <div className="mt-2.5 flex justify-end border-t border-border/60 pt-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={(event) => {
                    event.stopPropagation();
                    openPrintSingle(slip);
                  }}
                >
                  <Printer className="size-3.5" /> In phiếu
                </Button>
              </div>
            ) : null}
          </div>
        ))}
      </div>

      {/* Desktop table */}
      <div className="hidden overflow-x-auto rounded-xl border border-border md:block">
        <table className="w-full min-w-[640px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-border bg-canvas/50 text-left text-xs font-medium text-ink-subtle">
              <th className="px-3 py-2.5">Tháng</th>
              <th className="px-3 py-2.5">ID lương</th>
              <th className="px-3 py-2.5 text-right">Công thực tế</th>
              <th className="px-3 py-2.5 text-right">Tổng Lương+Thưởng</th>
              <th className="px-3 py-2.5 text-right">Thực nhận</th>
              <th className="px-3 py-2.5">Trạng thái</th>
              <th className="px-3 py-2.5 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {payslips.map((slip) => (
              <tr
                key={slip.id}
                tabIndex={0}
                onClick={() => setSelected(slip)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setSelected(slip);
                  }
                }}
                className="cursor-pointer border-b border-border/70 last:border-0 hover:bg-canvas/50"
              >
                <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink">
                  {formatMonthLabel(slip.payrollMonth)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-muted">
                  {slip.idLabel}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                  {formatPayrollNumber(slip.actualWorkUnits)}/
                  {formatPayrollNumber(slip.standardWorkUnits)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                  {formatVnd(slip.grossTotal)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right">
                  <span
                    className={cn(
                      "font-bold tabular-nums",
                      slip.netPay < 0 ? "text-red-600" : "text-ink",
                    )}
                  >
                    {formatVnd(slip.netPay)}
                  </span>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  <PayslipStatusBadge status={slip.status} />
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right">
                  <div className="inline-flex items-center justify-end gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={(event) => {
                        event.stopPropagation();
                        setSelected(slip);
                      }}
                    >
                      <Eye className="size-3.5" /> Xem
                    </Button>
                    {canPrint ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={(event) => {
                          event.stopPropagation();
                          openPrintSingle(slip);
                        }}
                      >
                        <Printer className="size-3.5" /> In phiếu
                      </Button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <PayslipDetailDialog
        payslip={selected}
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        readOnly
        canPrint={canPrint}
        actorName={actorName}
        onPrint={openPrintSingle}
      />

      <PayrollPrintPreviewDialog
        job={printJob}
        onOpenChange={(open) => {
          if (!open) setPrintJob(null);
        }}
      />
    </section>
  );
}
