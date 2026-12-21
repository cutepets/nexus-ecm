import { vi } from 'vitest';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import { LeaveService } from '../leave/leave.service';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { resolveAttendanceDayFromInputs } from './effective-attendance.resolver';
import type { SchedulesService } from './schedules.service';
import type { WorkRosterService } from './work-roster.service';

type MutableRecord = Record<string, unknown>;

function makeEditHarness() {
  const branches = [
    {
      id: 'branch-a',
      name: 'Chi nhánh A',
      isActive: true,
      locations: [{ id: 'loc-a1', name: 'Điểm A1', branchId: 'branch-a', isActive: true }],
    },
    {
      id: 'branch-b',
      name: 'Chi nhánh B',
      isActive: true,
      locations: [{ id: 'loc-b1', name: 'Điểm B1', branchId: 'branch-b', isActive: true }],
    },
    {
      id: 'branch-c',
      name: 'Chi nhánh C',
      isActive: true,
      locations: [{ id: 'loc-c1', name: 'Điểm C1', branchId: 'branch-c', isActive: true }],
    },
  ];

  const schedules = [
    {
      id: 'sched-hc',
      name: 'Ca Hành Chính',
      startTime: '08:00',
      endTime: '17:00',
      secondStartTime: null,
      secondEndTime: null,
    },
    {
      id: 'sched-split',
      name: 'Ca Gãy',
      startTime: '08:00',
      endTime: '12:00',
      secondStartTime: '13:30',
      secondEndTime: '17:30',
    },
  ];

  const employees = [
    {
      id: 'emp-a',
      employeeNo: 'NV001',
      fullName: 'Nguyễn Văn A',
      primaryBranchId: 'branch-a',
      primaryBranch: { id: 'branch-a', name: 'Chi nhánh A' },
      deletedAt: null,
      branchAssignments: [
        {
          branchId: 'branch-a',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: null,
        },
      ],
    },
    {
      id: 'emp-b',
      employeeNo: 'NV002',
      fullName: 'Trần Thị B',
      primaryBranchId: 'branch-b',
      primaryBranch: { id: 'branch-b', name: 'Chi nhánh B' },
      deletedAt: null,
      branchAssignments: [
        {
          branchId: 'branch-b',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: null,
        },
      ],
    },
  ];

  const users = [
    { id: 'user-admin', fullName: 'Quản Trị Viên', email: 'admin@demo.local' },
    { id: 'user-mgr-a', fullName: 'Quản Lý A', email: 'mgr-a@demo.local' },
    { id: 'user-mgr-c', fullName: 'Quản Lý C', email: 'mgr-c@demo.local' },
    { id: 'user-emp-a', fullName: 'Nguyễn Văn A', email: 'emp-a@demo.local' },
  ];

  const leaveTypes = [
    {
      id: 'lt-annual',
      name: 'Nghỉ phép năm',
      defaultQuota: 12,
      requiresDoc: false,
      isActive: true,
      sortOrder: 0,
    },
    {
      id: 'lt-personal',
      name: 'Nghỉ việc riêng',
      defaultQuota: 3,
      requiresDoc: false,
      isActive: true,
      sortOrder: 1,
    },
    {
      id: 'lt-inactive',
      name: 'Nghỉ cũ',
      defaultQuota: 5,
      requiresDoc: false,
      isActive: false,
      sortOrder: 2,
    },
  ];

  const leaveBalances: Array<{
    employeeId: string;
    leaveTypeId: string;
    year: number;
    allocated: number;
    used: number;
  }> = [
    { employeeId: 'emp-a', leaveTypeId: 'lt-annual', year: 2026, allocated: 12, used: 1 },
    { employeeId: 'emp-a', leaveTypeId: 'lt-personal', year: 2026, allocated: 2, used: 1 },
  ];

  let lockedPeriods: Array<{ startDate: Date; endDate: Date; status: string }> = [];
  let lockedPayrollMonths: string[] = [];

  const attendanceRows: Array<MutableRecord> = [
    {
      id: 'att-1',
      employeeId: 'emp-a',
      workDate: new Date('2026-12-02T00:00:00.000Z'),
      checkInAt: new Date('2026-12-02T01:05:00.000Z'),
      checkOutAt: new Date('2026-12-02T10:00:00.000Z'),
      checkInLocationId: 'loc-a1',
      checkOutLocationId: 'loc-a1',
      checkInPhotoUrl: 'att/real-in.jpg',
      checkOutPhotoUrl: null,
      approvalStatus: 'PENDING',
      exceptionType: 'WRONG_SCHEDULE',
      approvalRequestNote: 'Em xin đổi ca hành chính ngày 02/12',
      approvalUpdate: {
        items: [
          {
            type: 'WRONG_SCHEDULE',
            decision: 'PENDING',
            workScheduleId: 'sched-hc',
            workScheduleName: 'Ca Hành Chính',
            workScheduleBranchIds: ['branch-a'],
          },
        ],
        workScheduleId: 'sched-hc',
        workScheduleBranchIds: ['branch-a'],
      },
      approvalEvidencePhotoUrls: ['att/ev-1.jpg'],
      manualWorkScheduleId: 'sched-hc',
      manualWorkScheduleName: 'Ca Hành Chính',
      latePenaltyWaived: false,
      approvalReviewedAt: null,
      approvalReviewedById: null,
      approvalReviewNote: null,
      status: 'PRESENT',
      deviceInfo: null,
      createdAt: new Date('2026-12-02T02:00:00.000Z'),
      sessions: [
        {
          id: 'sess-real-1',
          attendanceId: 'att-1',
          sequence: 1,
          checkInAt: new Date('2026-12-02T01:05:00.000Z'),
          checkOutAt: new Date('2026-12-02T10:00:00.000Z'),
          checkInLocationId: 'loc-a1',
          checkOutLocationId: 'loc-a1',
        },
      ],
    },
    {
      id: 'att-approved',
      employeeId: 'emp-a',
      workDate: new Date('2026-12-04T00:00:00.000Z'),
      checkInAt: null,
      checkOutAt: null,
      checkInLocationId: null,
      checkOutLocationId: null,
      checkInPhotoUrl: null,
      checkOutPhotoUrl: null,
      approvalStatus: 'APPROVED',
      exceptionType: 'MISSED_PUNCH',
      approvalRequestNote: 'Đã duyệt rồi',
      approvalUpdate: {
        items: [{ type: 'MISSED_PUNCH', decision: 'APPROVED' }],
      },
      approvalEvidencePhotoUrls: [],
      manualWorkScheduleId: null,
      manualWorkScheduleName: null,
      latePenaltyWaived: false,
      approvalReviewedAt: new Date('2026-12-04T05:00:00.000Z'),
      approvalReviewedById: 'user-admin',
      approvalReviewNote: null,
      status: 'PRESENT',
      deviceInfo: null,
      createdAt: new Date('2026-12-04T02:00:00.000Z'),
      sessions: [],
    },
    {
      id: 'att-conflict',
      employeeId: 'emp-a',
      workDate: new Date('2026-12-08T00:00:00.000Z'),
      checkInAt: null,
      checkOutAt: null,
      checkInLocationId: null,
      checkOutLocationId: null,
      checkInPhotoUrl: null,
      checkOutPhotoUrl: null,
      approvalStatus: 'PENDING',
      exceptionType: 'LATE_ARRIVAL',
      approvalRequestNote: 'Đơn chờ sẵn ngày 08/12',
      approvalUpdate: {
        items: [{ type: 'LATE_ARRIVAL', decision: 'PENDING' }],
      },
      approvalEvidencePhotoUrls: [],
      manualWorkScheduleId: null,
      manualWorkScheduleName: null,
      latePenaltyWaived: false,
      approvalReviewedAt: null,
      approvalReviewedById: null,
      approvalReviewNote: null,
      status: 'ABSENT',
      deviceInfo: null,
      createdAt: new Date('2026-12-08T02:00:00.000Z'),
      sessions: [],
    },
  ];

  const auditLogs: Array<MutableRecord> = [
    {
      id: 'audit-att-create-1',
      entity: 'AttendanceApprovalRequest',
      entityId: 'att-1',
      action: 'CREATE',
      actorId: 'user-emp-a',
      before: null,
      after: { operation: 'CREATE', approvalStatus: 'PENDING' },
      createdAt: new Date('2026-12-02T02:00:00.000Z'),
    },
  ];

  const correctionRows: Array<MutableRecord> = [
    {
      id: 'corr-1',
      employeeId: 'emp-a',
      attendanceId: 'att-1',
      requestType: 'MISSED_PUNCH',
      workDate: new Date('2026-12-02T00:00:00.000Z'),
      workScheduleId: 'sched-hc',
      branchId: 'branch-a',
      branchLocationId: 'loc-a1',
      secondBranchId: null,
      secondBranchLocationId: null,
      proposedCheckIn: new Date('2026-12-02T01:00:00.000Z'),
      proposedCheckOut: new Date('2026-12-02T10:00:00.000Z'),
      proposedCheckIn2: null,
      proposedCheckOut2: null,
      overtimeMinutes: null,
      overtimeApprovedMinutes: null,
      reason: 'Quên chấm công ngày 02/12',
      evidencePhotoUrl: null,
      evidencePhotoUrls: [],
      status: 'NEEDS_MORE_INFO',
      reviewedById: 'user-mgr-a',
      reviewedAt: new Date('2026-12-02T04:00:00.000Z'),
      reviewNote: 'Vui lòng ghi rõ giờ ra',
      createdAt: new Date('2026-12-02T03:00:00.000Z'),
      updatedAt: new Date('2026-12-02T04:00:00.000Z'),
    },
    {
      id: 'corr-approved',
      employeeId: 'emp-a',
      attendanceId: null,
      requestType: 'MISSED_PUNCH',
      workDate: new Date('2026-12-05T00:00:00.000Z'),
      workScheduleId: 'sched-hc',
      branchId: 'branch-a',
      branchLocationId: 'loc-a1',
      secondBranchId: null,
      secondBranchLocationId: null,
      proposedCheckIn: new Date('2026-12-05T01:00:00.000Z'),
      proposedCheckOut: new Date('2026-12-05T10:00:00.000Z'),
      proposedCheckIn2: null,
      proposedCheckOut2: null,
      overtimeMinutes: null,
      overtimeApprovedMinutes: null,
      reason: 'Đã duyệt',
      evidencePhotoUrl: null,
      evidencePhotoUrls: [],
      status: 'APPROVED',
      reviewedById: 'user-admin',
      reviewedAt: new Date('2026-12-05T04:00:00.000Z'),
      reviewNote: null,
      createdAt: new Date('2026-12-05T03:00:00.000Z'),
      updatedAt: new Date('2026-12-05T04:00:00.000Z'),
    },
  ];

  const correctionHistories: Array<MutableRecord> = [
    {
      id: 'ch-1',
      requestId: 'corr-1',
      action: 'CREATED',
      actorId: 'user-emp-a',
      note: 'Nhân viên gửi đơn',
      snapshot: null,
      createdAt: new Date('2026-12-02T03:00:00.000Z'),
    },
  ];

  const leaveRows: Array<MutableRecord> = [
    {
      id: 'leave-1',
      employeeId: 'emp-a',
      leaveTypeId: 'lt-annual',
      startDate: new Date('2026-12-10T00:00:00.000Z'),
      endDate: new Date('2026-12-10T00:00:00.000Z'),
      reason: 'Nghỉ phép năm 1 ngày giải quyết việc nhà',
      documentUrl: null,
      evidencePhotoUrls: [],
      status: 'PENDING',
      currentStep: 1,
      createdAt: new Date('2026-12-05T01:00:00.000Z'),
      updatedAt: new Date('2026-12-05T01:00:00.000Z'),
    },
    {
      id: 'leave-other-active',
      employeeId: 'emp-a',
      leaveTypeId: 'lt-annual',
      startDate: new Date('2026-12-20T00:00:00.000Z'),
      endDate: new Date('2026-12-21T00:00:00.000Z'),
      reason: 'Đơn nghỉ phép khác đang chờ',
      documentUrl: null,
      evidencePhotoUrls: [],
      status: 'APPROVED',
      currentStep: 1,
      createdAt: new Date('2026-12-05T01:00:00.000Z'),
      updatedAt: new Date('2026-12-05T01:00:00.000Z'),
    },
  ];

  const leaveEvents: Array<MutableRecord> = [
    {
      id: 'le-1',
      leaveRequestId: 'leave-1',
      actorUserId: 'user-emp-a',
      action: 'CREATED',
      comment: null,
      details: { startDate: '2026-12-10', endDate: '2026-12-10' },
      createdAt: new Date('2026-12-05T01:00:00.000Z'),
    },
  ];

  const hydrateCorrectionRow = (row: MutableRecord) => {
    const emp = employees.find((e) => e.id === row.employeeId) ?? null;
    const ws = schedules.find((s) => s.id === row.workScheduleId) ?? null;
    const b1 = branches.find((b) => b.id === row.branchId) ?? null;
    const b2 = branches.find((b) => b.id === row.secondBranchId) ?? null;
    const l1 =
      branches.flatMap((b) => b.locations).find((l) => l.id === row.branchLocationId) ?? null;
    const l2 =
      branches.flatMap((b) => b.locations).find((l) => l.id === row.secondBranchLocationId) ?? null;
    const rev = users.find((u) => u.id === row.reviewedById) ?? null;
    const hist = correctionHistories.filter((h) => h.requestId === row.id);
    return {
      ...row,
      employee: emp,
      workSchedule: ws,
      branch: b1 ? { id: b1.id, name: b1.name } : null,
      branchLocation: l1 ? { id: l1.id, name: l1.name, branchId: l1.branchId } : null,
      secondBranch: b2 ? { id: b2.id, name: b2.name } : null,
      secondBranchLocation: l2 ? { id: l2.id, name: l2.name, branchId: l2.branchId } : null,
      reviewedBy: rev ? { id: rev.id, fullName: rev.fullName } : null,
      history: hist,
    };
  };

  const hydrateLeaveRow = (row: MutableRecord) => {
    const emp = employees.find((e) => e.id === row.employeeId) ?? null;
    const lt = leaveTypes.find((t) => t.id === row.leaveTypeId) ?? null;
    const evs = leaveEvents
      .filter((e) => e.leaveRequestId === row.id)
      .map((e) => {
        const actor = users.find((u) => u.id === e.actorUserId) ?? null;
        return { ...e, actor: actor ? { id: actor.id, fullName: actor.fullName } : null };
      });
    return {
      ...row,
      employee: emp,
      leaveType: lt ? { id: lt.id, name: lt.name, requiresDoc: lt.requiresDoc } : null,
      events: evs,
    };
  };

  const hydrateAttendanceRow = (row: MutableRecord) => {
    const emp = employees.find((e) => e.id === row.employeeId) ?? null;
    return { ...row, employee: emp };
  };

  const matchEmployeeWhere = (emp: (typeof employees)[number], where: MutableRecord): boolean => {
    if (where.id && emp.id !== where.id) return false;
    if (where.deletedAt === null && emp.deletedAt !== null) return false;
    if (Array.isArray(where.OR)) {
      return (where.OR as MutableRecord[]).some((cond) => {
        const pb = cond.primaryBranchId as { in?: string[] } | undefined;
        if (pb?.in && emp.primaryBranchId && pb.in.includes(emp.primaryBranchId)) return true;
        const ba = cond.branchAssignments as
          | { some?: { branchId?: { in?: string[] } } }
          | undefined;
        if (ba?.some?.branchId?.in) {
          return emp.branchAssignments.some((a) => ba.some!.branchId!.in!.includes(a.branchId));
        }
        return false;
      });
    }
    return true;
  };

  let idSeq = 100;
  const prisma: MutableRecord = {
    companySetting: {
      findUnique: vi.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' }),
    },
    timesheetPeriod: {
      findMany: vi.fn(async () => lockedPeriods),
    },
    branch: {
      findFirst: vi.fn(async ({ where }: { where: MutableRecord }) => {
        return branches.find((b) => b.id === where.id && (!where.isActive || b.isActive)) ?? null;
      }),
      findMany: vi.fn(
        async ({ where }: { where?: { id?: { in?: string[] }; isActive?: boolean } }) => {
          return branches.filter((b) => {
            if (where?.id?.in && !where.id.in.includes(b.id)) return false;
            if (where?.isActive && !b.isActive) return false;
            return true;
          });
        },
      ),
    },
    branchLocation: {
      findFirst: vi.fn(async ({ where }: { where: MutableRecord }) => {
        for (const b of branches) {
          for (const loc of b.locations) {
            if (where.id && loc.id !== where.id) continue;
            if (where.branchId && loc.branchId !== where.branchId) continue;
            return { ...loc, branch: { id: b.id, name: b.name } };
          }
        }
        return null;
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        for (const b of branches) {
          for (const loc of b.locations) {
            if (loc.id === where.id) return { ...loc, branch: { id: b.id, name: b.name } };
          }
        }
        return null;
      }),
      findMany: vi.fn(async ({ where }: { where?: { id?: { in?: string[] } } }) => {
        const all = branches.flatMap((b) =>
          b.locations.map((loc) => ({ ...loc, branch: { id: b.id, name: b.name } })),
        );
        return where?.id?.in ? all.filter((l) => where.id!.in!.includes(l.id)) : all;
      }),
    },
    workSchedule: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return schedules.find((s) => s.id === where.id) ?? null;
      }),
      findMany: vi.fn(async ({ where }: { where?: { id?: { in?: string[] } } }) => {
        return where?.id?.in ? schedules.filter((s) => where.id!.in!.includes(s.id)) : schedules;
      }),
    },
    employee: {
      findFirst: vi.fn(async ({ where }: { where: MutableRecord }) => {
        return employees.find((e) => matchEmployeeWhere(e, where)) ?? null;
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return employees.find((e) => e.id === where.id) ?? null;
      }),
    },
    user: {
      findMany: vi.fn(async ({ where }: { where?: { id?: { in?: string[] } } }) => {
        return where?.id?.in ? users.filter((u) => where.id!.in!.includes(u.id)) : users;
      }),
    },
    attendanceSession: {
      findUnique: vi.fn(
        async ({
          where,
        }: {
          where: {
            id?: string;
            attendanceId_sequence?: { attendanceId: string; sequence: number };
          };
        }) => {
          for (const row of attendanceRows) {
            const sessions = (row.sessions as Array<MutableRecord>) ?? [];
            const found = sessions.find((s) =>
              where.id
                ? s.id === where.id
                : s.attendanceId === where.attendanceId_sequence?.attendanceId &&
                  s.sequence === where.attendanceId_sequence?.sequence,
            );
            if (found) return found;
          }
          return null;
        },
      ),
      findMany: vi.fn(async ({ where }: { where: { attendanceId: string } }) => {
        const row = attendanceRows.find((r) => r.id === where.attendanceId);
        const sessions = ((row?.sessions as Array<MutableRecord>) ?? []).slice();
        return sessions.sort((a, b) => Number(a.sequence) - Number(b.sequence));
      }),
      create: vi.fn(async ({ data }: { data: MutableRecord }) => {
        const row = attendanceRows.find((r) => r.id === data.attendanceId);
        if (!row) throw new Error('Attendance not found');
        const created: MutableRecord = { id: `sess-${++idSeq}`, ...data };
        row.sessions = [...((row.sessions as Array<MutableRecord>) ?? []), created];
        return created;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: MutableRecord }) => {
        for (const row of attendanceRows) {
          const sessions = (row.sessions as Array<MutableRecord>) ?? [];
          const idx = sessions.findIndex((s) => s.id === where.id);
          if (idx >= 0) {
            sessions[idx] = { ...sessions[idx], ...data };
            return sessions[idx];
          }
        }
        throw new Error('Session not found');
      }),
    },
    attendance: {
      findUnique: vi.fn(
        async ({
          where,
        }: {
          where: { id?: string; employeeId_workDate?: { employeeId: string; workDate: Date } };
        }) => {
          const found = where.id
            ? attendanceRows.find((r) => r.id === where.id)
            : attendanceRows.find(
                (r) =>
                  r.employeeId === where.employeeId_workDate?.employeeId &&
                  (r.workDate as Date).toISOString().slice(0, 10) ===
                    where.employeeId_workDate?.workDate.toISOString().slice(0, 10),
              );
          return found ? hydrateAttendanceRow(found) : null;
        },
      ),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const found = attendanceRows.find((r) => r.id === where.id);
        if (!found) throw new Error('Not found');
        return hydrateAttendanceRow(found);
      }),
      create: vi.fn(async ({ data }: { data: MutableRecord }) => {
        const created: MutableRecord = {
          id: `att-new-${++idSeq}`,
          checkInAt: null,
          checkOutAt: null,
          checkInLocationId: null,
          checkOutLocationId: null,
          checkInPhotoUrl: null,
          checkOutPhotoUrl: null,
          approvalEvidencePhotoUrls: [],
          manualWorkScheduleId: null,
          manualWorkScheduleName: null,
          latePenaltyWaived: false,
          approvalReviewedAt: null,
          approvalReviewedById: null,
          approvalReviewNote: null,
          deviceInfo: null,
          createdAt: new Date(),
          sessions: [],
          ...data,
        };
        attendanceRows.push(created);
        return hydrateAttendanceRow(created);
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: MutableRecord }) => {
        const idx = attendanceRows.findIndex((r) => r.id === where.id);
        if (idx < 0) throw new Error('Not found');
        attendanceRows[idx] = { ...attendanceRows[idx], ...data };
        return hydrateAttendanceRow(attendanceRows[idx]);
      }),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        const idx = attendanceRows.findIndex((r) => r.id === where.id);
        if (idx >= 0) attendanceRows.splice(idx, 1);
      }),
    },
    attendanceCorrectionRequest: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const found = correctionRows.find((r) => r.id === where.id);
        return found ? hydrateCorrectionRow(found) : null;
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const found = correctionRows.find((r) => r.id === where.id);
        if (!found) throw new Error('Not found');
        return hydrateCorrectionRow(found);
      }),
      findFirst: vi.fn(async ({ where }: { where: MutableRecord }) => {
        const found = correctionRows.find((r) => {
          if (where.employeeId && r.employeeId !== where.employeeId) return false;
          if (where.requestType && r.requestType !== where.requestType) return false;
          if (
            where.workDate instanceof Date &&
            (r.workDate as Date).toISOString().slice(0, 10) !==
              where.workDate.toISOString().slice(0, 10)
          ) {
            return false;
          }
          const st = where.status as { in?: string[] } | undefined;
          if (st?.in && !st.in.includes(String(r.status))) return false;
          const idCond = where.id as { not?: string } | undefined;
          if (idCond?.not && r.id === idCond.not) return false;
          return true;
        });
        return found ? hydrateCorrectionRow(found) : null;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: MutableRecord }) => {
        const idx = correctionRows.findIndex((r) => r.id === where.id);
        if (idx < 0) throw new Error('Not found');
        correctionRows[idx] = { ...correctionRows[idx], ...data, updatedAt: new Date() };
        return hydrateCorrectionRow(correctionRows[idx]);
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    attendanceCorrectionHistory: {
      create: vi.fn(async ({ data }: { data: MutableRecord }) => {
        const row = { id: `ch-${++idSeq}`, createdAt: new Date(), ...data };
        correctionHistories.push(row);
        return row;
      }),
    },
    leaveType: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return leaveTypes.find((t) => t.id === where.id) ?? null;
      }),
    },
    leaveBalance: {
      upsert: vi.fn(
        async ({
          where,
          create,
        }: {
          where: {
            employeeId_leaveTypeId_year: { employeeId: string; leaveTypeId: string; year: number };
          };
          create: {
            employeeId: string;
            leaveTypeId: string;
            year: number;
            allocated: number;
            used: number;
          };
        }) => {
          const k = where.employeeId_leaveTypeId_year;
          const found = leaveBalances.find(
            (b) =>
              b.employeeId === k.employeeId && b.leaveTypeId === k.leaveTypeId && b.year === k.year,
          );
          if (found) return found;
          leaveBalances.push(create);
          return create;
        },
      ),
    },
    leaveRequest: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const found = leaveRows.find((r) => r.id === where.id);
        return found ? hydrateLeaveRow(found) : null;
      }),
      findFirst: vi.fn(async ({ where }: { where: MutableRecord }) => {
        const found = leaveRows.find((r) => {
          if (where.id && typeof where.id === 'string' && r.id !== where.id) return false;
          if (
            where.id &&
            typeof where.id === 'object' &&
            (where.id as { not?: string }).not === r.id
          )
            return false;
          if (where.employeeId && r.employeeId !== where.employeeId) return false;
          const st = where.status as { in?: string[] } | undefined;
          if (st?.in && !st.in.includes(String(r.status))) return false;
          const startLte = (where.startDate as { lte?: Date } | undefined)?.lte;
          const endGte = (where.endDate as { gte?: Date } | undefined)?.gte;
          if (startLte && (r.startDate as Date) > startLte) return false;
          if (endGte && (r.endDate as Date) < endGte) return false;
          return true;
        });
        return found ? hydrateLeaveRow(found) : null;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: MutableRecord; data: MutableRecord }) => {
        let count = 0;
        for (let i = 0; i < leaveRows.length; i++) {
          const r = leaveRows[i];
          if (where.id && r.id !== where.id) continue;
          const st = where.status as { in?: string[] } | undefined;
          if (st?.in && !st.in.includes(String(r.status))) continue;
          leaveRows[i] = { ...r, ...data, updatedAt: new Date() };
          count += 1;
        }
        return { count };
      }),
    },
    leaveRequestEvent: {
      create: vi.fn(async ({ data }: { data: MutableRecord }) => {
        const row = { id: `le-${++idSeq}`, createdAt: new Date(), ...data };
        leaveEvents.push(row);
        return row;
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }: { data: MutableRecord }) => {
        const row = { id: `audit-${++idSeq}`, createdAt: new Date(), ...data };
        auditLogs.push(row);
        return row;
      }),
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: { entity?: string; entityId?: string | { in?: string[] } };
        }) => {
          return auditLogs
            .filter((log) => {
              if (where.entity && log.entity !== where.entity) return false;
              if (typeof where.entityId === 'string' && log.entityId !== where.entityId)
                return false;
              if (
                where.entityId &&
                typeof where.entityId === 'object' &&
                where.entityId.in &&
                !where.entityId.in.includes(String(log.entityId))
              ) {
                return false;
              }
              return true;
            })
            .map((log) => {
              const actor = users.find((u) => u.id === log.actorId) ?? null;
              return {
                ...log,
                actor: actor
                  ? { id: actor.id, fullName: actor.fullName, email: actor.email }
                  : null,
              };
            });
        },
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { entity: string; entityId: string };
          data: { entityId: string };
        }) => {
          let count = 0;
          for (const log of auditLogs) {
            if (log.entity === where.entity && log.entityId === where.entityId) {
              log.entityId = data.entityId;
              count += 1;
            }
          }
          return { count };
        },
      ),
    },
    $transaction: vi.fn(async (cb: (tx: MutableRecord) => Promise<unknown>) => cb(prisma)),
  };

  const storage = {
    presignedDownload: vi.fn(async (key: string) => `https://files.local/${key}`),
    remove: vi.fn().mockResolvedValue(undefined),
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const notify = {
    notifyEmployee: vi.fn().mockResolvedValue(undefined),
    notifyPermission: vi.fn().mockResolvedValue(undefined),
  };
  const payslipSync = {
    payrollMonthsInRange: (start: Date, end: Date) => {
      const months = new Set<string>();
      const cur = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
      const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
      while (cur <= last) {
        months.add(`${cur.getUTCFullYear()}-${String(cur.getUTCMonth() + 1).padStart(2, '0')}`);
        cur.setUTCMonth(cur.getUTCMonth() + 1);
      }
      return [...months];
    },
    assertPayrollMonthEditableForEmployees: vi.fn(async (month: string) => {
      if (lockedPayrollMonths.includes(month)) {
        throw new ConflictException(`Phiếu lương tháng ${month} đã chốt`);
      }
    }),
    assertPayrollMonthsEditableForEmployees: vi.fn(async (months: string[]) => {
      const blocked = months.find((m) => lockedPayrollMonths.includes(m));
      if (blocked) {
        throw new ConflictException(`Phiếu lương tháng ${blocked} đã chốt`);
      }
    }),
    ensureDraft: vi.fn().mockResolvedValue(undefined),
    markNeedsRecalc: vi.fn().mockResolvedValue(undefined),
  };

  const leaveService = new LeaveService(
    prisma as never,
    storage as never,
    audit as never,
    notify as never,
    payslipSync as never,
  );
  const workRoster = {
    upsertDay: vi.fn().mockResolvedValue(undefined),
  };
  const scheduleResolver = {
    resolve: vi.fn().mockResolvedValue(null),
  };
  const attendanceService = new AttendanceService(
    prisma as never,
    storage as never,
    audit as never,
    {} as never,
    scheduleResolver as never,
    workRoster as never,
    notify as never,
    payslipSync as never,
  );
  const controller = new AttendanceController(
    attendanceService,
    {} as SchedulesService,
    {} as WorkRosterService,
    leaveService,
  );

  const adminUser: RequestUser = {
    id: 'user-admin',
    email: 'admin@demo.local',
    roles: ['admin'],
    permissions: ['attendance-correction:update', 'leave:update', 'work-approval:edit-reason'],
    permissionScopes: {
      'attendance-correction:update': 'ALL',
      'leave:update': 'ALL',
    },
    isSuperAdmin: true,
  };

  const managerA: RequestUser = {
    id: 'user-mgr-a',
    email: 'mgr-a@demo.local',
    roles: ['manager'],
    employeeId: 'emp-mgr-a',
    permissions: ['attendance-correction:update', 'leave:update', 'work-approval:edit-reason'],
    permissionScopes: {
      'attendance-correction:update': 'BRANCH',
      'leave:update': 'BRANCH',
      'work-approval:edit-reason': 'BRANCH',
    },
    branchAssignments: [
      {
        branchId: 'branch-a',
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
      },
    ],
  };

  const managerC: RequestUser = {
    id: 'user-mgr-c',
    email: 'mgr-c@demo.local',
    roles: ['manager'],
    employeeId: 'emp-mgr-c',
    permissions: ['attendance-correction:update', 'leave:update', 'work-approval:edit-reason'],
    permissionScopes: {
      'attendance-correction:update': 'BRANCH',
      'leave:update': 'BRANCH',
      'work-approval:edit-reason': 'BRANCH',
    },
    branchAssignments: [
      {
        branchId: 'branch-c',
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
      },
    ],
  };

  const selfScopedUser: RequestUser = {
    id: 'user-emp-a',
    email: 'emp-a@demo.local',
    roles: ['employee'],
    employeeId: 'emp-a',
    permissions: ['attendance-correction:update', 'leave:update', 'work-approval:edit-reason'],
    permissionScopes: {
      'attendance-correction:update': 'SELF',
      'leave:update': 'SELF',
    },
  };

  return {
    controller,
    attendanceService,
    leaveService,
    attendanceRows,
    correctionRows,
    leaveRows,
    auditLogs,
    setLockedPeriods: (p: typeof lockedPeriods) => {
      lockedPeriods = p;
    },
    setLockedPayrollMonths: (m: string[]) => {
      lockedPayrollMonths = m;
    },
    adminUser,
    managerA,
    managerC,
    selfScopedUser,
  };
}

describe('PUT /attendance/work-approval-requests/:source/:id (Item 160 Stage 2a)', () => {
  describe('RBAC & Scope enforcement', () => {
    it.each(['attendance', 'correction', 'leave'])(
      'requires both grants for %s reason edits',
      async (source) => {
        const h = makeEditHarness();
        for (const permissions of [
          [],
          ['work-approval:edit-reason'],
          ['attendance-correction:update', 'leave:update'],
        ]) {
          for (const payload of [
            { reason: 'Lý do mới' },
            { note: 'Lý do mới' },
            { reason: 'Lý do mới', workDate: '2026-12-02' },
          ]) {
            await expect(
              h.controller.updateWorkApprovalRequest(source, 'att-1', payload, {
                ...h.managerA,
                permissions,
              }),
            ).rejects.toThrow(ForbiddenException);
          }
        }
      },
    );

    it('Item 1023: BRANCH manager with both grants edits reason only on correction and leave', async () => {
      const h = makeEditHarness();
      const corr = await h.controller.updateWorkApprovalRequest(
        'correction',
        'corr-1',
        { reason: 'Lý do chấm công đã sửa' },
        h.managerA,
      );
      expect(corr.reason).toBe('Lý do chấm công đã sửa');
      expect(corr.status).toBe('NEEDS_MORE_INFO');
      const leave = await h.controller.updateWorkApprovalRequest(
        'leave',
        'leave-1',
        { reason: 'Lý do nghỉ đã sửa' },
        h.managerA,
      );
      expect(leave.reason).toBe('Lý do nghỉ đã sửa');
      expect(leave.history[leave.history.length - 1].editedByManager).toBe(true);
    });

    it('Item 1023: edit-reason BRANCH scope restricts reason edits even when update scope is ALL', async () => {
      const h = makeEditHarness();
      const wideUpdate = {
        ...h.managerC,
        permissionScopes: {
          'attendance-correction:update': 'ALL' as const,
          'leave:update': 'ALL' as const,
          'work-approval:edit-reason': 'BRANCH' as const,
        },
      };
      await expect(
        h.controller.updateWorkApprovalRequest(
          'leave',
          'leave-1',
          { reason: 'Sửa trái chi nhánh' },
          wideUpdate,
        ),
      ).rejects.toThrow(ForbiddenException);
      const allReason = {
        ...wideUpdate,
        permissionScopes: {
          ...wideUpdate.permissionScopes,
          'work-approval:edit-reason': 'ALL' as const,
        },
      };
      const ok = await h.controller.updateWorkApprovalRequest(
        'leave',
        'leave-1',
        { reason: 'Sửa với quyền toàn hệ thống' },
        allReason,
      );
      expect(ok.reason).toBe('Sửa với quyền toàn hệ thống');
    });

    it('Item 1023: update grant without edit-reason still edits non-reason fields', async () => {
      const h = makeEditHarness();
      const noReason = {
        ...h.managerA,
        permissions: ['attendance-correction:update', 'leave:update'],
      };
      const result = await h.controller.updateWorkApprovalRequest(
        'leave',
        'leave-1',
        { leaveTypeId: 'lt-personal', editNote: 'Đổi loại nghỉ' },
        noReason,
      );
      expect(result.leaveTypeId).toBe('lt-personal');
    });

    it('Item 1023: edit-reason does not bypass status lock (APPROVED stays read-only)', async () => {
      const h = makeEditHarness();
      await expect(
        h.controller.updateWorkApprovalRequest(
          'correction',
          'corr-approved',
          { reason: 'Cố sửa lý do đơn đã duyệt' },
          h.managerA,
        ),
      ).rejects.toThrow();
    });

    it('blocks SELF scope with 403 on all 3 sources', async () => {
      const h = makeEditHarness();
      await expect(
        h.controller.updateWorkApprovalRequest(
          'attendance',
          'att-1',
          { reason: 'Sửa nội dung mới' },
          h.selfScopedUser,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        h.controller.updateWorkApprovalRequest(
          'correction',
          'corr-1',
          { reason: 'Sửa nội dung mới' },
          h.selfScopedUser,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        h.controller.updateWorkApprovalRequest(
          'leave',
          'leave-1',
          { reason: 'Sửa lý do nghỉ mới' },
          h.selfScopedUser,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks BRANCH manager outside employee/request branch with 403 on all 3 sources', async () => {
      const h = makeEditHarness();
      await expect(
        h.controller.updateWorkApprovalRequest(
          'attendance',
          'att-1',
          { reason: 'Sửa trái chi nhánh' },
          h.managerC,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        h.controller.updateWorkApprovalRequest(
          'correction',
          'corr-1',
          { reason: 'Sửa trái chi nhánh' },
          h.managerC,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        h.controller.updateWorkApprovalRequest(
          'leave',
          'leave-1',
          { reason: 'Sửa trái chi nhánh' },
          h.managerC,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks BRANCH manager from reassigning branchId/workScheduleBranchIds outside managed branches', async () => {
      const h = makeEditHarness();
      await expect(
        h.controller.updateWorkApprovalRequest(
          'correction',
          'corr-1',
          { branchId: 'branch-c', reason: 'Cố chuyển sang chi nhánh C' },
          h.managerA,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        h.controller.updateWorkApprovalRequest(
          'attendance',
          'att-1',
          { workScheduleBranchIds: ['branch-c'], reason: 'Cố chuyển sang chi nhánh C' },
          h.managerA,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects unknown source with 400 BadRequestException', async () => {
      const h = makeEditHarness();
      await expect(
        h.controller.updateWorkApprovalRequest('unknown', 'id-1', {}, h.adminUser),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('ATTENDANCE source', () => {
    it('replaces approvalUpdate.items cleanly when exceptionType changes, supports add/remove shift 2, and records timeline diff', async () => {
      const h = makeEditHarness();
      const first = await h.controller.updateWorkApprovalRequest(
        'attendance',
        'att-1',
        {
          exceptionType: 'MISSED_PUNCH',
          proposedCheckIn: '2026-12-02T08:00:00+07:00',
          proposedCheckOut: '2026-12-02T12:00:00+07:00',
          proposedCheckIn2: '2026-12-02T13:30:00+07:00',
          proposedCheckOut2: '2026-12-02T17:30:00+07:00',
          reason: 'Sửa thành quên chấm công cả 2 ca',
          editNote: 'Nhân viên chọn nhầm loại đơn',
        },
        h.managerA,
      );

      expect(first.status).toBe('PENDING');
      expect(first.previousId).toBeNull();
      expect(first.approvalItems).toHaveLength(1);
      expect(first.approvalItems?.[0].type).toBe('MISSED_PUNCH');
      expect(first.proposedCheckIn2).toBe('2026-12-02T06:30:00.000Z');
      expect(first.changes.some((c) => c.field === 'exceptionType')).toBe(true);
      expect(first.changes.some((c) => c.field === 'shift2')).toBe(true);
      expect(first.editNote).toBe('Nhân viên chọn nhầm loại đơn');

      // Now remove Ca 2 cleanly
      const second = await h.controller.updateWorkApprovalRequest(
        'attendance',
        'att-1',
        {
          proposedCheckIn2: null,
          proposedCheckOut2: null,
          editNote: 'Bỏ ca 2 theo xác nhận',
        },
        h.managerA,
      );

      expect(second.proposedCheckIn2).toBeNull();
      expect(second.proposedCheckOut2).toBeNull();
      expect(second.changes).toEqual([
        expect.objectContaining({
          field: 'shift2',
          label: 'Ca 2',
          before: '13:30 – 17:30',
          after: null,
        }),
      ]);

      // Verify GET /attendance/:id/approval-history exposes changes & editNote
      const history = await h.attendanceService.approvalHistory('att-1');
      const latest = history[history.length - 1];
      expect(latest.editedByManager).toBe(true);
      expect(latest.editNote).toBe('Bỏ ca 2 theo xác nhận');
      expect(latest.changes).toHaveLength(1);
    });

    it('moves workDate atomically while preserving real sessions on old date, migrating audit_logs, and returning new id + previousId', async () => {
      const h = makeEditHarness();
      const result = await h.controller.updateWorkApprovalRequest(
        'attendance',
        'att-1',
        {
          workDate: '2026-12-03',
          reason: 'Nhân viên chọn nhầm ngày 02/12, sửa sang 03/12',
          editNote: 'Đổi sang ngày 03/12',
        },
        h.adminUser,
      );

      expect(result.previousId).toBe('att-1');
      expect(result.id).not.toBe('att-1');
      expect(result.workDate).toBe('2026-12-03');
      expect(result.status).toBe('PENDING');

      // Real sessions on old row att-1 MUST be untouched, approval cleared
      const oldRow = h.attendanceRows.find((r) => r.id === 'att-1')!;
      expect((oldRow.sessions as unknown[]).length).toBe(1);
      expect(oldRow.checkInAt).toEqual(new Date('2026-12-02T01:05:00.000Z'));
      expect(oldRow.approvalStatus).toBe('APPROVED');
      expect(oldRow.exceptionType).toBeNull();
      expect(oldRow.approvalRequestNote).toBeNull();

      // Audit logs migrated to new attendance ID (old CREATE + new UPDATE both present!)
      const history = await h.attendanceService.approvalHistory(result.id);
      expect(history).toHaveLength(2);
      expect(history[0].action).toBe('CREATE');
      expect(history[1].action).toBe('UPDATE');
      expect(history[1].editedByManager).toBe(true);
      expect(history[1].changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: 'workDate',
            before: '02/12/2026',
            after: '03/12/2026',
          }),
        ]),
      );
    });

    it('rejects moving workDate when target date already has an active attendance approval', async () => {
      const h = makeEditHarness();
      await expect(
        h.controller.updateWorkApprovalRequest(
          'attendance',
          'att-1',
          { workDate: '2026-12-08' },
          h.adminUser,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects editing APPROVED attendance approval and locked period/payslip dates', async () => {
      const h = makeEditHarness();
      await expect(
        h.controller.updateWorkApprovalRequest(
          'attendance',
          'att-approved',
          { reason: 'Thử sửa đơn đã duyệt' },
          h.adminUser,
        ),
      ).rejects.toThrow(ConflictException);

      // Lock new date timesheet period
      h.setLockedPeriods([
        {
          startDate: new Date('2026-12-03T00:00:00.000Z'),
          endDate: new Date('2026-12-03T00:00:00.000Z'),
          status: 'LOCKED',
        },
      ]);
      await expect(
        h.controller.updateWorkApprovalRequest(
          'attendance',
          'att-1',
          { workDate: '2026-12-03' },
          h.adminUser,
        ),
      ).rejects.toThrow(ConflictException);

      // Unlock timesheet, lock payslip for old month
      h.setLockedPeriods([]);
      h.setLockedPayrollMonths(['2026-12']);
      await expect(
        h.controller.updateWorkApprovalRequest(
          'attendance',
          'att-1',
          { reason: 'Thử sửa khi phiếu lương chốt' },
          h.adminUser,
        ),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('LEAVE source', () => {
    it('edits leaveTypeId, startDate, endDate, reason while preserving PENDING status and writing structured timeline event', async () => {
      const h = makeEditHarness();
      const result = await h.controller.updateWorkApprovalRequest(
        'leave',
        'leave-1',
        {
          leaveTypeId: 'lt-personal',
          startDate: '2026-12-11',
          endDate: '2026-12-11',
          reason: 'Đổi sang nghỉ việc riêng ngày 11/12',
          editNote: 'Đã xác nhận lại với nhân viên',
        },
        h.managerA,
      );

      expect(result.status).toBe('PENDING');
      expect(result.leaveTypeId).toBe('lt-personal');
      expect(result.startDate).toBe('2026-12-11');
      expect(result.endDate).toBe('2026-12-11');
      expect(result.totalDays).toBe(1);
      expect(result.changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: 'leaveTypeId',
            before: 'Nghỉ phép năm',
            after: 'Nghỉ việc riêng',
          }),
          expect.objectContaining({
            field: 'startDate',
            before: '10/12/2026',
            after: '11/12/2026',
          }),
        ]),
      );
      const lastHistory = result.history[result.history.length - 1];
      expect(lastHistory.editedByManager).toBe(true);
      expect(lastHistory.editNote).toBe('Đã xác nhận lại với nhân viên');
      expect(lastHistory.changes?.length).toBeGreaterThanOrEqual(3);
    });

    it('rejects endDate < startDate, inactive leave type, overlapping active leave, and insufficient balance', async () => {
      const h = makeEditHarness();

      await expect(
        h.controller.updateWorkApprovalRequest(
          'leave',
          'leave-1',
          { startDate: '2026-12-12', endDate: '2026-12-11' },
          h.adminUser,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        h.controller.updateWorkApprovalRequest(
          'leave',
          'leave-1',
          { leaveTypeId: 'lt-inactive' },
          h.adminUser,
        ),
      ).rejects.toThrow(BadRequestException);

      // Overlaps leave-other-active (2026-12-20..21)
      await expect(
        h.controller.updateWorkApprovalRequest(
          'leave',
          'leave-1',
          { startDate: '2026-12-19', endDate: '2026-12-20' },
          h.adminUser,
        ),
      ).rejects.toThrow(ConflictException);

      // lt-personal has remaining = 1 day (allocated 2, used 1); requesting 2 days fails
      await expect(
        h.controller.updateWorkApprovalRequest(
          'leave',
          'leave-1',
          {
            leaveTypeId: 'lt-personal',
            startDate: '2026-12-11',
            endDate: '2026-12-12',
          },
          h.adminUser,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('CORRECTION source', () => {
    it('edits workDate, schedule, Ca 2 (add & remove), relinks attendanceId, preserves NEEDS_MORE_INFO, and records history diff', async () => {
      const h = makeEditHarness();

      const edited = await h.controller.updateWorkApprovalRequest(
        'correction',
        'corr-1',
        {
          workDate: '2026-12-03',
          workScheduleId: 'sched-split',
          proposedCheckIn: '2026-12-03T08:00:00+07:00',
          proposedCheckOut: '2026-12-03T12:00:00+07:00',
          proposedCheckIn2: '2026-12-03T13:30:00+07:00',
          proposedCheckOut2: '2026-12-03T17:30:00+07:00',
          reason: 'Sửa lại sang ca gãy ngày 03/12',
          editNote: 'Đối chiếu camera chi nhánh',
        },
        h.managerA,
      );

      expect(edited.status).toBe('NEEDS_MORE_INFO');
      expect(edited.workDate).toBe('2026-12-03');
      // No attendance row on 2026-12-03 -> attendanceId relinked to null
      expect(edited.attendanceId).toBeNull();
      expect(edited.workScheduleId).toBe('sched-split');
      expect(edited.proposedCheckIn2).toBe('2026-12-03T06:30:00.000Z');
      expect(edited.changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: 'workDate',
            before: '02/12/2026',
            after: '03/12/2026',
          }),
          expect.objectContaining({
            field: 'workScheduleId',
            before: 'Ca Hành Chính',
            after: 'Ca Gãy',
          }),
          expect.objectContaining({
            field: 'shift2',
            before: null,
            after: '13:30 – 17:30',
          }),
        ]),
      );

      const lastHistory = edited.history[edited.history.length - 1];
      expect(lastHistory.editedByManager).toBe(true);
      expect(lastHistory.editNote).toBe('Đối chiếu camera chi nhánh');
      expect(lastHistory.changes?.length).toBeGreaterThanOrEqual(3);

      // Remove Ca 2 cleanly
      const removedShift2 = await h.controller.updateWorkApprovalRequest(
        'correction',
        'corr-1',
        {
          proposedCheckIn2: null,
          proposedCheckOut2: null,
          secondBranchId: null,
        },
        h.managerA,
      );
      expect(removedShift2.proposedCheckIn2).toBeNull();
      expect(removedShift2.proposedCheckOut2).toBeNull();
    });

    it('rejects editing APPROVED correction and no-op edits with no changes/editNote', async () => {
      const h = makeEditHarness();

      await expect(
        h.controller.updateWorkApprovalRequest(
          'correction',
          'corr-approved',
          { reason: 'Cố sửa đơn đã duyệt' },
          h.adminUser,
        ),
      ).rejects.toThrow(ConflictException);

      await expect(
        h.controller.updateWorkApprovalRequest(
          'correction',
          'corr-1',
          { reason: 'Quên chấm công ngày 02/12' },
          h.adminUser,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('reviewApproval punch application & WRONG_SCHEDULE boundary', () => {
    it('rejects proposed In/Out edits on WRONG_SCHEDULE, supports manualScheduleTimes on WRONG_SCHEDULE, and applies Ca 1 + Ca 2 punches on MISSED_PUNCH', async () => {
      const h = makeEditHarness();

      // 1. WRONG_SCHEDULE must reject proposedCheckIn / proposedCheckOut
      await expect(
        h.controller.updateWorkApprovalRequest(
          'attendance',
          'att-1',
          {
            exceptionType: 'WRONG_SCHEDULE',
            workScheduleId: 'sched-split',
            proposedCheckIn: '2026-12-02T08:05:00+07:00',
            proposedCheckOut: '2026-12-02T12:00:00+07:00',
            editNote: 'Thử sửa giờ In/Out trên đơn đổi ca',
          },
          h.managerA,
        ),
      ).rejects.toThrow(BadRequestException);

      // 2. Switching to MISSED_PUNCH allows editing Ca 1 + Ca 2 and applies sessions on approval
      await h.controller.updateWorkApprovalRequest(
        'attendance',
        'att-1',
        {
          exceptionType: 'MISSED_PUNCH',
          workScheduleId: 'sched-split',
          proposedCheckIn: '2026-12-02T08:05:00+07:00',
          proposedCheckOut: '2026-12-02T12:00:00+07:00',
          proposedCheckIn2: '2026-12-02T13:30:00+07:00',
          proposedCheckOut2: '2026-12-02T17:35:00+07:00',
          editNote: 'Đổi sang quên chấm công và cập nhật đủ giờ thực tế 2 ca',
        },
        h.managerA,
      );

      await h.attendanceService.reviewApproval(
        'att-1',
        {
          decision: 'APPROVED',
          proposedCheckIn: '2026-12-02T08:05:00+07:00',
          proposedCheckOut: '2026-12-02T12:00:00+07:00',
          proposedCheckIn2: '2026-12-02T13:30:00+07:00',
          proposedCheckOut2: '2026-12-02T17:35:00+07:00',
        },
        { actorId: h.managerA.id },
      );

      const updated = h.attendanceRows.find((r) => r.id === 'att-1')!;
      expect(updated.approvalStatus).toBe('APPROVED');
      // Item 946 Hard Invariant 1: Approval records decision without mutating actual AttendanceSession;
      // EffectiveAttendanceResolver overlays approved Ca 1 + Ca 2 punches onto effective layer!
      const resolved = resolveAttendanceDayFromInputs({
        employeeId: String(updated.employeeId),
        workDate: updated.workDate as Date,
        timezone: 'Asia/Ho_Chi_Minh',
        attendance: updated as never,
      });
      expect(resolved.effective.sessions).toHaveLength(2);
      expect(resolved.effective.sessions[0].checkInAt).toBe('2026-12-02T01:05:00.000Z');
      expect(resolved.effective.sessions[0].checkOutAt).toBe('2026-12-02T05:00:00.000Z');
      expect(resolved.effective.sessions[1].checkInAt).toBe('2026-12-02T06:30:00.000Z');
      expect(resolved.effective.sessions[1].checkOutAt).toBe('2026-12-02T10:35:00.000Z');
      expect(resolved.effective.checkOutAt).toBe('2026-12-02T10:35:00.000Z');
    });

    it('does not overwrite actual session checkInAt when approving LATE_ARRIVAL', async () => {
      const h = makeEditHarness();
      const lateRow = h.attendanceRows.find((r) => r.id === 'att-conflict')!;
      lateRow.checkInAt = new Date('2026-12-08T01:25:00.000Z');
      lateRow.sessions = [
        {
          id: 'sess-late-1',
          attendanceId: 'att-conflict',
          sequence: 1,
          checkInAt: new Date('2026-12-08T01:25:00.000Z'),
          checkOutAt: new Date('2026-12-08T10:00:00.000Z'),
        },
      ];
      lateRow.approvalUpdate = {
        proposedCheckIn: '2026-12-08T01:00:00.000Z',
        items: [
          {
            type: 'LATE_ARRIVAL',
            decision: 'PENDING',
            proposedCheckIn: '2026-12-08T01:00:00.000Z',
          },
        ],
      };

      await h.attendanceService.reviewApproval(
        'att-conflict',
        {
          decision: 'APPROVED',
          proposedCheckIn: '2026-12-08T01:00:00.000Z',
        },
        { actorId: h.managerA.id },
      );

      const updatedLate = h.attendanceRows.find((r) => r.id === 'att-conflict')!;
      const sessions = updatedLate.sessions as Array<MutableRecord>;
      expect((sessions[0].checkInAt as Date).toISOString()).toBe('2026-12-08T01:25:00.000Z');
      const resolvedLate = resolveAttendanceDayFromInputs({
        employeeId: String(updatedLate.employeeId),
        workDate: updatedLate.workDate as Date,
        timezone: 'Asia/Ho_Chi_Minh',
        attendance: updatedLate as never,
      });
      expect(resolvedLate.effective.latePenaltyWaived).toBe(true);
      expect(resolvedLate.effective.checkInAt).toBe('2026-12-08T01:25:00.000Z');
    });
  });
});
