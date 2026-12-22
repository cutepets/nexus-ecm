import type { LeaveBalance, LeaveType } from './api';

export interface LeaveQuotaView {
  remaining: number | null;
  allocated: number | null;
  /** Chữ thay cho con số khi loại phép có hạn mức nhưng chưa có số dư để hiện. */
  missingText: string | null;
}

/** Chỉ trả số dư thật; không lấy hạn mức mặc định của loại phép thay thế. */
export function getLeaveQuotaView(
  type: Pick<LeaveType, 'defaultQuota'> | undefined,
  balance: Pick<LeaveBalance, 'remaining' | 'allocated'> | undefined,
  isLoading: boolean,
): LeaveQuotaView {
  if (!type || type.defaultQuota <= 0) {
    return { remaining: null, allocated: null, missingText: null };
  }
  if (!balance) {
    return {
      remaining: null,
      allocated: null,
      missingText: isLoading ? 'đang tải số dư' : 'chưa có số dư',
    };
  }
  return { remaining: balance.remaining, allocated: balance.allocated, missingText: null };
}
