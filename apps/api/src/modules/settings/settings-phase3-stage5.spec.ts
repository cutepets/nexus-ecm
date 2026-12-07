import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import * as argon2 from 'argon2';
import { Prisma } from '@nexus/database';
import type { Request } from 'express';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import { AuditService } from '../../core/audit/audit.service';
import { NotificationService } from '../../core/notification/notification.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { StorageService } from '../../core/storage/storage.service';
import { AttendanceService } from '../attendance/attendance.service';
import { LeaveService } from '../leave/leave.service';
import { UpdateIpSecuritySettingsDto } from '../security/dto/ip-security.dto';
import { GeoIpCountryService } from '../security/geoip-country.service';
import { IpSecurityService } from '../security/ip-security.service';
import { SecurityController } from '../security/security.controller';
import { ConfigBackupService } from './config-backup.service';
import { UpdateAttendancePolicyDto } from './dto/company-setting.dto';
import { UpdateTimesheetCutoffSettingsDto } from './dto/settings-phase2.dto';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

function makeUser(overrides?: Partial<RequestUser>): RequestUser {
  return {
    id: 'user-admin',
    email: 'admin@nexus.local',
    roles: ['admin'],
    permissions: [
      'security:read',
      'security:update',
      'attendance-policy:read',
      'attendance-policy:update',
      'payroll:read',
      'payroll:update',
      'archive:update',
    ],
    permissionScopes: {
      'security:read': 'ALL',
      'security:update': 'ALL',
      'attendance-policy:read': 'ALL',
      'attendance-policy:update': 'ALL',
      'payroll:read': 'ALL',
      'payroll:update': 'ALL',
      'archive:update': 'ALL',
    },
    isSuperAdmin: true,
    employeeId: 'emp-admin',
    branchAssignments: [],
    ...overrides,
  };
}

describe('Settings Phase 3 — Stage 5/6: IP Thresholds, GeoIP Status, Incident Threshold & Retroactive Approval Window', () => {
  const savedEnv = {
    GEOIP_COUNTRY_FILTER_ENABLED: process.env.GEOIP_COUNTRY_FILTER_ENABLED,
    GEOIP_COUNTRY_DB_PATH: process.env.GEOIP_COUNTRY_DB_PATH,
  };

  afterEach(() => {
    if (savedEnv.GEOIP_COUNTRY_FILTER_ENABLED === undefined) {
      delete process.env.GEOIP_COUNTRY_FILTER_ENABLED;
    } else {
      process.env.GEOIP_COUNTRY_FILTER_ENABLED = savedEnv.GEOIP_COUNTRY_FILTER_ENABLED;
    }
    if (savedEnv.GEOIP_COUNTRY_DB_PATH === undefined) {
      delete process.env.GEOIP_COUNTRY_DB_PATH;
    } else {
      process.env.GEOIP_COUNTRY_DB_PATH = savedEnv.GEOIP_COUNTRY_DB_PATH;
    }
  });

  // =========================================================================
  // 1. IP Security Thresholds & GeoIP Status (?section=ip-security)
  // =========================================================================

  describe('IpSecurityService + GeoIpCountryService + SecurityController', () => {
    function createIpHarness() {
      let settingsRow = {
        id: 'default',
        autoUnblockMinutes: 60,
        allowlistOnly: false,
        maxFailedAttempts: 5,
        failureWindowMinutes: 60,
        updatedAt: new Date('2026-12-05T08:00:00.000Z'),
      };
      const controls = new Map<
        string,
        {
          ipAddress: string;
          failedAttempts: number;
          failureWindowStartedAt: Date | null;
          blockedAt: Date | null;
          expiresAt: Date | null;
          isPermanent: boolean;
          reason: string | null;
        }
      >();

      const prisma = {
        ipSecuritySettings: {
          findUnique: jest.fn(async () => ({ ...settingsRow })),
          upsert: jest.fn(
            async (args: {
              create?: Partial<typeof settingsRow>;
              update?: Partial<typeof settingsRow>;
            }) => {
              if (args.update && Object.keys(args.update).length > 0) {
                settingsRow = {
                  ...settingsRow,
                  ...args.update,
                  updatedAt: new Date(),
                };
              }
              return { ...settingsRow };
            },
          ),
        },
        ipAllowlistEntry: {
          findMany: jest.fn(async () => []),
        },
        loginIpControl: {
          findUnique: jest.fn(
            async (args: { where: { ipAddress: string } }) =>
              controls.get(args.where.ipAddress) ?? null,
          ),
          upsert: jest.fn(
            async (args: {
              where: { ipAddress: string };
              create: Record<string, unknown>;
              update: Record<string, unknown>;
            }) => {
              const existing = controls.get(args.where.ipAddress);
              const next = existing
                ? { ...existing, ...args.update }
                : {
                    ipAddress: args.where.ipAddress,
                    failedAttempts: 0,
                    failureWindowStartedAt: null,
                    blockedAt: null,
                    expiresAt: null,
                    isPermanent: false,
                    reason: null,
                    ...args.create,
                  };
              controls.set(args.where.ipAddress, next as never);
              return next;
            },
          ),
        },
        $transaction: jest.fn(
          async (fn: (tx: unknown) => Promise<unknown>) =>
            fn({
              $queryRaw: jest.fn(async () => [{ lock_result: '' }]),
              loginIpControl: prisma.loginIpControl,
            }),
        ),
      };

      const audit = { record: jest.fn(async () => undefined) };
      const geoIp = new GeoIpCountryService();
      const service = new IpSecurityService(
        prisma as unknown as PrismaService,
        audit as unknown as AuditService,
        geoIp,
      );
      const controller = new SecurityController(service);

      return {
        prisma,
        audit,
        geoIp,
        service,
        controller,
        controls,
        getSettingsRow: () => settingsRow,
      };
    }

    it('returns safe defaults (5 attempts / 60 min) and read-only GeoIP status without leaking internal paths', async () => {
      delete process.env.GEOIP_COUNTRY_FILTER_ENABLED;
      process.env.GEOIP_COUNTRY_DB_PATH = '/secret/internal/GeoLite2-Country.mmdb';
      const { controller } = createIpHarness();
      const admin = makeUser();

      const res = await controller.getIpSettings(admin);
      expect(res).toEqual({
        autoUnblockMinutes: 60,
        allowlistOnly: false,
        maxFailedAttempts: 5,
        failureWindowMinutes: 60,
        geoIp: {
          enabled: false,
          allowedCountries: ['VN'],
          databaseReady: false,
          source: 'ENV',
        },
      });
      expect(JSON.stringify(res)).not.toContain('GeoLite2');
      expect(JSON.stringify(res)).not.toContain('/secret/internal');
    });

    it('reflects enabled GeoIP env flag cleanly', async () => {
      process.env.GEOIP_COUNTRY_FILTER_ENABLED = 'true';
      const { geoIp, service } = createIpHarness();
      (geoIp as unknown as { reader: unknown }).reader = { get: () => undefined };

      const res = await service.getSettings();
      expect(res.geoIp).toEqual({
        enabled: true,
        allowedCountries: ['VN'],
        databaseReady: true,
        source: 'ENV',
      });
    });

    it('validates DTO & service bounds: rejects maxFailedAttempts < 3 or > 50 and failureWindowMinutes < 5 or > 1440', async () => {
      const invalidAttemptsLow = plainToInstance(UpdateIpSecuritySettingsDto, {
        maxFailedAttempts: 2,
      });
      expect((await validate(invalidAttemptsLow)).length).toBeGreaterThan(0);

      const invalidAttemptsHigh = plainToInstance(UpdateIpSecuritySettingsDto, {
        maxFailedAttempts: 51,
      });
      expect((await validate(invalidAttemptsHigh)).length).toBeGreaterThan(0);

      const invalidWindowLow = plainToInstance(UpdateIpSecuritySettingsDto, {
        failureWindowMinutes: 4,
      });
      expect((await validate(invalidWindowLow)).length).toBeGreaterThan(0);

      const invalidWindowHigh = plainToInstance(UpdateIpSecuritySettingsDto, {
        failureWindowMinutes: 1441,
      });
      expect((await validate(invalidWindowHigh)).length).toBeGreaterThan(0);

      const validPartial = plainToInstance(UpdateIpSecuritySettingsDto, {
        maxFailedAttempts: 3,
        failureWindowMinutes: 15,
      });
      expect(await validate(validPartial)).toHaveLength(0);

      const { service } = createIpHarness();
      await expect(
        service.updateSettings({ maxFailedAttempts: 2 }, 'admin-1'),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.updateSettings({ failureWindowMinutes: 4 }, 'admin-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('supports partial update via PUT /security/ip-settings, writes AuditLog, and enforces ALL scope', async () => {
      const { controller, audit } = createIpHarness();
      const admin = makeUser();
      const branchUser = makeUser({
        isSuperAdmin: false,
        roles: ['manager'],
        permissionScopes: {
          'security:read': 'BRANCH',
          'security:update': 'BRANCH',
        },
      });
      const fakeReq = { ip: '203.0.113.10' } as unknown as Request;

      expect(() => controller.getIpSettings(branchUser)).toThrow(ForbiddenException);
      expect(() =>
        controller.updateIpSettings({ maxFailedAttempts: 4 }, branchUser, fakeReq),
      ).toThrow(ForbiddenException);

      const updated = await controller.updateIpSettings(
        { maxFailedAttempts: 3, failureWindowMinutes: 15 },
        admin,
        fakeReq,
      );
      expect(updated.maxFailedAttempts).toBe(3);
      expect(updated.failureWindowMinutes).toBe(15);
      expect(updated.autoUnblockMinutes).toBe(60);
      expect(updated.allowlistOnly).toBe(false);
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          entity: 'IpSecuritySettings',
          entityId: 'default',
          after: expect.objectContaining({
            maxFailedAttempts: 3,
            failureWindowMinutes: 15,
          }),
        }),
      );

      // No-op update does not emit duplicate audit entry
      audit.record.mockClear();
      const unchanged = await controller.updateIpSettings(
        { maxFailedAttempts: 3, failureWindowMinutes: 15 },
        admin,
        fakeReq,
      );
      expect(unchanged.maxFailedAttempts).toBe(3);
      expect(audit.record).not.toHaveBeenCalled();
    });

    it('dynamically blocks IP on exact maxFailedAttempts within failureWindowMinutes and resets after window expires', async () => {
      const { service, controls } = createIpHarness();
      await service.updateSettings(
        { maxFailedAttempts: 3, failureWindowMinutes: 15, autoUnblockMinutes: 30 },
        'admin-1',
      );

      const testIp = '198.51.100.77';
      expect(await service.recordFailedLogin(testIp)).toBe(false);
      expect(controls.get(testIp)?.failedAttempts).toBe(1);
      expect(controls.get(testIp)?.blockedAt).toBeNull();

      expect(await service.recordFailedLogin(testIp)).toBe(false);
      expect(controls.get(testIp)?.failedAttempts).toBe(2);
      expect(controls.get(testIp)?.blockedAt).toBeNull();

      // 3rd attempt hits configured threshold = 3 -> blocked!
      expect(await service.recordFailedLogin(testIp)).toBe(true);
      expect(controls.get(testIp)?.failedAttempts).toBe(3);
      expect(controls.get(testIp)?.reason).toBe('AUTO_LOGIN_FAILURES');
      expect(controls.get(testIp)?.blockedAt).toBeInstanceOf(Date);

      // Test window expiration (16 minutes ago > 15 min window resets counter to 1)
      const secondIp = '198.51.100.88';
      controls.set(secondIp, {
        ipAddress: secondIp,
        failedAttempts: 2,
        failureWindowStartedAt: new Date(Date.now() - 16 * 60_000),
        blockedAt: null,
        expiresAt: null,
        isPermanent: false,
        reason: null,
      });
      expect(await service.recordFailedLogin(secondIp)).toBe(false);
      expect(controls.get(secondIp)?.failedAttempts).toBe(1);
      expect(controls.get(secondIp)?.blockedAt).toBeNull();
    });
  });

  // =========================================================================
  // 2. Timesheet Cutoff & Attendance Policy Sync
  // =========================================================================

  describe('SettingsService + SettingsController (timesheet-cutoff & attendance-policy sync)', () => {
    function createSettingsHarness() {
      let companyRow: Record<string, unknown> = {
        id: 'default',
        companyName: 'Nexus ECM',
        timezone: 'Asia/Ho_Chi_Minh',
        requireGps: true,
        livenessMode: 'RANDOM',
        faceDuplicateThreshold: 0.43,
        faceRecognitionEnabled: true,
        attendanceMovementSensitivity: 2,
        attendancePhotoEnhancementEnabled: false,
        auditRetentionDays: 90,
        rosterAutoGenerateEnabled: true,
        rosterGenerationDay: 20,
        timesheetCutoffDay: 2,
        timesheetCutoffTarget: 'NEXT_MONTH',
        timesheetRemindEnabled: true,
        timesheetRemindDaysBefore: 2,
        timesheetOverdueRemindEnabled: true,
        attendanceIncidentThreshold: 3,
        retroactiveApprovalMaxDays: 0,
        updatedAt: new Date('2026-12-05T08:00:00.000Z'),
      };

      const prisma = {
        companySetting: {
          findUnique: jest.fn(async () => ({ ...companyRow })),
          upsert: jest.fn(async () => ({ ...companyRow })),
          update: jest.fn(async (args: { data: Record<string, unknown> }) => {
            companyRow = {
              ...companyRow,
              ...args.data,
              updatedAt: new Date(),
            };
            return { ...companyRow };
          }),
        },
        $queryRaw: jest.fn(async () => [
          {
            requireGps: companyRow.requireGps,
            livenessMode: companyRow.livenessMode,
            faceDuplicateThreshold: companyRow.faceDuplicateThreshold,
            faceRecognitionEnabled: companyRow.faceRecognitionEnabled,
            attendanceMovementSensitivity: companyRow.attendanceMovementSensitivity,
            attendancePhotoEnhancementEnabled:
              companyRow.attendancePhotoEnhancementEnabled,
            auditRetentionDays: companyRow.auditRetentionDays,
            rosterAutoGenerateEnabled: companyRow.rosterAutoGenerateEnabled,
            rosterGenerationDay: companyRow.rosterGenerationDay,
            attendanceIncidentThreshold: companyRow.attendanceIncidentThreshold,
            retroactiveApprovalMaxDays: companyRow.retroactiveApprovalMaxDays,
          },
        ]),
        $executeRaw: jest.fn(async () => 1),
        $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
          fn({
            companySetting: prisma.companySetting,
            $executeRaw: prisma.$executeRaw,
          }),
        ),
      };

      const audit = { record: jest.fn(async () => undefined) };
      const service = new SettingsService(
        prisma as unknown as PrismaService,
        audit as unknown as AuditService,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      const controller = new SettingsController(service);
      return { service, controller, audit };
    }

    it('validates bounds on both UpdateTimesheetCutoffSettingsDto and UpdateAttendancePolicyDto', async () => {
      for (const DtoCls of [
        UpdateTimesheetCutoffSettingsDto,
        UpdateAttendancePolicyDto,
      ]) {
        expect(
          (await validate(plainToInstance(DtoCls, { attendanceIncidentThreshold: 0 })))
            .length,
        ).toBeGreaterThan(0);
        expect(
          (await validate(plainToInstance(DtoCls, { attendanceIncidentThreshold: 21 })))
            .length,
        ).toBeGreaterThan(0);
        expect(
          (await validate(plainToInstance(DtoCls, { retroactiveApprovalMaxDays: -1 })))
            .length,
        ).toBeGreaterThan(0);
        expect(
          (await validate(plainToInstance(DtoCls, { retroactiveApprovalMaxDays: 366 })))
            .length,
        ).toBeGreaterThan(0);
        expect(
          await validate(
            plainToInstance(DtoCls, {
              attendanceIncidentThreshold: 5,
              retroactiveApprovalMaxDays: 7,
            }),
          ),
        ).toHaveLength(0);
      }
    });

    it('synchronizes attendanceIncidentThreshold & retroactiveApprovalMaxDays across /settings/timesheet-cutoff and /settings/attendance-policy', async () => {
      const { controller, audit } = createSettingsHarness();
      const admin = makeUser();

      const initialCutoff = await controller.getTimesheetCutoff(admin);
      expect(initialCutoff.attendanceIncidentThreshold).toBe(3);
      expect(initialCutoff.retroactiveApprovalMaxDays).toBe(0);

      const initialPolicy = await controller.getAttendancePolicy(admin);
      expect(initialPolicy.attendanceIncidentThreshold).toBe(3);
      expect(initialPolicy.retroactiveApprovalMaxDays).toBe(0);

      // Update via /settings/timesheet-cutoff
      const updatedCutoff = await controller.updateTimesheetCutoff(
        { attendanceIncidentThreshold: 5, retroactiveApprovalMaxDays: 7 },
        admin,
      );
      expect(updatedCutoff.attendanceIncidentThreshold).toBe(5);
      expect(updatedCutoff.retroactiveApprovalMaxDays).toBe(7);

      // Immediately reflected on /settings/attendance-policy
      const policyAfterCutoff = await controller.getAttendancePolicy(admin);
      expect(policyAfterCutoff.attendanceIncidentThreshold).toBe(5);
      expect(policyAfterCutoff.retroactiveApprovalMaxDays).toBe(7);

      // Update via /settings/attendance-policy
      const updatedPolicy = await controller.updateAttendancePolicy(
        { attendanceIncidentThreshold: 2, retroactiveApprovalMaxDays: 3 },
        admin,
      );
      expect(updatedPolicy.attendanceIncidentThreshold).toBe(2);
      expect(updatedPolicy.retroactiveApprovalMaxDays).toBe(3);

      // Immediately reflected on /settings/timesheet-cutoff
      const cutoffAfterPolicy = await controller.getTimesheetCutoff(admin);
      expect(cutoffAfterPolicy.attendanceIncidentThreshold).toBe(2);
      expect(cutoffAfterPolicy.retroactiveApprovalMaxDays).toBe(3);

      expect(audit.record).toHaveBeenCalledTimes(2);
    });

    it('rejects out-of-range values directly in SettingsService methods', async () => {
      const { service } = createSettingsHarness();
      await expect(
        service.updateTimesheetCutoff(
          { attendanceIncidentThreshold: 0 },
          { actorId: 'admin-1' },
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.updateTimesheetCutoff(
          { retroactiveApprovalMaxDays: 400 },
          { actorId: 'admin-1' },
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.updateAttendancePolicy(
          { attendanceIncidentThreshold: 25 },
          { actorId: 'admin-1' },
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.updateAttendancePolicy(
          { retroactiveApprovalMaxDays: -5 },
          { actorId: 'admin-1' },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // =========================================================================
  // 3. AttendanceService & LeaveService Dynamic Enforcement
  // =========================================================================

  describe('AttendanceService & LeaveService dynamic incident threshold and retroactive approval limit', () => {
    function createAttendanceAndLeaveHarness() {
      const companySetting = {
        id: 'default',
        timezone: 'Asia/Ho_Chi_Minh',
        faceRecognitionEnabled: true,
        livenessMode: 'NONE',
        faceDuplicateThreshold: 0.43,
        overtimeTriggerMinutes: 15,
        auditRetentionDays: 90,
        attendanceIncidentThreshold: 3,
        retroactiveApprovalMaxDays: 0,
      };

      const counters = new Map<string, Record<string, unknown>>();
      const keyFor = (employeeId: string, workDate: Date, incidentType: string) =>
        `${employeeId}::${workDate.toISOString().slice(0, 10)}::${incidentType}`;

      const employee = {
        id: 'emp-1',
        employeeNo: 'NV001',
        fullName: 'Nguyễn Văn A',
        primaryBranchId: 'branch-1',
        primaryBranch: { id: 'branch-1', name: 'Chi nhánh A' },
      };

      const prisma = {
        companySetting: {
          findUnique: jest.fn(async () => ({ ...companySetting })),
        },
        timesheetPeriod: {
          findMany: jest.fn(async () => []),
        },
        payslip: {
          findFirst: jest.fn(async () => null),
        },
        employee: {
          findFirst: jest.fn(async () => employee),
          findUnique: jest.fn(async () => employee),
        },
        branch: {
          findFirst: jest.fn(async () => ({
            id: 'branch-1',
            name: 'Chi nhánh A',
            isActive: true,
            locations: [
              {
                id: 'loc-1',
                name: 'Điểm A',
                branchId: 'branch-1',
                isActive: true,
                branch: { id: 'branch-1', name: 'Chi nhánh A' },
              },
            ],
          })),
        },
        branchLocation: {
          findFirst: jest.fn(async () => ({
            id: 'loc-1',
            name: 'Điểm A',
            branchId: 'branch-1',
            isActive: true,
            branch: { id: 'branch-1', name: 'Chi nhánh A' },
          })),
          findMany: jest.fn(async () => [
            {
              id: 'loc-1',
              name: 'Điểm A',
              branchId: 'branch-1',
              isActive: true,
              branch: { id: 'branch-1', name: 'Chi nhánh A' },
            },
          ]),
        },
        workSchedule: {
          findUnique: jest.fn(async () => ({
            id: 'sched-1',
            name: 'Ca Sáng',
            startTime: '08:00',
            endTime: '17:00',
            secondStartTime: null,
            secondEndTime: null,
          })),
        },
        employeeDailySchedule: {
          findFirst: jest.fn(async () => null),
          findUnique: jest.fn(async () => null),
        },
        employeeWorkScheduleAssignment: {
          findFirst: jest.fn(async () => null),
        },
        attendance: {
          findUnique: jest.fn(async () => null),
          findFirst: jest.fn(async () => null),
          upsert: jest.fn(async (args: { create: Record<string, unknown> }) => ({
            id: 'att-1',
            ...args.create,
          })),
        },
        attendanceIncidentCounter: {
          findUnique: jest.fn(
            async (args: {
              where: {
                employeeId_workDate_incidentType: {
                  employeeId: string;
                  workDate: Date;
                  incidentType: string;
                };
              };
            }) => {
              const k = args.where.employeeId_workDate_incidentType;
              return counters.get(keyFor(k.employeeId, k.workDate, k.incidentType)) ?? null;
            },
          ),
          upsert: jest.fn(
            async (args: {
              where: {
                employeeId_workDate_incidentType: {
                  employeeId: string;
                  workDate: Date;
                  incidentType: string;
                };
              };
              create: Record<string, unknown>;
              update: Record<string, unknown>;
            }) => {
              const k = args.where.employeeId_workDate_incidentType;
              const mapKey = keyFor(k.employeeId, k.workDate, k.incidentType);
              const existing = counters.get(mapKey);
              const next = existing
                ? { ...existing, ...args.update }
                : { id: `cnt-${counters.size + 1}`, ...args.create };
              counters.set(mapKey, next);
              return next;
            },
          ),
          findMany: jest.fn(async () => Array.from(counters.values())),
        },
        attendanceCorrectionRequest: {
          findFirst: jest.fn(async () => null),
          create: jest.fn(async (args: { data: Record<string, unknown> }) => ({
            id: `corr-${Math.random().toString(36).slice(2, 8)}`,
            ...args.data,
            status: 'PENDING',
            employee,
            branch: { id: 'branch-1', name: 'Chi nhánh A' },
            secondBranch: null,
            workSchedule: {
              id: 'sched-1',
              name: 'Ca Sáng',
              startTime: '08:00',
              endTime: '17:00',
              secondStartTime: null,
              secondEndTime: null,
            },
            attendance: null,
            reviewedBy: null,
            history: [],
            createdAt: new Date(),
            updatedAt: new Date(),
          })),
        },
        attendanceCorrectionHistory: {
          create: jest.fn(async () => ({ id: 'hist-1' })),
        },
        leaveType: {
          findUnique: jest.fn(async () => ({
            id: 'lt-annual',
            name: 'Nghỉ phép năm',
            defaultQuota: 12,
            requiresDoc: false,
            isActive: true,
          })),
        },
        leaveRequest: {
          findFirst: jest.fn(async () => null),
          create: jest.fn(async (args: { data: Record<string, unknown> }) => ({
            id: 'leave-1',
            ...args.data,
            status: 'PENDING',
            employee,
            leaveType: { id: 'lt-annual', name: 'Nghỉ phép năm', requiresDoc: false },
            events: [],
          })),
        },
        leaveBalance: {
          upsert: jest.fn(async () => ({ id: 'bal-1', allocated: 12, used: 0 })),
        },
        leaveRequestEvent: {
          create: jest.fn(async () => ({ id: 'evt-1' })),
        },
        $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
          fn({
            leaveBalance: prisma.leaveBalance,
            leaveRequest: prisma.leaveRequest,
            leaveRequestEvent: prisma.leaveRequestEvent,
          }),
        ),
      };

      const storage = {
        presignedDownload: jest.fn(async (k: string) => `https://cdn.local/${k}`),
        putBase64Image: jest.fn(async () => 'uploaded/key.jpg'),
      };
      const audit = { record: jest.fn(async () => undefined) };
      const notifications = {
        notifyEmployee: jest.fn(async () => undefined),
        notifyPermission: jest.fn(async () => undefined),
      };

      const face = {
        loadEmbeddings: jest.fn(async () => [[1, 0, 0, 0]]),
      };
      const scheduleResolver = {
        resolve: jest.fn(async () => ({
          workSchedule: {
            id: 'sched-1',
            name: 'Ca Sáng',
            startTime: '08:00',
            endTime: '17:00',
            secondStartTime: null,
            secondEndTime: null,
          },
        })),
      };
      const workRoster = {};

      const attendanceService = new AttendanceService(
        prisma as unknown as ConstructorParameters<typeof AttendanceService>[0],
        storage as unknown as ConstructorParameters<typeof AttendanceService>[1],
        audit as unknown as ConstructorParameters<typeof AttendanceService>[2],
        face as unknown as ConstructorParameters<typeof AttendanceService>[3],
        scheduleResolver as unknown as ConstructorParameters<typeof AttendanceService>[4],
        workRoster as unknown as ConstructorParameters<typeof AttendanceService>[5],
        notifications as unknown as ConstructorParameters<typeof AttendanceService>[6],
      );

      const leaveService = new LeaveService(
        prisma as unknown as PrismaService,
        storage as unknown as StorageService,
        audit as unknown as AuditService,
        notifications as unknown as NotificationService,
      );

      return { companySetting, prisma, attendanceService, leaveService };
    }

    it('suggests work approval request on attempt #2 when attendanceIncidentThreshold = 2', async () => {
      const { companySetting, attendanceService } =
        createAttendanceAndLeaveHarness();
      companySetting.attendanceIncidentThreshold = 2;

      const fixedNow = new Date('2026-12-05T02:00:00.000Z'); // 09:00 VN
      const first = await attendanceService.recordAttendanceIncident(
        'emp-1',
        {
          incidentType: 'GPS_UNAVAILABLE',
          attemptKey: 'try-1',
          errorMessage: 'Không lấy được GPS',
        },
        { now: fixedNow },
      );
      expect(first.threshold).toBe(2);
      expect(first.failureCount).toBe(1);
      expect(first.remainingAttempts).toBe(1);
      expect(first.suggestApprovalRequest).toBe(false);

      const second = await attendanceService.recordAttendanceIncident(
        'emp-1',
        {
          incidentType: 'GPS_UNAVAILABLE',
          attemptKey: 'try-2',
          errorMessage: 'Không lấy được GPS',
        },
        { now: new Date(fixedNow.getTime() + 10_000) },
      );
      expect(second.threshold).toBe(2);
      expect(second.failureCount).toBe(2);
      expect(second.remainingAttempts).toBe(0);
      expect(second.suggestApprovalRequest).toBe(true);
      expect(second.prefill).not.toBeNull();

      const status = await attendanceService.getAttendanceIncidentStatus('emp-1', {
        workDate: '2026-12-05',
      });
      expect(status.threshold).toBe(2);
      expect(status.eligibleIncidentTypes).toEqual(['GPS_UNAVAILABLE']);
    });

    it('enforces retroactiveApprovalMaxDays = 3 for past dates, never blocks future LEAVE, and restores unlimited when set to 0', async () => {
      const { companySetting, prisma, attendanceService, leaveService } =
        createAttendanceAndLeaveHarness();
      companySetting.retroactiveApprovalMaxDays = 3;

      const now = new Date('2026-12-05T03:00:00.000Z'); // 2026-12-05 10:00 VN

      // 2 days ago (2026-12-03) -> ALLOWED
      const twoDaysAgo = await attendanceService.createCorrectionRequest(
        'emp-1',
        {
          requestType: 'MISSED_PUNCH',
          workDate: '2026-12-03',
          workScheduleId: 'sched-1',
          branchId: 'branch-1',
          proposedCheckIn: '2026-12-03T01:00:00.000Z',
          proposedCheckOut: '2026-12-03T10:00:00.000Z',
          reason: 'Quên chấm công ra',
          evidencePhotos: ['data:image/jpeg;base64,img1'],
        },
        { actorId: 'user-emp-1' },
        { now },
      );
      expect(twoDaysAgo.id).toBeDefined();

      // 3 days ago (2026-12-02) -> exact boundary ALLOWED
      const threeDaysAgo = await attendanceService.createCorrectionRequest(
        'emp-1',
        {
          requestType: 'MISSED_PUNCH',
          workDate: '2026-12-02',
          workScheduleId: 'sched-1',
          branchId: 'branch-1',
          proposedCheckIn: '2026-12-02T01:00:00.000Z',
          proposedCheckOut: '2026-12-02T10:00:00.000Z',
          reason: 'Quên chấm công ngày biên',
          evidencePhotos: ['data:image/jpeg;base64,img1'],
        },
        { actorId: 'user-emp-1' },
        { now },
      );
      expect(threeDaysAgo.id).toBeDefined();

      // 5 days ago (2026-11-30) -> BLOCKED (400)
      await expect(
        attendanceService.createCorrectionRequest(
          'emp-1',
          {
            requestType: 'MISSED_PUNCH',
            workDate: '2026-11-30',
            workScheduleId: 'sched-1',
            branchId: 'branch-1',
            proposedCheckIn: '2026-11-30T01:00:00.000Z',
            proposedCheckOut: '2026-11-30T10:00:00.000Z',
            reason: 'Quá hạn gửi đơn chỉnh công',
          },
          { actorId: 'user-emp-1' },
          { now },
        ),
      ).rejects.toThrow(
        new BadRequestException(
          'Đã quá thời hạn cho phép gửi đơn bổ sung/chỉnh công quá khứ (tối đa 3 ngày)',
        ),
      );

      // Admin/HR creating on behalf (bypassRetroactiveLimit = true) for 5 days ago -> ALLOWED
      const onBehalf = await attendanceService.createCorrectionRequest(
        'emp-1',
        {
          requestType: 'MISSED_PUNCH',
          workDate: '2026-11-30',
          workScheduleId: 'sched-1',
          branchId: 'branch-1',
          proposedCheckIn: '2026-11-30T01:00:00.000Z',
          proposedCheckOut: '2026-11-30T10:00:00.000Z',
          reason: 'Admin bổ sung công hộ nhân viên',
          evidencePhotos: ['data:image/jpeg;base64,img1'],
        },
        { actorId: 'user-admin' },
        { bypassRetroactiveLimit: true, now },
      );
      expect(onBehalf.id).toBeDefined();

      // Future LEAVE request (2026-12-10) -> NEVER blocked even when retroactiveApprovalMaxDays = 3
      prisma.leaveRequest.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'leave-future',
          employeeId: 'emp-1',
          leaveTypeId: 'lt-annual',
          startDate: new Date('2026-12-10T00:00:00.000Z'),
          endDate: new Date('2026-12-10T00:00:00.000Z'),
          reason: 'Xin nghỉ phép tương lai',
          evidencePhotoUrls: [],
          status: 'PENDING',
          employee: { id: 'emp-1', fullName: 'Nguyễn Văn A', employeeNo: 'NV001' },
          leaveType: { id: 'lt-annual', name: 'Nghỉ phép năm', requiresDoc: false },
          events: [],
        });
      const futureLeave = await leaveService.create(
        {
          employeeId: 'emp-1',
          leaveTypeId: 'lt-annual',
          startDate: '2026-12-10',
          endDate: '2026-12-10',
          reason: 'Xin nghỉ phép tương lai',
        },
        { actorId: 'user-emp-1' },
        { now },
      );
      expect(futureLeave.id).toBe('leave-future');

      // Past LEAVE request (5 days ago) -> BLOCKED (400)
      await expect(
        leaveService.create(
          {
            employeeId: 'emp-1',
            leaveTypeId: 'lt-annual',
            startDate: '2026-11-30',
            endDate: '2026-11-30',
            reason: 'Xin nghỉ bù quá hạn',
          },
          { actorId: 'user-emp-1' },
          { now },
        ),
      ).rejects.toThrow(BadRequestException);

      // Reset retroactiveApprovalMaxDays = 0 -> 20 days ago (2026-11-15) ALLOWED again
      companySetting.retroactiveApprovalMaxDays = 0;
      const twentyDaysAgo = await attendanceService.createCorrectionRequest(
        'emp-1',
        {
          requestType: 'MISSED_PUNCH',
          workDate: '2026-11-15',
          workScheduleId: 'sched-1',
          branchId: 'branch-1',
          proposedCheckIn: '2026-11-15T01:00:00.000Z',
          proposedCheckOut: '2026-11-15T10:00:00.000Z',
          reason: 'Không giới hạn ngày quá khứ',
          evidencePhotos: ['data:image/jpeg;base64,img1'],
        },
        { actorId: 'user-emp-1' },
        { now },
      );
      expect(twentyDaysAgo.id).toBeDefined();
    });
  });

  // =========================================================================
  // 4. ConfigBackupService Round-Trip & Legacy Bundle Compatibility
  // =========================================================================

  describe('ConfigBackupService sync for Stage 5 fields', () => {
    async function createBackupHarness() {
      const adminPassword = 'AdminStage5!2026';
      const passwordHash = await argon2.hash(adminPassword);

      let companyRow: Record<string, unknown> = {
        id: 'default',
        companyName: 'Nexus ECM',
        taxCode: '0101234567',
        address: 'Hà Nội',
        phone: '0901234567',
        email: 'hr@nexus.vn',
        locale: 'vi-VN',
        timezone: 'Asia/Ho_Chi_Minh',
        currency: 'VND',
        weekStartsOn: 1,
        standardWorkWeekdays: [1, 2, 3, 4, 5, 6],
        weekendDays: [0, 6],
        requireGps: true,
        livenessMode: 'RANDOM',
        faceRecognitionEnabled: true,
        faceDuplicateThreshold: 0.43,
        attendanceMovementSensitivity: 2,
        attendancePhotoEnhancementEnabled: false,
        auditRetentionDays: 90,
        rosterAutoGenerateEnabled: true,
        rosterGenerationDay: 20,
        defaultProbationDays: 20,
        timesheetCutoffDay: 2,
        timesheetCutoffTarget: 'NEXT_MONTH',
        timesheetRemindEnabled: true,
        timesheetRemindDaysBefore: 2,
        timesheetOverdueRemindEnabled: true,
        attendanceIncidentThreshold: 4,
        retroactiveApprovalMaxDays: 7,
        payrollCutoffDay: 25,
        payrollCutoffTarget: 'NEXT_MONTH',
        payrollRemindEnabled: true,
        payrollRemindDaysBefore: 2,
        payrollOverdueRemindEnabled: true,
        payrollEmployeeConfirmDays: 2,
        showCompanyTaxOnPayslip: true,
        payslipFooterNote: null,
        trustedWebOrigins: ['https://chamcong.petshophanoi.com'],
        storageProvider: 'MINIO',
        integrationApiEnabled: false,
        integrationAllowedOrigins: [],
        workUnitMode: 'DAILY',
        overtimeTriggerMinutes: 15,
        latePenaltyPerMinute: new Prisma.Decimal(0),
        missingPunchPenalty: new Prisma.Decimal(0),
      };

      let ipSecurityRow: Record<string, unknown> = {
        id: 'default',
        allowlistOnly: false,
        autoUnblockMinutes: 60,
        maxFailedAttempts: 7,
        failureWindowMinutes: 30,
      };

      const prisma = {
        user: {
          findFirst: jest.fn(async () => ({ passwordHash })),
        },
        companySetting: {
          findUnique: jest.fn(async () => ({ ...companyRow })),
          upsert: jest.fn(async (args: { update?: Record<string, unknown> }) => {
            if (args.update) companyRow = { ...companyRow, ...args.update };
            return { ...companyRow };
          }),
        },
        payrollSettings: {
          findUnique: jest.fn(async () => null),
          upsert: jest.fn(async () => ({ id: 'default' })),
        },
        employmentTypePolicy: {
          findMany: jest.fn(async () => []),
          upsert: jest.fn(async () => ({})),
        },
        companyHoliday: { findMany: jest.fn(async () => []) },
        workSchedule: { findMany: jest.fn(async () => []) },
        leaveType: { findMany: jest.fn(async () => []) },
        rewardPenaltyReason: { findMany: jest.fn(async () => []) },
        securityPolicySettings: {
          findUnique: jest.fn(async () => null),
          upsert: jest.fn(async () => ({})),
        },
        ipSecuritySettings: {
          findUnique: jest.fn(async () => ({ ...ipSecurityRow })),
          upsert: jest.fn(async (args: { update?: Record<string, unknown> }) => {
            if (args.update) ipSecurityRow = { ...ipSecurityRow, ...args.update };
            return { ...ipSecurityRow };
          }),
        },
        ipAllowlistEntry: {
          findMany: jest.fn(async () => []),
          upsert: jest.fn(async () => ({})),
        },
        notificationChannelSettings: { findUnique: jest.fn(async () => null) },
        notificationTemplate: { findMany: jest.fn(async () => []) },
        integrationKpiField: { findMany: jest.fn(async () => []) },
        $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
          fn(prisma),
        ),
      };

      const audit = { record: jest.fn(async () => undefined) };
      const service = new ConfigBackupService(
        prisma as unknown as PrismaService,
        audit as unknown as AuditService,
      );

      return {
        service,
        adminPassword,
        getCompanyRow: () => companyRow,
        getIpSecurityRow: () => ipSecurityRow,
      };
    }

    it('exports Stage 5 fields and achieves zero-diff round-trip preview', async () => {
      const { service } = await createBackupHarness();
      const exported = await service.exportConfig({ actorId: 'admin-1' });

      expect(exported.sections.company?.attendanceIncidentThreshold).toBe(4);
      expect(exported.sections.company?.retroactiveApprovalMaxDays).toBe(7);
      expect(exported.sections.security?.ipSecurity.maxFailedAttempts).toBe(7);
      expect(exported.sections.security?.ipSecurity.failureWindowMinutes).toBe(30);

      const preview = await service.previewImport({
        bundle: exported as unknown as Record<string, unknown>,
      });
      expect(preview.totalChangesCount).toBe(0);
    });

    it('stays backwards-compatible with older bundles missing Stage 5 fields and applies new values when present', async () => {
      const { service, adminPassword, getCompanyRow, getIpSecurityRow } =
        await createBackupHarness();
      const exported = await service.exportConfig({ actorId: 'admin-1' });

      // Simulate legacy Stage 4 bundle omitting the 4 new fields
      const legacyBundle = JSON.parse(JSON.stringify(exported)) as Record<
        string,
        Record<string, Record<string, unknown>>
      >;
      delete legacyBundle.sections.company.attendanceIncidentThreshold;
      delete legacyBundle.sections.company.retroactiveApprovalMaxDays;
      delete (legacyBundle.sections.security.ipSecurity as Record<string, unknown>)
        .maxFailedAttempts;
      delete (legacyBundle.sections.security.ipSecurity as Record<string, unknown>)
        .failureWindowMinutes;

      const legacyPreview = await service.previewImport({
        bundle: legacyBundle,
      });
      expect(legacyPreview.totalChangesCount).toBe(0);

      // Mutate Stage 5 fields in bundle and import
      const updatedBundle = JSON.parse(JSON.stringify(exported)) as typeof exported;
      updatedBundle.sections.company!.attendanceIncidentThreshold = 6;
      updatedBundle.sections.company!.retroactiveApprovalMaxDays = 14;
      updatedBundle.sections.security!.ipSecurity.maxFailedAttempts = 10;
      updatedBundle.sections.security!.ipSecurity.failureWindowMinutes = 45;

      const preview = await service.previewImport({
        bundle: updatedBundle as unknown as Record<string, unknown>,
        sections: ['company', 'security'],
      });
      expect(preview.totalChangesCount).toBe(4);

      await service.importConfig(
        {
          bundle: updatedBundle as unknown as Record<string, unknown>,
          sections: ['company', 'security'],
          adminPassword,
        },
        {
          actorId: 'admin-1',
          actorRoles: ['admin'],
          isSuperAdmin: true,
        },
      );

      expect(getCompanyRow().attendanceIncidentThreshold).toBe(6);
      expect(getCompanyRow().retroactiveApprovalMaxDays).toBe(14);
      expect(getIpSecurityRow().maxFailedAttempts).toBe(10);
      expect(getIpSecurityRow().failureWindowMinutes).toBe(45);

      // Invalid Stage 5 values in bundle rejected with 400
      const invalidBundle = JSON.parse(JSON.stringify(exported)) as typeof exported;
      invalidBundle.sections.security!.ipSecurity.maxFailedAttempts = 2;
      await expect(
        service.previewImport({
          bundle: invalidBundle as unknown as Record<string, unknown>,
          sections: ['security'],
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
