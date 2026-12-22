import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface RequestUser {
  id: string;
  email: string;
  roles: string[];
  permissions: string[];
  permissionScopes?: Record<string, 'ALL' | 'BRANCH' | 'SELF'>;
  branchAssignments?: { branchId: string; effectiveFrom: Date; effectiveTo: Date | null }[];
  primaryBranchId?: string | null;
  branchId?: string | null;
  employeeId?: string | null;
  isSuperAdmin?: boolean;
  /** Real Admin's user id while viewing as a specific account (audit attribution). */
  previewActorId?: string;
  sessionId?: string | null;
}

/** True when the user may manage others' data (not a self-service-only employee). */
export function isPrivileged(user: RequestUser, managePermission: string): boolean {
  if (user.isSuperAdmin) return true;
  const scope = user.permissionScopes?.[managePermission];
  if (scope) return scope === 'ALL';
  return user.permissions.includes(managePermission);
}

export function permissionScope(
  user: RequestUser,
  permission: string,
): 'ALL' | 'BRANCH' | 'SELF' | 'NONE' {
  if (user.isSuperAdmin) return 'ALL';
  return (
    user.permissionScopes?.[permission] ?? (user.permissions.includes(permission) ? 'ALL' : 'NONE')
  );
}

export function branchIdsForPeriod(user: RequestUser, from: Date, to: Date): string[] {
  const assignments = user.branchAssignments ?? [];
  const periodIds = [
    ...new Set(
      assignments
        .filter(
          (item) => item.effectiveFrom <= to && (!item.effectiveTo || item.effectiveTo >= from),
        )
        .map((item) => item.branchId),
    ),
  ];
  if (periodIds.length > 0) {
    return periodIds;
  }
  const fallbackBranchId = user.primaryBranchId?.trim();
  if (assignments.length === 0 && fallbackBranchId) {
    return [fallbackBranchId];
  }
  return [];
}

/** Injects the authenticated user (set by JwtStrategy) into a handler param. */
export const CurrentUser = createParamDecorator(
  (data: keyof RequestUser | undefined, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest();
    const user = request.user as RequestUser;
    return data ? user?.[data] : user;
  },
);
