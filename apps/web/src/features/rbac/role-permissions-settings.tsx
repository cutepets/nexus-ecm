"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Eye, Pencil, Plus, Trash2 } from "lucide-react";
import { RBAC_PERMISSIONS, ROLE_SUGGESTIONS } from "@nexus/shared";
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
import { hasScopeAll, isAdminUser } from "@/features/settings/permissions";
import {
  formatTimeHHMM,
  type RegisterSettingsForm,
} from "@/features/settings/ui";
import { useAuthStore } from "@/stores/auth-store";
import {
  RoleAssignmentRulesSettings,
  type RoleAssignmentConditions,
} from "./role-assignment-rules-settings";

type PermissionRowDefinition = {
  label: string;
  matches: (key: string) => boolean;
};
type PermissionGroupDefinition = { label: string; rows: PermissionRowDefinition[] };
type PermissionSectionDefinition = { label: string; description: string; groups: PermissionGroupDefinition[] };

const permissionSections: PermissionSectionDefinition[] = [
  {
    label: "Quyền quản lý",
    description: "Nhân sự, vận hành, phê duyệt, báo cáo và cấu hình hệ thống.",
    groups: [
      {
        label: "Chấm công & duyệt",
        rows: [
          { label: "Sửa giờ chấm công trực tiếp (giờ vào/ra)", matches: (key) => key === "attendance:update" },
          { label: "Xóa phiếu xin duyệt chấm công", matches: (key) => key === "attendance:delete" },
          { label: "Duyệt phiếu duyệt (chấm công và nghỉ phép)", matches: (key) => ["attendance:review", "leave:approve"].includes(key) },
          { label: "Sửa nội dung phiếu duyệt (chấm công và nghỉ phép)", matches: (key) => ["attendance-correction:update", "leave:update"].includes(key) },
          { label: "Đăng ký khuôn mặt nhân viên", matches: (key) => key === "attendance:face:enroll" },
        ],
      },
      {
        label: "Ca làm & chấm công",
        rows: [
          { label: "Tạo ca làm", matches: (key) => key === "attendance-policy:create" },
          { label: "Sửa chấm công và ca làm", matches: (key) => key === "attendance-policy:update" },
          { label: "Xóa ca làm", matches: (key) => key === "attendance-policy:delete" },
        ],
      },
      {
        label: "Nhân sự & tuyển dụng",
        rows: [
          { label: "Xem danh sách & hồ sơ nhân viên", matches: (key) => key === "employee:read" },
          { label: "Tạo hồ sơ nhân viên", matches: (key) => key === "employee:create" },
          { label: "Sửa hồ sơ nhân viên", matches: (key) => key === "employee:manage:update" },
          { label: "Xóa hồ sơ nhân viên", matches: (key) => key === "employee:delete" },
          { label: "Cập nhật quá trình nhân viên", matches: (key) => key === "employee-history:update" },
          { label: "Thêm, sửa tài liệu và tài sản", matches: (key) => key === "employee-assets:update" },
          { label: "Xóa tài liệu và tài sản", matches: (key) => key === "employee-assets:delete" },
        ],
      },
      {
        label: "Bảng công & lương",
        rows: [
          { label: "Tạo bảng công", matches: (key) => key === "timesheet:create" },
          { label: "Sửa bảng công", matches: (key) => key === "timesheet:update" },
          { label: "Xóa bảng công", matches: (key) => key === "timesheet:delete" },
        ],
      },
      {
        label: "Tổ chức",
        rows: [
          ...["branch", "department", "position"].flatMap((entity) => [
            {
              label: `${entity === "branch" ? "Chi nhánh" : entity === "department" ? "Phòng ban" : "Chức vụ"} · Tạo`,
              matches: (key: string) => key === `${entity}:create`,
            },
            {
              label: `${entity === "branch" ? "Chi nhánh" : entity === "department" ? "Phòng ban" : "Chức vụ"} · Sửa`,
              matches: (key: string) => key === `${entity}:update`,
            },
            {
              label: `${entity === "branch" ? "Chi nhánh" : entity === "department" ? "Phòng ban" : "Chức vụ"} · Xóa`,
              matches: (key: string) => key === `${entity}:delete`,
            },
          ]),
        ],
      },
      {
        label: "Cài đặt",
        rows: [
          { label: "Sửa thông tin công ty", matches: (key) => key === "company:update" },
          { label: "Cấu hình bảng công & lương", matches: (key) => key === "payroll:update" },
          { label: "Lưu trữ", matches: (key) => key === "storage:update" },
          { label: "Xóa dữ liệu lưu trữ", matches: (key) => key === "archive:update" },
          { label: "Bảo mật", matches: (key) => key === "security:update" },
          { label: "Tích hợp & KPI", matches: (key) => key === "integration:update" },
          { label: "Vai trò và quyền", matches: (key) => ["rbac:create", "rbac:update", "rbac:delete"].includes(key) },
        ],
      },
      {
        label: "Báo cáo & nhật ký",
        rows: [
          { label: "Xem nhật ký hoạt động", matches: (key) => key === "audit:read" },
          { label: "Xuất báo cáo", matches: (key) => key === "report:export" },
        ],
      },
      {
        label: "Thông báo",
        rows: [
          { label: "Tạo thông báo", matches: (key) => key === "announcement:create" },
        ],
      },
    ],
  },
];

const scopeOptions: { value: PermissionScope; label: string }[] = [
  { value: "ALL", label: "Tất cả" },
  { value: "BRANCH", label: "Chi nhánh" },
  { value: "SELF", label: "Mình tôi" },
  { value: "NONE", label: "Không" },
];

const allOrNone = scopeOptions.filter(
  (option) => option.value === "ALL" || option.value === "NONE",
);

function optionsForPermission(key: string) {
  if (key === "attendance-correction:update" || key === "leave:update") {
    return scopeOptions.filter((option) => option.value !== "SELF");
  }
  if (
    key.startsWith("dashboard:") ||
    key.startsWith("candidate:") ||
    key.startsWith("attendance-policy:") ||
    key.startsWith("attendance-correction:") ||
    ["audit:", "report:", "rbac:", "user:", "settings:", "branch:", "integration:"].some(
      (prefix) => key.startsWith(prefix),
    )
  ) {
    return allOrNone;
  }
  if (
    ["branch:read", "company:read", "storage:read", "security:read", "timesheet:read"].includes(
      key,
    )
  ) {
    return allOrNone;
  }
  if (key.startsWith("notification:") || key.startsWith("chat:")) {
    return scopeOptions.filter((option) => option.value !== "BRANCH");
  }
  if (key === "leave:approve") {
    return scopeOptions.filter((option) => option.value !== "SELF");
  }
  if (key === "attendance:review" || key === "attendance:update") {
    return scopeOptions.filter(
      (option) =>
        option.value === "ALL" ||
        option.value === "BRANCH" ||
        option.value === "NONE",
    );
  }
  if (key === "employee:create") {
    return scopeOptions.filter((option) => option.value !== "SELF");
  }
  if (key === "employee:update") {
    return scopeOptions;
  }
  if (
    [
      "attendance-policy:create",
      "attendance-policy:update",
      "attendance-policy:delete",
      "attendance:delete",
    ].includes(key)
  ) {
    return allOrNone;
  }
  if (
    key === "employee:manage:update" ||
    key === "employee-history:update"
  ) {
    return scopeOptions.filter(
      (option) =>
        option.value === "ALL" ||
        option.value === "BRANCH" ||
        option.value === "NONE",
    );
  }
  if (key === "payroll:update") return allOrNone;
  if (
    [
      "employee:read",
      "payroll:read",
      "attendance:read",
      "leave:read",
      "project:read",
      "task:read",
      "document:read",
    ].includes(key)
  ) {
    return scopeOptions;
  }
  return allOrNone;
}

function supportedScope(
  key: string,
  scope: PermissionScope | undefined,
): PermissionScope {
  return optionsForPermission(key).some((option) => option.value === scope)
    ? scope!
    : "NONE";
}

export function RolePermissionsSettings({
  registerForm,
}: {
  registerForm?: RegisterSettingsForm;
} = {}) {
  const user = useAuthStore((state) => state.user);
  const isAdmin = isAdminUser(user);
  const canCreateRole = isAdmin && hasScopeAll(user, RBAC_PERMISSIONS.CREATE);
  const canUpdateRole = isAdmin && hasScopeAll(user, RBAC_PERMISSIONS.UPDATE);
  const canDeleteRole = isAdmin && hasScopeAll(user, RBAC_PERMISSIONS.DELETE);

  const { data: roles } = useRoles();
  const { data: permissions } = usePermissions();
  const createRole = useCreateRole();
  const updateRole = useUpdateRole();
  const {
    data: assignmentRules,
    isLoading: assignmentRulesLoading,
    isError: assignmentRulesError,
    refetch: refetchAssignmentRules,
  } = useRoleAssignmentRules();
  const saveAssignmentRule = useSetRoleAssignmentRule();
  const savePermissions = useSetRolePermissions();
  const deleteRole = useDeleteRole();

  const [selected, setSelected] = useState<Role | null>(null);
  const [selectedScopes, setSelectedScopes] = useState<
    Record<string, PermissionScope>
  >({});
  const [savedScopes, setSavedScopes] = useState<
    Record<string, PermissionScope>
  >({});
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [pendingRuleConditions, setPendingRuleConditions] =
    useState<RoleAssignmentConditions>({
      departmentId: null,
      positionId: null,
    });
  const [pendingRole, setPendingRole] = useState<Role | null>(null);
  const [isCreatingRole, setIsCreatingRole] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [employeesOpen, setEmployeesOpen] = useState(false);
  const { data: roleEmployees, isLoading: roleEmployeesLoading } =
    useRoleEmployees(selected?.id ?? "", employeesOpen);

  const canManageAssignmentRules = canUpdateRole;
  const canEditSelectedPermissions = canUpdateRole;

  useEffect(() => {
    if (!roles?.length) return;
    if (!selected) {
      const savedRoleId = window.localStorage.getItem("nexus-rbac-selected-role");
      setSelected(roles.find((role) => role.id === savedRoleId) ?? roles[0]);
      return;
    }
    const refreshed = roles.find((role) => role.id === selected.id);
    if (refreshed && refreshed !== selected) {
      setSelected(refreshed);
    }
  }, [roles, selected]);

  useEffect(() => {
    if (selected?.id) {
      window.localStorage.setItem("nexus-rbac-selected-role", selected.id);
    }
  }, [selected?.id]);

  useEffect(() => {
    const scopes = Object.fromEntries(
      selected?.permissions.map(({ permission, scope }) => [
        permission.key,
        scope,
      ]) ?? [],
    );
    setSelectedScopes(scopes);
    setSavedScopes(scopes);
  }, [selected]);

  useEffect(() => {
    if (isCreatingRole) return;
    const rule = assignmentRules?.find((item) => item.roleId === selected?.id);
    setPendingRuleConditions({
      departmentId: rule?.departmentId ?? null,
      positionId: rule?.positionId ?? null,
    });
  }, [assignmentRules, isCreatingRole, selected?.id]);

  const grouped = useMemo(() => {
    type GroupedRow = {
      label: string;
      keys: string[];
    };
    type GroupedGroup = { label: string; rows: GroupedRow[] };
    type GroupedSection = {
      label: string;
      description: string;
      groups: GroupedGroup[];
    };
    const sections: GroupedSection[] = permissionSections
      .map((section) => ({
        label: section.label,
        description: section.description,
        groups: section.groups
          .map((group) => ({
            label: group.label,
            rows: group.rows
              .map((row) => ({
                label: row.label,
                keys: (permissions ?? [])
                  .filter(({ key }) => row.matches(key))
                  .map(({ key }) => key),
              }))
              .filter((row) => row.keys.length),
          }))
          .filter((group) => group.rows.length),
      }))
      .filter((section) => section.groups.length);
    return sections;
  }, [permissions]);

  const managedPermissionKeys = useMemo(
    () =>
      new Set(
        grouped.flatMap((section) =>
          section.groups.flatMap((group) =>
            group.rows.flatMap((row) => row.keys),
          ),
        ),
      ),
    [grouped],
  );

  const hasPermissionChanges = useMemo(
    () =>
      (permissions ?? []).some(
        ({ key }) =>
          managedPermissionKeys.has(key) &&
          supportedScope(key, selectedScopes[key]) !==
            supportedScope(key, savedScopes[key]),
      ),
    [managedPermissionKeys, permissions, savedScopes, selectedScopes],
  );

  const saveStateRef = useRef({
    selected,
    permissions,
    selectedScopes,
    savedScopes,
    managedPermissionKeys,
  });
  saveStateRef.current = {
    selected,
    permissions,
    selectedScopes,
    savedScopes,
    managedPermissionKeys,
  };

  const handleSavePermissions = useCallback(() => {
    const {
      selected: currentRole,
      permissions: currentPerms,
      selectedScopes: currentSelected,
      savedScopes: currentSaved,
      managedPermissionKeys: managedKeys,
    } = saveStateRef.current;
    if (!canEditSelectedPermissions || !currentRole || savePermissions.isPending) {
      return;
    }

    const nextScopes = Object.fromEntries(
      (currentPerms ?? []).map(({ key }) => [
        key,
        managedKeys.has(key)
          ? supportedScope(key, currentSelected[key])
          : currentSaved[key] ?? "NONE",
      ]),
    );
    savePermissions.mutate(
      {
        id: currentRole.id,
        permissions: Object.entries(nextScopes).map(([key, scope]) => ({
          key,
          scope,
        })),
      },
      {
        onSuccess: () => {
          setSavedScopes(nextScopes);
          setSavedAt(formatTimeHHMM(new Date()));
        },
      },
    );
  }, [canEditSelectedPermissions, savePermissions]);

  const handleResetPermissions = useCallback(() => {
    setSelectedScopes({ ...saveStateRef.current.savedScopes });
  }, []);

  useEffect(() => {
    if (!registerForm) return;
    registerForm({
      hasSaveBar: Boolean(canEditSelectedPermissions && selected),
      isDirty: Boolean(canEditSelectedPermissions && hasPermissionChanges),
      isSaving: savePermissions.isPending,
      savedAt,
      save: handleSavePermissions,
      reset: handleResetPermissions,
    });
  }, [
    canEditSelectedPermissions,
    handleResetPermissions,
    handleSavePermissions,
    hasPermissionChanges,
    registerForm,
    savePermissions.isPending,
    savedAt,
    selected,
  ]);

  const switchRole = (role: Role) => {
    if (selected?.id === role.id) return;
    if (hasPermissionChanges) {
      setPendingRole(role);
      return;
    }
    setSelected(role);
  };

  const submitEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canManageAssignmentRules && !assignmentRules) return;
    const form = new FormData(event.currentTarget);
    const code = isCreatingRole
      ? String(form.get("code")).trim()
      : selected?.code;
    const name = String(form.get("name") ?? selected?.name ?? "").trim();
    if (!name || (isCreatingRole && !code) || (!isCreatingRole && !selected)) {
      return;
    }
    if (isCreatingRole) {
      if (!canCreateRole) return;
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
        if (
          canManageAssignmentRules &&
          (pendingRuleConditions.departmentId || pendingRuleConditions.positionId)
        ) {
          await saveAssignmentRule.mutateAsync({
            roleId: created.id,
            ...pendingRuleConditions,
          });
        }
        setEditOpen(false);
      } catch {
        return;
      }
      return;
    }
    if (!selected || !canUpdateRole) return;
    try {
      if (name !== selected.name) {
        await updateRole.mutateAsync({ id: selected.id, name });
      }
      if (canManageAssignmentRules) {
        if (!assignmentRules) return;
        await saveAssignmentRule.mutateAsync({
          roleId: selected.id,
          ...pendingRuleConditions,
        });
      }
      setSelected((role) => (role ? { ...role, name } : role));
      setEditOpen(false);
    } catch {
      return;
    }
  };

  return (
    <div className="space-y-4">
      {/* Horizontal Role Selector Card (replaces nested 3rd sidebar) */}
      <section className="rounded-card border border-border bg-card p-4 shadow-card sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink sm:text-base">
              Chọn vai trò
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              Chọn một vai trò bên dưới để xem hoặc điều chỉnh phạm vi quyền.
            </p>
          </div>
          {canCreateRole ? (
            <Button
              size="sm"
              onClick={() => {
                setIsCreatingRole(true);
                setPendingRuleConditions({
                  departmentId: null,
                  positionId: null,
                });
                setEditOpen(true);
              }}
            >
              <Plus /> Thêm
            </Button>
          ) : null}
        </div>

        {/* Mobile select dropdown */}
        <div className="sm:hidden">
          <Select
            aria-label="Chọn vai trò"
            value={selected?.id ?? ""}
            onChange={(event) => {
              const target = roles?.find((r) => r.id === event.target.value);
              if (target) switchRole(target);
            }}
          >
            {roles?.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name} ({role._count.users} NV · {role.permissions.length}{" "}
                quyền)
              </option>
            ))}
          </Select>
        </div>

        {/* Tablet/Desktop horizontal pills */}
        <div className="hidden flex-wrap gap-2 sm:flex">
          {roles?.map((role) => {
            const active = selected?.id === role.id;
            return (
              <button
                key={role.id}
                type="button"
                onClick={() => switchRole(role)}
                className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-medium transition-colors ${
                  active
                    ? "border-ink bg-ink text-white"
                    : "border-border bg-card text-ink hover:bg-canvas"
                }`}
              >
                <span>{role.name}</span>
                {role.isSystem ? (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                      active
                        ? "bg-white/20 text-white"
                        : "bg-canvas text-ink-muted"
                    }`}
                  >
                    Hệ thống
                  </span>
                ) : null}
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${
                    active
                      ? "bg-white/20 text-white"
                      : "bg-canvas text-ink-muted"
                  }`}
                >
                  {role._count.users}
                </span>
              </button>
            );
          })}
        </div>

        {selected ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-canvas/50 px-3.5 py-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-ink">{selected.name}</span>
                <span className="font-mono text-xs text-ink-subtle">
                  {selected.code}
                </span>
                <Badge tone="neutral">
                  {selected.permissions.length} quyền
                </Badge>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setEmployeesOpen(true)}
              >
                <Eye /> Nhân viên ({selected._count.users})
              </Button>
              {canUpdateRole ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setIsCreatingRole(false);
                    setEditOpen(true);
                  }}
                >
                  <Pencil /> Sửa
                </Button>
              ) : null}
              {selected.code !== "admin" && canDeleteRole ? (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 /> Xóa
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>

      {/* Permission Matrix */}
      {selected ? (
        <section className="rounded-card border border-border bg-card p-4 shadow-card sm:p-5">
          <div className="space-y-6">
            {grouped.map((section) => (
              <section key={section.label} className="space-y-3">
                <div>
                  <h3 className="text-base font-semibold text-ink">
                    {section.label}
                  </h3>
                  <p className="mt-0.5 text-sm text-ink-muted">
                    {section.description}
                  </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {section.groups.map((group) => (
                    <section
                      key={group.label}
                      className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
                    >
                      <div className="flex items-center justify-between border-b border-border px-4 py-3">
                        <h4 className="text-sm font-semibold">{group.label}</h4>
                        <span className="text-xs text-ink-muted">
                          {group.rows.length} quyền
                        </span>
                      </div>
                      <div className="divide-y divide-border px-4">
                        {group.rows.map(({ label, keys }) => {
                          const scopes = [
                            ...new Set(
                              keys.map((key) =>
                                supportedScope(key, selectedScopes[key]),
                              ),
                            ),
                          ];
                          const scope = scopes.length === 1 ? scopes[0] : "MIXED";
                          const options = optionsForPermission(keys[0]).filter(
                            (option) =>
                              keys.every((key) =>
                                optionsForPermission(key).some(
                                  (available) =>
                                    available.value === option.value,
                                ),
                              ),
                          );
                          return (
                            <div
                              key={label}
                              className="grid grid-cols-[minmax(0,1fr)_8.5rem] items-center gap-3 py-3"
                            >
                              <div className="min-w-0">
                                <p className="text-sm font-medium">{label}</p>
                              </div>
                              <Select
                                className="w-full"
                                aria-label={`Phạm vi ${label}`}
                                value={scope}
                                disabled={!canEditSelectedPermissions}
                                onChange={(event) =>
                                  setSelectedScopes((current) => ({
                                    ...current,
                                    ...Object.fromEntries(
                                      keys.map((key) => [
                                        key,
                                        supportedScope(
                                          key,
                                          event.target.value as PermissionScope,
                                        ),
                                      ]),
                                    ),
                                  }))
                                }
                              >
                                {scope === "MIXED" ? (
                                  <option value="MIXED" disabled>
                                    Khác nhau
                                  </option>
                                ) : null}
                                {options.map((option) => (
                                  <option
                                    key={option.value}
                                    value={option.value}
                                  >
                                    {option.label}
                                  </option>
                                ))}
                              </Select>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              </section>
            ))}
          </div>

          {/* Inline footer only when rendered standalone without SettingsShell */}
          {canEditSelectedPermissions && !registerForm ? (
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <p className="text-sm text-ink-muted" aria-live="polite">
                {hasPermissionChanges
                  ? "Có thay đổi chưa lưu."
                  : "Quyền đã được lưu."}
              </p>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  disabled={!hasPermissionChanges || savePermissions.isPending}
                  onClick={handleResetPermissions}
                >
                  Đặt lại
                </Button>
                <Button
                  disabled={savePermissions.isPending || !hasPermissionChanges}
                  onClick={handleSavePermissions}
                >
                  Lưu
                </Button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      <ConfirmDeleteDialog
        open={deleteOpen}
        title="Xóa vai trò"
        description={`Xóa vai trò ${selected?.name ?? ""}?`}
        pending={deleteRole.isPending}
        onOpenChange={setDeleteOpen}
        onConfirm={() => {
          if (!selected || !canDeleteRole) return;
          deleteRole.mutate(selected.id, {
            onSuccess: () => {
              setDeleteOpen(false);
              setSelected(null);
            },
          });
        }}
      />

      <Dialog
        open={!!pendingRole}
        onOpenChange={(open) => {
          if (!open) setPendingRole(null);
        }}
      >
        <DialogContent className="max-w-md p-6">
          <DialogTitle>Chưa lưu thay đổi</DialogTitle>
          <p className="mt-2 text-sm text-ink-muted">
            Bạn đã thay đổi phạm vi quyền. Nếu chuyển vai trò, các thay đổi này
            sẽ bị bỏ.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPendingRole(null)}
            >
              Ở lại
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={() => {
                if (pendingRole) setSelected(pendingRole);
                setPendingRole(null);
              }}
            >
              Bỏ thay đổi
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editOpen}
        onOpenChange={(open) => {
          setEditOpen(open);
          if (!open) setIsCreatingRole(false);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto p-6">
          <DialogTitle>
            {isCreatingRole ? "Thêm vai trò" : "Sửa vai trò"}
          </DialogTitle>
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
            {isCreatingRole ? (
              <div className="flex flex-wrap gap-2">
                {ROLE_SUGGESTIONS.map((suggestion) => (
                  <Button
                    key={suggestion.code}
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      const formEl = document.querySelector<HTMLFormElement>(
                        '[data-role-form="true"]',
                      );
                      if (!formEl) return;
                      const codeInput = formEl.elements.namedItem(
                        "code",
                      ) as HTMLInputElement | null;
                      const nameInput = formEl.elements.namedItem(
                        "name",
                      ) as HTMLInputElement | null;
                      if (codeInput) codeInput.value = suggestion.code;
                      if (nameInput) nameInput.value = suggestion.name;
                    }}
                  >
                    {suggestion.name}
                  </Button>
                ))}
              </div>
            ) : null}
            <Input
              name="name"
              required
              minLength={2}
              defaultValue={isCreatingRole ? "" : selected?.name}
              placeholder="Tên hiển thị"
              disabled={!isCreatingRole && selected?.code === "admin"}
            />
            {canManageAssignmentRules ? (
              <>
                <RoleAssignmentRulesSettings
                  key={selected?.id ?? "new-role"}
                  conditions={pendingRuleConditions}
                  onConditionsChange={setPendingRuleConditions}
                />
                {assignmentRulesError ? (
                  <p className="text-sm text-red-600" role="alert">
                    Không tải được điều kiện vai trò, chưa thể lưu.{" "}
                    <button
                      type="button"
                      className="underline"
                      onClick={() => void refetchAssignmentRules()}
                    >
                      Thử lại
                    </button>
                  </p>
                ) : null}
              </>
            ) : null}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button type="button" variant="secondary">
                  Hủy
                </Button>
              </DialogClose>
              <Button
                type="submit"
                disabled={
                  createRole.isPending ||
                  updateRole.isPending ||
                  saveAssignmentRule.isPending ||
                  (canManageAssignmentRules &&
                    (assignmentRulesLoading || !assignmentRules))
                }
              >
                {isCreatingRole ? "Thêm" : "Lưu"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={employeesOpen} onOpenChange={setEmployeesOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto p-6">
          <DialogTitle>Nhân viên có vai trò {selected?.name}</DialogTitle>
          <DialogDescription>
            Danh sách nhân viên đang được gán trực tiếp hoặc theo điều kiện cho
            vai trò này.
          </DialogDescription>
          <div className="mt-4 divide-y divide-border rounded-xl border border-border">
            {roleEmployeesLoading ? (
              <p className="p-4 text-sm text-ink-muted">Đang tải danh sách…</p>
            ) : null}
            {!roleEmployeesLoading && !roleEmployees?.length ? (
              <p className="p-4 text-sm text-ink-muted">
                Chưa có nhân viên nào được gán vai trò này.
              </p>
            ) : null}
            {roleEmployees?.map((item) => (
              <div
                key={item.userId}
                className="flex items-center justify-between gap-3 p-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {item.employee?.fullName ?? item.username}
                  </p>
                  <p className="truncate text-xs text-ink-muted">
                    {item.employee?.employeeNo} ·{" "}
                    {item.employee?.position?.title ?? "Chưa có chức danh"}
                    {item.employee?.department?.name
                      ? ` · ${item.employee.department.name}`
                      : ""}
                  </p>
                </div>
                <Badge tone={item.isActive ? "mint" : "neutral"}>
                  {item.isActive ? "Đang hoạt động" : "Đã khóa"}
                </Badge>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
