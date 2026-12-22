/**
 * Payroll Phase 2 — Reward & Penalty Slips shared contract
 * Shared between backend (`@nexus/api`) and frontend (`@nexus/web`).
 */

export const REWARD_PENALTY_TYPES = [
  'POINT_BONUS',
  'OTHER_BONUS',
  'WORK_PENALTY',
  'DAMAGE_SHIP_COMPENSATION',
  'OTHER_DEDUCTION',
] as const;

export type RewardPenaltyType = (typeof REWARD_PENALTY_TYPES)[number];

export const REWARD_PENALTY_BONUS_TYPES = ['POINT_BONUS', 'OTHER_BONUS'] as const;
export const REWARD_PENALTY_PENALTY_TYPES = [
  'WORK_PENALTY',
  'DAMAGE_SHIP_COMPENSATION',
  'OTHER_DEDUCTION',
] as const;

export const REWARD_PENALTY_HANDLINGS = [
  'PAYROLL_ADJUSTMENT',
  'CASH_SETTLEMENT',
  'WAIVED',
] as const;

export type RewardPenaltyHandling = (typeof REWARD_PENALTY_HANDLINGS)[number];

export const REWARD_PENALTY_SLIP_STATUSES = [
  'DRAFT',
  'PENDING_REVIEW',
  'APPROVED',
  'CANCELED',
] as const;

export type RewardPenaltySlipStatus = (typeof REWARD_PENALTY_SLIP_STATUSES)[number];

export const REWARD_PENALTY_SETTLEMENT_STATUSES = [
  'NONE',
  'PENDING_COLLECTION',
  'SETTLED',
] as const;

export type RewardPenaltySettlementStatus = (typeof REWARD_PENALTY_SETTLEMENT_STATUSES)[number];

/**
 * Derived status shown in list/detail UI.
 * For SELF scope, computed strictly from the slip status and the employee's own line(s).
 */
export const REWARD_PENALTY_DISPLAY_STATUSES = [
  'DRAFT',
  'PENDING_REVIEW',
  'APPROVED',
  'PENDING_COLLECTION',
  'SETTLED',
  'CANCELED',
] as const;

export type RewardPenaltyDisplayStatus = (typeof REWARD_PENALTY_DISPLAY_STATUSES)[number];

export const REWARD_PENALTY_AUDIT_ACTIONS = [
  'CREATED',
  'UPDATED',
  'SUBMITTED',
  'RETURNED',
  'APPROVED',
  'CANCELED',
  'LINE_SETTLED',
] as const;

export type RewardPenaltyAuditAction = (typeof REWARD_PENALTY_AUDIT_ACTIONS)[number];

export const REWARD_PENALTY_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type RewardPenaltyAllowedMimeType = (typeof REWARD_PENALTY_ALLOWED_MIME_TYPES)[number];

export const REWARD_PENALTY_UPLOAD_LIMITS = {
  MAX_ATTACHMENTS_PER_SLIP: 5,
  MAX_FILE_SIZE_BYTES: 5 * 1024 * 1024, // 5 MB
  ALLOWED_MIME_TYPES: REWARD_PENALTY_ALLOWED_MIME_TYPES,
  STORAGE_PREFIX: 'payroll/reward-penalty',
} as const;

export const REWARD_PENALTY_TYPE_LABELS: Record<RewardPenaltyType, string> = {
  POINT_BONUS: 'Thưởng điểm',
  OTHER_BONUS: 'Thưởng khác',
  WORK_PENALTY: 'Phạt công việc',
  DAMAGE_SHIP_COMPENSATION: 'Đền hàng/đền ship',
  OTHER_DEDUCTION: 'Trừ khác',
};

export const REWARD_PENALTY_DISPLAY_STATUS_LABELS: Record<RewardPenaltyDisplayStatus, string> = {
  DRAFT: 'Nháp',
  PENDING_REVIEW: 'Chờ kiểm tra',
  APPROVED: 'Đã duyệt',
  PENDING_COLLECTION: 'Chờ thu',
  SETTLED: 'Đã tất toán',
  CANCELED: 'Hủy',
};

export const REWARD_PENALTY_SETTLEMENT_STATUS_LABELS: Record<
  RewardPenaltySettlementStatus,
  string
> = {
  NONE: 'Chưa tất toán',
  PENDING_COLLECTION: 'Chờ thu',
  SETTLED: 'Đã thu/Đã trừ lương',
};

export function isRewardPenaltyBonusType(type: RewardPenaltyType): boolean {
  return type === 'POINT_BONUS' || type === 'OTHER_BONUS';
}

export function getRewardPenaltyHandlingLabel(
  handling: RewardPenaltyHandling,
  type: RewardPenaltyType,
): string {
  if (handling === 'WAIVED') return 'Bỏ qua/miễn';
  const isBonus = isRewardPenaltyBonusType(type);
  if (handling === 'PAYROLL_ADJUSTMENT') {
    return isBonus ? 'Cộng vào lương' : 'Trừ vào lương';
  }
  return isBonus ? 'Chi tiền mặt' : 'Thu tiền mặt';
}

export function computeRewardPenaltyDisplayStatus(
  status: RewardPenaltySlipStatus,
  lines: ReadonlyArray<{
    effectiveHandling: RewardPenaltyHandling;
    settlementStatus: RewardPenaltySettlementStatus;
  }>,
): RewardPenaltyDisplayStatus {
  if (status === 'DRAFT') return 'DRAFT';
  if (status === 'PENDING_REVIEW') return 'PENDING_REVIEW';
  if (status === 'CANCELED') return 'CANCELED';

  const hasPendingCash = lines.some(
    (line) =>
      line.effectiveHandling === 'CASH_SETTLEMENT' &&
      line.settlementStatus === 'PENDING_COLLECTION',
  );
  if (hasPendingCash) return 'PENDING_COLLECTION';

  const activeLines = lines.filter((line) => line.effectiveHandling !== 'WAIVED');
  if (activeLines.length > 0 && activeLines.every((line) => line.settlementStatus === 'SETTLED')) {
    return 'SETTLED';
  }

  return 'APPROVED';
}
/**
 * Phiếu còn sửa được không: chặn Hủy, Chờ thu, Đã tất toán (kể cả khi đã thu một phần).
 * Các trạng thái còn lại (Nháp, Chờ kiểm tra, Đã duyệt) sửa được nếu có quyền.
 */
export function isRewardPenaltySlipEditable(
  status: RewardPenaltySlipStatus,
  slipHandling: RewardPenaltyHandling,
  lines: ReadonlyArray<{
    handling?: RewardPenaltyHandling | null;
    settlementStatus: RewardPenaltySettlementStatus;
  }>,
): boolean {
  if (status === 'CANCELED') return false;
  if (lines.some((line) => line.settlementStatus === 'SETTLED')) return false;
  const displayStatus = computeRewardPenaltyDisplayStatus(
    status,
    lines.map((line) => ({
      effectiveHandling: line.handling ?? slipHandling,
      settlementStatus: line.settlementStatus,
    })),
  );
  return displayStatus !== 'PENDING_COLLECTION' && displayStatus !== 'SETTLED';
}

// =============================================================================
// Shared API Contract Interfaces (Request & Response)
// =============================================================================

export interface RewardPenaltyActorRef {
  id: string;
  fullName: string;
}

export interface RewardPenaltyBranchRef {
  id: string;
  code: string;
  name: string;
}

export interface RewardPenaltyEmployeeRef {
  id: string;
  employeeNo: string;
  fullName: string;
  workStatus: string;
}

export interface RewardPenaltyLinePreview {
  id: string;
  employeeId: string;
  employeeNo: string;
  fullName: string;
  amount: number;
  effectiveType: RewardPenaltyType;
  effectiveHandling: RewardPenaltyHandling;
  settlementStatus: RewardPenaltySettlementStatus;
}

export interface RewardPenaltyLineItem {
  id: string;
  slipId: string;
  employeeId: string;
  employee: RewardPenaltyEmployeeRef;
  amount: number;
  type: RewardPenaltyType | null;
  handling: RewardPenaltyHandling | null;
  effectiveType: RewardPenaltyType;
  effectiveHandling: RewardPenaltyHandling;
  note: string | null;
  settlementStatus: RewardPenaltySettlementStatus;
  collectedAt: string | null;
  collectedBy: RewardPenaltyActorRef | null;
  collectedNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RewardPenaltyAttachmentItem {
  id: string;
  storageKey: string;
  fileName: string;
  mimeType: RewardPenaltyAllowedMimeType | string;
  sizeBytes: number;
  sortOrder: number;
  downloadUrl: string;
  createdAt: string;
}

export interface RewardPenaltySlipEventItem {
  id: string;
  action: RewardPenaltyAuditAction;
  fromStatus: RewardPenaltySlipStatus | null;
  toStatus: RewardPenaltySlipStatus | null;
  lineId: string | null;
  actor: RewardPenaltyActorRef | null;
  reason: string | null;
  createdAt: string;
}

export interface RewardPenaltyWarning {
  code: 'INACTIVE_EMPLOYEE';
  employeeId: string;
  employeeNo: string;
  fullName: string;
  workStatus: string;
  message: string;
}

export interface RewardPenaltySlipListQuery {
  payrollMonth?: string;
  branchId?: string;
  employeeId?: string;
  type?: RewardPenaltyType;
  handling?: RewardPenaltyHandling;
  status?: RewardPenaltySlipStatus;
  displayStatus?: RewardPenaltyDisplayStatus;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface RewardPenaltyReasonTemplateRef {
  id: string;
  type: RewardPenaltyType;
  label: string;
  isActive: boolean;
}

export interface RewardPenaltyReason {
  id: string;
  type: RewardPenaltyType;
  label: string;
  isActive: boolean;
  sortOrder: number;
  usedCount: number;
  createdById: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RewardPenaltyReasonListQuery {
  type?: RewardPenaltyType;
  includeInactive?: boolean;
}

export interface RewardPenaltyReasonListResponse {
  items: RewardPenaltyReason[];
}

export interface CreateRewardPenaltyReasonPayload {
  type: RewardPenaltyType;
  label: string;
  isActive?: boolean;
  sortOrder?: number;
}

export interface UpdateRewardPenaltyReasonPayload {
  label?: string;
  isActive?: boolean;
  sortOrder?: number;
}

export interface ReorderRewardPenaltyReasonItem {
  id: string;
  sortOrder: number;
}

export interface ReorderRewardPenaltyReasonsPayload {
  type: RewardPenaltyType;
  orderedIds?: string[];
  items?: ReorderRewardPenaltyReasonItem[];
}

export interface ReorderRewardPenaltyReasonsResponse {
  type: RewardPenaltyType;
  items: RewardPenaltyReason[];
}

export type DeleteRewardPenaltyReasonAction = 'DELETED' | 'DEACTIVATED';

export interface DeleteRewardPenaltyReasonResponse {
  id: string;
  action: DeleteRewardPenaltyReasonAction;
  deleted: boolean;
  deactivated: boolean;
  usedCount: number;
  item: RewardPenaltyReason | null;
  message: string;
}

export interface RewardPenaltySlipListItemBase {
  id: string;
  code: string;
  occurredAt: string;
  payrollMonth: string;
  type: RewardPenaltyType;
  handling: RewardPenaltyHandling;
  orderCode: string | null;
  reasonId?: string | null;
  reasonTemplate?: RewardPenaltyReasonTemplateRef | null;
  reason: string;
  status: RewardPenaltySlipStatus;
  displayStatus: RewardPenaltyDisplayStatus;
  branch: RewardPenaltyBranchRef;
  reportedBy: RewardPenaltyActorRef;
  reviewer: RewardPenaltyActorRef | null;
  approvedBy: RewardPenaltyActorRef | null;
  reportedAt: string;
  submittedAt: string | null;
  approvedAt: string | null;
  canceledAt: string | null;
  updatedAt: string;
  attachmentCount: number;
}

export interface RewardPenaltySlipListItemFull extends RewardPenaltySlipListItemBase {
  scopeView: 'FULL';
  totalAmount: number;
  lineCount: number;
  linesPreview: RewardPenaltyLinePreview[];
}

export interface RewardPenaltySlipListItemSelf extends RewardPenaltySlipListItemBase {
  scopeView: 'SELF';
  /** Omitted in SELF scope to prevent leaking other employees' amounts or headcount. */
  totalAmount?: never;
  lineCount?: never;
  linesPreview?: never;
  myLine: RewardPenaltyLineItem;
}

export type RewardPenaltySlipListItem =
  | RewardPenaltySlipListItemFull
  | RewardPenaltySlipListItemSelf;

export interface RewardPenaltySlipListResponse {
  items: RewardPenaltySlipListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface RewardPenaltySlipDetailBase extends RewardPenaltySlipListItemBase {
  canceledBy: RewardPenaltyActorRef | null;
  cancelReason: string | null;
  returnReason: string | null;
  createdAt: string;
  lines: RewardPenaltyLineItem[];
  attachments: RewardPenaltyAttachmentItem[];
  auditHistory: RewardPenaltySlipEventItem[];
  warnings?: RewardPenaltyWarning[];
}

export interface RewardPenaltySlipDetailFull extends RewardPenaltySlipDetailBase {
  scopeView: 'FULL';
  totalAmount: number;
  lineCount: number;
}

export interface RewardPenaltySlipDetailSelf extends RewardPenaltySlipDetailBase {
  scopeView: 'SELF';
  /** Omitted in SELF scope to prevent leaking other employees' amounts or headcount. */
  totalAmount?: never;
  lineCount?: never;
}

export type RewardPenaltySlipDetailResponse =
  | RewardPenaltySlipDetailFull
  | RewardPenaltySlipDetailSelf;

export interface RewardPenaltyLineInput {
  id?: string;
  employeeId: string;
  amount: number;
  type?: RewardPenaltyType | null;
  handling?: RewardPenaltyHandling | null;
  note?: string | null;
}

export interface RewardPenaltyAttachmentInput {
  storageKey: string;
  fileName: string;
  mimeType: RewardPenaltyAllowedMimeType;
  sizeBytes: number;
  sortOrder?: number;
}

export interface CreateRewardPenaltySlipInput {
  branchId: string;
  occurredAt: string;
  payrollMonth: string;
  type: RewardPenaltyType;
  handling: RewardPenaltyHandling;
  orderCode?: string | null;
  reasonId?: string | null;
  reason: string;
  lines: Omit<RewardPenaltyLineInput, 'id'>[];
  attachments?: RewardPenaltyAttachmentInput[];
}

export interface UpdateRewardPenaltySlipInput {
  branchId?: string;
  occurredAt?: string;
  payrollMonth?: string;
  type?: RewardPenaltyType;
  handling?: RewardPenaltyHandling;
  orderCode?: string | null;
  reasonId?: string | null;
  reason?: string;
  lines?: RewardPenaltyLineInput[];
  attachments?: RewardPenaltyAttachmentInput[];
}

export interface SubmitRewardPenaltySlipInput {
  note?: string;
}

export interface ReturnRewardPenaltySlipInput {
  reason: string;
}

export interface ApproveRewardPenaltySlipInput {
  note?: string;
}

export interface CancelRewardPenaltySlipInput {
  reason?: string;
}

export interface MarkRewardPenaltyLineCollectedInput {
  collectedAt?: string;
  note?: string;
}

export interface RewardPenaltySummaryQuery {
  payrollMonth: string;
  employeeId?: string;
  branchId?: string;
}

export interface RewardPenaltyPayrollAdjustmentTotals {
  pointBonus: number;
  otherBonus: number;
  workPenalty: number;
  damageShipCompensation: number;
  otherDeduction: number;
  totalBonus: number;
  totalPenalty: number;
  netAdjustment: number;
  lineCount: number;
}

export interface RewardPenaltyCashSettlementTotals {
  totalBonus: number;
  totalPenalty: number;
  pendingBonus: number;
  pendingPenalty: number;
  settledBonus: number;
  settledPenalty: number;
  lineCount: number;
}

export interface RewardPenaltyWaivedTotals {
  totalBonus: number;
  totalPenalty: number;
  lineCount: number;
}

export interface RewardPenaltyEmployeeMonthSummary {
  employeeId: string;
  employeeNo: string;
  fullName: string;
  payrollAdjustment: RewardPenaltyPayrollAdjustmentTotals;
  cashSettlement: RewardPenaltyCashSettlementTotals;
  waived: RewardPenaltyWaivedTotals;
}

export interface RewardPenaltySummaryResponse {
  payrollMonth: string;
  items: RewardPenaltyEmployeeMonthSummary[];
}

export interface CreateRewardPenaltyUploadInput {
  fileName: string;
  mimeType: RewardPenaltyAllowedMimeType;
  sizeBytes: number;
}

export interface RewardPenaltyPresignedUploadResponse {
  uploadUrl: string;
  storageKey: string;
  storageUploadId: string | null;
  expiresIn: number;
  maxFileSizeBytes: number;
  maxAttachmentsPerSlip: number;
  allowedMimeTypes: readonly RewardPenaltyAllowedMimeType[];
}
