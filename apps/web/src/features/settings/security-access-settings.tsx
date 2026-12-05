"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type IpSecuritySettingsResponse = {
  autoUnblockMinutes: number;
  allowlistOnly: boolean;
};

type BlockedIp = {
  ipAddress: string;
  blockedAt: string;
  expiresAt: string | null;
  isPermanent: boolean;
  reason: string | null;
};

type AllowlistEntry = {
  id: string;
  cidrOrIp: string;
  note: string | null;
  createdAt: string;
  createdBy: { id: string; fullName: string } | null;
};

function getApiErrorMessage(error: unknown, fallback: string): string {
  const message = (
    error as { response?: { data?: { message?: string | string[] } } }
  )?.response?.data?.message;
  if (Array.isArray(message)) return message.join(", ");
  return message ?? fallback;
}

export function SecurityAccessSettings() {
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canReadSettings = hasPermission("security:read");
  const canUpdateSettings = hasPermission("security:update");
  const queryClient = useQueryClient();

  const [duration, setDuration] = useState(60);
  const [newIp, setNewIp] = useState("");
  const [permanent, setPermanent] = useState(false);

  const [allowInput, setAllowInput] = useState("");
  const [allowNote, setAllowNote] = useState("");

  const settings = useQuery({
    queryKey: ["security", "ip-settings"],
    queryFn: async () =>
      (await api.get<IpSecuritySettingsResponse>("/security/ip-settings")).data,
    enabled: canReadSettings,
  });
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

  useEffect(() => {
    if (settings.data) setDuration(settings.data.autoUnblockMinutes);
  }, [settings.data]);

  const refreshIpData = () => {
    void queryClient.invalidateQueries({ queryKey: ["security", "ip-blocks"] });
    void queryClient.invalidateQueries({ queryKey: ["security", "ip-settings"] });
    void queryClient.invalidateQueries({ queryKey: ["security", "ip-allowlist"] });
    void queryClient.invalidateQueries({ queryKey: ["security", "current-ip"] });
  };

  const updateSettings = useMutation({
    mutationFn: (payload: { autoUnblockMinutes: number; allowlistOnly?: boolean }) =>
      api.put("/security/ip-settings", payload),
    onSuccess: (_data, variables) => {
      refreshIpData();
      if (variables.allowlistOnly !== undefined) {
        toast.success(
          variables.allowlistOnly
            ? "Đã bật chế độ Nghiêm ngặt (chỉ cho phép IP trong danh sách trắng)."
            : "Đã tắt chế độ Nghiêm ngặt.",
        );
      } else {
        toast.success("Đã lưu thời gian tự mở chặn.");
      }
    },
    onError: (error) =>
      toast.error(getApiErrorMessage(error, "Không thể lưu cài đặt IP.")),
  });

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

  if (!canReadSettings) return null;

  const strictEnabled = Boolean(settings.data?.allowlistOnly);
  const currentIp = currentIpQuery.data?.ip ?? null;
  const currentIpAlreadyListed = Boolean(
    currentIp && allowlist.data?.some((entry) => entry.cidrOrIp === currentIp),
  );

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
              <h2 className="font-semibold text-ink">Danh sách trắng IP (Allowlist)</h2>
              <p className="text-sm text-ink-muted">
                IP hoặc dải CIDR trong danh sách trắng được ưu tiên cho qua (không bị tự chặn khi nhập sai mật khẩu và bỏ qua kiểm tra GeoIP).
              </p>
            </div>
          </div>
          <Badge tone={strictEnabled ? "amber" : "mint"}>
            {strictEnabled ? "Chế độ Nghiêm ngặt: BẬT" : "Chế độ Ưu tiên: BẬT"}
          </Badge>
        </div>

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas/60 px-4 py-3 text-sm">
          <div>
            <span className="text-ink-muted">IP hiện tại của bạn: </span>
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
              {currentIpAlreadyListed ? "Đã có trong danh sách" : "Thêm IP hiện tại"}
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
                  Địa chỉ IP hoặc dải CIDR
                  <Input
                    value={allowInput}
                    onChange={(event) => setAllowInput(event.target.value)}
                    placeholder="203.0.113.10 hoặc 203.0.113.0/24"
                    required
                  />
                </label>
                <label className="block space-y-1.5 text-sm font-medium">
                  Ghi chú (tùy chọn)
                  <Input
                    value={allowNote}
                    onChange={(event) => setAllowNote(event.target.value)}
                    placeholder="Văn phòng / VPN"
                    maxLength={200}
                  />
                </label>
              </div>
              <Button type="submit" disabled={addAllowlist.isPending}>
                <Plus className="size-4" /> Thêm vào danh sách trắng
              </Button>
              <p className="text-xs text-ink-muted">
                Hỗ trợ IPv4, IPv6 và dải CIDR (không cho phép /0).
              </p>
            </form>
          ) : null}

          <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/60 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-amber-950">
                Chế độ Nghiêm ngặt (chỉ cho IP trong danh sách trắng)
              </span>
              {canUpdateSettings ? (
                <Button
                  type="button"
                  size="sm"
                  variant={strictEnabled ? "secondary" : "danger"}
                  disabled={updateSettings.isPending || settings.isLoading}
                  onClick={() =>
                    updateSettings.mutate({
                      autoUnblockMinutes: Number(duration || settings.data?.autoUnblockMinutes || 60),
                      allowlistOnly: !strictEnabled,
                    })
                  }
                >
                  {strictEnabled ? "Tắt chế độ Nghiêm ngặt" : "Bật chế độ Nghiêm ngặt"}
                </Button>
              ) : null}
            </div>
            <p className="text-xs leading-relaxed text-amber-900">
              Cảnh báo: Khi bật, mọi IP không nằm trong danh sách trắng sẽ bị từ chối truy cập (trừ loopback máy chủ và endpoint health). Hệ thống chỉ cho bật khi IP hiện tại của bạn đã có trong danh sách trắng.
            </p>
          </div>
        </div>

        <div className="mt-5">
          <h3 className="mb-3 text-sm font-semibold text-ink">
            Danh sách IP / dải mạng được tin cậy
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
                        {new Date(entry.createdAt).toLocaleString("vi-VN")}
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

      {/* Khối 2: Chặn IP & cài đặt tự mở chặn */}
      <section className="rounded-card border border-border bg-card p-4 shadow-card sm:p-6">
        <div className="mb-5 flex items-center gap-3">
          <span className="rounded-xl bg-accent-purple/10 p-2 text-purple-700">
            <ShieldAlert className="size-5" />
          </span>
          <div>
            <h2 className="font-semibold text-ink">Giới hạn truy cập &amp; Chặn IP</h2>
            <p className="text-sm text-ink-muted">
              Chỉ cho phép IP xác định tại Việt Nam (khi bật GeoIP). Tự chặn IP ngoài danh sách trắng sau 5 lần đăng nhập sai trong 1 giờ.
            </p>
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
          <form
            className="space-y-3 rounded-xl border border-border p-4"
            onSubmit={(event) => {
              event.preventDefault();
              updateSettings.mutate({ autoUnblockMinutes: Number(duration) });
            }}
          >
            <label className="block space-y-1.5 text-sm font-medium">
              Tự mở chặn sau (phút)
              <Input
                type="number"
                min={5}
                max={10080}
                value={duration}
                onChange={(event) => setDuration(Number(event.target.value))}
                onFocus={() =>
                  settings.data && setDuration(settings.data.autoUnblockMinutes)
                }
                disabled={!canUpdateSettings}
              />
            </label>
            {canUpdateSettings ? (
              <Button type="submit" disabled={updateSettings.isPending}>
                Lưu
              </Button>
            ) : null}
            <p className="text-xs text-ink-muted">
              Giá trị áp dụng cho các lần tự chặn và chặn có thời hạn tiếp theo (5 phút đến 7 ngày).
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
                Không thể chặn IP đang dùng cho phiên quản trị hiện tại hoặc IP đang nằm trong danh sách trắng.
              </p>
            </form>
          ) : null}
        </div>
        <div className="mt-5">
          <h3 className="mb-3 text-sm font-semibold text-ink">
            Danh sách IP đang bị chặn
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
                          : entry.reason === "AUTO_LOGIN_FAILURES"
                            ? "5 lần đăng nhập sai"
                            : "Chặn thủ công"}
                      </td>
                      <td className="p-3">
                        {entry.isPermanent || !entry.expiresAt
                          ? "Không tự mở"
                          : new Date(entry.expiresAt).toLocaleString("vi-VN")}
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
    </div>
  );
}
