"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Cloud, HardDrive, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  useCleanupOrphanStorage,
  useMigrateStorageCategory,
  useSelectStorageProvider,
  useStartGoogleDriveOAuth,
  useStorageSettings,
  useTestGoogleDriveConnection,
  useUpdateGoogleDriveOAuthSettings,
  useUpdateStorageSettings,
} from "@/features/settings/api";
import {
  SettingsCard,
  SettingsField,
  extractApiErrorMessage,
  formatTimeHHMM,
  type RegisterSettingsForm,
} from "./ui";

export function StorageSettings({
  canRead = true,
  canUpdate,
  isAdmin,
  registerForm,
}: {
  canRead?: boolean;
  canUpdate: boolean;
  isAdmin: boolean;
  registerForm?: RegisterSettingsForm;
}) {
  const { data, isLoading, isError } = useStorageSettings(canRead);
  const updateStorage = useUpdateStorageSettings();
  const saveOAuth = useUpdateGoogleDriveOAuthSettings();
  const startOAuth = useStartGoogleDriveOAuth();
  const test = useTestGoogleDriveConnection();
  const select = useSelectStorageProvider();
  const migrate = useMigrateStorageCategory();
  const cleanupOrphans = useCleanupOrphanStorage();

  const [folderId, setFolderId] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [auditRetentionDays, setAuditRetentionDays] = useState(90);
  const [savedAuditRetentionDays, setSavedAuditRetentionDays] = useState(90);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [orphanDialogOpen, setOrphanDialogOpen] = useState(false);
  const [orphanPassword, setOrphanPassword] = useState("");

  useEffect(() => {
    if (!data) return;
    setFolderId(data.googleDriveFolderId);
    setClientId(data.googleDriveOAuthClientId);
    if (typeof data.auditRetentionDays === "number") {
      setAuditRetentionDays(data.auditRetentionDays);
      setSavedAuditRetentionDays(data.auditRetentionDays);
    }
  }, [data]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get("drive_oauth");
    if (!result) return;
    if (result === "success") {
      toast.success("Đã kết nối Google Drive thành công.");
    } else {
      toast.error(
        "Kết nối Google Drive chưa thành công. Hãy kiểm tra OAuth Client và thử lại.",
      );
    }
    url.searchParams.delete("drive_oauth");
    window.history.replaceState({}, "", url.toString());
  }, []);

  const isDirty = auditRetentionDays !== savedAuditRetentionDays;
  const retentionRef = useRef(auditRetentionDays);
  retentionRef.current = auditRetentionDays;

  const handleSaveRetention = useCallback(() => {
    if (!canUpdate || updateStorage.isPending) return;
    const days = Math.trunc(Number(retentionRef.current));
    if (!Number.isFinite(days) || days < 7 || days > 3650) {
      toast.error("Thời hạn lưu ảnh audit phải từ 7 đến 3650 ngày.");
      return;
    }
    updateStorage.mutate(
      { auditRetentionDays: days },
      {
        onSuccess: (updated) => {
          const nextDays = updated.auditRetentionDays ?? days;
          setAuditRetentionDays(nextDays);
          setSavedAuditRetentionDays(nextDays);
          setSavedAt(formatTimeHHMM(new Date()));
          toast.success("Đã lưu thời hạn giữ ảnh audit.");
        },
        onError: (error) => {
          toast.error(
            extractApiErrorMessage(
              error,
              "Không thể lưu thời hạn giữ ảnh audit.",
            ),
          );
        },
      },
    );
  }, [canUpdate, updateStorage]);

  const handleResetRetention = useCallback(() => {
    setAuditRetentionDays(savedAuditRetentionDays);
  }, [savedAuditRetentionDays]);

  useEffect(() => {
    if (!registerForm) return;
    registerForm({
      hasSaveBar: canUpdate && !isError && Boolean(data),
      isDirty: canUpdate && isDirty,
      isSaving: updateStorage.isPending,
      savedAt,
      save: handleSaveRetention,
      reset: handleResetRetention,
    });
  }, [
    canUpdate,
    data,
    handleResetRetention,
    handleSaveRetention,
    isDirty,
    isError,
    registerForm,
    savedAt,
    updateStorage.isPending,
  ]);

  const connectOAuth = async () => {
    if (!canUpdate) return;
    try {
      await saveOAuth.mutateAsync({
        clientId,
        folderId,
        ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
      });
      setClientSecret("");
      const authorization = await startOAuth.mutateAsync();
      window.location.assign(authorization.url);
    } catch (error) {
      toast.error(
        extractApiErrorMessage(error, "Không bắt đầu được kết nối Google."),
      );
    }
  };

  const testConnection = async () => {
    if (!canUpdate) return;
    try {
      const result = await test.mutateAsync();
      toast.success(
        `Kết nối thành công: ${result.folderName} (${result.clientEmail}).`,
      );
    } catch (error) {
      toast.error(
        extractApiErrorMessage(error, "Không kết nối được Google Drive."),
      );
    }
  };

  const showSelectionError = (error: unknown) => {
    toast.error(
      extractApiErrorMessage(error, "Không đổi được chế độ lưu trữ."),
    );
  };

  const migrateCategory = async (
    category: "photos" | "documents",
    label: string,
  ) => {
    if (!canUpdate) return;
    try {
      const report = await migrate.mutateAsync(category);
      const saved = formatBytes(report.bytesScanned);
      if (report.failures.length) {
        toast.error(
          `Đã chuyển ${report.migrated} tệp; ${report.failures.length} tệp lỗi. Bản VPS của tệp lỗi được giữ nguyên.`,
        );
      } else {
        toast.success(
          `Đã chuyển ${report.deletedFromMinio} ${label} sang Google Drive, giải phóng khoảng ${saved} trên VPS.`,
        );
      }
    } catch (error) {
      toast.error(
        extractApiErrorMessage(
          error,
          "Không chuyển được tệp sang Google Drive.",
        ),
      );
    }
  };

  const cleanOrphans = async () => {
    if (!canUpdate || !isAdmin) return;
    try {
      const result = await cleanupOrphans.mutateAsync(orphanPassword);
      setOrphanPassword("");
      setOrphanDialogOpen(false);
      toast.success(
        `Đã đưa ${result.queued} tệp mồ côi vào hàng đợi dọn (${result.photos} ảnh, ${result.documents} tài liệu).`,
      );
    } catch (error) {
      toast.error(
        extractApiErrorMessage(error, "Không dọn được tệp mồ côi."),
      );
    }
  };

  if (isLoading) {
    return (
      <div className="rounded-card border border-border bg-card p-6 text-sm text-ink-muted">
        Đang tải cấu hình lưu trữ…
      </div>
    );
  }
  if (isError || !data) {
    return (
      <div className="rounded-card border border-red-200 bg-red-50/70 p-6 text-sm text-red-700">
        Không tải được cấu hình lưu trữ.
      </div>
    );
  }

  const usage = data.usage;
  const minio = usage?.minio;
  const pendingDriveSync = usage?.pendingDriveSync;
  const migrateSource = pendingDriveSync ?? minio;
  const canCleanOrphans = isAdmin && canUpdate;

  return (
    <div className="space-y-4">
      {data.googleDriveNeedsReconnect ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-card border border-amber-300 bg-amber-50/90 p-4 text-sm text-amber-950"
        >
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-700" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">
              Kết nối Google Drive đã hết hạn hoặc cần xác minh lại
            </p>
            <p className="text-amber-900">
              {data.googleDriveLastError?.message ??
                "Ảnh và tệp mới đang được lưu tạm trên máy chủ (MinIO) để chấm công không bị gián đoạn."}
              {pendingDriveSync?.available && pendingDriveSync.totalFiles > 0
                ? ` Hiện có ${pendingDriveSync.totalFiles.toLocaleString("vi-VN")} tệp (${formatBytes(pendingDriveSync.totalBytes)}) trên MinIO chờ đồng bộ sang Google Drive.`
                : ""}
            </p>
          </div>
        </div>
      ) : null}
      <SettingsCard
        title="Nơi lưu trữ chính"
        subtitle="Chọn nơi lưu ảnh chấm công và tài liệu tải lên."
      >
        <div className="grid gap-3 md:grid-cols-2">
          <button
            type="button"
            disabled={!canUpdate || select.isPending}
            onClick={() =>
              select.mutate("MINIO", {
                onSuccess: () => toast.success("Đã chọn lưu trữ trên máy chủ."),
                onError: showSelectionError,
              })
            }
            className={`rounded-2xl border p-4 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
              data.storageProvider === "MINIO"
                ? "border-purple-400 bg-purple-50"
                : "border-border hover:bg-canvas"
            }`}
          >
            <span className="flex items-center gap-2 font-semibold">
              <HardDrive className="size-4" /> Lưu trên máy chủ (MinIO)
            </span>
          </button>
          <button
            type="button"
            disabled={!canUpdate || !data.connectionVerified || select.isPending}
            onClick={() =>
              select.mutate("GOOGLE_DRIVE", {
                onSuccess: () =>
                  toast.success("Đã chọn lưu trữ Google Drive."),
                onError: showSelectionError,
              })
            }
            className={`rounded-2xl border p-4 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              data.storageProvider === "GOOGLE_DRIVE"
                ? "border-purple-400 bg-purple-50"
                : "border-border hover:bg-canvas"
            }`}
          >
            <span className="flex items-center gap-2 font-semibold">
              <Cloud className="size-4" /> Lưu trên Google Drive
            </span>
          </button>
        </div>
      </SettingsCard>

      <SettingsCard
        title="Thời hạn giữ ảnh audit"
        subtitle="Số ngày giữ lại ảnh kiểm tra chấm công trước khi hệ thống tự động dọn dẹp."
      >
        <fieldset disabled={!canUpdate} className="min-w-0">
          <SettingsField
            label="Lưu ảnh audit (ngày)"
            hint="Hợp lệ từ 7 đến 3650 ngày. Mặc định 90 ngày."
            className="max-w-xs"
          >
            <Input
              type="number"
              min={7}
              max={3650}
              value={auditRetentionDays}
              onChange={(event) =>
                setAuditRetentionDays(Number(event.target.value))
              }
            />
          </SettingsField>
        </fieldset>
      </SettingsCard>

      <SettingsCard
        title="Dung lượng đang sử dụng"
        subtitle="Thống kê cơ sở dữ liệu, tệp còn trên VPS và tệp mồ côi."
      >
        {usage && minio ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
              <div className="rounded-xl bg-canvas p-4">
                <p className="text-sm text-ink-muted">Cơ sở dữ liệu</p>
                <p className="mt-1 text-xl font-semibold">
                  {formatBytes(usage.databaseBytes)}
                </p>
              </div>
              <div className="rounded-xl bg-canvas p-4">
                <p className="text-sm text-ink-muted">Tệp còn trên VPS</p>
                <p className="mt-1 text-xl font-semibold">
                  {minio.available
                    ? formatBytes(minio.totalBytes)
                    : "Không lấy được"}
                </p>
                {minio.available ? (
                  <p className="mt-1 text-xs text-ink-muted">
                    {minio.totalFiles.toLocaleString("vi-VN")} tệp
                  </p>
                ) : null}
              </div>
              {isAdmin ? (
                <div className="flex items-center justify-between gap-3 rounded-xl bg-canvas p-4">
                  <div>
                    <p className="text-sm text-ink-muted">
                      Tệp / ảnh mồ côi
                    </p>
                    <p className="mt-1 text-xl font-semibold">
                      {usage.orphans?.available
                        ? usage.orphans.total.toLocaleString("vi-VN")
                        : "—"}{" "}
                      tệp
                    </p>
                    <p className="mt-1 text-xs text-ink-muted">
                      Ảnh{" "}
                      {usage.orphans?.available
                        ? usage.orphans.photos.toLocaleString("vi-VN")
                        : "—"}{" "}
                      · Tài liệu{" "}
                      {usage.orphans?.available
                        ? usage.orphans.documents.toLocaleString("vi-VN")
                        : "—"}
                    </p>
                  </div>
                  {canCleanOrphans ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={
                        cleanupOrphans.isPending ||
                        !usage.orphans?.available ||
                        usage.orphans.total === 0
                      }
                      onClick={() => setOrphanDialogOpen(true)}
                    >
                      Dọn dẹp
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
            <div className="divide-y divide-border rounded-xl border border-border px-4">
              <StorageCategoryRow
                label="Ảnh chờ đồng bộ"
                buttonLabel="Chuyển ảnh"
                value={migrateSource?.photos ?? minio.photos}
                available={migrateSource?.available ?? minio.available}
                canUpdate={canUpdate && data.connectionVerified}
                pending={migrate.isPending}
                onMigrate={() => void migrateCategory("photos", "ảnh")}
              />
              <StorageCategoryRow
                label="Tài liệu chờ đồng bộ"
                buttonLabel="Chuyển tệp"
                value={migrateSource?.documents ?? minio.documents}
                available={migrateSource?.available ?? minio.available}
                canUpdate={canUpdate && data.connectionVerified}
                pending={migrate.isPending}
                onMigrate={() => void migrateCategory("documents", "tài liệu")}
              />
              <div className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span>
                  Khác{" "}
                  <span className="text-ink-muted">
                    · {formatBytes((migrateSource ?? minio).other.bytes)} ·{" "}
                    {(migrateSource ?? minio).other.files.toLocaleString("vi-VN")} tệp
                  </span>
                </span>
              </div>
            </div>
          </div>
        ) : (
          <p className="text-sm text-ink-muted">
            Chưa lấy được số liệu dung lượng.
          </p>
        )}
      </SettingsCard>

      <SettingsCard
        title="Kết nối Google Drive"
        subtitle="Cấu hình OAuth Client cho tài khoản Google cá nhân để lưu trữ tệp."
      >
        <fieldset disabled={!canUpdate} className="min-w-0 space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <SettingsField label="Google Drive Folder ID">
              <Input
                value={folderId}
                onChange={(event) => setFolderId(event.target.value)}
                placeholder="ID thư mục trong My Drive"
              />
            </SettingsField>
            <SettingsField label="OAuth Client ID">
              <Input
                value={clientId}
                onChange={(event) => setClientId(event.target.value)}
                placeholder="...apps.googleusercontent.com"
              />
            </SettingsField>
          </div>
          <SettingsField label="OAuth Client Secret" className="max-w-2xl">
            <Input
              type="password"
              value={clientSecret}
              onChange={(event) => setClientSecret(event.target.value)}
              autoComplete="new-password"
              placeholder={
                data.oauthClientSecretConfigured
                  ? "Đã lưu an toàn; nhập nếu muốn thay"
                  : "Nhập Client Secret"
              }
            />
          </SettingsField>
          <div className="space-y-1 rounded-xl bg-canvas p-3 text-sm">
            <p className="font-medium">
              Authorized redirect URI trong Google Cloud
            </p>
            <code className="block break-all text-xs text-ink-muted">
              {data.oauthRedirectUri}
            </code>
          </div>
          {data.oauthConnected ? (
            <p className="text-sm text-ink-muted">
              Đã liên kết với{" "}
              {data.googleDriveOAuthEmail || "tài khoản Google"}.
            </p>
          ) : null}
          {canUpdate ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                onClick={connectOAuth}
                disabled={
                  saveOAuth.isPending ||
                  startOAuth.isPending ||
                  !folderId.trim() ||
                  !clientId.trim() ||
                  (!clientSecret.trim() && !data.oauthClientSecretConfigured)
                }
              >
                <Cloud className="size-4" />{" "}
                {saveOAuth.isPending || startOAuth.isPending
                  ? "Đang chuyển…"
                  : data.oauthConnected
                    ? "Kết nối lại"
                    : "Kết nối"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={testConnection}
                disabled={!data.oauthConnected || test.isPending}
              >
                <RefreshCw
                  className={`size-4 ${test.isPending ? "animate-spin" : ""}`}
                />{" "}
                Kiểm tra
              </Button>
              {data.connectionVerified ? (
                <span className="inline-flex items-center gap-1.5 text-sm font-medium text-green-700">
                  <CheckCircle2 className="size-4" /> Đã xác minh
                </span>
              ) : null}
            </div>
          ) : data.connectionVerified ? (
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-green-700">
              <CheckCircle2 className="size-4" /> Đã xác minh
            </span>
          ) : null}
        </fieldset>
      </SettingsCard>

      <Dialog
        open={orphanDialogOpen}
        onOpenChange={(open) => {
          setOrphanDialogOpen(open);
          if (!open) setOrphanPassword("");
        }}
      >
        <DialogContent className="max-w-md p-6">
          <DialogTitle>Dọn dẹp tệp mồ côi</DialogTitle>
          <div className="mt-5 space-y-4">
            <SettingsField label="Mật khẩu quản trị">
              <Input
                type="password"
                autoComplete="current-password"
                value={orphanPassword}
                onChange={(event) => setOrphanPassword(event.target.value)}
                disabled={!canCleanOrphans}
              />
            </SettingsField>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setOrphanDialogOpen(false)}
              >
                Hủy
              </Button>
              <Button
                type="button"
                disabled={
                  !canCleanOrphans ||
                  cleanupOrphans.isPending ||
                  !orphanPassword ||
                  !usage?.orphans?.available ||
                  usage.orphans.total === 0
                }
                onClick={() => void cleanOrphans()}
              >
                {cleanupOrphans.isPending ? "Đang dọn…" : "Dọn dẹp"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StorageCategoryRow({
  label,
  buttonLabel,
  value,
  available,
  canUpdate,
  pending,
  onMigrate,
}: {
  label: string;
  buttonLabel: string;
  value: { bytes: number; files: number };
  available: boolean;
  canUpdate: boolean;
  pending: boolean;
  onMigrate: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-ink-muted">
          {" "}
          · {formatBytes(value.bytes)} · {value.files.toLocaleString("vi-VN")}{" "}
          tệp
        </span>
      </div>
      {canUpdate ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={!available || value.files === 0 || pending}
          onClick={onMigrate}
        >
          <Cloud className="size-4" />{" "}
          {pending ? "Đang chuyển…" : buttonLabel}
        </Button>
      ) : null}
    </div>
  );
}

function formatBytes(bytes: number) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  return `${(bytes / 1024 ** exponent).toLocaleString("vi-VN", {
    maximumFractionDigits: 1,
  })} ${units[exponent]}`;
}
