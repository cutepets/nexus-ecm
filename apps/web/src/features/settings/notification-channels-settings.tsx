"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  CheckCircle2,
  Eye,
  Info,
  Mail,
  Pencil,
  RotateCcw,
  Send,
  Trash2,
  XCircle,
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
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  type NotificationChannelSettingsDto,
  type NotificationTemplateDto,
  type PreviewNotificationTemplateResponse,
  type TestNotificationSmtpResponse,
  type UpdateNotificationChannelSettingsPayload,
  extractSettingsError,
  getSettingsErrorStatus,
  useNotificationChannelsSettings,
  usePreviewNotificationTemplate,
  useResetNotificationTemplate,
  useTestNotificationSmtp,
  useUpdateNotificationChannelsSettings,
  useUpdateNotificationTemplate,
} from "./api";
import {
  SettingsCard,
  SettingsField,
  SettingsSwitchRow,
  formatTimeHHMM,
  type RegisterSettingsForm,
} from "./ui";

type ActiveTab = "channels" | "templates";
type ActiveTemplateField = "title" | "body";

interface ChannelSettingsFormState {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  smtpHost: string;
  smtpPort: string;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPassword: string;
  clearSmtpPassword: boolean;
  fromName: string;
  fromEmail: string;
  replyToEmail: string;
}

interface TemplateDialogFormState {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  titleTemplate: string;
  bodyTemplate: string;
}

const DEFAULT_CHANNEL_FORM: ChannelSettingsFormState = {
  inAppEnabled: true,
  emailEnabled: false,
  smtpHost: "",
  smtpPort: "587",
  smtpSecure: false,
  smtpUser: "",
  smtpPassword: "",
  clearSmtpPassword: false,
  fromName: "",
  fromEmail: "",
  replyToEmail: "",
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const TEMPLATE_CATEGORY_META: Record<
  string,
  { label: string; tone: NonNullable<BadgeProps["tone"]> }
> = {
  APPROVALS: { label: "Phê duyệt", tone: "purple" },
  ATTENDANCE: { label: "Chấm công", tone: "cyan" },
  PAYROLL: { label: "Lương thưởng", tone: "mint" },
  SECURITY: { label: "Bảo mật", tone: "red" },
  SYSTEM: { label: "Hệ thống", tone: "neutral" },
};

function toChannelForm(
  data: NotificationChannelSettingsDto,
): ChannelSettingsFormState {
  return {
    inAppEnabled: data.inAppEnabled,
    emailEnabled: data.emailEnabled,
    smtpHost: data.smtpHost ?? "",
    smtpPort: String(data.smtpPort || 587),
    smtpSecure: data.smtpSecure,
    smtpUser: data.smtpUser ?? "",
    smtpPassword: "",
    clearSmtpPassword: false,
    fromName: data.fromName ?? "",
    fromEmail: data.fromEmail ?? "",
    replyToEmail: data.replyToEmail ?? "",
  };
}

function isChannelFormEqual(
  a: ChannelSettingsFormState,
  b: ChannelSettingsFormState,
): boolean {
  return (
    a.inAppEnabled === b.inAppEnabled &&
    a.emailEnabled === b.emailEnabled &&
    a.smtpHost === b.smtpHost &&
    a.smtpPort === b.smtpPort &&
    a.smtpSecure === b.smtpSecure &&
    a.smtpUser === b.smtpUser &&
    a.smtpPassword === b.smtpPassword &&
    a.clearSmtpPassword === b.clearSmtpPassword &&
    a.fromName === b.fromName &&
    a.fromEmail === b.fromEmail &&
    a.replyToEmail === b.replyToEmail
  );
}

function validateChannelForm(
  form: ChannelSettingsFormState,
):
  | { ok: true; payload: UpdateNotificationChannelSettingsPayload }
  | { ok: false; error: string } {
  const smtpHost = form.smtpHost.trim();
  const smtpPortRaw = form.smtpPort.trim();
  const smtpUser = form.smtpUser.trim();
  const fromName = form.fromName.trim();
  const fromEmail = form.fromEmail.trim();
  const replyToEmail = form.replyToEmail.trim();

  if (smtpHost && /[\s\r\n\0]/.test(smtpHost)) {
    return {
      ok: false,
      error: "Địa chỉ máy chủ SMTP không được chứa khoảng trắng.",
    };
  }

  const smtpPort = Number(smtpPortRaw);
  if (
    !smtpPortRaw ||
    !Number.isInteger(smtpPort) ||
    smtpPort < 1 ||
    smtpPort > 65535
  ) {
    return {
      ok: false,
      error: "Cổng SMTP phải là số nguyên từ 1 đến 65535.",
    };
  }

  if (fromEmail && !EMAIL_REGEX.test(fromEmail)) {
    return {
      ok: false,
      error: "Email người gửi không đúng định dạng.",
    };
  }

  if (replyToEmail && !EMAIL_REGEX.test(replyToEmail)) {
    return {
      ok: false,
      error: "Email nhận phản hồi không đúng định dạng.",
    };
  }

  if (form.emailEnabled && (!smtpHost || !fromEmail)) {
    return {
      ok: false,
      error:
        "Vui lòng nhập Máy chủ SMTP và Email người gửi trước khi bật kênh Email.",
    };
  }

  const payload: UpdateNotificationChannelSettingsPayload = {
    inAppEnabled: form.inAppEnabled,
    emailEnabled: form.emailEnabled,
    smtpHost: smtpHost || null,
    smtpPort,
    smtpSecure: form.smtpSecure,
    smtpUser: smtpUser || null,
    fromName: fromName || null,
    fromEmail: fromEmail || null,
    replyToEmail: replyToEmail || null,
  };

  if (form.clearSmtpPassword) {
    payload.clearSmtpPassword = true;
  } else if (form.smtpPassword.length > 0) {
    payload.smtpPassword = form.smtpPassword;
  }

  return { ok: true, payload };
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

function getCategoryMeta(category: string) {
  return (
    TEMPLATE_CATEGORY_META[category] ?? {
      label: category,
      tone: "neutral" as const,
    }
  );
}

function toTemplateDialogForm(
  template: NotificationTemplateDto,
): TemplateDialogFormState {
  return {
    inAppEnabled: template.inAppEnabled,
    emailEnabled: template.emailEnabled,
    titleTemplate: template.titleTemplate,
    bodyTemplate: template.bodyTemplate,
  };
}

export function NotificationChannelsSettingsSection({
  canRead,
  canUpdate,
  registerForm,
}: {
  canRead: boolean;
  canUpdate: boolean;
  registerForm: RegisterSettingsForm;
}) {
  const settingsQuery = useNotificationChannelsSettings(canRead);
  const updateChannels = useUpdateNotificationChannelsSettings();
  const testSmtp = useTestNotificationSmtp();
  const previewTemplate = usePreviewNotificationTemplate();
  const updateTemplate = useUpdateNotificationTemplate();
  const resetTemplate = useResetNotificationTemplate();

  const [activeTab, setActiveTab] = useState<ActiveTab>("channels");

  // Tab 1: Kênh & SMTP state
  const [form, setForm] =
    useState<ChannelSettingsFormState>(DEFAULT_CHANNEL_FORM);
  const [savedForm, setSavedForm] =
    useState<ChannelSettingsFormState>(DEFAULT_CHANNEL_FORM);
  const [validationError, setValidationError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  // Card 3: Kiểm thử SMTP state
  const [testEmail, setTestEmail] = useState("");
  const [testEmailError, setTestEmailError] = useState("");
  const [latestTestResult, setLatestTestResult] =
    useState<TestNotificationSmtpResponse | null>(null);

  // Tab 2: Template dialog state
  const [selectedTemplate, setSelectedTemplate] =
    useState<NotificationTemplateDto | null>(null);
  const [templateForm, setTemplateForm] = useState<TemplateDialogFormState>({
    inAppEnabled: true,
    emailEnabled: false,
    titleTemplate: "",
    bodyTemplate: "",
  });
  const [templateError, setTemplateError] = useState("");
  const [previewResult, setPreviewResult] =
    useState<PreviewNotificationTemplateResponse | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const lastFocusedFieldRef = useRef<ActiveTemplateField>("body");
  const titleInputRef = useRef<HTMLInputElement>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement>(null);

  const isChannelsDirty = useMemo(
    () => !isChannelFormEqual(form, savedForm),
    [form, savedForm],
  );

  const formRef = useRef(form);
  formRef.current = form;
  const isChannelsDirtyRef = useRef(isChannelsDirty);
  isChannelsDirtyRef.current = isChannelsDirty;
  const hasHydratedChannelsRef = useRef(false);

  useEffect(() => {
    const serverSettings = settingsQuery.data?.settings;
    if (!serverSettings) return;
    if (hasHydratedChannelsRef.current && isChannelsDirtyRef.current) {
      return;
    }
    const next = toChannelForm(serverSettings);
    setForm(next);
    setSavedForm(next);
    setValidationError("");
    setSavedAt(formatTimeHHMM(serverSettings.updatedAt));
    hasHydratedChannelsRef.current = true;
  }, [settingsQuery.data?.settings]);

  const isForbidden = getSettingsErrorStatus(settingsQuery.error) === 403;
  const isError = settingsQuery.isError && !isForbidden;

  const handleSaveChannels = useCallback(() => {
    if (!canUpdate || settingsQuery.isLoading || updateChannels.isPending) {
      return;
    }
    const check = validateChannelForm(formRef.current);
    if (!check.ok) {
      setValidationError(check.error);
      toast.error(check.error);
      return;
    }

    setValidationError("");
    updateChannels.mutate(check.payload, {
      onSuccess: (updated) => {
        const next = toChannelForm(updated);
        setForm(next);
        setSavedForm(next);
        setSavedAt(formatTimeHHMM(new Date()));
        toast.success("Đã lưu cấu hình kênh thông báo & SMTP.");
      },
      onError: (error) => {
        const msg = extractSettingsError(
          error,
          "Không thể lưu cấu hình kênh thông báo.",
        );
        setValidationError(msg);
        toast.error(msg);
      },
    });
  }, [canUpdate, settingsQuery.isLoading, updateChannels]);

  const handleResetChannels = useCallback(() => {
    setForm(savedForm);
    setValidationError("");
  }, [savedForm]);

  useEffect(() => {
    registerForm({
      hasSaveBar:
        canUpdate &&
        !isError &&
        !isForbidden &&
        (activeTab === "channels" || isChannelsDirty),
      isDirty: canUpdate && isChannelsDirty,
      isSaving: updateChannels.isPending,
      savedAt,
      save: handleSaveChannels,
      reset: handleResetChannels,
    });
  }, [
    activeTab,
    canUpdate,
    handleResetChannels,
    handleSaveChannels,
    isChannelsDirty,
    isError,
    isForbidden,
    registerForm,
    savedAt,
    updateChannels.isPending,
  ]);

  const sortedTemplates = useMemo(
    () =>
      [...(settingsQuery.data?.templates ?? [])].sort((a, b) =>
        a.sortOrder !== b.sortOrder
          ? a.sortOrder - b.sortOrder
          : a.name.localeCompare(b.name, "vi"),
      ),
    [settingsQuery.data?.templates],
  );

  const dialogVariables = useMemo(() => {
    if (!selectedTemplate) return [];
    return Array.from(
      new Set([...selectedTemplate.availableVariables, "companyName"]),
    );
  }, [selectedTemplate]);

  if (isForbidden || isError) {
    return (
      <div className="rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
        Không thể tải cấu hình kênh & mẫu thông báo. Hãy kiểm tra quyền truy cập
        của tài khoản.
      </div>
    );
  }

  const serverSettings = settingsQuery.data?.settings;
  const hasSmtpPassword = Boolean(serverSettings?.hasSmtpPassword);
  const smtpConfigured = Boolean(serverSettings?.smtpConfigured);
  const disabled = !canUpdate || settingsQuery.isLoading;

  const updateChannelField = (patch: Partial<ChannelSettingsFormState>) => {
    setValidationError("");
    setForm((prev) => ({ ...prev, ...patch }));
  };

  const handleSendTestEmail = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canUpdate || testSmtp.isPending) return;

    const trimmedEmail = testEmail.trim();
    if (!trimmedEmail || !EMAIL_REGEX.test(trimmedEmail)) {
      const msg = "Vui lòng nhập email nhận thử hợp lệ.";
      setTestEmailError(msg);
      toast.error(msg);
      return;
    }

    setTestEmailError("");
    testSmtp.mutate(
      { toEmail: trimmedEmail },
      {
        onSuccess: (res) => {
          setLatestTestResult(res);
          if (res.success) {
            toast.success(res.message || "Đã gửi email kiểm thử thành công.");
          } else {
            toast.error(res.message || "Gửi email kiểm thử thất bại.");
          }
        },
        onError: (error) => {
          const msg = extractSettingsError(
            error,
            "Không thể gửi email kiểm thử SMTP.",
          );
          setTestEmailError(msg);
          toast.error(msg);
        },
      },
    );
  };

  const openTemplateDialog = (template: NotificationTemplateDto) => {
    setSelectedTemplate(template);
    setTemplateForm(toTemplateDialogForm(template));
    setTemplateError("");
    setPreviewResult(null);
    setConfirmResetOpen(false);
    lastFocusedFieldRef.current = "body";
  };

  const closeTemplateDialog = () => {
    if (updateTemplate.isPending || resetTemplate.isPending) return;
    setSelectedTemplate(null);
    setTemplateError("");
    setPreviewResult(null);
    setConfirmResetOpen(false);
  };

  const handleInsertVariable = (varName: string) => {
    if (!canUpdate) return;
    const token = `{{${varName}}}`;
    const targetField = lastFocusedFieldRef.current;

    if (targetField === "title") {
      const el = titleInputRef.current;
      const current = templateForm.titleTemplate;
      const start = el?.selectionStart ?? current.length;
      const end = el?.selectionEnd ?? current.length;
      const nextValue = `${current.slice(0, start)}${token}${current.slice(end)}`;
      setTemplateError("");
      setTemplateForm((prev) => ({ ...prev, titleTemplate: nextValue }));
      window.requestAnimationFrame(() => {
        if (!el) return;
        el.focus();
        const cursor = start + token.length;
        el.setSelectionRange(cursor, cursor);
      });
      return;
    }

    const el = bodyTextareaRef.current;
    const current = templateForm.bodyTemplate;
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const nextValue = `${current.slice(0, start)}${token}${current.slice(end)}`;
    setTemplateError("");
    setTemplateForm((prev) => ({ ...prev, bodyTemplate: nextValue }));
    window.requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      const cursor = start + token.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const handlePreviewTemplate = () => {
    if (!selectedTemplate || previewTemplate.isPending) return;
    setTemplateError("");
    previewTemplate.mutate(
      {
        eventKey: selectedTemplate.eventKey,
        titleTemplate: templateForm.titleTemplate,
        bodyTemplate: templateForm.bodyTemplate,
      },
      {
        onSuccess: (res) => {
          setPreviewResult(res);
        },
        onError: (error) => {
          const msg = extractSettingsError(
            error,
            "Không thể tạo bản xem trước cho mẫu thông báo.",
          );
          setTemplateError(msg);
          toast.error(msg);
        },
      },
    );
  };

  const handleSaveTemplate = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedTemplate || !canUpdate || updateTemplate.isPending) return;

    const trimmedTitle = templateForm.titleTemplate.trim();
    const trimmedBody = templateForm.bodyTemplate.trim();

    if (!trimmedTitle) {
      setTemplateError("Tiêu đề mẫu không được để trống.");
      return;
    }
    if (trimmedTitle.length > 250) {
      setTemplateError("Tiêu đề mẫu tối đa 250 ký tự.");
      return;
    }
    if (!trimmedBody) {
      setTemplateError("Nội dung mẫu không được để trống.");
      return;
    }
    if (trimmedBody.length > 4000) {
      setTemplateError("Nội dung mẫu tối đa 4000 ký tự.");
      return;
    }

    setTemplateError("");
    updateTemplate.mutate(
      {
        eventKey: selectedTemplate.eventKey,
        payload: {
          inAppEnabled: templateForm.inAppEnabled,
          emailEnabled: templateForm.emailEnabled,
          titleTemplate: trimmedTitle,
          bodyTemplate: trimmedBody,
        },
      },
      {
        onSuccess: () => {
          toast.success(`Đã lưu mẫu "${selectedTemplate.name}".`);
          setSelectedTemplate(null);
          setPreviewResult(null);
          setConfirmResetOpen(false);
        },
        onError: (error) => {
          const msg = extractSettingsError(
            error,
            "Không thể lưu mẫu thông báo.",
          );
          setTemplateError(msg);
          toast.error(msg);
        },
      },
    );
  };

  const handleConfirmResetTemplate = () => {
    if (!selectedTemplate || !canUpdate || resetTemplate.isPending) return;
    setTemplateError("");
    resetTemplate.mutate(selectedTemplate.eventKey, {
      onSuccess: (restored) => {
        setSelectedTemplate(restored);
        setTemplateForm(toTemplateDialogForm(restored));
        setPreviewResult(null);
        setConfirmResetOpen(false);
        toast.success(`Đã khôi phục mặc định cho "${restored.name}".`);
      },
      onError: (error) => {
        const msg = extractSettingsError(
          error,
          "Không thể khôi phục mẫu mặc định.",
        );
        setTemplateError(msg);
        toast.error(msg);
      },
    });
  };

  const effectiveTestAt =
    latestTestResult?.testedAt ?? serverSettings?.lastTestedAt ?? null;
  const effectiveTestSuccess =
    latestTestResult !== null
      ? latestTestResult.success
      : (serverSettings?.lastTestSuccess ?? null);
  const effectiveTestMessage =
    latestTestResult?.message ?? serverSettings?.lastTestMessage ?? null;

  return (
    <div className="space-y-4">
      {/* Ghi chú 1 dòng về âm thanh thông báo cá nhân */}
      <div className="flex items-center gap-2 rounded-xl border border-cyan-200 bg-accent-cyan/15 px-3.5 py-2 text-xs text-cyan-950 sm:text-sm">
        <Info className="size-4 shrink-0 text-cyan-700" aria-hidden="true" />
        <span>
          Âm thanh thông báo cá nhân được tùy chỉnh tại{" "}
          <strong>menu ô hồ sơ góc trên bên phải</strong>.
        </span>
      </div>

      {/* 2 tab gọn: Kênh & SMTP | Mẫu thông báo */}
      <div
        role="tablist"
        aria-label="Phân mục kênh và mẫu thông báo"
        className="inline-flex w-full gap-1 rounded-xl border border-border bg-canvas p-1 sm:w-auto"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "channels"}
          onClick={() => setActiveTab("channels")}
          className={cn(
            "inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors sm:flex-initial",
            activeTab === "channels"
              ? "bg-card text-ink shadow-sm"
              : "text-ink-muted hover:text-ink",
          )}
        >
          <span>Kênh & SMTP</span>
          {canUpdate && isChannelsDirty ? (
            <span
              title="Có thay đổi chưa lưu"
              className="size-2 shrink-0 rounded-full bg-amber-500"
            />
          ) : null}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "templates"}
          onClick={() => setActiveTab("templates")}
          className={cn(
            "inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors sm:flex-initial",
            activeTab === "templates"
              ? "bg-card text-ink shadow-sm"
              : "text-ink-muted hover:text-ink",
          )}
        >
          <span>Mẫu thông báo</span>
          <span
            className={cn(
              "rounded-full px-1.5 py-0.5 text-[11px] tabular-nums",
              activeTab === "templates"
                ? "bg-canvas text-ink"
                : "bg-card/70 text-ink-muted",
            )}
          >
            {sortedTemplates.length}
          </span>
        </button>
      </div>

      {activeTab === "channels" ? (
        <div className="space-y-4">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              handleSaveChannels();
            }}
            className="space-y-4"
          >
            {validationError ? (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
              >
                {validationError}
              </div>
            ) : null}

            <fieldset disabled={disabled} className="min-w-0 space-y-4">
              {/* Card 1 — Kênh thông báo toàn hệ thống */}
              <SettingsCard
                title="Kênh thông báo toàn hệ thống"
                subtitle="Bật hoặc tắt các kênh phát thông báo chung trước khi áp dụng cấu hình theo từng sự kiện."
              >
                <div className="space-y-3">
                  <SettingsSwitchRow
                    label="Trong ứng dụng"
                    description="Hiển thị thông báo trực tiếp tại biểu tượng chuông trên thanh điều hướng."
                    checked={form.inAppEnabled}
                    disabled={disabled}
                    onCheckedChange={(next) =>
                      updateChannelField({ inAppEnabled: next })
                    }
                  />
                  <SettingsSwitchRow
                    label="Email"
                    description="Gửi email tự động qua máy chủ SMTP cho các sự kiện đã bật kênh Email."
                    checked={form.emailEnabled}
                    disabled={disabled}
                    badge={
                      smtpConfigured ? (
                        <Badge tone="mint">SMTP sẵn sàng</Badge>
                      ) : (
                        <Badge tone="neutral">Chưa cấu hình SMTP</Badge>
                      )
                    }
                    onCheckedChange={(next) =>
                      updateChannelField({ emailEnabled: next })
                    }
                  />
                </div>
              </SettingsCard>

              {/* Card 2 — Cấu hình máy chủ SMTP */}
              <SettingsCard
                title="Cấu hình máy chủ SMTP"
                subtitle="Mật khẩu SMTP được mã hóa lưu trữ một chiều trên máy chủ và không hiển thị lại."
              >
                <div className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-3">
                    <SettingsField
                      label="Máy chủ SMTP"
                      hint="Ví dụ: smtp.gmail.com hoặc mail.congty.vn"
                      className="sm:col-span-2"
                    >
                      <Input
                        type="text"
                        maxLength={180}
                        placeholder="smtp.gmail.com"
                        value={form.smtpHost}
                        onChange={(event) =>
                          updateChannelField({ smtpHost: event.target.value })
                        }
                      />
                    </SettingsField>

                    <SettingsField
                      label="Cổng SMTP"
                      hint="Từ 1 đến 65535 (mặc định 587)."
                    >
                      <Input
                        type="number"
                        min={1}
                        max={65535}
                        step={1}
                        placeholder="587"
                        value={form.smtpPort}
                        onChange={(event) =>
                          updateChannelField({ smtpPort: event.target.value })
                        }
                      />
                    </SettingsField>
                  </div>

                  <SettingsSwitchRow
                    label="SSL / TLS"
                    description="Bật nếu dùng kết nối bảo mật trực tiếp (cổng 465); tắt nếu máy chủ dùng STARTTLS (cổng 587)."
                    checked={form.smtpSecure}
                    disabled={disabled}
                    onCheckedChange={(next) =>
                      updateChannelField({ smtpSecure: next })
                    }
                  />

                  <div className="grid gap-4 sm:grid-cols-2">
                    <SettingsField
                      label="Tài khoản SMTP"
                      hint="Để trống nếu máy chủ SMTP không yêu cầu xác thực."
                    >
                      <Input
                        type="text"
                        maxLength={180}
                        autoComplete="off"
                        placeholder="no-reply@congty.vn"
                        value={form.smtpUser}
                        onChange={(event) =>
                          updateChannelField({ smtpUser: event.target.value })
                        }
                      />
                    </SettingsField>

                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-medium text-ink">
                          Mật khẩu SMTP
                        </span>
                        <div className="flex items-center gap-1.5">
                          {hasSmtpPassword && !form.clearSmtpPassword ? (
                            <Badge tone="mint">Đã lưu mật khẩu</Badge>
                          ) : null}
                          {form.clearSmtpPassword ? (
                            <Badge tone="amber">Sẽ xóa mật khẩu</Badge>
                          ) : null}
                          {hasSmtpPassword && canUpdate ? (
                            form.clearSmtpPassword ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-6 px-2 text-xs"
                                onClick={() =>
                                  updateChannelField({
                                    clearSmtpPassword: false,
                                  })
                                }
                              >
                                Giữ mật khẩu
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-6 px-2 text-xs text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                onClick={() =>
                                  updateChannelField({
                                    smtpPassword: "",
                                    clearSmtpPassword: true,
                                  })
                                }
                              >
                                <Trash2 className="size-3" /> Xóa mật khẩu
                              </Button>
                            )
                          ) : null}
                        </div>
                      </div>
                      <Input
                        type="password"
                        maxLength={500}
                        autoComplete="new-password"
                        aria-label="Mật khẩu SMTP"
                        placeholder={
                          hasSmtpPassword && !form.clearSmtpPassword
                            ? "Để trống để giữ nguyên mật khẩu"
                            : "Nhập mật khẩu SMTP"
                        }
                        value={form.smtpPassword}
                        onChange={(event) =>
                          updateChannelField({
                            smtpPassword: event.target.value,
                            clearSmtpPassword: false,
                          })
                        }
                      />
                      <span className="block text-xs text-ink-subtle">
                        Chỉ nhập khi cần đặt mới hoặc thay đổi mật khẩu ứng
                        dụng.
                      </span>
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <SettingsField
                      label="Tên người gửi"
                      hint="Tên hiển thị ở hộp thư người nhận."
                    >
                      <Input
                        type="text"
                        maxLength={120}
                        placeholder="Nexus HR"
                        value={form.fromName}
                        onChange={(event) =>
                          updateChannelField({ fromName: event.target.value })
                        }
                      />
                    </SettingsField>

                    <SettingsField
                      label="Email người gửi"
                      hint="Bắt buộc khi bật kênh Email."
                    >
                      <Input
                        type="email"
                        maxLength={180}
                        placeholder="no-reply@congty.vn"
                        value={form.fromEmail}
                        onChange={(event) =>
                          updateChannelField({ fromEmail: event.target.value })
                        }
                      />
                    </SettingsField>

                    <SettingsField
                      label="Email nhận phản hồi"
                      hint="Tùy chọn (Reply-To)."
                    >
                      <Input
                        type="email"
                        maxLength={180}
                        placeholder="hr@congty.vn"
                        value={form.replyToEmail}
                        onChange={(event) =>
                          updateChannelField({
                            replyToEmail: event.target.value,
                          })
                        }
                      />
                    </SettingsField>
                  </div>
                </div>
              </SettingsCard>
            </fieldset>
          </form>

          {/* Card 3 — Kiểm thử gửi Email */}
          <SettingsCard
            title="Kiểm thử gửi Email"
            subtitle="Gửi một email kiểm tra bằng cấu hình SMTP đã lưu để xác nhận kết nối."
          >
            <div className="space-y-4">
              {/* Trạng thái lần kiểm thử gần nhất (hiện cho cả chỉ đọc) */}
              <div className="rounded-xl border border-border/80 bg-canvas/50 px-3.5 py-3 text-sm">
                {effectiveTestAt ? (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {effectiveTestSuccess ? (
                          <CheckCircle2
                            className="size-4 shrink-0 text-emerald-600"
                            aria-hidden="true"
                          />
                        ) : (
                          <XCircle
                            className="size-4 shrink-0 text-rose-600"
                            aria-hidden="true"
                          />
                        )}
                        <span className="font-medium text-ink">
                          Lần kiểm thử gần nhất
                        </span>
                        <Badge tone={effectiveTestSuccess ? "mint" : "red"}>
                          {effectiveTestSuccess ? "Thành công" : "Thất bại"}
                        </Badge>
                      </div>
                      <span className="text-xs tabular-nums text-ink-muted">
                        {formatDateTimeVi(effectiveTestAt)}
                      </span>
                    </div>
                    {effectiveTestMessage ? (
                      <p className="text-xs text-ink-muted">
                        {effectiveTestMessage}
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-xs text-ink-muted sm:text-sm">
                    Chưa có lịch sử kiểm thử gửi Email nào.
                  </p>
                )}
              </div>

              {canUpdate ? (
                <form onSubmit={handleSendTestEmail} className="space-y-3">
                  {isChannelsDirty ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2 text-xs text-amber-900">
                      Bạn đang có thay đổi SMTP chưa lưu. Hãy bấm{" "}
                      <strong>Lưu</strong> trước khi gửi thử để dùng cấu hình
                      mới.
                    </div>
                  ) : null}

                  {!smtpConfigured ? (
                    <p className="text-xs text-ink-muted">
                      Cần nhập và lưu <strong>Máy chủ SMTP</strong> cùng{" "}
                      <strong>Email người gửi</strong> trước khi gửi thử.
                    </p>
                  ) : null}

                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
                    <SettingsField label="Email nhận thử" className="flex-1">
                      <Input
                        type="email"
                        maxLength={180}
                        placeholder="admin@congty.vn"
                        value={testEmail}
                        disabled={testSmtp.isPending}
                        onChange={(event) => {
                          setTestEmailError("");
                          setTestEmail(event.target.value);
                        }}
                      />
                    </SettingsField>
                    <Button
                      type="submit"
                      variant="secondary"
                      disabled={
                        testSmtp.isPending ||
                        !smtpConfigured ||
                        !testEmail.trim()
                      }
                      className="sm:mb-0.5"
                    >
                      <Send className="size-4" />
                      {testSmtp.isPending ? "Đang gửi…" : "Gửi thử"}
                    </Button>
                  </div>

                  {testEmailError ? (
                    <p role="alert" className="text-xs text-red-600">
                      {testEmailError}
                    </p>
                  ) : null}
                </form>
              ) : null}
            </div>
          </SettingsCard>
        </div>
      ) : (
        /* Tab 2 — Mẫu thông báo */
        <SettingsCard
          title="Mẫu thông báo theo sự kiện"
          subtitle="Tùy chỉnh tiêu đề, nội dung và kênh gửi cho 6 sự kiện chuẩn của hệ thống."
        >
          {settingsQuery.isLoading ? (
            <p className="text-sm text-ink-muted">Đang tải danh sách mẫu…</p>
          ) : sortedTemplates.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-ink-muted">
              Chưa có mẫu thông báo nào.
            </p>
          ) : (
            <div className="space-y-2.5">
              {sortedTemplates.map((template) => {
                const categoryMeta = getCategoryMeta(template.category);
                return (
                  <div
                    key={template.eventKey}
                    className="flex flex-col gap-3 rounded-xl border border-border bg-canvas/40 p-3.5 transition-colors hover:bg-canvas/70 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-ink">
                          {template.name}
                        </span>
                        <Badge tone={categoryMeta.tone}>
                          {categoryMeta.label}
                        </Badge>
                        {template.isCustomized ? (
                          <Badge tone="amber">Đã tùy chỉnh</Badge>
                        ) : null}
                      </div>

                      <p className="text-xs text-ink-muted sm:text-sm">
                        {template.description}
                      </p>

                      <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium",
                            template.inAppEnabled
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                              : "border-border bg-card text-ink-subtle",
                          )}
                        >
                          <Bell className="size-3" aria-hidden="true" />
                          Trong ứng dụng: {template.inAppEnabled ? "Bật" : "Tắt"}
                        </span>

                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium",
                            template.emailEnabled
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                              : "border-border bg-card text-ink-subtle",
                          )}
                        >
                          <Mail className="size-3" aria-hidden="true" />
                          Email: {template.emailEnabled ? "Bật" : "Tắt"}
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 justify-end">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => openTemplateDialog(template)}
                      >
                        {canUpdate ? (
                          <>
                            <Pencil className="size-3.5" /> Sửa
                          </>
                        ) : (
                          <>
                            <Eye className="size-3.5" /> Xem
                          </>
                        )}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SettingsCard>
      )}

      {/* Dialog Chi tiết / Chỉnh sửa 1 mẫu thông báo */}
      <Dialog
        open={Boolean(selectedTemplate)}
        onOpenChange={(open) => {
          if (!open) closeTemplateDialog();
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto p-5 sm:p-6">
          {selectedTemplate ? (
            <>
              <div className="flex flex-wrap items-center gap-2 pr-6">
                <DialogTitle>{selectedTemplate.name}</DialogTitle>
                <Badge tone={getCategoryMeta(selectedTemplate.category).tone}>
                  {getCategoryMeta(selectedTemplate.category).label}
                </Badge>
                {selectedTemplate.isCustomized ? (
                  <Badge tone="amber">Đã tùy chỉnh</Badge>
                ) : null}
              </div>
              <DialogDescription>
                {selectedTemplate.description}
              </DialogDescription>

              <form onSubmit={handleSaveTemplate} className="mt-4 space-y-4">
                {templateError ? (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
                  >
                    {templateError}
                  </div>
                ) : null}

                {/* Công tắc kênh cho mẫu */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <SettingsSwitchRow
                    label="Gửi trong ứng dụng"
                    checked={templateForm.inAppEnabled}
                    disabled={!canUpdate || updateTemplate.isPending}
                    onCheckedChange={(next) =>
                      setTemplateForm((prev) => ({
                        ...prev,
                        inAppEnabled: next,
                      }))
                    }
                  />
                  <SettingsSwitchRow
                    label="Gửi qua Email"
                    description={
                      !form.emailEnabled
                        ? "Kênh Email toàn hệ thống hiện đang tắt."
                        : undefined
                    }
                    checked={templateForm.emailEnabled}
                    disabled={!canUpdate || updateTemplate.isPending}
                    onCheckedChange={(next) =>
                      setTemplateForm((prev) => ({
                        ...prev,
                        emailEnabled: next,
                      }))
                    }
                  />
                </div>

                {/* Chip biến hợp lệ */}
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-ink-muted">
                    {canUpdate
                      ? "Biến hợp lệ (bấm để chèn vào ô đang chọn):"
                      : "Biến hỗ trợ trong mẫu này:"}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {dialogVariables.map((varName) =>
                      canUpdate ? (
                        <button
                          key={varName}
                          type="button"
                          onClick={() => handleInsertVariable(varName)}
                          className="rounded-lg border border-border bg-canvas px-2 py-1 font-mono text-xs text-ink transition-colors hover:border-accent-purple hover:bg-accent-purple/10 hover:text-purple-800"
                        >
                          {`{{${varName}}}`}
                        </button>
                      ) : (
                        <span
                          key={varName}
                          className="rounded-lg border border-border bg-canvas px-2 py-1 font-mono text-xs text-ink-muted"
                        >
                          {`{{${varName}}}`}
                        </span>
                      ),
                    )}
                  </div>
                </div>

                {/* Tiêu đề & Nội dung mẫu */}
                <SettingsField
                  label="Tiêu đề mẫu"
                  hint={`${templateForm.titleTemplate.length}/250 ký tự`}
                >
                  <Input
                    ref={titleInputRef}
                    type="text"
                    maxLength={250}
                    disabled={!canUpdate || updateTemplate.isPending}
                    value={templateForm.titleTemplate}
                    onFocus={() => {
                      lastFocusedFieldRef.current = "title";
                    }}
                    onChange={(event) => {
                      setTemplateError("");
                      setTemplateForm((prev) => ({
                        ...prev,
                        titleTemplate: event.target.value,
                      }));
                    }}
                  />
                </SettingsField>

                <SettingsField
                  label="Nội dung mẫu"
                  hint={`${templateForm.bodyTemplate.length}/4000 ký tự`}
                >
                  <Textarea
                    ref={bodyTextareaRef}
                    rows={5}
                    maxLength={4000}
                    disabled={!canUpdate || updateTemplate.isPending}
                    value={templateForm.bodyTemplate}
                    onFocus={() => {
                      lastFocusedFieldRef.current = "body";
                    }}
                    onChange={(event) => {
                      setTemplateError("");
                      setTemplateForm((prev) => ({
                        ...prev,
                        bodyTemplate: event.target.value,
                      }));
                    }}
                  />
                </SettingsField>

                {/* Khung xem trước */}
                {previewResult ? (
                  <div className="space-y-2 rounded-xl border border-purple-200 bg-accent-purple/5 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wide text-purple-800">
                        Xem trước với dữ liệu mẫu
                      </span>
                      {previewResult.variablesUsed.length > 0 ? (
                        <span className="text-[11px] text-ink-muted">
                          {previewResult.variablesUsed.length} biến đã thay thế
                        </span>
                      ) : null}
                    </div>
                    <p className="text-sm font-semibold text-ink">
                      {previewResult.renderedTitle}
                    </p>
                    <p className="whitespace-pre-wrap text-sm text-ink-muted">
                      {previewResult.renderedBody}
                    </p>
                  </div>
                ) : null}

                {/* Xác nhận khôi phục mặc định */}
                {canUpdate && confirmResetOpen ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950">
                    <span>
                      Khôi phục mẫu về tiêu đề, nội dung và kênh mặc định?
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={resetTemplate.isPending}
                        onClick={() => setConfirmResetOpen(false)}
                      >
                        Hủy
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        disabled={resetTemplate.isPending}
                        onClick={handleConfirmResetTemplate}
                      >
                        {resetTemplate.isPending ? "Đang đặt…" : "Khôi phục"}
                      </Button>
                    </div>
                  </div>
                ) : null}

                {/* Thanh nút hành động */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                  <div className="flex items-center gap-2">
                    {canUpdate ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={
                          resetTemplate.isPending || updateTemplate.isPending
                        }
                        onClick={() => setConfirmResetOpen(true)}
                      >
                        <RotateCcw className="size-3.5" /> Mặc định
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={previewTemplate.isPending}
                      onClick={handlePreviewTemplate}
                    >
                      <Eye className="size-3.5" />
                      {previewTemplate.isPending ? "Đang tải…" : "Xem trước"}
                    </Button>
                  </div>

                  <div className="flex items-center gap-2">
                    {canUpdate ? (
                      <>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={
                            updateTemplate.isPending || resetTemplate.isPending
                          }
                          onClick={closeTemplateDialog}
                        >
                          Hủy
                        </Button>
                        <Button
                          type="submit"
                          size="sm"
                          disabled={
                            updateTemplate.isPending || resetTemplate.isPending
                          }
                        >
                          {updateTemplate.isPending ? "Đang lưu…" : "Lưu"}
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={closeTemplateDialog}
                      >
                        Đóng
                      </Button>
                    )}
                  </div>
                </div>
              </form>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
