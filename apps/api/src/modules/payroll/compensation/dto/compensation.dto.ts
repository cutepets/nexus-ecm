import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class CompensationQueryDto {
  @ApiPropertyOptional({ description: 'Filter compensation records by employee ID' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  employeeId?: string;
}

export class CurrentRatesQueryDto {
  @ApiProperty({ description: 'Danh sách ID nhân viên của trang đang mở, cách nhau bằng dấu phẩy' })
  @Transform(({ value }) =>
    (Array.isArray(value) ? value : [value])
      .flatMap((item) => String(item ?? '').split(','))
      .map((item) => item.trim())
      .filter(Boolean),
  )
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  employeeIds!: string[];
}

export class EffectiveCompensationQueryDto {
  @ApiProperty({ description: 'Employee ID' })
  @IsString()
  @IsNotEmpty()
  employeeId!: string;

  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'Effective lookup date (YYYY-MM-DD). Defaults to today in Asia/Ho_Chi_Minh.',
  })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_PATTERN, { message: 'date phải có định dạng YYYY-MM-DD' })
  date?: string;
}

export class CreateCompensationDto {
  @ApiProperty({ description: 'Employee ID' })
  @IsString()
  @IsNotEmpty()
  employeeId!: string;

  @ApiProperty({ example: '2026-12-01', description: 'Effective start date (YYYY-MM-DD)' })
  @IsString()
  @Matches(ISO_DATE_PATTERN, { message: 'effectiveFrom phải có định dạng YYYY-MM-DD' })
  effectiveFrom!: string;

  @ApiPropertyOptional({
    example: 45000,
    minimum: 0,
    description: 'Hourly rate in VND (primary for PART_TIME)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  hourlyRate?: number;

  @ApiPropertyOptional({
    example: 5800000,
    minimum: 0,
    description: 'Monthly base salary in VND (primary for FULL_TIME)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  monthlySalary?: number | null;

  @ApiPropertyOptional({
    example: 5,
    minimum: 0.01,
    maximum: 24,
    description: 'Hours per work unit (defaults to PayrollSettings.defaultHoursPerWorkUnit / 5.0)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(24)
  hoursPerWorkUnit?: number;

  @ApiPropertyOptional({ example: 500000, minimum: 0, default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  seniorityAllowance?: number;

  @ApiPropertyOptional({ example: 1000000, minimum: 0, default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  responsibilityAllowance?: number;

  @ApiPropertyOptional({ example: 2.5, minimum: 0, maximum: 100, default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  salesBonusRate?: number;

  @ApiPropertyOptional({ example: 5, minimum: 0, maximum: 100, default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  spaBonusRate?: number;

  @ApiPropertyOptional({ example: true, default: false })
  @IsOptional()
  @IsBoolean()
  socialInsuranceApplies?: boolean;

  @ApiPropertyOptional({
    example: 5500000,
    minimum: 0,
    default: 0,
    description: 'Social insurance base salary in VND',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  socialInsuranceSalary?: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class UpdateCompensationDto {
  @ApiPropertyOptional({ example: '2026-12-01', description: 'Effective start date (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_PATTERN, { message: 'effectiveFrom phải có định dạng YYYY-MM-DD' })
  effectiveFrom?: string;

  @ApiPropertyOptional({ example: 45000, minimum: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  hourlyRate?: number;

  @ApiPropertyOptional({ example: 5800000, minimum: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  monthlySalary?: number | null;

  @ApiPropertyOptional({ example: 5, minimum: 0.01, maximum: 24 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(24)
  hoursPerWorkUnit?: number;

  @ApiPropertyOptional({ example: 500000, minimum: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  seniorityAllowance?: number;

  @ApiPropertyOptional({ example: 1000000, minimum: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  responsibilityAllowance?: number;

  @ApiPropertyOptional({ example: 2.5, minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  salesBonusRate?: number;

  @ApiPropertyOptional({ example: 5, minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  spaBonusRate?: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  socialInsuranceApplies?: boolean;

  @ApiPropertyOptional({
    example: 5500000,
    minimum: 0,
    description: 'Social insurance base salary in VND',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  socialInsuranceSalary?: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
