'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Award, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  REWARD_PENALTY_DISPLAY_STATUS_LABELS,
  REWARD_PENALTY_TYPE_LABELS,
  getRewardPenaltyHandlingLabel,
  isRewardPenaltyBonusType,
  type RewardPenaltyHandling,
  type RewardPenaltySlipListItem,
  type RewardPenaltyType,
} from '@nexus/shared';
import { EmptyState } from '@/components/shared/empty-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { useRewardPenaltySlips } from './api';
import {
  REWARD_PENALTY_DISPLAY_STATUS_TONES,
  REWARD_PENALTY_TYPE_TONES,
  formatOccurredDate,
  formatPayrollMonthLabel,
  formatRewardPenaltyVnd,
  getPayrollAdjustmentScope,
} from './helpers';

const PAGE_SIZE = 20;

export interface EmployeeRewardPenaltyTabProps {
  employeeId: string;
  isOwnProfile: boolean;
}

function getEmployeeLineView(
  item: RewardPenaltySlipListItem,
  employeeId: string,
): {
  amount: number;
  effectiveType: RewardPenaltyType;
  effectiveHandling: RewardPenaltyHandling;
} {
  if (item.scopeView === 'SELF') {
    return {
      amount: item.myLine.amount,
      effectiveType: item.myLine.effectiveType,
      effectiveHandling: item.myLine.effectiveHandling,
    };
  }
  const ownPreview = item.linesPreview.find((line) => line.employeeId === employeeId);
  if (ownPreview) {
    return {
      amount: ownPreview.amount,
      effectiveType: ownPreview.effectiveType,
      effectiveHandling: ownPreview.effectiveHandling,
    };
  }
  return {
    amount: item.totalAmount,
    effectiveType: item.type,
    effectiveHandling: item.handling,
  };
}

export function EmployeeRewardPenaltyTab({
  employeeId,
  isOwnProfile,
}: EmployeeRewardPenaltyTabProps) {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);

  const readScope = getPayrollAdjustmentScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.READ);
  const isSelfScope = readScope === 'SELF';
  const canRead =
    readScope === 'ALL' || readScope === 'BRANCH' || (readScope === 'SELF' && isOwnProfile);

  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [employeeId]);

  const slipsQuery = useRewardPenaltySlips(
    {
      employeeId: isSelfScope ? undefined : employeeId,
      page,
      pageSize: PAGE_SIZE,
    },
    canRead,
  );

  const slips = useMemo(() => slipsQuery.data?.items ?? [], [slipsQuery.data?.items]);
  const total = slipsQuery.data?.total ?? slips.length;
  const totalPages = slipsQuery.data?.totalPages ?? 0;
  const currentPage = slipsQuery.data?.page ?? page;

  if (!canRead) return null;

  return (
    <div className="space-y-4">
      {/* Danh sách phiếu của nhân viên */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-semibold text-ink">
            <Award className="size-4 text-ink-muted" aria-hidden="true" />
            {isSelfScope ? 'Thưởng phạt của tôi' : 'Danh sách phiếu thưởng phạt'}
            <span className="text-sm font-normal tabular-nums text-ink-muted">({total})</span>
          </h3>
        </div>

        {slipsQuery.isLoading ? (
          <Skeleton className="h-36 w-full rounded-card" />
        ) : slipsQuery.isError ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-800">
            <span>Không tải được danh sách phiếu thưởng phạt.</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void slipsQuery.refetch()}
            >
              Thử lại
            </Button>
          </div>
        ) : slips.length > 0 ? (
          <>
            <div className="overflow-x-auto rounded-card border border-border bg-card shadow-card">
              <table className="w-full min-w-max text-sm">
                <thead>
                  <tr className="border-b border-border bg-canvas/50 text-left text-xs text-ink-subtle">
                    <th className="px-3 py-2.5 font-medium">Mã phiếu</th>
                    <th className="px-3 py-2.5 font-medium">Ngày</th>
                    <th className="px-3 py-2.5 font-medium">Tháng</th>
                    <th className="px-3 py-2.5 font-medium">Loại</th>
                    <th className="px-3 py-2.5 font-medium">Lý do</th>
                    <th className="px-3 py-2.5 text-right font-medium">Số tiền</th>
                    <th className="px-3 py-2.5 font-medium">Cách xử lý</th>
                    <th className="px-3 py-2.5 font-medium">Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {slips.map((item) => {
                    const view = getEmployeeLineView(item, employeeId);
                    const isBonus = isRewardPenaltyBonusType(view.effectiveType);
                    const isWaived = view.effectiveHandling === 'WAIVED';
                    return (
                      <tr
                        key={item.id}
                        tabIndex={0}
                        onClick={() => router.push(`/dashboard/thuong-phat/${item.id}`)}
                        onKeyDown={(event) => {
                          if (event.key !== 'Enter' && event.key !== ' ') return;
                          event.preventDefault();
                          router.push(`/dashboard/thuong-phat/${item.id}`);
                        }}
                        className="cursor-pointer border-b border-border transition-colors last:border-0 hover:bg-canvas focus-visible:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-purple/40"
                      >
                        <td className="px-3 py-3 font-mono text-xs font-semibold text-ink">
                          {item.code}
                        </td>
                        <td className="px-3 py-3 tabular-nums text-ink">
                          {formatOccurredDate(item.occurredAt)}
                        </td>
                        <td className="px-3 py-3 tabular-nums text-ink-muted">
                          {formatPayrollMonthLabel(item.payrollMonth)}
                        </td>
                        <td className="px-3 py-3">
                          <Badge tone={REWARD_PENALTY_TYPE_TONES[view.effectiveType]}>
                            {REWARD_PENALTY_TYPE_LABELS[view.effectiveType]}
                          </Badge>
                        </td>
                        <td
                          className="max-w-[220px] truncate px-3 py-3 text-ink"
                          title={item.reason}
                        >
                          {item.reason}
                        </td>
                        <td
                          className={cn(
                            'px-3 py-3 text-right font-semibold tabular-nums',
                            isWaived
                              ? 'text-ink-muted line-through'
                              : isBonus
                                ? 'text-emerald-700'
                                : 'text-rose-700',
                          )}
                        >
                          {formatRewardPenaltyVnd(view.amount, {
                            signedType: view.effectiveType,
                          })}
                        </td>
                        <td className="px-3 py-3 text-ink-muted">
                          {getRewardPenaltyHandlingLabel(
                            view.effectiveHandling,
                            view.effectiveType,
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <Badge tone={REWARD_PENALTY_DISPLAY_STATUS_TONES[item.displayStatus]}>
                            {REWARD_PENALTY_DISPLAY_STATUS_LABELS[item.displayStatus]}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink-muted">
                <span className="tabular-nums">
                  Trang {currentPage} / {totalPages} · Tổng {total} phiếu
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={currentPage <= 1 || slipsQuery.isFetching}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="size-3.5" /> Trước
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={currentPage >= totalPages || slipsQuery.isFetching}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Sau <ChevronRight className="size-3.5" />
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <EmptyState
            title="Chưa có phiếu thưởng phạt"
            className="rounded-card border border-border bg-card"
          />
        )}
      </section>
    </div>
  );
}
