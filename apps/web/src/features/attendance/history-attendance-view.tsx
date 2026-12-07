"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Filter, Lock, X } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable } from "@/components/shared/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useAuthStore } from "@/stores/auth-store";
import { useEmployees } from "@/features/employees/api";
import {
  useAttendanceDetail,
  useAttendanceHistory,
  type AttendanceHistoryFilters,
  type AttendanceRecord,
} from "@/features/attendance/api";
import { AttendanceExportDialog } from "@/features/attendance/attendance-export-dialog";
import {
  AttendanceDayDialog,
  COMPANY_HISTORY_COLUMNS,
  dateOf,
} from "@/features/attendance/attendance-day-dialog";
import type { TimesheetPeriod } from "@/features/timesheets/api";
import {
  describeTimesheetPeriod,
  findOverlappingLockedPeriods,
} from "@/features/timesheets/period-helpers";

export interface HistoryAttendanceViewProps {
  /** When embedded inside /dashboard/bang-cong, skip rendering a duplicate PageHeader. */
  embedded?: boolean;
  /** Route to return to when closing a deep-linked attendanceId dialog. */
  clearDeepLinkHref?: string;
  /** Timesheet periods (loaded only when user has timesheet:read) for LOCKED overlap badge. */
  timesheetPeriods?: readonly TimesheetPeriod[];
}

export function HistoryAttendanceView({
  embedded = false,
  clearDeepLinkHref = "/dashboard/bang-cong?view=daily",
  timesheetPeriods = [],
}: HistoryAttendanceViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedAttendanceId = searchParams.get("attendanceId") ?? "";
  const requestedReviewMode = searchParams.get("review") === "1";
  const canReviewAttendance = useAuthStore((state) =>
    state.hasPermission("attendance:review"),
  );
  const canManageAttendance = useAuthStore((state) =>
    state.hasPermission("attendance:update"),
  );
  const canManagePolicy = useAuthStore((state) =>
    state.hasPermission("attendance-policy:update"),
  );
  const canInspectOrAdjust =
    canManageAttendance || canReviewAttendance || canManagePolicy;
  const canReadEmployees = useAuthStore((state) =>
    state.hasPermission("employee:read"),
  );
  const { data: requestedRecord } = useAttendanceDetail(requestedAttendanceId);
  const [filters, setFilters] = useState({
    employeeIds: [] as string[],
    from: "",
    to: "",
    status: "",
  });
  const hasActiveFilters =
    filters.employeeIds.length > 0 ||
    Boolean(filters.from || filters.to || filters.status);
  const [employeeSearch, setEmployeeSearch] = useState("");
  const [employeeFilterOpen, setEmployeeFilterOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    if (!employeeFilterOpen) return;
    const onOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("[data-employee-filter-container]")
      )
        return;
      setEmployeeFilterOpen(false);
      setEmployeeSearch("");
    };
    document.addEventListener("pointerdown", onOutsidePointerDown);
    return () =>
      document.removeEventListener("pointerdown", onOutsidePointerDown);
  }, [employeeFilterOpen]);

  const query = useMemo(
    () => ({
      ...(filters.employeeIds.length
        ? { employeeId: filters.employeeIds.join(",") }
        : {}),
      ...Object.fromEntries(
        Object.entries(filters).filter(
          ([key, value]) => key !== "employeeIds" && Boolean(value),
        ),
      ),
    }),
    [filters],
  );
  const { data: list, isLoading } = useAttendanceHistory(query);
  const { data: employees } = useEmployees(
    {
      pageSize: 100,
      sortBy: "fullName",
      sortOrder: "asc",
    },
    canReadEmployees,
  );
  const matchingEmployees = employees?.items.filter((employee) =>
    `${employee.fullName} ${employee.employeeNo}`
      .toLocaleLowerCase("vi-VN")
      .includes(employeeSearch.trim().toLocaleLowerCase("vi-VN")),
  );

  const overlappingLockedPeriods = useMemo(
    () =>
      findOverlappingLockedPeriods(
        timesheetPeriods,
        filters.from,
        filters.to,
      ),
    [timesheetPeriods, filters.from, filters.to],
  );

  const [dialogRecord, setDialogRecord] = useState<AttendanceRecord | null>(
    null,
  );
  const [dialogReviewMode, setDialogReviewMode] = useState(false);
  useEffect(() => {
    if (!requestedRecord) return;
    setDialogRecord(requestedRecord);
    setDialogReviewMode(requestedReviewMode && canReviewAttendance);
  }, [requestedRecord, requestedReviewMode, canReviewAttendance]);

  const closeDialog = (open: boolean) => {
    if (open) return;
    setDialogRecord(null);
    if (requestedAttendanceId) {
      router.replace(clearDeepLinkHref, { scroll: false });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {!embedded ? <PageHeader title="Lịch sử chấm công" /> : null}
      <section className="flex min-h-[24rem] flex-1 flex-col rounded-card border border-border bg-card p-3 shadow-card sm:p-4 lg:min-h-0">
        {overlappingLockedPeriods.length > 0 ? (
          <div
            role="status"
            className="mb-3 flex flex-wrap items-center gap-2"
          >
            <Badge tone="amber" className="inline-flex items-center gap-1.5 py-1">
              <Lock className="size-3.5 shrink-0" aria-hidden="true" />
              <span>
                {overlappingLockedPeriods.length === 1
                  ? (() => {
                      const info = describeTimesheetPeriod(
                        overlappingLockedPeriods[0],
                      );
                      return `Thuộc kỳ công đã chốt: ${info.title}${info.isLegacy ? " (kỳ cũ)" : ""}`;
                    })()
                  : `Thuộc ${overlappingLockedPeriods.length} kỳ công đã chốt: ${overlappingLockedPeriods
                      .map((period) => describeTimesheetPeriod(period).title)
                      .join(", ")}`}
              </span>
            </Badge>
          </div>
        ) : null}

        <DataTable
          tableId="attendance-records"
          fillAvailableHeight
          toolbarContent={
            <>
              <div className="hidden w-auto min-w-0 grid-cols-1 gap-3 lg:flex lg:flex-wrap lg:items-end">
                <div
                  data-employee-filter-container
                  className="relative min-w-0 space-y-1 lg:min-w-56 lg:flex-1"
                >
                  <label
                    htmlFor="attendance-employee-filter"
                    className="sr-only"
                  >
                    Nhân viên
                  </label>
                  <Input
                    id="attendance-employee-filter"
                    aria-label="Nhân viên"
                    role="combobox"
                    aria-expanded={employeeFilterOpen}
                    aria-controls="attendance-employee-options"
                    autoComplete="off"
                    value={
                      employeeFilterOpen
                        ? employeeSearch
                        : filters.employeeIds.length
                          ? `${filters.employeeIds.length} lựa chọn`
                          : "0 lựa chọn"
                    }
                    placeholder="0 lựa chọn"
                    onFocus={() => {
                      setEmployeeSearch("");
                      setEmployeeFilterOpen(true);
                    }}
                    onChange={(event) => {
                      setEmployeeSearch(event.target.value);
                      setEmployeeFilterOpen(true);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") setEmployeeFilterOpen(false);
                    }}
                  />
                  {employeeFilterOpen ? (
                    <div
                      id="attendance-employee-options"
                      role="listbox"
                      aria-multiselectable="true"
                      className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-lg"
                    >
                      <button
                        type="button"
                        role="option"
                        aria-selected={filters.employeeIds.length === 0}
                        className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-muted"
                        onClick={() => {
                          setFilters({ ...filters, employeeIds: [] });
                          setEmployeeSearch("");
                          setEmployeeFilterOpen(false);
                        }}
                      >
                        Bỏ chọn tất cả
                      </button>
                      {matchingEmployees?.map((employee) => (
                        <button
                          key={employee.id}
                          type="button"
                          role="option"
                          aria-selected={filters.employeeIds.includes(
                            employee.id,
                          )}
                          className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-muted"
                          onClick={() => {
                            setFilters({
                              ...filters,
                              employeeIds: filters.employeeIds.includes(
                                employee.id,
                              )
                                ? filters.employeeIds.filter(
                                    (id) => id !== employee.id,
                                  )
                                : [...filters.employeeIds, employee.id],
                            });
                            setEmployeeSearch("");
                          }}
                        >
                          <span className="mr-2 inline-flex size-4 items-center justify-center rounded border border-border text-xs">
                            {filters.employeeIds.includes(employee.id)
                              ? "✓"
                              : ""}
                          </span>
                          {employee.fullName} · {employee.employeeNo}
                        </button>
                      ))}
                      {matchingEmployees?.length === 0 ? (
                        <p className="px-3 py-2 text-sm text-ink-muted">
                          Không tìm thấy nhân viên
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <div className="space-y-1">
                  <Input
                    type="date"
                    aria-label="Từ ngày"
                    value={filters.from}
                    onChange={(event) =>
                      setFilters({ ...filters, from: event.target.value })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Input
                    type="date"
                    aria-label="Đến ngày"
                    value={filters.to}
                    onChange={(event) =>
                      setFilters({ ...filters, to: event.target.value })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Select
                    aria-label="Trạng thái"
                    value={filters.status}
                    onChange={(event) =>
                      setFilters({ ...filters, status: event.target.value })
                    }
                  >
                    <option value="">Tất cả trạng thái</option>
                    <option value="PRESENT">Có mặt</option>
                    <option value="LATE">Đi muộn</option>
                    <option value="NOT_ARRIVED">Chưa đến</option>
                    <option value="ABSENT">Vắng mặt</option>
                    <option value="LEAVE">Nghỉ phép</option>
                    <option value="PERMIT">Nghỉ có phép</option>
                  </Select>
                </div>
                {hasActiveFilters && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    className="h-11 w-11 justify-self-start"
                    aria-label={"B\u1ecf b\u1ed9 l\u1ecdc"}
                    title={"B\u1ecf b\u1ed9 l\u1ecdc"}
                    onClick={() => {
                      setFilters({
                        employeeIds: [],
                        from: "",
                        to: "",
                        status: "",
                      });
                      setEmployeeSearch("");
                      setEmployeeFilterOpen(false);
                    }}
                  >
                    <X />
                  </Button>
                )}
                <div className="shrink-0">
                  <AttendanceExportDialog
                    filters={query as AttendanceHistoryFilters}
                  />
                </div>
              </div>
              <div className="relative ml-auto lg:hidden">
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11 bg-card"
                  aria-expanded={filtersOpen}
                  onClick={() => setFiltersOpen((open) => !open)}
                >
                  <Filter className="size-4" /> Lọc
                </Button>
                {filtersOpen && (
                  <div className="absolute right-0 top-full z-50 mt-2 grid w-[min(22rem,calc(100vw-2rem))] grid-cols-1 gap-3 rounded-2xl border border-border bg-card p-3 shadow-xl">
                    <div
                      data-employee-filter-container
                      className="relative space-y-1"
                    >
                      <label
                        htmlFor="attendance-employee-filter-mobile"
                        className="sr-only"
                      >
                        Nhân viên
                      </label>
                      <Input
                        id="attendance-employee-filter-mobile"
                        aria-label="Nhân viên"
                        role="combobox"
                        aria-expanded={employeeFilterOpen}
                        autoComplete="off"
                        value={
                          employeeFilterOpen
                            ? employeeSearch
                            : filters.employeeIds.length
                              ? `${filters.employeeIds.length} lựa chọn`
                              : "0 lựa chọn"
                        }
                        placeholder="0 lựa chọn"
                        onFocus={() => {
                          setEmployeeSearch("");
                          setEmployeeFilterOpen(true);
                        }}
                        onChange={(event) => {
                          setEmployeeSearch(event.target.value);
                          setEmployeeFilterOpen(true);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Escape")
                            setEmployeeFilterOpen(false);
                        }}
                      />
                      {employeeFilterOpen && (
                        <div
                          role="listbox"
                          aria-multiselectable="true"
                          className="absolute left-0 right-0 top-full z-[60] mt-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-lg"
                        >
                          <button
                            type="button"
                            role="option"
                            aria-selected={filters.employeeIds.length === 0}
                            className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas"
                            onClick={() => {
                              setFilters({ ...filters, employeeIds: [] });
                              setEmployeeSearch("");
                              setEmployeeFilterOpen(false);
                            }}
                          >
                            Bỏ chọn tất cả
                          </button>
                          {matchingEmployees?.map((employee) => (
                            <button
                              key={employee.id}
                              type="button"
                              role="option"
                              aria-selected={filters.employeeIds.includes(
                                employee.id,
                              )}
                              className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas"
                              onClick={() => {
                                setFilters({
                                  ...filters,
                                  employeeIds: filters.employeeIds.includes(
                                    employee.id,
                                  )
                                    ? filters.employeeIds.filter(
                                        (id) => id !== employee.id,
                                      )
                                    : [...filters.employeeIds, employee.id],
                                });
                                setEmployeeSearch("");
                              }}
                            >
                              <span className="mr-2 inline-flex size-4 items-center justify-center rounded border border-border text-xs">
                                {filters.employeeIds.includes(employee.id)
                                  ? "✓"
                                  : ""}
                              </span>
                              {employee.fullName} · {employee.employeeNo}
                            </button>
                          ))}
                          {matchingEmployees?.length === 0 && (
                            <p className="px-3 py-2 text-sm text-ink-muted">
                              Không tìm thấy nhân viên
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Input
                        type="date"
                        aria-label="Từ ngày"
                        value={filters.from}
                        onChange={(event) =>
                          setFilters({ ...filters, from: event.target.value })
                        }
                      />
                      <Input
                        type="date"
                        aria-label="Đến ngày"
                        value={filters.to}
                        onChange={(event) =>
                          setFilters({ ...filters, to: event.target.value })
                        }
                      />
                    </div>
                    <Select
                      aria-label="Trạng thái"
                      value={filters.status}
                      onChange={(event) =>
                        setFilters({ ...filters, status: event.target.value })
                      }
                    >
                      <option value="">Tất cả trạng thái</option>
                      <option value="PRESENT">Có mặt</option>
                      <option value="LATE">Đi muộn</option>
                      <option value="NOT_ARRIVED">Chưa đến</option>
                      <option value="ABSENT">Vắng mặt</option>
                      <option value="LEAVE">Nghỉ phép</option>
                      <option value="PERMIT">Nghỉ có phép</option>
                    </Select>
                    {hasActiveFilters && (
                      <Button
                        type="button"
                        variant="secondary"
                        className="justify-self-start"
                        onClick={() => {
                          setFilters({
                            employeeIds: [],
                            from: "",
                            to: "",
                            status: "",
                          });
                          setEmployeeSearch("");
                          setEmployeeFilterOpen(false);
                        }}
                      >
                        Bỏ bộ lọc
                      </Button>
                    )}
                  </div>
                )}
              </div>
              <div className="lg:hidden">
                <AttendanceExportDialog
                  filters={query as AttendanceHistoryFilters}
                />
              </div>
            </>
          }
          columns={COMPANY_HISTORY_COLUMNS}
          data={list ?? []}
          loading={isLoading}
          searchable={false}
          rowGroup={{
            getKey: (record) => record.workDate.slice(0, 10),
            renderLabel: (date, records) => (
              <span className="inline-flex items-center gap-2">
                <span>{dateOf(date)}</span>
                <span className="font-normal text-ink-muted">
                  {new Set(records.map((record) => record.employee.id)).size}{" "}
                  nhân viên
                </span>
              </span>
            ),
          }}
          emptyTitle="Chưa có bản ghi chấm công"
          onRowClick={(record) => {
            if (record.isScheduledPlaceholder) return;
            setDialogReviewMode(false);
            setDialogRecord(record);
          }}
        />
      </section>
      <AttendanceDayDialog
        record={dialogRecord}
        onOpenChange={closeDialog}
        reviewMode={dialogReviewMode}
        manageMode={!dialogReviewMode && canInspectOrAdjust}
        canManageAttendance={canManageAttendance}
      />
    </div>
  );
}
