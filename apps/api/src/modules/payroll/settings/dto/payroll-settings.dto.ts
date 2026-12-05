import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';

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

  @ApiPropertyOptional({
    example: 80,
    minimum: 0,
    maximum: 100,
    default: 80,
    description: 'Probation pay rate (%) applied during probation period',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  probationRate?: number;

  @ApiPropertyOptional({
    example: true,
    default: true,
    description: 'Whether probation rate applies to allowances (seniority & responsibility) as well as base salary',
  })
  @IsOptional()
  @IsBoolean()
  probationAppliesToAllowances?: boolean;

  @ApiPropertyOptional({
    example: 2,
    minimum: 0,
    maximum: 31,
    default: 2,
    description: 'Allowed off days per month for full-time attendance bonus',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(31)
  fullTimeAllowedOffDays?: number;

  @ApiPropertyOptional({
    example: 500000,
    minimum: 0,
    default: 0,
    description: 'Attendance bonus amount in VND for full-time employees',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  fullTimeAttendanceBonus?: number;

  @ApiPropertyOptional({
    example: 0.5,
    minimum: 0.01,
    maximum: 1,
    default: 0.5,
    description: 'Minimum worked-hours-to-shift ratio to count as 1 full-time attendance day (0 < ratio <= 1)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1)
  fullTimeMinShiftRatioForAttendanceDay?: number;

  @ApiPropertyOptional({
    example: 4,
    minimum: 0.01,
    maximum: 24,
    default: 4,
    description: 'Standard hours per day for part-time attendance bonus target',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(24)
  partTimeStandardHoursPerDay?: number;

  @ApiPropertyOptional({
    example: 300000,
    minimum: 0,
    default: 0,
    description: 'Attendance bonus amount in VND for part-time employees',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  partTimeAttendanceBonus?: number;

  @ApiPropertyOptional({
    example: true,
    default: true,
    description: 'Require no absence on scheduled Saturday/Sunday shifts to earn attendance bonus',
  })
  @IsOptional()
  @IsBoolean()
  noWeekendOffCondition?: boolean;

  @ApiPropertyOptional({
    example: true,
    default: true,
    description: 'Whether approved leave on a scheduled Saturday/Sunday still loses the attendance bonus',
  })
  @IsOptional()
  @IsBoolean()
  approvedLeaveOnScheduledWeekendLosesBonus?: boolean;
}
