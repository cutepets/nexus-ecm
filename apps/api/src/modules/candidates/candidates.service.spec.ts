import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import { CandidatesService } from './candidates.service';
import { CandidateQueryDto } from './dto/candidate.dto';

function setup(total = 45) {
  const candidate = {
    findMany: vi.fn().mockResolvedValue([{ id: 'c1', photoKey: null }]),
    count: vi.fn().mockResolvedValue(total),
  };
  const service = new CandidatesService({ candidate } as never, {} as never, {} as never);
  return { service, candidate };
}

describe('CandidatesService.list', () => {
  it('returns the first 20 rows and the total by default', async () => {
    const { service, candidate } = setup();
    const result = await service.list(plainToInstance(CandidateQueryDto, {}));

    expect(result).toMatchObject({ total: 45, page: 1, pageSize: 20, totalPages: 3 });
    expect(candidate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {},
        skip: 0,
        take: 20,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      }),
    );
  });

  it('searches, sorts and pages in the database with the same filter for the total', async () => {
    const { service, candidate } = setup();
    await service.list(
      plainToInstance(CandidateQueryDto, {
        page: '3',
        pageSize: '10',
        search: ' Lan ',
        sortBy: 'fullName',
        sortOrder: 'asc',
      }),
    );

    const call = candidate.findMany.mock.lastCall![0];
    expect(call).toMatchObject({
      skip: 20,
      take: 10,
      orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
    });
    expect(call.where.OR).toContainEqual({ fullName: { contains: 'Lan', mode: 'insensitive' } });
    expect(candidate.count).toHaveBeenCalledWith({ where: call.where });
  });

  it('rejects oversized pages and unknown sort fields', () => {
    const errors = validateSync(
      plainToInstance(CandidateQueryDto, { pageSize: '500', page: '0', sortBy: 'photoKey' }),
    );
    expect(errors.map((error) => error.property).sort()).toEqual(['page', 'pageSize', 'sortBy']);
  });
});
