import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@nexus/database';
import ExcelJS from 'exceljs';
import type { RequestUser } from '../../../common/decorators/current-user.decorator';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import type { AuditContext, AuditService } from '../../../core/audit/audit.service';
import type { NotificationService } from '../../../core/notification/notification.service';
import type { PrismaService } from '../../../core/prisma/prisma.service';
import type { RewardPenaltyService } from '../reward-penalty/reward-penalty.service';
import type { PayrollSettingsService } from '../settings/payroll-settings.service';
import { PAYSLIP_EDITABLE_FIELD_LABELS, PAYSLIP_PERMISSIONS } from './dto';
import type { DailyAttendanceCalculator } from './daily-attendance.calculator';
import { PayslipCalculationEngine } from './payslip-calculation.engine';
import { computePreviousPeriodCarryover } from './payslip-carryover.util';
import type {
  DailyAttendanceDayResult,
  PayslipEngineCompensationInput,
  PayslipEngineEmployeeInput,
  PayslipEngineInputOverride,
  PayslipEngineLineItemInput,
  PayslipEngineSettingsInput,
  PayslipLineItemType,
} from './payslip-engine.types';
import { PayslipSyncService } from './payslip-sync.service';
import { PayslipsController } from './payslips.controller';
import { PayslipsService } from './payslips.service';

// =============================================================================
// Shared fixtures & in-memory stateful store for GĐ3 Acceptance (Mục 10 & 18)
// =============================================================================

const AUDIT_CTX: AuditContext = {
  actorId: 'user-admin',
  ip: '127.0.0.1',
  ua: 'jest-acceptance',
};

const DEFAULT_SETTINGS: PayslipEngineSettingsInput = {
  weekdayOtMultiplier: 1.5,
  weekendOtMultiplier: 2.0,
  holidayOtMultiplier: 3.0,
  defaultHoursPerWorkUnit: 5,
  roundingUnit: 1000,
  roundingMode: 'NEAREST',
  socialInsuranceRate: 10.5,
  probationRate: 80,
  probationAppliesToAllowances: true,
  fullTimeAllowedOffDays: 2,
  fullTimeAttendanceBonus: 500000,
  fullTimeMinShiftRatioForAttendanceDay: 0.5,
  partTimeStandardHoursPerDay: 4,
  partTimeAttendanceBonus: 300000,
  noWeekendOffCondition: true,
  approvedLeaveOnScheduledWeekendLosesBonus: true,
};

function makeAdminUser(): RequestUser {
  return {
    id: 'user-admin',
    email: 'admin@nexus.local',
    roles: ['admin'],
    permissions: Object.values(PAYSLIP_PERMISSIONS),
    permissionScopes: {
      [PAYSLIP_PERMISSIONS.READ]: 'ALL',
      [PAYSLIP_PERMISSIONS.UPDATE]: 'ALL',
      [PAYSLIP_PERMISSIONS.CONFIRM]: 'ALL',
      [PAYSLIP_PERMISSIONS.PAY]: 'ALL',
      [PAYSLIP_PERMISSIONS.REOPEN]: 'ALL',
      [PAYSLIP_PERMISSIONS.EXPORT]: 'ALL',
    },
    isSuperAdmin: true,
    employeeId: 'emp-admin',
    branchAssignments: [],
  };
}

function makeHrUser(): RequestUser {
  return {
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
    branchAssignments: [],
  };
}

function makeManagerUser(branchId = 'branch-hk'): RequestUser {
  return {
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
    branchAssignments: [
      {
        branchId,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
      },
    ],
  };
}

function makeEmployeeUser(employeeId = 'emp-10'): RequestUser {
  return {
    id: `user-${employeeId}`,
    email: `${employeeId}@nexus.local`,
    roles: ['employee'],
    permissions: [PAYSLIP_PERMISSIONS.READ],
    permissionScopes: {
      [PAYSLIP_PERMISSIONS.READ]: 'SELF',
    },
    isSuperAdmin: false,
    employeeId,
    branchAssignments: [],
  };
}

function buildMonthDays(
  employeeId: string,
  payrollMonth: string,
  builder: (
    dayNumber: number,
    dateIso: string,
    dayOfWeek: number,
  ) => Partial<DailyAttendanceDayResult>,
): DailyAttendanceDayResult[] {
  const [year, month] = payrollMonth.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const result: DailyAttendanceDayResult[] = [];

  for (let d = 1; d <= daysInMonth; d++) {
    const dateIso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const workDate = new Date(`${dateIso}T00:00:00.000Z`);
    const dayOfWeek = workDate.getUTCDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const partial = builder(d, dateIso, dayOfWeek);
    const regularWorkedMinutes = partial.regularWorkedMinutes ?? 0;
    const overtimeApprovedMinutes = partial.overtimeApprovedMinutes ?? 0;
    const workedMinutes =
      partial.workedMinutes ?? regularWorkedMinutes + overtimeApprovedMinutes;

    result.push({
      employeeId,
      workDate,
      date: dateIso,
      dayOfWeek,
      isWeekend,
      isScheduledDay: true,
      scheduleSource: 'ROSTER',
      schedule: {
        id: 'sched-1',
        name: 'Ca 5h',
        startTime: '08:00',
        endTime: '13:00',
        secondStartTime: null,
        secondEndTime: null,
      },
      scheduledMinutes: 300,
      regularWorkedMinutes,
      overtimeMinutes: 0,
      overtimeApprovedMinutes,
      workedMinutes,
      roundedWorkMinutes: workedMinutes,
      timesheetWorkUnits: workedMinutes / 60,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      latePenalty: 0,
      latePenaltyWaived: false,
      missingPunch: false,
      missingPunchPenalty: 0,
      hasApprovedLeave: false,
      leaveRequestId: null,
      leaveTypeName: null,
      attendanceId: workedMinutes > 0 ? `att-${employeeId}-${d}` : null,
      approvedAttendanceId: workedMinutes > 0 ? `att-${employeeId}-${d}` : null,
      attendanceApprovalStatus: workedMinutes > 0 ? 'APPROVED' : null,
      hasPendingAttendance: false,
      pendingAttendanceId: null,
      ...partial,
    });
  }
  return result;
}

interface StoredInput {
  id: string;
  payslipId: string;
  fieldKey: string;
  numericValue: Prisma.Decimal | null;
  textValue: string | null;
  source: 'AUTO' | 'MANUAL' | 'API';
  reason: string | null;
  updatedById: string | null;
  updatedBy: { id: string; fullName: string } | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredHistory {
  id: string;
  payslipId: string;
  action:
    | 'CREATED'
    | 'RECALCULATED'
    | 'MANUAL_EDIT'
    | 'CONFIRMED'
    | 'EMPLOYEE_CONFIRMED'
    | 'FEEDBACK'
    | 'PAID'
    | 'PARTIAL_PAID'
    | 'MARKED_DEBT'
    | 'MARKED_NOT_PAID'
    | 'REOPENED'
    | 'PRINT_BATCH'
    | 'SALARY_ADVANCE_SYNC';
  fromStatus:
    | 'DRAFT'
    | 'PENDING_CONFIRM'
    | 'CONFIRMED'
    | 'PAID'
    | 'DEBT'
    | 'NOT_PAID'
    | null;
  toStatus:
    | 'DRAFT'
    | 'PENDING_CONFIRM'
    | 'CONFIRMED'
    | 'PAID'
    | 'DEBT'
    | 'NOT_PAID'
    | null;
  fieldKey: string | null;
  beforeValue: unknown;
  afterValue: unknown;
  paidAmount: Prisma.Decimal | null;
  reason: string | null;
  metadata: unknown;
  actorId: string | null;
  actor: { id: string; fullName: string } | null;
  createdAt: Date;
}

interface StoredLineItem {
  id: string;
  payslipId: string;
  type: PayslipLineItemType;
  amount: number;
  reason: string | null;
  advanceDate: Date | null;
  sortOrder: number;
  createdById: string | null;
  createdBy: { id: string; fullName: string } | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredTimesheetPeriod {
  id: string;
  startDate: Date;
  endDate: Date;
  status: 'DRAFT' | 'REVIEW' | 'LOCKED';
}

interface StoredPayslip {
  id: string;
  idLabel: string;
  payrollMonth: string;
  employeeId: string;
  branchId: string | null;
  employeeNoSnapshot: string;
  fullNameSnapshot: string;
  employmentTypeSnapshot: 'FULL_TIME' | 'PART_TIME';
  branchNameSnapshot: string | null;
  status: 'DRAFT' | 'PENDING_CONFIRM' | 'CONFIRMED' | 'PAID' | 'DEBT' | 'NOT_PAID';
  hoursPerWorkUnit: Prisma.Decimal;
  standardWorkUnits: number;
  regularHours: Prisma.Decimal;
  overtimeHours: Prisma.Decimal;
  overtimeWeightedHours: Prisma.Decimal;
  totalHours: Prisma.Decimal;
  actualWorkUnits: Prisma.Decimal;
  probationDays: number;
  probationWorkUnits: Prisma.Decimal;
  probationHours: Prisma.Decimal;
  officialDays: number;
  officialWorkUnits: Prisma.Decimal;
  officialHours: Prisma.Decimal;
  probationRate: Prisma.Decimal;
  probationPay: Prisma.Decimal;
  officialPay: Prisma.Decimal;
  hourlyRate: Prisma.Decimal;
  baseSalary: Prisma.Decimal;
  seniorityAllowance: Prisma.Decimal;
  responsibilityAllowance: Prisma.Decimal;
  totalBaseSalary: Prisma.Decimal;
  salaryByWorkUnits: Prisma.Decimal;
  attendanceBonus: Prisma.Decimal;
  attendanceBonusDetail: unknown;
  pointBonus: Prisma.Decimal;
  salesRevenue: Prisma.Decimal;
  salesBonusRate: Prisma.Decimal;
  salesBonus: Prisma.Decimal;
  spaRevenue: Prisma.Decimal;
  spaBonusRate: Prisma.Decimal;
  spaBonus: Prisma.Decimal;
  hotelBonus: Prisma.Decimal;
  otherBonus: Prisma.Decimal;
  totalBonus: Prisma.Decimal;
  grossPay: Prisma.Decimal;
  lateMinutes: number;
  latePenalty: Prisma.Decimal;
  missingPunchCount: number;
  missingPunchPenalty: Prisma.Decimal;
  workPenalty: Prisma.Decimal;
  workCompensationPenalty: Prisma.Decimal;
  socialInsuranceApplies: boolean;
  socialInsuranceSalary: Prisma.Decimal;
  socialInsuranceRate: Prisma.Decimal;
  socialInsuranceDeduction: Prisma.Decimal;
  otherDeduction: Prisma.Decimal;
  advanceDeduction: Prisma.Decimal;
  previousDebt: Prisma.Decimal;
  totalDeductions: Prisma.Decimal;
  netPay: Prisma.Decimal;
  paidAmount: Prisma.Decimal | null;
  note: string | null;
  compensationSnapshot: unknown;
  dailyBreakdown: unknown;
  warnings: unknown;
  calculatedAt: Date | null;
  timesheetConfirmedAt: Date | null;
  timesheetConfirmedById: string | null;
  paidAt: Date | null;
  paidById: string | null;
  reopenedAt: Date | null;
  reopenedById: string | null;
  reopenReason: string | null;
  needsRecalc: boolean;
  dirtySince: Date | null;
  recalcUpdatedAt: Date | null;
  recalcLockedAt: Date | null;
  recalcVersion: number;
  recalcError: string | null;
  createdAt: Date;
  updatedAt: Date;
  employee: {
    id: string;
    employeeNo: string;
    fullName: string;
    userId: string;
    primaryBranchId: string | null;
    jobTitle: string | null;
    department: { id: string; name: string } | null;
    position: { id: string; title: string } | null;
    branchAssignments: Array<{
      branchId: string;
      effectiveFrom: Date;
      effectiveTo: Date | null;
    }>;
  };
  branch: { id: string; code: string; name: string } | null;
}

function makeStoredPayslip(overrides: Partial<StoredPayslip> = {}): StoredPayslip {
  const now = new Date('2026-12-28T10:00:00.000Z');
  const employeeId = overrides.employeeId ?? 'emp-10';
  const branchId = overrides.branchId !== undefined ? overrides.branchId : 'branch-hk';
  const employeeNo = overrides.employeeNoSnapshot ?? 'NV010';
  const fullName = overrides.fullNameSnapshot ?? 'Nguyễn Minh An';
  const branchName =
    overrides.branchNameSnapshot !== undefined
      ? overrides.branchNameSnapshot
      : 'Chi nhánh Hoàn Kiếm';

  return {
    id: 'ps-default',
    idLabel: `2612.${employeeNo}`,
    payrollMonth: '2026-12',
    employeeId,
    branchId,
    employeeNoSnapshot: employeeNo,
    fullNameSnapshot: fullName,
    employmentTypeSnapshot: 'FULL_TIME',
    branchNameSnapshot: branchName,
    status: 'DRAFT',
    hoursPerWorkUnit: new Prisma.Decimal(5),
    standardWorkUnits: 31,
    regularHours: new Prisma.Decimal(155),
    overtimeHours: new Prisma.Decimal(0),
    overtimeWeightedHours: new Prisma.Decimal(0),
    totalHours: new Prisma.Decimal(155),
    actualWorkUnits: new Prisma.Decimal(31),
    probationDays: 0,
    probationWorkUnits: new Prisma.Decimal(0),
    probationHours: new Prisma.Decimal(0),
    officialDays: 31,
    officialWorkUnits: new Prisma.Decimal(31),
    officialHours: new Prisma.Decimal(155),
    probationRate: new Prisma.Decimal(80),
    probationPay: new Prisma.Decimal(0),
    officialPay: new Prisma.Decimal(3665000),
    hourlyRate: new Prisma.Decimal(23000),
    baseSalary: new Prisma.Decimal(3565000),
    seniorityAllowance: new Prisma.Decimal(100000),
    responsibilityAllowance: new Prisma.Decimal(0),
    totalBaseSalary: new Prisma.Decimal(3665000),
    salaryByWorkUnits: new Prisma.Decimal(3665000),
    attendanceBonus: new Prisma.Decimal(500000),
    attendanceBonusDetail: null,
    pointBonus: new Prisma.Decimal(0),
    salesRevenue: new Prisma.Decimal(0),
    salesBonusRate: new Prisma.Decimal(2),
    salesBonus: new Prisma.Decimal(0),
    spaRevenue: new Prisma.Decimal(0),
    spaBonusRate: new Prisma.Decimal(5),
    spaBonus: new Prisma.Decimal(0),
    hotelBonus: new Prisma.Decimal(0),
    otherBonus: new Prisma.Decimal(0),
    totalBonus: new Prisma.Decimal(500000),
    grossPay: new Prisma.Decimal(4165000),
    lateMinutes: 0,
    latePenalty: new Prisma.Decimal(0),
    missingPunchCount: 0,
    missingPunchPenalty: new Prisma.Decimal(0),
    workPenalty: new Prisma.Decimal(0),
    workCompensationPenalty: new Prisma.Decimal(0),
    socialInsuranceApplies: true,
    socialInsuranceSalary: new Prisma.Decimal(5000000),
    socialInsuranceRate: new Prisma.Decimal(10.5),
    socialInsuranceDeduction: new Prisma.Decimal(525000),
    otherDeduction: new Prisma.Decimal(0),
    advanceDeduction: new Prisma.Decimal(0),
    previousDebt: new Prisma.Decimal(0),
    totalDeductions: new Prisma.Decimal(525000),
    netPay: new Prisma.Decimal(3640000),
    paidAmount: null,
    note: null,
    compensationSnapshot: {
      latest: {
        id: 'comp-1',
        effectiveFrom: '2026-01-01',
        hourlyRate: 23000,
        hoursPerWorkUnit: 5,
        seniorityAllowance: 100000,
        responsibilityAllowance: 0,
        salesBonusRate: 2,
        spaBonusRate: 5,
        socialInsuranceApplies: true,
        socialInsuranceSalary: 5000000,
      },
      effectiveSlices: [],
      segments: [],
    },
    dailyBreakdown: [],
    warnings: [],
    calculatedAt: now,
    timesheetConfirmedAt: null,
    timesheetConfirmedById: null,
    paidAt: null,
    paidById: null,
    reopenedAt: null,
    reopenedById: null,
    reopenReason: null,
    needsRecalc: false,
    dirtySince: null,
    recalcUpdatedAt: now,
    recalcLockedAt: null,
    recalcVersion: 1,
    recalcError: null,
    createdAt: now,
    updatedAt: now,
    employee: {
      id: employeeId,
      employeeNo,
      fullName,
      userId: `user-${employeeId}`,
      primaryBranchId: branchId,
      jobTitle: 'Nhân viên',
      department: { id: 'dept-1', name: 'Vận hành' },
      position: { id: 'pos-1', title: 'Chuyên viên' },
      branchAssignments: [],
    },
    branch: branchId
      ? { id: branchId, code: branchId.toUpperCase(), name: branchName ?? '' }
      : null,
    ...overrides,
  };
}

/**
 * Evaluates Prisma-style `where` predicates against our in-memory `StoredPayslip` rows
 * so list/filter/sort/pagination/export/edit-lock acceptance tests run against real
 * `PayslipsService` and `PayslipSyncService` code paths.
 */
function matchesWhere(row: StoredPayslip, where?: Record<string, unknown>): boolean {
  if (!where || Object.keys(where).length === 0) return true;

  for (const [key, cond] of Object.entries(where)) {
    if (cond === undefined) continue;
    if (key === 'AND') {
      const list = Array.isArray(cond) ? cond : [cond];
      if (!list.every((c) => matchesWhere(row, c as Record<string, unknown>))) {
        return false;
      }
      continue;
    }
    if (key === 'OR') {
      const list = Array.isArray(cond) ? cond : [cond];
      if (!list.some((c) => matchesWhere(row, c as Record<string, unknown>))) {
        return false;
      }
      continue;
    }
    if (key === 'NOT') {
      const list = Array.isArray(cond) ? cond : [cond];
      if (list.some((c) => matchesWhere(row, c as Record<string, unknown>))) {
        return false;
      }
      continue;
    }
    if (key === 'employee' && typeof cond === 'object' && cond !== null) {
      const empCond = cond as Record<string, unknown>;
      if (empCond.primaryBranchId !== undefined) {
        if (!matchesScalar(row.employee?.primaryBranchId ?? null, empCond.primaryBranchId)) {
          return false;
        }
      }
      continue;
    }
    if (key === 'warnings' && typeof cond === 'object' && cond !== null) {
      const wCond = cond as Record<string, unknown>;
      const warningsVal = row.warnings;
      if ('not' in wCond && wCond.not === Prisma.AnyNull) {
        if (warningsVal === null || warningsVal === undefined) return false;
      }
      if ('equals' in wCond) {
        if (wCond.equals === Prisma.DbNull || wCond.equals === Prisma.JsonNull) {
          if (warningsVal !== null && warningsVal !== undefined) return false;
        } else if (Array.isArray(wCond.equals)) {
          const arr = Array.isArray(warningsVal) ? warningsVal : null;
          if (!arr || arr.length !== wCond.equals.length) return false;
        }
      }
      continue;
    }

    const rowVal = (row as unknown as Record<string, unknown>)[key];
    if (!matchesScalar(rowVal, cond)) return false;
  }
  return true;
}

function matchesScalar(rowVal: unknown, cond: unknown): boolean {
  if (cond === null) return rowVal === null;
  if (typeof cond !== 'object' || cond instanceof Date || cond instanceof Prisma.Decimal) {
    return Number.isNaN(Number(rowVal)) || typeof rowVal === 'string'
      ? rowVal === cond
      : Number(rowVal) === Number(cond);
  }

  const obj = cond as Record<string, unknown>;
  if ('in' in obj && Array.isArray(obj.in)) {
    return obj.in.includes(rowVal);
  }
  if ('not' in obj) {
    return rowVal !== obj.not;
  }
  if ('contains' in obj && typeof obj.contains === 'string') {
    const str = String(rowVal ?? '');
    if (obj.mode === 'insensitive') {
      return str.toLowerCase().includes(obj.contains.toLowerCase());
    }
    return str.includes(obj.contains);
  }
  if ('startsWith' in obj && typeof obj.startsWith === 'string') {
    return String(rowVal ?? '').startsWith(obj.startsWith);
  }
  if ('lt' in obj) {
    return Number(rowVal) < Number(obj.lt);
  }
  if ('gte' in obj) {
    return Number(rowVal) >= Number(obj.gte);
  }
  return true;
}

function sortRows(
  rows: StoredPayslip[],
  orderBy?: Array<Record<string, 'asc' | 'desc'>>,
): StoredPayslip[] {
  if (!orderBy || orderBy.length === 0) return [...rows];
  return [...rows].sort((a, b) => {
    for (const clause of orderBy) {
      const [field, dir] = Object.entries(clause)[0];
      const av = (a as unknown as Record<string, unknown>)[field];
      const bv = (b as unknown as Record<string, unknown>)[field];
      let cmp = 0;
      if (av instanceof Prisma.Decimal || bv instanceof Prisma.Decimal) {
        cmp = Number(av ?? 0) - Number(bv ?? 0);
      } else if (av instanceof Date || bv instanceof Date) {
        cmp =
          (av instanceof Date ? av.getTime() : 0) -
          (bv instanceof Date ? bv.getTime() : 0);
      } else if (typeof av === 'number' && typeof bv === 'number') {
        cmp = av - bv;
      } else {
        cmp = String(av ?? '').localeCompare(String(bv ?? ''));
      }
      if (cmp !== 0) return dir === 'desc' ? -cmp : cmp;
    }
    return 0;
  });
}

function createStatefulAcceptanceHarness(initialPayslips: StoredPayslip[] = []) {
  const payslips = new Map<string, StoredPayslip>();
  const inputs = new Map<string, StoredInput[]>();
  const lineItems = new Map<string, StoredLineItem[]>();
  const histories = new Map<string, StoredHistory[]>();
  const timesheetPeriods: StoredTimesheetPeriod[] = [];
  const auditLogs: Array<Record<string, unknown>> = [];
  const notifications: Array<Record<string, unknown>> = [];
  let seq = 1;

  for (const ps of initialPayslips) {
    payslips.set(ps.id, ps);
    inputs.set(ps.id, []);
    lineItems.set(ps.id, []);
    histories.set(ps.id, [
      {
        id: `hist-init-${seq++}`,
        payslipId: ps.id,
        action: 'CREATED',
        fromStatus: null,
        toStatus: 'DRAFT',
        fieldKey: null,
        beforeValue: null,
        afterValue: null,
        paidAmount: null,
        reason: 'Khởi tạo phiếu lương',
        metadata: null,
        actorId: null,
        actor: null,
        createdAt: ps.createdAt,
      },
    ]);
  }

  const hydrate = (row: StoredPayslip) => ({
    ...row,
    timesheetConfirmedBy: row.timesheetConfirmedById
      ? { id: row.timesheetConfirmedById, fullName: row.timesheetConfirmedById }
      : null,
    paidBy: row.paidById
      ? { id: row.paidById, fullName: row.paidById }
      : null,
    reopenedBy: row.reopenedById
      ? { id: row.reopenedById, fullName: row.reopenedById }
      : null,
    inputs: [...(inputs.get(row.id) ?? [])],
    lineItems: [...(lineItems.get(row.id) ?? [])].sort(
      (a, b) =>
        a.sortOrder - b.sortOrder ||
        a.createdAt.getTime() - b.createdAt.getTime(),
    ),
    histories: [...(histories.get(row.id) ?? [])].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    ),
  });

  const applyUpdateData = (
    row: StoredPayslip,
    data: Record<string, unknown>,
  ) => {
    for (const [k, v] of Object.entries(data)) {
      if (v === undefined) continue;
      if (
        k === 'recalcVersion' &&
        typeof v === 'object' &&
        v !== null &&
        'increment' in v
      ) {
        row.recalcVersion += Number((v as { increment: number }).increment);
      } else {
        (row as unknown as Record<string, unknown>)[k] = v;
      }
    }
    row.updatedAt = new Date();
  };

  const prisma = {
    payslip: {
      findUnique: jest.fn(
        async (args: {
          where: {
            id?: string;
            employeeId_payrollMonth?: { employeeId: string; payrollMonth: string };
          };
        }) => {
          if (args.where.id) {
            const found = payslips.get(args.where.id);
            return found ? hydrate(found) : null;
          }
          if (args.where.employeeId_payrollMonth) {
            const { employeeId, payrollMonth } = args.where.employeeId_payrollMonth;
            const found = [...payslips.values()].find(
              (p) => p.employeeId === employeeId && p.payrollMonth === payrollMonth,
            );
            return found ? hydrate(found) : null;
          }
          return null;
        },
      ),
      findFirst: jest.fn(async (args?: { where?: Record<string, unknown> }) => {
        const found = [...payslips.values()].find((p) =>
          matchesWhere(p, args?.where),
        );
        return found ? hydrate(found) : null;
      }),
      findMany: jest.fn(
        async (args?: {
          where?: Record<string, unknown>;
          orderBy?: Array<Record<string, 'asc' | 'desc'>>;
          skip?: number;
          take?: number;
        }) => {
          let list = [...payslips.values()].filter((p) =>
            matchesWhere(p, args?.where),
          );
          list = sortRows(list, args?.orderBy);
          const start = args?.skip ?? 0;
          const sliced =
            args?.take !== undefined ? list.slice(start, start + args.take) : list.slice(start);
          return sliced.map((row) => hydrate(row));
        },
      ),
      count: jest.fn(async (args?: { where?: Record<string, unknown> }) => {
        return [...payslips.values()].filter((p) => matchesWhere(p, args?.where)).length;
      }),
      updateMany: jest.fn(
        async (args: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => {
          let count = 0;
          for (const row of payslips.values()) {
            if (matchesWhere(row, args.where)) {
              applyUpdateData(row, args.data);
              count += 1;
            }
          }
          return { count };
        },
      ),
    },
    payslipInput: {
      upsert: jest.fn(
        async (args: {
          where: { payslipId_fieldKey: { payslipId: string; fieldKey: string } };
          create: Record<string, unknown>;
          update: Record<string, unknown>;
        }) => {
          const { payslipId, fieldKey } = args.where.payslipId_fieldKey;
          const bucket = inputs.get(payslipId) ?? [];
          const idx = bucket.findIndex((i) => i.fieldKey === fieldKey);
          const now = new Date();
          if (idx >= 0) {
            bucket[idx] = {
              ...bucket[idx],
              numericValue:
                (args.update.numericValue as Prisma.Decimal | null | undefined) ??
                null,
              textValue: (args.update.textValue as string | null | undefined) ?? null,
              source:
                (args.update.source as 'AUTO' | 'MANUAL' | 'API') ??
                bucket[idx].source,
              reason: (args.update.reason as string | null | undefined) ?? null,
              updatedById:
                (args.update.updatedById as string | null | undefined) ?? null,
              updatedAt: now,
            };
          } else {
            bucket.push({
              id: `inp-${seq++}`,
              payslipId,
              fieldKey,
              numericValue:
                (args.create.numericValue as Prisma.Decimal | null | undefined) ??
                null,
              textValue: (args.create.textValue as string | null | undefined) ?? null,
              source: (args.create.source as 'AUTO' | 'MANUAL' | 'API') ?? 'MANUAL',
              reason: (args.create.reason as string | null | undefined) ?? null,
              updatedById:
                (args.create.updatedById as string | null | undefined) ?? null,
              updatedBy: args.create.updatedById
                ? {
                    id: String(args.create.updatedById),
                    fullName: String(args.create.updatedById),
                  }
                : null,
              createdAt: now,
              updatedAt: now,
            });
          }
          inputs.set(payslipId, bucket);
          return bucket[bucket.length - 1];
        },
      ),
      deleteMany: jest.fn(
        async (args: {
          where: {
            payslipId: string;
            fieldKey?: string | { in: string[] };
            source?: string;
          };
        }) => {
          const bucket = inputs.get(args.where.payslipId) ?? [];
          const kept = bucket.filter((item) => {
            if (typeof args.where.fieldKey === 'string') {
              if (item.fieldKey !== args.where.fieldKey) return true;
            } else if (
              args.where.fieldKey &&
              typeof args.where.fieldKey === 'object' &&
              Array.isArray(args.where.fieldKey.in)
            ) {
              if (!args.where.fieldKey.in.includes(item.fieldKey)) return true;
            }
            if (args.where.source && item.source !== args.where.source) {
              return true;
            }
            return false;
          });
          const removed = bucket.length - kept.length;
          inputs.set(args.where.payslipId, kept);
          return { count: removed };
        },
      ),
    },
    payslipLineItem: {
      create: jest.fn(async (args: { data: Record<string, unknown> }) => {
        const payslipId = String(args.data.payslipId);
        const now = new Date(Date.now() + seq);
        const createdById = (args.data.createdById as string | null) ?? null;
        const entry: StoredLineItem = {
          id: `li-${seq++}`,
          payslipId,
          type: args.data.type as PayslipLineItemType,
          amount: Number(args.data.amount),
          reason: (args.data.reason as string | null) ?? null,
          advanceDate: (args.data.advanceDate as Date | null) ?? null,
          sortOrder: Number(args.data.sortOrder ?? 0),
          createdById,
          createdBy: createdById
            ? { id: createdById, fullName: createdById }
            : null,
          updatedById: (args.data.updatedById as string | null) ?? null,
          createdAt: now,
          updatedAt: now,
        };
        const bucket = lineItems.get(payslipId) ?? [];
        bucket.push(entry);
        lineItems.set(payslipId, bucket);
        return entry;
      }),
      updateMany: jest.fn(
        async (args: {
          where: { id: string; payslipId: string };
          data: Record<string, unknown>;
        }) => {
          const bucket = lineItems.get(args.where.payslipId) ?? [];
          let count = 0;
          for (const item of bucket) {
            if (
              item.id === args.where.id &&
              item.payslipId === args.where.payslipId
            ) {
              if (args.data.type !== undefined)
                item.type = args.data.type as PayslipLineItemType;
              if (args.data.amount !== undefined)
                item.amount = Number(args.data.amount);
              if (args.data.reason !== undefined)
                item.reason = (args.data.reason as string | null) ?? null;
              if (args.data.advanceDate !== undefined)
                item.advanceDate = (args.data.advanceDate as Date | null) ?? null;
              if (args.data.sortOrder !== undefined)
                item.sortOrder = Number(args.data.sortOrder);
              if (args.data.updatedById !== undefined)
                item.updatedById = (args.data.updatedById as string | null) ?? null;
              item.updatedAt = new Date();
              count += 1;
            }
          }
          return { count };
        },
      ),
      deleteMany: jest.fn(
        async (args: {
          where: { id?: string; payslipId: string; type?: PayslipLineItemType };
        }) => {
          const bucket = lineItems.get(args.where.payslipId) ?? [];
          const kept = bucket.filter((item) => {
            if (args.where.id && item.id !== args.where.id) return true;
            if (args.where.type && item.type !== args.where.type) return true;
            return false;
          });
          const removed = bucket.length - kept.length;
          lineItems.set(args.where.payslipId, kept);
          return { count: removed };
        },
      ),
    },
    timesheetPeriod: {
      findFirst: jest.fn(
        async (args?: {
          where?: {
            status?: string;
            startDate?: { lte?: Date };
            endDate?: { gte?: Date };
          };
        }) => {
          const where = args?.where;
          return (
            timesheetPeriods.find((tp) => {
              if (where?.status && tp.status !== where.status) return false;
              if (where?.startDate?.lte && tp.startDate > where.startDate.lte)
                return false;
              if (where?.endDate?.gte && tp.endDate < where.endDate.gte)
                return false;
              return true;
            }) ?? null
          );
        },
      ),
    },
    payslipHistory: {
      findMany: jest.fn(async (args: { where: { payslipId: string } }) => {
        return [...(histories.get(args.where.payslipId) ?? [])].sort(
          (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
        );
      }),
      create: jest.fn(async (args: { data: Record<string, unknown> }) => {
        const payslipId = String(args.data.payslipId);
        const entry: StoredHistory = {
          id: `hist-${seq++}`,
          payslipId,
          action: args.data.action as StoredHistory['action'],
          fromStatus: (args.data.fromStatus as StoredHistory['fromStatus']) ?? null,
          toStatus: (args.data.toStatus as StoredHistory['toStatus']) ?? null,
          fieldKey: (args.data.fieldKey as string | null) ?? null,
          beforeValue: args.data.beforeValue ?? null,
          afterValue: args.data.afterValue ?? null,
          paidAmount: (args.data.paidAmount as Prisma.Decimal | null) ?? null,
          reason: (args.data.reason as string | null) ?? null,
          metadata: args.data.metadata ?? null,
          actorId: (args.data.actorId as string | null) ?? null,
          actor: args.data.actorId
            ? { id: String(args.data.actorId), fullName: String(args.data.actorId) }
            : null,
          createdAt: new Date(Date.now() + seq),
        };
        const bucket = histories.get(payslipId) ?? [];
        bucket.push(entry);
        histories.set(payslipId, bucket);
        return entry;
      }),
      createMany: jest.fn(async (args: { data: Array<Record<string, unknown>> }) => {
        for (const item of args.data) {
          await prisma.payslipHistory.create({ data: item });
        }
        return { count: args.data.length };
      }),
    },
    rewardPenaltyLine: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    employee: {
      findFirst: jest.fn(async (args: { where: { id: string } }) => {
        const found = [...payslips.values()].find(
          (p) => p.employeeId === args.where.id,
        );
        return found?.employee ?? null;
      }),
    },
    $transaction: jest.fn(async (fn: (client: unknown) => Promise<unknown>) =>
      fn(prisma),
    ),
  };

  const realEngine = new PayslipCalculationEngine(
    {} as unknown as PrismaService,
    {} as unknown as DailyAttendanceCalculator,
    {} as unknown as PayrollSettingsService,
    {} as unknown as RewardPenaltyService,
  );

  // Per-employee-month calculation inputs registry so `calculateForEmployeeMonth` runs REAL engine math
  const engineInputs = new Map<
    string,
    {
      employee: PayslipEngineEmployeeInput;
      compensations: PayslipEngineCompensationInput[];
      dailyAttendances: DailyAttendanceDayResult[];
      rewardPenalty: {
        pointBonus: number;
        otherBonus: number;
        workPenalty: number;
        damageShipCompensation: number;
        otherDeduction: number;
        totalBonus: number;
        totalPenalty: number;
        netAdjustment: number;
        lineCount: number;
      };
      autoPreviousDebt?: number;
    }
  >();

  const engineAdapter = {
    calculateForEmployeeMonth: jest.fn(
      async (
        employeeId: string,
        payrollMonth: string,
        options?: {
          payslipId?: string;
          manualInputsOverride?: PayslipEngineInputOverride[];
          lineItemsOverride?: PayslipEngineLineItemInput[];
        },
      ) => {
        const cfg = engineInputs.get(`${employeeId}::${payrollMonth}`);
        if (!cfg) {
          throw new Error(`Missing engine fixture for ${employeeId}::${payrollMonth}`);
        }
        const ps = options?.payslipId
          ? payslips.get(options.payslipId)
          : [...payslips.values()].find(
              (p) => p.employeeId === employeeId && p.payrollMonth === payrollMonth,
            );
        const storedInputs: PayslipEngineInputOverride[] =
          options?.manualInputsOverride ??
          (ps ? inputs.get(ps.id) ?? [] : []).map((i) => ({
            fieldKey: i.fieldKey,
            numericValue: i.numericValue !== null ? Number(i.numericValue) : null,
            textValue: i.textValue,
            source: i.source,
            reason: i.reason,
          }));
        const storedLineItems: PayslipEngineLineItemInput[] =
          options?.lineItemsOverride ??
          (ps ? lineItems.get(ps.id) ?? [] : []).map((item) => ({
            id: item.id,
            type: item.type,
            amount: item.amount,
            reason: item.reason,
            advanceDate: item.advanceDate
              ? item.advanceDate.toISOString().slice(0, 10)
              : null,
            sortOrder: item.sortOrder,
          }));

        // Determine automatic signed previousDebt (Nợ/Dư kỳ trước) from previous month's confirmed/paid payslip if any
        const [y, m] = payrollMonth.split('-').map(Number);
        const prevDate = new Date(Date.UTC(y, m - 2, 1));
        const prevMonth = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}`;
        const prevSlip = [...payslips.values()].find(
          (p) => p.employeeId === employeeId && p.payrollMonth === prevMonth,
        );
        const carriedBalance =
          cfg.autoPreviousDebt !== undefined
            ? cfg.autoPreviousDebt
            : computePreviousPeriodCarryover(prevSlip);

        return realEngine.calculate({
          payrollMonth,
          employee: cfg.employee,
          settings: DEFAULT_SETTINGS,
          compensations: cfg.compensations,
          dailyAttendances: cfg.dailyAttendances,
          rewardPenalty: cfg.rewardPenalty,
          manualInputs: storedInputs,
          lineItems: storedLineItems,
          autoPreviousDebt: carriedBalance,
        });
      },
    ),
  };

  const realSync = new PayslipSyncService(prisma as unknown as PrismaService);
  const ensureDraftSpy = jest.spyOn(realSync, 'ensureDraft').mockImplementation(
    async (employeeId: string, payrollMonth: string) => {
      const existing = [...payslips.values()].find(
        (p) => p.employeeId === employeeId && p.payrollMonth === payrollMonth,
      );
      if (existing) {
        return {
          created: false,
          payslipId: existing.id,
          markedDirty: existing.status === 'DRAFT',
        };
      }
      const cfg = engineInputs.get(`${employeeId}::${payrollMonth}`);
      const id = `ps-${employeeId}-${payrollMonth}`;
      const created = makeStoredPayslip({
        id,
        idLabel: `${payrollMonth.slice(2, 4)}${payrollMonth.slice(5, 7)}.${cfg?.employee.employeeNo ?? 'NV'}`,
        payrollMonth,
        employeeId,
        branchId: cfg?.employee.primaryBranchId ?? 'branch-hk',
        employeeNoSnapshot: cfg?.employee.employeeNo ?? 'NV',
        fullNameSnapshot: cfg?.employee.fullName ?? 'Nhân viên',
        employmentTypeSnapshot: cfg?.employee.employmentType ?? 'FULL_TIME',
        branchNameSnapshot: cfg?.employee.primaryBranchName ?? 'Chi nhánh Hoàn Kiếm',
        status: 'DRAFT',
        needsRecalc: true,
        calculatedAt: null,
      });
      payslips.set(id, created);
      inputs.set(id, []);
      lineItems.set(id, []);
      histories.set(id, []);
      return { created: true, payslipId: id, markedDirty: true };
    },
  );
  const markNeedsRecalcSpy = jest
    .spyOn(realSync, 'markNeedsRecalc')
    .mockImplementation(async (employeeIds: string[], months: string[]) => {
      let count = 0;
      for (const ps of payslips.values()) {
        if (
          ps.status === 'DRAFT' &&
          employeeIds.includes(ps.employeeId) &&
          months.includes(ps.payrollMonth)
        ) {
          ps.needsRecalc = true;
          count += 1;
        }
      }
      return count;
    });

  const audit = {
    record: jest.fn(async (entry: Record<string, unknown>) => {
      auditLogs.push(entry);
    }),
  };

  const notificationService = {
    notifyUser: jest.fn(async (userId: string, payload: Record<string, unknown>) => {
      notifications.push({ userId, ...payload });
    }),
  };

  const service = new PayslipsService(
    prisma as unknown as PrismaService,
    engineAdapter as unknown as PayslipCalculationEngine,
    realSync,
    audit as unknown as AuditService,
    notificationService as unknown as NotificationService,
  );

  const controller = new PayslipsController(service);
  const guard = new PermissionsGuard(new Reflector());

  return {
    payslips,
    inputs,
    lineItems,
    timesheetPeriods,
    histories,
    auditLogs,
    notifications,
    engineInputs,
    realEngine,
    realSync,
    ensureDraftSpy,
    markNeedsRecalcSpy,
    prisma,
    service,
    controller,
    guard,
  };
}

function makeExecCtx(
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

// =============================================================================
// GĐ3 Full Acceptance Test Suite (Plan Sections 10 & 18)
// =============================================================================

describe('Phase 3 Acceptance Suite — Sections 10 & 18 (End-to-End)', () => {
  it('1. Section 10 Sample Payslip arithmetic (23.000/h, 160.5h, 32.1/31 -> -652.000đ) & negative debt carryover to next month', async () => {
    const h = createStatefulAcceptanceHarness();
    const admin = makeAdminUser();

    const sampleEmployee: PayslipEngineEmployeeInput = {
      id: 'emp-10',
      employeeNo: 'NV010',
      fullName: 'Nguyễn Minh An',
      employmentType: 'FULL_TIME',
      workStatus: 'PERMANENT',
      joinDate: '2025-01-01',
      probationDays: 20,
      officialDate: '2025-01-21',
      primaryBranchId: 'branch-hk',
      primaryBranchName: 'Chi nhánh Hoàn Kiếm',
    };

    const sampleComp: PayslipEngineCompensationInput = {
      id: 'comp-10',
      effectiveFrom: '2026-01-01',
      hourlyRate: 23000,
      hoursPerWorkUnit: 5,
      seniorityAllowance: 100000,
      responsibilityAllowance: 0,
      salesBonusRate: 2,
      spaBonusRate: 5,
      socialInsuranceApplies: true,
      socialInsuranceSalary: 5000000,
    };

    // 2026-12: 30 days * 5h + 1 day * 10.5h = 160.5h = 32.1/31 work units
    h.engineInputs.set('emp-10::2026-12', {
      employee: sampleEmployee,
      compensations: [sampleComp],
      dailyAttendances: buildMonthDays('emp-10', '2026-12', (d) => ({
        regularWorkedMinutes: d === 31 ? 630 : 300,
        scheduledMinutes: d === 31 ? 630 : 300,
        lateMinutes: d === 5 ? 10 : 0,
        latePenalty: d === 5 ? 50000 : 0,
        missingPunch: d === 10,
        missingPunchPenalty: d === 10 ? 50000 : 0,
      })),
      rewardPenalty: {
        pointBonus: 200000,
        otherBonus: 100000,
        workPenalty: 300000,
        damageShipCompensation: 450000,
        otherDeduction: 150000,
        totalBonus: 300000,
        totalPenalty: 900000,
        netAdjustment: -600000,
        lineCount: 5,
      },
      autoPreviousDebt: -222000,
    });

    // Seed emp-10 in employee lookup and ensure 2026-12 payslip
    h.prisma.employee.findFirst.mockResolvedValue({
      id: 'emp-10',
      primaryBranchId: 'branch-hk',
      branchAssignments: [],
    });

    const decDraft = await h.service.ensureForEmployeeMonth(
      { employeeId: 'emp-10', payrollMonth: '2026-12' },
      admin,
      AUDIT_CTX,
    );

    // Apply Section 10 manual inputs (salesRevenue 10M, spaRevenue 4M, hotelBonus 100k, advanceDeduction 4M)
    const decComputed = await h.service.updateInputs(
      decDraft.id,
      {
        reason: 'Nhập dữ liệu doanh số và tạm ứng phiếu mẫu Mục 10',
        inputs: [
          { fieldKey: 'salesRevenue', value: 10000000 },
          { fieldKey: 'spaRevenue', value: 4000000 },
          { fieldKey: 'hotelBonus', value: 100000 },
          { fieldKey: 'advanceDeduction', value: 4000000 },
        ],
      },
      admin,
      AUDIT_CTX,
    );

    expect(decComputed.idLabel).toBe('2612.NV010');
    expect(decComputed.totalHours).toBe(160.5);
    expect(decComputed.actualWorkUnits).toBe(32.1);
    expect(decComputed.standardWorkUnits).toBe(31);
    expect(decComputed.baseSalary).toBe(3565000);
    expect(decComputed.salaryByWorkUnits).toBe(3795048);
    expect(decComputed.totalBonus).toBe(1300000);
    expect(decComputed.grossPay).toBe(5095000);
    expect(decComputed.grossTotal).toBe(5095000);
    expect(decComputed.socialInsuranceDeduction).toBe(525000);
    expect(decComputed.previousDebt).toBe(-222000);
    expect(decComputed.previousBalance).toBe(-222000);
    expect(decComputed.totalDeductions).toBe(5747000);
    expect(decComputed.netPay).toBe(-652000);
    expect(decComputed.warnings.some((w) => w.code === 'NEGATIVE_NET_PAY')).toBe(
      true,
    );

    // Prepare 2027-01 DRAFT payslip (31 days * 5h = 155h = 31/31 work units, no extra penalties)
    h.engineInputs.set('emp-10::2027-01', {
      employee: sampleEmployee,
      compensations: [sampleComp],
      dailyAttendances: buildMonthDays('emp-10', '2027-01', () => ({
        regularWorkedMinutes: 300,
        scheduledMinutes: 300,
      })),
      rewardPenalty: {
        pointBonus: 0,
        otherBonus: 0,
        workPenalty: 0,
        damageShipCompensation: 0,
        otherDeduction: 0,
        totalBonus: 0,
        totalPenalty: 0,
        netAdjustment: 0,
        lineCount: 0,
      },
    });
    const janDraftBeforeConfirm = await h.service.ensureForEmployeeMonth(
      { employeeId: 'emp-10', payrollMonth: '2027-01' },
      admin,
      AUDIT_CTX,
    );
    expect(janDraftBeforeConfirm.previousDebt).toBe(0);

    // Confirm 2026-12 (-652,000) -> PENDING_CONFIRM must NOT push phantom carryover before DEBT settlement
    const decConfirmed = await h.service.confirm(
      decDraft.id,
      { note: 'Chốt công tháng 12' },
      admin,
      AUDIT_CTX,
    );
    expect(decConfirmed.status).toBe('PENDING_CONFIRM');

    const janImmediatelyAfterConfirm = await h.service.getDetailById(
      janDraftBeforeConfirm.id,
      admin,
    );
    expect(janImmediatelyAfterConfirm.previousDebt).toBe(0);
    expect(janImmediatelyAfterConfirm.previousBalance).toBe(0);

    // Mark 2026-12 as DEBT -> synchronously carries -652,000 debt into 2027-01 DRAFT!
    const decMarkedDebt = await h.service.markDebt(
      decDraft.id,
      { note: 'Chốt ghi nợ lương âm tháng 12' },
      admin,
      AUDIT_CTX,
    );
    expect(decMarkedDebt.status).toBe('DEBT');

    const janImmediatelyAfterDebt = await h.service.getDetailById(
      janDraftBeforeConfirm.id,
      admin,
    );
    expect(janImmediatelyAfterDebt.previousDebt).toBe(-652000);
    expect(janImmediatelyAfterDebt.previousBalance).toBe(-652000);
    expect(janImmediatelyAfterDebt.netPay).toBe(
      janDraftBeforeConfirm.netPay - 652000,
    );

    // Explicit recalculate on 2027-01 DRAFT keeps exact same signed carry-over
    const janAfterCarryover = await h.service.recalculate(
      janDraftBeforeConfirm.id,
      { reason: 'Đồng bộ nợ/dư kỳ trước từ 2026-12' },
      admin,
      AUDIT_CTX,
    );
    expect(janAfterCarryover.previousDebt).toBe(-652000);
    expect(janAfterCarryover.previousBalance).toBe(-652000);
    expect(janAfterCarryover.netPay).toBe(
      janDraftBeforeConfirm.netPay - 652000,
    );
  });

  it('2. Full lifecycle: ensure -> MANUAL PATCH -> recalculate preserves MANUAL -> confirm -> 409 edit-lock -> pay -> reopen RBAC (HR PENDING_CONFIRM pass, HR PAID 403, Admin PAID pass)', async () => {
    const h = createStatefulAcceptanceHarness();
    const admin = makeAdminUser();
    const hr = makeHrUser();
    const manager = makeManagerUser('branch-hk');

    const emp: PayslipEngineEmployeeInput = {
      id: 'emp-20',
      employeeNo: 'NV020',
      fullName: 'Lê Thu Hà',
      employmentType: 'FULL_TIME',
      workStatus: 'PERMANENT',
      joinDate: '2025-03-01',
      probationDays: 20,
      officialDate: '2025-03-21',
      primaryBranchId: 'branch-hk',
      primaryBranchName: 'Chi nhánh Hoàn Kiếm',
    };
    const comp: PayslipEngineCompensationInput = {
      id: 'comp-20',
      effectiveFrom: '2026-01-01',
      hourlyRate: 30000,
      hoursPerWorkUnit: 5,
      seniorityAllowance: 200000,
      responsibilityAllowance: 300000,
      salesBonusRate: 3,
      spaBonusRate: 0,
      socialInsuranceApplies: true,
      socialInsuranceSalary: 5000000,
    };

    let dynamicPointBonus = 100000;
    h.engineInputs.set('emp-20::2026-12', {
      employee: emp,
      compensations: [comp],
      dailyAttendances: buildMonthDays('emp-20', '2026-12', () => ({
        regularWorkedMinutes: 300,
        scheduledMinutes: 300,
      })),
      get rewardPenalty() {
        return {
          pointBonus: dynamicPointBonus,
          otherBonus: 0,
          workPenalty: 0,
          damageShipCompensation: 0,
          otherDeduction: 0,
          totalBonus: dynamicPointBonus,
          totalPenalty: 0,
          netAdjustment: dynamicPointBonus,
          lineCount: 1,
        };
      },
    });
    h.prisma.employee.findFirst.mockResolvedValue({
      id: 'emp-20',
      primaryBranchId: 'branch-hk',
      branchAssignments: [],
    });

    // Step A: ensure
    const ensured = await h.service.ensureForEmployeeMonth(
      { employeeId: 'emp-20', payrollMonth: '2026-12' },
      manager,
      AUDIT_CTX,
    );
    expect(ensured.status).toBe('DRAFT');
    expect(ensured.pointBonus).toBe(100000);

    // Step B: PATCH MANUAL input with reason
    const patched = await h.service.updateInputs(
      ensured.id,
      {
        reason: 'Nhập doanh số quầy đợt 1',
        inputs: [{ fieldKey: 'salesRevenue', value: 20000000 }],
      },
      manager,
      AUDIT_CTX,
    );
    expect(patched.salesRevenue).toBe(20000000);
    expect(patched.salesBonus).toBe(600000); // 20M * 3%
    expect(patched.fieldSources.salesRevenue).toBe('MANUAL');

    // Step C: GĐ2 pointBonus changes -> recalculate updates AUTO pointBonus while PRESERVING MANUAL salesRevenue!
    dynamicPointBonus = 350000;
    const recalculated = await h.service.recalculate(
      ensured.id,
      { reason: 'Tính lại sau khi duyệt thêm thưởng điểm' },
      manager,
      AUDIT_CTX,
    );
    expect(recalculated.pointBonus).toBe(350000);
    expect(recalculated.salesRevenue).toBe(20000000);
    expect(recalculated.salesBonus).toBe(600000);
    expect(recalculated.fieldSources.salesRevenue).toBe('MANUAL');

    // Step D: confirm (DRAFT -> PENDING_CONFIRM)
    const confirmed = await h.service.confirm(
      ensured.id,
      { note: 'Đã kiểm đủ 31 ngày công' },
      manager,
      AUDIT_CTX,
    );
    expect(confirmed.status).toBe('PENDING_CONFIRM');

    // Step E: Edit-lock 409 blocks retroactive attendance/leave/GĐ2 mutations once confirmed!
    await expect(
      h.realSync.assertPayrollMonthEditableForEmployees('2026-12', ['emp-20']),
    ).rejects.toThrow(ConflictException);

    // Also blocks recalculation or manual edits while PENDING_CONFIRM
    await expect(
      h.service.recalculate(ensured.id, {}, admin, AUDIT_CTX),
    ).rejects.toThrow(ConflictException);
    await expect(
      h.service.updateInputs(
        ensured.id,
        { reason: 'Sửa sau chốt', inputs: [{ fieldKey: 'otherBonus', value: 50000 }] },
        admin,
        AUDIT_CTX,
      ),
    ).rejects.toThrow(ConflictException);

    // Step F: HR can reopen PENDING_CONFIRM -> DRAFT, then re-confirm
    const hrReopenedDraft = await h.service.reopen(
      ensured.id,
      { reason: 'Mở lại để bổ sung bù công' },
      hr,
      AUDIT_CTX,
    );
    expect(hrReopenedDraft.status).toBe('DRAFT');
    // Edit-lock is lifted in DRAFT
    await expect(
      h.realSync.assertPayrollMonthEditableForEmployees('2026-12', ['emp-20']),
    ).resolves.toBeUndefined();

    await h.service.confirm(ensured.id, { note: 'Xác nhận lại lần 2' }, hr, AUDIT_CTX);
    await h.service.employeeConfirm(
      ensured.id,
      { onBehalf: true, reason: 'HR xác nhận thay nhân viên' },
      hr,
      AUDIT_CTX,
    );

    // Step G: pay (CONFIRMED -> PAID); manager is 403, HR succeeds
    await expect(
      h.service.markPaid(
        ensured.id,
        { paymentMethod: 'BANK_TRANSFER' },
        manager,
        AUDIT_CTX,
      ),
    ).rejects.toThrow(ForbiddenException);

    const paid = await h.service.markPaid(
      ensured.id,
      {
        paymentMethod: 'BANK_TRANSFER',
        paidAmount: recalculated.netPay,
        note: 'Chuyển khoản kỳ 12/2026',
      },
      hr,
      AUDIT_CTX,
    );
    expect(paid.status).toBe('PAID');
    expect(paid.paidAmount).toBe(recalculated.netPay);

    // Step H: Reopen PAID -> HR gets 403 Forbidden, Admin succeeds (-> DRAFT default or explicit PENDING_CONFIRM)
    await expect(
      h.service.reopen(
        ensured.id,
        { reason: 'HR thử mở lại phiếu đã trả' },
        hr,
        AUDIT_CTX,
      ),
    ).rejects.toThrow(ForbiddenException);

    const adminReopenedPaid = await h.service.reopen(
      ensured.id,
      {
        reason: 'Admin điều chỉnh số tiền thực trả',
        targetStatus: 'PENDING_CONFIRM',
      },
      admin,
      AUDIT_CTX,
    );
    expect(adminReopenedPaid.status).toBe('PENDING_CONFIRM');
    expect(adminReopenedPaid.paidAmount).toBeNull();
  });

  it('3. P2 Board List GET /payroll/payslips: filters, multi-page full-filter summary, and pageSize=500', async () => {
    const h = createStatefulAcceptanceHarness([
      makeStoredPayslip({
        id: 'ps-1',
        employeeId: 'emp-1',
        employeeNoSnapshot: 'NV001',
        fullNameSnapshot: 'An Nguyễn',
        branchId: 'branch-hk',
        branchNameSnapshot: 'Hoàn Kiếm',
        employmentTypeSnapshot: 'FULL_TIME',
        status: 'DRAFT',
        grossPay: new Prisma.Decimal(5000000),
        totalBonus: new Prisma.Decimal(500000),
        totalDeductions: new Prisma.Decimal(500000),
        netPay: new Prisma.Decimal(4500000),
      }),
      makeStoredPayslip({
        id: 'ps-2',
        employeeId: 'emp-2',
        employeeNoSnapshot: 'NV002',
        fullNameSnapshot: 'Bình Trần',
        branchId: 'branch-hk',
        branchNameSnapshot: 'Hoàn Kiếm',
        employmentTypeSnapshot: 'PART_TIME',
        status: 'PENDING_CONFIRM',
        grossPay: new Prisma.Decimal(3000000),
        totalBonus: new Prisma.Decimal(200000),
        totalDeductions: new Prisma.Decimal(3652000),
        netPay: new Prisma.Decimal(-652000),
        warnings: [{ code: 'NEGATIVE_NET_PAY', message: 'Thực nhận âm' }],
      }),
      makeStoredPayslip({
        id: 'ps-3',
        employeeId: 'emp-3',
        employeeNoSnapshot: 'NV003',
        fullNameSnapshot: 'Cường Lê',
        branchId: 'branch-cg',
        branchNameSnapshot: 'Cầu Giấy',
        employmentTypeSnapshot: 'FULL_TIME',
        status: 'PAID',
        grossPay: new Prisma.Decimal(7000000),
        totalBonus: new Prisma.Decimal(1000000),
        totalDeductions: new Prisma.Decimal(800000),
        netPay: new Prisma.Decimal(6200000),
        paidAmount: new Prisma.Decimal(6200000),
      }),
      makeStoredPayslip({
        id: 'ps-4',
        employeeId: 'emp-4',
        employeeNoSnapshot: 'NV004',
        fullNameSnapshot: 'Dung Phạm',
        branchId: 'branch-cg',
        branchNameSnapshot: 'Cầu Giấy',
        employmentTypeSnapshot: 'FULL_TIME',
        status: 'PAID',
        grossPay: new Prisma.Decimal(6000000),
        totalBonus: new Prisma.Decimal(400000),
        totalDeductions: new Prisma.Decimal(600000),
        netPay: new Prisma.Decimal(5400000),
        paidAmount: new Prisma.Decimal(5400000),
      }),
      makeStoredPayslip({
        id: 'ps-5',
        payrollMonth: '2026-11',
        idLabel: '2611.NV001',
        employeeId: 'emp-1',
        employeeNoSnapshot: 'NV001',
        fullNameSnapshot: 'An Nguyễn',
        branchId: 'branch-hk',
        status: 'PAID',
        grossPay: new Prisma.Decimal(4800000),
        totalBonus: new Prisma.Decimal(300000),
        totalDeductions: new Prisma.Decimal(500000),
        netPay: new Prisma.Decimal(4300000),
        paidAmount: new Prisma.Decimal(4300000),
      }),
    ]);

    const admin = makeAdminUser();

    // Multi-page (pageSize=2 on 4 rows in 2026-12): summary MUST reflect all 4 rows, not just 2!
    const page1 = await h.service.listPayslips(
      { payrollMonth: '2026-12', sortBy: 'netPay', sortOrder: 'desc', page: 1, pageSize: 2 },
      admin,
    );
    expect(page1.items.map((i) => i.id)).toEqual(['ps-3', 'ps-4']);
    expect(page1.total).toBe(4);
    expect(page1.totalPages).toBe(2);
    expect(page1.summary).toMatchObject({
      totalCount: 4,
      draftCount: 1,
      pendingConfirmCount: 1,
      paidCount: 2,
      byStatus: { DRAFT: 1, PENDING_CONFIRM: 1, PAID: 2 },
      negativeNetPayCount: 1,
      warningCount: 1,
      totalGrossPay: 21000000,
      totalGrossTotal: 21000000,
      totalNetPay: 15448000,
      totalPaidAmount: 11600000,
    });

    // Search + employmentType + negativeNetPay + hasWarning filters
    const negFiltered = await h.service.listPayslips(
      {
        payrollMonth: '2026-12',
        employmentType: 'PART_TIME',
        negativeNetPay: true,
        hasWarning: true,
        q: 'bình',
      },
      admin,
    );
    expect(negFiltered.items.map((i) => i.id)).toEqual(['ps-2']);
    expect(negFiltered.summary.totalNetPay).toBe(-652000);

    // Large pageSize=500 for printing full filtered board
    const fullPrintList = await h.service.listPayslips(
      { payrollMonth: '2026-12', pageSize: 500 },
      admin,
    );
    expect(fullPrintList.pageSize).toBe(500);
    expect(fullPrintList.items).toHaveLength(4);
  });

  it('4. Excel Export GET /payroll/payslips/export: Admin/HR get valid .xlsx + AuditLog; Manager/Employee get 403', async () => {
    const h = createStatefulAcceptanceHarness([
      makeStoredPayslip({
        id: 'ps-1',
        employeeNoSnapshot: 'NV001',
        fullNameSnapshot: 'Nguyễn Văn An',
        netPay: new Prisma.Decimal(4500000),
        paidAmount: new Prisma.Decimal(4500000),
        status: 'PAID',
      }),
      makeStoredPayslip({
        id: 'ps-2',
        employeeId: 'emp-2',
        employeeNoSnapshot: 'NV002',
        fullNameSnapshot: 'Trần Thị Bình',
        netPay: new Prisma.Decimal(-652000),
        paidAmount: null,
        status: 'PENDING_CONFIRM',
        warnings: [{ code: 'NEGATIVE_NET_PAY', message: 'Thực nhận âm -652.000đ' }],
      }),
    ]);

    const admin = makeAdminUser();
    const hr = makeHrUser();
    const manager = makeManagerUser('branch-hk');
    const employee = makeEmployeeUser('emp-1');

    // Guard blocks manager & employee
    expect(() =>
      h.guard.canActivate(makeExecCtx('exportExcel', manager)),
    ).toThrow(ForbiddenException);
    expect(() =>
      h.guard.canActivate(makeExecCtx('exportExcel', employee)),
    ).toThrow(ForbiddenException);

    // Service defense-in-depth also blocks manager & employee
    await expect(
      h.service.exportExcel({ payrollMonth: '2026-12' }, manager, AUDIT_CTX),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      h.service.exportExcel({ payrollMonth: '2026-12' }, employee, AUDIT_CTX),
    ).rejects.toThrow(ForbiddenException);

    // Admin & HR succeed with valid XLSX buffer (PK\x03\x04)
    for (const actor of [admin, hr]) {
      const exported = await h.service.exportExcel(
        { payrollMonth: '2026-12' },
        actor,
        { ...AUDIT_CTX, actorId: actor.id },
      );
      expect(
        exported.buffer
          .subarray(0, 4)
          .equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])),
      ).toBe(true);

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(exported.buffer as unknown as ArrayBuffer);
      const sheet = wb.worksheets[0];
      expect(sheet.rowCount).toBe(4); // header + 2 rows + totals row
      expect(sheet.getRow(4).getCell(5).value).toBe('Tổng cộng (2 phiếu)');
      expect(sheet.getRow(4).getCell(32).value).toBe(3848000);
    }

    const exportAudits = h.auditLogs.filter(
      (a) =>
        a.action === 'EXPORT' &&
        (a.after as { action?: string })?.action === 'payslip.export',
    );
    expect(exportAudits).toHaveLength(2);
  });

  it('5. Batch Print POST /payroll/payslips/print-batch (Mục 18): 400/404/403 boundaries, ordered dedup, AuditLog + PRINT_BATCH history', async () => {
    const h = createStatefulAcceptanceHarness([
      makeStoredPayslip({
        id: 'ps-hk-1',
        employeeId: 'emp-1',
        employeeNoSnapshot: 'NV001',
        branchId: 'branch-hk',
      }),
      makeStoredPayslip({
        id: 'ps-hk-2',
        employeeId: 'emp-2',
        employeeNoSnapshot: 'NV002',
        branchId: 'branch-hk',
      }),
      makeStoredPayslip({
        id: 'ps-cg-1',
        employeeId: 'emp-3',
        employeeNoSnapshot: 'NV003',
        branchId: 'branch-cg',
        branchNameSnapshot: 'Cầu Giấy',
      }),
    ]);

    const admin = makeAdminUser();
    const hr = makeHrUser();
    const managerHk = makeManagerUser('branch-hk');
    const emp1 = makeEmployeeUser('emp-1');

    // Empty -> 400; 101 IDs -> 400; nonexistent -> 404
    await expect(
      h.service.printBatch({ payslipIds: [] }, admin, AUDIT_CTX),
    ).rejects.toThrow(BadRequestException);
    await expect(
      h.service.printBatch(
        { payslipIds: Array.from({ length: 101 }, (_, i) => `id-${i}`) },
        admin,
        AUDIT_CTX,
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      h.service.printBatch({ payslipIds: ['ps-hk-1', 'ps-ghost'] }, admin, AUDIT_CTX),
    ).rejects.toThrow(NotFoundException);

    // HR prints cross-branch batch with duplicate IDs -> deduplicated in original order + AuditLog + PRINT_BATCH history
    const hrBatch = await h.service.printBatch(
      { payslipIds: ['ps-cg-1', 'ps-hk-1', 'ps-cg-1'] },
      hr,
      { ...AUDIT_CTX, actorId: hr.id },
    );
    expect(hrBatch.total).toBe(2);
    expect(hrBatch.items.map((i) => i.id)).toEqual(['ps-cg-1', 'ps-hk-1']);
    expect(
      (h.histories.get('ps-cg-1') ?? []).some((e) => e.action === 'PRINT_BATCH'),
    ).toBe(true);
    expect(
      (h.histories.get('ps-hk-1') ?? []).some((e) => e.action === 'PRINT_BATCH'),
    ).toBe(true);
    expect(
      h.auditLogs.some(
        (a) =>
          a.action === 'EXPORT' &&
          (a.after as { action?: string })?.action === 'payslip.print_batch',
      ),
    ).toBe(true);

    // Manager (branch-hk): own-branch batch passes; mixing 1 branch-cg payslip -> 403 Forbidden (zero history added!)
    const mgrOk = await h.service.printBatch(
      { payslipIds: ['ps-hk-1', 'ps-hk-2'] },
      managerHk,
      { ...AUDIT_CTX, actorId: managerHk.id },
    );
    expect(mgrOk.total).toBe(2);

    const historyCountBefore = (h.histories.get('ps-hk-1') ?? []).length;
    await expect(
      h.service.printBatch(
        { payslipIds: ['ps-hk-1', 'ps-cg-1'] },
        managerHk,
        { ...AUDIT_CTX, actorId: managerHk.id },
      ),
    ).rejects.toThrow(ForbiddenException);
    expect((h.histories.get('ps-hk-1') ?? []).length).toBe(historyCountBefore);

    // Employee SELF (emp-1): own payslip passes; mixing colleague ps-hk-2 -> 403 Forbidden!
    const empOk = await h.service.printBatch(
      { payslipIds: ['ps-hk-1'] },
      emp1,
      { ...AUDIT_CTX, actorId: emp1.id },
    );
    expect(empOk.total).toBe(1);
    expect(empOk.items[0].employeeId).toBe('emp-1');

    await expect(
      h.service.printBatch({ payslipIds: ['ps-hk-1', 'ps-hk-2'] }, emp1, {
        ...AUDIT_CTX,
        actorId: emp1.id,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('6. Strict SELF & BRANCH anti-leakage security matrix across all payslip endpoints', async () => {
    const h = createStatefulAcceptanceHarness([
      makeStoredPayslip({
        id: 'ps-hk-1',
        employeeId: 'emp-1',
        branchId: 'branch-hk',
        netPay: new Prisma.Decimal(5000000),
      }),
      makeStoredPayslip({
        id: 'ps-hk-2',
        employeeId: 'emp-2',
        branchId: 'branch-hk',
        netPay: new Prisma.Decimal(6000000),
      }),
      makeStoredPayslip({
        id: 'ps-cg-3',
        employeeId: 'emp-3',
        branchId: 'branch-cg',
        branchNameSnapshot: 'Cầu Giấy',
        netPay: new Prisma.Decimal(9000000),
      }),
    ]);

    const emp1 = makeEmployeeUser('emp-1');
    const managerHk = makeManagerUser('branch-hk');

    // SELF (emp-1): listPayslips returns ONLY emp-1 & summary reflects ONLY 5,000,000 (never 20,000,000!)
    const selfList = await h.service.listPayslips({ payrollMonth: '2026-12' }, emp1);
    expect(selfList.items.map((i) => i.id)).toEqual(['ps-hk-1']);
    expect(selfList.summary.totalNetPay).toBe(5000000);
    expect(selfList.summary.totalCount).toBe(1);

    // SELF (emp-1): passing colleague employeeId -> 403
    await expect(
      h.service.listPayslips({ employeeId: 'emp-2' }, emp1),
    ).rejects.toThrow(ForbiddenException);

    // SELF (emp-1): detail / history / printBatch on colleague -> 403
    await expect(h.service.getDetailById('ps-hk-2', emp1)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(h.service.getHistory('ps-hk-2', emp1)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      h.service.printBatch({ payslipIds: ['ps-hk-2'] }, emp1, AUDIT_CTX),
    ).rejects.toThrow(ForbiddenException);

    // SELF (emp-1): all write & export routes blocked with 403
    await expect(
      h.service.recalculate('ps-hk-1', {}, emp1, AUDIT_CTX),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      h.service.updateInputs(
        'ps-hk-1',
        { reason: 'Tự sửa lương', inputs: [{ fieldKey: 'otherBonus', value: 999999 }] },
        emp1,
        AUDIT_CTX,
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(h.service.confirm('ps-hk-1', {}, emp1, AUDIT_CTX)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      h.service.markPaid(
        'ps-hk-1',
        { paymentMethod: 'BANK_TRANSFER' },
        emp1,
        AUDIT_CTX,
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      h.service.reopen('ps-hk-1', { reason: 'Tự mở' }, emp1, AUDIT_CTX),
    ).rejects.toThrow(ForbiddenException);

    // BRANCH (manager-hk): listPayslips returns ONLY branch-hk (11,000,000 total, never branch-cg's 9,000,000!)
    const mgrList = await h.service.listPayslips(
      { payrollMonth: '2026-12' },
      managerHk,
    );
    expect(mgrList.items.map((i) => i.id).sort()).toEqual(['ps-hk-1', 'ps-hk-2']);
    expect(mgrList.summary.totalNetPay).toBe(11000000);

    // BRANCH (manager-hk): foreign branchId or foreign payslip -> 403 on every read/write/print endpoint
    await expect(
      h.service.listPayslips({ payrollMonth: '2026-12', branchId: 'branch-cg' }, managerHk),
    ).rejects.toThrow(ForbiddenException);
    await expect(h.service.getDetailById('ps-cg-3', managerHk)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(h.service.getHistory('ps-cg-3', managerHk)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      h.service.confirm('ps-cg-3', {}, managerHk, AUDIT_CTX),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      h.service.printBatch({ payslipIds: ['ps-cg-3'] }, managerHk, AUDIT_CTX),
    ).rejects.toThrow(ForbiddenException);
  });

  it('10. Multi-line OTHER_BONUS / OTHER_PENALTY / SALARY_ADVANCE end-to-end: add, edit, delete-to-0, batch replace, recalc preservation, legacy compat, LOCKED/non-DRAFT 409, RBAC 403 & IDOR 404', async () => {
    const emp1: PayslipEngineEmployeeInput = {
      id: 'emp-ml-1',
      employeeNo: 'NV056',
      fullName: 'Trần Thị Thu Hương',
      employmentType: 'FULL_TIME',
      workStatus: 'ACTIVE',
      joinDate: '2024-01-01',
      probationDays: 60,
      officialDate: '2024-03-01',
      primaryBranchId: 'branch-hk',
      primaryBranchName: 'Chi nhánh Hoàn Kiếm',
    };
    const comp1: PayslipEngineCompensationInput = {
      id: 'comp-ml-1',
      effectiveFrom: '2026-01-01',
      hourlyRate: 20000,
      hoursPerWorkUnit: 5,
      seniorityAllowance: 0,
      responsibilityAllowance: 0,
      salesBonusRate: 0,
      spaBonusRate: 0,
      socialInsuranceApplies: false,
      socialInsuranceSalary: 0,
    };

    const ps1 = makeStoredPayslip({
      id: 'ps-ml-1',
      idLabel: '2612.NV056',
      payrollMonth: '2026-12',
      employeeId: 'emp-ml-1',
      branchId: 'branch-hk',
      employeeNoSnapshot: 'NV056',
      fullNameSnapshot: 'Trần Thị Thu Hương',
      branchNameSnapshot: 'Chi nhánh Hoàn Kiếm',
      status: 'DRAFT',
    });
    const ps2 = makeStoredPayslip({
      id: 'ps-ml-2',
      idLabel: '2612.NV057',
      payrollMonth: '2026-12',
      employeeId: 'emp-ml-2',
      branchId: 'branch-cg',
      employeeNoSnapshot: 'NV057',
      fullNameSnapshot: 'Lê Văn Bình',
      branchNameSnapshot: 'Chi nhánh Cầu Giấy',
      status: 'DRAFT',
    });

    const h = createStatefulAcceptanceHarness([ps1, ps2]);
    const admin = makeAdminUser();
    const hr = makeHrUser();
    const managerHk = makeManagerUser('branch-hk');
    const empUser = makeEmployeeUser('emp-ml-1');

    const zeroRp = {
      pointBonus: 0,
      otherBonus: 0,
      workPenalty: 0,
      damageShipCompensation: 0,
      otherDeduction: 0,
      totalBonus: 0,
      totalPenalty: 0,
      netAdjustment: 0,
      lineCount: 0,
    };
    h.engineInputs.set('emp-ml-1::2026-12', {
      employee: emp1,
      compensations: [comp1],
      dailyAttendances: buildMonthDays('emp-ml-1', '2026-12', () => ({
        regularWorkedMinutes: 300,
      })),
      rewardPenalty: zeroRp,
    });

    // Base without line items: 20,000 * 5 * 31 = 3,100,000 + 500,000 (attendance) = 3,600,000
    // 1) Add 2 OTHER_BONUS lines, 2 OTHER_PENALTY lines, 2 SALARY_ADVANCE lines (out-of-order dates to verify sorting)
    await h.service.addLineItem(
      'ps-ml-1',
      { type: 'OTHER_BONUS', amount: 150000, reason: 'Thưởng hỗ trợ lễ' },
      managerHk,
      AUDIT_CTX,
    );
    await h.service.addLineItem(
      'ps-ml-1',
      { type: 'OTHER_BONUS', amount: 250000, reason: 'Thưởng tăng ca đột xuất' },
      hr,
      AUDIT_CTX,
    );
    await h.service.addLineItem(
      'ps-ml-1',
      { type: 'OTHER_PENALTY', amount: 80000, reason: 'Phạt quên đồng phục' },
      admin,
      AUDIT_CTX,
    );
    await h.service.addLineItem(
      'ps-ml-1',
      { type: 'OTHER_PENALTY', amount: 120000, reason: 'Phạt bàn giao chậm' },
      admin,
      AUDIT_CTX,
    );
    await h.service.addLineItem(
      'ps-ml-1',
      {
        type: 'SALARY_ADVANCE',
        amount: 2500000,
        advanceDate: '2026-12-20',
        reason: 'Ứng đợt 2',
      },
      admin,
      AUDIT_CTX,
    );
    const afterAllAdds = await h.service.addLineItem(
      'ps-ml-1',
      {
        type: 'SALARY_ADVANCE',
        amount: 2000000,
        advanceDate: '2026-12-05',
      },
      admin,
      AUDIT_CTX,
    );

    // Verify totals, negative netPay warning, and all 4 line-item arrays
    expect(afterAllAdds.otherBonus).toBe(400000);
    expect(afterAllAdds.otherDeduction).toBe(200000);
    expect(afterAllAdds.advanceDeduction).toBe(4500000);
    expect(afterAllAdds.grossPay).toBe(4000000); // 3,100k + 500k + 400k
    expect(afterAllAdds.grossTotal).toBe(4000000);
    expect(afterAllAdds.totalDeductions).toBe(4700000); // 200k + 4,500k
    expect(afterAllAdds.netPay).toBe(-700000);
    expect(
      afterAllAdds.warnings.some((w) => w.code === 'NEGATIVE_NET_PAY'),
    ).toBe(true);
    expect(afterAllAdds.lineItems).toHaveLength(6);
    expect(afterAllAdds.otherBonusItems).toHaveLength(2);
    expect(afterAllAdds.otherPenaltyItems).toHaveLength(2);
    expect(afterAllAdds.salaryAdvanceItems).toHaveLength(2);
    // SALARY_ADVANCE sorted by advanceDate ASC
    expect(afterAllAdds.salaryAdvanceItems.map((i) => i.advanceDate)).toEqual([
      '2026-12-05',
      '2026-12-20',
    ]);
    expect(afterAllAdds.fieldSources.otherBonus).toBe('MANUAL');
    expect(afterAllAdds.fieldSources.otherDeduction).toBe('MANUAL');
    expect(afterAllAdds.fieldSources.advanceDeduction).toBe('MANUAL');

    // 2) Recalculate & PayslipSyncService markNeedsRecalc preserve 100% of line items
    await h.realSync.markNeedsRecalc(['emp-ml-1'], ['2026-12'], 'test:sync');
    const afterRecalc = await h.service.recalculate(
      'ps-ml-1',
      { reason: 'Kiểm tra bảo toàn dòng sau tính lại' },
      admin,
      AUDIT_CTX,
    );
    expect(afterRecalc.lineItems).toHaveLength(6);
    expect(afterRecalc.otherBonus).toBe(400000);
    expect(afterRecalc.otherDeduction).toBe(200000);
    expect(afterRecalc.advanceDeduction).toBe(4500000);
    expect(afterRecalc.netPay).toBe(-700000);

    // 3) Update 1 line item (amount + reason) & verify recalculation
    const firstBonusId = afterRecalc.otherBonusItems[0].id;
    const afterEdit = await h.service.updateLineItem(
      'ps-ml-1',
      firstBonusId,
      { amount: 350000, reason: 'Thưởng hỗ trợ lễ (điều chỉnh)' },
      admin,
      AUDIT_CTX,
    );
    expect(afterEdit.otherBonus).toBe(600000); // 350k + 250k
    expect(afterEdit.grossPay).toBe(4200000);
    expect(afterEdit.netPay).toBe(-500000);

    // 4) Batch replace ONLY OTHER_PENALTY -> preserves OTHER_BONUS & SALARY_ADVANCE
    const afterReplace = await h.service.replaceLineItems(
      'ps-ml-1',
      {
        type: 'OTHER_PENALTY',
        reason: 'Chốt lại danh sách phạt khác',
        items: [{ amount: 50000, reason: 'Phạt trễ báo cáo' }],
      },
      admin,
      AUDIT_CTX,
    );
    expect(afterReplace.otherPenaltyItems).toHaveLength(1);
    expect(afterReplace.otherDeduction).toBe(50000);
    expect(afterReplace.otherBonusItems).toHaveLength(2);
    expect(afterReplace.otherBonus).toBe(600000);
    expect(afterReplace.salaryAdvanceItems).toHaveLength(2);
    expect(afterReplace.advanceDeduction).toBe(4500000);

    // 5) Delete last OTHER_PENALTY item -> total drops to 0 & source returns to AUTO
    const penaltyId = afterReplace.otherPenaltyItems[0].id;
    const afterDeleteLast = await h.service.deleteLineItem(
      'ps-ml-1',
      penaltyId,
      admin,
      AUDIT_CTX,
    );
    expect(afterDeleteLast.otherPenaltyItems).toHaveLength(0);
    expect(afterDeleteLast.otherDeduction).toBe(0);
    expect(afterDeleteLast.fieldSources.otherDeduction).toBe('AUTO');

    // 6) Legacy PATCH /:id/inputs compatibility: set single value -> 1 line item; resetToAuto -> 0 lines
    const afterLegacySet = await h.service.updateInputs(
      'ps-ml-1',
      {
        reason: 'Nhập theo API cũ',
        inputs: [{ fieldKey: 'otherBonus', value: 300000 }],
      },
      admin,
      AUDIT_CTX,
    );
    expect(afterLegacySet.otherBonus).toBe(300000);
    expect(afterLegacySet.otherBonusItems).toHaveLength(1);
    expect(afterLegacySet.otherBonusItems[0].amount).toBe(300000);

    const afterLegacyReset = await h.service.updateInputs(
      'ps-ml-1',
      {
        reason: 'Khôi phục về 0',
        inputs: [{ fieldKey: 'otherBonus', resetToAuto: true }],
      },
      admin,
      AUDIT_CTX,
    );
    expect(afterLegacyReset.otherBonus).toBe(0);
    expect(afterLegacyReset.otherBonusItems).toHaveLength(0);
    expect(afterLegacyReset.fieldSources.otherBonus).toBe('AUTO');

    // 7) RBAC 403 & IDOR 404
    await expect(
      h.service.addLineItem(
        'ps-ml-1',
        { type: 'OTHER_BONUS', amount: 100000, reason: 'SELF không được sửa' },
        empUser,
        AUDIT_CTX,
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      h.service.addLineItem(
        'ps-ml-2',
        { type: 'OTHER_BONUS', amount: 100000, reason: 'Khác chi nhánh' },
        managerHk,
        AUDIT_CTX,
      ),
    ).rejects.toThrow(ForbiddenException);
    const ps1AdvanceId = afterLegacyReset.salaryAdvanceItems[0].id;
    await expect(
      h.service.deleteLineItem('ps-ml-2', ps1AdvanceId, admin, AUDIT_CTX),
    ).rejects.toThrow(NotFoundException);

    // 8) Lock 409 when TimesheetPeriod is LOCKED (even though payslip is still DRAFT)
    h.timesheetPeriods.push({
      id: 'tp-2026-12',
      startDate: new Date('2026-12-01T00:00:00.000Z'),
      endDate: new Date('2026-12-31T00:00:00.000Z'),
      status: 'LOCKED',
    });
    await expect(
      h.service.addLineItem(
        'ps-ml-1',
        { type: 'OTHER_BONUS', amount: 100000, reason: 'Kỳ công đã khóa' },
        admin,
        AUDIT_CTX,
      ),
    ).rejects.toThrow(ConflictException);
    await expect(
      h.service.recalculate('ps-ml-1', {}, admin, AUDIT_CTX),
    ).rejects.toThrow(ConflictException);

    // Unlock period, confirm payslip -> PENDING_CONFIRM -> 409 on line-item mutations
    h.timesheetPeriods[0].status = 'DRAFT';
    await h.service.confirm('ps-ml-1', { note: 'Chốt công' }, admin, AUDIT_CTX);
    await expect(
      h.service.addLineItem(
        'ps-ml-1',
        { type: 'OTHER_BONUS', amount: 100000, reason: 'Đã chốt công' },
        admin,
        AUDIT_CTX,
      ),
    ).rejects.toThrow(ConflictException);
    await expect(
      h.service.replaceLineItems(
        'ps-ml-1',
        { type: 'SALARY_ADVANCE', items: [] },
        admin,
        AUDIT_CTX,
      ),
    ).rejects.toThrow(ConflictException);

    // 9) Verify PayslipHistory & AuditLog recorded all operations
    const historyResp = await h.service.getHistory('ps-ml-1', admin);
    expect(
      historyResp.items.some((entry) => entry.label === 'Thêm dòng Thưởng khác'),
    ).toBe(true);
    expect(
      historyResp.items.some((entry) => entry.label === 'Sửa dòng Thưởng khác'),
    ).toBe(true);
    expect(
      historyResp.items.some((entry) => entry.label === 'Xóa dòng Phạt khác'),
    ).toBe(true);
    expect(
      historyResp.items.some(
        (entry) => entry.label === 'Cập nhật danh sách Phạt khác',
      ),
    ).toBe(true);
    expect(h.auditLogs.length).toBeGreaterThanOrEqual(10);
  });

  it('8. Item 82 — Nợ/Dư kỳ trước label, signed carry-over (+/-), synchronous confirm/pay/reopen sync, reverse ensure order, manual override & Excel export', async () => {
    const h = createStatefulAcceptanceHarness();
    const admin = makeAdminUser();
    const hr = makeHrUser();

    // 1) Backend label renamed to 'Nợ/Dư kỳ trước'
    expect(PAYSLIP_EDITABLE_FIELD_LABELS.previousDebt).toBe('Nợ/Dư kỳ trước');

    const zeroRewardPenalty = {
      pointBonus: 0,
      otherBonus: 0,
      workPenalty: 0,
      damageShipCompensation: 0,
      otherDeduction: 0,
      totalBonus: 0,
      totalPenalty: 0,
      netAdjustment: 0,
      lineCount: 0,
    };

    // New employee hired late November: 2026-11 has 4.5 work units at 20,000/h * 5h = 450,000đ netPay (no bonus/deduction)
    const newEmployee: PayslipEngineEmployeeInput = {
      id: 'emp-82',
      employeeNo: 'NV082',
      fullName: 'Phạm Minh Tuấn',
      employmentType: 'FULL_TIME',
      workStatus: 'PERMANENT',
      joinDate: '2026-11-26',
      probationDays: 0,
      officialDate: '2026-11-26',
      primaryBranchId: 'branch-hk',
      primaryBranchName: 'Chi nhánh Hoàn Kiếm',
    };
    const comp82: PayslipEngineCompensationInput = {
      id: 'comp-82',
      effectiveFrom: '2026-11-01',
      hourlyRate: 20000,
      hoursPerWorkUnit: 5,
      seniorityAllowance: 0,
      responsibilityAllowance: 0,
      salesBonusRate: 0,
      spaBonusRate: 0,
      socialInsuranceApplies: false,
      socialInsuranceSalary: 0,
    };

    // 2026-11: 4 days * 5h + 1 day * 2.5h = 22.5h = 4.5 work units -> 450,000đ
    h.engineInputs.set('emp-82::2026-11', {
      employee: newEmployee,
      compensations: [comp82],
      dailyAttendances: buildMonthDays('emp-82', '2026-11', (d) => ({
        regularWorkedMinutes: d >= 26 && d <= 29 ? 300 : d === 30 ? 150 : 0,
        scheduledMinutes: d >= 26 ? 300 : 0,
      })),
      rewardPenalty: zeroRewardPenalty,
    });

    // 2026-12: 10 days * 5h = 50h = 10 work units -> 1,000,000đ gross, 100,000đ late penalty -> 900,000đ base netPay
    h.engineInputs.set('emp-82::2026-12', {
      employee: newEmployee,
      compensations: [comp82],
      dailyAttendances: buildMonthDays('emp-82', '2026-12', (d) => ({
        regularWorkedMinutes: d <= 10 ? 300 : 0,
        scheduledMinutes: d <= 10 ? 300 : 0,
        lateMinutes: d === 2 ? 20 : 0,
        latePenalty: d === 2 ? 100000 : 0,
      })),
      rewardPenalty: zeroRewardPenalty,
    });

    h.prisma.employee.findFirst.mockResolvedValue({
      id: 'emp-82',
      primaryBranchId: 'branch-hk',
      branchAssignments: [],
    });

    const novDraft = await h.service.ensureForEmployeeMonth(
      { employeeId: 'emp-82', payrollMonth: '2026-11' },
      admin,
      AUDIT_CTX,
    );
    expect(novDraft.netPay).toBe(450000);

    const decDraft = await h.service.ensureForEmployeeMonth(
      { employeeId: 'emp-82', payrollMonth: '2026-12' },
      admin,
      AUDIT_CTX,
    );
    expect(decDraft.previousDebt).toBe(0);
    expect(decDraft.totalDeductions).toBe(100000);
    expect(decDraft.netPay).toBe(900000);

    // 2) Confirm 2026-11 (PENDING_CONFIRM -> CONFIRMED, before payout) -> 2026-12 DRAFT stays 0 (NO phantom company debt!)
    await h.service.confirm(novDraft.id, { note: 'Xác nhận công T11' }, hr, AUDIT_CTX);
    await h.service.employeeConfirm(
      novDraft.id,
      { onBehalf: true, reason: 'Xác nhận thay kỳ T11' },
      hr,
      AUDIT_CTX,
    );
    const decAfterConfirm = await h.service.getDetailById(decDraft.id, admin);
    expect(decAfterConfirm.previousDebt).toBe(0);
    expect(decAfterConfirm.previousBalance).toBe(0);
    expect(decAfterConfirm.totalDeductions).toBe(100000);
    expect(decAfterConfirm.netPay).toBe(900000);

    // 3) Partial payment on 2026-11 (paidAmount = 200,000 -> DEBT + isPartialPayment) -> 2026-12 DRAFT IMMEDIATELY updates to +250,000
    const novPartial = await h.service.markPaid(
      novDraft.id,
      {
        paymentMethod: 'BANK_TRANSFER',
        paidAmount: 200000,
        note: 'Chi đợt 1 một phần',
      },
      hr,
      AUDIT_CTX,
    );
    expect(novPartial.status).toBe('DEBT');
    expect(novPartial.isPartialPayment).toBe(true);
    const decAfterPartialPay = await h.service.getDetailById(decDraft.id, admin);
    expect(decAfterPartialPay.previousDebt).toBe(250000);
    expect(decAfterPartialPay.previousBalance).toBe(250000);
    expect(decAfterPartialPay.totalDeductions).toBe(100000);
    expect(decAfterPartialPay.netPay).toBe(1150000);

    // 4) Admin reopens 2026-11 (DEBT -> CONFIRMED) -> 2026-12 DRAFT IMMEDIATELY resets back to 0
    await h.service.reopen(
      novDraft.id,
      { reason: 'Điều chỉnh lại số tiền thực chi T11', targetStatus: 'CONFIRMED' },
      admin,
      AUDIT_CTX,
    );
    const decAfterReopenConfirmed = await h.service.getDetailById(decDraft.id, admin);
    expect(decAfterReopenConfirmed.previousDebt).toBe(0);
    expect(decAfterReopenConfirmed.netPay).toBe(900000);

    // 5) Mark DEBT on 2026-11 with explicit paidAmount = 0 -> 2026-12 DRAFT receives full +450,000
    await h.service.markDebt(
      novDraft.id,
      { paidAmount: 0, note: 'Chốt kỳ chưa chi, dồn toàn bộ sang T12' },
      hr,
      AUDIT_CTX,
    );
    const decAfterZeroPay = await h.service.getDetailById(decDraft.id, admin);
    expect(decAfterZeroPay.previousDebt).toBe(450000);
    expect(decAfterZeroPay.netPay).toBe(1350000);

    // 6) Reopen DEBT -> CONFIRMED, then full payment (omitted paidAmount defaults to 450,000) -> 2026-12 DRAFT updates to 0
    await h.service.reopen(
      novDraft.id,
      { reason: 'Chi đủ toàn bộ T11', targetStatus: 'CONFIRMED' },
      admin,
      AUDIT_CTX,
    );
    await h.service.markPaid(
      novDraft.id,
      { paymentMethod: 'BANK_TRANSFER', note: 'Đã chuyển đủ T11' },
      hr,
      AUDIT_CTX,
    );
    const decAfterFullPay = await h.service.getDetailById(decDraft.id, admin);
    expect(decAfterFullPay.previousDebt).toBe(0);
    expect(decAfterFullPay.previousBalance).toBe(0);
    expect(decAfterFullPay.netPay).toBe(900000);

    // 7) Reopen PAID -> PENDING_CONFIRM -> DRAFT -> 2026-12 DRAFT stays 0
    await h.service.reopen(
      novDraft.id,
      { reason: 'Mở lại kiểm tra T11', targetStatus: 'PENDING_CONFIRM' },
      admin,
      AUDIT_CTX,
    );
    expect((await h.service.getDetailById(decDraft.id, admin)).previousDebt).toBe(0);
    await h.service.reopen(
      novDraft.id,
      { reason: 'Đưa T11 về Dự tính để sửa công' },
      hr,
      AUDIT_CTX,
    );
    const decAfterNovDraft = await h.service.getDetailById(decDraft.id, admin);
    expect(decAfterNovDraft.previousDebt).toBe(0);
    expect(decAfterNovDraft.netPay).toBe(900000);

    // 8) Confirm 2026-11 (+450,000) & partial pay (200,000 -> +250,000), then ensure 2026-12 AFTER M-1 for a second employee
    const empLate: PayslipEngineEmployeeInput = {
      ...newEmployee,
      id: 'emp-83',
      employeeNo: 'NV083',
      fullName: 'Đỗ Hải Yến',
    };
    h.engineInputs.set('emp-83::2026-11', {
      employee: empLate,
      compensations: [comp82],
      dailyAttendances: buildMonthDays('emp-83', '2026-11', (d) => ({
        regularWorkedMinutes: d >= 26 && d <= 29 ? 300 : d === 30 ? 150 : 0,
        scheduledMinutes: d >= 26 ? 300 : 0,
      })),
      rewardPenalty: zeroRewardPenalty,
    });
    h.engineInputs.set('emp-83::2026-12', {
      employee: empLate,
      compensations: [comp82],
      dailyAttendances: buildMonthDays('emp-83', '2026-12', (d) => ({
        regularWorkedMinutes: d <= 10 ? 300 : 0,
        scheduledMinutes: d <= 10 ? 300 : 0,
      })),
      rewardPenalty: zeroRewardPenalty,
    });
    h.prisma.employee.findFirst.mockResolvedValue({
      id: 'emp-83',
      primaryBranchId: 'branch-hk',
      branchAssignments: [],
    });
    const nov83 = await h.service.ensureForEmployeeMonth(
      { employeeId: 'emp-83', payrollMonth: '2026-11' },
      admin,
      AUDIT_CTX,
    );
    await h.service.confirm(nov83.id, {}, hr, AUDIT_CTX);
    await h.service.employeeConfirm(
      nov83.id,
      { onBehalf: true, reason: 'Xác nhận thay NV083' },
      hr,
      AUDIT_CTX,
    );
    await h.service.markPaid(
      nov83.id,
      { paymentMethod: 'CASH', paidAmount: 200000 },
      hr,
      AUDIT_CTX,
    );
    // Now ensure 2026-12 AFTER 2026-11 is PAID partial -> automatically receives +250,000!
    const dec83 = await h.service.ensureForEmployeeMonth(
      { employeeId: 'emp-83', payrollMonth: '2026-12' },
      admin,
      AUDIT_CTX,
    );
    expect(dec83.previousDebt).toBe(250000);
    expect(dec83.previousBalance).toBe(250000);
    expect(dec83.totalDeductions).toBe(0);
    expect(dec83.netPay).toBe(1250000);

    // 9) Manual PATCH /:id/inputs on previousDebt: negative (-300k), positive (+300k), 0, and resetToAuto -> back to +250k!
    const dec83ManualNeg = await h.service.updateInputs(
      dec83.id,
      {
        reason: 'Nhập tay nợ kỳ trước -300.000đ',
        inputs: [{ fieldKey: 'previousDebt', value: -300000 }],
      },
      admin,
      AUDIT_CTX,
    );
    expect(dec83ManualNeg.previousDebt).toBe(-300000);
    expect(dec83ManualNeg.totalDeductions).toBe(300000);
    expect(dec83ManualNeg.netPay).toBe(700000);
    expect(dec83ManualNeg.fieldSources.previousDebt).toBe('MANUAL');
    expect(
      dec83ManualNeg.histories.some((entry) => entry.label === 'Sửa tay Nợ/Dư kỳ trước'),
    ).toBe(true);

    const dec83ManualPos = await h.service.updateInputs(
      dec83.id,
      {
        reason: 'Nhập tay dư kỳ trước +300.000đ',
        inputs: [{ fieldKey: 'previousDebt', value: 300000 }],
      },
      admin,
      AUDIT_CTX,
    );
    expect(dec83ManualPos.previousDebt).toBe(300000);
    expect(dec83ManualPos.totalDeductions).toBe(0);
    expect(dec83ManualPos.netPay).toBe(1300000);

    const dec83ManualZero = await h.service.updateInputs(
      dec83.id,
      {
        reason: 'Nhập tay nợ/dư kỳ trước bằng 0',
        inputs: [{ fieldKey: 'previousDebt', value: 0 }],
      },
      admin,
      AUDIT_CTX,
    );
    expect(dec83ManualZero.previousDebt).toBe(0);
    expect(dec83ManualZero.netPay).toBe(1000000);

    const dec83ResetAuto = await h.service.updateInputs(
      dec83.id,
      {
        reason: 'Khôi phục nợ/dư kỳ trước về tự động',
        inputs: [{ fieldKey: 'previousDebt', resetToAuto: true }],
      },
      admin,
      AUDIT_CTX,
    );
    expect(dec83ResetAuto.previousDebt).toBe(250000);
    expect(dec83ResetAuto.fieldSources.previousDebt).toBe('AUTO');
    expect(dec83ResetAuto.netPay).toBe(1250000);

    // 10) Export Excel .xlsx: verify column header is 'Nợ/Dư kỳ trước' with signed cells & algebraic footer sum
    // Give emp-82 a negative manual debt (-150,000) so we have -150,000 and +250,000 in 2026-12 -> total +100,000
    await h.service.updateInputs(
      decDraft.id,
      {
        reason: 'Nhập tay nợ kỳ trước để kiểm thử xuất Excel',
        inputs: [{ fieldKey: 'previousDebt', value: -150000 }],
      },
      admin,
      AUDIT_CTX,
    );
    const exported = await h.service.exportExcel(
      { payrollMonth: '2026-12' },
      hr,
      AUDIT_CTX,
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(exported.buffer as unknown as ArrayBuffer);
    const sheet = wb.worksheets[0];
    expect(sheet.getRow(1).getCell(30).value).toBe('Nợ/Dư kỳ trước');
    // Row 2 = NV082 (-150,000), Row 3 = NV083 (+250,000), Row 4 = Tổng cộng (+100,000)
    expect(sheet.getRow(2).getCell(30).value).toBe(-150000);
    expect(sheet.getRow(3).getCell(30).value).toBe(250000);
    expect(sheet.getRow(4).getCell(30).value).toBe(100000);
  });
});
