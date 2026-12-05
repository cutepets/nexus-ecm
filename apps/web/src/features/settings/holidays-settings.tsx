"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Copy,
  Pencil,
  Plus,
  Repeat,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { ConfirmDeleteDialog } from "@/components/shared/confirm-delete-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { COMPANY_TIMEZONE } from "@/lib/vn-time";
import {
  type CompanyHolidayDto,
  type WorkCalendarResponse,
  extractSettingsError,
  useCompanyHolidays,
  useCopyCompanyHolidayYear,
  useCreateCompanyHoliday,
  useDeleteCompanyHoliday,
  useUpdateCompanyHoliday,
  useUpdateWorkCalendar,
  useWorkCalendar,
} from "./api";
import {
  SettingsCard,
  SettingsField,
  SettingsSwitchRow,
  formatTimeHHMM,
  type RegisterSettingsForm,
} from "./ui";

const WEEKDAY_OPTIONS: ReadonlyArray<{ value: number; short: string; full: string }> = [
  { value: 1, short: "T2", full: "Thứ 2" },
  { value: 2, short: "T3", full: "Thứ 3" },
  { value: 3, short: "T4", full: "Thứ 4" },
  { value: 4, short: "T5", full: "Thứ 5" },
  { value: 5, short: "T6", full: "Thứ 6" },
  { value: 6, short: "T7", full: "Thứ 7" },
  { value: 0, short: "CN", full: "Chủ nhật" },
];

const DEFAULT_WORK_CALENDAR: WorkCalendarResponse = {
  standardWorkWeekdays: [1, 2, 3, 4, 5, 6],
  weekendDays: [0, 6],
};

function getCurrentVnYear(): number {
  const yearText = new Intl.DateTimeFormat("en-CA", {
    timeZone: COMPANY_TIMEZONE,
    year: "numeric",
  }).format(new Date());
  const parsed = Number(yearText);
  return Number.isFinite(parsed) ? parsed : new Date().getFullYear();
}

function normalizeWeekdays(days: number[]): number[] {
  return Array.from(
    new Set(days.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)),
  ).sort((a, b) => a - b);
}

function areWeekdayListsEqual(a: number[], b: number[]): boolean {
  const normA = normalizeWeekdays(a);
  const normB = normalizeWeekdays(b);
  if (normA.length !== normB.length) return false;
  return normA.every((day, index) => day === normB[index]);
}

function formatHolidayDateDdMmYyyy(isoDate: string): string {
  const [year, month, day] = isoDate.slice(0, 10).split("-");
  if (!year || !month || !day) return isoDate;
  return `${day}/${month}/${year}`;
}

function formatPercentNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

interface HolidayFormState {
  name: string;
  date: string;
  bonusPercent: string;
  isRecurringAnnual: boolean;
  isPaidForFullTime: boolean;
  isPaidForPartTime: boolean;
  isActive: boolean;
  note: string;
}

function buildEmptyHolidayForm(year: number): HolidayFormState {
  return {
    name: "",
    date: `${year}-01-01`,
    bonusPercent: "200",
    isRecurringAnnual: false,
    isPaidForFullTime: true,
    isPaidForPartTime: false,
    isActive: true,
    note: "",
  };
}

function toHolidayForm(item: CompanyHolidayDto): HolidayFormState {
  return {
    name: item.name,
    date: item.date.slice(0, 10),
    bonusPercent: formatPercentNumber(item.bonusPercent),
    isRecurringAnnual: item.isRecurringAnnual,
    isPaidForFullTime: item.isPaidForFullTime,
    isPaidForPartTime: item.isPaidForPartTime,
    isActive: item.isActive,
    note: item.note ?? "",
  };
}

export function HolidaysSettingsSection({
  canRead,
  canUpdate,
  registerForm,
}: {
  canRead: boolean;
  canUpdate: boolean;
  registerForm: RegisterSettingsForm;
}) {
  const currentYear = useMemo(() => getCurrentVnYear(), []);
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);

  // Khối 1: Work calendar
  const calendarQuery = useWorkCalendar(canRead);
  const updateCalendar = useUpdateWorkCalendar();
  const [calendarForm, setCalendarForm] = useState<WorkCalendarResponse>(
    DEFAULT_WORK_CALENDAR,
  );
  const [savedCalendar, setSavedCalendar] = useState<WorkCalendarResponse>(
    DEFAULT_WORK_CALENDAR,
  );
  const [calendarError, setCalendarError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  // Khối 2: Holidays by year
  const holidaysQuery = useCompanyHolidays(selectedYear, canRead);
  const createHoliday = useCreateCompanyHoliday();
  const updateHoliday = useUpdateCompanyHoliday();
  const deleteHoliday = useDeleteCompanyHoliday();
  const copyHolidayYear = useCopyCompanyHolidayYear();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingHoliday, setEditingHoliday] =
    useState<CompanyHolidayDto | null>(null);
  const [holidayForm, setHolidayForm] = useState<HolidayFormState>(() =>
    buildEmptyHolidayForm(currentYear),
  );
  const [holidayFormError, setHolidayFormError] = useState("");
  const [deletingHoliday, setDeletingHoliday] =
    useState<CompanyHolidayDto | null>(null);
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);

  useEffect(() => {
    if (!calendarQuery.data) return;
    const next: WorkCalendarResponse = {
      standardWorkWeekdays: normalizeWeekdays(
        calendarQuery.data.standardWorkWeekdays,
      ),
      weekendDays: normalizeWeekdays(calendarQuery.data.weekendDays),
    };
    setCalendarForm(next);
    setSavedCalendar(next);
    setCalendarError("");
  }, [calendarQuery.data]);

  const isCalendarDirty = useMemo(
    () =>
      !areWeekdayListsEqual(
        calendarForm.standardWorkWeekdays,
        savedCalendar.standardWorkWeekdays,
      ) ||
      !areWeekdayListsEqual(
        calendarForm.weekendDays,
        savedCalendar.weekendDays,
      ),
    [calendarForm, savedCalendar],
  );

  const calendarFormRef = useRef(calendarForm);
  calendarFormRef.current = calendarForm;

  const handleSaveCalendar = useCallback(() => {
    if (!canUpdate || calendarQuery.isLoading || updateCalendar.isPending) {
      return;
    }
    const current = calendarFormRef.current;
    const standardWorkWeekdays = normalizeWeekdays(current.standardWorkWeekdays);
    const weekendDays = normalizeWeekdays(current.weekendDays);

    if (standardWorkWeekdays.length === 0) {
      const msg = "Cần chọn ít nhất 1 ngày làm việc chuẩn trong tuần.";
      setCalendarError(msg);
      toast.error(msg);
      return;
    }

    setCalendarError("");
    updateCalendar.mutate(
      { standardWorkWeekdays, weekendDays },
      {
        onSuccess: (updated) => {
          const clean: WorkCalendarResponse = {
            standardWorkWeekdays: normalizeWeekdays(
              updated.standardWorkWeekdays,
            ),
            weekendDays: normalizeWeekdays(updated.weekendDays),
          };
          setCalendarForm(clean);
          setSavedCalendar(clean);
          setSavedAt(formatTimeHHMM(new Date()));
          toast.success("Đã lưu lịch làm việc chuẩn.");
        },
        onError: (error) => {
          const msg = extractSettingsError(
            error,
            "Không thể lưu lịch làm việc chuẩn.",
          );
          setCalendarError(msg);
          toast.error(msg);
        },
      },
    );
  }, [canUpdate, calendarQuery.isLoading, updateCalendar]);

  const handleResetCalendar = useCallback(() => {
    setCalendarForm(savedCalendar);
    setCalendarError("");
  }, [savedCalendar]);

  useEffect(() => {
    registerForm({
      hasSaveBar: canUpdate && !calendarQuery.isError,
      isDirty: canUpdate && isCalendarDirty,
      isSaving: updateCalendar.isPending,
      savedAt,
      save: handleSaveCalendar,
      reset: handleResetCalendar,
    });
  }, [
    calendarQuery.isError,
    canUpdate,
    handleResetCalendar,
    handleSaveCalendar,
    isCalendarDirty,
    registerForm,
    savedAt,
    updateCalendar.isPending,
  ]);

  const toggleStandardDay = (day: number) => {
    if (!canUpdate || calendarQuery.isLoading) return;
    setCalendarForm((prev) => {
      const exists = prev.standardWorkWeekdays.includes(day);
      if (exists && prev.standardWorkWeekdays.length <= 1) {
        const msg = "Cần chọn ít nhất 1 ngày làm việc chuẩn trong tuần.";
        setCalendarError(msg);
        return prev;
      }
      setCalendarError("");
      const next = exists
        ? prev.standardWorkWeekdays.filter((item) => item !== day)
        : [...prev.standardWorkWeekdays, day];
      return {
        ...prev,
        standardWorkWeekdays: normalizeWeekdays(next),
      };
    });
  };

  const toggleWeekendDay = (day: number) => {
    if (!canUpdate || calendarQuery.isLoading) return;
    setCalendarForm((prev) => {
      const exists = prev.weekendDays.includes(day);
      const next = exists
        ? prev.weekendDays.filter((item) => item !== day)
        : [...prev.weekendDays, day];
      return {
        ...prev,
        weekendDays: normalizeWeekdays(next),
      };
    });
  };

  const yearOptions = useMemo(() => {
    const start = Math.min(currentYear - 2, selectedYear - 1);
    const end = Math.max(currentYear + 3, selectedYear + 1);
    const years: number[] = [];
    for (let y = start; y <= end; y += 1) {
      years.push(y);
    }
    return years;
  }, [currentYear, selectedYear]);

  const openCreateDialog = () => {
    if (!canUpdate) return;
    setEditingHoliday(null);
    setHolidayForm(buildEmptyHolidayForm(selectedYear));
    setHolidayFormError("");
    setDialogOpen(true);
  };

  const openEditDialog = (item: CompanyHolidayDto) => {
    if (!canUpdate) return;
    setEditingHoliday(item);
    setHolidayForm(toHolidayForm(item));
    setHolidayFormError("");
    setDialogOpen(true);
  };

  const parsedBonusPreview = useMemo(() => {
    const num = Number(holidayForm.bonusPercent);
    if (!Number.isFinite(num) || num < 0) return 0;
    return num;
  }, [holidayForm.bonusPercent]);

  const isMutatingHoliday = createHoliday.isPending || updateHoliday.isPending;

  const handleSubmitHoliday = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canUpdate || isMutatingHoliday) return;

    const trimmedName = holidayForm.name.trim();
    if (!trimmedName || trimmedName.length > 120) {
      setHolidayFormError("Tên ngày nghỉ lễ phải từ 1 đến 120 ký tự.");
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(holidayForm.date)) {
      setHolidayFormError("Vui lòng chọn ngày nghỉ lễ hợp lệ.");
      return;
    }

    const bonusPercent = Number(holidayForm.bonusPercent);
    if (!Number.isFinite(bonusPercent) || bonusPercent < 0 || bonusPercent > 1000) {
      setHolidayFormError("Hệ số thưởng cộng thêm phải từ 0% đến 1000%.");
      return;
    }

    setHolidayFormError("");
    const trimmedNote = holidayForm.note.trim();
    const payload = {
      name: trimmedName,
      date: holidayForm.date,
      bonusPercent,
      isRecurringAnnual: holidayForm.isRecurringAnnual,
      isPaidForFullTime: holidayForm.isPaidForFullTime,
      isPaidForPartTime: holidayForm.isPaidForPartTime,
      isActive: holidayForm.isActive,
      note: trimmedNote || null,
    };

    const targetYear = Number(holidayForm.date.slice(0, 4));
    const conflictMessage = `Ngày ${formatHolidayDateDdMmYyyy(holidayForm.date)} đã có trong danh sách ngày nghỉ lễ. Vui lòng chọn ngày khác hoặc sửa mục hiện có.`;

    if (editingHoliday) {
      updateHoliday.mutate(
        { id: editingHoliday.id, payload },
        {
          onSuccess: () => {
            setDialogOpen(false);
            setEditingHoliday(null);
            if (Number.isFinite(targetYear) && targetYear !== selectedYear) {
              setSelectedYear(targetYear);
            }
            toast.success("Đã cập nhật ngày nghỉ lễ.");
          },
          onError: (error) => {
            const msg = extractSettingsError(
              error,
              "Không thể cập nhật ngày nghỉ lễ.",
              { conflictMessage },
            );
            setHolidayFormError(msg);
            toast.error(msg);
          },
        },
      );
      return;
    }

    createHoliday.mutate(payload, {
      onSuccess: () => {
        setDialogOpen(false);
        if (Number.isFinite(targetYear) && targetYear !== selectedYear) {
          setSelectedYear(targetYear);
        }
        toast.success("Đã thêm ngày nghỉ lễ.");
      },
      onError: (error) => {
        const msg = extractSettingsError(
          error,
          "Không thể thêm ngày nghỉ lễ.",
          { conflictMessage },
        );
        setHolidayFormError(msg);
        toast.error(msg);
      },
    });
  };

  const handleConfirmCopyYear = () => {
    if (!canUpdate || copyHolidayYear.isPending) return;
    const fromYear = selectedYear - 1;
    copyHolidayYear.mutate(
      { fromYear, toYear: selectedYear },
      {
        onSuccess: (result) => {
          setCopyDialogOpen(false);
          if (result.copiedCount > 0) {
            toast.success(
              `Đã chép ${result.copiedCount} ngày lễ từ năm ${result.fromYear} sang năm ${result.toYear}${result.skippedCount > 0 ? ` (bỏ qua ${result.skippedCount} ngày)` : ""}.`,
            );
          } else {
            toast.info(
              `Không có ngày lễ mới để chép từ năm ${result.fromYear} (đã bỏ qua ${result.skippedCount} ngày).`,
            );
          }
        },
        onError: (error) => {
          toast.error(
            extractSettingsError(
              error,
              `Không thể chép ngày lễ từ năm ${fromYear} sang năm ${selectedYear}.`,
            ),
          );
        },
      },
    );
  };

  const holidays = holidaysQuery.data?.items ?? [];
  const calendarDisabled = !canUpdate || calendarQuery.isLoading;

  return (
    <div className="space-y-4">
      {/* KHỐI 1: LỊCH LÀM VIỆC CHUẨN & NGÀY CUỐI TUẦN */}
      {calendarQuery.isError ? (
        <div className="rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
          Không thể tải lịch làm việc chuẩn.
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            handleSaveCalendar();
          }}
        >
          <fieldset disabled={calendarDisabled} className="min-w-0">
            <SettingsCard
              title="Lịch làm việc chuẩn & ngày cuối tuần"
              subtitle="Áp dụng khi tính ngày công tiêu chuẩn, hệ số tăng ca cuối tuần và chuyên cần."
            >
              {calendarError ? (
                <div
                  role="alert"
                  className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 sm:text-sm"
                >
                  {calendarError}
                </div>
              ) : null}

              <div className="space-y-5">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-ink">
                        Ngày làm việc chuẩn
                      </p>
                      <p className="text-xs text-ink-muted">
                        Chọn các thứ làm việc tiêu chuẩn trong tuần (bắt buộc ít nhất 1 ngày).
                      </p>
                    </div>
                    <span className="text-xs font-medium tabular-nums text-ink-muted">
                      {calendarForm.standardWorkWeekdays.length} ngày/tuần
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {WEEKDAY_OPTIONS.map((day) => {
                      const selected =
                        calendarForm.standardWorkWeekdays.includes(day.value);
                      return (
                        <button
                          key={`std-${day.value}`}
                          type="button"
                          aria-pressed={selected}
                          title={day.full}
                          disabled={calendarDisabled}
                          onClick={() => toggleStandardDay(day.value)}
                          className={cn(
                            "inline-flex h-10 min-w-[48px] items-center justify-center rounded-xl border px-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-70",
                            selected
                              ? "border-ink bg-ink text-white shadow-sm"
                              : "border-border bg-card text-ink-muted hover:bg-canvas hover:text-ink",
                          )}
                        >
                          {day.short}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2 border-t border-border/80 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-ink">
                        Ngày cuối tuần
                      </p>
                      <p className="text-xs text-ink-muted">
                        Dùng để tính hệ số tăng ca cuối tuần và điều kiện chuyên cần cuối tuần.
                      </p>
                    </div>
                    <span className="text-xs font-medium tabular-nums text-ink-muted">
                      {calendarForm.weekendDays.length > 0
                        ? `${calendarForm.weekendDays.length} ngày`
                        : "Không chọn"}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {WEEKDAY_OPTIONS.map((day) => {
                      const selected = calendarForm.weekendDays.includes(
                        day.value,
                      );
                      return (
                        <button
                          key={`wknd-${day.value}`}
                          type="button"
                          aria-pressed={selected}
                          title={day.full}
                          disabled={calendarDisabled}
                          onClick={() => toggleWeekendDay(day.value)}
                          className={cn(
                            "inline-flex h-10 min-w-[48px] items-center justify-center rounded-xl border px-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-70",
                            selected
                              ? "border-purple-600 bg-accent-purple/15 text-purple-900 shadow-sm"
                              : "border-border bg-card text-ink-muted hover:bg-canvas hover:text-ink",
                          )}
                        >
                          {day.short}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </SettingsCard>
          </fieldset>
        </form>
      )}

      {/* KHỐI 2: DANH SÁCH NGÀY NGHỈ LỄ THEO NĂM */}
      <SettingsCard
        title={`Ngày nghỉ lễ năm ${selectedYear}`}
        subtitle="Đi làm ca chuẩn vào ngày nghỉ lễ được thưởng thêm % theo cấu hình từng ngày."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-canvas/60 p-1">
              <button
                type="button"
                aria-label="Năm trước"
                title="Năm trước"
                onClick={() => setSelectedYear((y) => Math.max(2000, y - 1))}
                className="inline-flex size-8 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-card hover:text-ink"
              >
                <ChevronLeft className="size-4" />
              </button>
              <Select
                aria-label="Chọn năm nghỉ lễ"
                value={String(selectedYear)}
                onChange={(event) => setSelectedYear(Number(event.target.value))}
                className="h-8 w-24 border-0 bg-transparent px-2 text-center text-sm font-semibold shadow-none focus:ring-0"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </Select>
              <button
                type="button"
                aria-label="Năm sau"
                title="Năm sau"
                onClick={() => setSelectedYear((y) => Math.min(2100, y + 1))}
                className="inline-flex size-8 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-card hover:text-ink"
              >
                <ChevronRight className="size-4" />
              </button>
            </div>

            {canUpdate ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={copyHolidayYear.isPending}
                  onClick={() => setCopyDialogOpen(true)}
                >
                  <Copy className="size-3.5" /> Chép năm
                </Button>
                <Button type="button" size="sm" onClick={openCreateDialog}>
                  <Plus className="size-4" /> Thêm
                </Button>
              </>
            ) : null}
          </div>
        }
      >
        {holidaysQuery.isError ? (
          <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
            Không thể tải danh sách ngày nghỉ lễ năm {selectedYear}.
          </div>
        ) : holidaysQuery.isLoading ? (
          <p className="text-sm text-ink-muted">
            Đang tải danh sách ngày nghỉ lễ…
          </p>
        ) : holidays.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-canvas/40 p-6 text-center">
            <CalendarDays
              className="mx-auto size-8 text-ink-subtle"
              aria-hidden="true"
            />
            <p className="mt-2 text-sm font-semibold text-ink">
              Chưa có ngày nghỉ lễ nào trong năm {selectedYear}
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              {canUpdate
                ? `Bạn có thể bấm "Thêm" để tạo mới hoặc "Chép năm" để lấy các ngày lặp hàng năm từ năm ${selectedYear - 1}.`
                : "Chưa có dữ liệu ngày nghỉ lễ được cấu hình cho năm này."}
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="space-y-2.5 md:hidden">
              {holidays.map((item) => {
                const totalPercent = 100 + item.bonusPercent;
                return (
                  <div
                    key={item.id}
                    className={cn(
                      "space-y-2.5 rounded-xl border border-border bg-canvas/40 p-3.5 text-sm",
                      !item.isActive && "opacity-75",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-ink">{item.name}</p>
                        <p className="mt-0.5 text-xs font-medium tabular-nums text-ink-muted">
                          {formatHolidayDateDdMmYyyy(item.date)}
                        </p>
                        {item.note ? (
                          <p className="mt-1 text-xs text-ink-subtle">
                            {item.note}
                          </p>
                        ) : null}
                      </div>
                      <Badge tone={item.isActive ? "mint" : "neutral"}>
                        {item.isActive ? "Đang dùng" : "Tắt"}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="purple" className="tabular-nums">
                        +{formatPercentNumber(item.bonusPercent)}% · Tổng{" "}
                        {formatPercentNumber(totalPercent)}%
                      </Badge>
                      {item.isRecurringAnnual ? (
                        <Badge tone="cyan">
                          <Repeat className="size-3" aria-hidden="true" /> Hàng
                          năm
                        </Badge>
                      ) : null}
                      {item.isPaidForFullTime ? (
                        <Badge tone="mint">FT 1 công</Badge>
                      ) : null}
                      {item.isPaidForPartTime ? (
                        <Badge tone="amber">PT hưởng lương</Badge>
                      ) : null}
                    </div>

                    {canUpdate ? (
                      <div className="flex justify-end gap-1.5 border-t border-border/70 pt-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => openEditDialog(item)}
                        >
                          <Pencil className="size-3.5" /> Sửa
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                          onClick={() => setDeletingHoliday(item)}
                        >
                          <Trash2 className="size-3.5" /> Xóa
                        </Button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden overflow-x-auto rounded-xl border border-border md:block">
              <table className="w-full min-w-[680px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border bg-canvas/60 text-left text-xs font-medium text-ink-subtle">
                    <th className="px-3 py-2.5">Ngày</th>
                    <th className="px-3 py-2.5">Tên ngày lễ</th>
                    <th className="px-3 py-2.5">Nghỉ hưởng lương</th>
                    <th className="px-3 py-2.5">Thưởng lễ</th>
                    <th className="px-3 py-2.5">Trạng thái</th>
                    {canUpdate ? (
                      <th className="px-3 py-2.5 text-right">Thao tác</th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {holidays.map((item) => {
                    const totalPercent = 100 + item.bonusPercent;
                    return (
                      <tr
                        key={item.id}
                        className={cn(
                          "border-b border-border/70 last:border-0 hover:bg-canvas/40",
                          !item.isActive && "opacity-75",
                        )}
                      >
                        <td className="whitespace-nowrap px-3 py-2.5 font-medium tabular-nums text-ink">
                          {formatHolidayDateDdMmYyyy(item.date)}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-ink">
                              {item.name}
                            </span>
                            {item.isRecurringAnnual ? (
                              <Badge tone="cyan" className="text-[11px]">
                                <Repeat className="size-3" aria-hidden="true" />
                                Hàng năm
                              </Badge>
                            ) : null}
                          </div>
                          {item.note ? (
                            <p className="mt-0.5 text-xs text-ink-muted">
                              {item.note}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap gap-1">
                            {item.isPaidForFullTime ? (
                              <Badge tone="mint">FT 1 công</Badge>
                            ) : null}
                            {item.isPaidForPartTime ? (
                              <Badge tone="amber">PT hưởng lương</Badge>
                            ) : null}
                            {!item.isPaidForFullTime &&
                            !item.isPaidForPartTime ? (
                              <span className="text-xs text-ink-subtle">
                                Không hưởng
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                          <span className="font-semibold text-purple-800">
                            +{formatPercentNumber(item.bonusPercent)}%
                          </span>
                          <span className="ml-1.5 text-xs text-ink-muted">
                            · Tổng {formatPercentNumber(totalPercent)}%
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <Badge tone={item.isActive ? "mint" : "neutral"}>
                            {item.isActive ? "Đang dùng" : "Tắt"}
                          </Badge>
                        </td>
                        {canUpdate ? (
                          <td className="whitespace-nowrap px-3 py-2.5 text-right">
                            <div className="inline-flex items-center justify-end gap-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => openEditDialog(item)}
                              >
                                <Pencil className="size-3.5" /> Sửa
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                onClick={() => setDeletingHoliday(item)}
                              >
                                <Trash2 className="size-3.5" /> Xóa
                              </Button>
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </SettingsCard>

      {/* Dialog Thêm / Sửa ngày nghỉ lễ */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!isMutatingHoliday) setDialogOpen(open);
        }}
      >
        <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto p-5 sm:p-6">
          <DialogTitle>
            {editingHoliday ? "Sửa ngày nghỉ lễ" : "Thêm ngày nghỉ lễ"}
          </DialogTitle>
          <DialogDescription>
            Cấu hình mức thưởng cộng thêm khi đi làm và chế độ hưởng lương khi
            nghỉ lễ.
          </DialogDescription>

          <form onSubmit={handleSubmitHoliday} className="mt-4 space-y-4">
            {holidayFormError ? (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 sm:text-sm"
              >
                {holidayFormError}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <SettingsField label="Tên ngày lễ" className="sm:col-span-2">
                <Input
                  required
                  maxLength={120}
                  placeholder="Ví dụ: Quốc khánh 2/9"
                  value={holidayForm.name}
                  onChange={(event) =>
                    setHolidayForm((prev) => ({
                      ...prev,
                      name: event.target.value,
                    }))
                  }
                />
              </SettingsField>

              <SettingsField label="Ngày">
                <Input
                  required
                  type="date"
                  value={holidayForm.date}
                  onChange={(event) =>
                    setHolidayForm((prev) => ({
                      ...prev,
                      date: event.target.value,
                    }))
                  }
                />
              </SettingsField>

              <SettingsField
                label="Hệ số thưởng cộng thêm (%)"
                hint="Từ 0% đến 1000%. Mặc định 200%."
              >
                <Input
                  required
                  type="number"
                  min={0}
                  max={1000}
                  step="1"
                  value={holidayForm.bonusPercent}
                  onChange={(event) =>
                    setHolidayForm((prev) => ({
                      ...prev,
                      bonusPercent: event.target.value,
                    }))
                  }
                />
              </SettingsField>
            </div>

            <div className="flex items-start gap-2.5 rounded-xl border border-purple-200 bg-accent-purple/10 px-3.5 py-2.5 text-xs text-purple-950 sm:text-sm">
              <Sparkles
                className="mt-0.5 size-4 shrink-0 text-purple-700"
                aria-hidden="true"
              />
              <span>
                Đi làm ngày này nhận tổng ={" "}
                <strong className="tabular-nums">
                  {formatPercentNumber(100 + parsedBonusPreview)}%
                </strong>{" "}
                lương cơ bản (100% lương công +{" "}
                <span className="tabular-nums">
                  {formatPercentNumber(parsedBonusPreview)}%
                </span>{" "}
                thưởng ngày lễ).
              </span>
            </div>

            <div className="space-y-2.5">
              <SettingsSwitchRow
                label="Lặp hàng năm"
                description="Tự động đưa vào danh sách khi dùng nút Chép năm cho các năm tiếp theo."
                checked={holidayForm.isRecurringAnnual}
                disabled={isMutatingHoliday}
                onCheckedChange={(checked) =>
                  setHolidayForm((prev) => ({
                    ...prev,
                    isRecurringAnnual: checked,
                  }))
                }
              />

              <SettingsSwitchRow
                label="Full-time nghỉ hưởng 1 công"
                description="Nhân viên Full-time không đi làm ngày này vẫn hưởng 1 công nguyên lương."
                checked={holidayForm.isPaidForFullTime}
                disabled={isMutatingHoliday}
                onCheckedChange={(checked) =>
                  setHolidayForm((prev) => ({
                    ...prev,
                    isPaidForFullTime: checked,
                  }))
                }
              />

              <SettingsSwitchRow
                label="Part-time nghỉ hưởng lương"
                description="Bật nếu nhân viên Part-time nghỉ lễ này vẫn được tính hưởng lương."
                checked={holidayForm.isPaidForPartTime}
                disabled={isMutatingHoliday}
                onCheckedChange={(checked) =>
                  setHolidayForm((prev) => ({
                    ...prev,
                    isPaidForPartTime: checked,
                  }))
                }
              />

              <SettingsSwitchRow
                label="Đang áp dụng"
                description="Tắt để tạm ẩn khỏi lịch lễ và không áp dụng khi tính phiếu lương."
                checked={holidayForm.isActive}
                disabled={isMutatingHoliday}
                onCheckedChange={(checked) =>
                  setHolidayForm((prev) => ({ ...prev, isActive: checked }))
                }
              />
            </div>

            <SettingsField label="Ghi chú (tùy chọn)">
              <Textarea
                rows={2}
                maxLength={500}
                placeholder="Ví dụ: Nghỉ bù theo thông báo công ty"
                value={holidayForm.note}
                onChange={(event) =>
                  setHolidayForm((prev) => ({
                    ...prev,
                    note: event.target.value,
                  }))
                }
              />
            </SettingsField>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                disabled={isMutatingHoliday}
                onClick={() => setDialogOpen(false)}
              >
                Hủy
              </Button>
              <Button type="submit" disabled={isMutatingHoliday}>
                {isMutatingHoliday ? "Đang lưu…" : "Lưu"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog Chép năm */}
      <Dialog
        open={copyDialogOpen}
        onOpenChange={(open) => {
          if (!copyHolidayYear.isPending) setCopyDialogOpen(open);
        }}
      >
        <DialogContent className="max-w-md p-5 sm:p-6">
          <DialogTitle>Chép ngày nghỉ lễ sang năm {selectedYear}</DialogTitle>
          <DialogDescription>
            Sao chép các ngày nghỉ lễ có bật{" "}
            <strong className="text-ink">Lặp hàng năm</strong> từ năm{" "}
            <strong className="tabular-nums text-ink">{selectedYear - 1}</strong>{" "}
            sang năm{" "}
            <strong className="tabular-nums text-ink">{selectedYear}</strong>.
            Các ngày đã tồn tại hoặc 29/02 của năm không nhuận sẽ tự động bỏ qua.
          </DialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={copyHolidayYear.isPending}
              onClick={() => setCopyDialogOpen(false)}
            >
              Hủy
            </Button>
            <Button
              type="button"
              disabled={copyHolidayYear.isPending}
              onClick={handleConfirmCopyYear}
            >
              {copyHolidayYear.isPending ? "Đang chép…" : "Chép năm"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Xác nhận xóa ngày nghỉ lễ */}
      <ConfirmDeleteDialog
        open={Boolean(deletingHoliday)}
        title="Xóa ngày nghỉ lễ"
        description={`Xóa ngày nghỉ lễ “${deletingHoliday?.name ?? ""}” (${deletingHoliday ? formatHolidayDateDdMmYyyy(deletingHoliday.date) : ""})?`}
        pending={deleteHoliday.isPending}
        onOpenChange={(open) => {
          if (!open) setDeletingHoliday(null);
        }}
        onConfirm={() => {
          if (!deletingHoliday || !canUpdate) return;
          deleteHoliday.mutate(deletingHoliday.id, {
            onSuccess: () => {
              setDeletingHoliday(null);
              toast.success("Đã xóa ngày nghỉ lễ.");
            },
            onError: (error) => {
              toast.error(
                extractSettingsError(error, "Không thể xóa ngày nghỉ lễ."),
              );
            },
          });
        }}
      />
    </div>
  );
}
