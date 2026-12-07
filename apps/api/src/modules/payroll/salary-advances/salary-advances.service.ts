import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@nexus/database';
import {
  branchIdsForPeriod,
  permissionScope,
  RequestUser,
} from '../../../common/decorators/current-user.decorator';
import {
  DEFAULT_COMPANY_TIMEZONE,
  isoDateInTimeZone,
  loadCompanyTimezone,
  workDateFromIsoDate,
  workDateInTimeZone,
} from '../../../common/utils/company-time';
import { AuditContext, AuditService } from '../../../core/audit/audit.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import {
  PAYSLIP_PERMISSIONS,
  PAYSLIP_STATUS_LABELS,
  type PaymentMethod,
  type PayslipHistoryChangeItem,
  type PayslipStatus,
} from '../payslips/dto/payslip.types';
import { PayslipCalculationEngine } from '../payslips/payslip-calculation.engine';
import { computePreviousPeriodCarryover } from '../payslips/payslip-carryover.util';
import {
  AdvanceDebtLedgerQueryDto,
  CancelSalaryAdvanceDto,
  CreateSalaryAdvanceDto,
  ListSalaryAdvancesQueryDto,
  UpdateSalaryAdvanceDto,
  type AdvanceDebtLedgerListResponse,
  type EmployeeAdvanceDebtLedgerResponse,
  type EmployeeAdvanceDebtSummary,
  type EmployeePeriodSettlementItem,
  type SalaryAdvanceListResponse,
  type SalaryAdvanceMutationResponse,
  type SalaryAdvanceRecord,
  type SalaryAdvanceWarning,
} from './dto/salary-advance.dto';

const PAYROLL_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const ISO_DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MIN_REASON_LENGTH = 3;

const SALARY_ADVANCE_INCLUDE = {
  employee: {
    select: {
      id: true,
      employeeNo: true,
      fullName: true,
      primaryBranchId: true,
      primaryBranch: { select: { id: true, name: true } },
    },
  },
  branch: { select: { id: true, name: true } },
  payslip: { select: { id: true, status: true } },
  createdBy: { select: { id: true, fullName: true } },
  updatedBy: { select: { id: true, fullName: true } },
  cancelledBy: { select: { id: true, fullName: true } },
} satisfies Prisma.SalaryAdvanceInclude;

type SalaryAdvanceRow = Prisma.SalaryAdvanceGetPayload<{
  include: typeof SALARY_ADVANCE_INCLUDE;
}>;

@Injectable()
export class SalaryAdvancesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: PayslipCalculationEngine,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: ListSalaryAdvancesQueryDto,
    user: RequestUser,
    options?: { selfOnly?: boolean },
  ): Promise<SalaryAdvanceListResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'NONE') {
      throw new ForbiddenException('Không có quyền xem danh sách ứng lương');
    }

    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize ?? 50));

    const andConditions: Prisma.SalaryAdvanceWhereInput[] = [];
    const effectiveScope = options?.selfOnly ? 'SELF' : scope;

    if (effectiveScope === 'SELF') {
      if (!user.employeeId) {
        return this.emptyListResponse(page, pageSize);
      }
      if (query.employeeId && query.employeeId !== user.employeeId) {
        throw new ForbiddenException('Chỉ được xem lịch sử ứng lương của chính mình');
      }
      andConditions.push({ employeeId: user.employeeId });
    } else if (effectiveScope === 'BRANCH') {
      const targetMonth = this.extractOptionalPayrollMonth(query);
      const allowedBranchIds = targetMonth
        ? this.resolveManagedBranchIdsForMonth(user, targetMonth)
        : this.resolveCurrentManagedBranchIds(user);
      if (query.branchId) {
        if (!allowedBranchIds.includes(query.branchId)) {
          throw new ForbiddenException(
            'Không có quyền xem ứng lương ngoài chi nhánh quản lý',
          );
        }
        andConditions.push({
          OR: [
            { branchId: query.branchId },
            { branchId: null, employee: { primaryBranchId: query.branchId } },
          ],
        });
      } else {
        if (allowedBranchIds.length === 0) {
          return this.emptyListResponse(page, pageSize);
        }
        andConditions.push({
          OR: [
            { branchId: { in: allowedBranchIds } },
            {
              branchId: null,
              employee: { primaryBranchId: { in: allowedBranchIds } },
            },
          ],
        });
      }
      if (query.employeeId) {
        andConditions.push({ employeeId: query.employeeId });
      }
    } else {
      if (query.branchId) {
        andConditions.push({
          OR: [
            { branchId: query.branchId },
            { branchId: null, employee: { primaryBranchId: query.branchId } },
          ],
        });
      }
      if (query.employeeId) {
        andConditions.push({ employeeId: query.employeeId });
      }
    }

    const exactMonth = this.extractOptionalPayrollMonth(query);
    if (exactMonth) {
      andConditions.push({ payrollMonth: exactMonth });
    } else if (query.year !== undefined) {
      andConditions.push({ year: query.year });
      if (query.month !== undefined) {
        andConditions.push({ month: query.month });
      }
    } else if (query.month !== undefined) {
      andConditions.push({ month: query.month });
    }

    if (query.status) {
      andConditions.push({ status: query.status });
    }

    const searchTerm = (query.search ?? '').trim();
    if (searchTerm.length > 0) {
      andConditions.push({
        OR: [
          { reason: { contains: searchTerm, mode: 'insensitive' } },
          { employee: { employeeNo: { contains: searchTerm, mode: 'insensitive' } } },
          { employee: { fullName: { contains: searchTerm, mode: 'insensitive' } } },
        ],
      });
    }

    const where: Prisma.SalaryAdvanceWhereInput =
      andConditions.length === 0
        ? {}
        : andConditions.length === 1
          ? andConditions[0]
          : { AND: andConditions };

    const [rows, summaryRows] = await Promise.all([
      this.prisma.salaryAdvance.findMany({
        where,
        orderBy: [{ advanceDate: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: SALARY_ADVANCE_INCLUDE,
      }),
      this.prisma.salaryAdvance.findMany({
        where,
        select: { status: true, amount: true },
      }),
    ]);

    let activeCount = 0;
    let cancelledCount = 0;
    let totalActiveAmount = 0;
    let totalCancelledAmount = 0;
    for (const r of summaryRows) {
      const amt = Math.round(Number(r.amount) || 0);
      if (r.status === 'ACTIVE') {
        activeCount += 1;
        totalActiveAmount += amt;
      } else {
        cancelledCount += 1;
        totalCancelledAmount += amt;
      }
    }

    const total = summaryRows.length;
    return {
      items: rows.map((row) => this.serializeAdvance(row)),
      total,
      page,
      pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      summary: {
        totalCount: total,
        activeCount,
        cancelledCount,
        totalActiveAmount,
        totalCancelledAmount,
      },
    };
  }

  async getById(id: string, user: RequestUser): Promise<SalaryAdvanceRecord> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'NONE') {
      throw new ForbiddenException('Không có quyền xem chi tiết ứng lương');
    }
    const row = await this.prisma.salaryAdvance.findUnique({
      where: { id },
      include: SALARY_ADVANCE_INCLUDE,
    });
    if (!row) {
      throw new NotFoundException('Không tìm thấy bản ghi ứng lương');
    }
    this.assertCanReadAdvance(row, user, scope);
    return this.serializeAdvance(row);
  }

  /**
   * Direct manager/HR/Admin creation of a SalaryAdvance (no approval workflow per Decision C).
   * - Blocks if payroll period is LOCKED or employee's payslip for `(year, month)` is non-DRAFT.
   * - Automatically syncs 1-to-1 into `payslip_line_items` (`SALARY_ADVANCE`) & recalculates DRAFT payslip.
   * - Returns soft limit `warnings[]` if total advances exceed configured % or estimated salary.
   */
  async create(
    dto: CreateSalaryAdvanceDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<SalaryAdvanceMutationResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.UPDATE);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException('Không có quyền tạo bản ghi ứng lương');
    }

    const { year, month, payrollMonth } = this.resolveTargetPeriod(dto);
    const amount = Math.round(Number(dto.amount));
    if (!Number.isInteger(amount) || amount < 1 || amount > 2_000_000_000) {
      throw new BadRequestException('Số tiền ứng (amount) phải là số nguyên dương (VNĐ)');
    }
    const reason = (dto.reason ?? '').trim();
    if (reason.length < MIN_REASON_LENGTH) {
      throw new BadRequestException(
        `Lý do ứng lương phải có ít nhất ${MIN_REASON_LENGTH} ký tự`,
      );
    }
    const paymentMethod: PaymentMethod = dto.paymentMethod ?? 'CASH';
    if (paymentMethod !== 'CASH' && paymentMethod !== 'BANK_TRANSFER') {
      throw new BadRequestException('paymentMethod phải là CASH hoặc BANK_TRANSFER');
    }

    const tz = await loadCompanyTimezone(this.prisma);
    const advanceDateIso = dto.advanceDate
      ? this.assertValidIsoDate(dto.advanceDate, 'advanceDate')
      : isoDateInTimeZone(new Date(), tz);
    const advanceDateDb = workDateFromIsoDate(advanceDateIso);

    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, deletedAt: null },
      select: {
        id: true,
        employeeNo: true,
        fullName: true,
        employmentType: true,
        primaryBranchId: true,
        branchAssignments: {
          select: { branchId: true, effectiveFrom: true, effectiveTo: true },
        },
      },
    });
    if (!employee) {
      throw new NotFoundException('Không tìm thấy nhân viên');
    }

    if (scope === 'BRANCH') {
      this.assertEmployeeInManagedBranch(employee, user, payrollMonth, 'tạo ứng lương');
    }

    await this.assertPeriodAndPayslipMutable(employee.id, payrollMonth, 'tạo ứng lương');

    const draftPayslip = await this.prisma.payslip.findUnique({
      where: {
        employeeId_payrollMonth: { employeeId: employee.id, payrollMonth },
      },
      select: {
        id: true,
        status: true,
        advanceDeduction: true,
        netPay: true,
        grossPay: true,
        salaryByWorkUnits: true,
      },
    });

    const createdId = await this.prisma.$transaction(async (tx) => {
      const created = await tx.salaryAdvance.create({
        data: {
          employeeId: employee.id,
          branchId: employee.primaryBranchId,
          year,
          month,
          payrollMonth,
          amount: new Prisma.Decimal(amount),
          reason,
          advanceDate: advanceDateDb,
          paymentMethod,
          note: dto.note?.trim() || null,
          status: 'ACTIVE',
          payslipId: draftPayslip?.id ?? null,
          createdById: user.id,
          updatedById: user.id,
        },
        select: { id: true },
      });

      if (draftPayslip) {
        const countExisting = await tx.payslipLineItem.count({
          where: { payslipId: draftPayslip.id, type: 'SALARY_ADVANCE' },
        });
        await tx.payslipLineItem.create({
          data: {
            payslipId: draftPayslip.id,
            salaryAdvanceId: created.id,
            type: 'SALARY_ADVANCE',
            amount,
            reason,
            advanceDate: advanceDateDb,
            sortOrder: countExisting,
            createdById: user.id,
            updatedById: user.id,
          },
        });
      }

      return created.id;
    });

    if (draftPayslip) {
      await this.recalculateDraftPayslipAfterAdvanceChange({
        payslipId: draftPayslip.id,
        employeeId: employee.id,
        payrollMonth,
        beforeAdvanceDeduction: Number(draftPayslip.advanceDeduction),
        beforeNetPay: Number(draftPayslip.netPay),
        historyReason: `Đồng bộ ứng lương mới: ${this.formatVnd(amount)} (${reason})`,
        metadata: { advanceAction: 'CREATE', salaryAdvanceId: createdId, amount },
        actorId: user.id,
      });
    }

    const warnings = await this.computeAdvanceWarnings(employee, payrollMonth);
    const fullRecord = await this.prisma.salaryAdvance.findUniqueOrThrow({
      where: { id: createdId },
      include: SALARY_ADVANCE_INCLUDE,
    });
    const serialized = this.serializeAdvance(fullRecord);

    await this.audit.record({
      action: 'CREATE',
      entity: 'SalaryAdvance',
      entityId: createdId,
      after: {
        ...serialized,
        warningCount: warnings.length,
      },
      ctx,
    });

    return { ...serialized, warnings };
  }

  async update(
    id: string,
    dto: UpdateSalaryAdvanceDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<SalaryAdvanceMutationResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.UPDATE);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException('Không có quyền cập nhật bản ghi ứng lương');
    }

    const existing = await this.prisma.salaryAdvance.findUnique({
      where: { id },
      include: {
        ...SALARY_ADVANCE_INCLUDE,
        employee: {
          select: {
            id: true,
            employeeNo: true,
            fullName: true,
            employmentType: true,
            primaryBranchId: true,
            primaryBranch: { select: { id: true, name: true } },
            branchAssignments: {
              select: { branchId: true, effectiveFrom: true, effectiveTo: true },
            },
          },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy bản ghi ứng lương');
    }
    if (scope === 'BRANCH') {
      this.assertEmployeeInManagedBranch(
        existing.employee,
        user,
        existing.payrollMonth,
        'cập nhật ứng lương',
      );
    }
    if (existing.status !== 'ACTIVE') {
      throw new ConflictException(
        'Chỉ được cập nhật bản ghi ứng lương đang hiệu lực (ACTIVE)',
      );
    }

    await this.assertPeriodAndPayslipMutable(
      existing.employeeId,
      existing.payrollMonth,
      'cập nhật ứng lương',
    );

    const nextAmount =
      dto.amount !== undefined
        ? Math.round(Number(dto.amount))
        : Math.round(Number(existing.amount));
    if (!Number.isInteger(nextAmount) || nextAmount < 1 || nextAmount > 2_000_000_000) {
      throw new BadRequestException('Số tiền ứng (amount) phải là số nguyên dương (VNĐ)');
    }
    const nextReason =
      dto.reason !== undefined ? dto.reason.trim() : existing.reason;
    if (nextReason.length < MIN_REASON_LENGTH) {
      throw new BadRequestException(
        `Lý do ứng lương phải có ít nhất ${MIN_REASON_LENGTH} ký tự`,
      );
    }
    const nextAdvanceDateIso = dto.advanceDate
      ? this.assertValidIsoDate(dto.advanceDate, 'advanceDate')
      : existing.advanceDate.toISOString().slice(0, 10);
    const nextAdvanceDateDb = workDateFromIsoDate(nextAdvanceDateIso);
    const nextPaymentMethod: PaymentMethod =
      dto.paymentMethod ?? existing.paymentMethod;
    const nextNote =
      dto.note !== undefined ? dto.note?.trim() || null : existing.note;

    const draftPayslip = await this.prisma.payslip.findUnique({
      where: {
        employeeId_payrollMonth: {
          employeeId: existing.employeeId,
          payrollMonth: existing.payrollMonth,
        },
      },
      select: { id: true, status: true, advanceDeduction: true, netPay: true },
    });

    const beforeSerialized = this.serializeAdvance(existing);

    await this.prisma.$transaction(async (tx) => {
      await tx.salaryAdvance.update({
        where: { id: existing.id },
        data: {
          amount: new Prisma.Decimal(nextAmount),
          reason: nextReason,
          advanceDate: nextAdvanceDateDb,
          paymentMethod: nextPaymentMethod,
          note: nextNote,
          payslipId: draftPayslip?.id ?? existing.payslipId,
          updatedById: user.id,
        },
      });

      if (draftPayslip) {
        const existingLine = await tx.payslipLineItem.findUnique({
          where: { salaryAdvanceId: existing.id },
          select: { id: true },
        });
        if (existingLine) {
          await tx.payslipLineItem.update({
            where: { id: existingLine.id },
            data: {
              amount: nextAmount,
              reason: nextReason,
              advanceDate: nextAdvanceDateDb,
              updatedById: user.id,
            },
          });
        } else {
          const countExisting = await tx.payslipLineItem.count({
            where: { payslipId: draftPayslip.id, type: 'SALARY_ADVANCE' },
          });
          await tx.payslipLineItem.create({
            data: {
              payslipId: draftPayslip.id,
              salaryAdvanceId: existing.id,
              type: 'SALARY_ADVANCE',
              amount: nextAmount,
              reason: nextReason,
              advanceDate: nextAdvanceDateDb,
              sortOrder: countExisting,
              createdById: existing.createdById ?? user.id,
              updatedById: user.id,
            },
          });
        }
      }
    });

    if (draftPayslip) {
      await this.recalculateDraftPayslipAfterAdvanceChange({
        payslipId: draftPayslip.id,
        employeeId: existing.employeeId,
        payrollMonth: existing.payrollMonth,
        beforeAdvanceDeduction: Number(draftPayslip.advanceDeduction),
        beforeNetPay: Number(draftPayslip.netPay),
        historyReason: `Cập nhật ứng lương: ${this.formatVnd(beforeSerialized.amount)} -> ${this.formatVnd(nextAmount)} (${nextReason})`,
        metadata: {
          advanceAction: 'UPDATE',
          salaryAdvanceId: existing.id,
          beforeAmount: beforeSerialized.amount,
          afterAmount: nextAmount,
        },
        actorId: user.id,
      });
    }

    const warnings = await this.computeAdvanceWarnings(
      existing.employee,
      existing.payrollMonth,
    );
    const updated = await this.prisma.salaryAdvance.findUniqueOrThrow({
      where: { id: existing.id },
      include: SALARY_ADVANCE_INCLUDE,
    });
    const serialized = this.serializeAdvance(updated);

    await this.audit.record({
      action: 'UPDATE',
      entity: 'SalaryAdvance',
      entityId: existing.id,
      before: beforeSerialized,
      after: { ...serialized, warningCount: warnings.length },
      ctx,
    });

    return { ...serialized, warnings };
  }

  async cancel(
    id: string,
    dto: CancelSalaryAdvanceDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<SalaryAdvanceRecord> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.UPDATE);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException('Không có quyền hủy bản ghi ứng lương');
    }

    const cancelReason = (dto?.reason ?? '').trim();
    if (cancelReason.length < MIN_REASON_LENGTH) {
      throw new BadRequestException(
        `Lý do hủy ứng lương phải có ít nhất ${MIN_REASON_LENGTH} ký tự`,
      );
    }

    const existing = await this.prisma.salaryAdvance.findUnique({
      where: { id },
      include: {
        ...SALARY_ADVANCE_INCLUDE,
        employee: {
          select: {
            id: true,
            employeeNo: true,
            fullName: true,
            employmentType: true,
            primaryBranchId: true,
            primaryBranch: { select: { id: true, name: true } },
            branchAssignments: {
              select: { branchId: true, effectiveFrom: true, effectiveTo: true },
            },
          },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy bản ghi ứng lương');
    }
    if (scope === 'BRANCH') {
      this.assertEmployeeInManagedBranch(
        existing.employee,
        user,
        existing.payrollMonth,
        'hủy ứng lương',
      );
    }
    if (existing.status !== 'ACTIVE') {
      throw new ConflictException('Bản ghi ứng lương này đã bị hủy trước đó');
    }

    await this.assertPeriodAndPayslipMutable(
      existing.employeeId,
      existing.payrollMonth,
      'hủy ứng lương',
    );

    const draftPayslip = await this.prisma.payslip.findUnique({
      where: {
        employeeId_payrollMonth: {
          employeeId: existing.employeeId,
          payrollMonth: existing.payrollMonth,
        },
      },
      select: { id: true, status: true, advanceDeduction: true, netPay: true },
    });

    const beforeSerialized = this.serializeAdvance(existing);
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.salaryAdvance.updateMany({
        where: { id: existing.id, status: 'ACTIVE' },
        data: {
          status: 'CANCELLED',
          cancelledById: user.id,
          cancelReason,
          cancelledAt: now,
          updatedById: user.id,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException('Bản ghi ứng lương đã thay đổi trạng thái đồng thời');
      }

      await tx.payslipLineItem.deleteMany({
        where: { salaryAdvanceId: existing.id },
      });
    });

    if (draftPayslip) {
      await this.recalculateDraftPayslipAfterAdvanceChange({
        payslipId: draftPayslip.id,
        employeeId: existing.employeeId,
        payrollMonth: existing.payrollMonth,
        beforeAdvanceDeduction: Number(draftPayslip.advanceDeduction),
        beforeNetPay: Number(draftPayslip.netPay),
        historyReason: `Hủy khoản ứng lương ${this.formatVnd(beforeSerialized.amount)}: ${cancelReason}`,
        metadata: {
          advanceAction: 'CANCEL',
          salaryAdvanceId: existing.id,
          cancelledAmount: beforeSerialized.amount,
          cancelReason,
        },
        actorId: user.id,
      });
    }

    const refreshed = await this.prisma.salaryAdvance.findUniqueOrThrow({
      where: { id: existing.id },
      include: SALARY_ADVANCE_INCLUDE,
    });
    const serialized = this.serializeAdvance(refreshed);

    await this.audit.record({
      action: 'DELETE',
      entity: 'SalaryAdvance',
      entityId: existing.id,
      before: beforeSerialized,
      after: serialized,
      ctx,
    });

    return serialized;
  }

  /**
   * Employee Advance & Debt Ledger list (`GET /api/v1/payroll/salary-advances/ledger`).
   * Summarizes totalAdvanced, totalDeducted, pendingDraftAdvance, and signed carryOverDebt per employee.
   */
  async listLedger(
    query: AdvanceDebtLedgerQueryDto,
    user: RequestUser,
  ): Promise<AdvanceDebtLedgerListResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'NONE') {
      throw new ForbiddenException('Không có quyền xem sổ ứng lương và công nợ');
    }

    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize ?? 50));

    const employeeWhere: Prisma.EmployeeWhereInput = { deletedAt: null };
    if (scope === 'SELF') {
      if (!user.employeeId) {
        return this.emptyLedgerListResponse(page, pageSize);
      }
      if (query.employeeId && query.employeeId !== user.employeeId) {
        throw new ForbiddenException('Chỉ được xem sổ ứng lương của chính mình');
      }
      employeeWhere.id = user.employeeId;
    } else if (scope === 'BRANCH') {
      const allowedBranchIds = this.resolveCurrentManagedBranchIds(user);
      if (query.branchId) {
        if (!allowedBranchIds.includes(query.branchId)) {
          throw new ForbiddenException(
            'Không có quyền xem sổ ứng lương ngoài chi nhánh quản lý',
          );
        }
        employeeWhere.primaryBranchId = query.branchId;
      } else {
        if (allowedBranchIds.length === 0) {
          return this.emptyLedgerListResponse(page, pageSize);
        }
        employeeWhere.primaryBranchId = { in: allowedBranchIds };
      }
      if (query.employeeId) {
        employeeWhere.id = query.employeeId;
      }
    } else {
      if (query.branchId) employeeWhere.primaryBranchId = query.branchId;
      if (query.employeeId) employeeWhere.id = query.employeeId;
    }

    const searchTerm = (query.search ?? '').trim();
    if (searchTerm.length > 0) {
      employeeWhere.OR = [
        { employeeNo: { contains: searchTerm, mode: 'insensitive' } },
        { fullName: { contains: searchTerm, mode: 'insensitive' } },
      ];
    }

    const employees = await this.prisma.employee.findMany({
      where: employeeWhere,
      orderBy: [{ employeeNo: 'asc' }],
      select: {
        id: true,
        employeeNo: true,
        fullName: true,
        primaryBranchId: true,
        primaryBranch: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
      },
    });

    if (employees.length === 0) {
      return this.emptyLedgerListResponse(page, pageSize);
    }

    const employeeIds = employees.map((e) => e.id);
    const advanceWhere: Prisma.SalaryAdvanceWhereInput = {
      employeeId: { in: employeeIds },
      status: 'ACTIVE',
      ...(query.year !== undefined ? { year: query.year } : {}),
    };
    const payslipWhere: Prisma.PayslipWhereInput = {
      employeeId: { in: employeeIds },
      ...(query.year !== undefined
        ? { payrollMonth: { startsWith: `${query.year}-` } }
        : {}),
    };

    const [advances, payslips] = await Promise.all([
      this.prisma.salaryAdvance.findMany({
        where: advanceWhere,
        orderBy: [{ advanceDate: 'desc' }],
        select: {
          employeeId: true,
          amount: true,
          advanceDate: true,
          payslip: { select: { status: true } },
        },
      }),
      this.prisma.payslip.findMany({
        where: payslipWhere,
        orderBy: [{ payrollMonth: 'desc' }],
        select: {
          employeeId: true,
          payrollMonth: true,
          status: true,
          advanceDeduction: true,
          netPay: true,
          paidAmount: true,
        },
      }),
    ]);

    const advancesByEmp = new Map<string, typeof advances>();
    for (const a of advances) {
      const list = advancesByEmp.get(a.employeeId) ?? [];
      list.push(a);
      advancesByEmp.set(a.employeeId, list);
    }

    const payslipsByEmp = new Map<string, typeof payslips>();
    for (const p of payslips) {
      const list = payslipsByEmp.get(p.employeeId) ?? [];
      list.push(p);
      payslipsByEmp.set(p.employeeId, list);
    }

    let summaries: EmployeeAdvanceDebtSummary[] = employees.map((emp) =>
      this.buildEmployeeDebtSummary(
        emp,
        advancesByEmp.get(emp.id) ?? [],
        payslipsByEmp.get(emp.id) ?? [],
      ),
    );

    if (query.onlyWithBalance === true) {
      summaries = summaries.filter(
        (s) =>
          s.totalAdvanced > 0 ||
          s.pendingDraftAdvance > 0 ||
          s.carryOverDebt !== 0,
      );
    }

    const aggregate = summaries.reduce(
      (acc, s) => {
        acc.totalAdvanced += s.totalAdvanced;
        acc.totalDeducted += s.totalDeducted;
        acc.totalPendingDraftAdvance += s.pendingDraftAdvance;
        acc.totalEmployeeOwes += s.employeeOwesAmount;
        acc.totalCompanyOwes += s.companyOwesAmount;
        return acc;
      },
      {
        totalEmployees: summaries.length,
        totalAdvanced: 0,
        totalDeducted: 0,
        totalPendingDraftAdvance: 0,
        totalEmployeeOwes: 0,
        totalCompanyOwes: 0,
      },
    );

    const total = summaries.length;
    const paged = summaries.slice((page - 1) * pageSize, page * pageSize);

    return {
      items: paged,
      total,
      page,
      pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      summary: aggregate,
    };
  }

  /**
   * Detailed Employee Advance & Debt Ledger (`GET /ledger/:employeeId` and `GET /me/ledger`).
   */
  async getEmployeeLedger(
    employeeId: string,
    user: RequestUser,
    options?: { selfOnly?: boolean; year?: number },
  ): Promise<EmployeeAdvanceDebtLedgerResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'NONE') {
      throw new ForbiddenException('Không có quyền xem sổ ứng lương và công nợ');
    }

    const targetEmployeeId = options?.selfOnly ? user.employeeId : employeeId;
    if (!targetEmployeeId) {
      throw new ForbiddenException('Tài khoản hiện tại không gắn với hồ sơ nhân viên');
    }
    if (
      (options?.selfOnly || scope === 'SELF') &&
      targetEmployeeId !== user.employeeId
    ) {
      throw new ForbiddenException('Chỉ được xem sổ ứng lương của chính mình');
    }

    const employee = await this.prisma.employee.findFirst({
      where: { id: targetEmployeeId, deletedAt: null },
      select: {
        id: true,
        employeeNo: true,
        fullName: true,
        primaryBranchId: true,
        primaryBranch: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        branchAssignments: {
          select: { branchId: true, effectiveFrom: true, effectiveTo: true },
        },
      },
    });
    if (!employee) {
      throw new NotFoundException('Không tìm thấy nhân viên');
    }

    if (!options?.selfOnly && scope === 'BRANCH') {
      const allowedBranchIds = this.resolveCurrentManagedBranchIds(user);
      if (
        !employee.primaryBranchId ||
        !allowedBranchIds.includes(employee.primaryBranchId)
      ) {
        throw new ForbiddenException(
          'Không có quyền xem sổ ứng lương của nhân viên ngoài chi nhánh quản lý',
        );
      }
    }

    const [advanceRows, payslipRows] = await Promise.all([
      this.prisma.salaryAdvance.findMany({
        where: {
          employeeId: employee.id,
          ...(options?.year !== undefined ? { year: options.year } : {}),
        },
        orderBy: [{ advanceDate: 'desc' }, { createdAt: 'desc' }],
        include: SALARY_ADVANCE_INCLUDE,
      }),
      this.prisma.payslip.findMany({
        where: {
          employeeId: employee.id,
          ...(options?.year !== undefined
            ? { payrollMonth: { startsWith: `${options.year}-` } }
            : {}),
        },
        orderBy: [{ payrollMonth: 'desc' }],
        select: {
          id: true,
          idLabel: true,
          payrollMonth: true,
          status: true,
          advanceDeduction: true,
          previousDebt: true,
          netPay: true,
          paidAmount: true,
          remainingDebtAmount: true,
          isPartialPayment: true,
          paymentMethod: true,
          paidAt: true,
        },
      }),
    ]);

    const activeAdvances = advanceRows.filter((a) => a.status === 'ACTIVE');
    const summary = this.buildEmployeeDebtSummary(
      employee,
      activeAdvances.map((a) => ({
        employeeId: a.employeeId,
        amount: a.amount,
        advanceDate: a.advanceDate,
        payslip: a.payslip ? { status: a.payslip.status } : null,
      })),
      payslipRows.map((p) => ({
        employeeId: employee.id,
        payrollMonth: p.payrollMonth,
        status: p.status,
        advanceDeduction: p.advanceDeduction,
        netPay: p.netPay,
        paidAmount: p.paidAmount,
      })),
    );

    const periodSettlements: EmployeePeriodSettlementItem[] = payslipRows
      .filter(
        (p) =>
          Number(p.advanceDeduction) > 0 ||
          Number(p.previousDebt) !== 0 ||
          Number(p.remainingDebtAmount) !== 0 ||
          p.status === 'DEBT' ||
          Number(p.netPay) < 0,
      )
      .map((p) => ({
        payslipId: p.id,
        idLabel: p.idLabel,
        payrollMonth: p.payrollMonth,
        status: p.status,
        advanceDeduction: Number(p.advanceDeduction),
        previousDebt: Number(p.previousDebt),
        netPay: Number(p.netPay),
        paidAmount: p.paidAmount !== null ? Number(p.paidAmount) : null,
        remainingDebtAmount: Number(p.remainingDebtAmount),
        isPartialPayment: Boolean(p.isPartialPayment),
        carryOverToNextMonth: computePreviousPeriodCarryover({
          status: p.status,
          netPay: p.netPay,
          paidAmount: p.paidAmount,
        }),
        paymentMethod: p.paymentMethod ?? null,
        paidAt: p.paidAt?.toISOString() ?? null,
      }));

    return {
      summary,
      advances: advanceRows.map((r) => this.serializeAdvance(r)),
      periodSettlements,
    };
  }

  // ---------------------------------------------------------------------------
  // Internal helpers
  // ---------------------------------------------------------------------------

  private async recalculateDraftPayslipAfterAdvanceChange(params: {
    payslipId: string;
    employeeId: string;
    payrollMonth: string;
    beforeAdvanceDeduction: number;
    beforeNetPay: number;
    historyReason: string;
    metadata: Record<string, unknown>;
    actorId: string;
  }): Promise<void> {
    const result = await this.engine.calculateForEmployeeMonth(
      params.employeeId,
      params.payrollMonth,
      { payslipId: params.payslipId },
    );
    const now = new Date();
    const changes: PayslipHistoryChangeItem[] = [
      {
        field: 'advanceDeduction',
        label: 'Trừ tạm ứng',
        before: params.beforeAdvanceDeduction,
        after: result.advanceDeduction,
      },
      {
        field: 'netPay',
        label: 'Thực nhận',
        before: params.beforeNetPay,
        after: result.netPay,
      },
    ];

    await this.prisma.$transaction(async (tx) => {
      await tx.payslip.updateMany({
        where: { id: params.payslipId, status: 'DRAFT' },
        data: {
          advanceDeduction: new Prisma.Decimal(result.advanceDeduction),
          totalDeductions: new Prisma.Decimal(result.totalDeductions),
          netPay: new Prisma.Decimal(result.netPay),
          warnings: result.warnings as unknown as Prisma.InputJsonValue,
          calculatedAt: now,
          needsRecalc: false,
          dirtySince: null,
          recalcLockedAt: null,
          recalcError: null,
          recalcUpdatedAt: now,
          recalcVersion: { increment: 1 },
        },
      });

      await tx.payslipHistory.create({
        data: {
          payslipId: params.payslipId,
          action: 'SALARY_ADVANCE_SYNC',
          fromStatus: 'DRAFT',
          toStatus: 'DRAFT',
          fieldKey: 'advanceDeduction',
          beforeValue: {
            advanceDeduction: params.beforeAdvanceDeduction,
            netPay: params.beforeNetPay,
          } as Prisma.InputJsonValue,
          afterValue: {
            advanceDeduction: result.advanceDeduction,
            netPay: result.netPay,
          } as Prisma.InputJsonValue,
          reason: params.historyReason,
          note: params.historyReason,
          changes: changes as unknown as Prisma.InputJsonValue,
          metadata: params.metadata as Prisma.InputJsonValue,
          actorId: params.actorId,
        },
      });
    });
  }

  private async computeAdvanceWarnings(
    employee: { id: string; employmentType: 'FULL_TIME' | 'PART_TIME' },
    payrollMonth: string,
  ): Promise<SalaryAdvanceWarning[]> {
    const [year, month] = payrollMonth.split('-').map(Number);
    const monthDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthEndDb = workDateFromIsoDate(
      `${year}-${String(month).padStart(2, '0')}-${String(monthDays).padStart(2, '0')}`,
    );

    const [activeAdvances, payslip, latestComp, settings] = await Promise.all([
      this.prisma.salaryAdvance.findMany({
        where: { employeeId: employee.id, payrollMonth, status: 'ACTIVE' },
        select: { amount: true },
      }),
      this.prisma.payslip.findUnique({
        where: {
          employeeId_payrollMonth: { employeeId: employee.id, payrollMonth },
        },
        select: { grossPay: true, salaryByWorkUnits: true },
      }),
      this.prisma.employeeCompensation.findFirst({
        where: { employeeId: employee.id, effectiveFrom: { lte: monthEndDb } },
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
        select: {
          hourlyRate: true,
          monthlySalary: true,
          hoursPerWorkUnit: true,
          seniorityAllowance: true,
          responsibilityAllowance: true,
        },
      }),
      this.prisma.payrollSettings?.findUnique
        ? this.prisma.payrollSettings.findUnique({
            where: { id: 'default' },
            select: { maxSalaryAdvancePercent: true },
          })
        : Promise.resolve(null),
    ]);

    const totalActiveAdvance = activeAdvances.reduce(
      (sum, a) => sum + Math.round(Number(a.amount) || 0),
      0,
    );
    let estimatedSalary = payslip
      ? Math.max(Number(payslip.grossPay) || 0, Number(payslip.salaryByWorkUnits) || 0)
      : 0;
    if (estimatedSalary <= 0 && latestComp) {
      const base =
        employee.employmentType === 'FULL_TIME' &&
        latestComp.monthlySalary !== null &&
        latestComp.monthlySalary !== undefined &&
        Number(latestComp.monthlySalary) > 0
          ? Number(latestComp.monthlySalary)
          : Number(latestComp.hourlyRate) *
            Number(latestComp.hoursPerWorkUnit) *
            monthDays;
      estimatedSalary = Math.round(
        base +
          Number(latestComp.seniorityAllowance) +
          Number(latestComp.responsibilityAllowance),
      );
    }

    const limitPercent =
      settings?.maxSalaryAdvancePercent !== undefined &&
      settings?.maxSalaryAdvancePercent !== null
        ? Number(settings.maxSalaryAdvancePercent)
        : 50;
    const limitAmount =
      estimatedSalary > 0 && limitPercent > 0
        ? Math.round((estimatedSalary * limitPercent) / 100)
        : null;

    const warnings: SalaryAdvanceWarning[] = [];
    if (estimatedSalary <= 0) {
      warnings.push({
        code: 'NO_ESTIMATED_SALARY',
        message:
          'Nhân viên chưa có lương tạm tính hoặc hồ sơ lương trong kỳ; cần kiểm tra lại hạn mức ứng lương.',
        totalActiveAdvance,
        estimatedSalary: 0,
        limitPercent,
        limitAmount: null,
      });
    } else if (totalActiveAdvance > estimatedSalary) {
      warnings.push({
        code: 'ADVANCE_EXCEEDS_ESTIMATED_SALARY',
        message: `Tổng ứng lương trong kỳ (${this.formatVnd(totalActiveAdvance)}) vượt lương tạm tính (${this.formatVnd(estimatedSalary)}). Phần âm sẽ chuyển Ghi nợ sang kỳ sau khi chốt phiếu.`,
        totalActiveAdvance,
        estimatedSalary,
        limitPercent,
        limitAmount,
      });
    } else if (limitAmount !== null && totalActiveAdvance > limitAmount) {
      warnings.push({
        code: 'ADVANCE_EXCEEDS_PERCENT_LIMIT',
        message: `Tổng ứng lương trong kỳ (${this.formatVnd(totalActiveAdvance)}) vượt hạn mức ${limitPercent}% lương tạm tính (${this.formatVnd(limitAmount)}).`,
        totalActiveAdvance,
        estimatedSalary,
        limitPercent,
        limitAmount,
      });
    }

    return warnings;
  }

  private async assertPeriodAndPayslipMutable(
    employeeId: string,
    payrollMonth: string,
    actionLabel: string,
  ): Promise<void> {
    if (this.prisma.payrollPeriod?.findUnique) {
      const period = await this.prisma.payrollPeriod.findUnique({
        where: { payrollMonth },
        select: { status: true },
      });
      if (period?.status === 'LOCKED') {
        throw new ConflictException(
          `Kỳ lương tháng ${this.formatMonthVn(payrollMonth)} đã khóa (LOCKED); không thể ${actionLabel}. Vui lòng mở khóa kỳ lương hoặc chọn kỳ sau.`,
        );
      }
    }

    const existingPayslip = await this.prisma.payslip.findUnique({
      where: {
        employeeId_payrollMonth: { employeeId, payrollMonth },
      },
      select: { id: true, status: true },
    });
    if (existingPayslip && existingPayslip.status !== 'DRAFT') {
      const label =
        PAYSLIP_STATUS_LABELS[existingPayslip.status] ?? existingPayslip.status;
      throw new ConflictException(
        `Phiếu lương tháng ${this.formatMonthVn(payrollMonth)} đang ở trạng thái ${label} (${existingPayslip.status}); không thể ${actionLabel}. Vui lòng mở lại phiếu về Dự tính (DRAFT) hoặc chọn kỳ lương sau.`,
      );
    }
  }

  private buildEmployeeDebtSummary(
    emp: {
      id: string;
      employeeNo: string;
      fullName: string;
      primaryBranchId: string | null;
      primaryBranch: { id: string; name: string } | null;
      department: { id: string; name: string } | null;
    },
    activeAdvances: Array<{
      amount: Prisma.Decimal | number;
      advanceDate: Date;
      payslip: { status: PayslipStatus } | null;
    }>,
    payslipsDesc: Array<{
      payrollMonth: string;
      status: PayslipStatus;
      advanceDeduction: Prisma.Decimal | number;
      netPay: Prisma.Decimal | number;
      paidAmount: Prisma.Decimal | number | null;
    }>,
  ): EmployeeAdvanceDebtSummary {
    let totalAdvanced = 0;
    let pendingDraftAdvance = 0;
    let lastAdvanceDate: string | null = null;
    for (const adv of activeAdvances) {
      const amt = Math.round(Number(adv.amount) || 0);
      totalAdvanced += amt;
      if (!adv.payslip || adv.payslip.status === 'DRAFT') {
        pendingDraftAdvance += amt;
      }
      const iso = adv.advanceDate.toISOString().slice(0, 10);
      if (!lastAdvanceDate || iso > lastAdvanceDate) {
        lastAdvanceDate = iso;
      }
    }

    let totalDeducted = 0;
    for (const p of payslipsDesc) {
      if (p.status !== 'DRAFT' && p.status !== 'NOT_PAID') {
        totalDeducted += Math.round(Number(p.advanceDeduction) || 0);
      }
    }

    const latestFinalized = payslipsDesc.find((p) => p.status !== 'DRAFT') ?? null;
    const carryOverDebt = latestFinalized
      ? computePreviousPeriodCarryover({
          status: latestFinalized.status,
          netPay: latestFinalized.netPay,
          paidAmount: latestFinalized.paidAmount,
        })
      : 0;

    return {
      employeeId: emp.id,
      employeeNo: emp.employeeNo,
      fullName: emp.fullName,
      branchId: emp.primaryBranchId,
      branchName: emp.primaryBranch?.name ?? null,
      departmentName: emp.department?.name ?? null,
      totalAdvanced,
      totalDeducted,
      pendingDraftAdvance,
      carryOverDebt,
      employeeOwesAmount: carryOverDebt < 0 ? Math.abs(carryOverDebt) : 0,
      companyOwesAmount: carryOverDebt > 0 ? carryOverDebt : 0,
      activeAdvanceCount: activeAdvances.length,
      lastAdvanceDate,
      latestPayslipMonth: latestFinalized?.payrollMonth ?? null,
      latestPayslipStatus: latestFinalized?.status ?? null,
    };
  }

  private serializeAdvance(row: SalaryAdvanceRow): SalaryAdvanceRecord {
    return {
      id: row.id,
      employeeId: row.employeeId,
      employeeNo: row.employee?.employeeNo ?? '',
      fullName: row.employee?.fullName ?? '',
      branchId: row.branchId ?? row.employee?.primaryBranchId ?? null,
      branchName: row.branch?.name ?? row.employee?.primaryBranch?.name ?? null,
      year: row.year,
      month: row.month,
      payrollMonth: row.payrollMonth,
      amount: Math.round(Number(row.amount) || 0),
      reason: row.reason,
      advanceDate: row.advanceDate.toISOString().slice(0, 10),
      paymentMethod: row.paymentMethod,
      note: row.note ?? null,
      status: row.status,
      payslipId: row.payslipId ?? null,
      payslipStatus: row.payslip?.status ?? null,
      createdById: row.createdById ?? null,
      createdByName: row.createdBy?.fullName ?? null,
      updatedById: row.updatedById ?? null,
      updatedByName: row.updatedBy?.fullName ?? null,
      cancelledById: row.cancelledById ?? null,
      cancelledByName: row.cancelledBy?.fullName ?? null,
      cancelReason: row.cancelReason ?? null,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private assertCanReadAdvance(
    row: SalaryAdvanceRow,
    user: RequestUser,
    scope: 'ALL' | 'BRANCH' | 'SELF',
  ): void {
    if (scope === 'ALL') return;
    if (scope === 'SELF') {
      if (!user.employeeId || row.employeeId !== user.employeeId) {
        throw new ForbiddenException('Chỉ được xem bản ghi ứng lương của chính mình');
      }
      return;
    }
    const allowed = this.resolveManagedBranchIdsForMonth(user, row.payrollMonth);
    const branchId = row.branchId ?? row.employee?.primaryBranchId ?? null;
    if (!branchId || !allowed.includes(branchId)) {
      throw new ForbiddenException(
        'Không có quyền xem bản ghi ứng lương ngoài chi nhánh quản lý',
      );
    }
  }

  private assertEmployeeInManagedBranch(
    employee: {
      primaryBranchId: string | null;
      branchAssignments?: Array<{
        branchId: string;
        effectiveFrom: Date;
        effectiveTo: Date | null;
      }>;
    },
    user: RequestUser,
    payrollMonth: string,
    verb: string,
  ): void {
    const allowedBranchIds = this.resolveManagedBranchIdsForMonth(user, payrollMonth);
    const { monthStartDb, monthEndDb } = this.monthRangeDb(payrollMonth);
    const empBranches = new Set<string>();
    if (employee.primaryBranchId) empBranches.add(employee.primaryBranchId);
    for (const a of employee.branchAssignments ?? []) {
      if (a.effectiveFrom <= monthEndDb && (!a.effectiveTo || a.effectiveTo >= monthStartDb)) {
        empBranches.add(a.branchId);
      }
    }
    if (!allowedBranchIds.some((id) => empBranches.has(id))) {
      throw new ForbiddenException(
        `Không có quyền ${verb} cho nhân viên ngoài chi nhánh quản lý`,
      );
    }
  }

  private resolveTargetPeriod(dto: {
    year?: number;
    month?: number;
    payrollMonth?: string;
  }): { year: number; month: number; payrollMonth: string } {
    if (dto.payrollMonth) {
      if (!PAYROLL_MONTH_PATTERN.test(dto.payrollMonth)) {
        throw new BadRequestException('payrollMonth phải có định dạng YYYY-MM');
      }
      const [y, m] = dto.payrollMonth.split('-').map(Number);
      if (dto.year !== undefined && dto.year !== y) {
        throw new BadRequestException('year không khớp với payrollMonth');
      }
      if (dto.month !== undefined && dto.month !== m) {
        throw new BadRequestException('month không khớp với payrollMonth');
      }
      return { year: y, month: m, payrollMonth: dto.payrollMonth };
    }
    if (dto.year !== undefined && dto.month !== undefined) {
      if (
        !Number.isInteger(dto.year) ||
        dto.year < 2020 ||
        dto.year > 2100 ||
        !Number.isInteger(dto.month) ||
        dto.month < 1 ||
        dto.month > 12
      ) {
        throw new BadRequestException('year và month không hợp lệ');
      }
      const payrollMonth = `${dto.year}-${String(dto.month).padStart(2, '0')}`;
      return { year: dto.year, month: dto.month, payrollMonth };
    }
    throw new BadRequestException(
      'Cần truyền kỳ lương (payrollMonth YYYY-MM hoặc bộ year & month)',
    );
  }

  private extractOptionalPayrollMonth(query: {
    payrollMonth?: string;
    year?: number;
    month?: number;
  }): string | null {
    if (query.payrollMonth && PAYROLL_MONTH_PATTERN.test(query.payrollMonth)) {
      return query.payrollMonth;
    }
    if (query.year !== undefined && query.month !== undefined) {
      return `${query.year}-${String(query.month).padStart(2, '0')}`;
    }
    return null;
  }

  private resolveManagedBranchIdsForMonth(
    user: RequestUser,
    payrollMonth: string,
  ): string[] {
    const { monthStartDb, monthEndDb } = this.monthRangeDb(payrollMonth);
    return branchIdsForPeriod(user, monthStartDb, monthEndDb);
  }

  private resolveCurrentManagedBranchIds(user: RequestUser): string[] {
    const todayStart = workDateInTimeZone(new Date(), DEFAULT_COMPANY_TIMEZONE);
    const todayEnd = new Date(todayStart.getTime() + 86_400_000 - 1);
    return branchIdsForPeriod(user, todayStart, todayEnd);
  }

  private monthRangeDb(payrollMonth: string) {
    const [year, month] = payrollMonth.split('-').map(Number);
    const monthDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthStr = String(month).padStart(2, '0');
    return {
      monthStartDb: workDateFromIsoDate(`${year}-${monthStr}-01`),
      monthEndDb: workDateFromIsoDate(
        `${year}-${monthStr}-${String(monthDays).padStart(2, '0')}`,
      ),
    };
  }

  private assertValidIsoDate(value: string, fieldName: string): string {
    if (!ISO_DATE_PATTERN.test(value)) {
      throw new BadRequestException(`${fieldName} phải đúng định dạng YYYY-MM-DD`);
    }
    const [y, m, d] = value.split('-').map(Number);
    const probe = new Date(Date.UTC(y, m - 1, d));
    if (
      probe.getUTCFullYear() !== y ||
      probe.getUTCMonth() + 1 !== m ||
      probe.getUTCDate() !== d
    ) {
      throw new BadRequestException(`${fieldName} ("${value}") không phải ngày hợp lệ`);
    }
    return value;
  }

  private formatMonthVn(payrollMonth: string): string {
    const [year, month] = payrollMonth.split('-');
    return `${month}/${year}`;
  }

  private formatVnd(amount: number): string {
    return `${Math.round(amount).toLocaleString('en-US')}đ`;
  }

  private emptyListResponse(page: number, pageSize: number): SalaryAdvanceListResponse {
    return {
      items: [],
      total: 0,
      page,
      pageSize,
      totalPages: 0,
      summary: {
        totalCount: 0,
        activeCount: 0,
        cancelledCount: 0,
        totalActiveAmount: 0,
        totalCancelledAmount: 0,
      },
    };
  }

  private emptyLedgerListResponse(
    page: number,
    pageSize: number,
  ): AdvanceDebtLedgerListResponse {
    return {
      items: [],
      total: 0,
      page,
      pageSize,
      totalPages: 0,
      summary: {
        totalEmployees: 0,
        totalAdvanced: 0,
        totalDeducted: 0,
        totalPendingDraftAdvance: 0,
        totalEmployeeOwes: 0,
        totalCompanyOwes: 0,
      },
    };
  }
}
