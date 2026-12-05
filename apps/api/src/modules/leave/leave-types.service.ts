import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@nexus/database';
import { AuditContext, AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { PayslipSyncService } from '../payroll/payslips/payslip-sync.service';
import {
  CreateLeaveTypeDto,
  type DeleteLeaveTypeResponse,
  type LeaveTypeAdminDto,
  type LeaveTypesSettingsResponse,
  type ProbationPolicyResponse,
  ReorderLeaveTypesDto,
  type ReorderLeaveTypesResponse,
  ToggleLeaveTypeDto,
  UpdateLeaveTypeDto,
  UpdateProbationPolicyDto,
} from './dto/leave-types.dto';

const LEAVE_TYPE_INCLUDE = {
  _count: {
    select: {
      requests: true,
      balances: true,
    },
  },
} satisfies Prisma.LeaveTypeInclude;

type LeaveTypeWithCount = Prisma.LeaveTypeGetPayload<{
  include: typeof LEAVE_TYPE_INCLUDE;
}>;

const DEFAULT_PROBATION_DAYS = 20;

@Injectable()
export class LeaveTypesService {
  private readonly logger = new Logger(LeaveTypesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly payslipSync?: PayslipSyncService,
  ) {}

  async getSettings(): Promise<LeaveTypesSettingsResponse> {
    const [rows, company] = await Promise.all([
      this.prisma.leaveType.findMany({
        include: LEAVE_TYPE_INCLUDE,
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.ensureCompanySetting(),
    ]);

    return {
      items: rows.map((row) => this.serialize(row)),
      defaultProbationDays:
        typeof company.defaultProbationDays === 'number'
          ? company.defaultProbationDays
          : DEFAULT_PROBATION_DAYS,
      updatedAt: company.updatedAt.toISOString(),
    };
  }

  async create(
    dto: CreateLeaveTypeDto,
    ctx: AuditContext,
  ): Promise<LeaveTypeAdminDto> {
    const name = this.normalizeNameOrThrow(dto.name);
    await this.assertNameUnique(name);

    const description = this.normalizeDescription(dto.description);
    const agg = await this.prisma.leaveType.aggregate({
      _max: { sortOrder: true },
    });
    const sortOrder =
      agg._max.sortOrder === null || agg._max.sortOrder === undefined
        ? 0
        : agg._max.sortOrder + 1;

    let created: LeaveTypeWithCount;
    try {
      created = await this.prisma.leaveType.create({
        data: {
          name,
          defaultQuota: dto.defaultQuota ?? 0,
          requiresDoc: dto.requiresDoc ?? false,
          isPaid: dto.isPaid ?? true,
          isActive: dto.isActive ?? true,
          sortOrder,
          description: description ?? null,
        },
        include: LEAVE_TYPE_INCLUDE,
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Loại nghỉ phép này đã tồn tại');
      }
      throw error;
    }

    const serialized = this.serialize(created);
    await this.audit.record({
      action: 'CREATE',
      entity: 'LeaveType',
      entityId: serialized.id,
      after: this.auditSnapshot(serialized),
      ctx,
    });
    return serialized;
  }

  async update(
    id: string,
    dto: UpdateLeaveTypeDto,
    ctx: AuditContext,
  ): Promise<LeaveTypeAdminDto> {
    const existing = await this.prisma.leaveType.findUnique({
      where: { id },
      include: LEAVE_TYPE_INCLUDE,
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy loại nghỉ phép');
    }

    let nextName: string | undefined;
    if (dto.name !== undefined) {
      nextName = this.normalizeNameOrThrow(dto.name);
      await this.assertNameUnique(nextName, id);
    }

    const nextDescription =
      dto.description !== undefined
        ? (this.normalizeDescription(dto.description) ?? null)
        : undefined;

    const patch: Prisma.LeaveTypeUpdateInput = {};
    if (nextName !== undefined && nextName !== existing.name) {
      patch.name = nextName;
    }
    if (
      dto.defaultQuota !== undefined &&
      dto.defaultQuota !== existing.defaultQuota
    ) {
      patch.defaultQuota = dto.defaultQuota;
    }
    if (
      dto.requiresDoc !== undefined &&
      dto.requiresDoc !== existing.requiresDoc
    ) {
      patch.requiresDoc = dto.requiresDoc;
    }
    if (dto.isPaid !== undefined && dto.isPaid !== existing.isPaid) {
      patch.isPaid = dto.isPaid;
    }
    if (dto.isActive !== undefined && dto.isActive !== existing.isActive) {
      patch.isActive = dto.isActive;
    }
    if (
      nextDescription !== undefined &&
      nextDescription !== (existing.description ?? null)
    ) {
      patch.description = nextDescription;
    }

    if (Object.keys(patch).length === 0) {
      return this.serialize(existing);
    }

    const isPaidChanged = patch.isPaid !== undefined;
    let updated: LeaveTypeWithCount;
    try {
      updated = await this.prisma.leaveType.update({
        where: { id },
        data: patch,
        include: LEAVE_TYPE_INCLUDE,
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Loại nghỉ phép này đã tồn tại');
      }
      throw error;
    }

    const before = this.auditSnapshot(this.serialize(existing));
    const serialized = this.serialize(updated);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'LeaveType',
      entityId: serialized.id,
      before,
      after: this.auditSnapshot(serialized),
      ctx,
    });

    if (isPaidChanged && this.payslipSync && existing._count.requests > 0) {
      try {
        await this.payslipSync.markAllDraftsDirty('leave-type-paid:update');
      } catch (error) {
        this.logger.warn(
          `LeaveTypesService payslip sync failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return serialized;
  }

  async toggle(
    id: string,
    dto: ToggleLeaveTypeDto,
    ctx: AuditContext,
  ): Promise<LeaveTypeAdminDto> {
    const existing = await this.prisma.leaveType.findUnique({
      where: { id },
      include: LEAVE_TYPE_INCLUDE,
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy loại nghỉ phép');
    }

    const targetIsActive =
      dto.isActive !== undefined ? dto.isActive : !existing.isActive;
    if (targetIsActive === existing.isActive) {
      return this.serialize(existing);
    }

    const updated = await this.prisma.leaveType.update({
      where: { id },
      data: { isActive: targetIsActive },
      include: LEAVE_TYPE_INCLUDE,
    });

    const before = this.auditSnapshot(this.serialize(existing));
    const serialized = this.serialize(updated);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'LeaveType',
      entityId: serialized.id,
      before,
      after: this.auditSnapshot(serialized),
      ctx,
    });
    return serialized;
  }

  async reorder(
    dto: ReorderLeaveTypesDto,
    ctx: AuditContext,
  ): Promise<ReorderLeaveTypesResponse> {
    const requestedIds = dto.orderedIds.map((item) => item.trim()).filter(Boolean);
    if (requestedIds.length === 0) {
      throw new BadRequestException('Danh sách sắp xếp không được để trống');
    }
    const uniqueIds = new Set(requestedIds);
    if (uniqueIds.size !== requestedIds.length) {
      throw new BadRequestException('Danh sách sắp xếp chứa ID loại nghỉ phép trùng lặp');
    }

    const existing = await this.prisma.leaveType.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, sortOrder: true },
    });
    const existingMap = new Map(existing.map((row) => [row.id, row]));
    const missing = requestedIds.filter((id) => !existingMap.has(id));
    if (missing.length > 0) {
      throw new NotFoundException('Không tìm thấy một hoặc nhiều loại nghỉ phép');
    }

    const finalOrderedIds = [
      ...requestedIds,
      ...existing
        .filter((row) => !uniqueIds.has(row.id))
        .map((row) => row.id),
    ];

    const beforeOrder = existing.map((row) => ({
      id: row.id,
      name: row.name,
      sortOrder: row.sortOrder,
    }));

    const changed = finalOrderedIds.some(
      (id, index) => existingMap.get(id)?.sortOrder !== index,
    );

    if (changed) {
      await this.prisma.$transaction(async (tx) => {
        for (let index = 0; index < finalOrderedIds.length; index += 1) {
          const id = finalOrderedIds[index];
          await tx.leaveType.update({
            where: { id },
            data: { sortOrder: index },
          });
        }
      });
    }

    const rows = await this.prisma.leaveType.findMany({
      include: LEAVE_TYPE_INCLUDE,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    const items = rows.map((row) => this.serialize(row));

    if (changed) {
      await this.audit.record({
        action: 'UPDATE',
        entity: 'LeaveTypeOrder',
        entityId: 'default',
        before: { items: beforeOrder },
        after: {
          items: items.map((item) => ({
            id: item.id,
            name: item.name,
            sortOrder: item.sortOrder,
          })),
        },
        ctx,
      });
    }

    return { items };
  }

  async remove(id: string, ctx: AuditContext): Promise<DeleteLeaveTypeResponse> {
    const existing = await this.prisma.leaveType.findUnique({
      where: { id },
      include: LEAVE_TYPE_INCLUDE,
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy loại nghỉ phép');
    }

    const usageCount = existing._count.requests + existing._count.balances;
    const beforeSnapshot = this.auditSnapshot(this.serialize(existing));

    if (usageCount === 0) {
      await this.prisma.leaveType.delete({ where: { id } });
      await this.audit.record({
        action: 'DELETE',
        entity: 'LeaveType',
        entityId: id,
        before: beforeSnapshot,
        ctx,
      });
      return {
        id,
        deleted: true,
        deactivated: false,
        mode: 'HARD_DELETE',
        usageCount: 0,
      };
    }

    let current = existing;
    if (existing.isActive) {
      current = await this.prisma.leaveType.update({
        where: { id },
        data: { isActive: false },
        include: LEAVE_TYPE_INCLUDE,
      });
      const serialized = this.serialize(current);
      await this.audit.record({
        action: 'UPDATE',
        entity: 'LeaveType',
        entityId: id,
        before: beforeSnapshot,
        after: {
          ...this.auditSnapshot(serialized),
          softHiddenOnDelete: true,
          usageCount,
        },
        ctx,
      });
      return {
        id,
        deleted: false,
        deactivated: true,
        mode: 'SOFT_HIDE',
        usageCount,
        item: serialized,
      };
    }

    return {
      id,
      deleted: false,
      deactivated: true,
      mode: 'SOFT_HIDE',
      usageCount,
      item: this.serialize(current),
    };
  }

  async updateProbationPolicy(
    dto: UpdateProbationPolicyDto,
    ctx: AuditContext,
  ): Promise<ProbationPolicyResponse> {
    const existing = await this.ensureCompanySetting();
    const prevDays =
      typeof existing.defaultProbationDays === 'number'
        ? existing.defaultProbationDays
        : DEFAULT_PROBATION_DAYS;
    const nextDays = dto.defaultProbationDays;

    if (prevDays === nextDays) {
      return {
        defaultProbationDays: prevDays,
        updatedAt: existing.updatedAt.toISOString(),
      };
    }

    const updated = await this.prisma.companySetting.update({
      where: { id: 'default' },
      data: { defaultProbationDays: nextDays },
      select: { defaultProbationDays: true, updatedAt: true },
    });

    await this.audit.record({
      action: 'UPDATE',
      entity: 'HrProbationSettings',
      entityId: 'default',
      before: { defaultProbationDays: prevDays },
      after: { defaultProbationDays: updated.defaultProbationDays },
      ctx,
    });

    return {
      defaultProbationDays: updated.defaultProbationDays,
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  // ---- helpers ----

  private async ensureCompanySetting() {
    return this.prisma.companySetting.upsert({
      where: { id: 'default' },
      update: {},
      create: { id: 'default' },
      select: {
        id: true,
        defaultProbationDays: true,
        updatedAt: true,
      },
    });
  }

  private normalizeNameOrThrow(raw: string): string {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (trimmed.length === 0) {
      throw new BadRequestException('Tên loại nghỉ phép không được để trống');
    }
    if (trimmed.length > 100) {
      throw new BadRequestException('Tên loại nghỉ phép tối đa 100 ký tự');
    }
    return trimmed;
  }

  private normalizeDescription(
    raw: string | null | undefined,
  ): string | null | undefined {
    if (raw === undefined) return undefined;
    if (raw === null) return null;
    const trimmed = raw.trim();
    if (trimmed.length === 0) return null;
    if (trimmed.length > 250) {
      throw new BadRequestException('Mô tả loại nghỉ phép tối đa 250 ký tự');
    }
    return trimmed;
  }

  private async assertNameUnique(name: string, excludeId?: string): Promise<void> {
    const clash = await this.prisma.leaveType.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (clash) {
      throw new ConflictException('Loại nghỉ phép này đã tồn tại');
    }
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    );
  }

  private serialize(row: LeaveTypeWithCount): LeaveTypeAdminDto {
    const usageCount =
      (row._count?.requests ?? 0) + (row._count?.balances ?? 0);
    return {
      id: row.id,
      name: row.name,
      defaultQuota: row.defaultQuota,
      requiresDoc: row.requiresDoc,
      isPaid: row.isPaid,
      isActive: row.isActive,
      sortOrder: row.sortOrder,
      description: row.description ?? null,
      usageCount,
      updatedAt:
        row.updatedAt instanceof Date
          ? row.updatedAt.toISOString()
          : new Date().toISOString(),
    };
  }

  private auditSnapshot(item: LeaveTypeAdminDto) {
    return {
      id: item.id,
      name: item.name,
      defaultQuota: item.defaultQuota,
      requiresDoc: item.requiresDoc,
      isPaid: item.isPaid,
      isActive: item.isActive,
      sortOrder: item.sortOrder,
      description: item.description,
    };
  }
}
