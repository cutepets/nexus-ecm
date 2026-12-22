import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { StorageService } from '../../core/storage/storage.service';
import { AuditService, AuditContext } from '../../core/audit/audit.service';
import { NotificationService } from '../../core/notification/notification.service';
import { Prisma } from '@nexus/database';
import {
  isoDateInTimeZone,
  loadCompanyTimezone,
  workDateFromIsoDate,
} from '../../common/utils/company-time';
import {
  PaginationQueryDto,
  resolvePagination,
  toPaginated,
} from '../../common/dto/pagination-query.dto';
import { PayslipSyncService } from '../payroll/payslips/payslip-sync.service';
import { invalidateEffectiveAttendanceCache } from '../attendance/effective-attendance.resolver';
import {
  CreateLeaveRequestDto,
  DecisionDto,
  LeaveQueryDto,
  UpdateLeaveRequestDto,
} from './dto/leave.dto';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface LeaveHistoryChange {
  field: string;
  label: string;
  before: string | null;
  after: string | null;
}

export interface LeaveManagerUpdateInput {
  leaveTypeId?: string;
  startDate?: string;
  endDate?: string;
  reason?: string;
  editNote?: string | null;
}

function isValidEvidenceImageValue(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true;
  const dataUriMatch = /^data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/.exec(trimmed);
  if (dataUriMatch) {
    return dataUriMatch[1].replace(/\s+/g, '').length >= 1;
  }
  return false;
}

function formatIsoToVnDate(isoDate: string): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  return y && m && d ? `${d}/${m}/${y}` : isoDate;
}

function parseLeaveEventChanges(details: unknown): {
  editedByManager: boolean;
  editNote: string | null;
  changes: LeaveHistoryChange[];
} {
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    return { editedByManager: false, editNote: null, changes: [] };
  }
  const obj = details as Record<string, unknown>;
  const editedByManager = obj.editedByManager === true;
  const editNote =
    typeof obj.editNote === 'string' && obj.editNote.trim() ? obj.editNote.trim() : null;
  const changes = Array.isArray(obj.changes)
    ? obj.changes
        .filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === 'object'),
        )
        .map((item) => ({
          field: String(item.field ?? ''),
          label: String(item.label ?? item.field ?? ''),
          before: item.before === null || item.before === undefined ? null : String(item.before),
          after: item.after === null || item.after === undefined ? null : String(item.after),
        }))
        .filter((item) => item.field.length > 0)
    : [];
  return { editedByManager, editNote, changes };
}

const REQUEST_INCLUDE = {
  employee: {
    select: {
      id: true,
      fullName: true,
      employeeNo: true,
      primaryBranchId: true,
      primaryBranch: { select: { id: true, name: true } },
    },
  },
  leaveType: { select: { id: true, name: true, requiresDoc: true } },
  events: {
    orderBy: { createdAt: 'asc' as const },
    include: { actor: { select: { id: true, fullName: true } } },
  },
};

@Injectable()
export class LeaveService {
  private readonly logger = new Logger(LeaveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly notify: NotificationService,
    @Optional() private readonly payslipSync?: PayslipSyncService,
  ) {}

  listTypes(options?: { includeInactive?: boolean }) {
    const includeInactive = options?.includeInactive === true;
    return this.prisma.leaveType.findMany({
      ...(includeInactive ? {} : { where: { isActive: true } }),
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async balances(employeeId: string, branchScope?: { branchIds: string[]; from: Date; to: Date }) {
    const year = new Date().getFullYear();
    const branchFilter = branchScope
      ? this.branchEmployeeFilter(branchScope.branchIds, branchScope.from, branchScope.to)
      : {};
    const balances = await this.prisma.leaveBalance.findMany({
      where: { ...(branchScope ? { AND: [branchFilter] } : {}), employeeId, year },
      include: { leaveType: { select: { id: true, name: true } } },
    });
    return balances.map((b) => ({ ...b, remaining: b.allocated - b.used }));
  }

  async presignDoc(fileName: string) {
    const key = this.storage.buildKey('leave/documents', fileName);
    return this.storage.presignedUpload(key);
  }

  private branchEmployeeFilter(
    branchIds: string[],
    from: Date,
    to: Date,
  ): { employee?: Prisma.EmployeeWhereInput; employeeId?: string } {
    if (!branchIds.length) return { employeeId: '__no_employee__' };
    return {
      employee: {
        OR: [
          { primaryBranchId: { in: branchIds } },
          {
            branchAssignments: {
              some: {
                branchId: { in: branchIds },
                effectiveFrom: { lte: to },
                OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }],
              },
            },
          },
        ],
      },
    };
  }

  async list(query: LeaveQueryDto, branchScope?: { branchIds: string[]; from: Date; to: Date }) {
    const branchFilter = branchScope
      ? this.branchEmployeeFilter(branchScope.branchIds, branchScope.from, branchScope.to)
      : {};
    return this.paginateRequests(
      {
        // Ghép bằng AND để employeeId từ query không ghi đè giới hạn chi nhánh
        ...(branchScope ? { AND: [branchFilter] } : {}),
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        ...(query.status ? { status: query.status } : { status: { not: 'DELETED' } }),
      },
      'desc',
      query,
    );
  }

  private async paginateRequests(
    where: Prisma.LeaveRequestWhereInput,
    createdAt: Prisma.SortOrder,
    query: PaginationQueryDto,
  ) {
    const pagination = resolvePagination(query);
    const [requests, total] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where,
        include: REQUEST_INCLUDE,
        orderBy: [{ createdAt }, { id: 'asc' }],
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.leaveRequest.count({ where }),
    ]);
    const items = await Promise.all(requests.map((request) => this.withEvidencePhotos(request)));
    return toPaginated(items, total, pagination);
  }

  /** Manager inbox includes fresh requests and requests awaiting employee supplementation. */
  async inbox(
    query: PaginationQueryDto,
    branchScope?: { branchIds: string[]; from: Date; to: Date },
  ) {
    const branchFilter = branchScope
      ? this.branchEmployeeFilter(branchScope.branchIds, branchScope.from, branchScope.to)
      : {};
    return this.paginateRequests(
      { status: { in: ['PENDING', 'NEEDS_MORE_INFO'] }, ...branchFilter },
      'asc',
      query,
    );
  }

  async getById(
    id: string,
    scope?: { employeeId?: string; branchIds?: string[]; from?: Date; to?: Date },
  ) {
    const branchFilter = scope?.branchIds
      ? this.branchEmployeeFilter(scope.branchIds, scope.from!, scope.to!)
      : {};
    const request = await this.prisma.leaveRequest.findFirst({
      where: {
        id,
        ...(scope?.employeeId ? { employeeId: scope.employeeId } : {}),
        ...branchFilter,
      },
      include: REQUEST_INCLUDE,
    });
    if (!request) throw new NotFoundException('Leave request not found');
    return this.withEvidencePhotos(request);
  }

  private async assertRetroactiveLeaveWindow(
    startDate: Date,
    options?: { bypassRetroactiveLimit?: boolean; now?: Date },
  ): Promise<void> {
    if (options?.bypassRetroactiveLimit) return;
    if (typeof this.prisma.companySetting?.findUnique !== 'function') return;
    let maxDays = 0;
    try {
      const setting = await this.prisma.companySetting.findUnique({
        where: { id: 'default' },
        select: { retroactiveApprovalMaxDays: true },
      });
      const value = setting?.retroactiveApprovalMaxDays;
      if (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 365) {
        maxDays = value;
      }
    } catch {
      return;
    }
    if (maxDays <= 0) return;

    const timezone = await loadCompanyTimezone(this.prisma);
    const todayIso = isoDateInTimeZone(options?.now ?? new Date(), timezone);
    const startIso = startDate.toISOString().slice(0, 10);
    // Future and today leave requests are never restricted by retroactive approval limits.
    if (startIso >= todayIso) return;

    const todayUtcMs = workDateFromIsoDate(todayIso).getTime();
    const startUtcMs = workDateFromIsoDate(startIso).getTime();
    const daysAgo = Math.round((todayUtcMs - startUtcMs) / 86_400_000);
    if (daysAgo > maxDays) {
      throw new BadRequestException(
        `Đã quá thời hạn cho phép gửi đơn bổ sung/chỉnh công quá khứ (tối đa ${maxDays} ngày)`,
      );
    }
  }

  async create(
    dto: CreateLeaveRequestDto,
    ctx: AuditContext,
    options?: { bypassRetroactiveLimit?: boolean; requireEvidencePhoto?: boolean; now?: Date },
  ) {
    if (!dto.employeeId) throw new BadRequestException('employeeId is required');
    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, deletedAt: null },
      select: { id: true, fullName: true },
    });
    if (!employee) throw new NotFoundException('Không tìm thấy nhân viên');

    const leaveType = await this.prisma.leaveType.findUnique({ where: { id: dto.leaveTypeId } });
    if (!leaveType) throw new BadRequestException('Leave type not found');
    if (leaveType.isActive === false) {
      throw new BadRequestException('Loại nghỉ phép này đã ngừng áp dụng');
    }

    const start = new Date(dto.startDate);
    const end = new Date(dto.endDate);
    if (end < start) throw new BadRequestException('endDate must be on or after startDate');
    await this.assertLeaveRangeEditable(employee.id, start, end);
    await this.assertRetroactiveLeaveWindow(start, options);
    await this.assertNoDuplicateLeaveType(employee.id, leaveType.id, start, end);

    const incomingPhotos = (dto.evidencePhotos ?? []).map((p) => p.trim()).filter(Boolean);
    if (incomingPhotos.some((photo) => !isValidEvidenceImageValue(photo))) {
      throw new BadRequestException('Ảnh minh chứng không hợp lệ (cần ảnh base64 hoặc URL hợp lệ)');
    }
    const hasDocument = Boolean(dto.documentUrl?.trim());
    const requireEvidencePhoto = options?.requireEvidencePhoto ?? true;
    if (requireEvidencePhoto && !hasDocument && incomingPhotos.length < 1) {
      throw new BadRequestException(
        'Bắt buộc đính kèm ít nhất 1 ảnh minh chứng hoặc tài liệu cho đơn xin nghỉ phép',
      );
    }

    await this.assertAvailableQuota(employee.id, leaveType.id, leaveType.defaultQuota, start, end);

    const evidencePhotoUrls = await Promise.all(
      incomingPhotos.map((photo) =>
        /^https?:\/\//i.test(photo)
          ? Promise.resolve(photo)
          : this.storage.putBase64Image(`leave/${employee.id}/evidence`, photo),
      ),
    );

    const request = await this.prisma.$transaction(
      async (tx) => {
        await this.assertAvailableQuota(
          employee.id,
          leaveType.id,
          leaveType.defaultQuota,
          start,
          end,
          tx,
        );
        await this.assertNoDuplicateLeaveType(employee.id, leaveType.id, start, end, undefined, tx);
        const created = await tx.leaveRequest.create({
          data: {
            employeeId: employee.id,
            leaveTypeId: leaveType.id,
            startDate: start,
            endDate: end,
            reason: dto.reason,
            documentUrl: dto.documentUrl,
            evidencePhotoUrls,
            currentStep: 1,
          },
          include: REQUEST_INCLUDE,
        });
        await tx.leaveRequestEvent.create({
          data: {
            leaveRequestId: created.id,
            actorUserId: ctx.actorId,
            action: 'CREATED',
            details: { startDate: dto.startDate, endDate: dto.endDate, leaveType: leaveType.name },
          },
        });
        return created;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    await this.audit.record({
      action: 'CREATE',
      entity: 'LeaveRequest',
      entityId: request.id,
      after: request,
      ctx,
    });
    invalidateEffectiveAttendanceCache({ employeeIds: [employee.id] });

    await this.notify.notifyEmployee(employee.id, {
      type: 'LEAVE_SUBMITTED',
      title: 'Đã gửi đơn xin phép',
      body: `Đơn ${leaveType.name} của bạn đang được xử lý`,
      data: {
        requestId: request.id,
        actionUrl: `/dashboard/phe-duyet?leaveId=${request.id}`,
      },
    });
    await this.notify.notifyPermission(
      'leave:approve',
      {
        type: 'LEAVE_SUBMITTED',
        title: 'Có đơn xin phép mới',
        body: `${employee.fullName} gửi đơn ${leaveType.name} cần phê duyệt`,
        data: {
          requestId: request.id,
          employeeId: employee.id,
          actionUrl: `/dashboard/phe-duyet?leaveId=${request.id}`,
        },
      },
      ctx.actorId,
    );

    return this.getById(request.id);
  }

  async update(id: string, employeeId: string, dto: UpdateLeaveRequestDto, ctx: AuditContext) {
    const request = await this.prisma.leaveRequest.findFirst({
      where: { id, employeeId },
      include: REQUEST_INCLUDE,
    });
    if (!request) throw new NotFoundException('Leave request not found');
    if (!['PENDING', 'NEEDS_MORE_INFO', 'REJECTED'].includes(request.status)) {
      throw new BadRequestException(
        'Only pending, rejected, or requests needing more information can be edited',
      );
    }

    const leaveTypeId = dto.leaveTypeId ?? request.leaveTypeId;
    const leaveType = await this.prisma.leaveType.findUnique({ where: { id: leaveTypeId } });
    if (!leaveType) throw new NotFoundException('Leave type not found');
    if (
      dto.leaveTypeId &&
      dto.leaveTypeId !== request.leaveTypeId &&
      leaveType.isActive === false
    ) {
      throw new BadRequestException('Loại nghỉ phép này đã ngừng áp dụng');
    }
    const start = dto.startDate ? new Date(dto.startDate) : request.startDate;
    const end = dto.endDate ? new Date(dto.endDate) : request.endDate;
    if (end < start) throw new BadRequestException('endDate must be on or after startDate');
    await this.assertLeaveRangeEditable(employeeId, request.startDate, request.endDate);
    await this.assertLeaveRangeEditable(employeeId, start, end);
    await this.assertNoDuplicateLeaveType(employeeId, leaveType.id, start, end, id);
    const incomingPhotos = (dto.evidencePhotos ?? []).map((p) => p.trim()).filter(Boolean);
    if (incomingPhotos.some((photo) => !isValidEvidenceImageValue(photo))) {
      throw new BadRequestException('Ảnh minh chứng không hợp lệ (cần ảnh base64 hoặc URL hợp lệ)');
    }
    const addedPhotos = await Promise.all(
      incomingPhotos.map((photo) =>
        /^https?:\/\//i.test(photo)
          ? Promise.resolve(photo)
          : this.storage.putBase64Image(`leave/${employeeId}/evidence`, photo),
      ),
    );
    const evidencePhotoUrls = [...request.evidencePhotoUrls, ...addedPhotos];
    if (evidencePhotoUrls.length > 5)
      throw new BadRequestException('A maximum of 5 evidence photos is allowed');
    const documentUrl = dto.documentUrl ?? request.documentUrl;
    if (!documentUrl?.trim() && evidencePhotoUrls.length < 1) {
      throw new BadRequestException(
        'Bắt buộc giữ lại hoặc đính kèm ít nhất 1 ảnh minh chứng hoặc tài liệu cho đơn xin nghỉ phép',
      );
    }
    await this.assertAvailableQuota(employeeId, leaveType.id, leaveType.defaultQuota, start, end);

    await this.prisma.$transaction(
      async (tx) => {
        await this.assertAvailableQuota(
          employeeId,
          leaveType.id,
          leaveType.defaultQuota,
          start,
          end,
          tx,
        );
        await this.assertNoDuplicateLeaveType(employeeId, leaveType.id, start, end, id, tx);
        const result = await tx.leaveRequest.updateMany({
          where: { id, employeeId, status: { in: ['PENDING', 'NEEDS_MORE_INFO', 'REJECTED'] } },
          data: {
            leaveTypeId,
            startDate: start,
            endDate: end,
            reason: dto.reason ?? request.reason,
            documentUrl,
            evidencePhotoUrls,
            status: 'PENDING',
            currentStep: 1,
          },
        });
        if (!result.count)
          throw new BadRequestException(
            'Only pending, rejected, or requests needing more information can be edited',
          );
        await tx.leaveRequestEvent.create({
          data: {
            leaveRequestId: id,
            actorUserId: ctx.actorId,
            action: 'UPDATED',
            details: { startDate: start.toISOString(), endDate: end.toISOString() },
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    await this.audit.record({
      action: 'UPDATE',
      entity: 'LeaveRequest',
      entityId: id,
      before: request,
      after: { startDate: start, endDate: end, status: 'PENDING' },
      ctx,
    });
    invalidateEffectiveAttendanceCache({ employeeIds: [employeeId] });
    await this.notify.notifyPermission(
      'leave:approve',
      {
        type: 'LEAVE_UPDATED',
        title: 'Đơn xin phép vừa được cập nhật',
        body: `${request.employee.fullName} đã cập nhật đơn ${leaveType.name}`,
        data: {
          requestId: id,
          employeeId,
          actionUrl: `/dashboard/phe-duyet?leaveId=${id}`,
        },
      },
      ctx.actorId,
    );
    return this.getById(id);
  }

  /** Manager/Admin edits a pending or needs-more-info leave request while preserving its status. */
  async updateByManager(
    id: string,
    dto: LeaveManagerUpdateInput,
    ctx: AuditContext,
    branchScope?: { resolveBranchIds: (from: Date, to: Date) => Promise<string[]> },
  ) {
    const request = await this.prisma.leaveRequest.findUnique({
      where: { id },
      include: REQUEST_INCLUDE,
    });
    if (!request) throw new NotFoundException('Không tìm thấy đơn xin nghỉ phép');
    if (!['PENDING', 'NEEDS_MORE_INFO'].includes(request.status)) {
      throw new ConflictException(
        'Chỉ có thể chỉnh sửa đơn nghỉ phép đang ở trạng thái chờ duyệt hoặc cần bổ sung',
      );
    }

    const nextLeaveTypeId = dto.leaveTypeId ?? request.leaveTypeId;
    const leaveType = await this.prisma.leaveType.findUnique({
      where: { id: nextLeaveTypeId },
    });
    if (!leaveType) throw new BadRequestException('Loại nghỉ phép không tồn tại');
    if (nextLeaveTypeId !== request.leaveTypeId && leaveType.isActive === false) {
      throw new BadRequestException('Loại nghỉ phép này đã ngừng áp dụng');
    }

    const oldStartStr = request.startDate.toISOString().slice(0, 10);
    const oldEndStr = request.endDate.toISOString().slice(0, 10);
    const nextStart = dto.startDate ? workDateFromIsoDate(dto.startDate) : request.startDate;
    const nextEnd = dto.endDate ? workDateFromIsoDate(dto.endDate) : request.endDate;
    const nextStartStr = nextStart.toISOString().slice(0, 10);
    const nextEndStr = nextEnd.toISOString().slice(0, 10);

    if (nextEnd < nextStart) {
      throw new BadRequestException('Đến ngày phải bằng hoặc sau Từ ngày');
    }

    const nextReason = dto.reason !== undefined ? dto.reason.trim() : request.reason;
    if (nextReason.length < 3 || nextReason.length > 1000) {
      throw new BadRequestException('Lý do nghỉ phép cần từ 3 đến 1000 ký tự');
    }

    if (branchScope) {
      const assertEmployeeInRange = async (from: Date, to: Date) => {
        const allowedBranchIds = await branchScope.resolveBranchIds(from, to);
        if (!allowedBranchIds.length) {
          throw new ForbiddenException(
            'Không có quyền chỉnh sửa đơn nghỉ phép ngoài chi nhánh được phân quyền',
          );
        }
        const matched = await this.prisma.employee.findFirst({
          where: {
            id: request.employeeId,
            deletedAt: null,
            OR: [
              { primaryBranchId: { in: allowedBranchIds } },
              {
                branchAssignments: {
                  some: {
                    branchId: { in: allowedBranchIds },
                    effectiveFrom: { lte: to },
                    OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }],
                  },
                },
              },
            ],
          },
          select: { id: true },
        });
        if (!matched) {
          throw new ForbiddenException(
            'Không có quyền chỉnh sửa đơn nghỉ phép ngoài chi nhánh được phân quyền',
          );
        }
      };

      await assertEmployeeInRange(request.startDate, request.endDate);
      if (nextStartStr !== oldStartStr || nextEndStr !== oldEndStr) {
        await assertEmployeeInRange(nextStart, nextEnd);
      }
    }

    await this.assertLeaveRangeEditable(request.employeeId, request.startDate, request.endDate);
    if (nextStartStr !== oldStartStr || nextEndStr !== oldEndStr) {
      await this.assertLeaveRangeEditable(request.employeeId, nextStart, nextEnd);
    }

    await this.assertNoOverlappingActiveLeave(request.employeeId, nextStart, nextEnd, id);
    await this.assertAvailableQuota(
      request.employeeId,
      leaveType.id,
      leaveType.defaultQuota,
      nextStart,
      nextEnd,
    );

    const changes: LeaveHistoryChange[] = [];
    if (nextLeaveTypeId !== request.leaveTypeId) {
      changes.push({
        field: 'leaveTypeId',
        label: 'Loại phép',
        before: request.leaveType?.name ?? request.leaveTypeId,
        after: leaveType.name,
      });
    }
    if (nextStartStr !== oldStartStr) {
      changes.push({
        field: 'startDate',
        label: 'Từ ngày',
        before: formatIsoToVnDate(oldStartStr),
        after: formatIsoToVnDate(nextStartStr),
      });
    }
    if (nextEndStr !== oldEndStr) {
      changes.push({
        field: 'endDate',
        label: 'Đến ngày',
        before: formatIsoToVnDate(oldEndStr),
        after: formatIsoToVnDate(nextEndStr),
      });
    }
    if (nextReason !== request.reason) {
      changes.push({
        field: 'reason',
        label: 'Nội dung / Lý do',
        before: request.reason || null,
        after: nextReason || null,
      });
    }

    const editNote = dto.editNote?.trim() || null;
    if (changes.length === 0 && !editNote) {
      throw new BadRequestException('Chưa có thông tin nào thay đổi');
    }

    await this.prisma.$transaction(
      async (tx) => {
        await this.assertNoOverlappingActiveLeave(request.employeeId, nextStart, nextEnd, id, tx);
        await this.assertAvailableQuota(
          request.employeeId,
          leaveType.id,
          leaveType.defaultQuota,
          nextStart,
          nextEnd,
          tx,
        );
        const result = await tx.leaveRequest.updateMany({
          where: { id, status: { in: ['PENDING', 'NEEDS_MORE_INFO'] } },
          data: {
            leaveTypeId: nextLeaveTypeId,
            startDate: nextStart,
            endDate: nextEnd,
            reason: nextReason,
          },
        });
        if (!result.count) {
          throw new ConflictException(
            'Trạng thái đơn nghỉ phép đã thay đổi; vui lòng tải lại và thử lại',
          );
        }
        await tx.leaveRequestEvent.create({
          data: {
            leaveRequestId: id,
            actorUserId: ctx.actorId,
            action: 'UPDATED',
            comment: editNote,
            details: {
              editedByManager: true,
              editNote,
              changes,
              previousStatus: request.status,
              status: request.status,
              leaveTypeId: nextLeaveTypeId,
              leaveType: leaveType.name,
              startDate: nextStartStr,
              endDate: nextEndStr,
            } as unknown as Prisma.InputJsonValue,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    await this.audit.record({
      action: 'UPDATE',
      entity: 'LeaveRequest',
      entityId: id,
      before: {
        leaveTypeId: request.leaveTypeId,
        startDate: oldStartStr,
        endDate: oldEndStr,
        reason: request.reason,
        status: request.status,
      },
      after: {
        leaveTypeId: nextLeaveTypeId,
        startDate: nextStartStr,
        endDate: nextEndStr,
        reason: nextReason,
        status: request.status,
        editedByManager: true,
        editNote,
        changes,
      },
      ctx,
    });
    invalidateEffectiveAttendanceCache({ employeeIds: [request.employeeId] });

    const updated = await this.getById(id);
    return { request: updated, changes, editNote };
  }

  async decide(id: string, dto: DecisionDto, actorUserId: string, ctx: AuditContext) {
    const request = await this.prisma.leaveRequest.findUnique({
      where: { id },
      include: REQUEST_INCLUDE,
    });
    if (!request) throw new NotFoundException('Leave request not found');
    const cancelApproval = dto.decision === 'CANCEL_APPROVAL';
    const reviewableStatuses = ['PENDING', 'NEEDS_MORE_INFO'] as const;
    const reopenableStatuses = ['APPROVED', 'REJECTED'] as const;
    if (dto.decision === 'NEEDS_MORE_INFO' && !dto.comment?.trim()) {
      throw new BadRequestException('Please explain what information the employee needs to add');
    }
    if (
      cancelApproval
        ? !reopenableStatuses.includes(request.status as (typeof reopenableStatuses)[number])
        : !reviewableStatuses.includes(request.status as (typeof reviewableStatuses)[number])
    ) {
      throw new BadRequestException(
        cancelApproval
          ? 'Chỉ đơn đã duyệt hoặc từ chối mới có thể duyệt lại'
          : 'Request is not awaiting a decision',
      );
    }
    await this.assertLeaveRangeEditable(request.employeeId, request.startDate, request.endDate);
    const wasApproved = request.status === 'APPROVED';
    const affectsPayroll = dto.decision === 'APPROVED' || (cancelApproval && wasApproved);
    const affectedMonths =
      affectsPayroll && this.payslipSync
        ? this.payslipSync.payrollMonthsInRange(request.startDate, request.endDate)
        : [];
    const nextStatus = dto.decision === 'CANCEL_APPROVAL' ? 'PENDING' : dto.decision;
    await this.prisma.$transaction(
      async (tx) => {
        const result = await tx.leaveRequest.updateMany({
          where: {
            id,
            status: cancelApproval
              ? { in: [...reopenableStatuses] }
              : { in: [...reviewableStatuses] },
          },
          data: { status: nextStatus },
        });
        if (!result.count)
          throw new BadRequestException('Request status changed; refresh and try again');
        if (dto.decision === 'APPROVED') {
          const leaveType = await tx.leaveType.findUnique({ where: { id: request.leaveTypeId } });
          await this.assertAvailableQuota(
            request.employeeId,
            request.leaveTypeId,
            leaveType?.defaultQuota ?? 0,
            request.startDate,
            request.endDate,
            tx,
          );
          await this.deductBalance(
            request.employeeId,
            request.leaveTypeId,
            request.startDate,
            request.endDate,
            tx,
          );
        } else if (cancelApproval && wasApproved) {
          await this.restoreBalance(
            request.employeeId,
            request.leaveTypeId,
            request.startDate,
            request.endDate,
            tx,
          );
        }
        await tx.leaveRequestEvent.create({
          data: {
            leaveRequestId: id,
            actorUserId,
            action: cancelApproval ? 'APPROVAL_CANCELLED' : dto.decision,
            comment: dto.comment,
            details: { previousStatus: request.status, status: nextStatus },
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    await this.audit.record({
      action:
        dto.decision === 'APPROVED' ? 'APPROVE' : dto.decision === 'REJECTED' ? 'REJECT' : 'UPDATE',
      entity: 'LeaveRequest',
      entityId: id,
      before: { status: request.status },
      after: { status: nextStatus },
      ctx,
    });
    invalidateEffectiveAttendanceCache({ employeeIds: [request.employeeId] });
    if (affectsPayroll && this.payslipSync && affectedMonths.length > 0) {
      try {
        await this.payslipSync.markNeedsRecalc(
          [request.employeeId],
          affectedMonths,
          `leave:${dto.decision.toLowerCase()}`,
        );
      } catch (error) {
        this.logger.warn(
          `LeaveService payslip sync failed (${dto.decision}): ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    await this.notify.notifyEmployee(request.employeeId, {
      type:
        dto.decision === 'APPROVED'
          ? 'LEAVE_APPROVED'
          : dto.decision === 'REJECTED'
            ? 'LEAVE_REJECTED'
            : dto.decision === 'NEEDS_MORE_INFO'
              ? 'LEAVE_NEEDS_MORE_INFO'
              : 'LEAVE_APPROVAL_CANCELLED',
      title:
        dto.decision === 'APPROVED'
          ? 'Đơn xin phép đã được duyệt'
          : dto.decision === 'REJECTED'
            ? 'Đơn xin phép bị từ chối'
            : dto.decision === 'NEEDS_MORE_INFO'
              ? 'Đơn xin phép cần bổ sung'
              : 'Đơn xin phép được mở duyệt lại',
      body:
        dto.decision === 'APPROVED'
          ? `Đơn ${request.leaveType.name} của bạn đã được duyệt`
          : dto.decision === 'REJECTED'
            ? `Đơn ${request.leaveType.name} của bạn bị từ chối${dto.comment ? `: ${dto.comment}` : ''}`
            : dto.decision === 'NEEDS_MORE_INFO'
              ? `Vui lòng bổ sung thông tin cho đơn ${request.leaveType.name}${dto.comment ? `: ${dto.comment}` : ''}`
              : `Đơn ${request.leaveType.name} được chuyển lại trạng thái chờ xử lý${dto.comment ? `: ${dto.comment}` : ''}`,
      data: {
        requestId: id,
        actionUrl: `/dashboard/phe-duyet?leaveId=${id}`,
      },
    });
    return this.getById(id);
  }

  /** A manager removes a reviewable request without discarding its audit history. */
  async deletePending(id: string, ctx: AuditContext) {
    const request = await this.prisma.leaveRequest.findUnique({ where: { id } });
    if (!request) throw new NotFoundException('Leave request not found');
    if (!['PENDING', 'NEEDS_MORE_INFO'].includes(request.status)) {
      throw new BadRequestException(
        'Only pending or requests needing more information can be deleted',
      );
    }
    await this.assertLeaveRangeEditable(request.employeeId, request.startDate, request.endDate);
    await this.prisma.$transaction(async (tx) => {
      const deleted = await tx.leaveRequest.updateMany({
        where: { id, status: { in: ['PENDING', 'NEEDS_MORE_INFO'] } },
        data: { status: 'DELETED' },
      });
      if (!deleted.count)
        throw new BadRequestException('Request status changed; refresh and try again');
      await tx.leaveRequestEvent.create({
        data: {
          leaveRequestId: id,
          actorUserId: ctx.actorId,
          action: 'DELETED',
          details: { previousStatus: request.status },
        },
      });
    });
    await this.audit.record({
      action: 'DELETE',
      entity: 'LeaveRequest',
      entityId: id,
      before: request,
      after: { status: 'DELETED' },
      ctx,
    });
    invalidateEffectiveAttendanceCache({ employeeIds: [request.employeeId] });
    return this.getById(id);
  }

  /** Requester withdraws a request that's still pending, preserving its history. */
  async remove(id: string, employeeId: string, ctx: AuditContext) {
    const request = await this.prisma.leaveRequest.findFirst({ where: { id, employeeId } });
    if (!request) throw new NotFoundException('Leave request not found');
    if (!['PENDING', 'NEEDS_MORE_INFO'].includes(request.status))
      throw new ConflictException(
        'Only pending or requests needing more information can be withdrawn',
      );
    await this.assertLeaveRangeEditable(employeeId, request.startDate, request.endDate);

    await this.prisma.$transaction(async (tx) => {
      const result = await tx.leaveRequest.updateMany({
        where: { id, employeeId, status: { in: ['PENDING', 'NEEDS_MORE_INFO'] } },
        data: { status: 'WITHDRAWN' },
      });
      if (!result.count)
        throw new ConflictException(
          'Only pending or requests needing more information can be withdrawn',
        );
      await tx.leaveRequestEvent.create({
        data: {
          leaveRequestId: id,
          actorUserId: ctx.actorId,
          action: 'WITHDRAWN',
          details: { previousStatus: request.status },
        },
      });
    });
    await this.audit.record({
      action: 'UPDATE',
      entity: 'LeaveRequest',
      entityId: id,
      before: request,
      after: { status: 'WITHDRAWN' },
      ctx,
    });
    invalidateEffectiveAttendanceCache({ employeeIds: [employeeId] });
    return this.getById(id);
  }

  // ---- helpers ----

  private async assertLeaveRangeEditable(employeeId: string, startDate: Date, endDate: Date) {
    if (typeof this.prisma.timesheetPeriod?.findMany === 'function') {
      const lockedPeriods = await this.prisma.timesheetPeriod.findMany({
        where: { status: 'LOCKED' },
        select: { startDate: true, endDate: true },
      });
      if (
        lockedPeriods.some((period) => period.startDate <= endDate && period.endDate >= startDate)
      ) {
        throw new ConflictException(
          'Kỳ công đã khóa; không thể thao tác đơn xin nghỉ trong kỳ này',
        );
      }
    }
    if (this.payslipSync) {
      const months = this.payslipSync.payrollMonthsInRange(startDate, endDate);
      if (months.length > 0) {
        await this.payslipSync.assertPayrollMonthsEditableForEmployees(months, [employeeId]);
      }
    }
  }

  private async assertNoDuplicateLeaveType(
    employeeId: string,
    leaveTypeId: string,
    start: Date,
    end: Date,
    excludeId?: string,
    db: DbClient = this.prisma,
  ) {
    const duplicate = await db.leaveRequest.findFirst({
      where: {
        employeeId,
        leaveTypeId,
        status: { notIn: ['WITHDRAWN', 'DELETED'] },
        startDate: { lte: end },
        endDate: { gte: start },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate)
      throw new BadRequestException('Đã có đơn cùng loại xin phép trùng với ngày đã chọn');
  }

  private async assertNoOverlappingActiveLeave(
    employeeId: string,
    start: Date,
    end: Date,
    excludeId?: string,
    db: DbClient = this.prisma,
  ) {
    const overlap = await db.leaveRequest.findFirst({
      where: {
        employeeId,
        status: { in: ['PENDING', 'NEEDS_MORE_INFO', 'APPROVED'] },
        startDate: { lte: end },
        endDate: { gte: start },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (overlap) {
      throw new ConflictException(
        'Nhân viên đã có đơn nghỉ phép khác trùng với khoảng ngày đã chọn',
      );
    }
  }

  private async ensureBalance(
    employeeId: string,
    leaveTypeId: string,
    allocated: number,
    year: number,
    db: DbClient = this.prisma,
  ) {
    return db.leaveBalance.upsert({
      where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year } },
      update: {},
      create: { employeeId, leaveTypeId, year, allocated, used: 0 },
    });
  }

  private async assertAvailableQuota(
    employeeId: string,
    leaveTypeId: string,
    quota: number,
    start: Date,
    end: Date,
    db: DbClient = this.prisma,
  ) {
    if (quota <= 0) return;
    for (const [year, days] of this.daysByYear(start, end)) {
      const balance = await this.ensureBalance(employeeId, leaveTypeId, quota, year, db);
      if (balance.allocated - balance.used < days) {
        throw new BadRequestException(`Insufficient leave balance for ${year}`);
      }
    }
  }

  private async withEvidencePhotos<
    T extends {
      evidencePhotoUrls: string[];
      documentUrl?: string | null;
      events?: Array<{ details?: unknown; comment?: string | null } & Record<string, unknown>>;
    },
  >(request: T) {
    const { evidencePhotoUrls, ...safeRequest } = request;
    const documentDownloadUrl = safeRequest.documentUrl
      ? /^https?:\/\//i.test(safeRequest.documentUrl)
        ? safeRequest.documentUrl
        : await this.storage.presignedDownload(safeRequest.documentUrl)
      : null;
    const hydratedEvents = Array.isArray(safeRequest.events)
      ? safeRequest.events.map((event) => {
          const meta = parseLeaveEventChanges(event.details);
          return {
            ...event,
            ...(meta.editedByManager ? { editedByManager: true } : {}),
            ...(meta.editNote !== null ? { editNote: meta.editNote } : {}),
            ...(meta.changes.length ? { changes: meta.changes } : {}),
          };
        })
      : safeRequest.events;
    return {
      ...safeRequest,
      ...(hydratedEvents !== undefined ? { events: hydratedEvents } : {}),
      documentDownloadUrl,
      evidencePhotos: await Promise.all(
        evidencePhotoUrls.map((key) => this.storage.presignedDownload(key)),
      ),
    };
  }

  private async deductBalance(
    employeeId: string,
    leaveTypeId: string,
    start: Date,
    end: Date,
    db: DbClient = this.prisma,
  ) {
    const leaveType = await db.leaveType.findUnique({ where: { id: leaveTypeId } });
    if (!leaveType || leaveType.defaultQuota <= 0) return; // non-allowance types aren't tracked
    for (const [year, days] of this.daysByYear(start, end)) {
      await this.ensureBalance(employeeId, leaveTypeId, leaveType.defaultQuota, year, db);
      await db.leaveBalance.update({
        where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year } },
        data: { used: { increment: days } },
      });
    }
  }

  private async restoreBalance(
    employeeId: string,
    leaveTypeId: string,
    start: Date,
    end: Date,
    db: DbClient,
  ) {
    const leaveType = await db.leaveType.findUnique({ where: { id: leaveTypeId } });
    if (!leaveType || leaveType.defaultQuota <= 0) return;
    for (const [year, days] of this.daysByYear(start, end)) {
      const balance = await db.leaveBalance.findUnique({
        where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year } },
      });
      if (!balance || balance.used < days) {
        throw new BadRequestException(
          `Cannot cancel approval because the ${year} leave balance is inconsistent`,
        );
      }
      await db.leaveBalance.update({
        where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year } },
        data: { used: { decrement: days } },
      });
    }
  }

  private daysByYear(start: Date, end: Date) {
    const days = new Map<number, number>();
    const cursor = new Date(
      Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()),
    );
    const lastDay = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
    while (cursor.getTime() <= lastDay) {
      const year = cursor.getUTCFullYear();
      days.set(year, (days.get(year) ?? 0) + 1);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return days;
  }

  private daysInclusive(start: Date, end: Date): number {
    const ms =
      Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()) -
      Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
    return Math.floor(ms / 86_400_000) + 1;
  }
}
