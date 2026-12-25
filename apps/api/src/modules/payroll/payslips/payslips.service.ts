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
  buildExcludeDirectorEmployeeWhere,
  DIRECTOR_CHECK_EMPLOYEE_SELECT,
  isDirectorEmployee,
} from '../payroll-director.util';
import {
  ConfirmBatchPayslipsDto,
  ConfirmPayslipDto,
  CreatePayslipLineItemDto,
  EmployeeConfirmPayslipDto,
  EnsurePayslipDto,
  ExportBankCsvQueryDto,
  ExportPayslipsQueryDto,
  ListMyPayslipsQueryDto,
  ListPayslipsQueryDto,
  MarkDebtPayslipDto,
  MarkNotPaidPayslipDto,
  PAYMENT_METHOD_LABELS,
  PAYSLIP_EDITABLE_FIELDS,
  PAYSLIP_EDITABLE_FIELD_LABELS,
  PAYSLIP_HISTORY_ACTION_LABELS,
  PAYSLIP_LINE_ITEM_TYPES,
  PAYSLIP_LINE_ITEM_TYPE_LABELS,
  PAYSLIP_PERMISSIONS,
  PAYSLIP_STATUSES,
  PAYSLIP_STATUS_LABELS,
  PayBatchPayslipsDto,
  PayPayslipDto,
  PayslipFeedbackDto,
  PayslipFilterQueryDto,
  PayslipInputEditItemDto,
  PreLockWarningsQueryDto,
  PrintBatchPayslipsDto,
  REWARD_PENALTY_TYPE_LABELS,
  RecalculatePayslipDto,
  ReopenPayslipDto,
  ReplacePayslipLineItemsDto,
  UpdatePayslipInputsDto,
  UpdatePayslipLineItemDto,
  isRewardPenaltyBonusType,
  type ConfirmBatchPayslipsResponse,
  type ConfirmBatchSkippedItem,
  type GracePoolSummary,
  type PayBatchPayslipsResponse,
  type PaymentMethod,
  type PayrollPeriodStatus,
  type PayslipAttendanceBonusDetail,
  type PayslipBonusBreakdownItem,
  type PayslipCompanyInfoDto,
  type PayslipCompensationSnapshot,
  type PayslipDailyBreakdownItem,
  type PayslipDeductionBreakdownItem,
  type PayslipDetailResponse,
  type PayslipDisputeRecord,
  type PayslipEditableField,
  type PayslipFieldSource,
  type PayslipHistoryAction,
  type PayslipHistoryChangeItem,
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
  type PreLockWarningEmployeeItem,
  type PreLockWarningGroup,
  type PreLockWarningsResponse,
  type PrintBatchPayslipsResponse,
  type RewardPenaltyType,
} from './dto';
import type { EmployeeAdvanceDebtSummary } from '../salary-advances/dto/salary-advance.dto';
import { PayslipCalculationEngine } from './payslip-calculation.engine';
import {
  buildCarryoverAutoReason,
  computePreviousPeriodCarryover,
  formatVndAmount,
  normalizeSignedAmount,
} from './payslip-carryover.util';
import { PayslipDisputesService } from './payslip-disputes.service';
import type {
  PayslipCalculationResult,
  PayslipEngineInputOverride,
  PayslipEngineLineItemInput,
} from './payslip-engine.types';
import { PayslipPdfService } from './payslip-pdf.service';
import { PayslipSyncService } from './payslip-sync.service';
import { applySpaRevenue, loadSpaLedger } from './spa-revenue.util';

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

const FIELD_KEY_TO_LINE_ITEM_TYPE: Partial<Record<PayslipEditableField, PayslipLineItemType>> = {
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
      joinDate: true,
      exitDate: true,
      terminatedAt: true,
      department: { select: { id: true, name: true } },
      position: { select: { id: true, title: true } },
      user: {
        select: {
          roles: {
            select: {
              role: { select: { code: true, name: true } },
            },
          },
        },
      },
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
      salaryAdvanceId: true,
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
      actor: {
        select: {
          id: true,
          fullName: true,
          roles: {
            select: { role: { select: { code: true, name: true } } },
          },
        },
      },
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
  remainingDebtAmount: true,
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
      joinDate: true,
      exitDate: true,
      terminatedAt: true,
      salaryBankName: true,
      salaryBankAccount: true,
      department: { select: { id: true, name: true } },
      position: { select: { id: true, title: true } },
      user: {
        select: {
          roles: {
            select: {
              role: { select: { code: true, name: true } },
            },
          },
        },
      },
    },
  },
  branch: { select: { id: true, code: true, name: true } },
  timesheetConfirmedBy: { select: { id: true, fullName: true } },
  confirmedBy: { select: { id: true, fullName: true } },
  paidBy: { select: { id: true, fullName: true } },
  debtMarkedBy: { select: { id: true, fullName: true } },
  notPaidBy: { select: { id: true, fullName: true } },
  feedbackBy: { select: { id: true, fullName: true } },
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
      actor: {
        select: {
          id: true,
          fullName: true,
          roles: {
            select: { role: { select: { code: true, name: true } } },
          },
        },
      },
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
    @Optional() private readonly disputes?: PayslipDisputesService,
    @Optional() private readonly pdfService?: PayslipPdfService,
  ) {}

  /**
   * P2 Payroll Board List API (`GET /api/v1/payroll/payslips`).
   * - Scoped strictly by `payslip:read` (`ALL` / `BRANCH` / `SELF`).
   * - Supports filtering, sorting, large `pageSize` up to 500 (for list printing),
   *   and computes `summary` over the ENTIRE filtered dataset (not only current page).
   */
  async listPayslips(query: ListPayslipsQueryDto, user: RequestUser): Promise<PayslipListResponse> {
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

    const todayIso = isoDateInTimeZone(new Date(), companyTimezone);
    const staleEmployeeIds: string[] = [];
    const items = rows.map((row) => {
      if (
        row.status === 'DRAFT' &&
        this.hasOutOfWindowDraftWarnings(row.warnings, todayIso, row.employee)
      ) {
        staleEmployeeIds.push(row.employeeId);
      }
      return this.serializeListItem(row, todayIso);
    });
    if (staleEmployeeIds.length > 0 && typeof this.payslipSync?.markNeedsRecalc === 'function') {
      const staleMonths = [
        ...new Set(
          rows.filter((r) => staleEmployeeIds.includes(r.employeeId)).map((r) => r.payrollMonth),
        ),
      ];
      void this.payslipSync
        .markNeedsRecalc(
          [...new Set(staleEmployeeIds)],
          staleMonths,
          'api:self-heal-today-open-shift',
        )
        .catch(() => undefined);
    }

    return {
      items,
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
    const sheetName = query.payrollMonth ? `BangLuong_${query.payrollMonth}` : 'BangLuong';
    const sheet = workbook.addWorksheet(sheetName.slice(0, 31));

    const hasHolidayBonusColumn = rows.some((row) => this.toNumber(row.holidayBonus) > 0);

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
        employmentKind: item.employmentKind === 'FULL_TIME' ? 'Full-time' : 'Part-time',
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
    const payrollMonths = [...new Set(orderedRecords.map((r) => r.payrollMonth))].sort();

    const historyRows: Prisma.PayslipHistoryCreateManyInput[] = orderedRecords.map((record) => ({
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
      employee: buildExcludeDirectorEmployeeWhere(),
    };

    if (query.payrollMonth) {
      where.payrollMonth = query.payrollMonth;
    } else if (query.year) {
      where.payrollMonth = { startsWith: `${query.year}-` };
    }

    if (query.status) {
      where.status = query.status;
    }

    const [total, rows, companyInfo, advanceDebtSummary] = await Promise.all([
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
          remainingDebtAmount: true,
          isPartialPayment: true,
          paymentMethod: true,
          paymentNote: true,
          confirmedAt: true,
          confirmedOnBehalf: true,
          confirmReason: true,
          autoConfirmDueAt: true,
          autoConfirmed: true,
          disputeStatus: true,
          notPaidReason: true,
          feedbackNote: true,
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
      this.loadPersonalAdvanceSummarySafe(user.employeeId),
    ]);

    const rowIds = rows.map((r) => r.id);
    const rowMonths = [...new Set(rows.map((r) => r.payrollMonth))];
    const [lockedMonths, openDisputeCountMap] = await Promise.all([
      this.loadLockedPayrollMonthsSafe(rowMonths),
      this.loadOpenDisputeCountsSafe(rowIds),
    ]);

    const todayIso = isoDateInTimeZone(new Date(), companyInfo.timezone);
    const staleMonths = new Set<string>();
    const items: PayslipSelfListItem[] = rows.map((row) => {
      const grossPay = this.toNumber(row.grossPay);
      const isLocked = lockedMonths.has(row.payrollMonth);
      const openDisputeCount = openDisputeCountMap.get(row.id) ?? 0;
      const rawWarnings = this.parseJsonArray<PayslipWarning>(row.warnings);
      const warnings =
        row.status === 'DRAFT'
          ? this.stripOutOfWindowDraftWarnings(rawWarnings, todayIso)
          : rawWarnings;
      if (warnings.length !== rawWarnings.length || warnings !== rawWarnings) {
        staleMonths.add(row.payrollMonth);
      }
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
        remainingDebtAmount: this.toNumber(row.remainingDebtAmount),
        isPartialPayment: this.computeIsPartialPayment(row),
        paymentMethod: row.paymentMethod ?? null,
        paymentNote: row.paymentNote ?? null,
        confirmedAt: row.confirmedAt?.toISOString() ?? null,
        confirmedOnBehalf: Boolean(row.confirmedOnBehalf),
        confirmReason: row.confirmReason ?? null,
        autoConfirmDueAt: row.autoConfirmDueAt?.toISOString() ?? null,
        autoConfirmed: Boolean(row.autoConfirmed),
        disputeStatus: row.disputeStatus ?? null,
        openDisputeCount,
        canSelfConfirm: !isLocked && row.status === 'PENDING_CONFIRM',
        canSubmitDispute:
          !isLocked &&
          (row.status === 'PENDING_CONFIRM' ||
            row.status === 'DRAFT' ||
            row.status === 'CONFIRMED'),
        pdfDownloadUrl: `/api/v1/payroll/payslips/me/${row.id}/pdf`,
        notPaidReason: row.notPaidReason ?? null,
        feedbackNote: row.feedbackNote ?? null,
        warnings,
        needsRecalc: row.needsRecalc,
        calculatedAt: row.calculatedAt?.toISOString() ?? null,
        timesheetConfirmedAt: row.timesheetConfirmedAt?.toISOString() ?? null,
        paidAt: row.paidAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });

    if (staleMonths.size > 0 && typeof this.payslipSync?.markNeedsRecalc === 'function') {
      void this.payslipSync
        .markNeedsRecalc([user.employeeId], [...staleMonths], 'api:self-heal-today-open-shift')
        .catch(() => undefined);
    }

    return {
      items,
      total,
      page,
      pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      companyInfo,
      ...(advanceDebtSummary !== undefined ? { advanceDebtSummary } : {}),
    };
  }

  /**
   * P4 SELF Detail API (`GET /api/v1/payroll/payslips/me/:id`).
   * Strictly verifies `record.employeeId === user.employeeId`.
   */
  async getMyPayslipDetail(id: string, user: RequestUser): Promise<PayslipDetailResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'NONE') {
      throw new ForbiddenException('Không có quyền xem phiếu lương');
    }
    if (!user.employeeId) {
      throw new ForbiddenException('Tài khoản hiện tại không gắn với hồ sơ nhân viên');
    }
    let record = await this.loadDetailOrThrow(id);
    if (record.employeeId !== user.employeeId) {
      throw new ForbiddenException('Chỉ được xem phiếu lương của chính mình');
    }
    record = await this.maybeRefreshDraftTodayMissingPunch(record);
    return this.buildDetailResponse(record);
  }

  /**
   * Pre-lock & pre-confirm warnings aggregation (`GET /api/v1/payroll/payslips/pre-lock-warnings`).
   * Aggregates:
   * 1. Timesheet period not locked
   * 2. Pending attendance / leave / attendance correction approval requests
   * 3. Active employees missing effective EmployeeCompensation
   * 4. Payslips with negative netPay (< 0)
   * 5. Employees whose active salary advances exceed configured limit or estimated salary
   * 6. Unfinalized payslips (DRAFT / PENDING_CONFIRM / CONFIRMED) before period lock
   */
  async getPreLockWarnings(
    query: PreLockWarningsQueryDto,
    user: RequestUser,
  ): Promise<PreLockWarningsResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException(
        'Chỉ quản lý, Nhân sự hoặc Admin mới có quyền xem cảnh báo trước chốt bảng lương',
      );
    }

    const { payrollMonth, year, month } = this.resolvePayrollMonthFromQuery(query);
    const { monthStartDb, monthEndDb } = this.monthRangeDb(payrollMonth);

    let scopedBranchIds: string[] | null = null;
    if (scope === 'BRANCH') {
      const allowedBranchIds = this.resolveManagedBranchIds(user, payrollMonth);
      if (query.branchId) {
        if (!allowedBranchIds.includes(query.branchId)) {
          throw new ForbiddenException(
            'Không có quyền xem cảnh báo chốt lương ngoài chi nhánh quản lý',
          );
        }
        scopedBranchIds = [query.branchId];
      } else {
        scopedBranchIds = allowedBranchIds;
      }
    } else if (query.branchId) {
      scopedBranchIds = [query.branchId];
    }

    const employeeBranchWhere: Prisma.EmployeeWhereInput =
      scopedBranchIds !== null ? { primaryBranchId: { in: scopedBranchIds } } : {};
    const payslipBranchWhere: Prisma.PayslipWhereInput =
      scopedBranchIds !== null
        ? {
            OR: [
              { branchId: { in: scopedBranchIds } },
              {
                branchId: null,
                employee: { primaryBranchId: { in: scopedBranchIds } },
              },
            ],
          }
        : {};

    const [
      payrollPeriod,
      timesheetPeriods,
      activeEmployees,
      payslips,
      pendingAttendances,
      pendingLeaves,
      pendingCorrections,
      activeAdvances,
      payrollSettings,
    ] = await Promise.all([
      this.prisma.payrollPeriod?.findUnique
        ? this.prisma.payrollPeriod.findUnique({
            where: { payrollMonth },
            select: { status: true },
          })
        : Promise.resolve(null),
      this.prisma.timesheetPeriod?.findMany
        ? this.prisma.timesheetPeriod.findMany({
            where: {
              startDate: { lte: monthEndDb },
              endDate: { gte: monthStartDb },
            },
            orderBy: [{ startDate: 'desc' }],
            select: { id: true, status: true, startDate: true, endDate: true },
          })
        : Promise.resolve([]),
      this.prisma.employee?.findMany
        ? this.prisma.employee.findMany({
            where: {
              deletedAt: null,
              workStatus: { notIn: ['INACTIVE', 'ABANDONED'] },
              joinDate: { lte: monthEndDb },
              AND: [
                { OR: [{ exitDate: null }, { exitDate: { gte: monthStartDb } }] },
                {
                  OR: [{ terminatedAt: null }, { terminatedAt: { gte: monthStartDb } }],
                },
                buildExcludeDirectorEmployeeWhere(),
              ],
              ...employeeBranchWhere,
            },
            select: {
              id: true,
              employeeNo: true,
              fullName: true,
              jobTitle: true,
              employmentType: true,
              joinDate: true,
              position: { select: { title: true } },
              user: {
                select: {
                  roles: {
                    select: {
                      role: { select: { code: true, name: true } },
                    },
                  },
                },
              },
              compensations: {
                where: { effectiveFrom: { lte: monthEndDb } },
                orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
                take: 1,
                select: {
                  id: true,
                  hourlyRate: true,
                  monthlySalary: true,
                  hoursPerWorkUnit: true,
                  seniorityAllowance: true,
                  responsibilityAllowance: true,
                },
              },
            },
            orderBy: [{ employeeNo: 'asc' }],
          })
        : Promise.resolve([]),
      this.prisma.payslip.findMany({
        where: {
          payrollMonth,
          employee: buildExcludeDirectorEmployeeWhere(),
          ...payslipBranchWhere,
        },
        select: {
          id: true,
          employeeId: true,
          employeeNoSnapshot: true,
          fullNameSnapshot: true,
          status: true,
          grossPay: true,
          salaryByWorkUnits: true,
          netPay: true,
          advanceDeduction: true,
        },
        orderBy: [{ employeeNoSnapshot: 'asc' }],
      }),
      (async () => {
        const [legacyPending, exceptionPending] = await Promise.all([
          this.prisma.attendance?.findMany
            ? this.prisma.attendance.findMany({
                where: {
                  workDate: { gte: monthStartDb, lte: monthEndDb },
                  approvalStatus: 'PENDING',
                  employee: { deletedAt: null, ...employeeBranchWhere },
                },
                select: {
                  id: true,
                  employeeId: true,
                  workDate: true,
                  employee: { select: { employeeNo: true, fullName: true, joinDate: true } },
                },
              })
            : Promise.resolve([]),
          typeof this.prisma.attendanceExceptionRequest?.findMany === 'function'
            ? this.prisma.attendanceExceptionRequest.findMany({
                where: {
                  workDate: { gte: monthStartDb, lte: monthEndDb },
                  status: { in: ['PENDING', 'NEEDS_MORE_INFO'] },
                  employee: { deletedAt: null, ...employeeBranchWhere },
                },
                select: {
                  id: true,
                  employeeId: true,
                  workDate: true,
                  employee: { select: { employeeNo: true, fullName: true, joinDate: true } },
                },
              })
            : Promise.resolve([]),
        ]);
        return [...legacyPending, ...exceptionPending];
      })(),
      this.prisma.leaveRequest?.findMany
        ? this.prisma.leaveRequest.findMany({
            where: {
              status: { in: ['PENDING', 'NEEDS_MORE_INFO'] },
              startDate: { lte: monthEndDb },
              endDate: { gte: monthStartDb },
              employee: { deletedAt: null, ...employeeBranchWhere },
            },
            select: {
              id: true,
              employeeId: true,
              status: true,
              startDate: true,
              endDate: true,
              employee: { select: { employeeNo: true, fullName: true, joinDate: true } },
            },
          })
        : Promise.resolve([]),
      this.prisma.attendanceCorrectionRequest?.findMany
        ? this.prisma.attendanceCorrectionRequest.findMany({
            where: {
              status: { in: ['PENDING', 'NEEDS_MORE_INFO'] },
              workDate: { gte: monthStartDb, lte: monthEndDb },
              employee: { deletedAt: null, ...employeeBranchWhere },
            },
            select: {
              id: true,
              employeeId: true,
              status: true,
              workDate: true,
              employee: { select: { employeeNo: true, fullName: true, joinDate: true } },
            },
          })
        : Promise.resolve([]),
      this.prisma.salaryAdvance?.findMany
        ? this.prisma.salaryAdvance.findMany({
            where: {
              payrollMonth,
              status: 'ACTIVE',
              ...(scopedBranchIds !== null
                ? {
                    OR: [
                      { branchId: { in: scopedBranchIds } },
                      {
                        branchId: null,
                        employee: { primaryBranchId: { in: scopedBranchIds } },
                      },
                    ],
                  }
                : {}),
            },
            select: {
              id: true,
              employeeId: true,
              amount: true,
              employee: { select: { employeeNo: true, fullName: true } },
            },
          })
        : Promise.resolve([]),
      this.prisma.payrollSettings?.findUnique
        ? this.prisma.payrollSettings.findUnique({
            where: { id: 'default' },
            select: { maxSalaryAdvancePercent: true },
          })
        : Promise.resolve(null),
    ]);

    const periodStatus: PayrollPeriodStatus =
      payrollPeriod?.status === 'LOCKED' ? 'LOCKED' : 'OPEN';
    const timesheetPeriodStatus: 'NONE' | 'DRAFT' | 'REVIEW' | 'LOCKED' = timesheetPeriods.some(
      (p) => p.status === 'LOCKED',
    )
      ? 'LOCKED'
      : timesheetPeriods.some((p) => p.status === 'REVIEW')
        ? 'REVIEW'
        : timesheetPeriods.length > 0
          ? 'DRAFT'
          : 'NONE';

    const warnings: PreLockWarningGroup[] = [];

    // 1. Timesheet period not locked
    if (timesheetPeriodStatus !== 'LOCKED') {
      const detail =
        timesheetPeriodStatus === 'NONE'
          ? `Chưa tạo bảng công cho tháng ${this.formatMonthVn(payrollMonth)}`
          : `Bảng công tháng ${this.formatMonthVn(payrollMonth)} đang ở trạng thái ${timesheetPeriodStatus} (chưa khóa)`;
      warnings.push({
        code: 'TIMESHEET_NOT_LOCKED',
        severity: 'HIGH',
        title: 'Bảng công kỳ chưa khóa',
        message: detail,
        count: 1,
        items: [
          {
            employeeId: null,
            employeeCode: null,
            fullName: null,
            detail,
          },
        ],
      });
    }

    const preLockTimezone = await loadCompanyTimezone(this.prisma);
    const preLockTodayIso = isoDateInTimeZone(new Date(), preLockTimezone);

    // 2. Pending approval requests (attendance / leave / correction) — exclude pre-join, today, and future dates
    const pendingApprovalItems: PreLockWarningEmployeeItem[] = [];
    for (const row of pendingAttendances) {
      const workDateIso = this.isoDayFromDate(row.workDate);
      const joinDateIso = row.employee?.joinDate
        ? this.isoDayFromDate(row.employee.joinDate)
        : null;
      if (workDateIso >= preLockTodayIso || (joinDateIso && workDateIso < joinDateIso)) {
        continue;
      }
      pendingApprovalItems.push({
        employeeId: row.employeeId,
        employeeCode: row.employee?.employeeNo ?? null,
        fullName: row.employee?.fullName ?? null,
        detail: `Chấm công ngày ${workDateIso} đang chờ duyệt (PENDING)`,
      });
    }
    for (const row of pendingLeaves) {
      const startIso = this.isoDayFromDate(row.startDate);
      const endIso = this.isoDayFromDate(row.endDate);
      const joinDateIso = row.employee?.joinDate
        ? this.isoDayFromDate(row.employee.joinDate)
        : null;
      if (startIso >= preLockTodayIso || (joinDateIso && endIso < joinDateIso)) {
        continue;
      }
      pendingApprovalItems.push({
        employeeId: row.employeeId,
        employeeCode: row.employee?.employeeNo ?? null,
        fullName: row.employee?.fullName ?? null,
        detail: `Đơn nghỉ phép ${startIso} → ${endIso} (${row.status})`,
      });
    }
    for (const row of pendingCorrections) {
      const workDateIso = this.isoDayFromDate(row.workDate);
      const joinDateIso = row.employee?.joinDate
        ? this.isoDayFromDate(row.employee.joinDate)
        : null;
      if (workDateIso >= preLockTodayIso || (joinDateIso && workDateIso < joinDateIso)) {
        continue;
      }
      pendingApprovalItems.push({
        employeeId: row.employeeId,
        employeeCode: row.employee?.employeeNo ?? null,
        fullName: row.employee?.fullName ?? null,
        detail: `Đơn chỉnh công ngày ${workDateIso} (${row.status})`,
      });
    }
    if (pendingApprovalItems.length > 0) {
      warnings.push({
        code: 'PENDING_APPROVAL_REQUESTS',
        severity: 'HIGH',
        title: 'Còn đơn duyệt công / nghỉ phép / chỉnh công chưa xử lý',
        message: `Còn ${pendingApprovalItems.length} đơn đang chờ duyệt hoặc cần bổ sung thông tin trong tháng ${this.formatMonthVn(payrollMonth)}`,
        count: pendingApprovalItems.length,
        items: pendingApprovalItems,
      });
    }

    // 3. Active employees missing compensation profile (exclude future/today hires not yet started)
    const missingCompItems: PreLockWarningEmployeeItem[] = [];
    type ActiveEmpWarnRow = {
      id: string;
      employeeNo: string;
      fullName: string;
      employmentType: 'FULL_TIME' | 'PART_TIME';
      joinDate?: Date | null;
      compensations: Array<{
        id: string;
        hourlyRate: Prisma.Decimal | number;
        monthlySalary: Prisma.Decimal | number | null;
        hoursPerWorkUnit: Prisma.Decimal | number;
        seniorityAllowance: Prisma.Decimal | number;
        responsibilityAllowance: Prisma.Decimal | number;
      }>;
    };
    const typedActiveEmployees = activeEmployees as ActiveEmpWarnRow[];
    const empById = new Map<string, ActiveEmpWarnRow>(typedActiveEmployees.map((e) => [e.id, e]));
    for (const emp of typedActiveEmployees) {
      const joinDateIso = emp.joinDate ? this.isoDayFromDate(emp.joinDate) : null;
      if (joinDateIso && joinDateIso >= preLockTodayIso) {
        continue;
      }
      if (!emp.compensations || emp.compensations.length === 0) {
        missingCompItems.push({
          employeeId: emp.id,
          employeeCode: emp.employeeNo,
          fullName: emp.fullName,
          detail: `Thiếu hồ sơ lương có hiệu lực trong tháng ${this.formatMonthVn(payrollMonth)}`,
        });
      }
    }
    if (missingCompItems.length > 0) {
      warnings.push({
        code: 'MISSING_COMPENSATION',
        severity: 'HIGH',
        title: 'Nhân viên thiếu hồ sơ lương',
        message: `Có ${missingCompItems.length} nhân viên đang hoạt động chưa có hồ sơ lương có hiệu lực`,
        count: missingCompItems.length,
        items: missingCompItems,
      });
    }

    // 4. Negative netPay payslips
    const negativeItems: PreLockWarningEmployeeItem[] = [];
    const payslipByEmployee = new Map(payslips.map((p) => [p.employeeId, p]));
    for (const p of payslips) {
      const net = this.toNumber(p.netPay);
      if (net < 0) {
        negativeItems.push({
          employeeId: p.employeeId,
          employeeCode: p.employeeNoSnapshot,
          fullName: p.fullNameSnapshot,
          payslipId: p.id,
          detail: `Thực nhận âm (${this.formatVnd(net)}) — gợi ý chốt sang trạng thái Ghi nợ (DEBT)`,
        });
      }
    }
    if (negativeItems.length > 0) {
      warnings.push({
        code: 'NEGATIVE_NET_PAY',
        severity: 'MEDIUM',
        title: 'Phiếu lương có thực nhận âm',
        message: `Có ${negativeItems.length} phiếu lương có thực nhận âm cần xem xét ghi nợ sang kỳ sau`,
        count: negativeItems.length,
        items: negativeItems,
      });
    }

    // 5. Salary advance exceeds configured % or estimated salary
    const maxPercent =
      payrollSettings?.maxSalaryAdvancePercent !== undefined &&
      payrollSettings?.maxSalaryAdvancePercent !== null
        ? Number(payrollSettings.maxSalaryAdvancePercent)
        : 50;
    const advanceTotalsByEmployee = new Map<
      string,
      { total: number; employeeCode: string | null; fullName: string | null }
    >();
    for (const adv of activeAdvances) {
      const cur = advanceTotalsByEmployee.get(adv.employeeId) ?? {
        total: 0,
        employeeCode: adv.employee?.employeeNo ?? null,
        fullName: adv.employee?.fullName ?? null,
      };
      cur.total += Math.round(this.toNumber(adv.amount));
      advanceTotalsByEmployee.set(adv.employeeId, cur);
    }
    const monthDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const advanceLimitItems: PreLockWarningEmployeeItem[] = [];
    for (const [employeeId, info] of advanceTotalsByEmployee.entries()) {
      const slip = payslipByEmployee.get(employeeId);
      let estimatedSalary = slip
        ? Math.max(this.toNumber(slip.grossPay), this.toNumber(slip.salaryByWorkUnits))
        : 0;
      if (estimatedSalary <= 0) {
        const emp = empById.get(employeeId);
        const comp = emp?.compensations?.[0];
        if (comp) {
          const base =
            emp.employmentType === 'FULL_TIME' &&
            comp.monthlySalary !== null &&
            comp.monthlySalary !== undefined &&
            Number(comp.monthlySalary) > 0
              ? Number(comp.monthlySalary)
              : Number(comp.hourlyRate) * Number(comp.hoursPerWorkUnit) * monthDays;
          estimatedSalary = Math.round(
            base + Number(comp.seniorityAllowance) + Number(comp.responsibilityAllowance),
          );
        }
      }
      if (estimatedSalary > 0 && info.total > estimatedSalary) {
        advanceLimitItems.push({
          employeeId,
          employeeCode: info.employeeCode,
          fullName: info.fullName,
          payslipId: slip?.id ?? null,
          detail: `Tổng ứng lương ${this.formatVnd(info.total)} vượt lương tạm tính ${this.formatVnd(estimatedSalary)}`,
        });
      } else if (
        estimatedSalary > 0 &&
        maxPercent > 0 &&
        info.total > (estimatedSalary * maxPercent) / 100
      ) {
        const limitAmount = Math.round((estimatedSalary * maxPercent) / 100);
        advanceLimitItems.push({
          employeeId,
          employeeCode: info.employeeCode,
          fullName: info.fullName,
          payslipId: slip?.id ?? null,
          detail: `Tổng ứng lương ${this.formatVnd(info.total)} vượt hạn mức ${maxPercent}% (${this.formatVnd(limitAmount)})`,
        });
      }
    }
    if (advanceLimitItems.length > 0) {
      warnings.push({
        code: 'SALARY_ADVANCE_EXCEEDS_LIMIT',
        severity: 'MEDIUM',
        title: 'Ứng lương vượt hạn mức / lương tạm tính',
        message: `Có ${advanceLimitItems.length} nhân viên có tổng ứng lương vượt hạn mức quy định`,
        count: advanceLimitItems.length,
        items: advanceLimitItems,
      });
    }

    // 6. Unfinalized payslips (DRAFT / PENDING_CONFIRM / CONFIRMED)
    const unfinalizedItems: PreLockWarningEmployeeItem[] = [];
    for (const p of payslips) {
      if (p.status === 'DRAFT' || p.status === 'PENDING_CONFIRM' || p.status === 'CONFIRMED') {
        const label = PAYSLIP_STATUS_LABELS[p.status] ?? p.status;
        unfinalizedItems.push({
          employeeId: p.employeeId,
          employeeCode: p.employeeNoSnapshot,
          fullName: p.fullNameSnapshot,
          payslipId: p.id,
          detail: `Phiếu lương đang ở trạng thái ${label} (${p.status}), chưa chốt hoàn tất (Đã chi / Ghi nợ / Không thanh toán)`,
        });
      }
    }
    if (unfinalizedItems.length > 0) {
      warnings.push({
        code: 'UNFINALIZED_PAYSLIPS',
        severity: 'LOW',
        title: 'Còn phiếu lương chưa hoàn tất',
        message: `Còn ${unfinalizedItems.length} phiếu lương ở trạng thái Dự tính / Chờ xác nhận / Đã xác nhận`,
        count: unfinalizedItems.length,
        items: unfinalizedItems,
      });
    }

    const totalWarningCount = warnings.reduce((sum, g) => sum + g.count, 0);

    return {
      payrollMonth,
      year,
      month,
      branchId: query.branchId ?? null,
      periodStatus,
      timesheetPeriodStatus,
      hasWarnings: warnings.length > 0,
      totalWarningCount,
      warnings,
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
        ...DIRECTOR_CHECK_EMPLOYEE_SELECT,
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
    if (isDirectorEmployee(employee)) {
      throw new BadRequestException('Nhân sự chức vụ Giám đốc không thuộc đối tượng tính lương');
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
      const inManagedBranch = allowedBranchIds.some((id) => employeeBranchIds.has(id));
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

    if (
      record.status === 'DRAFT' &&
      (ensured.created || record.needsRecalc || !record.calculatedAt)
    ) {
      return this.recalculate(
        record.id,
        {
          reason: ensured.created
            ? 'Tính phiếu lương ngay sau khi khởi tạo'
            : 'Đồng bộ tính lại phiếu lương',
        },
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
    let record = await this.loadDetailOrThrow(id);
    this.assertCanRead(record, user);
    record = await this.maybeRefreshDraftTodayMissingPunch(record);
    return this.buildDetailResponse(record);
  }

  /** Doanh số Spa SAPO đã gửi cho phiếu này, kèm danh sách phiếu dịch vụ. */
  async getSpaRevenue(id: string, user: RequestUser) {
    const target = await this.loadDetailOrThrow(id);
    this.assertCanRead(target, user);
    const entries = await loadSpaLedger(this.prisma, target.payrollMonth, target.employeeId);
    return {
      total: entries.length ? entries.reduce((sum, e) => sum + e.salesAmount, 0) : null,
      tickets: entries.flatMap((e) => e.tickets),
    };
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
        actor: {
          select: {
            id: true,
            fullName: true,
            roles: {
              select: { role: { select: { code: true, name: true } } },
            },
          },
        },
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
    await this.reconcileSalaryAdvanceLineItems(
      existing.id,
      existing.employeeId,
      existing.payrollMonth,
    );
    await applySpaRevenue(this.prisma, existing.employeeId, existing.payrollMonth);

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
        throw new ConflictException('Phiếu lương đã thay đổi trạng thái, không thể tính lại');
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
    await this.assertPayslipEditable(existing, 'chỉnh sửa tay các khoản trên phiếu lương');

    const globalReason = (dto.reason ?? '').trim();
    if (globalReason.length < MIN_REASON_LENGTH) {
      throw new BadRequestException(`Lý do chỉnh sửa phải có ít nhất ${MIN_REASON_LENGTH} ký tự`);
    }

    if (!Array.isArray(dto.inputs) || dto.inputs.length === 0) {
      throw new BadRequestException('Cần truyền ít nhất 1 ô cần cập nhật trong inputs');
    }

    const normalizedEdits = this.validateAndNormalizeInputEdits(dto.inputs, globalReason);

    // Build merged overrides map (excluding legacy single-value rows for the 3 line-item fields)
    const overrideMap = new Map<string, PayslipEngineInputOverride>();
    for (const input of existing.inputs ?? []) {
      if (FIELD_KEY_TO_LINE_ITEM_TYPE[input.fieldKey as PayslipEditableField]) {
        continue;
      }
      overrideMap.set(input.fieldKey, {
        fieldKey: input.fieldKey,
        numericValue: input.numericValue !== null ? this.toNumber(input.numericValue) : null,
        textValue: input.textValue,
        source: input.source,
        reason: input.reason,
      });
    }

    let projectedLineItems: PayslipEngineLineItemInput[] = (existing.lineItems ?? []).map((item) =>
      this.toEngineLineItem(item),
    );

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
        projectedLineItems = projectedLineItems.filter((item) => item.type !== lineItemType);
        const roundedAmount =
          !edit.resetToAuto && edit.numericValue !== null ? Math.round(edit.numericValue) : 0;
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
    const lineItemOpByField = new Map(lineItemOps.map((op) => [op.fieldKey, op]));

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
        throw new ConflictException('Phiếu lương đã thay đổi trạng thái, không thể chỉnh sửa tay');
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
                edit.numericValue !== null ? new Prisma.Decimal(edit.numericValue) : null,
              textValue: edit.textValue,
              source: 'MANUAL',
              reason: edit.reason,
              updatedById: user.id,
            },
            update: {
              numericValue:
                edit.numericValue !== null ? new Prisma.Decimal(edit.numericValue) : null,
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
            note: edit.reason,
            changes: [
              {
                field: edit.fieldKey,
                label: PAYSLIP_EDITABLE_FIELD_LABELS[edit.fieldKey] ?? edit.fieldKey,
                before: beforeValue,
                after: afterValue,
              },
            ] as Prisma.InputJsonValue,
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
      sameTypeItems.length > 0 ? Math.max(...sameTypeItems.map((i) => i.sortOrder)) + 1 : 0;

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
          changes: [
            {
              field: fieldKey,
              label: typeLabel,
              before: beforeTotal,
              after: afterTotal,
            },
          ] as Prisma.InputJsonValue,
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
      throw new NotFoundException('Không tìm thấy dòng điều chỉnh trên phiếu lương này');
    }
    if (targetItem.salaryAdvanceId) {
      throw new BadRequestException(
        'Dòng tạm ứng này được đồng bộ tự động từ bản ghi Ứng lương; vui lòng cập nhật trực tiếp tại mục Ứng lương.',
      );
    }

    const effectiveType = dto.type ?? targetItem.type;
    const effectiveAmount = dto.amount !== undefined ? dto.amount : Number(targetItem.amount);
    const effectiveReason = dto.reason !== undefined ? dto.reason : targetItem.reason;
    const existingAdvanceIso = targetItem.advanceDate
      ? this.isoDayFromDate(targetItem.advanceDate)
      : null;
    const effectiveAdvanceDate =
      dto.advanceDate !== undefined ? dto.advanceDate : existingAdvanceIso;
    const effectiveSortOrder = dto.sortOrder !== undefined ? dto.sortOrder : targetItem.sortOrder;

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

    const projectedLineItems: PayslipEngineLineItemInput[] = existingItems.map((item) =>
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
        throw new NotFoundException('Không tìm thấy dòng điều chỉnh trên phiếu lương này');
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
          changes: [
            {
              field: afterFieldKey,
              label: typeLabel,
              before: beforeTotal,
              after: afterTotal,
            },
          ] as Prisma.InputJsonValue,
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
      throw new NotFoundException('Không tìm thấy dòng điều chỉnh trên phiếu lương này');
    }
    if (targetItem.salaryAdvanceId) {
      throw new BadRequestException(
        'Dòng tạm ứng này được đồng bộ tự động từ bản ghi Ứng lương; vui lòng hủy trực tiếp tại mục Ứng lương.',
      );
    }

    const fieldKey = LINE_ITEM_TYPE_TO_FIELD_KEY[targetItem.type];
    const typeLabel = PAYSLIP_LINE_ITEM_TYPE_LABELS[targetItem.type];
    const beforeTotal = this.toNumber(existing[fieldKey]);
    const beforeCount = existingItems.filter((item) => item.type === targetItem.type).length;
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
        throw new NotFoundException('Không tìm thấy dòng điều chỉnh trên phiếu lương này');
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
          changes: [
            {
              field: fieldKey,
              label: typeLabel,
              before: beforeTotal,
              after: afterTotal,
            },
          ] as Prisma.InputJsonValue,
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
        throw new BadRequestException(`Dòng thứ ${idx + 1} thiếu loại điều chỉnh hợp lệ (type)`);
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
    const preservedItems = existingItems.filter(
      (item) => Boolean(item.salaryAdvanceId) || (rootType ? item.type !== rootType : false),
    );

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

    const targetTypes: PayslipLineItemType[] = rootType ? [rootType] : [...PAYSLIP_LINE_ITEM_TYPES];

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
          ? { payslipId: existing.id, type: rootType, salaryAdvanceId: null }
          : { payslipId: existing.id, salaryAdvanceId: null },
      });

      for (const item of normalizedNewItems) {
        await tx.payslipLineItem.create({
          data: {
            payslipId: existing.id,
            type: item.type,
            amount: item.amount,
            reason: item.reason,
            advanceDate: item.advanceDateIso ? workDateFromIsoDate(item.advanceDateIso) : null,
            sortOrder: item.sortOrder,
            createdById: user.id,
            updatedById: user.id,
          },
        });
      }

      const historyTypes = typesToLog.length > 0 ? typesToLog : [targetTypes[0]];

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
            changes: [
              {
                field: fieldKey,
                label: typeLabel,
                before: beforeTotal,
                after: afterTotal,
              },
            ] as Prisma.InputJsonValue,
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
    await this.assertPayrollPeriodNotLocked(existing.payrollMonth, 'chốt phiếu lương');

    if (existing.status !== 'DRAFT') {
      throw new ConflictException(
        'Chỉ được xác nhận công khi phiếu lương đang ở trạng thái Dự tính (DRAFT)',
      );
    }

    await this.reconcileSalaryAdvanceLineItems(
      existing.id,
      existing.employeeId,
      existing.payrollMonth,
    );

    let freshResult: PayslipCalculationResult | null = null;
    const needsStaleDateRefresh =
      !existing.needsRecalc &&
      existing.calculatedAt !== null &&
      this.recordMayHaveStaleDateBounds(existing) &&
      (await this.hasStaleDraftDateBoundsAsync(existing));
    if (existing.needsRecalc || existing.calculatedAt === null || needsStaleDateRefresh) {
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
    const autoConfirmConfig = await this.loadAutoConfirmSettingsSafe();
    const autoConfirmDueAt = autoConfirmConfig.autoConfirmEnabled
      ? new Date(now.getTime() + autoConfirmConfig.autoConfirmDays * 86_400_000)
      : null;
    const finalNetPay = freshResult ? freshResult.netPay : this.toNumber(existing.netPay);
    const beforeAudit = this.extractAuditSummary(existing);
    const afterAudit = freshResult
      ? this.extractResultAuditSummary(freshResult, 'PENDING_CONFIRM')
      : { ...beforeAudit, status: 'PENDING_CONFIRM' as PayslipStatus };
    const confirmNote = dto?.note?.trim() || 'Xác nhận công và chốt số liệu phiếu lương';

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
          autoConfirmDueAt,
          autoConfirmed: false,
          lastConfirmReminderAt: null,
          confirmReminderCount: 0,
          needsRecalc: false,
          dirtySince: null,
          recalcLockedAt: null,
          recalcError: null,
          recalcUpdatedAt: now,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException('Phiếu lương không còn ở trạng thái Dự tính (DRAFT)');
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
          note: confirmNote,
          changes: [
            {
              field: 'status',
              label: 'Trạng thái',
              before: 'DRAFT',
              after: 'PENDING_CONFIRM',
            },
          ] as Prisma.InputJsonValue,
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

    const dueHint = autoConfirmDueAt
      ? ` Phiếu sẽ tự động xác nhận sau ${autoConfirmConfig.autoConfirmDays} ngày nếu bạn không phản hồi.`
      : '';
    await this.notifyOwnerEmployee(existing, {
      type: 'PAYSLIP_CONFIRMED',
      eventKey: 'PAYSLIP_PUBLISHED',
      preserveCallerWhenDefault: true,
      templateVars: {
        employeeName: existing.fullNameSnapshot,
        payrollMonth: this.formatMonthVn(existing.payrollMonth),
        idLabel: existing.idLabel,
        netPay: this.formatVnd(finalNetPay),
      },
      title: `Phiếu lương tháng ${this.formatMonthVn(existing.payrollMonth)} đang chờ xác nhận`,
      body: `Phiếu lương ${existing.idLabel} kỳ ${this.formatMonthVn(existing.payrollMonth)} đã được chốt và chuyển sang Chờ xác nhận. Vui lòng kiểm tra và xác nhận phiếu lương.${dueHint}`,
      data: {
        payslipId: existing.id,
        idLabel: existing.idLabel,
        payrollMonth: existing.payrollMonth,
        status: 'PENDING_CONFIRM',
        autoConfirmDueAt: autoConfirmDueAt?.toISOString() ?? null,
        autoConfirmDays: autoConfirmConfig.autoConfirmDays,
        actionUrl: this.employeePayslipActionUrl(existing.employeeId, existing.id),
      },
    });

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  /**
   * Batch confirm DRAFT payslips (`DRAFT -> PENDING_CONFIRM`).
   * Accepts either explicit `payslipIds` (1..200) or `payrollMonth` (+ optional `branchId`).
   * Returns confirmed IDs, skipped items with reasons, and pre-lock warnings for the month.
   */
  async confirmBatch(
    dto: ConfirmBatchPayslipsDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<ConfirmBatchPayslipsResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.CONFIRM);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException('Không có quyền chốt hàng loạt phiếu lương');
    }

    let targets: Array<{
      id: string;
      employeeNoSnapshot: string;
      fullNameSnapshot: string;
      payrollMonth: string;
      status: PayslipStatus;
      branchId: string | null;
      employeeId: string;
      employee?: { primaryBranchId: string | null } | null;
    }> = [];

    if (Array.isArray(dto?.payslipIds) && dto.payslipIds.length > 0) {
      const uniqueIds = [...new Set(dto.payslipIds.map((id) => id.trim()).filter(Boolean))];
      targets = await this.prisma.payslip.findMany({
        where: { id: { in: uniqueIds } },
        select: {
          id: true,
          employeeNoSnapshot: true,
          fullNameSnapshot: true,
          payrollMonth: true,
          status: true,
          branchId: true,
          employeeId: true,
          employee: { select: { primaryBranchId: true } },
        },
      });
      for (const target of targets) {
        this.assertCanWrite(target, user, PAYSLIP_PERMISSIONS.CONFIRM);
      }
    } else if (dto?.payrollMonth) {
      if (!PAYROLL_MONTH_PATTERN.test(dto.payrollMonth)) {
        throw new BadRequestException('payrollMonth phải có định dạng YYYY-MM');
      }
      const filterResult = this.buildListWhere(
        {
          payrollMonth: dto.payrollMonth,
          branchId: dto.branchId,
          status: 'DRAFT',
        },
        user,
        scope,
      );
      if (!filterResult.empty) {
        targets = await this.prisma.payslip.findMany({
          where: filterResult.where,
          orderBy: [{ employeeNoSnapshot: 'asc' }],
          take: 200,
          select: {
            id: true,
            employeeNoSnapshot: true,
            fullNameSnapshot: true,
            payrollMonth: true,
            status: true,
            branchId: true,
            employeeId: true,
            employee: { select: { primaryBranchId: true } },
          },
        });
      }
    } else {
      throw new BadRequestException(
        'Cần truyền payslipIds hoặc payrollMonth để chốt phiếu hàng loạt',
      );
    }

    const months = [...new Set(targets.map((t) => t.payrollMonth))];
    for (const m of months) {
      await this.assertPayrollPeriodNotLocked(m, 'chốt phiếu lương hàng loạt');
    }

    const confirmedIds: string[] = [];
    const skipped: ConfirmBatchSkippedItem[] = [];

    for (const target of targets) {
      if (target.status !== 'DRAFT') {
        skipped.push({
          payslipId: target.id,
          employeeNo: target.employeeNoSnapshot,
          fullName: target.fullNameSnapshot,
          reason: `Phiếu đang ở trạng thái ${PAYSLIP_STATUS_LABELS[target.status] ?? target.status}`,
        });
        continue;
      }
      try {
        await this.confirm(target.id, { note: dto.note }, user, ctx);
        confirmedIds.push(target.id);
      } catch (error) {
        skipped.push({
          payslipId: target.id,
          employeeNo: target.employeeNoSnapshot,
          fullName: target.fullNameSnapshot,
          reason: error instanceof Error ? error.message : 'Không thể chốt phiếu lương',
        });
      }
    }

    const singleMonth = dto.payrollMonth ?? (months.length === 1 ? months[0] : null);
    const preLockWarnings = singleMonth
      ? await this.getPreLockWarnings({ payrollMonth: singleMonth, branchId: dto.branchId }, user)
      : null;

    return {
      confirmedIds,
      confirmedCount: confirmedIds.length,
      skippedCount: skipped.length,
      skipped,
      preLockWarnings,
    };
  }

  /**
   * Employee self-confirm OR Manager/HR/Admin on-behalf confirm (`PENDING_CONFIRM -> CONFIRMED`).
   * - Self-confirm: `user.employeeId === record.employeeId`, `confirmedOnBehalf = false`, reason optional.
   * - On-behalf confirm: requires `payslip:confirm` (`ALL | BRANCH` matching branch),
   *   `reason` MANDATORY (>= 3 chars), sets `confirmedOnBehalf = true`.
   */
  async employeeConfirm(
    id: string,
    dto: EmployeeConfirmPayslipDto | undefined,
    user: RequestUser,
    ctx: AuditContext,
    options?: { selfOnly?: boolean },
  ): Promise<PayslipDetailResponse> {
    const existing = await this.loadDetailOrThrow(id);
    await this.assertPayrollPeriodNotLocked(existing.payrollMonth, 'xác nhận phiếu lương');

    const isOwner = Boolean(user.employeeId && existing.employeeId === user.employeeId);
    const selfOnly = options?.selfOnly === true;

    let isOnBehalf = false;
    if (selfOnly) {
      const readScope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
      if (readScope === 'NONE' || !isOwner) {
        throw new ForbiddenException('Chỉ được xác nhận phiếu lương của chính mình');
      }
      isOnBehalf = false;
    } else if (isOwner && dto?.onBehalf !== true) {
      const readScope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
      if (readScope === 'NONE') {
        throw new ForbiddenException('Không có quyền xác nhận phiếu lương');
      }
      isOnBehalf = false;
    } else {
      this.assertCanWrite(existing, user, PAYSLIP_PERMISSIONS.CONFIRM);
      isOnBehalf = true;
    }

    if (existing.status !== 'PENDING_CONFIRM') {
      throw new ConflictException(
        'Chỉ được xác nhận khi phiếu lương đang ở trạng thái Chờ xác nhận (PENDING_CONFIRM)',
      );
    }

    const rawReason = (dto?.reason ?? dto?.note ?? '').trim();
    if (isOnBehalf && rawReason.length < MIN_REASON_LENGTH) {
      throw new BadRequestException(
        `Quản lý xác nhận phiếu lương thay nhân viên bắt buộc phải nhập lý do (tối thiểu ${MIN_REASON_LENGTH} ký tự)`,
      );
    }

    const now = new Date();
    const confirmReason =
      rawReason.length > 0 ? rawReason : isOnBehalf ? null : 'Nhân viên xác nhận phiếu lương';
    const beforeAudit = this.extractAuditSummary(existing);
    const afterAudit = {
      ...beforeAudit,
      status: 'CONFIRMED' as PayslipStatus,
      confirmedAt: now.toISOString(),
      confirmedOnBehalf: isOnBehalf,
      confirmReason,
    };

    const changes: PayslipHistoryChangeItem[] = [
      {
        field: 'status',
        label: 'Trạng thái',
        before: 'PENDING_CONFIRM',
        after: 'CONFIRMED',
      },
      {
        field: 'confirmedOnBehalf',
        label: 'Xác nhận thay',
        before: Boolean(existing.confirmedOnBehalf),
        after: isOnBehalf,
      },
    ];
    if (confirmReason) {
      changes.push({
        field: 'confirmReason',
        label: 'Lý do xác nhận',
        before: existing.confirmReason ?? null,
        after: confirmReason,
      });
    }

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payslip.updateMany({
        where: { id: existing.id, status: 'PENDING_CONFIRM' },
        data: {
          status: 'CONFIRMED',
          confirmedAt: now,
          confirmedById: user.id,
          confirmedOnBehalf: isOnBehalf,
          confirmReason,
          autoConfirmed: false,
          autoConfirmDueAt: null,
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
          action: 'EMPLOYEE_CONFIRMED',
          fromStatus: 'PENDING_CONFIRM',
          toStatus: 'CONFIRMED',
          isOnBehalf,
          beforeValue: beforeAudit as Prisma.InputJsonValue,
          afterValue: afterAudit as Prisma.InputJsonValue,
          reason: confirmReason,
          note: confirmReason,
          changes: changes as unknown as Prisma.InputJsonValue,
          metadata: {
            confirmedOnBehalf: isOnBehalf,
            confirmedAt: now.toISOString(),
          } as Prisma.InputJsonValue,
          actorId: user.id,
        },
      });
    });

    await this.audit.record({
      action: 'APPROVE',
      entity: 'Payslip',
      entityId: existing.id,
      before: beforeAudit,
      after: afterAudit,
      ctx,
    });

    if (isOnBehalf) {
      await this.notifyOwnerEmployee(existing, {
        type: 'PAYSLIP_EMPLOYEE_CONFIRMED',
        title: `Phiếu lương tháng ${this.formatMonthVn(existing.payrollMonth)} đã được xác nhận thay`,
        body: `Quản lý đã xác nhận phiếu lương ${existing.idLabel} kỳ ${this.formatMonthVn(existing.payrollMonth)} thay bạn. Lý do: ${confirmReason}`,
        data: {
          payslipId: existing.id,
          idLabel: existing.idLabel,
          payrollMonth: existing.payrollMonth,
          status: 'CONFIRMED',
          confirmedOnBehalf: true,
          actionUrl: this.employeePayslipActionUrl(existing.employeeId, existing.id),
        },
      });
    }

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  /**
   * Employee or Manager submits feedback/dispute on a PENDING_CONFIRM payslip (`PENDING_CONFIRM -> DRAFT`).
   * Mandatory `reason` (>= 3 chars); unlocks payslip back to DRAFT for manager review/edit.
   */
  async submitFeedback(
    id: string,
    dto: PayslipFeedbackDto,
    user: RequestUser,
    ctx: AuditContext,
    options?: { selfOnly?: boolean },
  ): Promise<PayslipDetailResponse> {
    const existing = await this.loadDetailOrThrow(id);
    await this.assertPayrollPeriodNotLocked(existing.payrollMonth, 'gửi phản hồi phiếu lương');

    const isOwner = Boolean(user.employeeId && existing.employeeId === user.employeeId);
    const selfOnly = options?.selfOnly === true;
    if (selfOnly) {
      const readScope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
      if (readScope === 'NONE' || !isOwner) {
        throw new ForbiddenException('Chỉ được gửi phản hồi cho phiếu lương của chính mình');
      }
    } else if (!isOwner) {
      const updateScope = permissionScope(user, PAYSLIP_PERMISSIONS.UPDATE);
      const confirmScope = permissionScope(user, PAYSLIP_PERMISSIONS.CONFIRM);
      if (
        (updateScope === 'NONE' || updateScope === 'SELF') &&
        (confirmScope === 'NONE' || confirmScope === 'SELF')
      ) {
        throw new ForbiddenException('Không có quyền gửi phản hồi phiếu lương này');
      }
      if (updateScope !== 'ALL' && confirmScope !== 'ALL') {
        this.assertWithinManagedBranch(existing, user, 'gửi phản hồi');
      }
    } else {
      const readScope = permissionScope(user, PAYSLIP_PERMISSIONS.READ);
      if (readScope === 'NONE') {
        throw new ForbiddenException('Không có quyền gửi phản hồi phiếu lương');
      }
    }

    if (existing.status !== 'PENDING_CONFIRM') {
      throw new ConflictException(
        'Chỉ được gửi phản hồi khi phiếu lương đang ở trạng thái Chờ xác nhận (PENDING_CONFIRM)',
      );
    }

    const reason = (dto?.reason ?? '').trim();
    if (reason.length < MIN_REASON_LENGTH) {
      throw new BadRequestException(`Nội dung phản hồi phải có ít nhất ${MIN_REASON_LENGTH} ký tự`);
    }

    const now = new Date();
    const beforeAudit = this.extractAuditSummary(existing);
    const afterAudit = {
      ...beforeAudit,
      status: 'DRAFT' as PayslipStatus,
      feedbackNote: reason,
    };
    const changes: PayslipHistoryChangeItem[] = [
      {
        field: 'status',
        label: 'Trạng thái',
        before: 'PENDING_CONFIRM',
        after: 'DRAFT',
      },
      {
        field: 'feedbackNote',
        label: 'Nội dung phản hồi',
        before: existing.feedbackNote ?? null,
        after: reason,
      },
    ];

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payslip.updateMany({
        where: { id: existing.id, status: 'PENDING_CONFIRM' },
        data: {
          status: 'DRAFT',
          timesheetConfirmedAt: null,
          timesheetConfirmedById: null,
          autoConfirmDueAt: null,
          autoConfirmed: false,
          feedbackAt: now,
          feedbackById: user.id,
          feedbackNote: reason,
          needsRecalc: true,
          dirtySince: now,
          recalcUpdatedAt: now,
          recalcLockedAt: null,
          recalcError: null,
          recalcVersion: { increment: 1 },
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
          action: 'FEEDBACK',
          fromStatus: 'PENDING_CONFIRM',
          toStatus: 'DRAFT',
          beforeValue: beforeAudit as Prisma.InputJsonValue,
          afterValue: afterAudit as Prisma.InputJsonValue,
          reason,
          note: reason,
          changes: changes as unknown as Prisma.InputJsonValue,
          metadata: {
            byEmployee: isOwner,
            feedbackAt: now.toISOString(),
          } as Prisma.InputJsonValue,
          actorId: user.id,
        },
      });
    });

    await this.disputes?.syncFromLegacyFeedback({
      payslipId: existing.id,
      employeeId: existing.employeeId,
      actorId: user.id,
      isOwner,
      reason,
      now,
    });

    await this.syncNextMonthDraftPreviousBalance({
      employeeId: existing.employeeId,
      payrollMonth: existing.payrollMonth,
      newStatus: 'DRAFT',
      netPay: this.toNumber(existing.netPay),
      paidAmount: null,
      reason: 'payslip:feedback-clear-carryover',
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

    // Notify manager who confirmed timesheet if different from actor
    if (
      this.notifications &&
      existing.timesheetConfirmedById &&
      existing.timesheetConfirmedById !== user.id
    ) {
      try {
        await this.notifications.notifyUser(existing.timesheetConfirmedById, {
          type: 'PAYSLIP_FEEDBACK',
          title: `Phản hồi phiếu lương ${existing.idLabel}`,
          body: `${existing.fullNameSnapshot} đã gửi phản hồi phiếu lương tháng ${this.formatMonthVn(existing.payrollMonth)}: ${reason}`,
          data: {
            payslipId: existing.id,
            idLabel: existing.idLabel,
            payrollMonth: existing.payrollMonth,
            status: 'DRAFT',
            feedbackNote: reason,
            actionUrl: `/dashboard/bang-luong?payslipId=${existing.id}`,
          },
        });
      } catch (error) {
        this.logger.warn(
          `Failed to notify manager on payslip feedback ${existing.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  /**
   * Records full or partial salary payment (`CONFIRMED -> PAID` or partial `CONFIRMED -> DEBT`).
   * - Allowed: ONLY admin & hr (`ALL` scope for `payslip:pay`). Manager & employee -> 403.
   * - Requires `status === 'CONFIRMED'`, `netPay > 0`, and valid `paymentMethod` (`CASH | BANK_TRANSFER`).
   * - Full payment (`paidAmount === netPay` or omitted): closes as `PAID`, `remainingDebtAmount = 0`, `isPartialPayment = false`.
   * - Partial payment (`0 < paidAmount < netPay`): closes as `DEBT`, `remainingDebtAmount = netPay - paidAmount`,
   *   `isPartialPayment = true`, and carries over `+remainingDebtAmount` to next month's `previousDebt`.
   */
  async markPaid(
    id: string,
    dto: PayPayslipDto | undefined,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDetailResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.PAY);
    if (scope !== 'ALL') {
      throw new ForbiddenException('Chỉ Admin hoặc Nhân sự (HR) mới có quyền ghi nhận chi lương');
    }

    const existing = await this.loadDetailOrThrow(id);
    await this.assertPayrollPeriodNotLocked(existing.payrollMonth, 'ghi nhận chi lương');

    if (existing.status !== 'CONFIRMED') {
      throw new ConflictException(
        'Chỉ được ghi nhận chi lương khi phiếu đã ở trạng thái Đã xác nhận (CONFIRMED)',
      );
    }

    const paymentMethod = dto?.paymentMethod;
    if (paymentMethod !== 'CASH' && paymentMethod !== 'BANK_TRANSFER') {
      throw new BadRequestException(
        'Hình thức chi trả (paymentMethod) là bắt buộc và phải là CASH hoặc BANK_TRANSFER',
      );
    }

    const netPay = this.toNumber(existing.netPay);
    if (netPay <= 0) {
      throw new BadRequestException(
        'Phiếu lương có thực nhận <= 0; vui lòng dùng thao tác Ghi nợ (DEBT) hoặc Không thanh toán (NOT_PAID)',
      );
    }

    const resolvedPaidAmount =
      dto?.paidAmount !== undefined && dto?.paidAmount !== null
        ? normalizeSignedAmount(dto.paidAmount)
        : netPay;
    if (!Number.isFinite(resolvedPaidAmount) || resolvedPaidAmount <= 0) {
      throw new BadRequestException(
        'Số tiền chi trả (paidAmount) phải lớn hơn 0; nếu chưa chi được vui lòng dùng thao tác Ghi nợ',
      );
    }
    if (resolvedPaidAmount > netPay) {
      throw new BadRequestException(
        `Số tiền chi trả (${this.formatVnd(resolvedPaidAmount)}) không được vượt quá lương thực nhận (${this.formatVnd(netPay)})`,
      );
    }

    const resolvedPaidAt = dto?.paidAt ? new Date(dto.paidAt) : new Date();
    if (Number.isNaN(resolvedPaidAt.getTime())) {
      throw new BadRequestException('paidAt không đúng định dạng thời gian hợp lệ');
    }

    const isPartialPayment = resolvedPaidAmount < netPay;
    const toStatus: PayslipStatus = isPartialPayment ? 'DEBT' : 'PAID';
    const remainingDebtAmount = isPartialPayment
      ? normalizeSignedAmount(netPay - resolvedPaidAmount)
      : 0;
    const historyAction: PayslipHistoryAction = isPartialPayment ? 'PARTIAL_PAID' : 'PAID';
    const payNote =
      dto?.note?.trim() ||
      (isPartialPayment
        ? `Chi một phần (${PAYMENT_METHOD_LABELS[paymentMethod]}): ${this.formatVnd(resolvedPaidAmount)}, còn lại ${this.formatVnd(remainingDebtAmount)} chuyển nợ sang kỳ sau`
        : `Ghi nhận đã chi lương (${PAYMENT_METHOD_LABELS[paymentMethod]})`);

    const nextMonthCarryover = computePreviousPeriodCarryover({
      status: toStatus,
      netPay,
      paidAmount: resolvedPaidAmount,
    });
    const beforeAudit = this.extractAuditSummary(existing);
    const afterAudit = {
      ...beforeAudit,
      status: toStatus,
      paidAmount: resolvedPaidAmount,
      remainingDebtAmount,
      isPartialPayment,
      paymentMethod,
      paidAt: resolvedPaidAt.toISOString(),
    };
    const changes: PayslipHistoryChangeItem[] = [
      { field: 'status', label: 'Trạng thái', before: 'CONFIRMED', after: toStatus },
      {
        field: 'paidAmount',
        label: 'Số tiền đã chi',
        before: existing.paidAmount !== null ? this.toNumber(existing.paidAmount) : null,
        after: resolvedPaidAmount,
      },
      {
        field: 'paymentMethod',
        label: 'Hình thức chi trả',
        before: existing.paymentMethod ?? null,
        after: paymentMethod,
      },
      {
        field: 'remainingDebtAmount',
        label: 'Còn nợ chuyển kỳ sau',
        before: this.toNumber(existing.remainingDebtAmount),
        after: remainingDebtAmount,
      },
    ];

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payslip.updateMany({
        where: { id: existing.id, status: 'CONFIRMED' },
        data: {
          status: toStatus,
          paidAmount: new Prisma.Decimal(resolvedPaidAmount),
          remainingDebtAmount: new Prisma.Decimal(remainingDebtAmount),
          isPartialPayment,
          paymentMethod,
          paymentNote: dto?.note?.trim() || null,
          paidAt: resolvedPaidAt,
          paidById: user.id,
          ...(isPartialPayment
            ? {
                debtMarkedAt: resolvedPaidAt,
                debtMarkedById: user.id,
                debtNote: payNote,
              }
            : {
                debtMarkedAt: null,
                debtMarkedById: null,
                debtNote: null,
              }),
        },
      });
      if (updated.count === 0) {
        throw new ConflictException('Phiếu lương không còn ở trạng thái Đã xác nhận (CONFIRMED)');
      }

      await tx.payslipHistory.create({
        data: {
          payslipId: existing.id,
          action: historyAction,
          fromStatus: 'CONFIRMED',
          toStatus,
          paidAmount: new Prisma.Decimal(resolvedPaidAmount),
          beforeValue: beforeAudit as Prisma.InputJsonValue,
          afterValue: afterAudit as Prisma.InputJsonValue,
          reason: payNote,
          note: dto?.note?.trim() || null,
          changes: changes as unknown as Prisma.InputJsonValue,
          metadata: {
            paymentMethod,
            isPartialPayment,
            remainingDebtAmount,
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
      newStatus: toStatus,
      netPay,
      paidAmount: resolvedPaidAmount,
      reason: isPartialPayment ? 'payslip:partial-paid-carryover' : 'payslip:paid-carryover',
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
      type: isPartialPayment ? 'PAYSLIP_PARTIAL_PAID' : 'PAYSLIP_PAID',
      title: isPartialPayment
        ? `Đã chi một phần lương tháng ${this.formatMonthVn(existing.payrollMonth)}`
        : `Đã chi trả lương tháng ${this.formatMonthVn(existing.payrollMonth)}`,
      body: isPartialPayment
        ? `Phiếu lương ${existing.idLabel} đã được chi trước ${this.formatVnd(resolvedPaidAmount)}; phần còn lại ${this.formatVnd(remainingDebtAmount)} chuyển sang kỳ sau.`
        : `Phiếu lương ${existing.idLabel} kỳ ${this.formatMonthVn(existing.payrollMonth)} đã được ghi nhận đã chi đủ ${this.formatVnd(resolvedPaidAmount)}.`,
      data: {
        payslipId: existing.id,
        idLabel: existing.idLabel,
        payrollMonth: existing.payrollMonth,
        status: toStatus,
        paidAmount: resolvedPaidAmount,
        remainingDebtAmount,
        isPartialPayment,
        paymentMethod,
        paidAt: resolvedPaidAt.toISOString(),
        actionUrl: this.employeePayslipActionUrl(existing.employeeId, existing.id),
      },
    });

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  /**
   * Marks a payslip as DEBT (`PENDING_CONFIRM | CONFIRMED -> DEBT`):
   * - When `netPay <= 0` (from `PENDING_CONFIRM` or `CONFIRMED`): closes as `DEBT`,
   *   `paidAmount = 0`, `remainingDebtAmount = netPay` (signed <= 0 matching `previousDebt` convention).
   * - When `netPay > 0` (from `CONFIRMED`): supports `paidAmount = 0` (full unpaid carry-over `+netPay`)
   *   or `0 < paidAmount < netPay` (partial payment, requires `paymentMethod`, `isPartialPayment = true`).
   */
  async markDebt(
    id: string,
    dto: MarkDebtPayslipDto | undefined,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDetailResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.PAY);
    if (scope !== 'ALL') {
      throw new ForbiddenException(
        'Chỉ Admin hoặc Nhân sự (HR) mới có quyền chốt ghi nợ phiếu lương',
      );
    }

    const existing = await this.loadDetailOrThrow(id);
    await this.assertPayrollPeriodNotLocked(existing.payrollMonth, 'chốt ghi nợ phiếu lương');

    const netPay = this.toNumber(existing.netPay);
    const fromStatus = existing.status;

    if (netPay <= 0) {
      if (fromStatus !== 'PENDING_CONFIRM' && fromStatus !== 'CONFIRMED') {
        throw new ConflictException(
          'Phiếu lương thực nhận <= 0 chỉ được chốt Ghi nợ từ trạng thái Chờ xác nhận hoặc Đã xác nhận',
        );
      }
    } else {
      if (fromStatus !== 'CONFIRMED') {
        throw new ConflictException(
          'Phiếu lương thực nhận dương chỉ được chuyển Ghi nợ / Chi một phần từ trạng thái Đã xác nhận (CONFIRMED)',
        );
      }
    }

    const resolvedPaidAmount =
      dto?.paidAmount !== undefined && dto?.paidAmount !== null
        ? normalizeSignedAmount(dto.paidAmount)
        : 0;
    if (!Number.isFinite(resolvedPaidAmount) || resolvedPaidAmount < 0) {
      throw new BadRequestException('paidAmount phải là số không âm hợp lệ');
    }

    if (netPay <= 0 && resolvedPaidAmount > 0) {
      throw new BadRequestException(
        'Phiếu lương có thực nhận <= 0 không thể có số tiền chi trả > 0',
      );
    }
    if (netPay > 0 && resolvedPaidAmount >= netPay) {
      throw new BadRequestException(
        'Số tiền chi trả bằng hoặc vượt lương thực nhận; vui lòng dùng thao tác Đã chi (PAID)',
      );
    }

    const isPartialPayment = netPay > 0 && resolvedPaidAmount > 0;
    let paymentMethod: PaymentMethod | null = null;
    if (isPartialPayment) {
      if (dto?.paymentMethod !== 'CASH' && dto?.paymentMethod !== 'BANK_TRANSFER') {
        throw new BadRequestException(
          'Khi chi một phần (paidAmount > 0), bắt buộc chọn hình thức chi trả CASH hoặc BANK_TRANSFER',
        );
      }
      paymentMethod = dto.paymentMethod;
    }

    const resolvedAt = dto?.paidAt ? new Date(dto.paidAt) : new Date();
    if (Number.isNaN(resolvedAt.getTime())) {
      throw new BadRequestException('paidAt không đúng định dạng thời gian hợp lệ');
    }

    const remainingDebtAmount = normalizeSignedAmount(netPay - resolvedPaidAmount);
    const rawNote = (dto?.note ?? dto?.reason ?? '').trim();
    const debtNote =
      rawNote ||
      (isPartialPayment
        ? `Chi một phần ${this.formatVnd(resolvedPaidAmount)}, còn lại ${this.formatVnd(remainingDebtAmount)} chuyển nợ sang kỳ sau`
        : netPay <= 0
          ? `Chốt ghi nợ lương âm (${this.formatVnd(netPay)}) sang kỳ sau`
          : `Chưa chi lương, chuyển dư ${this.formatVnd(remainingDebtAmount)} sang kỳ sau`);

    const historyAction: PayslipHistoryAction = isPartialPayment ? 'PARTIAL_PAID' : 'MARKED_DEBT';
    const beforeAudit = this.extractAuditSummary(existing);
    const afterAudit = {
      ...beforeAudit,
      status: 'DEBT' as PayslipStatus,
      paidAmount: resolvedPaidAmount,
      remainingDebtAmount,
      isPartialPayment,
      paymentMethod,
      debtNote,
    };
    const changes: PayslipHistoryChangeItem[] = [
      { field: 'status', label: 'Trạng thái', before: fromStatus, after: 'DEBT' },
      {
        field: 'paidAmount',
        label: 'Số tiền đã chi',
        before: existing.paidAmount !== null ? this.toNumber(existing.paidAmount) : null,
        after: resolvedPaidAmount,
      },
      {
        field: 'remainingDebtAmount',
        label: 'Công nợ chuyển kỳ sau',
        before: this.toNumber(existing.remainingDebtAmount),
        after: remainingDebtAmount,
      },
    ];
    if (paymentMethod) {
      changes.push({
        field: 'paymentMethod',
        label: 'Hình thức chi trả',
        before: existing.paymentMethod ?? null,
        after: paymentMethod,
      });
    }

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payslip.updateMany({
        where: { id: existing.id, status: fromStatus },
        data: {
          status: 'DEBT',
          paidAmount: new Prisma.Decimal(resolvedPaidAmount),
          remainingDebtAmount: new Prisma.Decimal(remainingDebtAmount),
          isPartialPayment,
          paymentMethod,
          paymentNote: isPartialPayment ? rawNote || null : null,
          paidAt: isPartialPayment ? resolvedAt : null,
          paidById: isPartialPayment ? user.id : null,
          debtMarkedAt: resolvedAt,
          debtMarkedById: user.id,
          debtNote,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Trạng thái phiếu lương đã thay đổi đồng thời, vui lòng tải lại',
        );
      }

      await tx.payslipHistory.create({
        data: {
          payslipId: existing.id,
          action: historyAction,
          fromStatus,
          toStatus: 'DEBT',
          paidAmount: new Prisma.Decimal(resolvedPaidAmount),
          beforeValue: beforeAudit as Prisma.InputJsonValue,
          afterValue: afterAudit as Prisma.InputJsonValue,
          reason: debtNote,
          note: rawNote || null,
          changes: changes as unknown as Prisma.InputJsonValue,
          metadata: {
            isPartialPayment,
            paymentMethod,
            remainingDebtAmount,
            nextMonthCarryover: remainingDebtAmount,
          } as Prisma.InputJsonValue,
          actorId: user.id,
        },
      });
    });

    await this.syncNextMonthDraftPreviousBalance({
      employeeId: existing.employeeId,
      payrollMonth: existing.payrollMonth,
      newStatus: 'DEBT',
      netPay,
      paidAmount: resolvedPaidAmount,
      reason: isPartialPayment ? 'payslip:partial-paid-carryover' : 'payslip:debt-carryover',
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
      type: 'PAYSLIP_DEBT',
      title: `Phiếu lương tháng ${this.formatMonthVn(existing.payrollMonth)} chuyển Ghi nợ`,
      body: `Phiếu lương ${existing.idLabel} kỳ ${this.formatMonthVn(existing.payrollMonth)}: ${debtNote}.`,
      data: {
        payslipId: existing.id,
        idLabel: existing.idLabel,
        payrollMonth: existing.payrollMonth,
        status: 'DEBT',
        paidAmount: resolvedPaidAmount,
        remainingDebtAmount,
        isPartialPayment,
        actionUrl: this.employeePayslipActionUrl(existing.employeeId, existing.id),
      },
    });

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  /**
   * Marks a payslip as NOT_PAID (`DRAFT | PENDING_CONFIRM | CONFIRMED -> NOT_PAID`).
   * - Mandatory `reason` (>= 3 chars).
   * - `paidAmount = 0`, `remainingDebtAmount = 0`, `isPartialPayment = false`.
   * - Creates NO carry-over debt to next month (clears any existing AUTO carry-over in next month's DRAFT).
   */
  async markNotPaid(
    id: string,
    dto: MarkNotPaidPayslipDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDetailResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.PAY);
    if (scope !== 'ALL') {
      throw new ForbiddenException(
        'Chỉ Admin hoặc Nhân sự (HR) mới có quyền đánh dấu Không thanh toán phiếu lương',
      );
    }

    const reason = (dto?.reason ?? '').trim();
    if (reason.length < MIN_REASON_LENGTH) {
      throw new BadRequestException(
        `Lý do không thanh toán phải có ít nhất ${MIN_REASON_LENGTH} ký tự`,
      );
    }

    const existing = await this.loadDetailOrThrow(id);
    await this.assertPayrollPeriodNotLocked(
      existing.payrollMonth,
      'đánh dấu không thanh toán phiếu lương',
    );

    const fromStatus = existing.status;
    if (fromStatus !== 'DRAFT' && fromStatus !== 'PENDING_CONFIRM' && fromStatus !== 'CONFIRMED') {
      throw new ConflictException(
        `Không thể chuyển Không thanh toán từ trạng thái ${PAYSLIP_STATUS_LABELS[fromStatus] ?? fromStatus} (${fromStatus})`,
      );
    }

    const now = new Date();
    const beforeAudit = this.extractAuditSummary(existing);
    const afterAudit = {
      ...beforeAudit,
      status: 'NOT_PAID' as PayslipStatus,
      paidAmount: 0,
      remainingDebtAmount: 0,
      notPaidReason: reason,
    };
    const changes: PayslipHistoryChangeItem[] = [
      { field: 'status', label: 'Trạng thái', before: fromStatus, after: 'NOT_PAID' },
      {
        field: 'notPaidReason',
        label: 'Lý do không thanh toán',
        before: existing.notPaidReason ?? null,
        after: reason,
      },
      {
        field: 'remainingDebtAmount',
        label: 'Công nợ chuyển kỳ sau',
        before: this.toNumber(existing.remainingDebtAmount),
        after: 0,
      },
    ];

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payslip.updateMany({
        where: { id: existing.id, status: fromStatus },
        data: {
          status: 'NOT_PAID',
          paidAmount: new Prisma.Decimal(0),
          remainingDebtAmount: new Prisma.Decimal(0),
          isPartialPayment: false,
          paymentMethod: null,
          paymentNote: null,
          paidAt: null,
          paidById: null,
          debtMarkedAt: null,
          debtMarkedById: null,
          debtNote: null,
          notPaidAt: now,
          notPaidById: user.id,
          notPaidReason: reason,
          needsRecalc: false,
          dirtySince: null,
          recalcLockedAt: null,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'Trạng thái phiếu lương đã thay đổi đồng thời, vui lòng tải lại',
        );
      }

      await tx.payslipHistory.create({
        data: {
          payslipId: existing.id,
          action: 'MARKED_NOT_PAID',
          fromStatus,
          toStatus: 'NOT_PAID',
          paidAmount: new Prisma.Decimal(0),
          beforeValue: beforeAudit as Prisma.InputJsonValue,
          afterValue: afterAudit as Prisma.InputJsonValue,
          reason,
          note: reason,
          changes: changes as unknown as Prisma.InputJsonValue,
          metadata: {
            notPaidAt: now.toISOString(),
            nextMonthCarryover: 0,
          } as Prisma.InputJsonValue,
          actorId: user.id,
        },
      });
    });

    await this.syncNextMonthDraftPreviousBalance({
      employeeId: existing.employeeId,
      payrollMonth: existing.payrollMonth,
      newStatus: 'NOT_PAID',
      netPay: this.toNumber(existing.netPay),
      paidAmount: 0,
      reason: 'payslip:not-paid-clear-carryover',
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

    await this.notifyOwnerEmployee(existing, {
      type: 'PAYSLIP_NOT_PAID',
      title: `Phiếu lương tháng ${this.formatMonthVn(existing.payrollMonth)} — Không thanh toán`,
      body: `Phiếu lương ${existing.idLabel} kỳ ${this.formatMonthVn(existing.payrollMonth)} đã được đóng ở trạng thái Không thanh toán. Lý do: ${reason}`,
      data: {
        payslipId: existing.id,
        idLabel: existing.idLabel,
        payrollMonth: existing.payrollMonth,
        status: 'NOT_PAID',
        notPaidReason: reason,
        actionUrl: this.employeePayslipActionUrl(existing.employeeId, existing.id),
      },
    });

    const refreshed = await this.loadDetailOrThrow(existing.id);
    return this.buildDetailResponse(refreshed);
  }

  /**
   * Reopens a finalized or pending payslip with mandatory reason.
   * - `PENDING_CONFIRM | CONFIRMED`: Admin & HR (`payslip:reopen` ALL).
   * - `PAID | DEBT | NOT_PAID`: ONLY Admin (`isSuperAdmin` or admin role with ALL scope). HR -> 403.
   * - Checks payroll period is NOT LOCKED.
   * - Safety check: blocks reopening if next month's payslip is already finalized (non-DRAFT)
   *   and depended on carry-over balance from this payslip.
   * - Default target status is `DRAFT` (`needsRecalc = true`).
   */
  async reopen(
    id: string,
    dto: ReopenPayslipDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayslipDetailResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.REOPEN);
    if (scope !== 'ALL') {
      throw new ForbiddenException('Chỉ Admin hoặc Nhân sự (HR) mới có quyền mở lại phiếu lương');
    }

    const reason = (dto?.reason ?? '').trim();
    if (reason.length < MIN_REASON_LENGTH) {
      throw new BadRequestException(
        `Lý do mở lại phiếu phải có ít nhất ${MIN_REASON_LENGTH} ký tự`,
      );
    }

    const existing = await this.loadDetailOrThrow(id);
    await this.assertPayrollPeriodNotLocked(existing.payrollMonth, 'mở lại phiếu lương');

    if (existing.status === 'DRAFT') {
      throw new ConflictException(
        'Phiếu lương đang ở trạng thái Dự tính (DRAFT), không cần mở lại',
      );
    }

    const isClosedFinalStatus =
      existing.status === 'PAID' || existing.status === 'DEBT' || existing.status === 'NOT_PAID';
    if (isClosedFinalStatus && !this.isAdminForPaidReopen(user)) {
      throw new ForbiddenException(
        `Chỉ Admin mới có quyền mở lại phiếu lương đã đóng ở trạng thái ${PAYSLIP_STATUS_LABELS[existing.status]} (${existing.status})`,
      );
    }

    // Safety check: block reopening if next month's payslip is already finalized on carry-over from this payslip
    const nextMonth = this.getNextPayrollMonth(existing.payrollMonth);
    const nextPayslip = await this.prisma.payslip.findUnique({
      where: {
        employeeId_payrollMonth: {
          employeeId: existing.employeeId,
          payrollMonth: nextMonth,
        },
      },
      select: {
        id: true,
        status: true,
        previousDebt: true,
        inputs: {
          where: { fieldKey: 'previousDebt' },
          select: { source: true },
        },
      },
    });
    const currentCarryover = computePreviousPeriodCarryover({
      status: existing.status,
      netPay: existing.netPay,
      paidAmount: existing.paidAmount,
    });
    if (nextPayslip && nextPayslip.status !== 'DRAFT') {
      const nextHasManualOverride = (nextPayslip.inputs ?? []).some(
        (i) => i.source === 'MANUAL' || i.source === 'API',
      );
      const nextPrevDebt = this.toNumber(nextPayslip.previousDebt);
      if (currentCarryover !== 0 || (!nextHasManualOverride && nextPrevDebt !== 0)) {
        const nextStatusLabel = PAYSLIP_STATUS_LABELS[nextPayslip.status] ?? nextPayslip.status;
        throw new ConflictException(
          `Không thể mở lại phiếu lương tháng ${this.formatMonthVn(existing.payrollMonth)} vì phiếu lương tháng kế tiếp (${this.formatMonthVn(nextMonth)}) đã chốt (${nextStatusLabel}) dựa trên công nợ kỳ trước mang sang. Vui lòng mở lại phiếu lương tháng ${this.formatMonthVn(nextMonth)} trước.`,
        );
      }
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
    } else if (fromStatus === 'CONFIRMED') {
      if (
        dto.targetStatus &&
        dto.targetStatus !== 'DRAFT' &&
        dto.targetStatus !== 'PENDING_CONFIRM'
      ) {
        throw new BadRequestException(
          'Mở lại phiếu từ Đã xác nhận chỉ hỗ trợ chuyển về DRAFT hoặc PENDING_CONFIRM',
        );
      }
      toStatus = dto.targetStatus ?? 'DRAFT';
    } else {
      toStatus = dto.targetStatus ?? 'DRAFT';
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
    const changes: PayslipHistoryChangeItem[] = [
      { field: 'status', label: 'Trạng thái', before: fromStatus, after: toStatus },
      {
        field: 'reopenReason',
        label: 'Lý do mở lại',
        before: existing.reopenReason ?? null,
        after: reason,
      },
    ];

    await this.prisma.$transaction(async (tx) => {
      const updateData: Prisma.PayslipUncheckedUpdateManyInput = {
        status: toStatus,
        reopenedAt: now,
        reopenedById: user.id,
        reopenReason: reason,
      };

      if (isClosedFinalStatus) {
        updateData.paidAt = null;
        updateData.paidById = null;
        updateData.paidAmount = null;
        updateData.paymentMethod = null;
        updateData.paymentNote = null;
        updateData.remainingDebtAmount = new Prisma.Decimal(0);
        updateData.isPartialPayment = false;
        updateData.debtMarkedAt = null;
        updateData.debtMarkedById = null;
        updateData.debtNote = null;
        updateData.notPaidAt = null;
        updateData.notPaidById = null;
        updateData.notPaidReason = null;
      }

      if (toStatus === 'PENDING_CONFIRM' || movingToDraft) {
        updateData.confirmedAt = null;
        updateData.confirmedById = null;
        updateData.confirmedOnBehalf = false;
        updateData.confirmReason = null;
        updateData.autoConfirmed = false;
      }

      if (movingToDraft) {
        updateData.timesheetConfirmedAt = null;
        updateData.timesheetConfirmedById = null;
        updateData.autoConfirmDueAt = null;
        updateData.lastConfirmReminderAt = null;
        updateData.confirmReminderCount = 0;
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
          note: reason,
          changes: changes as unknown as Prisma.InputJsonValue,
          metadata: {
            previousPaidAmount:
              existing.paidAmount !== null ? this.toNumber(existing.paidAmount) : null,
            previousRemainingDebtAmount: this.toNumber(existing.remainingDebtAmount),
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

  private assertCanWrite(target: PayslipScopeTarget, user: RequestUser, permission: string): void {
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
    const targetBranchId = target.branchId ?? target.employee?.primaryBranchId ?? null;
    if (!targetBranchId || !allowedBranchIds.includes(targetBranchId)) {
      throw new ForbiddenException(`Không có quyền ${verb} phiếu lương ngoài chi nhánh quản lý`);
    }
  }

  private resolveManagedBranchIds(user: RequestUser, payrollMonth: string): string[] {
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

    const andConditions: Prisma.PayslipWhereInput[] = [
      { employee: buildExcludeDirectorEmployeeWhere() },
    ];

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
          throw new ForbiddenException('Không có quyền xem phiếu lương ngoài chi nhánh quản lý');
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
        AND: [{ warnings: { not: Prisma.AnyNull } }, { NOT: { warnings: { equals: [] } } }],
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

  private buildListOrderBy(query: PayslipFilterQueryDto): Prisma.PayslipOrderByWithRelationInput[] {
    const sortBy: PayslipListSortBy = query.sortBy ?? 'employeeNo';
    const sortOrder: Prisma.SortOrder = query.sortOrder ?? 'asc';

    const primaryMap: Record<PayslipListSortBy, Prisma.PayslipOrderByWithRelationInput> = {
      employeeNo: { employeeNoSnapshot: sortOrder },
      fullName: { fullNameSnapshot: sortOrder },
      netPay: { netPay: sortOrder },
      grossPay: { grossPay: sortOrder },
      actualWorkUnits: { actualWorkUnits: sortOrder },
      status: { status: sortOrder },
      updatedAt: { updatedAt: sortOrder },
      payrollMonth: { payrollMonth: sortOrder },
    };

    const orderBy: Prisma.PayslipOrderByWithRelationInput[] = [primaryMap[sortBy]];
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
      confirmedCount: 0,
      paidCount: 0,
      debtCount: 0,
      notPaidCount: 0,
      byStatus: {
        DRAFT: 0,
        PENDING_CONFIRM: 0,
        CONFIRMED: 0,
        PAID: 0,
        DEBT: 0,
        NOT_PAID: 0,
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
      totalRemainingDebtAmount: 0,
    };
  }

  private computeListSummary(rows: PayslipSummaryRow[]): PayslipListSummary {
    const summary = this.emptyListSummary();
    summary.totalCount = rows.length;

    for (const row of rows) {
      if (row.status === 'DRAFT') summary.draftCount += 1;
      else if (row.status === 'PENDING_CONFIRM') summary.pendingConfirmCount += 1;
      else if (row.status === 'CONFIRMED') summary.confirmedCount += 1;
      else if (row.status === 'PAID') summary.paidCount += 1;
      else if (row.status === 'DEBT') summary.debtCount += 1;
      else if (row.status === 'NOT_PAID') summary.notPaidCount += 1;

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
      summary.totalRemainingDebtAmount += this.toNumber(row.remainingDebtAmount);
    }

    summary.byStatus = {
      DRAFT: summary.draftCount,
      PENDING_CONFIRM: summary.pendingConfirmCount,
      CONFIRMED: summary.confirmedCount,
      PAID: summary.paidCount,
      DEBT: summary.debtCount,
      NOT_PAID: summary.notPaidCount,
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
    summary.totalRemainingDebtAmount = this.round2(summary.totalRemainingDebtAmount);

    return summary;
  }

  private resolveEmployeeDateBounds(
    employee?: {
      joinDate?: Date | null;
      exitDate?: Date | null;
      terminatedAt?: Date | null;
    } | null,
  ): { joinDateIso: string | null; exitDateIso: string | null } {
    const joinDateIso = employee?.joinDate ? this.isoDayFromDate(employee.joinDate) : null;
    const rawExit = employee?.exitDate ?? employee?.terminatedAt ?? null;
    const exitDateIso = rawExit ? this.isoDayFromDate(rawExit) : null;
    return { joinDateIso, exitDateIso };
  }

  private isExcludedFaultDateIso(
    dateIso: string,
    todayIso: string | undefined,
    joinDateIso: string | null,
    exitDateIso: string | null,
  ): boolean {
    if (joinDateIso && dateIso < joinDateIso) return true;
    if (exitDateIso && dateIso > exitDateIso) return true;
    if (todayIso && dateIso >= todayIso) return true;
    return false;
  }

  private hasOutOfWindowDraftWarnings(
    rawWarnings: unknown,
    todayIso: string | undefined,
    employee?: {
      joinDate?: Date | null;
      exitDate?: Date | null;
      terminatedAt?: Date | null;
    } | null,
  ): boolean {
    const { joinDateIso, exitDateIso } = this.resolveEmployeeDateBounds(employee);
    const parsed = this.parseJsonArray<PayslipWarning>(rawWarnings);
    return parsed.some(
      (w) =>
        Array.isArray(w.dates) &&
        w.dates.some((d) => this.isExcludedFaultDateIso(d, todayIso, joinDateIso, exitDateIso)),
    );
  }

  private recordMayHaveStaleDateBounds(record: PayslipDetailRecord): boolean {
    const warnings = this.parseJsonArray<PayslipWarning>(record.warnings);
    if (warnings.some((w) => Array.isArray(w.dates) && w.dates.length > 0)) {
      return true;
    }
    const bonusDetail = this.parseAttendanceDetail(record.attendanceBonusDetail);
    if ((bonusDetail?.missedScheduledWeekendDates?.length ?? 0) > 0) {
      return true;
    }
    const breakdown = this.parseJsonArray<PayslipDailyBreakdownItem>(record.dailyBreakdown);
    return breakdown.some(
      (day) =>
        day.latePenalty > 0 ||
        (day.earlyLeavePenalty ?? 0) > 0 ||
        day.missingPunchPenalty > 0 ||
        day.missingPunch ||
        day.missedScheduledWeekend ||
        day.hasPendingAttendance,
    );
  }

  private hasStaleDraftDateBounds(record: PayslipDetailRecord, todayIso: string): boolean {
    const { joinDateIso, exitDateIso } = this.resolveEmployeeDateBounds(record.employee);
    const isExcluded = (dateIso: string) =>
      this.isExcludedFaultDateIso(dateIso, todayIso, joinDateIso, exitDateIso);

    const warnings = this.parseJsonArray<PayslipWarning>(record.warnings);
    if (warnings.some((w) => Array.isArray(w.dates) && w.dates.some(isExcluded))) {
      return true;
    }

    const bonusDetail = this.parseAttendanceDetail(record.attendanceBonusDetail);
    if (bonusDetail?.missedScheduledWeekendDates?.some(isExcluded)) {
      return true;
    }

    const breakdown = this.parseJsonArray<PayslipDailyBreakdownItem>(record.dailyBreakdown);
    return breakdown.some(
      (day) =>
        isExcluded(day.date) &&
        (day.latePenalty > 0 ||
          (day.earlyLeavePenalty ?? 0) > 0 ||
          day.missingPunchPenalty > 0 ||
          day.missingPunch ||
          day.missedScheduledWeekend ||
          day.hasPendingAttendance),
    );
  }

  private async hasStaleDraftDateBoundsAsync(record: PayslipDetailRecord): Promise<boolean> {
    const companyTimezone = await loadCompanyTimezone(this.prisma);
    const todayIso = isoDateInTimeZone(new Date(), companyTimezone);
    return this.hasStaleDraftDateBounds(record, todayIso);
  }

  private stripOutOfWindowDraftWarnings(
    warnings: PayslipWarning[],
    todayIso: string | undefined,
    employee?: {
      joinDate?: Date | null;
      exitDate?: Date | null;
      terminatedAt?: Date | null;
    } | null,
  ): PayslipWarning[] {
    const { joinDateIso, exitDateIso } = this.resolveEmployeeDateBounds(employee);
    let changed = false;
    const filtered: PayslipWarning[] = [];
    for (const warning of warnings) {
      if (
        (warning.code === 'MISSING_PUNCH' ||
          warning.code === 'MISSING_COMPENSATION' ||
          warning.code === 'PENDING_ATTENDANCE') &&
        Array.isArray(warning.dates)
      ) {
        const remainingDates = warning.dates.filter(
          (d) => !this.isExcludedFaultDateIso(d, todayIso, joinDateIso, exitDateIso),
        );
        if (remainingDates.length !== warning.dates.length) {
          changed = true;
          if (remainingDates.length > 0) {
            const message =
              warning.code === 'MISSING_COMPENSATION'
                ? `Thiếu hồ sơ lương có hiệu lực ở ${remainingDates.length} ngày trong tháng`
                : warning.code === 'PENDING_ATTENDANCE'
                  ? `Còn ${remainingDates.length} ngày chấm công đang chờ duyệt (chưa tính vào công)`
                  : `Phát hiện ${remainingDates.length} ngày quên chấm công`;
            filtered.push({
              ...warning,
              dates: remainingDates,
              count: remainingDates.length,
              message,
            });
          }
          continue;
        }
      }
      filtered.push(warning);
    }
    return changed ? filtered : warnings;
  }

  private async maybeRefreshDraftTodayMissingPunch(
    record: PayslipDetailRecord,
  ): Promise<PayslipDetailRecord> {
    if (record.status !== 'DRAFT' || !this.recordMayHaveStaleDateBounds(record)) {
      return record;
    }
    const companyTimezone = await loadCompanyTimezone(this.prisma);
    const todayIso = isoDateInTimeZone(new Date(), companyTimezone);
    if (!this.hasStaleDraftDateBounds(record, todayIso)) {
      return record;
    }
    try {
      const result = await this.engine.calculateForEmployeeMonth(
        record.employeeId,
        record.payrollMonth,
        { payslipId: record.id },
      );
      const now = new Date();
      const computedData = this.buildComputedUpdateData(result, now, {
        syncNote: false,
      });
      if (this.prisma.payslip?.updateMany) {
        const updated = await this.prisma.payslip.updateMany({
          where: { id: record.id, status: 'DRAFT' },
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
        if (updated.count > 0) {
          return this.loadDetailOrThrow(record.id);
        }
      }
    } catch (error) {
      this.logger.warn(
        `Auto-refresh stale draft payslip date bounds failed for payslip ${record.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return record;
  }

  private serializeListItem(row: PayslipListRow, todayIso?: string): PayslipListItem {
    const compensationSnapshot = this.parseCompensationSnapshot(row.compensationSnapshot);
    const segments: PayslipSalarySegment[] = compensationSnapshot?.segments ?? [];
    const rawWarnings = this.parseJsonArray<PayslipWarning>(row.warnings);
    const warnings =
      row.status === 'DRAFT'
        ? this.stripOutOfWindowDraftWarnings(rawWarnings, todayIso, row.employee)
        : rawWarnings;
    const grossPay = this.toNumber(row.grossPay);
    const fieldSources = this.computeFieldSources(row.inputs ?? [], row.lineItems ?? []);
    const manualReasons = this.computeManualReasons(row.inputs ?? [], row.lineItems ?? []);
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
      positionTitle: row.employee?.position?.title ?? row.employee?.jobTitle ?? null,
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
      socialInsuranceEmployerAmount: this.toNumber(row.socialInsuranceEmployerAmount),
      otherDeduction: this.toNumber(row.otherDeduction),
      advanceDeduction: this.toNumber(row.advanceDeduction),
      previousDebt: this.toNumber(row.previousDebt),
      previousBalance: this.toNumber(row.previousDebt),
      totalDeductions: this.toNumber(row.totalDeductions),

      netPay: this.toNumber(row.netPay),
      paidAmount: row.paidAmount !== null ? this.toNumber(row.paidAmount) : null,
      remainingDebtAmount: this.toNumber(row.remainingDebtAmount),
      isPartialPayment: this.computeIsPartialPayment(row),
      paymentMethod: row.paymentMethod ?? null,
      paymentNote: row.paymentNote ?? null,
      confirmedAt: row.confirmedAt?.toISOString() ?? null,
      confirmedOnBehalf: Boolean(row.confirmedOnBehalf),
      confirmReason: row.confirmReason ?? null,
      autoConfirmDueAt: row.autoConfirmDueAt?.toISOString() ?? null,
      autoConfirmed: Boolean(row.autoConfirmed),
      disputeStatus: row.disputeStatus ?? null,
      notPaidReason: row.notPaidReason ?? null,
      debtNote: row.debtNote ?? null,
      feedbackNote: row.feedbackNote ?? null,
      note: row.note,

      warnings,
      hasWarning: warnings.length > 0,
      fieldSources,
      manualReasons,
      latestHistory: latestHistoryRow ? this.serializeHistory(latestHistoryRow) : null,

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
    const hasAdminRole = (user.roles ?? []).some((role) => role.toLowerCase() === 'admin');
    return hasAdminRole && permissionScope(user, PAYSLIP_PERMISSIONS.REOPEN) === 'ALL';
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
    const companyInfo = preloadedCompanyInfo ?? (await this.loadPayslipCompanyInfo());
    const rewardPenalties =
      preloadedRewardPenalties ??
      (await this.loadApprovedRewardPenalties(
        record.employeeId,
        record.payrollMonth,
        companyInfo.timezone,
      ));

    const compensationSnapshot = this.parseCompensationSnapshot(record.compensationSnapshot);
    const segments: PayslipSalarySegment[] = compensationSnapshot?.segments ?? [];
    const dailyBreakdown = this.parseJsonArray<PayslipDailyBreakdownItem>(record.dailyBreakdown);
    const warnings = this.parseJsonArray<PayslipWarning>(record.warnings);
    const attendanceDetail = this.parseAttendanceDetail(record.attendanceBonusDetail);
    const rawLineItems = record.lineItems ?? [];
    const { lineItems, otherBonusItems, otherPenaltyItems, salaryAdvanceItems } =
      this.serializeLineItems(rawLineItems);
    const fieldSources = this.computeFieldSources(record.inputs ?? [], rawLineItems);
    const manualReasons = this.computeManualReasons(record.inputs ?? [], rawLineItems);
    const grossPay = this.toNumber(record.grossPay);

    const inputs: PayslipInputItem[] = record.inputs.map((input) => ({
      id: input.id,
      fieldKey: input.fieldKey,
      numericValue: input.numericValue !== null ? this.toNumber(input.numericValue) : null,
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
    const [disputes, personalAdvanceSummary, periodStatus] = await Promise.all([
      this.loadPayslipDisputesSafe(record.id),
      this.loadPersonalAdvanceSummarySafe(record.employeeId),
      this.loadPayrollPeriodStatusSafe(record.payrollMonth),
    ]);
    const empBank = record.employee as
      | { salaryBankName?: string | null; salaryBankAccount?: string | null }
      | null
      | undefined;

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
      positionTitle: record.employee?.position?.title ?? record.employee?.jobTitle ?? null,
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
      socialInsuranceEmployerAmount: this.toNumber(record.socialInsuranceEmployerAmount),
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
      paidAmount: record.paidAmount !== null ? this.toNumber(record.paidAmount) : null,
      remainingDebtAmount: this.toNumber(record.remainingDebtAmount),
      isPartialPayment: this.computeIsPartialPayment(record),
      paymentMethod: record.paymentMethod ?? null,
      paymentNote: record.paymentNote ?? null,
      note: record.note,

      fieldSources,
      manualReasons,

      calculatedAt: record.calculatedAt?.toISOString() ?? null,
      timesheetConfirmedAt: record.timesheetConfirmedAt?.toISOString() ?? null,
      timesheetConfirmedById: record.timesheetConfirmedById,
      timesheetConfirmedByName: record.timesheetConfirmedBy?.fullName ?? null,
      confirmedAt: record.confirmedAt?.toISOString() ?? null,
      confirmedById: record.confirmedById ?? null,
      confirmedByName: record.confirmedBy?.fullName ?? null,
      confirmedOnBehalf: Boolean(record.confirmedOnBehalf),
      confirmReason: record.confirmReason ?? null,
      autoConfirmDueAt:
        (record as { autoConfirmDueAt?: Date | null }).autoConfirmDueAt?.toISOString() ?? null,
      autoConfirmed: Boolean((record as { autoConfirmed?: boolean }).autoConfirmed),
      lastConfirmReminderAt:
        (record as { lastConfirmReminderAt?: Date | null }).lastConfirmReminderAt?.toISOString() ??
        null,
      confirmReminderCount: Number(
        (record as { confirmReminderCount?: number }).confirmReminderCount ?? 0,
      ),
      disputeStatus:
        (record as { disputeStatus?: PayslipDetailResponse['disputeStatus'] }).disputeStatus ??
        null,
      paidAt: record.paidAt?.toISOString() ?? null,
      paidById: record.paidById,
      paidByName: record.paidBy?.fullName ?? null,
      debtMarkedAt: record.debtMarkedAt?.toISOString() ?? null,
      debtMarkedById: record.debtMarkedById ?? null,
      debtMarkedByName: record.debtMarkedBy?.fullName ?? null,
      debtNote: record.debtNote ?? null,
      notPaidAt: record.notPaidAt?.toISOString() ?? null,
      notPaidById: record.notPaidById ?? null,
      notPaidByName: record.notPaidBy?.fullName ?? null,
      notPaidReason: record.notPaidReason ?? null,
      feedbackAt: record.feedbackAt?.toISOString() ?? null,
      feedbackById: record.feedbackById ?? null,
      feedbackByName: record.feedbackBy?.fullName ?? null,
      feedbackNote: record.feedbackNote ?? null,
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
      disputes,
      bankInfo: {
        bankName: empBank?.salaryBankName ?? null,
        bankAccount: empBank?.salaryBankAccount ?? null,
      },
      personalAdvanceSummary,
      periodStatus,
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
        categoryLabel: REWARD_PENALTY_TYPE_LABELS[effectiveType] ?? effectiveType,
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
    const actorWithRoles = row.actor as
      | {
          id: string;
          fullName: string;
          roles?: Array<{ role?: { code?: string; name?: string } | null }>;
        }
      | null
      | undefined;
    const actorRole =
      actorWithRoles?.roles
        ?.map((r) => r.role?.name || r.role?.code || '')
        .filter(Boolean)
        .join(', ') || null;
    const rawChanges = (row as { changes?: unknown }).changes;
    const changes = Array.isArray(rawChanges) ? (rawChanges as PayslipHistoryChangeItem[]) : null;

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
      isOnBehalf: Boolean((row as { isOnBehalf?: boolean }).isOnBehalf),
      reason: row.reason,
      note: (row as { note?: string | null }).note ?? null,
      changes,
      metadata: row.metadata ?? null,
      actorId: row.actorId,
      actorName: row.actor?.fullName ?? null,
      actorRole,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private buildHistoryLabel(row: {
    action: PayslipHistoryAction;
    fieldKey: string | null;
    toStatus: PayslipStatus | null;
    isOnBehalf?: boolean;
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
          PAYSLIP_LINE_ITEM_TYPE_LABELS[meta.lineItemType as PayslipLineItemType] ??
          meta.lineItemType;
        if (meta.lineItemAction === 'ADD') return `Thêm dòng ${typeLabel}`;
        if (meta.lineItemAction === 'UPDATE') return `Sửa dòng ${typeLabel}`;
        if (meta.lineItemAction === 'DELETE') return `Xóa dòng ${typeLabel}`;
        if (meta.lineItemAction === 'REPLACE') return `Cập nhật danh sách ${typeLabel}`;
      }
      const fieldLabel =
        PAYSLIP_EDITABLE_FIELD_LABELS[row.fieldKey as PayslipEditableField] ?? row.fieldKey;
      const isReset = meta?.resetToAuto === true;
      return isReset ? `Khôi phục tự động ${fieldLabel}` : `Sửa tay ${fieldLabel}`;
    }
    if (row.action === 'EMPLOYEE_CONFIRMED') {
      return row.isOnBehalf
        ? 'Quản lý xác nhận phiếu thay nhân viên'
        : 'Nhân viên xác nhận phiếu lương';
    }
    if (row.action === 'REOPENED') {
      if (row.toStatus === 'DRAFT') return 'Mở lại về Dự tính';
      if (row.toStatus === 'PENDING_CONFIRM') return 'Mở lại về Chờ xác nhận';
      if (row.toStatus === 'CONFIRMED') return 'Mở lại về Đã xác nhận';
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
        throw new BadRequestException(`Trường "${item.fieldKey}" bị trùng lặp trong cùng yêu cầu`);
      }
      seen.add(item.fieldKey);

      const itemReason = item.reason !== undefined ? item.reason.trim() : globalReason;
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
          throw new BadRequestException(`Ghi chú không được vượt quá ${MAX_NOTE_LENGTH} ký tự`);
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
        if (numeric < -MAX_SIGNED_PREVIOUS_BALANCE || numeric > MAX_SIGNED_PREVIOUS_BALANCE) {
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
    const { employeeId, payrollMonth, newStatus, netPay, paidAmount, reason, actorId } = params;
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
        nextPayslip.previousDebt !== undefined && nextPayslip.previousDebt !== null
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
        const autoReason = buildCarryoverAutoReason(carriedBalance, payrollMonth);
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
        const recalculated = await this.engine.calculateForEmployeeMonth(employeeId, nextMonth, {
          payslipId: nextPayslip.id,
        });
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
            nextPayslip.previousDebt !== undefined && nextPayslip.previousDebt !== null
              ? this.toNumber(nextPayslip.previousDebt)
              : 0;
          const beforeNet =
            nextPayslip.netPay !== undefined && nextPayslip.netPay !== null
              ? this.toNumber(nextPayslip.netPay)
              : 0;
          const beforeDeductions =
            nextPayslip.totalDeductions !== undefined && nextPayslip.totalDeductions !== null
              ? this.toNumber(nextPayslip.totalDeductions)
              : 0;

          if (
            syncedSynchronously &&
            this.prisma.payslipHistory?.create &&
            (beforePrev !== recalculated.previousDebt || beforeNet !== recalculated.netPay)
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
      eventKey?: string;
      templateVars?: Record<string, string | number | null | undefined>;
      preserveCallerWhenDefault?: boolean;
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
      responsibilityAllowance: new Prisma.Decimal(result.responsibilityAllowance),
      totalBaseSalary: new Prisma.Decimal(result.totalBaseSalary),
      salaryByWorkUnits: new Prisma.Decimal(result.salaryByWorkUnits),

      attendanceBonus: new Prisma.Decimal(result.attendanceBonus),
      attendanceBonusDetail: result.attendanceBonusDetail as unknown as Prisma.InputJsonValue,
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
      workCompensationPenalty: new Prisma.Decimal(result.workCompensationPenalty),
      socialInsuranceApplies: result.socialInsuranceApplies,
      socialInsuranceSalary: new Prisma.Decimal(result.socialInsuranceSalary),
      socialInsuranceRate: new Prisma.Decimal(result.socialInsuranceRate),
      socialInsuranceDeduction: new Prisma.Decimal(result.socialInsuranceDeduction),
      socialInsuranceEmployerAmount: new Prisma.Decimal(result.socialInsuranceEmployerAmount ?? 0),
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

      compensationSnapshot: result.compensationSnapshot as unknown as Prisma.InputJsonValue,
      dailyBreakdown: result.dailyBreakdown as unknown as Prisma.InputJsonValue,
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
      const statusLabel = PAYSLIP_STATUS_LABELS[payslip.status] ?? payslip.status;
      throw new ConflictException(
        `Không thể ${actionLabel} vì phiếu lương đang ở trạng thái ${statusLabel} (${payslip.status}); chỉ được thao tác khi phiếu ở trạng thái Dự tính (DRAFT).`,
      );
    }

    await this.assertPayrollPeriodNotLocked(payslip.payrollMonth, actionLabel);

    if (await this.isTimesheetPeriodLocked(payslip.payrollMonth)) {
      throw new ConflictException(
        `Kỳ chấm công tháng ${this.formatMonthVn(payslip.payrollMonth)} đang ở trạng thái Đã khóa (LOCKED); không thể ${actionLabel}.`,
      );
    }
  }

  private async assertPayrollPeriodNotLocked(
    payrollMonth: string,
    actionLabel: string,
  ): Promise<void> {
    if (!this.prisma.payrollPeriod?.findUnique) {
      return;
    }
    const period = await this.prisma.payrollPeriod.findUnique({
      where: { payrollMonth },
      select: { status: true },
    });
    if (period?.status === 'LOCKED') {
      throw new ConflictException(
        `Kỳ lương tháng ${this.formatMonthVn(payrollMonth)} đang ở trạng thái Đã khóa (LOCKED); không thể ${actionLabel}.`,
      );
    }
  }

  /**
   * Idempotently reconciles `ACTIVE` SalaryAdvance records for `(employeeId, payrollMonth)`
   * into `payslip_line_items` (linked 1-to-1 via `salaryAdvanceId`).
   * Never touches manual line items (`salaryAdvanceId === null`) or OTHER_BONUS / OTHER_PENALTY.
   */
  async reconcileSalaryAdvanceLineItems(
    payslipId: string,
    employeeId: string,
    payrollMonth: string,
  ): Promise<void> {
    if (!this.prisma.salaryAdvance?.findMany || !this.prisma.payslipLineItem?.findMany) {
      return;
    }

    const [activeAdvances, existingLinked] = await Promise.all([
      this.prisma.salaryAdvance.findMany({
        where: { employeeId, payrollMonth, status: 'ACTIVE' },
        orderBy: [{ advanceDate: 'asc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          amount: true,
          reason: true,
          advanceDate: true,
          payslipId: true,
          createdById: true,
          updatedById: true,
        },
      }),
      this.prisma.payslipLineItem.findMany({
        where: { payslipId, salaryAdvanceId: { not: null } },
        select: {
          id: true,
          salaryAdvanceId: true,
          amount: true,
          reason: true,
          advanceDate: true,
        },
      }),
    ]);

    const activeIds = new Set(activeAdvances.map((a) => a.id));
    const existingByAdvanceId = new Map(
      existingLinked
        .filter((item): item is typeof item & { salaryAdvanceId: string } =>
          Boolean(item.salaryAdvanceId),
        )
        .map((item) => [item.salaryAdvanceId, item]),
    );

    const staleIds = existingLinked
      .filter((item) => item.salaryAdvanceId && !activeIds.has(item.salaryAdvanceId))
      .map((item) => item.id);

    if (staleIds.length > 0 && this.prisma.payslipLineItem.deleteMany) {
      await this.prisma.payslipLineItem.deleteMany({
        where: { id: { in: staleIds } },
      });
    }

    for (let i = 0; i < activeAdvances.length; i++) {
      const adv = activeAdvances[i];
      const existingItem = existingByAdvanceId.get(adv.id);
      const roundedAmount = Math.round(Number(adv.amount));
      if (!existingItem) {
        if (this.prisma.payslipLineItem.create) {
          await this.prisma.payslipLineItem.create({
            data: {
              payslipId,
              salaryAdvanceId: adv.id,
              type: 'SALARY_ADVANCE',
              amount: roundedAmount,
              reason: adv.reason,
              advanceDate: adv.advanceDate,
              sortOrder: i,
              createdById: adv.createdById ?? null,
              updatedById: adv.updatedById ?? adv.createdById ?? null,
            },
          });
        }
      } else {
        const sameDate =
          existingItem.advanceDate?.toISOString().slice(0, 10) ===
          adv.advanceDate.toISOString().slice(0, 10);
        if (
          existingItem.amount !== roundedAmount ||
          existingItem.reason !== adv.reason ||
          !sameDate
        ) {
          if (this.prisma.payslipLineItem.update) {
            await this.prisma.payslipLineItem.update({
              where: { id: existingItem.id },
              data: {
                amount: roundedAmount,
                reason: adv.reason,
                advanceDate: adv.advanceDate,
                updatedById: adv.updatedById ?? adv.createdById ?? null,
              },
            });
          }
        }
      }

      if (adv.payslipId !== payslipId && this.prisma.salaryAdvance.update) {
        await this.prisma.salaryAdvance.update({
          where: { id: adv.id },
          data: { payslipId },
        });
      }
    }
  }

  private resolvePayrollMonthFromQuery(query: {
    payrollMonth?: string;
    year?: number;
    month?: number;
  }): { payrollMonth: string; year: number; month: number } {
    if (query.payrollMonth) {
      if (!PAYROLL_MONTH_PATTERN.test(query.payrollMonth)) {
        throw new BadRequestException('payrollMonth phải có định dạng YYYY-MM');
      }
      const [y, m] = query.payrollMonth.split('-').map(Number);
      if (query.year !== undefined && query.year !== y) {
        throw new BadRequestException('year không khớp với payrollMonth');
      }
      if (query.month !== undefined && query.month !== m) {
        throw new BadRequestException('month không khớp với payrollMonth');
      }
      return { payrollMonth: query.payrollMonth, year: y, month: m };
    }
    if (query.year !== undefined && query.month !== undefined) {
      if (
        !Number.isInteger(query.year) ||
        query.year < 2020 ||
        query.year > 2100 ||
        !Number.isInteger(query.month) ||
        query.month < 1 ||
        query.month > 12
      ) {
        throw new BadRequestException('year (2020..2100) và month (1..12) không hợp lệ');
      }
      const payrollMonth = `${query.year}-${String(query.month).padStart(2, '0')}`;
      return { payrollMonth, year: query.year, month: query.month };
    }
    throw new BadRequestException('Cần truyền payrollMonth (YYYY-MM) hoặc bộ tham số year & month');
  }

  private computeIsPartialPayment(row: {
    status: PayslipStatus;
    netPay: Prisma.Decimal | number | string;
    paidAmount: Prisma.Decimal | number | string | null;
    isPartialPayment?: boolean;
  }): boolean {
    if (row.isPartialPayment === true) return true;
    if (row.status !== 'DEBT') return false;
    const net = this.toNumber(row.netPay);
    const paid = row.paidAmount !== null ? this.toNumber(row.paidAmount) : 0;
    return net > 0 && paid > 0 && paid < net;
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
      throw new BadRequestException('amount phải là số nguyên dương (VNĐ, từ 1 trở lên)');
    }

    let sortOrder = fallbackSortOrder;
    if (raw.sortOrder !== undefined && raw.sortOrder !== null) {
      const parsedOrder = typeof raw.sortOrder === 'number' ? raw.sortOrder : Number(raw.sortOrder);
      if (!Number.isFinite(parsedOrder) || !Number.isInteger(parsedOrder) || parsedOrder < 0) {
        throw new BadRequestException('sortOrder phải là số nguyên không âm');
      }
      sortOrder = parsedOrder;
    }

    const trimmedReason = typeof raw.reason === 'string' ? raw.reason.trim() : '';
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
    const rawDate = typeof raw.advanceDate === 'string' ? raw.advanceDate.trim() : '';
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
      throw new BadRequestException(`${fieldName} phải đúng định dạng YYYY-MM-DD`);
    }
    const [year, month, day] = value.split('-').map(Number);
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (
      probe.getUTCFullYear() !== year ||
      probe.getUTCMonth() + 1 !== month ||
      probe.getUTCDate() !== day
    ) {
      throw new BadRequestException(`${fieldName} ("${value}") không phải ngày hợp lệ`);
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
      salaryAdvanceId?: string | null;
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
      salaryAdvanceId: row.salaryAdvanceId ?? null,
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

    const lineItems = [...otherBonusItems, ...otherPenaltyItems, ...salaryAdvanceItems].sort(
      (a, b) =>
        LINE_ITEM_TYPE_ORDER[a.type] - LINE_ITEM_TYPE_ORDER[b.type] ||
        (a.type === 'SALARY_ADVANCE' ? byAdvanceDate(a, b) : byOrderAndCreated(a, b)),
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
    return formatVndAmount(amount);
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
            const dateIso = item.advanceDate ? this.isoDayFromDate(item.advanceDate) : null;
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
      paidAmount: record.paidAmount !== null ? this.toNumber(record.paidAmount) : null,
    };
  }

  private extractResultAuditSummary(result: PayslipCalculationResult, status: PayslipStatus) {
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
      monthEndDb: workDateFromIsoDate(`${year}-${monthStr}-${String(monthDays).padStart(2, '0')}`),
    };
  }

  private parseCompensationSnapshot(value: unknown): PayslipCompensationSnapshot | null {
    if (!value || typeof value !== 'object') return null;
    const obj = value as Partial<PayslipCompensationSnapshot>;
    return {
      latest: obj.latest ?? null,
      effectiveSlices: Array.isArray(obj.effectiveSlices) ? obj.effectiveSlices : [],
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
    const previousDebtDeduction = values.previousDebt < 0 ? Math.abs(values.previousDebt) : 0;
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

  private parseAttendanceDetail(value: unknown): PayslipAttendanceBonusDetail | null {
    if (!value || typeof value !== 'object') return null;
    return value as PayslipAttendanceBonusDetail;
  }

  private parseJsonArray<T>(value: unknown): T[] {
    return Array.isArray(value) ? (value as T[]) : [];
  }

  // ===========================================================================
  // Payroll Stage 2b — Batch Pay, Bank Transfer CSV Export & Mobile PDF
  // ===========================================================================

  async payBatch(
    dto: PayBatchPayslipsDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<PayBatchPayslipsResponse> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.PAY);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException('Không có quyền chi lương hàng loạt');
    }

    const paymentMethod = dto?.paymentMethod;
    if (paymentMethod !== 'CASH' && paymentMethod !== 'BANK_TRANSFER') {
      throw new BadRequestException(
        'Hình thức chi trả (paymentMethod) là bắt buộc và phải là CASH hoặc BANK_TRANSFER',
      );
    }

    const resolvedPaidAt = dto?.paidAt ? new Date(dto.paidAt) : new Date();
    if (Number.isNaN(resolvedPaidAt.getTime())) {
      throw new BadRequestException('paidAt không đúng định dạng thời gian hợp lệ');
    }

    let targets: PayslipDetailRecord[] = [];
    if (Array.isArray(dto?.payslipIds) && dto.payslipIds.length > 0) {
      const uniqueIds = [...new Set(dto.payslipIds.map((id) => id.trim()).filter(Boolean))];
      targets = await this.prisma.payslip.findMany({
        where: { id: { in: uniqueIds } },
        orderBy: [{ employeeNoSnapshot: 'asc' }],
        include: PAYSLIP_DETAIL_INCLUDE,
      });
      if (scope === 'BRANCH') {
        for (const target of targets) {
          this.assertWithinManagedBranch(target, user, 'chi lương hàng loạt');
        }
      }
    } else if (dto?.payrollMonth) {
      if (!PAYROLL_MONTH_PATTERN.test(dto.payrollMonth)) {
        throw new BadRequestException('payrollMonth phải có định dạng YYYY-MM');
      }
      const filterResult = this.buildListWhere(
        {
          payrollMonth: dto.payrollMonth,
          branchId: dto.branchId,
          status: 'CONFIRMED',
        },
        user,
        scope,
      );
      if (!filterResult.empty) {
        targets = await this.prisma.payslip.findMany({
          where: filterResult.where,
          orderBy: [{ employeeNoSnapshot: 'asc' }],
          take: 200,
          include: PAYSLIP_DETAIL_INCLUDE,
        });
      }
    } else {
      throw new BadRequestException(
        'Cần truyền payslipIds hoặc payrollMonth để chi lương hàng loạt',
      );
    }

    const months = [...new Set(targets.map((t) => t.payrollMonth))];
    for (const month of months) {
      await this.assertPayrollPeriodNotLocked(month, 'chi lương hàng loạt');
    }

    const paidIds: string[] = [];
    const debtSettledIds: string[] = [];
    const skipped: ConfirmBatchSkippedItem[] = [];
    let totalPaidAmount = 0;
    const settleNegativeAsDebt = dto?.settleNegativeAsDebt === true;

    for (const target of targets) {
      if (target.status !== 'CONFIRMED') {
        skipped.push({
          payslipId: target.id,
          employeeNo: target.employeeNoSnapshot,
          fullName: target.fullNameSnapshot,
          reason: `Phiếu đang ở trạng thái ${PAYSLIP_STATUS_LABELS[target.status] ?? target.status} (cần Đã xác nhận)`,
        });
        continue;
      }

      const netPay = this.toNumber(target.netPay);
      if (netPay <= 0) {
        if (!settleNegativeAsDebt) {
          skipped.push({
            payslipId: target.id,
            employeeNo: target.employeeNoSnapshot,
            fullName: target.fullNameSnapshot,
            reason: 'Thực lĩnh <= 0; vui lòng chốt Ghi nợ (DEBT) hoặc bật settleNegativeAsDebt',
          });
          continue;
        }

        const debtNote =
          dto?.note?.trim() ||
          `Chốt ghi nợ hàng loạt do lương âm (${this.formatVnd(netPay)}) chuyển kỳ sau`;
        const beforeAudit = this.extractAuditSummary(target);
        const afterAudit = {
          ...beforeAudit,
          status: 'DEBT' as PayslipStatus,
          paidAmount: 0,
          remainingDebtAmount: netPay,
          isPartialPayment: false,
        };

        const applied = await this.prisma.$transaction(async (tx) => {
          const updated = await tx.payslip.updateMany({
            where: { id: target.id, status: 'CONFIRMED' },
            data: {
              status: 'DEBT',
              paidAmount: new Prisma.Decimal(0),
              remainingDebtAmount: new Prisma.Decimal(netPay),
              isPartialPayment: false,
              debtMarkedAt: resolvedPaidAt,
              debtMarkedById: user.id,
              debtNote,
            },
          });
          if (updated.count === 0) return false;
          await tx.payslipHistory.create({
            data: {
              payslipId: target.id,
              action: 'MARKED_DEBT',
              fromStatus: 'CONFIRMED',
              toStatus: 'DEBT',
              paidAmount: new Prisma.Decimal(0),
              beforeValue: beforeAudit as Prisma.InputJsonValue,
              afterValue: afterAudit as Prisma.InputJsonValue,
              reason: debtNote,
              note: debtNote,
              changes: [
                { field: 'status', label: 'Trạng thái', before: 'CONFIRMED', after: 'DEBT' },
                {
                  field: 'remainingDebtAmount',
                  label: 'Công nợ chuyển kỳ sau',
                  before: this.toNumber(target.remainingDebtAmount),
                  after: netPay,
                },
              ] as Prisma.InputJsonValue,
              metadata: {
                batchPay: true,
                settleNegativeAsDebt: true,
              } as Prisma.InputJsonValue,
              actorId: user.id,
            },
          });
          return true;
        });

        if (!applied) {
          skipped.push({
            payslipId: target.id,
            employeeNo: target.employeeNoSnapshot,
            fullName: target.fullNameSnapshot,
            reason: 'Phiếu đã thay đổi trạng thái đồng thời',
          });
          continue;
        }

        await this.syncNextMonthDraftPreviousBalance({
          employeeId: target.employeeId,
          payrollMonth: target.payrollMonth,
          newStatus: 'DEBT',
          netPay,
          paidAmount: 0,
          reason: 'payslip:batch-pay-negative-debt',
          actorId: user.id,
        });
        await this.audit.record({
          action: 'APPROVE',
          entity: 'Payslip',
          entityId: target.id,
          before: beforeAudit,
          after: afterAudit,
          ctx,
        });
        await this.notifyOwnerEmployee(target, {
          type: 'PAYSLIP_MARKED_DEBT',
          title: `Phiếu lương tháng ${this.formatMonthVn(target.payrollMonth)} đã chốt ghi nợ`,
          body: `Phiếu lương ${target.idLabel} kỳ ${this.formatMonthVn(target.payrollMonth)} có thực lĩnh ${this.formatVnd(netPay)} đã chuyển sang Ghi nợ sang kỳ sau.`,
          data: {
            payslipId: target.id,
            idLabel: target.idLabel,
            payrollMonth: target.payrollMonth,
            status: 'DEBT',
            remainingDebtAmount: netPay,
            actionUrl: this.employeePayslipActionUrl(target.employeeId, target.id),
          },
        });
        debtSettledIds.push(target.id);
        continue;
      }

      const payNote =
        dto?.note?.trim() || `Chi lương hàng loạt (${PAYMENT_METHOD_LABELS[paymentMethod]})`;
      const beforeAudit = this.extractAuditSummary(target);
      const afterAudit = {
        ...beforeAudit,
        status: 'PAID' as PayslipStatus,
        paidAmount: netPay,
        remainingDebtAmount: 0,
        isPartialPayment: false,
        paymentMethod,
        paidAt: resolvedPaidAt.toISOString(),
      };
      const changes: PayslipHistoryChangeItem[] = [
        { field: 'status', label: 'Trạng thái', before: 'CONFIRMED', after: 'PAID' },
        {
          field: 'paidAmount',
          label: 'Số tiền đã chi',
          before: target.paidAmount !== null ? this.toNumber(target.paidAmount) : null,
          after: netPay,
        },
        {
          field: 'paymentMethod',
          label: 'Hình thức chi trả',
          before: target.paymentMethod ?? null,
          after: paymentMethod,
        },
        {
          field: 'remainingDebtAmount',
          label: 'Còn nợ chuyển kỳ sau',
          before: this.toNumber(target.remainingDebtAmount),
          after: 0,
        },
      ];

      const applied = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.payslip.updateMany({
          where: { id: target.id, status: 'CONFIRMED' },
          data: {
            status: 'PAID',
            paidAmount: new Prisma.Decimal(netPay),
            remainingDebtAmount: new Prisma.Decimal(0),
            isPartialPayment: false,
            paymentMethod,
            paymentNote: dto?.note?.trim() || null,
            paidAt: resolvedPaidAt,
            paidById: user.id,
            debtMarkedAt: null,
            debtMarkedById: null,
            debtNote: null,
          },
        });
        if (updated.count === 0) return false;

        await tx.payslipHistory.create({
          data: {
            payslipId: target.id,
            action: 'PAID',
            fromStatus: 'CONFIRMED',
            toStatus: 'PAID',
            paidAmount: new Prisma.Decimal(netPay),
            beforeValue: beforeAudit as Prisma.InputJsonValue,
            afterValue: afterAudit as Prisma.InputJsonValue,
            reason: payNote,
            note: dto?.note?.trim() || null,
            changes: changes as unknown as Prisma.InputJsonValue,
            metadata: {
              batchPay: true,
              paymentMethod,
              isPartialPayment: false,
              remainingDebtAmount: 0,
              paidAt: resolvedPaidAt.toISOString(),
            } as Prisma.InputJsonValue,
            actorId: user.id,
          },
        });
        return true;
      });

      if (!applied) {
        skipped.push({
          payslipId: target.id,
          employeeNo: target.employeeNoSnapshot,
          fullName: target.fullNameSnapshot,
          reason: 'Phiếu đã thay đổi trạng thái đồng thời',
        });
        continue;
      }

      await this.syncNextMonthDraftPreviousBalance({
        employeeId: target.employeeId,
        payrollMonth: target.payrollMonth,
        newStatus: 'PAID',
        netPay,
        paidAmount: netPay,
        reason: 'payslip:batch-paid-carryover',
        actorId: user.id,
      });

      await this.audit.record({
        action: 'APPROVE',
        entity: 'Payslip',
        entityId: target.id,
        before: beforeAudit,
        after: afterAudit,
        ctx,
      });

      await this.notifyOwnerEmployee(target, {
        type: 'PAYSLIP_PAID',
        title: `Đã chi lương tháng ${this.formatMonthVn(target.payrollMonth)}`,
        body: `Phiếu lương ${target.idLabel} kỳ ${this.formatMonthVn(target.payrollMonth)} đã được chi trả ${this.formatVnd(netPay)} qua ${PAYMENT_METHOD_LABELS[paymentMethod]}.`,
        data: {
          payslipId: target.id,
          idLabel: target.idLabel,
          payrollMonth: target.payrollMonth,
          status: 'PAID',
          paidAmount: netPay,
          paymentMethod,
          actionUrl: this.employeePayslipActionUrl(target.employeeId, target.id),
        },
      });

      paidIds.push(target.id);
      totalPaidAmount += netPay;
    }

    return {
      paidIds,
      paidCount: paidIds.length,
      debtSettledIds,
      debtSettledCount: debtSettledIds.length,
      totalPaidAmount: this.round2(totalPaidAmount),
      paymentMethod,
      paidAt: resolvedPaidAt.toISOString(),
      skippedCount: skipped.length,
      skipped,
    };
  }

  async exportBankTransferCsv(
    query: ExportBankCsvQueryDto,
    user: RequestUser,
    ctx: AuditContext,
  ): Promise<{ buffer: Buffer; filename: string; rowCount: number }> {
    const scope = permissionScope(user, PAYSLIP_PERMISSIONS.EXPORT);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException('Không có quyền xuất file CSV chuyển khoản ngân hàng');
    }

    const parsedIds: string[] = [];
    if (Array.isArray(query.payslipIds)) {
      for (const id of query.payslipIds) {
        if (typeof id === 'string' && id.trim()) parsedIds.push(id.trim());
      }
    } else if (typeof query.payslipIds === 'string' && query.payslipIds.trim()) {
      for (const part of query.payslipIds.split(',')) {
        if (part.trim()) parsedIds.push(part.trim());
      }
    }
    const uniqueIds = [...new Set(parsedIds)];

    const parsedStatuses: PayslipStatus[] = [];
    if (query.status) {
      for (const raw of query.status.split(',')) {
        const normalized = raw.trim().toUpperCase() as PayslipStatus;
        if (!normalized) continue;
        if (!PAYSLIP_STATUSES.includes(normalized)) {
          throw new BadRequestException(`Trạng thái lọc không hợp lệ: ${raw}`);
        }
        parsedStatuses.push(normalized);
      }
    }

    const where: Prisma.PayslipWhereInput = {};
    if (uniqueIds.length > 0) {
      where.id = { in: uniqueIds };
    }
    if (query.payrollMonth) {
      where.payrollMonth = query.payrollMonth;
    }
    if (parsedStatuses.length > 0) {
      where.status = { in: parsedStatuses };
    } else if (uniqueIds.length === 0) {
      where.status = { in: ['CONFIRMED', 'PAID'] };
    }

    if (scope === 'BRANCH') {
      const managedIds = query.payrollMonth
        ? this.resolveManagedBranchIds(user, query.payrollMonth)
        : branchIdsForPeriod(user, new Date(), new Date());
      if (query.branchId) {
        if (!managedIds.includes(query.branchId)) {
          throw new ForbiddenException(
            'Không có quyền xuất CSV chuyển khoản ngoài chi nhánh quản lý',
          );
        }
        where.branchId = query.branchId;
      } else {
        where.branchId = { in: managedIds };
      }
    } else if (query.branchId) {
      where.branchId = query.branchId;
    }

    where.employee = buildExcludeDirectorEmployeeWhere();

    const rows = await this.prisma.payslip.findMany({
      where,
      orderBy: [
        { payrollMonth: 'desc' },
        { branchNameSnapshot: 'asc' },
        { employeeNoSnapshot: 'asc' },
      ],
      take: 1000,
      select: {
        id: true,
        idLabel: true,
        payrollMonth: true,
        branchId: true,
        branchNameSnapshot: true,
        employeeNoSnapshot: true,
        fullNameSnapshot: true,
        status: true,
        netPay: true,
        paidAmount: true,
        paymentMethod: true,
        employee: {
          select: {
            primaryBranchId: true,
            salaryBankName: true,
            salaryBankAccount: true,
          },
        },
      },
    });

    if (scope === 'BRANCH' && uniqueIds.length > 0) {
      for (const row of rows) {
        this.assertWithinManagedBranch(
          {
            id: row.id,
            employeeId: '',
            branchId: row.branchId,
            payrollMonth: row.payrollMonth,
            employee: row.employee,
          },
          user,
          'xuất CSV chuyển khoản',
        );
      }
    }

    const includeZero = query.includeZeroNetPay === true;
    const header = [
      'STT',
      'Ma_NV',
      'Ho_va_ten',
      'Chi_nhanh',
      'Ngan_hang',
      'So_tai_khoan',
      'So_tien_chuyen',
      'Noi_dung_chuyen_khoan',
      'Trang_thai_phieu',
      'Ma_phieu',
      'Canh_bao_TK',
    ];

    const lines: string[] = [header.join(',')];
    let stt = 0;

    for (const row of rows) {
      const netPay = this.toNumber(row.netPay);
      const paidAmount = row.paidAmount !== null ? this.toNumber(row.paidAmount) : null;
      const transferAmount =
        row.status === 'PAID'
          ? Math.round(paidAmount ?? netPay)
          : row.status === 'DEBT'
            ? Math.round(paidAmount ?? 0)
            : row.status === 'NOT_PAID'
              ? 0
              : Math.round(Math.max(0, netPay));

      if (!includeZero && transferAmount <= 0) {
        continue;
      }

      stt += 1;
      const bankName = row.employee?.salaryBankName?.trim() || '';
      const bankAccount = row.employee?.salaryBankAccount?.trim() || '';
      const warnings: string[] = [];
      if (!bankAccount) warnings.push('Thiếu số tài khoản');
      if (!bankName) warnings.push('Thiếu tên ngân hàng');

      const monthVn = this.formatMonthVn(row.payrollMonth);
      const notePrefix = query.transferNotePrefix?.trim()
        ? query.transferNotePrefix.trim()
        : `Thanh toan luong thang ${monthVn}`;
      const transferNote = `${notePrefix} - ${row.employeeNoSnapshot} - ${row.fullNameSnapshot}`;

      lines.push(
        [
          String(stt),
          this.escapeCsvCell(row.employeeNoSnapshot),
          this.escapeCsvCell(row.fullNameSnapshot),
          this.escapeCsvCell(row.branchNameSnapshot ?? ''),
          this.escapeCsvCell(bankName),
          this.escapeCsvCell(bankAccount),
          String(transferAmount),
          this.escapeCsvCell(transferNote),
          this.escapeCsvCell(PAYSLIP_STATUS_LABELS[row.status] ?? row.status),
          this.escapeCsvCell(row.idLabel),
          this.escapeCsvCell(warnings.join('; ')),
        ].join(','),
      );
    }

    const csvContent = `\uFEFF${lines.join('\r\n')}\r\n`;
    const buffer = Buffer.from(csvContent, 'utf8');
    const tz = await loadCompanyTimezone(this.prisma);
    const todayCompact = isoDateInTimeZone(new Date(), tz).replace(/-/g, '');
    const monthTag = query.payrollMonth ?? 'batch';
    const filename = `chuyen-khoan-luong-${monthTag}-${todayCompact}.csv`;

    await this.audit.record({
      action: 'EXPORT',
      entity: 'PayslipBankCsv',
      entityId: monthTag,
      after: {
        payrollMonth: query.payrollMonth ?? null,
        branchId: query.branchId ?? null,
        rowCount: stt,
        filename,
      },
      ctx,
    });

    return { buffer, filename, rowCount: stt };
  }

  async downloadPayslipPdf(
    id: string,
    user: RequestUser,
    ctx: AuditContext,
    options?: { selfOnly?: boolean },
  ): Promise<{ buffer: Buffer; filename: string }> {
    const detail = options?.selfOnly
      ? await this.getMyPayslipDetail(id, user)
      : await this.getDetailById(id, user);

    const pdfGenerator = this.pdfService ?? new PayslipPdfService();
    const result = await pdfGenerator.generatePayslipPdf(detail);

    await this.audit.record({
      action: 'EXPORT',
      entity: 'PayslipPdf',
      entityId: detail.id,
      after: {
        idLabel: detail.idLabel,
        payrollMonth: detail.payrollMonth,
        selfOnly: Boolean(options?.selfOnly),
        filename: result.filename,
        sizeBytes: result.buffer.length,
      },
      ctx,
    });

    return result;
  }

  private escapeCsvCell(rawValue: string | null | undefined): string {
    const str = String(rawValue ?? '').replace(/\r\n|\r|\n/g, ' ');
    const neutralized = /^[\s]*[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    if (/[",\r\n]/.test(neutralized)) {
      return `"${neutralized.replace(/"/g, '""')}"`;
    }
    return neutralized;
  }

  private async loadAutoConfirmSettingsSafe(): Promise<{
    autoConfirmEnabled: boolean;
    autoConfirmDays: number;
  }> {
    try {
      const settings = await this.prisma.payrollSettings?.findUnique?.({
        where: { id: 'default' },
        select: { autoConfirmEnabled: true, autoConfirmDays: true },
      });
      const days =
        typeof settings?.autoConfirmDays === 'number' &&
        settings.autoConfirmDays >= 1 &&
        settings.autoConfirmDays <= 30
          ? Math.trunc(settings.autoConfirmDays)
          : 3;
      return {
        autoConfirmEnabled: settings?.autoConfirmEnabled ?? true,
        autoConfirmDays: days,
      };
    } catch {
      return { autoConfirmEnabled: true, autoConfirmDays: 3 };
    }
  }

  private async loadPayslipDisputesSafe(payslipId: string): Promise<PayslipDisputeRecord[]> {
    if (!this.prisma.payslipDispute?.findMany) {
      return [];
    }
    try {
      const rows = await this.prisma.payslipDispute.findMany({
        where: { payslipId },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        include: {
          payslip: {
            select: {
              id: true,
              idLabel: true,
              payrollMonth: true,
              branchId: true,
              branchNameSnapshot: true,
              employeeId: true,
              employeeNoSnapshot: true,
              fullNameSnapshot: true,
              status: true,
              timesheetConfirmedById: true,
              employee: { select: { id: true, userId: true, primaryBranchId: true } },
            },
          },
          openedBy: { select: { id: true, fullName: true } },
          resolvedBy: { select: { id: true, fullName: true } },
          closedBy: { select: { id: true, fullName: true } },
          messages: {
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            include: { sender: { select: { id: true, fullName: true } } },
          },
        },
      });
      if (this.disputes) {
        return rows.map((row) => this.disputes!.serializeDispute(row));
      }
      return rows.map((row) => ({
        id: row.id,
        payslipId: row.payslipId,
        payslipIdLabel: row.payslip?.idLabel ?? null,
        payrollMonth: row.payslip?.payrollMonth ?? null,
        employeeId: row.employeeId,
        employeeNo: row.payslip?.employeeNoSnapshot ?? null,
        employeeFullName: row.payslip?.fullNameSnapshot ?? null,
        branchId: row.payslip?.branchId ?? null,
        branchName: row.payslip?.branchNameSnapshot ?? null,
        status: row.status,
        statusLabel: row.status,
        subject: row.subject,
        revertedToDraft: row.revertedToDraft,
        openedById: row.openedById,
        openedByName: row.openedBy?.fullName ?? null,
        resolvedById: row.resolvedById,
        resolvedByName: row.resolvedBy?.fullName ?? null,
        resolvedAt: row.resolvedAt?.toISOString() ?? null,
        resolutionNote: row.resolutionNote,
        closedById: row.closedById,
        closedByName: row.closedBy?.fullName ?? null,
        closedAt: row.closedAt?.toISOString() ?? null,
        lastMessageAt: row.lastMessageAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        messageCount: row.messages.length,
        messages: [...row.messages]
          .sort(
            (a, b) =>
              a.createdAt.getTime() - b.createdAt.getTime() ||
              (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
          )
          .map((m) => ({
            id: m.id,
            disputeId: m.disputeId,
            senderId: m.senderId,
            senderName: m.sender?.fullName ?? null,
            senderRole: m.senderRole,
            content: m.content,
            createdAt: m.createdAt.toISOString(),
          })),
      }));
    } catch {
      return [];
    }
  }

  private async loadPayrollPeriodStatusSafe(payrollMonth: string): Promise<PayrollPeriodStatus> {
    if (!this.prisma.payrollPeriod?.findUnique) {
      return 'OPEN';
    }
    try {
      const period = await this.prisma.payrollPeriod.findUnique({
        where: { payrollMonth },
        select: { status: true },
      });
      return period?.status === 'LOCKED' ? 'LOCKED' : 'OPEN';
    } catch {
      return 'OPEN';
    }
  }

  private async loadLockedPayrollMonthsSafe(months: string[]): Promise<Set<string>> {
    if (months.length === 0 || !this.prisma.payrollPeriod?.findMany) {
      return new Set<string>();
    }
    try {
      const periods = await this.prisma.payrollPeriod.findMany({
        where: { payrollMonth: { in: months }, status: 'LOCKED' },
        select: { payrollMonth: true },
      });
      return new Set(periods.map((p) => p.payrollMonth));
    } catch {
      return new Set<string>();
    }
  }

  private async loadOpenDisputeCountsSafe(payslipIds: string[]): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (payslipIds.length === 0 || !this.prisma.payslipDispute?.findMany) {
      return map;
    }
    try {
      const rows = await this.prisma.payslipDispute.findMany({
        where: {
          payslipId: { in: payslipIds },
          status: { in: ['OPEN', 'IN_PROGRESS'] },
        },
        select: { payslipId: true },
      });
      for (const r of rows) {
        map.set(r.payslipId, (map.get(r.payslipId) ?? 0) + 1);
      }
      return map;
    } catch {
      return map;
    }
  }

  private async loadPersonalAdvanceSummarySafe(
    employeeId: string,
  ): Promise<EmployeeAdvanceDebtSummary | null> {
    if (!this.prisma.salaryAdvance?.findMany || !this.prisma.employee?.findUnique) {
      return null;
    }
    try {
      const [employee, advances, payslips] = await Promise.all([
        this.prisma.employee.findUnique({
          where: { id: employeeId },
          select: {
            id: true,
            employeeNo: true,
            fullName: true,
            primaryBranchId: true,
            primaryBranch: { select: { name: true } },
            department: { select: { name: true } },
          },
        }),
        this.prisma.salaryAdvance.findMany({
          where: { employeeId, status: 'ACTIVE' },
          orderBy: [{ advanceDate: 'desc' }],
          select: {
            amount: true,
            advanceDate: true,
            payslip: { select: { status: true } },
          },
        }),
        this.prisma.payslip.findMany({
          where: { employeeId },
          orderBy: [{ payrollMonth: 'desc' }],
          take: 12,
          select: {
            payrollMonth: true,
            status: true,
            netPay: true,
            paidAmount: true,
          },
        }),
      ]);
      if (!employee) return null;

      let totalAdvanced = 0;
      let totalDeducted = 0;
      let pendingDraftAdvance = 0;
      for (const adv of advances) {
        const amt = Math.round(Number(adv.amount) || 0);
        totalAdvanced += amt;
        if (adv.payslip && adv.payslip.status !== 'DRAFT') {
          totalDeducted += amt;
        } else {
          pendingDraftAdvance += amt;
        }
      }
      const latestClosed = payslips.find((p) => p.status !== 'DRAFT') ?? null;
      const latestAny = payslips[0] ?? null;
      const carryOverDebt = latestClosed
        ? computePreviousPeriodCarryover({
            status: latestClosed.status,
            netPay: latestClosed.netPay,
            paidAmount: latestClosed.paidAmount,
          })
        : 0;
      return {
        employeeId: employee.id,
        employeeNo: employee.employeeNo,
        fullName: employee.fullName,
        branchId: employee.primaryBranchId,
        branchName: employee.primaryBranch?.name ?? null,
        departmentName: employee.department?.name ?? null,
        totalAdvanced,
        totalDeducted,
        pendingDraftAdvance,
        carryOverDebt,
        employeeOwesAmount: carryOverDebt < 0 ? Math.abs(carryOverDebt) : 0,
        companyOwesAmount: carryOverDebt > 0 ? carryOverDebt : 0,
        activeAdvanceCount: advances.length,
        lastAdvanceDate: advances[0]?.advanceDate
          ? advances[0].advanceDate.toISOString().slice(0, 10)
          : null,
        latestPayslipMonth: latestAny?.payrollMonth ?? null,
        latestPayslipStatus: latestAny?.status ?? null,
      };
    } catch {
      return null;
    }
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
