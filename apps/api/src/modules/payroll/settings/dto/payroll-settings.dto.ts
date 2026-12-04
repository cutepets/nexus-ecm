import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';

export const PAYROLL_ROUNDING_MODES = ['NEAREST', 'UP', 'DOWN'] as const;
export type PayrollRoundingModeValue = (typeof PAYROLL_ROUNDING_MODES)[number];

export class UpdatePayrollSettingsDto {
  @ApiPropertyOptional({ example: 1.5, minimum: 1, maximum: 10, description: 'Weekday overtime multiplier' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(10)
  weekdayOtMultiplier?: number;

  @ApiPropertyOptional({ example: 2.0, minimum: 1, maximum: 10, description: 'Weekend overtime multiplier' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(10)
  weekendOtMultiplier?: number;

  @ApiPropertyOptional({ example: 3.0, minimum: 1, maximum: 10, description: 'Holiday overtime multiplier' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(10)
  holidayOtMultiplier?: number;

  @ApiPropertyOptional({ example: 5.0, minimum: 0.01, maximum: 24, description: 'Default hours per work unit' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(24)
  defaultHoursPerWorkUnit?: number;

  @ApiPropertyOptional({ example: 1000, minimum: 1, maximum: 1000000, description: 'Rounding unit in VND (default 1000)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  roundingUnit?: number;

  @ApiPropertyOptional({ enum: PAYROLL_ROUNDING_MODES, default: 'NEAREST' })
  @IsOptional()
  @IsIn(PAYROLL_ROUNDING_MODES)
  roundingMode?: PayrollRoundingModeValue;

  @ApiPropertyOptional({ example: 10.5, minimum: 0, maximum: 100, description: 'Social insurance employee rate (%)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  socialInsuranceRate?: number;
}
