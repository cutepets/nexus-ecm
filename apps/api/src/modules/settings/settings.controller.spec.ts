import { vi } from 'vitest';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Response } from 'express';
import { RequestUser } from '../../common/decorators/current-user.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import {
  UpdateAttendancePolicyDto,
  UpdatePayrollSettingDto,
  UpdateStorageSettingDto,
} from './dto/company-setting.dto';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

function makeExecutionContext(
  handler: (...args: unknown[]) => unknown,
  user?: RequestUser,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => SettingsController,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('SettingsController.completeGoogleDriveOAuth', () => {
  const originalWebUrl = process.env.WEB_URL;

  afterEach(() => {
    if (originalWebUrl === undefined) {
      delete process.env.WEB_URL;
    } else {
      process.env.WEB_URL = originalWebUrl;
    }
  });

  it('redirects to /dashboard/cai-dat with success when OAuth completes', async () => {
    process.env.WEB_URL = 'https://app.example.com///';
    const settingsService = {
      completeGoogleDriveOAuth: vi.fn().mockResolvedValue(undefined),
    };
    const redirect = vi.fn();
    const response = { redirect } as unknown as Response;

    const controller = new SettingsController(settingsService as unknown as SettingsService);
    await controller.completeGoogleDriveOAuth('state-1', 'code-1', '', response);

    expect(settingsService.completeGoogleDriveOAuth).toHaveBeenCalledWith('state-1', 'code-1');
    expect(redirect).toHaveBeenCalledWith(
      'https://app.example.com/dashboard/cai-dat?section=storage&drive_oauth=success',
    );
  });

  it('redirects to /dashboard/cai-dat with error when OAuth callback receives an error', async () => {
    delete process.env.WEB_URL;
    const settingsService = {
      completeGoogleDriveOAuth: vi.fn(),
    };
    const redirect = vi.fn();
    const response = { redirect } as unknown as Response;

    const controller = new SettingsController(settingsService as unknown as SettingsService);
    await controller.completeGoogleDriveOAuth('state-1', '', 'access_denied', response);

    expect(settingsService.completeGoogleDriveOAuth).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(
      'http://localhost:3100/dashboard/cai-dat?section=storage&drive_oauth=error',
    );
  });

  it('redirects to /dashboard/cai-dat with error when completing OAuth throws', async () => {
    process.env.WEB_URL = 'http://localhost:3100/';
    const settingsService = {
      completeGoogleDriveOAuth: vi.fn().mockRejectedValue(new Error('invalid_state')),
    };
    const redirect = vi.fn();
    const response = { redirect } as unknown as Response;

    const controller = new SettingsController(settingsService as unknown as SettingsService);
    await controller.completeGoogleDriveOAuth('bad-state', 'code-1', '', response);

    expect(redirect).toHaveBeenCalledWith(
      'http://localhost:3100/dashboard/cai-dat?section=storage&drive_oauth=error',
    );
  });
});

describe('SettingsController RBAC & Phase 1 scope enforcement', () => {
  const reflector = new Reflector();
  const guard = new PermissionsGuard(reflector);

  function createHarness() {
    const service = {
      getCompany: vi.fn().mockResolvedValue({ id: 'default' }),
      updateCompany: vi.fn().mockResolvedValue({ id: 'default' }),
      getStorageSettings: vi.fn().mockResolvedValue({ auditRetentionDays: 90 }),
      updateStorageSettings: vi.fn().mockResolvedValue({ auditRetentionDays: 30 }),
      cleanupOrphanStorage: vi.fn().mockResolvedValue({ queued: 0 }),
      bulkDeleteOperationalData: vi.fn().mockResolvedValue({ attendance: 0 }),
      createBranch: vi.fn().mockResolvedValue({ id: 'b1' }),
      updateBranch: vi.fn().mockResolvedValue({ id: 'b1' }),
      reorderBranches: vi.fn().mockResolvedValue([]),
      removeBranch: vi.fn().mockResolvedValue({ success: true }),
      getAttendancePolicy: vi.fn().mockResolvedValue({ auditRetentionDays: 90 }),
      updateAttendancePolicy: vi.fn().mockResolvedValue({ auditRetentionDays: 90 }),
      getPayroll: vi.fn().mockResolvedValue({ workUnitMode: 'DAILY' }),
      updatePayroll: vi.fn().mockResolvedValue({ workUnitMode: 'HOURLY' }),
      getIntegration: vi.fn().mockResolvedValue({ integrationApiEnabled: false }),
      updateIntegration: vi.fn().mockResolvedValue({ integrationApiEnabled: true }),
    };
    const controller = new SettingsController(service as unknown as SettingsService);
    return { controller, service };
  }

  const branchPayrollUser: RequestUser = {
    id: 'mgr-1',
    email: 'mgr@demo.local',
    roles: ['manager'],
    permissions: [
      'payroll:read',
      'payroll:update',
      'company:read',
      'company:update',
      'storage:read',
      'storage:update',
      'archive:update',
      'attendance-policy:read',
      'attendance-policy:update',
      'integration:read',
      'integration:update',
      'branch:create',
      'branch:update',
      'branch:delete',
    ],
    permissionScopes: {
      'payroll:read': 'BRANCH',
      'payroll:update': 'BRANCH',
      'company:read': 'BRANCH',
      'company:update': 'BRANCH',
      'storage:read': 'BRANCH',
      'storage:update': 'BRANCH',
      'archive:update': 'BRANCH',
      'attendance-policy:read': 'BRANCH',
      'attendance-policy:update': 'BRANCH',
      'integration:read': 'BRANCH',
      'integration:update': 'BRANCH',
      'branch:create': 'BRANCH',
      'branch:update': 'BRANCH',
      'branch:delete': 'BRANCH',
    },
    isSuperAdmin: false,
  };

  const selfPayrollUser: RequestUser = {
    id: 'emp-1',
    email: 'emp@demo.local',
    roles: ['employee'],
    permissions: ['payroll:read', 'payroll:update'],
    permissionScopes: {
      'payroll:read': 'SELF',
      'payroll:update': 'SELF',
    },
    isSuperAdmin: false,
  };

  const hrAllUser: RequestUser = {
    id: 'hr-1',
    email: 'hr@demo.local',
    roles: ['hr'],
    permissions: ['payroll:read', 'payroll:update'],
    permissionScopes: {
      'payroll:read': 'ALL',
      'payroll:update': 'ALL',
    },
    isSuperAdmin: false,
  };

  const superAdminUser: RequestUser = {
    id: 'sa-1',
    email: 'owner@demo.local',
    roles: ['custom-owner'],
    permissions: [],
    isSuperAdmin: true,
  };

  it('blocks BRANCH and SELF scopes on GET/PUT /settings/payroll and allows ALL/superAdmin', async () => {
    const { controller, service } = createHarness();

    expect(() => controller.getPayroll(branchPayrollUser)).toThrow(ForbiddenException);
    expect(() => controller.updatePayroll({ workUnitMode: 'HOURLY' }, branchPayrollUser)).toThrow(
      ForbiddenException,
    );
    expect(() => controller.getPayroll(selfPayrollUser)).toThrow(ForbiddenException);
    expect(() => controller.updatePayroll({ workUnitMode: 'HOURLY' }, selfPayrollUser)).toThrow(
      ForbiddenException,
    );
    expect(service.getPayroll).not.toHaveBeenCalled();
    expect(service.updatePayroll).not.toHaveBeenCalled();

    await controller.getPayroll(hrAllUser);
    await controller.updatePayroll({ latePenaltyPerMinute: 2000 }, hrAllUser);
    await controller.getPayroll(superAdminUser);
    await controller.updatePayroll({ missingPunchPenalty: 50000 }, superAdminUser);

    expect(service.getPayroll).toHaveBeenCalledTimes(2);
    expect(service.updatePayroll).toHaveBeenCalledTimes(2);
  });

  it('blocks non-ALL scopes across company-wide settings endpoints', () => {
    const { controller } = createHarness();

    expect(() => controller.getCompany(branchPayrollUser)).toThrow(ForbiddenException);
    expect(() => controller.updateCompany({ companyName: 'X' }, branchPayrollUser)).toThrow(
      ForbiddenException,
    );
    expect(() => controller.getStorageSettings(branchPayrollUser)).toThrow(ForbiddenException);
    expect(() =>
      controller.updateStorageSettings({ auditRetentionDays: 30 }, branchPayrollUser),
    ).toThrow(ForbiddenException);
    expect(() =>
      controller.cleanupOrphanStorage({ currentPassword: 'pw' }, branchPayrollUser),
    ).toThrow(ForbiddenException);
    expect(() =>
      controller.bulkDeleteOperationalData(
        { fromDate: '2026-01-01', toDate: '2026-01-02', attendance: true, currentPassword: 'pw' },
        branchPayrollUser,
      ),
    ).toThrow(ForbiddenException);
    expect(() =>
      controller.createBranch(
        { code: 'B1', name: 'Branch 1', latitude: 21, longitude: 105 },
        branchPayrollUser,
      ),
    ).toThrow(ForbiddenException);
    expect(() => controller.updateBranch('b1', { name: 'X' }, branchPayrollUser)).toThrow(
      ForbiddenException,
    );
    expect(() => controller.reorderBranches({ branchIds: ['b1'] }, branchPayrollUser)).toThrow(
      ForbiddenException,
    );
    expect(() =>
      controller.removeBranch('b1', { currentPassword: 'pw' }, branchPayrollUser),
    ).toThrow(ForbiddenException);
    expect(() => controller.getAttendancePolicy(branchPayrollUser)).toThrow(ForbiddenException);
    expect(() =>
      controller.updateAttendancePolicy({ livenessMode: 'NONE' }, branchPayrollUser),
    ).toThrow(ForbiddenException);
    expect(() => controller.getIntegration(branchPayrollUser)).toThrow(ForbiddenException);
    expect(() =>
      controller.updateIntegration({ integrationApiEnabled: true }, branchPayrollUser),
    ).toThrow(ForbiddenException);
  });

  it('enforces archive:update on bulk-delete and forwards isSuperAdmin to privileged actions', async () => {
    const { controller, service } = createHarness();

    const storageOnlyAdmin: RequestUser = {
      id: 'admin-no-archive',
      email: 'admin2@demo.local',
      roles: ['admin'],
      permissions: ['storage:update'],
      permissionScopes: { 'storage:update': 'ALL' },
      isSuperAdmin: false,
    };

    expect(() =>
      guard.canActivate(
        makeExecutionContext(
          SettingsController.prototype.bulkDeleteOperationalData as never,
          storageOnlyAdmin,
        ),
      ),
    ).toThrow(ForbiddenException);

    expect(
      guard.canActivate(
        makeExecutionContext(
          SettingsController.prototype.bulkDeleteOperationalData as never,
          superAdminUser,
        ),
      ),
    ).toBe(true);

    await controller.bulkDeleteOperationalData(
      { fromDate: '2026-01-01', toDate: '2026-01-02', attendance: true, currentPassword: 'pw' },
      superAdminUser,
    );
    await controller.cleanupOrphanStorage({ currentPassword: 'pw' }, superAdminUser);
    await controller.removeBranch('b1', { currentPassword: 'pw' }, superAdminUser);

    expect(service.bulkDeleteOperationalData).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ actorId: 'sa-1', isSuperAdmin: true }),
    );
    expect(service.cleanupOrphanStorage).toHaveBeenCalledWith(
      'pw',
      expect.objectContaining({ actorId: 'sa-1', isSuperAdmin: true }),
    );
    expect(service.removeBranch).toHaveBeenCalledWith(
      'b1',
      'pw',
      expect.objectContaining({ actorId: 'sa-1', isSuperAdmin: true }),
    );
  });

  it('validates partial DTOs when 5 dead payroll fields or auditRetentionDays are omitted and enforces min 7 days', async () => {
    const payrollDto = plainToInstance(UpdatePayrollSettingDto, {
      workUnitMode: 'HOURLY',
      latePenaltyPerMinute: 1500,
      missingPunchPenalty: 50000,
      overtimeTriggerMinutes: 30,
    });
    expect(await validate(payrollDto)).toHaveLength(0);

    const attendancePolicyDto = plainToInstance(UpdateAttendancePolicyDto, {
      livenessMode: 'RANDOM',
      faceRecognitionEnabled: true,
    });
    expect(await validate(attendancePolicyDto)).toHaveLength(0);

    const invalidPolicyRetention = plainToInstance(UpdateAttendancePolicyDto, {
      auditRetentionDays: 6,
    });
    expect((await validate(invalidPolicyRetention)).length).toBeGreaterThan(0);

    const validStorageRetention = plainToInstance(UpdateStorageSettingDto, {
      auditRetentionDays: 7,
    });
    expect(await validate(validStorageRetention)).toHaveLength(0);

    const invalidStorageRetention = plainToInstance(UpdateStorageSettingDto, {
      auditRetentionDays: 3,
    });
    expect((await validate(invalidStorageRetention)).length).toBeGreaterThan(0);
  });
});

describe('SettingsService privileged admin / isSuperAdmin checks', () => {
  function createService() {
    const prisma = {
      user: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    const service = new SettingsService(
      prisma as never,
      { record: vi.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, prisma };
  }

  it('rejects non-admin roles before password verification on bulk-delete, orphan cleanup, and branch removal', async () => {
    const { service, prisma } = createService();

    await expect(
      service.cleanupOrphanStorage('pw', {
        actorId: 'hr-1',
        actorRoles: ['hr'],
        isSuperAdmin: false,
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.bulkDeleteOperationalData(
        { fromDate: '2026-01-01', toDate: '2026-01-02', attendance: true, currentPassword: 'pw' },
        { actorId: 'hr-1', actorRoles: ['hr'], isSuperAdmin: false },
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.removeBranch('b1', 'pw', {
        actorId: 'hr-1',
        actorRoles: ['hr'],
        isSuperAdmin: false,
      }),
    ).rejects.toThrow(ForbiddenException);

    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('accepts isSuperAdmin and case-insensitive ADMIN role into password verification', async () => {
    const { service, prisma } = createService();

    await expect(
      service.cleanupOrphanStorage('pw', { actorId: 'sa-1', actorRoles: [], isSuperAdmin: true }),
    ).rejects.toThrow('Mật khẩu xác nhận không đúng.');
    await expect(
      service.bulkDeleteOperationalData(
        { fromDate: '2026-01-01', toDate: '2026-01-02', attendance: true, currentPassword: 'pw' },
        { actorId: 'admin-1', actorRoles: ['ADMIN'], isSuperAdmin: false },
      ),
    ).rejects.toThrow('Mật khẩu xác nhận không đúng.');
    await expect(
      service.removeBranch('b1', 'pw', { actorId: 'sa-1', actorRoles: [], isSuperAdmin: true }),
    ).rejects.toThrow('Mật khẩu xác nhận không đúng');

    expect(prisma.user.findFirst).toHaveBeenCalledTimes(3);
  });
});
