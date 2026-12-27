import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString } from 'class-validator';

export class EnrollFaceDto {
  @ApiProperty()
  @IsString()
  employeeId!: string;

  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'array', items: { type: 'number' } },
    description:
      'Optional precomputed descriptors (legacy/testing); server extracts 512-d ArcFace when images are sent',
  })
  @IsOptional()
  @IsArray()
  embeddings?: number[][];

  @ApiPropertyOptional({
    type: [String],
    description: 'Multiple base64 JPEG frames captured for server-side 512-d ArcFace extraction',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  sampleImages?: string[];

  @ApiPropertyOptional({ description: 'Primary base64 JPEG sample image for audit/preview' })
  @IsOptional()
  @IsString()
  sampleImage?: string;

  @ApiPropertyOptional({
    description:
      'Append additional templates (e.g. wearing glasses / different lighting) to an existing face profile',
  })
  @IsOptional()
  @IsBoolean()
  append?: boolean;
}
