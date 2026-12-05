"use client";

import {
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  CalendarOff,
  Eye,
  EyeOff,
  FileCheck2,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  type CreateLeaveTypePayload,
  type LeaveTypeAdminDto,
  type UpdateLeaveTypePayload,
  extractSettingsError,
  getSettingsErrorStatus,
  useCreateLeaveType,
  useDeleteLeaveType,
  useLeaveTypesSettings,
  useReorderLeaveTypes,
  useToggleLeaveType,
  useUpdateLeaveType,
  useUpdateProbationPolicy,
} from "./api";
import {
  SettingsCard,
  SettingsField,
  SettingsSwitchRow,
  formatTimeHHMM,
  type RegisterSettingsForm,
} from "./ui";

const DEFAULT_PROBATION_DAYS = 20;
const MAX_PROBATION_DAYS = 180;
const MAX_LEAVE_NAME_LENGTH = 100;
const MAX_LEAVE_QUOTA_DAYS = 365;
const MAX_LEAVE_DESCRIPTION_LENGTH = 250;

interface LeaveTypeFormState {
  name: string;
  defaultQuota: string;
  description: string;
  isPaid: boolean;
  requiresDoc: boolean;
  isActive: boolean;
}

function buildEmptyLeaveTypeForm(): LeaveTypeFormState {
  return {
    name: "",
    defaultQuota: "0",
    description: "",
    isPaid: true,
    requiresDoc: false,
    isActive: true,
  };
}

function toLeaveTypeForm(item: LeaveTypeAdminDto): LeaveTypeFormState {
  return {
    name: item.name,
    defaultQuota: String(item.defaultQuota),
    description: item.description ?? "",
    isPaid: item.isPaid,
    requiresDoc: item.requiresDoc,
    isActive: item.isActive,
  };
}

function formatQuotaLabel(defaultQuota: number): string {
  return defaultQuota === 0 ? "Không giới hạn" : `${defaultQuota} ngày/năm`;
}

function validateProbationDays(
  raw: string,
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  const parsed = Number(trimmed);
  if (
    !trimmed ||
    !Number.isInteger(parsed) ||
    parsed < 0 ||
    parsed > MAX_PROBATION_DAYS
  ) {
    return {
      ok: false,
      error: `Số ngày thử việc mặc định phải là số nguyên từ 0 đến ${MAX_PROBATION_DAYS} ngày.`,
    };
  }
  return { ok: true, value: parsed };
}

export function LeaveTypesSettingsSection({
  canRead,
  canUpdate,
  registerForm,
}: {
  canRead: boolean;
  canUpdate: boolean;
  registerForm: RegisterSettingsForm;
}) {
  const settingsQuery = useLeaveTypesSettings(canRead);
  const updateProbation = useUpdateProbationPolicy();
  const createLeaveType = useCreateLeaveType();
  const updateLeaveType = useUpdateLeaveType();
  const toggleLeaveType = useToggleLeaveType();
  const reorderLeaveTypes = useReorderLeaveTypes();
  const deleteLeaveType = useDeleteLeaveType();

  // Card 1 — Chính sách thử việc mặc định
  const [probationDays, setProbationDays] = useState(
    String(DEFAULT_PROBATION_DAYS),
  );
  const [savedProbationDays, setSavedProbationDays] = useState(
    String(DEFAULT_PROBATION_DAYS),
  );
  const [probationError, setProbationError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  // Card 2 — Danh mục loại nghỉ phép
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<LeaveTypeAdminDto | null>(null);
  const [leaveForm, setLeaveForm] = useState<LeaveTypeFormState>(() =>
    buildEmptyLeaveTypeForm(),
  );
  const [leaveFormError, setLeaveFormError] = useState("");
  const [deletingItem, setDeletingItem] = useState<LeaveTypeAdminDto | null>(
    null,
  );
  const [togglingId, setTogglingId] = useState<string | null>(null);

  useEffect(() => {
    if (!settingsQuery.data) return;
    const nextValue = String(settingsQuery.data.defaultProbationDays);
    setProbationDays(nextValue);
    setSavedProbationDays(nextValue);
    setProbationError("");
    setSavedAt(formatTimeHHMM(settingsQuery.data.updatedAt));
  }, [settingsQuery.data]);

  const isProbationDirty = probationDays.trim() !== savedProbationDays;
  const probationDaysRef = useRef(probationDays);
  probationDaysRef.current = probationDays;

  const isForbidden = getSettingsErrorStatus(settingsQuery.error) === 403;
  const isError = settingsQuery.isError && !isForbidden;

  const handleSaveProbation = useCallback(() => {
    if (!canUpdate || settingsQuery.isLoading || updateProbation.isPending) {
      return;
    }
    const check = validateProbationDays(probationDaysRef.current);
    if (!check.ok) {
      setProbationError(check.error);
      toast.error(check.error);
      return;
    }

    setProbationError("");
    updateProbation.mutate(
      { defaultProbationDays: check.value },
      {
        onSuccess: (updated) => {
          const clean = String(updated.defaultProbationDays);
          setProbationDays(clean);
          setSavedProbationDays(clean);
          setSavedAt(formatTimeHHMM(new Date()));
          toast.success("Đã lưu số ngày thử việc mặc định.");
        },
        onError: (error) => {
          const msg = extractSettingsError(
            error,
            "Không thể lưu số ngày thử việc mặc định.",
          );
          setProbationError(msg);
          toast.error(msg);
        },
      },
    );
  }, [canUpdate, settingsQuery.isLoading, updateProbation]);

  const handleResetProbation = useCallback(() => {
    setProbationDays(savedProbationDays);
    setProbationError("");
  }, [savedProbationDays]);

  useEffect(() => {
    registerForm({
      hasSaveBar: canUpdate && !isError && !isForbidden,
      isDirty: canUpdate && isProbationDirty,
      isSaving: updateProbation.isPending,
      savedAt,
      save: handleSaveProbation,
      reset: handleResetProbation,
    });
  }, [
    canUpdate,
    handleResetProbation,
    handleSaveProbation,
    isError,
    isForbidden,
    isProbationDirty,
    registerForm,
    savedAt,
    updateProbation.isPending,
  ]);

  const sortedItems = useMemo(
    () =>
      [...(settingsQuery.data?.items ?? [])].sort((a, b) =>
        a.sortOrder !== b.sortOrder
          ? a.sortOrder - b.sortOrder
          : a.name.localeCompare(b.name, "vi"),
      ),
    [settingsQuery.data?.items],
  );

  const openCreateDialog = () => {
    if (!canUpdate) return;
    setEditingItem(null);
    setLeaveForm(buildEmptyLeaveTypeForm());
    setLeaveFormError("");
    setDialogOpen(true);
  };

  const openEditDialog = (item: LeaveTypeAdminDto) => {
    if (!canUpdate) return;
    setEditingItem(item);
    setLeaveForm(toLeaveTypeForm(item));
    setLeaveFormError("");
    setDialogOpen(true);
  };

  const isMutatingDialog =
    createLeaveType.isPending || updateLeaveType.isPending;
  const isMutatingList =
    reorderLeaveTypes.isPending ||
    toggleLeaveType.isPending ||
    deleteLeaveType.isPending;

  const handleSubmitLeaveType = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canUpdate || isMutatingDialog) return;

    const trimmedName = leaveForm.name.trim();
    if (!trimmedName || trimmedName.length > MAX_LEAVE_NAME_LENGTH) {
      setLeaveFormError(
        `Tên loại nghỉ phép phải từ 1 đến ${MAX_LEAVE_NAME_LENGTH} ký tự.`,
      );
      return;
    }

    const quotaRaw = leaveForm.defaultQuota.trim();
    const defaultQuota = Number(quotaRaw);
    if (
      !quotaRaw ||
      !Number.isInteger(defaultQuota) ||
      defaultQuota < 0 ||
      defaultQuota > MAX_LEAVE_QUOTA_DAYS
    ) {
      setLeaveFormError(
        `Định mức ngày/năm phải là số nguyên từ 0 đến ${MAX_LEAVE_QUOTA_DAYS} (0 = không giới hạn).`,
      );
      return;
    }

    const trimmedDescription = leaveForm.description.trim();
    if (trimmedDescription.length > MAX_LEAVE_DESCRIPTION_LENGTH) {
      setLeaveFormError(
        `Mô tả tối đa ${MAX_LEAVE_DESCRIPTION_LENGTH} ký tự.`,
      );
      return;
    }

    setLeaveFormError("");
    const conflictMessage = `Loại nghỉ phép "${trimmedName}" đã tồn tại. Vui lòng chọn tên khác.`;

    if (editingItem) {
      const paidChangedWithUsage =
        editingItem.isPaid !== leaveForm.isPaid && editingItem.usageCount > 0;
      const payload: UpdateLeaveTypePayload = {
        name: trimmedName,
        defaultQuota,
        description: trimmedDescription || null,
        isPaid: leaveForm.isPaid,
        requiresDoc: leaveForm.requiresDoc,
        isActive: leaveForm.isActive,
      };
      updateLeaveType.mutate(
        { id: editingItem.id, payload },
        {
          onSuccess: () => {
            setDialogOpen(false);
            setEditingItem(null);
            toast.success(
              paidChangedWithUsage
                ? "Đã cập nhật loại nghỉ phép. Các phiếu lương nháp đã được đánh dấu tính lại."
                : "Đã cập nhật loại nghỉ phép.",
            );
          },
          onError: (error) => {
            const msg = extractSettingsError(
              error,
              "Không thể cập nhật loại nghỉ phép.",
              { conflictMessage },
            );
            setLeaveFormError(msg);
            toast.error(msg);
          },
        },
      );
      return;
    }

    const payload: CreateLeaveTypePayload = {
      name: trimmedName,
      defaultQuota,
      description: trimmedDescription || null,
      isPaid: leaveForm.isPaid,
      requiresDoc: leaveForm.requiresDoc,
      isActive: true,
    };

    createLeaveType.mutate(payload, {
      onSuccess: () => {
        setDialogOpen(false);
        toast.success("Đã thêm loại nghỉ phép.");
      },
      onError: (error) => {
        const msg = extractSettingsError(
          error,
          "Không thể thêm loại nghỉ phép.",
          { conflictMessage },
        );
        setLeaveFormError(msg);
        toast.error(msg);
      },
    });
  };

  const handleMove = (index: number, direction: -1 | 1) => {
    if (!canUpdate || reorderLeaveTypes.isPending) return;
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= sortedItems.length) return;

    const nextList = [...sortedItems];
    const [moved] = nextList.splice(index, 1);
    nextList.splice(nextIndex, 0, moved);

    reorderLeaveTypes.mutate(
      nextList.map((item) => item.id),
      {
        onSuccess: () => {
          toast.success("Đã lưu thứ tự loại nghỉ phép.");
        },
        onError: (error) => {
          toast.error(
            extractSettingsError(
              error,
              "Không thể đổi thứ tự loại nghỉ phép.",
            ),
          );
        },
      },
    );
  };

  const handleToggleActive = (item: LeaveTypeAdminDto) => {
    if (!canUpdate || toggleLeaveType.isPending) return;
    setTogglingId(item.id);
    toggleLeaveType.mutate(
      { id: item.id, isActive: !item.isActive },
      {
        onSuccess: (updated) => {
          toast.success(
            updated.isActive
              ? `Đã hiện loại nghỉ phép "${updated.name}".`
              : `Đã ẩn loại nghỉ phép "${updated.name}".`,
          );
        },
        onError: (error) => {
          toast.error(
            extractSettingsError(
              error,
              "Không thể cập nhật trạng thái loại nghỉ phép.",
            ),
          );
        },
        onSettled: () => {
          setTogglingId(null);
        },
      },
    );
  };

  const handleConfirmDelete = () => {
    if (!canUpdate || !deletingItem || deleteLeaveType.isPending) return;
    const target = deletingItem;
    deleteLeaveType.mutate(target.id, {
      onSuccess: (res) => {
        setDeletingItem(null);
        if (res.mode === "SOFT_HIDE") {
          toast.success(
            `Đã ẩn loại nghỉ phép "${target.name}" (${res.usageCount} đơn/số dư cũ được giữ nguyên).`,
          );
        } else {
          toast.success(`Đã xóa loại nghỉ phép "${target.name}".`);
        }
      },
      onError: (error) => {
        toast.error(
          extractSettingsError(error, "Không thể xóa loại nghỉ phép."),
        );
      },
    });
  };

  if (isForbidden || isError) {
    return (
      <div className="rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
        Không thể tải cài đặt loại nghỉ phép. Hãy kiểm tra quyền truy cập của
        tài khoản.
      </div>
    );
  }

  const probationDisabled = !canUpdate || settingsQuery.isLoading;

  return (
    <div className="space-y-4">
      {/* Card 1 — Chính sách thử việc mặc định */}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          handleSaveProbation();
        }}
      >
        <fieldset disabled={probationDisabled} className="min-w-0">
          <SettingsCard
            title="Chính sách thử việc mặc định"
            subtitle="Thiết lập thời gian thử việc chuẩn dùng khi tạo hồ sơ nhân viên mới."
          >
            {probationError ? (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 sm:text-sm"
              >
                {probationError}
              </div>
            ) : null}

            <SettingsField
              label="Số ngày thử việc mặc định"
              hint="Tự động áp dụng khi thêm nhân viên mới nếu không nhập riêng số ngày thử việc."
              className="max-w-md"
            >
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={0}
                  max={MAX_PROBATION_DAYS}
                  step={1}
                  required
                  value={probationDays}
                  onChange={(event) => {
                    setProbationError("");
                    setProbationDays(event.target.value);
                  }}
                  className="max-w-36 tabular-nums"
                />
                <span className="text-sm text-ink-muted">
                  ngày (0–{MAX_PROBATION_DAYS})
                </span>
              </div>
            </SettingsField>
          </SettingsCard>
        </fieldset>
      </form>

      {/* Card 2 — Danh mục Loại nghỉ phép */}
      <SettingsCard
        title="Danh mục loại nghỉ phép"
        subtitle="Quản lý loại phép hiển thị khi nhân viên nộp đơn, định mức năm và quy tắc hưởng lương."
        action={
          canUpdate ? (
            <Button type="button" size="sm" onClick={openCreateDialog}>
              <Plus className="size-4" /> Thêm
            </Button>
          ) : null
        }
      >
        {settingsQuery.isLoading ? (
          <p className="text-sm text-ink-muted">
            Đang tải danh mục loại nghỉ phép…
          </p>
        ) : sortedItems.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-canvas/40 p-6 text-center">
            <CalendarOff
              className="mx-auto size-8 text-ink-subtle"
              aria-hidden="true"
            />
            <p className="mt-2 text-sm font-semibold text-ink">
              Chưa có loại nghỉ phép nào
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              {canUpdate
                ? 'Bấm "Thêm" để tạo loại nghỉ phép mới cho hệ thống.'
                : "Chưa có dữ liệu loại nghỉ phép được cấu hình."}
            </p>
          </div>
        ) : (
          <>
            {/* Mobile card list */}
            <div className="space-y-2.5 md:hidden">
              {sortedItems.map((item, index) => (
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
                      {item.description ? (
                        <p className="mt-0.5 text-xs text-ink-muted">
                          {item.description}
                        </p>
                      ) : null}
                    </div>
                    <Badge tone={item.isActive ? "mint" : "neutral"}>
                      {item.isActive ? "Đang dùng" : "Đã ẩn"}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="purple" className="tabular-nums">
                      {formatQuotaLabel(item.defaultQuota)}
                    </Badge>
                    <Badge tone={item.isPaid ? "mint" : "neutral"}>
                      {item.isPaid ? "Hưởng lương" : "Không lương"}
                    </Badge>
                    {item.requiresDoc ? (
                      <Badge tone="amber">
                        <FileCheck2 className="size-3" aria-hidden="true" /> Cần
                        chứng từ
                      </Badge>
                    ) : null}
                    <span className="text-xs tabular-nums text-ink-muted">
                      Đã dùng: <strong className="text-ink">{item.usageCount}</strong>
                    </span>
                  </div>

                  {canUpdate ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-label="Lên trên"
                          title="Lên trên"
                          disabled={index === 0 || isMutatingList}
                          onClick={() => handleMove(index, -1)}
                          className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-card text-ink-muted transition-colors hover:bg-canvas hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ArrowUp className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Xuống dưới"
                          title="Xuống dưới"
                          disabled={
                            index === sortedItems.length - 1 || isMutatingList
                          }
                          onClick={() => handleMove(index, 1)}
                          className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-card text-ink-muted transition-colors hover:bg-canvas hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ArrowDown className="size-3.5" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={isMutatingList}
                          onClick={() => handleToggleActive(item)}
                        >
                          {item.isActive ? (
                            <>
                              <EyeOff className="size-3.5" /> Ẩn
                            </>
                          ) : (
                            <>
                              <Eye className="size-3.5" /> Hiện
                            </>
                          )}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={isMutatingList}
                          onClick={() => openEditDialog(item)}
                        >
                          <Pencil className="size-3.5" /> Sửa
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                          disabled={isMutatingList}
                          onClick={() => setDeletingItem(item)}
                        >
                          <Trash2 className="size-3.5" /> Xóa
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden overflow-x-auto rounded-xl border border-border md:block">
              <table className="w-full min-w-[720px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border bg-canvas/60 text-left text-xs font-medium text-ink-subtle">
                    <th className="px-3 py-2.5">Loại nghỉ phép</th>
                    <th className="px-3 py-2.5">Định mức năm</th>
                    <th className="px-3 py-2.5">Quy tắc</th>
                    <th className="px-3 py-2.5 text-right">Đã dùng</th>
                    <th className="px-3 py-2.5">Trạng thái</th>
                    {canUpdate ? (
                      <th className="px-3 py-2.5 text-right">Thao tác</th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {sortedItems.map((item, index) => (
                    <tr
                      key={item.id}
                      className={cn(
                        "border-b border-border/70 last:border-0 hover:bg-canvas/40",
                        !item.isActive && "opacity-75",
                      )}
                    >
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-ink">{item.name}</p>
                        {item.description ? (
                          <p className="mt-0.5 text-xs text-ink-muted">
                            {item.description}
                          </p>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium tabular-nums text-ink">
                        {formatQuotaLabel(item.defaultQuota)}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          <Badge tone={item.isPaid ? "mint" : "neutral"}>
                            {item.isPaid ? "Hưởng lương" : "Không lương"}
                          </Badge>
                          {item.requiresDoc ? (
                            <Badge tone="amber">Cần chứng từ</Badge>
                          ) : null}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-ink-muted">
                        {item.usageCount}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <Badge tone={item.isActive ? "mint" : "neutral"}>
                          {item.isActive ? "Đang dùng" : "Đã ẩn"}
                        </Badge>
                      </td>
                      {canUpdate ? (
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              aria-label="Lên trên"
                              title="Lên trên"
                              disabled={index === 0 || isMutatingList}
                              onClick={() => handleMove(index, -1)}
                              className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-card text-ink-muted transition-colors hover:bg-canvas hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <ArrowUp className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label="Xuống dưới"
                              title="Xuống dưới"
                              disabled={
                                index === sortedItems.length - 1 ||
                                isMutatingList
                              }
                              onClick={() => handleMove(index, 1)}
                              className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-card text-ink-muted transition-colors hover:bg-canvas hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <ArrowDown className="size-3.5" />
                            </button>
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={isMutatingList}
                              onClick={() => handleToggleActive(item)}
                            >
                              {item.isActive ? (
                                <>
                                  <EyeOff className="size-3.5" />{" "}
                                  {togglingId === item.id ? "Đang ẩn…" : "Ẩn"}
                                </>
                              ) : (
                                <>
                                  <Eye className="size-3.5" />{" "}
                                  {togglingId === item.id ? "Đang bật…" : "Hiện"}
                                </>
                              )}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={isMutatingList}
                              onClick={() => openEditDialog(item)}
                            >
                              <Pencil className="size-3.5" /> Sửa
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                              disabled={isMutatingList}
                              onClick={() => setDeletingItem(item)}
                            >
                              <Trash2 className="size-3.5" /> Xóa
                            </Button>
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </SettingsCard>

      {/* Dialog Thêm / Sửa loại nghỉ phép */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (isMutatingDialog) return;
          setDialogOpen(open);
          if (!open) {
            setEditingItem(null);
            setLeaveFormError("");
          }
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto p-5 sm:p-6">
          <DialogTitle>
            {editingItem ? "Sửa loại nghỉ phép" : "Thêm loại nghỉ phép"}
          </DialogTitle>
          <DialogDescription>
            Thiết lập tên, định mức phép năm, quy tắc hưởng lương và yêu cầu
            chứng từ.
          </DialogDescription>

          <form onSubmit={handleSubmitLeaveType} className="mt-4 space-y-4">
            {leaveFormError ? (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 sm:text-sm"
              >
                {leaveFormError}
              </div>
            ) : null}

            <SettingsField label="Tên loại nghỉ phép">
              <Input
                required
                maxLength={MAX_LEAVE_NAME_LENGTH}
                placeholder="VD: Nghỉ phép năm"
                value={leaveForm.name}
                onChange={(event) => {
                  setLeaveFormError("");
                  setLeaveForm((prev) => ({
                    ...prev,
                    name: event.target.value,
                  }));
                }}
              />
            </SettingsField>

            <SettingsField
              label="Định mức ngày/năm"
              hint="0 = không giới hạn (nhập số nguyên từ 0 đến 365)."
            >
              <Input
                type="number"
                required
                min={0}
                max={MAX_LEAVE_QUOTA_DAYS}
                step={1}
                value={leaveForm.defaultQuota}
                onChange={(event) => {
                  setLeaveFormError("");
                  setLeaveForm((prev) => ({
                    ...prev,
                    defaultQuota: event.target.value,
                  }));
                }}
              />
            </SettingsField>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="leave-type-description"
                  className="text-sm font-medium text-ink"
                >
                  Mô tả
                </label>
                <span className="text-xs tabular-nums text-ink-subtle">
                  {leaveForm.description.length}/{MAX_LEAVE_DESCRIPTION_LENGTH}
                </span>
              </div>
              <Textarea
                id="leave-type-description"
                rows={2}
                maxLength={MAX_LEAVE_DESCRIPTION_LENGTH}
                placeholder="Mô tả ngắn về điều kiện áp dụng (không bắt buộc)"
                value={leaveForm.description}
                onChange={(event) => {
                  setLeaveFormError("");
                  setLeaveForm((prev) => ({
                    ...prev,
                    description: event.target.value,
                  }));
                }}
              />
            </div>

            <div className="space-y-2.5">
              <SettingsSwitchRow
                label="Hưởng lương"
                description="Đánh dấu loại nghỉ phép có hưởng lương khi tổng hợp chấm công và bảng lương."
                checked={leaveForm.isPaid}
                disabled={isMutatingDialog}
                onCheckedChange={(checked) =>
                  setLeaveForm((prev) => ({ ...prev, isPaid: checked }))
                }
              />

              <SettingsSwitchRow
                label="Yêu cầu chứng từ"
                description="Bắt buộc nhân viên đính kèm ảnh hoặc giấy tờ minh chứng khi nộp đơn."
                checked={leaveForm.requiresDoc}
                disabled={isMutatingDialog}
                onCheckedChange={(checked) =>
                  setLeaveForm((prev) => ({ ...prev, requiresDoc: checked }))
                }
              />

              {editingItem ? (
                <SettingsSwitchRow
                  label="Đang áp dụng"
                  description="Tắt để ẩn khỏi danh sách khi nộp đơn mới; các đơn cũ vẫn giữ nguyên."
                  checked={leaveForm.isActive}
                  disabled={isMutatingDialog}
                  onCheckedChange={(checked) =>
                    setLeaveForm((prev) => ({ ...prev, isActive: checked }))
                  }
                />
              ) : null}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                disabled={isMutatingDialog}
                onClick={() => setDialogOpen(false)}
              >
                Hủy
              </Button>
              <Button type="submit" disabled={isMutatingDialog}>
                {isMutatingDialog ? "Đang lưu…" : "Lưu"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog xác nhận Xóa / Ẩn */}
      <Dialog
        open={Boolean(deletingItem)}
        onOpenChange={(open) => {
          if (deleteLeaveType.isPending) return;
          if (!open) setDeletingItem(null);
        }}
      >
        <DialogContent className="max-w-md p-5 sm:p-6">
          <DialogTitle>
            {deletingItem && deletingItem.usageCount > 0
              ? "Ẩn loại nghỉ phép"
              : "Xóa loại nghỉ phép"}
          </DialogTitle>
          <DialogDescription>
            {deletingItem ? (
              deletingItem.usageCount > 0 ? (
                <>
                  Loại nghỉ phép{" "}
                  <strong className="text-ink">{deletingItem.name}</strong> đã
                  có{" "}
                  <strong className="text-ink">
                    {deletingItem.usageCount}
                  </strong>{" "}
                  đơn/số dư tham chiếu nên hệ thống sẽ tự chuyển sang{" "}
                  <strong className="text-ink">Ẩn</strong> (không mất dữ liệu
                  cũ) và không cho chọn khi tạo đơn mới.
                </>
              ) : (
                <>
                  Xóa vĩnh viễn loại nghỉ phép{" "}
                  <strong className="text-ink">{deletingItem.name}</strong>?
                  Loại phép này chưa có đơn hoặc số dư tham chiếu và hành động
                  không thể hoàn tác.
                </>
              )
            ) : null}
          </DialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={deleteLeaveType.isPending}
              onClick={() => setDeletingItem(null)}
            >
              Hủy
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={deleteLeaveType.isPending}
              onClick={handleConfirmDelete}
            >
              {deleteLeaveType.isPending
                ? "Đang xử lý…"
                : deletingItem && deletingItem.usageCount > 0
                  ? "Ẩn"
                  : "Xóa"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
