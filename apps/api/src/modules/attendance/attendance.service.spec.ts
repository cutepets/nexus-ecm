import { AttendanceService } from "./attendance.service";

describe("AttendanceService.createApprovalRequest notifications", () => {
  const workDate = new Date("2026-12-04T00:00:00.000Z");
  let service: AttendanceService;
  let attendance: {
    findUnique: jest.Mock;
    update: jest.Mock;
    create: jest.Mock;
  };
  let notifyPermission: jest.Mock;
  let auditRecord: jest.Mock;

  const dto = {
    employeeId: "employee-1",
    workDate: "2026-12-04",
    action: "REVIEW" as const,
    exceptionType: "OTHER" as const,
    note: "Xin xác nhận chấm công",
  };

  beforeEach(() => {
    const pending = {
      id: "attendance-1",
      employeeId: "employee-1",
      workDate,
      approvalStatus: "PENDING",
      approvalEvidencePhotoUrls: [],
      approvalUpdate: { items: [{ type: "OTHER", decision: "PENDING" }] },
      checkInAt: null,
      checkOutAt: null,
      sessions: [],
      _count: { sessions: 0 },
    };
    attendance = {
      findUnique: jest.fn().mockResolvedValue(pending),
      update: jest.fn().mockImplementation(async ({ where, data }) => ({
        ...pending,
        ...data,
        id: where.id,
      })),
      create: jest.fn().mockImplementation(async ({ data }) => ({
        ...data,
        id: "attendance-1",
      })),
    };
    notifyPermission = jest.fn().mockResolvedValue(undefined);
    auditRecord = jest.fn().mockResolvedValue(undefined);
    const prisma = {
      timesheetPeriod: { findMany: jest.fn().mockResolvedValue([]) },
      employee: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: "employee-1", fullName: "Pilot" }),
      },
      companySetting: { findUnique: jest.fn().mockResolvedValue(null) },
      attendance,
    };
    service = new AttendanceService(
      prisma as unknown as ConstructorParameters<typeof AttendanceService>[0],
      {} as ConstructorParameters<typeof AttendanceService>[1],
      { record: auditRecord } as unknown as ConstructorParameters<
        typeof AttendanceService
      >[2],
      {} as ConstructorParameters<typeof AttendanceService>[3],
      {} as ConstructorParameters<typeof AttendanceService>[4],
      {} as ConstructorParameters<typeof AttendanceService>[5],
      { notifyPermission } as unknown as ConstructorParameters<
        typeof AttendanceService
      >[6],
    );
  });

  it("notifies on creation but does not resend when an existing pending request is updated", async () => {
    attendance.findUnique.mockResolvedValueOnce(null);
    await service.createApprovalRequest(dto, { actorId: "employee-1" });
    expect(notifyPermission).toHaveBeenCalledTimes(1);
    expect(auditRecord).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: "CREATE",
        entity: "AttendanceApprovalRequest",
      }),
    );

    await service.createApprovalRequest(dto, { actorId: "employee-1" });
    expect(attendance.update).toHaveBeenCalledTimes(1);
    expect(notifyPermission).toHaveBeenCalledTimes(1);
    expect(auditRecord).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: "UPDATE",
        entity: "AttendanceApprovalRequest",
      }),
    );
  });
});
