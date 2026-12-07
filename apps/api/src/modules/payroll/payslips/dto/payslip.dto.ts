import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  Allow,
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  PAYMENT_METHODS,
  PAYSLIP_DISPUTE_STATUSES,
  PAYSLIP_EDITABLE_FIELDS,
  PAYSLIP_EMPLOYMENT_KINDS,
  PAYSLIP_LINE_ITEM_TYPES,
  PAYSLIP_LIST_SORT_FIELDS,
  PAYSLIP_STATUSES,
  type PaymentMethod,
  type PayslipDisputeStatus,
  type PayslipEditableField,
  type PayslipEmploymentKind,
  type PayslipLineItemType,
  type PayslipListSortBy,
  type PayslipListSortOrder,
  type PayslipStatus,
} from './payslip.types';

const PAYROLL_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const YEAR_PATTERN = /^\d{4}$/;
const ISO_DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function trimNullableString({ value }: { value: unknown }): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function parseOptionalBoolean({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
  }
  return value;
}

function trimOptionalString({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

export class PayslipFilterQueryDto {
  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Lọc theo kỳ lương (YYYY-MM)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, {
    message: 'payrollMonth phải có định dạng YYYY-MM (ví dụ 2026-12)',
  })
  payrollMonth?: string;

  @ApiPropertyOptional({
    description: 'Lọc theo chi nhánh (Manager chỉ được lọc chi nhánh mình quản lý)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({
    description: 'Lọc theo nhân viên (Nhân viên SELF chỉ được lọc chính mình)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional({
    enum: PAYSLIP_STATUSES,
    description: 'Lọc theo trạng thái phiếu lương',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(PAYSLIP_STATUSES)
  status?: PayslipStatus;

  @ApiPropertyOptional({
    enum: PAYSLIP_EMPLOYMENT_KINDS,
    description: 'Lọc theo loại hình làm việc (FULL_TIME | PART_TIME)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(PAYSLIP_EMPLOYMENT_KINDS)
  employmentType?: PayslipEmploymentKind;

  @ApiPropertyOptional({
    maxLength: 100,
    description: 'Tìm kiếm theo mã NV, họ tên hoặc mã phiếu (không phân biệt hoa thường)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    maxLength: 100,
    description: 'Alias của search (tìm theo mã NV, họ tên hoặc mã phiếu)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Lọc phiếu có cảnh báo (true) hoặc không có cảnh báo (false)',
  })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  hasWarning?: boolean;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Lọc phiếu có thực nhận âm (true) hoặc không âm (false)',
  })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  negativeNetPay?: boolean;

  @ApiPropertyOptional({
    enum: PAYSLIP_LIST_SORT_FIELDS,
    default: 'employeeNo',
    description: 'Trường sắp xếp',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(PAYSLIP_LIST_SORT_FIELDS)
  sortBy?: PayslipListSortBy;

  @ApiPropertyOptional({
    enum: ['asc', 'desc'],
    default: 'asc',
    description: 'Thứ tự sắp xếp (asc | desc)',
  })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' && value.trim() !== ''
      ? value.trim().toLowerCase()
      : undefined,
  )
  @IsIn(['asc', 'desc'])
  sortOrder?: PayslipListSortOrder;
}

export class ListPayslipsQueryDto extends PayslipFilterQueryDto {
  @ApiPropertyOptional({ example: 1, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    example: 50,
    minimum: 1,
    maximum: 500,
    default: 50,
    description: 'Số phiếu mỗi trang (tối đa 500 để hỗ trợ in toàn bộ danh sách theo bộ lọc)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  pageSize?: number;
}

export class ExportPayslipsQueryDto extends PayslipFilterQueryDto {}

export class PrintBatchPayslipsDto {
  @ApiProperty({
    type: [String],
    minItems: 1,
    maxItems: 100,
    example: ['ps-1', 'ps-2'],
    description: 'Danh sách ID phiếu lương cần in hàng loạt (từ 1 đến 100 phiếu)',
  })
  @IsArray({ message: 'payslipIds phải là mảng danh sách ID phiếu lương' })
  @ArrayMinSize(1, { message: 'Cần chọn ít nhất 1 phiếu lương để in' })
  @ArrayMaxSize(100, { message: 'Chỉ được in tối đa 100 phiếu lương trong một lần' })
  @IsString({ each: true, message: 'Mỗi ID trong payslipIds phải là chuỗi ký tự' })
  @IsNotEmpty({ each: true, message: 'ID phiếu lương không được để trống' })
  payslipIds!: string[];
}

export class ListMyPayslipsQueryDto {
  @ApiPropertyOptional({
    example: '2026',
    description: 'Lọc theo năm dương lịch (YYYY)',
  })
  @IsOptional()
  @IsString()
  @Matches(YEAR_PATTERN, { message: 'year phải có định dạng YYYY (ví dụ 2026)' })
  year?: string;

  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Lọc chính xác theo tháng lương (YYYY-MM)',
  })
  @IsOptional()
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, {
    message: 'payrollMonth phải có định dạng YYYY-MM (ví dụ 2026-12)',
  })
  payrollMonth?: string;

  @ApiPropertyOptional({
    enum: PAYSLIP_STATUSES,
    description: 'Lọc theo trạng thái phiếu lương',
  })
  @IsOptional()
  @IsIn(PAYSLIP_STATUSES)
  status?: PayslipStatus;

  @ApiPropertyOptional({ example: 1, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ example: 12, minimum: 1, maximum: 100, default: 12 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class EnsurePayslipDto {
  @ApiProperty({ description: 'ID nhân viên' })
  @IsString()
  @IsNotEmpty({ message: 'employeeId là bắt buộc' })
  employeeId!: string;

  @ApiProperty({
    example: '2026-12',
    description: 'Tháng lương cần tạo/đồng bộ phiếu (YYYY-MM)',
  })
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, {
    message: 'payrollMonth phải có định dạng YYYY-MM (ví dụ 2026-12)',
  })
  payrollMonth!: string;
}

export class RecalculatePayslipDto {
  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Ghi chú/lý do tính lại thủ công (không bắt buộc)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class PayslipInputEditItemDto {
  @ApiProperty({
    enum: PAYSLIP_EDITABLE_FIELDS,
    description: 'Tên trường được phép nhập tay hoặc khôi phục AUTO',
  })
  @IsIn(PAYSLIP_EDITABLE_FIELDS, {
    message: `fieldKey phải thuộc danh sách hợp lệ: ${PAYSLIP_EDITABLE_FIELDS.join(', ')}`,
  })
  fieldKey!: PayslipEditableField;

  @ApiPropertyOptional({
    description:
      'Giá trị mới (số âm/dương/0 trong khoảng -2.000.000.000..+2.000.000.000 cho previousDebt — Nợ/Dư kỳ trước: âm = nợ, dương = dư; số >= 0 cho các trường tiền/doanh số khác; chuỗi cho trường note). Bỏ qua khi resetToAuto = true.',
    oneOf: [{ type: 'number' }, { type: 'string' }, { type: 'null' }],
  })
  @IsOptional()
  @Allow()
  value?: number | string | null;

  @ApiPropertyOptional({
    default: false,
    description: 'Đặt true để xóa ghi đè MANUAL và khôi phục tính tự động (AUTO)',
  })
  @IsOptional()
  @IsBoolean()
  resetToAuto?: boolean;

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Lý do riêng cho ô này (nếu không truyền sẽ dùng lý do chung)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class UpdatePayslipInputsDto {
  @ApiProperty({
    minLength: 3,
    maxLength: 500,
    example: 'Cập nhật doanh số quầy tháng 12 theo xác nhận quản lý',
    description: 'Lý do sửa tay / khôi phục AUTO (bắt buộc, tối thiểu 3 ký tự)',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'reason là bắt buộc' })
  @MinLength(3, { message: 'Lý do sửa phải có ít nhất 3 ký tự' })
  @MaxLength(500, { message: 'Lý do sửa không được vượt quá 500 ký tự' })
  reason!: string;

  @ApiProperty({
    type: [PayslipInputEditItemDto],
    description: 'Danh sách 1 hoặc nhiều ô cần sửa tay hoặc khôi phục AUTO',
  })
  @IsArray({ message: 'inputs phải là mảng các ô cần cập nhật' })
  @ArrayMinSize(1, { message: 'Cần ít nhất 1 ô trong inputs' })
  @ArrayMaxSize(20, { message: 'Tối đa 20 ô trong một lần cập nhật' })
  @ValidateNested({ each: true })
  @Type(() => PayslipInputEditItemDto)
  inputs!: PayslipInputEditItemDto[];
}

export class ConfirmPayslipDto {
  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Ghi chú chốt phiếu lương (không bắt buộc)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ConfirmBatchPayslipsDto {
  @ApiPropertyOptional({
    type: [String],
    maxItems: 200,
    description: 'Danh sách ID phiếu lương cần chốt hàng loạt (DRAFT -> PENDING_CONFIRM)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  payslipIds?: string[];

  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Chốt toàn bộ phiếu DRAFT trong kỳ lương YYYY-MM (khi không truyền payslipIds)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, {
    message: 'payrollMonth phải có định dạng YYYY-MM (ví dụ 2026-12)',
  })
  payrollMonth?: string;

  @ApiPropertyOptional({
    description: 'Lọc theo chi nhánh khi chốt hàng loạt theo kỳ',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Ghi chú chốt phiếu hàng loạt (không bắt buộc)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class EmployeeConfirmPayslipDto {
  @ApiPropertyOptional({
    maxLength: 500,
    description:
      'Lý do xác nhận (tùy chọn khi nhân viên tự xác nhận; BẮT BUỘC tối thiểu 3 ký tự khi quản lý xác nhận thay)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Ghi chú thêm (alias cho reason khi nhân viên tự xác nhận)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'Đặt true khi quản lý bấm xác nhận thay cho nhân viên',
  })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  onBehalf?: boolean;
}

export class PayslipFeedbackDto {
  @ApiProperty({
    minLength: 3,
    maxLength: 1000,
    example: 'Thiếu 2 giờ tăng ca ngày 15/12, nhờ quản lý kiểm tra lại',
    description: 'Nội dung phản hồi / khiếu nại phiếu lương (bắt buộc, tối thiểu 3 ký tự)',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Nội dung phản hồi (reason) là bắt buộc' })
  @MinLength(3, { message: 'Nội dung phản hồi phải có ít nhất 3 ký tự' })
  @MaxLength(1000, { message: 'Nội dung phản hồi không được vượt quá 1000 ký tự' })
  reason!: string;
}

export class PayPayslipDto {
  @ApiProperty({
    enum: PAYMENT_METHODS,
    example: 'BANK_TRANSFER',
    description: 'Hình thức chi trả (CASH | BANK_TRANSFER; bắt buộc khi chi lương)',
  })
  @IsIn(PAYMENT_METHODS, {
    message: 'Hình thức chi trả (paymentMethod) phải là CASH hoặc BANK_TRANSFER',
  })
  paymentMethod!: PaymentMethod;

  @ApiPropertyOptional({
    example: 7500000,
    minimum: 1,
    description:
      'Số tiền thực chi (VND, > 0; nếu 0 < paidAmount < netPay sẽ ghi nhận Chi một phần & đóng ở trạng thái DEBT; mặc định = netPay)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'paidAmount phải là số hợp lệ (tối đa 2 chữ số thập phân)' },
  )
  @Min(0, { message: 'paidAmount không được âm' })
  paidAmount?: number;

  @ApiPropertyOptional({
    example: '2026-12-10T09:00:00+07:00',
    description: 'Thời điểm chi trả (ISO 8601; mặc định thời điểm hiện tại)',
  })
  @IsOptional()
  @IsDateString({}, { message: 'paidAt phải là chuỗi thời gian ISO 8601 hợp lệ' })
  paidAt?: string;

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Ghi chú chi trả (không bắt buộc)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class MarkDebtPayslipDto {
  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Ghi chú / lý do chốt ghi nợ (không bắt buộc với lương âm)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Lý do chốt ghi nợ (alias của note)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({
    example: 3000000,
    minimum: 0,
    description:
      'Số tiền chi trước (VND, mặc định 0; nếu 0 < paidAmount < netPay sẽ là chi một phần và bắt buộc paymentMethod)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'paidAmount không được âm' })
  paidAmount?: number;

  @ApiPropertyOptional({
    enum: PAYMENT_METHODS,
    description: 'Hình thức chi trả (bắt buộc nếu paidAmount > 0)',
  })
  @IsOptional()
  @IsIn(PAYMENT_METHODS, {
    message: 'Hình thức chi trả (paymentMethod) phải là CASH hoặc BANK_TRANSFER',
  })
  paymentMethod?: PaymentMethod;

  @ApiPropertyOptional({
    example: '2026-12-10T09:00:00+07:00',
    description: 'Thời điểm chi một phần (ISO 8601; mặc định hiện tại)',
  })
  @IsOptional()
  @IsDateString({}, { message: 'paidAt phải là chuỗi thời gian ISO 8601 hợp lệ' })
  paidAt?: string;
}

export class MarkNotPaidPayslipDto {
  @ApiProperty({
    minLength: 3,
    maxLength: 500,
    example: 'Nhân viên nghỉ việc ngang không bàn giao theo biên bản kỷ luật',
    description: 'Lý do không thanh toán (bắt buộc, tối thiểu 3 ký tự)',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Lý do không thanh toán (reason) là bắt buộc' })
  @MinLength(3, { message: 'Lý do không thanh toán phải có ít nhất 3 ký tự' })
  @MaxLength(500, { message: 'Lý do không thanh toán không được vượt quá 500 ký tự' })
  reason!: string;
}

export class PreLockWarningsQueryDto {
  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Kỳ lương YYYY-MM (nếu không truyền thì truyền year & month)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, {
    message: 'payrollMonth phải có định dạng YYYY-MM (ví dụ 2026-12)',
  })
  payrollMonth?: string;

  @ApiPropertyOptional({ example: 2026, minimum: 2020, maximum: 2100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  year?: number;

  @ApiPropertyOptional({ example: 12, minimum: 1, maximum: 12 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month?: number;

  @ApiPropertyOptional({
    description: 'Lọc theo chi nhánh (Manager chỉ được kiểm tra chi nhánh mình quản lý)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  branchId?: string;
}

export class ReopenPayslipDto {
  @ApiProperty({
    minLength: 3,
    maxLength: 500,
    example: 'Bổ sung bù công ngày 18/12 trước khi chốt lại',
    description: 'Lý do mở lại phiếu lương (bắt buộc, tối thiểu 3 ký tự)',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'reason là bắt buộc' })
  @MinLength(3, { message: 'Lý do mở lại phải có ít nhất 3 ký tự' })
  @MaxLength(500, { message: 'Lý do mở lại không được vượt quá 500 ký tự' })
  reason!: string;

  @ApiPropertyOptional({
    enum: ['DRAFT', 'PENDING_CONFIRM', 'CONFIRMED'],
    default: 'DRAFT',
    description:
      'Trạng thái đích khi mở lại phiếu (mặc định DRAFT để quản lý chỉnh sửa và tính lại)',
  })
  @IsOptional()
  @IsIn(['DRAFT', 'PENDING_CONFIRM', 'CONFIRMED'])
  targetStatus?: 'DRAFT' | 'PENDING_CONFIRM' | 'CONFIRMED';
}

export class CreatePayslipLineItemDto {
  @ApiProperty({
    enum: PAYSLIP_LINE_ITEM_TYPES,
    example: 'OTHER_BONUS',
    description: 'Loại dòng điều chỉnh (OTHER_BONUS | OTHER_PENALTY | SALARY_ADVANCE)',
  })
  @IsIn(PAYSLIP_LINE_ITEM_TYPES, {
    message: `type phải thuộc danh sách hợp lệ: ${PAYSLIP_LINE_ITEM_TYPES.join(', ')}`,
  })
  type!: PayslipLineItemType;

  @ApiProperty({
    example: 200000,
    minimum: 1,
    description: 'Số tiền nguyên dương (VNĐ, >= 1)',
  })
  @Type(() => Number)
  @IsInt({ message: 'amount phải là số nguyên dương (VNĐ)' })
  @Min(1, { message: 'amount phải lớn hơn 0 (>= 1 VNĐ)' })
  @Max(2000000000, { message: 'amount vượt quá giới hạn tối đa cho phép' })
  amount!: number;

  @ApiPropertyOptional({
    maxLength: 500,
    nullable: true,
    example: 'Thưởng hỗ trợ trực ca lễ',
    description:
      'Lý do (bắt buộc 1..500 ký tự cho OTHER_BONUS / OTHER_PENALTY; tùy chọn cho SALARY_ADVANCE)',
  })
  @IsOptional()
  @Transform(trimNullableString)
  @IsString({ message: 'reason phải là chuỗi ký tự' })
  @MaxLength(500, { message: 'reason không được vượt quá 500 ký tự' })
  reason?: string | null;

  @ApiPropertyOptional({
    example: '2026-12-15',
    nullable: true,
    description:
      'Ngày ứng lương YYYY-MM-DD (bắt buộc cho SALARY_ADVANCE; null cho OTHER_BONUS / OTHER_PENALTY)',
  })
  @IsOptional()
  @Transform(trimNullableString)
  @IsString({ message: 'advanceDate phải là chuỗi ngày YYYY-MM-DD' })
  @Matches(ISO_DATE_PATTERN, {
    message: 'advanceDate phải đúng định dạng YYYY-MM-DD',
  })
  advanceDate?: string | null;

  @ApiPropertyOptional({
    example: 0,
    minimum: 0,
    description: 'Thứ tự hiển thị (không bắt buộc)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'sortOrder phải là số nguyên không âm' })
  @Min(0, { message: 'sortOrder không được âm' })
  sortOrder?: number;
}

export class UpdatePayslipLineItemDto {
  @ApiPropertyOptional({
    enum: PAYSLIP_LINE_ITEM_TYPES,
    description: 'Loại dòng điều chỉnh (nếu muốn đổi loại)',
  })
  @IsOptional()
  @IsIn(PAYSLIP_LINE_ITEM_TYPES, {
    message: `type phải thuộc danh sách hợp lệ: ${PAYSLIP_LINE_ITEM_TYPES.join(', ')}`,
  })
  type?: PayslipLineItemType;

  @ApiPropertyOptional({
    example: 250000,
    minimum: 1,
    description: 'Số tiền nguyên dương mới (VNĐ, >= 1)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'amount phải là số nguyên dương (VNĐ)' })
  @Min(1, { message: 'amount phải lớn hơn 0 (>= 1 VNĐ)' })
  @Max(2000000000, { message: 'amount vượt quá giới hạn tối đa cho phép' })
  amount?: number;

  @ApiPropertyOptional({
    maxLength: 500,
    nullable: true,
    description: 'Lý do mới (bắt buộc khác rỗng với OTHER_BONUS / OTHER_PENALTY)',
  })
  @IsOptional()
  @Transform(trimNullableString)
  @IsString({ message: 'reason phải là chuỗi ký tự' })
  @MaxLength(500, { message: 'reason không được vượt quá 500 ký tự' })
  reason?: string | null;

  @ApiPropertyOptional({
    example: '2026-12-18',
    nullable: true,
    description: 'Ngày ứng lương YYYY-MM-DD (bắt buộc với SALARY_ADVANCE)',
  })
  @IsOptional()
  @Transform(trimNullableString)
  @IsString({ message: 'advanceDate phải là chuỗi ngày YYYY-MM-DD' })
  @Matches(ISO_DATE_PATTERN, {
    message: 'advanceDate phải đúng định dạng YYYY-MM-DD',
  })
  advanceDate?: string | null;

  @ApiPropertyOptional({
    minimum: 0,
    description: 'Thứ tự hiển thị',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'sortOrder phải là số nguyên không âm' })
  @Min(0, { message: 'sortOrder không được âm' })
  sortOrder?: number;
}

export class ReplacePayslipLineItemEntryDto {
  @ApiPropertyOptional({
    description: 'ID dòng cũ (tùy chọn, dùng tham chiếu phía UI)',
  })
  @IsOptional()
  @IsString()
  id?: string;

  @ApiPropertyOptional({
    enum: PAYSLIP_LINE_ITEM_TYPES,
    description: 'Loại dòng (bắt buộc nếu không truyền type ở cấp root)',
  })
  @IsOptional()
  @IsIn(PAYSLIP_LINE_ITEM_TYPES, {
    message: `type phải thuộc danh sách hợp lệ: ${PAYSLIP_LINE_ITEM_TYPES.join(', ')}`,
  })
  type?: PayslipLineItemType;

  @ApiProperty({
    example: 300000,
    minimum: 1,
    description: 'Số tiền nguyên dương (VNĐ, >= 1)',
  })
  @Type(() => Number)
  @IsInt({ message: 'amount phải là số nguyên dương (VNĐ)' })
  @Min(1, { message: 'amount phải lớn hơn 0 (>= 1 VNĐ)' })
  @Max(2000000000, { message: 'amount vượt quá giới hạn tối đa cho phép' })
  amount!: number;

  @ApiPropertyOptional({
    maxLength: 500,
    nullable: true,
    description: 'Lý do (bắt buộc khác rỗng cho OTHER_BONUS / OTHER_PENALTY)',
  })
  @IsOptional()
  @Transform(trimNullableString)
  @IsString({ message: 'reason phải là chuỗi ký tự' })
  @MaxLength(500, { message: 'reason không được vượt quá 500 ký tự' })
  reason?: string | null;

  @ApiPropertyOptional({
    example: '2026-12-10',
    nullable: true,
    description: 'Ngày ứng lương YYYY-MM-DD (bắt buộc cho SALARY_ADVANCE)',
  })
  @IsOptional()
  @Transform(trimNullableString)
  @IsString({ message: 'advanceDate phải là chuỗi ngày YYYY-MM-DD' })
  @Matches(ISO_DATE_PATTERN, {
    message: 'advanceDate phải đúng định dạng YYYY-MM-DD',
  })
  advanceDate?: string | null;

  @ApiPropertyOptional({
    minimum: 0,
    description: 'Thứ tự hiển thị (mặc định theo chỉ số mảng)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'sortOrder phải là số nguyên không âm' })
  @Min(0, { message: 'sortOrder không được âm' })
  sortOrder?: number;
}

export class ReplacePayslipLineItemsDto {
  @ApiPropertyOptional({
    enum: PAYSLIP_LINE_ITEM_TYPES,
    description:
      'Nếu truyền, chỉ thay thế các dòng thuộc loại này và giữ nguyên 2 loại còn lại; nếu bỏ trống, thay thế toàn bộ dòng trên phiếu (mỗi phần tử phải có type).',
  })
  @IsOptional()
  @IsIn(PAYSLIP_LINE_ITEM_TYPES, {
    message: `type phải thuộc danh sách hợp lệ: ${PAYSLIP_LINE_ITEM_TYPES.join(', ')}`,
  })
  type?: PayslipLineItemType;

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Ghi chú lịch sử chung cho đợt cập nhật theo lô (tùy chọn)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiProperty({
    type: [ReplacePayslipLineItemEntryDto],
    description: 'Danh sách dòng mới (mảng rỗng [] để xóa hết dòng thuộc phạm vi thay thế)',
  })
  @IsArray({ message: 'items phải là mảng các dòng điều chỉnh' })
  @ArrayMaxSize(100, { message: 'Tối đa 100 dòng điều chỉnh trong một lần lưu' })
  @ValidateNested({ each: true })
  @Type(() => ReplacePayslipLineItemEntryDto)
  items!: ReplacePayslipLineItemEntryDto[];
}

// =============================================================================
// Payroll Stage 2b DTOs
// =============================================================================

export class RemindConfirmPayslipsDto {
  @ApiPropertyOptional({
    type: [String],
    maxItems: 200,
    description: 'Danh sách ID phiếu lương PENDING_CONFIRM cần nhắc xác nhận',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  payslipIds?: string[];

  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Nhắc toàn bộ phiếu PENDING_CONFIRM trong kỳ YYYY-MM (khi không truyền payslipIds)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, {
    message: 'payrollMonth phải có định dạng YYYY-MM (ví dụ 2026-12)',
  })
  payrollMonth?: string;

  @ApiPropertyOptional({
    description: 'Lọc theo chi nhánh khi nhắc theo kỳ lương',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'Bỏ qua khoảng cách chống spam (chỉ dùng khi cần nhắc khẩn; mặc định false)',
  })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  force?: boolean;
}

export class CreatePayslipDisputeDto {
  @ApiProperty({
    minLength: 3,
    maxLength: 2000,
    example: 'Ngày 15/12 em làm tăng ca 2 giờ nhưng phiếu chưa cộng, nhờ anh/chị kiểm tra lại.',
    description: 'Nội dung khiếu nại / thắc mắc phiếu lương (3..2000 ký tự)',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Nội dung khiếu nại (content) là bắt buộc' })
  @MinLength(3, { message: 'Nội dung khiếu nại phải có ít nhất 3 ký tự' })
  @MaxLength(2000, { message: 'Nội dung khiếu nại không được vượt quá 2000 ký tự' })
  content!: string;

  @ApiPropertyOptional({
    maxLength: 200,
    example: 'Sai giờ tăng ca ngày 15/12',
    description: 'Tiêu đề ngắn cho khiếu nại (không bắt buộc)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(200)
  subject?: string;

  @ApiPropertyOptional({
    default: true,
    description:
      'Tự động đưa phiếu PENDING_CONFIRM về Dự tính (DRAFT) để quản lý chỉnh sửa (mặc định true)',
  })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  revertToDraft?: boolean;
}

export class ReplyPayslipDisputeDto {
  @ApiProperty({
    minLength: 1,
    maxLength: 2000,
    example: 'Anh đã kiểm tra bảng công và cập nhật bổ sung 2 giờ OT ngày 15/12.',
    description: 'Nội dung tin nhắn trao đổi (1..2000 ký tự)',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Nội dung trao đổi (content) là bắt buộc' })
  @MinLength(1, { message: 'Nội dung trao đổi không được để trống' })
  @MaxLength(2000, { message: 'Nội dung trao đổi không được vượt quá 2000 ký tự' })
  content!: string;
}

export class UpdatePayslipDisputeStatusDto {
  @ApiProperty({
    enum: PAYSLIP_DISPUTE_STATUSES,
    example: 'RESOLVED',
    description: 'Trạng thái mới của khiếu nại (OPEN | IN_PROGRESS | RESOLVED | CLOSED)',
  })
  @IsIn(PAYSLIP_DISPUTE_STATUSES, {
    message: `status phải thuộc: ${PAYSLIP_DISPUTE_STATUSES.join(', ')}`,
  })
  status!: PayslipDisputeStatus;

  @ApiPropertyOptional({
    maxLength: 1000,
    example: 'Đã điều chỉnh 2 giờ tăng ca và tính lại phiếu lương.',
    description: 'Ghi chú kết luận / hướng xử lý khiếu nại',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(1000)
  resolutionNote?: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'Đặt true để đồng thời đưa phiếu lương (PENDING_CONFIRM/CONFIRMED) về Dự tính (DRAFT) để điều chỉnh số liệu',
  })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  revertToDraft?: boolean;
}

export class ListPayslipDisputesQueryDto {
  @ApiPropertyOptional({ example: '2026-12' })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, {
    message: 'payrollMonth phải có định dạng YYYY-MM',
  })
  payrollMonth?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  branchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional({ enum: PAYSLIP_DISPUTE_STATUSES })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(PAYSLIP_DISPUTE_STATUSES)
  status?: PayslipDisputeStatus;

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

export class PayBatchPayslipsDto {
  @ApiPropertyOptional({
    type: [String],
    maxItems: 200,
    description: 'Danh sách ID phiếu lương cần chi hàng loạt (CONFIRMED -> PAID)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  payslipIds?: string[];

  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Chi toàn bộ phiếu CONFIRMED (netPay > 0) trong kỳ YYYY-MM (khi không truyền payslipIds)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, {
    message: 'payrollMonth phải có định dạng YYYY-MM (ví dụ 2026-12)',
  })
  payrollMonth?: string;

  @ApiPropertyOptional({
    description: 'Lọc theo chi nhánh khi chi hàng loạt theo kỳ',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  branchId?: string;

  @ApiProperty({
    enum: PAYMENT_METHODS,
    example: 'BANK_TRANSFER',
    description: 'Hình thức chi trả hàng loạt (CASH | BANK_TRANSFER)',
  })
  @IsIn(PAYMENT_METHODS, {
    message: 'Hình thức chi trả (paymentMethod) phải là CASH hoặc BANK_TRANSFER',
  })
  paymentMethod!: PaymentMethod;

  @ApiPropertyOptional({
    example: '2026-12-10T09:00:00+07:00',
    description: 'Thời điểm chi trả (ISO 8601; mặc định hiện tại)',
  })
  @IsOptional()
  @IsDateString({}, { message: 'paidAt phải là chuỗi thời gian ISO 8601 hợp lệ' })
  paidAt?: string;

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Ghi chú chi lương hàng loạt',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'Nếu true, phiếu CONFIRMED có thực nhận <= 0 sẽ tự chốt Ghi nợ (DEBT) thay vì bỏ qua',
  })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  settleNegativeAsDebt?: boolean;
}

export class ExportBankCsvQueryDto {
  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Lọc theo kỳ lương YYYY-MM',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, {
    message: 'payrollMonth phải có định dạng YYYY-MM (ví dụ 2026-12)',
  })
  payrollMonth?: string;

  @ApiPropertyOptional({
    description: 'Lọc theo chi nhánh',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({
    description:
      'Lọc theo trạng thái (một hoặc nhiều trạng thái cách nhau bằng dấu phẩy, VD: CONFIRMED,PAID; mặc định CONFIRMED,PAID khi không truyền payslipIds)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  status?: string;

  @ApiPropertyOptional({
    description:
      'Danh sách ID phiếu lương cụ thể (mảng string hoặc chuỗi phân tách bởi dấu phẩy)',
  })
  @IsOptional()
  @Allow()
  payslipIds?: string | string[];

  @ApiPropertyOptional({
    default: false,
    description: 'Bao gồm cả phiếu có số tiền chuyển <= 0 (mặc định false)',
  })
  @IsOptional()
  @Transform(parseOptionalBoolean)
  @IsBoolean()
  includeZeroNetPay?: boolean;

  @ApiPropertyOptional({
    maxLength: 120,
    example: 'Thanh toan luong',
    description: 'Tiền tố nội dung chuyển khoản (mặc định "Thanh toan luong thang MM/YYYY")',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(120)
  transferNotePrefix?: string;
}

export class PayrollFundReportQueryDto {
  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Kỳ lương cần báo cáo (YYYY-MM; mặc định tháng hiện tại theo múi giờ công ty)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @Matches(PAYROLL_MONTH_PATTERN, {
    message: 'payrollMonth phải có định dạng YYYY-MM (ví dụ 2026-12)',
  })
  payrollMonth?: string;

  @ApiPropertyOptional({ example: 2026, minimum: 2020, maximum: 2100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  year?: number;

  @ApiPropertyOptional({ example: 12, minimum: 1, maximum: 12 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month?: number;

  @ApiPropertyOptional({
    description: 'Lọc theo chi nhánh (Manager chỉ được lọc trong chi nhánh quản lý)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({
    example: 6,
    minimum: 1,
    maximum: 12,
    default: 6,
    description: 'Số tháng gần nhất trong chuỗi xu hướng (1..12, mặc định 6)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  months?: number;
}

export class DownloadPayslipPdfQueryDto {
  @ApiPropertyOptional({
    enum: ['attachment', 'inline'],
    default: 'attachment',
    description: 'attachment (tải file) hoặc inline (xem trực tiếp trên trình duyệt/mobile)',
  })
  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(['attachment', 'inline'])
  disposition?: 'attachment' | 'inline';
}
