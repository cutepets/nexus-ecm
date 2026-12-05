import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { REWARD_PENALTY_TYPES, type RewardPenaltyType } from './reward-penalty.types';

function parseOptionalBoolean(value: unknown): unknown {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
  }
  return value;
}

export class ListRewardPenaltyReasonsQueryDto {
  @ApiPropertyOptional({
    enum: REWARD_PENALTY_TYPES,
    description: 'Lọc danh mục lý do mẫu theo loại phiếu thưởng/phạt',
  })
  @IsOptional()
  @IsIn(REWARD_PENALTY_TYPES)
  type?: RewardPenaltyType;

  @ApiPropertyOptional({
    type: Boolean,
    default: false,
    description:
      'Mặc định false (chỉ trả lý do isActive = true). Truyền true để lấy cả lý do đang ẩn.',
  })
  @Transform(({ value }) => parseOptionalBoolean(value))
  @IsOptional()
  @IsBoolean()
  includeInactive?: boolean;
}

export class CreateRewardPenaltyReasonDto {
  @ApiProperty({
    enum: REWARD_PENALTY_TYPES,
    description: 'Loại thưởng/phạt mà lý do mẫu thuộc về',
  })
  @IsIn(REWARD_PENALTY_TYPES)
  type!: RewardPenaltyType;

  @ApiProperty({
    example: 'Đạt mốc KPI doanh số tháng',
    minLength: 1,
    maxLength: 200,
    description: 'Nội dung lý do mẫu (1..200 ký tự sau khi trim)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  label!: string;

  @ApiPropertyOptional({
    default: true,
    description: 'Trạng thái kích hoạt (mặc định true)',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    example: 0,
    minimum: 0,
    description: 'Thứ tự hiển thị trong cùng loại (mặc định tự gán max + 1)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class UpdateRewardPenaltyReasonDto {
  @ApiPropertyOptional({
    example: 'Đạt mốc KPI doanh số tháng (cập nhật)',
    minLength: 1,
    maxLength: 200,
    description: 'Nội dung lý do mẫu (1..200 ký tự sau khi trim)',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  label?: string;

  @ApiPropertyOptional({
    description: 'Bật/tắt hiển thị lý do mẫu khi lập phiếu mới',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    example: 0,
    minimum: 0,
    description: 'Thứ tự hiển thị trong cùng loại',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class ReorderRewardPenaltyReasonItemDto {
  @ApiProperty({ description: 'ID lý do mẫu' })
  @IsString()
  @IsNotEmpty()
  id!: string;

  @ApiProperty({ example: 0, minimum: 0, description: 'Thứ tự mới (>= 0)' })
  @IsInt()
  @Min(0)
  sortOrder!: number;
}

export class ReorderRewardPenaltyReasonsDto {
  @ApiProperty({
    enum: REWARD_PENALTY_TYPES,
    description: 'Loại thưởng/phạt cần sắp xếp lại thứ tự lý do mẫu',
  })
  @IsIn(REWARD_PENALTY_TYPES)
  type!: RewardPenaltyType;

  @ApiPropertyOptional({
    type: [String],
    description: 'Danh sách ID theo thứ tự mong muốn (sortOrder được gán lần lượt 0, 1, 2...)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  orderedIds?: string[];

  @ApiPropertyOptional({
    type: [ReorderRewardPenaltyReasonItemDto],
    description: 'Danh sách cặp { id, sortOrder } để cập nhật thứ tự nguyên tử trong cùng loại',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReorderRewardPenaltyReasonItemDto)
  items?: ReorderRewardPenaltyReasonItemDto[];
}
