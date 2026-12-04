"use client";

import { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Calculator,
  CheckCircle2,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Unlock,
} from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable } from "@/components/shared/data-table";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuthStore } from "@/stores/auth-store";
import { useEmployees } from "@/features/employees/api";
import {
  isForbiddenError,
  type TimesheetEntry,
  type TimesheetPeriod,
  useCreateTimesheetPeriod,
  useDeleteTimesheetPeriod,
  useLockTimesheet,
  useRecalculateTimesheet,
  useReopenTimesheet,
  useSubmitTimesheetReview,
  useTimesheetEntries,
  useTimesheetPeriods,
} from "@/features/timesheets/api";
import { formatCurrency } from "@/lib/utils";
import { formatVnDate, formatVnDateTime, vnTodayIso } from "@/lib/vn-time";

function toNumber(value: string | number | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatHours(minutes: number): string {
  return `${new Intl.NumberFormat("vi-VN", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(minutes / 60)}g`;
}

function formatUnits(value: string | number): string {
  return new Intl.NumberFormat("vi-VN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(toNumber(value));
}

function periodLabel(period: TimesheetPeriod): string {
  return `${formatVnDate(period.startDate)} – ${formatVnDate(period.endDate)}`;
}

const ENTRY_COLUMNS: ColumnDef<TimesheetEntry>[] = [
  {
    id: "workDate",
    header: "Ngày",
    size: 100,
    cell: ({ row }) => formatVnDate(row.original.workDate),
  },
  {
    id: "employee",
    header: "Nhân viên",
    size: 180,
    cell: ({ row }) => (
      <div>
        <div className="font-medium">{row.original.employee.fullName}</div>
        <div className="text-xs text-ink-subtle">
          {row.original.employee.employeeNo}
        </div>
      </div>
    ),
  },
  {
    id: "scheduledMinutes",
    header: "Ca chuẩn",
    size: 85,
    cell: ({ row }) => formatHours(row.original.scheduledMinutes),
  },
  {
    id: "workedMinutes",
    header: "Giờ công",
    size: 85,
    cell: ({ row }) => formatHours(row.original.roundedWorkMinutes),
  },
  {
    id: "workUnits",
    header: "Công",
    size: 75,
    cell: ({ row }) => (
      <span className="font-semibold tabular-nums">
        {formatUnits(row.original.workUnits)}
      </span>
    ),
  },
  {
    id: "late",
    header: "Muộn / Sớm",
    size: 115,
    cell: ({ row }) => (
      <div className="grid gap-0.5 text-sm">
        <span>
          {row.original.lateMinutes > 0 ? `Muộn ${row.original.lateMinutes}p` : "—"}
        </span>
        {row.original.earlyLeaveMinutes > 0 ? (
          <span className="text-xs text-ink-muted">
            Sớm {row.original.earlyLeaveMinutes}p
          </span>
        ) : null}
      </div>
    ),
  },
  {
    id: "overtime",
    header: "Tăng ca (OT)",
    size: 110,
    cell: ({ row }) => (
      <div className="grid gap-0.5 text-sm">
        <span>
          {row.original.overtimeApprovedMinutes > 0
            ? `${row.original.overtimeApprovedMinutes}p duyệt`
            : "—"}
        </span>
        {row.original.overtimeMinutes > 0 ? (
          <span className="text-xs text-ink-muted">
            Thực tế {row.original.overtimeMinutes}p
          </span>
        ) : null}
      </div>
    ),
  },
  {
    id: "missingPunch",
    header: "Quên chấm",
    size: 95,
    cell: ({ row }) =>
      row.original.missingPunch ? (
        <Badge tone="amber">Thiếu chấm</Badge>
      ) : (
        <span className="text-ink-subtle">—</span>
      ),
  },
  {
    id: "penalties",
    header: "Phạt",
    size: 120,
    cell: ({ row }) => {
      const total =
        toNumber(row.original.latePenalty) +
        toNumber(row.original.missingPunchPenalty);
      return (
        <span className={total > 0 ? "font-medium text-rose-700" : "text-ink-subtle"}>
          {total > 0 ? formatCurrency(total) : "0đ"}
        </span>
      );
    },
  },
];

function defaultPeriodDates(): { startDate: string; endDate: string } {
  const today = vnTodayIso();
  const [year, month] = today.split("-").map(Number);
  const startDate = `${year}-${String(month).padStart(2, "0")}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const endDate = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  return { startDate, endDate };
}

export default function TimesheetsPage() {
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const canRead = hasPermission("timesheet:read");
  const canCreate = hasPermission("timesheet:create");
  const canUpdate = hasPermission("timesheet:update");
  const canDelete = hasPermission("timesheet:delete");

  const periodsQuery = useTimesheetPeriods(canRead);
  const periods = useMemo(() => periodsQuery.data ?? [], [periodsQuery.data]);
  const [selectedPeriodId, setSelectedPeriodId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const initialRange = useMemo(() => defaultPeriodDates(), []);
  const [startDate, setStartDate] = useState(initialRange.startDate);
  const [endDate, setEndDate] = useState(initialRange.endDate);
  const [reopenReason, setReopenReason] = useState("");

  useEffect(() => {
    if (!periods.length) {
      setSelectedPeriodId("");
      return;
    }
    if (!periods.some((period) => period.id === selectedPeriodId)) {
      setSelectedPeriodId(periods[0].id);
    }
  }, [periods, selectedPeriodId]);

  const activePeriod = useMemo(
    () => periods.find((period) => period.id === selectedPeriodId) ?? null,
    [periods, selectedPeriodId],
  );

  const entriesQuery = useTimesheetEntries(
    selectedPeriodId,
    employeeId || undefined,
    canRead && Boolean(selectedPeriodId),
  );
  const employeesQuery = useEmployees(
    { pageSize: 100, sortBy: "fullName", sortOrder: "asc" },
    canRead,
  );

  const createPeriod = useCreateTimesheetPeriod();
  const recalculate = useRecalculateTimesheet();
  const submitReview = useSubmitTimesheetReview();
  const lockPeriod = useLockTimesheet();
  const reopenPeriod = useReopenTimesheet();
  const deletePeriod = useDeleteTimesheetPeriod();

  const entries = useMemo(() => entriesQuery.data ?? [], [entriesQuery.data]);
  const summary = useMemo(() => {
    return entries.reduce(
      (acc, entry) => {
        acc.workUnits += toNumber(entry.workUnits);
        acc.roundedMinutes += entry.roundedWorkMinutes;
        acc.lateMinutes += entry.lateMinutes;
        acc.missingCount += entry.missingPunch ? 1 : 0;
        acc.otApproved += entry.overtimeApprovedMinutes;
        acc.penalties +=
          toNumber(entry.latePenalty) + toNumber(entry.missingPunchPenalty);
        return acc;
      },
      {
        workUnits: 0,
        roundedMinutes: 0,
        lateMinutes: 0,
        missingCount: 0,
        otApproved: 0,
        penalties: 0,
      },
    );
  }, [entries]);

  if (!canRead || isForbiddenError(periodsQuery.error)) {
    return (
      <div className="space-y-6">
        <PageHeader title="Bảng công" />
        <EmptyState
          icon={ShieldAlert}
          title="Chưa có quyền truy cập bảng công"
          className="border border-border bg-card"
        />
      </div>
    );
  }

  const busy =
    recalculate.isPending ||
    submitReview.isPending ||
    lockPeriod.isPending ||
    reopenPeriod.isPending ||
    deletePeriod.isPending;

  return (
    <div className="flex min-h-0 flex-col gap-4 lg:h-full">
      <PageHeader
        title="Bảng công"
        action={
          canCreate ? (
            <Button
              type="button"
              className="min-h-11"
              onClick={() => setCreateOpen(true)}
            >
              <Plus /> Tạo kỳ công
            </Button>
          ) : undefined
        }
      />

      <section className="rounded-card border border-border bg-card p-4 shadow-card">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="grid flex-1 gap-3 sm:grid-cols-2 lg:max-w-2xl">
            <label className="text-sm font-medium text-ink">
              Kỳ bảng công
              <Select
                className="mt-1 min-h-11"
                aria-label="Kỳ bảng công"
                value={selectedPeriodId}
                onChange={(event) => setSelectedPeriodId(event.target.value)}
                disabled={periodsQuery.isLoading || !periods.length}
              >
                {!periods.length ? (
                  <option value="">Chưa có kỳ bảng công</option>
                ) : (
                  periods.map((period) => (
                    <option key={period.id} value={period.id}>
                      {periodLabel(period)} ({period._count?.entries ?? 0} dòng)
                    </option>
                  ))
                )}
              </Select>
            </label>
            <label className="text-sm font-medium text-ink">
              Nhân viên
              <Select
                className="mt-1 min-h-11"
                aria-label="Lọc nhân viên"
                value={employeeId}
                onChange={(event) => setEmployeeId(event.target.value)}
                disabled={!selectedPeriodId}
              >
                <option value="">Tất cả nhân viên</option>
                {employeesQuery.data?.items.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.fullName} · {employee.employeeNo}
                  </option>
                ))}
              </Select>
            </label>
          </div>

          {activePeriod ? (
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={activePeriod.status} />
              {canUpdate && activePeriod.status !== "LOCKED" ? (
                <Button
                  type="button"
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => recalculate.mutate(activePeriod.id)}
                >
                  <RefreshCw
                    className={recalculate.isPending ? "animate-spin" : ""}
                  />
                  {recalculate.isPending ? "Đang tính lại…" : "Tính lại bảng công"}
                </Button>
              ) : null}
              {canUpdate && activePeriod.status === "DRAFT" ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => submitReview.mutate(activePeriod.id)}
                >
                  <CheckCircle2 /> Gửi duyệt
                </Button>
              ) : null}
              {canUpdate && activePeriod.status === "REVIEW" ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => lockPeriod.mutate(activePeriod.id)}
                >
                  <Lock /> Chốt kỳ
                </Button>
              ) : null}
              {canUpdate && activePeriod.status === "LOCKED" ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => {
                    setReopenReason("");
                    setReopenOpen(true);
                  }}
                >
                  <Unlock /> Mở lại
                </Button>
              ) : null}
              {canDelete && activePeriod.status === "DRAFT" ? (
                <Button
                  type="button"
                  variant="danger"
                  size="icon"
                  className="min-h-11 min-w-11"
                  aria-label="Xóa kỳ bảng công"
                  title="Xóa kỳ bảng công"
                  disabled={busy}
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 />
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>

        {activePeriod ? (
          <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl bg-canvas/60 p-3">
              <dt className="text-xs text-ink-muted">Tổng công</dt>
              <dd className="mt-1 text-lg font-bold tabular-nums">
                {formatUnits(summary.workUnits)}
              </dd>
            </div>
            <div className="rounded-xl bg-canvas/60 p-3">
              <dt className="text-xs text-ink-muted">Tổng giờ công</dt>
              <dd className="mt-1 text-lg font-bold tabular-nums">
                {formatHours(summary.roundedMinutes)}
              </dd>
            </div>
            <div className="rounded-xl bg-canvas/60 p-3">
              <dt className="text-xs text-ink-muted">Đi muộn</dt>
              <dd className="mt-1 text-lg font-bold tabular-nums">
                {summary.lateMinutes}p
              </dd>
            </div>
            <div className="rounded-xl bg-canvas/60 p-3">
              <dt className="text-xs text-ink-muted">Thiếu chấm</dt>
              <dd className="mt-1 text-lg font-bold tabular-nums">
                {summary.missingCount}
              </dd>
            </div>
            <div className="rounded-xl bg-canvas/60 p-3">
              <dt className="text-xs text-ink-muted">OT đã duyệt</dt>
              <dd className="mt-1 text-lg font-bold tabular-nums">
                {summary.otApproved}p
              </dd>
            </div>
            <div className="rounded-xl bg-canvas/60 p-3">
              <dt className="text-xs text-ink-muted">Tổng phạt</dt>
              <dd className="mt-1 text-lg font-bold tabular-nums text-rose-700">
                {formatCurrency(summary.penalties)}
              </dd>
            </div>
          </dl>
        ) : null}

        {activePeriod?.status === "LOCKED" ? (
          <div
            role="status"
            className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-950"
          >
            <Lock className="size-4 shrink-0" />
            <span>Kỳ công đã chốt — không thể tính lại</span>
            {activePeriod.lockedAt ? (
              <span className="font-normal text-amber-900">
                · {formatVnDateTime(activePeriod.lockedAt)}
              </span>
            ) : null}
          </div>
        ) : activePeriod?.reopenedAt ? (
          <p className="mt-3 text-xs text-ink-muted">
            Mở lại lúc {formatVnDateTime(activePeriod.reopenedAt)}
            {activePeriod.reopenReason ? ` · ${activePeriod.reopenReason}` : ""}
          </p>
        ) : null}
      </section>

      <section className="flex min-h-[24rem] flex-1 flex-col rounded-card border border-border bg-card p-3 shadow-card sm:p-4 lg:min-h-0">
        {!periodsQuery.isLoading && !periods.length ? (
          <EmptyState
            icon={Calculator}
            title="Chưa có kỳ bảng công"
            action={
              canCreate ? (
                <Button type="button" onClick={() => setCreateOpen(true)}>
                  <Plus /> Tạo kỳ công
                </Button>
              ) : undefined
            }
          />
        ) : (
          <DataTable
            tableId="timesheet-entries"
            fillAvailableHeight
            columns={ENTRY_COLUMNS}
            data={entries}
            loading={periodsQuery.isLoading || entriesQuery.isLoading}
            searchable={false}
            emptyTitle="Chưa có dữ liệu công trong kỳ này"
          />
        )}
      </section>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md p-6">
          <DialogTitle>Tạo kỳ bảng công</DialogTitle>
          <form
            className="mt-4 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!startDate || !endDate || endDate < startDate) return;
              createPeriod.mutate(
                { startDate, endDate },
                {
                  onSuccess: (created) => {
                    setSelectedPeriodId(created.id);
                    setCreateOpen(false);
                  },
                },
              );
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">
                Từ ngày
                <Input
                  className="mt-1 min-h-11"
                  type="date"
                  required
                  value={startDate}
                  onChange={(event) => setStartDate(event.target.value)}
                />
              </label>
              <label className="text-sm font-medium">
                Đến ngày
                <Input
                  className="mt-1 min-h-11"
                  type="date"
                  required
                  min={startDate}
                  value={endDate}
                  onChange={(event) => setEndDate(event.target.value)}
                />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCreateOpen(false)}
              >
                Hủy
              </Button>
              <Button
                type="submit"
                disabled={
                  createPeriod.isPending ||
                  !startDate ||
                  !endDate ||
                  endDate < startDate
                }
              >
                {createPeriod.isPending ? "Đang tạo…" : "Tạo"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={reopenOpen} onOpenChange={setReopenOpen}>
        <DialogContent className="max-w-md p-6">
          <DialogTitle>Mở lại kỳ bảng công</DialogTitle>
          <div className="mt-4 space-y-4">
            <label className="block text-sm font-medium">
              Lý do mở lại
              <Textarea
                className="mt-1 min-h-24"
                minLength={5}
                maxLength={1000}
                placeholder="Nhập lý do mở lại kỳ công"
                value={reopenReason}
                onChange={(event) => setReopenReason(event.target.value)}
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setReopenOpen(false)}
              >
                Hủy
              </Button>
              <Button
                type="button"
                disabled={
                  reopenPeriod.isPending ||
                  !activePeriod ||
                  reopenReason.trim().length < 5
                }
                onClick={() => {
                  if (!activePeriod) return;
                  reopenPeriod.mutate(
                    { periodId: activePeriod.id, reason: reopenReason.trim() },
                    { onSuccess: () => setReopenOpen(false) },
                  );
                }}
              >
                {reopenPeriod.isPending ? "Đang mở lại…" : "Xác nhận"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="max-w-md p-6">
          <DialogTitle>Xóa kỳ bảng công</DialogTitle>
          <p className="mt-2 text-sm text-ink-muted">
            {activePeriod ? periodLabel(activePeriod) : ""}
          </p>
          <div className="mt-6 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDeleteOpen(false)}
            >
              Hủy
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={deletePeriod.isPending || !activePeriod}
              onClick={() => {
                if (!activePeriod) return;
                deletePeriod.mutate(activePeriod.id, {
                  onSuccess: () => setDeleteOpen(false),
                });
              }}
            >
              {deletePeriod.isPending ? "Đang xóa…" : "Xóa"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
