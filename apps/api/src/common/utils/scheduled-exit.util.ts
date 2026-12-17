import type { Prisma } from '@nexus/database';
import type { PrismaService } from '../../core/prisma/prisma.service';
import { DEFAULT_COMPANY_TIMEZONE, workDateInTimeZone } from './company-time';

export const ACTIVE_WORK_STATUSES = ['PROBATION', 'PERMANENT'] as const;
export type ActiveWorkStatus = (typeof ACTIVE_WORK_STATUSES)[number];
export type ScheduledExitTargetStatus = 'INACTIVE' | 'ON_LEAVE';

export const SCHEDULED_EXIT_CHANGE_TYPES = ['SCHEDULED_TERMINATION', 'SCHEDULED_LEAVE'] as const;

const WORK_STATUS_LABELS_VI: Record<string, string> = {
  PROBATION: 'Thử việc',
  PERMANENT: 'Chính thức',
  ON_LEAVE: 'Tạm nghỉ',
  INACTIVE: 'Thôi việc',
  ABANDONED: 'Bỏ việc',
};

export function workStatusLabelVi(status: string): string {
  return WORK_STATUS_LABELS_VI[status] ?? status;
}

export function isActiveWorkStatus(status?: string | null): status is ActiveWorkStatus {
  return status === 'PROBATION' || status === 'PERMANENT';
}

export function toDateOnlyUtc(value: Date | string): Date {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const isoDay = /^\d{4}-\d{2}-\d{2}$/.exec(trimmed)?.[0];
    if (isoDay) {
      return new Date(`${isoDay}T00:00:00.000Z`);
    }
    const parsed = new Date(trimmed);
    return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
  }
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}

export function vietnamTodayUtcDate(now: Date = new Date()): Date {
  return workDateInTimeZone(now, DEFAULT_COMPANY_TIMEZONE);
}

export function isFutureEffectiveDateVn(
  effectiveDate: Date | string,
  now: Date = new Date(),
): boolean {
  return toDateOnlyUtc(effectiveDate).getTime() > vietnamTodayUtcDate(now).getTime();
}

export function isDueEffectiveDateVn(exitDate: Date | string, now: Date = new Date()): boolean {
  return toDateOnlyUtc(exitDate).getTime() <= vietnamTodayUtcDate(now).getTime();
}

export function formatVnDateFromUtcDate(value: Date | string): string {
  const dt = toDateOnlyUtc(value);
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = dt.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export type ScheduledExitWebhookPayload = {
  employeeId: string;
  employeeNo: string;
  fullName: string;
  workStatus: string;
  previousWorkStatus: string | null;
  primaryBranchCode: string | null;
  updatedAt: string;
  deletedAt: string | null;
};

export interface ReconcileScheduledExitOptions {
  now?: Date;
  emitWebhook?: (
    eventType: 'employee.status_changed' | 'employee.terminated',
    payload: ScheduledExitWebhookPayload,
    tx: Prisma.TransactionClient,
  ) => Promise<void>;
  onPurgedFaceKeys?: (keys: string[]) => Promise<void>;
  onWarn?: (message: string) => void;
}

export interface ScheduledExitActivationResult {
  activated: boolean;
  employeeId: string;
  userId?: string | null;
  previousWorkStatus?: string;
  targetStatus?: ScheduledExitTargetStatus;
  exitDate?: Date;
}

type PrismaLike = Pick<PrismaService, '$transaction' | 'employee'>;

async function isLastActiveAdmin(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
  if (typeof tx.user?.findUnique !== 'function' || typeof tx.user?.count !== 'function') {
    return false;
  }
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { isActive: true, roles: { include: { role: { select: { code: true } } } } },
  });
  if (!user?.isActive || !user.roles?.some(({ role }) => role.code === 'admin')) {
    return false;
  }
  const activeAdmins = await tx.user.count({
    where: { isActive: true, deletedAt: null, roles: { some: { role: { code: 'admin' } } } },
  });
  return activeAdmins <= 1;
}

async function activateScheduledExitInTx(
  prisma: PrismaLike,
  employeeId: string,
  options?: ReconcileScheduledExitOptions,
): Promise<ScheduledExitActivationResult> {
  if (typeof prisma.$transaction !== 'function') {
    return { activated: false, employeeId };
  }

  const now = options?.now ?? new Date();
  let purgedFaceSampleKeys: string[] = [];

  const result = await prisma.$transaction(async (tx) => {
    if (
      typeof tx.employee?.findFirst !== 'function' ||
      typeof tx.employee?.updateMany !== 'function'
    ) {
      return { activated: false, employeeId } satisfies ScheduledExitActivationResult;
    }

    const employee = await tx.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      select: {
        id: true,
        userId: true,
        employeeNo: true,
        fullName: true,
        workStatus: true,
        exitDate: true,
        terminatedAt: true,
        terminationReason: true,
        primaryBranch: { select: { code: true } },
      },
    });

    if (
      !employee ||
      !isActiveWorkStatus(employee.workStatus) ||
      !employee.exitDate ||
      !isDueEffectiveDateVn(employee.exitDate, now)
    ) {
      return { activated: false, employeeId } satisfies ScheduledExitActivationResult;
    }

    if (employee.userId && (await isLastActiveAdmin(tx, employee.userId))) {
      options?.onWarn?.(
        `Skipped scheduled exit activation for employee ${employee.id}: user ${employee.userId} is the last active admin.`,
      );
      return { activated: false, employeeId } satisfies ScheduledExitActivationResult;
    }

    const latestScheduled =
      typeof tx.employmentHistory?.findFirst === 'function'
        ? await tx.employmentHistory.findFirst({
            where: {
              employeeId: employee.id,
              changeType: { in: [...SCHEDULED_EXIT_CHANGE_TYPES] },
            },
            orderBy: [{ createdAt: 'desc' }],
            select: {
              changeType: true,
              reason: true,
              decisionNumber: true,
            },
          })
        : null;

    const targetStatus: ScheduledExitTargetStatus =
      latestScheduled?.changeType === 'SCHEDULED_LEAVE' ? 'ON_LEAVE' : 'INACTIVE';
    const exitDate = toDateOnlyUtc(employee.exitDate);
    const lastActiveDate = new Date(exitDate);
    lastActiveDate.setUTCDate(lastActiveDate.getUTCDate() - 1);

    const updateData: Prisma.EmployeeUpdateManyMutationInput =
      targetStatus === 'INACTIVE'
        ? {
            workStatus: 'INACTIVE',
            terminatedAt: now,
            terminationReason:
              employee.terminationReason?.trim() ||
              latestScheduled?.reason?.trim() ||
              'Cho thôi việc',
          }
        : {
            workStatus: 'ON_LEAVE',
            exitDate: null,
            terminatedAt: null,
            terminationReason: null,
          };

    const updated = await tx.employee.updateMany({
      where: {
        id: employee.id,
        workStatus: employee.workStatus,
        exitDate: employee.exitDate,
        deletedAt: null,
      },
      data: updateData,
    });
    if (!updated.count) {
      return { activated: false, employeeId } satisfies ScheduledExitActivationResult;
    }

    if (targetStatus === 'INACTIVE') {
      if (
        typeof tx.faceProfile?.findMany === 'function' &&
        typeof tx.faceProfile?.deleteMany === 'function'
      ) {
        const faceProfiles = await tx.faceProfile.findMany({
          where: { employeeId: employee.id },
          select: { sampleImageUrl: true },
        });
        purgedFaceSampleKeys = faceProfiles
          .map((profile) => profile.sampleImageUrl)
          .filter(
            (key): key is string =>
              typeof key === 'string' &&
              key.length > 0 &&
              !key.startsWith('data:') &&
              !key.startsWith('http'),
          );
        if (faceProfiles.length) {
          await tx.faceProfile.deleteMany({ where: { employeeId: employee.id } });
        }
      }

      if (typeof tx.employeeBranchAssignment?.updateMany === 'function') {
        await tx.employeeBranchAssignment.updateMany({
          where: {
            employeeId: employee.id,
            OR: [{ effectiveTo: null }, { effectiveTo: { gt: exitDate } }],
          },
          data: { effectiveTo: lastActiveDate },
        });
      }
      if (typeof tx.employeeWorkScheduleAssignment?.deleteMany === 'function') {
        await tx.employeeWorkScheduleAssignment.deleteMany({
          where: { employeeId: employee.id, effectiveFrom: { gte: exitDate } },
        });
      }
      if (typeof tx.employeeWorkScheduleAssignment?.updateMany === 'function') {
        await tx.employeeWorkScheduleAssignment.updateMany({
          where: {
            employeeId: employee.id,
            effectiveFrom: { lt: exitDate },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: exitDate } }],
          },
          data: { effectiveTo: lastActiveDate },
        });
      }
      if (typeof tx.employeeDailySchedule?.deleteMany === 'function') {
        await tx.employeeDailySchedule.deleteMany({
          where: { employeeId: employee.id, workDate: { gte: exitDate } },
        });
      }
      if (typeof tx.employeeScheduleOverride?.deleteMany === 'function') {
        await tx.employeeScheduleOverride.deleteMany({
          where: { employeeId: employee.id, workDate: { gte: exitDate } },
        });
      }
    }

    if (employee.userId) {
      if (typeof tx.user?.update === 'function') {
        await tx.user.update({
          where: { id: employee.userId },
          data: { isActive: false },
        });
      }
      if (typeof tx.refreshToken?.updateMany === 'function') {
        await tx.refreshToken.updateMany({
          where: { userId: employee.userId, revokedAt: null },
          data: { revokedAt: now },
        });
      }
    }

    if (typeof tx.employmentHistory?.create === 'function') {
      await tx.employmentHistory.create({
        data: {
          employeeId: employee.id,
          effectiveDate: exitDate,
          changeType: 'WORK_STATUS',
          reason:
            targetStatus === 'INACTIVE'
              ? employee.terminationReason?.trim() ||
                latestScheduled?.reason?.trim() ||
                'Tự động áp dụng quyết định thôi việc đến ngày hiệu lực'
              : latestScheduled?.reason?.trim() ||
                'Tự động áp dụng lịch tạm nghỉ đến ngày hiệu lực',
          decisionNumber: latestScheduled?.decisionNumber ?? null,
          changes: [
            {
              field: 'workStatus',
              before: workStatusLabelVi(employee.workStatus),
              after: workStatusLabelVi(targetStatus),
            },
          ],
          createdById: null,
        },
      });
    }

    if (options?.emitWebhook) {
      await options.emitWebhook(
        targetStatus === 'INACTIVE' ? 'employee.terminated' : 'employee.status_changed',
        {
          employeeId: employee.id,
          employeeNo: employee.employeeNo,
          fullName: employee.fullName,
          workStatus: targetStatus,
          previousWorkStatus: employee.workStatus,
          primaryBranchCode: employee.primaryBranch?.code ?? null,
          updatedAt: now.toISOString(),
          deletedAt: null,
        },
        tx,
      );
    }

    return {
      activated: true,
      employeeId: employee.id,
      userId: employee.userId,
      previousWorkStatus: employee.workStatus,
      targetStatus,
      exitDate,
    } satisfies ScheduledExitActivationResult;
  });

  if (result.activated && purgedFaceSampleKeys.length && options?.onPurgedFaceKeys) {
    await options.onPurgedFaceKeys(purgedFaceSampleKeys);
  }

  return result;
}

/**
 * Lazy-checks a single employee and activates any due scheduled termination/leave
 * (`todayVn >= exitDate`). Safe on lightweight test mocks.
 */
export async function reconcileDueScheduledExitForEmployee(
  prisma: PrismaLike,
  employeeId: string,
  options?: ReconcileScheduledExitOptions,
): Promise<ScheduledExitActivationResult> {
  if (
    typeof prisma.employee?.findFirst !== 'function' ||
    typeof prisma.$transaction !== 'function'
  ) {
    return { activated: false, employeeId };
  }
  const now = options?.now ?? new Date();
  const todayVn = vietnamTodayUtcDate(now);
  const candidate = await prisma.employee.findFirst({
    where: {
      id: employeeId,
      deletedAt: null,
      workStatus: { in: [...ACTIVE_WORK_STATUSES] },
      exitDate: { lte: todayVn },
    },
    select: { id: true, workStatus: true, exitDate: true, deletedAt: true },
  });
  if (
    !candidate ||
    candidate.deletedAt !== null ||
    !isActiveWorkStatus(candidate.workStatus as string | null | undefined) ||
    !candidate.exitDate ||
    !isDueEffectiveDateVn(candidate.exitDate as Date | string, now)
  ) {
    return { activated: false, employeeId };
  }
  return activateScheduledExitInTx(prisma, employeeId, { ...options, now });
}

/**
 * Lazy-checks by `userId` and activates any due scheduled termination/leave.
 */
export async function reconcileDueScheduledExitForUser(
  prisma: PrismaLike,
  userId: string,
  options?: ReconcileScheduledExitOptions,
): Promise<ScheduledExitActivationResult | null> {
  if (
    typeof prisma.employee?.findFirst !== 'function' ||
    typeof prisma.$transaction !== 'function'
  ) {
    return null;
  }
  const now = options?.now ?? new Date();
  const todayVn = vietnamTodayUtcDate(now);
  const candidate = await prisma.employee.findFirst({
    where: {
      userId,
      deletedAt: null,
      workStatus: { in: [...ACTIVE_WORK_STATUSES] },
      exitDate: { lte: todayVn },
    },
    select: { id: true, workStatus: true, exitDate: true, deletedAt: true },
  });
  if (
    !candidate ||
    candidate.deletedAt !== null ||
    !isActiveWorkStatus(candidate.workStatus as string | null | undefined) ||
    !candidate.exitDate ||
    !isDueEffectiveDateVn(candidate.exitDate as Date | string, now)
  ) {
    return null;
  }
  return activateScheduledExitInTx(prisma, String(candidate.id), { ...options, now });
}

/**
 * Batch-activates all active employees whose `exitDate <= todayVn (Asia/Ho_Chi_Minh)`.
 * Used by both the periodic background job and employee directory/integration reads.
 */
export async function reconcileAllDueScheduledExits(
  prisma: PrismaLike,
  options?: ReconcileScheduledExitOptions,
): Promise<ScheduledExitActivationResult[]> {
  if (
    typeof prisma.employee?.findMany !== 'function' ||
    typeof prisma.$transaction !== 'function'
  ) {
    return [];
  }
  const now = options?.now ?? new Date();
  const todayVn = vietnamTodayUtcDate(now);
  const candidates = await prisma.employee.findMany({
    where: {
      deletedAt: null,
      workStatus: { in: [...ACTIVE_WORK_STATUSES] },
      exitDate: { lte: todayVn },
    },
    select: { id: true, workStatus: true, exitDate: true, deletedAt: true },
  });
  if (!Array.isArray(candidates) || !candidates.length) return [];

  const activated: ScheduledExitActivationResult[] = [];
  for (const row of candidates) {
    if (
      !row ||
      row.deletedAt !== null ||
      !isActiveWorkStatus(row.workStatus as string | null | undefined) ||
      !row.exitDate ||
      !isDueEffectiveDateVn(row.exitDate as Date | string, now)
    ) {
      continue;
    }
    const outcome = await activateScheduledExitInTx(prisma, String(row.id), { ...options, now });
    if (outcome.activated) {
      activated.push(outcome);
    }
  }
  return activated;
}
