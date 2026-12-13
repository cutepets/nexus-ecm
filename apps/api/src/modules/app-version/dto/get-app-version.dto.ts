import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';

export class GetAppVersionQueryDto {
  @ApiPropertyOptional({
    description: 'Mã ứng dụng (ví dụ: nexus-ecm hoặc com.petshophanoi.hr)',
    default: 'nexus-ecm',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Matches(/^[a-z0-9][a-z0-9._-]*$/i, {
    message: 'appId chỉ được chứa chữ, số, dấu chấm, gạch dưới hoặc gạch ngang',
  })
  appId?: string;

  @ApiPropertyOptional({
    description: 'Nền tảng ứng dụng',
    enum: ['android', 'ios'],
    default: 'android',
  })
  @IsOptional()
  @IsIn(['android', 'ios'])
  platform?: 'android' | 'ios';

  @ApiPropertyOptional({
    description: 'Mã phiên bản hiện tại (Android versionCode)',
    example: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  currentVersionCode?: number;
}

export interface AppVersionResponse {
  appId: string;
  platform: 'android' | 'ios';
  latestVersion: string;
  latestVersionCode: number;
  minSupportedVersionCode: number;
  forceUpdate: boolean;
  updateAvailable: boolean;
  releaseNotes: string[];
  downloadUrl: string;
  sha256: string;
  sizeBytes: number;
  publishedAt: string;
}
