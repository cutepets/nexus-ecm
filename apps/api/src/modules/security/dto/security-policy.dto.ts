import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { isValidIdleTimeoutMinutes } from '../password-policy.validator';

@ValidatorConstraint({ name: 'idleTimeoutMinutes', async: false })
class IdleTimeoutMinutesConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === 'number' && isValidIdleTimeoutMinutes(value);
  }

  defaultMessage(): string {
    return 'Thời gian tự đăng xuất khi không thao tác phải là 0 (tắt) hoặc từ 5 đến 1440 phút';
  }
}

export class UpdateSessionPolicySettingsDto {
  @ApiPropertyOptional({ minimum: 5, maximum: 1440, example: 15 })
  @IsOptional()
  @IsInt({ message: 'Thời hạn phiên truy cập phải là số nguyên (phút)' })
  @Min(5, { message: 'Thời hạn phiên truy cập tối thiểu 5 phút' })
  @Max(1440, { message: 'Thời hạn phiên truy cập tối đa 1440 phút' })
  accessTokenTtlMinutes?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 90, example: 7 })
  @IsOptional()
  @IsInt({ message: 'Thời hạn duy trì đăng nhập phải là số nguyên (ngày)' })
  @Min(1, { message: 'Thời hạn duy trì đăng nhập tối thiểu 1 ngày' })
  @Max(90, { message: 'Thời hạn duy trì đăng nhập tối đa 90 ngày' })
  refreshTokenTtlDays?: number;

  @ApiPropertyOptional({
    example: 0,
    description: '0 = tắt tự đăng xuất khi không thao tác, hoặc 5..1440 phút',
  })
  @IsOptional()
  @IsInt({
    message: 'Thời gian tự đăng xuất khi không thao tác phải là 0 (tắt) hoặc từ 5 đến 1440 phút',
  })
  @Validate(IdleTimeoutMinutesConstraint)
  idleTimeoutMinutes?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 20,
    example: 0,
    description: '0 = không giới hạn thiết bị đăng nhập đồng thời',
  })
  @IsOptional()
  @IsInt({ message: 'Số thiết bị đồng thời tối đa phải là số nguyên' })
  @Min(0, { message: 'Số thiết bị đồng thời tối đa không được âm' })
  @Max(20, { message: 'Số thiết bị đồng thời tối đa là 20' })
  maxConcurrentSessions?: number;
}

export class ListActiveSessionsQueryDto {
  @ApiPropertyOptional({ description: 'Lọc phiên theo ID tài khoản người dùng' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  userId?: string;

  @ApiPropertyOptional({
    description: 'Tìm kiếm theo tên, email, mã nhân viên, IP hoặc thiết bị',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class RevokeAllSessionsDto {
  @ApiPropertyOptional({
    description: 'Chỉ thu hồi phiên của một tài khoản cụ thể (bỏ trống để thu hồi toàn hệ thống)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  userId?: string;

  @ApiPropertyOptional({
    default: true,
    description: 'Giữ lại phiên hiện tại của quản trị viên đang thao tác (mặc định true)',
  })
  @IsOptional()
  @IsBoolean()
  keepCurrentSession?: boolean;

  @ApiPropertyOptional({
    format: 'password',
    description: 'Mật khẩu quản trị tùy chọn để xác thực bổ sung',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  adminPassword?: string;
}

export class UpdatePasswordPolicyDto {
  @ApiPropertyOptional({ minimum: 6, maximum: 64, example: 8 })
  @IsOptional()
  @IsInt({ message: 'Độ dài tối thiểu phải là số nguyên' })
  @Min(6, { message: 'Độ dài mật khẩu tối thiểu là 6 ký tự' })
  @Max(64, { message: 'Độ dài mật khẩu tối đa là 64 ký tự' })
  minLength?: number;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  requireUppercase?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  requireLowercase?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  requireNumbers?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  requireSpecialChars?: boolean;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 365,
    example: 0,
    description: '0 = mật khẩu không hết hạn định kỳ',
  })
  @IsOptional()
  @IsInt({ message: 'Thời hạn đổi mật khẩu phải là số nguyên (ngày)' })
  @Min(0, { message: 'Thời hạn đổi mật khẩu không được âm' })
  @Max(365, { message: 'Thời hạn đổi mật khẩu tối đa 365 ngày' })
  passwordMaxAgeDays?: number;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  forceChangeOnFirstLogin?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  forceChangeOnAdminReset?: boolean;
}
