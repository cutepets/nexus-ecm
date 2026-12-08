'use client';

import { useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  History,
  Loader2,
  Pencil,
  RotateCcw,
  Send,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  REWARD_PENALTY_DISPLAY_STATUS_LABELS,
  REWARD_PENALTY_SETTLEMENT_STATUS_LABELS,
  REWARD_PENALTY_TYPE_LABELS,
  getRewardPenaltyHandlingLabel,
  isRewardPenaltyBonusType,
  type RewardPenaltyLineItem,
  type RewardPenaltySlipDetailResponse,
} from '@nexus/shared';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { TimeInput } from '@/components/ui/time-input';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import {
  getRewardPenaltyErrorMessage,
  useApproveRewardPenaltySlip,
  useCancelRewardPenaltySlip,
  useMarkRewardPenaltyLineCollected,
  useReturnRewardPenaltySlip,
  useSubmitRewardPenaltySlip,
} from './api';
import {
  REWARD_PENALTY_AUDIT_ACTION_LABELS,
  REWARD_PENALTY_DISPLAY_STATUS_TONES,
  REWARD_PENALTY_SLIP_STATUS_LABELS,
  REWARD_PENALTY_TYPE_TONES,
  buildVnIsoDateTime,
  formatFileSize,
  formatOccurredDate,
  formatOccurredTime,
  formatPayrollMonthFullLabel,
  formatRewardPenaltyVnd,
  formatTimestampVn,
  getPayrollAdjustmentScope,
  vnDateInputFromIso,
  vnTimeInputFromIso,
} from './helpers';

type ActionDialogKind = 'return' | 'approve' | 'cancel' | null;

export interface RewardPenaltyDetailViewProps {
  slip: RewardPenaltySlipDetailResponse;
  inDialog?: boolean;
  onEdit?: () => void;
}

export function RewardPenaltyDetailView({
  slip,
  inDialog = false,
  onEdit,
}: RewardPenaltyDetailViewProps) {
  const user = useAuthStore((state) => state.user);
  const hasPermission = useAuthStore((state) => state.hasPermission);

  const readScope = getPayrollAdjustmentScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.READ);
  const isSelfView = slip.scopeView === 'SELF' || readScope === 'SELF';
  const isAdmin = Boolean(
    user?.isSuperAdmin || user?.roles.some((role) => role.toLowerCase() === 'admin'),
  );

  const canCreate = !isSelfView && hasPermission(PAYROLL_ADJUSTMENT_PERMISSIONS.CREATE);
  const canUpdate = !isSelfView && hasPermission(PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE);
  const canReview = !isSelfView && hasPermission(PAYROLL_ADJUSTMENT_PERMISSIONS.REVIEW);
  const canApprove = !isSelfView && hasPermission(PAYROLL_ADJUSTMENT_PERMISSIONS.APPROVE);
  const approveScope = getPayrollAdjustmentScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.APPROVE);
  const canCollect = !isSelfView && hasPermission(PAYROLL_ADJUSTMENT_PERMISSIONS.COLLECT);

  const hasSettledLine = slip.lines.some((line) => line.settlementStatus === 'SETTLED');

  const showEditButton = slip.status === 'DRAFT' && canUpdate;
  const showSubmitButton = slip.status === 'DRAFT' && (canCreate || canUpdate);
  const showReturnButton = slip.status === 'PENDING_REVIEW' && canReview;
  const showApproveButton = slip.status === 'PENDING_REVIEW' && canApprove;
  const showCancelDraftOrPending =
    (slip.status === 'DRAFT' || slip.status === 'PENDING_REVIEW') &&
    (canCreate || canApprove);
  const showCancelApproved =
    slip.status === 'APPROVED' &&
    isAdmin &&
    approveScope === 'ALL' &&
    !hasSettledLine;
  const canMarkAnyLineCollected =
    slip.status === 'APPROVED' && (canCollect || canApprove);

  const submitMutation = useSubmitRewardPenaltySlip();
  const returnMutation = useReturnRewardPenaltySlip();
  const approveMutation = useApproveRewardPenaltySlip();
  const cancelMutation = useCancelRewardPenaltySlip();
  const collectMutation = useMarkRewardPenaltyLineCollected();

  const actionLockRef = useRef(false);
  const [activeDialog, setActiveDialog] = useState<ActionDialogKind>(null);
  const [dialogText, setDialogText] = useState('');
  const [dialogError, setDialogError] = useState<string | null>(null);

  const [collectLine, setCollectLine] = useState<RewardPenaltyLineItem | null>(null);
  const [collectDate, setCollectDate] = useState(() => vnDateInputFromIso());
  const [collectTime, setCollectTime] = useState(() => vnTimeInputFromIso());
  const [collectNote, setCollectNote] = useState('');
  const [collectError, setCollectError] = useState<string | null>(null);

  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const isMutating =
    submitMutation.isPending ||
    returnMutation.isPending ||
    approveMutation.isPending ||
    cancelMutation.isPending ||
    collectMutation.isPending;

  const openActionDialog = (kind: Exclude<ActionDialogKind, null>) => {
    setDialogText('');
    setDialogError(null);
    setActiveDialog(kind);
  };

  const openCollectDialog = (line: RewardPenaltyLineItem) => {
    setCollectLine(line);
    setCollectDate(vnDateInputFromIso());
    setCollectTime(vnTimeInputFromIso());
    setCollectNote('');
    setCollectError(null);
  };

  const handleSubmitForReview = async () => {
    if (actionLockRef.current || isMutating) return;
    actionLockRef.current = true;
    try {
      await submitMutation.mutateAsync({ id: slip.id });
    } catch {
      // Error toast is already handled by mutation hook.
    } finally {
      actionLockRef.current = false;
    }
  };

  const handleConfirmActionDialog = async () => {
    if (!activeDialog || actionLockRef.current || isMutating) return;
    const trimmed = dialogText.trim();

    if (activeDialog === 'return' && trimmed.length < 3) {
      setDialogError('Vui lòng nhập lý do trả về nháp (tối thiểu 3 ký tự).');
      return;
    }
    if (activeDialog === 'cancel' && slip.status === 'APPROVED' && trimmed.length < 3) {
      setDialogError('Hủy phiếu đã duyệt bắt buộc nhập lý do (tối thiểu 3 ký tự).');
      return;
    }

    actionLockRef.current = true;
    setDialogError(null);
    try {
      if (activeDialog === 'return') {
        await returnMutation.mutateAsync({ id: slip.id, payload: { reason: trimmed } });
      } else if (activeDialog === 'approve') {
        await approveMutation.mutateAsync({
          id: slip.id,
          payload: trimmed ? { note: trimmed } : undefined,
        });
      } else if (activeDialog === 'cancel') {
        await cancelMutation.mutateAsync({
          id: slip.id,
          payload: trimmed ? { reason: trimmed } : undefined,
        });
      }
      setActiveDialog(null);
    } catch (error) {
      setDialogError(getRewardPenaltyErrorMessage(error, 'Không thể thực hiện thao tác.'));
    } finally {
      actionLockRef.current = false;
    }
  };

  const handleConfirmCollect = async () => {
    if (!collectLine || actionLockRef.current || isMutating) return;
    const collectedAt = collectDate ? buildVnIsoDateTime(collectDate, collectTime) : undefined;
    if (collectDate && !collectedAt) {
      setCollectError('Ngày giờ thu/chi không hợp lệ.');
      return;
    }

    actionLockRef.current = true;
    setCollectError(null);
    try {
      await collectMutation.mutateAsync({
        id: slip.id,
        lineId: collectLine.id,
        payload: {
          ...(collectedAt ? { collectedAt } : {}),
          ...(collectNote.trim() ? { note: collectNote.trim() } : {}),
        },
      });
      setCollectLine(null);
    } catch (error) {
      const msg = getRewardPenaltyErrorMessage(error, 'Không thể xác nhận thu/chi.');
      setCollectError(msg);
      toast.error(msg);
    } finally {
      actionLockRef.current = false;
    }
  };

  const currentLightboxItem =
    lightboxIndex !== null ? slip.attachments[lightboxIndex] ?? null : null;

  const isCancelReasonRequired = slip.status === 'APPROVED';

  const actionButtons = (
    <div className="flex flex-wrap items-center gap-2">
      {showEditButton ? (
        onEdit ? (
          <Button type="button" variant="secondary" size={inDialog ? 'sm' : 'md'} onClick={onEdit}>
            <Pencil className="size-4" /> Sửa
          </Button>
        ) : (
          <Button variant="secondary" asChild>
            <Link href={`/dashboard/thuong-phat?editId=${encodeURIComponent(slip.id)}`}>
              <Pencil className="size-4" /> Sửa
            </Link>
          </Button>
        )
      ) : null}

      {showSubmitButton ? (
        <Button
          type="button"
          size={inDialog ? 'sm' : 'md'}
          disabled={isMutating}
          onClick={() => void handleSubmitForReview()}
        >
          {submitMutation.isPending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Send className="size-4" />
          )}
          Gửi kiểm tra
        </Button>
      ) : null}

      {showReturnButton ? (
        <Button
          type="button"
          variant="secondary"
          size={inDialog ? 'sm' : 'md'}
          disabled={isMutating}
          title="Trả phiếu về nháp"
          aria-label="Trả phiếu về nháp"
          onClick={() => openActionDialog('return')}
        >
          <RotateCcw className="size-4" /> Trả về
        </Button>
      ) : null}

      {showApproveButton ? (
        <Button
          type="button"
          size={inDialog ? 'sm' : 'md'}
          disabled={isMutating}
          onClick={() => openActionDialog('approve')}
        >
          <CheckCircle2 className="size-4" /> Duyệt
        </Button>
      ) : null}

      {showCancelDraftOrPending ? (
        <Button
          type="button"
          variant="danger"
          size={inDialog ? 'sm' : 'md'}
          disabled={isMutating}
          onClick={() => openActionDialog('cancel')}
        >
          <Ban className="size-4" /> Hủy phiếu
        </Button>
      ) : null}

      {showCancelApproved ? (
        <Button
          type="button"
          variant="danger"
          size={inDialog ? 'sm' : 'md'}
          disabled={isMutating}
          title="Hủy phiếu đã duyệt"
          aria-label="Hủy phiếu đã duyệt"
          onClick={() => openActionDialog('cancel')}
        >
          <Ban className="size-4" /> Hủy phiếu
        </Button>
      ) : null}

      {!inDialog ? (
        <Button variant="secondary" asChild>
          <Link href="/dashboard/thuong-phat">
            <ArrowLeft className="size-4" /> Danh sách
          </Link>
        </Button>
      ) : null}
    </div>
  );

  const hasStatusActions =
    showEditButton ||
    showSubmitButton ||
    showReturnButton ||
    showApproveButton ||
    showCancelDraftOrPending ||
    showCancelApproved;

  return (
    <div className="space-y-5">
      {inDialog ? (
        hasStatusActions ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-canvas/50 px-4 py-3">
            <span className="text-xs font-medium text-ink-muted">Thao tác phiếu</span>
            {actionButtons}
          </div>
        ) : null
      ) : (
        <PageHeader title={`Phiếu ${slip.code}`} action={actionButtons} />
      )}

      {/* Cảnh báo / Lý do trả lại / Lý do hủy */}
      {slip.warnings && slip.warnings.length > 0 ? (
        <div className="space-y-1 rounded-card border border-amber-200 bg-amber-50/80 p-3.5 text-sm text-amber-900">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="size-4 shrink-0" />
            <span>Cảnh báo</span>
          </div>
          <ul className="list-disc pl-6 text-xs">
            {slip.warnings.map((warning) => (
              <li key={warning.employeeId}>{warning.message}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {slip.returnReason ? (
        <div className="rounded-card border border-amber-200 bg-amber-50/80 p-3.5 text-sm text-amber-900">
          <div className="font-medium">Lý do trả về nháp</div>
          <p className="mt-1 text-amber-950">{slip.returnReason}</p>
        </div>
      ) : null}

      {slip.cancelReason ? (
        <div className="rounded-card border border-red-200 bg-red-50/80 p-3.5 text-sm text-red-900">
          <div className="font-medium">Lý do hủy phiếu</div>
          <p className="mt-1 text-red-950">{slip.cancelReason}</p>
        </div>
      ) : null}

      {/* Thông tin chung */}
      <section className="space-y-4 rounded-card border border-border bg-card p-5 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={REWARD_PENALTY_TYPE_TONES[slip.type]}>
            {REWARD_PENALTY_TYPE_LABELS[slip.type]}
          </Badge>
          <Badge tone={REWARD_PENALTY_DISPLAY_STATUS_TONES[slip.displayStatus]}>
            {REWARD_PENALTY_DISPLAY_STATUS_LABELS[slip.displayStatus]}
          </Badge>
          {slip.displayStatus !== slip.status ? (
            <Badge tone="neutral">
              Duyệt: {REWARD_PENALTY_SLIP_STATUS_LABELS[slip.status]}
            </Badge>
          ) : null}
          <span className="text-sm text-ink-muted">
            {getRewardPenaltyHandlingLabel(slip.handling, slip.type)}
          </span>
        </div>

        <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs text-ink-subtle">Chi nhánh</dt>
            <dd className="mt-0.5 font-medium text-ink">{slip.branch.name}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-subtle">Ngày giờ phát sinh</dt>
            <dd className="mt-0.5 tabular-nums text-ink">
              {formatOccurredDate(slip.occurredAt)} · {formatOccurredTime(slip.occurredAt)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-ink-subtle">Tháng lương áp dụng</dt>
            <dd className="mt-0.5 tabular-nums font-medium text-ink">
              {formatPayrollMonthFullLabel(slip.payrollMonth) || '—'}
            </dd>
          </div>
          {!isSelfView && slip.scopeView === 'FULL' ? (
            <div>
              <dt className="text-xs text-ink-subtle">Tổng tiền ({slip.lineCount} NV)</dt>
              <dd
                className={cn(
                  'mt-0.5 tabular-nums text-base font-bold',
                  slip.handling === 'WAIVED'
                    ? 'text-ink-muted line-through'
                    : isRewardPenaltyBonusType(slip.type)
                      ? 'text-emerald-700'
                      : 'text-rose-700',
                )}
              >
                {formatRewardPenaltyVnd(slip.totalAmount, { signedType: slip.type })}
              </dd>
            </div>
          ) : (
            <div>
              <dt className="text-xs text-ink-subtle">Mã đơn hàng</dt>
              <dd className="mt-0.5 font-mono text-ink">{slip.orderCode || '—'}</dd>
            </div>
          )}

          {!isSelfView ? (
            <div>
              <dt className="text-xs text-ink-subtle">Mã đơn hàng</dt>
              <dd className="mt-0.5 font-mono text-ink">{slip.orderCode || '—'}</dd>
            </div>
          ) : null}
          <div>
            <dt className="text-xs text-ink-subtle">Người lập</dt>
            <dd className="mt-0.5 text-ink">
              <span className="font-medium">{slip.reportedBy.fullName}</span>
              <span className="block text-xs tabular-nums text-ink-subtle">
                {formatTimestampVn(slip.reportedAt)}
              </span>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-ink-subtle">Người kiểm tra</dt>
            <dd className="mt-0.5 text-ink">
              {slip.reviewer ? (
                <>
                  <span className="font-medium">{slip.reviewer.fullName}</span>
                  {slip.submittedAt ? (
                    <span className="block text-xs tabular-nums text-ink-subtle">
                      Gửi: {formatTimestampVn(slip.submittedAt)}
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="text-ink-subtle">—</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-ink-subtle">
              {slip.canceledAt ? 'Người hủy' : 'Người duyệt'}
            </dt>
            <dd className="mt-0.5 text-ink">
              {slip.canceledAt ? (
                <>
                  <span className="font-medium">
                    {slip.canceledBy?.fullName ?? '—'}
                  </span>
                  <span className="block text-xs tabular-nums text-ink-subtle">
                    {formatTimestampVn(slip.canceledAt)}
                  </span>
                </>
              ) : slip.approvedBy ? (
                <>
                  <span className="font-medium">{slip.approvedBy.fullName}</span>
                  {slip.approvedAt ? (
                    <span className="block text-xs tabular-nums text-ink-subtle">
                      {formatTimestampVn(slip.approvedAt)}
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="text-ink-subtle">—</span>
              )}
            </dd>
          </div>
        </dl>

        <div className="border-t border-border pt-3 text-sm">
          <div className="text-xs text-ink-subtle">Lý do</div>
          <p className="mt-1 whitespace-pre-wrap text-ink">{slip.reason}</p>
        </div>
      </section>

      {/* Bảng dòng nhân viên */}
      <section className="space-y-3 rounded-card border border-border bg-card p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-ink">
            {isSelfView ? 'Chi tiết của tôi' : 'Danh sách nhân viên'}
          </h2>
          {!isSelfView && slip.scopeView === 'FULL' ? (
            <Badge tone="neutral">{slip.lineCount} nhân viên</Badge>
          ) : null}
        </div>

        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-max text-sm">
            <thead>
              <tr className="border-b border-border bg-canvas/50 text-left text-xs text-ink-subtle">
                <th className="px-3 py-2.5 font-medium">Nhân viên</th>
                <th className="px-3 py-2.5 font-medium">Loại & xử lý</th>
                <th className="px-3 py-2.5 text-right font-medium">Số tiền</th>
                <th className="px-3 py-2.5 font-medium">Tất toán</th>
                <th className="px-3 py-2.5 font-medium">Ghi chú</th>
                {canMarkAnyLineCollected ? (
                  <th className="px-3 py-2.5 text-right font-medium">Thao tác</th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {slip.lines.map((line) => {
                const isBonus = isRewardPenaltyBonusType(line.effectiveType);
                const isWaived = line.effectiveHandling === 'WAIVED';
                const canMarkThisLine =
                  canMarkAnyLineCollected &&
                  line.effectiveHandling === 'CASH_SETTLEMENT' &&
                  line.settlementStatus === 'PENDING_COLLECTION';
                const collectLabel = isBonus ? 'Đã chi' : 'Đã thu';
                const collectTitle = isBonus
                  ? 'Đánh dấu đã chi tiền mặt'
                  : 'Đánh dấu đã thu tiền mặt';

                return (
                  <tr key={line.id} className="border-b border-border last:border-0">
                    <td className="px-3 py-3">
                      <div className="font-medium text-ink">
                        {line.employee.fullName}
                      </div>
                      <div className="text-xs text-ink-subtle">
                        {line.employee.employeeNo}
                      </div>
                    </td>

                    <td className="px-3 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={REWARD_PENALTY_TYPE_TONES[line.effectiveType]}>
                          {REWARD_PENALTY_TYPE_LABELS[line.effectiveType]}
                        </Badge>
                        <span className="text-xs text-ink-muted">
                          {getRewardPenaltyHandlingLabel(
                            line.effectiveHandling,
                            line.effectiveType,
                          )}
                        </span>
                      </div>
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
                      {formatRewardPenaltyVnd(line.amount, {
                        signedType: line.effectiveType,
                      })}
                    </td>

                    <td className="px-3 py-3">
                      <Badge
                        tone={
                          line.settlementStatus === 'SETTLED'
                            ? 'mint'
                            : line.settlementStatus === 'PENDING_COLLECTION'
                              ? 'purple'
                              : 'neutral'
                        }
                      >
                        {REWARD_PENALTY_SETTLEMENT_STATUS_LABELS[line.settlementStatus]}
                      </Badge>
                      {line.collectedAt ? (
                        <div className="mt-1 text-xs text-ink-subtle">
                          <span className="tabular-nums">
                            {formatTimestampVn(line.collectedAt)}
                          </span>
                          {line.collectedBy ? ` · ${line.collectedBy.fullName}` : ''}
                          {line.collectedNote ? ` · ${line.collectedNote}` : ''}
                        </div>
                      ) : null}
                    </td>

                    <td className="px-3 py-3 text-ink-muted">{line.note || '—'}</td>

                    {canMarkAnyLineCollected ? (
                      <td className="px-3 py-3 text-right">
                        {canMarkThisLine ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={isMutating}
                            title={collectTitle}
                            aria-label={collectTitle}
                            onClick={() => openCollectDialog(line)}
                          >
                            <Wallet className="size-3.5" /> {collectLabel}
                          </Button>
                        ) : (
                          <span className="text-xs text-ink-subtle">—</span>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Ảnh đính kèm */}
      <section className="space-y-3 rounded-card border border-border bg-card p-5 shadow-card">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-ink">
            Ảnh đính kèm ({slip.attachments.length})
          </h2>
        </div>

        {slip.attachments.length > 0 ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
            {slip.attachments.map((att, index) => (
              <button
                key={att.id}
                type="button"
                onClick={() => setLightboxIndex(index)}
                className="group overflow-hidden rounded-xl border border-border bg-canvas/40 text-left transition-shadow hover:shadow-card"
              >
                <div className="relative aspect-square w-full bg-canvas">
                  <Image
                    src={att.downloadUrl}
                    alt={att.fileName}
                    fill
                    unoptimized
                    sizes="180px"
                    className="object-cover transition-transform group-hover:scale-105"
                  />
                </div>
                <div className="flex items-center justify-between gap-1 px-2 py-1.5 text-[11px]">
                  <span className="truncate text-ink" title={att.fileName}>
                    {att.fileName}
                  </span>
                  <span className="shrink-0 text-ink-subtle">
                    {formatFileSize(att.sizeBytes)}
                  </span>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-ink-subtle">Không có ảnh đính kèm.</p>
        )}
      </section>

      {/* Lịch sử kiểm toán */}
      <section className="space-y-3 rounded-card border border-border bg-card p-5 shadow-card">
        <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
          <History className="size-4 text-ink-muted" /> Lịch sử trạng thái
        </h2>

        {slip.auditHistory.length > 0 ? (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-max text-sm">
              <thead>
                <tr className="border-b border-border bg-canvas/50 text-left text-xs text-ink-subtle">
                  <th className="px-3 py-2.5 font-medium">Thời gian</th>
                  <th className="px-3 py-2.5 font-medium">Thao tác</th>
                  <th className="px-3 py-2.5 font-medium">Trạng thái</th>
                  <th className="px-3 py-2.5 font-medium">Người thực hiện</th>
                  <th className="px-3 py-2.5 font-medium">Ghi chú / Lý do</th>
                </tr>
              </thead>
              <tbody>
                {slip.auditHistory.map((event) => (
                  <tr key={event.id} className="border-b border-border last:border-0">
                    <td className="px-3 py-2.5 text-xs tabular-nums text-ink-muted">
                      {formatTimestampVn(event.createdAt)}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-ink">
                      {REWARD_PENALTY_AUDIT_ACTION_LABELS[event.action] ?? event.action}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-ink-muted">
                      {event.fromStatus || event.toStatus ? (
                        <span className="inline-flex items-center gap-1.5">
                          <span>
                            {event.fromStatus
                              ? REWARD_PENALTY_SLIP_STATUS_LABELS[event.fromStatus]
                              : '—'}
                          </span>
                          <ArrowRight className="size-3 text-ink-subtle" />
                          <span className="font-medium text-ink">
                            {event.toStatus
                              ? REWARD_PENALTY_SLIP_STATUS_LABELS[event.toStatus]
                              : '—'}
                          </span>
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-ink">
                      {event.actor?.fullName ?? 'Hệ thống'}
                    </td>
                    <td className="px-3 py-2.5 text-ink-muted">
                      {event.reason || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-ink-subtle">Chưa có lịch sử chuyển trạng thái.</p>
        )}
      </section>

      {/* Dialog Trả về nháp / Duyệt / Hủy */}
      <Dialog
        open={activeDialog !== null}
        onOpenChange={(open) => {
          if (!open && !isMutating) setActiveDialog(null);
        }}
      >
        <DialogContent className="max-w-md p-6">
          <DialogTitle>
            {activeDialog === 'return'
              ? 'Trả phiếu về nháp'
              : activeDialog === 'approve'
                ? 'Duyệt phiếu thưởng phạt'
                : isCancelReasonRequired
                  ? 'Hủy phiếu đã duyệt'
                  : 'Hủy phiếu thưởng phạt'}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {activeDialog === 'return'
              ? 'Nhập lý do trả phiếu thưởng phạt về trạng thái nháp.'
              : activeDialog === 'approve'
                ? 'Xác nhận duyệt phiếu thưởng phạt này.'
                : 'Xác nhận hủy phiếu thưởng phạt này.'}
          </DialogDescription>

          <div className="mt-4 space-y-3">
            {dialogError ? (
              <div className="rounded-xl border border-red-200 bg-red-50/80 p-3 text-xs text-red-800">
                {dialogError}
              </div>
            ) : null}

            <div>
              <Label htmlFor="rp-action-reason">
                {activeDialog === 'return'
                  ? 'Lý do trả lại *'
                  : activeDialog === 'approve'
                    ? 'Ghi chú duyệt (tùy chọn)'
                    : isCancelReasonRequired
                      ? 'Lý do hủy *'
                      : 'Lý do hủy (tùy chọn)'}
              </Label>
              <Textarea
                id="rp-action-reason"
                value={dialogText}
                onChange={(event) => setDialogText(event.target.value)}
                placeholder={
                  activeDialog === 'return'
                    ? 'Nhập lý do trả về nháp (tối thiểu 3 ký tự)…'
                    : activeDialog === 'approve'
                      ? 'Ghi chú tùy chọn…'
                      : 'Nhập lý do hủy phiếu…'
                }
                rows={3}
                maxLength={1000}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                disabled={isMutating}
                onClick={() => setActiveDialog(null)}
              >
                Đóng
              </Button>
              <Button
                type="button"
                variant={activeDialog === 'cancel' ? 'danger' : 'primary'}
                disabled={isMutating}
                aria-label={
                  activeDialog === 'return'
                    ? 'Xác nhận trả phiếu về nháp'
                    : activeDialog === 'approve'
                      ? 'Xác nhận duyệt phiếu'
                      : isCancelReasonRequired
                        ? 'Xác nhận hủy phiếu đã duyệt'
                        : 'Xác nhận hủy phiếu'
                }
                onClick={() => void handleConfirmActionDialog()}
              >
                {isMutating ? <Loader2 className="size-4 animate-spin" /> : null}
                {activeDialog === 'return'
                  ? 'Trả về'
                  : activeDialog === 'approve'
                    ? 'Duyệt'
                    : 'Hủy phiếu'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Dialog Đánh dấu đã thu/chi tiền mặt */}
      <Dialog
        open={collectLine !== null}
        onOpenChange={(open) => {
          if (!open && !collectMutation.isPending) setCollectLine(null);
        }}
      >
        <DialogContent className="max-w-md p-6">
          <DialogTitle>
            {collectLine && isRewardPenaltyBonusType(collectLine.effectiveType)
              ? 'Xác nhận đã chi tiền mặt'
              : 'Xác nhận đã thu tiền mặt'}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Xác nhận thời điểm và ghi chú thu hoặc chi tiền mặt cho dòng thưởng phạt.
          </DialogDescription>

          {collectLine ? (
            <div className="mt-4 space-y-3">
              {collectError ? (
                <div className="rounded-xl border border-red-200 bg-red-50/80 p-3 text-xs text-red-800">
                  {collectError}
                </div>
              ) : null}

              <div className="rounded-xl border border-border bg-canvas/50 p-3 text-sm">
                <div className="font-medium text-ink">
                  {collectLine.employee.fullName} ({collectLine.employee.employeeNo})
                </div>
                <div className="mt-1 font-semibold tabular-nums text-ink">
                  {formatRewardPenaltyVnd(collectLine.amount, {
                    signedType: collectLine.effectiveType,
                  })}
                </div>
              </div>

              <div>
                <Label htmlFor="rp-collect-date">Thời điểm thu/chi (tùy chọn)</Label>
                <div className="grid grid-cols-[1fr_6.5rem] gap-2">
                  <Input
                    id="rp-collect-date"
                    type="date"
                    value={collectDate}
                    onChange={(event) => setCollectDate(event.target.value)}
                  />
                  <TimeInput
                    id="rp-collect-time"
                    aria-label="Giờ thu/chi"
                    showSeconds={false}
                    value={collectTime}
                    onChange={setCollectTime}
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="rp-collect-note">Ghi chú (tùy chọn)</Label>
                <Textarea
                  id="rp-collect-note"
                  value={collectNote}
                  onChange={(event) => setCollectNote(event.target.value)}
                  placeholder="VD: Đã thu đủ tại quầy…"
                  rows={2}
                  maxLength={500}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={collectMutation.isPending}
                  onClick={() => setCollectLine(null)}
                >
                  Đóng
                </Button>
                <Button
                  type="button"
                  disabled={collectMutation.isPending}
                  onClick={() => void handleConfirmCollect()}
                >
                  {collectMutation.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : null}
                  Xác nhận
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Lightbox xem ảnh đính kèm */}
      <Dialog
        open={currentLightboxItem !== null}
        onOpenChange={(open) => {
          if (!open) setLightboxIndex(null);
        }}
      >
        <DialogContent className="max-w-3xl p-4">
          <div className="flex items-center justify-between gap-2 pr-10">
            <DialogTitle className="truncate text-base">
              {currentLightboxItem?.fileName ?? 'Ảnh đính kèm'}
            </DialogTitle>
            {currentLightboxItem ? (
              <a
                href={currentLightboxItem.downloadUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-purple-700 hover:underline"
              >
                Mở tab mới <ExternalLink className="size-3.5" />
              </a>
            ) : null}
          </div>
          <DialogDescription className="sr-only">
            Xem ảnh đính kèm của phiếu thưởng phạt.
          </DialogDescription>

          {currentLightboxItem ? (
            <div className="relative mt-3 h-[min(70dvh,36rem)] w-full overflow-hidden rounded-xl bg-canvas">
              <Image
                src={currentLightboxItem.downloadUrl}
                alt={currentLightboxItem.fileName}
                fill
                unoptimized
                sizes="(max-width: 768px) 100vw, 768px"
                className="object-contain"
              />
            </div>
          ) : null}

          {slip.attachments.length > 1 && lightboxIndex !== null ? (
            <div className="mt-3 flex items-center justify-between">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  setLightboxIndex(
                    (lightboxIndex - 1 + slip.attachments.length) %
                      slip.attachments.length,
                  )
                }
              >
                <ChevronLeft className="size-4" /> Trước
              </Button>
              <span className="text-xs tabular-nums text-ink-muted">
                {lightboxIndex + 1} / {slip.attachments.length}
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  setLightboxIndex((lightboxIndex + 1) % slip.attachments.length)
                }
              >
                Sau <ChevronRight className="size-4" />
              </Button>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
