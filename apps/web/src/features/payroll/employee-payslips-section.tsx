"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Eye,
  FilePlus2,
  Loader2,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type CompensationEmployee,
  formatPayrollNumber,
  formatVnd,
  getPayrollPermissionScope,
} from "@/features/payroll/api";
import { MonthSelectPicker } from "@/features/reward-penalty/month-select-picker";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import { PayslipDetailDialog } from "./payslip-detail-dialog";
import {
  PayslipStatusBadge,
  RealPayslipPrintPreviewDialog,
} from "./payslip-print-preview";
import {
  PAYSLIP_PERMISSIONS,
  PAYSLIP_STATUSES,
  PAYSLIP_STATUS_LABELS,
  fetchPayslipDetail,
  formatPayrollMonthLabel,
  getPayslipErrorMessage,
  getPayslipHolidayBonus,
  payslipKeys,
  useEnsurePayslip,
  useMyPayslips,
  vnCurrentPayrollMonth,
  vnCurrentYear,
  type PayslipDetailResponse,
  type PayslipSelfListItem,
  type PayslipStatus,
} from "./payslips-api";

export interface EmployeePayslipsSectionProps {
  employee: CompensationEmployee;
  initialPayslipId?: string | null;
}

const DEFAULT_PAGE_SIZE = 12;

function toSelfListItem(detail: PayslipDetailResponse): PayslipSelfListItem {
  const holidayBonus = getPayslipHolidayBonus(detail);
  return {
    id: detail.id,
    idLabel: detail.idLabel,
    payrollMonth: detail.payrollMonth,
    employeeId: detail.employeeId,
    branchId: detail.branchId,
    employeeNo: detail.employeeNo,
    fullName: detail.fullName,
    employmentKind: detail.employmentKind,
    branchName: detail.branchName,
    status: detail.status,
    hoursPerWorkUnit: detail.hoursPerWorkUnit,
    standardWorkUnits: detail.standardWorkUnits,
    actualWorkUnits: detail.actualWorkUnits,
    totalHours: detail.totalHours,
    probationDays: detail.probationDays,
    officialDays: detail.officialDays,
    salaryByWorkUnits: detail.salaryByWorkUnits,
    holidayBonus,
    totalBonus: detail.totalBonus,
    grossPay: detail.grossPay,
    grossTotal: detail.grossTotal,
    totalDeductions: detail.totalDeductions,
    previousDebt: detail.previousDebt,
    previousBalance: detail.previousBalance ?? detail.previousDebt,
    netPay: detail.netPay,
    paidAmount: detail.paidAmount,
    warnings: detail.warnings,
    needsRecalc: detail.needsRecalc,
    calculatedAt: detail.calculatedAt,
    timesheetConfirmedAt: detail.timesheetConfirmedAt,
    paidAt: detail.paidAt,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
  };
}

export function EmployeePayslipsSection({
  employee,
  initialPayslipId = null,
}: EmployeePayslipsSectionProps) {
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);

  const isOwnProfile = Boolean(
    user?.employeeId && user.employeeId === employee.id,
  );
  const readScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.READ);
  const updateScope = getPayrollPermissionScope(
    user,
    PAYSLIP_PERMISSIONS.UPDATE,
  );

  const canReadSelf = isOwnProfile && readScope !== "NONE";
  const canReadOther =
    !isOwnProfile && (readScope === "ALL" || readScope === "BRANCH");
  const canEnsure = updateScope === "ALL" || updateScope === "BRANCH";
  const actorName = user?.fullName || employee.fullName;

  const currentYear = useMemo(() => vnCurrentYear(), []);
  const currentMonth = useMemo(() => vnCurrentPayrollMonth(), []);
  const yearOptions = useMemo(
    () => [currentYear + 1, currentYear, currentYear - 1, currentYear - 2],
    [currentYear],
  );

  // Filters for GET /me (own profile)
  const [yearFilter, setYearFilter] = useState<string>("");
  const [monthFilter, setMonthFilter] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<PayslipStatus | "">("");
  const [page, setPage] = useState(1);

  // Ensure month state for admin/hr/manager (or admin viewing own profile)
  const [ensureMonth, setEnsureMonth] = useState<string>(currentMonth);
  const [ensureError, setEnsureError] = useState<string | null>(null);
  const [ensuredMap, setEnsuredMap] = useState<
    Record<string, PayslipDetailResponse>
  >({});

  // Detail & Print modals
  const [activePayslipId, setActivePayslipId] = useState<string | null>(
    initialPayslipId ?? null,
  );
  const [activeInitialDetail, setActiveInitialDetail] =
    useState<PayslipDetailResponse | null>(null);
  const [printingPayslip, setPrintingPayslip] =
    useState<PayslipDetailResponse | null>(null);
  const [loadingPrintId, setLoadingPrintId] = useState<string | null>(null);

  const ensureLockRef = useRef(false);
  const printLockRef = useRef(false);

  useEffect(() => {
    if (initialPayslipId) {
      setActivePayslipId(initialPayslipId);
    }
  }, [initialPayslipId]);

  useEffect(() => {
    setEnsuredMap({});
    setEnsureError(null);
  }, [employee.id]);

  const myPayslipsQuery = useMyPayslips(
    {
      year: monthFilter ? undefined : yearFilter || undefined,
      payrollMonth: monthFilter || undefined,
      status: statusFilter || undefined,
      page,
      pageSize: DEFAULT_PAGE_SIZE,
    },
    canReadSelf,
  );

  const ensureMutation = useEnsurePayslip();

  const ensuredRows = useMemo(
    () =>
      Object.values(ensuredMap)
        .sort((a, b) => b.payrollMonth.localeCompare(a.payrollMonth))
        .map(toSelfListItem),
    [ensuredMap],
  );

  if (!canReadSelf && !canReadOther && !canEnsure) {
    return null;
  }

  const handleEnsureForMonth = () => {
    if (!canEnsure || !ensureMonth) return;
    if (ensureLockRef.current || ensureMutation.isPending) return;
    ensureLockRef.current = true;
    setEnsureError(null);

    ensureMutation.mutate(
      { employeeId: employee.id, payrollMonth: ensureMonth },
      {
        onSuccess: (detail) => {
          setEnsuredMap((prev) => ({ ...prev, [detail.id]: detail }));
          setActiveInitialDetail(detail);
          setActivePayslipId(detail.id);
        },
        onError: (error) => {
          setEnsureError(
            getPayslipErrorMessage(
              error,
              "Không thể tải hoặc tạo phiếu lương cho tháng này.",
            ),
          );
        },
        onSettled: () => {
          ensureLockRef.current = false;
        },
      },
    );
  };

  const handleOpenDetail = (slip: PayslipSelfListItem) => {
    setActiveInitialDetail(ensuredMap[slip.id] ?? null);
    setActivePayslipId(slip.id);
  };

  const handleOpenPrint = async (slip: PayslipSelfListItem) => {
    if (printLockRef.current) return;

    const cached =
      ensuredMap[slip.id] ??
      qc.getQueryData<PayslipDetailResponse>(payslipKeys.detail(slip.id));
    if (cached) {
      setPrintingPayslip(cached);
      return;
    }

    printLockRef.current = true;
    setLoadingPrintId(slip.id);
    try {
      const detail = await qc.fetchQuery({
        queryKey: payslipKeys.detail(slip.id),
        queryFn: () => fetchPayslipDetail(slip.id),
      });
      setPrintingPayslip(detail);
    } catch (error) {
      toast.error(
        getPayslipErrorMessage(
          error,
          "Không thể tải chi tiết phiếu lương để in.",
        ),
      );
    } finally {
      printLockRef.current = false;
      setLoadingPrintId(null);
    }
  };

  const handleDetailUpdated = (updated: PayslipDetailResponse) => {
    setActiveInitialDetail(updated);
    setEnsuredMap((prev) =>
      prev[updated.id] ? { ...prev, [updated.id]: updated } : prev,
    );
  };

  const hasActiveFilters = Boolean(yearFilter || monthFilter || statusFilter);
  const clearFilters = () => {
    setYearFilter("");
    setMonthFilter("");
    setStatusFilter("");
    setPage(1);
  };

  const displayItems: PayslipSelfListItem[] = canReadSelf
    ? (myPayslipsQuery.data?.items ?? [])
    : ensuredRows;

  const ensureButtonLabel = "Mở phiếu";

  const renderPayslipList = (items: PayslipSelfListItem[]) => (
    <>
      {/* Mobile list */}
      <div className="space-y-2.5 md:hidden">
        {items.map((slip) => {
          const isPrinting = loadingPrintId === slip.id;
          return (
            <div
              key={slip.id}
              role="button"
              tabIndex={0}
              onClick={() => handleOpenDetail(slip)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  handleOpenDetail(slip);
                }
              }}
              className="w-full cursor-pointer rounded-xl border border-border bg-canvas/40 p-3 text-left transition-colors active:bg-canvas"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-ink">
                    {formatPayrollMonthLabel(slip.payrollMonth)}
                  </p>
                  <p className="text-xs tabular-nums text-ink-muted">
                    {slip.idLabel} · Công{" "}
                    {formatPayrollNumber(slip.actualWorkUnits)}/
                    {formatPayrollNumber(slip.standardWorkUnits)}
                  </p>
                </div>
                <PayslipStatusBadge status={slip.status} />
              </div>

              <div className="mt-2 grid grid-cols-2 gap-2 border-t border-border/60 pt-2 text-xs">
                <div>
                  <span className="text-ink-subtle">Lương + Thưởng</span>
                  <p className="font-medium tabular-nums text-ink">
                    {formatVnd(slip.grossTotal)}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-ink-subtle">Phạt &amp; KT</span>
                  <p className="font-medium tabular-nums text-rose-700">
                    {formatVnd(slip.totalDeductions)}
                  </p>
                </div>
              </div>

              <div className="mt-2 flex items-center justify-between border-t border-border/60 pt-2 text-xs">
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

              <div className="mt-2.5 flex justify-end gap-1.5 border-t border-border/60 pt-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={(event) => {
                    event.stopPropagation();
                    handleOpenDetail(slip);
                  }}
                >
                  <Eye className="size-3.5" /> Xem
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isPrinting}
                  onClick={(event) => {
                    event.stopPropagation();
                    void handleOpenPrint(slip);
                  }}
                >
                  {isPrinting ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Printer className="size-3.5" />
                  )}
                  In phiếu
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop table */}
      <div className="hidden overflow-x-auto rounded-xl border border-border md:block">
        <table className="w-full min-w-[760px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-border bg-canvas/50 text-left text-xs font-medium text-ink-subtle">
              <th className="px-3 py-2.5">Tháng</th>
              <th className="px-3 py-2.5">ID lương</th>
              <th className="px-3 py-2.5 text-right">Công thực tế</th>
              <th className="px-3 py-2.5 text-right">Lương/Công</th>
              <th className="px-3 py-2.5 text-right">Tổng thưởng</th>
              <th className="px-3 py-2.5 text-right">Phạt &amp; KT</th>
              <th className="px-3 py-2.5 text-right">Thực nhận</th>
              <th className="px-3 py-2.5">Trạng thái</th>
              <th className="px-3 py-2.5 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {items.map((slip) => {
              const isPrinting = loadingPrintId === slip.id;
              return (
                <tr
                  key={slip.id}
                  tabIndex={0}
                  onClick={() => handleOpenDetail(slip)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      handleOpenDetail(slip);
                    }
                  }}
                  className="cursor-pointer border-b border-border/70 last:border-0 hover:bg-canvas/50"
                >
                  <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink">
                    {formatPayrollMonthLabel(slip.payrollMonth)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-muted">
                    {slip.idLabel}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                    {formatPayrollNumber(slip.actualWorkUnits)}/
                    {formatPayrollNumber(slip.standardWorkUnits)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                    {formatVnd(slip.salaryByWorkUnits)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-emerald-700">
                    {formatVnd(slip.totalBonus)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-rose-700">
                    {formatVnd(slip.totalDeductions)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right">
                    <div className="flex flex-col items-end">
                      <span
                        className={cn(
                          "font-bold tabular-nums",
                          slip.netPay < 0 ? "text-red-600" : "text-ink",
                        )}
                      >
                        {formatVnd(slip.netPay)}
                      </span>
                      {slip.netPay < 0 ? (
                        <span className="text-[10px] font-medium text-red-600">
                          ghi nợ sang tháng sau
                        </span>
                      ) : null}
                    </div>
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
                          handleOpenDetail(slip);
                        }}
                      >
                        <Eye className="size-3.5" /> Xem
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={isPrinting}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleOpenPrint(slip);
                        }}
                      >
                        {isPrinting ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Printer className="size-3.5" />
                        )}
                        In phiếu
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );

  return (
    <section className="space-y-4 rounded-card border border-border bg-card p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold text-ink">
          <Receipt className="size-4 text-ink-muted" aria-hidden="true" />
          Phiếu lương theo tháng
        </h3>
        {canReadSelf && myPayslipsQuery.data ? (
          <span className="text-xs text-ink-muted">
            {myPayslipsQuery.data.total} phiếu lương
          </span>
        ) : ensuredRows.length > 0 ? (
          <span className="text-xs text-ink-muted">
            {ensuredRows.length} phiếu đã mở
          </span>
        ) : null}
      </div>

      {/* Bộ lọc dành cho hồ sơ của chính mình (GET /payroll/payslips/me) */}
      {canReadSelf ? (
        <div className="flex flex-wrap items-center gap-2.5">
          <Select
            aria-label="Lọc theo năm"
            value={yearFilter}
            onChange={(event) => {
              setYearFilter(event.target.value);
              setMonthFilter("");
              setPage(1);
            }}
            className="h-9 w-36"
          >
            <option value="">Tất cả năm</option>
            {yearOptions.map((y) => (
              <option key={y} value={String(y)}>
                Năm {y}
              </option>
            ))}
          </Select>

          <MonthSelectPicker
            value={monthFilter}
            allowClear
            placeholder="Tất cả tháng"
            aria-label="Lọc theo tháng lương"
            onChange={(nextMonth) => {
              setMonthFilter(nextMonth);
              if (nextMonth) {
                setYearFilter(nextMonth.slice(0, 4));
              }
              setPage(1);
            }}
          />

          <Select
            aria-label="Lọc theo trạng thái phiếu lương"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as PayslipStatus | "");
              setPage(1);
            }}
            className="h-9 w-44"
          >
            <option value="">Tất cả trạng thái</option>
            {PAYSLIP_STATUSES.map((st) => (
              <option key={st} value={st}>
                {PAYSLIP_STATUS_LABELS[st]}
              </option>
            ))}
          </Select>

          {hasActiveFilters ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={clearFilters}
            >
              <RotateCcw className="size-3.5" /> Xóa lọc
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Thanh xem/tạo phiếu lương theo tháng dành cho Admin/HR/Quản lý */}
      {canEnsure ? (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-canvas/50 p-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <MonthSelectPicker
              value={ensureMonth}
              aria-label="Chọn tháng xem hoặc tạo phiếu lương"
              onChange={(nextMonth) => {
                if (nextMonth) setEnsureMonth(nextMonth);
                setEnsureError(null);
              }}
            />
            <Button
              type="button"
              size="sm"
              disabled={ensureMutation.isPending || !ensureMonth}
              onClick={handleEnsureForMonth}
            >
              {ensureMutation.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <FilePlus2 className="size-4" />
              )}
              {ensureButtonLabel}
            </Button>
          </div>
          {!isOwnProfile ? (
            <span className="text-xs text-ink-subtle">
              Tạo mới hoặc đồng bộ phiếu lương tháng đã chọn của{" "}
              {employee.fullName}
            </span>
          ) : null}
        </div>
      ) : null}

      {ensureError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50/80 p-3 text-xs text-red-900"
        >
          <div className="flex items-start gap-2">
            <AlertCircle
              className="mt-0.5 size-4 shrink-0 text-red-600"
              aria-hidden="true"
            />
            <span>{ensureError}</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={ensureMutation.isPending}
            onClick={handleEnsureForMonth}
          >
            <RefreshCw className="size-3.5" /> Thử lại
          </Button>
        </div>
      ) : null}

      {/* Nội dung danh sách phiếu */}
      {canReadSelf ? (
        myPayslipsQuery.isLoading ? (
          <div className="space-y-2.5">
            {Array.from({ length: 3 }).map((_, idx) => (
              <Skeleton key={idx} className="h-14 w-full rounded-xl" />
            ))}
          </div>
        ) : myPayslipsQuery.isError ? (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-sm text-red-900"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle
                className="mt-0.5 size-4 shrink-0 text-red-600"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="font-semibold">
                  Không tải được danh sách phiếu lương
                </p>
                <p className="text-xs text-red-800">
                  {getPayslipErrorMessage(
                    myPayslipsQuery.error,
                    "Máy chủ không trả về được danh sách phiếu lương của bạn.",
                  )}
                </p>
              </div>
            </div>
            <div className="mt-3 flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={() => void myPayslipsQuery.refetch()}
              >
                <RefreshCw className="size-3.5" /> Thử lại
              </Button>
            </div>
          </div>
        ) : displayItems.length > 0 ? (
          <>
            {renderPayslipList(displayItems)}
            {myPayslipsQuery.data && myPayslipsQuery.data.totalPages > 1 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-ink-muted">
                <span>
                  Trang {myPayslipsQuery.data.page} /{" "}
                  {myPayslipsQuery.data.totalPages} · Tổng{" "}
                  {myPayslipsQuery.data.total} phiếu
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="size-3.5" /> Trước
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={page >= myPayslipsQuery.data.totalPages}
                    onClick={() =>
                      setPage((p) =>
                        Math.min(myPayslipsQuery.data!.totalPages, p + 1),
                      )
                    }
                  >
                    Sau <ChevronRight className="size-3.5" />
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <EmptyState
            icon={Receipt}
            title={
              hasActiveFilters
                ? "Không có phiếu lương phù hợp bộ lọc"
                : "Chưa có phiếu lương nào"
            }
            description={
              hasActiveFilters
                ? "Thử thay đổi năm, tháng hoặc trạng thái lọc để xem các kỳ lương khác."
                : "Phiếu lương từng tháng sẽ xuất hiện tại đây khi kỳ lương được khởi tạo."
            }
            className="border border-dashed border-border bg-canvas/40 py-8"
          />
        )
      ) : ensuredRows.length > 0 ? (
        renderPayslipList(ensuredRows)
      ) : (
        <EmptyState
          icon={Receipt}
          title={
            canEnsure
              ? "Chọn tháng để xem hoặc tạo phiếu lương"
              : "Chưa có phiếu lương được mở"
          }
          description={
            canEnsure
              ? `Chọn tháng ở thanh phía trên và nhấn "${ensureButtonLabel}" để tải phiếu lương thật của ${employee.fullName}.`
              : "Bạn chỉ có quyền xem chi tiết khi mở trực tiếp một phiếu lương cụ thể."
          }
          className="border border-dashed border-border bg-canvas/40 py-8"
        />
      )}

      <PayslipDetailDialog
        payslipId={activePayslipId}
        initialPayslip={activeInitialDetail}
        open={Boolean(activePayslipId)}
        onOpenChange={(open) => {
          if (!open) {
            setActivePayslipId(null);
            setActiveInitialDetail(null);
          }
        }}
        readOnly={isOwnProfile && !canEnsure}
        onUpdated={handleDetailUpdated}
      />

      <RealPayslipPrintPreviewDialog
        payslip={printingPayslip}
        fallbackCompanyInfo={myPayslipsQuery.data?.companyInfo ?? null}
        preparerName={actorName}
        onOpenChange={(open) => {
          if (!open) setPrintingPayslip(null);
        }}
      />
    </section>
  );
}
