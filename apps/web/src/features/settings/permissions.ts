import {
  ARCHIVE_PERMISSIONS,
  ATTENDANCE_POLICY_PERMISSIONS,
  AUDIT_PERMISSIONS,
  BRANCH_PERMISSIONS,
  COMPANY_PERMISSIONS,
  DEPARTMENT_PERMISSIONS,
  INTEGRATION_PERMISSIONS,
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  PAYROLL_PERMISSIONS,
  POSITION_PERMISSIONS,
  RBAC_PERMISSIONS,
  SECURITY_PERMISSIONS,
  STORAGE_PERMISSIONS,
  type AuthUser,
} from "@nexus/shared";

export type EffectiveScope = "ALL" | "BRANCH" | "SELF" | "NONE";

/**
 * Chuẩn hóa kiểm tra quản trị viên khớp Backend Pha 1:
 * chấp nhận cả isSuperAdmin và vai trò 'admin' (không phân biệt hoa/thường).
 */
export function isAdminUser(user: AuthUser | null | undefined): boolean {
  return Boolean(
    user?.isSuperAdmin ||
      user?.roles?.some((role) => role.toLowerCase() === "admin"),
  );
}

const DIRECTOR_ROLE_CODES = new Set([
  "admin",
  "director",
  "giam-doc",
  "giam_doc",
  "giám đốc",
]);

/**
 * Chỉ Quản trị viên (admin) hoặc Giám đốc (director) mới được phép sử dụng các thao tác điều chỉnh lương.
 */
export function isAdminOrDirector(user: AuthUser | null | undefined): boolean {
  if (isAdminUser(user)) return true;
  return Boolean(
    user?.roles?.some((role) =>
      DIRECTOR_ROLE_CODES.has(role.trim().toLowerCase()),
    ),
  );
}

/**
 * Kiểm tra người dùng có sở hữu một khóa quyền bất kể phạm vi (ALL/BRANCH/SELF).
 */
export function hasPermissionKey(
  user: AuthUser | null | undefined,
  key: string,
): boolean {
  if (!user) return false;
  if (isAdminUser(user)) return true;
  return Boolean(user.permissions?.includes(key));
}

/**
 * Lấy phạm vi hiệu lực của quyền. Fallback về 'ALL' nếu bản ghi user cũ chưa có permissionScopes.
 */
export function getPermissionScope(
  user: AuthUser | null | undefined,
  key: string,
): EffectiveScope {
  if (!user) return "NONE";
  if (isAdminUser(user)) return "ALL";
  if (user.permissionScopes && key in user.permissionScopes) {
    return user.permissionScopes[key] ?? "NONE";
  }
  return user.permissions?.includes(key) ? "ALL" : "NONE";
}

/** Trả true khi isSuperAdmin/admin hoặc permissionScopes[key] === 'ALL'. */
export function hasScopeAll(
  user: AuthUser | null | undefined,
  key: string,
): boolean {
  return getPermissionScope(user, key) === "ALL";
}

/** Trả true khi isSuperAdmin/admin hoặc scope là 'ALL' | 'BRANCH'. */
export function hasScopeAllOrBranch(
  user: AuthUser | null | undefined,
  key: string,
): boolean {
  const scope = getPermissionScope(user, key);
  return scope === "ALL" || scope === "BRANCH";
}

export function canReadDepartmentsSection(
  user: AuthUser | null | undefined,
): boolean {
  return (
    hasScopeAllOrBranch(user, "employee:read") ||
    hasScopeAll(user, DEPARTMENT_PERMISSIONS.CREATE) ||
    hasScopeAll(user, DEPARTMENT_PERMISSIONS.UPDATE) ||
    hasScopeAll(user, DEPARTMENT_PERMISSIONS.DELETE) ||
    hasScopeAll(user, POSITION_PERMISSIONS.CREATE) ||
    hasScopeAll(user, POSITION_PERMISSIONS.UPDATE) ||
    hasScopeAll(user, POSITION_PERMISSIONS.DELETE)
  );
}

export function canUpdateDepartmentsSection(
  user: AuthUser | null | undefined,
): boolean {
  return (
    hasScopeAll(user, DEPARTMENT_PERMISSIONS.CREATE) ||
    hasScopeAll(user, DEPARTMENT_PERMISSIONS.UPDATE) ||
    hasScopeAll(user, DEPARTMENT_PERMISSIONS.DELETE) ||
    hasScopeAll(user, POSITION_PERMISSIONS.CREATE) ||
    hasScopeAll(user, POSITION_PERMISSIONS.UPDATE) ||
    hasScopeAll(user, POSITION_PERMISSIONS.DELETE)
  );
}

export function canReadRewardPenaltyReasons(
  user: AuthUser | null | undefined,
): boolean {
  return (
    hasScopeAllOrBranch(user, PAYROLL_ADJUSTMENT_PERMISSIONS.READ) ||
    hasScopeAll(user, PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE)
  );
}

export function canReadLeaveTypesSection(
  user: AuthUser | null | undefined,
): boolean {
  return (
    hasScopeAll(user, COMPANY_PERMISSIONS.READ) ||
    hasScopeAll(user, "leave:read") ||
    hasScopeAll(user, "employee:read") ||
    hasScopeAll(user, COMPANY_PERMISSIONS.UPDATE) ||
    hasScopeAll(user, "employee:manage:update") ||
    hasScopeAll(user, "leave:approve") ||
    hasScopeAll(user, PAYROLL_PERMISSIONS.UPDATE)
  );
}

/**
 * Kiểm tra người dùng có ít nhất 1 mục khả dụng trong `/dashboard/cai-dat`
 * khớp 100% bảng ma trận canRead Mục 2.1 của Backend Pha 1–3.
 */
export function canAccessSettings(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  if (isAdminUser(user)) return true;

  return (
    hasScopeAll(user, COMPANY_PERMISSIONS.READ) ||
    hasPermissionKey(user, BRANCH_PERMISSIONS.READ) ||
    canReadDepartmentsSection(user) ||
    canReadLeaveTypesSection(user) ||
    hasPermissionKey(user, ATTENDANCE_POLICY_PERMISSIONS.READ) ||
    hasScopeAll(user, PAYROLL_PERMISSIONS.READ) ||
    canReadRewardPenaltyReasons(user) ||
    hasScopeAll(user, RBAC_PERMISSIONS.READ) ||
    hasScopeAll(user, SECURITY_PERMISSIONS.READ) ||
    hasScopeAll(user, INTEGRATION_PERMISSIONS.READ) ||
    hasScopeAll(user, STORAGE_PERMISSIONS.READ) ||
    (isAdminUser(user) && hasScopeAll(user, ARCHIVE_PERMISSIONS.UPDATE)) ||
    hasScopeAll(user, AUDIT_PERMISSIONS.READ)
  );
}
