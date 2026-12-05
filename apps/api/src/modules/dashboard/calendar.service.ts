import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';

export type CalendarEventType = 'deadline' | 'leave' | 'milestone' | 'holiday';

export interface CalendarEvent {
  date: string; // YYYY-MM-DD
  type: CalendarEventType;
  title: string;
  detail?: string;
}

@Injectable()
export class CalendarService {
  constructor(private readonly prisma: PrismaService) {}

  private iso(d: Date) {
    return new Date(d).toISOString().slice(0, 10);
  }

  /** Aggregate company-wide calendar events within [from, to]. */
  async events(fromStr?: string, toStr?: string): Promise<CalendarEvent[]> {
    const now = new Date();
    const from = fromStr
      ? new Date(fromStr)
      : new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const to = toStr
      ? new Date(toStr)
      : new Date(now.getFullYear(), now.getMonth() + 2, 0);

    const [tasks, milestones, leaves, holidays] = await Promise.all([
      this.prisma.task.findMany({
        where: { dueDate: { gte: from, lte: to } },
        select: {
          id: true,
          title: true,
          dueDate: true,
          status: true,
          project: { select: { name: true } },
        },
      }),
      this.prisma.milestone.findMany({
        where: { dueDate: { gte: from, lte: to } },
        select: {
          id: true,
          title: true,
          dueDate: true,
          project: { select: { name: true } },
        },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          status: 'APPROVED',
          startDate: { lte: to },
          endDate: { gte: from },
        },
        select: {
          id: true,
          startDate: true,
          endDate: true,
          employee: { select: { fullName: true } },
          leaveType: { select: { name: true } },
        },
      }),
      this.prisma.companyHoliday?.findMany
        ? this.prisma.companyHoliday.findMany({
            where: {
              isActive: true,
              date: { gte: from, lte: to },
            },
            orderBy: [{ date: 'asc' }],
            select: {
              date: true,
              name: true,
              bonusPercent: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const events: CalendarEvent[] = [];

    for (const t of tasks) {
      if (t.dueDate) {
        events.push({
          date: this.iso(t.dueDate),
          type: 'deadline',
          title: t.title,
          detail: `Hạn công việc${t.project ? ` · ${t.project.name}` : ''} (${t.status})`,
        });
      }
    }

    for (const m of milestones) {
      if (m.dueDate) {
        events.push({
          date: this.iso(m.dueDate),
          type: 'milestone',
          title: m.title,
          detail: `Milestone${m.project ? ` · ${m.project.name}` : ''}`,
        });
      }
    }

    // Expand each approved leave across its days within range.
    for (const l of leaves) {
      const start = new Date(
        Math.max(new Date(l.startDate).getTime(), from.getTime()),
      );
      const end = new Date(
        Math.min(new Date(l.endDate).getTime(), to.getTime()),
      );
      for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
        events.push({
          date: this.iso(d),
          type: 'leave',
          title: `${l.employee.fullName} — ${l.leaveType.name}`,
          detail: `Nghỉ phép ${this.iso(l.startDate)} – ${this.iso(l.endDate)}`,
        });
      }
    }

    // Holidays loaded dynamically from company_holidays.
    for (const h of holidays) {
      const bonusPercent = Number(h.bonusPercent ?? 0);
      events.push({
        date: this.iso(h.date),
        type: 'holiday',
        title: h.name,
        detail:
          bonusPercent > 0
            ? `Ngày nghỉ lễ · Thưởng +${bonusPercent}% lương CB`
            : 'Ngày nghỉ lễ',
      });
    }

    return events.sort((a, b) => a.date.localeCompare(b.date));
  }
}
