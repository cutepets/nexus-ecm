import { vi } from 'vitest';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { PrismaService } from '../../core/prisma/prisma.service';

const user = {
  id: 'user-1',
  email: 'admin@gmail.com',
  passwordHash: 'hash',
  fullName: 'Admin',
  avatarUrl: null,
  isActive: true,
  roles: [],
  employee: null,
};

describe('UsersService.findByLoginIdentifier', () => {
  const findUnique = vi.fn();
  const findFirst = vi.fn();
  const service = new UsersService(
    { user: { findUnique, findFirst } } as unknown as PrismaService,
    { record: vi.fn() } as never,
    {} as never,
  );

  beforeEach(() => vi.resetAllMocks());

  it('finds email case-insensitively', async () => {
    findFirst.mockResolvedValue(user);

    const result = await service.findByLoginIdentifier(' Admin@Gmail.Com ');

    expect(result?.id).toBe(user.id);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { email: { equals: 'admin@gmail.com', mode: 'insensitive' } },
      }),
    );
  });

  it('finds a Vietnamese phone after normalization', async () => {
    findUnique.mockResolvedValueOnce(user).mockResolvedValueOnce(null);

    const result = await service.findByLoginIdentifier('0901234567');

    expect(result?.id).toBe(user.id);
    expect(findUnique).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ where: { phone: '+84901234567' } }),
    );
  });

  it('rejects a phone-shaped identifier that refers to two accounts', async () => {
    findUnique.mockResolvedValueOnce(user).mockResolvedValueOnce({ ...user, id: 'user-2' });

    await expect(service.findByLoginIdentifier('0901234567')).resolves.toBeNull();
  });

  it('finds username case-insensitively', async () => {
    findUnique.mockResolvedValue(user);

    const result = await service.findByLoginIdentifier('Nguyen.Van_A');

    expect(result?.id).toBe(user.id);
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { username: 'nguyen.van_a' } }),
    );
  });

  it('unlocks account login failures when admin resets password', async () => {
    const unlockAccount = vi.fn();
    const updateUser = vi.fn().mockResolvedValue({});
    const updateManyTokens = vi.fn().mockResolvedValue({ count: 1 });
    const resetService = new UsersService(
      {
        user: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'u-lthuong',
            username: 'lthuong',
            email: 'lthuong@petshop.vn',
            phone: '+84912345678',
            fullName: 'Lê Thị Hương',
            avatarUrl: null,
            isActive: true,
            roles: [],
            employee: null,
          }),
          update: updateUser,
        },
        refreshToken: { updateMany: updateManyTokens },
      } as unknown as PrismaService,
      { record: vi.fn() } as never,
      {} as never,
      undefined,
      undefined,
      { unlockAccount } as never,
    );

    await resetService.resetPassword('u-lthuong', 'MatKhauMoi123!', { actorId: 'admin-1' });

    expect(unlockAccount).toHaveBeenCalledWith({
      userId: 'u-lthuong',
      username: 'lthuong',
      email: 'lthuong@petshop.vn',
      phone: '+84912345678',
    });
  });
});

describe('Role preview accounts', () => {
  const role = (code: string, permissions: string[] = []) => ({
    role: {
      code,
      name: code,
      isActive: true,
      permissions: permissions.map((key) => ({
        scope: 'BRANCH',
        permission: { key, resource: key.split(':')[0], action: key.split(':')[1] },
      })),
    },
  });
  const account = (id: string, roles: unknown[], employee: unknown = null) => ({
    ...user,
    id,
    username: id,
    fullName: id,
    email: `${id}@nexus.local`,
    roles,
    employee,
  });

  it('lists real roles, branches and permissions without admins, due exits or secrets', async () => {
    const service = new UsersService(
      {
        user: {
          findMany: vi.fn().mockResolvedValue([
            account('lan', [role('manager', ['employee:read'])], {
              id: 'emp-lan',
              employeeNo: 'NV-lan',
              primaryBranchId: 'br-1',
              branchAssignments: [],
              workStatus: 'PERMANENT',
              exitDate: null,
            }),
            account('boss', [role('admin')]),
            account('gone', [role('employee')], {
              id: 'emp-gone',
              employeeNo: 'NV-gone',
              primaryBranchId: 'br-1',
              branchAssignments: [],
              workStatus: 'PERMANENT',
              exitDate: new Date('2020-01-01'),
            }),
          ]),
        },
        role: { findMany: vi.fn().mockResolvedValue([{ code: 'manager', name: 'Quản lý' }]) },
        branch: { findMany: vi.fn().mockResolvedValue([{ id: 'br-1', name: 'Quận 1' }]) },
      } as unknown as PrismaService,
      { record: vi.fn() } as never,
      {} as never,
    );

    const accounts = await service.listRolePreviewAccounts();

    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      id: 'lan',
      username: 'lan',
      roles: ['manager'],
      roleNames: ['Quản lý'],
      branches: [{ id: 'br-1', name: 'Quận 1' }],
      permissionScopes: { 'employee:read': 'BRANCH' },
    });
    expect(accounts[0].permissions).toContain('employee:read');
    expect(accounts[0]).not.toHaveProperty('passwordHash');
  });

  it('serves the list to admins only', () => {
    const listRolePreviewAccounts = vi.fn().mockReturnValue([]);
    const controller = new UsersController({ listRolePreviewAccounts } as never);
    const base = { id: 'u', email: 'u@nexus.local', permissions: ['user:read'] };

    expect(() =>
      controller.listRolePreviewAccounts({ ...base, roles: ['manager'] } as never),
    ).toThrow('Chỉ quản trị viên được dùng Xem quyền.');
    expect(listRolePreviewAccounts).not.toHaveBeenCalled();
    expect(controller.listRolePreviewAccounts({ ...base, roles: ['admin'] } as never)).toEqual([]);
  });
});
