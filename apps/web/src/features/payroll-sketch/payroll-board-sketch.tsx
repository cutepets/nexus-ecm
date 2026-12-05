"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Columns3,
  CreditCard,
  Download,
  Files,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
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
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import { PAYSLIP_EDITABLE_FIELD_LABELS } from "@nexus/shared";
import {
  formatPayrollNumber,
  formatSignedVnd,
  formatVnd,
  getPayrollPermissionScope,
} from "@/features/payroll/api";
import { MonthSelectPicker } from "@/features/reward-penalty/month-select-picker";
import {
  exportMockPayslipsCsv,
  formatMonthLabel,
  PAYSLIP_STATUS_LABEL,
  recalculatePayslip,
  vnCurrentMonth,
} from "./mock/calculations";
import { buildMockPayslipsForMonth, MOCK_BRANCHES } from "./mock/payslips";
import type { MockPayslip, PayslipStatus } from "./mock/types";
import {
  PayrollPrintPreviewDialog,
  type PayrollPrintJob,
} from "./payroll-print-preview";
import { PayslipDetailDialog } from "./payslip-detail-dialog";
import { PayslipStatusBadge, SketchBadge } from "./sketch-badge";

interface PayrollColumn {
  id: string;
  label: string;
  defaultVisible: boolean;
  align?: "left" | "right";
  render: (p: MockPayslip) => React.ReactNode;
}

const PAYROLL_COLUMNS: PayrollColumn[] = [
  {
    id: "idLabel",
    label: "ID lương",
    defaultVisible: true,
    render: (p) => <span className="font-medium tabular-nums">{p.idLabel}</span>,
  },
  {
    id: "employeeNo",
    label: "Mã NV",
    defaultVisible: true,
    render: (p) => <span className="tabular-nums text-ink-muted">{p.employeeNo}</span>,
  },
  {
    id: "fullName",
    label: "Họ tên",
    defaultVisible: true,
    render: (p) => (
      <div className="min-w-0">
        <div className="font-medium text-ink">{p.fullName}</div>
        {p.probationDays > 0 && p.officialDays > 0 ? (
          <span className="text-[11px] text-amber-700">Thử việc + Chính thức</span>
        ) : p.segments.length > 1 ? (
          <span className="text-[11px] text-purple-700">Đổi mức lương</span>
        ) : null}
      </div>
    ),
  },
  {
    id: "employmentKind",
    label: "Loại",
    defaultVisible: true,
    render: (p) => (
      <Badge tone={p.employmentKind === "FULL_TIME" ? "cyan" : "neutral"}>
        {p.employmentKind === "FULL_TIME" ? "Full-time" : "Part-time"}
      </Badge>
    ),
  },
  {
    id: "hoursPerWorkUnit",
    label: "Giờ",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatPayrollNumber(p.hoursPerWorkUnit)}</span>,
  },
  {
    id: "standardWorkUnits",
    label: "Công tiêu chuẩn",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatPayrollNumber(p.standardWorkUnits)}</span>,
  },
  {
    id: "actualWorkUnits",
    label: "Công thực tế",
    defaultVisible: true,
    align: "right",
    render: (p) => (
      <span className="font-medium tabular-nums">
        {formatPayrollNumber(p.actualWorkUnits)}/{formatPayrollNumber(p.standardWorkUnits)}
      </span>
    ),
  },
  {
    id: "totalHours",
    label: "Tổng giờ",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatPayrollNumber(p.totalHours)}</span>,
  },
  {
    id: "probationWorkUnits",
    label: "Công thử việc",
    defaultVisible: false,
    align: "right",
    render: (p) => (
      <span className="tabular-nums">
        {p.probationWorkUnits > 0 ? formatPayrollNumber(p.probationWorkUnits) : "—"}
      </span>
    ),
  },
  {
    id: "baseSalary",
    label: "Lương CB (1)",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatVnd(p.baseSalary)}</span>,
  },
  {
    id: "seniorityAllowance",
    label: "Thâm niên (2)",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatVnd(p.seniorityAllowance)}</span>,
  },
  {
    id: "responsibilityAllowance",
    label: "Trách nhiệm (3)",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatVnd(p.responsibilityAllowance)}</span>,
  },
  {
    id: "totalBaseSalary",
    label: "Lương (1)+(2)+(3)",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatVnd(p.totalBaseSalary)}</span>,
  },
  {
    id: "salaryByWorkUnits",
    label: "Tổng Lương/Công",
    defaultVisible: true,
    align: "right",
    render: (p) => <span className="font-medium tabular-nums">{formatVnd(p.salaryByWorkUnits)}</span>,
  },
  {
    id: "attendanceBonus",
    label: "Chuyên cần",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatVnd(p.attendanceBonus)}</span>,
  },
  {
    id: "pointBonus",
    label: "Thưởng điểm",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatVnd(p.pointBonus)}</span>,
  },
  {
    id: "salesRevenue",
    label: "Doanh số",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatVnd(p.salesRevenue)}</span>,
  },
  {
    id: "salesBonusRate",
    label: "Tỷ lệ Thưởng DS",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatPayrollNumber(p.salesBonusRate)}%</span>,
  },
  {
    id: "salesBonus",
    label: "Thưởng DS",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatVnd(p.salesBonus)}</span>,
  },
  {
    id: "spaBonusRate",
    label: "Tỷ lệ SPA",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatPayrollNumber(p.spaBonusRate)}%</span>,
  },
  {
    id: "spaBonus",
    label: "Thưởng SPA",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatVnd(p.spaBonus)}</span>,
  },
  {
    id: "hotelBonus",
    label: "Thưởng Hotel",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatVnd(p.hotelBonus)}</span>,
  },
  {
    id: "otherBonus",
    label: "Thưởng khác",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatVnd(p.otherBonus)}</span>,
  },
  {
    id: "totalBonus",
    label: "Tổng Thưởng",
    defaultVisible: true,
    align: "right",
    render: (p) => <span className="tabular-nums text-emerald-700">{formatVnd(p.totalBonus)}</span>,
  },
  {
    id: "grossTotal",
    label: "Tổng Lương+Thưởng",
    defaultVisible: true,
    align: "right",
    render: (p) => <span className="font-medium tabular-nums">{formatVnd(p.grossTotal)}</span>,
  },
  {
    id: "lateMinutes",
    label: "Phút đi muộn",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{p.lateMinutes > 0 ? `${p.lateMinutes}p` : "—"}</span>,
  },
  {
    id: "latePenalty",
    label: "Phạt đi muộn",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums text-rose-700">{formatVnd(p.latePenalty)}</span>,
  },
  {
    id: "missingPunchPenalty",
    label: "Quên chấm công",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums text-rose-700">{formatVnd(p.missingPunchPenalty)}</span>,
  },
  {
    id: "workPenalty",
    label: "Phạt công việc",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums text-rose-700">{formatVnd(p.workPenalty)}</span>,
  },
  {
    id: "workCompensationPenalty",
    label: "Đền công việc",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums text-rose-700">{formatVnd(p.workCompensationPenalty)}</span>,
  },
  {
    id: "socialInsuranceDeduction",
    label: "Trừ BHXH",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatVnd(p.socialInsuranceDeduction)}</span>,
  },
  {
    id: "otherDeduction",
    label: "Phạt khác",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatVnd(p.otherDeduction)}</span>,
  },
  {
    id: "advanceDeduction",
    label: "Trừ tạm ứng",
    defaultVisible: false,
    align: "right",
    render: (p) => <span className="tabular-nums">{formatVnd(p.advanceDeduction)}</span>,
  },
  {
    id: "previousDebt",
    label: PAYSLIP_EDITABLE_FIELD_LABELS.previousDebt,
    defaultVisible: true,
    align: "right",
    render: (p) => (
      <span
        className={cn(
          "tabular-nums",
          p.previousDebt < 0
            ? "font-medium text-rose-700"
            : p.previousDebt > 0
              ? "font-semibold text-emerald-700"
              : "text-ink-subtle",
        )}
      >
        {formatSignedVnd(p.previousDebt)}
      </span>
    ),
  },
  {
    id: "netPay",
    label: "Thực nhận",
    defaultVisible: true,
    align: "right",
    render: (p) =>
      p.netPay < 0 ? (
        <div className="flex flex-col items-end gap-1">
          <span className="font-bold tabular-nums text-red-600">
            {formatVnd(p.netPay)}
          </span>
          <Badge tone="red" className="text-[10px] py-0">
            <AlertTriangle className="size-3" aria-hidden="true" />
            ghi nợ sang tháng sau
          </Badge>
        </div>
      ) : (
        <span className="font-bold tabular-nums text-ink">
          {formatVnd(p.netPay)}
        </span>
      ),
  },
  {
    id: "history",
    label: "Lịch sử",
    defaultVisible: false,
    render: (p) => {
      const last = p.history[p.history.length - 1];
      return (
        <span className="text-xs text-ink-muted">
          {last ? `${last.label} (${last.actorName})` : "—"}
        </span>
      );
    },
  },
  {
    id: "note",
    label: "Ghi chú",
    defaultVisible: false,
    render: (p) => (
      <span className="block max-w-44 truncate text-xs text-ink-muted" title={p.note}>
        {p.note || "—"}
      </span>
    ),
  },
  {
    id: "branchName",
    label: "Chi nhánh",
    defaultVisible: true,
    render: (p) => <span className="text-ink-muted">{p.branchName}</span>,
  },
  {
    id: "status",
    label: "Trạng thái",
    defaultVisible: true,
    render: (p) => <PayslipStatusBadge status={p.status} />,
  },
];

const DEFAULT_VISIBLE_IDS = new Set(
  PAYROLL_COLUMNS.filter((c) => c.defaultVisible).map((c) => c.id),
);

export function PayrollBoardSketch() {
  const user = useAuthStore((s) => s.user);
  const hasPermission = useAuthStore((s) => s.hasPermission);

  const canRead = hasPermission("payroll:read");
  const readScope = getPayrollPermissionScope(user, "payroll:read");
  const rolesLower = useMemo(
    () => (user?.roles ?? []).map((r) => r.toLowerCase()),
    [user?.roles],
  );
  const isAdmin = Boolean(user?.isSuperAdmin) || rolesLower.includes("admin");
  const isHr = rolesLower.includes("hr");
  const isManagerOrAbove =
    isAdmin || isHr || rolesLower.includes("manager") || readScope === "ALL" || readScope === "BRANCH";
  const canConfirm = isManagerOrAbove;
  const canPay = isAdmin || isHr;
  const canPrintBoard = canRead && (readScope === "ALL" || readScope === "BRANCH");
  const actorName = user?.fullName || "Quản trị viên";

  const [month, setMonth] = useState(() => vnCurrentMonth());
  const [branchFilter, setBranchFilter] = useState("");
  const [employeeFilter, setEmployeeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<PayslipStatus | "">("");

  const [payslipsByMonth, setPayslipsByMonth] = useState<
    Record<string, MockPayslip[]>
  >(() => {
    const initial = vnCurrentMonth();
    return { [initial]: buildMockPayslipsForMonth(initial) };
  });

  const [visibleColumnIds, setVisibleColumnIds] = useState<Set<string>>(
    () => new Set(DEFAULT_VISIBLE_IDS),
  );
  const [columnsOpen, setColumnsOpen] = useState(false);
  const columnsRef = useRef<HTMLDivElement>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(
    () => new Set(),
  );
  const selectAllRef = useRef<HTMLInputElement>(null);
  const [printJob, setPrintJob] = useState<PayrollPrintJob | null>(null);
  const [payDialogSlip, setPayDialogSlip] = useState<MockPayslip | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payNote, setPayNote] = useState("");

  useEffect(() => {
    setPayslipsByMonth((prev) => {
      if (prev[month]) return prev;
      return { ...prev, [month]: buildMockPayslipsForMonth(month) };
    });
    setSelectedRowIds(new Set());
  }, [month]);

  useEffect(() => {
    if (!columnsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !columnsRef.current?.contains(event.target)
      ) {
        setColumnsOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [columnsOpen]);

  const monthSlips = useMemo(
    () => payslipsByMonth[month] ?? [],
    [payslipsByMonth, month],
  );

  const filteredSlips = useMemo(() => {
    return monthSlips.filter((slip) => {
      if (branchFilter && slip.branchName !== branchFilter) return false;
      if (employeeFilter && slip.employeeId !== employeeFilter) return false;
      if (statusFilter && slip.status !== statusFilter) return false;
      return true;
    });
  }, [monthSlips, branchFilter, employeeFilter, statusFilter]);

  const summary = useMemo(() => {
    let totalNet = 0;
    let draft = 0;
    let pendingConfirm = 0;
    let paid = 0;
    let negativeCount = 0;

    for (const s of filteredSlips) {
      totalNet += s.netPay;
      if (s.netPay < 0) negativeCount += 1;
      if (s.status === "DRAFT") draft += 1;
      else if (s.status === "PENDING_CONFIRM") pendingConfirm += 1;
      else if (s.status === "PAID") paid += 1;
    }
    return { totalNet, draft, pendingConfirm, paid, negativeCount };
  }, [filteredSlips]);

  const visibleColumns = useMemo(
    () => PAYROLL_COLUMNS.filter((c) => visibleColumnIds.has(c.id)),
    [visibleColumnIds],
  );

  const selectedPayslip = useMemo(
    () => monthSlips.find((s) => s.id === selectedId) ?? null,
    [monthSlips, selectedId],
  );

  const selectedFilteredSlips = useMemo(
    () => filteredSlips.filter((s) => selectedRowIds.has(s.id)),
    [filteredSlips, selectedRowIds],
  );

  const allFilteredSelected =
    filteredSlips.length > 0 &&
    selectedFilteredSlips.length === filteredSlips.length;
  const someFilteredSelected =
    selectedFilteredSlips.length > 0 && !allFilteredSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someFilteredSelected;
    }
  }, [someFilteredSelected]);

  const toggleSelectRow = (id: string) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const s of filteredSlips) next.delete(s.id);
      } else {
        for (const s of filteredSlips) next.add(s.id);
      }
      return next;
    });
  };

  const activeFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (branchFilter) parts.push(branchFilter);
    if (employeeFilter) {
      const found = monthSlips.find((s) => s.employeeId === employeeFilter);
      if (found) parts.push(`NV: ${found.fullName} (${found.employeeNo})`);
    }
    if (statusFilter) parts.push(`Trạng thái: ${PAYSLIP_STATUS_LABEL[statusFilter]}`);
    return parts.length ? parts.join(" · ") : "Tất cả chi nhánh và trạng thái";
  }, [branchFilter, employeeFilter, monthSlips, statusFilter]);

  const handlePrintBoard = () => {
    if (!canPrintBoard) return;
    if (!filteredSlips.length) {
      toast.info("Không có phiếu lương để in danh sách");
      return;
    }
    setPrintJob({
      mode: "board",
      month,
      payslips: filteredSlips,
      branchLabel: branchFilter || "Tất cả chi nhánh",
      filterSummary: activeFilterSummary,
      preparerName: actorName,
    });
  };

  const handlePrintBatch = () => {
    if (!canPrintBoard) return;
    const targets =
      selectedFilteredSlips.length > 0 ? selectedFilteredSlips : filteredSlips;
    if (!targets.length) {
      toast.info("Không có phiếu lương để in");
      return;
    }
    setPrintJob({
      mode: "batch",
      month,
      payslips: targets,
      preparerName: actorName,
    });
  };

  const handlePrintSingle = (slip: MockPayslip) => {
    setPrintJob({
      mode: "single",
      month: slip.payrollMonth,
      payslips: [slip],
      preparerName: actorName,
    });
  };

  const updateOnePayslip = (updated: MockPayslip) => {
    setPayslipsByMonth((prev) => ({
      ...prev,
      [month]: (prev[month] ?? []).map((item) =>
        item.id === updated.id ? updated : item,
      ),
    }));
  };

  const handleRecalculateAll = () => {
    const draftCount = filteredSlips.filter((s) => s.status === "DRAFT").length;
    if (!draftCount) {
      toast.info("Không có phiếu ở trạng thái Dự tính để tính lại");
      return;
    }
    const nowIso = new Date().toISOString();
    const targetIds = new Set(
      filteredSlips.filter((s) => s.status === "DRAFT").map((s) => s.id),
    );
    setPayslipsByMonth((prev) => ({
      ...prev,
      [month]: (prev[month] ?? []).map((slip) =>
        targetIds.has(slip.id)
          ? recalculatePayslip({ ...slip, calculatedAt: nowIso })
          : slip,
      ),
    }));
    toast.success(`Đã tính lại ${draftCount} phiếu Dự tính (giữ nguyên ô đã sửa tay)`);
  };

  const handleRecalculateOne = (slip: MockPayslip) => {
    updateOnePayslip(
      recalculatePayslip({ ...slip, calculatedAt: new Date().toISOString() }),
    );
    toast.success(`Đã tính lại phiếu ${slip.idLabel}`);
  };

  const handleConfirmOne = (slip: MockPayslip) => {
    if (!canConfirm || slip.status !== "DRAFT") return;
    const updated: MockPayslip = {
      ...slip,
      status: "PENDING_CONFIRM",
      history: [
        ...slip.history,
        {
          id: `confirm-${Date.now()}`,
          kind: "PENDING_CONFIRM",
          label: "Chờ xác nhận",
          actorName,
          at: new Date().toISOString(),
          reason: "Xác nhận công cuối tháng",
        },
      ],
    };
    updateOnePayslip(updated);
    toast.success(`Đã xác nhận công cho ${slip.fullName}`);
  };

  const handleConfirmAllDraft = () => {
    if (!canConfirm) return;
    const targets = filteredSlips.filter((s) => s.status === "DRAFT");
    if (!targets.length) {
      toast.info("Không có phiếu Dự tính nào cần xác nhận công");
      return;
    }
    const nowIso = new Date().toISOString();
    const targetIds = new Set(targets.map((s) => s.id));
    setPayslipsByMonth((prev) => ({
      ...prev,
      [month]: (prev[month] ?? []).map((slip) =>
        targetIds.has(slip.id)
          ? {
              ...slip,
              status: "PENDING_CONFIRM",
              history: [
                ...slip.history,
                {
                  id: `confirm-${slip.id}-${Date.now()}`,
                  kind: "PENDING_CONFIRM",
                  label: "Chờ xác nhận",
                  actorName,
                  at: nowIso,
                  reason: "Xác nhận công hàng loạt",
                },
              ],
            }
          : slip,
      ),
    }));
    toast.success(`Đã xác nhận công ${targets.length} phiếu (dữ liệu mẫu)`);
  };

  const openPayDialog = (slip: MockPayslip) => {
    setPayDialogSlip(slip);
    setPayAmount(String(Math.max(0, Math.round(slip.netPay))));
    setPayNote(
      slip.netPay < 0
        ? "Thực nhận âm — ghi nợ sang tháng sau"
        : "Thanh toán lương kỳ tháng",
    );
  };

  const handleToolbarPay = () => {
    if (!canPay) return;
    const nextPending = filteredSlips.find(
      (s) => s.status === "PENDING_CONFIRM",
    );
    if (!nextPending) {
      toast.info("Không có phiếu Chờ xác nhận để ghi nhận đã trả");
      return;
    }
    openPayDialog(nextPending);
  };

  const commitPay = () => {
    if (!payDialogSlip || !canPay) return;
    const paidAmount = Math.max(0, Number(payAmount || 0));
    const updated: MockPayslip = {
      ...payDialogSlip,
      status: "PAID",
      paidAmount,
      history: [
        ...payDialogSlip.history,
        {
          id: `paid-${Date.now()}`,
          kind: "PAID",
          label: "Đã trả",
          actorName,
          at: new Date().toISOString(),
          paidAmount,
          reason: payNote.trim() || undefined,
        },
      ],
    };
    updateOnePayslip(updated);
    setPayDialogSlip(null);
    toast.success(`Đã ghi nhận đã trả cho ${updated.fullName}`);
  };

  const handleExport = () => {
    if (!filteredSlips.length) {
      toast.info("Không có phiếu lương để xuất");
      return;
    }
    exportMockPayslipsCsv(filteredSlips, month);
    toast.success(`Đã xuất Excel/CSV ${filteredSlips.length} phiếu (dữ liệu mẫu)`);
  };

  const hasFilters = Boolean(branchFilter || employeeFilter || statusFilter);

  const toggleColumn = (id: string) => {
    setVisibleColumnIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        if (next.size <= 1) return prev;
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  if (!canRead) {
    return (
      <div className="space-y-4">
        <PageHeader title="Bảng lương" />
        <div className="flex items-center gap-3 rounded-card border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900">
          <ShieldAlert className="size-5 shrink-0" />
          <span>Bạn chưa được cấp quyền xem bảng lương.</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink">
              Bảng lương
            </h1>
            <SketchBadge />
          </div>
          <p className="text-xs text-ink-muted">
            {formatMonthLabel(month)} · {filteredSlips.length} phiếu lương
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="min-h-9"
            onClick={handleRecalculateAll}
          >
            <RefreshCw className="size-3.5" /> Tính lại
          </Button>
          {canConfirm ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-9"
              onClick={handleConfirmAllDraft}
            >
              <CheckCircle2 className="size-3.5" /> Xác nhận
            </Button>
          ) : null}
          {canPay ? (
            <Button
              type="button"
              size="sm"
              className="min-h-9"
              onClick={handleToolbarPay}
            >
              <CreditCard className="size-3.5" /> Đã chi
            </Button>
          ) : null}
          {canPrintBoard ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-9"
                onClick={handlePrintBoard}
              >
                <Printer className="size-3.5" /> In bảng
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-9"
                onClick={handlePrintBatch}
              >
                <Files className="size-3.5" />{" "}
                {selectedFilteredSlips.length > 0
                  ? `In đã chọn (${selectedFilteredSlips.length})`
                  : "In tất cả"}
              </Button>
            </>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="min-h-9"
            onClick={handleExport}
          >
            <Download className="size-3.5" /> Xuất Excel
          </Button>
        </div>
      </div>

      {/* Thanh tổng */}
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-card border border-border bg-card p-3.5 shadow-card">
          <dt className="text-xs text-ink-muted">Tổng thực nhận</dt>
          <dd
            className={cn(
              "mt-1 text-lg font-bold tabular-nums",
              summary.totalNet < 0 ? "text-red-600" : "text-ink",
            )}
          >
            {formatVnd(summary.totalNet)}
          </dd>
          {summary.negativeCount > 0 ? (
            <p className="mt-0.5 text-[11px] font-medium text-red-600">
              {summary.negativeCount} phiếu âm (ghi nợ sang tháng sau)
            </p>
          ) : null}
        </div>
        <div className="rounded-card border border-border bg-card p-3.5 shadow-card">
          <dt className="text-xs text-ink-muted">Dự tính</dt>
          <dd className="mt-1 text-lg font-bold tabular-nums text-ink">
            {summary.draft} phiếu
          </dd>
        </div>
        <div className="rounded-card border border-border bg-card p-3.5 shadow-card">
          <dt className="text-xs text-ink-muted">Chờ xác nhận</dt>
          <dd className="mt-1 text-lg font-bold tabular-nums text-purple-700">
            {summary.pendingConfirm} phiếu
          </dd>
        </div>
        <div className="rounded-card border border-border bg-card p-3.5 shadow-card">
          <dt className="text-xs text-ink-muted">Đã trả</dt>
          <dd className="mt-1 text-lg font-bold tabular-nums text-emerald-700">
            {summary.paid} phiếu
          </dd>
        </div>
      </dl>

      {/* Bộ lọc + Nút Cột */}
      <section className="rounded-card border border-border bg-card p-3.5 shadow-card">
        <div className="flex flex-wrap items-center gap-2.5">
          <MonthSelectPicker
            value={month}
            onChange={(nextValue) => {
              if (nextValue) setMonth(nextValue);
            }}
            aria-label="Chọn tháng bảng lương"
            className="w-full sm:w-auto"
          />

          <Select
            value={branchFilter}
            onChange={(event) => setBranchFilter(event.target.value)}
            aria-label="Lọc chi nhánh"
            className="w-full sm:w-48"
          >
            <option value="">Tất cả chi nhánh</option>
            {MOCK_BRANCHES.map((branch) => (
              <option key={branch} value={branch}>
                {branch}
              </option>
            ))}
          </Select>

          <Select
            value={employeeFilter}
            onChange={(event) => setEmployeeFilter(event.target.value)}
            aria-label="Lọc nhân viên"
            className="w-full sm:w-52"
          >
            <option value="">Tất cả nhân viên</option>
            {monthSlips.map((slip) => (
              <option key={slip.employeeId} value={slip.employeeId}>
                {slip.fullName} ({slip.employeeNo})
              </option>
            ))}
          </Select>

          <Select
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(event.target.value as PayslipStatus | "")
            }
            aria-label="Lọc trạng thái"
            className="w-full sm:w-44"
          >
            <option value="">Tất cả trạng thái</option>
            <option value="DRAFT">Dự tính</option>
            <option value="PENDING_CONFIRM">Chờ xác nhận</option>
            <option value="PAID">Đã trả</option>
          </Select>

          {hasFilters ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setBranchFilter("");
                setEmployeeFilter("");
                setStatusFilter("");
              }}
            >
              <RotateCcw className="size-3.5" /> Xóa lọc
            </Button>
          ) : null}

          <div ref={columnsRef} className="relative ml-auto hidden md:block">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-expanded={columnsOpen}
              onClick={() => setColumnsOpen((prev) => !prev)}
            >
              <Columns3 className="size-4" />
              Cột ({visibleColumns.length}/{PAYROLL_COLUMNS.length})
            </Button>

            {columnsOpen ? (
              <div className="absolute right-0 top-10 z-30 w-80 rounded-2xl border border-border bg-card p-3 shadow-card-hover">
                <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                  <span className="text-xs font-semibold text-ink">
                    Hiển thị cột ({PAYROLL_COLUMNS.length})
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      className="rounded-lg px-2 py-1 text-xs font-medium text-purple-700 hover:bg-canvas"
                      onClick={() =>
                        setVisibleColumnIds(new Set(DEFAULT_VISIBLE_IDS))
                      }
                    >
                      Cột chính
                    </button>
                    <button
                      type="button"
                      className="rounded-lg px-2 py-1 text-xs font-medium text-ink-muted hover:bg-canvas"
                      onClick={() =>
                        setVisibleColumnIds(
                          new Set(PAYROLL_COLUMNS.map((c) => c.id)),
                        )
                      }
                    >
                      Tất cả
                    </button>
                  </div>
                </div>
                <div className="mt-2 grid max-h-72 grid-cols-1 gap-1 overflow-y-auto pr-1">
                  {PAYROLL_COLUMNS.map((col) => (
                    <label
                      key={col.id}
                      className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-ink hover:bg-canvas"
                    >
                      <input
                        type="checkbox"
                        checked={visibleColumnIds.has(col.id)}
                        onChange={() => toggleColumn(col.id)}
                        className="size-3.5 shrink-0 accent-ink"
                      />
                      <span className="truncate">{col.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {/* Mobile card list (không tràn ngang) */}
      <div className="space-y-2.5 md:hidden">
        {canPrintBoard && filteredSlips.length ? (
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs font-medium text-ink">
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={allFilteredSelected}
                onChange={toggleSelectAll}
                className="size-4 accent-ink"
              />
              Chọn tất cả ({selectedFilteredSlips.length}/{filteredSlips.length})
            </span>
            {selectedFilteredSlips.length > 0 ? (
              <button
                type="button"
                className="text-purple-700 hover:underline"
                onClick={(event) => {
                  event.preventDefault();
                  setSelectedRowIds(new Set());
                }}
              >
                Bỏ chọn
              </button>
            ) : null}
          </label>
        ) : null}
        {filteredSlips.length ? (
          filteredSlips.map((slip) => {
            const isChecked = selectedRowIds.has(slip.id);
            return (
              <div
                key={slip.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedId(slip.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setSelectedId(slip.id);
                  }
                }}
                className={cn(
                  "w-full cursor-pointer rounded-card border bg-card p-3.5 text-left shadow-card transition-colors active:bg-canvas",
                  isChecked ? "border-purple-400 bg-purple-50/30" : "border-border",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2.5">
                    {canPrintBoard ? (
                      <input
                        type="checkbox"
                        checked={isChecked}
                        aria-label={`Chọn phiếu ${slip.fullName}`}
                        onClick={(event) => event.stopPropagation()}
                        onChange={() => toggleSelectRow(slip.id)}
                        className="mt-1 size-4 shrink-0 accent-ink"
                      />
                    ) : null}
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink">
                        {slip.fullName}
                      </p>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        {slip.idLabel} · {slip.branchName}
                      </p>
                    </div>
                  </div>
                  <PayslipStatusBadge status={slip.status} />
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <Badge tone={slip.employmentKind === "FULL_TIME" ? "cyan" : "neutral"}>
                    {slip.employmentKind === "FULL_TIME" ? "Full-time" : "Part-time"}
                  </Badge>
                  {slip.probationDays > 0 && slip.officialDays > 0 ? (
                    <Badge tone="amber">Thử việc + Chính thức</Badge>
                  ) : null}
                  {slip.segments.length > 1 && slip.probationDays === 0 ? (
                    <Badge tone="purple">Đổi mức lương</Badge>
                  ) : null}
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 border-t border-border/70 pt-2.5 text-xs">
                  <div>
                    <span className="text-ink-muted">Công thực tế</span>
                    <p className="font-semibold tabular-nums text-ink">
                      {formatPayrollNumber(slip.actualWorkUnits)}/
                      {formatPayrollNumber(slip.standardWorkUnits)}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-ink-muted">Thực nhận</span>
                    <p
                      className={cn(
                        "font-bold tabular-nums",
                        slip.netPay < 0 ? "text-red-600" : "text-ink",
                      )}
                    >
                      {formatVnd(slip.netPay)}
                    </p>
                  </div>
                </div>

                {slip.netPay < 0 ? (
                  <div className="mt-2">
                    <Badge tone="red" className="text-[11px]">
                      <AlertTriangle className="size-3" aria-hidden="true" />
                      ghi nợ sang tháng sau
                    </Badge>
                  </div>
                ) : null}
              </div>
            );
          })
        ) : (
          <EmptyState
            title="Không có phiếu lương phù hợp"
            className="border border-border bg-card"
          />
        )}
      </div>

      {/* Desktop table (đủ 39 cột, cuộn ngang trong khung bảng) */}
      <div className="hidden w-full min-w-0 overflow-hidden rounded-card border border-border bg-card shadow-card md:block">
        <div className="max-h-[min(64dvh,42rem)] w-full min-w-0 overflow-auto overscroll-contain">
          <table className="w-full min-w-max border-collapse text-sm">
            <thead>
              <tr className="border-b border-border bg-canvas/50">
                {canPrintBoard ? (
                  <th className="sticky top-0 z-10 w-10 bg-card px-3 py-3 text-center">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAll}
                      aria-label="Chọn tất cả phiếu lương"
                      className="size-4 cursor-pointer accent-ink"
                    />
                  </th>
                ) : null}
                {visibleColumns.map((col) => (
                  <th
                    key={col.id}
                    className={cn(
                      "sticky top-0 z-10 whitespace-nowrap bg-card px-3 py-3 text-xs font-medium text-ink-subtle",
                      col.align === "right" ? "text-right" : "text-left",
                    )}
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredSlips.length ? (
                filteredSlips.map((slip) => {
                  const isChecked = selectedRowIds.has(slip.id);
                  return (
                    <tr
                      key={slip.id}
                      tabIndex={0}
                      onClick={() => setSelectedId(slip.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setSelectedId(slip.id);
                        }
                      }}
                      className={cn(
                        "cursor-pointer border-b border-border transition-colors last:border-0 hover:bg-canvas focus-visible:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-purple/40",
                        isChecked && "bg-purple-50/40",
                      )}
                    >
                      {canPrintBoard ? (
                        <td
                          className="w-10 px-3 py-3 text-center"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelectRow(slip.id)}
                            aria-label={`Chọn phiếu ${slip.fullName}`}
                            className="size-4 cursor-pointer accent-ink"
                          />
                        </td>
                      ) : null}
                      {visibleColumns.map((col) => (
                        <td
                          key={col.id}
                          className={cn(
                            "whitespace-nowrap px-3 py-3 text-ink",
                            col.align === "right" ? "text-right" : "text-left",
                          )}
                        >
                          {col.render(slip)}
                        </td>
                      ))}
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={visibleColumns.length + (canPrintBoard ? 1 : 0)}>
                    <EmptyState
                      title="Không có phiếu lương phù hợp"
                      className="border-0 bg-transparent"
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Chi tiết phiếu lương */}
      <PayslipDetailDialog
        payslip={selectedPayslip}
        open={Boolean(selectedPayslip)}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        canConfirm={canConfirm}
        canPay={canPay}
        canReopenPaid={isAdmin}
        canPrint={
          canPrintBoard ||
          Boolean(
            selectedPayslip &&
              user?.employeeId &&
              user.employeeId === selectedPayslip.employeeId,
          )
        }
        actorName={actorName}
        onUpdatePayslip={updateOnePayslip}
        onConfirm={handleConfirmOne}
        onRequestPay={openPayDialog}
        onRecalculate={handleRecalculateOne}
        onPrint={handlePrintSingle}
      />

      {/* Xem trước & in bản in 3 mức */}
      <PayrollPrintPreviewDialog
        job={printJob}
        onOpenChange={(open) => {
          if (!open) setPrintJob(null);
        }}
      />

      {/* Dialog ghi nhận đã trả */}
      <Dialog
        open={Boolean(payDialogSlip)}
        onOpenChange={(open) => {
          if (!open) setPayDialogSlip(null);
        }}
      >
        <DialogContent className="max-w-md p-6">
          <DialogTitle>Ghi nhận đã trả lương</DialogTitle>
          <DialogDescription className="sr-only">
            Xác nhận số tiền thực trả cho phiếu lương bản phác thảo
          </DialogDescription>
          {payDialogSlip ? (
            <form
              className="mt-4 space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                commitPay();
              }}
            >
              <div className="rounded-xl border border-border bg-canvas/50 p-3 text-sm">
                <div className="font-semibold text-ink">
                  {payDialogSlip.fullName} · {payDialogSlip.idLabel}
                </div>
                <div className="mt-1 flex items-center justify-between text-xs text-ink-muted">
                  <span>Thực nhận trên phiếu</span>
                  <span
                    className={cn(
                      "font-bold tabular-nums",
                      payDialogSlip.netPay < 0 ? "text-red-600" : "text-ink",
                    )}
                  >
                    {formatVnd(payDialogSlip.netPay)}
                  </span>
                </div>
              </div>

              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-ink">
                  Số tiền đã trả thực tế (VND)
                </span>
                <MoneyInput
                  required
                  value={payAmount}
                  onValueChange={setPayAmount}
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-ink">Ghi chú</span>
                <Input
                  value={payNote}
                  onChange={(event) => setPayNote(event.target.value)}
                  placeholder="Chuyển khoản kỳ lương tháng"
                />
              </label>

              <div className="flex justify-end gap-2 border-t border-border pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setPayDialogSlip(null)}
                >
                  Hủy
                </Button>
                <Button type="submit">
                  <CreditCard className="size-4" /> Đã chi
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
