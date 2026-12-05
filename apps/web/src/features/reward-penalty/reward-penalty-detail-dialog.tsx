'use client';

import { ShieldAlert } from 'lucide-react';
import { PAYROLL_ADJUSTMENT_PERMISSIONS } from '@nexus/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthStore } from '@/stores/auth-store';
import {
  isForbiddenError,
  isNotFoundError,
  useRewardPenaltySlip,
} from './api';
import { RewardPenaltyDetailView } from './reward-penalty-detail-view';

export interface RewardPenaltyDetailDialogProps {
  slipId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEditSlip?: (slipId: string) => void;
}

export function RewardPenaltyDetailDialog({
  slipId,
  open,
  onOpenChange,
  onEditSlip,
}: RewardPenaltyDetailDialogProps) {
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canRead = hasPermission(PAYROLL_ADJUSTMENT_PERMISSIONS.READ);

  const detailQuery = useRewardPenaltySlip(
    slipId ?? '',
    open && canRead && Boolean(slipId),
  );
  const slip = detailQuery.data;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] w-[calc(100vw-2rem)] max-w-4xl flex-col overflow-hidden p-0">
        <div className="shrink-0 border-b border-border px-6 py-4 pr-14">
          <DialogTitle>
            {slip ? `Phiếu ${slip.code}` : 'Chi tiết phiếu thưởng phạt'}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Xem đầy đủ thông tin, danh sách nhân viên, ảnh đính kèm và lịch sử trạng
            thái của phiếu thưởng phạt.
          </DialogDescription>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-5">
          {!canRead ? (
            <div className="flex items-center gap-3 rounded-card border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900">
              <ShieldAlert className="size-5 shrink-0" />
              <span>Bạn chưa được cấp quyền xem phiếu thưởng phạt.</span>
            </div>
          ) : detailQuery.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-4 w-80" />
              <Skeleton className="h-28 w-full" />
              <Skeleton className="h-36 w-full" />
            </div>
          ) : detailQuery.isError || !slip ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-800">
              <span>
                {isForbiddenError(detailQuery.error)
                  ? 'Bạn không có quyền xem phiếu thưởng phạt này.'
                  : isNotFoundError(detailQuery.error) || !slip
                    ? 'Không tìm thấy phiếu thưởng phạt.'
                    : 'Không tải được chi tiết phiếu thưởng phạt.'}
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void detailQuery.refetch()}
              >
                Thử lại
              </Button>
            </div>
          ) : (
            <RewardPenaltyDetailView
              slip={slip}
              inDialog
              onEdit={onEditSlip ? () => onEditSlip(slip.id) : undefined}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
