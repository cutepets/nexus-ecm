import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class UpdateIpSecuritySettingsDto {
  @ApiPropertyOptional({ minimum: 5, maximum: 10080, example: 60 })
  @IsOptional()
  @IsInt({ message: 'autoUnblockMinutes phải là số nguyên từ 5 đến 10080' })
  @Min(5, { message: 'autoUnblockMinutes phải từ 5 đến 10080 phút' })
  @Max(10080, { message: 'autoUnblockMinutes phải từ 5 đến 10080 phút' })
  autoUnblockMinutes?: number;

  @ApiPropertyOptional({
    example: false,
    description: 'Chỉ cho phép truy cập từ các IP trong danh sách trắng (chế độ Nghiêm ngặt)',
  })
  @IsOptional()
  @IsBoolean({ message: 'allowlistOnly phải là kiểu đúng/sai' })
  allowlistOnly?: boolean;

  @ApiPropertyOptional({
    minimum: 3,
    maximum: 50,
    example: 5,
    description: 'Số lần đăng nhập sai tối đa trước khi tự động chặn IP (3..50)',
  })
  @IsOptional()
  @IsInt({ message: 'maxFailedAttempts phải là số nguyên từ 3 đến 50' })
  @Min(3, { message: 'maxFailedAttempts phải từ 3 đến 50 lần' })
  @Max(50, { message: 'maxFailedAttempts phải từ 3 đến 50 lần' })
  maxFailedAttempts?: number;

  @ApiPropertyOptional({
    minimum: 5,
    maximum: 1440,
    example: 60,
    description: 'Cửa sổ thời gian đếm số lần đăng nhập sai (phút, 5..1440)',
  })
  @IsOptional()
  @IsInt({ message: 'failureWindowMinutes phải là số nguyên từ 5 đến 1440' })
  @Min(5, { message: 'failureWindowMinutes phải từ 5 đến 1440 phút' })
  @Max(1440, { message: 'failureWindowMinutes phải từ 5 đến 1440 phút' })
  failureWindowMinutes?: number;
}

export class SetIpBlockDto {
  @ApiProperty({ example: false })
  @IsBoolean()
  isPermanent!: boolean;
}

export class CreateIpAllowlistDto {
  @ApiProperty({ example: '203.0.113.0/24', description: 'Địa chỉ IP đơn hoặc dải CIDR' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  ipOrCidr!: string;

  @ApiPropertyOptional({ example: 'Văn phòng Hà Nội', maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}
