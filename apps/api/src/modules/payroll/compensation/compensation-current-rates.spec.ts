import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import type { RequestUser } from '../../../common/decorators/current-user.decorator';
import { CompensationController } from './compensation.controller';
import { CompensationService } from './compensation.service';
import { CurrentRatesQueryDto } from './dto/compensation.dto';

function user(scope: 'ALL' | 'BRANCH' | 'SELF') {
  return {
    id: 'u1',
    employeeId: 'e1',
    roles: [],
    permissions: ['payroll:read'],
    permissionScopes: { 'payroll:read': scope },
  } as unknown as RequestUser;
}

describe('GET /payroll/compensations/current-rates', () => {
  it('reads only the current rate of the requested employees', async () => {
    const findMany = vi.fn().mockResolvedValue([{ employeeId: 'e1', hourlyRate: '45000' }]);
    const service = new CompensationService(
      {
        employeeCompensation: { findMany },
        companySetting: { findUnique: vi.fn().mockResolvedValue(null) },
      } as never,
      {} as never,
    );
    const query = plainToInstance(CurrentRatesQueryDto, { employeeIds: 'e1, e2' });

    const rates = await new CompensationController(service).currentRates(query, user('ALL'));

    expect(rates).toEqual([{ employeeId: 'e1', hourlyRate: 45000 }]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { employeeId: { in: ['e1', 'e2'] }, effectiveFrom: { lte: expect.any(Date) } },
        distinct: ['employeeId'],
      }),
    );
  });

  it('refuses callers without company-wide payroll scope', () => {
    const currentRates = vi.fn();
    const controller = new CompensationController({ currentRates } as never);
    for (const scope of ['BRANCH', 'SELF'] as const) {
      expect(() => controller.currentRates({ employeeIds: ['e1'] }, user(scope))).toThrow(
        ForbiddenException,
      );
    }
    expect(currentRates).not.toHaveBeenCalled();
  });

  it('requires between 1 and 100 employee IDs', () => {
    const invalid = (employeeIds: string) =>
      validateSync(plainToInstance(CurrentRatesQueryDto, { employeeIds })).length > 0;
    expect(invalid('')).toBe(true);
    expect(invalid(Array.from({ length: 101 }, (_, i) => `e${i}`).join(','))).toBe(true);
    expect(invalid('e1,e2')).toBe(false);
  });
});
