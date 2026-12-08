import { vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../core/prisma/prisma.service';
import { EmployeesController } from './employees.controller';
import { EmployeesExcelService } from './employees-excel.service';
import { EmployeesService } from './employees.service';

describe('Employees read scope enforcement (excel/export & :id/assets)', () => {
  function makeHarness() {
    const prisma = {
      employee: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn(),
      },
      employeeAsset: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    const storage = {
      presignedDownload: vi.fn(async (key: string) => `https://files.local/${key}`),
    };
    const employees = new EmployeesService(
      prisma as unknown as PrismaService,
      storage as never,
      { record: vi.fn() } as never,
      {} as never,
    );
    const excel = new EmployeesExcelService(prisma as unknown as PrismaService, employees);
    const controller = new EmployeesController(employees, excel);
    return { prisma, employees, excel, controller };
  }

  describe('GET /employees/excel/export (EmployeesExcelService.export)', () => {
    vi.setConfig({ testTimeout: 15000 });

    it('exports all employees without scope restriction when employee:read is ALL', async () => {
      const { prisma, excel } = makeHarness();
      const user: RequestUser = {
        id: 'u-admin',
        email: 'admin@demo.local',
        roles: ['admin'],
        permissions: ['employee:read'],
        permissionScopes: { 'employee:read': 'ALL' },
      };

      await excel.export(user);

      expect(prisma.employee.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { deletedAt: null },
        }),
      );
    });

    it('filters exported employees to manager branches when employee:read is BRANCH', async () => {
      const { prisma, excel } = makeHarness();
      const user: RequestUser = {
        id: 'u-mgr',
        email: 'mgr@demo.local',
        roles: ['manager'],
        employeeId: 'emp-mgr',
        permissions: ['employee:read'],
        permissionScopes: { 'employee:read': 'BRANCH' },
        branchAssignments: [
          {
            branchId: 'branch-1',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            effectiveTo: null,
          },
        ],
      };

      await excel.export(user);

      expect(prisma.employee.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            deletedAt: null,
            AND: [
              expect.objectContaining({
                OR: [
                  { primaryBranchId: { in: ['branch-1'] } },
                  {
                    branchAssignments: {
                      some: expect.objectContaining({
                        branchId: { in: ['branch-1'] },
                      }),
                    },
                  },
                ],
              }),
            ],
          },
        }),
      );
    });

    it('filters exported employees strictly to self when employee:read is SELF', async () => {
      const { prisma, excel } = makeHarness();
      const user: RequestUser = {
        id: 'u-emp',
        email: 'emp@demo.local',
        roles: ['employee'],
        employeeId: 'emp-self',
        permissions: ['employee:read'],
        permissionScopes: { 'employee:read': 'SELF' },
      };

      await excel.export(user);

      expect(prisma.employee.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            deletedAt: null,
            AND: [{ id: 'emp-self' }],
          },
        }),
      );
    });
  });

  describe('GET /employees/:id/assets (EmployeesController.listAssets)', () => {
    it('returns assets when employee is within BRANCH scope', async () => {
      const { prisma, controller } = makeHarness();
      prisma.employee.findFirst.mockResolvedValue({ id: 'emp-b1' });
      prisma.employeeAsset.findMany.mockResolvedValue([
        {
          id: 'asset-1',
          employeeId: 'emp-b1',
          name: 'Đồng phục',
          issuedByUserId: null,
          returnedByUserId: null,
          imageUrl: null,
        },
      ]);

      const user: RequestUser = {
        id: 'u-mgr',
        email: 'mgr@demo.local',
        roles: ['manager'],
        employeeId: 'emp-mgr',
        permissions: ['employee:read'],
        permissionScopes: { 'employee:read': 'BRANCH' },
        branchAssignments: [
          {
            branchId: 'branch-1',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            effectiveTo: null,
          },
        ],
      };

      const assets = await controller.listAssets('emp-b1', user);

      expect(assets).toHaveLength(1);
      expect(assets[0].id).toBe('asset-1');
      expect(prisma.employee.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { id: 'emp-b1', deletedAt: null },
              expect.objectContaining({
                OR: [
                  { primaryBranchId: { in: ['branch-1'] } },
                  {
                    branchAssignments: {
                      some: expect.objectContaining({
                        branchId: { in: ['branch-1'] },
                      }),
                    },
                  },
                ],
              }),
            ],
          },
        }),
      );
    });

    it('throws 404 NotFoundException when target employee is outside BRANCH or SELF scope', async () => {
      const { prisma, controller } = makeHarness();
      prisma.employee.findFirst.mockResolvedValue(null);

      const selfUser: RequestUser = {
        id: 'u-emp',
        email: 'emp@demo.local',
        roles: ['employee'],
        employeeId: 'emp-self',
        permissions: ['employee:read'],
        permissionScopes: { 'employee:read': 'SELF' },
      };

      await expect(controller.listAssets('emp-other', selfUser)).rejects.toThrow(NotFoundException);
      expect(prisma.employeeAsset.findMany).not.toHaveBeenCalled();
    });
  });

  describe('Manager employment update restrictions (EmployeesController.update & terminate)', () => {
    it('allows manager with employee-history:update = ALL to update workScheduleId, employmentType, set ON_LEAVE, and terminate any employee', async () => {
      const { controller, employees } = makeHarness();
      const updateSpy = vi
        .spyOn(employees, 'update')
        .mockResolvedValue({ id: 'emp-any', workStatus: 'ON_LEAVE' } as never);
      const terminateSpy = vi.spyOn(employees, 'terminate').mockResolvedValue({ success: true });

      const managerUser: RequestUser = {
        id: 'u-mgr',
        email: 'mgr@demo.local',
        roles: ['manager'],
        employeeId: 'emp-mgr',
        permissions: ['employee-history:update'],
        permissionScopes: { 'employee-history:update': 'ALL' },
      };

      await expect(
        controller.update(
          'emp-any',
          {
            workScheduleId: 'sched-2',
            effectiveDate: '2026-12-08',
            changeReason: 'Đổi ca làm mặc định',
          },
          managerUser,
        ),
      ).resolves.toMatchObject({ id: 'emp-any' });
      expect(updateSpy).toHaveBeenCalledWith(
        'emp-any',
        expect.objectContaining({ workScheduleId: 'sched-2' }),
        { actorId: 'u-mgr' },
        false,
        false,
        true,
      );

      await expect(
        controller.update(
          'emp-any',
          {
            employmentType: 'PART_TIME',
            effectiveDate: '2026-12-08',
            changeReason: 'Đổi loại hình làm việc',
          },
          managerUser,
        ),
      ).resolves.toMatchObject({ id: 'emp-any' });
      expect(updateSpy).toHaveBeenCalledWith(
        'emp-any',
        expect.objectContaining({ employmentType: 'PART_TIME' }),
        { actorId: 'u-mgr' },
        false,
        false,
        true,
      );

      await expect(
        controller.update(
          'emp-any',
          { workStatus: 'ON_LEAVE', effectiveDate: '2026-12-06', changeReason: 'Tạm nghỉ cá nhân' },
          managerUser,
        ),
      ).resolves.toMatchObject({ id: 'emp-any', workStatus: 'ON_LEAVE' });
      expect(updateSpy).toHaveBeenCalledWith(
        'emp-any',
        expect.objectContaining({ workStatus: 'ON_LEAVE' }),
        { actorId: 'u-mgr' },
        false,
        false,
        true,
      );

      await expect(
        controller.terminate(
          'emp-any',
          { terminationDate: '2026-12-06', terminationReason: 'Cho thôi việc' },
          managerUser,
        ),
      ).resolves.toEqual({ success: true });
      expect(terminateSpy).toHaveBeenCalledWith(
        'emp-any',
        expect.objectContaining({ terminationReason: 'Cho thôi việc' }),
        { actorId: 'u-mgr' },
      );
    });

    it('rejects promotion, branch transfer, salary, probationDays, or non-ON_LEAVE workStatus from manager even with employee:manage:update', async () => {
      const { controller, employees } = makeHarness();
      const updateSpy = vi.spyOn(employees, 'update');

      const managerWithManagePerm: RequestUser = {
        id: 'u-mgr',
        email: 'mgr@demo.local',
        roles: ['manager'],
        employeeId: 'emp-mgr',
        permissions: ['employee:manage:update', 'employee-history:update'],
        permissionScopes: {
          'employee:manage:update': 'ALL',
          'employee-history:update': 'ALL',
        },
      };

      await expect(
        controller.update(
          'emp-any',
          { positionId: 'pos-2', changeReason: 'Bổ nhiệm' },
          managerWithManagePerm,
        ),
      ).rejects.toThrow(
        'Quản lý chỉ được đổi ca làm mặc định, đổi loại hình làm việc, tạm nghỉ hoặc cho thôi việc',
      );

      await expect(
        controller.update(
          'emp-any',
          {
            primaryBranchId: 'branch-2',
            branchIds: ['branch-2'],
            changeReason: 'Chuyển chi nhánh',
          },
          managerWithManagePerm,
        ),
      ).rejects.toThrow(
        'Quản lý chỉ được đổi ca làm mặc định, đổi loại hình làm việc, tạm nghỉ hoặc cho thôi việc',
      );

      await expect(
        controller.update(
          'emp-any',
          { basicSalary: 12000000, changeReason: 'Tăng lương' },
          managerWithManagePerm,
        ),
      ).rejects.toThrow(
        'Quản lý chỉ được đổi ca làm mặc định, đổi loại hình làm việc, tạm nghỉ hoặc cho thôi việc',
      );

      await expect(
        controller.update(
          'emp-any',
          { workStatus: 'PERMANENT', changeReason: 'Quay lại làm việc' },
          managerWithManagePerm,
        ),
      ).rejects.toThrow(
        'Quản lý chỉ được chuyển trạng thái sang Tạm nghỉ hoặc thực hiện Cho thôi việc',
      );

      expect(updateSpy).not.toHaveBeenCalled();
    });
  });
});
