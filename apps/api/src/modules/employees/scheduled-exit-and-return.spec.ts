import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import {
  isDueEffectiveDateVn,
  isFutureEffectiveDateVn,
} from '../../common/utils/scheduled-exit.util';
import type { PrismaService } from '../../core/prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { IntegrationsService } from '../integrations/integrations.service';
import { UsersService } from '../users/users.service';
import { EmployeesController } from './employees.controller';
import { EmployeesExcelService } from './employees-excel.service';
import { EmployeesService } from './employees.service';

interface MockEmployeeState {
  id: string;
  userId: string;
  employeeNo: string;
  fullName: string;
  workStatus: 'PROBATION' | 'PERMANENT' | 'ON_LEAVE' | 'INACTIVE' | 'ABANDONED';
  joinDate: Date;
  probationDays: number;
  officialDate: Date | null;
  exitDate: Date | null;
  terminatedAt: Date | null;
  terminationReason: string | null;
  primaryBranchId: string | null;
  departmentId: string | null;
  positionId: string | null;
  jobTitle: string;
  employmentType: 'FULL_TIME' | 'PART_TIME';
  basicSalary: null;
  spaBonusPercent: null;
  photoUrl: null;
  identityCode: null;
  emergencyContactPhone: null;
  taxCode: null;
  salaryBankName: null;
  salaryBankAccount: null;
  email: string;
  phone: string | null;
  updatedAt: Date;
  deletedAt: Date | null;
  primaryBranch: { id: string; code: string; name: string; address: null };
}

interface MockUserState {
  id: string;
  username: string;
  email: string;
  phone: string | null;
  fullName: string;
  passwordHash: string;
  isActive: boolean;
  mustChangePassword: boolean;
  passwordChangedAt: Date | null;
  deletedAt: Date | null;
  avatarUrl: null;
  avatarPortraitUrl: null;
  avatarCropUrl: null;
}

function createStatefulHarness(overrides?: {
  employee?: Partial<MockEmployeeState>;
  user?: Partial<MockUserState>;
  history?: Array<{
    id: string;
    employeeId: string;
    effectiveDate: Date;
    changeType: string;
    reason: string | null;
    decisionNumber: string | null;
    changes: unknown;
    createdById: string | null;
    createdAt: Date;
    documents?: unknown[];
  }>;
}) {
  const state: {
    employee: MockEmployeeState;
    user: MockUserState;
    history: Array<{
      id: string;
      employeeId: string;
      effectiveDate: Date;
      changeType: string;
      reason: string | null;
      decisionNumber: string | null;
      changes: unknown;
      createdById: string | null;
      createdAt: Date;
      documents?: unknown[];
    }>;
    faceProfiles: Array<{ sampleImageUrl: string | null }>;
    branchAssignments: Array<{
      id: string;
      employeeId: string;
      branchId: string;
      effectiveFrom: Date;
      effectiveTo: Date | null;
    }>;
    revokedTokensCount: number;
  } = {
    employee: {
      id: 'emp-bvanh',
      userId: 'user-bvanh',
      employeeNo: 'NV0018',
      fullName: 'Bùi Vân Anh',
      workStatus: 'PERMANENT',
      joinDate: new Date('2026-06-01T00:00:00.000Z'),
      probationDays: 20,
      officialDate: new Date('2026-06-21T00:00:00.000Z'),
      exitDate: null,
      terminatedAt: null,
      terminationReason: null,
      primaryBranchId: 'branch-1',
      departmentId: null,
      positionId: null,
      jobTitle: 'Nhân viên bán hàng',
      employmentType: 'FULL_TIME',
      basicSalary: null,
      spaBonusPercent: null,
      photoUrl: null,
      identityCode: null,
      emergencyContactPhone: null,
      taxCode: null,
      salaryBankName: null,
      salaryBankAccount: null,
      email: 'bvanh@demo.local',
      phone: '0901234567',
      updatedAt: new Date('2026-12-17T08:00:00.000Z'),
      deletedAt: null,
      primaryBranch: { id: 'branch-1', code: 'CN01', name: 'Chi nhánh 1', address: null },
      ...overrides?.employee,
    },
    user: {
      id: 'user-bvanh',
      username: 'bvanh',
      email: 'bvanh@demo.local',
      phone: '0901234567',
      fullName: 'Bùi Vân Anh',
      passwordHash: 'hashed-pw',
      isActive: true,
      mustChangePassword: false,
      passwordChangedAt: null,
      deletedAt: null,
      avatarUrl: null,
      avatarPortraitUrl: null,
      avatarCropUrl: null,
      ...overrides?.user,
    },
    history: overrides?.history ? [...overrides.history] : [],
    faceProfiles: [{ sampleImageUrl: 'employees/emp-bvanh/face/sample.jpg' }],
    branchAssignments: [
      {
        id: 'ba-1',
        employeeId: 'emp-bvanh',
        branchId: 'branch-1',
        effectiveFrom: new Date('2026-06-01T00:00:00.000Z'),
        effectiveTo: null,
      },
    ],
    revokedTokensCount: 0,
  };

  const makeEmployeeView = () => ({
    ...state.employee,
    department: null,
    position: null,
    jobHistory: [],
    salaryHistory: [],
    employmentHistory: [...state.history].reverse().map((h) => ({ ...h, documents: [] })),
    documents: [],
    branchAssignments: state.branchAssignments
      .filter((b) => b.effectiveTo === null)
      .map((b) => ({ ...b, branch: state.employee.primaryBranch })),
    workScheduleAssignments: [],
    faceProfiles: [],
    user: {
      id: state.user.id,
      username: state.user.username,
      email: state.user.email,
      phone: state.user.phone,
      isActive: state.user.isActive,
      lastLoginAt: null,
      avatarCropUrl: null,
      avatarPortraitUrl: null,
      avatarUrl: null,
      roles: [],
    },
  });

  const employeeDelegate = {
    findFirst: vi.fn(async (args?: { where?: Record<string, unknown> }) => {
      const where = args?.where ?? {};
      if (state.employee.deletedAt !== null) return null;
      if (typeof where.id === 'string' && where.id !== state.employee.id) return null;
      if (typeof where.userId === 'string' && where.userId !== state.employee.userId) return null;
      const andList = Array.isArray(where.AND) ? (where.AND as Array<Record<string, unknown>>) : [];
      for (const cond of andList) {
        if (typeof cond.id === 'string' && cond.id !== state.employee.id) return null;
        if (Array.isArray(cond.OR)) {
          const allowedBranches = (cond.OR[0] as { primaryBranchId?: { in?: string[] } })
            ?.primaryBranchId?.in;
          if (
            allowedBranches &&
            (!state.employee.primaryBranchId ||
              !allowedBranches.includes(state.employee.primaryBranchId))
          ) {
            return null;
          }
        }
      }
      return makeEmployeeView();
    }),
    findUnique: vi.fn(async (args?: { where?: { id?: string; employeeNo?: string } }) => {
      if (args?.where?.id && args.where.id === state.employee.id) {
        return { ...makeEmployeeView(), user: { ...state.user } };
      }
      return null;
    }),
    findMany: vi.fn(async () => (state.employee.deletedAt === null ? [makeEmployeeView()] : [])),
    count: vi.fn(async () => 1),
    update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      for (const [k, v] of Object.entries(data)) {
        if (v !== undefined) {
          (state.employee as unknown as Record<string, unknown>)[k] = v;
        }
      }
      return makeEmployeeView();
    }),
    updateMany: vi.fn(
      async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        if (where.id && where.id !== state.employee.id) return { count: 0 };
        if (where.workStatus && where.workStatus !== state.employee.workStatus) return { count: 0 };
        if (
          where.exitDate instanceof Date &&
          (!state.employee.exitDate ||
            state.employee.exitDate.getTime() !== where.exitDate.getTime())
        ) {
          return { count: 0 };
        }
        for (const [k, v] of Object.entries(data)) {
          if (v !== undefined) {
            (state.employee as unknown as Record<string, unknown>)[k] = v;
          }
        }
        return { count: 1 };
      },
    ),
  };

  const userDelegate = {
    findUnique: vi.fn(async (args?: { where?: { id?: string; username?: string } }) => {
      if (
        (args?.where?.id && args.where.id !== state.user.id) ||
        (args?.where?.username && args.where.username !== state.user.username)
      ) {
        return null;
      }
      return {
        ...state.user,
        roles: [],
        employee: {
          id: state.employee.id,
          employeeNo: state.employee.employeeNo,
          email: state.employee.email,
          phone: state.employee.phone,
          primaryBranchId: state.employee.primaryBranchId,
          workStatus: state.employee.workStatus,
          exitDate: state.employee.exitDate,
          deletedAt: state.employee.deletedAt,
          branchAssignments: state.branchAssignments,
        },
      };
    }),
    findFirst: vi.fn(async (args?: { where?: { id?: string } }) => {
      if (args?.where?.id && args.where.id !== state.user.id) return null;
      return {
        ...state.user,
        roles: [],
        employee: {
          id: state.employee.id,
          employeeNo: state.employee.employeeNo,
          primaryBranchId: state.employee.primaryBranchId,
          workStatus: state.employee.workStatus,
          exitDate: state.employee.exitDate,
          deletedAt: state.employee.deletedAt,
          branchAssignments: state.branchAssignments,
        },
      };
    }),
    findMany: vi.fn(async () => []),
    count: vi.fn(async () => 2),
    update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      Object.assign(state.user, data);
      return { ...state.user };
    }),
    updateMany: vi.fn(async ({ where }: { where?: { isActive?: boolean } }) => {
      if (where?.isActive === true && !state.user.isActive) return { count: 0 };
      return { count: 1 };
    }),
  };

  const employmentHistoryDelegate = {
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const row = {
        id: `hist-${state.history.length + 1}`,
        employeeId: String(data.employeeId),
        effectiveDate: data.effectiveDate as Date,
        changeType: String(data.changeType),
        reason: (data.reason as string | null) ?? null,
        decisionNumber: (data.decisionNumber as string | null) ?? null,
        changes: data.changes,
        createdById: (data.createdById as string | null) ?? null,
        createdAt: new Date(Date.now() + state.history.length * 1000),
      };
      state.history.push(row);
      return row;
    }),
    findFirst: vi.fn(async (args?: { where?: { changeType?: { in?: string[] } } }) => {
      const allowed = args?.where?.changeType?.in;
      const matching = state.history.filter((h) => !allowed || allowed.includes(h.changeType));
      return matching.at(-1) ?? null;
    }),
  };

  const tx = {
    employee: employeeDelegate,
    user: userDelegate,
    employmentHistory: employmentHistoryDelegate,
    employeeDocument: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
    faceProfile: {
      findMany: vi.fn(async () => [...state.faceProfiles]),
      deleteMany: vi.fn(async () => {
        const count = state.faceProfiles.length;
        state.faceProfiles = [];
        return { count };
      }),
    },
    employeeBranchAssignment: {
      findMany: vi.fn(async () => state.branchAssignments.filter((b) => b.effectiveTo === null)),
      findFirst: vi.fn(
        async ({
          where,
        }: {
          where: { branchId?: string; effectiveTo?: null; effectiveFrom?: Date };
        }) => {
          return (
            state.branchAssignments.find(
              (b) =>
                (!where.branchId || b.branchId === where.branchId) &&
                (where.effectiveTo !== null || b.effectiveTo === null) &&
                (!where.effectiveFrom ||
                  b.effectiveFrom.getTime() === where.effectiveFrom.getTime()),
            ) ?? null
          );
        },
      ),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: { effectiveTo: Date | null } }) => {
          const row = state.branchAssignments.find((b) => b.id === where.id);
          if (row) row.effectiveTo = data.effectiveTo;
          return row;
        },
      ),
      updateMany: vi.fn(async ({ data }: { data: { effectiveTo: Date | null } }) => {
        for (const row of state.branchAssignments) {
          row.effectiveTo = data.effectiveTo;
        }
        return { count: state.branchAssignments.length };
      }),
      create: vi.fn(
        async ({
          data,
        }: {
          data: { employeeId: string; branchId: string; effectiveFrom: Date };
        }) => {
          const row = {
            id: `ba-${state.branchAssignments.length + 1}`,
            ...data,
            effectiveTo: null,
          };
          state.branchAssignments.push(row);
          return row;
        },
      ),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    employeeWorkScheduleAssignment: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      create: vi.fn().mockResolvedValue({}),
    },
    employeeDailySchedule: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    employeeScheduleOverride: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    refreshToken: {
      updateMany: vi.fn(async () => {
        state.revokedTokensCount += 1;
        return { count: 1 };
      }),
    },
    branch: {
      findFirst: vi.fn().mockResolvedValue({ id: 'branch-1' }),
      findMany: vi.fn().mockResolvedValue([{ id: 'branch-1', name: 'Chi nhánh 1' }]),
      count: vi.fn().mockResolvedValue(1),
    },
  };

  const prisma = {
    ...tx,
    auditLog: { create: vi.fn().mockResolvedValue({}) },
    $transaction: vi.fn(async (arg: unknown) => {
      if (typeof arg === 'function') {
        return (arg as (client: typeof tx) => Promise<unknown>)(tx);
      }
      return Promise.all(arg as Promise<unknown>[]);
    }),
  };

  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const roleAssignments = { syncEmployee: vi.fn().mockResolvedValue(undefined) };
  const storageCleanup = { enqueueMany: vi.fn().mockResolvedValue(undefined) };
  const payslipSync = { markDraftsForEmployees: vi.fn().mockResolvedValue(undefined) };
  const integrationsMock = { emitWebhookEvent: vi.fn().mockResolvedValue(undefined) };
  const ipSecurityMock = { unlockAccount: vi.fn() };

  const employeesService = new EmployeesService(
    prisma as unknown as PrismaService,
    { presignedDownload: vi.fn(async (k: string) => `https://files.local/${k}`) } as never,
    audit as never,
    roleAssignments as never,
    storageCleanup as never,
    payslipSync as never,
    undefined,
    ipSecurityMock as never,
    integrationsMock as never,
  );
  const excelService = new EmployeesExcelService(
    prisma as unknown as PrismaService,
    employeesService,
  );
  const controller = new EmployeesController(employeesService, excelService);
  const usersService = new UsersService(
    prisma as unknown as PrismaService,
    audit as never,
    {} as never,
  );

  return {
    state,
    prisma,
    tx,
    employeesService,
    controller,
    usersService,
    storageCleanup,
    payslipSync,
    integrationsMock,
    ipSecurityMock,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Item 773 — Future scheduled exit/leave (UTC+7) & RETURN_TO_WORK', () => {
  describe('UTC+7 Asia/Ho_Chi_Minh date boundary checks', () => {
    it('treats 2026-12-20 as future at 2026-12-19 23:59:59+07:00 and due at 2026-12-20 00:00:00+07:00', () => {
      const beforeMidnightVn = new Date('2026-12-19T16:59:59.000Z'); // 2026-12-19 23:59:59+07
      const atMidnightVn = new Date('2026-12-19T17:00:00.000Z'); // 2026-12-20 00:00:00+07

      expect(isFutureEffectiveDateVn('2026-12-20', beforeMidnightVn)).toBe(true);
      expect(isDueEffectiveDateVn('2026-12-20', beforeMidnightVn)).toBe(false);

      expect(isFutureEffectiveDateVn('2026-12-20', atMidnightVn)).toBe(false);
      expect(isDueEffectiveDateVn('2026-12-20', atMidnightVn)).toBe(true);
    });
  });

  describe('Case 1: Future termination & future ON_LEAVE keep employee active until effectiveDate', () => {
    it('schedules future termination without changing workStatus or locking user account', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-17T03:00:00.000Z')); // 2026-12-17 10:00+07

      const h = createStatefulHarness();
      const res = await h.employeesService.terminate(
        'emp-bvanh',
        {
          terminationDate: '2026-12-20',
          terminationReason: 'Nghỉ việc theo nguyện vọng cá nhân',
          decisionNumber: 'QD-773',
        },
        { actorId: 'user-ntanh' },
      );

      expect(res).toEqual({ success: true, scheduled: true, effectiveDate: '2026-12-20' });
      expect(h.state.employee.workStatus).toBe('PERMANENT');
      expect(h.state.employee.exitDate).toEqual(new Date('2026-12-20T00:00:00.000Z'));
      expect(h.state.employee.terminatedAt).toBeNull();
      expect(h.state.employee.terminationReason).toBe('Nghỉ việc theo nguyện vọng cá nhân');
      expect(h.state.user.isActive).toBe(true);
      expect(h.state.revokedTokensCount).toBe(0);
      expect(h.state.faceProfiles).toHaveLength(1);
      expect(h.state.history).toHaveLength(1);
      expect(h.state.history[0]).toMatchObject({
        changeType: 'SCHEDULED_TERMINATION',
        effectiveDate: new Date('2026-12-20T00:00:00.000Z'),
        decisionNumber: 'QD-773',
      });
      expect(h.integrationsMock.emitWebhookEvent).toHaveBeenCalledWith(
        'employee.updated',
        expect.objectContaining({ workStatus: 'PERMANENT' }),
        h.tx,
      );
      expect(h.integrationsMock.emitWebhookEvent).not.toHaveBeenCalledWith(
        'employee.terminated',
        expect.anything(),
        expect.anything(),
      );
    });

    it('schedules future ON_LEAVE without changing workStatus or locking user account', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-17T03:00:00.000Z'));

      const h = createStatefulHarness();
      const updated = await h.employeesService.update(
        'emp-bvanh',
        {
          workStatus: 'ON_LEAVE',
          effectiveDate: '2026-12-22',
          changeReason: 'Tạm nghỉ việc gia đình',
        },
        { actorId: 'user-ntanh' },
      );

      expect(updated.workStatus).toBe('PERMANENT');
      expect(h.state.employee.workStatus).toBe('PERMANENT');
      expect(h.state.employee.exitDate).toEqual(new Date('2026-12-22T00:00:00.000Z'));
      expect(h.state.user.isActive).toBe(true);
      expect(h.state.history).toHaveLength(1);
      expect(h.state.history[0]).toMatchObject({
        changeType: 'SCHEDULED_LEAVE',
        effectiveDate: new Date('2026-12-22T00:00:00.000Z'),
      });
    });

    it('applies immediate termination & immediate ON_LEAVE when effectiveDate <= todayVn', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-17T03:00:00.000Z'));

      const hLeave = createStatefulHarness();
      await hLeave.employeesService.update(
        'emp-bvanh',
        {
          workStatus: 'ON_LEAVE',
          effectiveDate: '2026-12-17',
          changeReason: 'Nghỉ thai sản',
        },
        { actorId: 'user-ntanh' },
      );
      expect(hLeave.state.employee.workStatus).toBe('ON_LEAVE');
      expect(hLeave.state.employee.exitDate).toBeNull();
      expect(hLeave.state.user.isActive).toBe(false);
      expect(hLeave.state.revokedTokensCount).toBe(1);

      const hTerm = createStatefulHarness();
      const termRes = await hTerm.employeesService.terminate(
        'emp-bvanh',
        {
          terminationDate: '2026-12-17',
          terminationReason: 'Nghỉ việc ngay',
        },
        { actorId: 'user-ntanh' },
      );
      expect(termRes).toEqual({ success: true });
      expect(hTerm.state.employee.workStatus).toBe('INACTIVE');
      expect(hTerm.state.user.isActive).toBe(false);
      expect(hTerm.state.faceProfiles).toHaveLength(0);
    });
  });

  describe('Case 1b: Automatic activation on todayVn >= exitDate (cron + lazy checks)', () => {
    it('activates due scheduled termination via cron job (reconcileDueScheduledExits) and emits employee.terminated', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-17T03:00:00.000Z'));
      const h = createStatefulHarness();
      await h.employeesService.terminate(
        'emp-bvanh',
        { terminationDate: '2026-12-20', terminationReason: 'Kết thúc hợp đồng' },
        { actorId: 'user-ntanh' },
      );
      h.integrationsMock.emitWebhookEvent.mockClear();

      // Still Dec 19 -> cron does nothing
      vi.setSystemTime(new Date('2026-12-19T16:59:00.000Z'));
      expect(await h.employeesService.reconcileDueScheduledExits()).toHaveLength(0);
      expect(h.state.employee.workStatus).toBe('PERMANENT');
      expect(h.state.user.isActive).toBe(true);

      // Reaches Dec 20 00:01+07 -> cron activates termination
      vi.setSystemTime(new Date('2026-12-19T17:01:00.000Z'));
      const activated = await h.employeesService.reconcileDueScheduledExits();
      expect(activated).toHaveLength(1);
      expect(activated[0]).toMatchObject({
        activated: true,
        employeeId: 'emp-bvanh',
        targetStatus: 'INACTIVE',
      });
      expect(h.state.employee.workStatus).toBe('INACTIVE');
      expect(h.state.employee.terminatedAt).not.toBeNull();
      expect(h.state.user.isActive).toBe(false);
      expect(h.state.faceProfiles).toHaveLength(0);
      expect(h.storageCleanup.enqueueMany).toHaveBeenCalledWith(
        ['employees/emp-bvanh/face/sample.jpg'],
        'EMPLOYEE_TERMINATED_FACE_PURGE',
      );
      expect(h.integrationsMock.emitWebhookEvent).toHaveBeenCalledWith(
        'employee.terminated',
        expect.objectContaining({ workStatus: 'INACTIVE', previousWorkStatus: 'PERMANENT' }),
        h.tx,
      );
    });

    it('activates due scheduled ON_LEAVE via cron job without purging face profiles', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-17T03:00:00.000Z'));
      const h = createStatefulHarness();
      await h.employeesService.update(
        'emp-bvanh',
        { workStatus: 'ON_LEAVE', effectiveDate: '2026-12-20', changeReason: 'Tạm nghỉ 1 tháng' },
        { actorId: 'user-ntanh' },
      );

      vi.setSystemTime(new Date('2026-12-20T01:00:00.000Z'));
      const activated = await h.employeesService.reconcileDueScheduledExits();
      expect(activated).toHaveLength(1);
      expect(activated[0].targetStatus).toBe('ON_LEAVE');
      expect(h.state.employee.workStatus).toBe('ON_LEAVE');
      expect(h.state.employee.exitDate).toBeNull();
      expect(h.state.user.isActive).toBe(false);
      expect(h.state.faceProfiles).toHaveLength(1);
    });

    it('triggers lazy activation when reading employee profile (EmployeesService.getById)', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-17T03:00:00.000Z'));
      const h = createStatefulHarness();
      await h.employeesService.terminate(
        'emp-bvanh',
        { terminationDate: '2026-12-20', terminationReason: 'Thôi việc' },
        { actorId: 'user-ntanh' },
      );

      // On Dec 20, reading profile automatically activates exit before returning
      vi.setSystemTime(new Date('2026-12-20T02:00:00.000Z'));
      const detail = await h.employeesService.getById('emp-bvanh', false);
      expect(detail.workStatus).toBe('INACTIVE');
      expect(detail.user?.isActive).toBe(false);
    });

    it('triggers lazy activation on auth/login, auth/refresh, and JwtStrategy.validate', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-17T03:00:00.000Z'));
      const h = createStatefulHarness();
      await h.employeesService.terminate(
        'emp-bvanh',
        { terminationDate: '2026-12-20', terminationReason: 'Thôi việc' },
        { actorId: 'user-ntanh' },
      );

      const passwordSvc = { verify: vi.fn().mockResolvedValue(true) };
      const jwtSvc = {
        signAsync: vi.fn().mockResolvedValue('tok'),
        decode: vi.fn().mockReturnValue(null),
        verifyAsync: vi.fn().mockResolvedValue({ sub: 'user-bvanh', sid: 'sid-1' }),
      };
      const ipSec = {
        checkAccountLoginLock: vi.fn().mockReturnValue({ locked: false }),
        clearAccountLoginFailures: vi.fn(),
      };
      (h.prisma as Record<string, unknown>).refreshToken = {
        ...h.tx.refreshToken,
        create: vi.fn().mockResolvedValue({ id: 'rt-1' }),
        findUnique: vi.fn().mockResolvedValue({
          id: 'rt-1',
          userId: 'user-bvanh',
          revokedAt: null,
          expiresAt: new Date('2027-01-01T00:00:00.000Z'),
          createdAt: new Date('2026-12-17T00:00:00.000Z'),
          lastActivityAt: new Date('2026-12-17T00:00:00.000Z'),
        }),
        update: vi.fn().mockResolvedValue({}),
      };

      const authService = new AuthService(
        h.usersService,
        h.prisma as unknown as PrismaService,
        passwordSvc as never,
        jwtSvc as never,
        ipSec as never,
      );
      process.env.JWT_ACCESS_SECRET = 'test-access-secret';
      const jwtStrategy = new JwtStrategy(h.usersService);

      // Before exitDate (Dec 18): login & jwt validate succeed
      vi.setSystemTime(new Date('2026-12-18T02:00:00.000Z'));
      const loginOk = await authService.login('bvanh', 'secret123', { ip: '127.0.0.1' });
      expect(loginOk.accessToken).toBe('tok');
      const jwtOk = await jwtStrategy.validate({
        sub: 'user-bvanh',
        email: 'bvanh@demo.local',
        roles: [],
        permissions: [],
      });
      expect(jwtOk.id).toBe('user-bvanh');

      // On exitDate (Dec 20): login, refresh, and jwt validate all block & lock user
      vi.setSystemTime(new Date('2026-12-20T02:00:00.000Z'));
      await expect(authService.login('bvanh', 'secret123', { ip: '127.0.0.1' })).rejects.toThrow(
        ForbiddenException,
      );
      expect(h.state.employee.workStatus).toBe('INACTIVE');
      expect(h.state.user.isActive).toBe(false);

      await expect(authService.refresh('raw-refresh-token', { ip: '127.0.0.1' })).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(
        jwtStrategy.validate({
          sub: 'user-bvanh',
          email: 'bvanh@demo.local',
          roles: [],
          permissions: [],
        }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('triggers lazy activation on POST /api/v1/integrations/auth/verify (IntegrationsService.verifyEmployeeCredentials)', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-17T03:00:00.000Z'));

      const passwordHash = await argon2.hash('PosPass@123', { type: argon2.argon2id });
      const h = createStatefulHarness({ user: { passwordHash } });
      await h.employeesService.terminate(
        'emp-bvanh',
        { terminationDate: '2026-12-20', terminationReason: 'Nghỉ việc' },
        { actorId: 'user-ntanh' },
      );

      const rawApiKey = 'nxs_112233445566.synthetic-verify-secret';
      const secretHash = createHash('sha256').update(rawApiKey).digest('hex');
      const integrationPrisma = {
        ...h.prisma,
        companySetting: {
          findUnique: vi.fn().mockResolvedValue({ integrationApiEnabled: true }),
        },
        integrationApiKey: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'ikey-1',
            keyPrefix: 'nxs_112233445566',
            secretHash,
            scopes: ['auth:verify'],
            branchIds: [],
            expiresAt: null,
            revokedAt: null,
          }),
          update: vi.fn().mockResolvedValue({ id: 'ikey-1' }),
        },
        integrationWebhookSubscription: {
          findMany: vi.fn().mockResolvedValue([]),
        },
      };
      (h.tx as Record<string, unknown>).integrationWebhookSubscription = {
        findMany: vi.fn().mockResolvedValue([]),
      };

      const integrationsService = new IntegrationsService(
        integrationPrisma as unknown as PrismaService,
        { record: vi.fn().mockResolvedValue(undefined) } as never,
        {} as never,
        undefined,
        h.usersService,
      );

      // On Dec 18 (before exitDate): verify succeeds
      vi.setSystemTime(new Date('2026-12-18T02:00:00.000Z'));
      const verified = await integrationsService.verifyEmployeeCredentials(rawApiKey, {
        identifier: 'bvanh',
        password: 'PosPass@123',
      });
      expect(verified).toMatchObject({
        verified: true,
        username: 'bvanh',
        workStatus: 'PERMANENT',
      });

      // On Dec 20 (exitDate reached): verify triggers lazy activation and throws 403 ACCOUNT_DISABLED
      vi.setSystemTime(new Date('2026-12-20T02:00:00.000Z'));
      await expect(
        integrationsService.verifyEmployeeCredentials(rawApiKey, {
          identifier: 'bvanh',
          password: 'PosPass@123',
        }),
      ).rejects.toThrow(ForbiddenException);
      expect(h.state.employee.workStatus).toBe('INACTIVE');
      expect(h.state.user.isActive).toBe(false);
    });
  });

  describe('Case 2: RETURN_TO_WORK for MANAGER and ADMIN + RBAC & branch scope', () => {
    it('allows MANAGER to restore an INACTIVE employee via returnToWork, unlocks account, clears exit fields, and logs RETURN_TO_WORK history', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-17T03:00:00.000Z'));

      const h = createStatefulHarness({
        employee: {
          workStatus: 'INACTIVE',
          exitDate: new Date('2026-12-20T00:00:00.000Z'),
          terminatedAt: new Date('2026-12-17T02:00:00.000Z'),
          terminationReason: 'Bấm nhầm ngày tương lai',
        },
        user: { isActive: false },
      });
      // Simulate branch assignment closed during earlier termination
      h.state.branchAssignments[0].effectiveTo = new Date('2026-12-19T00:00:00.000Z');

      const managerUser: RequestUser = {
        id: 'user-ntanh',
        email: 'ntanh@demo.local',
        roles: ['manager'],
        employeeId: 'emp-ntanh',
        permissions: ['employee:read', 'employee-history:update'],
        permissionScopes: { 'employee:read': 'ALL', 'employee-history:update': 'ALL' },
      };

      const restored = await h.controller.returnToWork(
        'emp-bvanh',
        {
          effectiveDate: '2026-12-17',
          reason: 'Khôi phục do nhân viên vẫn tiếp tục làm việc',
        },
        managerUser,
      );

      expect(restored.workStatus).toBe('PERMANENT');
      expect(h.state.employee.workStatus).toBe('PERMANENT');
      expect(h.state.employee.exitDate).toBeNull();
      expect(h.state.employee.terminatedAt).toBeNull();
      expect(h.state.employee.terminationReason).toBeNull();
      expect(h.state.user.isActive).toBe(true);
      expect(h.ipSecurityMock.unlockAccount).toHaveBeenCalled();
      expect(h.state.branchAssignments.some((b) => b.effectiveTo === null)).toBe(true);
      expect(h.state.history.at(-1)).toMatchObject({
        changeType: 'RETURN_TO_WORK',
        reason: 'Khôi phục do nhân viên vẫn tiếp tục làm việc',
      });
    });

    it('allows MANAGER to cancel a future scheduled exit via PUT /employees/:id with changeType=RETURN_TO_WORK', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-17T03:00:00.000Z'));

      const h = createStatefulHarness({
        employee: {
          workStatus: 'PERMANENT',
          exitDate: new Date('2026-12-20T00:00:00.000Z'),
          terminatedAt: null,
          terminationReason: 'Lịch nghỉ dự kiến',
        },
        user: { isActive: true },
      });

      const managerUser: RequestUser = {
        id: 'user-ntanh',
        email: 'ntanh@demo.local',
        roles: ['manager'],
        employeeId: 'emp-ntanh',
        permissions: ['employee-history:update'],
        permissionScopes: { 'employee-history:update': 'ALL' },
      };

      const updated = await h.controller.update(
        'emp-bvanh',
        {
          changeType: 'RETURN_TO_WORK',
          effectiveDate: '2026-12-17',
          changeReason: 'Hủy lịch nghỉ việc',
        },
        managerUser,
      );

      expect(updated.workStatus).toBe('PERMANENT');
      expect(h.state.employee.exitDate).toBeNull();
      expect(h.state.employee.terminationReason).toBeNull();
      expect(h.state.user.isActive).toBe(true);
      expect(h.state.history.at(-1)?.changeType).toBe('RETURN_TO_WORK');
    });

    it('enforces BRANCH scope and rejects SELF/NONE scope on returnToWork', async () => {
      const h = createStatefulHarness({
        employee: { workStatus: 'ON_LEAVE', primaryBranchId: 'branch-1' },
        user: { isActive: false },
      });

      const branchManagerSame: RequestUser = {
        id: 'u-mgr-b1',
        email: 'mgr1@demo.local',
        roles: ['manager'],
        employeeId: 'emp-mgr-1',
        primaryBranchId: 'branch-1',
        permissions: ['employee-history:update'],
        permissionScopes: { 'employee-history:update': 'BRANCH' },
      };
      const branchManagerOther: RequestUser = {
        id: 'u-mgr-b2',
        email: 'mgr2@demo.local',
        roles: ['manager'],
        employeeId: 'emp-mgr-2',
        primaryBranchId: 'branch-2',
        permissions: ['employee-history:update'],
        permissionScopes: { 'employee-history:update': 'BRANCH' },
      };
      const selfEmployee: RequestUser = {
        id: 'u-emp',
        email: 'emp@demo.local',
        roles: ['employee'],
        employeeId: 'emp-bvanh',
        permissions: ['employee-history:update'],
        permissionScopes: { 'employee-history:update': 'SELF' },
      };

      await expect(
        h.controller.returnToWork('emp-bvanh', { effectiveDate: '2026-12-18' }, selfEmployee),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        h.controller.returnToWork('emp-bvanh', { effectiveDate: '2026-12-18' }, branchManagerOther),
      ).rejects.toThrow(NotFoundException);

      await expect(
        h.controller.returnToWork('emp-bvanh', { effectiveDate: '2026-12-18' }, branchManagerSame),
      ).resolves.toMatchObject({ workStatus: 'PERMANENT' });
    });

    it('rejects returnToWork when employee is already active with no scheduled exit', async () => {
      const h = createStatefulHarness();
      await expect(
        h.employeesService.returnToWork(
          'emp-bvanh',
          { effectiveDate: '2026-12-18', reason: 'Quay lại' },
          { actorId: 'user-ntanh' },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
