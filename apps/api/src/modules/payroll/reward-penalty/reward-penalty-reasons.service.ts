import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@nexus/database';
import {
  permissionScope,
  RequestUser,
} from '../../../common/decorators/current-user.decorator';
import { AuditContext, AuditService } from '../../../core/audit/audit.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import {
  CreateRewardPenaltyReasonDto,
  DeleteRewardPenaltyReasonResponse,
  ListRewardPenaltyReasonsQueryDto,
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  ReorderRewardPenaltyReasonsDto,
  ReorderRewardPenaltyReasonsResponse,
  RewardPenaltyReason,
  RewardPenaltyReasonListResponse,
  RewardPenaltyType,
  UpdateRewardPenaltyReasonDto,
} from './dto';

const REASON_INCLUDE = {
  _count: {
    select: {
      slips: true,
    },
  },
} satisfies Prisma.RewardPenaltyReasonInclude;

type ReasonRecord = Prisma.RewardPenaltyReasonGetPayload<{
  include: typeof REASON_INCLUDE;
}>;

const MAX_LABEL_LENGTH = 200;

@Injectable()
export class RewardPenaltyReasonsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: ListRewardPenaltyReasonsQueryDto,
    user: RequestUser,
  ): Promise<RewardPenaltyReasonListResponse> {
    this.assertCanRead(user);

    const includeInactive = query.includeInactive === true;
    const where: Prisma.RewardPenaltyReasonWhereInput = {
      ...(query.type ? { type: query.type } : {}),
      ...(includeInactive ? {} : { isActive: true }),
    };

    const records = await this.prisma.rewardPenaltyReason.findMany({
      where,
      include: REASON_INCLUDE,
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });

    return {
      items: records.map((record) => this.serialize(record)),
    };
  }

  async create(
    dto: CreateRewardPenaltyReasonDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<RewardPenaltyReason> {
    this.assertCanManageCompanyWide(user);

    const label = this.normalizeLabelOrThrow(dto.label);

    await this.assertLabelUnique(dto.type, label);

    let sortOrder = dto.sortOrder;
    if (sortOrder === undefined) {
      const agg = await this.prisma.rewardPenaltyReason.aggregate({
        where: { type: dto.type },
        _max: { sortOrder: true },
      });
      sortOrder =
        agg._max.sortOrder === null || agg._max.sortOrder === undefined
          ? 0
          : agg._max.sortOrder + 1;
    }

    let created: ReasonRecord;
    try {
      created = await this.prisma.rewardPenaltyReason.create({
        data: {
          type: dto.type,
          label,
          isActive: dto.isActive ?? true,
          sortOrder,
          createdById: user.id,
          updatedById: user.id,
        },
        include: REASON_INCLUDE,
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException(
          'Lý do mẫu này đã tồn tại trong cùng loại thưởng/phạt',
        );
      }
      throw error;
    }

    const serialized = this.serialize(created);
    await this.audit.record({
      action: 'CREATE',
      entity: 'RewardPenaltyReason',
      entityId: serialized.id,
      after: this.auditSnapshot(serialized),
      ctx,
    });
    return serialized;
  }

  async update(
    id: string,
    dto: UpdateRewardPenaltyReasonDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<RewardPenaltyReason> {
    this.assertCanManageCompanyWide(user);

    const existing = await this.prisma.rewardPenaltyReason.findUnique({
      where: { id },
      include: REASON_INCLUDE,
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy lý do mẫu');
    }

    let nextLabel: string | undefined;
    if (dto.label !== undefined) {
      nextLabel = this.normalizeLabelOrThrow(dto.label);
      await this.assertLabelUnique(existing.type, nextLabel, id);
    }

    let updated: ReasonRecord;
    try {
      updated = await this.prisma.rewardPenaltyReason.update({
        where: { id },
        data: {
          ...(nextLabel !== undefined ? { label: nextLabel } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          updatedById: user.id,
        },
        include: REASON_INCLUDE,
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException(
          'Lý do mẫu này đã tồn tại trong cùng loại thưởng/phạt',
        );
      }
      throw error;
    }

    const before = this.auditSnapshot(this.serialize(existing));
    const serialized = this.serialize(updated);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'RewardPenaltyReason',
      entityId: serialized.id,
      before,
      after: this.auditSnapshot(serialized),
      ctx,
    });
    return serialized;
  }

  async reorder(
    dto: ReorderRewardPenaltyReasonsDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<ReorderRewardPenaltyReasonsResponse> {
    this.assertCanManageCompanyWide(user);

    const hasOrderedIds = Array.isArray(dto.orderedIds) && dto.orderedIds.length > 0;
    const hasItems = Array.isArray(dto.items) && dto.items.length > 0;
    if (!hasOrderedIds && !hasItems) {
      throw new BadRequestException(
        'Cần truyền orderedIds hoặc items để sắp xếp lại thứ tự lý do mẫu',
      );
    }
    if (hasOrderedIds && hasItems) {
      throw new BadRequestException(
        'Chỉ truyền một trong hai trường orderedIds hoặc items',
      );
    }

    const requestedIds = hasOrderedIds
      ? dto.orderedIds!
      : dto.items!.map((item) => item.id);

    const uniqueRequestedIds = new Set(requestedIds);
    if (uniqueRequestedIds.size !== requestedIds.length) {
      throw new BadRequestException('Danh sách sắp xếp chứa ID lý do mẫu trùng lặp');
    }

    const existingOfType = await this.prisma.rewardPenaltyReason.findMany({
      where: { type: dto.type },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, type: true, sortOrder: true },
    });
    const ofTypeMap = new Map(existingOfType.map((item) => [item.id, item]));

    const missingFromType = requestedIds.filter((id) => !ofTypeMap.has(id));
    if (missingFromType.length > 0) {
      const otherRecords = await this.prisma.rewardPenaltyReason.findMany({
        where: { id: { in: missingFromType } },
        select: { id: true, type: true },
      });
      if (otherRecords.length !== missingFromType.length) {
        throw new NotFoundException('Không tìm thấy một hoặc nhiều lý do mẫu');
      }
      throw new BadRequestException(
        'Một hoặc nhiều lý do mẫu không thuộc loại phiếu đang sắp xếp',
      );
    }

    const updates: Array<{ id: string; sortOrder: number }> = [];
    if (hasOrderedIds) {
      const orderedIds = dto.orderedIds!;
      orderedIds.forEach((id, index) => {
        updates.push({ id, sortOrder: index });
      });
      // Keep any remaining items of the same type after the explicitly ordered ones
      let nextOrder = orderedIds.length;
      for (const item of existingOfType) {
        if (!uniqueRequestedIds.has(item.id)) {
          updates.push({ id: item.id, sortOrder: nextOrder });
          nextOrder += 1;
        }
      }
    } else {
      for (const item of dto.items!) {
        updates.push({ id: item.id, sortOrder: item.sortOrder });
      }
    }

    const beforeOrder = existingOfType.map((item) => ({
      id: item.id,
      sortOrder: item.sortOrder,
    }));

    const reorderedRecords = await this.prisma.$transaction(async (tx) => {
      for (const update of updates) {
        await tx.rewardPenaltyReason.update({
          where: { id: update.id },
          data: {
            sortOrder: update.sortOrder,
            updatedById: user.id,
          },
        });
      }

      return tx.rewardPenaltyReason.findMany({
        where: { type: dto.type },
        include: REASON_INCLUDE,
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
    });

    const items = reorderedRecords.map((record) => this.serialize(record));
    await this.audit.record({
      action: 'UPDATE',
      entity: 'RewardPenaltyReason',
      entityId: dto.type,
      before: { type: dto.type, order: beforeOrder },
      after: {
        type: dto.type,
        order: items.map((item) => ({ id: item.id, sortOrder: item.sortOrder })),
      },
      ctx,
    });

    return {
      type: dto.type,
      items,
    };
  }

  async remove(
    id: string,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<DeleteRewardPenaltyReasonResponse> {
    this.assertCanManageCompanyWide(user);

    const existing = await this.prisma.rewardPenaltyReason.findUnique({
      where: { id },
      include: REASON_INCLUDE,
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy lý do mẫu');
    }

    const usedCount = existing._count.slips;
    const before = this.auditSnapshot(this.serialize(existing));

    if (usedCount > 0) {
      const updated = await this.prisma.rewardPenaltyReason.update({
        where: { id },
        data: {
          isActive: false,
          updatedById: user.id,
        },
        include: REASON_INCLUDE,
      });
      const serialized = this.serialize(updated);
      await this.audit.record({
        action: 'UPDATE',
        entity: 'RewardPenaltyReason',
        entityId: id,
        before,
        after: {
          ...this.auditSnapshot(serialized),
          deleteMode: 'DEACTIVATED',
        },
        ctx,
      });

      return {
        id,
        action: 'DEACTIVATED',
        deleted: false,
        deactivated: true,
        usedCount: serialized.usedCount,
        item: serialized,
        message: `Lý do mẫu đang được tham chiếu bởi ${serialized.usedCount} phiếu thưởng phạt nên đã được chuyển sang trạng thái ẩn.`,
      };
    }

    await this.prisma.rewardPenaltyReason.delete({
      where: { id },
    });

    await this.audit.record({
      action: 'DELETE',
      entity: 'RewardPenaltyReason',
      entityId: id,
      before,
      after: null,
      ctx,
    });

    return {
      id,
      action: 'DELETED',
      deleted: true,
      deactivated: false,
      usedCount: 0,
      item: null,
      message: 'Đã xóa lý do mẫu.',
    };
  }

  private assertCanRead(user: RequestUser): void {
    const scope = permissionScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.READ);
    if (scope !== 'ALL' && scope !== 'BRANCH') {
      throw new ForbiddenException(
        'Không có quyền xem danh mục lý do thưởng phạt',
      );
    }
  }

  private assertCanManageCompanyWide(user: RequestUser): void {
    const scope = permissionScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE);
    if (scope !== 'ALL') {
      throw new ForbiddenException(
        'Chỉ quản trị viên hoặc nhân sự phạm vi toàn công ty mới được cấu hình danh mục lý do thưởng phạt',
      );
    }
  }

  private normalizeLabelOrThrow(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) {
      throw new BadRequestException('Nội dung lý do mẫu không được để trống');
    }
    if (trimmed.length > MAX_LABEL_LENGTH) {
      throw new BadRequestException(
        `Nội dung lý do mẫu tối đa ${MAX_LABEL_LENGTH} ký tự`,
      );
    }
    return trimmed;
  }

  private async assertLabelUnique(
    type: RewardPenaltyType,
    trimmedLabel: string,
    excludeId?: string,
  ): Promise<void> {
    const duplicate = await this.prisma.rewardPenaltyReason.findFirst({
      where: {
        type,
        label: {
          equals: trimmedLabel,
          mode: 'insensitive',
        },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException(
        'Lý do mẫu này đã tồn tại trong cùng loại thưởng/phạt',
      );
    }
  }

  private serialize(record: ReasonRecord): RewardPenaltyReason {
    return {
      id: record.id,
      type: record.type,
      label: record.label,
      isActive: record.isActive,
      sortOrder: record.sortOrder,
      usedCount: record._count?.slips ?? 0,
      createdById: record.createdById ?? null,
      updatedById: record.updatedById ?? null,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  private auditSnapshot(item: RewardPenaltyReason) {
    return {
      id: item.id,
      type: item.type,
      label: item.label,
      isActive: item.isActive,
      sortOrder: item.sortOrder,
      usedCount: item.usedCount,
    };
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
