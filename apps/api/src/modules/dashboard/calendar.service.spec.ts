import { vi } from 'vitest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CalendarService } from './calendar.service';

describe('CalendarService', () => {
  it('renders approved leave events with Vietnamese leave type names and detail', async () => {
    const prisma = {
      task: { findMany: vi.fn().mockResolvedValue([]) },
      milestone: { findMany: vi.fn().mockResolvedValue([]) },
      leaveRequest: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'lr-1',
            startDate: new Date('2026-12-10T00:00:00.000Z'),
            endDate: new Date('2026-12-11T00:00:00.000Z'),
            employee: { fullName: 'Trần Thị B' },
            leaveType: { name: 'Nghỉ phép năm' },
          },
        ]),
      },
    };

    const service = new CalendarService(prisma as unknown as PrismaService);
    const events = await service.events('2026-12-01', '2026-12-15');
    const leaveEvents = events.filter((event) => event.type === 'leave');

    expect(leaveEvents).toEqual([
      {
        date: '2026-12-10',
        type: 'leave',
        title: 'Trần Thị B — Nghỉ phép năm',
        detail: 'Nghỉ phép 2026-12-10 – 2026-12-11',
      },
      {
        date: '2026-12-11',
        type: 'leave',
        title: 'Trần Thị B — Nghỉ phép năm',
        detail: 'Nghỉ phép 2026-12-10 – 2026-12-11',
      },
    ]);
  });

  it('renders Vietnamese holidays from company_holidays with bonus percent and task deadlines', async () => {
    const prisma = {
      task: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 't-1',
            title: 'Chốt báo cáo tháng',
            dueDate: new Date('2026-09-01T00:00:00.000Z'),
            status: 'IN_PROGRESS',
            project: { name: 'Vận hành' },
          },
        ]),
      },
      milestone: { findMany: vi.fn().mockResolvedValue([]) },
      leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
      companyHoliday: {
        findMany: vi.fn().mockResolvedValue([
          {
            date: new Date('2026-09-02T00:00:00.000Z'),
            name: 'Ngày Quốc khánh',
            bonusPercent: 200,
          },
        ]),
      },
    };

    const service = new CalendarService(prisma as unknown as PrismaService);
    const events = await service.events('2026-09-01', '2026-09-05');

    expect(events).toEqual([
      {
        date: '2026-09-01',
        type: 'deadline',
        title: 'Chốt báo cáo tháng',
        detail: 'Hạn công việc · Vận hành (IN_PROGRESS)',
      },
      {
        date: '2026-09-02',
        type: 'holiday',
        title: 'Ngày Quốc khánh',
        detail: 'Ngày nghỉ lễ · Thưởng +200% lương CB',
      },
    ]);
  });
});
