import { ForbiddenException } from '@nestjs/common';
import {
  permissionScope,
  type RequestUser,
} from '../../common/decorators/current-user.decorator';

/**
 * Permissions allowing company-wide READ of `?section=leave-types` settings.
 * Requires `scope === 'ALL'` on at least one key so:
 * - Admin (`ALL` on all keys): 200
 * - HR (`ALL` on `leave:read`, `employee:read`, `payroll:update`): 200
 * - Manager (`ALL` on `company:read`): 200
 * - Employee (`SELF` on `leave:read` / `employee:read`, `ALL` only on `leave:create`): 403
 * - Branch-scoped roles (`BRANCH` on all keys): 403
 */
export const LEAVE_TYPES_READ_PERMISSIONS = [
  'company:read',
  'leave:read',
  'employee:read',
  'company:update',
  'employee:manage:update',
  'leave:approve',
  'payroll:update',
] as const;

/**
 * Permissions allowing company-wide WRITE of Leave Types & Default Probation Policy.
 * Requires `scope === 'ALL'` strictly (never `leave:create`, which regular employees hold
 * with scope `ALL` solely to submit their own leave requests):
 * - Admin (`ALL` on all keys): 200
 * - HR (`ALL` on `payroll:update`): 200
 * - Manager (`BRANCH` on `leave:approve`, no `company:update` / `payroll:update` / `employee:manage:update`): 403
 * - Employee: 403
 * - Branch-scoped roles (`BRANCH` on every key): 403
 */
export const LEAVE_TYPES_WRITE_PERMISSIONS = [
  'company:update',
  'employee:manage:update',
  'leave:approve',
  'payroll:update',
] as const;

export function canReadLeaveTypesSettings(user: RequestUser): boolean {
  return LEAVE_TYPES_READ_PERMISSIONS.some(
    (permission) => permissionScope(user, permission) === 'ALL',
  );
}

export function canWriteLeaveTypesSettings(user: RequestUser): boolean {
  return LEAVE_TYPES_WRITE_PERMISSIONS.some(
    (permission) => permissionScope(user, permission) === 'ALL',
  );
}

export function assertCanReadLeaveTypesSettings(user: RequestUser): void {
  if (!canReadLeaveTypesSettings(user)) {
    throw new ForbiddenException(
      'Cần quyền phạm vi toàn công ty để xem cấu hình loại nghỉ phép',
    );
  }
}

export function assertCanWriteLeaveTypesSettings(user: RequestUser): void {
  if (!canWriteLeaveTypesSettings(user)) {
    throw new ForbiddenException(
      'Cần quyền quản trị hoặc nhân sự phạm vi toàn công ty để cấu hình loại nghỉ phép và ngày thử việc mặc định',
    );
  }
}
