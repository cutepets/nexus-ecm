import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import * as argon2 from 'argon2';
import type { Prisma } from '@nexus/database';
import { type AuditContext, AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { StorageService } from '../../core/storage/storage.service';
import { StorageCleanupService } from '../../core/storage/storage-cleanup.service';
import {
  normalizeLoginIdentifier,
  normalizeVietnamesePhone,
} from '../../common/utils/login-identifier';
import {
  isActiveWorkStatus,
  isDueEffectiveDateVn,
  reconcileDueScheduledExitForEmployee,
} from '../../common/utils/scheduled-exit.util';
import { SecurityPolicyService } from '../security/security-policy.service';
import { IpSecurityService } from '../security/ip-security.service';
import {
  assertValidPassword,
  DEFAULT_PASSWORD_POLICY,
  type PasswordPolicyConfig,
} from '../security/password-policy.validator';
import {
  getCachedPermissionKeys,
  getCachedRolePermissionsMap,
  invalidateRbacCache,
} from '../rbac/rbac-cache';
import type {
  CreateUserAccountDto,
  UpdateUserAccountDto,
  UserAccountQueryDto,
} from './dto/user-account.dto';

const userWithRoles = {
  roles: { include: { role: { select: { id: true, code: true } } } },
  employee: {
    select: {
      id: true,
      employeeNo: true,
      primaryBranchId: true,
      workStatus: true,
      exitDate: true,
      deletedAt: true,
      branchAssignments: { select: { branchId: true, effectiveFrom: true, effectiveTo: true } },
    },
  },
} as const;

type UserWithRoles = Prisma.UserGetPayload<{ include: typeof userWithRoles }>;

const ACCOUNT_INCLUDE = {
  roles: { include: { role: { select: { id: true, code: true, name: true, description: true } } } },
  employee: { select: { id: true, employeeNo: true, fullName: true, photoUrl: true } },
} satisfies Prisma.UserInclude;

type AccountUser = Prisma.UserGetPayload<{ include: typeof ACCOUNT_INCLUDE }>;

export interface ResolvedUser {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  avatarPortraitUrl?: string | null;
  avatarCropUrl?: string | null;
  passwordHash: string;
  isActive: boolean;
  mustChangePassword: boolean;
  passwordChangedAt: Date | null;
  roles: string[];
  permissions: string[];
  permissionScopes: Record<string, 'ALL' | 'BRANCH' | 'SELF'>;
  branchAssignments: { branchId: string; effectiveFrom: Date; effectiveTo: Date | null }[];
  primaryBranchId?: string | null;
  employeeId: string | null;
  employeeWorkStatus?: string | null;
  employeeExitDate?: Date | null;
  isSuperAdmin: boolean;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    @Optional() private readonly storageCleanup?: StorageCleanupService,
    @Optional() private readonly securityPolicy?: SecurityPolicyService,
    @Optional() private readonly ipSecurity?: IpSecurityService,
  ) {}

  private async loadPasswordPolicy(): Promise<PasswordPolicyConfig> {
    if (this.securityPolicy) {
      return this.securityPolicy.getPasswordPolicyRaw();
    }
    return { ...DEFAULT_PASSWORD_POLICY };
  }

  private async signFirstReadable(
    candidates: Array<string | null | undefined>,
    expirySeconds = 3600,
  ): Promise<string | null> {
    for (const key of candidates) {
      if (!key) continue;
      if (/^https?:\/\//i.test(key)) return key;
      if (typeof this.storage.objectExists === 'function') {
        const exists = await this.storage.objectExists(key);
        if (!exists) continue;
      }
      return this.storage.presignedDownload(key, expirySeconds);
    }
    return null;
  }

  async getMyProfile(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: {
        employee: {
          select: {
            id: true,
            employeeNo: true,
            photoUrl: true,
            address: true,
            gender: true,
            dateOfBirth: true,
            emergencyContactName: true,
            emergencyContactPhone: true,
            salaryBankName: true,
            salaryBankAccount: true,
            department: { select: { name: true } },
            position: { select: { title: true } },
            faceProfiles: {
              where: { sampleImageUrl: { not: null } },
              orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
              take: 1,
              select: { sampleImageUrl: true },
            },
          },
        },
      },
    });
    if (!user) throw new NotFoundException('User not found');
    const faceSampleKey = user.employee?.faceProfiles?.[0]?.sampleImageUrl ?? null;
    const [avatarUrl, avatarOriginalUrl, avatarCropUrl, employeePhotoUrl] = await Promise.all([
      this.signFirstReadable([
        user.avatarPortraitUrl,
        user.avatarUrl,
        user.employee?.photoUrl,
        faceSampleKey,
      ]),
      this.signFirstReadable([user.avatarUrl, user.employee?.photoUrl]),
      this.signFirstReadable([user.avatarCropUrl]),
      user.employee
        ? this.signFirstReadable([user.employee.photoUrl, faceSampleKey])
        : Promise.resolve(null),
    ]);
    const employeeRest = user.employee
      ? (({ faceProfiles: _fp, ...rest }) => rest)(user.employee)
      : null;
    return {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      avatarUrl,
      avatarOriginalUrl,
      avatarCropUrl,
      employee: employeeRest
        ? {
            ...employeeRest,
            photoUrl: employeePhotoUrl,
          }
        : null,
    };
  }

  async presignMyAvatar(userId: string, fileName: string) {
    const user = await this.findById(userId);
    if (!user) throw new NotFoundException('User not found');
    const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100) || 'avatar.jpg';
    const key = this.storage.buildKey(`avatars/${userId}`, safeName);
    return this.storage.presignedUpload(key);
  }

  async updateMyProfile(
    userId: string,
    dto: {
      username?: string;
      fullName?: string;
      email?: string;
      phone?: string;
      avatarKey?: string;
      avatarPortraitKey?: string;
      avatarCropKey?: string | null;
      salaryBankName?: string;
      salaryBankAccount?: string;
    },
    ctx: AuditContext,
  ) {
    const before = await this.requireAccount(userId);
    if (dto.username !== undefined && before.employee?.employeeNo.toUpperCase() !== 'ADMIN-001') {
      throw new BadRequestException('Only the ADMIN employee account may change its username here');
    }
    const identity = this.normalizeAccountInput(dto);
    await this.assertIdentifiersAvailable(identity, userId);
    if (dto.avatarKey && !dto.avatarKey.startsWith(`avatars/${userId}/`)) {
      throw new BadRequestException('Invalid avatar upload');
    }
    if (dto.avatarCropKey && !dto.avatarCropKey.startsWith(`avatars/${userId}/`)) {
      throw new BadRequestException('Invalid avatar crop upload');
    }
    if (dto.avatarPortraitKey && !dto.avatarPortraitKey.startsWith(`avatars/${userId}/`)) {
      throw new BadRequestException('Invalid portrait upload');
    }
    if (
      (dto.salaryBankName !== undefined || dto.salaryBankAccount !== undefined) &&
      !before.employee
    ) {
      throw new BadRequestException('Only employee accounts can update payroll bank details');
    }
    const payroll = {
      ...(dto.salaryBankName !== undefined
        ? { salaryBankName: dto.salaryBankName.trim() || null }
        : {}),
      ...(dto.salaryBankAccount !== undefined
        ? { salaryBankAccount: dto.salaryBankAccount.trim() || null }
        : {}),
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          ...identity,
          ...(dto.avatarKey ? { avatarUrl: dto.avatarKey } : {}),
          ...(dto.avatarPortraitKey ? { avatarPortraitUrl: dto.avatarPortraitKey } : {}),
          ...(dto.avatarCropKey !== undefined ? { avatarCropUrl: dto.avatarCropKey } : {}),
        },
      });
      // Keep the employee directory in sync with the account identity.
      if (before.employee) {
        await tx.employee.update({
          where: { id: before.employee.id },
          data: {
            ...(identity.fullName ? { fullName: identity.fullName } : {}),
            ...(identity.email ? { email: identity.email } : {}),
            ...(identity.phone !== undefined ? { phone: identity.phone } : {}),
            ...(dto.avatarPortraitKey
              ? { photoUrl: dto.avatarPortraitKey }
              : dto.avatarKey
                ? { photoUrl: dto.avatarKey }
                : {}),
            ...payroll,
          },
        });
      }
    });
    if (this.storageCleanup) {
      await this.storageCleanup.enqueueMany(
        [
          dto.avatarKey ? before.avatarUrl : undefined,
          dto.avatarPortraitKey ? before.avatarPortraitUrl : undefined,
          dto.avatarCropKey !== undefined ? before.avatarCropUrl : undefined,
          dto.avatarKey || dto.avatarPortraitKey ? before.employee?.photoUrl : undefined,
        ],
        'AVATAR_REPLACED',
        userId,
      );
    }
    if (identity.username) await this.revokeActiveSessions(userId);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'User',
      entityId: userId,
      before: this.auditSnapshot(before),
      after: { selfProfileUpdated: true },
      ctx,
    });
    return this.getMyProfile(userId);
  }

  async changeMyPassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    ctx: AuditContext,
  ) {
    const user = await this.findById(userId);
    if (!user || !(await argon2.verify(user.passwordHash, currentPassword))) {
      throw new BadRequestException('Current password is incorrect');
    }
    if (await argon2.verify(user.passwordHash, newPassword)) {
      throw new BadRequestException('New password must be different from current password');
    }
    const policy = await this.loadPasswordPolicy();
    assertValidPassword(newPassword, policy);
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: await argon2.hash(newPassword, { type: argon2.argon2id }),
        mustChangePassword: false,
        passwordChangedAt: new Date(),
      },
    });
    const sessionsRevoked = await this.revokeActiveSessions(userId);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'User',
      entityId: userId,
      after: { passwordChanged: true, sessionsRevoked },
      ctx,
    });
    return { success: true, sessionsRevoked };
  }

  async findByLoginIdentifier(identifier: string): Promise<ResolvedUser | null> {
    const normalized = normalizeLoginIdentifier(identifier);
    if (normalized.kind === 'phone') {
      // A numeric username can resemble a phone number. Refuse an ambiguous
      // identifier rather than allowing it to select an arbitrary account.
      const [phoneUser, numericUsernameUser] = await Promise.all([
        this.prisma.user.findUnique({ where: { phone: normalized.value }, include: userWithRoles }),
        this.prisma.user.findUnique({
          where: { username: identifier.trim().toLowerCase() },
          include: userWithRoles,
        }),
      ]);
      if (phoneUser && numericUsernameUser && phoneUser.id !== numericUsernameUser.id) return null;
      const user = phoneUser ?? numericUsernameUser;
      return user ? this.resolve(user) : null;
    }

    const user =
      normalized.kind === 'email'
        ? await this.prisma.user.findFirst({
            where: { email: { equals: normalized.value, mode: 'insensitive' } },
            include: userWithRoles,
          })
        : await this.prisma.user.findUnique({
            where: { username: normalized.value },
            include: userWithRoles,
          });
    return user ? this.resolve(user) : null;
  }

  async findById(id: string): Promise<ResolvedUser | null> {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: userWithRoles,
    });
    return user ? this.resolve(user) : null;
  }

  async listAccounts(query: UserAccountQueryDto) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const search = query.search?.trim();
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...(query.isActive === undefined ? {} : { isActive: query.isActive }),
      ...(query.roleId ? { roles: { some: { roleId: query.roleId } } } : {}),
      ...(search
        ? {
            OR: [
              { username: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
              { phone: { contains: search } },
              { fullName: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        include: ACCOUNT_INCLUDE,
        orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return {
      items: items.map((item) => this.toAccount(item)),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  /** Active non-admin accounts with their real grants, for the Admin "Xem quyền" picker. */
  async listRolePreviewAccounts() {
    const [users, roles, branches] = await Promise.all([
      this.prisma.user.findMany({
        where: { deletedAt: null, isActive: true },
        include: userWithRoles,
        orderBy: { fullName: 'asc' },
      }),
      this.prisma.role.findMany({ select: { code: true, name: true } }),
      this.prisma.branch.findMany({ select: { id: true, name: true } }),
    ]);
    const roleNames = new Map(roles.map((role) => [role.code, role.name]));
    const branchNames = new Map(branches.map((branch) => [branch.id, branch.name]));
    const now = new Date();

    // Skip due exits before resolve(), which would otherwise apply them from this read.
    const candidates = users.filter(
      ({ employee }) =>
        !(
          employee?.exitDate &&
          isActiveWorkStatus(employee.workStatus) &&
          isDueEffectiveDateVn(employee.exitDate)
        ),
    );
    const accounts = await Promise.all(
      candidates.map(async (user) => {
        const account = await this.resolve(user);
        const branchIds = new Set(
          account.branchAssignments
            .filter((a) => a.effectiveFrom <= now && (!a.effectiveTo || a.effectiveTo >= now))
            .map((a) => a.branchId),
        );
        if (account.primaryBranchId) branchIds.add(account.primaryBranchId);
        return {
          id: account.id,
          username: user.username,
          fullName: account.fullName,
          email: account.email,
          avatarUrl: account.avatarUrl,
          avatarPortraitUrl: account.avatarPortraitUrl ?? null,
          avatarCropUrl: account.avatarCropUrl ?? null,
          employeeId: account.employeeId,
          roles: account.roles,
          roleNames: account.roles.map((code) => roleNames.get(code) ?? code),
          branches: [...branchIds].map((id) => ({ id, name: branchNames.get(id) ?? id })),
          permissions: account.permissions,
          permissionScopes: account.permissionScopes,
          isSuperAdmin: account.isSuperAdmin,
        };
      }),
    );
    return accounts
      .filter((a) => !a.isSuperAdmin && !a.roles.some((r) => r.trim().toLowerCase() === 'admin'))
      .map(({ isSuperAdmin: _isSuperAdmin, ...account }) => account);
  }

  async getAccount(id: string) {
    return this.toAccount(await this.requireAccount(id));
  }

  async verifyActorPassword(actorId: string, currentPassword: string) {
    const actor = await this.findById(actorId);
    if (!actor || !actor.isActive || !(await argon2.verify(actor.passwordHash, currentPassword))) {
      throw new BadRequestException('Current password is incorrect');
    }
  }

  listRoleOptions() {
    return this.prisma.role.findMany({
      select: { id: true, name: true, description: true, isSystem: true },
      orderBy: { name: 'asc' },
    });
  }

  async createAccount(dto: CreateUserAccountDto, ctx: AuditContext) {
    const data = this.normalizeAccountInput(dto);
    const { username, email, fullName, phone } = data;
    if (!username || !email || !fullName)
      throw new BadRequestException('Account identity is required');
    const policy = await this.loadPasswordPolicy();
    assertValidPassword(dto.password, policy);
    await this.assertIdentifiersAvailable(data);
    const roles = await this.requireRoles(dto.roleIds);
    const mustChangePassword = Boolean(
      dto.mustChangePassword ?? (policy.forceChangeOnFirstLogin || dto.password === '123456'),
    );
    const user = await this.prisma.user.create({
      data: {
        username,
        email,
        fullName,
        phone,
        passwordHash: await argon2.hash(dto.password, { type: argon2.argon2id }),
        mustChangePassword,
        passwordChangedAt: new Date(),
        roles: { create: roles.map((role) => ({ roleId: role.id })) },
      },
      include: ACCOUNT_INCLUDE,
    });
    await this.audit.record({
      action: 'CREATE',
      entity: 'User',
      entityId: user.id,
      after: this.auditSnapshot(user),
      ctx,
    });
    return this.toAccount(user);
  }

  async updateAccount(id: string, dto: UpdateUserAccountDto, ctx: AuditContext) {
    const before = await this.requireAccount(id);
    const data = this.normalizeAccountInput(dto);
    await this.assertIdentifiersAvailable(data, id);
    const user = await this.prisma.user.update({ where: { id }, data, include: ACCOUNT_INCLUDE });
    if (data.username || data.email || data.phone !== undefined)
      await this.revokeActiveSessions(id);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'User',
      entityId: id,
      before: this.auditSnapshot(before),
      after: this.auditSnapshot(user),
      ctx,
    });
    return this.toAccount(user);
  }

  async setAccountStatus(id: string, isActive: boolean, ctx: AuditContext) {
    const before = await this.requireAccount(id);
    if (!isActive && ctx.actorId === id)
      throw new BadRequestException('You cannot deactivate your own account');
    if (!isActive) await this.ensureSuperAdminRemains(before);
    const user = await this.prisma.user.update({
      where: { id },
      data: { isActive },
      include: ACCOUNT_INCLUDE,
    });
    if (isActive) {
      this.ipSecurity?.unlockAccount({
        userId: user.id,
        username: user.username,
        email: user.email,
        phone: user.phone,
      });
    }
    await this.revokeActiveSessions(id);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'User',
      entityId: id,
      before: this.auditSnapshot(before),
      after: this.auditSnapshot(user),
      ctx,
    });
    return this.toAccount(user);
  }

  async resetPassword(
    id: string,
    password: string,
    ctx: AuditContext,
    mustChangePasswordOverride?: boolean,
  ) {
    const before = await this.requireAccount(id);
    const policy = await this.loadPasswordPolicy();
    assertValidPassword(password, policy);
    const mustChangePassword = Boolean(
      mustChangePasswordOverride ?? (policy.forceChangeOnAdminReset || password === '123456'),
    );
    await this.prisma.user.update({
      where: { id },
      data: {
        passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
        mustChangePassword,
        passwordChangedAt: new Date(),
      },
    });
    this.ipSecurity?.unlockAccount({
      userId: before.id,
      username: before.username,
      email: before.email,
      phone: before.phone,
    });
    const revoked = await this.revokeActiveSessions(id);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'User',
      entityId: id,
      before: this.auditSnapshot(before),
      after: { passwordReset: true, mustChangePassword, sessionsRevoked: revoked },
      ctx,
    });
    return { success: true, sessionsRevoked: revoked };
  }

  async setAccountRoles(id: string, roleIds: string[], ctx: AuditContext) {
    const before = await this.requireAccount(id);
    const roles = await this.requireRoles(roleIds);
    const willRemainAdmin = roles.some((role) => role.code === 'admin');
    if (!willRemainAdmin) await this.ensureSuperAdminRemains(before);
    const user = await this.prisma.$transaction(async (tx) => {
      await tx.userRole.deleteMany({ where: { userId: id } });
      await tx.userRole.createMany({
        data: roles.map((role) => ({ userId: id, roleId: role.id })),
      });
      return tx.user.findUniqueOrThrow({ where: { id }, include: ACCOUNT_INCLUDE });
    });
    invalidateRbacCache();
    const revoked = await this.revokeActiveSessions(id);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'User',
      entityId: id,
      before: this.auditSnapshot(before),
      after: { ...this.auditSnapshot(user), sessionsRevoked: revoked },
      ctx,
    });
    return this.toAccount(user);
  }

  async revokeSessions(id: string, ctx: AuditContext) {
    await this.requireAccount(id);
    const revoked = await this.revokeActiveSessions(id);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'User',
      entityId: id,
      after: { sessionsRevoked: revoked },
      ctx,
    });
    return { success: true, sessionsRevoked: revoked };
  }

  async linkEmployee(id: string, employeeId: string | null, ctx: AuditContext) {
    const account = await this.requireAccount(id);
    if (!employeeId) throw new BadRequestException('Employee accounts cannot be unlinked');
    if (account.employee) throw new BadRequestException('Account is already linked to an employee');
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    if (employee.userId && employee.userId !== id)
      throw new BadRequestException('Employee is already linked to another account');
    await this.prisma.employee.update({ where: { id: employeeId }, data: { userId: id } });
    const updated = await this.requireAccount(id);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'User',
      entityId: id,
      before: this.auditSnapshot(account),
      after: { ...this.auditSnapshot(updated), employeeId: employee.id },
      ctx,
    });
    return this.toAccount(updated);
  }

  async softDeleteAccount(id: string, ctx: AuditContext) {
    const account = await this.requireAccount(id);
    if (account.employee)
      throw new BadRequestException(
        'Unlink or terminate the employee before deleting this account',
      );
    if (ctx.actorId === id) throw new BadRequestException('You cannot delete your own account');
    await this.ensureSuperAdminRemains(account);
    await this.prisma.user.update({
      where: { id },
      data: { isActive: false, deletedAt: new Date() },
    });
    const revoked = await this.revokeActiveSessions(id);
    await this.audit.record({
      action: 'DELETE',
      entity: 'User',
      entityId: id,
      before: this.auditSnapshot(account),
      after: { softDeleted: true, sessionsRevoked: revoked },
      ctx,
    });
    return { success: true };
  }

  /** Flattens nested role/permission relations into string arrays. */
  private async resolve(user: UserWithRoles): Promise<ResolvedUser> {
    let effectiveIsActive = user.isActive;
    let effectiveWorkStatus: string | null = user.employee?.workStatus ?? null;
    if (
      effectiveIsActive &&
      user.employee &&
      user.employee.deletedAt === null &&
      isActiveWorkStatus(user.employee.workStatus) &&
      user.employee.exitDate &&
      isDueEffectiveDateVn(user.employee.exitDate)
    ) {
      const outcome = await reconcileDueScheduledExitForEmployee(this.prisma, user.employee.id);
      if (outcome.activated) {
        effectiveIsActive = false;
        effectiveWorkStatus = outcome.targetStatus ?? effectiveWorkStatus;
      }
    }
    const roles = user.roles.map((ur) => ur.role.code);
    const scopeRank = { SELF: 1, BRANCH: 2, ALL: 3 } as const;
    const scopeMap = new Map<string, 'ALL' | 'BRANCH' | 'SELF'>();
    const mergeGrant = (key: string, scope: 'ALL' | 'BRANCH' | 'SELF') => {
      const current = scopeMap.get(key);
      if (!current || scopeRank[scope] > scopeRank[current]) {
        scopeMap.set(key, scope);
      }
    };

    const needsRolePermissionsLookup = user.roles.some((ur) => {
      const roleWithPerms = ur.role as {
        permissions?: Array<{ scope: 'ALL' | 'BRANCH' | 'SELF'; permission: { key: string } }>;
      };
      return !Array.isArray(roleWithPerms.permissions);
    });
    const cachedRolePermissions = needsRolePermissionsLookup
      ? await getCachedRolePermissionsMap(this.prisma)
      : null;

    for (const ur of user.roles) {
      const roleWithPerms = ur.role as {
        id?: string;
        permissions?: Array<{ scope: 'ALL' | 'BRANCH' | 'SELF'; permission: { key: string } }>;
      };
      if (Array.isArray(roleWithPerms.permissions)) {
        for (const rp of roleWithPerms.permissions) {
          mergeGrant(rp.permission.key, rp.scope);
        }
      } else if (cachedRolePermissions) {
        const roleId = roleWithPerms.id ?? ur.roleId;
        for (const grant of cachedRolePermissions.get(roleId) ?? []) {
          mergeGrant(grant.key, grant.scope);
        }
      }
    }

    const isSuperAdmin = user.employee?.employeeNo.toUpperCase() === 'ADMIN-001';
    if (isSuperAdmin) {
      const catalogKeys = await getCachedPermissionKeys(this.prisma);
      for (const key of catalogKeys) {
        scopeMap.set(key, 'ALL');
      }
    }
    const permissionScopes = Object.fromEntries(scopeMap);
    const permissions = Object.keys(permissionScopes);
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      avatarPortraitUrl: user.avatarPortraitUrl,
      avatarCropUrl: user.avatarCropUrl,
      passwordHash: user.passwordHash,
      isActive: effectiveIsActive,
      mustChangePassword: user.mustChangePassword,
      passwordChangedAt: user.passwordChangedAt ?? null,
      roles,
      permissions,
      permissionScopes,
      branchAssignments: user.employee?.branchAssignments ?? [],
      primaryBranchId: user.employee?.primaryBranchId ?? null,
      employeeId: user.employee?.id ?? null,
      employeeWorkStatus: effectiveWorkStatus,
      employeeExitDate: user.employee?.exitDate ?? null,
      isSuperAdmin,
    };
  }

  private async requireAccount(id: string): Promise<AccountUser> {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: ACCOUNT_INCLUDE,
    });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  private normalizeAccountInput(
    dto:
      | Pick<CreateUserAccountDto, 'username' | 'email' | 'phone' | 'fullName'>
      | UpdateUserAccountDto,
  ) {
    const data: { username?: string; email?: string; phone?: string | null; fullName?: string } =
      {};
    if (dto.username !== undefined) data.username = dto.username.trim().toLowerCase();
    if (dto.email !== undefined) data.email = dto.email.trim().toLowerCase();
    if (dto.fullName !== undefined) data.fullName = dto.fullName.trim();
    if (dto.phone !== undefined) {
      const phone = dto.phone.trim();
      if (!phone) data.phone = null;
      else {
        const normalized = normalizeVietnamesePhone(phone);
        if (!normalized) throw new BadRequestException('Invalid Vietnamese phone number');
        data.phone = normalized;
      }
    }
    return data;
  }

  private async assertIdentifiersAvailable(
    data: { username?: string; email?: string; phone?: string | null },
    excludedId?: string,
  ) {
    const [username, email, phone] = await Promise.all([
      data.username
        ? this.prisma.user.findFirst({
            where: { username: data.username, id: { not: excludedId } },
            select: { id: true },
          })
        : null,
      data.email
        ? this.prisma.user.findFirst({
            where: { email: { equals: data.email, mode: 'insensitive' }, id: { not: excludedId } },
            select: { id: true },
          })
        : null,
      data.phone
        ? this.prisma.user.findFirst({
            where: { phone: data.phone, id: { not: excludedId } },
            select: { id: true },
          })
        : null,
    ]);
    if (username) throw new BadRequestException('Username already used by another account');
    if (email) throw new BadRequestException('Email already used by another account');
    if (phone) throw new BadRequestException('Phone already used by another account');
  }

  private async requireRoles(roleIds: string[]) {
    const uniqueRoleIds = [...new Set(roleIds)];
    const roles = await this.prisma.role.findMany({
      where: { id: { in: uniqueRoleIds } },
      select: { id: true, code: true, name: true },
    });
    if (roles.length !== uniqueRoleIds.length)
      throw new BadRequestException('One or more roles were not found');
    return roles;
  }

  private async ensureSuperAdminRemains(account: AccountUser) {
    if (!account.isActive || account.employee?.employeeNo.toUpperCase() !== 'ADMIN-001') return;
    const activeAdmins = await this.prisma.user.count({
      where: { deletedAt: null, isActive: true, employee: { is: { employeeNo: 'ADMIN-001' } } },
    });
    if (activeAdmins <= 1)
      throw new BadRequestException('The last active store admin cannot be changed');
  }

  private async revokeActiveSessions(userId: string) {
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return count;
  }

  private toAccount(user: AccountUser) {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      phone: user.phone,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      isActive: user.isActive,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      employee: user.employee,
      roles: user.roles.map(({ role }) => role),
    };
  }

  private auditSnapshot(user: AccountUser) {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      phone: user.phone,
      fullName: user.fullName,
      isActive: user.isActive,
      roles: user.roles.map(({ role }) => role.code),
    };
  }
}
