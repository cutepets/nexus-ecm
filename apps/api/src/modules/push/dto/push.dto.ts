import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  MinLength,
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

export class RegisterPushDeviceDto {
  @ApiProperty({ description: 'Native device push token (FCM registration token)' })
  @IsString()
  @MinLength(16)
  @MaxLength(2048)
  token!: string;

  @ApiPropertyOptional({ enum: ['ANDROID_FCM', 'IOS_APNS'], default: 'ANDROID_FCM' })
  @IsOptional()
  @IsIn(['ANDROID_FCM', 'IOS_APNS'])
  platform?: 'ANDROID_FCM' | 'IOS_APNS';

  @ApiPropertyOptional({ example: 'nexus-ecm' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  appId?: string;

  @ApiPropertyOptional({ example: '1.0.0' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  appVersion?: string;

  @ApiPropertyOptional({ example: 'Redmi Note 13' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  deviceModel?: string;

  @ApiPropertyOptional({ example: 'Xiaomi' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  manufacturer?: string;

  @ApiPropertyOptional({ example: '14' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  osVersion?: string;
}

export class UnregisterPushDeviceDto {
  @ApiPropertyOptional({ description: 'Native device push token to remove on logout' })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  token?: string;
}

export class TestPushDto {
  @ApiPropertyOptional({ description: 'Optional specific FCM token to target' })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  token?: string;

  @ApiPropertyOptional({ description: 'Optional custom test title' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  title?: string;

  @ApiPropertyOptional({ description: 'Optional custom test message body' })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  body?: string;
}
