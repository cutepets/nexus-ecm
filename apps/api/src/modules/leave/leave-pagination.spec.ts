import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { describe, expect, it, vi } from 'vitest';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { LeaveQueryDto } from './dto/leave.dto';
import { LeaveController } from './leave.controller';
import { LeaveService } from './leave.service';

function setup() {
  const leaveRequest = {
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(61),
  };
  const leaveBalance = { findMany: vi.fn().mockResolvedValue([{ allocated: 12, used: 2 }]) };
  const service = new LeaveService(
    { leaveRequest, leaveBalance } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, leaveRequest, leaveBalance, controller: new LeaveController(service) };
}

const selfUser = {
  id: 'u1',
  employeeId: 'e1',
  roles: ['employee'],
  permissions: ['leave:read', 'leave:approve'],
  permissionScopes: { 'leave:read': 'SELF', 'leave:approve': 'SELF' },
} as unknown as RequestUser;

const branchUser = (branchAssignments: RequestUser['branchAssignments']) =>
  ({
    id: 'u2',
    employeeId: 'manager',
    primaryBranchId: 'b1',
    roles: ['manager'],
    permissions: ['leave:read'],
    permissionScopes: { 'leave:read': 'BRANCH' },
    branchAssignments,
  }) as unknown as RequestUser;
const expired = [
  {
    branchId: 'b1',
    effectiveFrom: new Date('2020-01-01'),
    effectiveTo: new Date('2020-12-31'),
  },
];
const active = [{ branchId: 'b1', effectiveFrom: new Date('2020-01-01'), effectiveTo: null }];

describe('Leave request pagination', () => {
  it('returns 20 rows per page with the total and keeps the status filter', async () => {
    const { service, leaveRequest } = setup();
    const result = await service.list(
      plainToInstance(LeaveQueryDto, { page: '2', status: 'APPROVED' }),
    );

    expect(result).toEqual({ items: [], total: 61, page: 2, pageSize: 20, totalPages: 4 });
    expect(leaveRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: 'APPROVED' }, skip: 20, take: 20 }),
    );
    expect(leaveRequest.count).toHaveBeenCalledWith({ where: { status: 'APPROVED' } });
  });

  it('pages the inbox oldest first', async () => {
    const { service, leaveRequest } = setup();
    await service.inbox(plainToInstance(PaginationQueryDto, { page: '3', pageSize: '10' }));

    expect(leaveRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: { in: ['PENDING', 'NEEDS_MORE_INFO'] } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: 20,
        take: 10,
      }),
    );
  });

  it('limits SELF users to their own rows and gives them an empty inbox page', async () => {
    const { controller, leaveRequest } = setup();
    await controller.list(plainToInstance(LeaveQueryDto, { employeeId: 'e2' }), selfUser);
    expect(leaveRequest.count).toHaveBeenCalledWith({
      where: { employeeId: 'e1', status: { not: 'DELETED' } },
    });

    expect(await controller.inbox(plainToInstance(PaginationQueryDto, {}), selfUser)).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
      totalPages: 0,
    });
  });

  describe('BRANCH scope with an employeeId filter', () => {
    async function whereFor(user: RequestUser, employeeId?: string) {
      const { controller, leaveRequest } = setup();
      await controller.list(plainToInstance(LeaveQueryDto, { employeeId }), user);
      const where = leaveRequest.findMany.mock.calls[0][0].where;
      // Danh sách và tổng số phải dùng cùng một điều kiện
      expect(leaveRequest.count).toHaveBeenCalledWith({ where });
      return where;
    }

    it.each([
      ['another employee', 'e2'],
      ['the manager themself', 'manager'],
    ])('returns nothing for %s when no branch is allowed', async (_name, employeeId) => {
      expect(await whereFor(branchUser(expired), employeeId)).toEqual({
        AND: [{ employeeId: '__no_employee__' }],
        employeeId,
        status: { not: 'DELETED' },
      });
    });

    it.each([
      ['an employee of another branch', 'other-branch-employee'],
      ['the manager themself', 'manager'],
    ])('keeps the allowed branches when filtering by %s', async (_name, employeeId) => {
      const where = await whereFor(branchUser(active), employeeId);
      expect(where.employeeId).toBe(employeeId);
      expect(where.AND).toHaveLength(1);
      expect(where.AND[0].employee.OR).toEqual([
        { primaryBranchId: { in: ['b1'] } },
        {
          branchAssignments: {
            some: expect.objectContaining({ branchId: { in: ['b1'] } }),
          },
        },
      ]);
    });
  });
});

describe('Leave balances scope', () => {
  const year = new Date().getFullYear();
  const allUser = {
    id: 'u0',
    employeeId: 'admin',
    roles: ['admin'],
    permissions: ['leave:read'],
    permissionScopes: { 'leave:read': 'ALL' },
  } as unknown as RequestUser;

  async function whereFor(user: RequestUser, employeeId: string) {
    const { controller, leaveBalance } = setup();
    expect(await controller.balances(employeeId, user)).toEqual([
      { allocated: 12, used: 2, remaining: 10 },
    ]);
    return leaveBalance.findMany.mock.calls[0][0].where;
  }

  it('gives SELF users only their own balances', async () => {
    expect(await whereFor(selfUser, 'e2')).toEqual({ employeeId: 'e1', year });
    expect(await whereFor(selfUser, 'e1')).toEqual({ employeeId: 'e1', year });
  });

  it('gives nothing to a SELF user without an employee profile', async () => {
    const unlinked = { ...selfUser, employeeId: null } as unknown as RequestUser;
    expect(await whereFor(unlinked, 'e2')).toEqual({ employeeId: '__none__', year });
  });

  it('limits BRANCH readers without approval rights to employees of the allowed branches', async () => {
    const where = await whereFor(branchUser(active), 'e2');
    expect(where).toMatchObject({ employeeId: 'e2', year });
    expect(where.AND).toHaveLength(1);
    expect(where.AND[0].employee.OR).toEqual([
      { primaryBranchId: { in: ['b1'] } },
      { branchAssignments: { some: expect.objectContaining({ branchId: { in: ['b1'] } }) } },
    ]);
  });

  it('gives nothing to BRANCH readers without approval rights when no branch is allowed', async () => {
    expect(await whereFor(branchUser(expired), 'e2')).toEqual({
      AND: [{ employeeId: '__no_employee__' }],
      employeeId: 'e2',
      year,
    });
  });

  describe.each(['BRANCH', 'ALL'] as const)('manager with leave:approve = %s', (approveScope) => {
    const manager = (assignments: RequestUser['branchAssignments']) =>
      ({
        ...branchUser(assignments),
        permissions: ['leave:read', 'leave:approve'],
        permissionScopes: { 'leave:read': 'BRANCH', 'leave:approve': approveScope },
      }) as unknown as RequestUser;

    it('reads balances of employees outside the branch', async () => {
      expect(await whereFor(manager(active), 'other-branch-employee')).toEqual({
        employeeId: 'other-branch-employee',
        year,
      });
    });

    it('still lists and opens only requests of the allowed branches', async () => {
      const { controller, service, leaveRequest } = setup();
      const getById = vi.spyOn(service, 'getById').mockResolvedValue({} as never);
      await controller.list(
        plainToInstance(LeaveQueryDto, { employeeId: 'other-branch-employee' }),
        manager(active),
      );
      expect(leaveRequest.findMany.mock.calls[0][0].where.AND[0].employee.OR[0]).toEqual({
        primaryBranchId: { in: ['b1'] },
      });
      await controller.getOne('r1', manager(active));
      expect(getById).toHaveBeenCalledWith('r1', expect.objectContaining({ branchIds: ['b1'] }));
    });
  });

  it('keeps a BRANCH manager from deciding requests outside the branch', async () => {
    const { controller, service } = setup();
    const manager = {
      ...branchUser(active),
      permissionScopes: { 'leave:read': 'BRANCH', 'leave:approve': 'BRANCH' },
    } as unknown as RequestUser;
    const decide = vi.spyOn(service, 'decide').mockResolvedValue({} as never);
    vi.spyOn(service, 'getById').mockImplementation(async (_id, scope) => {
      if (scope) throw new Error('outside branch');
      return { startDate: new Date(), endDate: new Date() } as never;
    });
    await expect(
      controller.decide('r1', { decision: 'APPROVED' } as never, manager),
    ).rejects.toThrow('outside branch');
    expect(decide).not.toHaveBeenCalled();
  });

  it('lets ALL scope read any employee', async () => {
    expect(await whereFor(allUser, 'e2')).toEqual({ employeeId: 'e2', year });
  });
});
