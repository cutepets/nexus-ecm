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
  PAYSLIP_EDITABLE_FIELDS,
  PAYSLIP_EMPLOYMENT_KINDS,
  PAYSLIP_LINE_ITEM_TYPES,
  PAYSLIP_LIST_SORT_FIELDS,
  PAYSLIP_STATUSES,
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
    description: 'Ghi chú xác nhận công (không bắt buộc)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class PayPayslipDto {
  @ApiPropertyOptional({
    example: 7500000,
    minimum: 0,
    description:
      'Số tiền thực trả (VND, >= 0, cho phép truyền 0 để dồn toàn bộ thực nhận dương sang Dư kỳ trước tháng sau; mặc định = max(0, netPay) nếu không truyền)',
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
  @IsString()
  @MaxLength(500)
  note?: string;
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
    enum: ['DRAFT', 'PENDING_CONFIRM'],
    description:
      'Trạng thái đích khi Admin mở lại phiếu PAID (mặc định PENDING_CONFIRM theo sơ đồ trạng thái Mục 6; có thể truyền DRAFT để đưa thẳng về Dự tính với needsRecalc=true)',
  })
  @IsOptional()
  @IsIn(['DRAFT', 'PENDING_CONFIRM'])
  targetStatus?: 'DRAFT' | 'PENDING_CONFIRM';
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
