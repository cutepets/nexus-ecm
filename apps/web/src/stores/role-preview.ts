import type { AuthUser } from '@nexus/shared';

export type RolePreviewMode = 'ADMIN' | 'MANAGER' | 'STAFF';

export type EffectiveAuthUser = AuthUser & {
  branchId?: string | null;
};

export interface RolePreviewBranch {
  id: string | null;
  name?: string | null;
}

/** A specific person an Admin can view as (`GET /users/role-preview/accounts`). */
export interface RolePreviewAccount {
  id: string;
  username: string;
  fullName: string;
  email: string;
  avatarUrl: string | null;
  avatarPortraitUrl: string | null;
  avatarCropUrl: string | null;
  employeeId: string | null;
  roles: string[];
  roleNames: string[];
  branches: Array<{ id: string; name: string }>;
  permissions: string[];
  permissionScopes: Record<string, 'ALL' | 'BRANCH' | 'SELF'>;
}

export interface RolePreviewSelection {
  role: RolePreviewMode;
  branchId: string | null;
  branchName: string | null;
  account?: RolePreviewAccount;
}

export const ROLE_PREVIEW_STORAGE_KEY = 'nexus-role-preview';

export const ROLE_PREVIEW_HEADERS = {
  ROLE: 'X-View-As-Role',
  BRANCH_ID: 'X-View-As-Branch-Id',
  USER_ID: 'X-View-As-User-Id',
} as const;

export const ROLE_PREVIEW_OPTIONS: ReadonlyArray<{
  value: RolePreviewMode;
  label: string;
}> = [
  { value: 'ADMIN', label: 'Admin' },
  { value: 'MANAGER', label: 'Quản lý' },
  { value: 'STAFF', label: 'Nhân viên' },
];

export function getRolePreviewLabel(mode: RolePreviewMode): string {
  return ROLE_PREVIEW_OPTIONS.find((option) => option.value === mode)?.label ?? 'Admin';
}

/** Role bucket shown while viewing a specific account; grants always come from the account. */
export function getAccountPreviewRole(account: RolePreviewAccount): 'MANAGER' | 'STAFF' {
  return account.roles.includes('manager') ? 'MANAGER' : 'STAFF';
}

export function isRealAdminUser(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  return Boolean(
    user.isSuperAdmin || user.roles?.some((role) => role.trim().toLowerCase() === 'admin'),
  );
}

/**
 * Simulated branch-manager permission set when filtered to a single branch
 * (all BRANCH scope, zero system/RBAC grants).
 */
export const MANAGER_PREVIEW_SCOPES: Readonly<Record<string, 'ALL' | 'BRANCH' | 'SELF'>> = {
  'dashboard:read': 'BRANCH',
  'notification:read': 'BRANCH',
  'notification:create': 'BRANCH',
  'employee:read': 'BRANCH',
  'employee-history:update': 'BRANCH',
  'attendance:read': 'BRANCH',
  'attendance:create': 'BRANCH',
  'attendance:update': 'BRANCH',
  'attendance:review': 'BRANCH',
  'attendance:face:enroll': 'BRANCH',
  'attendance-correction:read': 'BRANCH',
  'attendance-correction:create': 'BRANCH',
  'attendance-correction:update': 'BRANCH',
  'attendance-policy:update': 'BRANCH',
  'leave:read': 'BRANCH',
  'leave:create': 'BRANCH',
  'leave:update': 'BRANCH',
  'work-approval:edit-reason': 'BRANCH',
  'leave:approve': 'BRANCH',
  'timesheet:read': 'BRANCH',
  'timesheet:create': 'BRANCH',
  'timesheet:update': 'BRANCH',
  'payslip:read': 'BRANCH',
  'payslip:confirm': 'BRANCH',
  'payslip:update': 'BRANCH',
  'payroll-adjustment:read': 'BRANCH',
  'payroll-adjustment:create': 'BRANCH',
  'payroll-adjustment:update': 'BRANCH',
  'payroll-adjustment:review': 'BRANCH',
  'payroll-adjustment:approve': 'BRANCH',
  'payroll-adjustment:collect': 'BRANCH',
  'project:read': 'BRANCH',
  'project:create': 'BRANCH',
  'project:update': 'BRANCH',
  'task:read': 'BRANCH',
  'task:create': 'BRANCH',
  'task:update': 'BRANCH',
  'document:read': 'BRANCH',
  'document:create': 'BRANCH',
  'document:update': 'BRANCH',
};

export const MANAGER_PREVIEW_PERMISSIONS: readonly string[] = Object.keys(MANAGER_PREVIEW_SCOPES);

/**
 * Default manager preview permission set across all active branches
 * (all operational manager permissions at ALL scope, zero Admin system/RBAC grants).
 */
export const MANAGER_PREVIEW_ALL_SCOPES: Readonly<Record<string, 'ALL' | 'BRANCH' | 'SELF'>> =
  Object.freeze(
    Object.fromEntries(MANAGER_PREVIEW_PERMISSIONS.map((key) => [key, 'ALL' as const])) as Record<
      string,
      'ALL' | 'BRANCH' | 'SELF'
    >,
  );

/**
 * Simulated employee self-service permission set (strictly SELF scope, zero admin/manager mutations).
 */
export const STAFF_PREVIEW_SCOPES: Readonly<Record<string, 'ALL' | 'BRANCH' | 'SELF'>> = {
  'dashboard:read': 'SELF',
  'notification:read': 'SELF',
  'attendance:read': 'SELF',
  'attendance:create': 'SELF',
  'leave:read': 'SELF',
  'leave:create': 'SELF',
  'timesheet:read': 'SELF',
  'payslip:read': 'SELF',
  'payroll-adjustment:read': 'SELF',
  'task:read': 'SELF',
  'task:update': 'SELF',
  'document:read': 'SELF',
};

export const STAFF_PREVIEW_PERMISSIONS: readonly string[] = Object.keys(STAFF_PREVIEW_SCOPES);

function normalizeNullableString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function buildEffectiveAuthUser(
  realUser: EffectiveAuthUser | null,
  viewAsRole: RolePreviewMode,
  viewAsBranchId?: string | null,
  viewAsAccount?: RolePreviewAccount | null,
): EffectiveAuthUser | null {
  if (!realUser) return null;
  if (viewAsRole === 'ADMIN' || !isRealAdminUser(realUser)) {
    return realUser;
  }

  if (viewAsAccount) {
    return {
      id: viewAsAccount.id,
      email: viewAsAccount.email,
      fullName: viewAsAccount.fullName,
      avatarUrl: viewAsAccount.avatarPortraitUrl ?? viewAsAccount.avatarUrl,
      avatarPortraitUrl: viewAsAccount.avatarPortraitUrl,
      avatarCropUrl: viewAsAccount.avatarCropUrl,
      employeeId: viewAsAccount.employeeId,
      roles: viewAsAccount.roles,
      permissions: viewAsAccount.permissions,
      permissionScopes: viewAsAccount.permissionScopes,
      isSuperAdmin: false,
      sessionPolicy: realUser.sessionPolicy,
    };
  }

  const normalizedBranchId = normalizeNullableString(viewAsBranchId);

  if (viewAsRole === 'MANAGER') {
    const scopes = normalizedBranchId
      ? { ...MANAGER_PREVIEW_SCOPES }
      : { ...MANAGER_PREVIEW_ALL_SCOPES };
    return {
      ...realUser,
      isSuperAdmin: false,
      branchId: normalizedBranchId,
      roles: ['manager'],
      permissions: [...MANAGER_PREVIEW_PERMISSIONS],
      permissionScopes: scopes,
    };
  }

  return {
    ...realUser,
    isSuperAdmin: false,
    branchId: normalizedBranchId,
    roles: ['employee'],
    permissions: [...STAFF_PREVIEW_PERMISSIONS],
    permissionScopes: { ...STAFF_PREVIEW_SCOPES },
  };
}

export function getRolePreviewHeaders(state: {
  realUser: AuthUser | null;
  user?: AuthUser | null;
  viewAsRole: RolePreviewMode;
  viewAsBranchId: string | null;
  viewAsAccount?: RolePreviewAccount | null;
}): Record<string, string> {
  const baseRealUser = state.realUser ?? state.user;
  if (!isRealAdminUser(baseRealUser)) return {};
  if (state.viewAsRole !== 'MANAGER' && state.viewAsRole !== 'STAFF') return {};

  if (state.viewAsAccount) return { [ROLE_PREVIEW_HEADERS.USER_ID]: state.viewAsAccount.id };

  const headers: Record<string, string> = {
    [ROLE_PREVIEW_HEADERS.ROLE]: state.viewAsRole,
  };
  const branchId = normalizeNullableString(state.viewAsBranchId);
  if (branchId) {
    headers[ROLE_PREVIEW_HEADERS.BRANCH_ID] = branchId;
  }
  return headers;
}

function isRolePreviewMode(value: unknown): value is RolePreviewMode {
  return value === 'ADMIN' || value === 'MANAGER' || value === 'STAFF';
}

export function readStoredRolePreviewState(
  userId: string | null | undefined,
): RolePreviewSelection {
  const fallback: RolePreviewSelection = { role: 'ADMIN', branchId: null, branchName: null };
  if (!userId || typeof window === 'undefined' || typeof window.sessionStorage === 'undefined') {
    return fallback;
  }
  try {
    const raw = window.sessionStorage.getItem(ROLE_PREVIEW_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as {
      userId?: unknown;
      role?: unknown;
      branchId?: unknown;
      branchName?: unknown;
      account?: RolePreviewAccount;
    };
    if (parsed.userId === userId && isRolePreviewMode(parsed.role) && parsed.role !== 'ADMIN') {
      return {
        role: parsed.role,
        branchId: normalizeNullableString(parsed.branchId),
        branchName: normalizeNullableString(parsed.branchName),
        ...(parsed.account?.id ? { account: parsed.account } : {}),
      };
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function readStoredRolePreview(userId: string | null | undefined): RolePreviewMode {
  return readStoredRolePreviewState(userId).role;
}

export function writeStoredRolePreview(
  userId: string | null | undefined,
  role: RolePreviewMode,
  branch?: RolePreviewBranch | null,
  account?: RolePreviewAccount | null,
): void {
  if (typeof window === 'undefined' || typeof window.sessionStorage === 'undefined') return;
  try {
    if (!userId || role === 'ADMIN') {
      window.sessionStorage.removeItem(ROLE_PREVIEW_STORAGE_KEY);
      return;
    }
    const branchId = normalizeNullableString(branch?.id);
    const branchName = branchId ? normalizeNullableString(branch?.name) : null;
    window.sessionStorage.setItem(
      ROLE_PREVIEW_STORAGE_KEY,
      JSON.stringify({ userId, role, branchId, branchName, ...(account ? { account } : {}) }),
    );
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

export function clearStoredRolePreview(): void {
  if (typeof window === 'undefined' || typeof window.sessionStorage === 'undefined') return;
  try {
    window.sessionStorage.removeItem(ROLE_PREVIEW_STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
}
