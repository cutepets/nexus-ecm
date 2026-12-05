import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@nexus/database';
import ExcelJS from 'exceljs';
import {
  branchIdsForPeriod,
  permissionScope,
  RequestUser,
} from '../../../common/decorators/current-user.decorator';
import {
  DEFAULT_COMPANY_TIMEZONE,
  isoDateInTimeZone,
  loadCompanyTimezone,
  resolveSafeTimezone,
  workDateFromIsoDate,
  workDateInTimeZone,
} from '../../../common/utils/company-time';
import { AuditContext, AuditService } from '../../../core/audit/audit.service';
import { NotificationService } from '../../../core/notification/notification.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { StorageService } from '../../../core/storage/storage.service';
import {
  ConfirmPayslipDto,
  CreatePayslipLineItemDto,
  EnsurePayslipDto,
  ExportPayslipsQueryDto,
  ListMyPayslipsQueryDto,
  ListPayslipsQueryDto,
  PAYSLIP_EDITABLE_FIELDS,
  PAYSLIP_EDITABLE_FIELD_LABELS,
  PAYSLIP_HISTORY_ACTION_LABELS,
  PAYSLIP_LINE_ITEM_TYPES,
  PAYSLIP_LINE_ITEM_TYPE_LABELS,
  PAYSLIP_PERMISSIONS,
  PAYSLIP_STATUS_LABELS,
  PayPayslipDto,
  PayslipFilterQueryDto,
  PayslipInputEditItemDto,
  PrintBatchPayslipsDto,
  REWARD_PENALTY_TYPE_LABELS,
  RecalculatePayslipDto,
  ReopenPayslipDto,
  ReplacePayslipLineItemsDto,
  UpdatePayslipInputsDto,
  UpdatePayslipLineItemDto,
  isRewardPenaltyBonusType,
  type GracePoolSummary,
  type PayslipAttendanceBonusDetail,
  type PayslipBonusBreakdownItem,
  type PayslipCompanyInfoDto,
  type PayslipCompensationSnapshot,
  type PayslipDailyBreakdownItem,
  type PayslipDeductionBreakdownItem,
  type PayslipDetailResponse,
  type PayslipEditableField,
  type PayslipFieldSource,
  type PayslipHistoryAction,
  type PayslipHistoryItem,
  type PayslipHistoryResponse,
  type PayslipInputItem,
  type PayslipLineItem,
  type PayslipLineItemType,
  type PayslipListItem,
  type PayslipListResponse,
  type PayslipListSortBy,
  type PayslipListSummary,
  type PayslipPolicySnapshot,
  type PayslipRewardPenaltyLine,
  type PayslipSalarySegment,
  type PayslipSelfListItem,
  type PayslipSelfListResponse,
  type PayslipStatus,
  type PayslipWarning,
  type PrintBatchPayslipsResponse,
  type RewardPenaltyType,
} from './dto';
import { PayslipCalculationEngine } from './payslip-calculation.engine';
import {
  buildCarryoverAutoReason,
  computePreviousPeriodCarryover,
  normalizeSignedAmount,
} from './payslip-carryover.util';
import type {
  PayslipCalculationResult,
  PayslipEngineInputOverride,
  PayslipEngineLineItemInput,
} from './payslip-engine.types';
import { PayslipSyncService } from './payslip-sync.service';

const PAYROLL_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const ISO_DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MIN_REASON_LENGTH = 3;
const MAX_NOTE_LENGTH = 1000;
const MAX_LINE_ITEM_AMOUNT = 2_000_000_000;
const MAX_SIGNED_PREVIOUS_BALANCE = 2_000_000_000;
const MAX_LINE_ITEM_REASON_LENGTH = 500;
const MAX_LINE_ITEMS_PER_REPLACE = 100;
const DEFAULT_LIST_PAGE_SIZE = 50;
const MAX_LIST_PAGE_SIZE = 500;
const MAX_PRINT_BATCH_SIZE = 100;
const EDITABLE_FIELD_SET = new Set<string>(PAYSLIP_EDITABLE_FIELDS);
const LINE_ITEM_TYPE_SET = new Set<string>(PAYSLIP_LINE_ITEM_TYPES);

const LINE_ITEM_TYPE_TO_FIELD_KEY: Record<
  PayslipLineItemType,
  'otherBonus' | 'otherDeduction' | 'advanceDeduction'
> = {
  OTHER_BONUS: 'otherBonus',
  OTHER_PENALTY: 'otherDeduction',
  SALARY_ADVANCE: 'advanceDeduction',
};

const FIELD_KEY_TO_LINE_ITEM_TYPE: Partial<
  Record<PayslipEditableField, PayslipLineItemType>
> = {
  otherBonus: 'OTHER_BONUS',
  otherDeduction: 'OTHER_PENALTY',
  advanceDeduction: 'SALARY_ADVANCE',
};

const LINE_ITEM_TYPE_ORDER: Record<PayslipLineItemType, number> = {
  OTHER_BONUS: 0,
  OTHER_PENALTY: 1,
  SALARY_ADVANCE: 2,
};

const PAYSLIP_LIST_INCLUDE = {
  employee: {
    select: {
      id: true,
      employeeNo: true,
      fullName: true,
      primaryBranchId: true,
      jobTitle: true,
      department: { select: { id: true, name: true } },
      position: { select: { id: true, title: true } },
    },
  },
  branch: { select: { id: true, code: true, name: true } },
  inputs: {
    select: {
      fieldKey: true,
      source: true,
      reason: true,
    },
  },
  lineItems: {
    select: {
      id: true,
      type: true,
      amount: true,
      reason: true,
      advanceDate: true,
      sortOrder: true,
      createdAt: true,
    },
    orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }],
  },
  histories: {
    orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
    take: 1,
    include: {
      actor: { select: { id: true, fullName: true } },
    },
  },
} satisfies Prisma.PayslipInclude;

type PayslipListRow = Prisma.PayslipGetPayload<{
  include: typeof PAYSLIP_LIST_INCLUDE;
}>;

const PAYSLIP_SUMMARY_SELECT = {
  status: true,
  salaryByWorkUnits: true,
  totalBonus: true,
  grossPay: true,
  totalDeductions: true,
  previousDebt: true,
  netPay: true,
  paidAmount: true,
  warnings: true,
} satisfies Prisma.PayslipSelect;

type PayslipSummaryRow = Prisma.PayslipGetPayload<{
  select: typeof PAYSLIP_SUMMARY_SELECT;
}>;

const AUTO_DEFAULT_SOURCE_FIELDS = [
  'salaryByWorkUnits',
  'attendanceBonus',
  'holidayBonus',
  'pointBonus',
  'salesRevenue',
  'spaRevenue',
  'hotelBonus',
  'otherBonus',
  'latePenalty',
  'missingPunchPenalty',
  'workPenalty',
  'workCompensationPenalty',
  'socialInsuranceDeduction',
  'otherDeduction',
  'advanceDeduction',
  'previousDebt',
] as const;

const PAYSLIP_DETAIL_INCLUDE = {
  employee: {
    select: {
      id: true,
      employeeNo: true,
      fullName: true,
      userId: true,
      primaryBranchId: true,
      jobTitle: true,
      department: { select: { id: true, name: true } },
      position: { select: { id: true, title: true } },
    },
  },
  branch: { select: { id: true, code: true, name: true } },
  timesheetConfirmedBy: { select: { id: true, fullName: true } },
  paidBy: { select: { id: true, fullName: true } },
  reopenedBy: { select: { id: true, fullName: true } },
  inputs: {
    orderBy: [{ fieldKey: 'asc' as const }],
    include: {
      updatedBy: { select: { id: true, fullName: true } },
    },
  },
  lineItems: {
    orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }],
    include: {
      createdBy: { select: { id: true, fullName: true } },
    },
  },
  histories: {
    orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
    include: {
      actor: { select: { id: true, fullName: true } },
    },
  },
} satisfies Prisma.PayslipInclude;

type PayslipDetailRecord = Prisma.PayslipGetPayload<{
  include: typeof PAYSLIP_DETAIL_INCLUDE;
}>;

type PayslipHistoryRow = PayslipDetailRecord['histories'][number];

type PayslipScopeTarget = {
  id: string;
  employeeId: string;
  branchId: string | null;
  payrollMonth: string;
  employee?: {
    primaryBranchId: string | null;
  } | null;
};

@Injectable()
export class PayslipsService {
  private readonly logger = new Logger(PayslipsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: PayslipCalculationEngine,
    private readonly payslipSync: PayslipSyncService,
    private readonly audit: AuditService,
    @Optional() private readonly notifications?: NotificationService,
    @Optional() private readonly storage?: StorageService,
  ) {}

  /**
   * P2 Payroll Board List API (`GET /api/v1/payroll/payslips`).
   * - Scoped strictly by `payslip:read` (`ALL` / `BRANCH` / `SELF`).
   * - Supports filtering, sorting, large `pageSize` up to 500 (for list printing),
   *   and computes `summary` over the ENTIRE filtered dataset (not only current page).
   */
  async listPayslips(
    query: ListPayslipsQueryDto,
    user: RequestUser,
  ): Promise<PayslipListResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'NONE') {
      throw new ForbiddenException('Không có quyền xem danh sách phiếu lương');
    }

    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(
      MAX_LIST_PAGE_SIZE,
      Math.max(1, query.pageSize ?? DEFAULT_LIST_PAGE_SIZE),
    );

    const companyTimezone =
      scope === 'BRANCH' && !query.payrollMonth
        ? await loadCompanyTimezone(this.prisma)
        : DEFAULT_COMPANY_TIMEZONE;
    const filterResult = this.buildListWhere(query, user, scope, companyTimezone);
    if (filterResult.empty) {
      return {
        items: [],
        total: 0,
        page,
        pageSize,
        totalPages: 0,
        summary: this.emptyListSummary(),
      };
    }

    const orderBy = this.buildListOrderBy(query);
    const [rows, summaryRows] = await Promise.all([
      this.prisma.payslip.findMany({
        where: filterResult.where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: PAYSLIP_LIST_INCLUDE,
      }),
      this.prisma.payslip.findMany({
        where: filterResult.where,
        select: PAYSLIP_SUMMARY_SELECT,
      }),
    ]);

    const summary = this.computeListSummary(summaryRows);
    const total = summary.totalCount;

    return {
      items: rows.map((row) => this.serializeListItem(row)),
      total,
      page,
      pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      summary,
    };
  }

  /**
   * P2/P3 Excel Export API (`GET /api/v1/payroll/payslips/export`).
   * - Allowed ONLY for `ALL` scope (`admin`, `hr`) with `payslip:export`.
   * - Uses identical filters & sort order as `listPayslips` (without pagination).
   * - Generates a formatted `.xlsx` workbook via ExcelJS with a totals footer row
   *   and writes an `EXPORT` AuditLog record.
   */
  async exportExcel(
    query: ExportPayslipsQueryDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<{ buffer: Buffer; filename: string; count: number }> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.EXPORT);
    if (scope !== 'ALL') {
      throw new ForbiddenException(
        'Chỉ Admin hoặc Nhân sự (HR) mới có quyền xuất Excel bảng lương',
      );
    }

    const filterResult = this.buildListWhere(query, user, 'ALL');
    const orderBy = this.buildListOrderBy(query);
    const rows = filterResult.empty
      ? []
      : await this.prisma.payslip.findMany({
          where: filterResult.where,
          orderBy,
          include: PAYSLIP_LIST_INCLUDE,
        });

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Nexus ECM';
    workbook.created = new Date();
    const sheetName = query.payrollMonth
      ? `BangLuong_${query.payrollMonth}`
      : 'BangLuong';
    const sheet = workbook.addWorksheet(sheetName.slice(0, 31));

    const hasHolidayBonusColumn = rows.some(
      (row) => this.toNumber(row.holidayBonus) > 0,
    );

    const columns: Array<Partial<ExcelJS.Column>> = [
      { header: 'STT', key: 'index', width: 6 },
      { header: 'Kỳ lương', key: 'payrollMonth', width: 12 },
      { header: 'Mã phiếu', key: 'idLabel', width: 16 },
      { header: 'Mã NV', key: 'employeeNo', width: 12 },
      { header: 'Họ và tên', key: 'fullName', width: 26 },
      { header: 'Chi nhánh', key: 'branchName', width: 22 },
      { header: 'Loại hình', key: 'employmentKind', width: 12 },
      { header: 'Công chuẩn', key: 'standardWorkUnits', width: 12 },
      { header: 'Tổng giờ', key: 'totalHours', width: 12 },
      { header: 'Công thực tế', key: 'actualWorkUnits', width: 13 },
      { header: 'Lương CB (1)', key: 'baseSalary', width: 16 },
      { header: 'Phụ cấp thâm niên (2)', key: 'seniorityAllowance', width: 18 },
      { header: 'Phụ cấp trách nhiệm (3)', key: 'responsibilityAllowance', width: 18 },
      { header: 'Lương theo công', key: 'salaryByWorkUnits', width: 18 },
      { header: 'Thưởng chuyên cần', key: 'attendanceBonus', width: 16 },
      ...(hasHolidayBonusColumn
        ? [{ header: 'Thưởng ngày lễ', key: 'holidayBonus', width: 16 }]
        : []),
      { header: 'Thưởng điểm', key: 'pointBonus', width: 15 },
      { header: 'Thưởng DS', key: 'salesBonus', width: 15 },
      { header: 'Thưởng SPA', key: 'spaBonus', width: 15 },
      { header: 'Thưởng Hotel', key: 'hotelBonus', width: 15 },
      { header: 'Thưởng khác', key: 'otherBonus', width: 15 },
      { header: 'Tổng Thưởng', key: 'totalBonus', width: 16 },
      { header: 'Tổng Lương+Thưởng', key: 'grossPay', width: 19 },
      { header: 'Phạt đi muộn', key: 'latePenalty', width: 15 },
      { header: 'Phạt quên chấm', key: 'missingPunchPenalty', width: 15 },
      { header: 'Phạt công việc (GĐ2)', key: 'workPenalty', width: 18 },
      { header: 'Đền công việc (GĐ2)', key: 'workCompensationPenalty', width: 18 },
      { header: 'BHXH', key: 'socialInsuranceDeduction', width: 15 },
      { header: 'Tạm ứng', key: 'advanceDeduction', width: 15 },
      { header: 'Trừ khác', key: 'otherDeduction', width: 15 },
      { header: 'Nợ/Dư kỳ trước', key: 'previousDebt', width: 16 },
      { header: 'Tổng khấu trừ', key: 'totalDeductions', width: 16 },
      { header: 'Thực nhận', key: 'netPay', width: 18 },
      { header: 'Đã trả', key: 'paidAmount', width: 16 },
      { header: 'Trạng thái', key: 'status', width: 16 },
      { header: 'Cảnh báo', key: 'warnings', width: 34 },
    ];
    sheet.columns = columns;

    const totals = {
      totalHours: 0,
      actualWorkUnits: 0,
      baseSalary: 0,
      seniorityAllowance: 0,
      responsibilityAllowance: 0,
      salaryByWorkUnits: 0,
      attendanceBonus: 0,
      holidayBonus: 0,
      pointBonus: 0,
      salesBonus: 0,
      spaBonus: 0,
      hotelBonus: 0,
      otherBonus: 0,
      totalBonus: 0,
      grossPay: 0,
      latePenalty: 0,
      missingPunchPenalty: 0,
      workPenalty: 0,
      workCompensationPenalty: 0,
      socialInsuranceDeduction: 0,
      advanceDeduction: 0,
      otherDeduction: 0,
      previousDebt: 0,
      totalDeductions: 0,
      netPay: 0,
      paidAmount: 0,
    };

    const excelRows = rows.map((row, idx) => {
      const item = this.serializeListItem(row);
      const paidAmount = item.paidAmount ?? 0;

      totals.totalHours += item.totalHours;
      totals.actualWorkUnits += item.actualWorkUnits;
      totals.baseSalary += item.baseSalary;
      totals.seniorityAllowance += item.seniorityAllowance;
      totals.responsibilityAllowance += item.responsibilityAllowance;
      totals.salaryByWorkUnits += item.salaryByWorkUnits;
      totals.attendanceBonus += item.attendanceBonus;
      totals.holidayBonus += item.holidayBonus;
      totals.pointBonus += item.pointBonus;
      totals.salesBonus += item.salesBonus;
      totals.spaBonus += item.spaBonus;
      totals.hotelBonus += item.hotelBonus;
      totals.otherBonus += item.otherBonus;
      totals.totalBonus += item.totalBonus;
      totals.grossPay += item.grossPay;
      totals.latePenalty += item.latePenalty;
      totals.missingPunchPenalty += item.missingPunchPenalty;
      totals.workPenalty += item.workPenalty;
      totals.workCompensationPenalty += item.workCompensationPenalty;
      totals.socialInsuranceDeduction += item.socialInsuranceDeduction;
      totals.advanceDeduction += item.advanceDeduction;
      totals.otherDeduction += item.otherDeduction;
      totals.previousDebt += item.previousDebt;
      totals.totalDeductions += item.totalDeductions;
      totals.netPay += item.netPay;
      totals.paidAmount += paidAmount;

      return {
        index: idx + 1,
        payrollMonth: item.payrollMonth,
        idLabel: item.idLabel,
        employeeNo: item.employeeNo,
        fullName: item.fullName,
        branchName: item.branchName ?? '',
        employmentKind:
          item.employmentKind === 'FULL_TIME' ? 'Full-time' : 'Part-time',
        standardWorkUnits: item.standardWorkUnits,
        totalHours: item.totalHours,
        actualWorkUnits: item.actualWorkUnits,
        baseSalary: item.baseSalary,
        seniorityAllowance: item.seniorityAllowance,
        responsibilityAllowance: item.responsibilityAllowance,
        salaryByWorkUnits: item.salaryByWorkUnits,
        attendanceBonus: item.attendanceBonus,
        holidayBonus: item.holidayBonus,
        pointBonus: item.pointBonus,
        salesBonus: item.salesBonus,
        spaBonus: item.spaBonus,
        hotelBonus: item.hotelBonus,
        otherBonus: item.otherBonus,
        totalBonus: item.totalBonus,
        grossPay: item.grossPay,
        latePenalty: item.latePenalty,
        missingPunchPenalty: item.missingPunchPenalty,
        workPenalty: item.workPenalty,
        workCompensationPenalty: item.workCompensationPenalty,
        socialInsuranceDeduction: item.socialInsuranceDeduction,
        advanceDeduction: item.advanceDeduction,
        otherDeduction: item.otherDeduction,
        previousDebt: item.previousDebt,
        totalDeductions: item.totalDeductions,
        netPay: item.netPay,
        paidAmount,
        status: PAYSLIP_STATUS_LABELS[item.status] ?? item.status,
        warnings: item.warnings.map((w) => w.message).join('; '),
      };
    });

    if (excelRows.length > 0) {
      sheet.addRows(excelRows);
    }

    const totalRow = sheet.addRow({
      index: '',
      payrollMonth: '',
      idLabel: '',
      employeeNo: '',
      fullName: `Tổng cộng (${rows.length} phiếu)`,
      branchName: '',
      employmentKind: '',
      standardWorkUnits: '',
      totalHours: this.round2(totals.totalHours),
      actualWorkUnits: this.round2(totals.actualWorkUnits),
      baseSalary: this.round2(totals.baseSalary),
      seniorityAllowance: this.round2(totals.seniorityAllowance),
      responsibilityAllowance: this.round2(totals.responsibilityAllowance),
      salaryByWorkUnits: this.round2(totals.salaryByWorkUnits),
      attendanceBonus: this.round2(totals.attendanceBonus),
      holidayBonus: this.round2(totals.holidayBonus),
      pointBonus: this.round2(totals.pointBonus),
      salesBonus: this.round2(totals.salesBonus),
      spaBonus: this.round2(totals.spaBonus),
      hotelBonus: this.round2(totals.hotelBonus),
      otherBonus: this.round2(totals.otherBonus),
      totalBonus: this.round2(totals.totalBonus),
      grossPay: this.round2(totals.grossPay),
      latePenalty: this.round2(totals.latePenalty),
      missingPunchPenalty: this.round2(totals.missingPunchPenalty),
      workPenalty: this.round2(totals.workPenalty),
      workCompensationPenalty: this.round2(totals.workCompensationPenalty),
      socialInsuranceDeduction: this.round2(totals.socialInsuranceDeduction),
      advanceDeduction: this.round2(totals.advanceDeduction),
      otherDeduction: this.round2(totals.otherDeduction),
      previousDebt: this.round2(totals.previousDebt),
      totalDeductions: this.round2(totals.totalDeductions),
      netPay: this.round2(totals.netPay),
      paidAmount: this.round2(totals.paidAmount),
      status: '',
      warnings: '',
    });

    const currencyKeys = [
      'baseSalary',
      'seniorityAllowance',
      'responsibilityAllowance',
      'salaryByWorkUnits',
      'attendanceBonus',
      ...(hasHolidayBonusColumn ? ['holidayBonus'] : []),
      'pointBonus',
      'salesBonus',
      'spaBonus',
      'hotelBonus',
      'otherBonus',
      'totalBonus',
      'grossPay',
      'latePenalty',
      'missingPunchPenalty',
      'workPenalty',
      'workCompensationPenalty',
      'socialInsuranceDeduction',
      'advanceDeduction',
      'otherDeduction',
      'previousDebt',
      'totalDeductions',
      'netPay',
      'paidAmount',
    ] as const;

    for (const key of currencyKeys) {
      sheet.getColumn(key).numFmt = '#,##0';
    }
    sheet.getColumn('totalHours').numFmt = '#,##0.##';
    sheet.getColumn('actualWorkUnits').numFmt = '#,##0.##';

    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF5422A5' },
    };
    headerRow.alignment = { vertical: 'middle' };

    totalRow.font = { bold: true };
    totalRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFF3EEFA' },
    };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const payrollMonths = [...new Set(rows.map((r) => r.payrollMonth))].sort();
    const companyTimezone = await loadCompanyTimezone(this.prisma);
    const todayIso = isoDateInTimeZone(new Date(), companyTimezone);
    const filename = query.payrollMonth
      ? `bang-luong-${query.payrollMonth}.xlsx`
      : `bang-luong-${todayIso}.xlsx`;

    await this.audit.record({
      action: 'EXPORT',
      entity: 'Payslip',
      after: {
        action: 'payslip.export',
        format: 'xlsx',
        filename,
        count: rows.length,
        payrollMonths,
        filters: {
          payrollMonth: query.payrollMonth ?? null,
          branchId: query.branchId ?? null,
          employeeId: query.employeeId ?? null,
          status: query.status ?? null,
          employmentType: query.employmentType ?? null,
          search: (query.search ?? query.q ?? '').trim() || null,
          hasWarning: query.hasWarning ?? null,
          negativeNetPay: query.negativeNetPay ?? null,
        },
        actorId: user.id,
      },
      ctx,
    });

    return { buffer, filename, count: rows.length };
  }

  /**
   * Batch Print API (`POST /api/v1/payroll/payslips/print-batch`, Plan Section 18).
   * - Validates 1..100 `payslipIds`, deduplicates while preserving order.
   * - Strictly enforces `ALL` / `BRANCH` / `SELF` scope on EVERY payslip:
   *   if even 1 payslip is outside caller's scope -> `403 Forbidden` (no partial data).
   * - If any requested `payslipId` does not exist -> `404 NotFound`.
   * - Returns full `PayslipDetailResponse[]` in requested order + writes `AuditLog`
   *   (`action: 'payslip.print_batch'` in audit metadata) and `PayslipHistory`
   *   (`action: PRINT_BATCH`) for every printed payslip.
   */
  async printBatch(
    dto: PrintBatchPayslipsDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PrintBatchPayslipsResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'NONE') {
      throw new ForbiddenException('Không có quyền xem hoặc in phiếu lương');
    }

    if (!Array.isArray(dto?.payslipIds) || dto.payslipIds.length === 0) {
      throw new BadRequestException('Cần chọn ít nhất 1 phiếu lương để in');
    }
    if (dto.payslipIds.length > MAX_PRINT_BATCH_SIZE) {
      throw new BadRequestException(
        `Chỉ được in tối đa ${MAX_PRINT_BATCH_SIZE} phiếu lương trong một lần`,
      );
    }

    const orderedIds: string[] = [];
    const seen = new Set<string>();
    for (const rawId of dto.payslipIds) {
      const normalized = typeof rawId === 'string' ? rawId.trim() : '';
      if (!normalized) {
        throw new BadRequestException('ID phiếu lương không được để trống');
      }
      if (!seen.has(normalized)) {
        seen.add(normalized);
        orderedIds.push(normalized);
      }
    }

    if (scope === 'SELF' && !user.employeeId) {
      throw new ForbiddenException('Chỉ được in phiếu lương của chính mình');
    }

    const records = await this.prisma.payslip.findMany({
      where: { id: { in: orderedIds } },
      include: PAYSLIP_DETAIL_INCLUDE,
    });

    // Strict per-payslip authorization check BEFORE returning any data or writing audit
    for (const record of records) {
      this.assertCanRead(record, user);
    }

    const byId = new Map(records.map((r) => [r.id, r]));
    const missingIds = orderedIds.filter((id) => !byId.has(id));
    if (missingIds.length > 0) {
      throw new NotFoundException(
        `Không tìm thấy ${missingIds.length} phiếu lương trong danh sách in`,
      );
    }

    const orderedRecords = orderedIds.map((id) => byId.get(id)!);
    const companyInfo = await this.loadPayslipCompanyInfo();
    const rewardPenaltiesMap = await this.loadApprovedRewardPenaltiesBatch(
      orderedRecords,
      companyInfo.timezone,
    );

    const items = await Promise.all(
      orderedRecords.map((record) =>
        this.buildDetailResponse(
          record,
          rewardPenaltiesMap.get(`${record.employeeId}::${record.payrollMonth}`),
          companyInfo,
        ),
      ),
    );

    const printedAt = new Date();
    const payrollMonths = [
      ...new Set(orderedRecords.map((r) => r.payrollMonth)),
    ].sort();

    const historyRows: Prisma.PayslipHistoryCreateManyInput[] =
      orderedRecords.map((record) => ({
        payslipId: record.id,
        action: 'PRINT_BATCH',
        fromStatus: record.status,
        toStatus: record.status,
        reason: `In hàng loạt ${orderedIds.length} phiếu lương`,
        metadata: {
          batchSize: orderedIds.length,
          payslipIds: orderedIds,
          printedAt: printedAt.toISOString(),
        } as Prisma.InputJsonValue,
        actorId: user.id,
      }));

    if (this.prisma.payslipHistory?.createMany) {
      await this.prisma.payslipHistory.createMany({ data: historyRows });
    } else if (this.prisma.payslipHistory?.create) {
      for (const row of historyRows) {
        await this.prisma.payslipHistory.create({ data: row });
      }
    }

    await this.audit.record({
      action: 'EXPORT',
      entity: 'Payslip',
      entityId: orderedIds.length === 1 ? orderedIds[0] : undefined,
      after: {
        action: 'payslip.print_batch',
        payslipIds: orderedIds,
        count: orderedIds.length,
        payrollMonths,
        actorId: user.id,
        printedAt: printedAt.toISOString(),
      },
      ctx,
    });

    return {
      items,
      total: items.length,
      printedAt: printedAt.toISOString(),
      companyInfo,
    };
  }

  /**
   * P4 SELF API: lists only the current authenticated user's own payslips.
   * Never exposes any other employee's payslip data.
   */
  async listMyPayslips(
    query: ListMyPayslipsQueryDto,
    user: RequestUser,
  ): Promise<PayslipSelfListResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'NONE') {
      throw new ForbiddenException('Không có quyền xem phiếu lương');
    }

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 12;

    if (!user.employeeId) {
      return { items: [], total: 0, page, pageSize, totalPages: 0 };
    }

    const where: Prisma.PayslipWhereInput = {
      employeeId: user.employeeId,
    };

    if (query.payrollMonth) {
      where.payrollMonth = query.payrollMonth;
    } else if (query.year) {
      where.payrollMonth = { startsWith: `${query.year}-` };
    }

    if (query.status) {
      where.status = query.status;
    }

    const [total, rows, companyInfo] = await Promise.all([
      this.prisma.payslip.count({ where }),
      this.prisma.payslip.findMany({
        where,
        orderBy: [{ payrollMonth: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          idLabel: true,
          payrollMonth: true,
          employeeId: true,
          branchId: true,
          employeeNoSnapshot: true,
          fullNameSnapshot: true,
          employmentTypeSnapshot: true,
          branchNameSnapshot: true,
          status: true,
          hoursPerWorkUnit: true,
          standardWorkUnits: true,
          actualWorkUnits: true,
          totalHours: true,
          probationDays: true,
          officialDays: true,
          salaryByWorkUnits: true,
          holidayBonus: true,
          totalBonus: true,
          grossPay: true,
          totalDeductions: true,
          previousDebt: true,
          netPay: true,
          paidAmount: true,
          warnings: true,
          needsRecalc: true,
          calculatedAt: true,
          timesheetConfirmedAt: true,
          paidAt: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.loadPayslipCompanyInfo(),
    ]);

    const items: PayslipSelfListItem[] = rows.map((row) => {
      const grossPay = this.toNumber(row.grossPay);
      return {
        id: row.id,
        idLabel: row.idLabel,
        payrollMonth: row.payrollMonth,
        employeeId: row.employeeId,
        branchId: row.branchId,
        employeeNo: row.employeeNoSnapshot,
        fullName: row.fullNameSnapshot,
        employmentKind: row.employmentTypeSnapshot,
        branchName: row.branchNameSnapshot,
        status: row.status,
        hoursPerWorkUnit: this.toNumber(row.hoursPerWorkUnit),
        standardWorkUnits: row.standardWorkUnits,
        actualWorkUnits: this.toNumber(row.actualWorkUnits),
        totalHours: this.toNumber(row.totalHours),
        probationDays: row.probationDays,
        officialDays: row.officialDays,
        salaryByWorkUnits: this.toNumber(row.salaryByWorkUnits),
        holidayBonus: this.toNumber(row.holidayBonus),
        totalBonus: this.toNumber(row.totalBonus),
        grossPay,
        grossTotal: grossPay,
        totalDeductions: this.toNumber(row.totalDeductions),
        previousDebt: this.toNumber(row.previousDebt),
        previousBalance: this.toNumber(row.previousDebt),
        netPay: this.toNumber(row.netPay),
        paidAmount: row.paidAmount !== null ? this.toNumber(row.paidAmount) : null,
        warnings: this.parseJsonArray<PayslipWarning>(row.warnings),
        needsRecalc: row.needsRecalc,
        calculatedAt: row.calculatedAt?.toISOString() ?? null,
        timesheetConfirmedAt: row.timesheetConfirmedAt?.toISOString() ?? null,
        paidAt: row.paidAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });

    return {
      items,
      total,
      page,
      pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      companyInfo,
    };
  }

  /**
   * Ensures a single payslip exists for `(employeeId, payrollMonth)` and
   * synchronously calculates it if it is a new or dirty `DRAFT`.
   */
  async ensureForEmployeeMonth(
    dto: EnsurePayslipDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDetailResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.UPDATE);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException('Không có quyền khởi tạo hoặc đồng bộ phiếu lương');
    }
    if (!PAYROLL_MONTH_PATTERN.test(dto.payrollMonth)) {
      throw new BadRequestException('payrollMonth phải có định dạng YYYY-MM');
    }

    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, deletedAt: null },
      select: {
        id: true,
        primaryBranchId: true,
        branchAssignments: {
          select: {
            branchId: true,
            effectiveFrom: true,
            effectiveTo: true,
          },
        },
      },
    });
    if (!employee) {
      throw new NotFoundException('Không tìm thấy nhân viên');
    }

    if (scope === 'BRANCH') {
      const allowedBranchIds = this.resolveManagedBranchIds(user, dto.payrollMonth);
      const { monthStartDb, monthEndDb } = this.monthRangeDb(dto.payrollMonth);
      const employeeBranchIds = new Set<string>();
      if (employee.primaryBranchId) employeeBranchIds.add(employee.primaryBranchId);
      for (const assignment of employee.branchAssignments ?? []) {
        if (
          assignment.effectiveFrom <= monthEndDb &&
          (!assignment.effectiveTo || assignment.effectiveTo >= monthStartDb)
        ) {
          employeeBranchIds.add(assignment.branchId);
        }
      }
      const inManagedBranch = allowedBranchIds.some((id) =>
        employeeBranchIds.has(id),
      );
      if (!inManagedBranch) {
        throw new ForbiddenException(
          'Không có quyền tạo phiếu lương cho nhân viên ngoài chi nhánh quản lý',
        );
      }
    }

    const ensured = await this.payslipSync.ensureDraft(
      dto.employeeId,
      dto.payrollMonth,
      'api:ensure',
    );
    if (!ensured.payslipId) {
      throw new BadRequestException('Không thể khởi tạo phiếu lương cho nhân viên này');
    }

    const record = await this.prisma.payslip.findUnique({
      where: { id: ensured.payslipId },
      select: { id: true, status: true, needsRecalc: true, calculatedAt: true },
    });
    if (!record) {
      throw new NotFoundException('Không tìm thấy phiếu lương sau khi khởi tạo');
    }

    if (record.status === 'DRAFT' && (ensured.created || record.needsRecalc || !record.calculatedAt)) {
      return this.recalculate(
        record.id,
        { reason: ensured.created ? 'Tính phiếu lương ngay sau khi khởi tạo' : 'Đồng bộ tính lại phiếu lương' },
        user,
        ctx,
      );
    }

    return this.getDetailById(record.id, user);
  }

  /**
   * P3 & P4 Detail API: returns full payslip breakdown, inputs (with AUTO/MANUAL/API source),
   * approved GĐ2 reward/penalty lines for this employee-month, and history.
   */
  async getDetailById(id: string, user: RequestUser): Promise<PayslipDetailResponse> {
    const record = await this.loadDetailOrThrow(id);
    this.assertCanRead(record, user);
    return this.buildDetailResponse(record);
  }

  /**
   * Returns append-only PayslipHistory entries (newest first) with actor names.
   */
  async getHistory(id: string, user: RequestUser): Promise<PayslipHistoryResponse> {
    const target = await this.prisma.payslip.findUnique({
      where: { id },
      select: {
        id: true,
        employeeId: true,
        branchId: true,
        payrollMonth: true,
        employee: { select: { primaryBranchId: true } },
      },
    });
    if (!target) {
      throw new NotFoundException('Không tìm thấy phiếu lương');
    }
    this.assertCanRead(target, user);

    const rows = await this.prisma.payslipHistory.findMany({
      where: { payslipId: id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        actor: { select: { id: true, fullName: true } },
      },
    });

    const items = rows.map((row) => this.serializeHistory(row));
    return {
      payslipId: id,
      items,
      total: items.length,
    };
  }

  /**
   * Synchronously recalculates a DRAFT payslip using PayslipCalculationEngine.
   * Preserves 100% of MANUAL (and API) PayslipInput overrides.
   */
  async recalculate(
    id: string,
    dto: RecalculatePayslipDto | undefined,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDetailResponse> {
    const existing = await this.loadDetailOrThrow(id);
    this.assertCanWrite(existing, user, PAYSLIP_PERMISSIONS.UPDATE);
    await this.assertPayslipEditable(existing, 'tính lại phiếu lương');

    const result = await this.engine.calculateForEmployeeMonth(
      existing.employeeId,
      existing.payrollMonth,
      { payslipId: existing.id },
    );

    const now = new Date();
    const computedData = this.buildComputedUpdateData(result, now, {
      syncNote: false,
    });
    const beforeSummary = this.extractAuditSummary(existing);
    const afterSummary = this.extractResultAuditSummary(result, 'DRAFT');
    const historyReason = dto?.reason?.trim() || 'Tính lại phiếu lương thủ công';

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payslip.updateMany({
        where: { id: existing.id, status: 'DRAFT' },
        data: {
          ...computedData,
          needsRecalc: false,
          dirtySince: null,
          recalcLockedAt: null,
          recalcError: null,
          recalcUpdatedAt: now,
          recalcVersion: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Phiếu lương đã thay đổi trạng thái, không thể tính lại',
        );
      }

      if (result.fieldSources.previousDebt === 'AUTO') {
        if (result.previousDebt !== 0 && tx.payslipInput?.upsert) {
          const prevMonth = this.getPreviousPayrollMonth(existing.payrollMonth);
          await tx.payslipInput.upsert({
            where: {
              payslipId_fieldKey: {
                payslipId: existing.id,
                fieldKey: 'previousDebt',
              },
            },
            create: {
              payslipId: existing.id,
              fieldKey: 'previousDebt',
              numericValue: new Prisma.Decimal(result.previousDebt),
              source: 'AUTO',
              reason: buildCarryoverAutoReason(result.previousDebt, prevMonth),
            },
            update: {
              numericValue: new Prisma.Decimal(result.previousDebt),
              source: 'AUTO',
              reason: buildCarryoverAutoReason(result.previousDebt, prevMonth),
            },
          });
        } else if (result.previousDebt === 0 && tx.payslipInput?.deleteMany) {
          await tx.payslipInput.deleteMany({
            where: {
              payslipId: existing.id,
              fieldKey: 'previousDebt',
              source: 'AUTO',
            },
          });
        }
      }

      await tx.payslipHistory.create({
        data: {
          payslipId: existing.id,
          action: 'RECALCULATED',
          fromStatus: 'DRAFT',
          toStatus: 'DRAFT',
          beforeValue: beforeSummary as Prisma.InputJsonValue,
          afterValue: afterSummary as Prisma.InputJsonValue,
          reason: historyReason,
          metadata: {
            manualTrigger: true,
            warningCount: result.warnings.length,
          } as Prisma.InputJsonValue,
          actorId: user.id,
        },
      });
    });

    await this.audit.record({
      action: 'UPDATE',
      entity: 'Payslip',
      entityId: existing.id,
      before: beforeSummary,
      after: afterSummary,
      ctx,
    });

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  /**
   * Manual edit / reset-to-AUTO for one or more editable cells (including previousDebt & note).
   * Requires a valid reason (>= 3 chars), only allowed in DRAFT, writes MANUAL_EDIT history
   * + AuditLog, and synchronously recalculates totals.
   */
  async updateInputs(
    id: string,
    dto: UpdatePayslipInputsDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDetailResponse> {
    const existing = await this.loadDetailOrThrow(id);
    this.assertCanWrite(existing, user, PAYSLIP_PERMISSIONS.UPDATE);
    await this.assertPayslipEditable(
      existing,
      'chỉnh sửa tay các khoản trên phiếu lương',
    );

    const globalReason = (dto.reason ?? '').trim();
    if (globalReason.length < MIN_REASON_LENGTH) {
      throw new BadRequestException(
        `Lý do chỉnh sửa phải có ít nhất ${MIN_REASON_LENGTH} ký tự`,
      );
    }

    if (!Array.isArray(dto.inputs) || dto.inputs.length === 0) {
      throw new BadRequestException('Cần truyền ít nhất 1 ô cần cập nhật trong inputs');
    }

    const normalizedEdits = this.validateAndNormalizeInputEdits(
      dto.inputs,
      globalReason,
    );

    // Build merged overrides map (excluding legacy single-value rows for the 3 line-item fields)
    const overrideMap = new Map<string, PayslipEngineInputOverride>();
    for (const input of existing.inputs ?? []) {
      if (FIELD_KEY_TO_LINE_ITEM_TYPE[input.fieldKey as PayslipEditableField]) {
        continue;
      }
      overrideMap.set(input.fieldKey, {
        fieldKey: input.fieldKey,
        numericValue:
          input.numericValue !== null ? this.toNumber(input.numericValue) : null,
        textValue: input.textValue,
        source: input.source,
        reason: input.reason,
      });
    }

    let projectedLineItems: PayslipEngineLineItemInput[] = (
      existing.lineItems ?? []
    ).map((item) => this.toEngineLineItem(item));

    const lineItemOps: Array<{
      fieldKey: PayslipEditableField;
      type: PayslipLineItemType;
      replacement: {
        amount: number;
        reason: string;
        advanceDateIso: string | null;
      } | null;
    }> = [];

    for (const edit of normalizedEdits) {
      const lineItemType = FIELD_KEY_TO_LINE_ITEM_TYPE[edit.fieldKey];
      if (lineItemType) {
        projectedLineItems = projectedLineItems.filter(
          (item) => item.type !== lineItemType,
        );
        const roundedAmount =
          !edit.resetToAuto && edit.numericValue !== null
            ? Math.round(edit.numericValue)
            : 0;
        if (roundedAmount > 0) {
          if (roundedAmount > MAX_LINE_ITEM_AMOUNT) {
            throw new BadRequestException(
              `Giá trị của trường "${edit.fieldKey}" vượt quá giới hạn tối đa cho phép`,
            );
          }
          const advanceDateIso =
            lineItemType === 'SALARY_ADVANCE'
              ? this.defaultAdvanceDateForMonth(
                  existing.payrollMonth,
                  await loadCompanyTimezone(this.prisma),
                )
              : null;
          projectedLineItems.push({
            type: lineItemType,
            amount: roundedAmount,
            reason: edit.reason,
            advanceDate: advanceDateIso,
            sortOrder: 0,
          });
          lineItemOps.push({
            fieldKey: edit.fieldKey,
            type: lineItemType,
            replacement: {
              amount: roundedAmount,
              reason: edit.reason,
              advanceDateIso,
            },
          });
        } else {
          lineItemOps.push({
            fieldKey: edit.fieldKey,
            type: lineItemType,
            replacement: null,
          });
        }
        continue;
      }

      if (edit.resetToAuto) {
        overrideMap.delete(edit.fieldKey);
      } else {
        overrideMap.set(edit.fieldKey, {
          fieldKey: edit.fieldKey,
          numericValue: edit.numericValue,
          textValue: edit.textValue,
          source: 'MANUAL',
          reason: edit.reason,
        });
      }
    }

    const result = await this.engine.calculateForEmployeeMonth(
      existing.employeeId,
      existing.payrollMonth,
      {
        payslipId: existing.id,
        manualInputsOverride: [...overrideMap.values()],
        lineItemsOverride: projectedLineItems,
      },
    );

    const now = new Date();
    const computedData = this.buildComputedUpdateData(result, now, {
      syncNote: true,
    });
    const existingSources = this.computeFieldSources(
      existing.inputs ?? [],
      existing.lineItems ?? [],
    );
    const beforeAudit = this.extractAuditSummary(existing);
    const afterAudit = this.extractResultAuditSummary(result, 'DRAFT');
    const lineItemOpByField = new Map(
      lineItemOps.map((op) => [op.fieldKey, op]),
    );

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payslip.updateMany({
        where: { id: existing.id, status: 'DRAFT' },
        data: {
          ...computedData,
          needsRecalc: false,
          dirtySince: null,
          recalcLockedAt: null,
          recalcError: null,
          recalcUpdatedAt: now,
          recalcVersion: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Phiếu lương đã thay đổi trạng thái, không thể chỉnh sửa tay',
        );
      }

      for (const edit of normalizedEdits) {
        const beforeValue = this.readFieldValueFromRecord(existing, edit.fieldKey);
        const beforeSource = existingSources[edit.fieldKey] ?? 'AUTO';
        const afterValue = this.readFieldValueFromResult(result, edit.fieldKey);
        const lineOp = lineItemOpByField.get(edit.fieldKey);
        const afterSource: PayslipFieldSource = lineOp
          ? lineOp.replacement
            ? 'MANUAL'
            : 'AUTO'
          : edit.resetToAuto
            ? 'AUTO'
            : 'MANUAL';

        if (lineOp) {
          if (tx.payslipInput?.deleteMany) {
            await tx.payslipInput.deleteMany({
              where: { payslipId: existing.id, fieldKey: edit.fieldKey },
            });
          }
          if (tx.payslipLineItem?.deleteMany) {
            await tx.payslipLineItem.deleteMany({
              where: { payslipId: existing.id, type: lineOp.type },
            });
          }
          if (lineOp.replacement && tx.payslipLineItem?.create) {
            await tx.payslipLineItem.create({
              data: {
                payslipId: existing.id,
                type: lineOp.type,
                amount: lineOp.replacement.amount,
                reason: lineOp.replacement.reason,
                advanceDate: lineOp.replacement.advanceDateIso
                  ? workDateFromIsoDate(lineOp.replacement.advanceDateIso)
                  : null,
                sortOrder: 0,
                createdById: user.id,
                updatedById: user.id,
              },
            });
          }
        } else if (edit.resetToAuto) {
          await tx.payslipInput.deleteMany({
            where: { payslipId: existing.id, fieldKey: edit.fieldKey },
          });
          if (
            edit.fieldKey === 'previousDebt' &&
            result.previousDebt !== 0 &&
            tx.payslipInput?.upsert
          ) {
            const prevMonth = this.getPreviousPayrollMonth(
              existing.payrollMonth,
            );
            await tx.payslipInput.upsert({
              where: {
                payslipId_fieldKey: {
                  payslipId: existing.id,
                  fieldKey: 'previousDebt',
                },
              },
              create: {
                payslipId: existing.id,
                fieldKey: 'previousDebt',
                numericValue: new Prisma.Decimal(result.previousDebt),
                source: 'AUTO',
                reason: buildCarryoverAutoReason(
                  result.previousDebt,
                  prevMonth,
                ),
              },
              update: {
                numericValue: new Prisma.Decimal(result.previousDebt),
                source: 'AUTO',
                reason: buildCarryoverAutoReason(
                  result.previousDebt,
                  prevMonth,
                ),
              },
            });
          }
        } else {
          await tx.payslipInput.upsert({
            where: {
              payslipId_fieldKey: {
                payslipId: existing.id,
                fieldKey: edit.fieldKey,
              },
            },
            create: {
              payslipId: existing.id,
              fieldKey: edit.fieldKey,
              numericValue:
                edit.numericValue !== null
                  ? new Prisma.Decimal(edit.numericValue)
                  : null,
              textValue: edit.textValue,
              source: 'MANUAL',
              reason: edit.reason,
              updatedById: user.id,
            },
            update: {
              numericValue:
                edit.numericValue !== null
                  ? new Prisma.Decimal(edit.numericValue)
                  : null,
              textValue: edit.textValue,
              source: 'MANUAL',
              reason: edit.reason,
              updatedById: user.id,
            },
          });
        }

        await tx.payslipHistory.create({
          data: {
            payslipId: existing.id,
            action: 'MANUAL_EDIT',
            fromStatus: 'DRAFT',
            toStatus: 'DRAFT',
            fieldKey: edit.fieldKey,
            beforeValue: {
              value: beforeValue,
              source: beforeSource,
            } as Prisma.InputJsonValue,
            afterValue: {
              value: afterValue,
              source: afterSource,
            } as Prisma.InputJsonValue,
            reason: edit.reason,
            metadata: {
              resetToAuto: edit.resetToAuto,
              ...(lineOp
                ? {
                    lineItemType: lineOp.type,
                    lineItemCompatBridge: true,
                    advanceDate: lineOp.replacement?.advanceDateIso ?? null,
                  }
                : {}),
              netPayBefore: this.toNumber(existing.netPay),
              netPayAfter: result.netPay,
            } as Prisma.InputJsonValue,
            actorId: user.id,
          },
        });
      }
    });

    await this.audit.record({
      action: 'UPDATE',
      entity: 'Payslip',
      entityId: existing.id,
      before: beforeAudit,
      after: {
        ...afterAudit,
        editedFields: normalizedEdits.map((e) => ({
          fieldKey: e.fieldKey,
          resetToAuto: e.resetToAuto,
          reason: e.reason,
        })),
      },
      ctx,
    });

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  /**
   * Adds a single adjustment line item (`OTHER_BONUS`, `OTHER_PENALTY`, `SALARY_ADVANCE`)
   * to a DRAFT payslip, synchronously recalculates totals, and logs PayslipHistory + AuditLog.
   */
  async addLineItem(
    id: string,
    dto: CreatePayslipLineItemDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDetailResponse> {
    const existing = await this.loadDetailOrThrow(id);
    this.assertCanWrite(existing, user, PAYSLIP_PERMISSIONS.UPDATE);
    await this.assertPayslipEditable(existing, 'thêm dòng điều chỉnh');

    const existingItems = existing.lineItems ?? [];
    const sameTypeItems = existingItems.filter((item) => item.type === dto.type);
    const defaultSortOrder =
      sameTypeItems.length > 0
        ? Math.max(...sameTypeItems.map((i) => i.sortOrder)) + 1
        : 0;

    const normalized = this.validateAndNormalizeLineItem(
      {
        type: dto.type,
        amount: dto.amount,
        reason: dto.reason,
        advanceDate: dto.advanceDate,
        sortOrder: dto.sortOrder ?? defaultSortOrder,
      },
      defaultSortOrder,
    );

    const fieldKey = LINE_ITEM_TYPE_TO_FIELD_KEY[normalized.type];
    const typeLabel = PAYSLIP_LINE_ITEM_TYPE_LABELS[normalized.type];
    const beforeTotal = this.toNumber(existing[fieldKey]);
    const beforeCount = sameTypeItems.length;
    const beforeNetPay = this.toNumber(existing.netPay);

    const projectedLineItems: PayslipEngineLineItemInput[] = [
      ...existingItems.map((item) => this.toEngineLineItem(item)),
      {
        type: normalized.type,
        amount: normalized.amount,
        reason: normalized.reason,
        advanceDate: normalized.advanceDateIso,
        sortOrder: normalized.sortOrder,
      },
    ];

    const result = await this.engine.calculateForEmployeeMonth(
      existing.employeeId,
      existing.payrollMonth,
      {
        payslipId: existing.id,
        lineItemsOverride: projectedLineItems,
      },
    );

    const now = new Date();
    const computedData = this.buildComputedUpdateData(result, now, {
      syncNote: false,
    });
    const afterTotal = result[fieldKey];
    const beforeAudit = this.extractAuditSummary(existing);
    const afterAudit = this.extractResultAuditSummary(result, 'DRAFT');

    let createdItemId: string | null = null;

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payslip.updateMany({
        where: { id: existing.id, status: 'DRAFT' },
        data: {
          ...computedData,
          needsRecalc: false,
          dirtySince: null,
          recalcLockedAt: null,
          recalcError: null,
          recalcUpdatedAt: now,
          recalcVersion: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Phiếu lương đã thay đổi trạng thái, không thể thêm dòng điều chỉnh',
        );
      }

      if (tx.payslipInput?.deleteMany) {
        await tx.payslipInput.deleteMany({
          where: { payslipId: existing.id, fieldKey },
        });
      }

      const created = await tx.payslipLineItem.create({
        data: {
          payslipId: existing.id,
          type: normalized.type,
          amount: normalized.amount,
          reason: normalized.reason,
          advanceDate: normalized.advanceDateIso
            ? workDateFromIsoDate(normalized.advanceDateIso)
            : null,
          sortOrder: normalized.sortOrder,
          createdById: user.id,
          updatedById: user.id,
        },
      });
      createdItemId = created.id;

      const itemSummary = {
        id: created.id,
        type: normalized.type,
        amount: normalized.amount,
        reason: normalized.reason,
        advanceDate: normalized.advanceDateIso,
        sortOrder: normalized.sortOrder,
      };
      const detailText = this.formatLineItemDetailForHistory(normalized);

      await tx.payslipHistory.create({
        data: {
          payslipId: existing.id,
          action: 'MANUAL_EDIT',
          fromStatus: 'DRAFT',
          toStatus: 'DRAFT',
          fieldKey,
          beforeValue: {
            total: beforeTotal,
            count: beforeCount,
            netPay: beforeNetPay,
          } as Prisma.InputJsonValue,
          afterValue: {
            total: afterTotal,
            count: beforeCount + 1,
            netPay: result.netPay,
            item: itemSummary,
          } as Prisma.InputJsonValue,
          reason: `Thêm dòng ${typeLabel}: ${this.formatVnd(normalized.amount)}${detailText} (Tổng ${this.formatVnd(beforeTotal)} -> ${this.formatVnd(afterTotal)})`,
          metadata: {
            lineItemAction: 'ADD',
            lineItemType: normalized.type,
            item: itemSummary,
            totalBefore: beforeTotal,
            totalAfter: afterTotal,
            netPayBefore: beforeNetPay,
            netPayAfter: result.netPay,
          } as Prisma.InputJsonValue,
          actorId: user.id,
        },
      });
    });

    await this.audit.record({
      action: 'UPDATE',
      entity: 'Payslip',
      entityId: existing.id,
      before: beforeAudit,
      after: {
        ...afterAudit,
        lineItemAction: 'ADD',
        lineItemId: createdItemId,
        lineItemType: normalized.type,
        amount: normalized.amount,
        reason: normalized.reason,
        advanceDate: normalized.advanceDateIso,
      },
      ctx,
    });

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  /**
   * Updates a single adjustment line item (`PUT` or `PATCH`) on a DRAFT payslip,
   * enforces IDOR ownership (`item.payslipId === id`), recalculates, and records history + AuditLog.
   */
  async updateLineItem(
    id: string,
    itemId: string,
    dto: UpdatePayslipLineItemDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDetailResponse> {
    const existing = await this.loadDetailOrThrow(id);
    this.assertCanWrite(existing, user, PAYSLIP_PERMISSIONS.UPDATE);
    await this.assertPayslipEditable(existing, 'cập nhật dòng điều chỉnh');

    const existingItems = existing.lineItems ?? [];
    const targetItem = existingItems.find(
      (item) => item.id === itemId && item.payslipId === existing.id,
    );
    if (!targetItem) {
      throw new NotFoundException(
        'Không tìm thấy dòng điều chỉnh trên phiếu lương này',
      );
    }

    const effectiveType = dto.type ?? targetItem.type;
    const effectiveAmount =
      dto.amount !== undefined ? dto.amount : Number(targetItem.amount);
    const effectiveReason =
      dto.reason !== undefined ? dto.reason : targetItem.reason;
    const existingAdvanceIso = targetItem.advanceDate
      ? this.isoDayFromDate(targetItem.advanceDate)
      : null;
    const effectiveAdvanceDate =
      dto.advanceDate !== undefined ? dto.advanceDate : existingAdvanceIso;
    const effectiveSortOrder =
      dto.sortOrder !== undefined ? dto.sortOrder : targetItem.sortOrder;

    const normalized = this.validateAndNormalizeLineItem(
      {
        type: effectiveType,
        amount: effectiveAmount,
        reason: effectiveReason,
        advanceDate: effectiveAdvanceDate,
        sortOrder: effectiveSortOrder,
      },
      targetItem.sortOrder,
    );

    const beforeFieldKey = LINE_ITEM_TYPE_TO_FIELD_KEY[targetItem.type];
    const afterFieldKey = LINE_ITEM_TYPE_TO_FIELD_KEY[normalized.type];
    const beforeTotal = this.toNumber(existing[afterFieldKey]);
    const beforeNetPay = this.toNumber(existing.netPay);

    const projectedLineItems: PayslipEngineLineItemInput[] = existingItems.map(
      (item) =>
        item.id === targetItem.id
          ? {
              id: item.id,
              type: normalized.type,
              amount: normalized.amount,
              reason: normalized.reason,
              advanceDate: normalized.advanceDateIso,
              sortOrder: normalized.sortOrder,
            }
          : this.toEngineLineItem(item),
    );

    const result = await this.engine.calculateForEmployeeMonth(
      existing.employeeId,
      existing.payrollMonth,
      {
        payslipId: existing.id,
        lineItemsOverride: projectedLineItems,
      },
    );

    const now = new Date();
    const computedData = this.buildComputedUpdateData(result, now, {
      syncNote: false,
    });
    const afterTotal = result[afterFieldKey];
    const beforeAudit = this.extractAuditSummary(existing);
    const afterAudit = this.extractResultAuditSummary(result, 'DRAFT');

    const beforeItemSummary = {
      id: targetItem.id,
      type: targetItem.type,
      amount: Number(targetItem.amount),
      reason: targetItem.reason ?? null,
      advanceDate: existingAdvanceIso,
      sortOrder: targetItem.sortOrder,
    };
    const afterItemSummary = {
      id: targetItem.id,
      type: normalized.type,
      amount: normalized.amount,
      reason: normalized.reason,
      advanceDate: normalized.advanceDateIso,
      sortOrder: normalized.sortOrder,
    };

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payslip.updateMany({
        where: { id: existing.id, status: 'DRAFT' },
        data: {
          ...computedData,
          needsRecalc: false,
          dirtySince: null,
          recalcLockedAt: null,
          recalcError: null,
          recalcUpdatedAt: now,
          recalcVersion: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Phiếu lương đã thay đổi trạng thái, không thể cập nhật dòng điều chỉnh',
        );
      }

      if (tx.payslipInput?.deleteMany) {
        const keysToClean = [...new Set([beforeFieldKey, afterFieldKey])];
        await tx.payslipInput.deleteMany({
          where: { payslipId: existing.id, fieldKey: { in: keysToClean } },
        });
      }

      const itemUpdated = await tx.payslipLineItem.updateMany({
        where: { id: targetItem.id, payslipId: existing.id },
        data: {
          type: normalized.type,
          amount: normalized.amount,
          reason: normalized.reason,
          advanceDate: normalized.advanceDateIso
            ? workDateFromIsoDate(normalized.advanceDateIso)
            : null,
          sortOrder: normalized.sortOrder,
          updatedById: user.id,
        },
      });
      if (itemUpdated.count === 0) {
        throw new NotFoundException(
          'Không tìm thấy dòng điều chỉnh trên phiếu lương này',
        );
      }

      const typeLabel = PAYSLIP_LINE_ITEM_TYPE_LABELS[normalized.type];
      const detailText = this.formatLineItemDetailForHistory(normalized);

      await tx.payslipHistory.create({
        data: {
          payslipId: existing.id,
          action: 'MANUAL_EDIT',
          fromStatus: 'DRAFT',
          toStatus: 'DRAFT',
          fieldKey: afterFieldKey,
          beforeValue: {
            total: beforeTotal,
            netPay: beforeNetPay,
            item: beforeItemSummary,
          } as Prisma.InputJsonValue,
          afterValue: {
            total: afterTotal,
            netPay: result.netPay,
            item: afterItemSummary,
          } as Prisma.InputJsonValue,
          reason: `Sửa dòng ${typeLabel}: ${this.formatVnd(beforeItemSummary.amount)} -> ${this.formatVnd(normalized.amount)}${detailText} (Tổng ${this.formatVnd(beforeTotal)} -> ${this.formatVnd(afterTotal)})`,
          metadata: {
            lineItemAction: 'UPDATE',
            lineItemType: normalized.type,
            beforeItem: beforeItemSummary,
            afterItem: afterItemSummary,
            totalBefore: beforeTotal,
            totalAfter: afterTotal,
            netPayBefore: beforeNetPay,
            netPayAfter: result.netPay,
          } as Prisma.InputJsonValue,
          actorId: user.id,
        },
      });
    });

    await this.audit.record({
      action: 'UPDATE',
      entity: 'Payslip',
      entityId: existing.id,
      before: { ...beforeAudit, item: beforeItemSummary },
      after: {
        ...afterAudit,
        lineItemAction: 'UPDATE',
        item: afterItemSummary,
      },
      ctx,
    });

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  /**
   * Deletes a single adjustment line item from a DRAFT payslip (with IDOR ownership check),
   * recalculates totals (returns total to 0 when last item of type is deleted), and logs history + AuditLog.
   */
  async deleteLineItem(
    id: string,
    itemId: string,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDetailResponse> {
    const existing = await this.loadDetailOrThrow(id);
    this.assertCanWrite(existing, user, PAYSLIP_PERMISSIONS.UPDATE);
    await this.assertPayslipEditable(existing, 'xóa dòng điều chỉnh');

    const existingItems = existing.lineItems ?? [];
    const targetItem = existingItems.find(
      (item) => item.id === itemId && item.payslipId === existing.id,
    );
    if (!targetItem) {
      throw new NotFoundException(
        'Không tìm thấy dòng điều chỉnh trên phiếu lương này',
      );
    }

    const fieldKey = LINE_ITEM_TYPE_TO_FIELD_KEY[targetItem.type];
    const typeLabel = PAYSLIP_LINE_ITEM_TYPE_LABELS[targetItem.type];
    const beforeTotal = this.toNumber(existing[fieldKey]);
    const beforeCount = existingItems.filter(
      (item) => item.type === targetItem.type,
    ).length;
    const beforeNetPay = this.toNumber(existing.netPay);
    const targetAdvanceIso = targetItem.advanceDate
      ? this.isoDayFromDate(targetItem.advanceDate)
      : null;

    const projectedLineItems: PayslipEngineLineItemInput[] = existingItems
      .filter((item) => item.id !== targetItem.id)
      .map((item) => this.toEngineLineItem(item));

    const result = await this.engine.calculateForEmployeeMonth(
      existing.employeeId,
      existing.payrollMonth,
      {
        payslipId: existing.id,
        lineItemsOverride: projectedLineItems,
      },
    );

    const now = new Date();
    const computedData = this.buildComputedUpdateData(result, now, {
      syncNote: false,
    });
    const afterTotal = result[fieldKey];
    const beforeAudit = this.extractAuditSummary(existing);
    const afterAudit = this.extractResultAuditSummary(result, 'DRAFT');

    const deletedSummary = {
      id: targetItem.id,
      type: targetItem.type,
      amount: Number(targetItem.amount),
      reason: targetItem.reason ?? null,
      advanceDate: targetAdvanceIso,
      sortOrder: targetItem.sortOrder,
    };

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payslip.updateMany({
        where: { id: existing.id, status: 'DRAFT' },
        data: {
          ...computedData,
          needsRecalc: false,
          dirtySince: null,
          recalcLockedAt: null,
          recalcError: null,
          recalcUpdatedAt: now,
          recalcVersion: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Phiếu lương đã thay đổi trạng thái, không thể xóa dòng điều chỉnh',
        );
      }

      if (tx.payslipInput?.deleteMany) {
        await tx.payslipInput.deleteMany({
          where: { payslipId: existing.id, fieldKey },
        });
      }

      const deleted = await tx.payslipLineItem.deleteMany({
        where: { id: targetItem.id, payslipId: existing.id },
      });
      if (deleted.count === 0) {
        throw new NotFoundException(
          'Không tìm thấy dòng điều chỉnh trên phiếu lương này',
        );
      }

      const detailText = this.formatLineItemDetailForHistory({
        type: targetItem.type,
        amount: Number(targetItem.amount),
        reason: targetItem.reason ?? null,
        advanceDateIso: targetAdvanceIso,
        sortOrder: targetItem.sortOrder,
      });

      await tx.payslipHistory.create({
        data: {
          payslipId: existing.id,
          action: 'MANUAL_EDIT',
          fromStatus: 'DRAFT',
          toStatus: 'DRAFT',
          fieldKey,
          beforeValue: {
            total: beforeTotal,
            count: beforeCount,
            netPay: beforeNetPay,
            item: deletedSummary,
          } as Prisma.InputJsonValue,
          afterValue: {
            total: afterTotal,
            count: Math.max(0, beforeCount - 1),
            netPay: result.netPay,
          } as Prisma.InputJsonValue,
          reason: `Xóa dòng ${typeLabel}: ${this.formatVnd(deletedSummary.amount)}${detailText} (Tổng ${this.formatVnd(beforeTotal)} -> ${this.formatVnd(afterTotal)})`,
          metadata: {
            lineItemAction: 'DELETE',
            lineItemType: targetItem.type,
            deletedItem: deletedSummary,
            totalBefore: beforeTotal,
            totalAfter: afterTotal,
            netPayBefore: beforeNetPay,
            netPayAfter: result.netPay,
          } as Prisma.InputJsonValue,
          actorId: user.id,
        },
      });
    });

    await this.audit.record({
      action: 'UPDATE',
      entity: 'Payslip',
      entityId: existing.id,
      before: { ...beforeAudit, deletedItem: deletedSummary },
      after: {
        ...afterAudit,
        lineItemAction: 'DELETE',
        deletedItemId: targetItem.id,
        lineItemType: targetItem.type,
      },
      ctx,
    });

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  /**
   * Atomically replaces line items on a DRAFT payslip in a single transaction:
   * - If `dto.type` is provided: replaces ONLY items of that type (empty `items: []` clears that type),
   *   preserving all items of the other 2 types.
   * - If `dto.type` is omitted: every item must declare `type`, and replaces ALL line items on the payslip.
   */
  async replaceLineItems(
    id: string,
    dto: ReplacePayslipLineItemsDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDetailResponse> {
    const existing = await this.loadDetailOrThrow(id);
    this.assertCanWrite(existing, user, PAYSLIP_PERMISSIONS.UPDATE);
    await this.assertPayslipEditable(existing, 'cập nhật danh sách dòng điều chỉnh');

    if (!dto || !Array.isArray(dto.items)) {
      throw new BadRequestException('items phải là mảng các dòng điều chỉnh');
    }
    if (dto.items.length > MAX_LINE_ITEMS_PER_REPLACE) {
      throw new BadRequestException(
        `Tối đa ${MAX_LINE_ITEMS_PER_REPLACE} dòng điều chỉnh trong một lần lưu`,
      );
    }

    const rootType = dto.type;
    if (rootType !== undefined && !LINE_ITEM_TYPE_SET.has(rootType)) {
      throw new BadRequestException(
        `type phải thuộc danh sách hợp lệ: ${PAYSLIP_LINE_ITEM_TYPES.join(', ')}`,
      );
    }

    const normalizedNewItems = dto.items.map((entry, idx) => {
      const effectiveType = entry?.type ?? rootType;
      if (!effectiveType || !LINE_ITEM_TYPE_SET.has(effectiveType)) {
        throw new BadRequestException(
          `Dòng thứ ${idx + 1} thiếu loại điều chỉnh hợp lệ (type)`,
        );
      }
      if (rootType && entry?.type && entry.type !== rootType) {
        throw new BadRequestException(
          `Dòng thứ ${idx + 1} có type="${entry.type}" không khớp loại đang thay thế "${rootType}"`,
        );
      }
      return this.validateAndNormalizeLineItem(
        {
          type: effectiveType,
          amount: entry.amount,
          reason: entry.reason,
          advanceDate: entry.advanceDate,
          sortOrder: entry.sortOrder ?? idx,
        },
        idx,
      );
    });

    const existingItems = existing.lineItems ?? [];
    const preservedItems = rootType
      ? existingItems.filter((item) => item.type !== rootType)
      : [];

    const projectedLineItems: PayslipEngineLineItemInput[] = [
      ...preservedItems.map((item) => this.toEngineLineItem(item)),
      ...normalizedNewItems.map((item) => ({
        type: item.type,
        amount: item.amount,
        reason: item.reason,
        advanceDate: item.advanceDateIso,
        sortOrder: item.sortOrder,
      })),
    ];

    const result = await this.engine.calculateForEmployeeMonth(
      existing.employeeId,
      existing.payrollMonth,
      {
        payslipId: existing.id,
        lineItemsOverride: projectedLineItems,
      },
    );

    const now = new Date();
    const computedData = this.buildComputedUpdateData(result, now, {
      syncNote: false,
    });
    const beforeAudit = this.extractAuditSummary(existing);
    const afterAudit = this.extractResultAuditSummary(result, 'DRAFT');
    const beforeNetPay = this.toNumber(existing.netPay);
    const batchNote = dto.reason?.trim() || null;

    const targetTypes: PayslipLineItemType[] = rootType
      ? [rootType]
      : [...PAYSLIP_LINE_ITEM_TYPES];

    const typesToLog = rootType
      ? [rootType]
      : targetTypes.filter((t) => {
          const hadBefore = existingItems.some((item) => item.type === t);
          const hasAfter = normalizedNewItems.some((item) => item.type === t);
          return hadBefore || hasAfter;
        });

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payslip.updateMany({
        where: { id: existing.id, status: 'DRAFT' },
        data: {
          ...computedData,
          needsRecalc: false,
          dirtySince: null,
          recalcLockedAt: null,
          recalcError: null,
          recalcUpdatedAt: now,
          recalcVersion: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Phiếu lương đã thay đổi trạng thái, không thể cập nhật danh sách dòng điều chỉnh',
        );
      }

      if (tx.payslipInput?.deleteMany) {
        const keysToClean = targetTypes.map((t) => LINE_ITEM_TYPE_TO_FIELD_KEY[t]);
        await tx.payslipInput.deleteMany({
          where: { payslipId: existing.id, fieldKey: { in: keysToClean } },
        });
      }

      await tx.payslipLineItem.deleteMany({
        where: rootType
          ? { payslipId: existing.id, type: rootType }
          : { payslipId: existing.id },
      });

      for (const item of normalizedNewItems) {
        await tx.payslipLineItem.create({
          data: {
            payslipId: existing.id,
            type: item.type,
            amount: item.amount,
            reason: item.reason,
            advanceDate: item.advanceDateIso
              ? workDateFromIsoDate(item.advanceDateIso)
              : null,
            sortOrder: item.sortOrder,
            createdById: user.id,
            updatedById: user.id,
          },
        });
      }

      const historyTypes =
        typesToLog.length > 0 ? typesToLog : [targetTypes[0]];

      for (const itemType of historyTypes) {
        const fieldKey = LINE_ITEM_TYPE_TO_FIELD_KEY[itemType];
        const typeLabel = PAYSLIP_LINE_ITEM_TYPE_LABELS[itemType];
        const beforeOfType = existingItems.filter((i) => i.type === itemType);
        const afterOfType = normalizedNewItems.filter((i) => i.type === itemType);
        const beforeTotal = this.toNumber(existing[fieldKey]);
        const afterTotal = result[fieldKey];
        const summaryNote = batchNote ? ` — ${batchNote}` : '';

        await tx.payslipHistory.create({
          data: {
            payslipId: existing.id,
            action: 'MANUAL_EDIT',
            fromStatus: 'DRAFT',
            toStatus: 'DRAFT',
            fieldKey,
            beforeValue: {
              total: beforeTotal,
              count: beforeOfType.length,
              netPay: beforeNetPay,
            } as Prisma.InputJsonValue,
            afterValue: {
              total: afterTotal,
              count: afterOfType.length,
              netPay: result.netPay,
              items: afterOfType.map((i) => ({
                type: i.type,
                amount: i.amount,
                reason: i.reason,
                advanceDate: i.advanceDateIso,
                sortOrder: i.sortOrder,
              })),
            } as Prisma.InputJsonValue,
            reason: `Cập nhật danh sách ${typeLabel}: ${beforeOfType.length} dòng (${this.formatVnd(beforeTotal)}) -> ${afterOfType.length} dòng (${this.formatVnd(afterTotal)})${summaryNote}`,
            metadata: {
              lineItemAction: 'REPLACE',
              lineItemType: itemType,
              countBefore: beforeOfType.length,
              countAfter: afterOfType.length,
              totalBefore: beforeTotal,
              totalAfter: afterTotal,
              netPayBefore: beforeNetPay,
              netPayAfter: result.netPay,
              batchReason: batchNote,
            } as Prisma.InputJsonValue,
            actorId: user.id,
          },
        });
      }
    });

    await this.audit.record({
      action: 'UPDATE',
      entity: 'Payslip',
      entityId: existing.id,
      before: beforeAudit,
      after: {
        ...afterAudit,
        lineItemAction: 'REPLACE',
        scopeType: rootType ?? 'ALL',
        itemCount: normalizedNewItems.length,
        batchReason: batchNote,
      },
      ctx,
    });

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  /**
   * Confirms timesheet & freezes snapshot (`DRAFT -> PENDING_CONFIRM`).
   * - Allowed: admin (`ALL`), hr (`ALL`), manager (`BRANCH` in managed branch).
   * - Synchronously recalculates if `needsRecalc === true` or never calculated.
   * - Blocks confirmation (`400 BadRequestException`) if `MISSING_COMPENSATION`.
   * - Atomic conditional `updateMany` (`count === 0` -> `409 ConflictException`).
   * - Post-commit: synchronously syncs next month's DRAFT `previousDebt` (`Nợ/Dư kỳ trước`),
   *   writes AuditLog, and sends 1 private notification to the owning employee.
   */
  async confirm(
    id: string,
    dto: ConfirmPayslipDto | undefined,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDetailResponse> {
    const existing = await this.loadDetailOrThrow(id);
    this.assertCanWrite(existing, user, PAYSLIP_PERMISSIONS.CONFIRM);

    if (existing.status !== 'DRAFT') {
      throw new ConflictException(
        'Chỉ được xác nhận công khi phiếu lương đang ở trạng thái Dự tính (DRAFT)',
      );
    }

    let freshResult: PayslipCalculationResult | null = null;
    if (existing.needsRecalc || existing.calculatedAt === null) {
      freshResult = await this.engine.calculateForEmployeeMonth(
        existing.employeeId,
        existing.payrollMonth,
        { payslipId: existing.id },
      );
    }

    const effectiveWarnings = freshResult
      ? freshResult.warnings
      : this.parseJsonArray<PayslipWarning>(existing.warnings);
    const effectiveSnapshot = freshResult
      ? freshResult.compensationSnapshot
      : this.parseCompensationSnapshot(existing.compensationSnapshot);

    const hasMissingCompensation =
      effectiveWarnings.some((w) => w.code === 'MISSING_COMPENSATION') ||
      !effectiveSnapshot?.latest;
    if (hasMissingCompensation) {
      throw new BadRequestException(
        'Không thể xác nhận công vì nhân viên chưa có đủ hồ sơ lương có hiệu lực trong tháng (MISSING_COMPENSATION)',
      );
    }

    const now = new Date();
    const finalNetPay = freshResult
      ? freshResult.netPay
      : this.toNumber(existing.netPay);
    const beforeAudit = this.extractAuditSummary(existing);
    const afterAudit = freshResult
      ? this.extractResultAuditSummary(freshResult, 'PENDING_CONFIRM')
      : { ...beforeAudit, status: 'PENDING_CONFIRM' as PayslipStatus };
    const confirmNote =
      dto?.note?.trim() || 'Xác nhận công và chốt số liệu phiếu lương';

    await this.prisma.$transaction(async (tx) => {
      const computedUpdate = freshResult
        ? this.buildComputedUpdateData(freshResult, now, { syncNote: false })
        : {};
      const updated = await tx.payslip.updateMany({
        where: { id: existing.id, status: 'DRAFT' },
        data: {
          ...computedUpdate,
          status: 'PENDING_CONFIRM',
          timesheetConfirmedAt: now,
          timesheetConfirmedById: user.id,
          needsRecalc: false,
          dirtySince: null,
          recalcLockedAt: null,
          recalcError: null,
          recalcUpdatedAt: now,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Phiếu lương không còn ở trạng thái Dự tính (DRAFT)',
        );
      }

      await tx.payslipHistory.create({
        data: {
          payslipId: existing.id,
          action: 'CONFIRMED',
          fromStatus: 'DRAFT',
          toStatus: 'PENDING_CONFIRM',
          beforeValue: beforeAudit as Prisma.InputJsonValue,
          afterValue: afterAudit as Prisma.InputJsonValue,
          reason: confirmNote,
          metadata: {
            recalculatedBeforeConfirm: Boolean(freshResult),
            previousBalanceCarryover: finalNetPay,
            negativeNetPayCarryover: finalNetPay < 0 ? Math.abs(finalNetPay) : 0,
          } as Prisma.InputJsonValue,
          actorId: user.id,
        },
      });
    });

    await this.syncNextMonthDraftPreviousBalance({
      employeeId: existing.employeeId,
      payrollMonth: existing.payrollMonth,
      newStatus: 'PENDING_CONFIRM',
      netPay: finalNetPay,
      paidAmount: null,
      reason: 'payslip:confirmed-carryover',
      actorId: user.id,
    });

    await this.audit.record({
      action: 'APPROVE',
      entity: 'Payslip',
      entityId: existing.id,
      before: beforeAudit,
      after: afterAudit,
      ctx,
    });

    await this.notifyOwnerEmployee(existing, {
      type: 'PAYSLIP_CONFIRMED',
      title: `Phiếu lương tháng ${this.formatMonthVn(existing.payrollMonth)} đã xác nhận công`,
      body: `Phiếu lương ${existing.idLabel} kỳ ${this.formatMonthVn(existing.payrollMonth)} đã được xác nhận công và chuyển sang Chờ xác nhận trả lương.`,
      data: {
        payslipId: existing.id,
        idLabel: existing.idLabel,
        payrollMonth: existing.payrollMonth,
        status: 'PENDING_CONFIRM',
        actionUrl: this.employeePayslipActionUrl(existing.employeeId, existing.id),
      },
    });

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  /**
   * Marks a PENDING_CONFIRM payslip as PAID (`PENDING_CONFIRM -> PAID`).
   * - Allowed: ONLY admin & hr (`ALL` scope for `payslip:pay`). Manager & employee -> 403.
   * - Conditional `updateMany` (`count === 0` -> `409 ConflictException`).
   * - Post-commit: AuditLog + 1 private notification to the owning employee.
   */
  async markPaid(
    id: string,
    dto: PayPayslipDto | undefined,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDetailResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.PAY);
    if (scope !== 'ALL') {
      throw new ForbiddenException(
        'Chỉ Admin hoặc Nhân sự (HR) mới có quyền ghi nhận đã trả lương',
      );
    }

    const existing = await this.loadDetailOrThrow(id);
    if (existing.status !== 'PENDING_CONFIRM') {
      throw new ConflictException(
        'Chỉ được ghi nhận đã trả khi phiếu lương đang ở trạng thái Chờ xác nhận (PENDING_CONFIRM)',
      );
    }

    const netPay = this.toNumber(existing.netPay);
    const resolvedPaidAmount =
      dto?.paidAmount !== undefined && dto?.paidAmount !== null
        ? dto.paidAmount
        : Math.max(0, netPay);
    if (!Number.isFinite(resolvedPaidAmount) || resolvedPaidAmount < 0) {
      throw new BadRequestException('paidAmount phải là số không âm hợp lệ');
    }

    const resolvedPaidAt = dto?.paidAt ? new Date(dto.paidAt) : new Date();
    if (Number.isNaN(resolvedPaidAt.getTime())) {
      throw new BadRequestException('paidAt không đúng định dạng thời gian hợp lệ');
    }

    const payNote = dto?.note?.trim() || 'Ghi nhận đã trả lương';
    const difference = Math.round((resolvedPaidAmount - netPay) * 100) / 100;
    const nextMonthCarryover = computePreviousPeriodCarryover({
      status: 'PAID',
      netPay,
      paidAmount: resolvedPaidAmount,
    });
    const beforeAudit = this.extractAuditSummary(existing);
    const afterAudit = {
      ...beforeAudit,
      status: 'PAID' as PayslipStatus,
      paidAmount: resolvedPaidAmount,
      paidAt: resolvedPaidAt.toISOString(),
    };

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payslip.updateMany({
        where: { id: existing.id, status: 'PENDING_CONFIRM' },
        data: {
          status: 'PAID',
          paidAmount: new Prisma.Decimal(resolvedPaidAmount),
          paidAt: resolvedPaidAt,
          paidById: user.id,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Phiếu lương không còn ở trạng thái Chờ xác nhận (PENDING_CONFIRM)',
        );
      }

      await tx.payslipHistory.create({
        data: {
          payslipId: existing.id,
          action: 'PAID',
          fromStatus: 'PENDING_CONFIRM',
          toStatus: 'PAID',
          paidAmount: new Prisma.Decimal(resolvedPaidAmount),
          beforeValue: beforeAudit as Prisma.InputJsonValue,
          afterValue: afterAudit as Prisma.InputJsonValue,
          reason: payNote,
          metadata: {
            difference,
            nextMonthCarryover,
            paidAt: resolvedPaidAt.toISOString(),
          } as Prisma.InputJsonValue,
          actorId: user.id,
        },
      });
    });

    await this.syncNextMonthDraftPreviousBalance({
      employeeId: existing.employeeId,
      payrollMonth: existing.payrollMonth,
      newStatus: 'PAID',
      netPay,
      paidAmount: resolvedPaidAmount,
      reason: 'payslip:paid-carryover',
      actorId: user.id,
    });

    await this.audit.record({
      action: 'APPROVE',
      entity: 'Payslip',
      entityId: existing.id,
      before: beforeAudit,
      after: afterAudit,
      ctx,
    });

    await this.notifyOwnerEmployee(existing, {
      type: 'PAYSLIP_PAID',
      title: `Đã chi trả lương tháng ${this.formatMonthVn(existing.payrollMonth)}`,
      body: `Phiếu lương ${existing.idLabel} kỳ ${this.formatMonthVn(existing.payrollMonth)} đã được ghi nhận đã trả.`,
      data: {
        payslipId: existing.id,
        idLabel: existing.idLabel,
        payrollMonth: existing.payrollMonth,
        status: 'PAID',
        paidAt: resolvedPaidAt.toISOString(),
        actionUrl: this.employeePayslipActionUrl(existing.employeeId, existing.id),
      },
    });

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  /**
   * Reopens a PENDING_CONFIRM or PAID payslip with mandatory reason.
   * - PENDING_CONFIRM -> DRAFT (`needsRecalc = true`): admin & hr (`ALL`). Manager & employee -> 403.
   * - PAID -> PENDING_CONFIRM (default per Plan Mục 6 & UI sketch; optional `targetStatus = 'DRAFT'`
   *   with `needsRecalc = true`): ONLY admin. HR -> 403 Forbidden!
   * - Atomic conditional `updateMany` (`count === 0` -> `409 ConflictException`).
   * - Syncs next month's DRAFT `previousDebt` when moving back to `DRAFT`.
   */
  async reopen(
    id: string,
    dto: ReopenPayslipDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDetailResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.REOPEN);
    if (scope !== 'ALL') {
      throw new ForbiddenException(
        'Chỉ Admin hoặc Nhân sự (HR) mới có quyền mở lại phiếu lương',
      );
    }

    const reason = (dto?.reason ?? '').trim();
    if (reason.length < MIN_REASON_LENGTH) {
      throw new BadRequestException(
        `Lý do mở lại phiếu phải có ít nhất ${MIN_REASON_LENGTH} ký tự`,
      );
    }

    const existing = await this.loadDetailOrThrow(id);
    if (existing.status === 'DRAFT') {
      throw new ConflictException(
        'Phiếu lương đang ở trạng thái Dự tính (DRAFT), không cần mở lại',
      );
    }

    if (existing.status === 'PAID' && !this.isAdminForPaidReopen(user)) {
      throw new ForbiddenException(
        'Chỉ Admin mới có quyền mở lại phiếu lương đã ghi nhận Đã trả (PAID)',
      );
    }

    const fromStatus = existing.status;
    let toStatus: PayslipStatus;
    if (fromStatus === 'PENDING_CONFIRM') {
      if (dto.targetStatus && dto.targetStatus !== 'DRAFT') {
        throw new BadRequestException(
          'Mở lại phiếu từ Chờ xác nhận chỉ hỗ trợ chuyển về Dự tính (DRAFT)',
        );
      }
      toStatus = 'DRAFT';
    } else {
      toStatus = dto.targetStatus ?? 'PENDING_CONFIRM';
    }

    const now = new Date();
    const movingToDraft = toStatus === 'DRAFT';
    const beforeAudit = this.extractAuditSummary(existing);
    const afterAudit = {
      ...beforeAudit,
      status: toStatus,
      needsRecalc: movingToDraft ? true : existing.needsRecalc,
      reopenReason: reason,
    };

    await this.prisma.$transaction(async (tx) => {
      const updateData: Prisma.PayslipUncheckedUpdateManyInput = {
        status: toStatus,
        reopenedAt: now,
        reopenedById: user.id,
        reopenReason: reason,
      };

      if (fromStatus === 'PAID') {
        updateData.paidAt = null;
        updateData.paidById = null;
        updateData.paidAmount = null;
      }

      if (movingToDraft) {
        updateData.timesheetConfirmedAt = null;
        updateData.timesheetConfirmedById = null;
        updateData.needsRecalc = true;
        updateData.dirtySince = now;
        updateData.recalcUpdatedAt = now;
        updateData.recalcLockedAt = null;
        updateData.recalcError = null;
        updateData.recalcVersion = { increment: 1 };
      }

      const updated = await tx.payslip.updateMany({
        where: { id: existing.id, status: fromStatus },
        data: updateData,
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Trạng thái phiếu lương đã thay đổi đồng thời, vui lòng tải lại',
        );
      }

      await tx.payslipHistory.create({
        data: {
          payslipId: existing.id,
          action: 'REOPENED',
          fromStatus,
          toStatus,
          beforeValue: beforeAudit as Prisma.InputJsonValue,
          afterValue: afterAudit as Prisma.InputJsonValue,
          reason,
          metadata: {
            previousPaidAmount:
              existing.paidAmount !== null
                ? this.toNumber(existing.paidAmount)
                : null,
            markedNeedsRecalc: movingToDraft,
          } as Prisma.InputJsonValue,
          actorId: user.id,
        },
      });
    });

    await this.syncNextMonthDraftPreviousBalance({
      employeeId: existing.employeeId,
      payrollMonth: existing.payrollMonth,
      newStatus: toStatus,
      netPay: this.toNumber(existing.netPay),
      paidAmount: null,
      reason: movingToDraft
        ? 'payslip:reopened-clear-carryover'
        : 'payslip:reopened-pending-carryover',
      actorId: user.id,
    });

    await this.audit.record({
      action: 'UPDATE',
      entity: 'Payslip',
      entityId: existing.id,
      before: beforeAudit,
      after: afterAudit,
      ctx,
    });

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  // ---------------------------------------------------------------------------
  // Scope & authorization helpers (also reusable by Chặng 2d)
  // ---------------------------------------------------------------------------

  private assertCanRead(target: PayslipScopeTarget, user: RequestUser): void {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'ALL') return;

    if (scope === 'SELF') {
      if (!user.employeeId || target.employeeId !== user.employeeId) {
        throw new ForbiddenException('Chỉ được xem phiếu lương của chính mình');
      }
      return;
    }

    if (scope === 'BRANCH') {
      this.assertWithinManagedBranch(target, user, 'xem');
      return;
    }

    throw new ForbiddenException('Không có quyền xem phiếu lương');
  }

  private assertCanWrite(
    target: PayslipScopeTarget,
    user: RequestUser,
    permission: string,
  ): void {
    const scope = permissionScope(user, permission);
    if (scope === 'ALL') return;

    if (scope === 'BRANCH') {
      this.assertWithinManagedBranch(target, user, 'cập nhật');
      return;
    }

    throw new ForbiddenException('Không có quyền thực hiện thao tác này trên phiếu lương');
  }

  private assertWithinManagedBranch(
    target: PayslipScopeTarget,
    user: RequestUser,
    verb: string,
  ): void {
    const allowedBranchIds = this.resolveManagedBranchIds(user, target.payrollMonth);
    const targetBranchId =
      target.branchId ?? target.employee?.primaryBranchId ?? null;
    if (!targetBranchId || !allowedBranchIds.includes(targetBranchId)) {
      throw new ForbiddenException(
        `Không có quyền ${verb} phiếu lương ngoài chi nhánh quản lý`,
      );
    }
  }

  private resolveManagedBranchIds(
    user: RequestUser,
    payrollMonth: string,
  ): string[] {
    const { monthStartDb, monthEndDb } = this.monthRangeDb(payrollMonth);
    return branchIdsForPeriod(user, monthStartDb, monthEndDb);
  }

  private resolveCurrentManagedBranchIds(
    user: RequestUser,
    timeZone: string = DEFAULT_COMPANY_TIMEZONE,
  ): string[] {
    const todayStart = workDateInTimeZone(new Date(), timeZone);
    const todayEnd = new Date(todayStart.getTime() + 86_400_000 - 1);
    return branchIdsForPeriod(user, todayStart, todayEnd);
  }

  private buildListWhere(
    query: PayslipFilterQueryDto,
    user: RequestUser,
    scope: 'ALL' | 'BRANCH' | 'SELF',
    timeZone: string = DEFAULT_COMPANY_TIMEZONE,
  ): { empty: true; where?: never } | { empty: false; where: Prisma.PayslipWhereInput } {
    if (query.payrollMonth && !PAYROLL_MONTH_PATTERN.test(query.payrollMonth)) {
      throw new BadRequestException('payrollMonth phải có định dạng YYYY-MM');
    }

    const andConditions: Prisma.PayslipWhereInput[] = [];

    if (scope === 'SELF') {
      if (query.employeeId && (!user.employeeId || query.employeeId !== user.employeeId)) {
        throw new ForbiddenException('Chỉ được xem phiếu lương của chính mình');
      }
      if (!user.employeeId) {
        return { empty: true };
      }
      andConditions.push({ employeeId: user.employeeId });
      if (query.branchId) {
        andConditions.push({
          OR: [
            { branchId: query.branchId },
            { branchId: null, employee: { primaryBranchId: query.branchId } },
          ],
        });
      }
    } else if (scope === 'BRANCH') {
      const allowedBranchIds = query.payrollMonth
        ? this.resolveManagedBranchIds(user, query.payrollMonth)
        : this.resolveCurrentManagedBranchIds(user, timeZone);

      if (query.branchId) {
        if (!allowedBranchIds.includes(query.branchId)) {
          throw new ForbiddenException(
            'Không có quyền xem phiếu lương ngoài chi nhánh quản lý',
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
          return { empty: true };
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
      // ALL scope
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

    if (query.payrollMonth) {
      andConditions.push({ payrollMonth: query.payrollMonth });
    }
    if (query.status) {
      andConditions.push({ status: query.status });
    }
    if (query.employmentType) {
      andConditions.push({ employmentTypeSnapshot: query.employmentType });
    }

    const searchTerm = (query.search ?? query.q ?? '').trim();
    if (searchTerm.length > 0) {
      andConditions.push({
        OR: [
          { employeeNoSnapshot: { contains: searchTerm, mode: 'insensitive' } },
          { fullNameSnapshot: { contains: searchTerm, mode: 'insensitive' } },
          { idLabel: { contains: searchTerm, mode: 'insensitive' } },
        ],
      });
    }

    if (query.negativeNetPay === true) {
      andConditions.push({ netPay: { lt: 0 } });
    } else if (query.negativeNetPay === false) {
      andConditions.push({ netPay: { gte: 0 } });
    }

    if (query.hasWarning === true) {
      andConditions.push({
        AND: [
          { warnings: { not: Prisma.AnyNull } },
          { NOT: { warnings: { equals: [] } } },
        ],
      });
    } else if (query.hasWarning === false) {
      andConditions.push({
        OR: [
          { warnings: { equals: Prisma.DbNull } },
          { warnings: { equals: Prisma.JsonNull } },
          { warnings: { equals: [] } },
        ],
      });
    }

    const where: Prisma.PayslipWhereInput =
      andConditions.length === 0
        ? {}
        : andConditions.length === 1
          ? andConditions[0]
          : { AND: andConditions };

    return { empty: false, where };
  }

  private buildListOrderBy(
    query: PayslipFilterQueryDto,
  ): Prisma.PayslipOrderByWithRelationInput[] {
    const sortBy: PayslipListSortBy = query.sortBy ?? 'employeeNo';
    const sortOrder: Prisma.SortOrder = query.sortOrder ?? 'asc';

    const primaryMap: Record<
      PayslipListSortBy,
      Prisma.PayslipOrderByWithRelationInput
    > = {
      employeeNo: { employeeNoSnapshot: sortOrder },
      fullName: { fullNameSnapshot: sortOrder },
      netPay: { netPay: sortOrder },
      grossPay: { grossPay: sortOrder },
      actualWorkUnits: { actualWorkUnits: sortOrder },
      status: { status: sortOrder },
      updatedAt: { updatedAt: sortOrder },
      payrollMonth: { payrollMonth: sortOrder },
    };

    const orderBy: Prisma.PayslipOrderByWithRelationInput[] = [
      primaryMap[sortBy],
    ];
    if (sortBy !== 'payrollMonth') {
      orderBy.push({ payrollMonth: 'desc' });
    }
    if (sortBy !== 'employeeNo') {
      orderBy.push({ employeeNoSnapshot: 'asc' });
    }
    orderBy.push({ id: 'asc' });
    return orderBy;
  }

  private emptyListSummary(): PayslipListSummary {
    return {
      totalCount: 0,
      draftCount: 0,
      pendingConfirmCount: 0,
      paidCount: 0,
      byStatus: {
        DRAFT: 0,
        PENDING_CONFIRM: 0,
        PAID: 0,
      },
      negativeNetPayCount: 0,
      warningCount: 0,
      totalSalaryByWorkUnits: 0,
      totalBonus: 0,
      totalGrossPay: 0,
      totalGrossTotal: 0,
      totalDeductions: 0,
      totalPreviousDebt: 0,
      totalPreviousBalance: 0,
      totalNetPay: 0,
      totalPaidAmount: 0,
    };
  }

  private computeListSummary(rows: PayslipSummaryRow[]): PayslipListSummary {
    const summary = this.emptyListSummary();
    summary.totalCount = rows.length;

    for (const row of rows) {
      if (row.status === 'DRAFT') summary.draftCount += 1;
      else if (row.status === 'PENDING_CONFIRM') summary.pendingConfirmCount += 1;
      else if (row.status === 'PAID') summary.paidCount += 1;

      const netPay = this.toNumber(row.netPay);
      const grossPay = this.toNumber(row.grossPay);
      if (netPay < 0) summary.negativeNetPayCount += 1;

      const warnings = this.parseJsonArray<PayslipWarning>(row.warnings);
      if (warnings.length > 0) summary.warningCount += 1;

      summary.totalSalaryByWorkUnits += this.toNumber(row.salaryByWorkUnits);
      summary.totalBonus += this.toNumber(row.totalBonus);
      summary.totalGrossPay += grossPay;
      summary.totalDeductions += this.toNumber(row.totalDeductions);
      summary.totalPreviousDebt += this.toNumber(row.previousDebt);
      summary.totalNetPay += netPay;
      if (row.paidAmount !== null && row.paidAmount !== undefined) {
        summary.totalPaidAmount += this.toNumber(row.paidAmount);
      }
    }

    summary.byStatus = {
      DRAFT: summary.draftCount,
      PENDING_CONFIRM: summary.pendingConfirmCount,
      PAID: summary.paidCount,
    };
    summary.totalSalaryByWorkUnits = this.round2(summary.totalSalaryByWorkUnits);
    summary.totalBonus = this.round2(summary.totalBonus);
    summary.totalGrossPay = this.round2(summary.totalGrossPay);
    summary.totalGrossTotal = summary.totalGrossPay;
    summary.totalDeductions = this.round2(summary.totalDeductions);
    summary.totalPreviousDebt = this.round2(summary.totalPreviousDebt);
    summary.totalPreviousBalance = summary.totalPreviousDebt;
    summary.totalNetPay = this.round2(summary.totalNetPay);
    summary.totalPaidAmount = this.round2(summary.totalPaidAmount);

    return summary;
  }

  private serializeListItem(row: PayslipListRow): PayslipListItem {
    const compensationSnapshot = this.parseCompensationSnapshot(
      row.compensationSnapshot,
    );
    const segments: PayslipSalarySegment[] = compensationSnapshot?.segments ?? [];
    const warnings = this.parseJsonArray<PayslipWarning>(row.warnings);
    const grossPay = this.toNumber(row.grossPay);
    const fieldSources = this.computeFieldSources(
      row.inputs ?? [],
      row.lineItems ?? [],
    );
    const manualReasons = this.computeManualReasons(
      row.inputs ?? [],
      row.lineItems ?? [],
    );
    const latestHistoryRow = row.histories?.[0] ?? null;

    return {
      id: row.id,
      idLabel: row.idLabel,
      payrollMonth: row.payrollMonth,
      employeeId: row.employeeId,
      branchId: row.branchId,
      employeeNo: row.employeeNoSnapshot,
      fullName: row.fullNameSnapshot,
      employmentKind: row.employmentTypeSnapshot,
      branchName: row.branchNameSnapshot ?? row.branch?.name ?? null,
      departmentName: row.employee?.department?.name ?? null,
      positionTitle:
        row.employee?.position?.title ?? row.employee?.jobTitle ?? null,
      status: row.status,

      hoursPerWorkUnit: this.toNumber(row.hoursPerWorkUnit),
      standardWorkUnits: row.standardWorkUnits,
      regularHours: this.toNumber(row.regularHours),
      overtimeHours: this.toNumber(row.overtimeHours),
      overtimeWeightedHours: this.toNumber(row.overtimeWeightedHours),
      totalHours: this.toNumber(row.totalHours),
      actualWorkUnits: this.toNumber(row.actualWorkUnits),
      probationDays: row.probationDays,
      probationWorkUnits: this.toNumber(row.probationWorkUnits),
      probationHours: this.toNumber(row.probationHours),
      officialDays: row.officialDays,
      officialWorkUnits: this.toNumber(row.officialWorkUnits),
      officialHours: this.toNumber(row.officialHours),
      probationRate: this.toNumber(row.probationRate),
      probationPay: this.toNumber(row.probationPay),
      officialPay: this.toNumber(row.officialPay),

      hourlyRate: this.toNumber(row.hourlyRate),
      baseSalary: this.toNumber(row.baseSalary),
      seniorityAllowance: this.toNumber(row.seniorityAllowance),
      responsibilityAllowance: this.toNumber(row.responsibilityAllowance),
      totalBaseSalary: this.toNumber(row.totalBaseSalary),
      salaryByWorkUnits: this.toNumber(row.salaryByWorkUnits),
      segments,
      segmentCount: segments.length,

      attendanceBonus: this.toNumber(row.attendanceBonus),
      holidayBonus: this.toNumber(row.holidayBonus),
      pointBonus: this.toNumber(row.pointBonus),
      salesRevenue: this.toNumber(row.salesRevenue),
      salesBonusRate: this.toNumber(row.salesBonusRate),
      salesBonus: this.toNumber(row.salesBonus),
      spaRevenue: this.toNumber(row.spaRevenue),
      spaBonusRate: this.toNumber(row.spaBonusRate),
      spaBonus: this.toNumber(row.spaBonus),
      hotelBonus: this.toNumber(row.hotelBonus),
      otherBonus: this.toNumber(row.otherBonus),
      totalBonus: this.toNumber(row.totalBonus),
      grossPay,
      grossTotal: grossPay,

      lateMinutes: row.lateMinutes,
      latePenalty: this.toNumber(row.latePenalty),
      earlyLeaveMinutes: row.earlyLeaveMinutes ?? 0,
      earlyLeavePenalty: this.toNumber(row.earlyLeavePenalty),
      missingPunchCount: row.missingPunchCount,
      missingPunchPenalty: this.toNumber(row.missingPunchPenalty),
      workPenalty: this.toNumber(row.workPenalty),
      workCompensationPenalty: this.toNumber(row.workCompensationPenalty),
      socialInsuranceApplies: row.socialInsuranceApplies,
      socialInsuranceSalary: this.toNumber(row.socialInsuranceSalary),
      socialInsuranceRate: this.toNumber(row.socialInsuranceRate),
      socialInsuranceDeduction: this.toNumber(row.socialInsuranceDeduction),
      socialInsuranceEmployerAmount: this.toNumber(
        row.socialInsuranceEmployerAmount,
      ),
      otherDeduction: this.toNumber(row.otherDeduction),
      advanceDeduction: this.toNumber(row.advanceDeduction),
      previousDebt: this.toNumber(row.previousDebt),
      previousBalance: this.toNumber(row.previousDebt),
      totalDeductions: this.toNumber(row.totalDeductions),

      netPay: this.toNumber(row.netPay),
      paidAmount:
        row.paidAmount !== null ? this.toNumber(row.paidAmount) : null,
      note: row.note,

      warnings,
      hasWarning: warnings.length > 0,
      fieldSources,
      manualReasons,
      latestHistory: latestHistoryRow
        ? this.serializeHistory(latestHistoryRow)
        : null,

      needsRecalc: row.needsRecalc,
      calculatedAt: row.calculatedAt?.toISOString() ?? null,
      timesheetConfirmedAt: row.timesheetConfirmedAt?.toISOString() ?? null,
      paidAt: row.paidAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private isAdminForPaidReopen(user: RequestUser): boolean {
    if (user.isSuperAdmin) return true;
    const hasAdminRole = (user.roles ?? []).some(
      (role) => role.toLowerCase() === 'admin',
    );
    return (
      hasAdminRole &&
      permissionScope(user, PAYSLIP_PERMISSIONS.REOPEN) === 'ALL'
    );
  }

  // ---------------------------------------------------------------------------
  // Data loading & serialization
  // ---------------------------------------------------------------------------

  private async loadDetailOrThrow(id: string): Promise<PayslipDetailRecord> {
    const record = await this.prisma.payslip.findUnique({
      where: { id },
      include: PAYSLIP_DETAIL_INCLUDE,
    });
    if (!record) {
      throw new NotFoundException('Không tìm thấy phiếu lương');
    }
    return record;
  }

  private async loadPayslipCompanyInfo(): Promise<PayslipCompanyInfoDto> {
    let setting: {
      companyName?: string | null;
      logoKey?: string | null;
      taxCode?: string | null;
      address?: string | null;
      phone?: string | null;
      email?: string | null;
      timezone?: string | null;
      showCompanyTaxOnPayslip?: boolean | null;
      payslipFooterNote?: string | null;
    } | null = null;

    if (this.prisma.companySetting?.findUnique) {
      try {
        setting = await this.prisma.companySetting.findUnique({
          where: { id: 'default' },
          select: {
            companyName: true,
            logoKey: true,
            taxCode: true,
            address: true,
            phone: true,
            email: true,
            timezone: true,
            showCompanyTaxOnPayslip: true,
            payslipFooterNote: true,
          },
        });
      } catch {
        setting = null;
      }
    }

    let logoUrl: string | null = null;
    if (setting?.logoKey && this.storage?.presignedDownload) {
      try {
        logoUrl = await this.storage.presignedDownload(setting.logoKey, 3600);
      } catch {
        logoUrl = null;
      }
    }

    const showCompanyTaxOnPayslip = setting?.showCompanyTaxOnPayslip ?? true;
    const rawTaxCode = setting?.taxCode?.trim() || null;

    return {
      companyName: setting?.companyName?.trim() || 'Nexus ECM',
      logoUrl,
      taxCode: showCompanyTaxOnPayslip ? rawTaxCode : null,
      address: setting?.address?.trim() || null,
      phone: setting?.phone?.trim() || null,
      email: setting?.email?.trim() || null,
      timezone: resolveSafeTimezone(setting?.timezone),
      showCompanyTaxOnPayslip,
      payslipFooterNote: setting?.payslipFooterNote?.trim() || null,
    };
  }

  private async buildDetailResponse(
    record: PayslipDetailRecord,
    preloadedRewardPenalties?: PayslipRewardPenaltyLine[],
    preloadedCompanyInfo?: PayslipCompanyInfoDto,
  ): Promise<PayslipDetailResponse> {
    const companyInfo =
      preloadedCompanyInfo ?? (await this.loadPayslipCompanyInfo());
    const rewardPenalties =
      preloadedRewardPenalties ??
      (await this.loadApprovedRewardPenalties(
        record.employeeId,
        record.payrollMonth,
        companyInfo.timezone,
      ));

    const compensationSnapshot = this.parseCompensationSnapshot(
      record.compensationSnapshot,
    );
    const segments: PayslipSalarySegment[] = compensationSnapshot?.segments ?? [];
    const dailyBreakdown = this.parseJsonArray<PayslipDailyBreakdownItem>(
      record.dailyBreakdown,
    );
    const warnings = this.parseJsonArray<PayslipWarning>(record.warnings);
    const attendanceDetail = this.parseAttendanceDetail(
      record.attendanceBonusDetail,
    );
    const rawLineItems = record.lineItems ?? [];
    const {
      lineItems,
      otherBonusItems,
      otherPenaltyItems,
      salaryAdvanceItems,
    } = this.serializeLineItems(rawLineItems);
    const fieldSources = this.computeFieldSources(
      record.inputs ?? [],
      rawLineItems,
    );
    const manualReasons = this.computeManualReasons(
      record.inputs ?? [],
      rawLineItems,
    );
    const grossPay = this.toNumber(record.grossPay);

    const inputs: PayslipInputItem[] = record.inputs.map((input) => ({
      id: input.id,
      fieldKey: input.fieldKey,
      numericValue:
        input.numericValue !== null ? this.toNumber(input.numericValue) : null,
      textValue: input.textValue,
      source: input.source,
      reason: input.reason,
      updatedById: input.updatedById,
      updatedByName: input.updatedBy?.fullName ?? null,
      updatedAt: input.updatedAt.toISOString(),
    }));

    const histories: PayslipHistoryItem[] = record.histories.map((row) =>
      this.serializeHistory(row),
    );

    return {
      id: record.id,
      idLabel: record.idLabel,
      payrollMonth: record.payrollMonth,
      employeeId: record.employeeId,
      branchId: record.branchId,
      employeeNo: record.employeeNoSnapshot,
      fullName: record.fullNameSnapshot,
      employmentKind: record.employmentTypeSnapshot,
      branchName: record.branchNameSnapshot ?? record.branch?.name ?? null,
      departmentName: record.employee?.department?.name ?? null,
      positionTitle:
        record.employee?.position?.title ?? record.employee?.jobTitle ?? null,
      status: record.status,

      hoursPerWorkUnit: this.toNumber(record.hoursPerWorkUnit),
      standardWorkUnits: record.standardWorkUnits,
      regularHours: this.toNumber(record.regularHours),
      overtimeHours: this.toNumber(record.overtimeHours),
      overtimeWeightedHours: this.toNumber(record.overtimeWeightedHours),
      totalHours: this.toNumber(record.totalHours),
      actualWorkUnits: this.toNumber(record.actualWorkUnits),
      probationDays: record.probationDays,
      probationWorkUnits: this.toNumber(record.probationWorkUnits),
      probationHours: this.toNumber(record.probationHours),
      officialDays: record.officialDays,
      officialWorkUnits: this.toNumber(record.officialWorkUnits),
      officialHours: this.toNumber(record.officialHours),
      probationRate: this.toNumber(record.probationRate),
      probationPay: this.toNumber(record.probationPay),
      officialPay: this.toNumber(record.officialPay),

      hourlyRate: this.toNumber(record.hourlyRate),
      baseSalary: this.toNumber(record.baseSalary),
      seniorityAllowance: this.toNumber(record.seniorityAllowance),
      responsibilityAllowance: this.toNumber(record.responsibilityAllowance),
      totalBaseSalary: this.toNumber(record.totalBaseSalary),
      salaryByWorkUnits: this.toNumber(record.salaryByWorkUnits),

      segments,
      compensationSnapshot,
      dailyBreakdown,
      warnings,

      attendanceBonus: this.toNumber(record.attendanceBonus),
      attendanceDetail,
      holidayBonus: this.toNumber(record.holidayBonus),
      pointBonus: this.toNumber(record.pointBonus),
      salesRevenue: this.toNumber(record.salesRevenue),
      salesBonusRate: this.toNumber(record.salesBonusRate),
      salesBonus: this.toNumber(record.salesBonus),
      spaRevenue: this.toNumber(record.spaRevenue),
      spaBonusRate: this.toNumber(record.spaBonusRate),
      spaBonus: this.toNumber(record.spaBonus),
      hotelBonus: this.toNumber(record.hotelBonus),
      otherBonus: this.toNumber(record.otherBonus),
      totalBonus: this.toNumber(record.totalBonus),
      bonusBreakdown: this.buildBonusBreakdown({
        attendanceBonus: this.toNumber(record.attendanceBonus),
        holidayBonus: this.toNumber(record.holidayBonus),
        pointBonus: this.toNumber(record.pointBonus),
        salesBonus: this.toNumber(record.salesBonus),
        spaBonus: this.toNumber(record.spaBonus),
        hotelBonus: this.toNumber(record.hotelBonus),
        otherBonus: this.toNumber(record.otherBonus),
      }),
      grossPay,
      grossTotal: grossPay,

      lateMinutes: record.lateMinutes,
      latePenalty: this.toNumber(record.latePenalty),
      earlyLeaveMinutes: record.earlyLeaveMinutes ?? 0,
      earlyLeavePenalty: this.toNumber(record.earlyLeavePenalty),
      missingPunchCount: record.missingPunchCount,
      missingPunchPenalty: this.toNumber(record.missingPunchPenalty),
      workPenalty: this.toNumber(record.workPenalty),
      workCompensationPenalty: this.toNumber(record.workCompensationPenalty),
      socialInsuranceApplies: record.socialInsuranceApplies,
      socialInsuranceSalary: this.toNumber(record.socialInsuranceSalary),
      socialInsuranceRate: this.toNumber(record.socialInsuranceRate),
      socialInsuranceDeduction: this.toNumber(record.socialInsuranceDeduction),
      socialInsuranceEmployerAmount: this.toNumber(
        record.socialInsuranceEmployerAmount,
      ),
      otherDeduction: this.toNumber(record.otherDeduction),
      advanceDeduction: this.toNumber(record.advanceDeduction),
      previousDebt: this.toNumber(record.previousDebt),
      previousBalance: this.toNumber(record.previousDebt),
      totalDeductions: this.toNumber(record.totalDeductions),
      deductionBreakdown: this.buildDeductionBreakdown({
        latePenalty: this.toNumber(record.latePenalty),
        earlyLeavePenalty: this.toNumber(record.earlyLeavePenalty),
        missingPunchPenalty: this.toNumber(record.missingPunchPenalty),
        workPenalty: this.toNumber(record.workPenalty),
        workCompensationPenalty: this.toNumber(record.workCompensationPenalty),
        socialInsuranceDeduction: this.toNumber(record.socialInsuranceDeduction),
        otherDeduction: this.toNumber(record.otherDeduction),
        advanceDeduction: this.toNumber(record.advanceDeduction),
        previousDebt: this.toNumber(record.previousDebt),
      }),

      gracePoolSummary: this.parseGracePoolSummary(record.gracePoolSummary),
      policySnapshot: this.parsePolicySnapshot(record.policySnapshot),

      netPay: this.toNumber(record.netPay),
      paidAmount:
        record.paidAmount !== null ? this.toNumber(record.paidAmount) : null,
      note: record.note,

      fieldSources,
      manualReasons,

      calculatedAt: record.calculatedAt?.toISOString() ?? null,
      timesheetConfirmedAt: record.timesheetConfirmedAt?.toISOString() ?? null,
      timesheetConfirmedById: record.timesheetConfirmedById,
      timesheetConfirmedByName: record.timesheetConfirmedBy?.fullName ?? null,
      paidAt: record.paidAt?.toISOString() ?? null,
      paidById: record.paidById,
      paidByName: record.paidBy?.fullName ?? null,
      reopenedAt: record.reopenedAt?.toISOString() ?? null,
      reopenedById: record.reopenedById,
      reopenedByName: record.reopenedBy?.fullName ?? null,
      reopenReason: record.reopenReason,
      needsRecalc: record.needsRecalc,
      recalcVersion: record.recalcVersion,
      recalcError: record.recalcError,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),

      companyInfo,

      inputs,
      lineItems,
      otherBonusItems,
      otherPenaltyItems,
      salaryAdvanceItems,
      rewardPenalties,
      histories,
    };
  }

  private async loadApprovedRewardPenalties(
    employeeId: string,
    payrollMonth: string,
    timeZone: string = DEFAULT_COMPANY_TIMEZONE,
  ): Promise<PayslipRewardPenaltyLine[]> {
    if (!this.prisma.rewardPenaltyLine?.findMany) {
      return [];
    }

    const lines = await this.prisma.rewardPenaltyLine.findMany({
      where: {
        employeeId,
        slip: {
          status: 'APPROVED',
          payrollMonth,
        },
        OR: [
          { handling: 'PAYROLL_ADJUSTMENT' },
          { handling: null, slip: { handling: 'PAYROLL_ADJUSTMENT' } },
        ],
      },
      orderBy: [{ slip: { occurredAt: 'asc' } }, { createdAt: 'asc' }],
      select: {
        id: true,
        amount: true,
        type: true,
        handling: true,
        note: true,
        slip: {
          select: {
            id: true,
            code: true,
            type: true,
            handling: true,
            occurredAt: true,
            reason: true,
          },
        },
      },
    });

    return lines
      .filter((line) => (line.handling ?? line.slip.handling) === 'PAYROLL_ADJUSTMENT')
      .map((line) => {
        const effectiveType = (line.type ?? line.slip.type) as RewardPenaltyType;
        return {
          id: line.id,
          slipId: line.slip.id,
          code: line.slip.code,
          category: effectiveType,
          categoryLabel: REWARD_PENALTY_TYPE_LABELS[effectiveType] ?? effectiveType,
          isBonus: isRewardPenaltyBonusType(effectiveType),
          amount: this.toNumber(line.amount),
          occurredDate: isoDateInTimeZone(line.slip.occurredAt, timeZone),
          reason: line.note?.trim() || line.slip.reason,
          href: `/dashboard/thuong-phat/${line.slip.id}`,
        };
      });
  }

  private async loadApprovedRewardPenaltiesBatch(
    records: ReadonlyArray<{ employeeId: string; payrollMonth: string }>,
    timeZone: string = DEFAULT_COMPANY_TIMEZONE,
  ): Promise<Map<string, PayslipRewardPenaltyLine[]>> {
    const result = new Map<string, PayslipRewardPenaltyLine[]>();
    if (records.length === 0 || !this.prisma.rewardPenaltyLine?.findMany) {
      return result;
    }

    const employeeIds = [...new Set(records.map((r) => r.employeeId))];
    const payrollMonths = [...new Set(records.map((r) => r.payrollMonth))];

    const lines = await this.prisma.rewardPenaltyLine.findMany({
      where: {
        employeeId: { in: employeeIds },
        slip: {
          status: 'APPROVED',
          payrollMonth: { in: payrollMonths },
        },
        OR: [
          { handling: 'PAYROLL_ADJUSTMENT' },
          { handling: null, slip: { handling: 'PAYROLL_ADJUSTMENT' } },
        ],
      },
      orderBy: [{ slip: { occurredAt: 'asc' } }, { createdAt: 'asc' }],
      select: {
        id: true,
        employeeId: true,
        amount: true,
        type: true,
        handling: true,
        note: true,
        slip: {
          select: {
            id: true,
            code: true,
            payrollMonth: true,
            type: true,
            handling: true,
            occurredAt: true,
            reason: true,
          },
        },
      },
    });

    for (const record of records) {
      const key = `${record.employeeId}::${record.payrollMonth}`;
      if (!result.has(key)) {
        result.set(key, []);
      }
    }

    for (const line of lines) {
      if ((line.handling ?? line.slip.handling) !== 'PAYROLL_ADJUSTMENT') {
        continue;
      }
      const key = `${line.employeeId}::${line.slip.payrollMonth}`;
      const bucket = result.get(key);
      if (!bucket) continue;
      const effectiveType = (line.type ?? line.slip.type) as RewardPenaltyType;
      bucket.push({
        id: line.id,
        slipId: line.slip.id,
        code: line.slip.code,
        category: effectiveType,
        categoryLabel:
          REWARD_PENALTY_TYPE_LABELS[effectiveType] ?? effectiveType,
        isBonus: isRewardPenaltyBonusType(effectiveType),
        amount: this.toNumber(line.amount),
        occurredDate: isoDateInTimeZone(line.slip.occurredAt, timeZone),
        reason: line.note?.trim() || line.slip.reason,
        href: `/dashboard/thuong-phat/${line.slip.id}`,
      });
    }

    return result;
  }

  private serializeHistory(row: PayslipHistoryRow): PayslipHistoryItem {
    return {
      id: row.id,
      action: row.action,
      label: this.buildHistoryLabel(row),
      fromStatus: row.fromStatus,
      toStatus: row.toStatus,
      fieldKey: row.fieldKey,
      beforeValue: row.beforeValue ?? null,
      afterValue: row.afterValue ?? null,
      paidAmount: row.paidAmount !== null ? this.toNumber(row.paidAmount) : null,
      reason: row.reason,
      metadata: row.metadata ?? null,
      actorId: row.actorId,
      actorName: row.actor?.fullName ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private buildHistoryLabel(row: {
    action: PayslipHistoryAction;
    fieldKey: string | null;
    toStatus: PayslipStatus | null;
    metadata: unknown;
  }): string {
    if (row.action === 'MANUAL_EDIT' && row.fieldKey) {
      const meta =
        typeof row.metadata === 'object' && row.metadata !== null
          ? (row.metadata as {
              resetToAuto?: unknown;
              lineItemAction?: unknown;
              lineItemType?: unknown;
            })
          : null;
      if (meta?.lineItemAction && typeof meta.lineItemType === 'string') {
        const typeLabel =
          PAYSLIP_LINE_ITEM_TYPE_LABELS[
            meta.lineItemType as PayslipLineItemType
          ] ?? meta.lineItemType;
        if (meta.lineItemAction === 'ADD') return `Thêm dòng ${typeLabel}`;
        if (meta.lineItemAction === 'UPDATE') return `Sửa dòng ${typeLabel}`;
        if (meta.lineItemAction === 'DELETE') return `Xóa dòng ${typeLabel}`;
        if (meta.lineItemAction === 'REPLACE')
          return `Cập nhật danh sách ${typeLabel}`;
      }
      const fieldLabel =
        PAYSLIP_EDITABLE_FIELD_LABELS[row.fieldKey as PayslipEditableField] ??
        row.fieldKey;
      const isReset = meta?.resetToAuto === true;
      return isReset
        ? `Khôi phục tự động ${fieldLabel}`
        : `Sửa tay ${fieldLabel}`;
    }
    if (row.action === 'REOPENED') {
      if (row.toStatus === 'DRAFT') return 'Mở lại về Dự tính';
      if (row.toStatus === 'PENDING_CONFIRM') return 'Mở lại về Chờ xác nhận';
    }
    return PAYSLIP_HISTORY_ACTION_LABELS[row.action] ?? row.action;
  }

  // ---------------------------------------------------------------------------
  // Validation, carryover & persistence helpers
  // ---------------------------------------------------------------------------

  private validateAndNormalizeInputEdits(
    inputs: PayslipInputEditItemDto[],
    globalReason: string,
  ): Array<{
    fieldKey: PayslipEditableField;
    resetToAuto: boolean;
    numericValue: number | null;
    textValue: string | null;
    reason: string;
  }> {
    const seen = new Set<string>();
    const normalized: Array<{
      fieldKey: PayslipEditableField;
      resetToAuto: boolean;
      numericValue: number | null;
      textValue: string | null;
      reason: string;
    }> = [];

    for (const item of inputs) {
      if (!item || !EDITABLE_FIELD_SET.has(item.fieldKey)) {
        throw new BadRequestException(
          `Trường "${String(item?.fieldKey)}" không nằm trong danh sách ô cho phép nhập tay`,
        );
      }
      if (seen.has(item.fieldKey)) {
        throw new BadRequestException(
          `Trường "${item.fieldKey}" bị trùng lặp trong cùng yêu cầu`,
        );
      }
      seen.add(item.fieldKey);

      const itemReason =
        item.reason !== undefined ? item.reason.trim() : globalReason;
      if (itemReason.length < MIN_REASON_LENGTH) {
        throw new BadRequestException(
          `Lý do sửa cho trường "${item.fieldKey}" phải có ít nhất ${MIN_REASON_LENGTH} ký tự`,
        );
      }

      const resetToAuto = Boolean(item.resetToAuto);
      if (resetToAuto) {
        normalized.push({
          fieldKey: item.fieldKey,
          resetToAuto: true,
          numericValue: null,
          textValue: null,
          reason: itemReason,
        });
        continue;
      }

      if (item.fieldKey === 'note') {
        if (item.value !== undefined && item.value !== null && typeof item.value !== 'string') {
          throw new BadRequestException('Giá trị của trường note phải là chuỗi ký tự');
        }
        const trimmed = typeof item.value === 'string' ? item.value.trim() : '';
        if (trimmed.length > MAX_NOTE_LENGTH) {
          throw new BadRequestException(
            `Ghi chú không được vượt quá ${MAX_NOTE_LENGTH} ký tự`,
          );
        }
        normalized.push({
          fieldKey: 'note',
          resetToAuto: false,
          numericValue: null,
          textValue: trimmed || null,
          reason: itemReason,
        });
        continue;
      }

      const numeric =
        typeof item.value === 'number'
          ? item.value
          : typeof item.value === 'string' && item.value.trim() !== ''
            ? Number(item.value)
            : Number.NaN;

      if (item.fieldKey === 'previousDebt') {
        if (!Number.isFinite(numeric)) {
          throw new BadRequestException(
            'Giá trị của trường "previousDebt" (Nợ/Dư kỳ trước) phải là số hợp lệ (âm = nợ kỳ trước, dương = dư kỳ trước)',
          );
        }
        if (
          numeric < -MAX_SIGNED_PREVIOUS_BALANCE ||
          numeric > MAX_SIGNED_PREVIOUS_BALANCE
        ) {
          throw new BadRequestException(
            'Giá trị của trường "previousDebt" (Nợ/Dư kỳ trước) vượt quá giới hạn cho phép (-2.000.000.000 đến +2.000.000.000)',
          );
        }
        normalized.push({
          fieldKey: item.fieldKey,
          resetToAuto: false,
          numericValue: normalizeSignedAmount(numeric),
          textValue: null,
          reason: itemReason,
        });
        continue;
      }

      if (!Number.isFinite(numeric) || numeric < 0) {
        throw new BadRequestException(
          `Giá trị của trường "${item.fieldKey}" phải là số không âm hợp lệ`,
        );
      }

      normalized.push({
        fieldKey: item.fieldKey,
        resetToAuto: false,
        numericValue: Math.round(numeric * 100) / 100,
        textValue: null,
        reason: itemReason,
      });
    }

    return normalized;
  }

  private async syncNextMonthDraftPreviousBalance(params: {
    employeeId: string;
    payrollMonth: string;
    newStatus: PayslipStatus;
    netPay: number;
    paidAmount: number | null;
    reason: string;
    actorId?: string | null;
  }): Promise<void> {
    const {
      employeeId,
      payrollMonth,
      newStatus,
      netPay,
      paidAmount,
      reason,
      actorId,
    } = params;
    try {
      const nextMonth = this.getNextPayrollMonth(payrollMonth);
      const nextPayslip = await this.prisma.payslip.findUnique({
        where: {
          employeeId_payrollMonth: { employeeId, payrollMonth: nextMonth },
        },
        select: {
          id: true,
          status: true,
          previousDebt: true,
          totalDeductions: true,
          netPay: true,
          calculatedAt: true,
          needsRecalc: true,
          inputs: {
            where: { fieldKey: 'previousDebt' },
            select: { id: true, source: true, numericValue: true },
          },
        },
      });
      if (!nextPayslip || nextPayslip.status !== 'DRAFT') {
        return;
      }
      if (
        (nextPayslip.inputs ?? []).some(
          (input) => input.source === 'MANUAL' || input.source === 'API',
        )
      ) {
        return;
      }
      if (await this.isTimesheetPeriodLocked(nextMonth)) {
        return;
      }

      const carriedBalance = computePreviousPeriodCarryover({
        status: newStatus,
        netPay,
        paidAmount,
      });

      const currentPreviousDebt =
        nextPayslip.previousDebt !== undefined &&
        nextPayslip.previousDebt !== null
          ? this.toNumber(nextPayslip.previousDebt)
          : null;
      const autoInputMatches =
        carriedBalance === 0
          ? (nextPayslip.inputs ?? []).length === 0
          : (nextPayslip.inputs ?? []).some(
              (input) =>
                input.source === 'AUTO' &&
                input.numericValue !== null &&
                input.numericValue !== undefined &&
                this.toNumber(input.numericValue) === carriedBalance,
            );
      if (
        currentPreviousDebt !== null &&
        currentPreviousDebt === carriedBalance &&
        autoInputMatches &&
        nextPayslip.calculatedAt !== null &&
        nextPayslip.needsRecalc === false
      ) {
        return;
      }

      if (carriedBalance !== 0) {
        const autoReason = buildCarryoverAutoReason(
          carriedBalance,
          payrollMonth,
        );
        await this.prisma.payslipInput.upsert({
          where: {
            payslipId_fieldKey: {
              payslipId: nextPayslip.id,
              fieldKey: 'previousDebt',
            },
          },
          create: {
            payslipId: nextPayslip.id,
            fieldKey: 'previousDebt',
            numericValue: new Prisma.Decimal(carriedBalance),
            source: 'AUTO',
            reason: autoReason,
          },
          update: {
            numericValue: new Prisma.Decimal(carriedBalance),
            source: 'AUTO',
            reason: autoReason,
          },
        });
      } else {
        await this.prisma.payslipInput.deleteMany({
          where: {
            payslipId: nextPayslip.id,
            fieldKey: 'previousDebt',
            source: 'AUTO',
          },
        });
      }

      // Immediately recalculate the next month's DRAFT payslip so previousDebt,
      // totalDeductions, netPay, and warnings reflect the change synchronously.
      let syncedSynchronously = false;
      try {
        const recalculated = await this.engine.calculateForEmployeeMonth(
          employeeId,
          nextMonth,
          { payslipId: nextPayslip.id },
        );
        if (recalculated) {
          const now = new Date();
          const computedData = this.buildComputedUpdateData(recalculated, now, {
            syncNote: false,
          });
          const updated = await this.prisma.payslip.updateMany({
            where: { id: nextPayslip.id, status: 'DRAFT' },
            data: {
              ...computedData,
              needsRecalc: false,
              dirtySince: null,
              recalcLockedAt: null,
              recalcError: null,
              recalcUpdatedAt: now,
              recalcVersion: { increment: 1 },
            },
          });
          syncedSynchronously = updated.count > 0;

          const beforePrev =
            nextPayslip.previousDebt !== undefined &&
            nextPayslip.previousDebt !== null
              ? this.toNumber(nextPayslip.previousDebt)
              : 0;
          const beforeNet =
            nextPayslip.netPay !== undefined && nextPayslip.netPay !== null
              ? this.toNumber(nextPayslip.netPay)
              : 0;
          const beforeDeductions =
            nextPayslip.totalDeductions !== undefined &&
            nextPayslip.totalDeductions !== null
              ? this.toNumber(nextPayslip.totalDeductions)
              : 0;

          if (
            syncedSynchronously &&
            this.prisma.payslipHistory?.create &&
            (beforePrev !== recalculated.previousDebt ||
              beforeNet !== recalculated.netPay)
          ) {
            await this.prisma.payslipHistory.create({
              data: {
                payslipId: nextPayslip.id,
                action: 'RECALCULATED',
                fromStatus: 'DRAFT',
                toStatus: 'DRAFT',
                fieldKey: 'previousDebt',
                beforeValue: {
                  previousDebt: beforePrev,
                  totalDeductions: beforeDeductions,
                  netPay: beforeNet,
                } as Prisma.InputJsonValue,
                afterValue: {
                  previousDebt: recalculated.previousDebt,
                  totalDeductions: recalculated.totalDeductions,
                  netPay: recalculated.netPay,
                } as Prisma.InputJsonValue,
                reason:
                  carriedBalance !== 0
                    ? `Tự động đồng bộ Nợ/Dư kỳ trước từ tháng ${payrollMonth} (${this.formatVnd(carriedBalance)})`
                    : `Tự động xóa Nợ/Dư kỳ trước sau khi cập nhật phiếu lương tháng ${payrollMonth}`,
                metadata: {
                  carryoverSyncReason: reason,
                  sourcePayrollMonth: payrollMonth,
                  sourceStatus: newStatus,
                  carriedBalance,
                } as Prisma.InputJsonValue,
                actorId: actorId ?? null,
              },
            });
          }
        }
      } catch (recalcError) {
        this.logger.warn(
          `Immediate recalc failed for next-month DRAFT payslip=${nextPayslip.id} (${employeeId}/${nextMonth}); falling back to markNeedsRecalc: ${recalcError instanceof Error ? recalcError.message : String(recalcError)}`,
        );
      }

      if (!syncedSynchronously) {
        await this.payslipSync.markNeedsRecalc([employeeId], [nextMonth], reason);
      }
    } catch (error) {
      this.logger.warn(
        `Failed to sync next-month DRAFT previousDebt for employee=${employeeId} after ${payrollMonth} (${reason}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async notifyOwnerEmployee(
    record: PayslipDetailRecord,
    payload: {
      type: string;
      title: string;
      body: string;
      data: Record<string, unknown>;
    },
  ): Promise<void> {
    if (!this.notifications) return;
    const ownerUserId = record.employee?.userId;
    if (!ownerUserId) return;
    try {
      await this.notifications.notifyUser(ownerUserId, payload);
    } catch (error) {
      this.logger.warn(
        `Failed to dispatch ${payload.type} notification for payslip ${record.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private buildComputedUpdateData(
    result: PayslipCalculationResult,
    calculatedAt: Date,
    options: { syncNote: boolean },
  ): Prisma.PayslipUncheckedUpdateManyInput {
    return {
      idLabel: result.idLabel,
      branchId: result.branchId,
      employeeNoSnapshot: result.employeeNoSnapshot,
      fullNameSnapshot: result.fullNameSnapshot,
      employmentTypeSnapshot: result.employmentTypeSnapshot,
      branchNameSnapshot: result.branchNameSnapshot,

      hoursPerWorkUnit: new Prisma.Decimal(result.hoursPerWorkUnit),
      standardWorkUnits: result.standardWorkUnits,
      regularHours: new Prisma.Decimal(result.regularHours),
      overtimeHours: new Prisma.Decimal(result.overtimeHours),
      overtimeWeightedHours: new Prisma.Decimal(result.overtimeWeightedHours),
      totalHours: new Prisma.Decimal(result.totalHours),
      actualWorkUnits: new Prisma.Decimal(result.actualWorkUnits),
      probationDays: result.probationDays,
      probationWorkUnits: new Prisma.Decimal(result.probationWorkUnits),
      probationHours: new Prisma.Decimal(result.probationHours),
      officialDays: result.officialDays,
      officialWorkUnits: new Prisma.Decimal(result.officialWorkUnits),
      officialHours: new Prisma.Decimal(result.officialHours),
      probationRate: new Prisma.Decimal(result.probationRate),
      probationPay: new Prisma.Decimal(result.probationPay),
      officialPay: new Prisma.Decimal(result.officialPay),

      hourlyRate: new Prisma.Decimal(result.hourlyRate),
      baseSalary: new Prisma.Decimal(result.baseSalary),
      seniorityAllowance: new Prisma.Decimal(result.seniorityAllowance),
      responsibilityAllowance: new Prisma.Decimal(
        result.responsibilityAllowance,
      ),
      totalBaseSalary: new Prisma.Decimal(result.totalBaseSalary),
      salaryByWorkUnits: new Prisma.Decimal(result.salaryByWorkUnits),

      attendanceBonus: new Prisma.Decimal(result.attendanceBonus),
      attendanceBonusDetail:
        result.attendanceBonusDetail as unknown as Prisma.InputJsonValue,
      pointBonus: new Prisma.Decimal(result.pointBonus),
      salesRevenue: new Prisma.Decimal(result.salesRevenue),
      salesBonusRate: new Prisma.Decimal(result.salesBonusRate),
      salesBonus: new Prisma.Decimal(result.salesBonus),
      spaRevenue: new Prisma.Decimal(result.spaRevenue),
      spaBonusRate: new Prisma.Decimal(result.spaBonusRate),
      spaBonus: new Prisma.Decimal(result.spaBonus),
      hotelBonus: new Prisma.Decimal(result.hotelBonus),
      holidayBonus: new Prisma.Decimal(result.holidayBonus ?? 0),
      otherBonus: new Prisma.Decimal(result.otherBonus),
      totalBonus: new Prisma.Decimal(result.totalBonus),
      grossPay: new Prisma.Decimal(result.grossPay),

      lateMinutes: result.lateMinutes,
      latePenalty: new Prisma.Decimal(result.latePenalty),
      earlyLeaveMinutes: result.earlyLeaveMinutes ?? 0,
      earlyLeavePenalty: new Prisma.Decimal(result.earlyLeavePenalty ?? 0),
      missingPunchCount: result.missingPunchCount,
      missingPunchPenalty: new Prisma.Decimal(result.missingPunchPenalty),
      workPenalty: new Prisma.Decimal(result.workPenalty),
      workCompensationPenalty: new Prisma.Decimal(
        result.workCompensationPenalty,
      ),
      socialInsuranceApplies: result.socialInsuranceApplies,
      socialInsuranceSalary: new Prisma.Decimal(result.socialInsuranceSalary),
      socialInsuranceRate: new Prisma.Decimal(result.socialInsuranceRate),
      socialInsuranceDeduction: new Prisma.Decimal(
        result.socialInsuranceDeduction,
      ),
      socialInsuranceEmployerAmount: new Prisma.Decimal(
        result.socialInsuranceEmployerAmount ?? 0,
      ),
      otherDeduction: new Prisma.Decimal(result.otherDeduction),
      advanceDeduction: new Prisma.Decimal(result.advanceDeduction),
      previousDebt: new Prisma.Decimal(result.previousDebt),
      totalDeductions: new Prisma.Decimal(result.totalDeductions),

      netPay: new Prisma.Decimal(result.netPay),
      ...(options.syncNote
        ? { note: result.note }
        : result.fieldSources.note === 'MANUAL'
          ? { note: result.note }
          : {}),

      compensationSnapshot:
        result.compensationSnapshot as unknown as Prisma.InputJsonValue,
      dailyBreakdown:
        result.dailyBreakdown as unknown as Prisma.InputJsonValue,
      warnings: result.warnings as unknown as Prisma.InputJsonValue,
      gracePoolSummary: result.gracePoolSummary
        ? (result.gracePoolSummary as unknown as Prisma.InputJsonValue)
        : Prisma.JsonNull,
      policySnapshot: result.policySnapshot
        ? (result.policySnapshot as unknown as Prisma.InputJsonValue)
        : Prisma.JsonNull,
      calculatedAt,
    };
  }

  private async assertPayslipEditable(
    payslip: { status: PayslipStatus; payrollMonth: string },
    actionLabel: string,
  ): Promise<void> {
    if (payslip.status !== 'DRAFT') {
      const statusLabel =
        PAYSLIP_STATUS_LABELS[payslip.status] ?? payslip.status;
      throw new ConflictException(
        `Không thể ${actionLabel} vì phiếu lương đang ở trạng thái ${statusLabel} (${payslip.status}); chỉ được thao tác khi phiếu ở trạng thái Dự tính (DRAFT).`,
      );
    }

    if (await this.isTimesheetPeriodLocked(payslip.payrollMonth)) {
      throw new ConflictException(
        `Kỳ chấm công tháng ${this.formatMonthVn(payslip.payrollMonth)} đang ở trạng thái Đã khóa (LOCKED); không thể ${actionLabel}.`,
      );
    }
  }

  private async isTimesheetPeriodLocked(payrollMonth: string): Promise<boolean> {
    if (!this.prisma.timesheetPeriod?.findFirst) {
      return false;
    }

    const { monthStartDb, monthEndDb } = this.monthRangeDb(payrollMonth);
    const lockedPeriod = await this.prisma.timesheetPeriod.findFirst({
      where: {
        status: 'LOCKED',
        startDate: { lte: monthEndDb },
        endDate: { gte: monthStartDb },
      },
      select: { id: true, startDate: true, endDate: true },
    });
    return Boolean(lockedPeriod);
  }

  private validateAndNormalizeLineItem(
    raw: {
      type: PayslipLineItemType;
      amount: unknown;
      reason?: string | null;
      advanceDate?: string | null;
      sortOrder?: unknown;
    },
    fallbackSortOrder = 0,
  ): {
    type: PayslipLineItemType;
    amount: number;
    reason: string | null;
    advanceDateIso: string | null;
    sortOrder: number;
  } {
    if (!raw?.type || !LINE_ITEM_TYPE_SET.has(raw.type)) {
      throw new BadRequestException(
        `type phải thuộc danh sách hợp lệ: ${PAYSLIP_LINE_ITEM_TYPES.join(', ')}`,
      );
    }

    const numericAmount =
      typeof raw.amount === 'number'
        ? raw.amount
        : typeof raw.amount === 'string' && raw.amount.trim() !== ''
          ? Number(raw.amount)
          : Number.NaN;
    if (
      !Number.isFinite(numericAmount) ||
      !Number.isInteger(numericAmount) ||
      numericAmount < 1 ||
      numericAmount > MAX_LINE_ITEM_AMOUNT
    ) {
      throw new BadRequestException(
        'amount phải là số nguyên dương (VNĐ, từ 1 trở lên)',
      );
    }

    let sortOrder = fallbackSortOrder;
    if (raw.sortOrder !== undefined && raw.sortOrder !== null) {
      const parsedOrder =
        typeof raw.sortOrder === 'number'
          ? raw.sortOrder
          : Number(raw.sortOrder);
      if (
        !Number.isFinite(parsedOrder) ||
        !Number.isInteger(parsedOrder) ||
        parsedOrder < 0
      ) {
        throw new BadRequestException('sortOrder phải là số nguyên không âm');
      }
      sortOrder = parsedOrder;
    }

    const trimmedReason =
      typeof raw.reason === 'string' ? raw.reason.trim() : '';
    if (trimmedReason.length > MAX_LINE_ITEM_REASON_LENGTH) {
      throw new BadRequestException(
        `reason không được vượt quá ${MAX_LINE_ITEM_REASON_LENGTH} ký tự`,
      );
    }

    if (raw.type === 'OTHER_BONUS' || raw.type === 'OTHER_PENALTY') {
      if (trimmedReason.length === 0) {
        const label = PAYSLIP_LINE_ITEM_TYPE_LABELS[raw.type];
        throw new BadRequestException(
          `Lý do (reason) là bắt buộc và không được để trống cho dòng ${label}`,
        );
      }
      return {
        type: raw.type,
        amount: numericAmount,
        reason: trimmedReason,
        advanceDateIso: null,
        sortOrder,
      };
    }

    // SALARY_ADVANCE: requires valid YYYY-MM-DD advanceDate; reason optional
    const rawDate =
      typeof raw.advanceDate === 'string' ? raw.advanceDate.trim() : '';
    if (!rawDate) {
      throw new BadRequestException(
        'Ngày ứng (advanceDate, định dạng YYYY-MM-DD) là bắt buộc cho dòng Trừ tạm ứng',
      );
    }
    const validIsoDate = this.assertValidIsoDate(rawDate, 'advanceDate');
    return {
      type: 'SALARY_ADVANCE',
      amount: numericAmount,
      reason: trimmedReason.length > 0 ? trimmedReason : null,
      advanceDateIso: validIsoDate,
      sortOrder,
    };
  }

  private assertValidIsoDate(value: string, fieldName: string): string {
    if (!ISO_DATE_PATTERN.test(value)) {
      throw new BadRequestException(
        `${fieldName} phải đúng định dạng YYYY-MM-DD`,
      );
    }
    const [year, month, day] = value.split('-').map(Number);
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (
      probe.getUTCFullYear() !== year ||
      probe.getUTCMonth() + 1 !== month ||
      probe.getUTCDate() !== day
    ) {
      throw new BadRequestException(
        `${fieldName} ("${value}") không phải ngày hợp lệ`,
      );
    }
    return value;
  }

  private defaultAdvanceDateForMonth(
    payrollMonth: string,
    timeZone: string = DEFAULT_COMPANY_TIMEZONE,
  ): string {
    const todayIso = isoDateInTimeZone(new Date(), timeZone);
    if (todayIso.slice(0, 7) === payrollMonth) {
      return todayIso;
    }
    return `${payrollMonth}-01`;
  }

  private toEngineLineItem(item: {
    id: string;
    type: PayslipLineItemType;
    amount: number | Prisma.Decimal;
    reason: string | null;
    advanceDate: Date | null;
    sortOrder: number;
  }): PayslipEngineLineItemInput {
    return {
      id: item.id,
      type: item.type,
      amount: this.toNumber(item.amount),
      reason: item.reason ?? null,
      advanceDate: item.advanceDate ? this.isoDayFromDate(item.advanceDate) : null,
      sortOrder: item.sortOrder,
    };
  }

  private serializeLineItems(
    rows: Array<{
      id: string;
      payslipId: string;
      type: PayslipLineItemType;
      amount: number | Prisma.Decimal;
      reason: string | null;
      advanceDate: Date | null;
      sortOrder: number;
      createdById: string | null;
      createdBy?: { id: string; fullName: string } | null;
      updatedById: string | null;
      createdAt: Date;
      updatedAt: Date;
    }>,
  ): {
    lineItems: PayslipLineItem[];
    otherBonusItems: PayslipLineItem[];
    otherPenaltyItems: PayslipLineItem[];
    salaryAdvanceItems: PayslipLineItem[];
  } {
    const mapped: PayslipLineItem[] = rows.map((row) => ({
      id: row.id,
      payslipId: row.payslipId,
      type: row.type,
      amount: Math.round(this.toNumber(row.amount)),
      reason: row.reason ?? null,
      advanceDate: row.advanceDate ? this.isoDayFromDate(row.advanceDate) : null,
      sortOrder: row.sortOrder,
      createdById: row.createdById,
      createdByName: row.createdBy?.fullName ?? null,
      updatedById: row.updatedById,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));

    const byOrderAndCreated = (a: PayslipLineItem, b: PayslipLineItem) =>
      a.sortOrder - b.sortOrder ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id);

    const byAdvanceDate = (a: PayslipLineItem, b: PayslipLineItem) =>
      (a.advanceDate ?? '').localeCompare(b.advanceDate ?? '') ||
      a.sortOrder - b.sortOrder ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id);

    const otherBonusItems = mapped
      .filter((item) => item.type === 'OTHER_BONUS')
      .sort(byOrderAndCreated);
    const otherPenaltyItems = mapped
      .filter((item) => item.type === 'OTHER_PENALTY')
      .sort(byOrderAndCreated);
    const salaryAdvanceItems = mapped
      .filter((item) => item.type === 'SALARY_ADVANCE')
      .sort(byAdvanceDate);

    const lineItems = [
      ...otherBonusItems,
      ...otherPenaltyItems,
      ...salaryAdvanceItems,
    ].sort(
      (a, b) =>
        LINE_ITEM_TYPE_ORDER[a.type] - LINE_ITEM_TYPE_ORDER[b.type] ||
        (a.type === 'SALARY_ADVANCE'
          ? byAdvanceDate(a, b)
          : byOrderAndCreated(a, b)),
    );

    return {
      lineItems,
      otherBonusItems,
      otherPenaltyItems,
      salaryAdvanceItems,
    };
  }

  private formatLineItemDetailForHistory(item: {
    type: PayslipLineItemType;
    amount: number;
    reason: string | null;
    advanceDateIso: string | null;
    sortOrder: number;
  }): string {
    const parts: string[] = [];
    if (item.advanceDateIso) {
      parts.push(`ngày ứng ${item.advanceDateIso}`);
    }
    if (item.reason) {
      parts.push(`lý do "${item.reason}"`);
    }
    return parts.length > 0 ? ` (${parts.join(', ')})` : '';
  }

  private formatVnd(amount: number): string {
    return `${Math.round(amount).toLocaleString('en-US')}đ`;
  }

  private isoDayFromDate(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  private computeFieldSources(
    inputs: Array<{ fieldKey: string; source: PayslipFieldSource }>,
    lineItems: Array<{ type: PayslipLineItemType }> = [],
  ): Partial<Record<string, PayslipFieldSource>> {
    const sources: Partial<Record<string, PayslipFieldSource>> = {};
    for (const key of AUTO_DEFAULT_SOURCE_FIELDS) {
      sources[key] = 'AUTO';
    }
    for (const input of inputs) {
      sources[input.fieldKey] = input.source;
    }
    // Synchronize the 3 line-item-backed fields from payslip_line_items
    const presentTypes = new Set(lineItems.map((item) => item.type));
    for (const type of PAYSLIP_LINE_ITEM_TYPES) {
      const fieldKey = LINE_ITEM_TYPE_TO_FIELD_KEY[type];
      if (presentTypes.has(type)) {
        sources[fieldKey] = 'MANUAL';
      } else if (!inputs.some((i) => i.fieldKey === fieldKey)) {
        sources[fieldKey] = 'AUTO';
      }
    }
    return sources;
  }

  private computeManualReasons(
    inputs: Array<{
      fieldKey: string;
      source: PayslipFieldSource;
      reason: string | null;
    }>,
    lineItems: Array<{
      type: PayslipLineItemType;
      reason: string | null;
      advanceDate: Date | null;
      sortOrder?: number;
      createdAt?: Date;
    }> = [],
  ): Partial<Record<string, string>> {
    const reasons: Partial<Record<string, string>> = {};
    for (const input of inputs) {
      if (input.source === 'MANUAL' && input.reason) {
        reasons[input.fieldKey] = input.reason;
      }
    }
    for (const type of PAYSLIP_LINE_ITEM_TYPES) {
      const fieldKey = LINE_ITEM_TYPE_TO_FIELD_KEY[type];
      const matching = lineItems.filter((item) => item.type === type);
      if (matching.length === 0) {
        continue;
      }
      const parts = matching
        .map((item) => {
          const trimmed = item.reason?.trim() ?? '';
          if (type === 'SALARY_ADVANCE') {
            const dateIso = item.advanceDate
              ? this.isoDayFromDate(item.advanceDate)
              : null;
            if (dateIso && trimmed) return `${dateIso}: ${trimmed}`;
            if (dateIso) return `Ứng ngày ${dateIso}`;
            return trimmed;
          }
          return trimmed;
        })
        .filter((part) => part.length > 0);
      if (parts.length > 0) {
        reasons[fieldKey] = parts.join('; ');
      }
    }
    return reasons;
  }

  private readFieldValueFromRecord(
    record: PayslipDetailRecord,
    fieldKey: PayslipEditableField,
  ): number | string | null {
    if (fieldKey === 'note') return record.note;
    return this.toNumber(record[fieldKey]);
  }

  private readFieldValueFromResult(
    result: PayslipCalculationResult,
    fieldKey: PayslipEditableField,
  ): number | string | null {
    if (fieldKey === 'note') return result.note;
    return result[fieldKey];
  }

  private extractAuditSummary(record: PayslipDetailRecord) {
    return {
      status: record.status,
      totalHours: this.toNumber(record.totalHours),
      actualWorkUnits: this.toNumber(record.actualWorkUnits),
      salaryByWorkUnits: this.toNumber(record.salaryByWorkUnits),
      totalBonus: this.toNumber(record.totalBonus),
      grossPay: this.toNumber(record.grossPay),
      totalDeductions: this.toNumber(record.totalDeductions),
      previousDebt: this.toNumber(record.previousDebt),
      netPay: this.toNumber(record.netPay),
      paidAmount:
        record.paidAmount !== null ? this.toNumber(record.paidAmount) : null,
    };
  }

  private extractResultAuditSummary(
    result: PayslipCalculationResult,
    status: PayslipStatus,
  ) {
    return {
      status,
      totalHours: result.totalHours,
      actualWorkUnits: result.actualWorkUnits,
      salaryByWorkUnits: result.salaryByWorkUnits,
      totalBonus: result.totalBonus,
      grossPay: result.grossPay,
      totalDeductions: result.totalDeductions,
      previousDebt: result.previousDebt,
      netPay: result.netPay,
    };
  }

  private employeePayslipActionUrl(employeeId: string, payslipId: string): string {
    return `/dashboard/nhan-vien/${employeeId}?tab=salary&payslipId=${payslipId}`;
  }

  private formatMonthVn(payrollMonth: string): string {
    const [year, month] = payrollMonth.split('-');
    return `${month}/${year}`;
  }

  private getNextPayrollMonth(payrollMonth: string): string {
    const [year, month] = payrollMonth.split('-').map(Number);
    const next = new Date(Date.UTC(year, month, 1));
    return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  private getPreviousPayrollMonth(payrollMonth: string): string {
    const [year, month] = payrollMonth.split('-').map(Number);
    const prev = new Date(Date.UTC(year, month - 2, 1));
    return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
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

  private parseCompensationSnapshot(
    value: unknown,
  ): PayslipCompensationSnapshot | null {
    if (!value || typeof value !== 'object') return null;
    const obj = value as Partial<PayslipCompensationSnapshot>;
    return {
      latest: obj.latest ?? null,
      effectiveSlices: Array.isArray(obj.effectiveSlices)
        ? obj.effectiveSlices
        : [],
      segments: Array.isArray(obj.segments) ? obj.segments : [],
    };
  }

  private buildBonusBreakdown(values: {
    attendanceBonus: number;
    holidayBonus: number;
    pointBonus: number;
    salesBonus: number;
    spaBonus: number;
    hotelBonus: number;
    otherBonus: number;
  }): PayslipBonusBreakdownItem[] {
    return [
      {
        code: 'ATTENDANCE_BONUS',
        label: 'Thưởng chuyên cần',
        amount: values.attendanceBonus,
      },
      ...(values.holidayBonus > 0
        ? [
            {
              code: 'HOLIDAY_BONUS' as const,
              label: 'Thưởng ngày lễ',
              amount: values.holidayBonus,
            },
          ]
        : []),
      { code: 'POINT_BONUS', label: 'Thưởng điểm', amount: values.pointBonus },
      { code: 'SALES_BONUS', label: 'Thưởng doanh số', amount: values.salesBonus },
      { code: 'SPA_BONUS', label: 'Thưởng SPA', amount: values.spaBonus },
      { code: 'HOTEL_BONUS', label: 'Thưởng Hotel', amount: values.hotelBonus },
      { code: 'OTHER_BONUS', label: 'Thưởng khác', amount: values.otherBonus },
    ];
  }

  private buildDeductionBreakdown(values: {
    latePenalty: number;
    earlyLeavePenalty: number;
    missingPunchPenalty: number;
    workPenalty: number;
    workCompensationPenalty: number;
    socialInsuranceDeduction: number;
    otherDeduction: number;
    advanceDeduction: number;
    previousDebt: number;
  }): PayslipDeductionBreakdownItem[] {
    const previousDebtDeduction =
      values.previousDebt < 0 ? Math.abs(values.previousDebt) : 0;
    return [
      { code: 'LATE_PENALTY', label: 'Phạt đi muộn', amount: values.latePenalty },
      ...(values.earlyLeavePenalty > 0
        ? [
            {
              code: 'EARLY_LEAVE_PENALTY' as const,
              label: 'Phạt về sớm',
              amount: values.earlyLeavePenalty,
            },
          ]
        : []),
      {
        code: 'MISSING_PUNCH_PENALTY',
        label: 'Phạt quên chấm công',
        amount: values.missingPunchPenalty,
      },
      { code: 'WORK_PENALTY', label: 'Phạt công việc', amount: values.workPenalty },
      {
        code: 'WORK_COMPENSATION_PENALTY',
        label: 'Đền hàng / đền ship',
        amount: values.workCompensationPenalty,
      },
      {
        code: 'SOCIAL_INSURANCE',
        label: 'Bảo hiểm xã hội',
        amount: values.socialInsuranceDeduction,
      },
      {
        code: 'OTHER_DEDUCTION',
        label: 'Trừ khác',
        amount: values.otherDeduction,
      },
      {
        code: 'ADVANCE_DEDUCTION',
        label: 'Trừ tạm ứng',
        amount: values.advanceDeduction,
      },
      ...(previousDebtDeduction > 0
        ? [
            {
              code: 'PREVIOUS_DEBT' as const,
              label: 'Nợ kỳ trước',
              amount: previousDebtDeduction,
            },
          ]
        : []),
    ];
  }

  private parseGracePoolSummary(value: unknown): GracePoolSummary | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return value as GracePoolSummary;
  }

  private parsePolicySnapshot(value: unknown): PayslipPolicySnapshot | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return value as PayslipPolicySnapshot;
  }

  private parseAttendanceDetail(
    value: unknown,
  ): PayslipAttendanceBonusDetail | null {
    if (!value || typeof value !== 'object') return null;
    return value as PayslipAttendanceBonusDetail;
  }

  private parseJsonArray<T>(value: unknown): T[] {
    return Array.isArray(value) ? (value as T[]) : [];
  }

  private toNumber(value: Prisma.Decimal | number | string | null | undefined): number {
    if (value === null || value === undefined) return 0;
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  private round2(value: number): number {
    return Math.round(value * 100) / 100;
  }
}
