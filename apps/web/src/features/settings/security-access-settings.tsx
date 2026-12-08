"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe2, Plus, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { SECURITY_PERMISSIONS } from "@nexus/shared";
import { api } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import {
  type GeoIpStatusDto,
  type UpdateIpSecuritySettingsPayload,
  useIpSecuritySettings,
  useUpdateIpSecuritySettings,
} from "./api";
import { hasScopeAll } from "./permissions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatVnDateTime } from "@/lib/vn-time";

type BlockedIp = {
  ipAddress: string;
  blockedAt: string;
  expiresAt: string | null;
  isPermanent: boolean;
  reason: string | null;
};

type LockedAccountEntry = {
  key: string;
  userId: string | null;
  username: string | null;
  fullName: string | null;
  employeeNo: string | null;
  identifier: string | null;
  ipAddress: string | null;
  failedAttempts: number;
  lockedAt: string;
  expiresAt: string;
  retryAfterSeconds: number;
};

type AllowlistEntry = {
  id: string;
  cidrOrIp: string;
  note: string | null;
  createdAt: string;
  createdBy: { id: string; fullName: string } | null;
};

const DEFAULT_MAX_FAILED_ATTEMPTS = 5;
const DEFAULT_FAILURE_WINDOW_MINUTES = 60;
const DEFAULT_AUTO_UNBLOCK_MINUTES = 60;

const DEFAULT_GEO_IP_STATUS: GeoIpStatusDto = {
  enabled: false,
  allowedCountries: [],
  databaseReady: false,
  source: "ENV",
};

function getApiErrorMessage(error: unknown, fallback: string): string {
  const message = (
    error as { response?: { data?: { message?: string | string[] } } }
  )?.response?.data?.message;
  if (Array.isArray(message)) return message.join(", ");
  return message ?? fallback;
}

function parseIntegerInRange(
  raw: string,
  min: number,
  max: number,
): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < min || num > max) return null;
  return num;
}

export function SecurityAccessSettings() {
  const user = useAuthStore((state) => state.user);
  const canReadSettings = hasScopeAll(user, SECURITY_PERMISSIONS.READ);
  const canUpdateSettings = hasScopeAll(user, SECURITY_PERMISSIONS.UPDATE);
  const queryClient = useQueryClient();

  const [maxFailedInput, setMaxFailedInput] = useState(
    String(DEFAULT_MAX_FAILED_ATTEMPTS),
  );
  const [failureWindowInput, setFailureWindowInput] = useState(
    String(DEFAULT_FAILURE_WINDOW_MINUTES),
  );
  const [durationInput, setDurationInput] = useState(
    String(DEFAULT_AUTO_UNBLOCK_MINUTES),
  );
  const [ipSettingsError, setIpSettingsError] = useState("");
  const [newIp, setNewIp] = useState("");
  const [permanent, setPermanent] = useState(false);

  const [allowInput, setAllowInput] = useState("");
  const [allowNote, setAllowNote] = useState("");

  const settings = useIpSecuritySettings(canReadSettings);
  const updateSettingsMutation = useUpdateIpSecuritySettings();
  const currentIpQuery = useQuery({
    queryKey: ["security", "current-ip"],
    queryFn: async () =>
      (await api.get<{ ip: string | null }>("/security/current-ip")).data,
    enabled: canReadSettings,
  });
  const allowlist = useQuery({
    queryKey: ["security", "ip-allowlist"],
    queryFn: async () =>
      (await api.get<AllowlistEntry[]>("/security/ip-allowlist")).data,
    enabled: canReadSettings,
  });
  const blockedIps = useQuery({
    queryKey: ["security", "ip-blocks"],
    queryFn: async () => (await api.get<BlockedIp[]>("/security/ip-blocks")).data,
    enabled: canReadSettings,
  });
  const lockedAccounts = useQuery({
    queryKey: ["security", "account-locks"],
    queryFn: async () =>
      (await api.get<LockedAccountEntry[]>("/security/account-locks")).data,
    enabled: canReadSettings,
    refetchInterval: 15_000,
  });

  useEffect(() => {
    if (!settings.data) return;
    setMaxFailedInput(
      String(settings.data.maxFailedAttempts ?? DEFAULT_MAX_FAILED_ATTEMPTS),
    );
    setFailureWindowInput(
      String(
        settings.data.failureWindowMinutes ?? DEFAULT_FAILURE_WINDOW_MINUTES,
      ),
    );
    setDurationInput(
      String(settings.data.autoUnblockMinutes ?? DEFAULT_AUTO_UNBLOCK_MINUTES),
    );
    setIpSettingsError("");
  }, [settings.data]);

  const refreshIpData = () => {
    void queryClient.invalidateQueries({ queryKey: ["security", "ip-blocks"] });
    void queryClient.invalidateQueries({ queryKey: ["security", "account-locks"] });
    void queryClient.invalidateQueries({ queryKey: ["security", "ip-settings"] });
    void queryClient.invalidateQueries({ queryKey: ["security", "ip-allowlist"] });
    void queryClient.invalidateQueries({ queryKey: ["security", "current-ip"] });
  };

  const handleUpdateIpSettings = (
    payload: UpdateIpSecuritySettingsPayload,
    mode: "thresholds" | "strict",
  ) => {
    updateSettingsMutation.mutate(payload, {
      onSuccess: () => {
        setIpSettingsError("");
        if (mode === "strict" && payload.allowlistOnly !== undefined) {
          toast.success(
            payload.allowlistOnly
              ? "Đã bật chế độ Nghiêm ngặt (chỉ cho phép IP trong danh sách trắng)."
              : "Đã tắt chế độ Nghiêm ngặt.",
          );
        } else {
          toast.success("Đã lưu cấu hình chặn IP.");
        }
      },
      onError: (error) => {
        const msg = getApiErrorMessage(error, "Không thể lưu cài đặt IP.");
        if (mode === "thresholds") setIpSettingsError(msg);
        toast.error(msg);
      },
    });
  };

  const addAllowlist = useMutation({
    mutationFn: (payload: { ipOrCidr: string; note?: string }) =>
      api.post("/security/ip-allowlist", payload),
    onSuccess: (_data, variables) => {
      setAllowInput("");
      setAllowNote("");
      refreshIpData();
      toast.success(`Đã thêm ${variables.ipOrCidr} vào danh sách trắng.`);
    },
    onError: (error) =>
      toast.error(
        getApiErrorMessage(error, "Không thể thêm IP/CIDR vào danh sách trắng."),
      ),
  });

  const removeAllowlist = useMutation({
    mutationFn: (id: string) => api.delete(`/security/ip-allowlist/${id}`),
    onSuccess: () => {
      refreshIpData();
      toast.success("Đã xóa khỏi danh sách trắng.");
    },
    onError: (error) =>
      toast.error(
        getApiErrorMessage(error, "Không thể xóa mục khỏi danh sách trắng."),
      ),
  });

  const blockIp = useMutation({
    mutationFn: () =>
      api.put(`/security/ip-blocks/${encodeURIComponent(newIp.trim())}`, {
        isPermanent: permanent,
      }),
    onSuccess: () => {
      setNewIp("");
      refreshIpData();
      toast.success("Đã chặn IP.");
    },
    onError: (error) =>
      toast.error(
        getApiErrorMessage(
          error,
          "Không thể chặn IP. Hãy kiểm tra địa chỉ và thử lại.",
        ),
      ),
  });

  const unblockIp = useMutation({
    mutationFn: (ip: string) => api.delete(`/security/ip-blocks/${encodeURIComponent(ip)}`),
    onSuccess: refreshIpData,
    onError: () => toast.error("Không thể mở chặn IP."),
  });

  const unlockAccount = useMutation({
    mutationFn: (key: string) =>
      api.delete(`/security/account-locks/${encodeURIComponent(key)}`),
    onSuccess: () => {
      refreshIpData();
      toast.success("Đã mở khóa tài khoản.");
    },
    onError: () => toast.error("Không thể mở khóa tài khoản."),
  });

  if (!canReadSettings) return null;

  const strictEnabled = Boolean(settings.data?.allowlistOnly);
  const currentIp = currentIpQuery.data?.ip ?? null;
  const currentIpAlreadyListed = Boolean(
    currentIp && allowlist.data?.some((entry) => entry.cidrOrIp === currentIp),
  );
  const geoIp: GeoIpStatusDto = settings.data?.geoIp ?? DEFAULT_GEO_IP_STATUS;
  const savedMaxFailed =
    settings.data?.maxFailedAttempts ?? DEFAULT_MAX_FAILED_ATTEMPTS;
  const savedFailureWindow =
    settings.data?.failureWindowMinutes ?? DEFAULT_FAILURE_WINDOW_MINUTES;
  const savedAutoUnblock =
    settings.data?.autoUnblockMinutes ?? DEFAULT_AUTO_UNBLOCK_MINUTES;

  const displayMaxFailed =
    parseIntegerInRange(maxFailedInput, 3, 50) ?? savedMaxFailed;
  const displayFailureWindow =
    parseIntegerInRange(failureWindowInput, 5, 1440) ?? savedFailureWindow;
  const isThresholdDirty =
    maxFailedInput.trim() !== String(savedMaxFailed) ||
    failureWindowInput.trim() !== String(savedFailureWindow) ||
    durationInput.trim() !== String(savedAutoUnblock);

  const handleSaveThresholds = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canUpdateSettings || settings.isLoading || updateSettingsMutation.isPending) {
      return;
    }

    const maxFailedAttempts = parseIntegerInRange(maxFailedInput, 3, 50);
    if (maxFailedAttempts === null) {
      const msg = "Số lần sai tối đa phải là số nguyên từ 3 đến 50 lần.";
      setIpSettingsError(msg);
      toast.error(msg);
      return;
    }

    const failureWindowMinutes = parseIntegerInRange(failureWindowInput, 5, 1440);
    if (failureWindowMinutes === null) {
      const msg = "Cửa sổ đếm phải là số nguyên từ 5 đến 1440 phút.";
      setIpSettingsError(msg);
      toast.error(msg);
      return;
    }

    const autoUnblockMinutes = parseIntegerInRange(durationInput, 5, 10080);
    if (autoUnblockMinutes === null) {
      const msg = "Thời gian tự mở chặn phải là số nguyên từ 5 đến 10080 phút.";
      setIpSettingsError(msg);
      toast.error(msg);
      return;
    }

    setIpSettingsError("");
    handleUpdateIpSettings(
      {
        maxFailedAttempts,
        failureWindowMinutes,
        autoUnblockMinutes,
      },
      "thresholds",
    );
  };

  const handleResetThresholds = () => {
    setMaxFailedInput(String(savedMaxFailed));
    setFailureWindowInput(String(savedFailureWindow));
    setDurationInput(String(savedAutoUnblock));
    setIpSettingsError("");
  };

  return (
    <div className="space-y-5">
      {/* Khối 1: Danh sách trắng IP & chế độ Nghiêm ngặt */}
      <section className="rounded-card border border-border bg-card p-4 shadow-card sm:p-6">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-emerald-500/10 p-2 text-emerald-700">
              <ShieldCheck className="size-5" />
            </span>
            <div>
              <h2 className="font-semibold text-ink">Danh sách trắng IP</h2>
              <p className="text-sm text-ink-muted">
                IP được tin cậy luôn qua trước giới hạn tốc độ, bộ đếm sai mật khẩu và GeoIP; nên thêm IP cửa hàng vào đây.
              </p>
            </div>
          </div>
          <Badge tone={strictEnabled ? "amber" : "mint"}>
            {strictEnabled ? "Nghiêm ngặt" : "Ưu tiên"}
          </Badge>
        </div>

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas/60 px-4 py-3 text-sm">
          <div>
            <span className="text-ink-muted">IP hiện tại: </span>
            <span className="font-mono font-semibold text-ink">
              {currentIp ?? "Không xác định"}
            </span>
          </div>
          {canUpdateSettings && currentIp ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={addAllowlist.isPending || currentIpAlreadyListed}
              onClick={() =>
                addAllowlist.mutate({ ipOrCidr: currentIp, note: "IP quản trị" })
              }
            >
              <Plus className="size-4" />
              {currentIpAlreadyListed ? "Đã thêm" : "IP của tôi"}
            </Button>
          ) : null}
        </div>

        <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
          {canUpdateSettings ? (
            <form
              className="space-y-3 rounded-xl border border-border p-4"
              onSubmit={(event) => {
                event.preventDefault();
                addAllowlist.mutate({
                  ipOrCidr: allowInput.trim(),
                  note: allowNote.trim() || undefined,
                });
              }}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1.5 text-sm font-medium">
                  IP / CIDR
                  <Input
                    value={allowInput}
                    onChange={(event) => setAllowInput(event.target.value)}
                    placeholder="203.0.113.10 hoặc 203.0.113.0/24"
                    required
                  />
                </label>
                <label className="block space-y-1.5 text-sm font-medium">
                  Ghi chú
                  <Input
                    value={allowNote}
                    onChange={(event) => setAllowNote(event.target.value)}
                    placeholder="Văn phòng / VPN"
                    maxLength={200}
                  />
                </label>
              </div>
              <Button type="submit" disabled={addAllowlist.isPending}>
                <Plus className="size-4" /> Thêm
              </Button>
              <p className="text-xs text-ink-muted">
                Hỗ trợ IPv4, IPv6, CIDR (cấm /0).
              </p>
            </form>
          ) : null}

          <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/60 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-amber-950">
                Chế độ nghiêm ngặt
              </span>
              {canUpdateSettings ? (
                <Button
                  type="button"
                  size="sm"
                  variant={strictEnabled ? "secondary" : "danger"}
                  disabled={updateSettingsMutation.isPending || settings.isLoading}
                  onClick={() =>
                    handleUpdateIpSettings(
                      { allowlistOnly: !strictEnabled },
                      "strict",
                    )
                  }
                >
                  {strictEnabled ? "Tắt nghiêm ngặt" : "Bật nghiêm ngặt"}
                </Button>
              ) : null}
            </div>
            <p className="text-xs leading-relaxed text-amber-900">
              Cảnh báo: Chỉ cho phép IP trong danh sách trắng (trừ loopback/health); cần có IP của bạn trước khi bật.
            </p>
          </div>
        </div>

        <div className="mt-5">
          <h3 className="mb-3 text-sm font-semibold text-ink">
            IP được tin cậy
          </h3>
          {allowlist.isLoading ? (
            <p className="text-sm text-ink-muted">Đang tải…</p>
          ) : !allowlist.data?.length ? (
            <p className="rounded-xl bg-canvas p-4 text-sm text-ink-muted">
              Chưa có IP hoặc dải CIDR nào trong danh sách trắng.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-left text-sm">
                <thead className="bg-canvas text-ink-muted">
                  <tr>
                    <th className="p-3">IP / Dải CIDR</th>
                    <th className="p-3">Ghi chú</th>
                    <th className="p-3">Người thêm</th>
                    <th className="p-3">Ngày thêm</th>
                    <th className="p-3"></th>
                  </tr>
                </thead>
                <tbody>
                  {allowlist.data.map((entry) => (
                    <tr key={entry.id} className="border-t border-border">
                      <td className="p-3 font-mono font-medium text-ink">
                        {entry.cidrOrIp}
                      </td>
                      <td className="p-3 text-ink-muted">{entry.note || "—"}</td>
                      <td className="p-3 text-ink-muted">
                        {entry.createdBy?.fullName ?? "Hệ thống / CLI"}
                      </td>
                      <td className="p-3 tabular-nums text-ink-muted">
                        {formatVnDateTime(entry.createdAt)}
                      </td>
                      <td className="p-3 text-right">
                        {canUpdateSettings ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={removeAllowlist.isPending}
                            onClick={() => removeAllowlist.mutate(entry.id)}
                          >
                            <Trash2 className="size-3.5" /> Xóa
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Khối 2: Chặn IP & cài đặt ngưỡng đăng nhập sai / tự mở chặn */}
      <section className="rounded-card border border-border bg-card p-4 shadow-card sm:p-6">
        <div className="mb-5 flex items-center gap-3">
          <span className="rounded-xl bg-accent-purple/10 p-2 text-purple-700">
            <ShieldAlert className="size-5" />
          </span>
          <div>
            <h2 className="font-semibold text-ink">Chặn IP</h2>
            <p className="text-sm text-ink-muted">
              Khóa tạm tài khoản sau{" "}
              <strong className="text-ink">{displayMaxFailed}</strong> lần đăng
              nhập sai trong{" "}
              <strong className="text-ink">{displayFailureWindow}</strong> phút;
              chỉ chặn IP khi từ 20 tài khoản khác nhau cùng sai.
            </p>
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
          <form
            className="space-y-3 rounded-xl border border-border p-4"
            onSubmit={handleSaveThresholds}
          >
            {ipSettingsError ? (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 sm:text-sm"
              >
                {ipSettingsError}
              </div>
            ) : null}
            <fieldset
              disabled={!canUpdateSettings || settings.isLoading}
              className="grid gap-3 sm:grid-cols-3"
            >
              <label className="block space-y-1.5 text-sm font-medium">
                Số lần sai tối đa (tài khoản)
                <Input
                  type="number"
                  min={3}
                  max={50}
                  step={1}
                  required
                  value={maxFailedInput}
                  onChange={(event) => {
                    setIpSettingsError("");
                    setMaxFailedInput(event.target.value);
                  }}
                />
                <span className="block text-xs font-normal text-ink-muted">
                  3–50 lần (mặc định 5)
                </span>
              </label>

              <label className="block space-y-1.5 text-sm font-medium">
                Cửa sổ đếm (phút)
                <Input
                  type="number"
                  min={5}
                  max={1440}
                  step={1}
                  required
                  value={failureWindowInput}
                  onChange={(event) => {
                    setIpSettingsError("");
                    setFailureWindowInput(event.target.value);
                  }}
                />
                <span className="block text-xs font-normal text-ink-muted">
                  5–1440 phút (mặc định 60)
                </span>
              </label>

              <label className="block space-y-1.5 text-sm font-medium">
                Tự mở chặn (phút)
                <Input
                  type="number"
                  min={5}
                  max={10080}
                  step={1}
                  required
                  value={durationInput}
                  onChange={(event) => {
                    setIpSettingsError("");
                    setDurationInput(event.target.value);
                  }}
                />
                <span className="block text-xs font-normal text-ink-muted">
                  5–10080 phút (mặc định 60)
                </span>
              </label>
            </fieldset>

            {canUpdateSettings ? (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="submit"
                  disabled={updateSettingsMutation.isPending || settings.isLoading}
                >
                  Lưu
                </Button>
                {isThresholdDirty ? (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={updateSettingsMutation.isPending}
                    onClick={handleResetThresholds}
                  >
                    Đặt lại
                  </Button>
                ) : null}
              </div>
            ) : null}
            <p className="text-xs text-ink-muted">
              Khóa tạm tài khoản sau {displayMaxFailed} lần sai trong{" "}
              {displayFailureWindow} phút; áp dụng tự mở khóa/chặn IP khi có
              từ 20 tài khoản cùng sai.
            </p>
          </form>
          {canUpdateSettings ? (
            <form
              className="space-y-3 rounded-xl border border-border p-4"
              onSubmit={(event) => {
                event.preventDefault();
                blockIp.mutate();
              }}
            >
              <label className="block space-y-1.5 text-sm font-medium">
                Chặn IP thủ công
                <Input
                  value={newIp}
                  onChange={(event) => setNewIp(event.target.value)}
                  placeholder="203.0.113.10"
                  required
                />
              </label>
              <label className="flex items-center gap-2 text-sm text-ink-muted">
                <input
                  type="checkbox"
                  checked={permanent}
                  onChange={(event) => setPermanent(event.target.checked)}
                />
                Chặn vĩnh viễn
              </label>
              <Button type="submit" variant="danger" disabled={blockIp.isPending}>
                Chặn IP
              </Button>
              <p className="text-xs text-ink-muted">
                Không thể chặn IP hiện tại hoặc IP trong danh sách trắng.
              </p>
            </form>
          ) : null}
        </div>
        <div className="mt-5">
          <h3 className="mb-3 text-sm font-semibold text-ink">
            Tài khoản đang tạm khóa (nhập sai mật khẩu)
          </h3>
          {lockedAccounts.isLoading ? (
            <p className="text-sm text-ink-muted">Đang tải…</p>
          ) : !lockedAccounts.data?.length ? (
            <p className="rounded-xl bg-canvas p-4 text-sm text-ink-muted">
              Hiện không có tài khoản bị tạm khóa đăng nhập.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-left text-sm">
                <thead className="bg-canvas text-ink-muted">
                  <tr>
                    <th className="p-3">Tài khoản</th>
                    <th className="p-3">IP gần nhất</th>
                    <th className="p-3">Số lần sai</th>
                    <th className="p-3">Tự mở lúc</th>
                    <th className="p-3"></th>
                  </tr>
                </thead>
                <tbody>
                  {lockedAccounts.data.map((entry) => (
                    <tr key={entry.key} className="border-t border-border">
                      <td className="p-3">
                        <div className="font-medium text-ink">
                          {entry.fullName
                            ? `${entry.fullName}${entry.username ? ` (${entry.username})` : ""}`
                            : entry.username || entry.identifier || entry.key}
                        </div>
                        {entry.employeeNo ? (
                          <div className="text-xs text-ink-muted">
                            {entry.employeeNo}
                          </div>
                        ) : null}
                      </td>
                      <td className="p-3 font-mono text-ink-muted">
                        {entry.ipAddress || "—"}
                      </td>
                      <td className="p-3 tabular-nums">
                        {entry.failedAttempts} lần
                      </td>
                      <td className="p-3 tabular-nums text-ink-muted">
                        {formatVnDateTime(entry.expiresAt)}
                      </td>
                      <td className="p-3 text-right">
                        {canUpdateSettings ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={unlockAccount.isPending}
                            onClick={() => unlockAccount.mutate(entry.key)}
                          >
                            Mở khóa
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="mt-5">
          <h3 className="mb-3 text-sm font-semibold text-ink">
            IP đang bị chặn
          </h3>
          {blockedIps.isLoading ? (
            <p className="text-sm text-ink-muted">Đang tải…</p>
          ) : !blockedIps.data?.length ? (
            <p className="rounded-xl bg-canvas p-4 text-sm text-ink-muted">
              Hiện không có IP bị chặn.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-left text-sm">
                <thead className="bg-canvas text-ink-muted">
                  <tr>
                    <th className="p-3">Địa chỉ IP</th>
                    <th className="p-3">Lý do</th>
                    <th className="p-3">Mở chặn</th>
                    <th className="p-3"></th>
                  </tr>
                </thead>
                <tbody>
                  {blockedIps.data.map((entry) => (
                    <tr key={entry.ipAddress} className="border-t border-border">
                      <td className="p-3 font-mono">{entry.ipAddress}</td>
                      <td className="p-3">
                        {entry.isPermanent
                          ? "Vĩnh viễn"
                          : entry.reason === "AUTO_LOGIN_FAILURES" ||
                              entry.reason ===
                                "AUTO_MULTI_ACCOUNT_LOGIN_FAILURES"
                            ? "Quá ngưỡng đăng nhập sai"
                            : "Chặn thủ công"}
                      </td>
                      <td className="p-3">
                        {entry.isPermanent || !entry.expiresAt
                          ? "Không tự mở"
                          : formatVnDateTime(entry.expiresAt)}
                      </td>
                      <td className="p-3 text-right">
                        {canUpdateSettings ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => unblockIp.mutate(entry.ipAddress)}
                          >
                            Mở chặn
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Khối 3: Lọc quốc gia GeoIP (chỉ đọc từ biến môi trường máy chủ) */}
      <section className="rounded-card border border-border bg-card p-4 shadow-card sm:p-6">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-accent-cyan/15 p-2 text-cyan-700">
              <Globe2 className="size-5" />
            </span>
            <div>
              <h2 className="font-semibold text-ink">Lọc quốc gia GeoIP</h2>
              <p className="text-sm text-ink-muted">
                Cấu hình qua biến môi trường máy chủ (ENV).
              </p>
            </div>
          </div>
          <Badge tone={geoIp.enabled ? "mint" : "neutral"}>
            {geoIp.enabled ? "Đang bật" : "Đang tắt"}
          </Badge>
        </div>

        {settings.isLoading ? (
          <p className="text-sm text-ink-muted">Đang tải…</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-border bg-canvas/60 px-4 py-3">
              <div className="text-xs font-medium text-ink-muted">
                Trạng thái lọc
              </div>
              <div className="mt-1.5">
                <Badge tone={geoIp.enabled ? "mint" : "neutral"}>
                  {geoIp.enabled ? "Đang bật" : "Đang tắt"}
                </Badge>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-canvas/60 px-4 py-3">
              <div className="text-xs font-medium text-ink-muted">
                Quốc gia cho phép
              </div>
              <div className="mt-1.5 font-mono text-sm font-semibold text-ink">
                {geoIp.allowedCountries.length > 0
                  ? geoIp.allowedCountries.join(", ")
                  : "Không giới hạn"}
              </div>
            </div>

            <div className="rounded-xl border border-border bg-canvas/60 px-4 py-3">
              <div className="text-xs font-medium text-ink-muted">
                Cơ sở dữ liệu GeoIP
              </div>
              <div className="mt-1.5">
                <Badge
                  tone={
                    geoIp.databaseReady
                      ? "mint"
                      : geoIp.enabled
                        ? "amber"
                        : "neutral"
                  }
                >
                  {geoIp.databaseReady ? "Sẵn sàng" : "Chưa nạp"}
                </Badge>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
