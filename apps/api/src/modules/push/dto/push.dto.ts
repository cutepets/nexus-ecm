import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class PushSubscriptionKeysDto {
  @ApiProperty({ description: 'Client P-256 public key (base64url)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  p256dh!: string;

  @ApiProperty({ description: 'Client authentication secret (base64url)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  auth!: string;
}

export class SubscribePushDto {
  @ApiProperty({ description: 'Push service HTTPS endpoint URL' })
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2048)
  endpoint!: string;

  @ApiProperty({ type: PushSubscriptionKeysDto })
  @ValidateNested()
  @Type(() => PushSubscriptionKeysDto)
  keys!: PushSubscriptionKeysDto;

  @ApiPropertyOptional({ description: 'Optional client user agent string' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  userAgent?: string;
}

export class UnsubscribePushDto {
  @ApiPropertyOptional({ description: 'Push service HTTPS endpoint URL to unsubscribe' })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  endpoint?: string;
}
