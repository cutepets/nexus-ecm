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
  RequestUser,
} from '../../../common/decorators/current-user.decorator';
import {
  isoDateInTimeZone,
  workDateFromIsoDate,
  workDateInTimeZone,
  zonedDateParts,
} from '../../../common/utils/company-time';
import { AuditContext, AuditService } from '../../../core/audit/audit.service';
import { NotificationService } from '../../../core/notification/notification.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { StorageCleanupService } from '../../../core/storage/storage-cleanup.service';
import { StorageService } from '../../../core/storage/storage.service';
import { PayslipSyncService } from '../payslips/payslip-sync.service';
import {
  ApproveRewardPenaltySlipDto,
  AttachRewardPenaltyFileDto,
  CancelRewardPenaltySlipDto,
  CreateRewardPenaltyLineDto,
  CreateRewardPenaltySlipDto,
  CreateRewardPenaltyUploadDto,
  ListRewardPenaltySlipsQueryDto,
  MarkRewardPenaltyLineCollectedDto,
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  REWARD_PENALTY_ALLOWED_MIME_TYPES,
  REWARD_PENALTY_UPLOAD_LIMITS,
  ReturnRewardPenaltySlipDto,
  RewardPenaltyAttachmentItem,
  RewardPenaltyCashSettlementTotals,
  RewardPenaltyDisplayStatus,
  RewardPenaltyEmployeeMonthSummary,
  RewardPenaltyHandling,
  RewardPenaltyLineItem,
  RewardPenaltyLinePreview,
  RewardPenaltyPayrollAdjustmentTotals,
  RewardPenaltyPresignedUploadResponse,
  RewardPenaltySlipDetailFull,
  RewardPenaltySlipDetailResponse,
  RewardPenaltySlipDetailSelf,
  RewardPenaltySlipEventItem,
  RewardPenaltySlipListItem,
  RewardPenaltySlipListItemFull,
  RewardPenaltySlipListItemSelf,
  RewardPenaltySlipListResponse,
  RewardPenaltySummaryQueryDto,
  RewardPenaltySummaryResponse,
  RewardPenaltyType,
  RewardPenaltyWaivedTotals,
  RewardPenaltyWarning,
  SubmitRewardPenaltySlipDto,
  UpdateRewardPenaltySlipDto,
  UpsertRewardPenaltyLineDto,
  computeRewardPenaltyDisplayStatus,
  isRewardPenaltyBonusType,
  isRewardPenaltySlipEditable,
} from './dto';

const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh' as const;
const PAYROLL_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const INACTIVE_WORK_STATUSES = new Set<string>(['INACTIVE', 'ABANDONED']);
const ATTACHMENT_DOWNLOAD_TTL_SECONDS = 3600;
const ATTACHMENT_UPLOAD_TTL_SECONDS = 300;
const MIME_TO_EXTENSION: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const SLIP_LIST_INCLUDE = {
  branch: { select: { id: true, code: true, name: true } },
  reasonTemplate: { select: { id: true, type: true, label: true, isActive: true } },
  reportedBy: { select: { id: true, fullName: true } },
  reviewer: { select: { id: true, fullName: true } },
  approvedBy: { select: { id: true, fullName: true } },
  lines: {
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
    include: {
      employee: {
        select: { id: true, employeeNo: true, fullName: true, workStatus: true },
      },
      collectedBy: { select: { id: true, fullName: true } },
    },
  },
  _count: { select: { attachments: true } },
} satisfies Prisma.RewardPenaltySlipInclude;

const SLIP_DETAIL_INCLUDE = {
  branch: { select: { id: true, code: true, name: true } },
  reasonTemplate: { select: { id: true, type: true, label: true, isActive: true } },
  reportedBy: { select: { id: true, fullName: true } },
  reviewer: { select: { id: true, fullName: true } },
  approvedBy: { select: { id: true, fullName: true } },
  canceledBy: { select: { id: true, fullName: true } },
  lines: {
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
    include: {
      employee: {
        select: {
          id: true,
          employeeNo: true,
          fullName: true,
          workStatus: true,
          userId: true,
        },
      },
      collectedBy: { select: { id: true, fullName: true } },
    },
  },
  attachments: {
    orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }],
  },
  events: {
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
    include: {
      actor: { select: { id: true, fullName: true } },
    },
  },
} satisfies Prisma.RewardPenaltySlipInclude;

type SlipListRecord = Prisma.RewardPenaltySlipGetPayload<{
  include: typeof SLIP_LIST_INCLUDE;
}>;

type SlipDetailRecord = Prisma.RewardPenaltySlipGetPayload<{
  include: typeof SLIP_DETAIL_INCLUDE;
}>;

type LineWithEmployeeRecord = SlipListRecord['lines'][number];

type EmployeeWithBranches = {
  id: string;
  employeeNo: string;
  fullName: string;
  workStatus: string;
  primaryBranchId: string | null;
  branchAssignments: Array<{
    branchId: string;
    effectiveFrom: Date;
    effectiveTo: Date | null;
  }>;
};

type SummaryLineRow = {
  employeeId: string;
  amount: Prisma.Decimal | number | string;
  type: RewardPenaltyType | null;
  handling: RewardPenaltyHandling | null;
  settlementStatus: 'NONE' | 'PENDING_COLLECTION' | 'SETTLED';
  slip: {
    type: RewardPenaltyType;
    handling: RewardPenaltyHandling;
  };
  employee: {
    id: string;
    employeeNo: string;
    fullName: string;
  };
};

type RewardPenaltyNotifyPayload = {
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
};

@Injectable()
export class RewardPenaltyService {
  private readonly logger = new Logger(RewardPenaltyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    @Optional() private readonly storageCleanup?: StorageCleanupService,
    @Optional() private readonly notifications?: NotificationService,
    @Optional() private readonly payslipSync?: PayslipSyncService,
  ) {}

  async list(
    query: ListRewardPenaltySlipsQueryDto,
    user: RequestUser,
  ): Promise<RewardPenaltySlipListResponse> {
    const scope = permissionScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.READ);
    if (scope === 'NONE') {
      throw new ForbiddenException('Không có quyền xem danh sách phiếu thưởng phạt');
    }

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;

    if (scope === 'SELF') {
      if (!user.employeeId) {
        throw new ForbiddenException('Tài khoản chưa liên kết với hồ sơ nhân viên');
      }
      if (query.employeeId && query.employeeId !== user.employeeId) {
        throw new ForbiddenException('Chỉ được xem phiếu thưởng phạt của chính mình');
      }
    }

    const andConditions: Prisma.RewardPenaltySlipWhereInput[] = [];

    if (query.payrollMonth) {
      andConditions.push({ payrollMonth: query.payrollMonth });
    }

    if (scope === 'BRANCH') {
      const allowedBranchIds = this.resolveManagedBranchIds(user, query.payrollMonth);
      if (query.branchId) {
        if (!allowedBranchIds.includes(query.branchId)) {
          throw new ForbiddenException(
            'Không có quyền xem phiếu của chi nhánh ngoài phạm vi quản lý',
          );
        }
        andConditions.push({ branchId: query.branchId });
      } else {
        if (allowedBranchIds.length === 0) {
          return { items: [], total: 0, page, pageSize, totalPages: 0 };
        }
        andConditions.push({ branchId: { in: allowedBranchIds } });
      }
    } else if (query.branchId) {
      andConditions.push({ branchId: query.branchId });
    }

    if (scope === 'SELF') {
      const selfEmployeeId = user.employeeId as string;
      andConditions.push({ lines: { some: { employeeId: selfEmployeeId } } });
      if (query.type) {
        andConditions.push({
          OR: [
            { lines: { some: { employeeId: selfEmployeeId, type: query.type } } },
            {
              AND: [
                { type: query.type },
                { lines: { some: { employeeId: selfEmployeeId, type: null } } },
              ],
            },
          ],
        });
      }
      if (query.handling) {
        andConditions.push({
          OR: [
            { lines: { some: { employeeId: selfEmployeeId, handling: query.handling } } },
            {
              AND: [
                { handling: query.handling },
                { lines: { some: { employeeId: selfEmployeeId, handling: null } } },
              ],
            },
          ],
        });
      }
    } else {
      if (query.employeeId) {
        andConditions.push({ lines: { some: { employeeId: query.employeeId } } });
      }
      if (query.type) {
        andConditions.push({
          OR: [{ type: query.type }, { lines: { some: { type: query.type } } }],
        });
      }
      if (query.handling) {
        andConditions.push({
          OR: [{ handling: query.handling }, { lines: { some: { handling: query.handling } } }],
        });
      }
    }

    const search = query.search?.trim();
    if (search) {
      if (scope === 'SELF') {
        const selfEmployeeId = user.employeeId as string;
        andConditions.push({
          OR: [
            { code: { contains: search, mode: 'insensitive' } },
            { orderCode: { contains: search, mode: 'insensitive' } },
            { reason: { contains: search, mode: 'insensitive' } },
            {
              lines: {
                some: {
                  employeeId: selfEmployeeId,
                  employee: {
                    OR: [
                      { fullName: { contains: search, mode: 'insensitive' } },
                      { employeeNo: { contains: search, mode: 'insensitive' } },
                    ],
                  },
                },
              },
            },
          ],
        });
      } else {
        andConditions.push({
          OR: [
            { code: { contains: search, mode: 'insensitive' } },
            { orderCode: { contains: search, mode: 'insensitive' } },
            { reason: { contains: search, mode: 'insensitive' } },
            {
              lines: {
                some: {
                  employee: {
                    OR: [
                      { fullName: { contains: search, mode: 'insensitive' } },
                      { employeeNo: { contains: search, mode: 'insensitive' } },
                    ],
                  },
                },
              },
            },
          ],
        });
      }
    }

    if (query.status) {
      andConditions.push({ status: query.status });
    }

    let needsDerivedDisplayFilter = false;
    if (query.displayStatus) {
      const requiredSlipStatus = this.slipStatusForDisplayStatus(query.displayStatus);
      if (query.status && query.status !== requiredSlipStatus) {
        return { items: [], total: 0, page, pageSize, totalPages: 0 };
      }
      andConditions.push({ status: requiredSlipStatus });
      if (
        query.displayStatus === 'APPROVED' ||
        query.displayStatus === 'PENDING_COLLECTION' ||
        query.displayStatus === 'SETTLED'
      ) {
        needsDerivedDisplayFilter = true;
      }
    }

    const where: Prisma.RewardPenaltySlipWhereInput =
      andConditions.length > 0 ? { AND: andConditions } : {};

    const orderBy: Prisma.RewardPenaltySlipOrderByWithRelationInput[] = [
      { occurredAt: 'desc' },
      { createdAt: 'desc' },
    ];

    if (needsDerivedDisplayFilter && query.displayStatus) {
      const records = await this.prisma.rewardPenaltySlip.findMany({
        where,
        include: SLIP_LIST_INCLUDE,
        orderBy,
      });

      const mapped = records
        .map((record) => this.serializeListItem(record, scope, user.employeeId ?? null))
        .filter((item): item is RewardPenaltySlipListItem => item !== null)
        .filter((item) => item.displayStatus === query.displayStatus);

      const total = mapped.length;
      const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
      const start = (page - 1) * pageSize;
      return {
        items: mapped.slice(start, start + pageSize),
        total,
        page,
        pageSize,
        totalPages,
      };
    }

    const [total, records] = await Promise.all([
      this.prisma.rewardPenaltySlip.count({ where }),
      this.prisma.rewardPenaltySlip.findMany({
        where,
        include: SLIP_LIST_INCLUDE,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const items = records
      .map((record) => this.serializeListItem(record, scope, user.employeeId ?? null))
      .filter((item): item is RewardPenaltySlipListItem => item !== null);

    return {
      items,
      total,
      page,
      pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
    };
  }

  async getById(id: string, user: RequestUser): Promise<RewardPenaltySlipDetailResponse> {
    const scope = permissionScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.READ);
    if (scope === 'NONE') {
      throw new ForbiddenException('Không có quyền xem chi tiết phiếu thưởng phạt');
    }

    const slip = await this.prisma.rewardPenaltySlip.findUnique({
      where: { id },
      include: SLIP_DETAIL_INCLUDE,
    });
    if (!slip) {
      throw new NotFoundException('Không tìm thấy phiếu thưởng phạt');
    }

    if (scope === 'BRANCH') {
      this.assertUserManagesBranchAt(
        user,
        slip.branchId,
        slip.occurredAt,
        'Không có quyền xem phiếu của chi nhánh ngoài phạm vi quản lý',
      );
    }

    if (scope === 'SELF') {
      if (!user.employeeId) {
        throw new ForbiddenException('Tài khoản chưa liên kết với hồ sơ nhân viên');
      }
      const myLine = slip.lines.find((line) => line.employeeId === user.employeeId);
      if (!myLine) {
        throw new ForbiddenException('Chỉ được xem phiếu thưởng phạt có tên của chính mình');
      }
      return this.serializeDetailSelf(slip, myLine);
    }

    const warnings = this.buildInactiveEmployeeWarnings(slip.lines.map((line) => line.employee));
    return this.serializeDetailFull(slip, warnings);
  }

  async create(
    dto: CreateRewardPenaltySlipDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<RewardPenaltySlipDetailFull> {
    const scope = permissionScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.CREATE);
    if (scope !== 'ALL' && scope !== 'BRANCH') {
      throw new ForbiddenException('Không có quyền tạo phiếu thưởng phạt');
    }

    const occurredAt = this.parseIsoDateTime(dto.occurredAt, 'occurredAt');
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException('Lý do là bắt buộc');
    }
    this.assertValidPayrollMonth(dto.payrollMonth);
    this.validateLinesInput(dto.lines);
    const attachments = this.validateAttachmentsInput(dto.attachments);

    await this.assertBranchExists(dto.branchId);
    const reasonId = await this.resolveReasonIdForCreate(dto.reasonId, dto.type);
    const employeeIds = dto.lines.map((line) => line.employeeId);
    const employees = await this.loadEmployeesOrThrow(employeeIds);

    if (scope === 'BRANCH') {
      this.assertUserManagesBranchAt(
        user,
        dto.branchId,
        occurredAt,
        'Quản lý chỉ được lập phiếu cho chi nhánh thuộc phạm vi phụ trách',
      );
      this.assertAllEmployeesBelongToBranch(employees, dto.branchId, occurredAt);
    }

    const payrollAdjustmentEmployeeIds = this.extractPayrollAdjustmentEmployeeIds(
      dto.handling,
      dto.lines,
    );
    if (payrollAdjustmentEmployeeIds.length > 0) {
      await this.assertPayrollMonthOpen(dto.payrollMonth, payrollAdjustmentEmployeeIds);
    }

    const warnings = this.buildInactiveEmployeeWarnings(employees);
    const now = new Date();
    const totalAmount = this.roundMoney(
      dto.lines.reduce((sum, line) => sum + Number(line.amount), 0),
    );

    let createdId: string;
    try {
      createdId = await this.prisma.$transaction(async (tx) => {
        const code = await this.generateNextCode(tx, now);
        const uploadIdByKey = await this.claimStorageUploads(
          tx,
          attachments.map((item) => item.storageKey),
          now,
        );

        const created = await tx.rewardPenaltySlip.create({
          data: {
            code,
            branchId: dto.branchId,
            occurredAt,
            payrollMonth: dto.payrollMonth,
            type: dto.type,
            handling: dto.handling,
            orderCode: dto.orderCode?.trim() || null,
            ...(reasonId !== null ? { reasonId } : {}),
            reason,
            status: 'DRAFT',
            reportedById: user.id,
            reportedAt: now,
            lines: {
              create: dto.lines.map((line) => ({
                employeeId: line.employeeId,
                amount: new Prisma.Decimal(line.amount),
                type: line.type ?? null,
                handling: line.handling ?? null,
                note: line.note?.trim() || null,
                settlementStatus: 'NONE',
              })),
            },
            ...(attachments.length > 0
              ? {
                  attachments: {
                    create: attachments.map((item, idx) => ({
                      storageKey: item.storageKey,
                      storageUploadId: uploadIdByKey.get(item.storageKey) ?? null,
                      fileName: item.fileName.trim(),
                      mimeType: item.mimeType,
                      sizeBytes: item.sizeBytes,
                      sortOrder: item.sortOrder ?? idx,
                      uploadedById: user.id,
                    })),
                  },
                }
              : {}),
            events: {
              create: {
                action: 'CREATED',
                fromStatus: null,
                toStatus: 'DRAFT',
                actorId: user.id,
                metadata: {
                  payrollMonth: dto.payrollMonth,
                  lineCount: dto.lines.length,
                  totalAmount,
                },
              },
            },
          },
          select: { id: true },
        });
        return created.id;
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Tệp đính kèm hoặc mã phiếu bị trùng lặp');
      }
      throw error;
    }

    const detail = await this.loadDetailFullOrThrow(createdId, warnings);
    await this.audit.record({
      action: 'CREATE',
      entity: 'RewardPenaltySlip',
      entityId: detail.id,
      after: this.auditSlipSnapshot(detail),
      ctx,
    });
    return detail;
  }

  async update(
    id: string,
    dto: UpdateRewardPenaltySlipDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<RewardPenaltySlipDetailFull> {
    const scope = permissionScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE);
    if (scope !== 'ALL' && scope !== 'BRANCH') {
      throw new ForbiddenException('Không có quyền chỉnh sửa phiếu thưởng phạt');
    }

    if (dto.payrollMonth !== undefined) {
      this.assertValidPayrollMonth(dto.payrollMonth);
    }
    const parsedOccurredAt =
      dto.occurredAt !== undefined
        ? this.parseIsoDateTime(dto.occurredAt, 'occurredAt')
        : undefined;
    if (dto.reason !== undefined && !dto.reason.trim()) {
      throw new BadRequestException('Lý do không được để trống');
    }
    if (dto.lines !== undefined) {
      this.validateLinesInput(dto.lines);
    }
    const nextAttachments =
      dto.attachments !== undefined ? this.validateAttachmentsInput(dto.attachments) : undefined;

    const now = new Date();
    let txResult: {
      before: Record<string, unknown>;
      warnings: RewardPenaltyWarning[];
      removedAttachmentKeys: string[];
      recalc: { employeeIds: string[]; payrollMonths: string[] };
    };
    try {
      txResult = await this.prisma.$transaction(async (tx) => {
        const existing = await tx.rewardPenaltySlip.findUnique({
          where: { id },
          include: {
            lines: true,
            attachments: true,
          },
        });
        if (!existing) {
          throw new NotFoundException('Không tìm thấy phiếu thưởng phạt');
        }

        const nextBranchId = dto.branchId ?? existing.branchId;
        const nextOccurredAt = parsedOccurredAt ?? existing.occurredAt;

        if (scope === 'BRANCH') {
          this.assertUserManagesBranchAt(
            user,
            existing.branchId,
            existing.occurredAt,
            'Không có quyền sửa phiếu của chi nhánh ngoài phạm vi quản lý',
          );
          if (nextBranchId !== existing.branchId || parsedOccurredAt !== undefined) {
            this.assertUserManagesBranchAt(
              user,
              nextBranchId,
              nextOccurredAt,
              'Quản lý chỉ được chuyển phiếu sang chi nhánh thuộc phạm vi phụ trách',
            );
          }
        }

        if (!isRewardPenaltySlipEditable(existing.status, existing.handling, existing.lines)) {
          throw new ConflictException('Không được sửa phiếu đã hủy, đang chờ thu hoặc đã tất toán');
        }
        const isApproved = existing.status === 'APPROVED';
        // Phiếu đã duyệt đã vào lương: tháng lương cũ cũng phải còn mở.
        const previousPayrollEmployeeIds = isApproved
          ? this.extractPayrollAdjustmentEmployeeIds(existing.handling, existing.lines)
          : [];
        if (previousPayrollEmployeeIds.length > 0) {
          await this.assertPayrollMonthOpen(existing.payrollMonth, previousPayrollEmployeeIds, tx);
        }

        if (dto.branchId !== undefined && dto.branchId !== existing.branchId) {
          const branch = await tx.branch.findUnique({
            where: { id: dto.branchId },
            select: { id: true },
          });
          if (!branch) {
            throw new NotFoundException('Không tìm thấy chi nhánh');
          }
        }

        const nextType = dto.type ?? existing.type;
        const nextPayrollMonth = dto.payrollMonth ?? existing.payrollMonth;
        const nextHandling = dto.handling ?? existing.handling;
        const nextLinesForLock = dto.lines ?? existing.lines;
        const nextPayrollAdjustmentEmployeeIds = this.extractPayrollAdjustmentEmployeeIds(
          nextHandling,
          nextLinesForLock,
        );
        if (nextPayrollAdjustmentEmployeeIds.length > 0) {
          await this.assertPayrollMonthOpen(nextPayrollMonth, nextPayrollAdjustmentEmployeeIds, tx);
        }

        const reasonIdUpdate = await this.resolveReasonIdForUpdate(
          tx,
          { type: existing.type, reasonId: existing.reasonId ?? null },
          dto.reasonId,
          nextType,
        );

        let employeesForWarnings: EmployeeWithBranches[] = [];
        if (dto.lines !== undefined) {
          const existingLinesById = new Map(existing.lines.map((line) => [line.id, line]));
          for (const line of dto.lines) {
            if (line.id) {
              const current = existingLinesById.get(line.id);
              if (!current) {
                throw new BadRequestException(
                  `Dòng thưởng phạt (${line.id}) không thuộc phiếu này`,
                );
              }
              if (current.employeeId !== line.employeeId) {
                throw new BadRequestException(
                  'Không được đổi nhân viên trên dòng đã tồn tại; hãy xóa dòng cũ và thêm dòng mới',
                );
              }
            }
          }
          employeesForWarnings = await this.loadEmployeesOrThrow(
            dto.lines.map((line) => line.employeeId),
            tx,
          );
          if (scope === 'BRANCH') {
            this.assertAllEmployeesBelongToBranch(
              employeesForWarnings,
              nextBranchId,
              nextOccurredAt,
            );
          }
        } else {
          employeesForWarnings = await this.loadEmployeesOrThrow(
            existing.lines.map((line) => line.employeeId),
            tx,
          );
          if (
            scope === 'BRANCH' &&
            (dto.branchId !== undefined || parsedOccurredAt !== undefined)
          ) {
            this.assertAllEmployeesBelongToBranch(
              employeesForWarnings,
              nextBranchId,
              nextOccurredAt,
            );
          }
        }

        const updatedSlip = await tx.rewardPenaltySlip.updateMany({
          where: { id, status: existing.status },
          data: {
            ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
            ...(parsedOccurredAt !== undefined ? { occurredAt: parsedOccurredAt } : {}),
            ...(dto.payrollMonth !== undefined ? { payrollMonth: dto.payrollMonth } : {}),
            ...(dto.type !== undefined ? { type: dto.type } : {}),
            ...(dto.handling !== undefined ? { handling: dto.handling } : {}),
            ...(dto.orderCode !== undefined ? { orderCode: dto.orderCode?.trim() || null } : {}),
            ...(reasonIdUpdate.shouldUpdate ? { reasonId: reasonIdUpdate.value } : {}),
            ...(dto.reason !== undefined ? { reason: dto.reason.trim() } : {}),
            updatedAt: now,
          },
        });
        if (updatedSlip.count === 0) {
          throw new ConflictException('Phiếu đã thay đổi trạng thái, không thể chỉnh sửa');
        }

        if (dto.lines !== undefined) {
          const keptIds = new Set(
            dto.lines.map((line) => line.id).filter((lineId): lineId is string => Boolean(lineId)),
          );
          await tx.rewardPenaltyLine.deleteMany({
            where: {
              slipId: id,
              ...(keptIds.size > 0 ? { id: { notIn: [...keptIds] } } : {}),
            },
          });

          for (const line of dto.lines) {
            if (line.id) {
              await tx.rewardPenaltyLine.update({
                where: { id: line.id },
                data: {
                  amount: new Prisma.Decimal(line.amount),
                  type: line.type ?? null,
                  handling: line.handling ?? null,
                  note: line.note?.trim() || null,
                  updatedAt: now,
                },
              });
            } else {
              await tx.rewardPenaltyLine.create({
                data: {
                  slipId: id,
                  employeeId: line.employeeId,
                  amount: new Prisma.Decimal(line.amount),
                  type: line.type ?? null,
                  handling: line.handling ?? null,
                  note: line.note?.trim() || null,
                  settlementStatus: 'NONE',
                },
              });
            }
          }
        }

        let removedAttachmentKeys: string[] = [];
        if (nextAttachments !== undefined) {
          const existingByKey = new Map(existing.attachments.map((att) => [att.storageKey, att]));
          const nextKeySet = new Set(nextAttachments.map((att) => att.storageKey));
          removedAttachmentKeys = existing.attachments
            .filter((att) => !nextKeySet.has(att.storageKey))
            .map((att) => att.storageKey);

          if (removedAttachmentKeys.length > 0) {
            await tx.rewardPenaltyAttachment.deleteMany({
              where: { slipId: id, storageKey: { in: removedAttachmentKeys } },
            });
          }

          const newlyAddedKeys = nextAttachments
            .filter((att) => !existingByKey.has(att.storageKey))
            .map((att) => att.storageKey);
          const uploadIdByKey = await this.claimStorageUploads(tx, newlyAddedKeys, now);

          for (let idx = 0; idx < nextAttachments.length; idx += 1) {
            const item = nextAttachments[idx];
            const existingAtt = existingByKey.get(item.storageKey);
            if (existingAtt) {
              await tx.rewardPenaltyAttachment.update({
                where: { id: existingAtt.id },
                data: {
                  fileName: item.fileName.trim(),
                  sortOrder: item.sortOrder ?? idx,
                },
              });
            } else {
              await tx.rewardPenaltyAttachment.create({
                data: {
                  slipId: id,
                  storageKey: item.storageKey,
                  storageUploadId: uploadIdByKey.get(item.storageKey) ?? null,
                  fileName: item.fileName.trim(),
                  mimeType: item.mimeType,
                  sizeBytes: item.sizeBytes,
                  sortOrder: item.sortOrder ?? idx,
                  uploadedById: user.id,
                },
              });
            }
          }
        }

        if (isApproved) {
          // Giữ quy tắc như lúc duyệt: dòng thu/chi tiền mặt về Chờ thu, dòng khác NONE.
          const finalLines = await tx.rewardPenaltyLine.findMany({
            where: { slipId: id },
            select: { id: true, handling: true },
          });
          const cashIds = finalLines
            .filter((line) => (line.handling ?? nextHandling) === 'CASH_SETTLEMENT')
            .map((line) => line.id);
          const nonCashIds = finalLines
            .filter((line) => !cashIds.includes(line.id))
            .map((line) => line.id);
          if (cashIds.length > 0) {
            await tx.rewardPenaltyLine.updateMany({
              where: { id: { in: cashIds }, slipId: id },
              data: { settlementStatus: 'PENDING_COLLECTION', updatedAt: now },
            });
          }
          if (nonCashIds.length > 0) {
            await tx.rewardPenaltyLine.updateMany({
              where: { id: { in: nonCashIds }, slipId: id },
              data: { settlementStatus: 'NONE', updatedAt: now },
            });
          }
        }

        await tx.rewardPenaltySlipEvent.create({
          data: {
            slipId: id,
            action: 'UPDATED',
            fromStatus: existing.status,
            toStatus: existing.status,
            actorId: user.id,
            metadata: {
              payrollMonth: dto.payrollMonth ?? existing.payrollMonth,
              updatedFields: Object.keys(dto),
            },
          },
        });

        return {
          before: {
            code: existing.code,
            branchId: existing.branchId,
            payrollMonth: existing.payrollMonth,
            type: existing.type,
            handling: existing.handling,
            status: existing.status,
            lineCount: existing.lines.length,
          },
          warnings: this.buildInactiveEmployeeWarnings(employeesForWarnings),
          removedAttachmentKeys,
          recalc: {
            employeeIds: isApproved
              ? [...new Set([...previousPayrollEmployeeIds, ...nextPayrollAdjustmentEmployeeIds])]
              : [],
            payrollMonths: [...new Set([existing.payrollMonth, nextPayrollMonth])],
          },
        };
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Tệp đính kèm bị trùng lặp hoặc đã gắn vào phiếu khác');
      }
      throw error;
    }

    if (txResult.removedAttachmentKeys.length > 0 && this.storageCleanup) {
      await this.storageCleanup.enqueueMany(
        txResult.removedAttachmentKeys,
        'Removed attachment from DRAFT reward-penalty slip',
        user.id,
      );
    }

    const detail = await this.loadDetailFullOrThrow(id, txResult.warnings);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'RewardPenaltySlip',
      entityId: detail.id,
      before: txResult.before,
      after: this.auditSlipSnapshot(detail),
      ctx,
    });
    if (txResult.recalc.employeeIds.length > 0) {
      await this.safeMarkPayslipNeedsRecalc(
        txResult.recalc.employeeIds,
        txResult.recalc.payrollMonths,
        'reward-penalty:update-approved',
      );
    }
    return detail;
  }

  async submit(
    id: string,
    dto: SubmitRewardPenaltySlipDto | undefined,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<RewardPenaltySlipDetailFull> {
    const scope = this.resolveEffectiveScope(user, [
      PAYROLL_ADJUSTMENT_PERMISSIONS.CREATE,
      PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE,
    ]);
    if (scope !== 'ALL' && scope !== 'BRANCH') {
      throw new ForbiddenException('Không có quyền gửi kiểm tra phiếu thưởng phạt');
    }

    const note = dto?.note?.trim() || null;
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      const slip = await tx.rewardPenaltySlip.findUnique({
        where: { id },
        select: {
          id: true,
          branchId: true,
          occurredAt: true,
          payrollMonth: true,
          handling: true,
          status: true,
          lines: { select: { employeeId: true, handling: true } },
          _count: { select: { lines: true } },
        },
      });
      if (!slip) {
        throw new NotFoundException('Không tìm thấy phiếu thưởng phạt');
      }
      if (scope === 'BRANCH') {
        this.assertUserManagesBranchAt(
          user,
          slip.branchId,
          slip.occurredAt,
          'Không có quyền gửi kiểm tra phiếu ngoài chi nhánh phụ trách',
        );
      }
      if (slip.status !== 'DRAFT') {
        throw new ConflictException('Chỉ có thể gửi kiểm tra phiếu ở trạng thái Nháp');
      }
      if (slip._count.lines < 1) {
        throw new BadRequestException('Phiếu thưởng phạt phải có ít nhất một nhân viên');
      }

      if (slip.payrollMonth && Array.isArray(slip.lines) && slip.lines.length > 0) {
        const payrollAdjustmentEmployeeIds = this.extractPayrollAdjustmentEmployeeIds(
          slip.handling,
          slip.lines,
        );
        if (payrollAdjustmentEmployeeIds.length > 0) {
          await this.assertPayrollMonthOpen(slip.payrollMonth, payrollAdjustmentEmployeeIds, tx);
        }
      }

      const updated = await tx.rewardPenaltySlip.updateMany({
        where: { id, status: 'DRAFT' },
        data: {
          status: 'PENDING_REVIEW',
          submittedAt: now,
          returnReason: null,
          updatedAt: now,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException('Phiếu đã thay đổi trạng thái, không thể gửi kiểm tra');
      }

      await tx.rewardPenaltySlipEvent.create({
        data: {
          slipId: id,
          action: 'SUBMITTED',
          fromStatus: 'DRAFT',
          toStatus: 'PENDING_REVIEW',
          actorId: user.id,
          reason: note,
        },
      });
    });

    const slipRecord = await this.loadDetailRecordOrThrow(id);
    const detail = await this.serializeDetailFull(slipRecord);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'RewardPenaltySlip',
      entityId: detail.id,
      before: { status: 'DRAFT' },
      after: { status: 'PENDING_REVIEW', note },
      ctx,
    });
    await this.notifyAfterSubmit(slipRecord, detail, user.id);
    return detail;
  }

  async returnToDraft(
    id: string,
    dto: ReturnRewardPenaltySlipDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<RewardPenaltySlipDetailFull> {
    const scope = permissionScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.REVIEW);
    if (scope !== 'ALL' && scope !== 'BRANCH') {
      throw new ForbiddenException('Không có quyền trả lại phiếu thưởng phạt');
    }

    const reason = dto.reason?.trim();
    if (!reason || reason.length < 3) {
      throw new BadRequestException('Lý do trả lại phải có ít nhất 3 ký tự');
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const slip = await tx.rewardPenaltySlip.findUnique({
        where: { id },
        select: { id: true, branchId: true, occurredAt: true, status: true },
      });
      if (!slip) {
        throw new NotFoundException('Không tìm thấy phiếu thưởng phạt');
      }
      if (scope === 'BRANCH') {
        this.assertUserManagesBranchAt(
          user,
          slip.branchId,
          slip.occurredAt,
          'Không có quyền trả lại phiếu ngoài chi nhánh phụ trách',
        );
      }
      if (slip.status !== 'PENDING_REVIEW') {
        throw new ConflictException('Chỉ có thể trả lại phiếu đang ở trạng thái Chờ kiểm tra');
      }

      const updated = await tx.rewardPenaltySlip.updateMany({
        where: { id, status: 'PENDING_REVIEW' },
        data: {
          status: 'DRAFT',
          returnReason: reason,
          reviewerId: user.id,
          updatedAt: now,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException('Phiếu đã thay đổi trạng thái, không thể trả lại');
      }

      await tx.rewardPenaltySlipEvent.create({
        data: {
          slipId: id,
          action: 'RETURNED',
          fromStatus: 'PENDING_REVIEW',
          toStatus: 'DRAFT',
          actorId: user.id,
          reason,
        },
      });
    });

    const detail = await this.loadDetailFullOrThrow(id);
    await this.audit.record({
      action: 'REJECT',
      entity: 'RewardPenaltySlip',
      entityId: detail.id,
      before: { status: 'PENDING_REVIEW' },
      after: { status: 'DRAFT', returnReason: reason },
      ctx,
    });
    await this.notifyAfterReturn(detail, user.id);
    return detail;
  }

  async approve(
    id: string,
    dto: ApproveRewardPenaltySlipDto | undefined,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<RewardPenaltySlipDetailFull> {
    const scope = permissionScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.APPROVE);
    if (scope !== 'ALL' && scope !== 'BRANCH') {
      throw new ForbiddenException('Không có quyền duyệt phiếu thưởng phạt');
    }

    const note = dto?.note?.trim() || null;
    const now = new Date();

    const approveTxResult = await this.prisma.$transaction(async (tx) => {
      const slip = await tx.rewardPenaltySlip.findUnique({
        where: { id },
        include: {
          lines: { select: { id: true, employeeId: true, handling: true } },
        },
      });
      if (!slip) {
        throw new NotFoundException('Không tìm thấy phiếu thưởng phạt');
      }
      if (scope === 'BRANCH') {
        this.assertUserManagesBranchAt(
          user,
          slip.branchId,
          slip.occurredAt,
          'Quản lý chỉ được duyệt phiếu thuộc chi nhánh phụ trách',
        );
      }
      if (slip.status !== 'PENDING_REVIEW') {
        throw new ConflictException('Chỉ có thể duyệt phiếu đang ở trạng thái Chờ kiểm tra');
      }

      const payrollAdjustmentEmployeeIds = this.extractPayrollAdjustmentEmployeeIds(
        slip.handling,
        slip.lines,
      );

      await this.assertPayrollMonthOpen(slip.payrollMonth, payrollAdjustmentEmployeeIds, tx);

      const updated = await tx.rewardPenaltySlip.updateMany({
        where: { id, status: 'PENDING_REVIEW' },
        data: {
          status: 'APPROVED',
          approvedById: user.id,
          approvedAt: now,
          reviewerId: slip.reviewerId ?? user.id,
          updatedAt: now,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException('Phiếu đã thay đổi trạng thái, không thể duyệt');
      }

      const cashLineIds = slip.lines
        .filter((line) => (line.handling ?? slip.handling) === 'CASH_SETTLEMENT')
        .map((line) => line.id);
      const nonCashLineIds = slip.lines
        .filter((line) => (line.handling ?? slip.handling) !== 'CASH_SETTLEMENT')
        .map((line) => line.id);

      if (cashLineIds.length > 0) {
        await tx.rewardPenaltyLine.updateMany({
          where: { id: { in: cashLineIds }, slipId: id },
          data: { settlementStatus: 'PENDING_COLLECTION', updatedAt: now },
        });
      }
      if (nonCashLineIds.length > 0) {
        await tx.rewardPenaltyLine.updateMany({
          where: { id: { in: nonCashLineIds }, slipId: id },
          data: { settlementStatus: 'NONE', updatedAt: now },
        });
      }

      await tx.rewardPenaltySlipEvent.create({
        data: {
          slipId: id,
          action: 'APPROVED',
          fromStatus: 'PENDING_REVIEW',
          toStatus: 'APPROVED',
          actorId: user.id,
          reason: note,
          metadata: {
            payrollMonth: slip.payrollMonth,
            cashLineCount: cashLineIds.length,
          },
        },
      });

      return {
        payrollMonth: slip.payrollMonth,
        payrollAdjustmentEmployeeIds,
      };
    });

    const slipRecord = await this.loadDetailRecordOrThrow(id);
    const detail = await this.serializeDetailFull(slipRecord);
    await this.audit.record({
      action: 'APPROVE',
      entity: 'RewardPenaltySlip',
      entityId: detail.id,
      before: { status: 'PENDING_REVIEW' },
      after: { status: 'APPROVED', note },
      ctx,
    });
    if (approveTxResult.payrollAdjustmentEmployeeIds.length > 0) {
      await this.safeMarkPayslipNeedsRecalc(
        approveTxResult.payrollAdjustmentEmployeeIds,
        [approveTxResult.payrollMonth],
        'reward-penalty:approve',
      );
    }
    await this.notifyAfterApprove(slipRecord, detail, user.id);
    return detail;
  }

  async cancel(
    id: string,
    dto: CancelRewardPenaltySlipDto | undefined,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<RewardPenaltySlipDetailFull> {
    const draftCancelScope = this.resolveEffectiveScope(user, [
      PAYROLL_ADJUSTMENT_PERMISSIONS.CREATE,
      PAYROLL_ADJUSTMENT_PERMISSIONS.APPROVE,
    ]);
    const isAdmin = this.isAdminForApprovedCancel(user);

    if (!isAdmin && draftCancelScope !== 'ALL' && draftCancelScope !== 'BRANCH') {
      throw new ForbiddenException('Không có quyền hủy phiếu thưởng phạt');
    }

    const reason = dto?.reason?.trim() || null;
    const now = new Date();

    const cancelTxResult = await this.prisma.$transaction(async (tx) => {
      const slip = await tx.rewardPenaltySlip.findUnique({
        where: { id },
        include: {
          lines: {
            select: {
              id: true,
              employeeId: true,
              handling: true,
              settlementStatus: true,
            },
          },
          attachments: { select: { storageKey: true } },
        },
      });
      if (!slip) {
        throw new NotFoundException('Không tìm thấy phiếu thưởng phạt');
      }

      if (slip.status === 'CANCELED') {
        throw new ConflictException('Phiếu đã ở trạng thái Hủy');
      }

      const payrollAdjustmentEmployeeIds = [
        ...new Set(
          slip.lines
            .filter((line) => (line.handling ?? slip.handling) === 'PAYROLL_ADJUSTMENT')
            .map((line) => line.employeeId)
            .filter((employeeId): employeeId is string => Boolean(employeeId)),
        ),
      ];

      if (slip.status === 'APPROVED') {
        if (!isAdmin) {
          throw new ForbiddenException('Chỉ quản trị viên (admin) mới được hủy phiếu đã duyệt');
        }
        if (!reason || reason.length < 3) {
          throw new BadRequestException('Hủy phiếu đã duyệt bắt buộc nhập lý do tối thiểu 3 ký tự');
        }
        const hasSettledLine = slip.lines.some((line) => line.settlementStatus === 'SETTLED');
        if (hasSettledLine) {
          throw new ConflictException(
            'Không thể hủy phiếu đã duyệt vì đã có dòng tất toán (đã thu/đã trừ lương)',
          );
        }
        if (payrollAdjustmentEmployeeIds.length > 0) {
          await this.assertPayrollMonthOpen(slip.payrollMonth, payrollAdjustmentEmployeeIds, tx);
        }
      } else {
        if (draftCancelScope !== 'ALL' && draftCancelScope !== 'BRANCH') {
          throw new ForbiddenException('Không có quyền hủy phiếu thưởng phạt');
        }
        if (draftCancelScope === 'BRANCH') {
          this.assertUserManagesBranchAt(
            user,
            slip.branchId,
            slip.occurredAt,
            'Không có quyền hủy phiếu ngoài chi nhánh phụ trách',
          );
        }
      }

      const updated = await tx.rewardPenaltySlip.updateMany({
        where: { id, status: slip.status },
        data: {
          status: 'CANCELED',
          canceledAt: now,
          canceledById: user.id,
          cancelReason: reason,
          updatedAt: now,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException('Phiếu đã thay đổi trạng thái, không thể hủy');
      }

      await tx.rewardPenaltyLine.updateMany({
        where: { slipId: id, settlementStatus: 'PENDING_COLLECTION' },
        data: { settlementStatus: 'NONE', updatedAt: now },
      });

      let removedDraftAttachmentKeys: string[] = [];
      if (slip.status === 'DRAFT') {
        removedDraftAttachmentKeys = (slip.attachments ?? []).map((att) => att.storageKey);
        if (removedDraftAttachmentKeys.length > 0) {
          await tx.rewardPenaltyAttachment.deleteMany({
            where: { slipId: id },
          });
        }
      }

      await tx.rewardPenaltySlipEvent.create({
        data: {
          slipId: id,
          action: 'CANCELED',
          fromStatus: slip.status,
          toStatus: 'CANCELED',
          actorId: user.id,
          reason,
        },
      });

      return {
        previousStatus: slip.status,
        removedDraftAttachmentKeys,
        payrollMonth: slip.payrollMonth,
        payrollAdjustmentEmployeeIds,
      };
    });

    if (cancelTxResult.removedDraftAttachmentKeys.length > 0 && this.storageCleanup) {
      await this.storageCleanup.enqueueMany(
        cancelTxResult.removedDraftAttachmentKeys,
        'Canceled DRAFT reward-penalty slip',
        user.id,
      );
    }

    const slipRecord = await this.loadDetailRecordOrThrow(id);
    const detail = await this.serializeDetailFull(slipRecord);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'RewardPenaltySlip',
      entityId: detail.id,
      before: { status: cancelTxResult.previousStatus },
      after: { status: 'CANCELED', cancelReason: reason },
      ctx,
    });
    if (
      cancelTxResult.previousStatus === 'APPROVED' &&
      cancelTxResult.payrollAdjustmentEmployeeIds.length > 0
    ) {
      await this.safeMarkPayslipNeedsRecalc(
        cancelTxResult.payrollAdjustmentEmployeeIds,
        [cancelTxResult.payrollMonth],
        'reward-penalty:cancel-approved',
      );
    }
    await this.notifyAfterCancel(slipRecord, detail, cancelTxResult.previousStatus, user.id);
    return detail;
  }

  async markLineCollected(
    id: string,
    lineId: string,
    dto: MarkRewardPenaltyLineCollectedDto | undefined,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<RewardPenaltySlipDetailFull> {
    const scope = this.resolveEffectiveScope(user, [
      PAYROLL_ADJUSTMENT_PERMISSIONS.COLLECT,
      PAYROLL_ADJUSTMENT_PERMISSIONS.APPROVE,
    ]);
    if (scope !== 'ALL' && scope !== 'BRANCH') {
      throw new ForbiddenException('Không có quyền xác nhận thu/chi tiền mặt');
    }

    const now = new Date();
    const collectedAt = dto?.collectedAt
      ? this.parseIsoDateTime(dto.collectedAt, 'collectedAt')
      : now;
    const collectedNote = dto?.note?.trim() || null;

    await this.prisma.$transaction(async (tx) => {
      const slip = await tx.rewardPenaltySlip.findUnique({
        where: { id },
        include: {
          lines: {
            where: { id: lineId },
            select: {
              id: true,
              employeeId: true,
              amount: true,
              handling: true,
              settlementStatus: true,
            },
          },
        },
      });
      if (!slip) {
        throw new NotFoundException('Không tìm thấy phiếu thưởng phạt');
      }

      if (scope === 'BRANCH') {
        this.assertUserManagesBranchAt(
          user,
          slip.branchId,
          slip.occurredAt,
          'Không có quyền xác nhận thu/chi cho phiếu ngoài chi nhánh phụ trách',
        );
      }

      const line = slip.lines[0];
      if (!line) {
        throw new NotFoundException('Không tìm thấy dòng nhân viên trong phiếu');
      }

      if (slip.status !== 'APPROVED') {
        throw new ConflictException('Chỉ được đánh dấu đã thu khi phiếu ở trạng thái Đã duyệt');
      }

      const effectiveHandling = line.handling ?? slip.handling;
      if (effectiveHandling !== 'CASH_SETTLEMENT') {
        throw new ConflictException(
          'Chỉ dòng có cách xử lý Thu/Chi tiền mặt mới được đánh dấu đã thu',
        );
      }

      const updated = await tx.rewardPenaltyLine.updateMany({
        where: {
          id: lineId,
          slipId: id,
          settlementStatus: 'PENDING_COLLECTION',
        },
        data: {
          settlementStatus: 'SETTLED',
          collectedAt,
          collectedById: user.id,
          collectedNote,
          updatedAt: now,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException('Dòng này đã được tất toán hoặc không ở trạng thái Chờ thu');
      }

      await tx.rewardPenaltySlipEvent.create({
        data: {
          slipId: id,
          lineId,
          action: 'LINE_SETTLED',
          fromStatus: 'APPROVED',
          toStatus: 'APPROVED',
          actorId: user.id,
          reason: collectedNote,
          metadata: {
            employeeId: line.employeeId,
            amount: Number(line.amount),
            collectedAt: collectedAt.toISOString(),
          },
        },
      });
    });

    const detail = await this.loadDetailFullOrThrow(id);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'RewardPenaltyLine',
      entityId: lineId,
      before: { settlementStatus: 'PENDING_COLLECTION' },
      after: {
        slipId: id,
        settlementStatus: 'SETTLED',
        collectedAt: collectedAt.toISOString(),
        collectedNote,
      },
      ctx,
    });
    return detail;
  }

  async summarizeForPayroll(
    query: RewardPenaltySummaryQueryDto,
    user: RequestUser,
  ): Promise<RewardPenaltySummaryResponse> {
    const scope = permissionScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.READ);
    if (scope === 'NONE') {
      throw new ForbiddenException('Không có quyền xem tổng hợp thưởng phạt');
    }
    this.assertValidPayrollMonth(query.payrollMonth);

    let employeeIdFilter = query.employeeId;
    let branchWhere: Prisma.RewardPenaltySlipWhereInput['branchId'];

    if (scope === 'SELF') {
      if (!user.employeeId) {
        throw new ForbiddenException('Tài khoản chưa liên kết với hồ sơ nhân viên');
      }
      if (query.employeeId && query.employeeId !== user.employeeId) {
        throw new ForbiddenException('Chỉ được xem tổng hợp thưởng phạt của chính mình');
      }
      employeeIdFilter = user.employeeId;
      if (query.branchId) {
        branchWhere = query.branchId;
      }
    } else if (scope === 'BRANCH') {
      const allowedBranchIds = this.resolveManagedBranchIds(user, query.payrollMonth);
      if (query.branchId) {
        if (!allowedBranchIds.includes(query.branchId)) {
          throw new ForbiddenException(
            'Không có quyền xem tổng hợp của chi nhánh ngoài phạm vi quản lý',
          );
        }
        branchWhere = query.branchId;
      } else {
        if (allowedBranchIds.length === 0) {
          return { payrollMonth: query.payrollMonth, items: [] };
        }
        branchWhere = { in: allowedBranchIds };
      }
    } else if (query.branchId) {
      branchWhere = query.branchId;
    }

    const lines = await this.prisma.rewardPenaltyLine.findMany({
      where: {
        ...(employeeIdFilter ? { employeeId: employeeIdFilter } : {}),
        slip: {
          status: 'APPROVED',
          payrollMonth: query.payrollMonth,
          ...(branchWhere ? { branchId: branchWhere } : {}),
        },
      },
      select: {
        employeeId: true,
        amount: true,
        type: true,
        handling: true,
        settlementStatus: true,
        slip: {
          select: {
            type: true,
            handling: true,
          },
        },
        employee: {
          select: {
            id: true,
            employeeNo: true,
            fullName: true,
          },
        },
      },
    });

    return {
      payrollMonth: query.payrollMonth,
      items: this.aggregateApprovedLines(lines),
    };
  }

  /**
   * Internal aggregation hook for Payroll Phase 3 payroll calculation.
   * Only APPROVED slips for `payrollMonth` are counted, with PAYROLL_ADJUSTMENT
   * strictly separated from CASH_SETTLEMENT and WAIVED.
   */
  async getPayrollSummaryByMonth(
    payrollMonth: string,
    employeeIds?: string[],
  ): Promise<RewardPenaltySummaryResponse> {
    this.assertValidPayrollMonth(payrollMonth);
    if (employeeIds && employeeIds.length === 0) {
      return { payrollMonth, items: [] };
    }

    const lines = await this.prisma.rewardPenaltyLine.findMany({
      where: {
        ...(employeeIds ? { employeeId: { in: [...new Set(employeeIds)] } } : {}),
        slip: {
          status: 'APPROVED',
          payrollMonth,
        },
      },
      select: {
        employeeId: true,
        amount: true,
        type: true,
        handling: true,
        settlementStatus: true,
        slip: {
          select: {
            type: true,
            handling: true,
          },
        },
        employee: {
          select: {
            id: true,
            employeeNo: true,
            fullName: true,
          },
        },
      },
    });

    return {
      payrollMonth,
      items: this.aggregateApprovedLines(lines),
    };
  }

  async presignUpload(
    dto: CreateRewardPenaltyUploadDto,
    user: RequestUser,
  ): Promise<RewardPenaltyPresignedUploadResponse> {
    const scope = permissionScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.CREATE);
    if (scope !== 'ALL' && scope !== 'BRANCH') {
      throw new ForbiddenException('Không có quyền tải ảnh đính kèm cho phiếu thưởng phạt');
    }

    const fileName = dto.fileName?.trim();
    if (!fileName) {
      throw new BadRequestException('Tên tệp ảnh là bắt buộc');
    }
    if (
      !REWARD_PENALTY_ALLOWED_MIME_TYPES.includes(
        dto.mimeType as (typeof REWARD_PENALTY_ALLOWED_MIME_TYPES)[number],
      )
    ) {
      throw new BadRequestException(
        'Định dạng ảnh không hợp lệ (chỉ hỗ trợ image/jpeg, image/png, image/webp)',
      );
    }
    if (
      !Number.isInteger(dto.sizeBytes) ||
      dto.sizeBytes < 1 ||
      dto.sizeBytes > REWARD_PENALTY_UPLOAD_LIMITS.MAX_FILE_SIZE_BYTES
    ) {
      throw new BadRequestException('Dung lượng ảnh phải lớn hơn 0 và không vượt quá 5 MB');
    }

    const ext = MIME_TO_EXTENSION[dto.mimeType] ?? '.jpg';
    const baseName =
      fileName
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 80) || 'evidence';
    const storageKey = this.storage.buildKey(
      REWARD_PENALTY_UPLOAD_LIMITS.STORAGE_PREFIX,
      `${baseName}${ext}`,
    );
    const { url, expiresIn } = await this.storage.presignedUpload(
      storageKey,
      ATTACHMENT_UPLOAD_TTL_SECONDS,
    );

    const uploadRecord = await this.prisma.storageUpload?.findUnique({
      where: { key: storageKey },
      select: { id: true },
    });

    return {
      uploadUrl: url,
      storageKey,
      storageUploadId: uploadRecord?.id ?? null,
      expiresIn,
      maxFileSizeBytes: REWARD_PENALTY_UPLOAD_LIMITS.MAX_FILE_SIZE_BYTES,
      maxAttachmentsPerSlip: REWARD_PENALTY_UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_SLIP,
      allowedMimeTypes: REWARD_PENALTY_UPLOAD_LIMITS.ALLOWED_MIME_TYPES,
    };
  }

  /**
   * Phase 3 hook: verifies that the target payroll month is still editable:
   * - No `TimesheetPeriod` in `LOCKED` status overlaps `payrollMonth`.
   * - No affected employee has a `PENDING_CONFIRM` or `PAID` payslip in `payrollMonth`.
   */
  async assertPayrollMonthOpen(
    payrollMonth: string,
    employeeIds?: string[],
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<void> {
    this.assertValidPayrollMonth(payrollMonth);
    if (!employeeIds || employeeIds.length === 0) {
      return;
    }

    if (client.timesheetPeriod?.findFirst) {
      const [yearStr, monthStr] = payrollMonth.split('-');
      const year = Number(yearStr);
      const month = Number(monthStr);
      const monthStart = new Date(Date.UTC(year, month - 1, 1));
      const monthEnd = new Date(Date.UTC(year, month, 0));

      const lockedPeriod = await client.timesheetPeriod.findFirst({
        where: {
          status: 'LOCKED',
          startDate: { lte: monthEnd },
          endDate: { gte: monthStart },
        },
        select: { id: true, startDate: true, endDate: true },
      });

      if (lockedPeriod) {
        throw new ConflictException(
          `Kỳ công tháng ${payrollMonth} đã khóa (LOCKED); vui lòng mở khóa kỳ công trước khi thao tác phiếu thưởng/phạt tính vào lương.`,
        );
      }
    }

    if (this.payslipSync) {
      await this.payslipSync.assertPayrollMonthEditableForEmployees(payrollMonth, employeeIds);
    }
  }

  private extractPayrollAdjustmentEmployeeIds(
    slipHandling: RewardPenaltyHandling,
    lines: ReadonlyArray<{
      employeeId: string;
      handling?: RewardPenaltyHandling | null;
    }>,
  ): string[] {
    return [
      ...new Set(
        lines
          .filter((line) => (line.handling ?? slipHandling) === 'PAYROLL_ADJUSTMENT')
          .map((line) => line.employeeId)
          .filter((employeeId): employeeId is string => Boolean(employeeId)),
      ),
    ];
  }

  private async safeMarkPayslipNeedsRecalc(
    employeeIds: string[],
    payrollMonths: string[],
    reason: string,
  ): Promise<void> {
    if (!this.payslipSync) return;
    try {
      await this.payslipSync.markNeedsRecalc(employeeIds, payrollMonths, reason);
    } catch (error) {
      this.logger.warn(
        `RewardPenaltyService payslip sync failed (${reason}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // ===========================================================================
  // Private Helpers
  // ===========================================================================

  private aggregateApprovedLines(
    lines: ReadonlyArray<SummaryLineRow>,
  ): RewardPenaltyEmployeeMonthSummary[] {
    const byEmployee = new Map<string, RewardPenaltyEmployeeMonthSummary>();

    for (const line of lines) {
      let bucket = byEmployee.get(line.employeeId);
      if (!bucket) {
        bucket = {
          employeeId: line.employee.id,
          employeeNo: line.employee.employeeNo,
          fullName: line.employee.fullName,
          payrollAdjustment: this.emptyPayrollAdjustmentTotals(),
          cashSettlement: this.emptyCashSettlementTotals(),
          waived: this.emptyWaivedTotals(),
        };
        byEmployee.set(line.employeeId, bucket);
      }

      const effectiveType = line.type ?? line.slip.type;
      const effectiveHandling = line.handling ?? line.slip.handling;
      const amount = Number(line.amount);
      const isBonus = isRewardPenaltyBonusType(effectiveType);

      if (effectiveHandling === 'PAYROLL_ADJUSTMENT') {
        const target = bucket.payrollAdjustment;
        switch (effectiveType) {
          case 'POINT_BONUS':
            target.pointBonus = this.roundMoney(target.pointBonus + amount);
            break;
          case 'OTHER_BONUS':
            target.otherBonus = this.roundMoney(target.otherBonus + amount);
            break;
          case 'WORK_PENALTY':
            target.workPenalty = this.roundMoney(target.workPenalty + amount);
            break;
          case 'DAMAGE_SHIP_COMPENSATION':
            target.damageShipCompensation = this.roundMoney(target.damageShipCompensation + amount);
            break;
          case 'OTHER_DEDUCTION':
            target.otherDeduction = this.roundMoney(target.otherDeduction + amount);
            break;
        }
        if (isBonus) {
          target.totalBonus = this.roundMoney(target.totalBonus + amount);
        } else {
          target.totalPenalty = this.roundMoney(target.totalPenalty + amount);
        }
        target.netAdjustment = this.roundMoney(target.totalBonus - target.totalPenalty);
        target.lineCount += 1;
      } else if (effectiveHandling === 'CASH_SETTLEMENT') {
        const target = bucket.cashSettlement;
        if (isBonus) {
          target.totalBonus = this.roundMoney(target.totalBonus + amount);
          if (line.settlementStatus === 'SETTLED') {
            target.settledBonus = this.roundMoney(target.settledBonus + amount);
          } else {
            target.pendingBonus = this.roundMoney(target.pendingBonus + amount);
          }
        } else {
          target.totalPenalty = this.roundMoney(target.totalPenalty + amount);
          if (line.settlementStatus === 'SETTLED') {
            target.settledPenalty = this.roundMoney(target.settledPenalty + amount);
          } else {
            target.pendingPenalty = this.roundMoney(target.pendingPenalty + amount);
          }
        }
        target.lineCount += 1;
      } else {
        const target = bucket.waived;
        if (isBonus) {
          target.totalBonus = this.roundMoney(target.totalBonus + amount);
        } else {
          target.totalPenalty = this.roundMoney(target.totalPenalty + amount);
        }
        target.lineCount += 1;
      }
    }

    return [...byEmployee.values()].sort(
      (a, b) => a.employeeNo.localeCompare(b.employeeNo) || a.fullName.localeCompare(b.fullName),
    );
  }

  private emptyPayrollAdjustmentTotals(): RewardPenaltyPayrollAdjustmentTotals {
    return {
      pointBonus: 0,
      otherBonus: 0,
      workPenalty: 0,
      damageShipCompensation: 0,
      otherDeduction: 0,
      totalBonus: 0,
      totalPenalty: 0,
      netAdjustment: 0,
      lineCount: 0,
    };
  }

  private emptyCashSettlementTotals(): RewardPenaltyCashSettlementTotals {
    return {
      totalBonus: 0,
      totalPenalty: 0,
      pendingBonus: 0,
      pendingPenalty: 0,
      settledBonus: 0,
      settledPenalty: 0,
      lineCount: 0,
    };
  }

  private emptyWaivedTotals(): RewardPenaltyWaivedTotals {
    return {
      totalBonus: 0,
      totalPenalty: 0,
      lineCount: 0,
    };
  }

  private resolveEffectiveScope(
    user: RequestUser,
    permissions: readonly string[],
  ): 'ALL' | 'BRANCH' | 'SELF' | 'NONE' {
    if (user.isSuperAdmin) return 'ALL';
    const rank = { NONE: 0, SELF: 1, BRANCH: 2, ALL: 3 } as const;
    let best: 'ALL' | 'BRANCH' | 'SELF' | 'NONE' = 'NONE';
    for (const permission of permissions) {
      const current = permissionScope(user, permission);
      if (rank[current] > rank[best]) {
        best = current;
      }
    }
    return best;
  }

  private isAdminForApprovedCancel(user: RequestUser): boolean {
    if (user.isSuperAdmin) return true;
    const hasAdminRole = (user.roles ?? []).some((role) => role.toLowerCase() === 'admin');
    return hasAdminRole && permissionScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.APPROVE) === 'ALL';
  }

  private resolveManagedBranchIds(user: RequestUser, payrollMonth?: string): string[] {
    if (payrollMonth && PAYROLL_MONTH_PATTERN.test(payrollMonth)) {
      const [yearStr, monthStr] = payrollMonth.split('-');
      const year = Number(yearStr);
      const month = Number(monthStr);
      const from = new Date(Date.UTC(year, month - 1, 1));
      const to = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
      return branchIdsForPeriod(user, from, to);
    }
    const todayStart = workDateInTimeZone(new Date(), VIETNAM_TIMEZONE);
    const todayEnd = new Date(todayStart.getTime() + 86_400_000 - 1);
    return branchIdsForPeriod(user, todayStart, todayEnd);
  }

  private assertUserManagesBranchAt(
    user: RequestUser,
    branchId: string,
    occurredAt: Date,
    message: string,
  ): void {
    const occurredDateIso = isoDateInTimeZone(occurredAt, VIETNAM_TIMEZONE);
    const dayStart = workDateFromIsoDate(occurredDateIso);
    const dayEnd = new Date(dayStart.getTime() + 86_400_000 - 1);
    const allowedAtDate = branchIdsForPeriod(user, dayStart, dayEnd);
    if (!allowedAtDate.includes(branchId)) {
      throw new ForbiddenException(message);
    }
  }

  private assertAllEmployeesBelongToBranch(
    employees: ReadonlyArray<EmployeeWithBranches>,
    branchId: string,
    occurredAt: Date,
  ): void {
    const invalid = employees.find(
      (employee) => !this.isEmployeeInBranch(employee, branchId, occurredAt),
    );
    if (invalid) {
      throw new ForbiddenException(
        `Nhân viên ${invalid.fullName} (${invalid.employeeNo}) không thuộc chi nhánh của phiếu`,
      );
    }
  }

  private isEmployeeInBranch(
    employee: EmployeeWithBranches,
    branchId: string,
    occurredAt: Date,
  ): boolean {
    if (employee.primaryBranchId === branchId) {
      return true;
    }
    const dayIso = isoDateInTimeZone(occurredAt, VIETNAM_TIMEZONE);
    const dayStart = workDateFromIsoDate(dayIso);
    const dayEnd = new Date(dayStart.getTime() + 86_400_000 - 1);
    const assignments = employee.branchAssignments ?? [];
    const activeAtDate = assignments.some(
      (assignment) =>
        assignment.branchId === branchId &&
        assignment.effectiveFrom <= dayEnd &&
        (!assignment.effectiveTo || assignment.effectiveTo >= dayStart),
    );
    if (activeAtDate) {
      return true;
    }
    if (INACTIVE_WORK_STATUSES.has(employee.workStatus)) {
      return assignments.some((assignment) => assignment.branchId === branchId);
    }
    return false;
  }

  private buildInactiveEmployeeWarnings(
    employees: ReadonlyArray<{
      id: string;
      employeeNo: string;
      fullName: string;
      workStatus: string;
    }>,
  ): RewardPenaltyWarning[] {
    const seen = new Set<string>();
    const warnings: RewardPenaltyWarning[] = [];
    for (const employee of employees) {
      if (!INACTIVE_WORK_STATUSES.has(employee.workStatus) || seen.has(employee.id)) {
        continue;
      }
      seen.add(employee.id);
      const statusLabel = employee.workStatus === 'ABANDONED' ? 'bỏ việc' : 'thôi việc';
      warnings.push({
        code: 'INACTIVE_EMPLOYEE',
        employeeId: employee.id,
        employeeNo: employee.employeeNo,
        fullName: employee.fullName,
        workStatus: employee.workStatus,
        message: `Nhân viên ${employee.fullName} (${employee.employeeNo}) hiện ở trạng thái ${statusLabel}`,
      });
    }
    return warnings;
  }

  private async generateNextCode(tx: Prisma.TransactionClient, now: Date): Promise<string> {
    const { year, month } = zonedDateParts(now, VIETNAM_TIMEZONE);
    const ym = `${year}${String(month).padStart(2, '0')}`;
    const rows = await tx.$queryRaw<Array<{ lastSeq: number }>>`
      INSERT INTO "reward_penalty_sequences" ("ym", "lastSeq", "updatedAt")
      VALUES (${ym}, 1, NOW())
      ON CONFLICT ("ym")
      DO UPDATE SET "lastSeq" = "reward_penalty_sequences"."lastSeq" + 1, "updatedAt" = NOW()
      RETURNING "lastSeq"
    `;
    const seq = Number(rows[0]?.lastSeq ?? 1);
    return `RP-${ym}-${String(seq).padStart(4, '0')}`;
  }

  private async claimStorageUploads(
    tx: Prisma.TransactionClient,
    storageKeys: string[],
    now: Date,
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const uniqueKeys = [...new Set(storageKeys)];
    if (uniqueKeys.length === 0) {
      return map;
    }

    const uploads = await tx.storageUpload.findMany({
      where: { key: { in: uniqueKeys } },
      select: { id: true, key: true, claimedAt: true, deletedAt: true },
    });
    const uploadByKey = new Map(uploads.map((item) => [item.key, item]));

    for (const key of uniqueKeys) {
      const upload = uploadByKey.get(key);
      if (!upload || upload.deletedAt !== null) {
        throw new BadRequestException('Tệp ảnh đính kèm chưa được tải lên hợp lệ hoặc đã hết hạn');
      }
      if (upload.claimedAt !== null) {
        throw new ConflictException('Tệp ảnh đính kèm đã được sử dụng cho phiếu khác');
      }
    }

    const uploadIds = uploads.map((item) => item.id);
    const claimed = await tx.storageUpload.updateMany({
      where: {
        id: { in: uploadIds },
        claimedAt: null,
        deletedAt: null,
      },
      data: { claimedAt: now, lockedAt: null },
    });
    if (claimed.count !== uploadIds.length) {
      throw new ConflictException(
        'Tệp ảnh đính kèm đã được sử dụng cho phiếu khác hoặc không còn khả dụng',
      );
    }

    for (const upload of uploads) {
      map.set(upload.key, upload.id);
    }
    return map;
  }

  private async notifyAfterSubmit(
    slipRecord: SlipDetailRecord,
    detail: RewardPenaltySlipDetailFull,
    actorId: string,
  ): Promise<void> {
    if (!this.notifications) return;
    try {
      const reviewerUserIds = await this.findReviewerUserIdsForBranch(
        slipRecord.branchId,
        slipRecord.occurredAt,
        actorId,
      );
      const recipients = new Map<string, RewardPenaltyNotifyPayload>();
      const slipLabel = this.formatSlipKindLabel(slipRecord.type);
      const payload: RewardPenaltyNotifyPayload = {
        type: 'REWARD_PENALTY_SUBMITTED',
        title: `${slipLabel} ${detail.code} chờ kiểm tra`,
        body: `${slipLabel} ${detail.code} đang chờ kiểm tra.`,
        data: {
          slipId: detail.id,
          slipCode: detail.code,
          branchId: detail.branch.id,
          payrollMonth: detail.payrollMonth,
          actionUrl: `/dashboard/thuong-phat/${detail.id}`,
        },
      };
      for (const reviewerId of reviewerUserIds) {
        if (!recipients.has(reviewerId)) {
          recipients.set(reviewerId, payload);
        }
      }
      await this.dispatchNotifications(recipients);
    } catch (error) {
      this.logger.warn(
        `Could not dispatch submit notifications for slip ${detail.code}: ${(error as Error).message}`,
      );
    }
  }

  private async notifyAfterReturn(
    detail: RewardPenaltySlipDetailFull,
    actorId: string,
  ): Promise<void> {
    if (!this.notifications) return;
    try {
      const recipients = new Map<string, RewardPenaltyNotifyPayload>();
      const slipLabel = this.formatSlipKindLabel(detail.type);
      const reporterId = detail.reportedBy.id;
      if (reporterId && reporterId !== actorId) {
        recipients.set(reporterId, {
          type: 'REWARD_PENALTY_RETURNED',
          title: `${slipLabel} ${detail.code} bị trả lại`,
          body: `${slipLabel} ${detail.code} đã bị trả lại bản nháp.`,
          data: {
            slipId: detail.id,
            slipCode: detail.code,
            actionUrl: `/dashboard/thuong-phat/${detail.id}`,
          },
        });
      }
      await this.dispatchNotifications(recipients);
    } catch (error) {
      this.logger.warn(
        `Could not dispatch return notifications for slip ${detail.code}: ${(error as Error).message}`,
      );
    }
  }

  private async notifyAfterApprove(
    slipRecord: SlipDetailRecord,
    detail: RewardPenaltySlipDetailFull,
    actorId: string,
  ): Promise<void> {
    if (!this.notifications) return;
    try {
      const recipients = new Map<string, RewardPenaltyNotifyPayload>();

      // Notify each employee once without exposing amounts, reasons, or peer details.
      for (const line of slipRecord.lines) {
        const targetUserId = line.employee.userId;
        if (!targetUserId || targetUserId === actorId || recipients.has(targetUserId)) {
          continue;
        }
        const effectiveType = line.type ?? slipRecord.type;
        const lineSlipLabel = this.formatSlipKindLabel(effectiveType);
        recipients.set(targetUserId, {
          type: 'REWARD_PENALTY_APPROVED',
          title: `${lineSlipLabel} ${detail.code} đã được duyệt`,
          body: `${lineSlipLabel} ${detail.code} đã được duyệt.`,
          data: {
            slipId: detail.id,
            slipCode: detail.code,
            payrollMonth: detail.payrollMonth,
            lineId: line.id,
            actionUrl: `/dashboard/thuong-phat/${detail.id}`,
          },
        });
      }

      const reporterId = slipRecord.reportedById;
      const slipLabel = this.formatSlipKindLabel(slipRecord.type);
      if (reporterId && reporterId !== actorId && !recipients.has(reporterId)) {
        recipients.set(reporterId, {
          type: 'REWARD_PENALTY_APPROVED',
          title: `${slipLabel} ${detail.code} đã được duyệt`,
          body: `${slipLabel} ${detail.code} đã được duyệt.`,
          data: {
            slipId: detail.id,
            slipCode: detail.code,
            payrollMonth: detail.payrollMonth,
            actionUrl: `/dashboard/thuong-phat/${detail.id}`,
          },
        });
      }

      await this.dispatchNotifications(recipients);
    } catch (error) {
      this.logger.warn(
        `Could not dispatch approve notifications for slip ${detail.code}: ${(error as Error).message}`,
      );
    }
  }

  private async notifyAfterCancel(
    slipRecord: SlipDetailRecord,
    detail: RewardPenaltySlipDetailFull,
    previousStatus: 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'CANCELED',
    actorId: string,
  ): Promise<void> {
    if (!this.notifications) return;
    try {
      const recipients = new Map<string, RewardPenaltyNotifyPayload>();

      if (previousStatus === 'APPROVED') {
        for (const line of slipRecord.lines) {
          const targetUserId = line.employee.userId;
          if (!targetUserId || targetUserId === actorId || recipients.has(targetUserId)) {
            continue;
          }
          const effectiveType = line.type ?? slipRecord.type;
          const lineSlipLabel = this.formatSlipKindLabel(effectiveType);
          recipients.set(targetUserId, {
            type: 'REWARD_PENALTY_CANCELED',
            title: `${lineSlipLabel} ${detail.code} đã bị hủy`,
            body: `${lineSlipLabel} ${detail.code} của bạn đã bị hủy.`,
            data: {
              slipId: detail.id,
              slipCode: detail.code,
              payrollMonth: detail.payrollMonth,
              lineId: line.id,
              actionUrl: `/dashboard/thuong-phat/${detail.id}`,
            },
          });
        }
      }

      const reporterId = slipRecord.reportedById;
      const slipLabel = this.formatSlipKindLabel(slipRecord.type);
      if (reporterId && reporterId !== actorId && !recipients.has(reporterId)) {
        recipients.set(reporterId, {
          type: 'REWARD_PENALTY_CANCELED',
          title: `${slipLabel} ${detail.code} đã bị hủy`,
          body: `${slipLabel} ${detail.code} đã bị hủy.`,
          data: {
            slipId: detail.id,
            slipCode: detail.code,
            payrollMonth: detail.payrollMonth,
            actionUrl: `/dashboard/thuong-phat/${detail.id}`,
          },
        });
      }

      await this.dispatchNotifications(recipients);
    } catch (error) {
      this.logger.warn(
        `Could not dispatch cancel notifications for slip ${detail.code}: ${(error as Error).message}`,
      );
    }
  }

  private async findReviewerUserIdsForBranch(
    branchId: string,
    occurredAt: Date,
    excludeUserId?: string,
  ): Promise<string[]> {
    const occurredDateIso = isoDateInTimeZone(occurredAt, VIETNAM_TIMEZONE);
    const dayStart = workDateFromIsoDate(occurredDateIso);
    const dayEnd = new Date(dayStart.getTime() + 86_400_000 - 1);

    const candidates = await this.prisma.user.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        OR: [
          { employee: { is: { employeeNo: 'ADMIN-001' } } },
          {
            roles: {
              some: {
                role: {
                  OR: [
                    { code: 'admin' },
                    {
                      permissions: {
                        some: {
                          permission: { key: PAYROLL_ADJUSTMENT_PERMISSIONS.REVIEW },
                          scope: { in: ['ALL', 'BRANCH'] },
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
      select: {
        id: true,
        roles: {
          select: {
            role: {
              select: {
                code: true,
                permissions: {
                  where: {
                    permission: { key: PAYROLL_ADJUSTMENT_PERMISSIONS.REVIEW },
                  },
                  select: { scope: true },
                },
              },
            },
          },
        },
        employee: {
          select: {
            employeeNo: true,
            branchAssignments: {
              where: {
                branchId,
                effectiveFrom: { lte: dayEnd },
                OR: [{ effectiveTo: null }, { effectiveTo: { gte: dayStart } }],
              },
              select: { branchId: true },
            },
          },
        },
      },
    });

    const reviewerIds = new Set<string>();
    for (const candidate of candidates) {
      if (candidate.id === excludeUserId) continue;
      const isSuperAdmin = candidate.employee?.employeeNo?.toUpperCase() === 'ADMIN-001';
      const hasAdminRole = candidate.roles.some((ur) => ur.role.code.toLowerCase() === 'admin');
      const scopes = candidate.roles.flatMap((ur) => ur.role.permissions.map((rp) => rp.scope));
      if (isSuperAdmin || hasAdminRole || scopes.includes('ALL')) {
        reviewerIds.add(candidate.id);
        continue;
      }
      if (scopes.includes('BRANCH')) {
        const managesBranch = (candidate.employee?.branchAssignments ?? []).some(
          (assignment) => assignment.branchId === branchId,
        );
        if (managesBranch) {
          reviewerIds.add(candidate.id);
        }
      }
    }

    return [...reviewerIds];
  }

  private async dispatchNotifications(
    recipients: Map<string, RewardPenaltyNotifyPayload>,
  ): Promise<void> {
    if (!this.notifications || recipients.size === 0) return;
    await Promise.all(
      [...recipients.entries()].map(async ([userId, payload]) => {
        try {
          await this.notifications!.notifyUser(userId, payload);
        } catch (error) {
          this.logger.warn(
            `Could not notify user ${userId} (${payload.type}): ${(error as Error).message}`,
          );
        }
      }),
    );
  }

  private formatSlipKindLabel(type: RewardPenaltyType): 'Phiếu thưởng' | 'Phiếu phạt' {
    return isRewardPenaltyBonusType(type) ? 'Phiếu thưởng' : 'Phiếu phạt';
  }

  private async assertBranchExists(branchId: string): Promise<void> {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { id: true },
    });
    if (!branch) {
      throw new NotFoundException('Không tìm thấy chi nhánh');
    }
  }

  private async loadEmployeesOrThrow(
    employeeIds: string[],
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<EmployeeWithBranches[]> {
    const uniqueIds = [...new Set(employeeIds)];
    const employees = await client.employee.findMany({
      where: { id: { in: uniqueIds }, deletedAt: null },
      select: {
        id: true,
        employeeNo: true,
        fullName: true,
        workStatus: true,
        primaryBranchId: true,
        branchAssignments: {
          select: {
            branchId: true,
            effectiveFrom: true,
            effectiveTo: true,
          },
        },
      },
    });
    if (employees.length !== uniqueIds.length) {
      const found = new Set(employees.map((employee) => employee.id));
      const missing = uniqueIds.find((id) => !found.has(id));
      throw new NotFoundException(`Không tìm thấy nhân viên (${missing})`);
    }
    return employees;
  }

  private validateLinesInput(
    lines: ReadonlyArray<CreateRewardPenaltyLineDto | UpsertRewardPenaltyLineDto>,
  ): void {
    if (!Array.isArray(lines) || lines.length < 1) {
      throw new BadRequestException('Phiếu thưởng phạt phải có ít nhất 1 dòng nhân viên');
    }
    const seenEmployees = new Set<string>();
    for (const line of lines) {
      if (!line.employeeId?.trim()) {
        throw new BadRequestException('employeeId là bắt buộc cho từng dòng');
      }
      if (seenEmployees.has(line.employeeId)) {
        throw new BadRequestException('Mỗi nhân viên chỉ được xuất hiện một lần trong một phiếu');
      }
      seenEmployees.add(line.employeeId);

      const amount = Number(line.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new BadRequestException('Số tiền thưởng/phạt phải lớn hơn 0');
      }
    }
  }

  private validateAttachmentsInput(
    attachments?: ReadonlyArray<AttachRewardPenaltyFileDto>,
  ): AttachRewardPenaltyFileDto[] {
    if (!attachments || attachments.length === 0) {
      return [];
    }
    if (attachments.length > REWARD_PENALTY_UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_SLIP) {
      throw new BadRequestException(
        `Tối đa ${REWARD_PENALTY_UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_SLIP} ảnh đính kèm cho mỗi phiếu`,
      );
    }
    const seenKeys = new Set<string>();
    const prefix = `${REWARD_PENALTY_UPLOAD_LIMITS.STORAGE_PREFIX}/`;
    for (const item of attachments) {
      if (!item.storageKey?.trim() || !item.storageKey.startsWith(prefix)) {
        throw new BadRequestException('Khóa tệp đính kèm không hợp lệ');
      }
      if (seenKeys.has(item.storageKey)) {
        throw new BadRequestException('Không được đính kèm trùng tệp ảnh trong cùng một phiếu');
      }
      seenKeys.add(item.storageKey);

      if (
        !REWARD_PENALTY_ALLOWED_MIME_TYPES.includes(
          item.mimeType as (typeof REWARD_PENALTY_ALLOWED_MIME_TYPES)[number],
        )
      ) {
        throw new BadRequestException('Chỉ hỗ trợ ảnh định dạng image/jpeg, image/png, image/webp');
      }
      if (
        !Number.isInteger(item.sizeBytes) ||
        item.sizeBytes < 1 ||
        item.sizeBytes > REWARD_PENALTY_UPLOAD_LIMITS.MAX_FILE_SIZE_BYTES
      ) {
        throw new BadRequestException('Dung lượng mỗi ảnh phải từ 1 byte đến tối đa 5 MB');
      }
    }
    return [...attachments];
  }

  private assertValidPayrollMonth(value: string): void {
    if (!PAYROLL_MONTH_PATTERN.test(value)) {
      throw new BadRequestException('payrollMonth phải có định dạng YYYY-MM (ví dụ 2026-12)');
    }
  }

  private parseIsoDateTime(value: string, fieldName: string): Date {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`${fieldName} không phải thời gian ISO-8601 hợp lệ`);
    }
    return parsed;
  }

  private slipStatusForDisplayStatus(
    displayStatus: RewardPenaltyDisplayStatus,
  ): 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'CANCELED' {
    if (displayStatus === 'DRAFT') return 'DRAFT';
    if (displayStatus === 'PENDING_REVIEW') return 'PENDING_REVIEW';
    if (displayStatus === 'CANCELED') return 'CANCELED';
    return 'APPROVED';
  }

  private serializeLine(
    line: LineWithEmployeeRecord,
    slip: { type: RewardPenaltyType; handling: RewardPenaltyHandling },
  ): RewardPenaltyLineItem {
    return {
      id: line.id,
      slipId: line.slipId,
      employeeId: line.employeeId,
      employee: {
        id: line.employee.id,
        employeeNo: line.employee.employeeNo,
        fullName: line.employee.fullName,
        workStatus: line.employee.workStatus,
      },
      amount: Number(line.amount),
      type: line.type ?? null,
      handling: line.handling ?? null,
      effectiveType: line.type ?? slip.type,
      effectiveHandling: line.handling ?? slip.handling,
      note: line.note ?? null,
      settlementStatus: line.settlementStatus,
      collectedAt: line.collectedAt ? line.collectedAt.toISOString() : null,
      collectedBy: line.collectedBy
        ? { id: line.collectedBy.id, fullName: line.collectedBy.fullName }
        : null,
      collectedNote: line.collectedNote ?? null,
      createdAt: line.createdAt.toISOString(),
      updatedAt: line.updatedAt.toISOString(),
    };
  }

  private serializeListItem(
    record: SlipListRecord,
    scope: 'ALL' | 'BRANCH' | 'SELF',
    selfEmployeeId: string | null,
  ): RewardPenaltySlipListItem | null {
    const base = {
      id: record.id,
      code: record.code,
      occurredAt: record.occurredAt.toISOString(),
      payrollMonth: record.payrollMonth,
      type: record.type,
      handling: record.handling,
      orderCode: record.orderCode ?? null,
      reasonId: record.reasonId ?? null,
      reasonTemplate: record.reasonTemplate
        ? {
            id: record.reasonTemplate.id,
            type: record.reasonTemplate.type,
            label: record.reasonTemplate.label,
            isActive: record.reasonTemplate.isActive,
          }
        : null,
      reason: record.reason,
      status: record.status,
      branch: {
        id: record.branch.id,
        code: record.branch.code,
        name: record.branch.name,
      },
      reportedBy: {
        id: record.reportedBy.id,
        fullName: record.reportedBy.fullName,
      },
      reviewer: record.reviewer
        ? { id: record.reviewer.id, fullName: record.reviewer.fullName }
        : null,
      approvedBy: record.approvedBy
        ? { id: record.approvedBy.id, fullName: record.approvedBy.fullName }
        : null,
      reportedAt: record.reportedAt.toISOString(),
      submittedAt: record.submittedAt ? record.submittedAt.toISOString() : null,
      approvedAt: record.approvedAt ? record.approvedAt.toISOString() : null,
      canceledAt: record.canceledAt ? record.canceledAt.toISOString() : null,
      updatedAt: record.updatedAt.toISOString(),
      attachmentCount: record._count.attachments,
    };

    if (scope === 'SELF') {
      const myLineRecord = record.lines.find((line) => line.employeeId === selfEmployeeId);
      if (!myLineRecord) {
        return null;
      }
      const myLine = this.serializeLine(myLineRecord, record);
      const displayStatus = computeRewardPenaltyDisplayStatus(record.status, [
        {
          effectiveHandling: myLine.effectiveHandling,
          settlementStatus: myLine.settlementStatus,
        },
      ]);
      const selfItem: RewardPenaltySlipListItemSelf = {
        ...base,
        displayStatus,
        scopeView: 'SELF',
        myLine,
      };
      return selfItem;
    }

    const linesPreview: RewardPenaltyLinePreview[] = record.lines.map((line) => ({
      id: line.id,
      employeeId: line.employeeId,
      employeeNo: line.employee.employeeNo,
      fullName: line.employee.fullName,
      amount: Number(line.amount),
      effectiveType: line.type ?? record.type,
      effectiveHandling: line.handling ?? record.handling,
      settlementStatus: line.settlementStatus,
    }));

    const displayStatus = computeRewardPenaltyDisplayStatus(
      record.status,
      linesPreview.map((line) => ({
        effectiveHandling: line.effectiveHandling,
        settlementStatus: line.settlementStatus,
      })),
    );
    const totalAmount = this.roundMoney(linesPreview.reduce((sum, line) => sum + line.amount, 0));

    const fullItem: RewardPenaltySlipListItemFull = {
      ...base,
      displayStatus,
      scopeView: 'FULL',
      totalAmount,
      lineCount: linesPreview.length,
      linesPreview,
    };
    return fullItem;
  }

  private async loadDetailRecordOrThrow(id: string): Promise<SlipDetailRecord> {
    const slip = await this.prisma.rewardPenaltySlip.findUnique({
      where: { id },
      include: SLIP_DETAIL_INCLUDE,
    });
    if (!slip) {
      throw new NotFoundException('Không tìm thấy phiếu thưởng phạt');
    }
    return slip;
  }

  private async loadDetailFullOrThrow(
    id: string,
    warnings?: RewardPenaltyWarning[],
  ): Promise<RewardPenaltySlipDetailFull> {
    const slip = await this.loadDetailRecordOrThrow(id);
    return this.serializeDetailFull(slip, warnings);
  }

  private async signAttachments(
    attachments: SlipDetailRecord['attachments'],
  ): Promise<RewardPenaltyAttachmentItem[]> {
    return Promise.all(
      attachments.map(async (item) => ({
        id: item.id,
        storageKey: item.storageKey,
        fileName: item.fileName,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        sortOrder: item.sortOrder,
        downloadUrl: await this.storage.presignedDownload(
          item.storageKey,
          ATTACHMENT_DOWNLOAD_TTL_SECONDS,
        ),
        createdAt: item.createdAt.toISOString(),
      })),
    );
  }

  private serializeEvent(event: SlipDetailRecord['events'][number]): RewardPenaltySlipEventItem {
    return {
      id: event.id,
      action: event.action,
      fromStatus: event.fromStatus ?? null,
      toStatus: event.toStatus ?? null,
      lineId: event.lineId ?? null,
      actor: event.actor ? { id: event.actor.id, fullName: event.actor.fullName } : null,
      reason: event.reason ?? null,
      createdAt: event.createdAt.toISOString(),
    };
  }

  private async serializeDetailFull(
    slip: SlipDetailRecord,
    warnings?: RewardPenaltyWarning[],
  ): Promise<RewardPenaltySlipDetailFull> {
    const lines = slip.lines.map((line) => this.serializeLine(line, slip));
    const attachments = await this.signAttachments(slip.attachments);
    const auditHistory = slip.events.map((event) => this.serializeEvent(event));
    const displayStatus = computeRewardPenaltyDisplayStatus(
      slip.status,
      lines.map((line) => ({
        effectiveHandling: line.effectiveHandling,
        settlementStatus: line.settlementStatus,
      })),
    );
    const totalAmount = this.roundMoney(lines.reduce((sum, line) => sum + line.amount, 0));

    const detail: RewardPenaltySlipDetailFull = {
      id: slip.id,
      code: slip.code,
      occurredAt: slip.occurredAt.toISOString(),
      payrollMonth: slip.payrollMonth,
      type: slip.type,
      handling: slip.handling,
      orderCode: slip.orderCode ?? null,
      reasonId: slip.reasonId ?? null,
      reasonTemplate: slip.reasonTemplate
        ? {
            id: slip.reasonTemplate.id,
            type: slip.reasonTemplate.type,
            label: slip.reasonTemplate.label,
            isActive: slip.reasonTemplate.isActive,
          }
        : null,
      reason: slip.reason,
      status: slip.status,
      displayStatus,
      branch: {
        id: slip.branch.id,
        code: slip.branch.code,
        name: slip.branch.name,
      },
      reportedBy: {
        id: slip.reportedBy.id,
        fullName: slip.reportedBy.fullName,
      },
      reviewer: slip.reviewer ? { id: slip.reviewer.id, fullName: slip.reviewer.fullName } : null,
      approvedBy: slip.approvedBy
        ? { id: slip.approvedBy.id, fullName: slip.approvedBy.fullName }
        : null,
      canceledBy: slip.canceledBy
        ? { id: slip.canceledBy.id, fullName: slip.canceledBy.fullName }
        : null,
      reportedAt: slip.reportedAt.toISOString(),
      submittedAt: slip.submittedAt ? slip.submittedAt.toISOString() : null,
      approvedAt: slip.approvedAt ? slip.approvedAt.toISOString() : null,
      canceledAt: slip.canceledAt ? slip.canceledAt.toISOString() : null,
      cancelReason: slip.cancelReason ?? null,
      returnReason: slip.returnReason ?? null,
      createdAt: slip.createdAt.toISOString(),
      updatedAt: slip.updatedAt.toISOString(),
      attachmentCount: attachments.length,
      scopeView: 'FULL',
      totalAmount,
      lineCount: lines.length,
      lines,
      attachments,
      auditHistory,
      ...(warnings && warnings.length > 0 ? { warnings } : {}),
    };
    return detail;
  }

  private async serializeDetailSelf(
    slip: SlipDetailRecord,
    myLineRecord: SlipDetailRecord['lines'][number],
  ): Promise<RewardPenaltySlipDetailSelf> {
    const myLine = this.serializeLine(myLineRecord, slip);
    const attachments = await this.signAttachments(slip.attachments);
    const auditHistory = slip.events
      .filter((event) => event.lineId === null || event.lineId === myLine.id)
      .map((event) => this.serializeEvent(event));
    const displayStatus = computeRewardPenaltyDisplayStatus(slip.status, [
      {
        effectiveHandling: myLine.effectiveHandling,
        settlementStatus: myLine.settlementStatus,
      },
    ]);

    const detail: RewardPenaltySlipDetailSelf = {
      id: slip.id,
      code: slip.code,
      occurredAt: slip.occurredAt.toISOString(),
      payrollMonth: slip.payrollMonth,
      type: slip.type,
      handling: slip.handling,
      orderCode: slip.orderCode ?? null,
      reasonId: slip.reasonId ?? null,
      reasonTemplate: slip.reasonTemplate
        ? {
            id: slip.reasonTemplate.id,
            type: slip.reasonTemplate.type,
            label: slip.reasonTemplate.label,
            isActive: slip.reasonTemplate.isActive,
          }
        : null,
      reason: slip.reason,
      status: slip.status,
      displayStatus,
      branch: {
        id: slip.branch.id,
        code: slip.branch.code,
        name: slip.branch.name,
      },
      reportedBy: {
        id: slip.reportedBy.id,
        fullName: slip.reportedBy.fullName,
      },
      reviewer: slip.reviewer ? { id: slip.reviewer.id, fullName: slip.reviewer.fullName } : null,
      approvedBy: slip.approvedBy
        ? { id: slip.approvedBy.id, fullName: slip.approvedBy.fullName }
        : null,
      canceledBy: slip.canceledBy
        ? { id: slip.canceledBy.id, fullName: slip.canceledBy.fullName }
        : null,
      reportedAt: slip.reportedAt.toISOString(),
      submittedAt: slip.submittedAt ? slip.submittedAt.toISOString() : null,
      approvedAt: slip.approvedAt ? slip.approvedAt.toISOString() : null,
      canceledAt: slip.canceledAt ? slip.canceledAt.toISOString() : null,
      cancelReason: slip.cancelReason ?? null,
      returnReason: slip.returnReason ?? null,
      createdAt: slip.createdAt.toISOString(),
      updatedAt: slip.updatedAt.toISOString(),
      attachmentCount: attachments.length,
      scopeView: 'SELF',
      lines: [myLine],
      attachments,
      auditHistory,
    };
    return detail;
  }

  private auditSlipSnapshot(detail: RewardPenaltySlipDetailFull) {
    return {
      code: detail.code,
      branchId: detail.branch.id,
      payrollMonth: detail.payrollMonth,
      type: detail.type,
      handling: detail.handling,
      status: detail.status,
      displayStatus: detail.displayStatus,
      lineCount: detail.lineCount,
      totalAmount: detail.totalAmount,
      attachmentCount: detail.attachmentCount,
    };
  }

  private async resolveReasonIdForCreate(
    rawReasonId: string | null | undefined,
    slipType: RewardPenaltyType,
  ): Promise<string | null> {
    const normalized = rawReasonId?.trim() || null;
    if (!normalized) {
      return null;
    }

    const template = await this.prisma.rewardPenaltyReason.findUnique({
      where: { id: normalized },
      select: { id: true, type: true, isActive: true },
    });
    if (!template) {
      throw new NotFoundException('Không tìm thấy lý do mẫu đã chọn');
    }
    if (template.type !== slipType) {
      throw new BadRequestException('Lý do mẫu không khớp với loại phiếu thưởng phạt');
    }
    if (!template.isActive) {
      throw new BadRequestException('Lý do mẫu đã bị ẩn, không thể chọn cho phiếu mới');
    }
    return template.id;
  }

  private async resolveReasonIdForUpdate(
    tx: Prisma.TransactionClient,
    existing: { type: RewardPenaltyType; reasonId: string | null },
    rawReasonId: string | null | undefined,
    nextType: RewardPenaltyType,
  ): Promise<{ shouldUpdate: boolean; value: string | null }> {
    if (rawReasonId !== undefined) {
      const normalized = rawReasonId?.trim() || null;
      if (!normalized) {
        return { shouldUpdate: true, value: null };
      }

      const template = await tx.rewardPenaltyReason.findUnique({
        where: { id: normalized },
        select: { id: true, type: true, isActive: true },
      });
      if (!template) {
        throw new NotFoundException('Không tìm thấy lý do mẫu đã chọn');
      }
      if (template.type !== nextType) {
        throw new BadRequestException('Lý do mẫu không khớp với loại phiếu thưởng phạt');
      }
      const isKeepingSameReason = normalized === existing.reasonId;
      if (!isKeepingSameReason && !template.isActive) {
        throw new BadRequestException('Lý do mẫu đã bị ẩn, không thể chọn mới cho phiếu');
      }
      return { shouldUpdate: true, value: template.id };
    }

    // If type changed on a DRAFT slip that still links a reasonId, ensure type stays consistent.
    if (nextType !== existing.type && existing.reasonId) {
      const existingTemplate = await tx.rewardPenaltyReason.findUnique({
        where: { id: existing.reasonId },
        select: { id: true, type: true },
      });
      if (existingTemplate && existingTemplate.type !== nextType) {
        throw new BadRequestException(
          'Loại phiếu mới không khớp với lý do mẫu đang gắn; vui lòng chọn lý do mẫu mới hoặc gỡ liên kết lý do mẫu',
        );
      }
    }

    return { shouldUpdate: false, value: existing.reasonId };
  }

  private roundMoney(value: number): number {
    return Math.round(value * 100) / 100;
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }
}
