import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService, AuditContext } from '../../core/audit/audit.service';
import { PayslipSyncService } from '../payroll/payslips/payslip-sync.service';
import {
  AssignEmployeeScheduleDto,
  ReorderSchedulesDto,
  UpsertEmployeeScheduleOverrideDto,
  UpsertScheduleDto,
} from './dto/schedule.dto';
import { ScheduleResolverService } from './schedule-resolver.service';
import { invalidateEffectiveAttendanceCache } from './effective-attendance.resolver';

@Injectable()
export class SchedulesService {
  private readonly logger = new Logger(SchedulesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly resolver: ScheduleResolverService,
    @Optional() private readonly payslipSync?: PayslipSyncService,
  ) {}

  list() {
    return this.prisma.workSchedule.findMany({
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async create(dto: UpsertScheduleDto, ctx: AuditContext) {
    this.validateSplitShift(dto);
    const last = await this.prisma.workSchedule.aggregate({ _max: { displayOrder: true } });
    const schedule = await this.prisma.workSchedule.create({
      data: { ...dto, displayOrder: dto.displayOrder ?? (last._max.displayOrder ?? -1) + 1 },
    });
    await this.audit.record({
      action: 'CREATE',
      entity: 'WorkSchedule',
      entityId: schedule.id,
      after: schedule,
      ctx,
    });
    invalidateEffectiveAttendanceCache();
    return schedule;
  }

  async update(id: string, dto: UpsertScheduleDto, ctx: AuditContext) {
    const before = await this.prisma.workSchedule.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Không tìm thấy ca làm');
    this.validateSplitShift(dto);
    const schedule = await this.prisma.workSchedule.update({
      where: { id },
      data: dto,
    });
    await this.audit.record({
      action: 'UPDATE',
      entity: 'WorkSchedule',
      entityId: id,
      before,
      after: schedule,
      ctx,
    });
    const affectedEmployeeIds = await this.findEmployeeIdsUsingSchedule(id);
    invalidateEffectiveAttendanceCache(
      affectedEmployeeIds.length > 0 ? { employeeIds: affectedEmployeeIds } : undefined,
    );
    if (affectedEmployeeIds.length > 0) {
      await this.safeMarkDraftsForEmployees(affectedEmployeeIds, 'schedules:update');
    }
    return schedule;
  }

  async remove(id: string, ctx: AuditContext) {
    const schedule = await this.prisma.workSchedule.findUnique({
      where: { id },
    });
    if (!schedule) throw new NotFoundException('Không tìm thấy ca làm');
    const affectedEmployeeIds = await this.prisma.$transaction(async (tx) => {
      const [
        overrides,
        assignments,
        dailySchedules,
        manualAttendances,
        correctionReqs,
        exceptionReqs,
      ] = await Promise.all([
        tx.employeeScheduleOverride.findMany({
          where: { workScheduleId: id },
          select: { employeeId: true },
          distinct: ['employeeId'],
        }),
        tx.employeeWorkScheduleAssignment.findMany({
          where: { workScheduleId: id },
          select: { employeeId: true },
          distinct: ['employeeId'],
        }),
        tx.employeeDailySchedule.findMany({
          where: { workScheduleId: id },
          select: { employeeId: true },
          distinct: ['employeeId'],
        }),
        tx.attendance.findMany({
          where: { manualWorkScheduleId: id },
          select: { employeeId: true },
          distinct: ['employeeId'],
        }),
        typeof tx.attendanceCorrectionRequest?.findMany === 'function'
          ? tx.attendanceCorrectionRequest.findMany({
              where: { workScheduleId: id, status: 'APPROVED' },
              select: { employeeId: true },
              distinct: ['employeeId'],
            })
          : Promise.resolve([]),
        typeof tx.attendanceExceptionRequest?.findMany === 'function'
          ? tx.attendanceExceptionRequest.findMany({
              where: { workScheduleId: id, status: 'APPROVED' },
              select: { employeeId: true },
              distinct: ['employeeId'],
            })
          : Promise.resolve([]),
      ]);
      await tx.employeeScheduleOverride.deleteMany({ where: { workScheduleId: id } });
      await tx.employeeWorkScheduleAssignment.deleteMany({ where: { workScheduleId: id } });
      await tx.employeeDailySchedule.deleteMany({ where: { workScheduleId: id } });
      await tx.workSchedule.delete({ where: { id } });
      return [
        ...new Set([
          ...overrides.map((item) => item.employeeId),
          ...assignments.map((item) => item.employeeId),
          ...dailySchedules.map((item) => item.employeeId),
          ...manualAttendances.map((item) => item.employeeId),
          ...correctionReqs.map((item) => item.employeeId),
          ...exceptionReqs.map((item) => item.employeeId),
        ]),
      ];
    });
    await this.audit.record({
      action: 'DELETE',
      entity: 'WorkSchedule',
      entityId: id,
      before: schedule,
      ctx,
    });
    invalidateEffectiveAttendanceCache(
      affectedEmployeeIds.length > 0 ? { employeeIds: affectedEmployeeIds } : undefined,
    );
    if (affectedEmployeeIds.length > 0) {
      await this.safeMarkDraftsForEmployees(affectedEmployeeIds, 'schedules:remove');
    }
    return { success: true };
  }

  async reorder(dto: ReorderSchedulesDto, ctx: AuditContext) {
    const existing = await this.prisma.workSchedule.findMany({ select: { id: true } });
    const existingIds = new Set(existing.map((schedule) => schedule.id));
    if (
      dto.scheduleIds.length !== existing.length ||
      dto.scheduleIds.some((id) => !existingIds.has(id))
    )
      throw new BadRequestException('Danh sách sắp xếp ca không hợp lệ');
    await this.prisma.$transaction(
      dto.scheduleIds.map((id, displayOrder) =>
        this.prisma.workSchedule.update({ where: { id }, data: { displayOrder } }),
      ),
    );
    await this.audit.record({
      action: 'UPDATE',
      entity: 'WorkScheduleOrder',
      entityId: 'all',
      after: dto.scheduleIds,
      ctx,
    });
    return this.list();
  }

  async listAssignments(employeeId?: string) {
    return this.prisma.employeeWorkScheduleAssignment.findMany({
      where: employeeId ? { employeeId } : undefined,
      include: {
        employee: { select: { id: true, employeeNo: true, fullName: true } },
        workSchedule: true,
      },
      orderBy: [{ effectiveFrom: 'desc' }, { priority: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async assignEmployee(dto: AssignEmployeeScheduleDto, ctx: AuditContext) {
    const effectiveFrom = this.dateOnly(dto.effectiveFrom);
    const effectiveTo = dto.effectiveTo ? this.dateOnly(dto.effectiveTo) : null;
    if (effectiveTo && effectiveTo < effectiveFrom) {
      throw new BadRequestException('Ngày kết thúc phải từ ngày bắt đầu trở đi');
    }

    const [employee, schedule] = await Promise.all([
      this.prisma.employee.findFirst({
        where: { id: dto.employeeId, deletedAt: null },
        select: { id: true },
      }),
      this.prisma.workSchedule.findUnique({
        where: { id: dto.workScheduleId },
        select: { id: true },
      }),
    ]);
    if (!employee) throw new NotFoundException('Không tìm thấy nhân viên');
    if (!schedule) throw new NotFoundException('Không tìm thấy ca làm');

    const weekdays = [...new Set(dto.weekdays ?? [])].sort((a, b) => a - b);
    const existing = await this.prisma.employeeWorkScheduleAssignment.findMany({
      where: {
        employeeId: dto.employeeId,
        effectiveFrom: {
          lte: effectiveTo ?? new Date('9999-12-31T00:00:00.000Z'),
        },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: effectiveFrom } }],
      },
      select: { id: true, weekdays: true },
    });
    if (existing.some((assignment) => this.weekdaysOverlap(weekdays, assignment.weekdays))) {
      throw new BadRequestException('Nhân viên đã có ca trùng ngày hiệu lực và ngày trong tuần');
    }

    const assignment = await this.prisma.employeeWorkScheduleAssignment.create({
      data: {
        employeeId: dto.employeeId,
        workScheduleId: dto.workScheduleId,
        effectiveFrom,
        effectiveTo,
        weekdays,
        priority: dto.priority ?? 0,
        note: dto.note,
      },
      include: {
        employee: { select: { id: true, employeeNo: true, fullName: true } },
        workSchedule: true,
      },
    });
    await this.audit.record({
      action: 'CREATE',
      entity: 'EmployeeWorkScheduleAssignment',
      entityId: assignment.id,
      after: assignment,
      ctx,
    });
    invalidateEffectiveAttendanceCache({ employeeIds: [dto.employeeId] });
    await this.safeMarkAssignmentRange(
      dto.employeeId,
      effectiveFrom,
      effectiveTo,
      'schedules:assign-employee',
    );
    return assignment;
  }

  async removeAssignment(id: string, ctx: AuditContext) {
    const assignment = await this.prisma.employeeWorkScheduleAssignment.findUnique({
      where: { id },
      include: {
        employee: { select: { id: true, employeeNo: true, fullName: true } },
        workSchedule: true,
      },
    });
    if (!assignment) throw new NotFoundException('Không tìm thấy phân công ca làm');
    await this.prisma.employeeWorkScheduleAssignment.delete({ where: { id } });
    await this.audit.record({
      action: 'DELETE',
      entity: 'EmployeeWorkScheduleAssignment',
      entityId: id,
      before: assignment,
      ctx,
    });
    invalidateEffectiveAttendanceCache({ employeeIds: [assignment.employeeId] });
    await this.safeMarkAssignmentRange(
      assignment.employeeId,
      assignment.effectiveFrom,
      assignment.effectiveTo,
      'schedules:remove-assignment',
    );
    return { success: true };
  }

  async listOverrides(employeeId?: string, workDate?: string) {
    return this.prisma.employeeScheduleOverride.findMany({
      where: {
        ...(employeeId ? { employeeId } : {}),
        ...(workDate ? { workDate: this.dateOnly(workDate) } : {}),
      },
      include: {
        employee: { select: { id: true, employeeNo: true, fullName: true } },
        workSchedule: true,
      },
      orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async setOverride(dto: UpsertEmployeeScheduleOverrideDto, ctx: AuditContext) {
    const workDate = this.dateOnly(dto.workDate);
    const [employee, schedule] = await Promise.all([
      this.prisma.employee.findFirst({
        where: { id: dto.employeeId, deletedAt: null },
        select: { id: true },
      }),
      this.prisma.workSchedule.findUnique({
        where: { id: dto.workScheduleId },
        select: { id: true },
      }),
    ]);
    if (!employee) throw new NotFoundException('Không tìm thấy nhân viên');
    if (!schedule) throw new NotFoundException('Không tìm thấy ca làm');
    const before = await this.prisma.employeeScheduleOverride.findUnique({
      where: { employeeId_workDate: { employeeId: dto.employeeId, workDate } },
    });
    const override = await this.prisma.employeeScheduleOverride.upsert({
      where: { employeeId_workDate: { employeeId: dto.employeeId, workDate } },
      create: {
        employeeId: dto.employeeId,
        workDate,
        workScheduleId: dto.workScheduleId,
        note: dto.note,
        createdById: ctx.actorId,
      },
      update: { workScheduleId: dto.workScheduleId, note: dto.note, createdById: ctx.actorId },
      include: {
        employee: { select: { id: true, employeeNo: true, fullName: true } },
        workSchedule: true,
      },
    });
    await this.audit.record({
      action: before ? 'UPDATE' : 'CREATE',
      entity: 'EmployeeScheduleOverride',
      entityId: override.id,
      before: before ?? undefined,
      after: override,
      ctx,
    });
    invalidateEffectiveAttendanceCache({
      employeeIds: [dto.employeeId],
      dates: [dto.workDate.slice(0, 10)],
    });
    await this.safeMarkNeedsRecalc(
      [dto.employeeId],
      [dto.workDate.slice(0, 7)],
      'schedules:set-override',
    );
    return override;
  }

  async removeOverride(id: string, ctx: AuditContext) {
    const override = await this.prisma.employeeScheduleOverride.findUnique({ where: { id } });
    if (!override) throw new NotFoundException('Không tìm thấy lịch ghi đè theo ngày');
    await this.prisma.employeeScheduleOverride.delete({ where: { id } });
    await this.audit.record({
      action: 'DELETE',
      entity: 'EmployeeScheduleOverride',
      entityId: id,
      before: override,
      ctx,
    });
    invalidateEffectiveAttendanceCache({
      employeeIds: [override.employeeId],
      dates: [override.workDate.toISOString().slice(0, 10)],
    });
    if (this.payslipSync) {
      await this.safeMarkNeedsRecalc(
        [override.employeeId],
        [this.payslipSync.payrollMonthFromDate(override.workDate)],
        'schedules:remove-override',
      );
    }
    return { success: true };
  }

  resolve(employeeId: string, workDate: string) {
    return this.resolver.resolve(employeeId, this.dateOnly(workDate));
  }

  private validateSplitShift(dto: UpsertScheduleDto) {
    const hasSecondStart = Boolean(dto.secondStartTime);
    const hasSecondEnd = Boolean(dto.secondEndTime);
    if (hasSecondStart !== hasSecondEnd)
      throw new BadRequestException('Ca gãy cần đủ giờ bắt đầu và kết thúc của ca thứ hai');
    if (!hasSecondStart || !dto.secondStartTime || !dto.secondEndTime) return;
    if (dto.secondStartTime <= dto.endTime)
      throw new BadRequestException('Ca thứ hai phải bắt đầu sau khi ca thứ nhất kết thúc');
    if (dto.secondEndTime <= dto.secondStartTime)
      throw new BadRequestException('Giờ kết thúc ca thứ hai phải sau giờ bắt đầu');
  }

  private dateOnly(value: string) {
    return new Date(`${value}T00:00:00.000Z`);
  }

  private weekdaysOverlap(left: number[], right: number[]) {
    if (left.length === 0 || right.length === 0) return true;
    return left.some((day) => right.includes(day));
  }

  private async findEmployeeIdsUsingSchedule(workScheduleId: string): Promise<string[]> {
    if (!this.payslipSync) return [];
    try {
      const [overrides, assignments, dailySchedules, manualAttendances] = await Promise.all([
        this.prisma.employeeScheduleOverride.findMany({
          where: { workScheduleId },
          select: { employeeId: true },
          distinct: ['employeeId'],
        }),
        this.prisma.employeeWorkScheduleAssignment.findMany({
          where: { workScheduleId },
          select: { employeeId: true },
          distinct: ['employeeId'],
        }),
        this.prisma.employeeDailySchedule.findMany({
          where: { workScheduleId },
          select: { employeeId: true },
          distinct: ['employeeId'],
        }),
        this.prisma.attendance.findMany({
          where: { manualWorkScheduleId: workScheduleId },
          select: { employeeId: true },
          distinct: ['employeeId'],
        }),
      ]);
      return [
        ...new Set([
          ...overrides.map((item) => item.employeeId),
          ...assignments.map((item) => item.employeeId),
          ...dailySchedules.map((item) => item.employeeId),
          ...manualAttendances.map((item) => item.employeeId),
        ]),
      ];
    } catch (error) {
      this.logger.warn(
        `SchedulesService failed to look up employees for schedule "${workScheduleId}": ${error instanceof Error ? error.message : String(error)}`,
      );
      return [];
    }
  }

  private async safeMarkNeedsRecalc(
    employeeIds: string[],
    payrollMonths: string[],
    reason: string,
  ): Promise<void> {
    if (!this.payslipSync || employeeIds.length === 0 || payrollMonths.length === 0) return;
    try {
      await this.payslipSync.markNeedsRecalc(employeeIds, payrollMonths, reason);
    } catch (error) {
      this.logger.warn(
        `SchedulesService payslip sync failed (${reason}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async safeMarkDraftsForEmployees(employeeIds: string[], reason: string): Promise<void> {
    if (!this.payslipSync || employeeIds.length === 0) return;
    try {
      await this.payslipSync.markDraftsForEmployees(employeeIds, reason);
    } catch (error) {
      this.logger.warn(
        `SchedulesService payslip sync failed (${reason}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async safeMarkAssignmentRange(
    employeeId: string,
    effectiveFrom: Date,
    effectiveTo: Date | null,
    reason: string,
  ): Promise<void> {
    if (!this.payslipSync) return;
    try {
      if (effectiveTo) {
        await this.payslipSync.markNeedsRecalc(
          [employeeId],
          this.payslipSync.payrollMonthsInRange(effectiveFrom, effectiveTo),
          reason,
        );
      } else {
        await this.payslipSync.markDraftsFromMonth(
          [employeeId],
          this.payslipSync.payrollMonthFromDate(effectiveFrom),
          reason,
        );
      }
    } catch (error) {
      this.logger.warn(
        `SchedulesService payslip sync failed (${reason}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
