"use client";

import { useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  FileJson,
  Info,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  type ConfigBackupMaintenanceJobDto,
  type ConfigBackupSectionKey,
  type ImportConfigPreviewResponse,
  type ImportConfigResultResponse,
  type ImportConfigSectionDiffDto,
  type SystemConfigBundleDto,
  extractSettingsError,
  getSettingsErrorStatus,
  useBackupSummary,
  useBulkDeleteOperationalData,
  useExportSystemConfig,
  useImportSystemConfig,
  usePreviewImportConfig,
} from "./api";
import { SettingsCard, SettingsField, extractApiErrorMessage } from "./ui";

interface SectionOptionMeta {
  key: ConfigBackupSectionKey;
  label: string;
}

const BACKUP_SECTION_OPTIONS: readonly SectionOptionMeta[] = [
  { key: "company", label: "Công ty" },
  { key: "employmentPolicies", label: "Quy tắc công & Lương" },
  { key: "holidays", label: "Ngày nghỉ lễ" },
  { key: "workSchedules", label: "Ca làm" },
  { key: "leaveTypes", label: "Loại nghỉ phép" },
  { key: "rewardPenaltyReasons", label: "Lý do mẫu" },
  { key: "security", label: "Bảo mật" },
  { key: "notifications", label: "Thông báo" },
  { key: "integration", label: "Tích hợp" },
];

const BACKUP_SECTION_LABELS: Record<ConfigBackupSectionKey, string> =
  BACKUP_SECTION_OPTIONS.reduce(
    (acc, item) => {
      acc[item.key] = item.label;
      return acc;
    },
    {} as Record<ConfigBackupSectionKey, string>,
  );

const JOB_STATUS_META: Record<
  ConfigBackupMaintenanceJobDto["status"],
  { label: string; tone: NonNullable<BadgeProps["tone"]> }
> = {
  PENDING: { label: "Đang chờ", tone: "amber" },
  COMPLETED: { label: "Hoàn tất", tone: "mint" },
  FAILED: { label: "Thất bại", tone: "red" },
};

interface SelectedBundleFile {
  fileName: string;
  fileSize: number;
  bundle: SystemConfigBundleDto;
  schemaVersionLabel: string;
  exportedAt: string | null;
  presentSections: ConfigBackupSectionKey[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function formatDateTimeVi(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatLocalDateYmd(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDiffValue(value: unknown): string {
  if (value === undefined) return "(trống)";
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "Có" : "Không";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    return value.length === 0 ? '""' : value;
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function serializeSectionSelection(sections: ConfigBackupSectionKey[]): string {
  return [...sections].sort().join(",");
}

function getDiffStatusBadge(diff: ImportConfigSectionDiffDto): {
  label: string;
  tone: NonNullable<BadgeProps["tone"]>;
} {
  if (!diff.presentInBundle) {
    return { label: "Không có trong tệp", tone: "neutral" };
  }
  if (!diff.selected) {
    return { label: "Bỏ qua", tone: "neutral" };
  }
  if (diff.hasChanges) {
    return { label: "Có thay đổi", tone: "amber" };
  }
  return { label: "Không đổi", tone: "mint" };
}

export function BackupMaintenanceSection({
  canRead,
  canUpdate,
  canBulkDelete,
}: {
  canRead?: boolean;
  canUpdate?: boolean;
  canBulkDelete?: boolean;
}) {
  const effectiveCanUpdate = canUpdate ?? canBulkDelete ?? false;
  const effectiveCanRead = canRead ?? effectiveCanUpdate;
  const effectiveCanBulkDelete = canBulkDelete ?? effectiveCanUpdate;

  // Card 1: Backup summary
  const summaryQuery = useBackupSummary(effectiveCanRead);
  const summaryErrorStatus = getSettingsErrorStatus(summaryQuery.error);

  // Card 2: Export JSON config
  const exportMutation = useExportSystemConfig();

  // Card 3: 2-step Import & Restore
  const previewMutation = usePreviewImportConfig();
  const importMutation = useImportSystemConfig();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [selectedFile, setSelectedFile] = useState<SelectedBundleFile | null>(
    null,
  );
  const [parseError, setParseError] = useState<string | null>(null);
  const [selectedSections, setSelectedSections] = useState<
    ConfigBackupSectionKey[]
  >([]);
  const [previewResult, setPreviewResult] =
    useState<ImportConfigPreviewResponse | null>(null);
  const [previewedSectionsKey, setPreviewedSectionsKey] = useState<string>("");
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [expandedSections, setExpandedSections] = useState<
    Record<string, boolean>
  >({});

  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [restorePassword, setRestorePassword] = useState("");
  const [restoreDialogError, setRestoreDialogError] = useState<string | null>(
    null,
  );
  const [lastImportOutcome, setLastImportOutcome] =
    useState<ImportConfigResultResponse | null>(null);

  // Card 4: Danger zone bulk delete (Phase 1 preserved intact)
  const bulkDelete = useBulkDeleteOperationalData();
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [deletePassword, setDeletePassword] = useState("");

  const currentSelectionKey = useMemo(
    () => serializeSectionSelection(selectedSections),
    [selectedSections],
  );
  const isPreviewSynced =
    Boolean(previewResult) && previewedSectionsKey === currentSelectionKey;

  const summaryCounters = useMemo(() => {
    const counts = summaryQuery.data?.counts;
    return [
      { label: "Ngày lễ", value: counts?.holidays ?? 0 },
      { label: "Ca làm", value: counts?.workSchedules ?? 0 },
      { label: "Loại phép", value: counts?.leaveTypes ?? 0 },
      { label: "Lý do mẫu", value: counts?.rewardPenaltyReasons ?? 0 },
      { label: "Mẫu thông báo", value: counts?.notificationTemplates ?? 0 },
      { label: "IP tin cậy", value: counts?.ipAllowlistEntries ?? 0 },
      { label: "KPI", value: counts?.integrationKpiFields ?? 0 },
      { label: "Chi nhánh", value: counts?.branches ?? 0 },
      { label: "Phòng ban", value: counts?.departments ?? 0 },
      { label: "Chức vụ", value: counts?.positions ?? 0 },
    ];
  }, [summaryQuery.data]);

  const handleExportConfig = async () => {
    if (!effectiveCanUpdate || exportMutation.isPending) return;
    try {
      const bundle = await exportMutation.mutateAsync();
      const fileName = `nexus-ecm-config-${formatLocalDateYmd(new Date())}.json`;
      const content = JSON.stringify(bundle, null, 2);
      const blob = new Blob([content], {
        type: "application/json;charset=utf-8",
      });
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      toast.success(`Đã xuất tệp cấu hình ${fileName}.`);
    } catch (error) {
      toast.error(
        extractSettingsError(error, "Không thể xuất tệp cấu hình hệ thống."),
      );
    }
  };

  const runPreview = async (
    bundle: SystemConfigBundleDto,
    sectionsToPreview: ConfigBackupSectionKey[],
  ) => {
    setPreviewError(null);
    try {
      const payload =
        sectionsToPreview.length > 0
          ? { bundle, sections: sectionsToPreview }
          : { bundle };
      const response = await previewMutation.mutateAsync(payload);
      setPreviewResult(response);
      setPreviewedSectionsKey(serializeSectionSelection(sectionsToPreview));
      setExpandedSections({});
    } catch (error) {
      setPreviewResult(null);
      setPreviewedSectionsKey("");
      const message = extractSettingsError(
        error,
        "Không thể kiểm tra tệp cấu hình. Vui lòng kiểm tra định dạng tệp.",
      );
      setPreviewError(message);
    }
  };

  const handleClearSelectedFile = () => {
    setSelectedFile(null);
    setParseError(null);
    setSelectedSections([]);
    setPreviewResult(null);
    setPreviewedSectionsKey("");
    setPreviewError(null);
    setExpandedSections({});
    setRestorePassword("");
    setRestoreDialogError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setLastImportOutcome(null);
    setParseError(null);
    setPreviewError(null);
    setPreviewResult(null);
    setPreviewedSectionsKey("");
    setExpandedSections({});

    try {
      const rawText = await file.text();
      if (!rawText.trim()) {
        setSelectedFile(null);
        setSelectedSections([]);
        setParseError("Tệp JSON đang trống, không có dữ liệu cấu hình.");
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        setSelectedFile(null);
        setSelectedSections([]);
        setParseError(
          "Tệp JSON không hợp lệ hoặc bị hỏng cú pháp. Vui lòng chọn tệp cấu hình khác.",
        );
        return;
      }

      if (!isPlainObject(parsed)) {
        setSelectedFile(null);
        setSelectedSections([]);
        setParseError(
          "Nội dung tệp JSON phải là một đối tượng cấu hình hệ thống hợp lệ.",
        );
        return;
      }

      const rawSections = isPlainObject(parsed.sections)
        ? parsed.sections
        : null;
      const presentSections = rawSections
        ? BACKUP_SECTION_OPTIONS.filter(
            (opt) =>
              Object.prototype.hasOwnProperty.call(rawSections, opt.key) &&
              rawSections[opt.key] !== undefined,
          ).map((opt) => opt.key)
        : [];

      const bundle = parsed as unknown as SystemConfigBundleDto;
      const schemaVersionLabel =
        typeof parsed.schemaVersion === "string" && parsed.schemaVersion.trim()
          ? parsed.schemaVersion.trim()
          : "Không rõ";
      const exportedAt =
        typeof parsed.exportedAt === "string" && parsed.exportedAt.trim()
          ? parsed.exportedAt.trim()
          : null;

      setSelectedFile({
        fileName: file.name,
        fileSize: file.size,
        bundle,
        schemaVersionLabel,
        exportedAt,
        presentSections,
      });
      setSelectedSections(presentSections);

      await runPreview(bundle, presentSections);
    } catch {
      setSelectedFile(null);
      setSelectedSections([]);
      setParseError("Không thể đọc nội dung tệp đã chọn. Vui lòng thử lại.");
    }
  };

  const handleToggleSection = (key: ConfigBackupSectionKey) => {
    setSelectedSections((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  };

  const handleSelectAllPresent = () => {
    if (!selectedFile) return;
    setSelectedSections(selectedFile.presentSections);
  };

  const handleUnselectAll = () => {
    setSelectedSections([]);
  };

  const handleManualPreview = async () => {
    if (!selectedFile || selectedSections.length === 0) return;
    await runPreview(selectedFile.bundle, selectedSections);
  };

  const handleConfirmRestore = async () => {
    if (
      !effectiveCanUpdate ||
      !selectedFile ||
      !previewResult ||
      previewResult.totalChangesCount <= 0 ||
      !isPreviewSynced ||
      !restorePassword.trim() ||
      importMutation.isPending
    ) {
      return;
    }

    setRestoreDialogError(null);
    try {
      const result = await importMutation.mutateAsync({
        bundle: selectedFile.bundle,
        sections: selectedSections,
        adminPassword: restorePassword,
      });

      setConfirmDialogOpen(false);
      handleClearSelectedFile();
      setLastImportOutcome(result);

      toast.success(
        `Đã khôi phục thành công ${result.appliedSections.length} nhóm cấu hình (${result.totalChangesCount} thay đổi).`,
      );

      if (result.autoAddedAdminIp) {
        toast.info(
          `Đã tự động thêm IP ${result.autoAddedAdminIp} vào danh sách trắng IP để tránh tự khóa truy cập.`,
        );
      }
      if (result.emailForcedDisabled) {
        toast.info(
          "Kênh Email được giữ trạng thái Tắt do chưa có mật khẩu SMTP trên máy chủ đích.",
        );
      }
      if (result.markedPayslipsDirty) {
        toast.info(
          "Các phiếu lương nháp đã được đánh dấu cần tính lại theo cấu hình mới.",
        );
      }
    } catch (error) {
      const message = extractSettingsError(
        error,
        "Không thể khôi phục cấu hình. Vui lòng kiểm tra mật khẩu quản trị.",
      );
      setRestoreDialogError(message);
    }
  };

  const handleDeleteRange = async () => {
    if (!effectiveCanBulkDelete) return;
    try {
      const result = await bulkDelete.mutateAsync({
        fromDate,
        toDate,
        attendance: true,
        schedules: true,
        files: true,
        currentPassword: deletePassword,
      });
      setDeletePassword("");
      setFromDate("");
      setToDate("");
      setDeleteDialogOpen(false);
      toast.success(
        `Đã xóa ${result.attendance} bản ghi chấm công, ${result.corrections} đơn chỉnh công, ${result.schedules} lịch, ${result.overrides} điều chỉnh lịch; ${result.queuedFiles} tệp đã đưa vào hàng đợi dọn.`,
      );
    } catch (error) {
      toast.error(
        extractApiErrorMessage(
          error,
          "Không xóa được dữ liệu trong khoảng ngày.",
        ),
      );
    }
  };

  const canOpenRestoreDialog =
    effectiveCanUpdate &&
    Boolean(selectedFile) &&
    Boolean(previewResult?.valid) &&
    (previewResult?.totalChangesCount ?? 0) > 0 &&
    isPreviewSynced &&
    !previewMutation.isPending &&
    !importMutation.isPending;

  const recentJobs = summaryQuery.data?.recentMaintenanceJobs ?? [];

  return (
    <div className="space-y-4">
      {/* CARD 1: TỔNG QUAN SAO LƯU */}
      <SettingsCard
        title="Tổng quan sao lưu"
        subtitle="Theo dõi lần xuất, lần khôi phục cấu hình gần nhất, số lượng danh mục và tác vụ bảo trì."
        action={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!effectiveCanRead || summaryQuery.isFetching}
            onClick={() => void summaryQuery.refetch()}
          >
            <RefreshCw
              className={cn(
                "size-4",
                summaryQuery.isFetching && "animate-spin",
              )}
            />{" "}
            Làm mới
          </Button>
        }
      >
        {summaryQuery.isError ? (
          <div className="rounded-xl border border-red-200 bg-red-50/70 px-3.5 py-3 text-sm text-red-700">
            {summaryErrorStatus === 403
              ? "Tài khoản không có quyền xem tổng quan sao lưu cấu hình."
              : extractSettingsError(
                  summaryQuery.error,
                  "Không thể tải thông tin tổng quan sao lưu.",
                )}
          </div>
        ) : summaryQuery.isLoading ? (
          <p className="text-sm text-ink-muted">Đang tải tổng quan sao lưu…</p>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-border bg-canvas/50 px-3.5 py-3">
                <p className="text-xs font-medium text-ink-muted">
                  Lần xuất gần nhất
                </p>
                <p className="mt-1 text-sm font-semibold text-ink">
                  {summaryQuery.data?.lastExportAt
                    ? formatDateTimeVi(summaryQuery.data.lastExportAt)
                    : "Chưa từng xuất"}
                </p>
                <p className="mt-0.5 text-xs text-ink-subtle">
                  {summaryQuery.data?.lastExportBy
                    ? `Bởi ${summaryQuery.data.lastExportBy}`
                    : "Chưa có lịch sử xuất cấu hình"}
                </p>
              </div>

              <div className="rounded-xl border border-border bg-canvas/50 px-3.5 py-3">
                <p className="text-xs font-medium text-ink-muted">
                  Lần khôi phục gần nhất
                </p>
                <p className="mt-1 text-sm font-semibold text-ink">
                  {summaryQuery.data?.lastImportAt
                    ? formatDateTimeVi(summaryQuery.data.lastImportAt)
                    : "Chưa từng khôi phục"}
                </p>
                <p className="mt-0.5 text-xs text-ink-subtle">
                  {summaryQuery.data?.lastImportBy
                    ? `Bởi ${summaryQuery.data.lastImportBy}`
                    : "Chưa có lịch sử khôi phục cấu hình"}
                </p>
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                Danh mục cấu hình hiện có
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {summaryCounters.map((item) => (
                  <div
                    key={item.label}
                    className="rounded-xl border border-border/80 bg-card px-3 py-2.5"
                  >
                    <p className="truncate text-xs text-ink-muted">
                      {item.label}
                    </p>
                    <p className="mt-1 text-base font-bold tabular-nums text-ink">
                      {item.value}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                  Tác vụ bảo trì gần nhất
                </p>
                {recentJobs.length > 0 ? (
                  <Badge tone="neutral">{recentJobs.length} tác vụ</Badge>
                ) : null}
              </div>

              {recentJobs.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border bg-canvas/40 px-4 py-3 text-center text-xs text-ink-muted sm:text-sm">
                  Chưa có tác vụ bảo trì gần đây.
                </p>
              ) : (
                <>
                  {/* Mobile cards */}
                  <div className="space-y-2 sm:hidden">
                    {recentJobs.map((job) => {
                      const statusMeta = JOB_STATUS_META[job.status] ?? {
                        label: job.status,
                        tone: "neutral" as const,
                      };
                      return (
                        <div
                          key={job.id}
                          className="space-y-1.5 rounded-xl border border-border bg-canvas/40 p-3 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-semibold text-ink">
                              {job.reason}
                            </p>
                            <Badge tone={statusMeta.tone}>
                              {statusMeta.label}
                            </Badge>
                          </div>
                          <p className="text-ink-muted">
                            Người thực hiện:{" "}
                            <span className="text-ink">
                              {job.requestedByName ?? "Hệ thống"}
                            </span>{" "}
                            · Lần thử: {job.attempts}
                          </p>
                          <p className="text-ink-subtle">
                            Tạo lúc: {formatDateTimeVi(job.createdAt)}
                            {job.completedAt
                              ? ` · Xong: ${formatDateTimeVi(job.completedAt)}`
                              : ""}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop table */}
                  <div className="hidden overflow-x-auto rounded-xl border border-border sm:block">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border bg-canvas/70 text-ink-muted">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Nội dung</th>
                          <th className="px-3 py-2 font-semibold">
                            Trạng thái
                          </th>
                          <th className="px-3 py-2 font-semibold">
                            Người yêu cầu
                          </th>
                          <th className="px-3 py-2 text-right font-semibold">
                            Thử lại
                          </th>
                          <th className="px-3 py-2 font-semibold">Thời gian</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border bg-card">
                        {recentJobs.map((job) => {
                          const statusMeta = JOB_STATUS_META[job.status] ?? {
                            label: job.status,
                            tone: "neutral" as const,
                          };
                          return (
                            <tr key={job.id}>
                              <td className="px-3 py-2 font-medium text-ink">
                                {job.reason}
                              </td>
                              <td className="px-3 py-2">
                                <Badge tone={statusMeta.tone}>
                                  {statusMeta.label}
                                </Badge>
                              </td>
                              <td className="px-3 py-2 text-ink-muted">
                                {job.requestedByName ?? "Hệ thống"}
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums text-ink-muted">
                                {job.attempts}
                              </td>
                              <td className="px-3 py-2 text-ink-muted">
                                <div>{formatDateTimeVi(job.createdAt)}</div>
                                {job.completedAt ? (
                                  <div className="text-[11px] text-ink-subtle">
                                    Xong: {formatDateTimeVi(job.completedAt)}
                                  </div>
                                ) : null}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </SettingsCard>

      {/* CARD 2: XUẤT CẤU HÌNH (JSON) */}
      <SettingsCard
        title="Xuất cấu hình (JSON)"
        subtitle="Tải xuống bản sao lưu cấu hình hệ thống để lưu trữ hoặc đồng bộ giữa các môi trường."
        badge={<Badge tone="mint">Không chứa bí mật</Badge>}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas/50 px-4 py-3">
          <div className="flex items-start gap-2.5 text-sm text-ink-muted">
            <ShieldCheck
              className="mt-0.5 size-4 shrink-0 text-emerald-600"
              aria-hidden="true"
            />
            <span>
              Xuất đủ 9 nhóm cấu hình hệ thống ra tệp{" "}
              <code className="rounded bg-card px-1 py-0.5 font-mono text-xs text-ink">
                .json
              </code>
              ; tuyệt đối không chứa mật khẩu, khóa bí mật hay token OAuth.
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={!effectiveCanUpdate || exportMutation.isPending}
            onClick={() => void handleExportConfig()}
          >
            <Download className="size-4" />{" "}
            {exportMutation.isPending ? "Đang xuất…" : "Xuất file"}
          </Button>
        </div>
      </SettingsCard>

      {/* CARD 3: NHẬP KHÔI PHỤC CẤU HÌNH (2 BƯỚC AN TOÀN) */}
      <SettingsCard
        title="Nhập khôi phục cấu hình"
        subtitle="Khôi phục cấu hình từ tệp JSON qua 2 bước: xem trước thay đổi và xác thực mật khẩu quản trị."
      >
        <div className="space-y-4">
          {/* Post-import summary banner */}
          {lastImportOutcome ? (
            <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5 text-xs text-emerald-950 sm:text-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <CheckCircle2
                    className="mt-0.5 size-4 shrink-0 text-emerald-600"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-semibold">
                      Đã khôi phục {lastImportOutcome.appliedSections.length}{" "}
                      nhóm cấu hình ({lastImportOutcome.totalChangesCount} thay
                      đổi).
                    </p>
                    {lastImportOutcome.appliedAt ? (
                      <p className="mt-0.5 text-xs text-emerald-800">
                        Thời điểm áp dụng:{" "}
                        {formatDateTimeVi(lastImportOutcome.appliedAt)}
                      </p>
                    ) : null}
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setLastImportOutcome(null)}
                >
                  Đóng
                </Button>
              </div>
              {lastImportOutcome.autoAddedAdminIp ||
              lastImportOutcome.emailForcedDisabled ||
              lastImportOutcome.markedPayslipsDirty ? (
                <ul className="list-disc space-y-1 pl-6 text-xs text-emerald-900">
                  {lastImportOutcome.autoAddedAdminIp ? (
                    <li>
                      Đã tự động thêm IP hiện tại (
                      <strong>{lastImportOutcome.autoAddedAdminIp}</strong>) vào
                      danh sách trắng IP.
                    </li>
                  ) : null}
                  {lastImportOutcome.emailForcedDisabled ? (
                    <li>
                      Kênh Email tạm giữ trạng thái <strong>Tắt</strong> do máy
                      chủ chưa có mật khẩu SMTP.
                    </li>
                  ) : null}
                  {lastImportOutcome.markedPayslipsDirty ? (
                    <li>
                      Các phiếu lương nháp đã được đánh dấu cần tính lại theo
                      chính sách mới.
                    </li>
                  ) : null}
                </ul>
              ) : null}
            </div>
          ) : null}

          {/* Hidden file input */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(event) => void handleFileChange(event)}
          />

          {/* Step 1 header */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-subtle">
              <Badge tone="purple">Bước 1</Badge>
              <span>Chọn tệp JSON &amp; xem trước thay đổi</span>
            </div>

            {!selectedFile ? (
              <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-border bg-canvas/40 px-4 py-6 text-center">
                <span className="flex size-10 items-center justify-center rounded-xl bg-card text-ink shadow-sm">
                  <FileJson className="size-5" aria-hidden="true" />
                </span>
                <div className="space-y-0.5">
                  <p className="text-sm font-medium text-ink">
                    Chọn tệp cấu hình sao lưu (.json)
                  </p>
                  <p className="text-xs text-ink-muted">
                    Hệ thống sẽ tự động đối chiếu thay đổi trước khi áp dụng
                    (chưa ghi dữ liệu ở bước này).
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!effectiveCanUpdate || previewMutation.isPending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="size-4" /> Chọn tệp
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas/50 px-3.5 py-3">
                <div className="flex min-w-0 items-start gap-2.5">
                  <FileJson
                    className="mt-0.5 size-5 shrink-0 text-purple-700"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">
                      {selectedFile.fileName}
                    </p>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      Phiên bản:{" "}
                      <span className="font-medium text-ink">
                        {selectedFile.schemaVersionLabel}
                      </span>{" "}
                      · Xuất lúc:{" "}
                      <span className="font-medium text-ink">
                        {formatDateTimeVi(selectedFile.exportedAt)}
                      </span>{" "}
                      · {formatFileSize(selectedFile.fileSize)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={
                      previewMutation.isPending || importMutation.isPending
                    }
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Đổi tệp
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={
                      previewMutation.isPending || importMutation.isPending
                    }
                    onClick={handleClearSelectedFile}
                  >
                    <X className="size-4" /> Hủy
                  </Button>
                </div>
              </div>
            )}

            {parseError ? (
              <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50/80 px-3.5 py-2.5 text-xs text-red-700 sm:text-sm">
                <AlertTriangle
                  className="mt-0.5 size-4 shrink-0 text-red-600"
                  aria-hidden="true"
                />
                <span>{parseError}</span>
              </div>
            ) : null}

            {/* Section checkboxes */}
            {selectedFile ? (
              <div className="space-y-2.5 rounded-xl border border-border bg-card p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-ink sm:text-sm">
                    Nhóm cấu hình muốn khôi phục ({selectedSections.length}/
                    {selectedFile.presentSections.length})
                  </p>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={
                        selectedFile.presentSections.length === 0 ||
                        selectedSections.length ===
                          selectedFile.presentSections.length
                      }
                      onClick={handleSelectAllPresent}
                    >
                      Chọn tất cả
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={selectedSections.length === 0}
                      onClick={handleUnselectAll}
                    >
                      Bỏ chọn
                    </Button>
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-3">
                  {BACKUP_SECTION_OPTIONS.map((option) => {
                    const isPresent = selectedFile.presentSections.includes(
                      option.key,
                    );
                    const checked = selectedSections.includes(option.key);
                    return (
                      <label
                        key={option.key}
                        className={cn(
                          "flex items-center gap-2 rounded-xl border px-3 py-2 text-xs transition sm:text-sm",
                          isPresent
                            ? checked
                              ? "cursor-pointer border-accent-purple/50 bg-accent-purple/5 text-ink"
                              : "cursor-pointer border-border bg-canvas/40 text-ink-muted hover:bg-canvas"
                            : "cursor-not-allowed border-border/60 bg-canvas/30 text-ink-subtle opacity-70",
                        )}
                      >
                        <input
                          type="checkbox"
                          className="size-4 rounded border-border accent-purple-700"
                          checked={checked}
                          disabled={
                            !isPresent ||
                            previewMutation.isPending ||
                            importMutation.isPending
                          }
                          onChange={() => handleToggleSection(option.key)}
                        />
                        <span className="min-w-0 flex-1 truncate font-medium">
                          {option.label}
                        </span>
                        {!isPresent ? (
                          <span className="shrink-0 text-[11px] text-ink-subtle">
                            Trống
                          </span>
                        ) : null}
                      </label>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="text-xs text-ink-muted">
                    {previewResult && !isPreviewSynced ? (
                      <span className="font-medium text-amber-700">
                        Nhóm đã thay đổi — nhấn &ldquo;Xem trước&rdquo; để cập
                        nhật đối chiếu.
                      </span>
                    ) : selectedSections.length === 0 ? (
                      <span>Chọn ít nhất 1 nhóm cấu hình để xem trước.</span>
                    ) : (
                      <span>
                        Nhấn &ldquo;Xem trước&rdquo; để đối chiếu chi tiết trước
                        khi khôi phục.
                      </span>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={
                      !effectiveCanUpdate ||
                      selectedSections.length === 0 ||
                      previewMutation.isPending ||
                      importMutation.isPending
                    }
                    onClick={() => void handleManualPreview()}
                  >
                    <Eye className="size-4" />{" "}
                    {previewMutation.isPending ? "Đang kiểm tra…" : "Xem trước"}
                  </Button>
                </div>
              </div>
            ) : null}

            {/* Preview API error */}
            {previewError ? (
              <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50/80 px-3.5 py-2.5 text-xs text-red-700 sm:text-sm">
                <AlertTriangle
                  className="mt-0.5 size-4 shrink-0 text-red-600"
                  aria-hidden="true"
                />
                <span>{previewError}</span>
              </div>
            ) : null}

            {/* Preview diff result */}
            {previewResult ? (
              <div className="space-y-3 rounded-xl border border-border bg-canvas/40 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-ink">
                      Kết quả xem trước
                    </p>
                    <Badge
                      tone={
                        previewResult.totalChangesCount > 0 ? "amber" : "mint"
                      }
                    >
                      {previewResult.totalChangesCount} thay đổi ·{" "}
                      {previewResult.totalSectionsWithChanges} nhóm
                    </Badge>
                  </div>
                  {!isPreviewSynced ? (
                    <Badge tone="amber">Cần xem trước lại</Badge>
                  ) : null}
                </div>

                {/* Orange warnings banner */}
                {previewResult.warnings.length > 0 ? (
                  <div className="space-y-1.5 rounded-xl border border-amber-300 bg-amber-50/90 px-3.5 py-3 text-xs text-amber-950 sm:text-sm">
                    <div className="flex items-center gap-2 font-semibold text-amber-900">
                      <AlertTriangle
                        className="size-4 shrink-0 text-amber-600"
                        aria-hidden="true"
                      />
                      <span>Cảnh báo an toàn trước khi khôi phục</span>
                    </div>
                    <ul className="list-disc space-y-1 pl-6 text-xs text-amber-900">
                      {previewResult.warnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {/* No changes info */}
                {previewResult.totalChangesCount === 0 ? (
                  <div className="flex items-center gap-2 rounded-xl border border-cyan-200 bg-accent-cyan/15 px-3.5 py-2.5 text-xs text-cyan-950 sm:text-sm">
                    <Info
                      className="size-4 shrink-0 text-cyan-700"
                      aria-hidden="true"
                    />
                    <span>Không có thay đổi so với cấu hình hiện tại.</span>
                  </div>
                ) : null}

                {/* Per-section diff list */}
                <div className="space-y-2">
                  {previewResult.sections.map((sectionDiff) => {
                    const statusBadge = getDiffStatusBadge(sectionDiff);
                    const isExpanded = Boolean(
                      expandedSections[sectionDiff.section],
                    );
                    const hasSamples = sectionDiff.sampleChanges.length > 0;
                    const displayLabel =
                      BACKUP_SECTION_LABELS[sectionDiff.section] ??
                      sectionDiff.label;

                    return (
                      <div
                        key={sectionDiff.section}
                        className="rounded-xl border border-border bg-card p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-ink">
                              {displayLabel}
                            </span>
                            <Badge tone={statusBadge.tone}>
                              {statusBadge.label}
                            </Badge>
                          </div>

                          <div className="flex flex-wrap items-center gap-3 text-xs text-ink-muted">
                            <span>
                              Thay đổi:{" "}
                              <strong className="tabular-nums text-ink">
                                {sectionDiff.changedFieldsCount}
                              </strong>
                            </span>
                            <span>
                              Thêm:{" "}
                              <strong className="tabular-nums text-emerald-700">
                                {sectionDiff.addedCount}
                              </strong>
                            </span>
                            <span>
                              Cập nhật:{" "}
                              <strong className="tabular-nums text-amber-700">
                                {sectionDiff.updatedCount}
                              </strong>
                            </span>
                            <span>
                              Giữ nguyên:{" "}
                              <strong className="tabular-nums text-ink">
                                {sectionDiff.unchangedCount}
                              </strong>
                            </span>

                            {hasSamples ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                onClick={() =>
                                  setExpandedSections((prev) => ({
                                    ...prev,
                                    [sectionDiff.section]:
                                      !prev[sectionDiff.section],
                                  }))
                                }
                              >
                                {isExpanded ? (
                                  <>
                                    <ChevronUp className="size-3.5" /> Thu gọn
                                  </>
                                ) : (
                                  <>
                                    <ChevronDown className="size-3.5" /> Chi
                                    tiết
                                  </>
                                )}
                              </Button>
                            ) : null}
                          </div>
                        </div>

                        {isExpanded && hasSamples ? (
                          <div className="mt-2.5 space-y-1.5 border-t border-border/80 pt-2.5">
                            {sectionDiff.sampleChanges.map((sample, index) => (
                              <div
                                key={`${sectionDiff.section}-${sample.path}-${index}`}
                                className="rounded-lg border border-border/70 bg-canvas/60 px-2.5 py-2 text-xs"
                              >
                                <p className="break-all font-mono font-semibold text-ink">
                                  {sample.path}
                                </p>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                                  <span className="max-w-full break-all rounded bg-red-50 px-1.5 py-0.5 text-red-700">
                                    {formatDiffValue(sample.before)}
                                  </span>
                                  <span
                                    className="text-ink-subtle"
                                    aria-hidden="true"
                                  >
                                    →
                                  </span>
                                  <span className="max-w-full break-all rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700">
                                    {formatDiffValue(sample.after)}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>

          {/* Step 2 action bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
              <Badge tone="neutral">Bước 2</Badge>
              <span>
                Xác thực mật khẩu quản trị để áp dụng thay đổi vào hệ thống.
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              disabled={!canOpenRestoreDialog}
              onClick={() => {
                setRestorePassword("");
                setRestoreDialogError(null);
                setConfirmDialogOpen(true);
              }}
            >
              <RotateCcw className="size-4" /> Khôi phục
            </Button>
          </div>
        </div>
      </SettingsCard>

      {/* CARD 4: VÙNG NGUY HIỂM: XÓA HÀNG LOẠT (GIỮ NGUYÊN PHA 1) */}
      {effectiveCanBulkDelete ? (
        <SettingsCard
          danger
          title="Vùng nguy hiểm: Xóa hàng loạt"
          subtitle="Xóa vĩnh viễn dữ liệu chấm công, đơn chỉnh công, lịch làm và tệp liên quan trong khoảng ngày đã chọn."
          badge={<Badge tone="red">Không thể hoàn tác</Badge>}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-card px-4 py-3">
            <div className="flex items-start gap-2.5 text-sm text-ink-muted">
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0 text-red-600"
                aria-hidden="true"
              />
              <span>
                Chỉ Quản trị viên có quyền lưu trữ mới được phép thực hiện và
                cần xác thực mật khẩu quản trị.
              </span>
            </div>
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={bulkDelete.isPending}
              onClick={() => setDeleteDialogOpen(true)}
            >
              <Trash2 className="size-4" /> Xóa hàng loạt
            </Button>
          </div>
        </SettingsCard>
      ) : null}

      {/* DIALOG BƯỚC 2: XÁC NHẬN MẬT KHẨU & KHÔI PHỤC */}
      <Dialog
        open={confirmDialogOpen}
        onOpenChange={(open) => {
          if (importMutation.isPending) return;
          setConfirmDialogOpen(open);
          if (!open) {
            setRestorePassword("");
            setRestoreDialogError(null);
          }
        }}
      >
        <DialogContent className="max-w-md p-6">
          <DialogTitle>Xác nhận khôi phục cấu hình</DialogTitle>
          <DialogDescription>
            Áp dụng{" "}
            <strong>{previewResult?.totalChangesCount ?? 0} thay đổi</strong>{" "}
            trên{" "}
            <strong>
              {previewResult?.totalSectionsWithChanges ?? 0} nhóm cấu hình
            </strong>{" "}
            ({selectedSections.length} nhóm đã chọn).
          </DialogDescription>

          <form
            className="mt-4 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void handleConfirmRestore();
            }}
          >
            {previewResult && previewResult.warnings.length > 0 ? (
              <div className="space-y-1.5 rounded-xl border border-amber-300 bg-amber-50/90 px-3 py-2.5 text-xs text-amber-950">
                <p className="flex items-center gap-1.5 font-semibold text-amber-900">
                  <AlertTriangle className="size-3.5 shrink-0 text-amber-600" />
                  Lưu ý an toàn
                </p>
                <ul className="list-disc space-y-1 pl-5 text-amber-900">
                  {previewResult.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <SettingsField
              label="Mật khẩu quản trị"
              hint="Nhập mật khẩu tài khoản quản trị hiện tại để xác thực."
            >
              <Input
                type="password"
                autoComplete="current-password"
                required
                value={restorePassword}
                onChange={(event) => {
                  setRestorePassword(event.target.value);
                  if (restoreDialogError) setRestoreDialogError(null);
                }}
              />
            </SettingsField>

            {restoreDialogError ? (
              <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50/80 px-3 py-2 text-xs text-red-700">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-red-600" />
                <span>{restoreDialogError}</span>
              </div>
            ) : null}

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={importMutation.isPending}
                onClick={() => setConfirmDialogOpen(false)}
              >
                Hủy
              </Button>
              <Button
                type="submit"
                disabled={importMutation.isPending || !restorePassword.trim()}
              >
                {importMutation.isPending ? "Đang khôi phục…" : "Xác nhận"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* DIALOG VÙNG NGUY HIỂM: XÓA HÀNG LOẠT (GIỮ NGUYÊN PHA 1) */}
      <Dialog
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          setDeleteDialogOpen(open);
          if (!open) setDeletePassword("");
        }}
      >
        <DialogContent className="max-w-md p-6">
          <DialogTitle>Xóa hàng loạt</DialogTitle>
          <DialogDescription>
            Xóa lịch sử chấm công, lịch ca, đơn chỉnh công và tệp liên quan
            trong khoảng ngày đã chọn.
          </DialogDescription>
          <div className="mt-5 space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <SettingsField label="Từ ngày">
                <Input
                  type="date"
                  value={fromDate}
                  onChange={(event) => setFromDate(event.target.value)}
                />
              </SettingsField>
              <SettingsField label="Đến ngày">
                <Input
                  type="date"
                  value={toDate}
                  onChange={(event) => setToDate(event.target.value)}
                />
              </SettingsField>
            </div>
            <SettingsField label="Mật khẩu quản trị">
              <Input
                type="password"
                autoComplete="current-password"
                value={deletePassword}
                onChange={(event) => setDeletePassword(event.target.value)}
              />
            </SettingsField>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDeleteDialogOpen(false)}
              >
                Hủy
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={
                  bulkDelete.isPending ||
                  !fromDate ||
                  !toDate ||
                  fromDate > toDate ||
                  !deletePassword
                }
                onClick={() => void handleDeleteRange()}
              >
                {bulkDelete.isPending ? "Đang xóa…" : "Xóa hàng loạt"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
