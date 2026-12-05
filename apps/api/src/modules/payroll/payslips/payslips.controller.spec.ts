import 'reflect-metadata';
import {
  ExecutionContext,
  ForbiddenException,
  ValidationPipe,
} from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import type { RequestUser } from '../../../common/decorators/current-user.decorator';
import { PERMISSIONS_KEY } from '../../../common/decorators/require-permissions.decorator';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import {
  CreatePayslipLineItemDto,
  ListMyPayslipsQueryDto,
  ListPayslipsQueryDto,
  PAYSLIP_PERMISSIONS,
  PrintBatchPayslipsDto,
  ReopenPayslipDto,
  ReplacePayslipLineItemsDto,
  UpdatePayslipInputsDto,
  UpdatePayslipLineItemDto,
} from './dto';
import { PayslipsController } from './payslips.controller';
import type { PayslipsService } from './payslips.service';

function makeExecutionContext(
  handlerName: keyof PayslipsController,
  user: RequestUser,
): ExecutionContext {
  return {
    getHandler: () => PayslipsController.prototype[handlerName],
    getClass: () => PayslipsController,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('PayslipsController & PermissionsGuard (Phase 3 Chặng 2c)', () => {
  const reflector = new Reflector();
  const guard = new PermissionsGuard(reflector);

  const mockService = {
    listPayslips: jest.fn(),
    listMyPayslips: jest.fn(),
    exportExcel: jest.fn(),
    printBatch: jest.fn(),
    ensureForEmployeeMonth: jest.fn(),
    getDetailById: jest.fn(),
    getHistory: jest.fn(),
    recalculate: jest.fn(),
    updateInputs: jest.fn(),
    addLineItem: jest.fn(),
    replaceLineItems: jest.fn(),
    updateLineItem: jest.fn(),
    deleteLineItem: jest.fn(),
    confirm: jest.fn(),
    markPaid: jest.fn(),
    reopen: jest.fn(),
  };

  const controller = new PayslipsController(
    mockService as unknown as PayslipsService,
  );

  const managerUser: RequestUser = {
    id: 'user-mgr',
    email: 'mgr@nexus.local',
    roles: ['manager'],
    permissions: [
      PAYSLIP_PERMISSIONS.READ,
      PAYSLIP_PERMISSIONS.UPDATE,
      PAYSLIP_PERMISSIONS.CONFIRM,
    ],
    permissionScopes: {
      [PAYSLIP_PERMISSIONS.READ]: 'BRANCH',
      [PAYSLIP_PERMISSIONS.UPDATE]: 'BRANCH',
      [PAYSLIP_PERMISSIONS.CONFIRM]: 'BRANCH',
    },
    isSuperAdmin: false,
    employeeId: 'emp-mgr',
  };

  const employeeUser: RequestUser = {
    id: 'user-emp',
    email: 'emp@nexus.local',
    roles: ['employee'],
    permissions: [PAYSLIP_PERMISSIONS.READ],
    permissionScopes: {
      [PAYSLIP_PERMISSIONS.READ]: 'SELF',
    },
    isSuperAdmin: false,
    employeeId: 'emp-1',
  };

  const hrUser: RequestUser = {
    id: 'user-hr',
    email: 'hr@nexus.local',
    roles: ['hr'],
    permissions: Object.values(PAYSLIP_PERMISSIONS),
    permissionScopes: {
      [PAYSLIP_PERMISSIONS.READ]: 'ALL',
      [PAYSLIP_PERMISSIONS.UPDATE]: 'ALL',
      [PAYSLIP_PERMISSIONS.CONFIRM]: 'ALL',
      [PAYSLIP_PERMISSIONS.PAY]: 'ALL',
      [PAYSLIP_PERMISSIONS.REOPEN]: 'ALL',
      [PAYSLIP_PERMISSIONS.EXPORT]: 'ALL',
    },
    isSuperAdmin: false,
    employeeId: 'emp-hr',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('declares static routes (/, /me, /export, /print-batch, /ensure) before dynamic :id routes', () => {
    const methodNames = Object.getOwnPropertyNames(PayslipsController.prototype)
      .filter((name) => name !== 'constructor' && name !== 'auditContext');
    const paths = methodNames.map((name) =>
      Reflect.getMetadata(
        PATH_METADATA,
        PayslipsController.prototype[name as keyof PayslipsController],
      ),
    );

    const idIndex = paths.indexOf(':id');
    expect(idIndex).toBeGreaterThan(0);
    for (const staticPath of ['/', 'me', 'export', 'print-batch', 'ensure']) {
      const idx = paths.indexOf(staticPath);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(idIndex);
    }
  });

  it('attaches exact payslip:* permissions to every route handler', () => {
    const expected: Record<string, string[]> = {
      listPayslips: [PAYSLIP_PERMISSIONS.READ],
      listMyPayslips: [PAYSLIP_PERMISSIONS.READ],
      exportExcel: [PAYSLIP_PERMISSIONS.EXPORT],
      printBatch: [PAYSLIP_PERMISSIONS.READ],
      ensure: [PAYSLIP_PERMISSIONS.UPDATE],
      getById: [PAYSLIP_PERMISSIONS.READ],
      getHistory: [PAYSLIP_PERMISSIONS.READ],
      recalculate: [PAYSLIP_PERMISSIONS.UPDATE],
      updateInputs: [PAYSLIP_PERMISSIONS.UPDATE],
      confirm: [PAYSLIP_PERMISSIONS.CONFIRM],
      markPaid: [PAYSLIP_PERMISSIONS.PAY],
      reopen: [PAYSLIP_PERMISSIONS.REOPEN],
    };

    for (const [handler, perms] of Object.entries(expected)) {
      const actual = reflector.get<string[]>(
        PERMISSIONS_KEY,
        PayslipsController.prototype[handler as keyof PayslipsController],
      );
      expect(actual).toEqual(perms);
    }
  });

  it('PermissionsGuard allows manager (BRANCH) on read/update/confirm/printBatch and blocks on pay/reopen/export', () => {
    expect(guard.canActivate(makeExecutionContext('listPayslips', managerUser))).toBe(true);
    expect(guard.canActivate(makeExecutionContext('listMyPayslips', managerUser))).toBe(true);
    expect(guard.canActivate(makeExecutionContext('printBatch', managerUser))).toBe(true);
    expect(guard.canActivate(makeExecutionContext('getById', managerUser))).toBe(true);
    expect(guard.canActivate(makeExecutionContext('recalculate', managerUser))).toBe(true);
    expect(guard.canActivate(makeExecutionContext('updateInputs', managerUser))).toBe(true);
    expect(guard.canActivate(makeExecutionContext('confirm', managerUser))).toBe(true);

    expect(() =>
      guard.canActivate(makeExecutionContext('exportExcel', managerUser)),
    ).toThrow(ForbiddenException);
    expect(() =>
      guard.canActivate(makeExecutionContext('markPaid', managerUser)),
    ).toThrow(ForbiddenException);
    expect(() =>
      guard.canActivate(makeExecutionContext('reopen', managerUser)),
    ).toThrow(ForbiddenException);
  });

  it('PermissionsGuard allows employee (SELF) only on read/printBatch endpoints and blocks export and all write endpoints', () => {
    expect(guard.canActivate(makeExecutionContext('listPayslips', employeeUser))).toBe(true);
    expect(guard.canActivate(makeExecutionContext('listMyPayslips', employeeUser))).toBe(true);
    expect(guard.canActivate(makeExecutionContext('printBatch', employeeUser))).toBe(true);
    expect(guard.canActivate(makeExecutionContext('getById', employeeUser))).toBe(true);
    expect(guard.canActivate(makeExecutionContext('getHistory', employeeUser))).toBe(true);

    for (const blockedHandler of [
      'exportExcel',
      'ensure',
      'recalculate',
      'updateInputs',
      'confirm',
      'markPaid',
      'reopen',
    ] as const) {
      expect(() =>
        guard.canActivate(makeExecutionContext(blockedHandler, employeeUser)),
      ).toThrow(ForbiddenException);
    }
  });

  it('PermissionsGuard allows HR (ALL) on all payslip routes (PAID reopen restriction enforced in service)', () => {
    for (const handler of [
      'listPayslips',
      'listMyPayslips',
      'exportExcel',
      'printBatch',
      'ensure',
      'getById',
      'getHistory',
      'recalculate',
      'updateInputs',
      'confirm',
      'markPaid',
      'reopen',
    ] as const) {
      expect(guard.canActivate(makeExecutionContext(handler, hrUser))).toBe(true);
    }
  });

  it('delegates calls with auditContext to PayslipsService', async () => {
    const req = { ip: '10.0.0.5', headers: { 'user-agent': 'test-agent' } } as never;

    await controller.listMyPayslips({ year: '2026' }, employeeUser);
    expect(mockService.listMyPayslips).toHaveBeenCalledWith(
      { year: '2026' },
      employeeUser,
    );

    await controller.updateInputs(
      'ps-1',
      {
        reason: 'Cập nhật doanh số',
        inputs: [{ fieldKey: 'salesRevenue', value: 12000000 }],
      },
      managerUser,
      req,
    );
    expect(mockService.updateInputs).toHaveBeenCalledWith(
      'ps-1',
      expect.objectContaining({ reason: 'Cập nhật doanh số' }),
      managerUser,
      { actorId: 'user-mgr', ip: '10.0.0.5', ua: 'test-agent' },
    );
  });

  it('validates DTOs cleanly with ValidationPipe (whitelist + transform)', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidUnknownValues: true,
    });

    // Valid UpdatePayslipInputsDto preserves `value` (not stripped by whitelist)
    const validInputs = await pipe.transform(
      {
        reason: '  Chốt doanh số cuối tháng  ',
        inputs: [
          { fieldKey: 'salesRevenue', value: 15000000 },
          { fieldKey: 'previousDebt', value: 250000 },
        ],
      },
      { type: 'body', metatype: UpdatePayslipInputsDto },
    );
    expect(validInputs.reason).toBe('Chốt doanh số cuối tháng');
    expect(validInputs.inputs[0].value).toBe(15000000);
    expect(validInputs.inputs[1].value).toBe(250000);

    // Rejects short reason
    await expect(
      pipe.transform(
        { reason: '  ', inputs: [{ fieldKey: 'salesRevenue', value: 100 }] },
        { type: 'body', metatype: UpdatePayslipInputsDto },
      ),
    ).rejects.toThrow();

    // Rejects short reopen reason
    await expect(
      pipe.transform(
        { reason: 'ab' },
        { type: 'body', metatype: ReopenPayslipDto },
      ),
    ).rejects.toThrow();

    // Rejects invalid payrollMonth format
    await expect(
      pipe.transform(
        { payrollMonth: '2026-13' },
        { type: 'query', metatype: ListMyPayslipsQueryDto },
      ),
    ).rejects.toThrow();

    // Valid ListPayslipsQueryDto (supports pageSize=500 and boolean transforms)
    const validListQuery = await pipe.transform(
      {
        payrollMonth: '2026-12',
        page: '1',
        pageSize: '500',
        hasWarning: 'true',
        negativeNetPay: 'false',
        sortBy: 'netPay',
        sortOrder: 'DESC',
      },
      { type: 'query', metatype: ListPayslipsQueryDto },
    );
    expect(validListQuery).toMatchObject({
      payrollMonth: '2026-12',
      page: 1,
      pageSize: 500,
      hasWarning: true,
      negativeNetPay: false,
      sortBy: 'netPay',
      sortOrder: 'desc',
    });

    // Rejects pageSize > 500
    await expect(
      pipe.transform(
        { pageSize: '501' },
        { type: 'query', metatype: ListPayslipsQueryDto },
      ),
    ).rejects.toThrow();

    // PrintBatchPayslipsDto rejects empty array & >100 IDs, accepts 1..100
    await expect(
      pipe.transform(
        { payslipIds: [] },
        { type: 'body', metatype: PrintBatchPayslipsDto },
      ),
    ).rejects.toThrow();

    const tooManyIds = Array.from({ length: 101 }, (_, i) => `ps-${i + 1}`);
    await expect(
      pipe.transform(
        { payslipIds: tooManyIds },
        { type: 'body', metatype: PrintBatchPayslipsDto },
      ),
    ).rejects.toThrow();

    const maxValidIds = Array.from({ length: 100 }, (_, i) => `ps-${i + 1}`);
    const validBatch = await pipe.transform(
      { payslipIds: maxValidIds },
      { type: 'body', metatype: PrintBatchPayslipsDto },
    );
    expect(validBatch.payslipIds).toHaveLength(100);
  });

  it('delegates listPayslips, exportExcel (sets xlsx headers), and printBatch with auditContext', async () => {
    const req = { ip: '10.0.0.8', headers: { 'user-agent': 'jest-agent' } } as never;

    await controller.listPayslips({ payrollMonth: '2026-12', pageSize: 200 }, hrUser);
    expect(mockService.listPayslips).toHaveBeenCalledWith(
      { payrollMonth: '2026-12', pageSize: 200 },
      hrUser,
    );

    const xlsxBuf = Buffer.from('PK\x03\x04mock');
    mockService.exportExcel.mockResolvedValueOnce({
      buffer: xlsxBuf,
      filename: 'bang-luong-2026-12.xlsx',
      count: 3,
    });
    const res = {
      setHeader: jest.fn(),
      send: jest.fn(),
    };
    await controller.exportExcel(
      { payrollMonth: '2026-12' },
      hrUser,
      res as never,
      req,
    );
    expect(mockService.exportExcel).toHaveBeenCalledWith(
      { payrollMonth: '2026-12' },
      hrUser,
      { actorId: 'user-hr', ip: '10.0.0.8', ua: 'jest-agent' },
    );
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      'attachment; filename="bang-luong-2026-12.xlsx"',
    );
    expect(res.send).toHaveBeenCalledWith(xlsxBuf);

    await controller.printBatch({ payslipIds: ['ps-1', 'ps-2'] }, hrUser, req);
    expect(mockService.printBatch).toHaveBeenCalledWith(
      { payslipIds: ['ps-1', 'ps-2'] },
      hrUser,
      { actorId: 'user-hr', ip: '10.0.0.8', ua: 'jest-agent' },
    );
  });

  it('guards all line-item endpoints with payslip:update (allows HR/Manager, blocks SELF employee) and delegates cleanly', async () => {
    const lineItemHandlers: Array<keyof PayslipsController> = [
      'addLineItem',
      'replaceLineItems',
      'updateLineItemPut',
      'updateLineItem',
      'deleteLineItem',
    ];

    for (const handler of lineItemHandlers) {
      const perms = reflector.get<string[]>(
        PERMISSIONS_KEY,
        PayslipsController.prototype[handler],
      );
      expect(perms).toEqual([PAYSLIP_PERMISSIONS.UPDATE]);
      expect(guard.canActivate(makeExecutionContext(handler, hrUser))).toBe(true);
      expect(guard.canActivate(makeExecutionContext(handler, managerUser))).toBe(true);
      expect(() =>
        guard.canActivate(makeExecutionContext(handler, employeeUser)),
      ).toThrow(ForbiddenException);
    }

    const req = { ip: '10.0.0.9', headers: { 'user-agent': 'jest-line' } } as never;
    const expectedCtx = { actorId: 'user-hr', ip: '10.0.0.9', ua: 'jest-line' };

    await controller.addLineItem(
      'ps-1',
      { type: 'OTHER_BONUS', amount: 150000, reason: 'Thưởng ca lễ' },
      hrUser,
      req,
    );
    expect(mockService.addLineItem).toHaveBeenCalledWith(
      'ps-1',
      { type: 'OTHER_BONUS', amount: 150000, reason: 'Thưởng ca lễ' },
      hrUser,
      expectedCtx,
    );

    await controller.replaceLineItems(
      'ps-1',
      { type: 'OTHER_BONUS', items: [{ amount: 200000, reason: 'Thưởng mới' }] },
      hrUser,
      req,
    );
    expect(mockService.replaceLineItems).toHaveBeenCalledWith(
      'ps-1',
      { type: 'OTHER_BONUS', items: [{ amount: 200000, reason: 'Thưởng mới' }] },
      hrUser,
      expectedCtx,
    );

    await controller.updateLineItemPut(
      'ps-1',
      'li-1',
      { amount: 180000 },
      hrUser,
      req,
    );
    await controller.updateLineItem(
      'ps-1',
      'li-1',
      { amount: 190000 },
      hrUser,
      req,
    );
    expect(mockService.updateLineItem).toHaveBeenNthCalledWith(
      1,
      'ps-1',
      'li-1',
      { amount: 180000 },
      hrUser,
      expectedCtx,
    );
    expect(mockService.updateLineItem).toHaveBeenNthCalledWith(
      2,
      'ps-1',
      'li-1',
      { amount: 190000 },
      hrUser,
      expectedCtx,
    );

    await controller.deleteLineItem('ps-1', 'li-1', hrUser, req);
    expect(mockService.deleteLineItem).toHaveBeenCalledWith(
      'ps-1',
      'li-1',
      hrUser,
      expectedCtx,
    );
  });

  it('validates Create/Update/Replace line-item DTOs via ValidationPipe', async () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    await expect(
      pipe.transform(
        { type: 'OTHER_BONUS', amount: 0, reason: 'Sai số tiền' },
        { type: 'body', metatype: CreatePayslipLineItemDto },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform(
        { type: 'SALARY_ADVANCE', amount: 500000, advanceDate: '15-12-2026' },
        { type: 'body', metatype: CreatePayslipLineItemDto },
      ),
    ).rejects.toThrow();

    const validCreate = await pipe.transform(
      {
        type: 'SALARY_ADVANCE',
        amount: 500000,
        advanceDate: '2026-12-15',
        reason: '  Ứng đợt 1  ',
      },
      { type: 'body', metatype: CreatePayslipLineItemDto },
    );
    expect(validCreate.amount).toBe(500000);
    expect(validCreate.reason).toBe('Ứng đợt 1');

    const validUpdate = await pipe.transform(
      { amount: 750000, reason: null },
      { type: 'body', metatype: UpdatePayslipLineItemDto },
    );
    expect(validUpdate.amount).toBe(750000);
    expect(validUpdate.reason).toBeNull();

    const validReplace = await pipe.transform(
      { type: 'OTHER_PENALTY', items: [] },
      { type: 'body', metatype: ReplacePayslipLineItemsDto },
    );
    expect(validReplace.type).toBe('OTHER_PENALTY');
    expect(validReplace.items).toEqual([]);
  });
});
