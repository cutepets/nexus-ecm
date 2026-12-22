import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

export class CreateLeaveRequestDto {
  @ApiProperty({
    required: false,
    description: 'Omitted by employees — auto-filled with their own id',
  })
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiProperty()
  @IsString()
  leaveTypeId!: string;

  @ApiProperty({ example: '2026-07-01' })
  @IsDateString()
  startDate!: string;

  @ApiProperty({ example: '2026-07-03' })
  @IsDateString()
  endDate!: string;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  reason!: string;

  @ApiProperty({ required: false, description: 'Object key from the presign upload' })
  @IsOptional()
  @IsString()
  documentUrl?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(8_000_000, { each: true })
  evidencePhotos?: string[];
}

export class UpdateLeaveRequestDto {
  @IsOptional()
  @IsString()
  leaveTypeId?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsString()
  @MinLength(3)
  reason?: string;

  @IsOptional()
  @IsString()
  documentUrl?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(8_000_000, { each: true })
  evidencePhotos?: string[];
}

export class DecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED', 'NEEDS_MORE_INFO', 'CANCEL_APPROVAL'] })
  @IsEnum(['APPROVED', 'REJECTED', 'NEEDS_MORE_INFO', 'CANCEL_APPROVAL'])
  decision!: 'APPROVED' | 'REJECTED' | 'NEEDS_MORE_INFO' | 'CANCEL_APPROVAL';

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  comment?: string;
}

export class LeaveQueryDto extends PaginationQueryDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiProperty({
    required: false,
    enum: ['PENDING', 'NEEDS_MORE_INFO', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'DELETED'],
  })
  @IsOptional()
  @IsEnum(['PENDING', 'NEEDS_MORE_INFO', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'DELETED'])
  status?: 'PENDING' | 'NEEDS_MORE_INFO' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN' | 'DELETED';
}

export class PresignLeaveDocDto {
  @ApiProperty({ example: 'surat-dokter.pdf' })
  @IsString()
  fileName!: string;
}
