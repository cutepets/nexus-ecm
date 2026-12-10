import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { permissionScope, RequestUser } from '../../../common/decorators/current-user.decorator';
import { workDateFromIsoDate } from '../../../common/utils/company-time';
import { AuditContext, AuditService } from '../../../core/audit/audit.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { buildExcludeDirectorEmployeeWhere } from '../payroll-director.util';
import {
  PAYSLIP_PERMISSIONS,
  type PayrollPeriodStatus,
  type PayslipStatus,
} from '../payslips/dto/payslip.types';
import { PayslipsService } from '../payslips/payslips.service';
import {
  ListPayrollPeriodsQueryDto,
  LockPayrollPeriodDto,
  UnlockPayrollPeriodDto,
  type LockPayrollPeriodResponse,
  type PayrollPeriodRecord,
} from './dto/payroll-period.dto';

const PAYROLL_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const MIN_REASON_LENGTH = 3;

const PERIOD_INCLUDE = {
  lockedBy: { select: { id: true, fullName: true } },
  unlockedBy: { select: { id: true, fullName: true } },
};

@Injectable()
export class PayrollPeriodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payslips: PayslipsService,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: ListPayrollPeriodsQueryDto,
    user: RequestUser,
  ): Promise<{ items: PayrollPeriodRecord[]; total: number }> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException('Không có quyền xem danh sách kỳ lương');
    }

    const rows = await this.prisma.payrollPeriod.findMany({
      where: {
        ...(query.year !== undefined ? { year: query.year } : {}),
        ...(query.status ? { status: query.status } : {}),
      },
      orderBy: [{ payrollMonth: 'desc' }],
      include: PERIOD_INCLUDE,
    });

    const items = rows.map((row) => this.serializePeriod(row));
    return { items, total: items.length };
  }

  async getByMonth(payrollMonth: string, user: RequestUser): Promise<PayrollPeriodRecord> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException('Không có quyền xem trạng thái kỳ lương');
    }

    const { year, month } = this.parsePayrollMonth(payrollMonth);
    const { monthStartDb, monthEndDb } = this.monthRangeDb(payrollMonth);

    const [record, payslipRows, timesheetPeriods] = await Promise.all([
      this.prisma.payrollPeriod.findUnique({
        where: { payrollMonth },
        include: PERIOD_INCLUDE,
      }),
      this.prisma.payslip.findMany({
        where: {
          payrollMonth,
          employee: buildExcludeDirectorEmployeeWhere(),
        },
        select: { status: true },
      }),
      this.prisma.timesheetPeriod.findMany({
        where: {
          startDate: { lte: monthEndDb },
          endDate: { gte: monthStartDb },
        },
        select: { status: true },
      }),
    ]);

    const payslipCounts: Record<PayslipStatus, number> = {
      DRAFT: 0,
      PENDING_CONFIRM: 0,
      CONFIRMED: 0,
      PAID: 0,
      DEBT: 0,
      NOT_PAID: 0,
    };
    for (const p of payslipRows) {
      payslipCounts[p.status] = (payslipCounts[p.status] ?? 0) + 1;
    }

    const timesheetPeriodStatus: 'NONE' | 'DRAFT' | 'REVIEW' | 'LOCKED' = timesheetPeriods.some(
      (p) => p.status === 'LOCKED',
    )
      ? 'LOCKED'
      : timesheetPeriods.some((p) => p.status === 'REVIEW')
        ? 'REVIEW'
        : timesheetPeriods.length > 0
          ? 'DRAFT'
          : 'NONE';

    if (!record) {
      return {
        id: null,
        year,
        month,
        payrollMonth,
        status: 'OPEN',
        lockedAt: null,
        lockedById: null,
        lockedByName: null,
        lockNote: null,
        unlockedAt: null,
        unlockedById: null,
        unlockedByName: null,
        unlockReason: null,
        payslipCounts,
        timesheetPeriodStatus,
        createdAt: null,
        updatedAt: null,
      };
    }

    return {
      ...this.serializePeriod(record),
      payslipCounts,
      timesheetPeriodStatus,
    };
  }

  async lock(
    payrollMonth: string,
    dto: LockPayrollPeriodDto | undefined,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<LockPayrollPeriodResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.PAY);
    if (scope !== 'ALL') {
      throw new ForbiddenException('Chỉ Admin hoặc Nhân sự (HR) mới có quyền khóa kỳ lương');
    }

    const { year, month } = this.parsePayrollMonth(payrollMonth);
    const existing = await this.prisma.payrollPeriod.findUnique({
      where: { payrollMonth },
      select: { id: true, status: true },
    });
    if (existing?.status === 'LOCKED') {
      throw new ConflictException(
        `Kỳ lương tháng ${this.formatMonthVn(payrollMonth)} đã ở trạng thái Đã khóa (LOCKED)`,
      );
    }

    const warnings = await this.payslips.getPreLockWarnings({ payrollMonth }, user);
    const now = new Date();
    const lockNote = dto?.note?.trim() || null;

    const saved = await this.prisma.payrollPeriod.upsert({
      where: { payrollMonth },
      create: {
        year,
        month,
        payrollMonth,
        status: 'LOCKED',
        lockedAt: now,
        lockedById: user.id,
        lockNote,
      },
      update: {
        status: 'LOCKED',
        lockedAt: now,
        lockedById: user.id,
        lockNote,
      },
      include: PERIOD_INCLUDE,
    });

    const period = this.serializePeriod(saved);
    await this.audit.record({
      action: 'APPROVE',
      entity: 'PayrollPeriod',
      entityId: saved.id,
      before: { payrollMonth, status: existing?.status ?? 'OPEN' },
      after: {
        payrollMonth,
        status: 'LOCKED',
        lockNote,
        warningCount: warnings.totalWarningCount,
      },
      ctx,
    });

    return {
      period,
      warnings: { ...warnings, periodStatus: 'LOCKED' },
    };
  }

  async unlock(
    payrollMonth: string,
    dto: UnlockPayrollPeriodDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<{ period: PayrollPeriodRecord }> {
    if (!this.isAdmin(user)) {
      throw new ForbiddenException('Chỉ Admin mới có quyền mở khóa kỳ lương');
    }

    const reason = (dto?.reason ?? '').trim();
    if (reason.length < MIN_REASON_LENGTH) {
      throw new BadRequestException(
        `Lý do mở khóa kỳ lương phải có ít nhất ${MIN_REASON_LENGTH} ký tự`,
      );
    }

    this.parsePayrollMonth(payrollMonth);
    const existing = await this.prisma.payrollPeriod.findUnique({
      where: { payrollMonth },
      include: PERIOD_INCLUDE,
    });
    if (!existing || existing.status !== 'LOCKED') {
      throw new ConflictException(
        `Kỳ lương tháng ${this.formatMonthVn(payrollMonth)} hiện không ở trạng thái Đã khóa (LOCKED)`,
      );
    }

    const now = new Date();
    const updated = await this.prisma.payrollPeriod.update({
      where: { id: existing.id },
      data: {
        status: 'OPEN',
        unlockedAt: now,
        unlockedById: user.id,
        unlockReason: reason,
      },
      include: PERIOD_INCLUDE,
    });

    const period = this.serializePeriod(updated);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'PayrollPeriod',
      entityId: updated.id,
      before: { payrollMonth, status: 'LOCKED' },
      after: { payrollMonth, status: 'OPEN', unlockReason: reason },
      ctx,
    });

    return { period };
  }

  private isAdmin(user: RequestUser): boolean {
    if (user.isSuperAdmin) return true;
    const hasAdminRole = (user.roles ?? []).some((role) => role.toLowerCase() === 'admin');
    return hasAdminRole && permissionScope(user, PAYSLIP_PERMISSIONS.REOPEN) === 'ALL';
  }

  private parsePayrollMonth(payrollMonth: string): { year: number; month: number } {
    if (!PAYROLL_MONTH_PATTERN.test(payrollMonth)) {
      throw new BadRequestException('payrollMonth phải có định dạng YYYY-MM');
    }
    const [year, month] = payrollMonth.split('-').map(Number);
    return { year, month };
  }

  private monthRangeDb(payrollMonth: string) {
    const [year, month] = payrollMonth.split('-').map(Number);
    const monthDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthStr = String(month).padStart(2, '0');
    return {
      monthStartDb: workDateFromIsoDate(`${year}-${monthStr}-01`),
      monthEndDb: workDateFromIsoDate(`${year}-${monthStr}-${String(monthDays).padStart(2, '0')}`),
    };
  }

  private formatMonthVn(payrollMonth: string): string {
    const [year, month] = payrollMonth.split('-');
    return `${month}/${year}`;
  }

  private serializePeriod(row: {
    id: string;
    year: number;
    month: number;
    payrollMonth: string;
    status: PayrollPeriodStatus;
    lockedAt: Date | null;
    lockedById: string | null;
    lockedBy?: { id: string; fullName: string } | null;
    lockNote: string | null;
    unlockedAt: Date | null;
    unlockedById: string | null;
    unlockedBy?: { id: string; fullName: string } | null;
    unlockReason: string | null;
    createdAt: Date;
    updatedAt: Date;
  }): PayrollPeriodRecord {
    return {
      id: row.id,
      year: row.year,
      month: row.month,
      payrollMonth: row.payrollMonth,
      status: row.status,
      lockedAt: row.lockedAt?.toISOString() ?? null,
      lockedById: row.lockedById ?? null,
      lockedByName: row.lockedBy?.fullName ?? null,
      lockNote: row.lockNote ?? null,
      unlockedAt: row.unlockedAt?.toISOString() ?? null,
      unlockedById: row.unlockedById ?? null,
      unlockedByName: row.unlockedBy?.fullName ?? null,
      unlockReason: row.unlockReason ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
