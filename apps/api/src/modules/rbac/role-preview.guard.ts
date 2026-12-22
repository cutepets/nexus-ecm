import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../core/prisma/prisma.service';
import { isActiveWorkStatus, isDueEffectiveDateVn } from '../../common/utils/scheduled-exit.util';
import { UsersService } from '../users/users.service';
import { isDirectorEmployee, normalizeVietnameseText } from '../payroll/payroll-director.util';

export type RolePreviewTarget = 'MANAGER' | 'STAFF';

export const ROLE_PREVIEW_ROLE_HEADER = 'x-view-as-role';
export const ROLE_PREVIEW_BRANCH_HEADER = 'x-view-as-branch-id';
export const ROLE_PREVIEW_USER_HEADER = 'x-view-as-user-id';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isRealAdmin(user: { isSuperAdmin?: boolean; roles?: string[] }): boolean {
  if (user.isSuperAdmin === true) return true;
  return Boolean(user.roles?.some((role) => role.trim().toLowerCase() === 'admin'));
}

/**
 * Downgraded permission set when an Admin previews the application as a
 * branch manager (`MANAGER`) filtered to a single branch. Every grant is
 * scoped to `BRANCH` with zero `rbac`, `settings`, `security`, `audit`, or
 * system permissions.
 */
export const MANAGER_PREVIEW_SCOPES: Readonly<Record<string, 'ALL' | 'BRANCH' | 'SELF'>> = {
  'dashboard:read': 'BRANCH',
  'branch:read': 'BRANCH',
  'notification:read': 'BRANCH',
  'notification:create': 'BRANCH',
  'announcement:create': 'BRANCH',
  'employee:read': 'BRANCH',
  'employee:create': 'BRANCH',
  'employee:manage:update': 'BRANCH',
  'employee-history:update': 'BRANCH',
  'employee-assets:update': 'BRANCH',
  'employee-assets:delete': 'BRANCH',
  'attendance:read': 'BRANCH',
  'attendance:create': 'BRANCH',
  'attendance:update': 'BRANCH',
  'attendance:review': 'BRANCH',
  'attendance:face:enroll': 'BRANCH',
  'attendance-correction:read': 'BRANCH',
  'attendance-correction:create': 'BRANCH',
  'attendance-correction:update': 'BRANCH',
  'attendance-policy:read': 'BRANCH',
  'leave:read': 'BRANCH',
  'leave:create': 'BRANCH',
  'leave:update': 'BRANCH',
  'work-approval:edit-reason': 'BRANCH',
  'leave:approve': 'BRANCH',
  'timesheet:read': 'BRANCH',
  'timesheet:create': 'BRANCH',
  'timesheet:update': 'BRANCH',
  'payroll:read': 'BRANCH',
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

/**
 * Default manager preview permission set (`MANAGER` across all active branches).
 * Grants `ALL` scope on operational manager permissions while still withholding
 * all Admin-only `rbac`, `settings`, `security`, `audit`, and system grants.
 */
export const MANAGER_PREVIEW_ALL_SCOPES: Readonly<Record<string, 'ALL' | 'BRANCH' | 'SELF'>> =
  Object.freeze(
    Object.fromEntries(
      Object.keys(MANAGER_PREVIEW_SCOPES).map((key) => [key, 'ALL' as const]),
    ) as Record<string, 'ALL' | 'BRANCH' | 'SELF'>,
  );

/**
 * Downgraded permission set when an Admin previews the application as a
 * frontline staff member (`STAFF`). Strictly `SELF` scope only.
 */
export const STAFF_PREVIEW_SCOPES: Readonly<Record<string, 'ALL' | 'BRANCH' | 'SELF'>> = {
  'dashboard:read': 'SELF',
  'branch:read': 'SELF',
  'notification:read': 'SELF',
  'employee:read': 'SELF',
  'attendance:read': 'SELF',
  'attendance:create': 'SELF',
  'attendance-correction:read': 'SELF',
  'attendance-correction:create': 'SELF',
  'leave:read': 'SELF',
  'leave:create': 'SELF',
  'timesheet:read': 'SELF',
  'payslip:read': 'SELF',
  'payroll-adjustment:read': 'SELF',
  'task:read': 'SELF',
  'task:update': 'SELF',
  'document:read': 'SELF',
};

interface BranchEmployeeCandidate {
  id: string;
  employeeNo: string;
  jobTitle: string | null;
  primaryBranchId: string | null;
  position: { title: string } | null;
  user: {
    id: string;
    isActive: boolean;
    roles: Array<{ role: { code: string; name: string } }>;
  } | null;
}

/**
 * Global downgrade-only guard executing immediately after `JwtAuthGuard` and
 * before `PermissionsGuard`.
 *
 * When a real Admin sends `X-View-As-Role: MANAGER | STAFF` (and optionally
 * `X-View-As-Branch-Id`), this guard replaces `req.user` with a downgraded
 * branch/self context matching that role and branch. `X-View-As-User-Id` takes
 * precedence and replaces `req.user` with that account's real identity and
 * grants. Every write is rejected while a preview is active. Non-admin users'
 * headers are ignored completely (zero privilege escalation).
 */
@Injectable()
export class RolePreviewGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;

    const req = context.switchToHttp().getRequest<{
      method?: string;
      headers?: Record<string, string | string[] | undefined>;
      user?: RequestUser;
    }>();
    const user = req?.user;
    if (!user) return true;

    // Strict downgrade-only check: only real Admins may preview lower roles.
    if (!isRealAdmin(user)) {
      return true;
    }

    const previewRole = this.parsePreviewRole(req.headers?.[ROLE_PREVIEW_ROLE_HEADER]);
    const previewUserId = this.readHeader(req.headers?.[ROLE_PREVIEW_USER_HEADER]);
    if (!previewRole && !previewUserId) {
      return true;
    }

    if (req.method && !READ_METHODS.has(req.method.toUpperCase())) {
      throw this.forbidden(
        'ROLE_PREVIEW_WRITE_FORBIDDEN',
        'Đang xem quyền nên không thể thay đổi dữ liệu. Vui lòng chọn lại tài khoản mặc định trước khi thực hiện.',
      );
    }

    if (previewUserId) {
      req.user = await this.resolvePreviewUser(previewUserId, user.id);
      return true;
    }
    if (!previewRole) return true;

    const rawRequestedBranchId = this.readHeader(req.headers?.[ROLE_PREVIEW_BRANCH_HEADER]);
    const isAllBranchesRequested =
      !rawRequestedBranchId || rawRequestedBranchId.toUpperCase() === 'ALL';

    if (previewRole === 'MANAGER' && isAllBranchesRequested) {
      const [activeBranchIds, resolvedEmployeeId] = await Promise.all([
        this.listActiveBranchIds(),
        this.resolvePreviewEmployeeId(null, previewRole, user),
      ]);
      const scopes = { ...MANAGER_PREVIEW_ALL_SCOPES };

      req.user = {
        ...user,
        isSuperAdmin: false,
        branchId: null,
        primaryBranchId: null,
        branchAssignments: activeBranchIds.map((branchId) => ({
          branchId,
          effectiveFrom: new Date(0),
          effectiveTo: null,
        })),
        employeeId: resolvedEmployeeId,
        roles: ['manager'],
        permissions: Object.keys(scopes),
        permissionScopes: scopes,
      };

      return true;
    }

    const specificRequestedBranchId = isAllBranchesRequested ? null : rawRequestedBranchId;
    const resolvedBranchId = await this.resolveBranchId(
      specificRequestedBranchId,
      user.primaryBranchId,
    );
    const resolvedEmployeeId = resolvedBranchId
      ? await this.resolvePreviewEmployeeId(resolvedBranchId, previewRole, user)
      : (user.employeeId ?? null);

    const scopes =
      previewRole === 'MANAGER' ? { ...MANAGER_PREVIEW_SCOPES } : { ...STAFF_PREVIEW_SCOPES };

    req.user = {
      ...user,
      isSuperAdmin: false,
      branchId: resolvedBranchId,
      primaryBranchId: resolvedBranchId,
      branchAssignments: resolvedBranchId
        ? [{ branchId: resolvedBranchId, effectiveFrom: new Date(0), effectiveTo: null }]
        : [],
      employeeId: resolvedEmployeeId,
      roles: previewRole === 'MANAGER' ? ['manager'] : ['employee'],
      permissions: Object.keys(scopes),
      permissionScopes: scopes,
    };

    return true;
  }

  private forbidden(errorCode: string, message: string): ForbiddenException {
    return new ForbiddenException({
      statusCode: 403,
      code: errorCode,
      errorCode,
      error: 'Forbidden',
      message,
    });
  }

  /** Same account checks and mapping as `JwtStrategy`; other Admins cannot be viewed. */
  private async resolvePreviewUser(userId: string, previewActorId: string): Promise<RequestUser> {
    const target = await this.users.findById(userId);
    const hasLeft = Boolean(
      target?.employeeExitDate &&
        isActiveWorkStatus(target.employeeWorkStatus) &&
        isDueEffectiveDateVn(target.employeeExitDate),
    );
    if (!target?.isActive || hasLeft || isRealAdmin(target)) {
      throw this.forbidden(
        'ROLE_PREVIEW_USER_UNAVAILABLE',
        'Không thể xem quyền của tài khoản này. Vui lòng chọn tài khoản khác.',
      );
    }
    return {
      id: target.id,
      email: target.email,
      roles: target.roles,
      permissions: target.permissions,
      permissionScopes: target.permissionScopes,
      branchAssignments: target.branchAssignments,
      primaryBranchId: target.primaryBranchId,
      employeeId: target.employeeId,
      isSuperAdmin: false,
      sessionId: null,
      previewActorId,
    };
  }

  private readHeader(raw: string | string[] | undefined): string | null {
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private parsePreviewRole(raw: string | string[] | undefined): RolePreviewTarget | null {
    const value = this.readHeader(raw)?.toUpperCase();
    if (value === 'MANAGER' || value === 'STAFF') return value;
    return null;
  }

  private async listActiveBranchIds(): Promise<string[]> {
    if (this.prisma.branch?.findMany) {
      const branches = await this.prisma.branch.findMany({
        where: { isActive: true },
        orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }],
        select: { id: true },
      });
      return branches.map((branch) => branch.id);
    }
    return [];
  }

  private async resolveBranchId(
    requestedBranchId: string | null,
    fallbackBranchId?: string | null,
  ): Promise<string | null> {
    if (requestedBranchId && this.prisma.branch?.findFirst) {
      const matched = await this.prisma.branch.findFirst({
        where: { id: requestedBranchId, isActive: true },
        select: { id: true },
      });
      if (matched) return matched.id;
    }

    if (this.prisma.branch?.findFirst) {
      const firstActive = await this.prisma.branch.findFirst({
        where: { isActive: true },
        orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }],
        select: { id: true },
      });
      if (firstActive) return firstActive.id;
    }

    return fallbackBranchId?.trim() || null;
  }

  private async resolvePreviewEmployeeId(
    branchId: string | null,
    previewRole: RolePreviewTarget,
    realUser: RequestUser,
  ): Promise<string | null> {
    if (!this.prisma.employee?.findMany) {
      if (branchId === null) return realUser.employeeId ?? null;
      return realUser.primaryBranchId === branchId ? (realUser.employeeId ?? null) : null;
    }

    const now = new Date();
    const candidates = (await this.prisma.employee.findMany({
      where: {
        deletedAt: null,
        workStatus: { notIn: ['INACTIVE', 'ABANDONED'] },
        ...(branchId
          ? {
              OR: [
                { primaryBranchId: branchId },
                {
                  branchAssignments: {
                    some: {
                      branchId,
                      effectiveFrom: { lte: now },
                      OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }],
                    },
                  },
                },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        employeeNo: true,
        jobTitle: true,
        primaryBranchId: true,
        position: { select: { title: true } },
        user: {
          select: {
            id: true,
            isActive: true,
            roles: {
              select: {
                role: { select: { code: true, name: true } },
              },
            },
          },
        },
      },
      orderBy: [{ employeeNo: 'asc' }],
    })) as BranchEmployeeCandidate[];

    const nonDirectors = candidates.filter((emp) => !isDirectorEmployee(emp));
    if (nonDirectors.length === 0) {
      if (branchId === null) return realUser.employeeId ?? null;
      return realUser.primaryBranchId === branchId ? (realUser.employeeId ?? null) : null;
    }

    const activeUserFirst = (list: BranchEmployeeCandidate[]) => {
      const active = list.filter((e) => e.user?.isActive !== false);
      return active.length > 0 ? active : list;
    };

    const pool = activeUserFirst(nonDirectors);

    if (previewRole === 'STAFF') {
      const pureStaff = pool.find((emp) => {
        const codes = (emp.user?.roles ?? []).map((r) => r.role.code.toLowerCase());
        const pos = normalizeVietnameseText(emp.position?.title ?? emp.jobTitle);
        return (
          codes.includes('employee') &&
          !codes.includes('manager') &&
          !codes.includes('admin') &&
          !codes.includes('hr') &&
          !pos.includes('quan ly') &&
          !pos.includes('manager')
        );
      });
      if (pureStaff) return pureStaff.id;

      const anyStaff = pool.find((emp) => {
        const codes = (emp.user?.roles ?? []).map((r) => r.role.code.toLowerCase());
        return !codes.includes('admin');
      });
      return anyStaff?.id ?? pool[0].id;
    }

    // MANAGER: prefer a manager/HR employee in that branch, fallback to any non-director active employee.
    const branchManager = pool.find((emp) => {
      const codes = (emp.user?.roles ?? []).map((r) => r.role.code.toLowerCase());
      const pos = normalizeVietnameseText(emp.position?.title ?? emp.jobTitle);
      return (
        codes.includes('manager') ||
        codes.includes('hr') ||
        pos.includes('quan ly') ||
        pos.includes('manager')
      );
    });
    if (branchManager) return branchManager.id;

    return pool[0].id;
  }
}
