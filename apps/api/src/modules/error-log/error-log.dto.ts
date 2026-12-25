import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ReportWebErrorDto {
  @IsIn(['crash', 'script', 'rejection', 'network', 'gateway'])
  kind!: 'crash' | 'script' | 'rejection' | 'network' | 'gateway';

  @IsString() @MaxLength(2000) message!: string;
  @IsOptional() @IsString() @MaxLength(100) errorName?: string;
  @IsOptional() @IsString() @MaxLength(8000) stack?: string;
  @IsOptional() @IsString() @MaxLength(200) screen?: string;
  @IsOptional() @IsString() @MaxLength(80) action?: string;
  @IsOptional() @IsString() @MaxLength(100) webRelease?: string;
  @IsOptional() @Matches(/^[\w-]{8,64}$/) requestId?: string;
  @IsOptional() @IsIn(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) method?: string;
  @IsOptional() @IsString() @MaxLength(300) path?: string;
  @IsOptional() @IsInt() @Min(100) @Max(599) httpStatus?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  steps?: string[];

  @IsOptional() @IsIn(['warn']) level?: 'warn';

  /** Số mili giây từ lúc lỗi xảy ra tới lúc gửi (báo cáo nằm chờ khi mất mạng). */
  @IsOptional() @IsInt() @Min(0) @Max(2_592_000_000) ageMs?: number;
}

export class ListErrorLogsDto {
  @IsOptional() @IsIn(['24h', '7d', '30d', 'custom']) range?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
  @IsOptional() @IsIn(['web', 'api', 'worker', 'external']) source?: string;
  @IsOptional() @IsIn(['error', 'warn']) level?: string;
  @IsOptional() @IsString() @MaxLength(200) role?: string;
  @IsOptional() @IsString() @MaxLength(200) screen?: string;
  @IsOptional() @IsIn(['open', 'resolved']) status?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class ResolveErrorLogDto {
  @IsBoolean() resolved!: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
