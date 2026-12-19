import { type Mock, vi } from 'vitest';
import { AttendanceService } from './attendance.service';

describe('AttendanceService.createApprovalRequest notifications', () => {
  const workDate = new Date('2026-12-04T00:00:00.000Z');
  let service: AttendanceService;
  let attendance: {
    findUnique: Mock;
    update: Mock;
    create: Mock;
  };
  let attendanceExceptionRequest: {
    findFirst: Mock;
    create: Mock;
    update: Mock;
  };
  let notifyPermission: Mock;
  let auditRecord: Mock;

  const dto = {
    employeeId: 'employee-1',
    workDate: '2026-12-04',
    action: 'REVIEW' as const,
    exceptionType: 'OTHER' as const,
    note: 'Xin xác nhận chấm công',
    evidencePhotos: ['data:image/jpeg;base64,/9j/4AAQ'],
  };

  beforeEach(() => {
    const pendingException = {
      id: 'exc-1',
      employeeId: 'employee-1',
      attendanceId: null,
      workDate,
      status: 'PENDING',
      evidencePhotoUrls: ['att/ev-1.jpg'],
      photoUrl: null,
      payload: { items: [{ type: 'OTHER', decision: 'PENDING' }] },
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    attendance = {
      findUnique: vi.fn().mockResolvedValue(null),
      update: vi.fn(),
      create: vi.fn(),
    };
    attendanceExceptionRequest = {
      findFirst: vi.fn().mockResolvedValue(pendingException),
      create: vi.fn().mockImplementation(async ({ data }) => ({
        ...data,
        id: 'exc-1',
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
      update: vi.fn().mockImplementation(async ({ where, data }) => ({
        ...pendingException,
        ...data,
        id: where.id,
      })),
    };
    notifyPermission = vi.fn().mockResolvedValue(undefined);
    auditRecord = vi.fn().mockResolvedValue(undefined);
    const prisma = {
      timesheetPeriod: { findMany: vi.fn().mockResolvedValue([]) },
      employee: {
        findFirst: vi.fn().mockResolvedValue({ id: 'employee-1', fullName: 'Pilot' }),
      },
      companySetting: { findUnique: vi.fn().mockResolvedValue(null) },
      attendance,
      attendanceExceptionRequest,
    };
    service = new AttendanceService(
      prisma as unknown as ConstructorParameters<typeof AttendanceService>[0],
      {
        putBase64Image: vi.fn().mockResolvedValue('att/ev-1.jpg'),
        remove: vi.fn().mockResolvedValue(undefined),
      } as unknown as ConstructorParameters<typeof AttendanceService>[1],
      { record: auditRecord } as unknown as ConstructorParameters<typeof AttendanceService>[2],
      {} as ConstructorParameters<typeof AttendanceService>[3],
      {} as ConstructorParameters<typeof AttendanceService>[4],
      {} as ConstructorParameters<typeof AttendanceService>[5],
      { notifyPermission } as unknown as ConstructorParameters<typeof AttendanceService>[6],
    );
  });

  it('notifies on creation but does not resend when an existing pending request is updated', async () => {
    attendanceExceptionRequest.findFirst.mockResolvedValueOnce(null);
    await service.createApprovalRequest(dto, { actorId: 'employee-1' });
    expect(attendanceExceptionRequest.create).toHaveBeenCalledTimes(1);
    expect(attendance.create).not.toHaveBeenCalled();
    expect(attendance.update).not.toHaveBeenCalled();
    expect(notifyPermission).toHaveBeenCalledTimes(1);
    expect(auditRecord).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'CREATE',
        entity: 'AttendanceApprovalRequest',
      }),
    );

    await service.createApprovalRequest(dto, { actorId: 'employee-1' });
    expect(attendanceExceptionRequest.update).toHaveBeenCalledTimes(1);
    expect(attendance.update).not.toHaveBeenCalled();
    expect(notifyPermission).toHaveBeenCalledTimes(1);
    expect(auditRecord).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'UPDATE',
        entity: 'AttendanceApprovalRequest',
      }),
    );
  });
});
