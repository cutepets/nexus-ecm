"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Award,
  Building2,
  BellRing,
  BriefcaseBusiness,
  ClipboardCheck,
  History,
  HardDrive,
  ImagePlus,
  Languages,
  Plug,
  Save,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import { PAYROLL_ADJUSTMENT_PERMISSIONS } from "@nexus/shared";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable } from "@/components/shared/data-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatDate } from "@/lib/utils";
import { useAuditLogs, type AuditLog } from "@/features/dashboard/api";
import {
  type UpdateCompanySetting,
  useCompanySetting,
  useUpdateCompanySetting,
} from "@/features/settings/api";
import { EmployeeStructureSettings } from "@/features/settings/employee-structure-settings";
import { ConfigurationTabs } from "@/features/settings/configuration-tabs";
import { PayrollSettingsPanel } from "@/features/payroll/payroll-settings-panel";
import { NotificationSoundSettings } from "@/features/notifications/notification-sound-settings";
import { RolePermissionsSettings } from "@/features/rbac/role-permissions-settings";
import { getPayrollAdjustmentScope } from "@/features/reward-penalty/helpers";
import { RewardPenaltyReasonSettings } from "@/features/reward-penalty/reward-penalty-reason-settings";
import { SecurityAccessSettings } from "@/features/settings/security-access-settings";
import { StorageSettings } from "@/features/settings/storage-settings";
import { useAuthStore } from "@/stores/auth-store";

type SettingsSection =
  | "company"
  | "organization"
  | "attendance"
  | "payroll"
  | "reward-penalty"
  | "integration"
  | "storage"
  | "notifications"
  | "roles"
  | "security"
  | "history";

const initialForm: UpdateCompanySetting = {
  companyName: "",
  locale: "vi-VN",
  currency: "VND",
  weekStartsOn: 1,
  trustedWebOrigins: ["https://chamcong.petshophanoi.com"],
};

const AUDIT_ACTION_LABEL: Record<string, string> = {
  CREATE: "Tạo mới",
  UPDATE: "Cập nhật",
  DELETE: "Xóa",
  APPROVE: "Phê duyệt",
  REJECT: "Từ chối",
  LOGIN: "Đăng nhập",
  LOGOUT: "Đăng xuất",
  EXPORT: "Xuất dữ liệu",
};

export default function PengaturanPage() {
  const user = useAuthStore((state) => state.user);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const isAdmin = Boolean(
    user?.isSuperAdmin ||
      user?.roles.some((role) => role.toLowerCase() === "admin"),
  );
  const canReadCompany = hasPermission("company:read");
  const canUpdateCompany = hasPermission("company:update");
  const canReadAudit = hasPermission("audit:read");
  const rewardPenaltyReadScope = getPayrollAdjustmentScope(
    user,
    PAYROLL_ADJUSTMENT_PERMISSIONS.READ,
  );
  const rewardPenaltyUpdateScope = getPayrollAdjustmentScope(
    user,
    PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE,
  );
  const canViewRewardPenaltyReasons =
    rewardPenaltyReadScope === "ALL" ||
    rewardPenaltyReadScope === "BRANCH" ||
    rewardPenaltyUpdateScope === "ALL";
  const [activeSection, setActiveSection] = useState<SettingsSection>("company");
  const [entity, setEntity] = useState("");
  const [action, setAction] = useState("");
  const [form, setForm] = useState<UpdateCompanySetting>(initialForm);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoError, setLogoError] = useState("");
  const [shareImagePreview, setShareImagePreview] = useState<string | null>(null);
  const [shareImageError, setShareImageError] = useState("");
  const {
    data: company,
    isLoading: isLoadingCompany,
    isError: companyError,
  } = useCompanySetting();
  const updateCompany = useUpdateCompanySetting();
  const { data: logs, isLoading: isLoadingLogs } = useAuditLogs({
    entity: entity || undefined,
    action: action || undefined,
  }, canReadAudit && activeSection === "history");

  const settingsSections = [
    { id: "company" as const, label: "Công ty", icon: Building2, enabled: canReadCompany },
    {
      id: "organization" as const,
      label: "Tổ chức",
      icon: BriefcaseBusiness,
      enabled: hasPermission("branch:read") || hasPermission("employee:read"),
    },
    { id: "attendance" as const, label: "Chấm công & ca làm", icon: ClipboardCheck, enabled: hasPermission("attendance-policy:read") },
    { id: "payroll" as const, label: "Lương", icon: Wallet, enabled: hasPermission("payroll:read") },
    {
      id: "reward-penalty" as const,
      label: "Thưởng phạt",
      icon: Award,
      enabled: canViewRewardPenaltyReasons,
    },
    { id: "integration" as const, label: "Tích hợp & KPI", icon: Plug, enabled: hasPermission("integration:read") },
    { id: "storage" as const, label: "Lưu trữ", icon: HardDrive, enabled: hasPermission("storage:read") },
    { id: "notifications" as const, label: "Thông báo", icon: BellRing, enabled: true },
    { id: "roles" as const, label: "Vai trò & quyền", icon: ShieldCheck, enabled: hasPermission("rbac:read") },
    { id: "security" as const, label: "Bảo mật IP", icon: ShieldCheck, enabled: hasPermission("security:read") },
    { id: "history" as const, label: "Lịch sử thao tác", icon: History, enabled: canReadAudit },
  ].filter((section) => section.enabled);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedSection = params.get("section") ?? params.get("tab");
    if (requestedSection === "storage") setActiveSection("storage");
    if (requestedSection === "payroll") setActiveSection("payroll");
    if (requestedSection === "reward-penalty") setActiveSection("reward-penalty");
  }, []);

  useEffect(() => {
    if (!settingsSections.some((section) => section.id === activeSection)) {
      setActiveSection(settingsSections[0]?.id ?? "notifications");
    }
  }, [activeSection, settingsSections]);

  useEffect(() => {
    if (company) {
      setForm({
        companyName: company.companyName,
        locale: company.locale,
        currency: company.currency,
        weekStartsOn: company.weekStartsOn,
        trustedWebOrigins: company.trustedWebOrigins,
      });
      setLogoPreview(company.logoUrl ?? null);
      setShareImagePreview(company.shareImageUrl ?? null);
    }
  }, [company]);

  const columns = useMemo<ColumnDef<AuditLog>[]>(
    () => [
      {
        id: "actor",
        header: "Người thực hiện",
        cell: ({ row }) => row.original.actor?.fullName ?? "Hệ thống",
      },
      {
        accessorKey: "action",
        header: "Thao tác",
        cell: ({ row }) => <StatusBadge status={row.original.action} />,
      },
      {
        accessorKey: "entity",
        header: "Dữ liệu",
        cell: ({ row }) => (
          <span className="font-medium">{row.original.entity}</span>
        ),
      },
      {
        id: "when",
        header: "Thời gian",
        cell: ({ row }) => formatDate(row.original.createdAt),
      },
    ],
    [],
  );

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    updateCompany.mutate(form);
  };

  const selectLogo = (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setLogoError("Chỉ hỗ trợ ảnh PNG, JPG hoặc WEBP.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setLogoError("Logo tối đa 2 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const logo = String(reader.result);
      setLogoPreview(logo);
      setForm({ ...form, logo, removeLogo: false });
      setLogoError("");
    };
    reader.onerror = () => setLogoError("Không thể đọc tệp logo. Vui lòng thử lại.");
    reader.readAsDataURL(file);
  };

  const selectShareImage = (file?: File) => {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setShareImageError("Chỉ hỗ trợ ảnh PNG, JPG hoặc WEBP.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setShareImageError("Ảnh xem trước tối đa 2 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const image = new window.Image();
      image.onload = () => {
        const scale = Math.min(1, 1200 / image.naturalWidth, 630 / image.naturalHeight);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext("2d");
        if (!context) {
          setShareImageError("Không thể xử lý ảnh. Vui lòng thử lại.");
          return;
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const shareImage = canvas.toDataURL("image/jpeg", 0.88);
        setShareImagePreview(shareImage);
        setForm({ ...form, shareImage, removeShareImage: false });
        setShareImageError("");
      };
      image.onerror = () => setShareImageError("Không đọc được ảnh. Vui lòng thử tệp PNG, JPG hoặc WEBP khác.");
      image.src = String(reader.result);
    };
    reader.onerror = () => setShareImageError("Không thể đọc ảnh. Vui lòng thử lại.");
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cài đặt"
      />

      <div className="grid items-start gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav
          aria-label="Danh mục cài đặt"
          className="flex gap-1 overflow-x-auto rounded-2xl border border-border bg-card p-2 shadow-card lg:sticky lg:top-24 lg:flex-col"
        >
          {settingsSections.map((section) => (
            <button
              key={section.id}
              type="button"
              aria-current={activeSection === section.id ? "page" : undefined}
              onClick={() => setActiveSection(section.id)}
              className={`flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-colors lg:w-full ${activeSection === section.id ? "bg-accent-purple/10 text-purple-800" : "text-ink-muted hover:bg-canvas hover:text-ink"}`}
            >
              <section.icon className="size-4 shrink-0" />
              <span>{section.label}</span>
            </button>
          ))}
        </nav>

        <div className="min-w-0">

      {activeSection === "company" && canReadCompany && <form
        onSubmit={onSubmit}
        className="rounded-card border border-border bg-card p-4 shadow-card sm:p-6"
      >
        <div className="mb-6 flex items-center gap-3">
          <span className="rounded-xl bg-accent-purple/15 p-2 text-purple-700">
            <Building2 className="size-5" />
          </span>
          <h2 className="font-semibold text-ink">Thông tin công ty</h2>
        </div>
        {companyError ? (
          <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
            Không thể tải cài đặt. Hãy kiểm tra quyền truy cập của tài khoản.
          </p>
        ) : (
          <div className="grid min-w-0 gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
            <div className="min-w-0 space-y-4">
              <div className="mx-auto flex w-full max-w-[264px] flex-col items-center rounded-2xl border border-dashed border-border bg-canvas/60 p-5">
                {logoPreview ? (
                  // logoPreview can be a FileReader data URL while the user is selecting a logo.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={logoPreview}
                    alt="Logo công ty"
                    className="size-28 rounded-2xl border border-border bg-card object-contain p-2"
                  />
                ) : (
                  <span className="flex size-28 items-center justify-center rounded-2xl bg-ink text-3xl font-semibold text-white">
                    {form.companyName.trim().charAt(0).toUpperCase() || "C"}
                  </span>
                )}
                <div className="mt-3 flex items-center justify-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-ink hover:bg-canvas">
                    <ImagePlus className="size-4" /> Tải logo
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      onChange={(event) => selectLogo(event.target.files?.[0])}
                    />
                  </label>
                  {logoPreview ? (
                    <button
                      type="button"
                      aria-label="Gỡ logo"
                      title="Gỡ logo"
                      className="inline-flex size-9 items-center justify-center rounded-xl border border-border bg-card text-ink-muted hover:bg-red-50 hover:text-red-600"
                      onClick={() => {
                        setLogoPreview(null);
                        setForm({ ...form, logo: undefined, removeLogo: true });
                      }}
                    >
                      <X className="size-4" />
                    </button>
                  ) : null}
                </div>
                {logoError ? <p className="mt-2 text-center text-xs text-red-600">{logoError}</p> : null}
              </div>
              <div className="mx-auto w-full max-w-[264px] space-y-3 rounded-2xl border border-border p-3">
                <div className="max-w-60">
                  <h3 className="text-sm font-semibold text-ink">Ảnh xem trước khi chia sẻ link</h3>
                  <p className="mt-1 text-xs text-ink-subtle">Tỉ lệ 120:63 · Tối đa 2MB</p>
                </div>
                {shareImagePreview ? (
                  // FileReader previews are data URLs; persisted images use a storage URL.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={shareImagePreview} alt="Ảnh xem trước khi chia sẻ" className="aspect-[120/63] w-full max-w-60 rounded-xl border border-border bg-canvas object-contain" />
                ) : (
                  <div className="flex aspect-[120/63] w-full max-w-60 items-center justify-center rounded-xl border border-dashed border-border bg-canvas text-sm text-ink-subtle">Chưa cài ảnh xem trước</div>
                )}
                <div className="flex items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-ink hover:bg-canvas">
                    <ImagePlus className="size-4" /> Tải ảnh chia sẻ
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(event) => selectShareImage(event.target.files?.[0])} />
                  </label>
                  {shareImagePreview ? (
                    <button type="button" aria-label="Gỡ ảnh chia sẻ" title="Gỡ ảnh chia sẻ" className="inline-flex size-9 items-center justify-center rounded-xl border border-border bg-card text-ink-muted hover:bg-red-50 hover:text-red-600" onClick={() => { setShareImagePreview(null); setForm({ ...form, shareImage: undefined, removeShareImage: true }); }}>
                      <X className="size-4" />
                    </button>
                  ) : null}
                </div>
                {shareImageError ? <p className="text-xs text-red-600">{shareImageError}</p> : null}
              </div>
            </div>
            <div className="grid min-w-0 gap-4 sm:grid-cols-2">
              <label className="space-y-1.5 sm:col-span-2">
                <span className="text-sm font-medium text-ink">
                  Tên công ty
                </span>
                <Input
                  value={form.companyName}
                  onChange={(e) =>
                    setForm({ ...form, companyName: e.target.value })
                  }
                  placeholder="Tên công ty"
                  maxLength={120}
                  disabled={isLoadingCompany}
                  required
                />
              </label>
              <label className="space-y-1.5">
                <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
                  <Languages className="size-4" /> Ngôn ngữ
                </span>
                <Select
                  value={form.locale}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      locale: e.target.value as UpdateCompanySetting["locale"],
                    })
                  }
                  disabled={isLoadingCompany}
                >
                  <option value="vi-VN">Tiếng Việt</option>
                  <option value="en-US">English</option>
                </Select>
              </label>
              <label className="space-y-1.5">
                <span className="text-sm font-medium text-ink">Tiền tệ</span>
                <Select
                  value={form.currency}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      currency: e.target
                        .value as UpdateCompanySetting["currency"],
                    })
                  }
                  disabled={isLoadingCompany}
                >
                  <option value="VND">Việt Nam đồng (VND)</option>
                  <option value="USD">US Dollar (USD)</option>
                </Select>
              </label>
              <label className="space-y-1.5">
                <span className="text-sm font-medium text-ink">
                  Ngày bắt đầu tuần
                </span>
                <Select
                  value={form.weekStartsOn}
                  onChange={(e) =>
                    setForm({ ...form, weekStartsOn: Number(e.target.value) })
                  }
                  disabled={isLoadingCompany}
                >
                  <option value={1}>Thứ Hai</option>
                  <option value={0}>Chủ Nhật</option>
                </Select>
              </label>
            </div>
          </div>
        )}
        <div className="mt-5 flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <Button
            type="submit"
            className="w-full sm:w-auto"
            disabled={
              !canUpdateCompany || isLoadingCompany || updateCompany.isPending || !!companyError
            }
          >
            <Save /> {updateCompany.isPending ? "Đang lưu…" : "Lưu"}
          </Button>
        </div>
        {updateCompany.isError && (
          <p className="mt-3 text-sm text-red-600">
            {(() => {
              const message = (updateCompany.error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message;
              return Array.isArray(message) ? message.join(", ") : message ?? "Không thể lưu cài đặt.";
            })()}
          </p>
        )}
        {updateCompany.isSuccess && (
          <p className="mt-3 text-sm text-emerald-700">
            Đã lưu cài đặt công ty.
          </p>
        )}
      </form>}

      {activeSection === "attendance" && (
        <ConfigurationTabs tabsToShow={["policy", "schedule"]} />
      )}

      {activeSection === "payroll" && (
        <div className="space-y-5">
          <PayrollSettingsPanel />
          <ConfigurationTabs tabsToShow={["payroll"]} />
        </div>
      )}

      {activeSection === "reward-penalty" && canViewRewardPenaltyReasons && (
        <RewardPenaltyReasonSettings />
      )}

      {activeSection === "integration" && (
        <ConfigurationTabs tabsToShow={["integration"]} />
      )}

      {activeSection === "storage" && (
        <StorageSettings canUpdate={hasPermission("storage:update")} isAdmin={isAdmin} />
      )}

      {activeSection === "notifications" && <NotificationSoundSettings />}

      {activeSection === "organization" && <EmployeeStructureSettings />}

      {activeSection === "roles" && <RolePermissionsSettings />}

      {activeSection === "security" && <SecurityAccessSettings />}

      {activeSection === "history" && canReadAudit && <section className="rounded-card border border-border bg-card p-4 shadow-card sm:p-6">
        <div className="mb-4 flex items-center gap-3">
          <span className="rounded-xl bg-canvas p-2 text-ink-muted">
            <History className="size-5" />
          </span>
          <div>
            <h2 className="font-semibold text-ink">Nhật ký kiểm toán</h2>
            <p className="text-sm text-ink-muted">
              Theo dõi thay đổi cấu hình và dữ liệu hệ thống.
            </p>
          </div>
        </div>
        <div className="mb-4 flex flex-wrap gap-3">
          <Select
            value={entity}
            onChange={(e) => setEntity(e.target.value)}
            className="w-full sm:w-52"
          >
            <option value="">Tất cả dữ liệu</option>
            <option value="CompanySetting">Cài đặt công ty</option>
            <option value="Attendance">Chấm công</option>
            <option value="Employee">Nhân viên</option>
          </Select>
          <Select
            value={action}
            onChange={(e) => setAction(e.target.value)}
            className="w-full sm:w-44"
          >
            <option value="">Tất cả thao tác</option>
            {[
              "CREATE",
              "UPDATE",
              "DELETE",
              "APPROVE",
              "REJECT",
              "LOGIN",
              "LOGOUT",
              "EXPORT",
            ].map((value) => (
              <option key={value} value={value}>
                {AUDIT_ACTION_LABEL[value]}
              </option>
            ))}
          </Select>
        </div>
        <DataTable
          tableId="audit-log"
          columns={columns}
          data={logs ?? []}
          loading={isLoadingLogs}
          searchPlaceholder="Tìm trong nhật ký…"
          emptyTitle="Chưa có nhật ký kiểm toán"
        />
      </section>}
        </div>
      </div>
    </div>
  );
}
