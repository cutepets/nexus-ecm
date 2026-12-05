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
  @ApiProperty({ minimum: 5, maximum: 10080, example: 60 })
  @IsInt()
  @Min(5)
  @Max(10080)
  autoUnblockMinutes!: number;

  @ApiPropertyOptional({
    example: false,
    description: 'Chỉ cho phép truy cập từ các IP trong danh sách trắng (chế độ Nghiêm ngặt)',
  })
  @IsOptional()
  @IsBoolean()
  allowlistOnly?: boolean;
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
