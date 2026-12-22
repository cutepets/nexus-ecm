'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import {
  ChevronLeft,
  ChevronRight,
  LogOut,
  MonitorSmartphone,
  RefreshCw,
  Search,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { DataTable } from '@/components/shared/data-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useAuthStore } from '@/stores/auth-store';
import {
  type ActiveUserSessionDto,
  type SessionPolicySettingsResponse,
  type UpdateSessionPolicySettingsPayload,
  getSettingsErrorStatus,
  useActiveSessions,
  useRevokeAllSessions,
  useRevokeSession,
  useSessionSettings,
  useUpdateSessionSettings,
} from './api';
import { isAdminUser } from './permissions';
import {
  SettingsCard,
  SettingsField,
  extractApiErrorMessage,
  formatTimeHHMM,
  type RegisterSettingsForm,
} from './ui';

interface SessionPolicyFormState {
  accessTokenTtlMinutes: string;
  refreshTokenTtlDays: string;
  idleTimeoutMinutes: string;
  maxConcurrentSessions: string;
}

const DEFAULT_SESSION_FORM: SessionPolicyFormState = {
  accessTokenTtlMinutes: '15',
  refreshTokenTtlDays: '7',
  idleTimeoutMinutes: '0',
  maxConcurrentSessions: '0',
};

const ROLE_LABELS: Record<string, string> = {
  admin: 'Quản trị',
  manager: 'Quản lý',
  hr: 'Nhân sự',
  employee: 'Nhân viên',
};

function toSessionForm(data: SessionPolicySettingsResponse): SessionPolicyFormState {
  return {
    accessTokenTtlMinutes: String(data.accessTokenTtlMinutes),
    refreshTokenTtlDays: String(data.refreshTokenTtlDays),
    idleTimeoutMinutes: String(data.idleTimeoutMinutes),
    maxConcurrentSessions: String(data.maxConcurrentSessions),
  };
}

function isSessionFormEqual(a: SessionPolicyFormState, b: SessionPolicyFormState): boolean {
  return (
    a.accessTokenTtlMinutes === b.accessTokenTtlMinutes &&
    a.refreshTokenTtlDays === b.refreshTokenTtlDays &&
    a.idleTimeoutMinutes === b.idleTimeoutMinutes &&
    a.maxConcurrentSessions === b.maxConcurrentSessions
  );
}

function validateAndParseSessionForm(
  form: SessionPolicyFormState,
): { ok: true; payload: UpdateSessionPolicySettingsPayload } | { ok: false; error: string } {
  const accessRaw = form.accessTokenTtlMinutes.trim();
  const refreshRaw = form.refreshTokenTtlDays.trim();
  const idleRaw = form.idleTimeoutMinutes.trim();
  const maxRaw = form.maxConcurrentSessions.trim();

  const accessTokenTtlMinutes = Number(accessRaw);
  if (
    !accessRaw ||
    !Number.isInteger(accessTokenTtlMinutes) ||
    accessTokenTtlMinutes < 5 ||
    accessTokenTtlMinutes > 1440
  ) {
    return {
      ok: false,
      error: 'Thời hạn Access Token phải là số nguyên từ 5 đến 1440 phút.',
    };
  }

  const refreshTokenTtlDays = Number(refreshRaw);
  if (
    !refreshRaw ||
    !Number.isInteger(refreshTokenTtlDays) ||
    refreshTokenTtlDays < 1 ||
    refreshTokenTtlDays > 90
  ) {
    return {
      ok: false,
      error: 'Thời hạn phiên đăng nhập phải là số nguyên từ 1 đến 90 ngày.',
    };
  }

  const idleTimeoutMinutes = Number(idleRaw);
  if (!idleRaw || !Number.isInteger(idleTimeoutMinutes) || idleTimeoutMinutes < 0) {
    return {
      ok: false,
      error: 'Thời gian tự đăng xuất phải là 0 (tắt) hoặc số nguyên từ 5 đến 1440 phút.',
    };
  }
  if (idleTimeoutMinutes >= 1 && idleTimeoutMinutes <= 4) {
    return {
      ok: false,
      error: 'Không hỗ trợ giá trị từ 1 đến 4 phút. Hãy nhập 0 để tắt hoặc từ 5 đến 1440 phút.',
    };
  }
  if (idleTimeoutMinutes > 1440) {
    return {
      ok: false,
      error: 'Thời gian tự đăng xuất tối đa là 1440 phút (24 giờ).',
    };
  }

  const maxConcurrentSessions = Number(maxRaw);
  if (
    !maxRaw ||
    !Number.isInteger(maxConcurrentSessions) ||
    maxConcurrentSessions < 0 ||
    maxConcurrentSessions > 20
  ) {
    return {
      ok: false,
      error: 'Số thiết bị đăng nhập tối đa phải là 0 (không giới hạn) hoặc từ 1 đến 20.',
    };
  }

  return {
    ok: true,
    payload: {
      accessTokenTtlMinutes,
      refreshTokenTtlDays,
      idleTimeoutMinutes,
      maxConcurrentSessions,
    },
  };
}

function formatSessionDateTime(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function formatRoleLabel(role: string): string {
  return ROLE_LABELS[role.toLowerCase()] ?? role;
}

export function SecuritySessionsSettingsSection({
  canRead,
  canUpdate,
  registerForm,
}: {
  canRead: boolean;
  canUpdate: boolean;
  registerForm: RegisterSettingsForm;
}) {
  const user = useAuthStore((state) => state.user);
  const canRevokeAll = isAdminUser(user) && canUpdate;

  const settingsQuery = useSessionSettings(canRead);
  const updateSettings = useUpdateSessionSettings();

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const sessionsQuery = useActiveSessions(
    { search: debouncedSearch || undefined, page, pageSize },
    canRead,
  );
  const total = sessionsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, sessionsQuery.data?.totalPages ?? 1);

  // Thu hồi hết phiên ở trang cuối thì lùi về trang còn dữ liệu.
  useEffect(() => {
    if (sessionsQuery.data && !sessionsQuery.isPlaceholderData && page > totalPages) {
      setPage(totalPages);
    }
  }, [page, sessionsQuery.data, sessionsQuery.isPlaceholderData, totalPages]);

  const revokeSession = useRevokeSession();
  const revokeAllSessions = useRevokeAllSessions();

  const [form, setForm] = useState<SessionPolicyFormState>(DEFAULT_SESSION_FORM);
  const [savedForm, setSavedForm] = useState<SessionPolicyFormState>(DEFAULT_SESSION_FORM);
  const [validationError, setValidationError] = useState('');
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const [revokeTarget, setRevokeTarget] = useState<ActiveUserSessionDto | null>(null);
  const [revokeAllOpen, setRevokeAllOpen] = useState(false);
  const [keepCurrentSession, setKeepCurrentSession] = useState(true);
  const [adminPassword, setAdminPassword] = useState('');

  useEffect(() => {
    if (!settingsQuery.data) return;
    const next = toSessionForm(settingsQuery.data);
    setForm(next);
    setSavedForm(next);
    setValidationError('');
    setSavedAt(formatTimeHHMM(settingsQuery.data.updatedAt));
  }, [settingsQuery.data]);

  const isDirty = useMemo(() => !isSessionFormEqual(form, savedForm), [form, savedForm]);

  const formRef = useRef(form);
  formRef.current = form;

  const handleSave = useCallback(() => {
    if (!canUpdate || settingsQuery.isLoading || updateSettings.isPending) {
      return;
    }
    const check = validateAndParseSessionForm(formRef.current);
    if (!check.ok) {
      setValidationError(check.error);
      toast.error(check.error);
      return;
    }

    setValidationError('');
    updateSettings.mutate(check.payload, {
      onSuccess: (updated) => {
        const next = toSessionForm(updated);
        setForm(next);
        setSavedForm(next);
        setSavedAt(formatTimeHHMM(new Date()));
        toast.success('Đã lưu cài đặt phiên đăng nhập.');
      },
      onError: (error) => {
        const message = extractApiErrorMessage(error, 'Không thể lưu cài đặt phiên đăng nhập.');
        setValidationError(message);
        toast.error(message);
      },
    });
  }, [canUpdate, settingsQuery.isLoading, updateSettings]);

  const handleReset = useCallback(() => {
    setForm(savedForm);
    setValidationError('');
  }, [savedForm]);

  const revokePending = revokeSession.isPending;
  const columns = useMemo<ColumnDef<ActiveUserSessionDto>[]>(
    () => [
      {
        id: 'employee',
        header: 'Nhân viên',
        enableSorting: false,
        cell: ({ row: { original: session } }) => (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium text-ink">{session.employeeName}</span>
              {session.isCurrentSession ? <Badge tone="mint">Phiên này</Badge> : null}
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {[session.employeeCode, `@${session.username}`].filter(Boolean).join(' · ')}
            </div>
            {session.roles.length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-1">
                {session.roles.map((role) => (
                  <Badge key={role} tone="neutral">
                    {formatRoleLabel(role)}
                  </Badge>
                ))}
              </div>
            ) : null}
          </>
        ),
      },
      {
        id: 'device',
        header: 'Thiết bị',
        enableSorting: false,
        cell: ({ row: { original: session } }) => (
          <span
            className="line-clamp-2 max-w-56 whitespace-normal break-words text-xs text-ink"
            title={session.deviceInfo ?? undefined}
          >
            {session.deviceInfo || 'Không xác định'}
          </span>
        ),
      },
      {
        id: 'ip',
        header: 'IP',
        enableSorting: false,
        cell: ({ row: { original: session } }) => (
          <span className="font-mono text-xs text-ink">{session.ip || '—'}</span>
        ),
      },
      {
        id: 'activity',
        header: 'Hoạt động cuối / Hết hạn',
        enableSorting: false,
        cell: ({ row: { original: session } }) => (
          <div className="text-xs tabular-nums">
            <div className="text-ink">
              {formatSessionDateTime(session.lastActivityAt ?? session.createdAt)}
            </div>
            <div className="mt-0.5 text-ink-subtle">
              Hết hạn: {formatSessionDateTime(session.expiresAt)}
            </div>
          </div>
        ),
      },
      ...(canUpdate
        ? [
            {
              id: 'actions',
              header: 'Thao tác',
              enableSorting: false,
              cell: ({ row: { original: session } }) => (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                  disabled={revokePending}
                  onClick={() => setRevokeTarget(session)}
                >
                  <LogOut className="size-3.5" /> Thu hồi
                </Button>
              ),
            } satisfies ColumnDef<ActiveUserSessionDto>,
          ]
        : []),
    ],
    [canUpdate, revokePending],
  );

  const isForbidden = getSettingsErrorStatus(settingsQuery.error) === 403;
  const isError = settingsQuery.isError && !isForbidden;

  useEffect(() => {
    registerForm({
      hasSaveBar: canUpdate && !isError && !isForbidden,
      isDirty: canUpdate && isDirty,
      isSaving: updateSettings.isPending,
      savedAt,
      save: handleSave,
      reset: handleReset,
    });
  }, [
    canUpdate,
    handleReset,
    handleSave,
    isDirty,
    isError,
    isForbidden,
    registerForm,
    savedAt,
    updateSettings.isPending,
  ]);

  if (isForbidden || isError) {
    return (
      <div className="rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
        Không thể tải cài đặt phiên đăng nhập. Hãy kiểm tra quyền truy cập của tài khoản.
      </div>
    );
  }

  const disabled = !canUpdate || settingsQuery.isLoading;
  const activeSessionCount =
    settingsQuery.data?.activeSessionCount ?? sessionsQuery.data?.total ?? 0;
  const activeUserCount = settingsQuery.data?.activeUserCount ?? 0;
  const sessions = sessionsQuery.data?.items ?? [];
  const emptyTitle = debouncedSearch
    ? 'Không tìm thấy phiên đăng nhập khớp từ khóa.'
    : 'Hiện không có phiên đăng nhập nào đang hoạt động.';

  const updateField = (patch: Partial<SessionPolicyFormState>) => {
    setValidationError('');
    setForm((prev) => ({ ...prev, ...patch }));
  };

  const handleConfirmRevokeOne = () => {
    if (!revokeTarget || !canUpdate || revokeSession.isPending) return;
    const target = revokeTarget;
    revokeSession.mutate(target.id, {
      onSuccess: (res) => {
        setRevokeTarget(null);
        toast.success(
          res.alreadyRevoked
            ? 'Phiên này đã được thu hồi trước đó.'
            : `Đã thu hồi phiên của ${target.employeeName}.`,
        );
      },
      onError: (error) => {
        toast.error(extractApiErrorMessage(error, 'Không thể thu hồi phiên đăng nhập.'));
      },
    });
  };

  const handleConfirmRevokeAll = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canRevokeAll || revokeAllSessions.isPending) return;
    const trimmedPassword = adminPassword.trim();
    revokeAllSessions.mutate(
      {
        keepCurrentSession,
        ...(trimmedPassword ? { adminPassword: trimmedPassword } : {}),
      },
      {
        onSuccess: (res) => {
          setRevokeAllOpen(false);
          setAdminPassword('');
          setKeepCurrentSession(true);
          toast.success(
            res.revokedCount > 0
              ? `Đã thu hồi ${res.revokedCount} phiên đăng nhập.`
              : 'Không có phiên nào cần thu hồi.',
          );
        },
        onError: (error) => {
          toast.error(extractApiErrorMessage(error, 'Không thể thu hồi các phiên đăng nhập.'));
        },
      },
    );
  };

  const toolbar = (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      <div className="relative min-w-0 flex-1 sm:max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
        <Input
          type="text"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder="Tìm tên, username, IP hoặc thiết bị…"
          className="pl-9 pr-8"
          aria-label="Tìm phiên đăng nhập"
        />
        {searchInput ? (
          <button
            type="button"
            aria-label="Xóa tìm kiếm"
            onClick={() => setSearchInput('')}
            className="absolute right-2 top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-ink-muted hover:bg-canvas hover:text-ink"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>

      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={sessionsQuery.isFetching}
        onClick={() => {
          void Promise.all([sessionsQuery.refetch(), settingsQuery.refetch()]);
        }}
      >
        <RefreshCw className={sessionsQuery.isFetching ? 'size-3.5 animate-spin' : 'size-3.5'} />
        Làm mới
      </Button>
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Thanh chỉ số ngắn */}
      <div className="grid grid-cols-2 gap-3">
        <div className="flex items-center gap-3 rounded-card border border-border bg-card px-4 py-3 shadow-card">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-purple/15 text-purple-700">
            <MonitorSmartphone className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs text-ink-muted">Phiên hoạt động</p>
            <p className="text-lg font-bold tabular-nums text-ink">
              {settingsQuery.isLoading ? '—' : activeSessionCount}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 rounded-card border border-border bg-card px-4 py-3 shadow-card">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-700">
            <Users className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs text-ink-muted">Người đang online</p>
            <p className="text-lg font-bold tabular-nums text-ink">
              {settingsQuery.isLoading ? '—' : activeUserCount}
            </p>
          </div>
        </div>
      </div>

      {/* Card 1 — Thời hạn & giới hạn phiên */}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          handleSave();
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

        <fieldset disabled={disabled} className="min-w-0">
          <SettingsCard
            title="Thời hạn & giới hạn phiên"
            subtitle="Áp dụng cho các lần đăng nhập và làm mới phiên tiếp theo; không tự ngắt các phiên đang mở."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <SettingsField
                label="Thời hạn Access Token (phút)"
                hint="Từ 5 đến 1440 phút (mặc định 15 phút)."
              >
                <Input
                  type="number"
                  min={5}
                  max={1440}
                  step={1}
                  required
                  value={form.accessTokenTtlMinutes}
                  onChange={(event) => updateField({ accessTokenTtlMinutes: event.target.value })}
                />
              </SettingsField>

              <SettingsField
                label="Thời hạn phiên đăng nhập (ngày)"
                hint="Từ 1 đến 90 ngày (mặc định 7 ngày)."
              >
                <Input
                  type="number"
                  min={1}
                  max={90}
                  step={1}
                  required
                  value={form.refreshTokenTtlDays}
                  onChange={(event) => updateField({ refreshTokenTtlDays: event.target.value })}
                />
              </SettingsField>

              <SettingsField
                label="Tự đăng xuất khi không thao tác (phút)"
                hint="Đặt 0 để tắt, hoặc từ 5 đến 1440 phút (không nhận 1–4 phút)."
              >
                <Input
                  type="number"
                  min={0}
                  max={1440}
                  step={1}
                  required
                  value={form.idleTimeoutMinutes}
                  onChange={(event) => updateField({ idleTimeoutMinutes: event.target.value })}
                />
              </SettingsField>

              <SettingsField
                label="Thiết bị đăng nhập tối đa"
                warning="0 = không giới hạn; vượt hạn sẽ tự thu hồi phiên cũ nhất."
              >
                <Input
                  type="number"
                  min={0}
                  max={20}
                  step={1}
                  required
                  value={form.maxConcurrentSessions}
                  onChange={(event) => updateField({ maxConcurrentSessions: event.target.value })}
                />
              </SettingsField>
            </div>
          </SettingsCard>
        </fieldset>
      </form>

      {/* Card 2 — Phiên đang hoạt động */}
      <SettingsCard
        title="Phiên đang hoạt động"
        subtitle={
          sessionsQuery.data
            ? `Đang hiển thị ${sessions.length}/${sessionsQuery.data.total} phiên còn hiệu lực.`
            : 'Theo dõi và thu hồi các thiết bị đang đăng nhập hệ thống.'
        }
        action={
          canRevokeAll ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={revokeAllSessions.isPending || activeSessionCount === 0}
              onClick={() => {
                setKeepCurrentSession(true);
                setAdminPassword('');
                setRevokeAllOpen(true);
              }}
            >
              <LogOut className="size-3.5" /> Thu hồi hết
            </Button>
          ) : null
        }
      >
        {sessionsQuery.isError ? (
          <div className="space-y-4">
            {toolbar}
            <p className="rounded-xl border border-red-200 bg-red-50/70 p-4 text-sm text-red-700">
              Không thể tải danh sách phiên đang hoạt động.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile card list */}
            <div className="space-y-2.5 sm:hidden">
              {toolbar}
              {sessionsQuery.isLoading ? (
                <p className="text-sm text-ink-muted">Đang tải danh sách phiên…</p>
              ) : sessions.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-ink-muted">
                  {emptyTitle}
                </p>
              ) : (
                sessions.map((session) => (
                  <div
                    key={session.id}
                    className="space-y-2.5 rounded-xl border border-border bg-canvas/40 p-3.5 text-sm"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-semibold text-ink">
                            {session.employeeName}
                          </span>
                          {session.isCurrentSession ? <Badge tone="mint">Phiên này</Badge> : null}
                        </div>
                        <p className="mt-0.5 truncate text-xs text-ink-muted">
                          {[
                            session.employeeCode,
                            `@${session.username}`,
                            session.roles.map(formatRoleLabel).join(', '),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-1 text-xs text-ink-muted">
                      <p className="truncate">
                        <span className="text-ink-subtle">Thiết bị: </span>
                        <span className="text-ink">{session.deviceInfo || 'Không xác định'}</span>
                      </p>
                      <p>
                        <span className="text-ink-subtle">IP: </span>
                        <span className="font-mono text-ink">{session.ip || '—'}</span>
                      </p>
                      <p>
                        <span className="text-ink-subtle">Hoạt động cuối: </span>
                        <span className="tabular-nums text-ink">
                          {formatSessionDateTime(session.lastActivityAt ?? session.createdAt)}
                        </span>
                      </p>
                      <p>
                        <span className="text-ink-subtle">Hết hạn: </span>
                        <span className="tabular-nums text-ink">
                          {formatSessionDateTime(session.expiresAt)}
                        </span>
                      </p>
                    </div>

                    {canUpdate ? (
                      <div className="flex justify-end pt-1">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                          disabled={revokeSession.isPending}
                          onClick={() => setRevokeTarget(session)}
                        >
                          <LogOut className="size-3.5" /> Thu hồi
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ))
              )}
              {totalPages > 1 ? (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage(page - 1)}
                  >
                    <ChevronLeft className="size-4" /> Trước
                  </Button>
                  <span className="whitespace-nowrap text-xs font-medium tabular-nums text-ink-muted">
                    Trang {page}/{totalPages}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => setPage(page + 1)}
                  >
                    Sau <ChevronRight className="size-4" />
                  </Button>
                </div>
              ) : null}
            </div>

            {/* Desktop table */}
            <div className="hidden sm:block">
              <DataTable
                tableId="active-sessions"
                contentSized
                searchable={false}
                columns={columns}
                data={sessions}
                loading={sessionsQuery.isLoading}
                emptyTitle={emptyTitle}
                toolbarContent={toolbar}
                manualPagination={{
                  page,
                  pageSize,
                  total,
                  totalPages,
                  onPageChange: setPage,
                  onPageSizeChange: (nextSize) => {
                    setPageSize(nextSize);
                    setPage(1);
                  },
                }}
              />
            </div>
          </>
        )}
      </SettingsCard>

      {/* Dialog xác nhận thu hồi 1 phiên */}
      <Dialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null);
        }}
      >
        <DialogContent className="max-w-md p-5 sm:p-6">
          <DialogTitle>Thu hồi phiên đăng nhập</DialogTitle>
          <DialogDescription>
            {revokeTarget ? (
              <>
                Thu hồi phiên của <strong className="text-ink">{revokeTarget.employeeName}</strong>{' '}
                (@{revokeTarget.username}) trên thiết bị{' '}
                <strong className="text-ink">{revokeTarget.deviceInfo || 'Không xác định'}</strong>?
                {revokeTarget.isCurrentSession ? (
                  <span className="mt-2 block text-amber-800">
                    Lưu ý: Đây là phiên hiện tại của bạn. Sau khi thu hồi, bạn có thể cần đăng nhập
                    lại.
                  </span>
                ) : null}
              </>
            ) : null}
          </DialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={revokeSession.isPending}
              onClick={() => setRevokeTarget(null)}
            >
              Hủy
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={revokeSession.isPending}
              onClick={handleConfirmRevokeOne}
            >
              {revokeSession.isPending ? 'Đang xử lý…' : 'Thu hồi'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Dialog xác nhận thu hồi tất cả phiên (Admin + canUpdate) */}
      <Dialog
        open={revokeAllOpen}
        onOpenChange={(open) => {
          setRevokeAllOpen(open);
          if (!open) setAdminPassword('');
        }}
      >
        <DialogContent className="max-w-md p-5 sm:p-6">
          <DialogTitle>Thu hồi tất cả phiên</DialogTitle>
          <DialogDescription>
            Đăng xuất hàng loạt các phiên đang hoạt động khỏi hệ thống.
          </DialogDescription>

          <form onSubmit={handleConfirmRevokeAll} className="mt-4 space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
              <span>
                Tất cả thiết bị bị thu hồi sẽ phải đăng nhập lại khi phiên hiện tại hết hạn hoặc làm
                mới.
              </span>
            </div>

            <label className="flex items-center gap-2.5 text-sm text-ink">
              <input
                type="checkbox"
                checked={keepCurrentSession}
                onChange={(event) => setKeepCurrentSession(event.target.checked)}
                className="size-4 rounded border-border accent-ink"
              />
              <span>Giữ lại phiên hiện tại của tôi</span>
            </label>

            <SettingsField
              label="Mật khẩu quản trị"
              hint="Tùy chọn: nhập mật khẩu tài khoản hiện tại nếu muốn xác thực thêm."
            >
              <Input
                type="password"
                autoComplete="current-password"
                placeholder="Để trống nếu không cần xác thực lại"
                value={adminPassword}
                onChange={(event) => setAdminPassword(event.target.value)}
              />
            </SettingsField>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={revokeAllSessions.isPending}
                onClick={() => setRevokeAllOpen(false)}
              >
                Hủy
              </Button>
              <Button type="submit" variant="danger" disabled={revokeAllSessions.isPending}>
                {revokeAllSessions.isPending ? 'Đang xử lý…' : 'Thu hồi'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
