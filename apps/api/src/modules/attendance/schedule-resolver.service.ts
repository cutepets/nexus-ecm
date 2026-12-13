import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';

export type ResolvedWorkSchedule = {
  workSchedule: {
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    secondStartTime: string | null;
    secondEndTime: string | null;
  };
  source: 'ROSTER' | 'OVERRIDE' | 'ASSIGNMENT';
  overrideId?: string;
  assignmentId?: string;
};

export type ScheduleResolveOptions = {
  /**
   * When true, if a WorkRosterMonth has already been generated for `workDate`'s
   * calendar month, do NOT fall back to `EmployeeWorkScheduleAssignment` when a
   * day has no `EmployeeDailySchedule` row (e.g. manager deleted a Sat/Sun shift).
   * Defaults to false to keep 100% backwards compatibility for existing callers.
   */
  respectGeneratedRosterMonth?: boolean;
};

@Injectable()
export class ScheduleResolverService {
  constructor(private readonly prisma: PrismaService) {}

  /** Resolve the saved daily roster first, then legacy overrides/assignments. */
  async resolve(
    employeeId: string,
    workDate: Date,
    options?: ScheduleResolveOptions,
  ): Promise<ResolvedWorkSchedule | null> {
    const day = this.dateOnly(workDate);
    const roster = await this.prisma.employeeDailySchedule.findUnique({
      where: { employeeId_workDate: { employeeId, workDate: day } },
      include: {
        workSchedule: true,
        segments: { orderBy: { sequence: 'asc' }, select: { startTime: true, endTime: true } },
      },
    });
    if (roster) {
      const segments = roster.segments;
      return {
        workSchedule: {
          ...roster.workSchedule,
          name: roster.scheduleName,
          startTime: segments[0]?.startTime ?? roster.workSchedule.startTime,
          endTime: segments[0]?.endTime ?? roster.workSchedule.endTime,
          secondStartTime: segments[1]?.startTime ?? null,
          secondEndTime: segments[1]?.endTime ?? null,
        },
        source: 'ROSTER',
      };
    }
    const override = await this.prisma.employeeScheduleOverride.findUnique({
      where: { employeeId_workDate: { employeeId, workDate: day } },
      include: { workSchedule: true },
    });
    if (override)
      return {
        workSchedule: override.workSchedule,
        source: 'OVERRIDE',
        overrideId: override.id,
      };

    if (
      options?.respectGeneratedRosterMonth &&
      typeof this.prisma.workRosterMonth?.findUnique === 'function'
    ) {
      const monthStart = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1));
      const rosterMonth = await this.prisma.workRosterMonth.findUnique({
        where: { monthStart },
        select: { id: true },
      });
      if (rosterMonth) {
        return null;
      }
    }

    const assignment = await this.prisma.employeeWorkScheduleAssignment.findFirst({
      where: {
        employeeId,
        effectiveFrom: { lte: day },
        AND: [
          { OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }] },
          { OR: [{ weekdays: { isEmpty: true } }, { weekdays: { has: day.getUTCDay() } }] },
        ],
      },
      include: { workSchedule: true },
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
    });
    return assignment
      ? {
          workSchedule: assignment.workSchedule,
          source: 'ASSIGNMENT',
          assignmentId: assignment.id,
        }
      : null;
  }

  private dateOnly(value: Date) {
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  }
}
