import type { Prisma } from '@nexus/database';
import type { PayslipStatus } from './payslip-engine.types';

export interface PreviousPayslipCarryoverSource {
  status: PayslipStatus;
  netPay: number | Prisma.Decimal;
  paidAmount?: number | Prisma.Decimal | null;
}

/**
 * Computes signed carry-over balance (`Nợ/Dư kỳ trước`) from month M-1 to month M
 * from the employee's perspective (same sign direction as `netPay`):
 * - `< 0`: Nợ kỳ trước (reduces month M `netPay` and adds `|val|` to `totalDeductions`)
 * - `> 0`: Dư kỳ trước (unpaid/underpaid credit from M-1 -> increases month M `netPay`)
 * - `0`: No carry-over
 *
 * Rules:
 * - No previous payslip or `status` in `DRAFT | PENDING_CONFIRM | CONFIRMED | NOT_PAID` -> `0`
 *   (`PENDING_CONFIRM` and `CONFIRMED` are normal pre-payout states, never company debt or carry-over)
 * - `status === 'DEBT'` -> `prev.netPay - effectivePaidAmount`, where
 *   `effectivePaidAmount = prev.paidAmount !== null && prev.paidAmount !== undefined ? prev.paidAmount : 0`
 *   (covers negative netPay with paidAmount=0 -> carries negative debt; partial payment 0 < paid < net -> carries positive remaining credit; unpaid positive net -> carries full positive credit).
 * - `status === 'PAID'` -> `prev.netPay - effectivePaidAmount`, where
 *   `effectivePaidAmount = prev.paidAmount !== null && prev.paidAmount !== undefined ? prev.paidAmount : Math.max(0, prev.netPay)`
 *   (explicitly preserves `paidAmount === 0` so full positive `netPay` carries forward).
 */
export function computePreviousPeriodCarryover(
  prev: PreviousPayslipCarryoverSource | null | undefined,
): number {
  if (
    !prev ||
    prev.status === 'DRAFT' ||
    prev.status === 'PENDING_CONFIRM' ||
    prev.status === 'CONFIRMED' ||
    prev.status === 'NOT_PAID'
  ) {
    return 0;
  }

  const netPay = Number(prev.netPay);
  if (!Number.isFinite(netPay)) {
    return 0;
  }

  if (prev.status === 'DEBT') {
    const hasPaidAmount =
      prev.paidAmount !== null && prev.paidAmount !== undefined;
    const effectivePaidAmount = hasPaidAmount ? Number(prev.paidAmount) : 0;
    if (!Number.isFinite(effectivePaidAmount)) {
      return 0;
    }
    return normalizeSignedAmount(netPay - effectivePaidAmount);
  }

  if (prev.status === 'PAID') {
    const hasPaidAmount =
      prev.paidAmount !== null && prev.paidAmount !== undefined;
    const effectivePaidAmount = hasPaidAmount
      ? Number(prev.paidAmount)
      : Math.max(0, netPay);
    if (!Number.isFinite(effectivePaidAmount)) {
      return 0;
    }
    return normalizeSignedAmount(netPay - effectivePaidAmount);
  }

  return 0;
}

export function normalizeSignedAmount(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

export function buildCarryoverAutoReason(
  carriedBalance: number,
  previousMonth: string,
): string {
  if (carriedBalance < 0) {
    return `Nợ kỳ trước mang sang từ phiếu lương tháng ${previousMonth}`;
  }
  return `Dư kỳ trước chưa thanh toán mang sang từ phiếu lương tháng ${previousMonth}`;
}

/**
 * Deterministic VND formatter with dot thousand separators (e.g. `-272.000đ`, `1.250.000đ`)
 * without relying on runtime ICU locale data.
 */
export function formatVndAmount(amount: number): string {
  const num = Number(amount);
  const rounded = Number.isFinite(num) ? Math.round(num) : 0;
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${abs}đ`;
}
