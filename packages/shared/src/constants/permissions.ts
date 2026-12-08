/** Permission keys shared between frontend (UI gating) and backend (guards). */
export const PERMISSION_MODULES = [
  'dashboard',
  'employee',
  'employee-history',
  'employee-assets',
  'candidate',
  'attendance',
  'leave',
  'project',
  'task',
  'document',
  'chat',
  'announcement',
  'notification',
  'audit',
  'report',
  'rbac',
  'user',
  'settings',
  'company',
  'department',
  'position',
  'storage',
  'archive',
  'security',
  'attendance-policy',
  'branch',
  'attendance-correction',
  'timesheet',
  'payroll',
  'payroll-adjustment',
  'payslip',
  'integration',
] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number];

export const DEFAULT_ROLES = ['admin', 'hr'] as const;
export const ROLE_SUGGESTIONS = [
  { code: 'employee', name: 'Nhân viên' },
  { code: 'manager', name: 'Quản lý' },
  { code: 'hr', name: 'Nhân sự' },
] as const;
export type DefaultRole = (typeof DEFAULT_ROLES)[number];

/** Helper to build a permission key, e.g. perm('employee', 'create') -> 'employee:create' */
export const perm = (module: PermissionModule, action: string) => `${module}:${action}`;

export const PAYROLL_PERMISSIONS = {
  READ: 'payroll:read',
  CREATE: 'payroll:create',
  UPDATE: 'payroll:update',
} as const;

export type PayrollPermission = (typeof PAYROLL_PERMISSIONS)[keyof typeof PAYROLL_PERMISSIONS];

export const PAYROLL_ADJUSTMENT_PERMISSIONS = {
  READ: 'payroll-adjustment:read',
  CREATE: 'payroll-adjustment:create',
  UPDATE: 'payroll-adjustment:update',
  REVIEW: 'payroll-adjustment:review',
  APPROVE: 'payroll-adjustment:approve',
  COLLECT: 'payroll-adjustment:collect',
} as const;

export type PayrollAdjustmentPermission =
  (typeof PAYROLL_ADJUSTMENT_PERMISSIONS)[keyof typeof PAYROLL_ADJUSTMENT_PERMISSIONS];

export const PAYSLIP_PERMISSIONS = {
  READ: 'payslip:read',
  CONFIRM: 'payslip:confirm',
  PAY: 'payslip:pay',
  UPDATE: 'payslip:update',
  REOPEN: 'payslip:reopen',
  EXPORT: 'payslip:export',
} as const;

export type PayslipPermission = (typeof PAYSLIP_PERMISSIONS)[keyof typeof PAYSLIP_PERMISSIONS];

export const COMPANY_PERMISSIONS = {
  READ: 'company:read',
  UPDATE: 'company:update',
} as const;

export type CompanyPermission = (typeof COMPANY_PERMISSIONS)[keyof typeof COMPANY_PERMISSIONS];

export const BRANCH_PERMISSIONS = {
  READ: 'branch:read',
  CREATE: 'branch:create',
  UPDATE: 'branch:update',
  DELETE: 'branch:delete',
} as const;

export type BranchPermission = (typeof BRANCH_PERMISSIONS)[keyof typeof BRANCH_PERMISSIONS];

export const DEPARTMENT_PERMISSIONS = {
  CREATE: 'department:create',
  UPDATE: 'department:update',
  DELETE: 'department:delete',
} as const;

export type DepartmentPermission =
  (typeof DEPARTMENT_PERMISSIONS)[keyof typeof DEPARTMENT_PERMISSIONS];

export const POSITION_PERMISSIONS = {
  CREATE: 'position:create',
  UPDATE: 'position:update',
  DELETE: 'position:delete',
} as const;

export type PositionPermission = (typeof POSITION_PERMISSIONS)[keyof typeof POSITION_PERMISSIONS];

export const ATTENDANCE_POLICY_PERMISSIONS = {
  READ: 'attendance-policy:read',
  CREATE: 'attendance-policy:create',
  UPDATE: 'attendance-policy:update',
  DELETE: 'attendance-policy:delete',
} as const;

export type AttendancePolicyPermission =
  (typeof ATTENDANCE_POLICY_PERMISSIONS)[keyof typeof ATTENDANCE_POLICY_PERMISSIONS];

export const STORAGE_PERMISSIONS = {
  READ: 'storage:read',
  UPDATE: 'storage:update',
} as const;

export type StoragePermission = (typeof STORAGE_PERMISSIONS)[keyof typeof STORAGE_PERMISSIONS];

export const ARCHIVE_PERMISSIONS = {
  READ: 'archive:read',
  UPDATE: 'archive:update',
} as const;

export type ArchivePermission = (typeof ARCHIVE_PERMISSIONS)[keyof typeof ARCHIVE_PERMISSIONS];

export const INTEGRATION_PERMISSIONS = {
  READ: 'integration:read',
  CREATE: 'integration:create',
  UPDATE: 'integration:update',
  DELETE: 'integration:delete',
} as const;

export type IntegrationPermission =
  (typeof INTEGRATION_PERMISSIONS)[keyof typeof INTEGRATION_PERMISSIONS];

export const RBAC_PERMISSIONS = {
  READ: 'rbac:read',
  CREATE: 'rbac:create',
  UPDATE: 'rbac:update',
  DELETE: 'rbac:delete',
} as const;

export type RbacPermission = (typeof RBAC_PERMISSIONS)[keyof typeof RBAC_PERMISSIONS];

export const SECURITY_PERMISSIONS = {
  READ: 'security:read',
  UPDATE: 'security:update',
} as const;

export type SecurityPermission = (typeof SECURITY_PERMISSIONS)[keyof typeof SECURITY_PERMISSIONS];

export const AUDIT_PERMISSIONS = {
  READ: 'audit:read',
} as const;

export type AuditPermission = (typeof AUDIT_PERMISSIONS)[keyof typeof AUDIT_PERMISSIONS];
