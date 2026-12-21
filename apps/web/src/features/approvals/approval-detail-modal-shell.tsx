'use client';

import type { ReactNode } from 'react';
import { Pencil, RotateCcw, Trash2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { StatusBadge } from '@/components/shared/status-badge';
import { CopyCode } from '@/components/shared/copy-code';
import type { CurrentAttendanceDisplay } from '@/features/approvals/correction-request-display';
import { formatHistoryChangeLine } from '@/features/approvals/work-approval-edit-api';
import type { WorkApprovalHistoryChange } from '@nexus/shared';
import { formatVnDateTime } from '@/lib/vn-time';

export interface ApprovalHistoryTimelineEntry {
  id: string;
  title: string;
  actorName: string;
  createdAt: string;
  note?: string | null;
  isManagerEdit?: boolean;
  editNote?: string | null;
  changes?: WorkApprovalHistoryChange[];
}

export interface ApprovalDetailModalShellProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  typeBadgeLabel?: string;
  /** Mã ngắn của phiếu, hiển thị kèm icon sao chép (Item 1023). */
  code?: string;
  srDescription?: string;
  employeeName: string;
  employeeSubtitle: string;
  status?: string | null;
  headerAction?: ReactNode;
  children: ReactNode;
  historyEntries: ApprovalHistoryTimelineEntry[];
  historyEmptyText?: string;
  confirmWithdraw?: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: string;
    description: string;
    confirmLabel: string;
    pendingLabel: string;
    isPending: boolean;
    onConfirm: () => void;
  };
}

export function ApprovalDetailModalShell({
  open,
  onOpenChange,
  title = 'Chi tiết đơn duyệt công',
  typeBadgeLabel,
  code,
  srDescription = 'Xem chi tiết, chỉnh sửa, rút đơn hoặc phê duyệt đơn duyệt công.',
  employeeName,
  employeeSubtitle,
  status,
  headerAction,
  children,
  historyEntries,
  historyEmptyText = 'Chưa có thao tác.',
  confirmWithdraw,
}: ApprovalDetailModalShellProps) {
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[90dvh] max-w-4xl overflow-y-auto p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle>{title}</DialogTitle>
                {typeBadgeLabel ? <Badge tone="neutral">{typeBadgeLabel}</Badge> : null}
                {code ? <CopyCode code={code} className="text-ink-muted" /> : null}
              </div>
              <DialogDescription className="sr-only">{srDescription}</DialogDescription>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Đóng"
              title="Đóng"
              onClick={() => onOpenChange(false)}
            >
              <X />
            </Button>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(16rem,1fr)]">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas/50 p-4">
                <div>
                  <p className="font-semibold">{employeeName}</p>
                  <p className="text-sm text-ink-muted">{employeeSubtitle}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {status ? <StatusBadge status={status} /> : null}
                  {headerAction}
                </div>
              </div>

              {children}
            </div>

            <section className="rounded-xl border border-border p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-medium">Lịch sử thao tác</h3>
                {code ? <CopyCode code={code} className="text-ink-muted" /> : null}
              </div>
              {historyEntries.length > 0 ? (
                <ol className="space-y-3">
                  {historyEntries.map((entry) => (
                    <li
                      key={entry.id}
                      className={
                        entry.isManagerEdit
                          ? 'border-l-2 border-sky-500 pl-3'
                          : 'border-l-2 border-border pl-3'
                      }
                    >
                      <p className="text-sm font-medium">{entry.title}</p>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        {entry.actorName || 'Hệ thống'} ·{' '}
                        {formatVnDateTime(entry.createdAt, 'medium')}
                      </p>
                      {entry.isManagerEdit && entry.changes?.length ? (
                        <ul className="mt-1.5 space-y-0.5 text-xs text-ink-muted">
                          {entry.changes.map((change) => (
                            <li
                              key={`${change.field}-${change.before ?? ''}-${change.after ?? ''}`}
                            >
                              • {formatHistoryChangeLine(change)}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {entry.isManagerEdit ? (
                        entry.editNote ? (
                          <p className="mt-1 text-xs italic text-ink-muted">
                            Ghi chú: {entry.editNote}
                          </p>
                        ) : null
                      ) : entry.note ? (
                        <p className="mt-0.5 text-xs text-ink-muted">{entry.note}</p>
                      ) : null}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-ink-muted">{historyEmptyText}</p>
              )}
            </section>
          </div>
        </DialogContent>
      </Dialog>

      {confirmWithdraw ? (
        <Dialog open={confirmWithdraw.open} onOpenChange={confirmWithdraw.onOpenChange}>
          <DialogContent className="max-w-md p-6">
            <DialogTitle>{confirmWithdraw.title}</DialogTitle>
            <DialogDescription className="mt-2 text-sm text-ink-muted">
              {confirmWithdraw.description}
            </DialogDescription>
            <div className="mt-6 flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={confirmWithdraw.isPending}
                onClick={() => confirmWithdraw.onOpenChange(false)}
              >
                Hủy
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={confirmWithdraw.isPending}
                onClick={confirmWithdraw.onConfirm}
              >
                {confirmWithdraw.isPending
                  ? confirmWithdraw.pendingLabel
                  : confirmWithdraw.confirmLabel}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

export function ApprovalCurrentAttendanceCard({
  canReadAttendance,
  isLoading,
  display,
}: {
  canReadAttendance: boolean;
  isLoading: boolean;
  display: CurrentAttendanceDisplay;
}) {
  const effective = display.effectiveOverlay;
  return (
    <section
      data-testid="approval-actual-attendance-card"
      className="space-y-3 rounded-xl border border-border bg-canvas/50 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-ink">Chấm công thực tế</h3>
          {display.hasAdminEdit ? <Badge tone="purple">Quản lý sửa</Badge> : null}
        </div>
        {isLoading ? (
          <span className="text-xs text-ink-muted">Đang tải…</span>
        ) : canReadAttendance ? (
          <Badge tone={display.statusTone}>{display.statusLabel}</Badge>
        ) : null}
      </div>

      {!canReadAttendance ? (
        <p className="text-sm text-ink-muted">Không có quyền xem dữ liệu chấm công.</p>
      ) : isLoading ? (
        <p className="text-sm text-ink-muted">Đang tải chấm công ngày này…</p>
      ) : (
        <>
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <p className="text-xs text-ink-muted">Ca thực tế</p>
              <p className="mt-0.5 font-medium">{display.scheduleSummary}</p>
            </div>
            <div>
              <p className="text-xs text-ink-muted">Chi nhánh</p>
              <p className="mt-0.5 font-medium">{display.branchSummary}</p>
            </div>
          </div>

          <div
            data-testid="approval-actual-punches"
            className={
              display.showShift2
                ? 'grid gap-3 border-t border-border/80 pt-3 text-sm sm:grid-cols-2'
                : 'border-t border-border/80 pt-3 text-sm'
            }
          >
            <div className="rounded-lg bg-card px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <p className="text-xs font-medium text-ink-muted">
                  {display.showShift2 ? 'Ca 1 thực tế' : 'Giờ thực tế'}
                </p>
                {display.session1Source === 'ADMIN_EDIT' ? (
                  <span className="text-[11px] font-medium text-purple-700">Quản lý sửa</span>
                ) : null}
              </div>
              <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-medium tabular-nums">
                <span>
                  <span className="text-ink-muted">In:</span> {display.in1 || '—'}
                </span>
                <span className="text-ink-subtle">·</span>
                <span>
                  <span className="text-ink-muted">Out:</span> {display.out1 || '—'}
                </span>
              </p>
            </div>
            {display.showShift2 ? (
              <div className="rounded-lg bg-card px-3 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <p className="text-xs font-medium text-ink-muted">Ca 2 thực tế</p>
                  {display.session2Source === 'ADMIN_EDIT' ? (
                    <span className="text-[11px] font-medium text-purple-700">Quản lý sửa</span>
                  ) : null}
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-medium tabular-nums">
                  <span>
                    <span className="text-ink-muted">In:</span> {display.in2 || '—'}
                  </span>
                  <span className="text-ink-subtle">·</span>
                  <span>
                    <span className="text-ink-muted">Out:</span> {display.out2 || '—'}
                  </span>
                </p>
              </div>
            ) : null}
          </div>

          {effective ? (
            <div
              data-testid="approval-effective-overlay"
              className="space-y-2.5 border-t border-emerald-200/80 pt-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-emerald-900">Hiệu lực tính công</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {effective.appliedSources.map((src) => (
                    <Badge key={`${src.source}-${src.requestId}-${src.domain}`} tone="mint">
                      {src.label}
                    </Badge>
                  ))}
                  {effective.statusFlags.includes('WRONG_SHIFT') ? (
                    <StatusBadge status="WRONG_SHIFT" />
                  ) : null}
                  {effective.statusFlags.includes('FORGOT_CHECKOUT') ? (
                    <StatusBadge status="FORGOT_CHECKOUT" />
                  ) : null}
                </div>
              </div>

              {effective.scheduleSummary !== display.scheduleSummary ||
              effective.branchSummary !== display.branchSummary ? (
                <div className="grid gap-2 text-xs sm:grid-cols-2">
                  <div>
                    <span className="text-ink-muted">Ca hiệu lực: </span>
                    <span className="font-medium text-ink">{effective.scheduleSummary}</span>
                  </div>
                  <div>
                    <span className="text-ink-muted">Chi nhánh: </span>
                    <span className="font-medium text-ink">{effective.branchSummary}</span>
                  </div>
                </div>
              ) : null}

              <div
                className={effective.showShift2 ? 'grid gap-2 text-sm sm:grid-cols-2' : 'text-sm'}
              >
                <div className="rounded-lg bg-emerald-50/70 px-3 py-2">
                  <p className="text-xs font-medium text-emerald-900">
                    {effective.showShift2 ? 'Ca 1 hiệu lực' : 'Giờ tính công'}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-medium tabular-nums text-emerald-950">
                    <span>
                      <span className="text-emerald-800/80">In:</span> {effective.in1 || '—'}
                    </span>
                    <span className="text-emerald-700/50">·</span>
                    <span>
                      <span className="text-emerald-800/80">Out:</span> {effective.out1 || '—'}
                    </span>
                  </p>
                </div>
                {effective.showShift2 ? (
                  <div className="rounded-lg bg-emerald-50/70 px-3 py-2">
                    <p className="text-xs font-medium text-emerald-900">Ca 2 hiệu lực</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-medium tabular-nums text-emerald-950">
                      <span>
                        <span className="text-emerald-800/80">In:</span> {effective.in2 || '—'}
                      </span>
                      <span className="text-emerald-700/50">·</span>
                      <span>
                        <span className="text-emerald-800/80">Out:</span> {effective.out2 || '—'}
                      </span>
                    </p>
                  </div>
                ) : null}
              </div>

              {effective.latePenaltyWaived ||
              effective.earlyLeavePenaltyWaived ||
              effective.overtimeApprovedMinutes > 0 ||
              effective.hasApprovedLeave ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {effective.hasApprovedLeave ? (
                    <Badge tone="purple">{effective.leaveTypeName || 'Nghỉ phép'}</Badge>
                  ) : null}
                  {effective.latePenaltyWaived ? <Badge tone="mint">Miễn phạt muộn</Badge> : null}
                  {effective.earlyLeavePenaltyWaived ? (
                    <Badge tone="mint">Miễn phạt về sớm</Badge>
                  ) : null}
                  {effective.overtimeApprovedMinutes > 0 ? (
                    <Badge tone="cyan">OT duyệt {effective.overtimeApprovedMinutes}p</Badge>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

export function ApprovalProposalCard({
  typeBadgeLabel,
  canEdit,
  onEdit,
  children,
}: {
  typeBadgeLabel?: string;
  canEdit?: boolean;
  onEdit?: () => void;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-xl border border-sky-200/90 bg-sky-50/30 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-ink">Đề xuất của nhân viên</h3>
          {typeBadgeLabel ? <Badge tone="cyan">{typeBadgeLabel}</Badge> : null}
        </div>
        {canEdit && onEdit ? (
          <Button type="button" size="sm" variant="secondary" onClick={onEdit}>
            <Pencil className="size-3.5" /> Sửa đơn
          </Button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function ApprovalDecisionSection({
  canProcess,
  isApproved = false,
  isFinalized = false,
  canWithdraw,
  withdrawLabel = 'Rút đơn',
  isWithdrawing = false,
  onWithdraw,
  reviewNote,
  onReviewNoteChange,
  extraFields,
  isSubmitting,
  approveDisabled = false,
  onApprove,
  onReject,
  onNeedsMoreInfo,
  onReopenApproval,
  onCancelApproval,
  hideStandaloneWithdraw = false,
}: {
  canProcess: boolean;
  isApproved?: boolean;
  isFinalized?: boolean;
  canWithdraw: boolean;
  withdrawLabel?: string;
  isWithdrawing?: boolean;
  onWithdraw: () => void;
  reviewNote: string;
  onReviewNoteChange: (value: string) => void;
  extraFields?: ReactNode;
  isSubmitting: boolean;
  approveDisabled?: boolean;
  onApprove: () => void;
  onReject: () => void;
  onNeedsMoreInfo: () => void;
  onReopenApproval?: () => void;
  onCancelApproval?: () => void;
  hideStandaloneWithdraw?: boolean;
}) {
  const finalized = isFinalized || isApproved;
  const handleReopen = onReopenApproval ?? onCancelApproval;

  if (!canProcess) {
    if (!canWithdraw || hideStandaloneWithdraw) return null;
    return (
      <div className="flex justify-end">
        <Button
          type="button"
          variant="secondary"
          size="icon"
          aria-label={withdrawLabel}
          title={withdrawLabel}
          className="size-11 border-red-200 bg-card text-red-600 hover:bg-red-50 hover:text-red-700"
          disabled={isWithdrawing}
          onClick={onWithdraw}
        >
          <Trash2 className="size-4" aria-hidden="true" />
        </Button>
      </div>
    );
  }

  return (
    <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/70 p-4">
      {!finalized ? extraFields : null}
      <div>
        <label
          htmlFor="approval-decision-review-note"
          className="block text-sm font-medium text-amber-950"
        >
          {finalized ? 'Ghi chú duyệt lại (không bắt buộc)' : 'Ghi chú phê duyệt'}
        </label>
        <Textarea
          id="approval-decision-review-note"
          className="mt-1 min-h-20 border-amber-200 bg-white font-normal"
          maxLength={1000}
          value={reviewNote}
          onChange={(event) => onReviewNoteChange(event.target.value)}
        />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {finalized && handleReopen ? (
          <Button
            type="button"
            variant="secondary"
            className="min-h-11"
            disabled={isSubmitting}
            onClick={handleReopen}
          >
            <RotateCcw className="size-4" aria-hidden="true" /> Duyệt lại
          </Button>
        ) : (
          <>
            {canWithdraw ? (
              <Button
                type="button"
                variant="secondary"
                size="icon"
                aria-label={withdrawLabel}
                title={withdrawLabel}
                className="size-11 border-red-200 bg-white text-red-600 hover:bg-red-50 hover:text-red-700"
                disabled={isWithdrawing || isSubmitting}
                onClick={onWithdraw}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            ) : null}
            <Button
              type="button"
              variant="danger"
              className="min-h-11"
              disabled={isSubmitting}
              onClick={onReject}
            >
              Từ chối
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="min-h-11"
              disabled={isSubmitting || !reviewNote.trim()}
              onClick={onNeedsMoreInfo}
            >
              Cần bổ sung
            </Button>
            <Button
              type="button"
              className="min-h-11"
              disabled={isSubmitting || approveDisabled}
              onClick={onApprove}
            >
              Duyệt
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
