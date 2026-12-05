import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

function trimNullableString(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export class CreateLeaveTypeDto {
  @ApiProperty({ example: 'Nghỉ hiếu hỉ', minLength: 1, maxLength: 100 })
  @Transform(({ value }) => trimString(value))
  @IsString()
  @MinLength(1, { message: 'Tên loại nghỉ phép không được để trống' })
  @MaxLength(100, { message: 'Tên loại nghỉ phép tối đa 100 ký tự' })
  name!: string;

  @ApiPropertyOptional({ example: 3, minimum: 0, maximum: 365, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Định mức ngày/năm phải là số nguyên' })
  @Min(0, { message: 'Định mức ngày/năm phải từ 0 đến 365' })
  @Max(365, { message: 'Định mức ngày/năm phải từ 0 đến 365' })
  defaultQuota?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  requiresDoc?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isPaid?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ nullable: true, maxLength: 250 })
  @IsOptional()
  @Transform(({ value }) => trimNullableString(value))
  @IsString({ message: 'Mô tả phải là chuỗi ký tự' })
  @MaxLength(250, { message: 'Mô tả tối đa 250 ký tự' })
  description?: string | null;
}

export class UpdateLeaveTypeDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 100 })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @MinLength(1, { message: 'Tên loại nghỉ phép không được để trống' })
  @MaxLength(100, { message: 'Tên loại nghỉ phép tối đa 100 ký tự' })
  name?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 365 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Định mức ngày/năm phải là số nguyên' })
  @Min(0, { message: 'Định mức ngày/năm phải từ 0 đến 365' })
  @Max(365, { message: 'Định mức ngày/năm phải từ 0 đến 365' })
  defaultQuota?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiresDoc?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPaid?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ nullable: true, maxLength: 250 })
  @IsOptional()
  @Transform(({ value }) => trimNullableString(value))
  @IsString({ message: 'Mô tả phải là chuỗi ký tự' })
  @MaxLength(250, { message: 'Mô tả tối đa 250 ký tự' })
  description?: string | null;
}

export class ToggleLeaveTypeDto {
  @ApiPropertyOptional({ description: 'Omit to invert current isActive state' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ReorderLeaveTypesDto {
  @ApiProperty({ type: [String] })
  @IsArray({ message: 'orderedIds phải là danh sách ID' })
  @ArrayMinSize(1, { message: 'Danh sách sắp xếp không được để trống' })
  @ArrayUnique({ message: 'Danh sách sắp xếp không được chứa ID trùng lặp' })
  @IsString({ each: true })
  @MinLength(1, { each: true })
  orderedIds!: string[];
}

export interface LeaveTypeAdminDto {
  id: string;
  name: string;
  defaultQuota: number;
  requiresDoc: boolean;
  isPaid: boolean;
  isActive: boolean;
  sortOrder: number;
  description: string | null;
  usageCount: number;
  updatedAt: string;
}

export interface LeaveTypesSettingsResponse {
  items: LeaveTypeAdminDto[];
  defaultProbationDays: number;
  updatedAt: string;
}

export interface ReorderLeaveTypesResponse {
  items: LeaveTypeAdminDto[];
}

export interface ProbationPolicyResponse {
  defaultProbationDays: number;
  updatedAt: string;
}

export type DeleteLeaveTypeMode = 'HARD_DELETE' | 'SOFT_HIDE';

export interface DeleteLeaveTypeResponse {
  id: string;
  deleted: boolean;
  deactivated: boolean;
  mode: DeleteLeaveTypeMode;
  usageCount: number;
  item?: LeaveTypeAdminDto;
}

export class UpdateProbationPolicyDto {
  @ApiProperty({ example: 20, minimum: 0, maximum: 180 })
  @Type(() => Number)
  @IsInt({ message: 'Số ngày thử việc mặc định phải là số nguyên' })
  @Min(0, { message: 'Số ngày thử việc mặc định phải từ 0 đến 180' })
  @Max(180, { message: 'Số ngày thử việc mặc định phải từ 0 đến 180' })
  defaultProbationDays!: number;
}
