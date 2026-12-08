import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const trimToNullTransform = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

export const CUTOFF_MONTH_TARGETS = ['SAME_MONTH', 'NEXT_MONTH'] as const;
export type CutoffMonthTargetValue = (typeof CUTOFF_MONTH_TARGETS)[number];

export const PAYROLL_ROUNDING_MODES = ['NEAREST', 'UP', 'DOWN'] as const;
export type PayrollRoundingModeValue = (typeof PAYROLL_ROUNDING_MODES)[number];

export const SOCIAL_INSURANCE_BASE_MODES = [
  'COMPENSATION_SI_SALARY',
  'BASE_SALARY',
  'FIXED_AMOUNT',
] as const;
export type SocialInsuranceBaseModeValue = (typeof SOCIAL_INSURANCE_BASE_MODES)[number];

export const PENALTY_CALCULATION_MODES = ['PER_MINUTE', 'FIXED_PER_OCCURRENCE'] as const;
export type PenaltyCalculationModeValue = (typeof PENALTY_CALCULATION_MODES)[number];

export interface SocialInsuranceBranchDto {
  employmentType: 'FULL_TIME' | 'PART_TIME';
  socialInsuranceDefaultEnabled: boolean;
  socialInsuranceEmployeeRate: number;
  socialInsuranceEmployerRate: number;
  socialInsuranceBaseMode: SocialInsuranceBaseModeValue;
  socialInsuranceFixedBase: number;
  socialInsuranceApplyProbation: boolean;
  socialInsuranceMinMonthlyHours: number | null;
  updatedAt: string;
}

export interface SocialInsuranceSettingsResponse {
  fullTime: SocialInsuranceBranchDto;
  partTime: SocialInsuranceBranchDto;
}

export interface AttendancePenaltyBranchDto {
  employmentType: 'FULL_TIME' | 'PART_TIME';
  latePenaltyMode: PenaltyCalculationModeValue;
  latePenaltyAmount: number;
  latePenaltyMaxPerShift: number | null;
  earlyLeavePenaltyMode: PenaltyCalculationModeValue;
  earlyLeavePenaltyAmount: number;
  earlyLeavePenaltyMaxPerShift: number | null;
  missingPunchPenalty: number;
  freeMissingPunchesPerMonth: number;
  updatedAt: string;
}

export interface AttendancePenaltiesResponse {
  fullTime: AttendancePenaltyBranchDto;
  partTime: AttendancePenaltyBranchDto;
}

export interface PayrollCutoffSettingsResponse {
  cutoffDay: number;
  cutoffTarget: CutoffMonthTargetValue;
  remindEnabled: boolean;
  remindDaysBefore: number;
  overdueRemindEnabled: boolean;
  employeeConfirmDays: number;
  showCompanyTaxOnPayslip: boolean;
  payslipFooterNote: string | null;
  timezone: string;
  updatedAt: string;
}

export interface PayrollPolicyBranchDto {
  employmentType: 'FULL_TIME' | 'PART_TIME';
  standardHoursPerDay: number;
  weekdayOtMultiplier: number;
  weekendOtMultiplier: number;
  holidayOtMultiplier: number;
  roundingUnit: number;
  roundingMode: PayrollRoundingModeValue;
  probationRate: number;
  probationAppliesToAllowances: boolean;
  seniorityAllowancePerYear: number;
  attendanceBonusAmount: number;
  allowedOffDaysPerMonth: number;
  minShiftRatioForAttendanceDay: number;
  minMonthlyHoursForBonus: number | null;
  noWeekendOffCondition: boolean;
  approvedLeaveOnScheduledWeekendLosesBonus: boolean;
  updatedAt: string;
}

export interface PayrollPoliciesResponse {
  fullTime: PayrollPolicyBranchDto;
  partTime: PayrollPolicyBranchDto;
}

export class UpdatePayrollSettingsDto {
  @ApiPropertyOptional({
    example: 1.5,
    minimum: 1,
    maximum: 10,
    description: 'Weekday overtime multiplier',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(10)
  weekdayOtMultiplier?: number;

  @ApiPropertyOptional({
    example: 2.0,
    minimum: 1,
    maximum: 10,
    description: 'Weekend overtime multiplier',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(10)
  weekendOtMultiplier?: number;

  @ApiPropertyOptional({
    example: 3.0,
    minimum: 1,
    maximum: 10,
    description: 'Holiday overtime multiplier',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(10)
  holidayOtMultiplier?: number;

  @ApiPropertyOptional({
    example: 5.0,
    minimum: 0.01,
    maximum: 24,
    description: 'Default hours per work unit',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(24)
  defaultHoursPerWorkUnit?: number;

  @ApiPropertyOptional({
    example: 1000,
    minimum: 1,
    maximum: 1000000,
    description: 'Rounding unit in VND (default 1000)',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  roundingUnit?: number;

  @ApiPropertyOptional({ enum: PAYROLL_ROUNDING_MODES, default: 'NEAREST' })
  @IsOptional()
  @IsIn(PAYROLL_ROUNDING_MODES)
  roundingMode?: PayrollRoundingModeValue;

  @ApiPropertyOptional({
    example: 10.5,
    minimum: 0,
    maximum: 100,
    description: 'Social insurance employee rate (%)',
  })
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
    description:
      'Whether probation rate applies to allowances (seniority & responsibility) as well as base salary',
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
    description:
      'Minimum worked-hours-to-shift ratio to count as 1 full-time attendance day (0 < ratio <= 1)',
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
    description:
      'Whether approved leave on a scheduled Saturday/Sunday still loses the attendance bonus',
  })
  @IsOptional()
  @IsBoolean()
  approvedLeaveOnScheduledWeekendLosesBonus?: boolean;

  @ApiPropertyOptional({
    example: 50,
    minimum: 0,
    maximum: 100,
    nullable: true,
    description:
      'Maximum salary advance warning limit (% of estimated salary; null or 0 disables warning)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  maxSalaryAdvancePercent?: number | null;

  @ApiPropertyOptional({
    example: true,
    default: true,
    description: 'Enable automatic payslip confirmation after N days without employee feedback',
  })
  @IsOptional()
  @IsBoolean()
  autoConfirmEnabled?: boolean;

  @ApiPropertyOptional({
    example: 3,
    minimum: 1,
    maximum: 30,
    default: 3,
    description:
      'Number of days after PENDING_CONFIRM before system auto-confirms payslip (1..30, default 3)',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  autoConfirmDays?: number;

  @ApiPropertyOptional({
    example: 1,
    minimum: 0,
    maximum: 29,
    default: 1,
    description:
      'Days after PENDING_CONFIRM before sending reminder notification to unconfirmed employees (0..29, default 1)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(29)
  confirmRemindAfterDays?: number;

  @ApiPropertyOptional({
    example: 24,
    minimum: 1,
    maximum: 168,
    default: 24,
    description:
      'Minimum hours between duplicate confirmation reminders for the same payslip (1..168, default 24)',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(168)
  confirmRemindIntervalHours?: number;
}

export class UpdatePayrollPolicyBranchDto {
  @ApiPropertyOptional({
    example: 5.0,
    minimum: 0.5,
    maximum: 24,
    description: 'Standard hours per day / work unit fallback for this employment branch',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.5)
  @Max(24)
  standardHoursPerDay?: number;

  @ApiPropertyOptional({
    example: 1.5,
    minimum: 1,
    maximum: 10,
    description: 'Weekday overtime multiplier (1.00..10.00)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(10)
  weekdayOtMultiplier?: number;

  @ApiPropertyOptional({
    example: 2.0,
    minimum: 1,
    maximum: 10,
    description: 'Weekend overtime multiplier (1.00..10.00)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(10)
  weekendOtMultiplier?: number;

  @ApiPropertyOptional({
    example: 3.0,
    minimum: 1,
    maximum: 10,
    description: 'Holiday overtime multiplier (1.00..10.00)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(10)
  holidayOtMultiplier?: number;

  @ApiPropertyOptional({
    example: 1000,
    minimum: 1,
    maximum: 1_000_000,
    description: 'Final payroll rounding unit in VND (1..1,000,000)',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  roundingUnit?: number;

  @ApiPropertyOptional({ enum: PAYROLL_ROUNDING_MODES, default: 'NEAREST' })
  @IsOptional()
  @IsIn(PAYROLL_ROUNDING_MODES)
  roundingMode?: PayrollRoundingModeValue;

  @ApiPropertyOptional({
    example: 80,
    minimum: 0,
    maximum: 100,
    description: 'Probation pay rate (%) applied during probation period (0..100)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  probationRate?: number;

  @ApiPropertyOptional({
    example: true,
    description: 'Whether probation rate applies to allowances (seniority & responsibility)',
  })
  @IsOptional()
  @IsBoolean()
  probationAppliesToAllowances?: boolean;

  @ApiPropertyOptional({
    example: 50000,
    minimum: 0,
    description: 'Monthly seniority allowance per completed active paid year in VND (>= 0)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  seniorityAllowancePerYear?: number;

  @ApiPropertyOptional({
    example: 500000,
    minimum: 0,
    description: 'Attendance bonus amount in VND (>= 0)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  attendanceBonusAmount?: number;

  @ApiPropertyOptional({
    example: 2,
    minimum: 0,
    maximum: 31,
    description: 'Allowed off days per month for attendance bonus (FULL_TIME branch, 0..31)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(31)
  allowedOffDaysPerMonth?: number;

  @ApiPropertyOptional({
    example: 0.5,
    minimum: 0.01,
    maximum: 1,
    description: 'Minimum worked-hours-to-shift ratio to count as 1 attendance day (0.01..1.00)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1)
  minShiftRatioForAttendanceDay?: number;

  @ApiPropertyOptional({
    example: 120,
    minimum: 0.01,
    maximum: 744,
    nullable: true,
    description:
      'Minimum monthly hours for PART_TIME attendance bonus (null = monthDays * standardHoursPerDay)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(744)
  minMonthlyHoursForBonus?: number | null;

  @ApiPropertyOptional({
    example: true,
    description: 'Require no absence on scheduled weekend shifts to earn attendance bonus',
  })
  @IsOptional()
  @IsBoolean()
  noWeekendOffCondition?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'Whether approved leave on a scheduled weekend still loses the attendance bonus',
  })
  @IsOptional()
  @IsBoolean()
  approvedLeaveOnScheduledWeekendLosesBonus?: boolean;
}

export class UpdatePayrollPoliciesDto {
  @ApiPropertyOptional({ type: UpdatePayrollPolicyBranchDto })
  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => UpdatePayrollPolicyBranchDto)
  fullTime?: UpdatePayrollPolicyBranchDto;

  @ApiPropertyOptional({ type: UpdatePayrollPolicyBranchDto })
  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => UpdatePayrollPolicyBranchDto)
  partTime?: UpdatePayrollPolicyBranchDto;
}

export class UpdateSocialInsuranceBranchDto {
  @ApiPropertyOptional({
    example: true,
    description:
      'Default socialInsuranceApplies when creating a new compensation profile for this branch',
  })
  @IsOptional()
  @IsBoolean()
  socialInsuranceDefaultEnabled?: boolean;

  @ApiPropertyOptional({
    example: 10.5,
    minimum: 0,
    maximum: 100,
    description: 'Employee social insurance rate (%) deducted from netPay',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  socialInsuranceEmployeeRate?: number;

  @ApiPropertyOptional({
    example: 21.5,
    minimum: 0,
    maximum: 100,
    description:
      'Employer social insurance rate (%) stored for statistics only (not deducted from netPay)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  socialInsuranceEmployerRate?: number;

  @ApiPropertyOptional({
    enum: SOCIAL_INSURANCE_BASE_MODES,
    default: 'COMPENSATION_SI_SALARY',
    description: 'Base salary mode used to calculate social insurance contributions',
  })
  @IsOptional()
  @IsIn(SOCIAL_INSURANCE_BASE_MODES)
  socialInsuranceBaseMode?: SocialInsuranceBaseModeValue;

  @ApiPropertyOptional({
    example: 5000000,
    minimum: 0,
    description:
      'Fixed social insurance base amount in VND (used when socialInsuranceBaseMode = FIXED_AMOUNT)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  socialInsuranceFixedBase?: number;

  @ApiPropertyOptional({
    example: false,
    description: 'Whether to apply social insurance during full-month probation (false = exempt)',
  })
  @IsOptional()
  @IsBoolean()
  socialInsuranceApplyProbation?: boolean;

  @ApiPropertyOptional({
    example: 80,
    minimum: 0.01,
    maximum: 744,
    nullable: true,
    description:
      'Minimum monthly regular hours for PART_TIME social insurance (null = no minimum threshold)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(744)
  socialInsuranceMinMonthlyHours?: number | null;
}

export class UpdateSocialInsuranceSettingsDto {
  @ApiPropertyOptional({ type: UpdateSocialInsuranceBranchDto })
  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => UpdateSocialInsuranceBranchDto)
  fullTime?: UpdateSocialInsuranceBranchDto;

  @ApiPropertyOptional({ type: UpdateSocialInsuranceBranchDto })
  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => UpdateSocialInsuranceBranchDto)
  partTime?: UpdateSocialInsuranceBranchDto;
}

export class UpdateAttendancePenaltyBranchDto {
  @ApiPropertyOptional({
    enum: PENALTY_CALCULATION_MODES,
    default: 'PER_MINUTE',
    description: 'Late arrival penalty calculation mode',
  })
  @IsOptional()
  @IsIn(PENALTY_CALCULATION_MODES)
  latePenaltyMode?: PenaltyCalculationModeValue;

  @ApiPropertyOptional({
    example: 2000,
    minimum: 0,
    description: 'Late penalty amount in VND (per minute or fixed per occurrence)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  latePenaltyAmount?: number;

  @ApiPropertyOptional({
    example: 50000,
    minimum: 0,
    nullable: true,
    description: 'Maximum late penalty cap per shift in VND (null = no cap)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  latePenaltyMaxPerShift?: number | null;

  @ApiPropertyOptional({
    enum: PENALTY_CALCULATION_MODES,
    default: 'PER_MINUTE',
    description: 'Early leave penalty calculation mode',
  })
  @IsOptional()
  @IsIn(PENALTY_CALCULATION_MODES)
  earlyLeavePenaltyMode?: PenaltyCalculationModeValue;

  @ApiPropertyOptional({
    example: 1000,
    minimum: 0,
    description: 'Early leave penalty amount in VND (per minute or fixed per occurrence)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  earlyLeavePenaltyAmount?: number;

  @ApiPropertyOptional({
    example: 50000,
    minimum: 0,
    nullable: true,
    description: 'Maximum early leave penalty cap per shift in VND (null = no cap)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  earlyLeavePenaltyMaxPerShift?: number | null;

  @ApiPropertyOptional({
    example: 20000,
    minimum: 0,
    description: 'Missing punch penalty per occurrence in VND',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  missingPunchPenalty?: number;

  @ApiPropertyOptional({
    example: 1,
    minimum: 0,
    maximum: 31,
    description: 'Number of free (waived) missing punches per calendar month (integer 0..31)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(31)
  freeMissingPunchesPerMonth?: number;
}

export class UpdateAttendancePenaltiesDto {
  @ApiPropertyOptional({ type: UpdateAttendancePenaltyBranchDto })
  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => UpdateAttendancePenaltyBranchDto)
  fullTime?: UpdateAttendancePenaltyBranchDto;

  @ApiPropertyOptional({ type: UpdateAttendancePenaltyBranchDto })
  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => UpdateAttendancePenaltyBranchDto)
  partTime?: UpdateAttendancePenaltyBranchDto;
}

export class UpdatePayrollCutoffSettingsDto {
  @ApiPropertyOptional({
    minimum: 1,
    maximum: 28,
    example: 5,
    description: 'Ngày chốt bảng lương hàng tháng (số nguyên 1..28)',
  })
  @IsOptional()
  @IsInt({ message: 'cutoffDay phải là số nguyên từ 1 đến 28' })
  @Min(1, { message: 'cutoffDay phải từ 1 đến 28' })
  @Max(28, { message: 'cutoffDay phải từ 1 đến 28' })
  cutoffDay?: number;

  @ApiPropertyOptional({
    enum: CUTOFF_MONTH_TARGETS,
    default: 'NEXT_MONTH',
    description: 'Hạn chốt rơi vào tháng hiện hành (SAME_MONTH) hoặc tháng kế tiếp (NEXT_MONTH)',
  })
  @IsOptional()
  @IsIn(CUTOFF_MONTH_TARGETS, {
    message: 'cutoffTarget phải là SAME_MONTH hoặc NEXT_MONTH',
  })
  cutoffTarget?: CutoffMonthTargetValue;

  @ApiPropertyOptional({
    default: true,
    description: 'Bật nhắc nhở trước hạn chốt lương',
  })
  @IsOptional()
  @IsBoolean()
  remindEnabled?: boolean;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 14,
    example: 2,
    description: 'Số ngày nhắc trước hạn chốt lương (số nguyên 0..14)',
  })
  @IsOptional()
  @IsInt({ message: 'remindDaysBefore phải là số nguyên từ 0 đến 14' })
  @Min(0, { message: 'remindDaysBefore phải từ 0 đến 14' })
  @Max(14, { message: 'remindDaysBefore phải từ 0 đến 14' })
  remindDaysBefore?: number;

  @ApiPropertyOptional({
    default: true,
    description: 'Bật nhắc nhở khi quá hạn chốt lương (chỉ nhắc, tuyệt đối không tự khóa kỳ)',
  })
  @IsOptional()
  @IsBoolean()
  overdueRemindEnabled?: boolean;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 15,
    example: 2,
    description: 'Số ngày gợi ý nhân viên xác nhận phiếu lương (số nguyên 1..15)',
  })
  @IsOptional()
  @IsInt({ message: 'employeeConfirmDays phải là số nguyên từ 1 đến 15' })
  @Min(1, { message: 'employeeConfirmDays phải từ 1 đến 15' })
  @Max(15, { message: 'employeeConfirmDays phải từ 1 đến 15' })
  employeeConfirmDays?: number;

  @ApiPropertyOptional({
    default: true,
    description: 'Hiển thị mã số thuế công ty trên phiếu lương',
  })
  @IsOptional()
  @IsBoolean()
  showCompanyTaxOnPayslip?: boolean;

  @ApiPropertyOptional({
    example:
      'Mọi thắc mắc về phiếu lương vui lòng liên hệ phòng Nhân sự trong vòng 02 ngày làm việc.',
    maxLength: 500,
    nullable: true,
    description: 'Lời nhắn chân trang phiếu lương (tối đa 500 ký tự; chuỗi rỗng sẽ lưu thành null)',
  })
  @Transform(trimToNullTransform)
  @IsOptional()
  @IsString({ message: 'payslipFooterNote phải là chuỗi ký tự hợp lệ' })
  @MaxLength(500, {
    message: 'Ghi chú cuối phiếu lương không được vượt quá 500 ký tự',
  })
  payslipFooterNote?: string | null;
}
