"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Cloud, HardDrive, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  useSelectStorageProvider,
  useBulkDeleteOperationalData,
  useCleanupOrphanStorage,
  useMigrateStorageCategory,
  useStartGoogleDriveOAuth,
  useStorageSettings,
  useTestGoogleDriveConnection,
  useUpdateGoogleDriveOAuthSettings,
} from "@/features/settings/api";

export function StorageSettings({ canUpdate, isAdmin }: { canUpdate: boolean; isAdmin: boolean }) {
  const { data, isLoading, isError } = useStorageSettings();
  const saveOAuth = useUpdateGoogleDriveOAuthSettings();
  const startOAuth = useStartGoogleDriveOAuth();
  const test = useTestGoogleDriveConnection();
  const select = useSelectStorageProvider();
  const migrate = useMigrateStorageCategory();
  const bulkDelete = useBulkDeleteOperationalData();
  const cleanupOrphans = useCleanupOrphanStorage();
  const [folderId, setFolderId] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [rangeDialogOpen, setRangeDialogOpen] = useState(false);
  const [orphanDialogOpen, setOrphanDialogOpen] = useState(false);
  const [rangePassword, setRangePassword] = useState("");
  const [orphanPassword, setOrphanPassword] = useState("");

  useEffect(() => {
    if (!data) return;
    setFolderId(data.googleDriveFolderId);
    setClientId(data.googleDriveOAuthClientId);
  }, [data]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get("drive_oauth");
    if (!result) return;
    if (result === "success") toast.success("Đã kết nối Google Drive thành công.");
    else toast.error("Kết nối Google Drive chưa thành công. Hãy kiểm tra OAuth Client và thử lại.");
    url.searchParams.delete("drive_oauth");
    window.history.replaceState({}, "", url.toString());
  }, []);

  const connectOAuth = async () => {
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
      const message = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message;
      toast.error(Array.isArray(message) ? message.join(" ") : message || "Không bắt đầu được kết nối Google.");
    }
  };

  const testConnection = async () => {
    try {
      const result = await test.mutateAsync();
      toast.success(`Kết nối thành công: ${result.folderName} (${result.clientEmail}).`);
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message;
      toast.error(Array.isArray(message) ? message.join(" ") : message || "Không kết nối được Google Drive.");
    }
  };

  const showSelectionError = (error: unknown) => {
    const message = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message;
    toast.error(Array.isArray(message) ? message.join(" ") : message || "Không đổi được chế độ lưu trữ.");
  };

  const migrateCategory = async (category: "photos" | "documents", label: string) => {
    try {
      const report = await migrate.mutateAsync(category);
      const saved = formatBytes(report.bytesScanned);
      if (report.failures.length) {
        toast.error(`Đã chuyển ${report.migrated} tệp; ${report.failures.length} tệp lỗi. Bản VPS của tệp lỗi được giữ nguyên.`);
      } else {
        toast.success(`Đã chuyển ${report.deletedFromMinio} ${label} sang Google Drive, giải phóng khoảng ${saved} trên VPS.`);
      }
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message;
      toast.error(Array.isArray(message) ? message.join(" ") : message || "Không chuyển được tệp sang Google Drive.");
    }
  };

  const deleteRange = async () => {
    try {
      const result = await bulkDelete.mutateAsync({ fromDate, toDate, attendance: true, schedules: true, files: true, currentPassword: rangePassword });
      setRangePassword("");
      setFromDate("");
      setToDate("");
      setRangeDialogOpen(false);
      toast.success(`Đã xóa ${result.attendance} bản ghi chấm công, ${result.corrections} đơn chỉnh công, ${result.schedules} lịch, ${result.overrides} điều chỉnh lịch; ${result.queuedFiles} tệp đã đưa vào hàng đợi dọn.`);
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message;
      toast.error(Array.isArray(message) ? message.join(" ") : message || "Không xóa được dữ liệu trong khoảng ngày.");
    }
  };

  const cleanOrphans = async () => {
    try {
      const result = await cleanupOrphans.mutateAsync(orphanPassword);
      setOrphanPassword("");
      setOrphanDialogOpen(false);
      toast.success(`Đã đưa ${result.queued} tệp mồ côi vào hàng đợi dọn (${result.photos} ảnh, ${result.documents} tài liệu).`);
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message;
      toast.error(Array.isArray(message) ? message.join(" ") : message || "Không dọn được tệp mồ côi.");
    }
  };

  if (isLoading) return <div className="rounded-card border border-border bg-card p-6 text-sm text-ink-muted">Đang tải cấu hình lưu trữ…</div>;
  if (isError || !data) return <div className="rounded-card border border-border bg-card p-6 text-sm text-red-700">Không tải được cấu hình lưu trữ.</div>;

  const usage = data.usage;
  const minio = usage?.minio;

  return (
    <section className="space-y-5 rounded-card border border-border bg-card p-4 shadow-card sm:p-6">
      <div className="flex items-center gap-3">
        <span className="rounded-xl bg-accent-purple/15 p-2 text-purple-700"><HardDrive className="size-5" /></span>
        <h2 className="font-semibold text-ink">Lưu trữ ảnh & tài liệu</h2>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <button type="button" disabled={!canUpdate || select.isPending} onClick={() => select.mutate("MINIO", {
          onSuccess: () => toast.success("Đã chọn lưu trữ trên máy chủ."), onError: showSelectionError,
        })} className={`rounded-2xl border p-4 text-left transition-colors ${data.storageProvider === "MINIO" ? "border-purple-400 bg-purple-50" : "border-border hover:bg-canvas"}`}>
          <span className="flex items-center gap-2 font-semibold"><HardDrive className="size-4" /> Lưu trên máy chủ (MinIO)</span>
        </button>
        <button type="button" disabled={!canUpdate || !data.connectionVerified || select.isPending} onClick={() => select.mutate("GOOGLE_DRIVE", {
          onSuccess: () => toast.success("Đã chọn lưu trữ Google Drive."), onError: showSelectionError,
        })} className={`rounded-2xl border p-4 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${data.storageProvider === "GOOGLE_DRIVE" ? "border-purple-400 bg-purple-50" : "border-border hover:bg-canvas"}`}>
          <span className="flex items-center gap-2 font-semibold"><Cloud className="size-4" /> Lưu trên Google Drive</span>
        </button>
      </div>

      <div className="space-y-4 rounded-2xl border border-border p-4">
        <h3 className="font-semibold text-ink">Dung lượng đang sử dụng</h3>
        {usage && minio ? <>
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
            <div className="rounded-xl bg-canvas p-4">
              <p className="text-sm text-ink-muted">Cơ sở dữ liệu</p>
              <p className="mt-1 text-xl font-semibold">{formatBytes(usage.databaseBytes)}</p>
            </div>
            <div className="rounded-xl bg-canvas p-4">
              <p className="text-sm text-ink-muted">Tệp còn trên VPS</p>
              <p className="mt-1 text-xl font-semibold">{minio.available ? formatBytes(minio.totalBytes) : "Không lấy được"}</p>
              {minio.available && <p className="mt-1 text-xs text-ink-muted">{minio.totalFiles.toLocaleString("vi-VN")} tệp</p>}
            </div>
            {isAdmin && <div className="flex items-center justify-between gap-3 rounded-xl bg-canvas p-4">
              <div>
                <p className="text-sm text-ink-muted">File/ảnh mất kết nối</p>
                <p className="mt-1 text-xl font-semibold">{usage.orphans?.available ? usage.orphans.total.toLocaleString("vi-VN") : "—"} tệp</p>
                <p className="mt-1 text-xs text-ink-muted">Ảnh {usage.orphans?.available ? usage.orphans.photos.toLocaleString("vi-VN") : "—"} · Tài liệu {usage.orphans?.available ? usage.orphans.documents.toLocaleString("vi-VN") : "—"}</p>
              </div>
              <Button type="button" size="sm" variant="secondary" disabled={!canUpdate || cleanupOrphans.isPending || !usage.orphans?.available || usage.orphans.total === 0} onClick={() => setOrphanDialogOpen(true)}>Dọn dẹp</Button>
            </div>}
          </div>
          <div className="divide-y divide-border rounded-xl border border-border px-4">
            <StorageCategoryRow label="Ảnh" category="photos" value={minio.photos} available={minio.available} canUpdate={canUpdate && data.connectionVerified} pending={migrate.isPending} onMigrate={() => void migrateCategory("photos", "ảnh")} />
            <StorageCategoryRow label="Tài liệu" category="documents" value={minio.documents} available={minio.available} canUpdate={canUpdate && data.connectionVerified} pending={migrate.isPending} onMigrate={() => void migrateCategory("documents", "tài liệu")} />
            <div className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <span>Khác <span className="text-ink-muted">· {formatBytes(minio.other.bytes)} · {minio.other.files.toLocaleString("vi-VN")} tệp</span></span>
            </div>
          </div>
        </> : <p className="text-sm text-ink-muted">Chưa lấy được số liệu dung lượng.</p>}
      </div>

      {isAdmin && <div className="flex justify-end">
        <Button type="button" variant="danger" disabled={!canUpdate || bulkDelete.isPending} onClick={() => setRangeDialogOpen(true)}><Trash2 className="size-4" /> Xóa hàng loạt</Button>
      </div>}

      <Dialog open={orphanDialogOpen} onOpenChange={(open) => { setOrphanDialogOpen(open); if (!open) setOrphanPassword(""); }}>
        <DialogContent className="p-6">
          <DialogTitle>Dọn dẹp File/ảnh mất kết nối</DialogTitle>
          <div className="mt-5 space-y-4">
            <label className="block space-y-1.5 text-sm font-medium">Pass admin<Input type="password" autoComplete="current-password" value={orphanPassword} onChange={(event) => setOrphanPassword(event.target.value)} disabled={!canUpdate} /></label>
            <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setOrphanDialogOpen(false)}>Hủy</Button><Button type="button" disabled={!canUpdate || cleanupOrphans.isPending || !orphanPassword || !usage?.orphans?.available || usage.orphans.total === 0} onClick={() => void cleanOrphans()}>{cleanupOrphans.isPending ? "Đang dọn…" : "Dọn dẹp"}</Button></div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={rangeDialogOpen} onOpenChange={(open) => { setRangeDialogOpen(open); if (!open) setRangePassword(""); }}>
        <DialogContent className="p-6">
          <DialogTitle>Xóa hàng loạt</DialogTitle>
          <DialogDescription>Xóa lịch sử chấm công, lịch ca, xin phép</DialogDescription>
          <div className="mt-5 space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-sm font-medium">Từ ngày<Input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} disabled={!canUpdate} /></label>
              <label className="space-y-1.5 text-sm font-medium">Đến ngày<Input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} disabled={!canUpdate} /></label>
            </div>
            <label className="block space-y-1.5 text-sm font-medium">Pass admin<Input type="password" autoComplete="current-password" value={rangePassword} onChange={(event) => setRangePassword(event.target.value)} disabled={!canUpdate} /></label>
            <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setRangeDialogOpen(false)}>Hủy</Button><Button type="button" variant="danger" disabled={!canUpdate || bulkDelete.isPending || !fromDate || !toDate || fromDate > toDate || !rangePassword} onClick={() => void deleteRange()}>{bulkDelete.isPending ? "Đang xóa…" : "Xóa hàng loạt"}</Button></div>
          </div>
        </DialogContent>
      </Dialog>

      <div className="space-y-4 rounded-2xl border border-border p-4">
        <h3 className="font-semibold text-ink">Kết nối Google Drive cá nhân</h3>
        <div className="grid gap-4 lg:grid-cols-2">
          <label className="space-y-1.5 text-sm font-medium text-ink">Google Drive folder ID
            <Input value={folderId} onChange={(event) => setFolderId(event.target.value)} disabled={!canUpdate} placeholder="ID thư mục trong My Drive" />
          </label>
          <label className="space-y-1.5 text-sm font-medium text-ink">OAuth Client ID
            <Input value={clientId} onChange={(event) => setClientId(event.target.value)} disabled={!canUpdate} placeholder="...apps.googleusercontent.com" />
          </label>
        </div>
        <label className="block max-w-2xl space-y-1.5 text-sm font-medium text-ink">OAuth Client Secret
          <Input type="password" value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} disabled={!canUpdate} autoComplete="new-password" placeholder={data.oauthClientSecretConfigured ? "Đã lưu an toàn; nhập nếu muốn thay" : "Nhập Client Secret"} />
        </label>
        <div className="space-y-1 rounded-xl bg-canvas p-3 text-sm">
          <p className="font-medium">Authorized redirect URI trong Google Cloud</p>
          <code className="block break-all text-xs text-ink-muted">{data.oauthRedirectUri}</code>
        </div>
        {data.oauthConnected && <p className="text-sm text-ink-muted">Đã liên kết với {data.googleDriveOAuthEmail || "tài khoản Google"}.</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={connectOAuth} disabled={!canUpdate || saveOAuth.isPending || startOAuth.isPending || !folderId.trim() || !clientId.trim() || (!clientSecret.trim() && !data.oauthClientSecretConfigured)}>
            <Cloud className="size-4" /> {saveOAuth.isPending || startOAuth.isPending ? "Đang chuyển đến Google…" : data.oauthConnected ? "Kết nối lại tài khoản Google" : "Lưu và kết nối Google"}
          </Button>
          <Button type="button" variant="secondary" onClick={testConnection} disabled={!canUpdate || !data.oauthConnected || test.isPending}>
            <RefreshCw className={`size-4 ${test.isPending ? "animate-spin" : ""}`} /> Kiểm tra kết nối
          </Button>
          {data.connectionVerified && <span className="inline-flex items-center gap-1.5 text-sm font-medium text-green-700"><CheckCircle2 className="size-4" /> Kết nối đã xác minh</span>}
        </div>
      </div>
    </section>
  );
}

function StorageCategoryRow({
  label,
  category,
  value,
  available,
  canUpdate,
  pending,
  onMigrate,
}: {
  label: string;
  category: "photos" | "documents";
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
        <span className="text-ink-muted"> · {formatBytes(value.bytes)} · {value.files.toLocaleString("vi-VN")} tệp</span>
      </div>
      <Button type="button" size="sm" variant="secondary" disabled={!canUpdate || !available || value.files === 0 || pending} onClick={onMigrate}>
        <Cloud className="size-4" /> {pending ? "Đang chuyển…" : `Chuyển ${category === "photos" ? "ảnh" : "tài liệu"} sang Drive`}
      </Button>
    </div>
  );
}

function formatBytes(bytes: number) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** exponent).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} ${units[exponent]}`;
}
