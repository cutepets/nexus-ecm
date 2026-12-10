import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ListNotificationsQueryDto {
  @IsOptional()
  @IsIn(['all', 'unread'])
  filter?: 'all' | 'unread';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  /** Legacy query param compatibility (`?unread=true`). */
  @IsOptional()
  @IsString()
  unread?: string;
}

export class BroadcastNotificationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  message?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  body?: string;

  @IsIn(['ALL', 'BRANCH'])
  targetScope!: 'ALL' | 'BRANCH';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  branchId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  link?: string | null;
}
