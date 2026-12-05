import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class UpdateNotificationChannelSettingsDto {
  @IsOptional()
  @IsBoolean()
  inAppEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  emailEnabled?: boolean;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @IsString()
  @MaxLength(180)
  smtpHost?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Cổng SMTP phải là số nguyên từ 1 đến 65535' })
  @Min(1, { message: 'Cổng SMTP phải lớn hơn hoặc bằng 1' })
  @Max(65535, { message: 'Cổng SMTP không được vượt quá 65535' })
  smtpPort?: number;

  @IsOptional()
  @IsBoolean()
  smtpSecure?: boolean;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @IsString()
  @MaxLength(180)
  smtpUser?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(500)
  smtpPassword?: string | null;

  @IsOptional()
  @IsBoolean()
  clearSmtpPassword?: boolean;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @IsString()
  @MaxLength(120)
  fromName?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @IsEmail({}, { message: 'Email gửi đi không hợp lệ' })
  @MaxLength(180)
  fromEmail?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @IsEmail({}, { message: 'Email phản hồi (Reply-To) không hợp lệ' })
  @MaxLength(180)
  replyToEmail?: string | null;
}

export class TestNotificationSmtpDto {
  @IsEmail({}, { message: 'Email nhận kiểm thử không hợp lệ' })
  @MaxLength(180)
  toEmail!: string;
}

export class UpdateNotificationTemplateDto {
  @IsOptional()
  @IsBoolean()
  inAppEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  emailEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MinLength(1, { message: 'Mẫu tiêu đề không được để trống' })
  @MaxLength(250, { message: 'Mẫu tiêu đề tối đa 250 ký tự' })
  titleTemplate?: string;

  @IsOptional()
  @IsString()
  @MinLength(1, { message: 'Mẫu nội dung không được để trống' })
  @MaxLength(4000, { message: 'Mẫu nội dung tối đa 4000 ký tự' })
  bodyTemplate?: string;
}

export class PreviewNotificationTemplateDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  eventKey?: string;

  @IsString()
  @MaxLength(250)
  titleTemplate!: string;

  @IsString()
  @MaxLength(4000)
  bodyTemplate!: string;

  @IsOptional()
  @IsObject()
  sampleVariables?: Record<string, string>;
}

export type NotificationEventKey =
  | 'APPROVAL_DECISION'
  | 'WORK_ROSTER_PUBLISHED'
  | 'REWARD_PENALTY_APPROVED'
  | 'PAYSLIP_PUBLISHED'
  | 'CUTOFF_REMINDER'
  | 'ACCOUNT_PASSWORD_RESET';

export type NotificationTemplateCategory =
  | 'APPROVALS'
  | 'ATTENDANCE'
  | 'PAYROLL'
  | 'SECURITY'
  | 'SYSTEM';

export interface NotificationChannelSettingsDto {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  smtpHost: string | null;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string | null;
  hasSmtpPassword: boolean;
  smtpConfigured: boolean;
  fromName: string | null;
  fromEmail: string | null;
  replyToEmail: string | null;
  lastTestedAt: string | null;
  lastTestSuccess: boolean | null;
  lastTestMessage: string | null;
  updatedAt: string;
}

export interface NotificationTemplateDto {
  id: string;
  eventKey: NotificationEventKey | string;
  category: NotificationTemplateCategory | string;
  name: string;
  description: string;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  titleTemplate: string;
  bodyTemplate: string;
  defaultTitleTemplate: string;
  defaultBodyTemplate: string;
  availableVariables: string[];
  sortOrder: number;
  isCustomized: boolean;
  updatedAt: string;
}

export interface NotificationChannelsSettingsResponse {
  settings: NotificationChannelSettingsDto;
  templates: NotificationTemplateDto[];
}

export interface TestNotificationSmtpResponse {
  success: boolean;
  message: string;
  testedAt: string;
}

export interface PreviewNotificationTemplateResponse {
  renderedTitle: string;
  renderedBody: string;
  variablesUsed: string[];
}
