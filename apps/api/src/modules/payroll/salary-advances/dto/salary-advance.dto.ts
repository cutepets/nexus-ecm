import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  PAYMENT_METHODS,
  type PaymentMethod,
  type PayslipStatus,
} from '../../payslips/dto/payslip.types';

export type SalaryAdvanceWarningCode =
  | 'ADVANCE_EXCEEDS_ESTIMATED_SALARY'
  | 'ADVANCE_EXCEEDS_PERCENT_LIMIT'
  | 'NO_ESTIMATED_SALARY';

export interface SalaryAdvanceWarning {
  code: SalaryAdvanceWarningCode;
  message: string;
  totalActiveAdvance: number;
  estimatedSalary: number;
  limitPercent: number | null;
  limitAmount: number | null;
}

export interface SalaryAdvanceRecord {
  id: string;
  employeeId: string;
  employeeNo: string;
  fullName: string;
  branchId: string | null;
  branchName: string | null;
  year: number;
  month: number;
  payrollMonth: string;
  amount: number;
  reason: string;
  advanceDate: string;
  paymentMethod: PaymentMethod;
  note: string | null;
  status: SalaryAdvanceStatusValue;
  payslipId: string | null;
  payslipStatus: PayslipStatus | null;
  createdById: string | null;
  createdByName: string | null;
  updatedById: string | null;
  updatedByName: string | null;
  cancelledById: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SalaryAdvanceMutationResponse extends SalaryAdvanceRecord {
  warnings: SalaryAdvanceWarning[];
}

export interface SalaryAdvanceListResponse {
  items: SalaryAdvanceRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: {
    totalCount: number;
    activeCount: number;
    cancelledCount: number;
    totalActiveAmount: number;
    totalCancelledAmount: number;
  };
}

export interface EmployeeAdvanceDebtSummary {
  employeeId: string;
  employeeNo: string;
  fullName: string;
  branchId: string | null;
  branchName: string | null;
  departmentName: string | null;
  totalAdvanced: number;
  totalDeducted: number;
  pendingDraftAdvance: number;
  carryOverDebt: number;
  employeeOwesAmount: number;
  companyOwesAmount: number;
  activeAdvanceCount: number;
  lastAdvanceDate: string | null;
  latestPayslipMonth: string | null;
  latestPayslipStatus: PayslipStatus | null;
}

export interface AdvanceDebtLedgerListResponse {
  items: EmployeeAdvanceDebtSummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: {
    totalEmployees: number;
    totalAdvanced: number;
    totalDeducted: number;
    totalPendingDraftAdvance: number;
    totalEmployeeOwes: number;
    totalCompanyOwes: number;
  };
}

export interface EmployeePeriodSettlementItem {
  payslipId: string;
  idLabel: string;
  payrollMonth: string;
  status: PayslipStatus;
  advanceDeduction: number;
  previousDebt: number;
  netPay: number;
  paidAmount: number | null;
  remainingDebtAmount: number;
  isPartialPayment: boolean;
  carryOverToNextMonth: number;
  paymentMethod: PaymentMethod | null;
  paidAt: string | null;
}

export interface EmployeeAdvanceDebtLedgerResponse {
  summary: EmployeeAdvanceDebtSummary;
  advances: SalaryAdvanceRecord[];
  periodSettlements: EmployeePeriodSettlementItem[];
}

const PAYROLL_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const ISO_DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const SALARY_ADVANCE_STATUSES = ['ACTIVE', 'CANCELLED'] as const;
export type SalaryAdvanceStatusValue = (typeof SALARY_ADVANCE_STATUSES)[number];

function trimOptionalString({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function trimNullableString({ value }: { value: unknown }): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function parseOptionalBoolean({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
  }
  return value;
}

export class ListSalaryAdvancesQueryDto {
  @ApiPropertyOptional({ example: 2026 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  year?: number;

  @ApiPropertyOptional({ example: 12 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month?: number;

  @ApiPropertyOptional({ example: '2026-12' })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, {
    message: 'payrollMonth phải có định dạng YYYY-MM',
  })
  payrollMonth?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  branchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional({ enum: SALARY_ADVANCE_STATUSES })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(SALARY_ADVANCE_STATUSES)
  status?: SalaryAdvanceStatusValue;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

export class CreateSalaryAdvanceDto {
  @ApiProperty({ description: 'ID nhân viên' })
  @IsString({ message: 'employeeId là bắt buộc' })
  @IsNotEmpty({ message: 'employeeId không được để trống' })
  employeeId!: string;

  @ApiPropertyOptional({ example: 2026, minimum: 2020, maximum: 2100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  year?: number;

  @ApiPropertyOptional({ example: 12, minimum: 1, maximum: 12 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month?: number;

  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Kỳ lương YYYY-MM (có thể truyền thay cho year & month)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, {
    message: 'payrollMonth phải có định dạng YYYY-MM',
  })
  payrollMonth?: string;

  @ApiProperty({ example: 1500000, minimum: 1, description: 'Số tiền ứng (VND, > 0)' })
  @Type(() => Number)
  @IsInt({ message: 'Số tiền ứng (amount) phải là số nguyên dương (VNĐ)' })
  @Min(1, { message: 'Số tiền ứng phải lớn hơn 0' })
  @Max(2_000_000_000, { message: 'Số tiền ứng vượt quá giới hạn cho phép' })
  amount!: number;

  @ApiProperty({
    example: 'Ứng lương giải quyết việc gia đình',
    minLength: 3,
    maxLength: 500,
    description: 'Lý do ứng lương (bắt buộc)',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Lý do ứng lương (reason) là bắt buộc' })
  @MinLength(3, { message: 'Lý do ứng lương phải có ít nhất 3 ký tự' })
  @MaxLength(500, { message: 'Lý do ứng lương không được vượt quá 500 ký tự' })
  reason!: string;

  @ApiPropertyOptional({
    example: '2026-12-10',
    description: 'Ngày ứng lương YYYY-MM-DD (mặc định hôm nay)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @Matches(ISO_DATE_PATTERN, {
    message: 'advanceDate phải đúng định dạng YYYY-MM-DD',
  })
  advanceDate?: string;

  @ApiPropertyOptional({
    enum: PAYMENT_METHODS,
    default: 'CASH',
    description: 'Hình thức chi ứng (CASH | BANK_TRANSFER)',
  })
  @IsOptional()
  @IsIn(PAYMENT_METHODS, {
    message: 'paymentMethod phải là CASH hoặc BANK_TRANSFER',
  })
  paymentMethod?: PaymentMethod;

  @ApiPropertyOptional({ maxLength: 500, nullable: true })
  @IsOptional()
  @Transform(trimNullableString)
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class UpdateSalaryAdvanceDto {
  @ApiPropertyOptional({ example: 2000000, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Số tiền ứng (amount) phải là số nguyên dương (VNĐ)' })
  @Min(1, { message: 'Số tiền ứng phải lớn hơn 0' })
  @Max(2_000_000_000, { message: 'Số tiền ứng vượt quá giới hạn cho phép' })
  amount?: number;

  @ApiPropertyOptional({ minLength: 3, maxLength: 500 })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(3, { message: 'Lý do ứng lương phải có ít nhất 3 ký tự' })
  @MaxLength(500, { message: 'Lý do ứng lương không được vượt quá 500 ký tự' })
  reason?: string;

  @ApiPropertyOptional({ example: '2026-12-12' })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @Matches(ISO_DATE_PATTERN, {
    message: 'advanceDate phải đúng định dạng YYYY-MM-DD',
  })
  advanceDate?: string;

  @ApiPropertyOptional({ enum: PAYMENT_METHODS })
  @IsOptional()
  @IsIn(PAYMENT_METHODS, {
    message: 'paymentMethod phải là CASH hoặc BANK_TRANSFER',
  })
  paymentMethod?: PaymentMethod;

  @ApiPropertyOptional({ maxLength: 500, nullable: true })
  @IsOptional()
  @Transform(trimNullableString)
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class CancelSalaryAdvanceDto {
  @ApiProperty({
    minLength: 3,
    maxLength: 500,
    example: 'Nhân viên hoàn lại tiền ứng trong ngày',
    description: 'Lý do hủy khoản ứng lương (bắt buộc)',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Lý do hủy (reason) là bắt buộc' })
  @MinLength(3, { message: 'Lý do hủy phải có ít nhất 3 ký tự' })
  @MaxLength(500, { message: 'Lý do hủy không được vượt quá 500 ký tự' })
  reason!: string;
}

export class AdvanceDebtLedgerQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({ example: 2026 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  year?: number;

  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  onlyWithBalance?: boolean;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}
