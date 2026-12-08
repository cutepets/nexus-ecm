import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  REWARD_PENALTY_ALLOWED_MIME_TYPES,
  REWARD_PENALTY_DISPLAY_STATUSES,
  REWARD_PENALTY_HANDLINGS,
  REWARD_PENALTY_SLIP_STATUSES,
  REWARD_PENALTY_TYPES,
  REWARD_PENALTY_UPLOAD_LIMITS,
  type RewardPenaltyAllowedMimeType,
  type RewardPenaltyDisplayStatus,
  type RewardPenaltyHandling,
  type RewardPenaltySlipStatus,
  type RewardPenaltyType,
} from './reward-penalty.types';

const PAYROLL_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const PAYROLL_MONTH_ERROR = 'payrollMonth phải có định dạng YYYY-MM (ví dụ 2026-12)';

export class ListRewardPenaltySlipsQueryDto {
  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Lọc theo tháng áp dụng lương (YYYY-MM)',
  })
  @IsOptional()
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, { message: PAYROLL_MONTH_ERROR })
  payrollMonth?: string;

  @ApiPropertyOptional({ description: 'Lọc theo ID chi nhánh' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  branchId?: string;

  @ApiPropertyOptional({
    description: 'Lọc theo ID nhân viên (với phạm vi SELF truyền ID khác bản thân sẽ trả 403)',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  employeeId?: string;

  @ApiPropertyOptional({ enum: REWARD_PENALTY_TYPES, description: 'Lọc theo loại thưởng/phạt' })
  @IsOptional()
  @IsIn(REWARD_PENALTY_TYPES)
  type?: RewardPenaltyType;

  @ApiPropertyOptional({ enum: REWARD_PENALTY_HANDLINGS, description: 'Lọc theo cách xử lý' })
  @IsOptional()
  @IsIn(REWARD_PENALTY_HANDLINGS)
  handling?: RewardPenaltyHandling;

  @ApiPropertyOptional({
    enum: REWARD_PENALTY_SLIP_STATUSES,
    description: 'Lọc theo trạng thái duyệt lưu trên phiếu',
  })
  @IsOptional()
  @IsIn(REWARD_PENALTY_SLIP_STATUSES)
  status?: RewardPenaltySlipStatus;

  @ApiPropertyOptional({
    enum: REWARD_PENALTY_DISPLAY_STATUSES,
    description: 'Lọc theo trạng thái hiển thị suy ra từ phiếu và các dòng',
  })
  @IsOptional()
  @IsIn(REWARD_PENALTY_DISPLAY_STATUSES)
  displayStatus?: RewardPenaltyDisplayStatus;

  @ApiPropertyOptional({
    maxLength: 200,
    description: 'Tìm kiếm theo mã phiếu, mã đơn hoặc lý do',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ example: 1, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ example: 20, minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class CreateRewardPenaltyLineDto {
  @ApiProperty({ description: 'ID nhân viên (duy nhất trong một phiếu)' })
  @IsString()
  @IsNotEmpty()
  employeeId!: string;

  @ApiProperty({ example: 200000, minimum: 0.01, description: 'Số tiền VND (> 0)' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  amount!: number;

  @ApiPropertyOptional({
    enum: REWARD_PENALTY_TYPES,
    nullable: true,
    description: 'Ghi đè loại thưởng/phạt riêng cho dòng (để trống/null sẽ kế thừa từ phiếu)',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsIn(REWARD_PENALTY_TYPES)
  type?: RewardPenaltyType | null;

  @ApiPropertyOptional({
    enum: REWARD_PENALTY_HANDLINGS,
    nullable: true,
    description: 'Ghi đè cách xử lý riêng cho dòng (để trống/null sẽ kế thừa từ phiếu)',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsIn(REWARD_PENALTY_HANDLINGS)
  handling?: RewardPenaltyHandling | null;

  @ApiPropertyOptional({ maxLength: 500, nullable: true, description: 'Ghi chú riêng cho dòng' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class UpsertRewardPenaltyLineDto extends CreateRewardPenaltyLineDto {
  @ApiPropertyOptional({
    description:
      'ID dòng hiện có khi cập nhật phiếu DRAFT. Nếu truyền id, employeeId không được đổi (muốn đổi nhân viên phải xóa dòng cũ và thêm dòng mới).',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  id?: string;
}

export class AttachRewardPenaltyFileDto {
  @ApiProperty({
    example: 'payroll/reward-penalty/550e8400-e29b-41d4-a716-446655440000.jpg',
    description: 'Khóa đối tượng StorageUpload nhận từ POST /uploads',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  storageKey!: string;

  @ApiProperty({ example: 'bien-ban-01.jpg', maxLength: 255 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  fileName!: string;

  @ApiProperty({ enum: REWARD_PENALTY_ALLOWED_MIME_TYPES, example: 'image/jpeg' })
  @IsIn(REWARD_PENALTY_ALLOWED_MIME_TYPES)
  mimeType!: RewardPenaltyAllowedMimeType;

  @ApiProperty({
    example: 482310,
    minimum: 1,
    maximum: REWARD_PENALTY_UPLOAD_LIMITS.MAX_FILE_SIZE_BYTES,
    description: 'Dung lượng tệp ảnh (byte), tối đa 5 MB (5.242.880 byte)',
  })
  @IsInt()
  @Min(1)
  @Max(REWARD_PENALTY_UPLOAD_LIMITS.MAX_FILE_SIZE_BYTES)
  sizeBytes!: number;

  @ApiPropertyOptional({ example: 0, minimum: 0, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  sortOrder?: number;
}

export class CreateRewardPenaltySlipDto {
  @ApiProperty({ description: 'ID chi nhánh xảy ra sự việc' })
  @IsString()
  @IsNotEmpty()
  branchId!: string;

  @ApiProperty({
    example: '2026-12-04T09:30:00+07:00',
    description: 'Ngày giờ xảy ra sự việc (ISO-8601)',
  })
  @IsDateString()
  occurredAt!: string;

  @ApiProperty({
    example: '2026-12',
    description: 'Tháng áp dụng vào phiếu lương (YYYY-MM)',
  })
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, { message: PAYROLL_MONTH_ERROR })
  payrollMonth!: string;

  @ApiProperty({ enum: REWARD_PENALTY_TYPES, description: 'Loại thưởng/phạt mặc định của phiếu' })
  @IsIn(REWARD_PENALTY_TYPES)
  type!: RewardPenaltyType;

  @ApiProperty({
    enum: REWARD_PENALTY_HANDLINGS,
    description: 'Cách xử lý mặc định của phiếu (mã trung tính)',
  })
  @IsIn(REWARD_PENALTY_HANDLINGS)
  handling!: RewardPenaltyHandling;

  @ApiPropertyOptional({ example: 'DH-20261204-018', maxLength: 100, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(100)
  orderCode?: string | null;

  @ApiPropertyOptional({
    maxLength: 100,
    nullable: true,
    description:
      'ID lý do mẫu (tùy chọn). Khi truyền, lý do mẫu phải tồn tại, trùng loại với phiếu và đang bật (isActive = true).',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(100)
  reasonId?: string | null;

  @ApiProperty({
    example: 'Giao nhầm sản phẩm cho khách, phát sinh phí hoàn ship',
    minLength: 1,
    maxLength: 2000,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason!: string;

  @ApiProperty({
    type: [CreateRewardPenaltyLineDto],
    description: 'Danh sách nhân viên và số tiền (ít nhất 1 dòng, mỗi nhân viên tối đa 1 dòng)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CreateRewardPenaltyLineDto)
  lines!: CreateRewardPenaltyLineDto[];

  @ApiPropertyOptional({
    type: [AttachRewardPenaltyFileDto],
    description: `Danh sách ảnh bằng chứng đính kèm (tối đa ${REWARD_PENALTY_UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_SLIP} ảnh, mỗi ảnh <= 5 MB)`,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(REWARD_PENALTY_UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_SLIP)
  @ValidateNested({ each: true })
  @Type(() => AttachRewardPenaltyFileDto)
  attachments?: AttachRewardPenaltyFileDto[];
}

export class UpdateRewardPenaltySlipDto {
  @ApiPropertyOptional({ description: 'ID chi nhánh xảy ra sự việc' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  branchId?: string;

  @ApiPropertyOptional({
    example: '2026-12-04T09:30:00+07:00',
    description: 'Ngày giờ xảy ra sự việc (ISO-8601)',
  })
  @IsOptional()
  @IsDateString()
  occurredAt?: string;

  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Tháng áp dụng vào phiếu lương (YYYY-MM). Đổi tháng ở DRAFT không đổi mã phiếu.',
  })
  @IsOptional()
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, { message: PAYROLL_MONTH_ERROR })
  payrollMonth?: string;

  @ApiPropertyOptional({ enum: REWARD_PENALTY_TYPES })
  @IsOptional()
  @IsIn(REWARD_PENALTY_TYPES)
  type?: RewardPenaltyType;

  @ApiPropertyOptional({ enum: REWARD_PENALTY_HANDLINGS })
  @IsOptional()
  @IsIn(REWARD_PENALTY_HANDLINGS)
  handling?: RewardPenaltyHandling;

  @ApiPropertyOptional({ maxLength: 100, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(100)
  orderCode?: string | null;

  @ApiPropertyOptional({
    maxLength: 100,
    nullable: true,
    description:
      'ID lý do mẫu (tùy chọn; truyền null hoặc chuỗi rỗng để gỡ liên kết lý do mẫu). Giữ nguyên reasonId cũ trên phiếu DRAFT vẫn cho phép lưu kể cả khi lý do mẫu vừa bị ẩn.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(100)
  reasonId?: string | null;

  @ApiPropertyOptional({ minLength: 1, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason?: string;

  @ApiPropertyOptional({
    type: [UpsertRewardPenaltyLineDto],
    description: 'Toàn bộ danh sách dòng mới của phiếu DRAFT (thay thế tập dòng hiện tại)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => UpsertRewardPenaltyLineDto)
  lines?: UpsertRewardPenaltyLineDto[];

  @ApiPropertyOptional({
    type: [AttachRewardPenaltyFileDto],
    description: `Toàn bộ danh sách ảnh mới của phiếu DRAFT (tối đa ${REWARD_PENALTY_UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_SLIP} ảnh); ảnh gỡ bỏ sẽ được đưa vào hàng đợi dọn dẹp`,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(REWARD_PENALTY_UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_SLIP)
  @ValidateNested({ each: true })
  @Type(() => AttachRewardPenaltyFileDto)
  attachments?: AttachRewardPenaltyFileDto[];
}

export class SubmitRewardPenaltySlipDto {
  @ApiPropertyOptional({ maxLength: 1000, description: 'Ghi chú tùy chọn khi gửi kiểm tra' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class ReturnRewardPenaltySlipDto {
  @ApiProperty({
    example: 'Thiếu ảnh biên bản bàn giao và mã đơn hàng',
    minLength: 3,
    maxLength: 1000,
    description: 'Lý do trả lại phiếu về trạng thái Nháp (bắt buộc)',
  })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;
}

export class ApproveRewardPenaltySlipDto {
  @ApiPropertyOptional({ maxLength: 1000, description: 'Ghi chú tùy chọn khi duyệt phiếu' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class CancelRewardPenaltySlipDto {
  @ApiPropertyOptional({
    example: 'Nhập nhầm số tiền, hủy để lập phiếu mới',
    maxLength: 1000,
    description:
      'Lý do hủy phiếu (bắt buộc >= 3 ký tự khi hủy phiếu đã APPROVED, chỉ admin được hủy phiếu đã APPROVED)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class MarkRewardPenaltyLineCollectedDto {
  @ApiPropertyOptional({
    example: '2026-12-05T14:20:00+07:00',
    description: 'Thời điểm thu/chi tiền mặt (ISO-8601, mặc định thời điểm hiện tại)',
  })
  @IsOptional()
  @IsDateString()
  collectedAt?: string;

  @ApiPropertyOptional({
    example: 'Đã thu đủ tiền mặt tại quầy',
    maxLength: 500,
    description: 'Ghi chú khi xác nhận thu/chi tiền mặt',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RewardPenaltySummaryQueryDto {
  @ApiProperty({
    example: '2026-12',
    description: 'Tháng tổng hợp thưởng/phạt (YYYY-MM)',
  })
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, { message: PAYROLL_MONTH_ERROR })
  payrollMonth!: string;

  @ApiPropertyOptional({
    description: 'Lọc theo ID nhân viên (với quyền SELF, truyền employeeId khác bản thân trả 403)',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  employeeId?: string;

  @ApiPropertyOptional({ description: 'Lọc theo ID chi nhánh (bị ràng buộc theo phạm vi BRANCH)' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  branchId?: string;
}

export class CreateRewardPenaltyUploadDto {
  @ApiProperty({ example: 'bien-ban-01.jpg', minLength: 1, maxLength: 255 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  fileName!: string;

  @ApiProperty({
    enum: REWARD_PENALTY_ALLOWED_MIME_TYPES,
    example: 'image/jpeg',
    description: 'Định dạng ảnh hợp lệ: image/jpeg, image/png, image/webp',
  })
  @IsIn(REWARD_PENALTY_ALLOWED_MIME_TYPES)
  mimeType!: RewardPenaltyAllowedMimeType;

  @ApiProperty({
    example: 1048576,
    minimum: 1,
    maximum: REWARD_PENALTY_UPLOAD_LIMITS.MAX_FILE_SIZE_BYTES,
    description: 'Dung lượng tệp ảnh (byte), tối đa 5 MB (5.242.880 byte)',
  })
  @IsInt()
  @Min(1)
  @Max(REWARD_PENALTY_UPLOAD_LIMITS.MAX_FILE_SIZE_BYTES)
  sizeBytes!: number;
}
