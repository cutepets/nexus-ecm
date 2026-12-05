import { PrismaService } from '../../core/prisma/prisma.service';
import { CalendarService } from './calendar.service';

describe('CalendarService', () => {
  it('renders approved leave events with Vietnamese leave type names and detail', async () => {
    const prisma = {
      task: { findMany: jest.fn().mockResolvedValue([]) },
      milestone: { findMany: jest.fn().mockResolvedValue([]) },
      leaveRequest: {
        findMany: jest.fn().mockResolvedValue([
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
});
