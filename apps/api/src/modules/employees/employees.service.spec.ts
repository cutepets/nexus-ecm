import { vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { EmployeesService } from './employees.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CreateEmployeeDto, UpdateEmployeeDto } from './dto/employee.dto';
import {
  DEFAULT_PASSWORD_POLICY,
  PasswordPolicyConfig,
  validatePasswordAgainstPolicy,
} from '../security/password-policy.validator';

const historyDelegates = [
  'attendance',
  'leaveRequest',
  'jobHistory',
  'salaryHistory',
  'employmentHistory',
  'employeeDocument',
  'faceProfile',
  'attendanceCorrectionRequest',
  'timesheetEntry',
  'integrationKpiEvent',
  'projectMember',
  'taskAssignee',
  'taskComment',
  'leaveApproval',
  'auditLog',
] as const;

function createService(attendanceCount = 0) {
  const prisma: Record<string, unknown> = {
    employee: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ id: 'emp-1', fullName: 'Demo Employee', userId: null }),
    },
  };
  for (const delegate of historyDelegates) {
    prisma[delegate] = {
      count: vi.fn().mockResolvedValue(delegate === 'attendance' ? attendanceCount : 0),
    };
  }
  return new EmployeesService(
    prisma as unknown as PrismaService,
    {} as never,
    { record: vi.fn() } as never,
    {} as never,
  );
}

describe('EmployeesService.getDeletionEligibility', () => {
  it('allows permanent deletion only when every protected history count is zero', async () => {
    const result = await createService().getDeletionEligibility('emp-1');

    expect(result).toMatchObject({ employeeId: 'emp-1', canDelete: true, total: 0 });
  });

  it('blocks deletion when attendance history exists', async () => {
    const result = await createService(1).getDeletionEligibility('emp-1');

    expect(result).toMatchObject({ canDelete: false, total: 1, history: { attendance: 1 } });
  });
});

describe('EmployeesService officialDate lifecycle', () => {
  function makeLifecycleHarness(
    existingEmployee?: {
      id: string;
      employeeNo: string;
      userId: string | null;
      workStatus: 'PROBATION' | 'PERMANENT';
      joinDate: Date;
      probationDays: number;
      officialDate: Date | null;
    },
    passwordPolicy?: PasswordPolicyConfig,
  ) {
    const current = existingEmployee ?? {
      id: 'emp-1',
      employeeNo: 'NV0001',
      userId: 'user-1',
      workStatus: 'PROBATION' as const,
      joinDate: new Date('2026-11-01T00:00:00.000Z'),
      probationDays: 20,
      officialDate: null as Date | null,
    };

    const tx = {
      employee: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'emp-created',
          ...data,
        })),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          ...current,
          ...data,
        })),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'user-created' }),
        update: vi.fn().mockResolvedValue({ id: 'user-1' }),
      },
      refreshToken: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      branch: {
        findFirst: vi.fn().mockResolvedValue({ id: 'branch-1' }),
        findMany: vi.fn().mockResolvedValue([{ id: 'branch-1', name: 'Chi nhánh A' }]),
        count: vi.fn().mockResolvedValue(1),
      },
      employeeBranchAssignment: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      employeeWorkScheduleAssignment: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        create: vi.fn().mockResolvedValue({}),
      },
      employmentHistory: {
        create: vi.fn().mockResolvedValue({ id: 'hist-1' }),
      },
      employeeCompensation: {
        create: vi.fn().mockResolvedValue({ id: 'comp-1' }),
      },
      payrollSettings: {
        findUnique: vi.fn().mockResolvedValue({ defaultHoursPerWorkUnit: 5 }),
      },
    };

    const prisma = {
      employee: {
        findFirst: vi.fn().mockResolvedValue({
          ...current,
          basicSalary: null,
          spaBonusPercent: null,
          employmentType: 'FULL_TIME',
          jobTitle: 'Nhân viên',
          positionId: null,
          departmentId: null,
          primaryBranchId: 'branch-1',
          photoUrl: null,
          identityCode: null,
          emergencyContactPhone: null,
          taxCode: null,
          salaryBankName: null,
          salaryBankAccount: null,
        }),
        findMany: vi.fn().mockResolvedValue([current]),
      },
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    };

    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    const roleAssignments = { syncEmployee: vi.fn().mockResolvedValue(undefined) };
    const securityPolicy = passwordPolicy
      ? { getPasswordPolicyRaw: vi.fn().mockResolvedValue(passwordPolicy) }
      : undefined;
    const service = new EmployeesService(
      prisma as unknown as PrismaService,
      {} as never,
      audit as never,
      roleAssignments as never,
      undefined,
      undefined,
      securityPolicy as never,
    );

    return { service, prisma, tx, audit };
  }

  it('validates officialDate on CreateEmployeeDto and UpdateEmployeeDto', async () => {
    const invalidCreate = plainToInstance(CreateEmployeeDto, {
      fullName: 'Nguyen Van A',
      email: 'a@example.com',
      username: 'nguyenvana',
      primaryBranchId: 'branch-1',
      joinDate: '2026-11-01',
      officialDate: 'not-a-date',
    });
    expect((await validate(invalidCreate)).map((e) => e.property)).toContain('officialDate');

    const validUpdate = plainToInstance(UpdateEmployeeDto, {
      officialDate: '2026-11-21',
    });
    expect(await validate(validUpdate)).toHaveLength(0);

    const clearedUpdate = plainToInstance(UpdateEmployeeDto, {
      officialDate: '',
    });
    expect(clearedUpdate.officialDate).toBeNull();
    expect(await validate(clearedUpdate)).toHaveLength(0);
  });

  it('sets officialDate on create: null for PROBATION, joinDate for PERMANENT, or explicit value', async () => {
    const baseDto: CreateEmployeeDto = {
      fullName: 'Nguyen Van A',
      email: 'a@example.com',
      username: 'nguyenvana',
      primaryBranchId: 'branch-1',
      joinDate: '2026-11-01',
    };

    const h1 = makeLifecycleHarness();
    await h1.service.create({ ...baseDto, workStatus: 'PROBATION' }, { actorId: 'admin-1' });
    expect(h1.tx.employee.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ officialDate: null }),
      }),
    );

    const h2 = makeLifecycleHarness();
    await h2.service.create({ ...baseDto, workStatus: 'PERMANENT' }, { actorId: 'admin-1' });
    expect(h2.tx.employee.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          officialDate: new Date('2026-11-01T00:00:00.000Z'),
        }),
      }),
    );

    const h3 = makeLifecycleHarness();
    await h3.service.create(
      { ...baseDto, workStatus: 'PERMANENT', officialDate: '2026-11-15' },
      { actorId: 'admin-1' },
    );
    expect(h3.tx.employee.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          officialDate: new Date('2026-11-15T00:00:00.000Z'),
        }),
      }),
    );

    const h4 = makeLifecycleHarness();
    await expect(
      h4.service.create({ ...baseDto, officialDate: '2026-02-31' }, { actorId: 'admin-1' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('emits employee.updated inside the create transaction (D2, also covers Excel import)', async () => {
    const h = makeLifecycleHarness();
    const integrations = { emitWebhookEvent: vi.fn().mockResolvedValue(undefined) };
    const service = new EmployeesService(
      h.prisma as unknown as PrismaService,
      {} as never,
      h.audit as never,
      { syncEmployee: vi.fn().mockResolvedValue(undefined) } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      integrations as never,
    );
    await service.create(
      {
        fullName: 'Nguyen Van A',
        email: 'a@example.com',
        username: 'nguyenvana',
        primaryBranchId: 'branch-1',
        joinDate: '2026-11-01',
        workStatus: 'PROBATION',
      },
      { actorId: 'admin-1' },
    );
    expect(integrations.emitWebhookEvent).toHaveBeenCalledTimes(1);
    expect(integrations.emitWebhookEvent).toHaveBeenCalledWith(
      'employee.updated',
      expect.objectContaining({
        employeeId: 'emp-created',
        fullName: 'Nguyen Van A',
        workStatus: 'PROBATION',
        previousWorkStatus: null,
        deletedAt: null,
        updatedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      }),
      h.tx,
    );
  });

  it('auto-populates officialDate on update when transitioning PROBATION -> PERMANENT', async () => {
    const h1 = makeLifecycleHarness();
    await h1.service.update(
      'emp-1',
      {
        workStatus: 'PERMANENT',
        effectiveDate: '2026-11-25',
        changeReason: 'Chuyển chính thức sau thử việc',
      },
      { actorId: 'hr-1' },
    );
    expect(h1.tx.employee.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          workStatus: 'PERMANENT',
          officialDate: new Date('2026-11-25T00:00:00.000Z'),
        }),
      }),
    );

    // Explicit officialDate takes priority over effectiveDate
    const h2 = makeLifecycleHarness();
    await h2.service.update(
      'emp-1',
      {
        workStatus: 'PERMANENT',
        effectiveDate: '2026-11-25',
        officialDate: '2026-11-21',
        changeReason: 'Chuyển chính thức sớm',
      },
      { actorId: 'hr-1' },
    );
    expect(h2.tx.employee.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          workStatus: 'PERMANENT',
          officialDate: new Date('2026-11-21T00:00:00.000Z'),
        }),
      }),
    );

    // Direct edit of officialDate without workStatus change does not require changeReason
    const h3 = makeLifecycleHarness({
      id: 'emp-1',
      employeeNo: 'NV0001',
      userId: 'user-1',
      workStatus: 'PERMANENT',
      joinDate: new Date('2026-11-01T00:00:00.000Z'),
      probationDays: 20,
      officialDate: new Date('2026-11-21T00:00:00.000Z'),
    });
    await h3.service.update('emp-1', { officialDate: '2026-11-18' }, { actorId: 'hr-1' });
    expect(h3.tx.employee.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          officialDate: new Date('2026-11-18T00:00:00.000Z'),
        }),
      }),
    );
  });

  it('sets officialDate = joinDate + probationDays in promoteCompletedProbation', async () => {
    const h = makeLifecycleHarness({
      id: 'emp-prob-1',
      employeeNo: 'NV0010',
      userId: 'user-10',
      workStatus: 'PROBATION',
      joinDate: new Date('2026-11-01T00:00:00.000Z'),
      probationDays: 20,
      officialDate: null,
    });

    await (
      h.service as unknown as { promoteCompletedProbation: () => Promise<void> }
    ).promoteCompletedProbation();

    expect(h.tx.employee.updateMany).toHaveBeenCalledWith({
      where: { id: 'emp-prob-1', workStatus: 'PROBATION', deletedAt: null },
      data: {
        workStatus: 'PERMANENT',
        officialDate: new Date('2026-11-21T00:00:00.000Z'),
      },
    });
    expect(h.tx.employmentHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          employeeId: 'emp-prob-1',
          effectiveDate: new Date('2026-11-21T00:00:00.000Z'),
          changeType: 'WORK_STATUS',
        }),
      }),
    );
  });

  it('never sets officialDate or Chuyển chính thức history when creating a PROBATION employee', async () => {
    const baseDto: CreateEmployeeDto = {
      fullName: 'Vu Phuong Mai',
      email: 'mai@example.com',
      username: 'vpmai',
      primaryBranchId: 'branch-1',
      joinDate: '2026-12-05',
      probationDays: 20,
      workStatus: 'PROBATION',
    };

    const h1 = makeLifecycleHarness();
    await h1.service.create(baseDto, { actorId: 'admin-1' });
    expect(h1.tx.employee.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ workStatus: 'PROBATION', officialDate: null }),
      }),
    );
    expect(h1.tx.employmentHistory.create).toHaveBeenCalledTimes(1);
    expect(h1.tx.employmentHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ changeType: 'INITIAL_HIRE' }),
      }),
    );

    // Even if an explicit officialDate is passed alongside PROBATION, create() keeps officialDate null
    const h2 = makeLifecycleHarness();
    await h2.service.create({ ...baseDto, officialDate: '2026-12-05' }, { actorId: 'admin-1' });
    expect(h2.tx.employee.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ workStatus: 'PROBATION', officialDate: null }),
      }),
    );
    expect(h2.tx.employmentHistory.create).toHaveBeenCalledTimes(1);
    expect(h2.tx.employmentHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ changeType: 'INITIAL_HIRE' }),
      }),
    );
  });

  it('generates a policy-compliant fallback initial password when dto.password is omitted', async () => {
    const strictPolicy: PasswordPolicyConfig = {
      ...DEFAULT_PASSWORD_POLICY,
      minLength: 10,
      requireUppercase: true,
      requireLowercase: true,
      requireNumbers: true,
      requireSpecialChars: true,
      forceChangeOnFirstLogin: false,
    };
    const h = makeLifecycleHarness(undefined, strictPolicy);
    await h.service.create(
      {
        fullName: 'Excel Imported',
        email: 'excel@example.com',
        username: 'exceluser',
        primaryBranchId: 'branch-1',
        joinDate: '2026-12-05',
        workStatus: 'PROBATION',
      },
      { actorId: 'admin-1' },
    );

    expect(h.tx.user.create).toHaveBeenCalledTimes(1);
    const createdUserData = h.tx.user.create.mock.calls[0][0].data as {
      passwordHash: string;
      mustChangePassword: boolean;
    };
    expect(createdUserData.mustChangePassword).toBe(true);
    const expectedFallback = 'Nv@1234567';
    expect(validatePasswordAgainstPolicy(expectedFallback, strictPolicy)).toEqual([]);
    await expect(argon2.verify(createdUserData.passwordHash, expectedFallback)).resolves.toBe(true);
  });

  it('creates an effective EmployeeCompensation record when initial compensation is provided on create', async () => {
    const h = makeLifecycleHarness();
    await h.service.create(
      {
        fullName: 'Nhân Viên Mới',
        email: 'nvmoi@example.com',
        username: 'nvmoi',
        primaryBranchId: 'branch-1',
        joinDate: '2026-12-06',
        workStatus: 'PROBATION',
        hourlyRate: 45000,
        hoursPerWorkUnit: 5,
        seniorityAllowance: 300000,
        responsibilityAllowance: 500000,
        salesBonusRate: 2,
        spaBonusRate: 10,
        socialInsuranceApplies: true,
        socialInsuranceSalary: 5500000,
      },
      { actorId: 'admin-1' },
      true,
    );

    expect(h.tx.employeeCompensation.create).toHaveBeenCalledTimes(1);
    const compArg = h.tx.employeeCompensation.create.mock.calls[0][0] as {
      data: Record<string, unknown>;
    };
    expect(compArg.data.employeeId).toBe('emp-created');
    expect(String(compArg.data.hourlyRate)).toBe('45000');
    expect(String(compArg.data.hoursPerWorkUnit)).toBe('5');
    expect(String(compArg.data.seniorityAllowance)).toBe('300000');
    expect(String(compArg.data.responsibilityAllowance)).toBe('500000');
    expect(String(compArg.data.salesBonusRate)).toBe('2');
    expect(String(compArg.data.spaBonusRate)).toBe('10');
    expect(compArg.data.socialInsuranceApplies).toBe(true);
    expect(String(compArg.data.socialInsuranceSalary)).toBe('5500000');
  });

  it('uses faceProfile sampleImageUrl as temporary avatar when employee has no avatar and prioritizes real avatar when present', async () => {
    const storage = {
      objectExists: vi.fn(async () => true),
      presignedDownload: vi.fn(async (key: string) => `https://signed.local/${key}`),
    };
    const prisma = {
      $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
      employee: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'emp-no-avatar',
            employeeNo: 'NV01',
            fullName: 'Chưa Có Avatar',
            photoUrl: null,
            user: { avatarCropUrl: null, avatarPortraitUrl: null, avatarUrl: null },
            faceProfiles: [{ sampleImageUrl: 'employees/emp-no-avatar/face/sample.jpg' }],
          },
          {
            id: 'emp-has-avatar',
            employeeNo: 'NV02',
            fullName: 'Đã Có Avatar',
            photoUrl: 'avatars/user-2/real.jpg',
            user: { avatarCropUrl: null, avatarPortraitUrl: null, avatarUrl: null },
            faceProfiles: [{ sampleImageUrl: 'employees/emp-has-avatar/face/sample.jpg' }],
          },
        ]),
        count: vi.fn().mockResolvedValue(2),
      },
    };
    const service = new EmployeesService(
      prisma as unknown as PrismaService,
      storage as never,
      { record: vi.fn() } as never,
      {} as never,
    );

    const listed = await service.list({});
    expect(listed.items[0].photoUrl).toBe(
      'https://signed.local/employees/emp-no-avatar/face/sample.jpg',
    );
    expect(listed.items[1].photoUrl).toBe('https://signed.local/avatars/user-2/real.jpg');
    expect((listed.items[0] as Record<string, unknown>).faceProfiles).toBeUndefined();
  });

  it('sắp xếp thêm theo id để trang sau không lặp hoặc sót nhân viên trùng giá trị', async () => {
    const prisma = {
      $transaction: vi.fn(async (operations: Promise<unknown>[]) => Promise.all(operations)),
      employee: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(45),
      },
    };
    const service = new EmployeesService(
      prisma as unknown as PrismaService,
      {} as never,
      { record: vi.fn() } as never,
      {} as never,
    );

    const listed = await service.list({ page: 2, sortBy: 'joinDate', sortOrder: 'desc' });

    expect(prisma.employee.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ joinDate: 'desc' }, { id: 'asc' }],
        skip: 20,
        take: 20,
      }),
    );
    expect(listed).toMatchObject({ total: 45, page: 2, pageSize: 20 });
  });

  it('allows workScheduleId update when canManageScheduleAssignment = true while still blocking branchIds when canManageAssignments = false', async () => {
    const { service, tx } = makeLifecycleHarness();
    (tx as Record<string, unknown>).workSchedule = {
      findUnique: vi.fn().mockResolvedValue({
        id: 'sched-2',
        startTime: '13:00',
        endTime: '22:00',
        secondStartTime: null,
        secondEndTime: null,
      }),
      findMany: vi.fn().mockResolvedValue([{ id: 'sched-2', name: 'Ca chiều' }]),
    };

    await expect(
      service.update(
        'emp-1',
        {
          workScheduleId: 'sched-2',
          effectiveDate: '2026-12-08',
          changeReason: 'Đổi ca làm mặc định',
        },
        { actorId: 'u-mgr' },
        false,
        false,
        true,
      ),
    ).resolves.toBeDefined();

    await expect(
      service.update(
        'emp-1',
        {
          branchIds: ['branch-1'],
          effectiveDate: '2026-12-08',
          changeReason: 'Đổi chi nhánh',
        },
        { actorId: 'u-mgr' },
        false,
        false,
        true,
      ),
    ).rejects.toThrow('Cần quyền quản trị chi nhánh và ca làm để thay đổi phân công');
  });
});

describe('EmployeesService outbound webhook emission', () => {
  function makeWebhookHarness() {
    const updatedAt = new Date('2026-12-08T07:30:00.000Z');
    const current = {
      id: 'emp-wh-1',
      employeeNo: 'NV001',
      fullName: 'Hoàng Thị Anh Thư',
      userId: 'user-wh-1',
      workStatus: 'PERMANENT' as const,
      joinDate: new Date('2026-10-01T00:00:00.000Z'),
      probationDays: 20,
      officialDate: new Date('2026-10-21T00:00:00.000Z'),
      basicSalary: null,
      spaBonusPercent: null,
      employmentType: 'FULL_TIME',
      jobTitle: 'Nhân viên bán hàng',
      positionId: null,
      departmentId: null,
      primaryBranchId: 'br-kt202',
      photoUrl: null,
      identityCode: null,
      emergencyContactPhone: null,
      taxCode: null,
      salaryBankName: null,
      salaryBankAccount: null,
      updatedAt,
      deletedAt: null as Date | null,
      primaryBranch: { id: 'br-kt202', code: 'KT202', name: '202 Khâm Thiên', address: null },
    };

    const tx: Record<string, unknown> = {
      employee: {
        findFirst: vi.fn().mockResolvedValue(current),
        findUnique: vi.fn().mockResolvedValue(null),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          ...current,
          ...data,
          updatedAt,
          deletedAt: null,
          primaryBranch: current.primaryBranch,
        })),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        delete: vi.fn().mockResolvedValue(current),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue({ isActive: true, roles: [] }),
        update: vi.fn().mockResolvedValue({
          id: 'user-wh-1',
          username: 'anh.thu',
          email: 'thu@example.com',
          phone: '0339876138',
        }),
      },
      refreshToken: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      branch: {
        findFirst: vi.fn().mockResolvedValue({ id: 'br-kt202' }),
        findMany: vi.fn().mockResolvedValue([{ id: 'br-kt202', name: '202 Khâm Thiên' }]),
        count: vi.fn().mockResolvedValue(1),
      },
      employeeBranchAssignment: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      employeeWorkScheduleAssignment: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      employeeDailySchedule: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      employeeScheduleOverride: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      employmentHistory: { create: vi.fn().mockResolvedValue({ id: 'hist-wh-1' }) },
      faceProfile: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    for (const delegate of historyDelegates) {
      if (!tx[delegate]) {
        tx[delegate] = { count: vi.fn().mockResolvedValue(0) };
      } else {
        (tx[delegate] as Record<string, unknown>).count = vi.fn().mockResolvedValue(0);
      }
    }

    const prisma = {
      employee: {
        findFirst: vi.fn().mockResolvedValue(current),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'emp-prob-wh',
            employeeNo: 'NV099',
            fullName: 'Nhân Viên Thử Việc',
            joinDate: new Date('2026-10-01T00:00:00.000Z'),
            probationDays: 20,
            officialDate: null,
            primaryBranch: { code: 'KT202' },
          },
        ]),
      },
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    };

    const integrations = { emitWebhookEvent: vi.fn().mockResolvedValue(undefined) };
    const service = new EmployeesService(
      prisma as unknown as PrismaService,
      {} as never,
      { record: vi.fn().mockResolvedValue(undefined) } as never,
      { syncEmployee: vi.fn().mockResolvedValue(undefined) } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      integrations as never,
    );

    return { service, prisma, tx, integrations, updatedAt };
  }

  it('emits only employee.updated when profile fields change without workStatus change', async () => {
    const { service, tx, integrations, updatedAt } = makeWebhookHarness();

    await service.update('emp-wh-1', { fullName: 'Hoàng Thị Anh Thư (Mới)' }, { actorId: 'hr-1' });

    expect(integrations.emitWebhookEvent).toHaveBeenCalledTimes(1);
    expect(integrations.emitWebhookEvent).toHaveBeenCalledWith(
      'employee.updated',
      {
        employeeId: 'emp-wh-1',
        employeeNo: 'NV001',
        fullName: 'Hoàng Thị Anh Thư (Mới)',
        workStatus: 'PERMANENT',
        previousWorkStatus: 'PERMANENT',
        primaryBranchCode: 'KT202',
        updatedAt: updatedAt.toISOString(),
        deletedAt: null,
      },
      tx,
    );
  });

  it('enriches webhook payload with non-sensitive profile fields (D4) and never salary/ID data', async () => {
    const { service, tx, integrations } = makeWebhookHarness();
    const employeeDelegate = tx.employee as { findUnique: ReturnType<typeof vi.fn> };
    employeeDelegate.findUnique.mockImplementation(async (args: { select?: unknown }) =>
      args?.select && 'department' in (args.select as Record<string, unknown>)
        ? {
            email: 'thu@petshop.vn',
            phone: '0900000001',
            jobTitle: 'Thu ngân',
            user: { username: 'thu.hta', email: 'thu.user@petshop.vn' },
            position: { title: 'Thu ngân' },
            department: { code: 'SALES', name: 'Bán hàng' },
            primaryBranch: { code: 'KT202', name: '202 Khâm Thiên' },
          }
        : null,
    );

    await service.update('emp-wh-1', { fullName: 'Hoàng Thị Anh Thư (Mới)' }, { actorId: 'hr-1' });

    const payload = integrations.emitWebhookEvent.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).toMatchObject({
      employeeId: 'emp-wh-1',
      username: 'thu.hta',
      email: 'thu@petshop.vn',
      phone: '0900000001',
      jobTitle: 'Thu ngân',
      position: { title: 'Thu ngân' },
      department: { code: 'SALES', name: 'Bán hàng' },
      primaryBranch: { code: 'KT202', name: '202 Khâm Thiên' },
      primaryBranchCode: 'KT202',
    });
    for (const forbidden of [
      'basicSalary',
      'identityCode',
      'salaryBankAccount',
      'taxCode',
      'faceProfile',
    ]) {
      expect(payload).not.toHaveProperty(forbidden);
    }
  });

  it('emits employee.updated and employee.status_changed with accurate previousWorkStatus when workStatus changes', async () => {
    const { service, tx, integrations, updatedAt } = makeWebhookHarness();

    await service.update(
      'emp-wh-1',
      { workStatus: 'INACTIVE', changeReason: 'Nghỉ việc theo đơn' },
      { actorId: 'hr-1' },
    );

    const expectedPayload = {
      employeeId: 'emp-wh-1',
      employeeNo: 'NV001',
      fullName: 'Hoàng Thị Anh Thư',
      workStatus: 'INACTIVE',
      previousWorkStatus: 'PERMANENT',
      primaryBranchCode: 'KT202',
      updatedAt: updatedAt.toISOString(),
      deletedAt: null,
    };
    expect(integrations.emitWebhookEvent).toHaveBeenCalledTimes(2);
    expect(integrations.emitWebhookEvent).toHaveBeenNthCalledWith(
      1,
      'employee.updated',
      expectedPayload,
      tx,
    );
    expect(integrations.emitWebhookEvent).toHaveBeenNthCalledWith(
      2,
      'employee.status_changed',
      expectedPayload,
      tx,
    );
  });

  it('emits employee.status_changed when promoteCompletedProbation promotes PROBATION -> PERMANENT', async () => {
    const { service, tx, integrations } = makeWebhookHarness();

    await (
      service as unknown as { promoteCompletedProbation: () => Promise<void> }
    ).promoteCompletedProbation();

    expect(integrations.emitWebhookEvent).toHaveBeenCalledTimes(1);
    expect(integrations.emitWebhookEvent).toHaveBeenCalledWith(
      'employee.status_changed',
      expect.objectContaining({
        employeeId: 'emp-prob-wh',
        employeeNo: 'NV099',
        fullName: 'Nhân Viên Thử Việc',
        workStatus: 'PERMANENT',
        previousWorkStatus: 'PROBATION',
        primaryBranchCode: 'KT202',
        deletedAt: null,
      }),
      tx,
    );
  });

  it('emits employee.terminated on terminate() with previousWorkStatus and primaryBranchCode', async () => {
    const { service, tx, integrations, updatedAt } = makeWebhookHarness();

    await service.terminate(
      'emp-wh-1',
      { terminationDate: '2026-12-08', terminationReason: 'Chấm dứt hợp đồng' },
      { actorId: 'hr-1' },
    );

    expect(integrations.emitWebhookEvent).toHaveBeenCalledTimes(1);
    expect(integrations.emitWebhookEvent).toHaveBeenCalledWith(
      'employee.terminated',
      {
        employeeId: 'emp-wh-1',
        employeeNo: 'NV001',
        fullName: 'Hoàng Thị Anh Thư',
        workStatus: 'INACTIVE',
        previousWorkStatus: 'PERMANENT',
        primaryBranchCode: 'KT202',
        updatedAt: updatedAt.toISOString(),
        deletedAt: null,
      },
      tx,
    );
  });

  it('emits employee.terminated on remove() with previousWorkStatus, primaryBranchCode, and deletedAt', async () => {
    const { service, tx, integrations } = makeWebhookHarness();

    await service.remove('emp-wh-1', { actorId: 'admin-1' });

    expect(integrations.emitWebhookEvent).toHaveBeenCalledTimes(1);
    expect(integrations.emitWebhookEvent).toHaveBeenCalledWith(
      'employee.terminated',
      expect.objectContaining({
        employeeId: 'emp-wh-1',
        employeeNo: 'NV001',
        fullName: 'Hoàng Thị Anh Thư',
        workStatus: 'INACTIVE',
        previousWorkStatus: 'PERMANENT',
        primaryBranchCode: 'KT202',
        deletedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      }),
      tx,
    );
  });
});
