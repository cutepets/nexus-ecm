import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  PAYROLL_PERIOD_STATUSES,
  type PayrollPeriodStatus,
  type PayslipStatus,
  type PreLockWarningsResponse,
} from '../../payslips/dto/payslip.types';

export interface PayrollPeriodRecord {
  id: string | null;
  year: number;
  month: number;
  payrollMonth: string;
  status: PayrollPeriodStatus;
  lockedAt: string | null;
  lockedById: string | null;
  lockedByName?: string | null;
  lockNote: string | null;
  unlockedAt: string | null;
  unlockedById: string | null;
  unlockedByName?: string | null;
  unlockReason: string | null;
  payslipCounts?: Record<PayslipStatus, number>;
  timesheetPeriodStatus?: 'NONE' | 'DRAFT' | 'REVIEW' | 'LOCKED';
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface LockPayrollPeriodResponse {
  period: PayrollPeriodRecord;
  warnings: PreLockWarningsResponse;
}

function trimOptionalString({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

export class ListPayrollPeriodsQueryDto {
  @ApiPropertyOptional({ example: 2026 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  year?: number;

  @ApiPropertyOptional({ enum: PAYROLL_PERIOD_STATUSES })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(PAYROLL_PERIOD_STATUSES)
  status?: PayrollPeriodStatus;
}

export class LockPayrollPeriodDto {
  @ApiPropertyOptional({
    maxLength: 500,
    example: 'Khóa kỳ lương tháng 12/2026 sau khi hoàn tất chi trả',
    description: 'Ghi chú khóa kỳ lương (không bắt buộc)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class UnlockPayrollPeriodDto {
  @ApiProperty({
    minLength: 3,
    maxLength: 500,
    example: 'Mở khóa kỳ lương để điều chỉnh bổ sung thưởng doanh số theo quyết định BGĐ',
    description: 'Lý do mở khóa kỳ lương (bắt buộc, chỉ Admin)',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Lý do mở khóa kỳ lương (reason) là bắt buộc' })
  @MinLength(3, { message: 'Lý do mở khóa phải có ít nhất 3 ký tự' })
  @MaxLength(500, { message: 'Lý do mở khóa không được vượt quá 500 ký tự' })
  reason!: string;
}
