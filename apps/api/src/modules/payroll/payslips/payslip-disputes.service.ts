import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@nexus/database';
import {
  branchIdsForPeriod,
  permissionScope,
  type RequestUser,
} from '../../../common/decorators/current-user.decorator';
import { AuditContext, AuditService } from '../../../core/audit/audit.service';
import { NotificationService } from '../../../core/notification/notification.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import {
  CreatePayslipDisputeDto,
  ListPayslipDisputesQueryDto,
  PAYSLIP_DISPUTE_STATUS_LABELS,
  PAYSLIP_PERMISSIONS,
  ReplyPayslipDisputeDto,
  UpdatePayslipDisputeStatusDto,
  type PayslipDisputeListResponse,
  type PayslipDisputeRecord,
  type PayslipDisputeStatus,
  type PayslipHistoryChangeItem,
  type PayslipStatus,
} from './dto';

const DISPUTE_INCLUDE = {
  payslip: {
    select: {
      id: true,
      idLabel: true,
      payrollMonth: true,
      branchId: true,
      branchNameSnapshot: true,
      employeeId: true,
      employeeNoSnapshot: true,
      fullNameSnapshot: true,
      status: true,
      timesheetConfirmedById: true,
      employee: {
        select: {
          id: true,
          userId: true,
          primaryBranchId: true,
        },
      },
    },
  },
  openedBy: { select: { id: true, fullName: true } },
  resolvedBy: { select: { id: true, fullName: true } },
  closedBy: { select: { id: true, fullName: true } },
  messages: {
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
    include: {
      sender: { select: { id: true, fullName: true } },
    },
  },
} satisfies Prisma.PayslipDisputeInclude;

type DisputeRow = Prisma.PayslipDisputeGetPayload<{
  include: typeof DISPUTE_INCLUDE;
}>;

@Injectable()
export class PayslipDisputesService {
  private readonly logger = new Logger(PayslipDisputesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  async listAllDisputes(
    query: ListPayslipDisputesQueryDto,
    user: RequestUser,
  ): Promise<PayslipDisputeListResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'NONE') {
      throw new ForbiddenException('Không có quyền xem danh sách khiếu nại phiếu lương');
    }

    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const where: Prisma.PayslipDisputeWhereInput = {};
    const payslipFilter: Prisma.PayslipWhereInput = {};

    if (query.payrollMonth) {
      payslipFilter.payrollMonth = query.payrollMonth;
    }
    if (query.status) {
      where.status = query.status;
    }

    if (scope === 'SELF') {
      if (!user.employeeId) {
        return { items: [], total: 0, page, pageSize, totalPages: 0 };
      }
      if (query.employeeId && query.employeeId !== user.employeeId) {
        throw new ForbiddenException('Chỉ được xem khiếu nại phiếu lương của chính mình');
      }
      where.employeeId = user.employeeId;
    } else if (scope === 'BRANCH') {
      const managedIds = this.resolveManagedBranchIds(user, query.payrollMonth);
      if (query.branchId) {
        if (!managedIds.includes(query.branchId)) {
          throw new ForbiddenException(
            'Không có quyền xem khiếu nại phiếu lương ngoài chi nhánh quản lý',
          );
        }
        payslipFilter.branchId = query.branchId;
      } else {
        if (managedIds.length === 0) {
          return { items: [], total: 0, page, pageSize, totalPages: 0 };
        }
        payslipFilter.branchId = { in: managedIds };
      }
      if (query.employeeId) {
        where.employeeId = query.employeeId;
      }
    } else {
      if (query.branchId) {
        payslipFilter.branchId = query.branchId;
      }
      if (query.employeeId) {
        where.employeeId = query.employeeId;
      }
    }

    if (Object.keys(payslipFilter).length > 0) {
      where.payslip = payslipFilter;
    }

    const [total, rows] = await Promise.all([
      this.prisma.payslipDispute.count({ where }),
      this.prisma.payslipDispute.findMany({
        where,
        orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: DISPUTE_INCLUDE,
      }),
    ]);

    return {
      items: rows.map((row) => this.serializeDispute(row)),
      total,
      page,
      pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
    };
  }

  async listForPayslip(
    payslipId: string,
    user: RequestUser,
    options?: { selfOnly?: boolean },
  ): Promise<PayslipDisputeRecord[]> {
    const payslip = await this.loadPayslipOrThrow(payslipId);
    this.assertCanReadPayslip(payslip, user, options?.selfOnly === true);

    const rows = await this.prisma.payslipDispute.findMany({
      where: { payslipId },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      include: DISPUTE_INCLUDE,
    });
    return rows.map((row) => this.serializeDispute(row));
  }

  async createDispute(
    payslipId: string,
    dto: CreatePayslipDisputeDto,
    user: RequestUser,
    ctx: AuditContext,
    options?: { selfOnly?: boolean },
  ): Promise<PayslipDisputeRecord> {
    const payslip = await this.loadPayslipOrThrow(payslipId);
    await this.assertPeriodNotLocked(payslip.payrollMonth, 'mở khiếu nại phiếu lương');

    const { isOwner } = this.assertCanParticipate(
      payslip,
      user,
      options?.selfOnly === true,
      'mở khiếu nại phiếu lương',
    );

    if (
      payslip.status === 'PAID' ||
      payslip.status === 'DEBT' ||
      payslip.status === 'NOT_PAID'
    ) {
      throw new ConflictException(
        'Phiếu lương đã chốt thanh toán/đóng; vui lòng yêu cầu Admin mở lại phiếu trước khi tạo khiếu nại mới',
      );
    }

    const content = (dto?.content ?? '').trim();
    if (content.length < 3) {
      throw new BadRequestException('Nội dung khiếu nại phải có ít nhất 3 ký tự');
    }

    const existingActive = await this.prisma.payslipDispute.findFirst({
      where: {
        payslipId: payslip.id,
        status: { in: ['OPEN', 'IN_PROGRESS'] },
      },
      select: { id: true },
    });
    if (existingActive) {
      throw new ConflictException(
        'Phiếu lương đang có khiếu nại chưa đóng; vui lòng trao đổi tiếp trong luồng khiếu nại hiện tại',
      );
    }

    const subject =
      dto?.subject?.trim() ||
      (content.length > 120 ? `${content.slice(0, 117)}...` : content);
    const shouldRevertToDraft =
      payslip.status === 'PENDING_CONFIRM' && dto?.revertToDraft !== false;
    const senderRole = isOwner ? 'EMPLOYEE' : 'MANAGER';
    const now = new Date();
    const toStatus: PayslipStatus = shouldRevertToDraft ? 'DRAFT' : payslip.status;

    const changes: PayslipHistoryChangeItem[] = [
      {
        field: 'disputeStatus',
        label: 'Trạng thái khiếu nại',
        before: payslip.disputeStatus ?? null,
        after: 'OPEN',
      },
    ];
    if (shouldRevertToDraft) {
      changes.unshift({
        field: 'status',
        label: 'Trạng thái',
        before: payslip.status,
        after: 'DRAFT',
      });
    }

    const createdId = await this.prisma.$transaction(async (tx) => {
      const dispute = await tx.payslipDispute.create({
        data: {
          payslipId: payslip.id,
          employeeId: payslip.employeeId,
          status: 'OPEN',
          subject,
          revertedToDraft: shouldRevertToDraft,
          openedById: user.id,
          lastMessageAt: now,
          messages: {
            create: {
              senderId: user.id,
              senderRole,
              content,
              createdAt: now,
            },
          },
        },
        select: { id: true },
      });

      const payslipUpdate: Prisma.PayslipUpdateInput = {
        disputeStatus: 'OPEN',
        feedbackAt: now,
        feedbackBy: { connect: { id: user.id } },
        feedbackNote: content,
      };
      if (shouldRevertToDraft) {
        payslipUpdate.status = 'DRAFT';
        payslipUpdate.timesheetConfirmedAt = null;
        payslipUpdate.timesheetConfirmedBy = { disconnect: true };
        payslipUpdate.autoConfirmDueAt = null;
        payslipUpdate.needsRecalc = true;
        payslipUpdate.dirtySince = now;
        payslipUpdate.recalcUpdatedAt = now;
        payslipUpdate.recalcLockedAt = null;
        payslipUpdate.recalcError = null;
        payslipUpdate.recalcVersion = { increment: 1 };
      }

      await tx.payslip.update({
        where: { id: payslip.id },
        data: payslipUpdate,
      });

      await tx.payslipHistory.create({
        data: {
          payslipId: payslip.id,
          action: 'DISPUTE_OPENED',
          fromStatus: payslip.status,
          toStatus,
          reason: content,
          note: subject,
          changes: changes as unknown as Prisma.InputJsonValue,
          metadata: {
            disputeId: dispute.id,
            senderRole,
            revertedToDraft: shouldRevertToDraft,
          } as Prisma.InputJsonValue,
          actorId: user.id,
        },
      });

      return dispute.id;
    });

    if (shouldRevertToDraft) {
      await this.clearNextMonthAutoCarryoverIfDraft(
        payslip.employeeId,
        payslip.payrollMonth,
      );
    }

    const fullDispute = await this.prisma.payslipDispute.findUniqueOrThrow({
      where: { id: createdId },
      include: DISPUTE_INCLUDE,
    });
    const serialized = this.serializeDispute(fullDispute);

    await this.audit.record({
      action: 'CREATE',
      entity: 'PayslipDispute',
      entityId: createdId,
      after: {
        payslipId: payslip.id,
        status: serialized.status,
        revertedToDraft: shouldRevertToDraft,
        subject: serialized.subject,
      },
      ctx,
    });

    if (senderRole === 'EMPLOYEE') {
      await this.notifyManagersForDispute(payslip, {
        type: 'PAYSLIP_DISPUTE_OPENED',
        title: `Khiếu nại phiếu lương ${payslip.idLabel}`,
        body: `${payslip.fullNameSnapshot} đã mở khiếu nại phiếu lương tháng ${this.formatMonthVn(payslip.payrollMonth)}: ${content}`,
        data: {
          payslipId: payslip.id,
          disputeId: createdId,
          idLabel: payslip.idLabel,
          payrollMonth: payslip.payrollMonth,
          disputeStatus: 'OPEN',
          revertedToDraft: shouldRevertToDraft,
          actionUrl: `/dashboard/bang-luong?payslipId=${payslip.id}&disputeId=${createdId}`,
        },
        excludeUserId: user.id,
      });
    } else {
      await this.notifyEmployeeSafe(payslip.employee?.userId, {
        type: 'PAYSLIP_DISPUTE_OPENED',
        title: `Quản lý mở trao đổi phiếu lương ${payslip.idLabel}`,
        body: `Quản lý đã mở luồng trao đổi về phiếu lương tháng ${this.formatMonthVn(payslip.payrollMonth)}: ${content}`,
        data: {
          payslipId: payslip.id,
          disputeId: createdId,
          idLabel: payslip.idLabel,
          payrollMonth: payslip.payrollMonth,
          disputeStatus: 'OPEN',
          actionUrl: `/dashboard/bang-luong?tab=my-payslips&payslipId=${payslip.id}&disputeId=${createdId}`,
        },
      });
    }

    return serialized;
  }

  async replyToDispute(
    payslipId: string,
    disputeId: string,
    dto: ReplyPayslipDisputeDto,
    user: RequestUser,
    ctx: AuditContext,
    options?: { selfOnly?: boolean },
  ): Promise<PayslipDisputeRecord> {
    const payslip = await this.loadPayslipOrThrow(payslipId);
    await this.assertPeriodNotLocked(payslip.payrollMonth, 'phản hồi khiếu nại phiếu lương');

    const { isOwner } = this.assertCanParticipate(
      payslip,
      user,
      options?.selfOnly === true,
      'trao đổi khiếu nại phiếu lương',
    );

    const dispute = await this.prisma.payslipDispute.findFirst({
      where: { id: disputeId, payslipId: payslip.id },
      select: { id: true, status: true, openedById: true, lastMessageAt: true },
    });
    if (!dispute) {
      throw new NotFoundException('Không tìm thấy luồng khiếu nại của phiếu lương này');
    }
    if (dispute.status === 'CLOSED') {
      throw new ConflictException(
        'Khiếu nại đã đóng; không thể gửi thêm tin nhắn trao đổi',
      );
    }

    const content = (dto?.content ?? '').trim();
    if (!content) {
      throw new BadRequestException('Nội dung trao đổi không được để trống');
    }

    const senderRole = isOwner ? 'EMPLOYEE' : 'MANAGER';
    let nextStatus: PayslipDisputeStatus = dispute.status;
    if (senderRole === 'MANAGER' && dispute.status === 'OPEN') {
      nextStatus = 'IN_PROGRESS';
    } else if (senderRole === 'EMPLOYEE' && dispute.status === 'RESOLVED') {
      nextStatus = 'IN_PROGRESS';
    }

    const lastMessageTs =
      dispute.lastMessageAt instanceof Date
        ? dispute.lastMessageAt.getTime()
        : 0;
    const now = new Date(
      Math.max(Date.now(), lastMessageTs > 0 ? lastMessageTs + 1 : 0),
    );
    const changes: PayslipHistoryChangeItem[] = [];
    if (nextStatus !== dispute.status) {
      changes.push({
        field: 'disputeStatus',
        label: 'Trạng thái khiếu nại',
        before: dispute.status,
        after: nextStatus,
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.payslipDisputeMessage.create({
        data: {
          disputeId: dispute.id,
          senderId: user.id,
          senderRole,
          content,
          createdAt: now,
        },
      });

      await tx.payslipDispute.update({
        where: { id: dispute.id },
        data: {
          status: nextStatus,
          lastMessageAt: now,
        },
      });

      await tx.payslip.update({
        where: { id: payslip.id },
        data: {
          disputeStatus: nextStatus,
        },
      });

      await tx.payslipHistory.create({
        data: {
          payslipId: payslip.id,
          action: 'DISPUTE_REPLIED',
          fromStatus: payslip.status,
          toStatus: payslip.status,
          reason: content,
          note: content,
          ...(changes.length > 0
            ? { changes: changes as unknown as Prisma.InputJsonValue }
            : {}),
          metadata: {
            disputeId: dispute.id,
            senderRole,
            disputeStatus: nextStatus,
          } as Prisma.InputJsonValue,
          actorId: user.id,
        },
      });
    });

    const refreshed = await this.prisma.payslipDispute.findUniqueOrThrow({
      where: { id: dispute.id },
      include: DISPUTE_INCLUDE,
    });
    const serialized = this.serializeDispute(refreshed);

    await this.audit.record({
      action: 'UPDATE',
      entity: 'PayslipDispute',
      entityId: dispute.id,
      before: { status: dispute.status },
      after: { status: nextStatus, lastMessage: content },
      ctx,
    });

    if (senderRole === 'EMPLOYEE') {
      await this.notifyManagersForDispute(payslip, {
        type: 'PAYSLIP_DISPUTE_REPLIED',
        title: `Phản hồi mới từ NV cho phiếu lương ${payslip.idLabel}`,
        body: `${payslip.fullNameSnapshot} vừa phản hồi khiếu nại phiếu lương tháng ${this.formatMonthVn(payslip.payrollMonth)}: ${content}`,
        data: {
          payslipId: payslip.id,
          disputeId: dispute.id,
          idLabel: payslip.idLabel,
          payrollMonth: payslip.payrollMonth,
          disputeStatus: nextStatus,
          actionUrl: `/dashboard/bang-luong?payslipId=${payslip.id}&disputeId=${dispute.id}`,
        },
        excludeUserId: user.id,
      });
    } else {
      await this.notifyEmployeeSafe(payslip.employee?.userId, {
        type: 'PAYSLIP_DISPUTE_REPLIED',
        title: `Quản lý phản hồi khiếu nại phiếu lương ${payslip.idLabel}`,
        body: `Phản hồi mới cho phiếu lương tháng ${this.formatMonthVn(payslip.payrollMonth)}: ${content}`,
        data: {
          payslipId: payslip.id,
          disputeId: dispute.id,
          idLabel: payslip.idLabel,
          payrollMonth: payslip.payrollMonth,
          disputeStatus: nextStatus,
          actionUrl: `/dashboard/bang-luong?tab=my-payslips&payslipId=${payslip.id}&disputeId=${dispute.id}`,
        },
      });
    }

    return serialized;
  }

  async updateDisputeStatus(
    payslipId: string,
    disputeId: string,
    dto: UpdatePayslipDisputeStatusDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDisputeRecord> {
    const payslip = await this.loadPayslipOrThrow(payslipId);
    await this.assertPeriodNotLocked(
      payslip.payrollMonth,
      'cập nhật trạng thái khiếu nại phiếu lương',
    );

    const updateScope = permissionScope(user, PAYSLIP_PERMISSIONS.UPDATE);
    const confirmScope = permissionScope(user, PAYSLIP_PERMISSIONS.CONFIRM);
    const hasManagerRight =
      (updateScope === 'ALL' || updateScope === 'BRANCH') ||
      (confirmScope === 'ALL' || confirmScope === 'BRANCH');
    if (!hasManagerRight) {
      throw new ForbiddenException(
        'Chỉ quản lý, Nhân sự hoặc Admin mới có quyền cập nhật trạng thái khiếu nại phiếu lương',
      );
    }
    const hasAllScope = updateScope === 'ALL' || confirmScope === 'ALL';
    if (!hasAllScope) {
      this.assertWithinManagedBranch(
        payslip,
        user,
        'cập nhật trạng thái khiếu nại',
      );
    }

    const dispute = await this.prisma.payslipDispute.findFirst({
      where: { id: disputeId, payslipId: payslip.id },
      select: {
        id: true,
        status: true,
        revertedToDraft: true,
        resolutionNote: true,
      },
    });
    if (!dispute) {
      throw new NotFoundException('Không tìm thấy luồng khiếu nại của phiếu lương này');
    }

    const nextStatus = dto.status;
    const resolutionNote = dto.resolutionNote?.trim() || null;
    const wantRevert = dto.revertToDraft === true;
    let shouldRevertToDraft = false;

    if (wantRevert) {
      if (payslip.status === 'PENDING_CONFIRM') {
        shouldRevertToDraft = true;
      } else if (payslip.status === 'CONFIRMED') {
        if (!hasAllScope) {
          throw new ForbiddenException(
            'Chỉ Admin hoặc Nhân sự mới được đưa phiếu Đã xác nhận về Dự tính',
          );
        }
        shouldRevertToDraft = true;
      } else if (payslip.status !== 'DRAFT') {
        throw new ConflictException(
          'Không thể đưa phiếu đã chi/ghi nợ/không thanh toán về Dự tính từ khiếu nại; hãy dùng chức năng Mở lại phiếu',
        );
      }
    }

    const now = new Date();
    const toPayslipStatus: PayslipStatus = shouldRevertToDraft
      ? 'DRAFT'
      : payslip.status;
    const changes: PayslipHistoryChangeItem[] = [
      {
        field: 'disputeStatus',
        label: 'Trạng thái khiếu nại',
        before: dispute.status,
        after: nextStatus,
      },
    ];
    if (shouldRevertToDraft) {
      changes.push({
        field: 'status',
        label: 'Trạng thái',
        before: payslip.status,
        after: 'DRAFT',
      });
    }

    const historyReason =
      resolutionNote ||
      `Cập nhật trạng thái khiếu nại: ${PAYSLIP_DISPUTE_STATUS_LABELS[dispute.status]} -> ${PAYSLIP_DISPUTE_STATUS_LABELS[nextStatus]}`;

    await this.prisma.$transaction(async (tx) => {
      await tx.payslipDispute.update({
        where: { id: dispute.id },
        data: {
          status: nextStatus,
          revertedToDraft: dispute.revertedToDraft || shouldRevertToDraft,
          ...(resolutionNote !== null ? { resolutionNote } : {}),
          ...(nextStatus === 'RESOLVED'
            ? { resolvedAt: now, resolvedById: user.id }
            : {}),
          ...(nextStatus === 'CLOSED'
            ? { closedAt: now, closedById: user.id }
            : {}),
          lastMessageAt: now,
        },
      });

      const payslipUpdate: Prisma.PayslipUpdateInput = {
        disputeStatus: nextStatus,
      };
      if (shouldRevertToDraft) {
        payslipUpdate.status = 'DRAFT';
        payslipUpdate.timesheetConfirmedAt = null;
        payslipUpdate.timesheetConfirmedBy = { disconnect: true };
        payslipUpdate.autoConfirmDueAt = null;
        payslipUpdate.autoConfirmed = false;
        payslipUpdate.confirmedAt = null;
        payslipUpdate.confirmedBy = { disconnect: true };
        payslipUpdate.confirmedOnBehalf = false;
        payslipUpdate.confirmReason = null;
        payslipUpdate.needsRecalc = true;
        payslipUpdate.dirtySince = now;
        payslipUpdate.recalcUpdatedAt = now;
        payslipUpdate.recalcLockedAt = null;
        payslipUpdate.recalcError = null;
        payslipUpdate.recalcVersion = { increment: 1 };
      }

      await tx.payslip.update({
        where: { id: payslip.id },
        data: payslipUpdate,
      });

      await tx.payslipHistory.create({
        data: {
          payslipId: payslip.id,
          action: 'DISPUTE_STATUS_CHANGED',
          fromStatus: payslip.status,
          toStatus: toPayslipStatus,
          reason: historyReason,
          note: resolutionNote ?? historyReason,
          changes: changes as unknown as Prisma.InputJsonValue,
          metadata: {
            disputeId: dispute.id,
            fromDisputeStatus: dispute.status,
            toDisputeStatus: nextStatus,
            revertedToDraft: shouldRevertToDraft,
          } as Prisma.InputJsonValue,
          actorId: user.id,
        },
      });
    });

    if (shouldRevertToDraft) {
      await this.clearNextMonthAutoCarryoverIfDraft(
        payslip.employeeId,
        payslip.payrollMonth,
      );
    }

    const refreshed = await this.prisma.payslipDispute.findUniqueOrThrow({
      where: { id: dispute.id },
      include: DISPUTE_INCLUDE,
    });
    const serialized = this.serializeDispute(refreshed);

    await this.audit.record({
      action: 'UPDATE',
      entity: 'PayslipDispute',
      entityId: dispute.id,
      before: { status: dispute.status },
      after: {
        status: nextStatus,
        resolutionNote,
        revertedToDraft: shouldRevertToDraft,
      },
      ctx,
    });

    await this.notifyEmployeeSafe(payslip.employee?.userId, {
      type: 'PAYSLIP_DISPUTE_STATUS_CHANGED',
      title: `Cập nhật khiếu nại phiếu lương ${payslip.idLabel}`,
      body: `Khiếu nại phiếu lương tháng ${this.formatMonthVn(payslip.payrollMonth)} đã chuyển sang "${PAYSLIP_DISPUTE_STATUS_LABELS[nextStatus]}"${resolutionNote ? `: ${resolutionNote}` : '.'}`,
      data: {
        payslipId: payslip.id,
        disputeId: dispute.id,
        idLabel: payslip.idLabel,
        payrollMonth: payslip.payrollMonth,
        disputeStatus: nextStatus,
        revertedToDraft: shouldRevertToDraft,
        actionUrl: `/dashboard/bang-luong?tab=my-payslips&payslipId=${payslip.id}&disputeId=${dispute.id}`,
      },
    });

    return serialized;
  }

  /**
   * Synchronizes Stage 2a `submitFeedback` into a structured `PayslipDispute` thread
   * so legacy feedback calls seamlessly appear in the multi-turn dispute UI.
   */
  async syncFromLegacyFeedback(params: {
    payslipId: string;
    employeeId: string;
    actorId: string;
    isOwner: boolean;
    reason: string;
    now: Date;
  }): Promise<void> {
    if (!this.prisma.payslipDispute?.findFirst) return;
    try {
      const active = await this.prisma.payslipDispute.findFirst({
        where: {
          payslipId: params.payslipId,
          status: { in: ['OPEN', 'IN_PROGRESS'] },
        },
        select: { id: true, lastMessageAt: true },
      });
      const senderRole = params.isOwner ? 'EMPLOYEE' : 'MANAGER';
      if (active) {
        const lastMessageTs =
          active.lastMessageAt instanceof Date
            ? active.lastMessageAt.getTime()
            : 0;
        const msgTime = new Date(
          Math.max(
            params.now.getTime(),
            lastMessageTs > 0 ? lastMessageTs + 1 : 0,
          ),
        );
        await this.prisma.payslipDisputeMessage.create({
          data: {
            disputeId: active.id,
            senderId: params.actorId,
            senderRole,
            content: params.reason,
            createdAt: msgTime,
          },
        });
        await this.prisma.payslipDispute.update({
          where: { id: active.id },
          data: {
            revertedToDraft: true,
            lastMessageAt: msgTime,
          },
        });
      } else {
        const subject =
          params.reason.length > 120
            ? `${params.reason.slice(0, 117)}...`
            : params.reason;
        await this.prisma.payslipDispute.create({
          data: {
            payslipId: params.payslipId,
            employeeId: params.employeeId,
            status: 'OPEN',
            subject,
            revertedToDraft: true,
            openedById: params.actorId,
            lastMessageAt: params.now,
            messages: {
              create: {
                senderId: params.actorId,
                senderRole,
                content: params.reason,
                createdAt: params.now,
              },
            },
          },
        });
      }
      await this.prisma.payslip.update({
        where: { id: params.payslipId },
        data: { disputeStatus: 'OPEN' },
      });
    } catch (error) {
      this.logger.warn(
        `Failed to sync legacy feedback to PayslipDispute for ${params.payslipId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async loadPayslipOrThrow(payslipId: string) {
    const payslip = await this.prisma.payslip.findUnique({
      where: { id: payslipId },
      select: {
        id: true,
        idLabel: true,
        payrollMonth: true,
        employeeId: true,
        branchId: true,
        employeeNoSnapshot: true,
        fullNameSnapshot: true,
        status: true,
        disputeStatus: true,
        timesheetConfirmedById: true,
        employee: {
          select: {
            id: true,
            userId: true,
            primaryBranchId: true,
          },
        },
      },
    });
    if (!payslip) {
      throw new NotFoundException('Không tìm thấy phiếu lương');
    }
    return payslip;
  }

  private async assertPeriodNotLocked(
    payrollMonth: string,
    actionLabel: string,
  ): Promise<void> {
    const period = await this.prisma.payrollPeriod?.findUnique?.({
      where: { payrollMonth },
      select: { status: true },
    });
    if (period?.status === 'LOCKED') {
      throw new ConflictException(
        `Kỳ lương ${this.formatMonthVn(payrollMonth)} đã bị khóa; không thể ${actionLabel}`,
      );
    }
  }

  private assertCanReadPayslip(
    payslip: {
      employeeId: string;
      branchId: string | null;
      payrollMonth: string;
      employee?: { primaryBranchId: string | null } | null;
    },
    user: RequestUser,
    selfOnly: boolean,
  ): void {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'NONE') {
      throw new ForbiddenException('Không có quyền xem khiếu nại phiếu lương');
    }
    const isOwner = Boolean(user.employeeId && payslip.employeeId === user.employeeId);
    if (selfOnly || scope === 'SELF') {
      if (!isOwner) {
        throw new ForbiddenException('Chỉ được xem khiếu nại phiếu lương của chính mình');
      }
      return;
    }
    if (scope === 'BRANCH') {
      this.assertWithinManagedBranch(payslip, user, 'xem khiếu nại');
    }
  }

  private assertCanParticipate(
    payslip: {
      employeeId: string;
      branchId: string | null;
      payrollMonth: string;
      employee?: { primaryBranchId: string | null } | null;
    },
    user: RequestUser,
    selfOnly: boolean,
    actionLabel: string,
  ): { isOwner: boolean } {
    const isOwner = Boolean(user.employeeId && payslip.employeeId === user.employeeId);
    if (selfOnly) {
      const readScope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
      if (readScope === 'NONE' || !isOwner) {
        throw new ForbiddenException(`Chỉ được ${actionLabel} của chính mình`);
      }
      return { isOwner: true };
    }
    if (isOwner) {
      const readScope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
      if (readScope === 'NONE') {
        throw new ForbiddenException(`Không có quyền ${actionLabel}`);
      }
      return { isOwner: true };
    }
    const updateScope = permissionScope(user, PAYSLIP_PERMISSIONS.UPDATE);
    const confirmScope = permissionScope(user, PAYSLIP_PERMISSIONS.CONFIRM);
    if (
      (updateScope === 'NONE' || updateScope === 'SELF') &&
      (confirmScope === 'NONE' || confirmScope === 'SELF')
    ) {
      throw new ForbiddenException(`Không có quyền ${actionLabel} cho nhân viên khác`);
    }
    if (updateScope !== 'ALL' && confirmScope !== 'ALL') {
      this.assertWithinManagedBranch(payslip, user, actionLabel);
    }
    return { isOwner: false };
  }

  private assertWithinManagedBranch(
    payslip: {
      branchId: string | null;
      payrollMonth: string;
      employee?: { primaryBranchId: string | null } | null;
    },
    user: RequestUser,
    actionLabel: string,
  ): void {
    const managedIds = this.resolveManagedBranchIds(user, payslip.payrollMonth);
    const targetBranch =
      payslip.branchId ?? payslip.employee?.primaryBranchId ?? null;
    if (!targetBranch || !managedIds.includes(targetBranch)) {
      throw new ForbiddenException(
        `Không có quyền ${actionLabel} cho nhân viên ngoài chi nhánh quản lý`,
      );
    }
  }

  private resolveManagedBranchIds(
    user: RequestUser,
    payrollMonth?: string,
  ): string[] {
    if (payrollMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(payrollMonth)) {
      const [year, month] = payrollMonth.split('-').map(Number);
      const start = new Date(Date.UTC(year, month - 1, 1));
      const end = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
      return branchIdsForPeriod(user, start, end);
    }
    const now = new Date();
    return branchIdsForPeriod(user, now, now);
  }

  private async clearNextMonthAutoCarryoverIfDraft(
    employeeId: string,
    payrollMonth: string,
  ): Promise<void> {
    try {
      const [yStr, mStr] = payrollMonth.split('-');
      const nextDate = new Date(Date.UTC(Number(yStr), Number(mStr), 1));
      const nextMonth = `${nextDate.getUTCFullYear()}-${String(nextDate.getUTCMonth() + 1).padStart(2, '0')}`;
      const nextPayslip = await this.prisma.payslip.findUnique({
        where: {
          employeeId_payrollMonth: { employeeId, payrollMonth: nextMonth },
        },
        select: { id: true, status: true },
      });
      if (!nextPayslip || nextPayslip.status !== 'DRAFT') return;
      await this.prisma.payslipInput.deleteMany({
        where: {
          payslipId: nextPayslip.id,
          fieldKey: 'previousDebt',
          source: 'AUTO',
        },
      });
      await this.prisma.payslip.update({
        where: { id: nextPayslip.id },
        data: { needsRecalc: true, dirtySince: new Date() },
      });
    } catch (error) {
      this.logger.warn(
        `Failed to clear next-month draft carryover after dispute revert: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async notifyEmployeeSafe(
    userId: string | null | undefined,
    payload: {
      type: string;
      title: string;
      body: string;
      data: Record<string, unknown>;
    },
  ): Promise<void> {
    if (!this.notifications || !userId) return;
    try {
      await this.notifications.notifyUser(userId, payload);
    } catch (error) {
      this.logger.warn(
        `Failed to dispatch ${payload.type} to user ${userId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async notifyManagersForDispute(
    payslip: {
      id: string;
      branchId: string | null;
      timesheetConfirmedById: string | null;
      employee?: { primaryBranchId: string | null } | null;
    },
    payload: {
      type: string;
      title: string;
      body: string;
      data: Record<string, unknown>;
      excludeUserId?: string;
    },
  ): Promise<void> {
    if (!this.notifications) return;
    try {
      const recipientIds = new Set<string>();
      if (
        payslip.timesheetConfirmedById &&
        payslip.timesheetConfirmedById !== payload.excludeUserId
      ) {
        recipientIds.add(payslip.timesheetConfirmedById);
      }

      const targetBranchId =
        payslip.branchId ?? payslip.employee?.primaryBranchId ?? null;
      if (this.prisma.user?.findMany) {
        const managers = await this.prisma.user.findMany({
          where: {
            isActive: true,
            deletedAt: null,
            roles: {
              some: {
                role: {
                  OR: [
                    { code: 'admin' },
                    {
                      permissions: {
                        some: {
                          scope: 'ALL',
                          permission: {
                            key: {
                              in: [
                                PAYSLIP_PERMISSIONS.CONFIRM,
                                PAYSLIP_PERMISSIONS.PAY,
                              ],
                            },
                          },
                        },
                      },
                    },
                    ...(targetBranchId
                      ? [
                          {
                            permissions: {
                              some: {
                                scope: 'BRANCH' as const,
                                permission: {
                                  key: PAYSLIP_PERMISSIONS.CONFIRM,
                                },
                              },
                            },
                          },
                        ]
                      : []),
                  ],
                },
              },
            },
          },
          select: {
            id: true,
            roles: {
              select: {
                role: {
                  select: {
                    code: true,
                    permissions: {
                      select: {
                        scope: true,
                        permission: { select: { key: true } },
                      },
                    },
                  },
                },
              },
            },
            employee: {
              select: {
                primaryBranchId: true,
                branchAssignments: {
                  where: {
                    OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }],
                  },
                  select: { branchId: true },
                },
              },
            },
          },
        });

        for (const u of managers) {
          if (u.id === payload.excludeUserId) continue;
          const isAllScope = u.roles.some(
            (r) =>
              r.role.code === 'admin' ||
              r.role.permissions.some(
                (p) =>
                  p.scope === 'ALL' &&
                  (p.permission.key === PAYSLIP_PERMISSIONS.CONFIRM ||
                    p.permission.key === PAYSLIP_PERMISSIONS.PAY),
              ),
          );
          if (isAllScope) {
            recipientIds.add(u.id);
            continue;
          }
          if (targetBranchId) {
            const branchMatches =
              u.employee?.primaryBranchId === targetBranchId ||
              u.employee?.branchAssignments.some(
                (a) => a.branchId === targetBranchId,
              );
            if (branchMatches) {
              recipientIds.add(u.id);
            }
          }
        }
      }

      await Promise.all(
        [...recipientIds].map((uid) =>
          this.notifications!.notifyUser(uid, {
            type: payload.type,
            title: payload.title,
            body: payload.body,
            data: payload.data,
          }),
        ),
      );
    } catch (error) {
      this.logger.warn(
        `Failed to notify managers for dispute on payslip ${payslip.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  serializeDispute(row: DisputeRow): PayslipDisputeRecord {
    const messages = [...(row.messages ?? [])]
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      )
      .map((m) => ({
        id: m.id,
        disputeId: m.disputeId,
        senderId: m.senderId,
        senderName: m.sender?.fullName ?? null,
        senderRole: m.senderRole,
        content: m.content,
        createdAt: m.createdAt.toISOString(),
      }));
    return {
      id: row.id,
      payslipId: row.payslipId,
      payslipIdLabel: row.payslip?.idLabel ?? null,
      payrollMonth: row.payslip?.payrollMonth ?? null,
      employeeId: row.employeeId,
      employeeNo: row.payslip?.employeeNoSnapshot ?? null,
      employeeFullName: row.payslip?.fullNameSnapshot ?? null,
      branchId: row.payslip?.branchId ?? null,
      branchName: row.payslip?.branchNameSnapshot ?? null,
      status: row.status,
      statusLabel: PAYSLIP_DISPUTE_STATUS_LABELS[row.status] ?? row.status,
      subject: row.subject,
      revertedToDraft: row.revertedToDraft,
      openedById: row.openedById,
      openedByName: row.openedBy?.fullName ?? null,
      resolvedById: row.resolvedById,
      resolvedByName: row.resolvedBy?.fullName ?? null,
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
      resolutionNote: row.resolutionNote,
      closedById: row.closedById,
      closedByName: row.closedBy?.fullName ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      lastMessageAt: row.lastMessageAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      messageCount: messages.length,
      messages,
    };
  }

  private formatMonthVn(payrollMonth: string): string {
    const [year, month] = payrollMonth.split('-');
    return `${month}/${year}`;
  }
}
