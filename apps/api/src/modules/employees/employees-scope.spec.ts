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
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
      },
      employeeAsset: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      user: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const storage = {
      presignedDownload: jest.fn(async (key: string) => `https://files.local/${key}`),
    };
    const employees = new EmployeesService(
      prisma as unknown as PrismaService,
      storage as never,
      { record: jest.fn() } as never,
      {} as never,
    );
    const excel = new EmployeesExcelService(
      prisma as unknown as PrismaService,
      employees,
    );
    const controller = new EmployeesController(employees, excel);
    return { prisma, employees, excel, controller };
  }

  describe('GET /employees/excel/export (EmployeesExcelService.export)', () => {
    jest.setTimeout(15000);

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
                branchAssignments: {
                  some: expect.objectContaining({
                    branchId: { in: ['branch-1'] },
                  }),
                },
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
                branchAssignments: {
                  some: expect.objectContaining({
                    branchId: { in: ['branch-1'] },
                  }),
                },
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

      await expect(controller.listAssets('emp-other', selfUser)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.employeeAsset.findMany).not.toHaveBeenCalled();
    });
  });
});
