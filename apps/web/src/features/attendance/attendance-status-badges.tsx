'use client';

import { StatusBadge } from '@/components/shared/status-badge';
import { Badge } from '@/components/ui/badge';

export type AttendanceStatusFlag = 'WRONG_SHIFT' | 'FORGOT_CHECKOUT';

export const ATTENDANCE_STATUS_FILTER_OPTIONS = [
  { value: 'PRESENT', label: 'Có mặt' },
  { value: 'LATE', label: 'Đi muộn' },
  { value: 'WRONG_SHIFT', label: 'Sai ca' },
  { value: 'FORGOT_CHECKOUT', label: 'Quên checkout' },
  { value: 'NOT_ARRIVED', label: 'Chưa đến' },
  { value: 'ABSENT', label: 'Vắng mặt' },
  { value: 'LEAVE', label: 'Nghỉ phép' },
  { value: 'PERMIT', label: 'Nghỉ có phép' },
] as const;

export interface AttendanceStatusBadgesProps {
  status?: string | null;
  isWrongShift?: boolean;
  isForgotCheckout?: boolean;
  isRootedDevice?: boolean;
  statusFlags?: readonly AttendanceStatusFlag[] | null;
  className?: string;
}

/**
 * Renders the primary attendance status badge together with any backend-computed
 * exception status badges (`Sai ca`, `Quên checkout`, `Cảnh báo Root`), including
 * when multiple flags occur simultaneously.
 */
export function AttendanceStatusBadges({
  status,
  isWrongShift,
  isForgotCheckout,
  isRootedDevice,
  statusFlags,
  className,
}: AttendanceStatusBadgesProps) {
  const showWrongShift = Boolean(isWrongShift || statusFlags?.includes('WRONG_SHIFT'));
  const showForgotCheckout = Boolean(isForgotCheckout || statusFlags?.includes('FORGOT_CHECKOUT'));

  return (
    <span className={className ?? 'inline-flex flex-wrap items-center gap-1'}>
      {status ? (
        status === 'NOT_ARRIVED' ? (
          <Badge tone="neutral">Chưa đến</Badge>
        ) : (
          <StatusBadge status={status} />
        )
      ) : null}
      {showWrongShift ? <StatusBadge status="WRONG_SHIFT" /> : null}
      {showForgotCheckout ? <StatusBadge status="FORGOT_CHECKOUT" /> : null}
      {isRootedDevice ? <Badge tone="amber">Cảnh báo Root</Badge> : null}
    </span>
  );
}
