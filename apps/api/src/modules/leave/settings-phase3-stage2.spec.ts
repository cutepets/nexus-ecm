import { vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import { AuditService } from '../../core/audit/audit.service';
import { NotificationService } from '../../core/notification/notification.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { StorageService } from '../../core/storage/storage.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { EmployeesService } from '../employees/employees.service';
import { DailyAttendanceCalculator } from '../payroll/payslips/daily-attendance.calculator';
import { PayslipSyncService } from '../payroll/payslips/payslip-sync.service';
import { SettingsController } from '../settings/settings.controller';
import {
  CreateLeaveTypeDto,
  ReorderLeaveTypesDto,
  UpdateProbationPolicyDto,
} from './dto/leave-types.dto';
import { LeaveController } from './leave.controller';
import { LeaveService } from './leave.service';
import { LeaveTypesService } from './leave-types.service';

interface MockLeaveTypeRow {
  id: string;
  name: string;
  defaultQuota: number;
  requiresDoc: boolean;
  isPaid: boolean;
  isActive: boolean;
  sortOrder: number;
  description: string | null;
  updatedAt: Date;
  requestsCount: number;
  balancesCount: number;
}

describe('Settings Phase 3 — Stage 2/6 (Leave Types & Default Probation Policy)', () => {
  const adminUser: RequestUser = {
    id: 'user-admin',
    email: 'admin@demo.local',
    roles: ['admin'],
    permissions: [
      'company:read',
      'company:update',
      'employee:read',
      'employee:manage:update',
      'leave:read',
      'leave:create',
      'leave:approve',
      'payroll:read',
      'payroll:update',
    ],
    permissionScopes: {
      'company:read': 'ALL',
      'company:update': 'ALL',
      'employee:read': 'ALL',
      'employee:manage:update': 'ALL',
      'leave:read': 'ALL',
      'leave:create': 'ALL',
      'leave:approve': 'ALL',
      'payroll:read': 'ALL',
      'payroll:update': 'ALL',
    },
    isSuperAdmin: true,
  };

  const hrUser: RequestUser = {
    id: 'user-hr',
    email: 'hr@demo.local',
    roles: ['hr'],
    permissions: [
      'employee:read',
      'leave:read',
      'payroll:read',
      'payroll:create',
      'payroll:update',
      'timesheet:update',
    ],
    permissionScopes: {
      'employee:read': 'ALL',
      'leave:read': 'ALL',
      'payroll:read': 'ALL',
      'payroll:create': 'ALL',
      'payroll:update': 'ALL',
      'timesheet:update': 'ALL',
    },
    isSuperAdmin: false,
  };

  const managerUser: RequestUser = {
    id: 'user-manager',
    email: 'manager@demo.local',
    roles: ['manager'],
    permissions: ['company:read', 'employee:read', 'leave:read', 'leave:approve', 'payroll:read'],
    permissionScopes: {
      'company:read': 'ALL',
      'employee:read': 'BRANCH',
      'leave:read': 'BRANCH',
      'leave:approve': 'BRANCH',
      'payroll:read': 'ALL',
    },
    isSuperAdmin: false,
  };

  const employeeUser: RequestUser = {
    id: 'user-employee',
    email: 'emp@demo.local',
    employeeId: 'emp-1',
    roles: ['employee'],
    permissions: ['employee:read', 'leave:read', 'leave:create'],
    permissionScopes: {
      'employee:read': 'SELF',
      'leave:read': 'SELF',
      'leave:create': 'ALL',
    },
    isSuperAdmin: false,
  };

  const branchScopedUser: RequestUser = {
    id: 'user-branch',
    email: 'branch@demo.local',
    roles: ['branch_scoped'],
    permissions: [
      'company:read',
      'company:update',
      'employee:read',
      'employee:manage:update',
      'leave:read',
      'leave:approve',
      'payroll:update',
    ],
    permissionScopes: {
      'company:read': 'BRANCH',
      'company:update': 'BRANCH',
      'employee:read': 'BRANCH',
      'employee:manage:update': 'BRANCH',
      'leave:read': 'BRANCH',
      'leave:approve': 'BRANCH',
      'payroll:update': 'BRANCH',
    },
    isSuperAdmin: false,
  };

  function createLeaveTypesHarness(seed?: MockLeaveTypeRow[], defaultProbationDays = 20) {
    const store: MockLeaveTypeRow[] = seed ?? [
      {
        id: 'lt-annual',
        name: 'Nghỉ phép năm',
        defaultQuota: 12,
        requiresDoc: false,
        isPaid: true,
        isActive: true,
        sortOrder: 0,
        description: null,
        updatedAt: new Date('2026-12-05T00:00:00.000Z'),
        requestsCount: 2,
        balancesCount: 1,
      },
      {
        id: 'lt-personal',
        name: 'Nghỉ việc riêng',
        defaultQuota: 0,
        requiresDoc: false,
        isPaid: true,
        isActive: true,
        sortOrder: 1,
        description: null,
        updatedAt: new Date('2026-12-05T00:00:00.000Z'),
        requestsCount: 0,
        balancesCount: 0,
      },
      {
        id: 'lt-sick',
        name: 'Nghỉ ốm',
        defaultQuota: 0,
        requiresDoc: true,
        isPaid: true,
        isActive: true,
        sortOrder: 2,
        description: null,
        updatedAt: new Date('2026-12-05T00:00:00.000Z'),
        requestsCount: 0,
        balancesCount: 0,
      },
    ];

    const company = {
      id: 'default',
      defaultProbationDays,
      updatedAt: new Date('2026-12-05T00:00:00.000Z'),
    };

    const withCount = (row: MockLeaveTypeRow) => ({
      id: row.id,
      name: row.name,
      defaultQuota: row.defaultQuota,
      requiresDoc: row.requiresDoc,
      isPaid: row.isPaid,
      isActive: row.isActive,
      sortOrder: row.sortOrder,
      description: row.description,
      updatedAt: row.updatedAt,
      _count: {
        requests: row.requestsCount,
        balances: row.balancesCount,
      },
    });

    const sortRows = (rows: MockLeaveTypeRow[]) =>
      [...rows].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

    let seq = 1;
    const leaveTypeDelegate = {
      findMany: vi.fn(async () => sortRows(store).map(withCount)),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const found = store.find((row) => row.id === where.id);
        return found ? withCount(found) : null;
      }),
      findFirst: vi.fn(
        async ({
          where,
        }: {
          where: {
            name?: { equals: string; mode?: string };
            id?: { not: string };
          };
        }) => {
          const targetName = where.name?.equals?.toLowerCase();
          const found = store.find(
            (row) =>
              (!targetName || row.name.toLowerCase() === targetName) &&
              (!where.id?.not || row.id !== where.id.not),
          );
          return found ? { id: found.id } : null;
        },
      ),
      aggregate: vi.fn(async () => ({
        _max: {
          sortOrder: store.length ? Math.max(...store.map((row) => row.sortOrder)) : null,
        },
      })),
      create: vi.fn(
        async ({
          data,
        }: {
          data: {
            name: string;
            defaultQuota: number;
            requiresDoc: boolean;
            isPaid: boolean;
            isActive: boolean;
            sortOrder: number;
            description: string | null;
          };
        }) => {
          const row: MockLeaveTypeRow = {
            id: `lt-new-${seq++}`,
            ...data,
            updatedAt: new Date('2026-12-05T01:00:00.000Z'),
            requestsCount: 0,
            balancesCount: 0,
          };
          store.push(row);
          return withCount(row);
        },
      ),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Partial<MockLeaveTypeRow> }) => {
          const row = store.find((item) => item.id === where.id);
          if (!row) throw new Error('Not found');
          Object.assign(row, data, {
            updatedAt: new Date('2026-12-05T02:00:00.000Z'),
          });
          return withCount(row);
        },
      ),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        const index = store.findIndex((item) => item.id === where.id);
        if (index < 0) throw new Error('Not found');
        const [removed] = store.splice(index, 1);
        return removed;
      }),
    };

    const prisma = {
      leaveType: leaveTypeDelegate,
      companySetting: {
        upsert: vi.fn(async () => ({ ...company })),
        update: vi.fn(async ({ data }: { data: { defaultProbationDays: number } }) => {
          company.defaultProbationDays = data.defaultProbationDays;
          company.updatedAt = new Date('2026-12-05T03:00:00.000Z');
          return { ...company };
        }),
      },
      $transaction: vi.fn(
        async (fn: (tx: { leaveType: typeof leaveTypeDelegate }) => Promise<unknown>) =>
          fn({ leaveType: leaveTypeDelegate }),
      ),
    };

    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const payslipSync = {
      markAllDraftsDirty: vi.fn().mockResolvedValue(2),
    };
    const service = new LeaveTypesService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
      payslipSync as unknown as PayslipSyncService,
    );

    return { service, prisma, audit, payslipSync, store, company };
  }

  describe('DTO validation boundaries', () => {
    it('validates CreateLeaveTypeDto and normalizes blank name / description', async () => {
      const valid = plainToInstance(CreateLeaveTypeDto, {
        name: '  Nghỉ cưới  ',
        defaultQuota: 3,
        requiresDoc: true,
        isPaid: true,
        description: '   ',
      });
      expect(await validate(valid)).toHaveLength(0);
      expect(valid.name).toBe('Nghỉ cưới');
      expect(valid.description).toBeNull();

      const invalid = plainToInstance(CreateLeaveTypeDto, {
        name: '   ',
        defaultQuota: 400,
        description: 'x'.repeat(251),
      });
      const errs = await validate(invalid);
      const props = errs.map((e) => e.property);
      expect(props).toEqual(expect.arrayContaining(['name', 'defaultQuota', 'description']));
    });

    it('validates UpdateProbationPolicyDto range 0..180 and rejects out-of-range or decimals', async () => {
      expect(
        await validate(plainToInstance(UpdateProbationPolicyDto, { defaultProbationDays: 0 })),
      ).toHaveLength(0);
      expect(
        await validate(plainToInstance(UpdateProbationPolicyDto, { defaultProbationDays: 180 })),
      ).toHaveLength(0);

      for (const bad of [-1, 181, 15.5]) {
        const errs = await validate(
          plainToInstance(UpdateProbationPolicyDto, { defaultProbationDays: bad }),
        );
        expect(errs.map((e) => e.property)).toContain('defaultProbationDays');
      }
    });

    it('rejects empty or duplicate orderedIds in ReorderLeaveTypesDto', async () => {
      const emptyErrs = await validate(plainToInstance(ReorderLeaveTypesDto, { orderedIds: [] }));
      expect(emptyErrs.map((e) => e.property)).toContain('orderedIds');

      const dupErrs = await validate(
        plainToInstance(ReorderLeaveTypesDto, { orderedIds: ['a', 'a'] }),
      );
      expect(dupErrs.map((e) => e.property)).toContain('orderedIds');
    });
  });

  describe('LeaveTypesService CRUD, reorder, toggle, hard-delete vs soft-hide & probation policy', () => {
    it('returns items with usageCount and defaultProbationDays in getSettings', async () => {
      const { service } = createLeaveTypesHarness();
      const res = await service.getSettings();

      expect(res.defaultProbationDays).toBe(20);
      expect(res.items.map((item) => [item.id, item.usageCount])).toEqual([
        ['lt-annual', 3],
        ['lt-personal', 0],
        ['lt-sick', 0],
      ]);
    });

    it('creates a leave type with next sortOrder, blocks case-insensitive duplicates with 409, and writes AuditLog', async () => {
      const { service, audit } = createLeaveTypesHarness();

      const created = await service.create(
        {
          name: '  Nghỉ không lương  ',
          defaultQuota: 0,
          requiresDoc: false,
          isPaid: false,
          description: 'Nghỉ không hưởng lương',
        },
        { actorId: 'user-admin' },
      );

      expect(created.name).toBe('Nghỉ không lương');
      expect(created.isPaid).toBe(false);
      expect(created.isActive).toBe(true);
      expect(created.sortOrder).toBe(3);
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CREATE',
          entity: 'LeaveType',
          entityId: created.id,
        }),
      );

      await expect(
        service.create({ name: 'nghỉ phép năm' }, { actorId: 'user-admin' }),
      ).rejects.toThrow(ConflictException);
    });

    it('updates a leave type, prevents duplicate names, and marks draft payslips dirty when isPaid changes on referenced type', async () => {
      const { service, audit, payslipSync } = createLeaveTypesHarness();

      // No-op update does not touch DB or audit
      await service.update('lt-annual', { defaultQuota: 12 }, { actorId: 'user-admin' });
      expect(audit.record).not.toHaveBeenCalled();
      expect(payslipSync.markAllDraftsDirty).not.toHaveBeenCalled();

      // Duplicate name rejected with 409
      await expect(
        service.update('lt-personal', { name: 'NGHỈ ỐM' }, { actorId: 'user-admin' }),
      ).rejects.toThrow(ConflictException);

      // Changing isPaid on referenced leave type triggers payslipSync
      const updated = await service.update(
        'lt-annual',
        { isPaid: false, description: 'Đã đổi cấu hình' },
        { actorId: 'user-admin' },
      );
      expect(updated.isPaid).toBe(false);
      expect(updated.description).toBe('Đã đổi cấu hình');
      expect(payslipSync.markAllDraftsDirty).toHaveBeenCalledWith('leave-type-paid:update');
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          entity: 'LeaveType',
          entityId: 'lt-annual',
        }),
      );

      // Changing isPaid on unreferenced type does not mark drafts dirty
      payslipSync.markAllDraftsDirty.mockClear();
      await service.update('lt-personal', { isPaid: false }, { actorId: 'user-admin' });
      expect(payslipSync.markAllDraftsDirty).not.toHaveBeenCalled();
    });

    it('toggles isActive state and reorders leave types atomically with audit logs', async () => {
      const { service, audit } = createLeaveTypesHarness();

      const toggledOff = await service.toggle('lt-sick', {}, { actorId: 'user-hr' });
      expect(toggledOff.isActive).toBe(false);
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          entity: 'LeaveType',
          entityId: 'lt-sick',
        }),
      );

      const toggledOn = await service.toggle('lt-sick', { isActive: true }, { actorId: 'user-hr' });
      expect(toggledOn.isActive).toBe(true);

      const reordered = await service.reorder(
        { orderedIds: ['lt-sick', 'lt-annual', 'lt-personal'] },
        { actorId: 'user-hr' },
      );
      expect(reordered.items.map((item) => [item.id, item.sortOrder])).toEqual([
        ['lt-sick', 0],
        ['lt-annual', 1],
        ['lt-personal', 2],
      ]);
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          entity: 'LeaveTypeOrder',
          entityId: 'default',
        }),
      );

      await expect(
        service.reorder({ orderedIds: ['lt-missing'] }, { actorId: 'user-hr' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('performs HARD_DELETE when usageCount === 0 and SOFT_HIDE when usageCount > 0', async () => {
      const { service, audit, store } = createLeaveTypesHarness();

      // Unused -> HARD_DELETE
      const hard = await service.remove('lt-personal', { actorId: 'user-admin' });
      expect(hard).toEqual({
        id: 'lt-personal',
        deleted: true,
        deactivated: false,
        mode: 'HARD_DELETE',
        usageCount: 0,
      });
      expect(store.find((item) => item.id === 'lt-personal')).toBeUndefined();
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'DELETE',
          entity: 'LeaveType',
          entityId: 'lt-personal',
        }),
      );

      // Referenced -> SOFT_HIDE
      const soft = await service.remove('lt-annual', { actorId: 'user-admin' });
      expect(soft.deleted).toBe(false);
      expect(soft.deactivated).toBe(true);
      expect(soft.mode).toBe('SOFT_HIDE');
      expect(soft.usageCount).toBe(3);
      expect(soft.item?.isActive).toBe(false);
      expect(store.find((item) => item.id === 'lt-annual')?.isActive).toBe(false);
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          entity: 'LeaveType',
          entityId: 'lt-annual',
          after: expect.objectContaining({
            softHiddenOnDelete: true,
            usageCount: 3,
          }),
        }),
      );
    });

    it('updates defaultProbationDays and skips write/audit when unchanged', async () => {
      const { service, prisma, audit } = createLeaveTypesHarness();

      const same = await service.updateProbationPolicy(
        { defaultProbationDays: 20 },
        { actorId: 'user-admin' },
      );
      expect(same.defaultProbationDays).toBe(20);
      expect(prisma.companySetting.update).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();

      const changed = await service.updateProbationPolicy(
        { defaultProbationDays: 45 },
        { actorId: 'user-hr' },
      );
      expect(changed.defaultProbationDays).toBe(45);
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          entity: 'HrProbationSettings',
          entityId: 'default',
          before: { defaultProbationDays: 20 },
          after: { defaultProbationDays: 45 },
        }),
      );
    });
  });

  describe('LeaveService inactive leave type guard', () => {
    it('blocks creating a new leave request for a deactivated leave type with 400 while allowing active listTypes filtering', async () => {
      const prisma = {
        employee: {
          findFirst: vi.fn().mockResolvedValue({ id: 'emp-1', fullName: 'Nguyễn Văn A' }),
        },
        leaveType: {
          findMany: vi.fn().mockResolvedValue([]),
          findUnique: vi.fn().mockResolvedValue({
            id: 'lt-hidden',
            name: 'Nghỉ cũ',
            defaultQuota: 0,
            requiresDoc: false,
            isPaid: true,
            isActive: false,
          }),
        },
      };
      const service = new LeaveService(
        prisma as unknown as PrismaService,
        {} as unknown as StorageService,
        { record: vi.fn() } as unknown as AuditService,
        {} as unknown as NotificationService,
      );

      await service.listTypes();
      expect(prisma.leaveType.findMany).toHaveBeenCalledWith({
        where: { isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });

      await service.listTypes({ includeInactive: true });
      expect(prisma.leaveType.findMany).toHaveBeenLastCalledWith({
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });

      await expect(
        service.create(
          {
            employeeId: 'emp-1',
            leaveTypeId: 'lt-hidden',
            startDate: '2026-12-10',
            endDate: '2026-12-10',
            reason: 'Xin nghỉ phép',
          },
          { actorId: 'user-emp' },
        ),
      ).rejects.toThrow(new BadRequestException('Loại nghỉ phép này đã ngừng áp dụng'));
    });
  });

  describe('EmployeesService.create defaultProbationDays integration', () => {
    function makeEmployeesHarness(configuredDefaultProbationDays: number | null) {
      const tx = {
        companySetting: {
          findUnique: vi
            .fn()
            .mockResolvedValue(
              configuredDefaultProbationDays === null
                ? null
                : { defaultProbationDays: configuredDefaultProbationDays },
            ),
        },
        employee: {
          findUnique: vi.fn().mockResolvedValue(null),
          create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
            id: 'emp-new',
            ...data,
          })),
        },
        user: {
          findUnique: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: 'user-new' }),
        },
        branch: {
          findFirst: vi.fn().mockResolvedValue({ id: 'branch-1' }),
          findMany: vi.fn().mockResolvedValue([{ id: 'branch-1', name: 'CN1' }]),
          count: vi.fn().mockResolvedValue(1),
        },
        employeeBranchAssignment: {
          findMany: vi.fn().mockResolvedValue([]),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          createMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        employeeWorkScheduleAssignment: {
          findMany: vi.fn().mockResolvedValue([]),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          create: vi.fn().mockResolvedValue({}),
        },
        employmentHistory: {
          create: vi.fn().mockResolvedValue({ id: 'hist-1' }),
        },
      };
      const prisma = {
        companySetting: tx.companySetting,
        $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
      };
      const service = new EmployeesService(
        prisma as unknown as PrismaService,
        {} as never,
        { record: vi.fn().mockResolvedValue(undefined) } as never,
        { syncEmployee: vi.fn().mockResolvedValue(undefined) } as never,
      );
      return { service, tx };
    }

    it('uses company_settings.defaultProbationDays when probationDays is omitted, and respects explicit probationDays', async () => {
      const baseDto = {
        fullName: 'Nhân viên mới',
        email: 'nv.moi@demo.local',
        username: 'nv.moi',
        employeeNo: 'NV9999',
        primaryBranchId: 'branch-1',
        joinDate: '2026-12-05',
      };

      const h1 = makeEmployeesHarness(45);
      await h1.service.create(baseDto, { actorId: 'user-admin' });
      expect(h1.tx.employee.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ probationDays: 45 }),
        }),
      );

      const h2 = makeEmployeesHarness(45);
      await h2.service.create({ ...baseDto, probationDays: 10 }, { actorId: 'user-admin' });
      expect(h2.tx.employee.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ probationDays: 10 }),
        }),
      );

      const h3 = makeEmployeesHarness(null);
      await h3.service.create(baseDto, { actorId: 'user-admin' });
      expect(h3.tx.employee.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ probationDays: 20 }),
        }),
      );
    });
  });

  describe('DailyAttendanceCalculator leaveType.isPaid propagation', () => {
    it('propagates leaveType.isPaid and falls back safely for legacy mocks without isPaid', async () => {
      const prisma = {
        companySetting: { findUnique: vi.fn().mockResolvedValue(null) },
        employmentTypePolicy: { findMany: vi.fn().mockResolvedValue([]) },
        employee: {
          findMany: vi.fn().mockResolvedValue([{ id: 'emp-1', employmentType: 'FULL_TIME' }]),
        },
        attendance: { findMany: vi.fn().mockResolvedValue([]) },
        workRosterMonth: { findMany: vi.fn().mockResolvedValue([]) },
        employeeDailySchedule: { findMany: vi.fn().mockResolvedValue([]) },
        employeeScheduleOverride: { findMany: vi.fn().mockResolvedValue([]) },
        employeeWorkScheduleAssignment: { findMany: vi.fn().mockResolvedValue([]) },
        companyHoliday: { findMany: vi.fn().mockResolvedValue([]) },
        leaveRequest: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'lr-paid',
              employeeId: 'emp-1',
              startDate: new Date('2026-12-05T00:00:00.000Z'),
              endDate: new Date('2026-12-05T00:00:00.000Z'),
              leaveType: { name: 'Nghỉ phép năm', isPaid: true },
            },
            {
              id: 'lr-unpaid',
              employeeId: 'emp-1',
              startDate: new Date('2026-12-06T00:00:00.000Z'),
              endDate: new Date('2026-12-06T00:00:00.000Z'),
              leaveType: { name: 'Nghỉ việc riêng', isPaid: false },
            },
          ]),
        },
      };

      const calculator = new DailyAttendanceCalculator(prisma as unknown as PrismaService);
      const days = (
        await calculator.calculateRange({
          employeeIds: ['emp-1'],
          startDate: '2026-12-05',
          endDate: '2026-12-07',
        })
      ).get('emp-1')!;

      expect(days[0].hasApprovedLeave).toBe(true);
      expect(days[0].leaveIsPaid).toBe(true);
      expect(days[1].hasApprovedLeave).toBe(true);
      expect(days[1].leaveIsPaid).toBe(false);
      expect(days[2].hasApprovedLeave).toBe(false);
      expect(days[2].leaveIsPaid).toBeNull();
    });
  });

  describe('RBAC scope=ALL matrix on SettingsController and LeaveController', () => {
    function createControllers() {
      const leaveTypesService = {
        getSettings: vi
          .fn()
          .mockResolvedValue({ items: [], defaultProbationDays: 20, updatedAt: '' }),
        create: vi.fn().mockResolvedValue({ id: 'lt-1' }),
        reorder: vi.fn().mockResolvedValue({ items: [] }),
        updateProbationPolicy: vi
          .fn()
          .mockResolvedValue({ defaultProbationDays: 20, updatedAt: '' }),
        update: vi.fn().mockResolvedValue({ id: 'lt-1' }),
        toggle: vi.fn().mockResolvedValue({ id: 'lt-1' }),
        remove: vi.fn().mockResolvedValue({
          id: 'lt-1',
          deleted: true,
          deactivated: false,
          mode: 'HARD_DELETE',
          usageCount: 0,
        }),
      };
      const leaveService = {
        listTypes: vi.fn().mockResolvedValue([]),
      };
      const settingsController = new SettingsController(
        {} as never,
        leaveTypesService as unknown as LeaveTypesService,
      );
      const leaveController = new LeaveController(
        leaveService as unknown as LeaveService,
        leaveTypesService as unknown as LeaveTypesService,
      );
      return { settingsController, leaveController, leaveTypesService, leaveService };
    }

    it('allows Admin and HR full R+W, Manager read-only, blocks Employee and branch_scoped on settings writes', () => {
      const { settingsController, leaveController } = createControllers();

      // Admin & HR: full R+W
      for (const user of [adminUser, hrUser]) {
        expect(() => settingsController.getLeaveTypesSettings(user)).not.toThrow();
        expect(() => settingsController.createLeaveType({ name: 'Test' }, user)).not.toThrow();
        expect(() =>
          settingsController.reorderLeaveTypes({ orderedIds: ['a'] }, user),
        ).not.toThrow();
        expect(() =>
          settingsController.updateProbationPolicy({ defaultProbationDays: 30 }, user),
        ).not.toThrow();
        expect(() =>
          settingsController.updateLeaveTypesProbationAlias({ defaultProbationDays: 30 }, user),
        ).not.toThrow();
        expect(() => settingsController.updateLeaveType('lt-1', { name: 'X' }, user)).not.toThrow();
        expect(() =>
          settingsController.toggleLeaveType('lt-1', { isActive: false }, user),
        ).not.toThrow();
        expect(() => settingsController.deleteLeaveType('lt-1', user)).not.toThrow();
        expect(() => leaveController.types('true', user)).not.toThrow();
        expect(() => leaveController.createType({ name: 'Test' }, user)).not.toThrow();
        expect(() => leaveController.reorderTypes({ orderedIds: ['a'] }, user)).not.toThrow();
        expect(() => leaveController.updateType('lt-1', { name: 'X' }, user)).not.toThrow();
        expect(() => leaveController.toggleType('lt-1', {}, user)).not.toThrow();
        expect(() => leaveController.deleteType('lt-1', user)).not.toThrow();
      }

      // Manager: read-only on settings, 403 on all writes
      expect(() => settingsController.getLeaveTypesSettings(managerUser)).not.toThrow();
      expect(() => leaveController.types('true', managerUser)).not.toThrow();
      expect(() => settingsController.createLeaveType({ name: 'Test' }, managerUser)).toThrow(
        ForbiddenException,
      );
      expect(() =>
        settingsController.reorderLeaveTypes({ orderedIds: ['a'] }, managerUser),
      ).toThrow(ForbiddenException);
      expect(() =>
        settingsController.updateProbationPolicy({ defaultProbationDays: 30 }, managerUser),
      ).toThrow(ForbiddenException);
      expect(() =>
        settingsController.updateLeaveTypesProbationAlias(
          { defaultProbationDays: 30 },
          managerUser,
        ),
      ).toThrow(ForbiddenException);
      expect(() => settingsController.updateLeaveType('lt-1', { name: 'X' }, managerUser)).toThrow(
        ForbiddenException,
      );
      expect(() => settingsController.toggleLeaveType('lt-1', {}, managerUser)).toThrow(
        ForbiddenException,
      );
      expect(() => settingsController.deleteLeaveType('lt-1', managerUser)).toThrow(
        ForbiddenException,
      );
      expect(() => leaveController.createType({ name: 'Test' }, managerUser)).toThrow(
        ForbiddenException,
      );
      expect(() => leaveController.deleteType('lt-1', managerUser)).toThrow(ForbiddenException);

      // Employee & branch_scoped: GET /leave/types active-only works, everything else 403
      for (const user of [employeeUser, branchScopedUser]) {
        expect(() => leaveController.types(undefined, user)).not.toThrow();
        expect(() => leaveController.types('true', user)).toThrow(ForbiddenException);
        expect(() => settingsController.getLeaveTypesSettings(user)).toThrow(ForbiddenException);
        expect(() => settingsController.createLeaveType({ name: 'Test' }, user)).toThrow(
          ForbiddenException,
        );
        expect(() => settingsController.reorderLeaveTypes({ orderedIds: ['a'] }, user)).toThrow(
          ForbiddenException,
        );
        expect(() =>
          settingsController.updateProbationPolicy({ defaultProbationDays: 30 }, user),
        ).toThrow(ForbiddenException);
        expect(() => settingsController.updateLeaveType('lt-1', { name: 'X' }, user)).toThrow(
          ForbiddenException,
        );
        expect(() => settingsController.toggleLeaveType('lt-1', {}, user)).toThrow(
          ForbiddenException,
        );
        expect(() => settingsController.deleteLeaveType('lt-1', user)).toThrow(ForbiddenException);
        expect(() => leaveController.createType({ name: 'Test' }, user)).toThrow(
          ForbiddenException,
        );
        expect(() => leaveController.reorderTypes({ orderedIds: ['a'] }, user)).toThrow(
          ForbiddenException,
        );
        expect(() => leaveController.updateType('lt-1', { name: 'X' }, user)).toThrow(
          ForbiddenException,
        );
        expect(() => leaveController.toggleType('lt-1', {}, user)).toThrow(ForbiddenException);
        expect(() => leaveController.deleteType('lt-1', user)).toThrow(ForbiddenException);
      }
    });
  });

  describe('DashboardService.auditLogs entity filtering for Stage 2 entities', () => {
    it('supports comma-separated filtering for LeaveType, LeaveTypeOrder, HrProbationSettings', async () => {
      const findMany = vi.fn().mockResolvedValue([
        {
          id: 'al-1',
          entity: 'HrProbationSettings',
          action: 'UPDATE',
          before: { defaultProbationDays: 20 },
          after: { defaultProbationDays: 45 },
          createdAt: new Date(),
        },
      ]);
      const dashboard = new DashboardService({
        auditLog: { findMany },
      } as unknown as PrismaService);

      const rows = await dashboard.auditLogs({
        entity: 'LeaveType,LeaveTypeOrder,HrProbationSettings',
      });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            entity: {
              in: ['LeaveType', 'LeaveTypeOrder', 'HrProbationSettings'],
            },
          },
        }),
      );
      expect(rows[0].after).toEqual({ defaultProbationDays: 45 });
    });
  });
});
