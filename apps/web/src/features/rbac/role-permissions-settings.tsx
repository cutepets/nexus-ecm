"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { Eye, Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ConfirmDeleteDialog } from "@/components/shared/confirm-delete-dialog";
import { ROLE_SUGGESTIONS } from "@nexus/shared";
import {
  useCreateRole,
  useDeleteRole,
  usePermissions,
  useRoles,
  useSetRolePermissions,
  useSetRoleAssignmentRule,
  useRoleAssignmentRules,
  useRoleEmployees,
  useUpdateRole,
  type Role,
  type PermissionScope,
} from "@/features/rbac/api";
import { useAuthStore } from "@/stores/auth-store";
import { RoleAssignmentRulesSettings, type RoleAssignmentConditions } from "./role-assignment-rules-settings";

const crudRows = (prefix: string, subject: string, compact = false) => [
  { label: compact ? "Tạo" : `Tạo ${subject}`, matches: (key: string) => key === `${prefix}:create` },
  { label: compact ? "Xem" : `Xem ${subject}`, matches: (key: string) => key === `${prefix}:read` },
  { label: compact ? "Cập nhật" : `Cập nhật ${subject}`, matches: (key: string) => key === `${prefix}:update` },
  { label: compact ? "Xóa" : `Xóa ${subject}`, matches: (key: string) => key === `${prefix}:delete` },
];

const permissionGroups = [
  { label: "Chấm công", rows: [
    ...crudRows("attendance", "bản ghi chấm công", true),
    { label: "Đăng ký khuôn mặt chấm công", matches: (key: string) => key === "attendance:face:enroll" },
  ] },
  { label: "Lịch", rows: crudRows("attendance-policy", "lịch làm việc", true) },
  { label: "Nhân viên", rows: [
    ...crudRows("employee", "hồ sơ nhân viên", true),
    { label: "Xem bảng lương", matches: (key: string) => key === "payroll:read" },
    { label: "Cập nhật bảng lương", matches: (key: string) => key === "payroll:update" },
    { label: "Đặt lại mật khẩu nhân viên", matches: (key: string) => key === "user:reset-password" },
  ] },
  { label: "Ứng viên", rows: crudRows("candidate", "ứng viên", true) },
  { label: "Lịch sử chấm công", rows: crudRows("attendance-correction", "yêu cầu điều chỉnh chấm công", true) },
  { label: "Phê duyệt", rows: [
    { label: "Tạo đơn nghỉ phép", matches: (key: string) => key === "leave:create" },
    { label: "Xem đơn nghỉ phép", matches: (key: string) => key === "leave:read" },
    { label: "Phê duyệt đơn nghỉ phép", matches: (key: string) => key === "leave:approve" },
    { label: "Duyệt chấm công", matches: (key: string) => key === "attendance:review" },
    { label: "Duyệt điều chỉnh chấm công", matches: (key: string) => key === "attendance:correction:approve" },
  ] },
  { label: "Thông báo", rows: [
    { label: "Xem thông báo cá nhân", matches: (key: string) => key === "notification:read" },
    { label: "Tạo thông báo nội bộ", matches: (key: string) => key === "announcement:create" },
  ] },
  { label: "Tổng quan", rows: [
    { label: "Xem trang tổng quan", matches: (key: string) => key === "dashboard:read" },
  ] },
  { label: "Nhật ký hoạt động", rows: [
    { label: "Xem nhật ký hoạt động", matches: (key: string) => key === "audit:read" },
  ] },
  { label: "Báo cáo", rows: [
    { label: "Xuất báo cáo", matches: (key: string) => key === "report:export" },
  ] },
  { label: "Dự án", rows: crudRows("project", "dự án", true) },
  { label: "Công việc", rows: crudRows("task", "công việc", true) },
  { label: "Tài liệu", rows: crudRows("document", "tài liệu", true) },
  { label: "Trò chuyện", rows: [
    { label: "Tạo cuộc trò chuyện", matches: (key: string) => key === "chat:create" },
    { label: "Xem cuộc trò chuyện", matches: (key: string) => key === "chat:read" },
  ] },
  { label: "Cài đặt", rows: [
    { label: "Xem cấu hình, chi nhánh, tích hợp, vai trò và tài khoản", matches: (key: string) => ["settings:read", "branch:read", "integration:read", "rbac:read", "user:read"].includes(key) },
    { label: "Sửa cấu hình và quản lý vai trò, tài khoản", matches: (key: string) => ["settings:update", "branch:create", "branch:update", "integration:create", "integration:update", "rbac:create", "rbac:update", "user:update", "user:manage-roles"].includes(key) },
    { label: "Xóa cấu hình, vai trò và tài khoản", matches: (key: string) => ["branch:delete", "integration:delete", "rbac:delete", "user:delete"].includes(key) },
  ] },
];

const scopeOptions: { value: PermissionScope; label: string }[] = [
  { value: "ALL", label: "Tất cả" },
  { value: "BRANCH", label: "Chi nhánh" },
  { value: "SELF", label: "Mình tôi" },
  { value: "NONE", label: "Không" },
];

const allOrNone = scopeOptions.filter((option) => option.value === "ALL" || option.value === "NONE");

function optionsForPermission(key: string) {
  if (
    key.startsWith("dashboard:") ||
    key.startsWith("candidate:") ||
    key.startsWith("attendance-policy:") ||
    key.startsWith("attendance-correction:") ||
    ["audit:", "report:", "rbac:", "user:", "settings:", "branch:", "integration:"].some((prefix) => key.startsWith(prefix))
  ) return allOrNone;
  if (key.startsWith("notification:") || key.startsWith("chat:")) {
    // Chat endpoints are authenticated and conversations remain participant-only;
    // ALL grants use of chat while the service still limits each user's data.
    return scopeOptions.filter((option) => option.value !== "BRANCH");
  }
  if (key === "leave:approve") {
    return scopeOptions.filter((option) => option.value !== "SELF");
  }
  if (key === "employee:create") {
    return scopeOptions.filter((option) => option.value !== "SELF");
  }
  if (key === "employee:update") {
    return scopeOptions;
  }
  if (key === "payroll:update") {
    return scopeOptions.filter((option) => option.value === "ALL" || option.value === "BRANCH" || option.value === "NONE");
  }
  if (["employee:read", "payroll:read", "attendance:read", "leave:read", "project:read", "task:read", "document:read"].includes(key)) {
    return scopeOptions;
  }
  return allOrNone;
}

function supportedScope(key: string, scope: PermissionScope | undefined): PermissionScope {
  return optionsForPermission(key).some((option) => option.value === scope) ? scope! : "NONE";
}

export function RolePermissionsSettings() {
  const isAdmin = useAuthStore((state) => state.user?.roles.some((role) => role.toLowerCase() === "admin") ?? false);
  const { data: roles } = useRoles();
  const { data: permissions } = usePermissions();
  const createRole = useCreateRole();
  const updateRole = useUpdateRole();
  const { data: assignmentRules, isLoading: assignmentRulesLoading, isError: assignmentRulesError, refetch: refetchAssignmentRules } = useRoleAssignmentRules();
  const saveAssignmentRule = useSetRoleAssignmentRule();
  const savePermissions = useSetRolePermissions();
  const deleteRole = useDeleteRole();
  const [selected, setSelected] = useState<Role | null>(null);
  const [selectedScopes, setSelectedScopes] = useState<Record<string, PermissionScope>>({});
  const [savedScopes, setSavedScopes] = useState<Record<string, PermissionScope>>({});
  const [pendingRuleConditions, setPendingRuleConditions] = useState<RoleAssignmentConditions>({ departmentId: null, positionId: null });
  const [pendingRole, setPendingRole] = useState<Role | null>(null);
  const [isCreatingRole, setIsCreatingRole] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [employeesOpen, setEmployeesOpen] = useState(false);
  const { data: roleEmployees, isLoading: roleEmployeesLoading } = useRoleEmployees(selected?.id ?? "", employeesOpen);
  const canManageAssignmentRules = isAdmin;
  useEffect(() => {
    if (!selected && roles?.length) {
      const savedRoleId = window.localStorage.getItem("nexus-rbac-selected-role");
      setSelected(roles.find((role) => role.id === savedRoleId) ?? roles[0]);
    }
  }, [roles, selected]);
  useEffect(() => {
    if (selected?.id) window.localStorage.setItem("nexus-rbac-selected-role", selected.id);
  }, [selected?.id]);
  useEffect(
    () => {
      const scopes = Object.fromEntries(
        selected?.permissions.map(({ permission, scope }) => [permission.key, supportedScope(permission.key, scope)]) ?? [],
      );
      setSelectedScopes(scopes);
      setSavedScopes(scopes);
    },
    [selected],
  );
  useEffect(() => {
    if (isCreatingRole) return;
    const rule = assignmentRules?.find((item) => item.roleId === selected?.id);
    setPendingRuleConditions({ departmentId: rule?.departmentId ?? null, positionId: rule?.positionId ?? null });
  }, [assignmentRules, isCreatingRole, selected?.id]);
  const grouped = useMemo(
    () => {
      const groups: { label: string; rows: { label: string; keys: string[] }[] }[] = permissionGroups
        .map((group) => ({
          label: group.label,
          rows: group.rows.map((row) => ({
            label: row.label,
            keys: (permissions ?? []).filter(({ key }) => row.matches(key)).map(({ key }) => key),
          })).filter((row) => row.keys.length),
        }))
        .filter((group) => group.rows.length);
      const mappedKeys = new Set(groups.flatMap((group) => group.rows.flatMap((row) => row.keys)));
      const moduleLabels: Record<string, string> = {
        audit: "Nhật ký hoạt động",
        dashboard: "Tổng quan",
        chat: "Trò chuyện",
        leave: "Nghỉ phép",
        notification: "Thông báo",
        payroll: "Bảng công & lương",
        branch: "Chi nhánh",
        integration: "Tích hợp",
        rbac: "Vai trò & quyền",
        user: "Tài khoản",
        settings: "Cài đặt",
        report: "Báo cáo",
      };
      const actionLabels: Record<string, string> = {
        create: "Tạo",
        read: "Xem",
        update: "Cập nhật",
        delete: "Xóa",
        approve: "Phê duyệt",
        export: "Xuất",
        "reset-password": "Đặt lại mật khẩu",
        "manage-roles": "Quản lý vai trò",
      };
      const moduleSubjects: Record<string, string> = {
        audit: "nhật ký hoạt động",
        dashboard: "trang tổng quan",
        chat: "cuộc trò chuyện",
        leave: "đơn nghỉ phép",
        notification: "thông báo",
        payroll: "bảng lương",
        branch: "chi nhánh",
        integration: "tích hợp",
        rbac: "vai trò và quyền",
        user: "tài khoản",
        settings: "cấu hình",
        report: "báo cáo",
      };
      const unmappedByModule = new Map<string, { label: string; keys: string[] }[]>();
      (permissions ?? []).filter(({ key }) => !mappedKeys.has(key)).forEach(({ key, module }) => {
        const action = key.slice(module.length + 1);
        const actionLabel = actionLabels[action] ?? action.split(":").map((part) => actionLabels[part] ?? part).join(" ");
        const subject = moduleSubjects[module] ?? module.replace(/[-_]/g, " ");
        const label = `${actionLabel} ${subject}`;
        const rows = unmappedByModule.get(module) ?? [];
        rows.push({ label, keys: [key] });
        unmappedByModule.set(module, rows);
      });
      for (const [module, rows] of unmappedByModule) {
        const label = moduleLabels[module] ?? "Chức năng hệ thống";
        const existing = groups.find((group) => group.label === label);
        if (existing) existing.rows.push(...rows);
        else groups.push({ label, rows });
      }
      return groups;
    },
    [permissions],
  );
  const submitEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canManageAssignmentRules && !assignmentRules) return;
    const form = new FormData(event.currentTarget);
    const code = isCreatingRole ? String(form.get("code")).trim() : selected?.code;
    // Disabled inputs are omitted from FormData. The system admin role name is
    // intentionally immutable, so retain the selected name when that field is disabled.
    const name = String(form.get("name") ?? selected?.name ?? "").trim();
    if (!name || (isCreatingRole && !code) || (!isCreatingRole && !selected)) return;
    if (isCreatingRole) {
      try {
        const created = await createRole.mutateAsync({ code: code!, name });
        const placeholderRole: Role = {
          id: created.id,
          code: created.code,
          name: created.name,
          isSystem: false,
          permissions: [],
          _count: { users: 0 },
        };
        setSelected(placeholderRole);
        setIsCreatingRole(false);
        if (canManageAssignmentRules && (pendingRuleConditions.departmentId || pendingRuleConditions.positionId)) {
          await saveAssignmentRule.mutateAsync({ roleId: created.id, ...pendingRuleConditions });
        }
        setEditOpen(false);
      } catch {
        return;
      }
      return;
    }
    if (!selected) return;
    try {
      if (name !== selected.name) await updateRole.mutateAsync({ id: selected.id, name });
      if (canManageAssignmentRules) {
        if (!assignmentRules) return;
        await saveAssignmentRule.mutateAsync({ roleId: selected.id, ...pendingRuleConditions });
      }
      setSelected((role) => (role ? { ...role, name } : role));
      setEditOpen(false);
    } catch {
      return;
    }
  };
  const canEditSelectedPermissions = isAdmin;
  const hasPermissionChanges = (permissions ?? []).some(({ key }) =>
    supportedScope(key, selectedScopes[key]) !== supportedScope(key, savedScopes[key]),
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-ink">Vai trò & quyền</h2>
        </div>
        {isAdmin && (
          <Button size="sm" onClick={() => {
            setIsCreatingRole(true);
            setPendingRuleConditions({ departmentId: null, positionId: null });
            setEditOpen(true);
          }}>
            <Plus /> Thêm
          </Button>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="max-h-[32rem] space-y-2 overflow-y-auto">
          {roles?.map((role) => (
            <button
              key={role.id}
              onClick={() => {
                if (selected?.id === role.id) return;
                if (hasPermissionChanges) {
                  setPendingRole(role);
                  return;
                }
                setSelected(role);
              }}
              className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors ${selected?.id === role.id ? "border-accent-purple bg-accent-purple/10" : "border-border bg-card hover:bg-canvas"}`}
            >
              <div className="flex justify-between gap-2">
                <span className="font-medium">{role.name}</span>
                {role.isSystem && <Badge tone="neutral">Hệ thống</Badge>}
              </div>
              <p className="mt-1 text-xs text-ink-muted">
                {role._count.users} nhân viên · {role.permissions.length} quyền
              </p>
            </button>
          ))}
        </aside>
        <section className="min-w-0 rounded-xl border border-border bg-card p-4">
          {selected && (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-medium">{selected.name}</h2>
                  <p className="mt-1 text-xs text-ink-muted">Mã: {selected.code}</p>
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setEmployeesOpen(true)}>
                    <Eye /> Nhân viên ({selected._count.users})
                  </Button>
                  {isAdmin && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setEditOpen(true)}
                    >
                      <Pencil /> Sửa
                    </Button>
                  )}
                  {selected.code !== "admin" && isAdmin && (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => setDeleteOpen(true)}
                    >
                      <Trash2 /> Xóa
                    </Button>
                  )}
                </div>
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {grouped.map((group) => (
                  <section key={group.label} className="min-w-0 overflow-hidden rounded-xl border border-border bg-card">
                    <div className="flex items-center justify-between border-b border-border px-4 py-3">
                      <h3 className="text-sm font-semibold">{group.label}</h3>
                      <span className="text-xs text-ink-muted">{group.rows.length} quyền</span>
                    </div>
                    <div className="divide-y divide-border px-4">
                      {group.rows.map(({ label, keys }) => {
                        const scopes = [...new Set(keys.map((key) => supportedScope(key, selectedScopes[key])))];
                        const scope = scopes.length === 1 ? scopes[0] : "MIXED";
                        const options = optionsForPermission(keys[0]);
                        return (
                          <div key={label} className="grid grid-cols-[minmax(0,1fr)_9rem] items-center gap-3 py-3">
                            <div className="min-w-0">
                              <p className="text-sm font-medium">{label}</p>
                            </div>
                            <Select
                              className="w-full"
                              aria-label={`Phạm vi ${label}`}
                              value={scope}
                              disabled={!canEditSelectedPermissions}
                              onChange={(event) => setSelectedScopes((current) => ({
                                ...current,
                                ...Object.fromEntries(keys.map((key) => [key, supportedScope(key, event.target.value as PermissionScope)])),
                              }))}
                            >
                              {scope === "MIXED" && <option value="MIXED" disabled>Khác nhau</option>}
                              {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                            </Select>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
              {canEditSelectedPermissions && (
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-ink-muted" aria-live="polite">
                    {hasPermissionChanges ? "Có thay đổi chưa lưu." : "Quyền đã được lưu."}
                  </p>
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      disabled={!hasPermissionChanges || savePermissions.isPending}
                      onClick={() => setSelectedScopes({ ...savedScopes })}
                    >
                      Hoàn tác
                    </Button>
                    <Button
                      disabled={savePermissions.isPending || !hasPermissionChanges}
                      onClick={() => {
                        const nextScopes = Object.fromEntries(
                          (permissions ?? []).map(({ key }) => [key, supportedScope(key, selectedScopes[key])]),
                        );
                        savePermissions.mutate(
                          {
                            id: selected.id,
                            permissions: Object.entries(nextScopes).map(([key, scope]) => ({ key, scope })),
                          },
                          { onSuccess: () => setSavedScopes(nextScopes) },
                        );
                      }}
                    >
                      Lưu
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
      <ConfirmDeleteDialog
        open={deleteOpen}
        title="Xóa vai trò"
        description={`Xóa vai trò ${selected?.name ?? ""}?`}
        pending={deleteRole.isPending}
        onOpenChange={setDeleteOpen}
        onConfirm={() => {
          if (!selected) return;
          deleteRole.mutate(selected.id, {
            onSuccess: () => {
              setDeleteOpen(false);
              setSelected(null);
            },
          });
        }}
      />
      <Dialog open={!!pendingRole} onOpenChange={(open) => { if (!open) setPendingRole(null); }}>
        <DialogContent className="p-6">
          <DialogTitle>Quyền chưa được lưu</DialogTitle>
          <p className="mt-2 text-sm text-ink-muted">Bạn đã thay đổi phạm vi quyền. Nếu chuyển vai trò, các thay đổi này sẽ bị bỏ.</p>
          <div className="mt-5 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPendingRole(null)}>
              Tiếp tục chỉnh sửa
            </Button>
            <Button type="button" onClick={() => {
              if (pendingRole) setSelected(pendingRole);
              setPendingRole(null);
            }}>
              Bỏ thay đổi và chuyển
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={editOpen} onOpenChange={(open) => {
        setEditOpen(open);
        if (!open) setIsCreatingRole(false);
      }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto p-6">
          <DialogTitle>{isCreatingRole ? "Thêm vai trò" : "Sửa vai trò"}</DialogTitle>
          <form
            data-role-form="true"
            key={isCreatingRole ? "new-role" : selected?.id}
            className="mt-5 space-y-4"
            onSubmit={submitEdit}
          >
            <Input
              name="code"
              required
              pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
              defaultValue={isCreatingRole ? "" : selected?.code}
              placeholder="mã-vai-tro"
              disabled={!isCreatingRole}
              autoCapitalize="none"
            />
            {isCreatingRole && <div className="flex flex-wrap gap-2">{ROLE_SUGGESTIONS.map((suggestion) => <Button key={suggestion.code} type="button" variant="secondary" size="sm" onClick={() => {
              const form = document.querySelector<HTMLFormElement>('[data-role-form="true"]');
              if (!form) return;
              const codeInput = form.elements.namedItem("code") as HTMLInputElement | null;
              const nameInput = form.elements.namedItem("name") as HTMLInputElement | null;
              if (codeInput) codeInput.value = suggestion.code;
              if (nameInput) nameInput.value = suggestion.name;
            }}>{suggestion.name}</Button>)}</div>}
            <Input
              name="name"
              required
              minLength={2}
              defaultValue={isCreatingRole ? "" : selected?.name}
              placeholder="Tên hiển thị"
              disabled={!isCreatingRole && selected?.code === "admin"}
            />
            {canManageAssignmentRules && (
              <>
                <RoleAssignmentRulesSettings
                  key={selected?.id ?? "new-role"}
                  conditions={pendingRuleConditions}
                  onConditionsChange={setPendingRuleConditions}
                />
                {assignmentRulesError && (
                  <p className="text-sm text-red-600" role="alert">
                    Không tải được điều kiện vai trò, chưa thể lưu.{' '}
                    <button type="button" className="underline" onClick={() => void refetchAssignmentRules()}>
                      Thử tải lại
                    </button>
                  </p>
                )}
              </>
            )}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button type="button" variant="secondary">
                  Hủy
                </Button>
              </DialogClose>
              <Button type="submit" disabled={createRole.isPending || updateRole.isPending || saveAssignmentRule.isPending || (canManageAssignmentRules && (assignmentRulesLoading || !assignmentRules))}>
                {isCreatingRole ? "Tạo" : "Lưu"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={employeesOpen} onOpenChange={setEmployeesOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto p-6">
          <DialogTitle>Nhân viên có vai trò {selected?.name}</DialogTitle>
          <DialogDescription>Danh sách nhân viên đang được gán trực tiếp hoặc theo điều kiện cho vai trò này.</DialogDescription>
          <div className="mt-4 divide-y divide-border rounded-xl border border-border">
            {roleEmployeesLoading && <p className="p-4 text-sm text-ink-muted">Đang tải danh sách…</p>}
            {!roleEmployeesLoading && !roleEmployees?.length && <p className="p-4 text-sm text-ink-muted">Chưa có nhân viên nào được gán vai trò này.</p>}
            {roleEmployees?.map((item) => <div key={item.userId} className="flex items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{item.employee?.fullName ?? item.username}</p>
                <p className="truncate text-xs text-ink-muted">{item.employee?.employeeNo} · {item.employee?.position?.title ?? "Chưa có chức danh"}{item.employee?.department?.name ? ` · ${item.employee.department.name}` : ""}</p>
              </div>
              <Badge tone={item.isActive ? "mint" : "neutral"}>{item.isActive ? "Đang hoạt động" : "Đã khóa"}</Badge>
            </div>)}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
