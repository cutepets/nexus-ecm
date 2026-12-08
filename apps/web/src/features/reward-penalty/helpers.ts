import {
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  REWARD_PENALTY_DISPLAY_STATUSES,
  REWARD_PENALTY_DISPLAY_STATUS_LABELS,
  REWARD_PENALTY_HANDLINGS,
  REWARD_PENALTY_SETTLEMENT_STATUS_LABELS,
  REWARD_PENALTY_TYPES,
  REWARD_PENALTY_TYPE_LABELS,
  REWARD_PENALTY_UPLOAD_LIMITS,
  computeRewardPenaltyDisplayStatus,
  getRewardPenaltyHandlingLabel,
  isRewardPenaltyBonusType,
  type AuthUser,
  type RewardPenaltyAuditAction,
  type RewardPenaltyDisplayStatus,
  type RewardPenaltyHandling,
  type RewardPenaltySlipListItem,
  type RewardPenaltySlipStatus,
  type RewardPenaltyType,
} from '@nexus/shared';
import type { BadgeProps } from '@/components/ui/badge';
import { formatVnDate, formatVnDateTime, formatVnTime, vnTodayIso } from '@/lib/vn-time';

export type BadgeTone = NonNullable<BadgeProps['tone']>;

export type PayrollAdjustmentScope = 'ALL' | 'BRANCH' | 'SELF' | 'NONE';

export {
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  REWARD_PENALTY_DISPLAY_STATUSES,
  REWARD_PENALTY_DISPLAY_STATUS_LABELS,
  REWARD_PENALTY_HANDLINGS,
  REWARD_PENALTY_SETTLEMENT_STATUS_LABELS,
  REWARD_PENALTY_TYPES,
  REWARD_PENALTY_TYPE_LABELS,
  REWARD_PENALTY_UPLOAD_LIMITS,
  computeRewardPenaltyDisplayStatus,
  getRewardPenaltyHandlingLabel,
  isRewardPenaltyBonusType,
};

export const REWARD_PENALTY_HANDLING_FILTER_LABELS: Record<RewardPenaltyHandling, string> = {
  PAYROLL_ADJUSTMENT: 'Qua lương (Cộng/Trừ)',
  CASH_SETTLEMENT: 'Tiền mặt (Thu/Chi)',
  WAIVED: 'Bỏ qua/miễn',
};

export const REWARD_PENALTY_TYPE_TONES: Record<RewardPenaltyType, BadgeTone> = {
  POINT_BONUS: 'mint',
  OTHER_BONUS: 'cyan',
  WORK_PENALTY: 'amber',
  DAMAGE_SHIP_COMPENSATION: 'red',
  OTHER_DEDUCTION: 'pink',
};

export const REWARD_PENALTY_DISPLAY_STATUS_TONES: Record<RewardPenaltyDisplayStatus, BadgeTone> = {
  DRAFT: 'neutral',
  PENDING_REVIEW: 'amber',
  APPROVED: 'cyan',
  PENDING_COLLECTION: 'purple',
  SETTLED: 'mint',
  CANCELED: 'red',
};

export const REWARD_PENALTY_SLIP_STATUS_LABELS: Record<RewardPenaltySlipStatus, string> = {
  DRAFT: 'Nháp',
  PENDING_REVIEW: 'Chờ kiểm tra',
  APPROVED: 'Đã duyệt',
  CANCELED: 'Hủy',
};

export const REWARD_PENALTY_AUDIT_ACTION_LABELS: Record<RewardPenaltyAuditAction, string> = {
  CREATED: 'Lập phiếu',
  UPDATED: 'Cập nhật phiếu',
  SUBMITTED: 'Gửi kiểm tra',
  RETURNED: 'Trả về nháp',
  APPROVED: 'Duyệt phiếu',
  CANCELED: 'Hủy phiếu',
  LINE_SETTLED: 'Xác nhận thu/chi',
};

const vndFormatter = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 0,
});

const vndDecimalFormatter = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 2,
});

export function formatRewardPenaltyVnd(
  value: number | string | null | undefined,
  options?: { signedType?: RewardPenaltyType },
): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return '0đ';
  const abs = Math.abs(num);
  const formatted = Number.isInteger(abs)
    ? vndFormatter.format(abs)
    : vndDecimalFormatter.format(abs);
  if (options?.signedType) {
    const sign = isRewardPenaltyBonusType(options.signedType) ? '+' : '-';
    return `${sign}${formatted}đ`;
  }
  return `${num < 0 ? '-' : ''}${formatted}đ`;
}

export function vnCurrentPayrollMonth(date = new Date()): string {
  return vnTodayIso(date).slice(0, 7);
}

export function shiftPayrollMonth(ym: string, deltaMonths: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return vnCurrentPayrollMonth();
  const year = Number(match[1]);
  const month = Number(match[2]);
  const d = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function formatPayrollMonthLabel(ym: string | null | undefined): string {
  if (!ym) return '—';
  const match = /^(\d{4})-(\d{2})$/.exec(ym.trim());
  if (!match) return ym;
  return `${match[2]}/${match[1]}`;
}

export function formatPayrollMonthFullLabel(ym: string | null | undefined): string {
  if (!ym) return '';
  const match = /^(\d{4})-(\d{2})$/.exec(ym.trim());
  if (!match) return ym;
  return `Tháng ${match[2]} năm ${match[1]}`;
}

export function formatOccurredDate(iso: string | null | undefined): string {
  return formatVnDate(iso) || '—';
}

export function formatOccurredTime(iso: string | null | undefined): string {
  return formatVnTime(iso, { seconds: false }) || '—';
}

export function formatTimestampVn(iso: string | null | undefined): string {
  return formatVnDateTime(iso) || '—';
}

export function vnDateInputFromIso(iso?: string | Date | null): string {
  if (!iso) return vnTodayIso();
  const parsed = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(parsed.getTime())) return vnTodayIso();
  return vnTodayIso(parsed);
}

export function vnTimeInputFromIso(iso?: string | Date | null): string {
  const formatted = formatVnTime(iso ?? new Date(), { seconds: false });
  return /^\d{2}:\d{2}$/.test(formatted) ? formatted : '09:00';
}

export function buildVnIsoDateTime(date: string, time: string): string | null {
  const cleanDate = date.trim();
  const cleanTime = time.trim() || '00:00';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return null;
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(cleanTime)) return null;
  const fullTime = cleanTime.length === 5 ? `${cleanTime}:00` : cleanTime;
  const iso = `${cleanDate}T${fullTime}+07:00`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : iso;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

export function getPayrollAdjustmentScope(
  user: AuthUser | null,
  permission: string,
): PayrollAdjustmentScope {
  if (!user) return 'NONE';
  if (user.isSuperAdmin || user.roles.some((role) => role.toLowerCase() === 'admin')) {
    return 'ALL';
  }
  return (
    user.permissionScopes?.[permission] ?? (user.permissions.includes(permission) ? 'ALL' : 'NONE')
  );
}

export function getEffectiveSlipType(item: RewardPenaltySlipListItem): RewardPenaltyType {
  return item.scopeView === 'SELF' ? item.myLine.effectiveType : item.type;
}

export function getEffectiveSlipHandling(item: RewardPenaltySlipListItem): RewardPenaltyHandling {
  return item.scopeView === 'SELF' ? item.myLine.effectiveHandling : item.handling;
}

export function getVisibleSlipAmount(item: RewardPenaltySlipListItem): number {
  return item.scopeView === 'SELF' ? item.myLine.amount : item.totalAmount;
}
