import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const INTEGRATION_SCOPES = [
  'employees:read',
  'branches:read',
  'attendance:read',
  'payroll:read',
  'kpi-events:write',
  'auth:verify',
] as const;
export type IntegrationScope = (typeof INTEGRATION_SCOPES)[number];

export const INTEGRATION_API_KEY_SCOPE_OPTIONS = [
  {
    key: 'employees:read' as const,
    label: 'Đọc danh sách nhân viên',
    description: 'Cho phép đọc hồ sơ cơ bản nhân viên đang hoạt động qua API tích hợp.',
  },
  {
    key: 'branches:read' as const,
    label: 'Đọc danh sách chi nhánh',
    description: 'Cho phép đọc danh sách chi nhánh và mã chi nhánh đang hoạt động.',
  },
  {
    key: 'attendance:read' as const,
    label: 'Đọc dữ liệu chấm công',
    description: 'Cho phép đồng bộ bản ghi chấm công theo khoảng ngày và chi nhánh.',
  },
  {
    key: 'payroll:read' as const,
    label: 'Đọc dữ liệu bảng lương',
    description:
      'Cho phép đọc kỳ lương, phiếu lương, bảo hiểm công ty đóng và chi tiết công theo chi nhánh (chỉ-đọc).',
  },
  {
    key: 'kpi-events:write' as const,
    label: 'Gửi sự kiện KPI / POS',
    description: 'Cho phép hệ thống POS đẩy sự kiện doanh số và chỉ số KPI vào hệ thống.',
  },
  {
    key: 'auth:verify' as const,
    label: 'Xác thực đăng nhập nhân viên',
    description:
      'Cho phép hệ thống liên kết xác thực thông tin đăng nhập nhân viên qua API tích hợp.',
  },
] as const;

export const INTEGRATION_WEBHOOK_EVENTS = [
  'kpi.event.accepted',
  'employee.updated',
  'employee.status_changed',
  'employee.terminated',
] as const;
export type IntegrationWebhookEvent = (typeof INTEGRATION_WEBHOOK_EVENTS)[number];

export const INTEGRATION_WEBHOOK_EVENT_OPTIONS = [
  {
    key: 'kpi.event.accepted' as const,
    label: 'Sự kiện KPI / POS được tiếp nhận',
    description: 'Kích hoạt mỗi khi hệ thống tiếp nhận thành công một sự kiện POS/KPI hợp lệ.',
  },
  {
    key: 'employee.updated' as const,
    label: 'Cập nhật hồ sơ nhân viên',
    description: 'Kích hoạt khi thông tin hồ sơ hoặc chi nhánh chính của nhân viên được cập nhật.',
  },
  {
    key: 'employee.status_changed' as const,
    label: 'Thay đổi trạng thái làm việc nhân viên',
    description: 'Kích hoạt khi trạng thái làm việc (workStatus) của nhân viên thay đổi.',
  },
  {
    key: 'employee.terminated' as const,
    label: 'Nhân viên thôi việc / bị xóa',
    description: 'Kích hoạt khi nhân viên được cho thôi việc hoặc bị xóa khỏi hệ thống.',
  },
] as const;

export class CreateIntegrationApiKeyDto {
  @ApiProperty({ example: 'POS cửa hàng' })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiProperty({
    enum: INTEGRATION_SCOPES,
    isArray: true,
    example: ['employees:read', 'branches:read'],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  scopes!: IntegrationScope[];

  @ApiProperty({
    required: false,
    description: 'Giới hạn dữ liệu theo các mã định danh chi nhánh.',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  branchIds?: string[];

  @ApiProperty({ required: false, example: '2027-01-01' })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class CreateKpiEventDto {
  @ApiProperty({ description: 'Mã sự kiện duy nhất do POS/KPI cung cấp.' })
  @IsString()
  @MaxLength(160)
  externalId!: string;

  @ApiProperty()
  @IsString()
  employeeId!: string;

  @ApiProperty()
  @IsString()
  branchId!: string;

  @ApiProperty({ example: '2026-11-20T08:00:00.000Z' })
  @IsDateString()
  occurredAt!: string;

  @ApiProperty({ required: false, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  salesAmount?: number;

  @ApiProperty({ required: false, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  orderCount?: number;

  @ApiProperty({ required: false, default: 'VND' })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;

  @ApiProperty({
    required: false,
    description: 'Metadata nghiệp vụ không chứa dữ liệu sinh trắc học/GPS.',
  })
  @IsOptional()
  @IsObject()
  payload?: Record<string, unknown>;
}

export class CreateIntegrationKpiFieldDto {
  @ApiProperty({ example: 'customerCount' })
  @IsString()
  @Matches(/^[a-z][a-zA-Z0-9_]{1,63}$/)
  key!: string;

  @ApiProperty({ example: 'Số khách phục vụ' })
  @IsString()
  @MaxLength(120)
  label!: string;

  @ApiProperty({ enum: ['NUMBER', 'TEXT', 'BOOLEAN'], default: 'NUMBER' })
  @IsIn(['NUMBER', 'TEXT', 'BOOLEAN'])
  fieldType!: 'NUMBER' | 'TEXT' | 'BOOLEAN';

  @ApiProperty({ default: false })
  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @ApiProperty({ required: false, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class CreateIntegrationWebhookDto {
  @ApiProperty({ example: 'https://pos.example.vn/webhooks/nexus' })
  @IsUrl(
    { protocols: ['https'], require_protocol: true },
    { message: 'URL webhook phải dùng giao thức HTTPS hợp lệ' },
  )
  @MaxLength(2048, { message: 'URL webhook không được vượt quá 2048 ký tự' })
  url!: string;

  @ApiPropertyOptional({
    enum: INTEGRATION_WEBHOOK_EVENTS,
    isArray: true,
    example: [
      'kpi.event.accepted',
      'employee.updated',
      'employee.status_changed',
      'employee.terminated',
    ],
    description: 'Danh sách loại sự kiện đăng ký (để trống [] để nhận tất cả sự kiện).',
  })
  @IsOptional()
  @IsArray({ message: 'eventTypes phải là một mảng chuỗi' })
  @ArrayUnique({ message: 'Danh sách sự kiện webhook không được trùng lặp' })
  @IsString({ each: true, message: 'Mỗi sự kiện webhook phải là chuỗi' })
  @IsIn(INTEGRATION_WEBHOOK_EVENTS, {
    each: true,
    message: 'Loại sự kiện webhook không được hỗ trợ',
  })
  @MaxLength(100, { each: true, message: 'Tên sự kiện webhook tối đa 100 ký tự' })
  eventTypes?: IntegrationWebhookEvent[];
}

export class UpdateIntegrationWebhookDto {
  @ApiPropertyOptional({ example: 'https://pos.example.vn/webhooks/nexus-v2' })
  @IsOptional()
  @IsUrl(
    { protocols: ['https'], require_protocol: true },
    { message: 'URL webhook phải dùng giao thức HTTPS hợp lệ' },
  )
  @MaxLength(2048, { message: 'URL webhook không được vượt quá 2048 ký tự' })
  url?: string;

  @ApiPropertyOptional({
    enum: INTEGRATION_WEBHOOK_EVENTS,
    isArray: true,
    example: [
      'kpi.event.accepted',
      'employee.updated',
      'employee.status_changed',
      'employee.terminated',
    ],
    description: 'Danh sách loại sự kiện đăng ký (để trống [] để nhận tất cả sự kiện).',
  })
  @IsOptional()
  @IsArray({ message: 'eventTypes phải là một mảng chuỗi' })
  @ArrayUnique({ message: 'Danh sách sự kiện webhook không được trùng lặp' })
  @IsString({ each: true, message: 'Mỗi sự kiện webhook phải là chuỗi' })
  @IsIn(INTEGRATION_WEBHOOK_EVENTS, {
    each: true,
    message: 'Loại sự kiện webhook không được hỗ trợ',
  })
  @MaxLength(100, { each: true, message: 'Tên sự kiện webhook tối đa 100 ký tự' })
  eventTypes?: IntegrationWebhookEvent[];

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean({ message: 'isActive phải là giá trị đúng/sai' })
  isActive?: boolean;
}

export const WEBHOOK_DELIVERY_STATUSES = ['PENDING', 'DELIVERED', 'DEAD_LETTER'] as const;
export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];

export const WEBHOOK_DELIVERY_FILTER_STATUSES = [
  'PENDING',
  'DELIVERED',
  'DEAD_LETTER',
  'FAILED',
] as const;
export type WebhookDeliveryFilterStatus = (typeof WEBHOOK_DELIVERY_FILTER_STATUSES)[number];

export class QueryWebhookDeliveriesDto {
  @ApiPropertyOptional({ enum: WEBHOOK_DELIVERY_FILTER_STATUSES })
  @IsOptional()
  @IsIn(WEBHOOK_DELIVERY_FILTER_STATUSES, {
    message: 'status phải thuộc PENDING, DELIVERED, DEAD_LETTER hoặc FAILED',
  })
  status?: WebhookDeliveryFilterStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  subscriptionId?: string;

  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class VerifyIntegrationAuthDto {
  @ApiPropertyOptional({
    description: 'Mã định danh Employee.id trên Nexus ECM (ưu tiên đối chiếu khi đã liên kết).',
    example: 'cmx1234567890abcdef',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  employeeId?: string;

  @ApiProperty({
    description: 'Tên đăng nhập, email, số điện thoại Việt Nam hoặc mã nhân viên.',
    example: '0901234567',
  })
  @IsString()
  @IsNotEmpty({ message: 'Định danh đăng nhập không được để trống' })
  @MaxLength(254)
  identifier!: string;

  @ApiProperty({
    description: 'Mật khẩu tài khoản Nexus ECM cần xác thực.',
    example: 'Secret123!',
  })
  @IsString()
  @IsNotEmpty({ message: 'Mật khẩu không được để trống' })
  @MaxLength(256)
  password!: string;

  @ApiPropertyOptional({
    description: 'Địa chỉ IP người dùng cuối từ hệ thống liên kết (chỉ dùng ghi audit).',
    example: '203.0.113.10',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  clientIp?: string;

  @ApiPropertyOptional({
    description: 'User-Agent người dùng cuối từ hệ thống liên kết (chỉ dùng ghi audit).',
    example: 'Mozilla/5.0',
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  userAgent?: string;
}
