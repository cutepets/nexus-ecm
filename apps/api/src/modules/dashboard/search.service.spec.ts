import { PrismaService } from '../../core/prisma/prisma.service';
import { SearchService } from './search.service';

describe('SearchService', () => {
  it('returns Vietnamese dashboard routes for employees, projects, tasks, and documents', async () => {
    const prisma = {
      employee: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'emp-1', fullName: 'Nguyễn Văn An', employeeNo: 'NV001' },
        ]),
      },
      project: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'proj-1', name: 'Dự án Alpha', code: 'PRJ-01' },
        ]),
      },
      task: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'task-1', title: 'Kiểm tra thiết kế' },
        ]),
      },
      document: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'doc-1', title: 'Quy trình vận hành' },
        ]),
      },
    };

    const service = new SearchService(prisma as unknown as PrismaService);
    const hits = await service.search('an');

    expect(hits).toEqual([
      {
        type: 'employee',
        id: 'emp-1',
        title: 'Nguyễn Văn An',
        subtitle: 'NV001',
        href: '/dashboard/nhan-vien/emp-1',
      },
      {
        type: 'project',
        id: 'proj-1',
        title: 'Dự án Alpha',
        subtitle: 'PRJ-01',
        href: '/dashboard/du-an/proj-1',
      },
      {
        type: 'task',
        id: 'task-1',
        title: 'Kiểm tra thiết kế',
        href: '/dashboard/cong-viec/task-1',
      },
      {
        type: 'document',
        id: 'doc-1',
        title: 'Quy trình vận hành',
        href: '/dashboard/tai-lieu',
      },
    ]);
  });

  it('returns an empty array when query is shorter than 2 characters', async () => {
    const prisma = {
      employee: { findMany: jest.fn() },
      project: { findMany: jest.fn() },
      task: { findMany: jest.fn() },
      document: { findMany: jest.fn() },
    };

    const service = new SearchService(prisma as unknown as PrismaService);
    expect(await service.search('a')).toEqual([]);
    expect(prisma.employee.findMany).not.toHaveBeenCalled();
  });
});
