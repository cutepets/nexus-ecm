import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { Prisma } from "@nexus/database";
import { PrismaService } from "../../core/prisma/prisma.service";
import { AuditContext, AuditService } from "../../core/audit/audit.service";
import { StorageService } from "../../core/storage/storage.service";
import {
  branchIdsForPeriod,
  permissionScope,
  RequestUser,
} from "../../common/decorators/current-user.decorator";
import {
  isoDateInTimeZone,
  loadCompanyTimezone,
  resolveSafeTimezone,
  workDateFromIsoDate,
  zonedDayBoundsUtc,
} from "../../common/utils/company-time";
import { DailyAttendanceCalculator } from "./payslips/daily-attendance.calculator";
import {
  TimesheetAttendanceApprovalHistoryItem,
  TimesheetAttendanceApprovalItem,
  TimesheetEntryDetailAttendance,
  TimesheetEntryDetailCorrectionRequest,
  TimesheetEntryDetailResponse,
  TimesheetEntryDetailSession,
  TimesheetManualScheduleTimes,
  TimesheetSafeActor,
  TimesheetSafeBranch,
  TimesheetSafeLocation,
} from "./dto/timesheet.dto";

type AttendanceApprovalUpdatePayload = {
  reviewState?: string;
  items?: TimesheetAttendanceApprovalItem[];
  manualLatePenalty?: number;
  latePenaltyWaived?: boolean;
  manualReward?: number;
  manualScheduleTimes?: TimesheetManualScheduleTimes;
};

@Injectable()
export class TimesheetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly storage?: StorageService,
    @Optional() private readonly dailyAttendance?: DailyAttendanceCalculator,
  ) {}

  async list() {
    return this.prisma.timesheetPeriod.findMany({
      include: { _count: { select: { entries: true } } },
      orderBy: { startDate: "desc" },
    });
  }

  async create(
    startDateValue: string,
    endDateValue: string,
    ctx: AuditContext,
  ) {
    const startDate = this.day(startDateValue);
    const endDate = this.day(endDateValue);
    if (endDate < startDate)
      throw new BadRequestException(
        "Ngày kết thúc kỳ công phải sau ngày bắt đầu",
      );
    const period = await this.prisma.timesheetPeriod.create({
      data: { startDate, endDate },
    });
    await this.audit.record({
      action: "CREATE",
      entity: "TimesheetPeriod",
      entityId: period.id,
      after: period,
      ctx,
    });
    return period;
  }

  async remove(id: string, ctx: AuditContext) {
    const period = await this.getPeriod(id);
    if (period.status !== "DRAFT")
      throw new BadRequestException(
        "Chỉ có thể xóa kỳ bảng công ở trạng thái nháp",
      );
    await this.prisma.timesheetPeriod.delete({ where: { id } });
    await this.audit.record({
      action: "DELETE",
      entity: "TimesheetPeriod",
      entityId: id,
      before: period,
      ctx,
    });
    return { success: true };
  }

  async entries(id: string, employeeId?: string, user?: RequestUser) {
    const period = await this.getPeriod(id);
    const where: Prisma.TimesheetEntryWhereInput = { periodId: id };

    if (user) {
      const scope = permissionScope(user, "timesheet:read");
      if (scope === "NONE") {
        throw new ForbiddenException("Không có quyền xem bảng công");
      }
      if (scope === "SELF") {
        if (!user.employeeId) {
          throw new ForbiddenException("Tài khoản chưa liên kết nhân viên");
        }
        if (employeeId && employeeId !== user.employeeId) {
          throw new ForbiddenException(
            "Chỉ được xem bảng công của chính mình",
          );
        }
        where.employeeId = user.employeeId;
      } else if (scope === "BRANCH") {
        const periodBranches = branchIdsForPeriod(
          user,
          period.startDate,
          period.endDate,
        );
        const baseBranchIds = periodBranches.length
          ? periodBranches
          : [
              ...new Set(
                (user.branchAssignments ?? []).map((item) => item.branchId),
              ),
            ];
        const allowedBranchIds = user.primaryBranchId
          ? [...new Set([...baseBranchIds, user.primaryBranchId])]
          : baseBranchIds;
        if (!allowedBranchIds.length) {
          if (employeeId) {
            throw new ForbiddenException(
              "Không có quyền xem bảng công ngoài chi nhánh được phân quyền",
            );
          }
          return [];
        }
        const branchEmployeeWhere: Prisma.EmployeeWhereInput = {
          OR: [
            { primaryBranchId: { in: allowedBranchIds } },
            {
              branchAssignments: {
                some: {
                  branchId: { in: allowedBranchIds },
                  effectiveFrom: { lte: period.endDate },
                  OR: [
                    { effectiveTo: null },
                    { effectiveTo: { gte: period.startDate } },
                  ],
                },
              },
            },
          ],
        };
        if (employeeId) {
          const allowed = await this.prisma.employee.findFirst({
            where: { id: employeeId, ...branchEmployeeWhere },
            select: { id: true },
          });
          if (!allowed) {
            throw new ForbiddenException(
              "Không có quyền xem bảng công ngoài chi nhánh được phân quyền",
            );
          }
          where.employeeId = employeeId;
        } else {
          where.employee = branchEmployeeWhere;
        }
      } else if (employeeId) {
        where.employeeId = employeeId;
      }
    } else if (employeeId) {
      where.employeeId = employeeId;
    }

    const rows = await this.prisma.timesheetEntry.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            employeeNo: true,
            fullName: true,
            employmentType: true,
          },
        },
      },
      orderBy: [{ employee: { fullName: "asc" } }, { workDate: "asc" }],
    });
    return rows.map((row) => {
      const snap = this.asPlainObject(row.sourceSnapshot);
      const snapMode =
        snap?.workUnitMode === "HOURLY"
          ? ("HOURLY" as const)
          : snap?.workUnitMode === "DAILY"
            ? ("DAILY" as const)
            : row.employee?.employmentType === "PART_TIME"
              ? ("HOURLY" as const)
              : ("DAILY" as const);
      const workUnitLabel: "ngày" | "giờ" =
        snapMode === "HOURLY" ? "giờ" : "ngày";
      return {
        ...row,
        workUnitMode: snapMode,
        workUnitLabel,
        gracePoolSummary:
          snap && typeof snap.gracePoolSummary === "object" && snap.gracePoolSummary !== null
            ? snap.gracePoolSummary
            : null,
      };
    });
  }

  async getEntryDetail(
    entryId: string,
    user: RequestUser,
  ): Promise<TimesheetEntryDetailResponse> {
    const scope = permissionScope(user, "timesheet:read");
    if (scope === "NONE") {
      throw new ForbiddenException("Không có quyền xem chi tiết bảng công");
    }

    const entry = await this.prisma.timesheetEntry.findUnique({
      where: { id: entryId },
      select: {
        id: true,
        periodId: true,
        employeeId: true,
        workDate: true,
        attendanceId: true,
        scheduledMinutes: true,
        workedMinutes: true,
        roundedWorkMinutes: true,
        workUnits: true,
        lateMinutes: true,
        earlyLeaveMinutes: true,
        effectiveLateMinutes: true,
        effectiveEarlyLeaveMinutes: true,
        latePenalty: true,
        earlyLeavePenalty: true,
        missingPunch: true,
        missingPunchPenalty: true,
        overtimeMinutes: true,
        overtimeApprovedMinutes: true,
        isHoliday: true,
        holidayBonusPercent: true,
        isPaidHoliday: true,
        sourceSnapshot: true,
        createdAt: true,
        updatedAt: true,
        period: {
          select: {
            id: true,
            startDate: true,
            endDate: true,
            status: true,
            lockedAt: true,
            reopenedAt: true,
            reopenReason: true,
          },
        },
        employee: {
          select: {
            id: true,
            employeeNo: true,
            fullName: true,
            jobTitle: true,
            workStatus: true,
            employmentType: true,
            primaryBranchId: true,
            department: {
              select: { id: true, code: true, name: true },
            },
            primaryBranch: {
              select: { id: true, code: true, name: true },
            },
            branchAssignments: {
              select: {
                branchId: true,
                effectiveFrom: true,
                effectiveTo: true,
                branch: { select: { id: true, code: true, name: true } },
              },
              orderBy: { effectiveFrom: "desc" },
            },
          },
        },
      },
    });

    if (!entry) {
      throw new NotFoundException("Không tìm thấy dòng bảng công");
    }

    const companyTimezone = await loadCompanyTimezone(this.prisma);
    const workDateIso = isoDateInTimeZone(entry.workDate, companyTimezone);
    const workDateDb = workDateFromIsoDate(workDateIso);
    const workDateEnd = new Date(workDateDb.getTime() + 86_400_000 - 1);
    const { start: vnDayStart, end: vnDayEnd } = zonedDayBoundsUtc(
      workDateIso,
      companyTimezone,
    );

    const activeBranchAssignments = (entry.employee.branchAssignments ?? []).filter(
      (assignment) =>
        assignment.effectiveFrom <= workDateEnd &&
        (!assignment.effectiveTo || assignment.effectiveTo >= workDateDb),
    );

    if (scope === "SELF") {
      if (!user.employeeId || entry.employeeId !== user.employeeId) {
        throw new ForbiddenException(
          "Chỉ được xem chi tiết bảng công của chính mình",
        );
      }
    } else if (scope === "BRANCH") {
      const periodBranchIds = branchIdsForPeriod(user, workDateDb, workDateEnd);
      const allowedBranchIds = user.primaryBranchId
        ? [...new Set([...periodBranchIds, user.primaryBranchId])]
        : periodBranchIds;
      const employeeBranchIds = new Set<string>([
        ...(entry.employee.primaryBranchId
          ? [entry.employee.primaryBranchId]
          : []),
        ...activeBranchAssignments.map((assignment) => assignment.branchId),
      ]);
      const hasBranchAccess = allowedBranchIds.some((branchId) =>
        employeeBranchIds.has(branchId),
      );
      if (!hasBranchAccess) {
        throw new ForbiddenException(
          "Không có quyền xem chi tiết bảng công ngoài chi nhánh được phân quyền",
        );
      }
    }

    const attendanceSelect = {
      id: true,
      employeeId: true,
      workDate: true,
      checkInAt: true,
      checkOutAt: true,
      checkInLat: true,
      checkInLng: true,
      checkOutLat: true,
      checkOutLng: true,
      checkInPhotoUrl: true,
      checkOutPhotoUrl: true,
      checkInLocationId: true,
      checkOutLocationId: true,
      checkInAccuracyMeters: true,
      checkOutAccuracyMeters: true,
      checkInDistanceMeters: true,
      checkOutDistanceMeters: true,
      geofenceReason: true,
      matchScore: true,
      livenessPassed: true,
      livenessChallenge: true,
      livenessPolicy: true,
      approvalStatus: true,
      exceptionType: true,
      approvalRequestNote: true,
      approvalUpdate: true,
      approvalEvidencePhotoUrls: true,
      manualWorkScheduleId: true,
      manualWorkScheduleName: true,
      latePenaltyWaived: true,
      approvalReviewedAt: true,
      approvalReviewedById: true,
      approvalReviewNote: true,
      status: true,
      createdAt: true,
      sessions: {
        orderBy: [{ checkInAt: "asc" as const }, { sequence: "asc" as const }],
        select: {
          id: true,
          attendanceId: true,
          sequence: true,
          checkInAt: true,
          checkOutAt: true,
          checkInLocationId: true,
          checkOutLocationId: true,
          checkInPhotoUrl: true,
          checkOutPhotoUrl: true,
          checkInLat: true,
          checkInLng: true,
          checkOutLat: true,
          checkOutLng: true,
          checkInAccuracyMeters: true,
          checkOutAccuracyMeters: true,
          checkInDistanceMeters: true,
          checkOutDistanceMeters: true,
          checkOutUpdateCount: true,
          createdAt: true,
          updatedAt: true,
        },
      },
    };

    const attendanceRecord =
      (entry.attendanceId
        ? await this.prisma.attendance.findUnique({
            where: { id: entry.attendanceId },
            select: attendanceSelect,
          })
        : null) ??
      (await this.prisma.attendance.findUnique({
        where: {
          employeeId_workDate: {
            employeeId: entry.employeeId,
            workDate: workDateDb,
          },
        },
        select: attendanceSelect,
      }));

    const rawCorrectionRequests =
      await this.prisma.attendanceCorrectionRequest.findMany({
        where: {
          employeeId: entry.employeeId,
          OR: [
            ...(attendanceRecord ? [{ attendanceId: attendanceRecord.id }] : []),
            { workDate: workDateDb },
            { proposedCheckIn: { gte: vnDayStart, lt: vnDayEnd } },
            {
              AND: [
                { proposedCheckIn: null },
                { proposedCheckOut: { gte: vnDayStart, lt: vnDayEnd } },
              ],
            },
          ],
        },
        select: {
          id: true,
          employeeId: true,
          attendanceId: true,
          workDate: true,
          proposedCheckIn: true,
          proposedCheckOut: true,
          reason: true,
          evidencePhotoUrl: true,
          evidencePhotoUrls: true,
          status: true,
          reviewedById: true,
          reviewedAt: true,
          reviewNote: true,
          createdAt: true,
          updatedAt: true,
          history: {
            select: {
              id: true,
              action: true,
              actorId: true,
              note: true,
              snapshot: true,
              createdAt: true,
            },
            orderBy: { createdAt: "asc" },
          },
        },
        orderBy: { createdAt: "desc" },
      });

    const correctionRequestsForDay = rawCorrectionRequests.filter((request) => {
      if (attendanceRecord && request.attendanceId === attendanceRecord.id) {
        return true;
      }
      if (isoDateInTimeZone(request.workDate, companyTimezone) === workDateIso) {
        return true;
      }
      if (
        request.proposedCheckIn &&
        request.proposedCheckIn >= vnDayStart &&
        request.proposedCheckIn < vnDayEnd
      ) {
        return true;
      }
      if (
        !request.proposedCheckIn &&
        request.proposedCheckOut &&
        request.proposedCheckOut >= vnDayStart &&
        request.proposedCheckOut < vnDayEnd
      ) {
        return true;
      }
      return false;
    });

    const locationIds = [
      ...new Set(
        [
          attendanceRecord?.checkInLocationId,
          attendanceRecord?.checkOutLocationId,
          ...(attendanceRecord?.sessions ?? []).flatMap((session) => [
            session.checkInLocationId,
            session.checkOutLocationId,
          ]),
        ].filter((id): id is string => Boolean(id)),
      ),
    ];

    const actorIds = [
      ...new Set(
        [
          attendanceRecord?.approvalReviewedById,
          ...correctionRequestsForDay.flatMap((request) => [
            request.reviewedById,
            ...request.history.map((historyItem) => historyItem.actorId),
          ]),
        ].filter((id): id is string => Boolean(id)),
      ),
    ];

    const [locations, actors, rawApprovalAuditLogs] = await Promise.all([
      locationIds.length
        ? this.prisma.branchLocation.findMany({
            where: { id: { in: locationIds } },
            select: {
              id: true,
              code: true,
              name: true,
              address: true,
              branchId: true,
              branch: { select: { id: true, code: true, name: true } },
            },
          })
        : Promise.resolve([]),
      actorIds.length
        ? this.prisma.user.findMany({
            where: { id: { in: actorIds } },
            select: { id: true, fullName: true, email: true },
          })
        : Promise.resolve([]),
      attendanceRecord
        ? this.prisma.auditLog.findMany({
            where: {
              entity: "AttendanceApprovalRequest",
              entityId: attendanceRecord.id,
            },
            select: {
              id: true,
              action: true,
              after: true,
              createdAt: true,
              actor: { select: { id: true, fullName: true, email: true } },
            },
            orderBy: { createdAt: "asc" },
          })
        : Promise.resolve([]),
    ]);

    const locationById = new Map<string, TimesheetSafeLocation>(
      locations.map((loc): [string, TimesheetSafeLocation] => [
        loc.id,
        {
          id: loc.id,
          code: loc.code,
          name: loc.name,
          address: loc.address ?? null,
          branchId: loc.branchId,
          branchName: loc.branch.name,
        },
      ]),
    );

    const actorById = new Map<string, TimesheetSafeActor>(
      actors.map((actor): [string, TimesheetSafeActor] => [
        actor.id,
        {
          id: actor.id,
          fullName: actor.fullName,
          email: actor.email,
        },
      ]),
    );

    const orderedSessions = [...(attendanceRecord?.sessions ?? [])].sort(
      (a, b) =>
        a.checkInAt.getTime() - b.checkInAt.getTime() ||
        a.sequence - b.sequence,
    );

    const sessions: TimesheetEntryDetailSession[] = await Promise.all(
      orderedSessions.map(async (session) => {
        const checkInLocationDetail = session.checkInLocationId
          ? (locationById.get(session.checkInLocationId) ?? null)
          : null;
        const checkOutLocationDetail = session.checkOutLocationId
          ? (locationById.get(session.checkOutLocationId) ?? null)
          : null;
        const sessionBranchName =
          [
            ...new Set(
              [
                checkInLocationDetail?.branchName,
                checkOutLocationDetail?.branchName,
              ].filter((name): name is string => Boolean(name)),
            ),
          ].join(", ") || null;

        return {
          id: session.id,
          attendanceId: session.attendanceId,
          sequence: session.sequence,
          checkInAt: session.checkInAt.toISOString(),
          checkOutAt: session.checkOutAt ? session.checkOutAt.toISOString() : null,
          checkInLat: session.checkInLat ?? null,
          checkInLng: session.checkInLng ?? null,
          checkOutLat: session.checkOutLat ?? null,
          checkOutLng: session.checkOutLng ?? null,
          checkInAccuracyMeters: session.checkInAccuracyMeters ?? null,
          checkOutAccuracyMeters: session.checkOutAccuracyMeters ?? null,
          checkInDistanceMeters: session.checkInDistanceMeters ?? null,
          checkOutDistanceMeters: session.checkOutDistanceMeters ?? null,
          checkInLocationId: session.checkInLocationId ?? null,
          checkOutLocationId: session.checkOutLocationId ?? null,
          checkInLocation: checkInLocationDetail?.branchName ?? null,
          checkOutLocation: checkOutLocationDetail?.branchName ?? null,
          checkInLocationDetail,
          checkOutLocationDetail,
          attendanceBranchName: sessionBranchName,
          checkInPhoto: await this.signPhoto(session.checkInPhotoUrl),
          checkOutPhoto: await this.signPhoto(session.checkOutPhotoUrl),
          checkOutUpdateCount: session.checkOutUpdateCount,
          createdAt: session.createdAt.toISOString(),
          updatedAt: session.updatedAt.toISOString(),
        };
      }),
    );

    const correctionRequests: TimesheetEntryDetailCorrectionRequest[] =
      await Promise.all(
        correctionRequestsForDay.map(async (request) => {
          const uniquePhotoKeys = [
            ...new Set(
              [
                request.evidencePhotoUrl,
                ...(request.evidencePhotoUrls ?? []),
              ].filter((key): key is string => Boolean(key)),
            ),
          ];
          const signedPhotos = (
            await Promise.all(uniquePhotoKeys.map((key) => this.signPhoto(key)))
          ).filter((url): url is string => Boolean(url));

          const reviewedBy = request.reviewedById
            ? (actorById.get(request.reviewedById) ?? null)
            : null;
          const approvedBy = request.status === "APPROVED" ? reviewedBy : null;

          return {
            id: request.id,
            employeeId: request.employeeId,
            attendanceId: request.attendanceId ?? null,
            workDate: isoDateInTimeZone(request.workDate, companyTimezone),
            proposedCheckIn: request.proposedCheckIn
              ? request.proposedCheckIn.toISOString()
              : null,
            proposedCheckOut: request.proposedCheckOut
              ? request.proposedCheckOut.toISOString()
              : null,
            reason: request.reason,
            evidencePhoto: signedPhotos[0] ?? null,
            evidencePhotos: signedPhotos,
            hasEvidencePhoto: signedPhotos.length > 0,
            status: request.status,
            reviewedById: request.reviewedById ?? null,
            reviewedBy,
            approvedBy,
            reviewedAt: request.reviewedAt
              ? request.reviewedAt.toISOString()
              : null,
            reviewNote: request.reviewNote ?? null,
            approvals: request.history.map((item) => ({
              id: item.id,
              action: item.action,
              actorId: item.actorId ?? null,
              actor: item.actorId ? (actorById.get(item.actorId) ?? null) : null,
              note: item.note ?? null,
              snapshot: this.asPlainObject(item.snapshot),
              createdAt: item.createdAt.toISOString(),
            })),
            createdAt: request.createdAt.toISOString(),
            updatedAt: request.updatedAt.toISOString(),
          };
        }),
      );

    const approvalUpdate =
      (this.asPlainObject(
        attendanceRecord?.approvalUpdate,
      ) as AttendanceApprovalUpdatePayload | null) ?? {};
    const approvalItems: TimesheetAttendanceApprovalItem[] =
      Array.isArray(approvalUpdate.items) && approvalUpdate.items.length
        ? approvalUpdate.items
        : attendanceRecord?.exceptionType
          ? [
              {
                type: attendanceRecord.exceptionType,
                decision: attendanceRecord.approvalStatus,
              },
            ]
          : [];
    const approvalReasons =
      Array.isArray(approvalUpdate.items) && approvalUpdate.items.length
        ? approvalUpdate.items.map((item) => item.type)
        : attendanceRecord?.exceptionType
          ? [attendanceRecord.exceptionType]
          : [];
    const lateArrivalItem = approvalItems.find(
      (item) => item.type === "LATE_ARRIVAL",
    );
    const missedPunchItem = approvalItems.find(
      (item) => item.type === "MISSED_PUNCH",
    );
    const approvedMissedPunch = approvalItems.find(
      (item) => item.type === "MISSED_PUNCH" && item.decision === "APPROVED",
    );

    const approvalHistory: TimesheetAttendanceApprovalHistoryItem[] =
      rawApprovalAuditLogs.map((log) => {
        const after = this.asPlainObject(log.after) ?? {};
        const operation =
          typeof after.operation === "string" ? after.operation : undefined;
        const status =
          typeof after.approvalStatus === "string"
            ? after.approvalStatus
            : undefined;
        const detailAction =
          operation ??
          (log.action === "CREATE"
            ? "CREATE"
            : log.action === "APPROVE"
              ? "APPROVE"
              : log.action === "REJECT"
                ? "REJECT"
                : log.action === "DELETE"
                  ? "DELETE"
                  : after.action === "CANCEL_APPROVAL"
                    ? "CANCEL_APPROVAL"
                    : status === "NEEDS_MORE_INFO"
                      ? "NEEDS_MORE_INFO"
                      : status === "APPROVED"
                        ? "APPROVE"
                        : status === "REJECTED"
                          ? "REJECT"
                          : "UPDATE");
        return {
          id: log.id,
          action: log.action,
          detailAction,
          note: typeof after.note === "string" ? after.note : null,
          createdAt: log.createdAt.toISOString(),
          actor: log.actor
            ? {
                id: log.actor.id,
                fullName: log.actor.fullName,
                email: log.actor.email,
              }
            : null,
        };
      });

    let attendance: TimesheetEntryDetailAttendance | null = null;
    if (attendanceRecord) {
      const checkInLocation = attendanceRecord.checkInLocationId
        ? (locationById.get(attendanceRecord.checkInLocationId) ?? null)
        : null;
      const checkOutLocation = attendanceRecord.checkOutLocationId
        ? (locationById.get(attendanceRecord.checkOutLocationId) ?? null)
        : null;
      const attendanceBranchName =
        [
          ...new Set(
            [
              checkInLocation?.branchName,
              checkOutLocation?.branchName,
              ...sessions.flatMap((session) => [
                session.checkInLocation,
                session.checkOutLocation,
              ]),
            ].filter((name): name is string => Boolean(name)),
          ),
        ].join(", ") || null;

      const latestCorrection = correctionRequests[0];
      const approvalDisplayStatus =
        latestCorrection?.status ??
        (attendanceRecord.approvalRequestNote ||
        approvalItems.length > 0 ||
        attendanceRecord.exceptionType
          ? (approvalUpdate.reviewState ?? attendanceRecord.approvalStatus)
          : null);

      const fallbackCheckInKey =
        attendanceRecord.checkInPhotoUrl ??
        orderedSessions[0]?.checkInPhotoUrl ??
        null;
      const fallbackCheckOutKey =
        attendanceRecord.checkOutPhotoUrl ??
        [...orderedSessions]
          .reverse()
          .find((session) => Boolean(session.checkOutPhotoUrl))
          ?.checkOutPhotoUrl ??
        null;

      const approvalEvidencePhotos = (
        await Promise.all(
          (attendanceRecord.approvalEvidencePhotoUrls ?? []).map((key) =>
            this.signPhoto(key),
          ),
        )
      ).filter((url): url is string => Boolean(url));

      attendance = {
        id: attendanceRecord.id,
        employeeId: attendanceRecord.employeeId,
        workDate: isoDateInTimeZone(attendanceRecord.workDate, companyTimezone),
        status: attendanceRecord.status,
        checkInAt: attendanceRecord.checkInAt
          ? attendanceRecord.checkInAt.toISOString()
          : null,
        checkOutAt: attendanceRecord.checkOutAt
          ? attendanceRecord.checkOutAt.toISOString()
          : null,
        checkInPhoto: await this.signPhoto(fallbackCheckInKey),
        checkOutPhoto: await this.signPhoto(fallbackCheckOutKey),
        checkInLat: attendanceRecord.checkInLat ?? null,
        checkInLng: attendanceRecord.checkInLng ?? null,
        checkOutLat: attendanceRecord.checkOutLat ?? null,
        checkOutLng: attendanceRecord.checkOutLng ?? null,
        checkInAccuracyMeters: attendanceRecord.checkInAccuracyMeters ?? null,
        checkOutAccuracyMeters: attendanceRecord.checkOutAccuracyMeters ?? null,
        checkInDistanceMeters: attendanceRecord.checkInDistanceMeters ?? null,
        checkOutDistanceMeters: attendanceRecord.checkOutDistanceMeters ?? null,
        checkInLocationId: attendanceRecord.checkInLocationId ?? null,
        checkOutLocationId: attendanceRecord.checkOutLocationId ?? null,
        checkInLocation,
        checkOutLocation,
        attendanceBranchName,
        geofenceReason: attendanceRecord.geofenceReason ?? null,
        matchScore: attendanceRecord.matchScore ?? null,
        livenessPassed: attendanceRecord.livenessPassed,
        livenessChallenge: attendanceRecord.livenessChallenge ?? null,
        livenessPolicy: attendanceRecord.livenessPolicy ?? null,
        manualWorkScheduleId: attendanceRecord.manualWorkScheduleId ?? null,
        manualWorkScheduleName: attendanceRecord.manualWorkScheduleName ?? null,
        manualScheduleTimes: approvalUpdate.manualScheduleTimes ?? null,
        latePenaltyWaived: Boolean(
          attendanceRecord.latePenaltyWaived || approvalUpdate.latePenaltyWaived,
        ),
        manualLatePenalty:
          approvalUpdate.manualLatePenalty !== undefined
            ? Number(approvalUpdate.manualLatePenalty)
            : null,
        manualReward:
          approvalUpdate.manualReward !== undefined
            ? Number(approvalUpdate.manualReward)
            : null,
        missingPunchPenaltyOverride:
          missedPunchItem?.missingPunchPenalty !== undefined
            ? Number(missedPunchItem.missingPunchPenalty)
            : null,
        approvalStatus: attendanceRecord.approvalStatus,
        approvalDisplayStatus,
        exceptionType: attendanceRecord.exceptionType ?? null,
        approvalReasons,
        approvalItems,
        approvalRequestNote: attendanceRecord.approvalRequestNote ?? null,
        approvalReviewNote: attendanceRecord.approvalReviewNote ?? null,
        approvalReviewedAt: attendanceRecord.approvalReviewedAt
          ? attendanceRecord.approvalReviewedAt.toISOString()
          : null,
        approvalReviewedBy: attendanceRecord.approvalReviewedById
          ? (actorById.get(attendanceRecord.approvalReviewedById) ?? null)
          : null,
        approvalEvidencePhotos,
        approvalHistory,
        createdAt: attendanceRecord.createdAt.toISOString(),
      };
    }

    const sourceSnapshot = this.asPlainObject(entry.sourceSnapshot);
    const snapshotWaiverNote =
      sourceSnapshot && typeof sourceSnapshot.latePenaltyWaiverNote === "string"
        ? sourceSnapshot.latePenaltyWaiverNote
        : null;
    const snapshotPenaltyNote =
      sourceSnapshot && typeof sourceSnapshot.penaltyNote === "string"
        ? sourceSnapshot.penaltyNote
        : null;

    const latePenaltyWaived = Boolean(
      attendance?.latePenaltyWaived ||
        (sourceSnapshot && sourceSnapshot.latePenaltyWaived === true),
    );
    const latePenaltyWaiverNote = latePenaltyWaived
      ? (lateArrivalItem?.note ??
        attendance?.approvalReviewNote ??
        attendance?.approvalRequestNote ??
        snapshotWaiverNote ??
        null)
      : null;

    const missingPunchPenaltyNumber = Number(entry.missingPunchPenalty);
    const missingPunchPenaltyWaived = Boolean(
      (entry.missingPunch || approvedMissedPunch) &&
        missingPunchPenaltyNumber === 0 &&
        (approvedMissedPunch?.missingPunchPenalty === 0 ||
          Boolean(approvedMissedPunch)),
    );

    const penaltyNotes = [
      ...new Set(
        [
          latePenaltyWaiverNote,
          approvedMissedPunch?.note,
          attendance?.approvalReviewNote,
          snapshotPenaltyNote,
        ].filter(
          (note): note is string =>
            typeof note === "string" && note.trim().length > 0,
        ),
      ),
    ];

    const periodStartIso = isoDateInTimeZone(
      entry.period.startDate,
      companyTimezone,
    );
    const periodEndIso = isoDateInTimeZone(
      entry.period.endDate,
      companyTimezone,
    );
    const [periodYearStr, periodMonthStr] = periodEndIso.split("-");

    const resolvedBranch: TimesheetSafeBranch | null =
      entry.employee.primaryBranch ??
      activeBranchAssignments[0]?.branch ??
      null;

    const resolvedWorkUnitMode: "DAILY" | "HOURLY" =
      sourceSnapshot?.workUnitMode === "HOURLY"
        ? "HOURLY"
        : sourceSnapshot?.workUnitMode === "DAILY"
          ? "DAILY"
          : entry.employee.employmentType === "PART_TIME"
            ? "HOURLY"
            : "DAILY";
    const resolvedWorkUnitLabel: "ngày" | "giờ" =
      resolvedWorkUnitMode === "HOURLY" ? "giờ" : "ngày";
    const resolvedGracePoolSummary =
      sourceSnapshot &&
      typeof sourceSnapshot.gracePoolSummary === "object" &&
      sourceSnapshot.gracePoolSummary !== null
        ? (sourceSnapshot.gracePoolSummary as TimesheetEntryDetailResponse["entry"]["gracePoolSummary"])
        : null;
    const resolvedHolidayName =
      sourceSnapshot && typeof sourceSnapshot.holidayName === "string"
        ? sourceSnapshot.holidayName
        : null;

    return {
      timezone: companyTimezone,
      workDate: workDateIso,
      entry: {
        id: entry.id,
        periodId: entry.periodId,
        employeeId: entry.employeeId,
        attendanceId: entry.attendanceId ?? null,
        workDate: workDateIso,
        scheduledMinutes: entry.scheduledMinutes,
        workedMinutes: entry.workedMinutes,
        roundedWorkMinutes: entry.roundedWorkMinutes,
        workUnits: Number(entry.workUnits),
        workUnitMode: resolvedWorkUnitMode,
        workUnitLabel: resolvedWorkUnitLabel,
        lateMinutes: entry.lateMinutes,
        earlyLeaveMinutes: entry.earlyLeaveMinutes,
        effectiveLateMinutes: entry.effectiveLateMinutes ?? entry.lateMinutes,
        effectiveEarlyLeaveMinutes:
          entry.effectiveEarlyLeaveMinutes ?? entry.earlyLeaveMinutes,
        latePenalty: Number(entry.latePenalty),
        earlyLeavePenalty: Number(entry.earlyLeavePenalty ?? 0),
        latePenaltyWaived,
        latePenaltyWaiverNote,
        missingPunch: entry.missingPunch,
        missingPunchPenalty: missingPunchPenaltyNumber,
        missingPunchPenaltyWaived,
        penaltyNote: penaltyNotes.length ? penaltyNotes.join("; ") : null,
        manualReward: attendance?.manualReward ?? null,
        overtimeMinutes: entry.overtimeMinutes,
        overtimeApprovedMinutes: entry.overtimeApprovedMinutes,
        isHoliday: Boolean(entry.isHoliday),
        holidayName: resolvedHolidayName,
        holidayBonusPercent: Number(entry.holidayBonusPercent ?? 0),
        isPaidHoliday: Boolean(entry.isPaidHoliday),
        gracePoolSummary: resolvedGracePoolSummary,
        sourceSnapshot,
        createdAt: entry.createdAt.toISOString(),
        updatedAt: entry.updatedAt.toISOString(),
        period: {
          id: entry.period.id,
          startDate: periodStartIso,
          endDate: periodEndIso,
          month: Number(periodMonthStr),
          year: Number(periodYearStr),
          status: entry.period.status,
          lockedAt: entry.period.lockedAt
            ? entry.period.lockedAt.toISOString()
            : null,
          reopenedAt: entry.period.reopenedAt
            ? entry.period.reopenedAt.toISOString()
            : null,
          reopenReason: entry.period.reopenReason ?? null,
        },
        employee: {
          id: entry.employee.id,
          employeeNo: entry.employee.employeeNo,
          fullName: entry.employee.fullName,
          jobTitle: entry.employee.jobTitle,
          workStatus: entry.employee.workStatus,
          employmentType: entry.employee.employmentType,
          department: entry.employee.department
            ? {
                id: entry.employee.department.id,
                code: entry.employee.department.code,
                name: entry.employee.department.name,
              }
            : null,
        },
        branch: resolvedBranch
          ? {
              id: resolvedBranch.id,
              code: resolvedBranch.code,
              name: resolvedBranch.name,
            }
          : null,
      },
      attendance,
      sessions,
      correctionRequests,
    };
  }

  async recalculate(id: string, ctx: AuditContext) {
    const period = await this.getPeriod(id);
    if (period.status === "LOCKED")
      throw new ConflictException(
        "Kỳ bảng công đã chốt; hãy mở lại trước khi tính lại",
      );
    const [activeEmployees, attendanceEmployees, config] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          deletedAt: null,
          workStatus: { notIn: ["INACTIVE", "ABANDONED"] },
        },
        select: { id: true },
      }),
      this.prisma.attendance.findMany({
        where: { workDate: { gte: period.startDate, lte: period.endDate } },
        select: { employeeId: true },
        distinct: ["employeeId"],
      }),
      this.prisma.companySetting.findUniqueOrThrow({
        where: { id: "default" },
        select: {
          timezone: true,
          workUnitMode: true,
          latePenaltyPerMinute: true,
          missingPunchPenalty: true,
        },
      }),
    ]);

    const employeeIds = [
      ...new Set([
        ...activeEmployees.map((employee) => employee.id),
        ...attendanceEmployees.map((item) => item.employeeId),
      ]),
    ];

    const calculator =
      this.dailyAttendance ?? new DailyAttendanceCalculator(this.prisma);
    const dailyMap = await calculator.calculateRange({
      employeeIds,
      startDate: period.startDate,
      endDate: period.endDate,
      timezone: resolveSafeTimezone(config.timezone),
      asOfDate: new Date(),
    });

    let written = 0;
    const retainedEntryIds: string[] = [];
    for (const employeeId of employeeIds) {
      const days = dailyMap.get(employeeId) ?? [];
      for (const day of days) {
        if (!day.isScheduledDay && !day.approvedAttendanceId) continue;
        const computed = {
          scheduledMinutes: day.scheduledMinutes,
          workedMinutes: day.workedMinutes,
          roundedWorkMinutes: day.roundedWorkMinutes,
          workUnits: new Prisma.Decimal(day.timesheetWorkUnits),
          lateMinutes: day.lateMinutes,
          earlyLeaveMinutes: day.earlyLeaveMinutes,
          effectiveLateMinutes: day.effectiveLateMinutes ?? day.lateMinutes,
          effectiveEarlyLeaveMinutes:
            day.effectiveEarlyLeaveMinutes ?? day.earlyLeaveMinutes,
          latePenalty: new Prisma.Decimal(day.latePenalty),
          earlyLeavePenalty: new Prisma.Decimal(day.earlyLeavePenalty ?? 0),
          missingPunch: day.missingPunch,
          missingPunchPenalty: new Prisma.Decimal(day.missingPunchPenalty),
          overtimeMinutes: day.overtimeMinutes,
          overtimeApprovedMinutes: day.overtimeApprovedMinutes,
          isHoliday: Boolean(day.isHoliday),
          holidayBonusPercent: new Prisma.Decimal(day.holidayBonusPercent ?? 0),
          isPaidHoliday: Boolean(day.isPaidHoliday),
          sourceSnapshot: {
            schedule: day.schedule,
            scheduleSource: day.scheduleSource,
            attendanceId: day.approvedAttendanceId,
            latePenaltyWaived: day.latePenaltyWaived,
            workUnitMode: day.workUnitMode ?? "DAILY",
            workUnitLabel: day.workUnitLabel ?? "ngày",
            roundedRegularMinutes:
              day.roundedRegularMinutes ?? day.regularWorkedMinutes,
            holidayName: day.holidayName ?? null,
            gracePoolSummary: day.gracePoolSummary ?? null,
          } as Prisma.InputJsonValue,
        };
        const entry = await this.prisma.timesheetEntry.upsert({
          where: {
            periodId_employeeId_workDate: {
              periodId: period.id,
              employeeId,
              workDate: day.workDate,
            },
          },
          create: {
            periodId: period.id,
            employeeId,
            workDate: day.workDate,
            attendanceId: day.approvedAttendanceId,
            ...computed,
          },
          update: {
            attendanceId: day.approvedAttendanceId ?? null,
            ...computed,
          },
        });
        retainedEntryIds.push(entry.id);
        written++;
      }
    }
    await this.prisma.timesheetEntry.deleteMany({
      where: { periodId: period.id, id: { notIn: retainedEntryIds } },
    });
    await this.audit.record({
      action: "UPDATE",
      entity: "TimesheetPeriod",
      entityId: period.id,
      after: { recalculated: true, entries: written },
      ctx,
    });
    return { success: true, entries: written };
  }

  async submitReview(id: string, ctx: AuditContext) {
    const period = await this.getPeriod(id);
    if (period.status !== "DRAFT")
      throw new BadRequestException("Chỉ kỳ nháp mới có thể gửi duyệt");
    const updated = await this.prisma.timesheetPeriod.update({
      where: { id },
      data: { status: "REVIEW" },
    });
    await this.audit.record({
      action: "UPDATE",
      entity: "TimesheetPeriod",
      entityId: id,
      before: { status: period.status },
      after: { status: updated.status },
      ctx,
    });
    return updated;
  }

  async lock(id: string, ctx: AuditContext) {
    const period = await this.getPeriod(id);
    if (period.status !== "REVIEW")
      throw new BadRequestException(
        "Kỳ công phải ở trạng thái chờ duyệt trước khi chốt",
      );
    const updated = await this.prisma.timesheetPeriod.update({
      where: { id },
      data: { status: "LOCKED", lockedAt: new Date(), lockedById: ctx.actorId },
    });
    await this.audit.record({
      action: "APPROVE",
      entity: "TimesheetPeriod",
      entityId: id,
      before: { status: period.status },
      after: { status: updated.status },
      ctx,
    });
    return updated;
  }

  async reopen(id: string, reason: string, ctx: AuditContext) {
    const period = await this.getPeriod(id);
    if (period.status !== "LOCKED")
      throw new BadRequestException("Chỉ kỳ công đã chốt mới có thể mở lại");
    const updated = await this.prisma.timesheetPeriod.update({
      where: { id },
      data: {
        status: "DRAFT",
        reopenedAt: new Date(),
        reopenedById: ctx.actorId,
        reopenReason: reason,
        lockedAt: null,
        lockedById: null,
      },
    });
    await this.audit.record({
      action: "UPDATE",
      entity: "TimesheetPeriod",
      entityId: id,
      before: { status: period.status },
      after: { status: updated.status, reason },
      ctx,
    });
    return updated;
  }

  private async getPeriod(id: string) {
    const period = await this.prisma.timesheetPeriod.findUnique({
      where: { id },
    });
    if (!period) throw new NotFoundException("Không tìm thấy kỳ bảng công");
    return period;
  }

  private day(value: string) {
    return new Date(`${value}T00:00:00.000Z`);
  }

  private asPlainObject(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return null;
    }
    return value as Record<string, unknown>;
  }

  private async signPhoto(key: string | null | undefined): Promise<string | null> {
    if (!key) return null;
    if (/^https?:\/\//i.test(key)) return key;
    if (!this.storage) return null;
    return this.storage.presignedDownload(key);
  }
}
