import { vi } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { NotificationService } from '../../core/notification/notification.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { StorageService } from '../../core/storage/storage.service';
import { PayslipSyncService } from '../payroll/payslips/payslip-sync.service';
import { LeaveService } from './leave.service';

describe('LeaveService', () => {
  function createService() {
    const tx = {
      leaveBalance: {
        upsert: vi.fn().mockResolvedValue({ id: 'bal-1', allocated: 12, used: 0 }),
      },
      leaveRequest: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({
          id: 'req-1',
          employeeId: 'emp-1',
          leaveTypeId: 'lt-annual',
          startDate: new Date('2026-12-10T00:00:00.000Z'),
          endDate: new Date('2026-12-10T00:00:00.000Z'),
          reason: 'Nghỉ việc gia đình',
          evidencePhotoUrls: [],
          status: 'PENDING',
          leaveType: { id: 'lt-annual', name: 'Nghỉ phép năm', requiresDoc: false },
          employee: { id: 'emp-1', fullName: 'Nguyễn Văn A', employeeNo: 'EMP-001' },
          events: [],
        }),
      },
      leaveRequestEvent: {
        create: vi.fn().mockResolvedValue({ id: 'evt-1' }),
      },
    };

    const prisma = {
      leaveType: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'lt-sick', name: 'Nghỉ ốm', defaultQuota: 0, requiresDoc: true },
          { id: 'lt-annual', name: 'Nghỉ phép năm', defaultQuota: 12, requiresDoc: false },
          { id: 'lt-personal', name: 'Nghỉ việc riêng', defaultQuota: 0, requiresDoc: false },
        ]),
        findUnique: vi.fn(),
      },
      employee: {
        findFirst: vi.fn().mockResolvedValue({ id: 'emp-1', fullName: 'Nguyễn Văn A' }),
      },
      leaveRequest: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      leaveBalance: {
        upsert: vi.fn().mockResolvedValue({ id: 'bal-1', allocated: 12, used: 0 }),
      },
      $transaction: vi.fn((fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    };

    const storage = {
      buildKey: vi.fn(),
      presignedUpload: vi.fn(),
      presignedDownload: vi.fn((k: string) => Promise.resolve(`https://cdn.local/${k}`)),
      putBase64Image: vi.fn(),
    };
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const notify = {
      notifyEmployee: vi.fn().mockResolvedValue(undefined),
      notifyPermission: vi.fn().mockResolvedValue(undefined),
    };

    const service = new LeaveService(
      prisma as unknown as PrismaService,
      storage as unknown as StorageService,
      audit as unknown as AuditService,
      notify as unknown as NotificationService,
    );

    return { service, prisma, storage, notify, audit };
  }

  it('lists active Vietnamese leave types ordered by sortOrder then name ascending', async () => {
    const { service, prisma } = createService();

    const types = await service.listTypes();

    expect(prisma.leaveType.findMany).toHaveBeenCalledWith({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    expect(types.map((t) => t.name)).toEqual(['Nghỉ ốm', 'Nghỉ phép năm', 'Nghỉ việc riêng']);
  });

  it('sends Vietnamese submission notification using the standardized leave type name', async () => {
    const { service, prisma, notify } = createService();
    prisma.leaveType.findUnique.mockResolvedValue({
      id: 'lt-annual',
      name: 'Nghỉ phép năm',
      defaultQuota: 12,
      requiresDoc: false,
    });
    prisma.leaveRequest.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'req-1',
      employeeId: 'emp-1',
      leaveTypeId: 'lt-annual',
      evidencePhotoUrls: [],
      leaveType: { id: 'lt-annual', name: 'Nghỉ phép năm', requiresDoc: false },
    });

    await service.create(
      {
        employeeId: 'emp-1',
        leaveTypeId: 'lt-annual',
        startDate: '2026-12-10',
        endDate: '2026-12-10',
        reason: 'Nghỉ phép năm',
        evidencePhotos: ['data:image/jpeg;base64,/9j/4AAQ'],
      },
      { actorId: 'user-1' },
    );

    expect(notify.notifyEmployee).toHaveBeenCalledWith('emp-1', {
      type: 'LEAVE_SUBMITTED',
      title: 'Đã gửi đơn xin phép',
      body: 'Đơn Nghỉ phép năm của bạn đang được xử lý',
      data: {
        requestId: 'req-1',
        actionUrl: '/dashboard/phe-duyet?leaveId=req-1',
      },
    });
    expect(notify.notifyPermission).toHaveBeenCalledWith(
      'leave:approve',
      expect.objectContaining({
        title: 'Có đơn xin phép mới',
        body: 'Nguyễn Văn A gửi đơn Nghỉ phép năm cần phê duyệt',
        data: expect.objectContaining({
          requestId: 'req-1',
          employeeId: 'emp-1',
          actionUrl: '/dashboard/phe-duyet?leaveId=req-1',
        }),
      }),
      'user-1',
    );
  });

  it('requires supporting documentation for Nghỉ ốm', async () => {
    const { service, prisma } = createService();
    prisma.leaveType.findUnique.mockResolvedValue({
      id: 'lt-sick',
      name: 'Nghỉ ốm',
      defaultQuota: 0,
      requiresDoc: true,
    });

    await expect(
      service.create(
        {
          employeeId: 'emp-1',
          leaveTypeId: 'lt-sick',
          startDate: '2026-12-10',
          endDate: '2026-12-10',
          reason: 'Bị cảm cúm',
        },
        { actorId: 'user-1' },
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'Bắt buộc đính kèm ít nhất 1 ảnh minh chứng hoặc tài liệu cho đơn xin nghỉ phép',
      ),
    );
  });

  it('blocks create, update, decide, deletePending, and remove with 409 when TimesheetPeriod is LOCKED', async () => {
    const { prisma, storage, audit, notify } = createService();
    const prismaWithLocks = {
      ...prisma,
      timesheetPeriod: {
        findMany: vi.fn().mockResolvedValue([
          {
            startDate: new Date('2027-09-01T00:00:00.000Z'),
            endDate: new Date('2027-09-30T00:00:00.000Z'),
          },
        ]),
      },
      leaveRequest: {
        ...prisma.leaveRequest,
        findFirst: vi.fn().mockResolvedValue({
          id: 'req-lock',
          employeeId: 'emp-1',
          leaveTypeId: 'lt-annual',
          startDate: new Date('2027-09-10T00:00:00.000Z'),
          endDate: new Date('2027-09-10T00:00:00.000Z'),
          reason: 'Locked leave',
          status: 'PENDING',
          evidencePhotoUrls: [],
          employee: { id: 'emp-1', fullName: 'Nguyễn Văn A', employeeNo: 'EMP-001' },
          leaveType: { id: 'lt-annual', name: 'Nghỉ phép năm', requiresDoc: false },
        }),
        findUnique: vi.fn().mockResolvedValue({
          id: 'req-lock',
          employeeId: 'emp-1',
          leaveTypeId: 'lt-annual',
          startDate: new Date('2027-09-10T00:00:00.000Z'),
          endDate: new Date('2027-09-10T00:00:00.000Z'),
          reason: 'Locked leave',
          status: 'PENDING',
          evidencePhotoUrls: [],
          employee: { id: 'emp-1', fullName: 'Nguyễn Văn A', employeeNo: 'EMP-001' },
          leaveType: { id: 'lt-annual', name: 'Nghỉ phép năm', requiresDoc: false },
        }),
      },
    };
    prisma.leaveType.findUnique.mockResolvedValue({
      id: 'lt-annual',
      name: 'Nghỉ phép năm',
      defaultQuota: 12,
      requiresDoc: false,
    });
    const service = new LeaveService(
      prismaWithLocks as unknown as PrismaService,
      storage as unknown as StorageService,
      audit as unknown as AuditService,
      notify as unknown as NotificationService,
    );

    await expect(
      service.create(
        {
          employeeId: 'emp-1',
          leaveTypeId: 'lt-annual',
          startDate: '2027-09-10',
          endDate: '2027-09-10',
          reason: 'Locked month',
        },
        { actorId: 'user-1' },
      ),
    ).rejects.toThrow(ConflictException);
    await expect(
      service.update('req-lock', 'emp-1', { reason: 'Updated' }, { actorId: 'user-1' }),
    ).rejects.toThrow(ConflictException);
    await expect(
      service.decide('req-lock', { decision: 'REJECTED', comment: 'No' }, 'user-mgr', {
        actorId: 'user-mgr',
      }),
    ).rejects.toThrow(ConflictException);
    await expect(service.deletePending('req-lock', { actorId: 'user-mgr' })).rejects.toThrow(
      ConflictException,
    );
    await expect(service.remove('req-lock', 'emp-1', { actorId: 'user-1' })).rejects.toThrow(
      ConflictException,
    );
  });

  it('blocks leave mutations with 409 when Payslip is locked and throws 409 when withdrawing APPROVED leave', async () => {
    const { prisma, storage, audit, notify } = createService();
    const payslipSync = {
      payrollMonthsInRange: vi.fn().mockReturnValue(['2027-10']),
      assertPayrollMonthsEditableForEmployees: vi
        .fn()
        .mockRejectedValue(new ConflictException('Phiếu lương đã chốt')),
      markNeedsRecalc: vi.fn(),
    };
    prisma.leaveType.findUnique.mockResolvedValue({
      id: 'lt-annual',
      name: 'Nghỉ phép năm',
      defaultQuota: 12,
      requiresDoc: false,
    });
    const prismaWithApproved = {
      ...prisma,
      leaveRequest: {
        ...prisma.leaveRequest,
        findFirst: vi.fn().mockResolvedValue({
          id: 'req-appr',
          employeeId: 'emp-1',
          leaveTypeId: 'lt-annual',
          startDate: new Date('2027-10-10T00:00:00.000Z'),
          endDate: new Date('2027-10-10T00:00:00.000Z'),
          status: 'APPROVED',
        }),
      },
    };
    const service = new LeaveService(
      prismaWithApproved as unknown as PrismaService,
      storage as unknown as StorageService,
      audit as unknown as AuditService,
      notify as unknown as NotificationService,
      payslipSync as unknown as PayslipSyncService,
    );

    await expect(
      service.create(
        {
          employeeId: 'emp-1',
          leaveTypeId: 'lt-annual',
          startDate: '2027-10-10',
          endDate: '2027-10-10',
          reason: 'Payslip locked',
        },
        { actorId: 'user-1' },
      ),
    ).rejects.toThrow(ConflictException);
    await expect(service.remove('req-appr', 'emp-1', { actorId: 'user-1' })).rejects.toThrow(
      ConflictException,
    );
  });

  it('reopens both APPROVED and REJECTED leave requests via CANCEL_APPROVAL and only restores balance when previously APPROVED', async () => {
    const { prisma, storage, audit, notify } = createService();
    let currentStatus: 'APPROVED' | 'REJECTED' | 'PENDING' = 'APPROVED';
    const balanceUpdate = vi.fn().mockResolvedValue({});
    const tx = {
      leaveType: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'lt-annual',
          name: 'Nghỉ phép năm',
          defaultQuota: 12,
          requiresDoc: false,
        }),
      },
      leaveBalance: {
        findUnique: vi.fn().mockResolvedValue({ id: 'bal-1', allocated: 12, used: 1 }),
        update: balanceUpdate,
      },
      leaveRequest: {
        updateMany: vi.fn().mockImplementation(async ({ data }) => {
          currentStatus = data.status;
          return { count: 1 };
        }),
      },
      leaveRequestEvent: {
        create: vi.fn().mockResolvedValue({ id: 'evt-reopen' }),
      },
    };
    const makeRecord = () => ({
      id: 'req-reopen',
      employeeId: 'emp-1',
      leaveTypeId: 'lt-annual',
      startDate: new Date('2026-12-10T00:00:00.000Z'),
      endDate: new Date('2026-12-10T00:00:00.000Z'),
      reason: 'Nghỉ phép năm',
      status: currentStatus,
      evidencePhotoUrls: [],
      employee: { id: 'emp-1', fullName: 'Nguyễn Văn A', employeeNo: 'EMP-001' },
      leaveType: { id: 'lt-annual', name: 'Nghỉ phép năm', requiresDoc: false },
      events: [],
    });
    const customPrisma = {
      ...prisma,
      leaveRequest: {
        findUnique: vi.fn().mockImplementation(async () => makeRecord()),
        findFirst: vi.fn().mockImplementation(async () => makeRecord()),
      },
      $transaction: vi.fn((fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const service = new LeaveService(
      customPrisma as unknown as PrismaService,
      storage as unknown as StorageService,
      audit as unknown as AuditService,
      notify as unknown as NotificationService,
    );

    const fromApproved = await service.decide(
      'req-reopen',
      { decision: 'CANCEL_APPROVAL', comment: 'Duyệt lại từ Đã duyệt' },
      'user-mgr',
      { actorId: 'user-mgr' },
    );
    expect(fromApproved.status).toBe('PENDING');
    expect(balanceUpdate).toHaveBeenCalledTimes(1);

    currentStatus = 'REJECTED';
    balanceUpdate.mockClear();

    const fromRejected = await service.decide(
      'req-reopen',
      { decision: 'CANCEL_APPROVAL', comment: 'Duyệt lại từ Từ chối' },
      'user-mgr',
      { actorId: 'user-mgr' },
    );
    expect(fromRejected.status).toBe('PENDING');
    expect(balanceUpdate).not.toHaveBeenCalled();
  });
});
