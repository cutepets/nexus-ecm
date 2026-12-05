import { ConflictException } from '@nestjs/common';
import { Prisma } from '@nexus/database';
import { AuditService } from '../../../core/audit/audit.service';
import { CryptoService } from '../../../core/crypto/crypto.service';
import { NotificationService } from '../../../core/notification/notification.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { GoogleDriveStorageProvider } from '../../../core/storage/google-drive-storage.provider';
import { StorageCleanupService } from '../../../core/storage/storage-cleanup.service';
import { StorageService } from '../../../core/storage/storage.service';
import { AttendanceService } from '../../attendance/attendance.service';
import { FaceService } from '../../attendance/face.service';
import { ScheduleResolverService } from '../../attendance/schedule-resolver.service';
import { SchedulesService } from '../../attendance/schedules.service';
import { WorkRosterService } from '../../attendance/work-roster.service';
import { LeaveService } from '../../leave/leave.service';
import { SettingsService } from '../../settings/settings.service';
import { CompensationService } from '../compensation/compensation.service';
import { PayrollSettingsService } from '../settings/payroll-settings.service';
import { PayslipSyncService } from './payslip-sync.service';

const auditCtx = { actorId: 'user-admin', ip: '127.0.0.1', ua: 'jest' };

function makePayslipSyncMock() {
  return {
    payrollMonthFromDate: jest.fn((date: Date | string) =>
      typeof date === 'string'
        ? date.slice(0, 7)
        : date.toISOString().slice(0, 7),
    ),
    payrollMonthsInRange: jest.fn((start: Date, end: Date) => {
      const s = start.toISOString().slice(0, 7);
      const e = end.toISOString().slice(0, 7);
      return s === e ? [s] : [s, e];
    }),
    ensureDraft: jest.fn().mockResolvedValue({
      created: true,
      payslipId: 'ps-1',
      markedDirty: true,
    }),
    markNeedsRecalc: jest.fn().mockResolvedValue(1),
    markAllDraftsDirty: jest.fn().mockResolvedValue(3),
    markDraftsForEmployees: jest.fn().mockResolvedValue(1),
    markDraftsFromMonth: jest.fn().mockResolvedValue(1),
    assertPayrollMonthEditableForEmployees: jest
      .fn()
      .mockResolvedValue(undefined),
    assertPayrollMonthsEditableForEmployees: jest
      .fn()
      .mockResolvedValue(undefined),
  };
}

describe('Phase 3 Chặng 2b event hooks & edit-lock integration', () => {
  it('LeaveService.decide blocks 409 when payslip month is locked, and marks cross-month drafts after commit', async () => {
    const payslipSync = makePayslipSyncMock();
    const tx = {
      leaveRequest: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      leaveType: {
        findUnique: jest.fn().mockResolvedValue({ id: 'lt-1', defaultQuota: 0 }),
      },
      leaveRequestEvent: { create: jest.fn().mockResolvedValue({ id: 'e1' }) },
    };
    const requestRow = {
      id: 'leave-1',
      employeeId: 'emp-1',
      leaveTypeId: 'lt-1',
      status: 'PENDING',
      startDate: new Date('2026-11-30T00:00:00.000Z'),
      endDate: new Date('2026-12-02T00:00:00.000Z'),
      evidencePhotoUrls: [],
      leaveType: { id: 'lt-1', name: 'Nghỉ phép năm', requiresDoc: false },
      employee: { id: 'emp-1', fullName: 'Nguyễn A', employeeNo: 'NV01' },
      events: [],
    };
    const prisma = {
      leaveRequest: {
        findUnique: jest.fn().mockResolvedValue(requestRow),
        findFirst: jest.fn().mockResolvedValue({ ...requestRow, status: 'APPROVED' }),
      },
      $transaction: jest.fn((fn: (c: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const service = new LeaveService(
      prisma as unknown as PrismaService,
      { presignedDownload: jest.fn() } as unknown as StorageService,
      { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      {
        notifyEmployee: jest.fn().mockResolvedValue(undefined),
        notifyPermission: jest.fn().mockResolvedValue(undefined),
      } as unknown as NotificationService,
      payslipSync as unknown as PayslipSyncService,
    );

    // 1. Locked payslip blocks approval with 409
    payslipSync.assertPayrollMonthsEditableForEmployees.mockRejectedValueOnce(
      new ConflictException('Phiếu lương tháng 2026-11 đã chốt'),
    );
    await expect(
      service.decide('leave-1', { decision: 'APPROVED' }, 'user-admin', auditCtx),
    ).rejects.toThrow(ConflictException);
    expect(tx.leaveRequest.updateMany).not.toHaveBeenCalled();

    // 2. Open payslip succeeds & marks both 2026-11 and 2026-12 dirty (resilient to sync error)
    payslipSync.markNeedsRecalc.mockRejectedValueOnce(new Error('sync error'));
    const updated = await service.decide(
      'leave-1',
      { decision: 'APPROVED' },
      'user-admin',
      auditCtx,
    );
    expect(updated.status).toBe('APPROVED');
    expect(payslipSync.markNeedsRecalc).toHaveBeenCalledWith(
      ['emp-1'],
      ['2026-11', '2026-12'],
      'leave:approved',
    );
  });

  it('WorkRosterService.bulkDelete collects affected employees BEFORE deleteMany and marks their DRAFTs dirty', async () => {
    const payslipSync = makePayslipSyncMock();
    const callOrder: string[] = [];
    const tx = {
      employeeDailySchedule: {
        findMany: jest.fn(async () => {
          callOrder.push('findMany');
          return [
            { employeeId: 'emp-1', workDate: new Date('2026-12-05T00:00:00.000Z') },
            { employeeId: 'emp-2', workDate: new Date('2026-12-06T00:00:00.000Z') },
          ];
        }),
        deleteMany: jest.fn(async () => {
          callOrder.push('deleteMany');
          return { count: 2 };
        }),
      },
    };
    const prisma = {
      $transaction: jest.fn((fn: (c: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const service = new WorkRosterService(
      prisma as unknown as PrismaService,
      { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      {} as unknown as StorageService,
      payslipSync as unknown as PayslipSyncService,
    );

    const res = await service.bulkDelete(
      { branchId: 'branch-1', workDates: ['2026-12-05', '2026-12-06'] },
      auditCtx,
    );

    expect(res).toEqual({ deleted: 2, days: 2 });
    expect(callOrder).toEqual(['findMany', 'deleteMany']);
    expect(payslipSync.markNeedsRecalc).toHaveBeenCalledWith(
      ['emp-1', 'emp-2'],
      ['2026-12'],
      'work-roster:bulk-delete',
    );
  });

  it('SchedulesService.setOverride and removeOverride mark affected employee month dirty', async () => {
    const payslipSync = makePayslipSyncMock();
    const prisma = {
      employee: { findFirst: jest.fn().mockResolvedValue({ id: 'emp-1' }) },
      workSchedule: { findUnique: jest.fn().mockResolvedValue({ id: 'sch-1' }) },
      employeeScheduleOverride: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({
            id: 'ov-1',
            employeeId: 'emp-1',
            workDate: new Date('2026-12-10T00:00:00.000Z'),
          }),
        upsert: jest.fn().mockResolvedValue({ id: 'ov-1', employeeId: 'emp-1' }),
        delete: jest.fn().mockResolvedValue({ id: 'ov-1' }),
      },
    };
    const service = new SchedulesService(
      prisma as unknown as PrismaService,
      { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      {} as unknown as ScheduleResolverService,
      payslipSync as unknown as PayslipSyncService,
    );

    await service.setOverride(
      { employeeId: 'emp-1', workDate: '2026-12-10', workScheduleId: 'sch-1' },
      auditCtx,
    );
    expect(payslipSync.markNeedsRecalc).toHaveBeenCalledWith(
      ['emp-1'],
      ['2026-12'],
      'schedules:set-override',
    );

    await service.removeOverride('ov-1', auditCtx);
    expect(payslipSync.markNeedsRecalc).toHaveBeenCalledWith(
      ['emp-1'],
      ['2026-12'],
      'schedules:remove-override',
    );
  });

  it('CompensationService.update marks DRAFTs from min(old, new).effectiveFrom onwards', async () => {
    const payslipSync = makePayslipSyncMock();
    const beforeRow = {
      id: 'comp-1',
      employeeId: 'emp-1',
      effectiveFrom: new Date('2026-11-15T00:00:00.000Z'),
      hourlyRate: new Prisma.Decimal(23000),
      hoursPerWorkUnit: new Prisma.Decimal(5),
      seniorityAllowance: new Prisma.Decimal(100000),
      responsibilityAllowance: new Prisma.Decimal(0),
      salesBonusRate: new Prisma.Decimal(0),
      spaBonusRate: new Prisma.Decimal(0),
      socialInsuranceApplies: false,
      socialInsuranceSalary: new Prisma.Decimal(0),
      note: null,
      createdBy: 'user-admin',
      createdAt: new Date(),
    };
    const afterRow = {
      ...beforeRow,
      effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
      hourlyRate: new Prisma.Decimal(25000),
    };
    const prisma = {
      employeeCompensation: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce(beforeRow)
          .mockResolvedValueOnce(null),
        update: jest.fn().mockResolvedValue(afterRow),
      },
    };
    const service = new CompensationService(
      prisma as unknown as PrismaService,
      { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      payslipSync as unknown as PayslipSyncService,
    );

    await service.update(
      'comp-1',
      { effectiveFrom: '2026-12-01', hourlyRate: 25000 },
      auditCtx,
    );

    expect(payslipSync.markDraftsFromMonth).toHaveBeenCalledWith(
      ['emp-1'],
      '2026-11',
      'compensation:update',
    );
  });

  it('PayrollSettingsService.update and SettingsService.updatePayroll mark all DRAFTs dirty', async () => {
    const payslipSync = makePayslipSyncMock();
    const settingsRow = {
      id: 'default',
      weekdayOtMultiplier: new Prisma.Decimal(1.5),
      weekendOtMultiplier: new Prisma.Decimal(2),
      holidayOtMultiplier: new Prisma.Decimal(3),
      defaultHoursPerWorkUnit: new Prisma.Decimal(5),
      roundingUnit: 1000,
      roundingMode: 'NEAREST',
      socialInsuranceRate: new Prisma.Decimal(10.5),
      probationRate: new Prisma.Decimal(80),
      probationAppliesToAllowances: true,
      fullTimeAllowedOffDays: 2,
      fullTimeAttendanceBonus: new Prisma.Decimal(200000),
      fullTimeMinShiftRatioForAttendanceDay: new Prisma.Decimal(0.5),
      partTimeStandardHoursPerDay: new Prisma.Decimal(4),
      partTimeAttendanceBonus: new Prisma.Decimal(100000),
      noWeekendOffCondition: true,
      approvedLeaveOnScheduledWeekendLosesBonus: true,
      updatedBy: 'user-admin',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const payrollSettingsService = new PayrollSettingsService(
      {
        payrollSettings: {
          upsert: jest.fn().mockResolvedValue(settingsRow),
          update: jest.fn().mockResolvedValue(settingsRow),
        },
      } as unknown as PrismaService,
      { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      payslipSync as unknown as PayslipSyncService,
    );

    await payrollSettingsService.update({ probationRate: 85 }, auditCtx);
    expect(payslipSync.markAllDraftsDirty).toHaveBeenCalledWith(
      'payroll-settings:update',
    );

    const companySettingRow = {
      id: 'default',
      payrollMode: 'MONTHLY',
      workUnitMode: 'HOURLY',
      payrollCutoffDay: 25,
      timesheetStartDay: 26,
      timesheetEndDay: 25,
      latePenaltyPerMinute: new Prisma.Decimal(2000),
      missingPunchPenalty: new Prisma.Decimal(50000),
      overtimeTriggerMinutes: 30,
      overtimeMultiplier: new Prisma.Decimal(1.5),
    };
    const settingsService = new SettingsService(
      {
        companySetting: {
          upsert: jest.fn().mockResolvedValue(companySettingRow),
          findUniqueOrThrow: jest.fn().mockResolvedValue(companySettingRow),
          update: jest.fn().mockResolvedValue(companySettingRow),
        },
      } as unknown as PrismaService,
      { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      {} as unknown as StorageService,
      {} as unknown as CryptoService,
      {} as unknown as GoogleDriveStorageProvider,
      {} as unknown as StorageCleanupService,
      payslipSync as unknown as PayslipSyncService,
    );

    await settingsService.updatePayroll({ latePenaltyPerMinute: 3000 }, auditCtx);
    expect(payslipSync.markAllDraftsDirty).toHaveBeenCalledWith(
      'company-settings:update-payroll',
    );
  });

  it('AttendanceService.updateSession blocks 409 when payslip is locked and marks dirty after commit when open', async () => {
    const payslipSync = makePayslipSyncMock();
    const sessionRow = {
      id: 'sess-1',
      attendanceId: 'att-1',
      checkInAt: new Date('2026-12-04T01:00:00.000Z'),
      checkOutAt: new Date('2026-12-04T09:00:00.000Z'),
      checkInLocationId: null,
      checkOutLocationId: null,
      attendance: {
        employeeId: 'emp-1',
        workDate: new Date('2026-12-04T00:00:00.000Z'),
      },
    };
    const tx = {
      attendanceSession: {
        update: jest.fn().mockResolvedValue(sessionRow),
        findMany: jest.fn().mockResolvedValue([sessionRow]),
      },
      attendance: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          employeeId: 'emp-1',
          workDate: new Date('2026-12-04T00:00:00.000Z'),
          manualWorkScheduleId: null,
        }),
        update: jest.fn().mockResolvedValue({ id: 'att-1' }),
      },
    };
    const prisma = {
      attendanceSession: {
        findFirst: jest.fn().mockResolvedValue(sessionRow),
      },
      companySetting: {
        findUnique: jest.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' }),
      },
      $transaction: jest.fn((fn: (c: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const service = new AttendanceService(
      prisma as unknown as PrismaService,
      {} as unknown as StorageService,
      { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      {} as unknown as FaceService,
      { resolve: jest.fn().mockResolvedValue(null) } as unknown as ScheduleResolverService,
      {} as unknown as WorkRosterService,
      {} as unknown as NotificationService,
      payslipSync as unknown as PayslipSyncService,
    );

    // 1. Blocked when payslip is locked
    payslipSync.assertPayrollMonthEditableForEmployees.mockRejectedValueOnce(
      new ConflictException('Phiếu lương tháng 2026-12 đã chốt xác nhận công'),
    );
    await expect(
      service.updateSession(
        'att-1',
        'sess-1',
        { checkOutAt: '2026-12-04T10:00:00.000Z' },
        auditCtx,
      ),
    ).rejects.toThrow(ConflictException);
    expect(tx.attendanceSession.update).not.toHaveBeenCalled();

    // 2. Open payslip succeeds & triggers markNeedsRecalc
    await service.updateSession(
      'att-1',
      'sess-1',
      { checkOutAt: '2026-12-04T10:00:00.000Z' },
      auditCtx,
    );
    expect(payslipSync.markNeedsRecalc).toHaveBeenCalledWith(
      ['emp-1'],
      ['2026-12'],
      'attendance:update-session',
    );
  });
});
