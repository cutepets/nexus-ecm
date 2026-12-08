import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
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
  Validate,
  ValidateIf,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { isValidIanaTimeZone } from '../../../common/utils/company-time';
import { normalizeAndValidateOrigin } from '../../../core/config/cors-origin';

@ValidatorConstraint({ name: 'isHttpOrigin', async: false })
export class IsHttpOriginConstraint implements ValidatorConstraintInterface {
  private lastError =
    'Origin không hợp lệ (chỉ chấp nhận dạng http://host[:port] hoặc https://host[:port], không chứa *, /path hay query)';

  validate(value: unknown): boolean {
    try {
      normalizeAndValidateOrigin(value, 'Origin');
      return true;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : this.lastError;
      return false;
    }
  }

  defaultMessage(): string {
    return this.lastError;
  }
}

export const COMPANY_TAX_CODE_REGEX = /^[0-9A-Za-z\-\s]{1,32}$/;
export const COMPANY_PHONE_REGEX = /^[0-9+\-\s().]{6,32}$/;

const trimToNullTransform = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const trimLowerToNullTransform = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
};

@ValidatorConstraint({ name: 'isIanaTimeZone', async: false })
export class IsIanaTimeZoneConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return isValidIanaTimeZone(value);
  }

  defaultMessage(): string {
    return 'Múi giờ (timezone) không thuộc danh sách IANA hợp lệ (ví dụ: Asia/Ho_Chi_Minh, Asia/Tokyo)';
  }
}

const LOCALES = ['vi-VN', 'en-US'] as const;
const CURRENCIES = ['VND', 'USD'] as const;
const EMPLOYMENT_TYPES = ['VAN_PHONG', 'CUA_HANG_POS', 'CONG_TRUONG', 'TU_XA', 'CA_KIP'] as const;
const PAYROLL_MODES = ['MONTHLY', 'HOURLY', 'SHIFT', 'HYBRID'] as const;

export class UpdateCompanySettingDto {
  @ApiPropertyOptional({ example: 'Công ty TNHH Nexus' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'Tên công ty không được để trống' })
  @MaxLength(120, { message: 'Tên công ty không được vượt quá 120 ký tự' })
  companyName?: string;

  @ApiPropertyOptional({ example: '0101234567', nullable: true })
  @Transform(trimToNullTransform)
  @IsOptional()
  @IsString()
  @MaxLength(32, { message: 'Mã số thuế không được vượt quá 32 ký tự' })
  @Matches(COMPANY_TAX_CODE_REGEX, {
    message:
      'Mã số thuế chỉ được chứa chữ cái, chữ số, dấu gạch ngang hoặc khoảng trắng (tối đa 32 ký tự)',
  })
  taxCode?: string | null;

  @ApiPropertyOptional({ example: '123 Đường Láng, Đống Đa, Hà Nội', nullable: true })
  @Transform(trimToNullTransform)
  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'Địa chỉ công ty không được vượt quá 300 ký tự' })
  address?: string | null;

  @ApiPropertyOptional({ example: '0901234567', nullable: true })
  @Transform(trimToNullTransform)
  @IsOptional()
  @IsString()
  @MaxLength(32, { message: 'Số điện thoại không được vượt quá 32 ký tự' })
  @Matches(COMPANY_PHONE_REGEX, {
    message: 'Số điện thoại không hợp lệ (6-32 ký tự, chỉ gồm chữ số và +, -, (), ., khoảng trắng)',
  })
  phone?: string | null;

  @ApiPropertyOptional({ example: 'ketoan@company.vn', nullable: true })
  @Transform(trimLowerToNullTransform)
  @IsOptional()
  @IsString()
  @MaxLength(120, { message: 'Email công ty không được vượt quá 120 ký tự' })
  @IsEmail({}, { message: 'Email công ty không đúng định dạng' })
  email?: string | null;

  @ApiPropertyOptional({ example: 'Asia/Ho_Chi_Minh' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @ValidateIf((_obj, value) => value !== undefined)
  @IsString({ message: 'Múi giờ (timezone) phải là chuỗi IANA hợp lệ' })
  @MaxLength(64, { message: 'Múi giờ (timezone) không hợp lệ' })
  @Validate(IsIanaTimeZoneConstraint)
  timezone?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  showCompanyTaxOnPayslip?: boolean;

  @ApiPropertyOptional({
    example:
      'Mọi thắc mắc về phiếu lương vui lòng liên hệ phòng Nhân sự trong vòng 02 ngày làm việc.',
    nullable: true,
  })
  @Transform(trimToNullTransform)
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Ghi chú cuối phiếu lương không được vượt quá 500 ký tự' })
  payslipFooterNote?: string | null;

  @ApiPropertyOptional({ description: 'Logo company as a small base64 image' })
  @IsOptional()
  @IsString()
  @MaxLength(3_000_000)
  logo?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  removeLogo?: boolean;

  @ApiPropertyOptional({ description: 'Open Graph share preview image as a base64 image' })
  @IsOptional()
  @IsString()
  @MaxLength(3_000_000)
  shareImage?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  removeShareImage?: boolean;

  @ApiPropertyOptional({ enum: LOCALES, example: 'vi-VN' })
  @IsOptional()
  @IsIn(LOCALES)
  locale?: (typeof LOCALES)[number];

  @ApiPropertyOptional({ enum: CURRENCIES, example: 'VND' })
  @IsOptional()
  @IsIn(CURRENCIES)
  currency?: (typeof CURRENCIES)[number];

  @ApiPropertyOptional({ minimum: 0, maximum: 6, example: 1 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(6)
  weekStartsOn?: number;

  @ApiPropertyOptional({
    enum: ['NONE', 'TURN_HEAD', 'SMILE', 'NOD', 'RANDOM'],
    default: 'RANDOM',
  })
  @IsOptional()
  @IsIn(['NONE', 'TURN_HEAD', 'SMILE', 'NOD', 'RANDOM'])
  livenessMode?: 'NONE' | 'TURN_HEAD' | 'SMILE' | 'NOD' | 'RANDOM';

  @ApiPropertyOptional({ minimum: 0.4, maximum: 0.7, default: 0.55 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.4)
  @Max(0.7)
  faceMatchThreshold?: number;

  @ApiPropertyOptional({ minimum: 0.3, maximum: 0.65, default: 0.43 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.3)
  @Max(0.65)
  faceDuplicateThreshold?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  faceRecognitionEnabled?: boolean;

  @ApiPropertyOptional({ minimum: 7, maximum: 3650, default: 90 })
  @IsOptional()
  @IsInt()
  @Min(7)
  @Max(3650)
  auditRetentionDays?: number;

  @ApiPropertyOptional({ default: true, description: 'Tự sinh lịch tháng kế tiếp' })
  @IsOptional()
  @IsBoolean()
  rosterAutoGenerateEnabled?: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 28, default: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(28)
  rosterGenerationDay?: number;

  @ApiPropertyOptional({
    example: ['https://chamcong.petshophanoi.com'],
    description: 'Các origin HTTP/HTTPS được phép gọi API (CORS).',
  })
  @IsOptional()
  @IsArray({ message: 'Danh sách trustedWebOrigins phải là mảng chuỗi' })
  @ArrayMaxSize(20, { message: 'Danh sách trustedWebOrigins tối đa 20 origin' })
  @IsString({ each: true, message: 'Mỗi origin trong trustedWebOrigins phải là chuỗi' })
  @Validate(IsHttpOriginConstraint, { each: true })
  trustedWebOrigins?: string[];
}

export class UpdateAttendancePolicyDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  attendanceMovementSensitivity?: number;

  @IsOptional()
  @IsIn(['NONE', 'TURN_HEAD', 'SMILE', 'NOD', 'RANDOM'])
  livenessMode?: 'NONE' | 'TURN_HEAD' | 'SMILE' | 'NOD' | 'RANDOM';

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.4)
  @Max(0.7)
  faceMatchThreshold?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.3)
  @Max(0.65)
  faceDuplicateThreshold?: number;

  @IsOptional()
  @IsBoolean()
  faceRecognitionEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  attendancePhotoEnhancementEnabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(7)
  @Max(3650)
  auditRetentionDays?: number;

  @IsOptional()
  @IsBoolean()
  rosterAutoGenerateEnabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(28)
  rosterGenerationDay?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 20,
    default: 3,
    description: 'Số lần chấm công lỗi liên tiếp để gợi ý gửi đơn xin duyệt công (1..20)',
  })
  @IsOptional()
  @IsInt({
    message: 'attendanceIncidentThreshold phải là số nguyên từ 1 đến 20',
  })
  @Min(1, { message: 'attendanceIncidentThreshold phải từ 1 đến 20' })
  @Max(20, { message: 'attendanceIncidentThreshold phải từ 1 đến 20' })
  attendanceIncidentThreshold?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 365,
    default: 0,
    description:
      'Số ngày quá khứ tối đa cho phép gửi đơn bổ sung/chỉnh công (0 = không giới hạn, 1..365)',
  })
  @IsOptional()
  @IsInt({
    message: 'retroactiveApprovalMaxDays phải là số nguyên từ 0 đến 365',
  })
  @Min(0, { message: 'retroactiveApprovalMaxDays phải từ 0 đến 365' })
  @Max(365, { message: 'retroactiveApprovalMaxDays phải từ 0 đến 365' })
  retroactiveApprovalMaxDays?: number;
}

export class UpdateEmploymentTypesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @IsIn(EMPLOYMENT_TYPES, { each: true })
  employmentTypes!: (typeof EMPLOYMENT_TYPES)[number][];
}

export class UpdatePayrollSettingDto {
  @IsOptional()
  @IsIn(PAYROLL_MODES)
  payrollMode?: (typeof PAYROLL_MODES)[number];

  @IsOptional()
  @IsIn(['DAILY', 'HOURLY'])
  workUnitMode?: 'DAILY' | 'HOURLY';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  payrollCutoffDay?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  timesheetStartDay?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  timesheetEndDay?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  latePenaltyPerMinute?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  missingPunchPenalty?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(240)
  overtimeTriggerMinutes?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(10)
  overtimeMultiplier?: number;
}

export class UpdateIntegrationSettingDto {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  integrationApiEnabled?: boolean;

  @ApiPropertyOptional({
    example: ['https://pos.example.vn'],
    description: 'Danh sách domain POS được phép gọi API tích hợp.',
  })
  @IsOptional()
  @IsArray({ message: 'Danh sách integrationAllowedOrigins phải là mảng chuỗi' })
  @ArrayMaxSize(20, {
    message: 'Danh sách integrationAllowedOrigins tối đa 20 origin',
  })
  @IsString({
    each: true,
    message: 'Mỗi origin trong integrationAllowedOrigins phải là chuỗi',
  })
  @MaxLength(200, {
    each: true,
    message: 'Mỗi origin không được vượt quá 200 ký tự',
  })
  @Validate(IsHttpOriginConstraint, { each: true })
  integrationAllowedOrigins?: string[];

  @ApiPropertyOptional({
    example: ['https://chamcong.petshophanoi.com'],
    description: 'Danh sách Web Origins tin cậy được phép CORS gọi API.',
  })
  @IsOptional()
  @IsArray({ message: 'Danh sách trustedWebOrigins phải là mảng chuỗi' })
  @ArrayMaxSize(20, {
    message: 'Danh sách trustedWebOrigins tối đa 20 origin',
  })
  @IsString({
    each: true,
    message: 'Mỗi origin trong trustedWebOrigins phải là chuỗi',
  })
  @MaxLength(200, {
    each: true,
    message: 'Mỗi origin không được vượt quá 200 ký tự',
  })
  @Validate(IsHttpOriginConstraint, { each: true })
  trustedWebOrigins?: string[];
}

export class CreateBranchDto {
  @IsString() @MaxLength(32) code!: string;
  @IsString() @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(250) address?: string;
  @IsNumber() @Min(-90) @Max(90) latitude!: number;
  @IsNumber() @Min(-180) @Max(180) longitude!: number;
  @IsOptional() @IsInt() @Min(10) @Max(10000) radiusMeters?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateBranchDto extends PartialType(CreateBranchDto) {}

export class DeleteBranchDto {
  @ApiProperty({
    format: 'password',
    description: 'Current password of the admin confirming forced branch deletion',
  })
  @IsString()
  @IsNotEmpty()
  currentPassword!: string;
}

export class CleanupOrphanStorageDto {
  @ApiProperty({
    format: 'password',
    description: 'Current password of the admin confirming orphan file cleanup',
  })
  @IsString()
  @IsNotEmpty()
  currentPassword!: string;
}

export class UpdateStorageSettingDto {
  @ApiPropertyOptional({
    minimum: 7,
    maximum: 3650,
    default: 90,
    description: 'Retention period in days for audit photos and managed storage cleanup (7-3650)',
  })
  @IsOptional()
  @IsInt()
  @Min(7)
  @Max(3650)
  auditRetentionDays?: number;
}

export class BulkDeleteOperationalDataDto {
  @ApiProperty({ example: '2026-01-01' })
  @IsDateString()
  fromDate!: string;

  @ApiProperty({ example: '2026-01-31' })
  @IsDateString()
  toDate!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  attendance?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  schedules?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  files?: boolean;

  @ApiProperty({
    format: 'password',
    description: 'Current password of the admin confirming bulk deletion',
  })
  @IsString()
  @IsNotEmpty()
  currentPassword!: string;
}

export class ReorderBranchesDto {
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  branchIds!: string[];
}

/** @deprecated Branch assignment is retained only for historical records. */
export class CreateEmployeeBranchAssignmentDto {
  @IsString() employeeId!: string;
  @IsString() branchId!: string;
  @IsDateString() effectiveFrom!: string;
  @IsOptional() @IsDateString() effectiveTo?: string;
  @IsOptional() @IsBoolean() allowRemote?: boolean;
}

export class CreateBranchLocationDto {
  @IsString() @MaxLength(40) code!: string;
  @IsString() @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(250) address?: string;
  @IsNumber() @Min(-90) @Max(90) latitude!: number;
  @IsNumber() @Min(-180) @Max(180) longitude!: number;
  @IsOptional() @IsInt() @Min(10) @Max(10000) radiusMeters?: number;
  @IsOptional() @IsBoolean() allowRemote?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
