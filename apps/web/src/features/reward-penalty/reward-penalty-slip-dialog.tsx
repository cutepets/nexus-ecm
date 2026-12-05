'use client';

import { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import {
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  type RewardPenaltySlipDetailResponse,
} from '@nexus/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthStore } from '@/stores/auth-store';
import { isForbiddenError, useRewardPenaltySlip } from './api';
import { getPayrollAdjustmentScope } from './helpers';
import { RewardPenaltySlipForm } from './reward-penalty-slip-form';

export interface RewardPenaltySlipDialogProps {
  open: boolean;
  mode: 'create' | 'edit';
  editSlipId?: string | null;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (
    slip: RewardPenaltySlipDetailResponse,
    action: 'draft' | 'submit',
  ) => void;
}

export function RewardPenaltySlipDialog({
  open,
  mode,
  editSlipId,
  onOpenChange,
  onSuccess,
}: RewardPenaltySlipDialogProps) {
  const user = useAuthStore((state) => state.user);
  const hasPermission = useAuthStore((state) => state.hasPermission);

  const readScope = getPayrollAdjustmentScope(
    user,
    PAYROLL_ADJUSTMENT_PERMISSIONS.READ,
  );
  const isSelfScope = readScope === 'SELF';
  const canCreate =
    hasPermission(PAYROLL_ADJUSTMENT_PERMISSIONS.CREATE) && !isSelfScope;
  const canEdit =
    (hasPermission(PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE) ||
      hasPermission(PAYROLL_ADJUSTMENT_PERMISSIONS.CREATE)) &&
    !isSelfScope;

  const isEditMode = mode === 'edit' && Boolean(editSlipId);
  const allowed = isEditMode ? canEdit : canCreate;

  const detailQuery = useRewardPenaltySlip(
    editSlipId ?? '',
    open && isEditMode && allowed,
  );
  const slip = detailQuery.data;

  const [isDirty, setIsDirty] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  useEffect(() => {
    if (!open) {
      setIsDirty(false);
      setConfirmDiscardOpen(false);
    }
  }, [open, mode, editSlipId]);

  const requestClose = () => {
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onOpenChange(false);
  };

  const handleConfirmDiscard = () => {
    setConfirmDiscardOpen(false);
    setIsDirty(false);
    onOpenChange(false);
  };

  const title = isEditMode
    ? slip
      ? `Sửa phiếu ${slip.code}`
      : 'Sửa phiếu thưởng phạt'
    : 'Lập phiếu thưởng phạt';

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            requestClose();
          } else {
            onOpenChange(true);
          }
        }}
      >
        <DialogContent
          className="flex max-h-[90dvh] w-[calc(100vw-2rem)] max-w-4xl flex-col overflow-hidden p-0"
          onEscapeKeyDown={(event) => {
            if (isDirty) {
              event.preventDefault();
              setConfirmDiscardOpen(true);
            }
          }}
          onPointerDownOutside={(event) => {
            if (isDirty) {
              event.preventDefault();
              setConfirmDiscardOpen(true);
            }
          }}
        >
          <div className="shrink-0 border-b border-border px-6 py-4 pr-14">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className="sr-only">
              {isEditMode
                ? 'Cửa sổ chỉnh sửa phiếu thưởng phạt đang ở trạng thái nháp.'
                : 'Cửa sổ lập phiếu thưởng phạt mới cho một hoặc nhiều nhân viên.'}
            </DialogDescription>
          </div>

          <div className="flex-1 overflow-y-auto overscroll-contain px-6 pt-5 pb-0">
            {!allowed ? (
              <div className="flex items-center gap-3 rounded-card border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900">
                <ShieldAlert className="size-5 shrink-0" />
                <span>Bạn không có quyền lập hoặc sửa phiếu thưởng phạt.</span>
              </div>
            ) : isEditMode ? (
              detailQuery.isLoading ? (
                <div className="space-y-3">
                  <Skeleton className="h-5 w-48" />
                  <Skeleton className="h-28 w-full" />
                  <Skeleton className="h-36 w-full" />
                </div>
              ) : detailQuery.isError ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-800">
                  <span>
                    {isForbiddenError(detailQuery.error)
                      ? 'Bạn không có quyền sửa phiếu thưởng phạt này.'
                      : 'Không tải được dữ liệu phiếu để sửa.'}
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
              ) : !slip || slip.scopeView !== 'FULL' ? (
                <div className="rounded-card border border-border bg-canvas/50 p-6 text-sm text-ink-muted">
                  Không tìm thấy phiếu thưởng phạt để sửa.
                </div>
              ) : slip.status !== 'DRAFT' ? (
                <div className="flex items-center gap-3 rounded-card border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900">
                  <ShieldAlert className="size-5 shrink-0" />
                  <span>Chỉ có thể sửa phiếu ở trạng thái Nháp.</span>
                </div>
              ) : (
                <RewardPenaltySlipForm
                  key={`edit-${slip.id}-${slip.updatedAt}`}
                  mode="edit"
                  initialSlip={slip}
                  inDialog
                  onDirtyChange={setIsDirty}
                  onCancel={requestClose}
                  onSuccess={(saved, action) => {
                    setIsDirty(false);
                    onSuccess?.(saved, action);
                  }}
                />
              )
            ) : (
              <RewardPenaltySlipForm
                key="create-slip"
                mode="create"
                inDialog
                onDirtyChange={setIsDirty}
                onCancel={requestClose}
                onSuccess={(saved, action) => {
                  setIsDirty(false);
                  onSuccess?.(saved, action);
                }}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmDiscardOpen} onOpenChange={setConfirmDiscardOpen}>
        <DialogContent className="max-w-md p-6">
          <DialogTitle className="text-lg">Bỏ thay đổi chưa lưu?</DialogTitle>
          <DialogDescription className="mt-2 text-sm text-ink-muted">
            Bạn đang có thông tin chưa được lưu trên phiếu thưởng phạt. Nếu đóng cửa
            sổ lúc này, các thay đổi sẽ bị mất.
          </DialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              title="Tiếp tục chỉnh sửa"
              aria-label="Tiếp tục chỉnh sửa"
              onClick={() => setConfirmDiscardOpen(false)}
            >
              Tiếp tục sửa
            </Button>
            <Button
              type="button"
              variant="danger"
              title="Bỏ thay đổi và đóng"
              aria-label="Bỏ thay đổi và đóng"
              onClick={handleConfirmDiscard}
            >
              Bỏ thay đổi
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
