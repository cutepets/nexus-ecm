"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
  Check,
  Copy,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Webhook,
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
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  INTEGRATION_API_KEY_SCOPES,
  INTEGRATION_WEBHOOK_EVENTS,
  type CreatedIntegrationApiKeyResponse,
  type CreatedIntegrationWebhookResponse,
  type IntegrationApiKeyDto,
  type IntegrationApiKeyScope,
  type IntegrationKpiFieldDto,
  type IntegrationSettingsResponse,
  type IntegrationWebhookDeliveryDto,
  type IntegrationWebhookDeliveryFilterStatus,
  type IntegrationWebhookSubscriptionDto,
  type UpdateIntegrationSettingsPayload,
  extractSettingsError,
  getSettingsErrorStatus,
  useCreateIntegrationApiKey,
  useCreateIntegrationKpiField,
  useCreateIntegrationWebhook,
  useDeleteIntegrationKpiField,
  useDeleteIntegrationWebhook,
  useIntegrationApiKeys,
  useIntegrationKpiFields,
  useIntegrationSettings,
  useIntegrationWebhookCatalog,
  useIntegrationWebhookDeliveries,
  useIntegrationWebhooks,
  useReplayWebhookDelivery,
  useRevokeIntegrationApiKey,
  useUpdateIntegrationSettings,
  useUpdateIntegrationWebhook,
} from "./api";
import {
  SettingsCard,
  SettingsField,
  SettingsSwitchRow,
  formatTimeHHMM,
  type RegisterSettingsForm,
} from "./ui";

type IntegrationTab = "general" | "api-keys" | "webhooks" | "kpi-fields";

interface GeneralSettingsFormState {
  integrationApiEnabled: boolean;
  allowedOriginsText: string;
  trustedWebOriginsText: string;
}

const DEFAULT_GENERAL_FORM: GeneralSettingsFormState = {
  integrationApiEnabled: false,
  allowedOriginsText: "",
  trustedWebOriginsText: "",
};

const KPI_FIELD_TYPE_LABEL: Record<
  IntegrationKpiFieldDto["fieldType"],
  string
> = {
  NUMBER: "Số",
  TEXT: "Văn bản",
  BOOLEAN: "Đúng/Sai",
};

const KPI_KEY_REGEX = /^[a-z][a-zA-Z0-9_]{1,63}$/;

function parseOriginsList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function toGeneralForm(
  data: IntegrationSettingsResponse,
): GeneralSettingsFormState {
  return {
    integrationApiEnabled: Boolean(data.integrationApiEnabled),
    allowedOriginsText: (data.integrationAllowedOrigins ?? []).join("\n"),
    trustedWebOriginsText: (data.trustedWebOrigins ?? []).join("\n"),
  };
}

function isGeneralFormEqual(
  a: GeneralSettingsFormState,
  b: GeneralSettingsFormState,
): boolean {
  return (
    a.integrationApiEnabled === b.integrationApiEnabled &&
    a.allowedOriginsText === b.allowedOriginsText &&
    a.trustedWebOriginsText === b.trustedWebOriginsText
  );
}

function formatDateVi(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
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

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function getApiKeyStatusBadge(key: IntegrationApiKeyDto): {
  label: string;
  tone: NonNullable<BadgeProps["tone"]>;
} {
  if (key.revokedAt) {
    return { label: "Đã thu hồi", tone: "neutral" };
  }
  if (key.isExpired) {
    return { label: "Hết hạn", tone: "amber" };
  }
  if (key.isActive) {
    return { label: "Đang dùng", tone: "mint" };
  }
  return { label: "Không hoạt động", tone: "neutral" };
}

function getDeliveryStatusBadge(delivery: IntegrationWebhookDeliveryDto): {
  label: string;
  tone: NonNullable<BadgeProps["tone"]>;
} {
  if (delivery.status === "DELIVERED") {
    return { label: "Thành công", tone: "mint" };
  }
  if (delivery.status === "DEAD_LETTER") {
    return { label: "Lỗi dừng thử", tone: "red" };
  }
  if (delivery.status === "PENDING" && delivery.lastError) {
    return { label: "Đang thử lại", tone: "amber" };
  }
  return { label: "Đang chờ", tone: "cyan" };
}

function canReplayDelivery(delivery: IntegrationWebhookDeliveryDto): boolean {
  return (
    delivery.status === "DEAD_LETTER" ||
    (delivery.status === "PENDING" && Boolean(delivery.lastError))
  );
}

export function IntegrationSettingsSection({
  canRead,
  canUpdate,
  registerForm,
}: {
  canRead: boolean;
  canUpdate: boolean;
  registerForm: RegisterSettingsForm;
}) {
  const [activeTab, setActiveTab] = useState<IntegrationTab>("general");

  // Queries
  const settingsQuery = useIntegrationSettings(canRead);
  const updateSettings = useUpdateIntegrationSettings();
  const catalogQuery = useIntegrationWebhookCatalog(canRead);
  const apiKeysQuery = useIntegrationApiKeys(canRead);
  const webhooksQuery = useIntegrationWebhooks(canRead);
  const kpiFieldsQuery = useIntegrationKpiFields(canRead);

  // Delivery filter state
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState<
    IntegrationWebhookDeliveryFilterStatus | ""
  >("");
  const [deliverySubscriptionFilter, setDeliverySubscriptionFilter] =
    useState("");
  const deliveriesQuery = useIntegrationWebhookDeliveries(
    {
      status: deliveryStatusFilter || undefined,
      subscriptionId: deliverySubscriptionFilter || undefined,
      limit: 100,
    },
    canRead && activeTab === "webhooks",
  );

  // Mutations
  const createApiKey = useCreateIntegrationApiKey();
  const revokeApiKey = useRevokeIntegrationApiKey();
  const createWebhook = useCreateIntegrationWebhook();
  const updateWebhook = useUpdateIntegrationWebhook();
  const deleteWebhook = useDeleteIntegrationWebhook();
  const replayDelivery = useReplayWebhookDelivery();
  const createKpiField = useCreateIntegrationKpiField();
  const deleteKpiField = useDeleteIntegrationKpiField();

  // Tab 1: General & Trusted Web Origins state
  const [generalForm, setGeneralForm] =
    useState<GeneralSettingsFormState>(DEFAULT_GENERAL_FORM);
  const [savedGeneralForm, setSavedGeneralForm] =
    useState<GeneralSettingsFormState>(DEFAULT_GENERAL_FORM);
  const [generalError, setGeneralError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const isGeneralDirty = useMemo(
    () => !isGeneralFormEqual(generalForm, savedGeneralForm),
    [generalForm, savedGeneralForm],
  );

  const generalFormRef = useRef(generalForm);
  generalFormRef.current = generalForm;
  const isGeneralDirtyRef = useRef(isGeneralDirty);
  isGeneralDirtyRef.current = isGeneralDirty;
  const hasHydratedGeneralRef = useRef(false);

  useEffect(() => {
    const serverData = settingsQuery.data;
    if (!serverData) return;
    if (hasHydratedGeneralRef.current && isGeneralDirtyRef.current) return;
    const next = toGeneralForm(serverData);
    setGeneralForm(next);
    setSavedGeneralForm(next);
    setGeneralError("");
    hasHydratedGeneralRef.current = true;
  }, [settingsQuery.data]);

  const isSettingsForbidden =
    getSettingsErrorStatus(settingsQuery.error) === 403;
  const isSettingsError = settingsQuery.isError && !isSettingsForbidden;

  const handleSaveGeneral = useCallback(() => {
    if (!canUpdate || settingsQuery.isLoading || updateSettings.isPending) {
      return;
    }
    const current = generalFormRef.current;
    const payload: UpdateIntegrationSettingsPayload = {
      integrationApiEnabled: current.integrationApiEnabled,
      integrationAllowedOrigins: parseOriginsList(current.allowedOriginsText),
      trustedWebOrigins: parseOriginsList(current.trustedWebOriginsText),
    };
    setGeneralError("");
    updateSettings.mutate(payload, {
      onSuccess: (updated) => {
        const next = toGeneralForm(updated);
        setGeneralForm(next);
        setSavedGeneralForm(next);
        setGeneralError("");
        setSavedAt(formatTimeHHMM(new Date()));
        toast.success("Đã lưu cài đặt tích hợp & CORS.");
      },
      onError: (error) => {
        const msg = extractSettingsError(
          error,
          "Không thể lưu cài đặt tích hợp.",
        );
        setGeneralError(msg);
        toast.error(msg);
      },
    });
  }, [canUpdate, settingsQuery.isLoading, updateSettings]);

  const handleResetGeneral = useCallback(() => {
    setGeneralForm(savedGeneralForm);
    setGeneralError("");
  }, [savedGeneralForm]);

  useEffect(() => {
    registerForm({
      hasSaveBar:
        canUpdate &&
        !isSettingsError &&
        !isSettingsForbidden &&
        (activeTab === "general" || isGeneralDirty),
      isDirty: canUpdate && isGeneralDirty,
      isSaving: updateSettings.isPending,
      savedAt,
      save: handleSaveGeneral,
      reset: handleResetGeneral,
    });
  }, [
    activeTab,
    canUpdate,
    handleResetGeneral,
    handleSaveGeneral,
    isGeneralDirty,
    isSettingsError,
    isSettingsForbidden,
    registerForm,
    savedAt,
    updateSettings.isPending,
  ]);

  // Catalog options with fallback to @nexus/shared constants
  const scopeOptions = useMemo(
    () =>
      catalogQuery.data?.availableScopes?.length
        ? catalogQuery.data.availableScopes
        : INTEGRATION_API_KEY_SCOPES,
    [catalogQuery.data?.availableScopes],
  );

  const eventOptions = useMemo(
    () =>
      catalogQuery.data?.availableEvents?.length
        ? catalogQuery.data.availableEvents
        : INTEGRATION_WEBHOOK_EVENTS,
    [catalogQuery.data?.availableEvents],
  );

  const scopeLabelByKey = useMemo(
    () => new Map<string, string>(scopeOptions.map((s) => [s.key, s.label])),
    [scopeOptions],
  );

  const eventLabelByKey = useMemo(
    () => new Map<string, string>(eventOptions.map((e) => [e.key, e.label])),
    [eventOptions],
  );

  const webhookUrlById = useMemo(
    () =>
      new Map<string, string>(
        (webhooksQuery.data ?? []).map((w) => [w.id, w.url]),
      ),
    [webhooksQuery.data],
  );

  // Tab 2: API Keys dialogs state
  const [createKeyOpen, setCreateKeyOpen] = useState(false);
  const [newKeyName, setNewKeyName] = useState("");
  const [newKeyScopes, setNewKeyScopes] = useState<IntegrationApiKeyScope[]>([
    "employees:read",
    "branches:read",
  ]);
  const [newKeyExpiresAt, setNewKeyExpiresAt] = useState("");
  const [createKeyError, setCreateKeyError] = useState("");
  const [createdKeyOnce, setCreatedKeyOnce] =
    useState<CreatedIntegrationApiKeyResponse | null>(null);
  const [copiedApiKey, setCopiedApiKey] = useState(false);
  const [revokeKeyTarget, setRevokeKeyTarget] =
    useState<IntegrationApiKeyDto | null>(null);

  // Tab 3: Webhooks dialogs & row action state
  const [webhookDialogOpen, setWebhookDialogOpen] = useState(false);
  const [editingWebhook, setEditingWebhook] =
    useState<IntegrationWebhookSubscriptionDto | null>(null);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookEvents, setWebhookEvents] = useState<string[]>([
    "kpi.event.accepted",
  ]);
  const [webhookIsActive, setWebhookIsActive] = useState(true);
  const [webhookFormError, setWebhookFormError] = useState("");
  const [createdWebhookOnce, setCreatedWebhookOnce] =
    useState<CreatedIntegrationWebhookResponse | null>(null);
  const [copiedWebhookSecret, setCopiedWebhookSecret] = useState(false);
  const [deleteWebhookTarget, setDeleteWebhookTarget] =
    useState<IntegrationWebhookSubscriptionDto | null>(null);
  const [togglingWebhookId, setTogglingWebhookId] = useState<string | null>(
    null,
  );
  const [replayingDeliveryId, setReplayingDeliveryId] = useState<string | null>(
    null,
  );

  // Tab 4: KPI Fields dialogs state
  const [createKpiOpen, setCreateKpiOpen] = useState(false);
  const [kpiKey, setKpiKey] = useState("");
  const [kpiLabel, setKpiLabel] = useState("");
  const [kpiFieldType, setKpiFieldType] =
    useState<IntegrationKpiFieldDto["fieldType"]>("NUMBER");
  const [kpiRequired, setKpiRequired] = useState(false);
  const [kpiFormError, setKpiFormError] = useState("");
  const [deleteKpiTarget, setDeleteKpiTarget] =
    useState<IntegrationKpiFieldDto | null>(null);

  if (isSettingsForbidden || isSettingsError) {
    return (
      <div className="rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
        Không thể tải cấu hình tích hợp. Hãy kiểm tra quyền truy cập của tài
        khoản.
      </div>
    );
  }

  const generalDisabled = !canUpdate || settingsQuery.isLoading;

  // Handlers: API Keys
  const openCreateKeyDialog = () => {
    if (!canUpdate) return;
    setNewKeyName("");
    setNewKeyScopes(["employees:read", "branches:read"]);
    setNewKeyExpiresAt("");
    setCreateKeyError("");
    setCreateKeyOpen(true);
  };

  const toggleNewKeyScope = (scope: IntegrationApiKeyScope) => {
    setCreateKeyError("");
    setNewKeyScopes((prev) =>
      prev.includes(scope)
        ? prev.filter((item) => item !== scope)
        : [...prev, scope],
    );
  };

  const handleCreateApiKeySubmit = (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    if (!canUpdate || createApiKey.isPending) return;
    const trimmedName = newKeyName.trim();
    if (!trimmedName) {
      setCreateKeyError("Vui lòng nhập tên API Key.");
      return;
    }
    if (newKeyScopes.length === 0) {
      setCreateKeyError("Vui lòng chọn ít nhất một phạm vi quyền.");
      return;
    }
    setCreateKeyError("");
    createApiKey.mutate(
      {
        name: trimmedName,
        scopes: newKeyScopes,
        ...(newKeyExpiresAt ? { expiresAt: newKeyExpiresAt } : {}),
      },
      {
        onSuccess: (created) => {
          setCreateKeyOpen(false);
          setCopiedApiKey(false);
          setCreatedKeyOnce(created);
          toast.success("Đã tạo API Key mới.");
        },
        onError: (error) => {
          const msg = extractSettingsError(error, "Không thể tạo API Key.");
          setCreateKeyError(msg);
          toast.error(msg);
        },
      },
    );
  };

  const handleCopyApiKey = async () => {
    if (!createdKeyOnce?.apiKey) return;
    const ok = await copyTextToClipboard(createdKeyOnce.apiKey);
    if (ok) {
      setCopiedApiKey(true);
      toast.success("Đã sao chép API Key.");
      window.setTimeout(() => setCopiedApiKey(false), 2000);
    } else {
      toast.error("Không thể tự động sao chép, vui lòng chọn và copy thủ công.");
    }
  };

  const handleConfirmRevokeKey = () => {
    if (!canUpdate || !revokeKeyTarget || revokeApiKey.isPending) return;
    revokeApiKey.mutate(revokeKeyTarget.id, {
      onSuccess: (res) => {
        setRevokeKeyTarget(null);
        toast.success(
          res.alreadyRevoked
            ? "API Key này đã được thu hồi trước đó."
            : "Đã thu hồi API Key.",
        );
      },
      onError: (error) => {
        toast.error(extractSettingsError(error, "Không thể thu hồi API Key."));
      },
    });
  };

  // Handlers: Webhooks
  const openCreateWebhookDialog = () => {
    if (!canUpdate) return;
    setEditingWebhook(null);
    setWebhookUrl("");
    setWebhookEvents(eventOptions.map((item) => item.key));
    setWebhookIsActive(true);
    setWebhookFormError("");
    setWebhookDialogOpen(true);
  };

  const openEditWebhookDialog = (
    subscription: IntegrationWebhookSubscriptionDto,
  ) => {
    if (!canUpdate) return;
    setEditingWebhook(subscription);
    setWebhookUrl(subscription.url);
    setWebhookEvents(subscription.eventTypes ?? []);
    setWebhookIsActive(subscription.isActive);
    setWebhookFormError("");
    setWebhookDialogOpen(true);
  };

  const toggleWebhookEvent = (eventKey: string) => {
    setWebhookFormError("");
    setWebhookEvents((prev) =>
      prev.includes(eventKey)
        ? prev.filter((item) => item !== eventKey)
        : [...prev, eventKey],
    );
  };

  const handleSubmitWebhookDialog = (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    if (!canUpdate || createWebhook.isPending || updateWebhook.isPending) {
      return;
    }
    const trimmedUrl = webhookUrl.trim();
    if (!trimmedUrl) {
      setWebhookFormError("Vui lòng nhập URL đích HTTPS.");
      return;
    }
    if (!/^https:\/\//i.test(trimmedUrl)) {
      setWebhookFormError("URL webhook phải bắt đầu bằng https://.");
      return;
    }

    setWebhookFormError("");
    if (editingWebhook) {
      updateWebhook.mutate(
        {
          id: editingWebhook.id,
          payload: {
            url: trimmedUrl,
            eventTypes: webhookEvents,
            isActive: webhookIsActive,
          },
        },
        {
          onSuccess: () => {
            setWebhookDialogOpen(false);
            setEditingWebhook(null);
            toast.success("Đã cập nhật webhook.");
          },
          onError: (error) => {
            const msg = extractSettingsError(
              error,
              "Không thể cập nhật webhook.",
            );
            setWebhookFormError(msg);
            toast.error(msg);
          },
        },
      );
      return;
    }

    createWebhook.mutate(
      {
        url: trimmedUrl,
        eventTypes: webhookEvents,
      },
      {
        onSuccess: (created) => {
          setWebhookDialogOpen(false);
          setCopiedWebhookSecret(false);
          setCreatedWebhookOnce(created);
          toast.success("Đã thêm webhook mới.");
        },
        onError: (error) => {
          const msg = extractSettingsError(error, "Không thể thêm webhook.");
          setWebhookFormError(msg);
          toast.error(msg);
        },
      },
    );
  };

  const handleCopyWebhookSecret = async () => {
    if (!createdWebhookOnce?.secret) return;
    const ok = await copyTextToClipboard(createdWebhookOnce.secret);
    if (ok) {
      setCopiedWebhookSecret(true);
      toast.success("Đã sao chép khóa bí mật HMAC.");
      window.setTimeout(() => setCopiedWebhookSecret(false), 2000);
    } else {
      toast.error("Không thể tự động sao chép, vui lòng chọn và copy thủ công.");
    }
  };

  const handleQuickToggleWebhook = (
    subscription: IntegrationWebhookSubscriptionDto,
  ) => {
    if (!canUpdate || updateWebhook.isPending) return;
    const nextActive = !subscription.isActive;
    setTogglingWebhookId(subscription.id);
    updateWebhook.mutate(
      {
        id: subscription.id,
        payload: { isActive: nextActive },
      },
      {
        onSuccess: () => {
          toast.success(nextActive ? "Đã bật webhook." : "Đã tắt webhook.");
        },
        onError: (error) => {
          toast.error(
            extractSettingsError(
              error,
              "Không thể thay đổi trạng thái webhook.",
            ),
          );
        },
        onSettled: () => {
          setTogglingWebhookId(null);
        },
      },
    );
  };

  const handleConfirmDeleteWebhook = () => {
    if (!canUpdate || !deleteWebhookTarget || deleteWebhook.isPending) return;
    deleteWebhook.mutate(deleteWebhookTarget.id, {
      onSuccess: (res) => {
        setDeleteWebhookTarget(null);
        if (res.mode === "HARD_DELETE") {
          toast.success("Đã xóa vĩnh viễn webhook.");
        } else {
          toast.success(
            "Webhook đã có lịch sử gửi nên đã được tắt để bảo toàn nhật ký.",
          );
        }
      },
      onError: (error) => {
        toast.error(extractSettingsError(error, "Không thể xóa webhook."));
      },
    });
  };

  const handleReplayDelivery = (delivery: IntegrationWebhookDeliveryDto) => {
    if (!canUpdate || replayDelivery.isPending) return;
    setReplayingDeliveryId(delivery.id);
    replayDelivery.mutate(delivery.id, {
      onSuccess: () => {
        toast.success("Đã xếp hàng gửi lại sự kiện webhook.");
      },
      onError: (error) => {
        toast.error(
          extractSettingsError(error, "Không thể gửi lại sự kiện webhook."),
        );
      },
      onSettled: () => {
        setReplayingDeliveryId(null);
      },
    });
  };

  // Handlers: KPI Fields
  const openCreateKpiDialog = () => {
    if (!canUpdate) return;
    setKpiKey("");
    setKpiLabel("");
    setKpiFieldType("NUMBER");
    setKpiRequired(false);
    setKpiFormError("");
    setCreateKpiOpen(true);
  };

  const handleCreateKpiSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canUpdate || createKpiField.isPending) return;
    const trimmedKey = kpiKey.trim();
    const trimmedLabel = kpiLabel.trim();
    if (!KPI_KEY_REGEX.test(trimmedKey)) {
      setKpiFormError(
        "Mã trường phải bắt đầu bằng chữ thường (a-z), dài 2–64 ký tự và chỉ gồm chữ, số hoặc gạch dưới.",
      );
      return;
    }
    if (!trimmedLabel) {
      setKpiFormError("Vui lòng nhập tên hiển thị của trường KPI.");
      return;
    }
    setKpiFormError("");
    createKpiField.mutate(
      {
        key: trimmedKey,
        label: trimmedLabel,
        fieldType: kpiFieldType,
        required: kpiRequired,
        sortOrder: (kpiFieldsQuery.data?.length ?? 0),
      },
      {
        onSuccess: () => {
          setCreateKpiOpen(false);
          toast.success("Đã thêm trường KPI.");
        },
        onError: (error) => {
          const msg = extractSettingsError(error, "Không thể thêm trường KPI.");
          setKpiFormError(msg);
          toast.error(msg);
        },
      },
    );
  };

  const handleConfirmDeleteKpi = () => {
    if (!canUpdate || !deleteKpiTarget || deleteKpiField.isPending) return;
    deleteKpiField.mutate(deleteKpiTarget.id, {
      onSuccess: () => {
        setDeleteKpiTarget(null);
        toast.success("Đã xóa trường KPI.");
      },
      onError: (error) => {
        toast.error(extractSettingsError(error, "Không thể xóa trường KPI."));
      },
    });
  };

  const apiKeys = apiKeysQuery.data ?? [];
  const webhooks = webhooksQuery.data ?? [];
  const deliveries = deliveriesQuery.data ?? [];
  const kpiFields = kpiFieldsQuery.data ?? [];

  const tabs: Array<{
    id: IntegrationTab;
    label: string;
    count?: number;
    dirty?: boolean;
  }> = [
    {
      id: "general",
      label: "Chung & Web",
      dirty: canUpdate && isGeneralDirty,
    },
    {
      id: "api-keys",
      label: "API Keys",
      count: apiKeysQuery.data ? apiKeys.length : undefined,
    },
    {
      id: "webhooks",
      label: "Webhooks",
      count: webhooksQuery.data ? webhooks.length : undefined,
    },
    {
      id: "kpi-fields",
      label: "Trường KPI",
      count: kpiFieldsQuery.data ? kpiFields.length : undefined,
    },
  ];

  return (
    <div className="space-y-4">
      {/* 4 tabs gọn */}
      <div
        role="tablist"
        aria-label="Phân mục tích hợp hệ thống"
        className="flex flex-wrap gap-1 rounded-xl border border-border bg-canvas p-1"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors sm:flex-initial",
                active
                  ? "bg-card text-ink shadow-sm"
                  : "text-ink-muted hover:text-ink",
              )}
            >
              <span>{tab.label}</span>
              {tab.dirty ? (
                <span
                  title="Chưa lưu thay đổi"
                  className="size-2 shrink-0 rounded-full bg-amber-500"
                />
              ) : null}
              {typeof tab.count === "number" ? (
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[11px] tabular-nums",
                    active
                      ? "bg-canvas text-ink"
                      : "bg-card/70 text-ink-muted",
                  )}
                >
                  {tab.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* TAB 1: CHUNG & WEB */}
      {activeTab === "general" ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            handleSaveGeneral();
          }}
        >
          <fieldset disabled={generalDisabled} className="min-w-0 space-y-4">
            <SettingsCard
              title="Kết nối POS & Tên miền Web tin cậy"
              subtitle="Bật/tắt cổng tích hợp POS và quản lý danh sách nguồn (origin) được phép gọi API."
            >
              <div className="space-y-4">
                {generalError ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
                  >
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                    <span>{generalError}</span>
                  </div>
                ) : null}

                <SettingsSwitchRow
                  label="Bật API tích hợp POS"
                  description="Khi tắt, mọi yêu cầu tích hợp POS từ bên ngoài sẽ bị từ chối."
                  checked={generalForm.integrationApiEnabled}
                  disabled={generalDisabled}
                  onCheckedChange={(checked) => {
                    setGeneralError("");
                    setGeneralForm((prev) => ({
                      ...prev,
                      integrationApiEnabled: checked,
                    }));
                  }}
                />

                <SettingsField
                  label="Domain POS được phép"
                  hint="Mỗi dòng một origin hợp lệ theo dạng http(s)://host[:port] (ví dụ: https://pos.example.vn). Không dùng *, đường dẫn hay tham số."
                >
                  <Textarea
                    rows={4}
                    placeholder={"https://pos.example.vn\nhttps://pos-backup.example.vn:8443"}
                    value={generalForm.allowedOriginsText}
                    onChange={(event) => {
                      setGeneralError("");
                      setGeneralForm((prev) => ({
                        ...prev,
                        allowedOriginsText: event.target.value,
                      }));
                    }}
                  />
                </SettingsField>

                <SettingsField
                  label="Tên miền Web tin cậy (CORS)"
                  hint="Mỗi dòng một origin http(s)://host[:port]. Thay đổi có hiệu lực CORS tức thì sau khi lưu."
                >
                  <Textarea
                    rows={4}
                    placeholder={"https://chamcong.example.vn\nhttps://app.example.vn"}
                    value={generalForm.trustedWebOriginsText}
                    onChange={(event) => {
                      setGeneralError("");
                      setGeneralForm((prev) => ({
                        ...prev,
                        trustedWebOriginsText: event.target.value,
                      }));
                    }}
                  />
                </SettingsField>
              </div>
            </SettingsCard>
          </fieldset>
        </form>
      ) : null}

      {/* TAB 2: API KEYS */}
      {activeTab === "api-keys" ? (
        <SettingsCard
          title="Quản lý API Keys"
          subtitle="Khóa truy cập dành cho phần mềm POS hoặc hệ thống ngoài. Chuỗi khóa đầy đủ chỉ hiển thị 1 lần duy nhất lúc tạo."
          action={
            canUpdate ? (
              <Button type="button" size="sm" onClick={openCreateKeyDialog}>
                <Plus /> Tạo khóa
              </Button>
            ) : null
          }
        >
          {apiKeysQuery.isError ? (
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
              Không thể tải danh sách API Keys.
            </div>
          ) : apiKeysQuery.isLoading ? (
            <p className="text-sm text-ink-muted">Đang tải danh sách khóa…</p>
          ) : apiKeys.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center">
              <KeyRound className="mx-auto size-6 text-ink-subtle" />
              <p className="mt-2 text-sm font-medium text-ink">
                Chưa có API Key nào
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">
                Tạo khóa mới để cấp quyền cho hệ thống POS hoặc phần mềm bên
                ngoài kết nối.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile cards */}
              <div className="space-y-3 sm:hidden">
                {apiKeys.map((item) => {
                  const status = getApiKeyStatusBadge(item);
                  return (
                    <div
                      key={item.id}
                      className="space-y-2.5 rounded-xl border border-border bg-canvas/40 p-3.5 text-sm"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-ink">
                            {item.name}
                          </p>
                          <p className="mt-0.5 font-mono text-xs text-ink-muted">
                            {item.maskedKey}
                          </p>
                        </div>
                        <Badge tone={status.tone}>{status.label}</Badge>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {item.scopes.map((scope) => (
                          <Badge key={scope} tone="purple">
                            {scopeLabelByKey.get(scope) ?? scope}
                          </Badge>
                        ))}
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs text-ink-muted">
                        <div>
                          <span className="block text-ink-subtle">Hạn dùng</span>
                          <span className="font-medium text-ink">
                            {item.expiresAt
                              ? formatDateVi(item.expiresAt)
                              : "Không giới hạn"}
                          </span>
                        </div>
                        <div>
                          <span className="block text-ink-subtle">
                            Lần dùng cuối
                          </span>
                          <span className="font-medium text-ink">
                            {item.lastUsedAt
                              ? formatDateTimeVi(item.lastUsedAt)
                              : "Chưa dùng"}
                          </span>
                        </div>
                      </div>

                      {canUpdate && item.isActive ? (
                        <div className="flex justify-end pt-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                            onClick={() => setRevokeKeyTarget(item)}
                          >
                            <Ban /> Thu hồi
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {/* PC table */}
              <div className="hidden overflow-x-auto rounded-xl border border-border sm:block">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-border bg-canvas/70 text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                    <tr>
                      <th className="px-3.5 py-2.5">Tên khóa &amp; Mã che</th>
                      <th className="px-3.5 py-2.5">Phạm vi</th>
                      <th className="px-3.5 py-2.5">Trạng thái</th>
                      <th className="px-3.5 py-2.5">Hạn dùng</th>
                      <th className="px-3.5 py-2.5">Lần dùng cuối</th>
                      {canUpdate ? (
                        <th className="px-3.5 py-2.5 text-right">Thao tác</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-card">
                    {apiKeys.map((item) => {
                      const status = getApiKeyStatusBadge(item);
                      return (
                        <tr key={item.id} className="align-top">
                          <td className="px-3.5 py-3">
                            <p className="font-semibold text-ink">{item.name}</p>
                            <p className="mt-0.5 font-mono text-xs text-ink-muted">
                              {item.maskedKey}
                            </p>
                          </td>
                          <td className="px-3.5 py-3">
                            <div className="flex flex-wrap gap-1">
                              {item.scopes.map((scope) => (
                                <Badge key={scope} tone="purple">
                                  {scopeLabelByKey.get(scope) ?? scope}
                                </Badge>
                              ))}
                            </div>
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap">
                            <Badge tone={status.tone}>{status.label}</Badge>
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap text-xs text-ink-muted">
                            {item.expiresAt
                              ? formatDateVi(item.expiresAt)
                              : "Không giới hạn"}
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap text-xs text-ink-muted">
                            {item.lastUsedAt
                              ? formatDateTimeVi(item.lastUsedAt)
                              : "Chưa dùng"}
                          </td>
                          {canUpdate ? (
                            <td className="px-3.5 py-3 text-right whitespace-nowrap">
                              {item.isActive ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                  onClick={() => setRevokeKeyTarget(item)}
                                >
                                  <Ban /> Thu hồi
                                </Button>
                              ) : (
                                <span className="text-xs text-ink-subtle">—</span>
                              )}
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
      ) : null}

      {/* TAB 3: WEBHOOKS */}
      {activeTab === "webhooks" ? (
        <div className="space-y-4">
          {/* Khối 1: Danh sách Webhook */}
          <SettingsCard
            title="Danh sách Webhook"
            subtitle="Nhận thông báo đẩy thời gian thực qua HTTPS công khai kèm chữ ký HMAC-SHA256."
            action={
              canUpdate ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={openCreateWebhookDialog}
                >
                  <Plus /> Thêm
                </Button>
              ) : null
            }
          >
            {webhooksQuery.isError ? (
              <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
                Không thể tải danh sách webhook.
              </div>
            ) : webhooksQuery.isLoading ? (
              <p className="text-sm text-ink-muted">Đang tải webhook…</p>
            ) : webhooks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-6 text-center">
                <Webhook className="mx-auto size-6 text-ink-subtle" />
                <p className="mt-2 text-sm font-medium text-ink">
                  Chưa có webhook nào
                </p>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Thêm endpoint HTTPS công khai để hệ thống tự động đẩy sự kiện
                  khi có dữ liệu mới.
                </p>
              </div>
            ) : (
              <>
                {/* Mobile cards */}
                <div className="space-y-3 sm:hidden">
                  {webhooks.map((item) => {
                    const count =
                      item.deliveryCount ?? item._count?.deliveries ?? 0;
                    const busy = togglingWebhookId === item.id;
                    return (
                      <div
                        key={item.id}
                        className="space-y-2.5 rounded-xl border border-border bg-canvas/40 p-3.5 text-sm"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="min-w-0 break-all font-mono text-xs font-medium text-ink">
                            {item.url}
                          </p>
                          <Badge tone={item.isActive ? "mint" : "neutral"}>
                            {item.isActive ? "Đang bật" : "Đang tắt"}
                          </Badge>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {item.eventTypes.length === 0 ? (
                            <Badge tone="cyan">Tất cả sự kiện</Badge>
                          ) : (
                            item.eventTypes.map((ev) => (
                              <Badge key={ev} tone="cyan">
                                {eventLabelByKey.get(ev) ?? ev}
                              </Badge>
                            ))
                          )}
                        </div>

                        <p className="text-xs text-ink-muted">
                          Số lượt gửi:{" "}
                          <strong className="tabular-nums text-ink">
                            {count}
                          </strong>
                        </p>

                        {canUpdate ? (
                          <div className="flex flex-wrap justify-end gap-1.5 pt-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => handleQuickToggleWebhook(item)}
                            >
                              {item.isActive ? "Tắt" : "Bật"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              onClick={() => openEditWebhookDialog(item)}
                            >
                              <Pencil /> Sửa
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                              onClick={() => setDeleteWebhookTarget(item)}
                            >
                              <Trash2 /> Xóa
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                {/* PC table */}
                <div className="hidden overflow-x-auto rounded-xl border border-border sm:block">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-border bg-canvas/70 text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                      <tr>
                        <th className="px-3.5 py-2.5">URL đích</th>
                        <th className="px-3.5 py-2.5">Sự kiện</th>
                        <th className="px-3.5 py-2.5 text-right">Lượt gửi</th>
                        <th className="px-3.5 py-2.5">Trạng thái</th>
                        {canUpdate ? (
                          <th className="px-3.5 py-2.5 text-right">Thao tác</th>
                        ) : null}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border bg-card">
                      {webhooks.map((item) => {
                        const count =
                          item.deliveryCount ?? item._count?.deliveries ?? 0;
                        const busy = togglingWebhookId === item.id;
                        return (
                          <tr key={item.id} className="align-top">
                            <td className="max-w-xs px-3.5 py-3">
                              <p className="break-all font-mono text-xs font-medium text-ink">
                                {item.url}
                              </p>
                            </td>
                            <td className="px-3.5 py-3">
                              <div className="flex flex-wrap gap-1">
                                {item.eventTypes.length === 0 ? (
                                  <Badge tone="cyan">Tất cả sự kiện</Badge>
                                ) : (
                                  item.eventTypes.map((ev) => (
                                    <Badge key={ev} tone="cyan">
                                      {eventLabelByKey.get(ev) ?? ev}
                                    </Badge>
                                  ))
                                )}
                              </div>
                            </td>
                            <td className="px-3.5 py-3 text-right tabular-nums text-ink">
                              {count}
                            </td>
                            <td className="px-3.5 py-3 whitespace-nowrap">
                              <Badge tone={item.isActive ? "mint" : "neutral"}>
                                {item.isActive ? "Đang bật" : "Đang tắt"}
                              </Badge>
                            </td>
                            {canUpdate ? (
                              <td className="px-3.5 py-3 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    disabled={busy}
                                    onClick={() =>
                                      handleQuickToggleWebhook(item)
                                    }
                                  >
                                    {item.isActive ? "Tắt" : "Bật"}
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => openEditWebhookDialog(item)}
                                  >
                                    <Pencil /> Sửa
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                    onClick={() => setDeleteWebhookTarget(item)}
                                  >
                                    <Trash2 /> Xóa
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

          {/* Khối 2: Lịch sử gửi Webhook */}
          <SettingsCard
            title="Lịch sử gửi Webhook"
            subtitle="Theo dõi kết quả từng lượt gửi và xếp hàng gửi lại các bản ghi lỗi."
            action={
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={deliveriesQuery.isFetching}
                onClick={() => void deliveriesQuery.refetch()}
              >
                <RefreshCw
                  className={cn(
                    deliveriesQuery.isFetching && "animate-spin",
                  )}
                />{" "}
                Làm mới
              </Button>
            }
          >
            <div className="mb-4 flex flex-wrap gap-3">
              <Select
                aria-label="Lọc trạng thái gửi webhook"
                value={deliveryStatusFilter}
                onChange={(event) =>
                  setDeliveryStatusFilter(
                    event.target.value as
                      | IntegrationWebhookDeliveryFilterStatus
                      | "",
                  )
                }
                className="w-full sm:w-52"
              >
                <option value="">Tất cả trạng thái</option>
                <option value="DEAD_LETTER">Lỗi dừng thử</option>
                <option value="FAILED">Lỗi / đang thử lại</option>
                <option value="PENDING">Đang chờ</option>
                <option value="DELIVERED">Thành công</option>
              </Select>

              <Select
                aria-label="Lọc theo webhook"
                value={deliverySubscriptionFilter}
                onChange={(event) =>
                  setDeliverySubscriptionFilter(event.target.value)
                }
                className="w-full sm:w-72"
              >
                <option value="">Tất cả webhook</option>
                {webhooks.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.url}
                  </option>
                ))}
              </Select>
            </div>

            {deliveriesQuery.isError ? (
              <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
                Không thể tải lịch sử gửi webhook.
              </div>
            ) : deliveriesQuery.isLoading ? (
              <p className="text-sm text-ink-muted">
                Đang tải lịch sử gửi webhook…
              </p>
            ) : deliveries.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-ink-muted">
                Chưa có lịch sử gửi webhook phù hợp bộ lọc.
              </p>
            ) : (
              <>
                {/* Mobile cards */}
                <div className="space-y-3 sm:hidden">
                  {deliveries.map((delivery) => {
                    const statusBadge = getDeliveryStatusBadge(delivery);
                    const targetUrl =
                      delivery.subscription?.url ??
                      webhookUrlById.get(delivery.subscriptionId) ??
                      delivery.subscriptionId;
                    const showReplay =
                      canUpdate && canReplayDelivery(delivery);
                    const busyReplay = replayingDeliveryId === delivery.id;

                    return (
                      <div
                        key={delivery.id}
                        className="space-y-2 rounded-xl border border-border bg-canvas/40 p-3.5 text-sm"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-ink">
                              {eventLabelByKey.get(delivery.eventType) ??
                                delivery.eventType}
                            </p>
                            <p className="mt-0.5 break-all font-mono text-xs text-ink-muted">
                              {targetUrl}
                            </p>
                          </div>
                          <Badge tone={statusBadge.tone}>
                            {statusBadge.label}
                          </Badge>
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-xs text-ink-muted">
                          <div>
                            <span className="block text-ink-subtle">
                              Mã HTTP
                            </span>
                            <span className="font-mono font-medium text-ink">
                              {delivery.lastStatusCode ?? "—"}
                            </span>
                          </div>
                          <div>
                            <span className="block text-ink-subtle">
                              Số lần thử
                            </span>
                            <span className="font-medium tabular-nums text-ink">
                              {delivery.attempts}
                            </span>
                          </div>
                          <div>
                            <span className="block text-ink-subtle">
                              Thời gian
                            </span>
                            <span className="font-medium text-ink">
                              {formatDateTimeVi(
                                delivery.deliveredAt ??
                                  delivery.updatedAt ??
                                  delivery.createdAt,
                              )}
                            </span>
                          </div>
                        </div>

                        {delivery.lastError ? (
                          <p className="rounded-lg border border-red-200/80 bg-red-50/70 px-2.5 py-1.5 text-xs text-red-700">
                            {delivery.lastError}
                          </p>
                        ) : null}

                        {showReplay ? (
                          <div className="flex justify-end pt-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={busyReplay}
                              onClick={() => handleReplayDelivery(delivery)}
                            >
                              <RotateCcw />{" "}
                              {busyReplay ? "Đang gửi…" : "Gửi lại"}
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                {/* PC table */}
                <div className="hidden overflow-x-auto rounded-xl border border-border sm:block">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-border bg-canvas/70 text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                      <tr>
                        <th className="px-3 py-2.5">Sự kiện &amp; URL</th>
                        <th className="px-3 py-2.5">Trạng thái</th>
                        <th className="px-3 py-2.5">HTTP</th>
                        <th className="px-3 py-2.5 text-right">Lần thử</th>
                        <th className="px-3 py-2.5">Lỗi cuối</th>
                        <th className="px-3 py-2.5">Thời gian</th>
                        {canUpdate ? (
                          <th className="px-3 py-2.5 text-right">Thao tác</th>
                        ) : null}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border bg-card">
                      {deliveries.map((delivery) => {
                        const statusBadge = getDeliveryStatusBadge(delivery);
                        const targetUrl =
                          delivery.subscription?.url ??
                          webhookUrlById.get(delivery.subscriptionId) ??
                          delivery.subscriptionId;
                        const showReplay =
                          canUpdate && canReplayDelivery(delivery);
                        const busyReplay = replayingDeliveryId === delivery.id;

                        return (
                          <tr key={delivery.id} className="align-top">
                            <td className="max-w-xs px-3 py-2.5">
                              <p className="font-medium text-ink">
                                {eventLabelByKey.get(delivery.eventType) ??
                                  delivery.eventType}
                              </p>
                              <p className="mt-0.5 break-all font-mono text-xs text-ink-muted">
                                {targetUrl}
                              </p>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <Badge tone={statusBadge.tone}>
                                {statusBadge.label}
                              </Badge>
                            </td>
                            <td className="px-3 py-2.5 font-mono text-xs text-ink whitespace-nowrap">
                              {delivery.lastStatusCode ?? "—"}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-xs text-ink">
                              {delivery.attempts}
                            </td>
                            <td className="max-w-[220px] px-3 py-2.5 text-xs text-rose-700">
                              {delivery.lastError ? (
                                <span className="line-clamp-2 break-words">
                                  {delivery.lastError}
                                </span>
                              ) : (
                                <span className="text-ink-subtle">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-xs text-ink-muted whitespace-nowrap">
                              {formatDateTimeVi(
                                delivery.deliveredAt ??
                                  delivery.updatedAt ??
                                  delivery.createdAt,
                              )}
                            </td>
                            {canUpdate ? (
                              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                {showReplay ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    disabled={busyReplay}
                                    onClick={() =>
                                      handleReplayDelivery(delivery)
                                    }
                                  >
                                    <RotateCcw />{" "}
                                    {busyReplay ? "Đang gửi…" : "Gửi lại"}
                                  </Button>
                                ) : (
                                  <span className="text-xs text-ink-subtle">
                                    —
                                  </span>
                                )}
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
        </div>
      ) : null}

      {/* TAB 4: TRƯỜNG KPI */}
      {activeTab === "kpi-fields" ? (
        <SettingsCard
          title="Chỉ số KPI linh động"
          subtitle="Định nghĩa các trường KPI tùy chỉnh nhận từ hệ thống POS hoặc API bên ngoài."
          action={
            canUpdate ? (
              <Button type="button" size="sm" onClick={openCreateKpiDialog}>
                <Plus /> Thêm
              </Button>
            ) : null
          }
        >
          {kpiFieldsQuery.isError ? (
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
              Không thể tải danh sách trường KPI.
            </div>
          ) : kpiFieldsQuery.isLoading ? (
            <p className="text-sm text-ink-muted">Đang tải trường KPI…</p>
          ) : kpiFields.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center">
              <SlidersHorizontal className="mx-auto size-6 text-ink-subtle" />
              <p className="mt-2 text-sm font-medium text-ink">
                Chưa có trường KPI nào
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">
                Thêm trường KPI để chuẩn hóa dữ liệu bổ sung khi POS gửi sự kiện
                về hệ thống.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile cards */}
              <div className="space-y-2.5 sm:hidden">
                {kpiFields.map((field) => (
                  <div
                    key={field.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-border bg-canvas/40 p-3.5 text-sm"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="font-semibold text-ink">{field.label}</p>
                      <p className="font-mono text-xs text-ink-muted">
                        {field.key}
                      </p>
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        <Badge tone="cyan">
                          {KPI_FIELD_TYPE_LABEL[field.fieldType] ??
                            field.fieldType}
                        </Badge>
                        {field.required ? (
                          <Badge tone="amber">Bắt buộc</Badge>
                        ) : (
                          <Badge tone="neutral">Tùy chọn</Badge>
                        )}
                      </div>
                    </div>
                    {canUpdate ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="shrink-0 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                        onClick={() => setDeleteKpiTarget(field)}
                      >
                        <Trash2 /> Xóa
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>

              {/* PC table */}
              <div className="hidden overflow-x-auto rounded-xl border border-border sm:block">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-border bg-canvas/70 text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                    <tr>
                      <th className="px-3.5 py-2.5">Tên hiển thị</th>
                      <th className="px-3.5 py-2.5">Mã trường</th>
                      <th className="px-3.5 py-2.5">Kiểu dữ liệu</th>
                      <th className="px-3.5 py-2.5">Yêu cầu</th>
                      {canUpdate ? (
                        <th className="px-3.5 py-2.5 text-right">Thao tác</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-card">
                    {kpiFields.map((field) => (
                      <tr key={field.id}>
                        <td className="px-3.5 py-3 font-medium text-ink">
                          {field.label}
                        </td>
                        <td className="px-3.5 py-3 font-mono text-xs text-ink-muted">
                          {field.key}
                        </td>
                        <td className="px-3.5 py-3">
                          <Badge tone="cyan">
                            {KPI_FIELD_TYPE_LABEL[field.fieldType] ??
                              field.fieldType}
                          </Badge>
                        </td>
                        <td className="px-3.5 py-3">
                          {field.required ? (
                            <Badge tone="amber">Bắt buộc</Badge>
                          ) : (
                            <Badge tone="neutral">Tùy chọn</Badge>
                          )}
                        </td>
                        {canUpdate ? (
                          <td className="px-3.5 py-3 text-right">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                              onClick={() => setDeleteKpiTarget(field)}
                            >
                              <Trash2 /> Xóa
                            </Button>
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
      ) : null}

      {/* DIALOG 1: TẠO API KEY */}
      <Dialog
        open={createKeyOpen}
        onOpenChange={(open) => {
          if (!createApiKey.isPending) setCreateKeyOpen(open);
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto p-5 sm:p-6">
          <DialogTitle>Tạo API Key</DialogTitle>
          <DialogDescription>
            Cấp khóa truy cập mới cho phần mềm POS hoặc hệ thống tích hợp.
          </DialogDescription>

          <form
            className="mt-4 space-y-4"
            onSubmit={handleCreateApiKeySubmit}
          >
            {createKeyError ? (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 sm:text-sm"
              >
                {createKeyError}
              </div>
            ) : null}

            <SettingsField label="Tên khóa">
              <Input
                required
                maxLength={120}
                placeholder="Ví dụ: POS Cửa hàng Q1"
                value={newKeyName}
                onChange={(event) => {
                  setCreateKeyError("");
                  setNewKeyName(event.target.value);
                }}
              />
            </SettingsField>

            <div className="space-y-2">
              <span className="block text-sm font-medium text-ink">
                Phạm vi quyền
              </span>
              <div className="space-y-2">
                {scopeOptions.map((scope) => {
                  const checked = newKeyScopes.includes(scope.key);
                  return (
                    <label
                      key={scope.key}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm transition-colors",
                        checked
                          ? "border-accent-purple bg-accent-purple/5"
                          : "border-border bg-canvas/40 hover:bg-canvas",
                      )}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 size-4 accent-purple-600"
                        checked={checked}
                        onChange={() => toggleNewKeyScope(scope.key)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5 font-medium text-ink">
                          <span>{scope.label}</span>
                          <code className="rounded bg-canvas px-1.5 py-0.5 text-[11px] text-ink-muted">
                            {scope.key}
                          </code>
                        </span>
                        <span className="mt-0.5 block text-xs text-ink-muted">
                          {scope.description}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <SettingsField
              label="Ngày hết hạn (tùy chọn)"
              hint="Để trống nếu khóa không tự hết hạn."
            >
              <Input
                type="date"
                value={newKeyExpiresAt}
                onChange={(event) => setNewKeyExpiresAt(event.target.value)}
              />
            </SettingsField>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                disabled={createApiKey.isPending}
                onClick={() => setCreateKeyOpen(false)}
              >
                Hủy
              </Button>
              <Button
                type="submit"
                disabled={
                  createApiKey.isPending ||
                  !newKeyName.trim() ||
                  newKeyScopes.length === 0
                }
              >
                {createApiKey.isPending ? "Đang tạo…" : "Tạo khóa"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* DIALOG 2: HIỆN API KEY 1 LẦN DUY NHẤT */}
      <Dialog
        open={Boolean(createdKeyOnce)}
        onOpenChange={(open) => {
          if (!open) {
            setCreatedKeyOnce(null);
            setCopiedApiKey(false);
          }
        }}
      >
        <DialogContent className="max-w-lg p-5 sm:p-6">
          <DialogTitle>API Key đã tạo</DialogTitle>
          <DialogDescription>
            {createdKeyOnce ? `Khóa "${createdKeyOnce.name}" đã sẵn sàng.` : null}
          </DialogDescription>

          {createdKeyOnce ? (
            <div className="mt-4 space-y-4">
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs text-amber-900 sm:text-sm"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                <span>
                  Chỉ hiển thị một lần duy nhất, hãy sao chép và lưu lại ngay.
                  Sau khi đóng cửa sổ này, bạn không thể xem lại chuỗi khóa.
                </span>
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-ink-subtle">
                  Chuỗi API Key
                </span>
                <div className="flex items-stretch gap-2">
                  <input
                    type="text"
                    readOnly
                    value={createdKeyOnce.apiKey}
                    onFocus={(event) => event.currentTarget.select()}
                    className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-canvas px-3 font-mono text-xs text-ink outline-none sm:text-sm"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void handleCopyApiKey()}
                  >
                    {copiedApiKey ? <Check /> : <Copy />}{" "}
                    {copiedApiKey ? "Đã chép" : "Sao chép"}
                  </Button>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <Button
                  type="button"
                  onClick={() => {
                    setCreatedKeyOnce(null);
                    setCopiedApiKey(false);
                  }}
                >
                  Đóng
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* DIALOG 3: XÁC NHẬN THU HỒI API KEY */}
      <Dialog
        open={Boolean(revokeKeyTarget)}
        onOpenChange={(open) => {
          if (!open && !revokeApiKey.isPending) setRevokeKeyTarget(null);
        }}
      >
        <DialogContent className="max-w-md p-5 sm:p-6">
          <DialogTitle>Thu hồi API Key?</DialogTitle>
          <DialogDescription>
            {revokeKeyTarget ? (
              <span>
                Khóa <strong className="text-ink">{revokeKeyTarget.name}</strong>{" "}
                (<code className="font-mono">{revokeKeyTarget.maskedKey}</code>)
                sẽ ngừng hoạt động ngay lập tức. Nhật ký kiểm toán vẫn được giữ
                lại.
              </span>
            ) : null}
          </DialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={revokeApiKey.isPending}
              onClick={() => setRevokeKeyTarget(null)}
            >
              Hủy
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={revokeApiKey.isPending}
              onClick={handleConfirmRevokeKey}
            >
              {revokeApiKey.isPending ? "Đang thu hồi…" : "Thu hồi"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* DIALOG 4: THÊM / SỬA WEBHOOK */}
      <Dialog
        open={webhookDialogOpen}
        onOpenChange={(open) => {
          if (!createWebhook.isPending && !updateWebhook.isPending) {
            setWebhookDialogOpen(open);
            if (!open) setEditingWebhook(null);
          }
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto p-5 sm:p-6">
          <DialogTitle>
            {editingWebhook ? "Sửa Webhook" : "Thêm Webhook"}
          </DialogTitle>
          <DialogDescription>
            {editingWebhook
              ? "Cập nhật URL đích, danh sách sự kiện hoặc trạng thái hoạt động."
              : "Đăng ký endpoint HTTPS công khai để nhận sự kiện kèm chữ ký HMAC-SHA256."}
          </DialogDescription>

          <form
            className="mt-4 space-y-4"
            onSubmit={handleSubmitWebhookDialog}
          >
            {webhookFormError ? (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 sm:text-sm"
              >
                {webhookFormError}
              </div>
            ) : null}

            <SettingsField
              label="URL đích (HTTPS công khai)"
              hint="Bắt buộc dùng HTTPS công khai; hệ thống tự chặn địa chỉ mạng nội bộ."
            >
              <Input
                type="url"
                required
                maxLength={2048}
                placeholder="https://pos.example.vn/webhooks/nexus"
                value={webhookUrl}
                onChange={(event) => {
                  setWebhookFormError("");
                  setWebhookUrl(event.target.value);
                }}
              />
            </SettingsField>

            <div className="space-y-2">
              <span className="block text-sm font-medium text-ink">
                Sự kiện đăng ký
              </span>
              <div className="space-y-2">
                {eventOptions.map((ev) => {
                  const checked = webhookEvents.includes(ev.key);
                  return (
                    <label
                      key={ev.key}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm transition-colors",
                        checked
                          ? "border-accent-purple bg-accent-purple/5"
                          : "border-border bg-canvas/40 hover:bg-canvas",
                      )}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 size-4 accent-purple-600"
                        checked={checked}
                        onChange={() => toggleWebhookEvent(ev.key)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5 font-medium text-ink">
                          <span>{ev.label}</span>
                          <code className="rounded bg-canvas px-1.5 py-0.5 text-[11px] text-ink-muted">
                            {ev.key}
                          </code>
                        </span>
                        <span className="mt-0.5 block text-xs text-ink-muted">
                          {ev.description}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <p className="text-xs text-ink-subtle">
                Bỏ chọn toàn bộ nếu muốn đăng ký nhận tất cả loại sự kiện.
              </p>
            </div>

            {editingWebhook ? (
              <SettingsSwitchRow
                label="Đang bật"
                description="Tắt tạm thời để ngừng đẩy sự kiện mới tới URL này."
                checked={webhookIsActive}
                onCheckedChange={setWebhookIsActive}
              />
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                disabled={createWebhook.isPending || updateWebhook.isPending}
                onClick={() => {
                  setWebhookDialogOpen(false);
                  setEditingWebhook(null);
                }}
              >
                Hủy
              </Button>
              <Button
                type="submit"
                disabled={
                  createWebhook.isPending ||
                  updateWebhook.isPending ||
                  !webhookUrl.trim()
                }
              >
                {createWebhook.isPending || updateWebhook.isPending
                  ? "Đang lưu…"
                  : editingWebhook
                    ? "Lưu"
                    : "Thêm"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* DIALOG 5: HIỆN WEBHOOK SECRET 1 LẦN DUY NHẤT */}
      <Dialog
        open={Boolean(createdWebhookOnce)}
        onOpenChange={(open) => {
          if (!open) {
            setCreatedWebhookOnce(null);
            setCopiedWebhookSecret(false);
          }
        }}
      >
        <DialogContent className="max-w-lg p-5 sm:p-6">
          <DialogTitle>Khóa bí mật ký Webhook</DialogTitle>
          <DialogDescription>
            {createdWebhookOnce ? (
              <span className="break-all font-mono text-xs">
                {createdWebhookOnce.url}
              </span>
            ) : null}
          </DialogDescription>

          {createdWebhookOnce ? (
            <div className="mt-4 space-y-4">
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs text-amber-900 sm:text-sm"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                <span>
                  Chỉ hiển thị một lần duy nhất, hãy sao chép và lưu lại ngay.
                  Dùng khóa này để xác thực chữ ký HMAC-SHA256 từ Nexus ECM.
                </span>
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-ink-subtle">
                  Khóa bí mật (HMAC Secret)
                </span>
                <div className="flex items-stretch gap-2">
                  <input
                    type="text"
                    readOnly
                    value={createdWebhookOnce.secret}
                    onFocus={(event) => event.currentTarget.select()}
                    className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-canvas px-3 font-mono text-xs text-ink outline-none sm:text-sm"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void handleCopyWebhookSecret()}
                  >
                    {copiedWebhookSecret ? <Check /> : <Copy />}{" "}
                    {copiedWebhookSecret ? "Đã chép" : "Sao chép"}
                  </Button>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <Button
                  type="button"
                  onClick={() => {
                    setCreatedWebhookOnce(null);
                    setCopiedWebhookSecret(false);
                  }}
                >
                  Đóng
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* DIALOG 6: XÁC NHẬN XÓA WEBHOOK */}
      <Dialog
        open={Boolean(deleteWebhookTarget)}
        onOpenChange={(open) => {
          if (!open && !deleteWebhook.isPending) setDeleteWebhookTarget(null);
        }}
      >
        <DialogContent className="max-w-md p-5 sm:p-6">
          <DialogTitle>Xóa Webhook?</DialogTitle>
          <DialogDescription>
            {deleteWebhookTarget ? (
              <span>
                Endpoint{" "}
                <code className="break-all font-mono text-ink">
                  {deleteWebhookTarget.url}
                </code>{" "}
                sẽ bị xóa vĩnh viễn nếu chưa có lịch sử gửi, hoặc chuyển sang
                trạng thái tắt để giữ lại lịch sử gửi đã phát sinh.
              </span>
            ) : null}
          </DialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={deleteWebhook.isPending}
              onClick={() => setDeleteWebhookTarget(null)}
            >
              Hủy
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={deleteWebhook.isPending}
              onClick={handleConfirmDeleteWebhook}
            >
              {deleteWebhook.isPending ? "Đang xóa…" : "Xóa"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* DIALOG 7: THÊM TRƯỜNG KPI */}
      <Dialog
        open={createKpiOpen}
        onOpenChange={(open) => {
          if (!createKpiField.isPending) setCreateKpiOpen(open);
        }}
      >
        <DialogContent className="max-w-md p-5 sm:p-6">
          <DialogTitle>Thêm trường KPI</DialogTitle>
          <DialogDescription>
            Khai báo trường dữ liệu KPI mới để nhận từ POS hoặc API ngoài.
          </DialogDescription>

          <form className="mt-4 space-y-3.5" onSubmit={handleCreateKpiSubmit}>
            {kpiFormError ? (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 sm:text-sm"
              >
                {kpiFormError}
              </div>
            ) : null}

            <SettingsField
              label="Mã trường"
              hint="Bắt đầu bằng chữ thường (a-z), chỉ gồm chữ, số và dấu gạch dưới."
            >
              <Input
                required
                placeholder="Ví dụ: sales_target"
                value={kpiKey}
                onChange={(event) => {
                  setKpiFormError("");
                  setKpiKey(
                    event.target.value.replace(/[^a-zA-Z0-9_]/g, "_"),
                  );
                }}
              />
            </SettingsField>

            <SettingsField label="Tên hiển thị">
              <Input
                required
                maxLength={120}
                placeholder="Ví dụ: Doanh số mục tiêu"
                value={kpiLabel}
                onChange={(event) => {
                  setKpiFormError("");
                  setKpiLabel(event.target.value);
                }}
              />
            </SettingsField>

            <SettingsField label="Kiểu dữ liệu">
              <Select
                value={kpiFieldType}
                onChange={(event) =>
                  setKpiFieldType(
                    event.target.value as IntegrationKpiFieldDto["fieldType"],
                  )
                }
              >
                <option value="NUMBER">Số</option>
                <option value="TEXT">Văn bản</option>
                <option value="BOOLEAN">Đúng/Sai</option>
              </Select>
            </SettingsField>

            <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                className="size-4 accent-purple-600"
                checked={kpiRequired}
                onChange={(event) => setKpiRequired(event.target.checked)}
              />
              <span>Bắt buộc khi gửi sự kiện KPI</span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                disabled={createKpiField.isPending}
                onClick={() => setCreateKpiOpen(false)}
              >
                Hủy
              </Button>
              <Button
                type="submit"
                disabled={
                  createKpiField.isPending || !kpiKey.trim() || !kpiLabel.trim()
                }
              >
                {createKpiField.isPending ? "Đang lưu…" : "Thêm"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* DIALOG 8: XÁC NHẬN XÓA TRƯỜNG KPI */}
      <Dialog
        open={Boolean(deleteKpiTarget)}
        onOpenChange={(open) => {
          if (!open && !deleteKpiField.isPending) setDeleteKpiTarget(null);
        }}
      >
        <DialogContent className="max-w-md p-5 sm:p-6">
          <DialogTitle>Xóa trường KPI?</DialogTitle>
          <DialogDescription>
            {deleteKpiTarget ? (
              <span>
                Trường <strong className="text-ink">{deleteKpiTarget.label}</strong>{" "}
                (<code className="font-mono">{deleteKpiTarget.key}</code>) sẽ bị
                gỡ khỏi cấu hình KPI tích hợp.
              </span>
            ) : null}
          </DialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={deleteKpiField.isPending}
              onClick={() => setDeleteKpiTarget(null)}
            >
              Hủy
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={deleteKpiField.isPending}
              onClick={handleConfirmDeleteKpi}
            >
              {deleteKpiField.isPending ? "Đang xóa…" : "Xóa"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
