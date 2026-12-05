import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import type {
  GraceExcessRule,
  GracePeriodMode,
  PayrollRoundingMode,
  WorkRoundingStepMinutes,
  WorkUnitMode,
} from "../../payroll/payslips/attendance-policy.util";

const WORK_UNIT_MODES: readonly WorkUnitMode[] = ["DAILY", "HOURLY"];
const GRACE_PERIOD_MODES: readonly GracePeriodMode[] = ["PER_SHIFT", "MONTHLY_POOL"];
const GRACE_EXCESS_RULES: readonly GraceExcessRule[] = ["EXCESS_ONLY", "FULL_MINUTES"];
const WORK_ROUNDING_STEPS: readonly WorkRoundingStepMinutes[] = [0, 5, 10, 15, 30, 60];

export interface AttendanceRuleBranchDto {
  employmentType: "FULL_TIME" | "PART_TIME";
  workUnitMode: WorkUnitMode;
  workUnitLabel: "ngày" | "giờ";
  standardHoursPerDay: number;
  minBillableMinutesPerShift: number;
  graceMode: GracePeriodMode;
  graceExcessRule: GraceExcessRule;
  lateGraceMinutesPerShift: number;
  earlyLeaveGraceMinutesPerShift: number;
  monthlyGracePoolMinutes: number;
  monthlyGraceIncludesEarlyLeave: boolean;
  workRoundingStepMinutes: WorkRoundingStepMinutes;
  workRoundingMode: PayrollRoundingMode;
  overtimeTriggerMinutes: number;
}

export interface AttendanceRulesResponse {
  fullTime: AttendanceRuleBranchDto;
  partTime: AttendanceRuleBranchDto;
  rosterAutoGenerateEnabled: boolean;
  rosterGenerationDay: number;
}

export interface CompanyHolidayDto {
  id: string;
  date: string;
  year: number;
  name: string;
  isRecurringAnnual: boolean;
  isPaidForFullTime: boolean;
  isPaidForPartTime: boolean;
  bonusPercent: number;
  isActive: boolean;
  note: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyHolidayListResponse {
  year: number;
  standardWorkWeekdays: number[];
  weekendDays: number[];
  items: CompanyHolidayDto[];
}

export interface CopyHolidayYearResponse {
  fromYear: number;
  toYear: number;
  copiedCount: number;
  skippedCount: number;
  items: CompanyHolidayDto[];
}

export interface WorkCalendarResponse {
  standardWorkWeekdays: number[];
  weekendDays: number[];
}

const ISO_DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ROUNDING_MODES: readonly PayrollRoundingMode[] = ["NEAREST", "UP", "DOWN"];

export class UpdateAttendanceRuleBranchDto {
  @ApiPropertyOptional({ enum: WORK_UNIT_MODES })
  @IsOptional()
  @IsIn(WORK_UNIT_MODES)
  workUnitMode?: WorkUnitMode;

  @ApiPropertyOptional({ minimum: 0.5, maximum: 24, example: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.5)
  @Max(24)
  standardHoursPerDay?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 480, example: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(480)
  minBillableMinutesPerShift?: number;

  @ApiPropertyOptional({ enum: GRACE_PERIOD_MODES })
  @IsOptional()
  @IsIn(GRACE_PERIOD_MODES)
  graceMode?: GracePeriodMode;

  @ApiPropertyOptional({ enum: GRACE_EXCESS_RULES })
  @IsOptional()
  @IsIn(GRACE_EXCESS_RULES)
  graceExcessRule?: GraceExcessRule;

  @ApiPropertyOptional({ minimum: 0, maximum: 120, example: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(120)
  lateGraceMinutesPerShift?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 120, example: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(120)
  earlyLeaveGraceMinutesPerShift?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 1440, example: 60 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1440)
  monthlyGracePoolMinutes?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  monthlyGraceIncludesEarlyLeave?: boolean;

  @ApiPropertyOptional({ enum: WORK_ROUNDING_STEPS, example: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn(WORK_ROUNDING_STEPS)
  workRoundingStepMinutes?: WorkRoundingStepMinutes;

  @ApiPropertyOptional({ enum: ROUNDING_MODES, example: "NEAREST" })
  @IsOptional()
  @IsIn(ROUNDING_MODES)
  workRoundingMode?: PayrollRoundingMode;

  @ApiPropertyOptional({ minimum: 0, maximum: 240, example: 15 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(240)
  overtimeTriggerMinutes?: number;
}

export class UpdateAttendanceRulesDto {
  @ApiPropertyOptional({ type: UpdateAttendanceRuleBranchDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateAttendanceRuleBranchDto)
  fullTime?: UpdateAttendanceRuleBranchDto;

  @ApiPropertyOptional({ type: UpdateAttendanceRuleBranchDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateAttendanceRuleBranchDto)
  partTime?: UpdateAttendanceRuleBranchDto;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  rosterAutoGenerateEnabled?: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 28, example: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(28)
  rosterGenerationDay?: number;
}

export class ListHolidaysQueryDto {
  @ApiPropertyOptional({ example: 2026, minimum: 2000, maximum: 2100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

export class CreateCompanyHolidayDto {
  @ApiProperty({ example: "2026-09-02", description: "Ngày nghỉ lễ (YYYY-MM-DD)" })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @Matches(ISO_DATE_PATTERN, {
    message: "date phải đúng định dạng YYYY-MM-DD",
  })
  date!: string;

  @ApiProperty({ example: "Ngày Quốc khánh", maxLength: 120 })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: "Tên ngày lễ không được để trống" })
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isRecurringAnnual?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isPaidForFullTime?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isPaidForPartTime?: boolean;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 1000,
    default: 200,
    description: "% thưởng cộng thêm trên lương cơ bản khi đi làm ngày lễ (VD: 200 = +200%, tổng hưởng 300%)",
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000)
  bonusPercent?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ maxLength: 250, nullable: true })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === null || value === undefined) return value;
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  })
  @IsString()
  @MaxLength(250)
  note?: string | null;
}

export class UpdateCompanyHolidayDto {
  @ApiPropertyOptional({ example: "2026-09-02" })
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @Matches(ISO_DATE_PATTERN, {
    message: "date phải đúng định dạng YYYY-MM-DD",
  })
  date?: string;

  @ApiPropertyOptional({ example: "Ngày Quốc khánh", maxLength: 120 })
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: "Tên ngày lễ không được để trống" })
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isRecurringAnnual?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPaidForFullTime?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPaidForPartTime?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 1000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000)
  bonusPercent?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ maxLength: 250, nullable: true })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === null || value === undefined) return value;
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  })
  @IsString()
  @MaxLength(250)
  note?: string | null;
}

export class CopyHolidayYearDto {
  @ApiProperty({ example: 2026, minimum: 2000, maximum: 2100 })
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  fromYear!: number;

  @ApiProperty({ example: 2027, minimum: 2000, maximum: 2100 })
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  toYear!: number;
}

export class UpdateWorkCalendarDto {
  @ApiPropertyOptional({
    type: [Number],
    example: [1, 2, 3, 4, 5, 6],
    description: "Các ngày làm việc chuẩn trong tuần (0=CN..6=T7, không rỗng, không trùng)",
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: "standardWorkWeekdays phải có ít nhất 1 ngày" })
  @ArrayMaxSize(7)
  @ArrayUnique({ message: "standardWorkWeekdays không được trùng ngày" })
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  standardWorkWeekdays?: number[];

  @ApiPropertyOptional({
    type: [Number],
    example: [0, 6],
    description: "Các ngày cuối tuần (0=CN..6=T7, mặc định [0, 6], có thể để trống [])",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @ArrayUnique({ message: "weekendDays không được trùng ngày" })
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  weekendDays?: number[];
}

export const CUTOFF_MONTH_TARGETS = ["SAME_MONTH", "NEXT_MONTH"] as const;
export type CutoffMonthTargetValue = (typeof CUTOFF_MONTH_TARGETS)[number];

export interface TimesheetCutoffSettingsResponse {
  cutoffDay: number;
  cutoffTarget: CutoffMonthTargetValue;
  remindEnabled: boolean;
  remindDaysBefore: number;
  overdueRemindEnabled: boolean;
  attendanceIncidentThreshold: number;
  retroactiveApprovalMaxDays: number;
  timezone: string;
  updatedAt: string;
}

export class UpdateTimesheetCutoffSettingsDto {
  @ApiPropertyOptional({
    minimum: 1,
    maximum: 28,
    example: 2,
    description: "Ngày chốt bảng công hàng tháng (số nguyên 1..28)",
  })
  @IsOptional()
  @IsInt({ message: "cutoffDay phải là số nguyên từ 1 đến 28" })
  @Min(1, { message: "cutoffDay phải từ 1 đến 28" })
  @Max(28, { message: "cutoffDay phải từ 1 đến 28" })
  cutoffDay?: number;

  @ApiPropertyOptional({
    enum: CUTOFF_MONTH_TARGETS,
    default: "NEXT_MONTH",
    description: "Hạn chốt rơi vào tháng hiện hành (SAME_MONTH) hoặc tháng kế tiếp (NEXT_MONTH)",
  })
  @IsOptional()
  @IsIn(CUTOFF_MONTH_TARGETS, {
    message: "cutoffTarget phải là SAME_MONTH hoặc NEXT_MONTH",
  })
  cutoffTarget?: CutoffMonthTargetValue;

  @ApiPropertyOptional({
    default: true,
    description: "Bật nhắc nhở trước hạn chốt công",
  })
  @IsOptional()
  @IsBoolean()
  remindEnabled?: boolean;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 14,
    example: 2,
    description: "Số ngày nhắc trước hạn chốt công (số nguyên 0..14)",
  })
  @IsOptional()
  @IsInt({ message: "remindDaysBefore phải là số nguyên từ 0 đến 14" })
  @Min(0, { message: "remindDaysBefore phải từ 0 đến 14" })
  @Max(14, { message: "remindDaysBefore phải từ 0 đến 14" })
  remindDaysBefore?: number;

  @ApiPropertyOptional({
    default: true,
    description: "Bật nhắc nhở khi quá hạn chốt công (chỉ nhắc, tuyệt đối không tự khóa kỳ)",
  })
  @IsOptional()
  @IsBoolean()
  overdueRemindEnabled?: boolean;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 20,
    example: 3,
    description:
      "Số lần chấm công lỗi liên tiếp để gợi ý gửi đơn xin duyệt công (số nguyên 1..20)",
  })
  @IsOptional()
  @IsInt({
    message: "attendanceIncidentThreshold phải là số nguyên từ 1 đến 20",
  })
  @Min(1, { message: "attendanceIncidentThreshold phải từ 1 đến 20" })
  @Max(20, { message: "attendanceIncidentThreshold phải từ 1 đến 20" })
  attendanceIncidentThreshold?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 365,
    example: 0,
    description:
      "Số ngày quá khứ tối đa cho phép gửi đơn bổ sung/chỉnh công (0 = không giới hạn, 1..365)",
  })
  @IsOptional()
  @IsInt({
    message: "retroactiveApprovalMaxDays phải là số nguyên từ 0 đến 365",
  })
  @Min(0, { message: "retroactiveApprovalMaxDays phải từ 0 đến 365" })
  @Max(365, { message: "retroactiveApprovalMaxDays phải từ 0 đến 365" })
  retroactiveApprovalMaxDays?: number;
}
