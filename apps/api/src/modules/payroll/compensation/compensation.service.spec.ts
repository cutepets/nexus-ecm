import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@nexus/database';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AuditService } from '../../../core/audit/audit.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { CompensationService } from './compensation.service';
import { CreateCompensationDto, UpdateCompensationDto } from './dto/compensation.dto';

type StoredCompensation = {
  id: string;
  employeeId: string;
  effectiveFrom: Date;
  hourlyRate: Prisma.Decimal;
  hoursPerWorkUnit: Prisma.Decimal;
  seniorityAllowance: Prisma.Decimal;
  responsibilityAllowance: Prisma.Decimal;
  salesBonusRate: Prisma.Decimal;
  spaBonusRate: Prisma.Decimal;
  socialInsuranceApplies: boolean;
  socialInsuranceSalary: Prisma.Decimal;
  note: string | null;
  createdBy: string | null;
  createdAt: Date;
};

function makeInMemoryHarness(options?: {
  employees?: Array<{ id: string; employeeNo: string; fullName: string; deletedAt?: Date | null }>;
  defaultHoursPerWorkUnit?: number;
  initialCompensations?: StoredCompensation[];
}) {
  const employees = options?.employees ?? [
    { id: 'emp-demo-1', employeeNo: 'DEMO-001', fullName: 'Nhân viên mẫu 01', deletedAt: null },
    { id: 'emp-demo-2', employeeNo: 'DEMO-002', fullName: 'Nhân viên mẫu 02', deletedAt: null },
  ];
  const store: StoredCompensation[] = [...(options?.initialCompensations ?? [])];
  let seq = store.length;

  const withEmployee = (row: StoredCompensation) => {
    const emp = employees.find((e) => e.id === row.employeeId);
    return {
      ...row,
      employee: emp
        ? { id: emp.id, employeeNo: emp.employeeNo, fullName: emp.fullName }
        : undefined,
    };
  };

  const prisma = {
    employee: {
      findFirst: jest.fn(async ({ where }: { where: { id: string; deletedAt: null } }) => {
        const found = employees.find((e) => e.id === where.id && !e.deletedAt);
        return found ? { id: found.id } : null;
      }),
    },
    payrollSettings: {
      findUnique: jest.fn(async () =>
        options?.defaultHoursPerWorkUnit !== undefined
          ? { defaultHoursPerWorkUnit: new Prisma.Decimal(options.defaultHoursPerWorkUnit) }
          : null,
      ),
    },
    employeeCompensation: {
      findMany: jest.fn(async ({ where }: { where?: { employeeId?: string } } = {}) => {
        return store
          .filter((row) => (!where?.employeeId ? true : row.employeeId === where.employeeId))
          .sort(
            (a, b) =>
              b.effectiveFrom.getTime() - a.effectiveFrom.getTime() ||
              b.createdAt.getTime() - a.createdAt.getTime(),
          )
          .map(withEmployee);
      }),
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: {
            id?: string;
            employeeId_effectiveFrom?: { employeeId: string; effectiveFrom: Date };
          };
        }) => {
          let found: StoredCompensation | undefined;
          if (where.id) {
            found = store.find((row) => row.id === where.id);
          } else if (where.employeeId_effectiveFrom) {
            const key = where.employeeId_effectiveFrom;
            found = store.find(
              (row) =>
                row.employeeId === key.employeeId &&
                row.effectiveFrom.getTime() === key.effectiveFrom.getTime(),
            );
          }
          return found ? withEmployee(found) : null;
        },
      ),
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { employeeId: string; effectiveFrom: { lte: Date } };
        }) => {
          const matches = store
            .filter(
              (row) =>
                row.employeeId === where.employeeId &&
                row.effectiveFrom.getTime() <= where.effectiveFrom.lte.getTime(),
            )
            .sort(
              (a, b) =>
                b.effectiveFrom.getTime() - a.effectiveFrom.getTime() ||
                b.createdAt.getTime() - a.createdAt.getTime(),
            );
          return matches[0] ? withEmployee(matches[0]) : null;
        },
      ),
      create: jest.fn(async ({ data }: { data: Omit<StoredCompensation, 'id' | 'createdAt'> }) => {
        seq += 1;
        const row: StoredCompensation = {
          id: `comp-${seq}`,
          ...data,
          createdAt: new Date(`2026-12-04T00:00:0${seq}.000Z`),
        };
        store.push(row);
        return withEmployee(row);
      }),
      update: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<Omit<StoredCompensation, 'id' | 'employeeId' | 'createdAt'>>;
        }) => {
          const idx = store.findIndex((row) => row.id === where.id);
          if (idx === -1) throw new Error('Not found');
          store[idx] = { ...store[idx], ...data };
          return withEmployee(store[idx]);
        },
      ),
    },
  };

  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new CompensationService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
  );
  return { service, prisma, audit, store };
}

describe('CompensationService', () => {
  describe('effective-dated resolution', () => {
    it('returns the record with greatest effectiveFrom <= target date and null before the first record', async () => {
      const { service } = makeInMemoryHarness();
      const ctx = { actorId: 'user-hr-1' };

      await service.create(
        {
          employeeId: 'emp-demo-1',
          effectiveFrom: '2026-01-01',
          hourlyRate: 30000,
          seniorityAllowance: 200000,
          responsibilityAllowance: 0,
          salesBonusRate: 1.5,
          spaBonusRate: 3,
          socialInsuranceApplies: false,
          note: 'Mức lương đầu năm',
        },
        ctx,
      );
      await service.create(
        {
          employeeId: 'emp-demo-1',
          effectiveFrom: '2026-06-01',
          hourlyRate: 35000,
          hoursPerWorkUnit: 6,
          seniorityAllowance: 500000,
          responsibilityAllowance: 300000,
          salesBonusRate: 2.5,
          spaBonusRate: 5,
          socialInsuranceApplies: true,
          socialInsuranceSalary: 5500000,
          note: 'Điều chỉnh giữa năm',
        },
        ctx,
      );
      await service.create(
        {
          employeeId: 'emp-demo-1',
          effectiveFrom: '2026-12-01',
          hourlyRate: 42000,
          salesBonusRate: 3,
          spaBonusRate: 7.5,
          socialInsuranceApplies: true,
        },
        ctx,
      );

      // Before first record -> null
      const beforeFirst = await service.getEffective('emp-demo-1', '2025-12-31');
      expect(beforeFirst).toEqual({
        employeeId: 'emp-demo-1',
        date: '2025-12-31',
        compensation: null,
      });

      // Between Jan 1 and Jun 1 -> Jan 1
      const inMay = await service.getEffective('emp-demo-1', '2026-05-31');
      expect(inMay.compensation?.effectiveFrom).toBe('2026-01-01');
      expect(inMay.compensation?.hourlyRate).toBe(30000);
      expect(inMay.compensation?.hoursPerWorkUnit).toBe(5);
      expect(inMay.compensation?.socialInsuranceSalary).toBe(0);

      // Exact boundary match -> Jun 1
      const onJune1 = await service.getEffective('emp-demo-1', '2026-06-01');
      expect(onJune1.compensation?.effectiveFrom).toBe('2026-06-01');
      expect(onJune1.compensation?.hourlyRate).toBe(35000);
      expect(onJune1.compensation?.hoursPerWorkUnit).toBe(6);
      expect(onJune1.compensation?.socialInsuranceSalary).toBe(5500000);

      // Between Jun 1 and Dec 1 -> Jun 1
      const inNovember = await service.getEffective('emp-demo-1', '2026-11-30');
      expect(inNovember.compensation?.effectiveFrom).toBe('2026-06-01');

      // On or after Dec 1 -> Dec 1
      const inDecember = await service.getEffective('emp-demo-1', '2026-12-15');
      expect(inDecember.compensation?.effectiveFrom).toBe('2026-12-01');
      expect(inDecember.compensation?.hourlyRate).toBe(42000);
    });

    it('defaults hoursPerWorkUnit to PayrollSettings.defaultHoursPerWorkUnit when omitted', async () => {
      const { service } = makeInMemoryHarness({ defaultHoursPerWorkUnit: 8 });
      const created = await service.create(
        {
          employeeId: 'emp-demo-1',
          effectiveFrom: '2026-12-01',
          hourlyRate: 40000,
        },
        { actorId: 'user-admin' },
      );

      expect(created.hoursPerWorkUnit).toBe(8);
    });

    it('throws NotFoundException when looking up effective compensation for an unknown employee', async () => {
      const { service } = makeInMemoryHarness();
      await expect(service.getEffective('emp-missing', '2026-12-01')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('lists compensations filtered by employeeId in descending effectiveFrom order', async () => {
      const { service } = makeInMemoryHarness();
      await service.create(
        { employeeId: 'emp-demo-1', effectiveFrom: '2026-01-01', hourlyRate: 30000 },
        { actorId: 'u1' },
      );
      await service.create(
        { employeeId: 'emp-demo-2', effectiveFrom: '2026-02-01', hourlyRate: 32000 },
        { actorId: 'u1' },
      );
      await service.create(
        { employeeId: 'emp-demo-1', effectiveFrom: '2026-07-01', hourlyRate: 38000 },
        { actorId: 'u1' },
      );

      const emp1List = await service.list('emp-demo-1');
      expect(emp1List).toHaveLength(2);
      expect(emp1List.map((r) => r.effectiveFrom)).toEqual(['2026-07-01', '2026-01-01']);

      const all = await service.list();
      expect(all).toHaveLength(3);
    });
  });

  describe('validation and uniqueness', () => {
    it('rejects duplicate (employeeId, effectiveFrom) with ConflictException', async () => {
      const { service, audit } = makeInMemoryHarness();
      await service.create(
        { employeeId: 'emp-demo-1', effectiveFrom: '2026-12-01', hourlyRate: 45000 },
        { actorId: 'user-hr' },
      );

      await expect(
        service.create(
          { employeeId: 'emp-demo-1', effectiveFrom: '2026-12-01', hourlyRate: 50000 },
          { actorId: 'user-hr' },
        ),
      ).rejects.toThrow(ConflictException);

      // Only the successful creation was audited
      expect(audit.record).toHaveBeenCalledTimes(1);
    });

    it('maps Prisma P2002 race condition to ConflictException', async () => {
      const { service, prisma } = makeInMemoryHarness();
      prisma.employeeCompensation.create.mockRejectedValueOnce({ code: 'P2002' });

      await expect(
        service.create(
          { employeeId: 'emp-demo-1', effectiveFrom: '2026-12-01', hourlyRate: 45000 },
          { actorId: 'user-hr' },
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects negative money values and out-of-range rates (0-100)', async () => {
      const { service, audit } = makeInMemoryHarness();
      const ctx = { actorId: 'user-hr' };

      await expect(
        service.create(
          { employeeId: 'emp-demo-1', effectiveFrom: '2026-12-01', hourlyRate: -1 },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create(
          {
            employeeId: 'emp-demo-1',
            effectiveFrom: '2026-12-01',
            hourlyRate: 30000,
            seniorityAllowance: -100,
          },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create(
          {
            employeeId: 'emp-demo-1',
            effectiveFrom: '2026-12-01',
            hourlyRate: 30000,
            responsibilityAllowance: -50,
          },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create(
          {
            employeeId: 'emp-demo-1',
            effectiveFrom: '2026-12-01',
            hourlyRate: 30000,
            socialInsuranceSalary: -1,
          },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create(
          {
            employeeId: 'emp-demo-1',
            effectiveFrom: '2026-12-01',
            hourlyRate: 30000,
            salesBonusRate: 100.01,
          },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create(
          {
            employeeId: 'emp-demo-1',
            effectiveFrom: '2026-12-01',
            hourlyRate: 30000,
            spaBonusRate: -0.5,
          },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create(
          {
            employeeId: 'emp-demo-1',
            effectiveFrom: '2026-12-01',
            hourlyRate: 30000,
            hoursPerWorkUnit: 0,
          },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create(
          {
            employeeId: 'emp-demo-1',
            effectiveFrom: '2026-02-31',
            hourlyRate: 30000,
          },
          ctx,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(audit.record).not.toHaveBeenCalled();
    });

    it('accepts boundary values (0 money, 0 and 100 rates)', async () => {
      const { service } = makeInMemoryHarness();
      const created = await service.create(
        {
          employeeId: 'emp-demo-1',
          effectiveFrom: '2026-12-01',
          hourlyRate: 0,
          seniorityAllowance: 0,
          responsibilityAllowance: 0,
          salesBonusRate: 0,
          spaBonusRate: 100,
        },
        { actorId: 'user-hr' },
      );

      expect(created.hourlyRate).toBe(0);
      expect(created.salesBonusRate).toBe(0);
      expect(created.spaBonusRate).toBe(100);
    });

    it('validates CreateCompensationDto and UpdateCompensationDto via class-validator', async () => {
      const invalidCreate = plainToInstance(CreateCompensationDto, {
        employeeId: 'emp-demo-1',
        effectiveFrom: '12/01/2026',
        hourlyRate: -5000,
        salesBonusRate: 150,
        spaBonusRate: -1,
        hoursPerWorkUnit: 0,
        socialInsuranceSalary: -100,
      });
      const createErrors = await validate(invalidCreate);
      const invalidProps = createErrors.map((err) => err.property);
      expect(invalidProps).toEqual(
        expect.arrayContaining([
          'effectiveFrom',
          'hourlyRate',
          'salesBonusRate',
          'spaBonusRate',
          'hoursPerWorkUnit',
          'socialInsuranceSalary',
        ]),
      );

      const invalidUpdate = plainToInstance(UpdateCompensationDto, {
        socialInsuranceSalary: -1,
      });
      expect((await validate(invalidUpdate)).map((err) => err.property)).toContain(
        'socialInsuranceSalary',
      );

      const validUpdate = plainToInstance(UpdateCompensationDto, {
        hourlyRate: 52000,
        salesBonusRate: 5.5,
        spaBonusRate: 10,
        socialInsuranceSalary: 5500000,
      });
      expect(await validate(validUpdate)).toHaveLength(0);
    });
  });

  describe('audit logging on create and update', () => {
    it('records CREATE audit log with actor, IP, user-agent, and after snapshot', async () => {
      const { service, audit } = makeInMemoryHarness();
      const ctx = { actorId: 'user-hr-1', ip: '127.0.0.1', ua: 'jest-agent' };

      const created = await service.create(
        {
          employeeId: 'emp-demo-1',
          effectiveFrom: '2026-12-01',
          hourlyRate: 45000,
          seniorityAllowance: 500000,
          responsibilityAllowance: 300000,
          salesBonusRate: 2,
          spaBonusRate: 5,
          socialInsuranceApplies: true,
          socialInsuranceSalary: 5500000,
          note: 'Hồ sơ thử nghiệm',
        },
        ctx,
      );

      expect(audit.record).toHaveBeenCalledWith({
        action: 'CREATE',
        entity: 'EmployeeCompensation',
        entityId: created.id,
        after: expect.objectContaining({
          id: created.id,
          employeeId: 'emp-demo-1',
          effectiveFrom: '2026-12-01',
          hourlyRate: 45000,
          hoursPerWorkUnit: 5,
          seniorityAllowance: 500000,
          responsibilityAllowance: 300000,
          salesBonusRate: 2,
          spaBonusRate: 5,
          socialInsuranceApplies: true,
          socialInsuranceSalary: 5500000,
          createdBy: 'user-hr-1',
        }),
        ctx,
      });
    });

    it('records UPDATE audit log with before/after snapshots and rejects colliding effectiveFrom', async () => {
      const { service, audit } = makeInMemoryHarness();
      const ctx = { actorId: 'user-hr-2', ip: '10.0.0.2', ua: 'jest' };

      const first = await service.create(
        { employeeId: 'emp-demo-1', effectiveFrom: '2026-01-01', hourlyRate: 30000 },
        ctx,
      );
      await service.create(
        { employeeId: 'emp-demo-1', effectiveFrom: '2026-06-01', hourlyRate: 35000 },
        ctx,
      );

      await expect(
        service.update(first.id, { effectiveFrom: '2026-06-01' }, ctx),
      ).rejects.toThrow(ConflictException);

      const updated = await service.update(
        first.id,
        {
          hourlyRate: 32500,
          spaBonusRate: 4.5,
          socialInsuranceApplies: true,
          socialInsuranceSalary: 5200000,
          note: 'Cập nhật thử nghiệm',
        },
        ctx,
      );

      expect(updated.hourlyRate).toBe(32500);
      expect(updated.spaBonusRate).toBe(4.5);
      expect(updated.socialInsuranceSalary).toBe(5200000);
      expect(audit.record).toHaveBeenLastCalledWith({
        action: 'UPDATE',
        entity: 'EmployeeCompensation',
        entityId: first.id,
        before: expect.objectContaining({
          hourlyRate: 30000,
          spaBonusRate: 0,
          socialInsuranceSalary: 0,
        }),
        after: expect.objectContaining({
          hourlyRate: 32500,
          spaBonusRate: 4.5,
          socialInsuranceSalary: 5200000,
        }),
        ctx,
      });
    });
  });
});
