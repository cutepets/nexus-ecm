import type {
  RewardPenaltyAuditAction,
  RewardPenaltyHandling,
  RewardPenaltySettlementStatus,
  RewardPenaltySlipStatus,
  RewardPenaltyType,
} from '@nexus/database';

export const REWARD_PENALTY_TYPES: readonly RewardPenaltyType[] = [
  'POINT_BONUS',
  'OTHER_BONUS',
  'WORK_PENALTY',
  'DAMAGE_SHIP_COMPENSATION',
  'OTHER_DEDUCTION',
] as const;

export const REWARD_PENALTY_HANDLINGS: readonly RewardPenaltyHandling[] = [
  'PAYROLL_ADJUSTMENT',
  'CASH_SETTLEMENT',
  'WAIVED',
] as const;

export const REWARD_PENALTY_SLIP_STATUSES: readonly RewardPenaltySlipStatus[] = [
  'DRAFT',
  'PENDING_REVIEW',
  'APPROVED',
  'CANCELED',
] as const;

export const REWARD_PENALTY_SETTLEMENT_STATUSES: readonly RewardPenaltySettlementStatus[] = [
  'NONE',
  'PENDING_COLLECTION',
  'SETTLED',
] as const;

export const REWARD_PENALTY_DISPLAY_STATUSES = [
  'DRAFT',
  'PENDING_REVIEW',
  'APPROVED',
  'PENDING_COLLECTION',
  'SETTLED',
  'CANCELED',
] as const;

export type RewardPenaltyDisplayStatus = (typeof REWARD_PENALTY_DISPLAY_STATUSES)[number];

export const REWARD_PENALTY_AUDIT_ACTIONS: readonly RewardPenaltyAuditAction[] = [
  'CREATED',
  'UPDATED',
  'SUBMITTED',
  'RETURNED',
  'APPROVED',
  'CANCELED',
  'LINE_SETTLED',
] as const;

export const REWARD_PENALTY_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type RewardPenaltyAllowedMimeType = (typeof REWARD_PENALTY_ALLOWED_MIME_TYPES)[number];

export const REWARD_PENALTY_UPLOAD_LIMITS = {
  MAX_ATTACHMENTS_PER_SLIP: 5,
  MAX_FILE_SIZE_BYTES: 5 * 1024 * 1024, // 5 MB
  ALLOWED_MIME_TYPES: REWARD_PENALTY_ALLOWED_MIME_TYPES,
  STORAGE_PREFIX: 'payroll/reward-penalty',
} as const;

export const PAYROLL_ADJUSTMENT_PERMISSIONS = {
  READ: 'payroll-adjustment:read',
  CREATE: 'payroll-adjustment:create',
  UPDATE: 'payroll-adjustment:update',
  REVIEW: 'payroll-adjustment:review',
  APPROVE: 'payroll-adjustment:approve',
  COLLECT: 'payroll-adjustment:collect',
} as const;

export type PayrollAdjustmentPermission =
  (typeof PAYROLL_ADJUSTMENT_PERMISSIONS)[keyof typeof PAYROLL_ADJUSTMENT_PERMISSIONS];

export function isRewardPenaltyBonusType(type: RewardPenaltyType): boolean {
  return type === 'POINT_BONUS' || type === 'OTHER_BONUS';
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

export interface RewardPenaltyReasonListResponse {
  items: RewardPenaltyReason[];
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
  reasonId: string | null;
  reasonTemplate: RewardPenaltyReasonTemplateRef | null;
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
  totalAmount?: never;
  lineCount?: never;
}

export type RewardPenaltySlipDetailResponse =
  | RewardPenaltySlipDetailFull
  | RewardPenaltySlipDetailSelf;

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

export interface RewardPenaltyPresignedUploadResponse {
  uploadUrl: string;
  storageKey: string;
  storageUploadId: string | null;
  expiresIn: number;
  maxFileSizeBytes: number;
  maxAttachmentsPerSlip: number;
  allowedMimeTypes: readonly RewardPenaltyAllowedMimeType[];
}

export type {
  RewardPenaltyAuditAction,
  RewardPenaltyHandling,
  RewardPenaltySettlementStatus,
  RewardPenaltySlipStatus,
  RewardPenaltyType,
};
