import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { UpdateRoleDto } from './dto/rbac.dto';
import { AuditService } from '../../core/audit/audit.service';
import { RoleAssignmentService } from './role-assignment.service';
import { getCachedPermissionCatalog, getCachedRolesList, invalidateRbacCache } from './rbac-cache';
import {
  RoleAssignmentRuleDto,
  RolePermissionScopeDto,
  SetRoleAssignmentRuleDto,
} from './dto/rbac.dto';

@Injectable()
export class RbacService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly roleAssignments: RoleAssignmentService,
  ) {}

  async listRoles() {
    return getCachedRolesList(this.prisma, async () => {
      const roles = await this.prisma.role.findMany({
        include: {
          permissions: { include: { permission: true } },
          _count: { select: { users: true } },
        },
        orderBy: { code: 'asc' },
      });
      const superAdminsInAdminRole = await this.prisma.userRole.count({
        where: { role: { code: 'admin' }, user: { employee: { is: { employeeNo: 'ADMIN-001' } } } },
      });
      return roles.map((role) => ({
        ...role,
        _count:
          role.code === 'admin'
            ? { users: Math.max(0, role._count.users - superAdminsInAdminRole) }
            : role._count,
      }));
    });
  }

  listPermissions() {
    return getCachedPermissionCatalog(this.prisma);
  }

  async listRoleEmployees(roleId: string) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId }, select: { id: true } });
    if (!role) throw new NotFoundException('Role not found');
    const assignments = await this.prisma.userRole.findMany({
      where: { roleId, user: { deletedAt: null, employee: { isNot: null } } },
      select: {
        user: {
          select: {
            id: true,
            username: true,
            isActive: true,
            employee: {
              select: {
                employeeNo: true,
                fullName: true,
                position: { select: { title: true } },
                department: { select: { name: true } },
              },
            },
          },
        },
      },
      orderBy: { user: { employee: { fullName: 'asc' } } },
    });
    return assignments
      .map(({ user }) => ({
        userId: user.id,
        username: user.username,
        isActive: user.isActive,
        employee: user.employee,
      }))
      .filter(({ employee }) => employee?.employeeNo.toUpperCase() !== 'ADMIN-001');
  }

  async createRole(code: string, name: string, description?: string) {
    const exists = await this.prisma.role.findUnique({ where: { code } });
    if (exists) throw new BadRequestException('Role already exists');
    const created = await this.prisma.role.create({
      data: { code, name: name.trim(), description },
    });
    invalidateRbacCache();
    return created;
  }

  async setRolePermissions(
    roleId: string,
    permissionGrants: RolePermissionScopeDto[],
    canGrantFullPermissionSet = false,
  ) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new NotFoundException('Role not found');
    const permissions = await this.prisma.permission.findMany({
      where: {
        key: { in: permissionGrants.filter(({ scope }) => scope !== 'NONE').map(({ key }) => key) },
      },
    });
    const scopeByKey = new Map(permissionGrants.map(({ key, scope }) => [key, scope]));
    if (
      role.code !== 'admin' &&
      !canGrantFullPermissionSet &&
      permissions.length === (await this.prisma.permission.count())
    ) {
      throw new BadRequestException('Only ADMIN may hold the full permission set');
    }

    await this.prisma.$transaction([
      this.prisma.rolePermission.deleteMany({ where: { roleId } }),
      this.prisma.rolePermission.createMany({
        data: permissions.map((permission) => ({
          roleId,
          permissionId: permission.id,
          scope:
            scopeByKey.get(permission.key) === 'BRANCH'
              ? 'BRANCH'
              : scopeByKey.get(permission.key) === 'SELF'
                ? 'SELF'
                : 'ALL',
        })),
        skipDuplicates: true,
      }),
    ]);
    invalidateRbacCache();
    return { roleId, count: permissions.length };
  }

  async updateRole(roleId: string, dto: UpdateRoleDto) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new NotFoundException('Role not found');
    const name = dto.name?.trim();
    if (role.code === 'admin' && name && name !== role.name) {
      throw new BadRequestException('The ADMIN role name cannot be changed');
    }
    const updated = await this.prisma.role.update({
      where: { id: roleId },
      data: {
        ...(name ? { name } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
      },
    });
    invalidateRbacCache();
    return updated;
  }

  async deleteRole(roleId: string) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new NotFoundException('Role not found');
    if (role.code === 'admin') throw new BadRequestException('The ADMIN role cannot be deleted');
    await this.prisma.role.delete({ where: { id: roleId } });
    invalidateRbacCache();
    return { success: true };
  }

  listAssignmentRules() {
    return this.prisma.roleAssignmentRule.findMany({
      include: { role: { select: { id: true, code: true, name: true } } },
      orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async setRoleAssignmentRule(roleId: string, dto: SetRoleAssignmentRuleDto, actorId: string) {
    const role = await this.prisma.role.findUnique({
      where: { id: roleId },
      select: { id: true, code: true, name: true },
    });
    if (!role) throw new NotFoundException('Role not found');

    const departmentId = dto.departmentId || null;
    const positionId = dto.positionId || null;
    if (departmentId) {
      const department = await this.prisma.department.findUnique({
        where: { id: departmentId },
        select: { id: true },
      });
      if (!department) throw new BadRequestException('A selected department does not exist');
    }
    if (positionId) {
      const position = await this.prisma.position.findUnique({
        where: { id: positionId },
        select: { id: true, departmentId: true },
      });
      if (!position || (departmentId && position.departmentId !== departmentId)) {
        throw new BadRequestException(
          'The selected position does not belong to the selected department',
        );
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.roleAssignmentRule.deleteMany({ where: { roleId } });
      if (departmentId || positionId) {
        await tx.roleAssignmentRule.create({
          data: { name: role.name, roleId, departmentId, positionId, isActive: true },
        });
      }
      await this.roleAssignments.syncAll(tx);
    });
    invalidateRbacCache();
    await this.audit.record({
      action: 'UPDATE',
      entity: 'RoleAssignmentRule',
      entityId: roleId,
      after: { departmentId, positionId },
      ctx: { actorId },
    });
    return this.prisma.roleAssignmentRule.findMany({
      where: { roleId },
      include: { role: { select: { id: true, code: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });
  }

  async replaceAssignmentRules(rules: RoleAssignmentRuleDto[], actorId: string) {
    for (const rule of rules) {
      if (!rule.departmentId && !rule.positionId) {
        throw new BadRequestException(
          `Rule "${rule.name}" needs at least one department or position condition`,
        );
      }
    }
    const roleIds = [...new Set(rules.map((rule) => rule.roleId))];
    const [roles, departments, positions] = await Promise.all([
      this.prisma.role.findMany({
        where: { id: { in: roleIds } },
        select: { id: true, code: true, name: true },
      }),
      this.prisma.department.findMany({
        where: {
          id: {
            in: [
              ...new Set(rules.flatMap((rule) => (rule.departmentId ? [rule.departmentId] : []))),
            ],
          },
        },
        select: { id: true },
      }),
      this.prisma.position.findMany({
        where: {
          id: {
            in: [...new Set(rules.flatMap((rule) => (rule.positionId ? [rule.positionId] : [])))],
          },
        },
        select: { id: true },
      }),
    ]);
    if (roles.length !== roleIds.length)
      throw new BadRequestException('A selected role does not exist');
    if (
      departments.length !==
        new Set(rules.flatMap((rule) => (rule.departmentId ? [rule.departmentId] : []))).size ||
      positions.length !==
        new Set(rules.flatMap((rule) => (rule.positionId ? [rule.positionId] : []))).size
    ) {
      throw new BadRequestException('A selected department or position does not exist');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.roleAssignmentRule.deleteMany();
      for (const rule of rules) {
        await tx.roleAssignmentRule.create({
          data: {
            name: rule.name.trim(),
            roleId: rule.roleId,
            departmentId: rule.departmentId || null,
            positionId: rule.positionId || null,
            isActive: rule.isActive ?? true,
          },
        });
      }
      await this.roleAssignments.syncAll(tx);
    });
    invalidateRbacCache();
    await this.audit.record({
      action: 'UPDATE',
      entity: 'RoleAssignmentRules',
      after: { count: rules.length },
      ctx: { actorId },
    });
    return this.listAssignmentRules();
  }

  async assignRoleToUser(userId: string, roleId: string) {
    const [user, role] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        include: { employee: { select: { id: true } } },
      }),
      this.prisma.role.findUnique({ where: { id: roleId } }),
    ]);
    if (!user) throw new NotFoundException('User not found');
    if (!user.employee)
      throw new BadRequestException('Roles can only be assigned through an employee account');
    if (!role) throw new NotFoundException('Role not found');

    await this.prisma.userRole.upsert({
      where: { userId_roleId: { userId, roleId } },
      update: {},
      create: { userId, roleId },
    });
    invalidateRbacCache();
    return { userId, roleId };
  }

  async removeRoleFromUser(userId: string, roleId: string) {
    await this.prisma.userRole.delete({
      where: { userId_roleId: { userId, roleId } },
    });
    invalidateRbacCache();
    return { success: true };
  }
}
