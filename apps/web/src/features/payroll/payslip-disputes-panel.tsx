'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Eye,
  Filter,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  RefreshCw,
  RotateCcw,
  Send,
} from 'lucide-react';
import { EmptyState } from '@/components/shared/empty-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useEmployeeBranches } from '@/features/employees/api';
import { getPayrollPermissionScope } from '@/features/payroll/api';
import { MonthSelectPicker } from '@/features/reward-penalty/month-select-picker';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { PAYROLL_MESSAGES } from './payroll-messages';
import {
  canOpenPayslipDispute,
  canReplyPayslipDispute,
  canRevertPayslipOnDisputeUpdate,
  getDisputeStatusConfig,
} from './payslip-stage3c-utils';
import {
  PAYSLIP_DISPUTE_STATUSES,
  PAYSLIP_DISPUTE_STATUS_LABELS,
  PAYSLIP_PERMISSIONS,
  formatPayrollMonthLabel,
  formatPayslipDateTime,
  getPayslipErrorMessage,
  useCreatePayslipDispute,
  usePayslipDisputes,
  usePayslipDisputesList,
  useReplyPayslipDispute,
  useUpdatePayslipDisputeStatus,
  type PayslipDisputeRecord,
  type PayslipDisputeStatus,
  type PayslipStatus,
} from './payslips-api';

export function PayslipDisputeStatusBadge({
  status,
  className,
}: {
  status: PayslipDisputeStatus | string;
  className?: string;
}) {
  const cfg = getDisputeStatusConfig(status);
  return (
    <Badge tone={cfg.tone} className={className}>
      {cfg.label}
    </Badge>
  );
}

/* ============================================================================
 * 1. Create Dispute Dialog (Quick entry from cards/table/detail)
 * ========================================================================== */
export interface CreatePayslipDisputeDialogTarget {
  id: string;
  idLabel: string;
  payrollMonth: string;
  fullName: string;
  status: PayslipStatus;
}

export function CreatePayslipDisputeDialog({
  target,
  selfMode = false,
  onOpenChange,
  onSuccess,
}: {
  target: CreatePayslipDisputeDialogTarget | null;
  selfMode?: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (created: PayslipDisputeRecord) => void;
}) {
  const createMutation = useCreatePayslipDispute();
  const [subject, setSubject] = useState('');
  const [content, setContent] = useState('');
  const [revertToDraft, setRevertToDraft] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (target) {
      setSubject('');
      setContent('');
      setRevertToDraft(target.status === 'PENDING_CONFIRM');
      setError(null);
    }
  }, [target]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!target || createMutation.isPending) return;
    const trimmedContent = content.trim();
    if (trimmedContent.length < 3) {
      setError(PAYROLL_MESSAGES.disputes.contentTooShort);
      return;
    }
    setError(null);
    createMutation.mutate(
      {
        payslipId: target.id,
        selfMode,
        payload: {
          content: trimmedContent,
          ...(subject.trim() ? { subject: subject.trim() } : {}),
          ...(target.status === 'PENDING_CONFIRM' ? { revertToDraft } : {}),
        },
      },
      {
        onSuccess: (created) => {
          onOpenChange(false);
          onSuccess?.(created);
        },
        onError: (err) => {
          setError(getPayslipErrorMessage(err));
        },
      },
    );
  };

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && createMutation.isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto p-5 sm:p-6">
        <DialogTitle>{PAYROLL_MESSAGES.disputes.createDialogTitle}</DialogTitle>
        <DialogDescription className="sr-only">
          {PAYROLL_MESSAGES.disputes.createDialogDescription}
        </DialogDescription>

        {target ? (
          <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
            <div className="rounded-xl border border-border bg-canvas/50 p-3 text-xs">
              <p className="font-semibold text-ink">
                {target.fullName} · {target.idLabel}
              </p>
              <p className="mt-0.5 text-ink-muted">
                {formatPayrollMonthLabel(target.payrollMonth)}
              </p>
            </div>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.disputes.subjectLabel}
              </span>
              <Input
                maxLength={150}
                disabled={createMutation.isPending}
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                placeholder={PAYROLL_MESSAGES.disputes.subjectPlaceholder}
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.disputes.contentLabel}
              </span>
              <Textarea
                required
                rows={4}
                maxLength={2000}
                disabled={createMutation.isPending}
                value={content}
                onChange={(event) => {
                  setContent(event.target.value);
                  if (error) setError(null);
                }}
                placeholder={PAYROLL_MESSAGES.disputes.contentPlaceholder}
              />
            </label>

            {target.status === 'PENDING_CONFIRM' ? (
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-950">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-ink"
                  disabled={createMutation.isPending}
                  checked={revertToDraft}
                  onChange={(event) => setRevertToDraft(event.target.checked)}
                />
                <span>{PAYROLL_MESSAGES.disputes.revertToDraftLabel}</span>
              </label>
            ) : null}

            {error ? (
              <p role="alert" className="text-xs font-medium text-red-600">
                {error}
              </p>
            ) : null}

            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button
                type="button"
                variant="secondary"
                disabled={createMutation.isPending}
                onClick={() => onOpenChange(false)}
              >
                {PAYROLL_MESSAGES.actions.cancel}
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <MessageSquarePlus className="size-4" />
                )}{' '}
                {PAYROLL_MESSAGES.actions.dispute}
              </Button>
            </div>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/* ============================================================================
 * 2. Single Dispute Thread Card (Multi-turn messages + manager status control)
 * ========================================================================== */
function DisputeThreadCard({
  dispute,
  payslipStatus,
  timezone,
  selfMode,
  canManageStatus,
  isAllScope,
  isPeriodLocked,
  onMutated,
}: {
  dispute: PayslipDisputeRecord;
  payslipStatus: PayslipStatus;
  timezone?: string | null;
  selfMode: boolean;
  canManageStatus: boolean;
  isAllScope: boolean;
  isPeriodLocked: boolean;
  onMutated?: () => void;
}) {
  const replyMutation = useReplyPayslipDispute();
  const statusMutation = useUpdatePayslipDisputeStatus();

  const [replyText, setReplyText] = useState('');
  const [replyError, setReplyError] = useState<string | null>(null);

  const [nextStatus, setNextStatus] = useState<PayslipDisputeStatus>(dispute.status);
  const [resolutionNote, setResolutionNote] = useState(dispute.resolutionNote ?? '');
  const [revertToDraft, setRevertToDraft] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  useEffect(() => {
    setNextStatus(dispute.status);
    setResolutionNote(dispute.resolutionNote ?? '');
    setRevertToDraft(false);
    setStatusError(null);
  }, [dispute.id, dispute.status, dispute.resolutionNote]);

  const canReply = canReplyPayslipDispute({
    disputeStatus: dispute.status,
    isPeriodLocked,
  });
  const showRevertToggle =
    canManageStatus &&
    canRevertPayslipOnDisputeUpdate({
      payslipStatus,
      isAllScope,
      isPeriodLocked,
    });

  const handleSendReply = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canReply || replyMutation.isPending) return;
    const trimmed = replyText.trim();
    if (!trimmed) {
      setReplyError(PAYROLL_MESSAGES.disputes.replyEmptyError);
      return;
    }
    setReplyError(null);
    replyMutation.mutate(
      {
        payslipId: dispute.payslipId,
        disputeId: dispute.id,
        selfMode,
        payload: { content: trimmed },
      },
      {
        onSuccess: () => {
          setReplyText('');
          onMutated?.();
        },
        onError: (err) => {
          setReplyError(getPayslipErrorMessage(err));
        },
      },
    );
  };

  const handleUpdateStatus = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canManageStatus || isPeriodLocked || statusMutation.isPending) return;
    setStatusError(null);
    statusMutation.mutate(
      {
        payslipId: dispute.payslipId,
        disputeId: dispute.id,
        payload: {
          status: nextStatus,
          ...(resolutionNote.trim() ? { resolutionNote: resolutionNote.trim() } : {}),
          ...(showRevertToggle && revertToDraft ? { revertToDraft: true } : {}),
        },
      },
      {
        onSuccess: () => {
          setRevertToDraft(false);
          onMutated?.();
        },
        onError: (err) => {
          setStatusError(getPayslipErrorMessage(err));
        },
      },
    );
  };

  return (
    <div className="space-y-3 rounded-xl border border-border bg-canvas/40 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <PayslipDisputeStatusBadge status={dispute.status} />
            {dispute.revertedToDraft ? (
              <Badge tone="purple" className="text-[10px]">
                {PAYROLL_MESSAGES.badges.revertedToDraft}
              </Badge>
            ) : null}
            <span className="text-xs text-ink-subtle">
              {PAYROLL_MESSAGES.disputes.messageCount(dispute.messageCount)}
            </span>
          </div>
          {dispute.subject ? (
            <p className="mt-1 text-sm font-semibold text-ink">{dispute.subject}</p>
          ) : null}
        </div>
        <span className="shrink-0 text-[11px] tabular-nums text-ink-subtle">
          {formatPayslipDateTime(dispute.createdAt, timezone)}
        </span>
      </div>

      {/* Message thread */}
      <ol className="space-y-2">
        {dispute.messages.map((msg) => {
          const isManager = msg.senderRole === 'MANAGER';
          return (
            <li
              key={msg.id}
              className={cn(
                'rounded-xl border px-3 py-2 text-xs',
                isManager
                  ? 'ml-3 border-cyan-200 bg-cyan-50/70 text-ink sm:ml-6'
                  : 'mr-3 border-border bg-card text-ink sm:mr-6',
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-semibold text-ink">
                  {msg.senderName ||
                    (isManager
                      ? PAYROLL_MESSAGES.disputes.roleManager
                      : PAYROLL_MESSAGES.disputes.roleEmployee)}
                  <span className="ml-1.5 font-normal text-ink-subtle">
                    (
                    {isManager
                      ? PAYROLL_MESSAGES.disputes.roleManager
                      : PAYROLL_MESSAGES.disputes.roleEmployee}
                    )
                  </span>
                </span>
                <span className="tabular-nums text-[11px] text-ink-subtle">
                  {formatPayslipDateTime(msg.createdAt, timezone)}
                </span>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-ink">{msg.content}</p>
            </li>
          );
        })}
      </ol>

      {dispute.resolutionNote ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950">
          <p className="font-medium">{dispute.resolutionNote}</p>
          {dispute.resolvedByName || dispute.resolvedAt ? (
            <p className="mt-0.5 text-[11px] text-emerald-800">
              {PAYROLL_MESSAGES.disputes.resolvedMeta(
                dispute.resolvedByName || PAYROLL_MESSAGES.history.systemActor,
                formatPayslipDateTime(dispute.resolvedAt, timezone),
              )}
            </p>
          ) : null}
        </div>
      ) : null}

      {dispute.status === 'CLOSED' && (dispute.closedByName || dispute.closedAt) ? (
        <p className="text-[11px] text-ink-subtle">
          {PAYROLL_MESSAGES.disputes.closedMeta(
            dispute.closedByName || PAYROLL_MESSAGES.history.systemActor,
            formatPayslipDateTime(dispute.closedAt, timezone),
          )}
        </p>
      ) : null}

      {/* Reply box */}
      {canReply ? (
        <form onSubmit={handleSendReply} className="space-y-2 border-t border-border/70 pt-2.5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <Textarea
              rows={2}
              maxLength={2000}
              disabled={replyMutation.isPending}
              value={replyText}
              onChange={(event) => {
                setReplyText(event.target.value);
                if (replyError) setReplyError(null);
              }}
              placeholder={PAYROLL_MESSAGES.disputes.replyPlaceholder}
              className="min-h-[60px] flex-1 bg-card text-xs"
            />
            <Button
              type="submit"
              size="sm"
              className="min-h-9 shrink-0"
              disabled={replyMutation.isPending}
            >
              {replyMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Send className="size-3.5" />
              )}{' '}
              {PAYROLL_MESSAGES.actions.sendReply}
            </Button>
          </div>
          {replyError ? (
            <p role="alert" className="text-xs font-medium text-red-600">
              {replyError}
            </p>
          ) : null}
        </form>
      ) : null}

      {/* Manager status update panel */}
      {canManageStatus && !isPeriodLocked ? (
        <form
          onSubmit={handleUpdateStatus}
          className="space-y-2.5 rounded-xl border border-border bg-card p-3"
        >
          <p className="text-xs font-semibold text-ink">
            {PAYROLL_MESSAGES.disputes.statusUpdateTitle}
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-ink-muted">
                {PAYROLL_MESSAGES.disputes.statusLabel}
              </span>
              <Select
                disabled={statusMutation.isPending}
                value={nextStatus}
                onChange={(event) => setNextStatus(event.target.value as PayslipDisputeStatus)}
                className="h-9 text-xs"
              >
                {PAYSLIP_DISPUTE_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {PAYSLIP_DISPUTE_STATUS_LABELS[st]}
                  </option>
                ))}
              </Select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-ink-muted">
                {PAYROLL_MESSAGES.disputes.resolutionNoteLabel}
              </span>
              <Input
                disabled={statusMutation.isPending}
                value={resolutionNote}
                onChange={(event) => setResolutionNote(event.target.value)}
                placeholder={PAYROLL_MESSAGES.disputes.resolutionNotePlaceholder}
                className="h-9 text-xs"
              />
            </label>
          </div>

          {showRevertToggle ? (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
              <input
                type="checkbox"
                className="size-3.5 shrink-0 accent-ink"
                disabled={statusMutation.isPending}
                checked={revertToDraft}
                onChange={(event) => setRevertToDraft(event.target.checked)}
              />
              <span>{PAYROLL_MESSAGES.disputes.revertToDraftLabel}</span>
            </label>
          ) : null}

          {statusError ? (
            <p role="alert" className="text-xs font-medium text-red-600">
              {statusError}
            </p>
          ) : null}

          <div className="flex justify-end">
            <Button type="submit" size="sm" variant="secondary" disabled={statusMutation.isPending}>
              {statusMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {PAYROLL_MESSAGES.disputes.updateStatusAction}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

/* ============================================================================
 * 3. Payslip Disputes Section (Embedded in PayslipDetailDialog)
 * ========================================================================== */
export interface PayslipDisputesSectionProps {
  payslipId: string;
  payslipIdLabel: string;
  payrollMonth: string;
  employeeFullName: string;
  payslipStatus: PayslipStatus;
  disputeStatus?: PayslipDisputeStatus | null;
  initialDisputes?: PayslipDisputeRecord[];
  timezone?: string | null;
  selfMode?: boolean;
  isPeriodLocked?: boolean;
  onChanged?: () => void;
}

export function PayslipDisputesSection({
  payslipId,
  payslipIdLabel,
  payrollMonth,
  employeeFullName,
  payslipStatus,
  disputeStatus,
  initialDisputes,
  timezone,
  selfMode = false,
  isPeriodLocked = false,
  onChanged,
}: PayslipDisputesSectionProps) {
  const user = useAuthStore((s) => s.user);
  const updateScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.UPDATE);
  const confirmScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.CONFIRM);

  const canManageStatus =
    !selfMode &&
    (updateScope === 'ALL' ||
      updateScope === 'BRANCH' ||
      confirmScope === 'ALL' ||
      confirmScope === 'BRANCH');
  const isAllScope = updateScope === 'ALL' || confirmScope === 'ALL';

  const disputesQuery = usePayslipDisputes(payslipId, Boolean(payslipId), {
    selfMode,
  });
  const disputes = disputesQuery.data ?? initialDisputes ?? [];

  const [createOpen, setCreateOpen] = useState(false);

  const canOpen = canOpenPayslipDispute({
    payslipStatus,
    isPeriodLocked,
    disputeStatus,
    disputes,
  });

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-subtle">
          <MessageSquare className="size-3.5" aria-hidden="true" />
          {PAYROLL_MESSAGES.disputes.sectionTitle(disputes.length)}
        </h3>
        <div className="flex items-center gap-1.5">
          {disputesQuery.isFetching ? (
            <Loader2 className="size-3.5 animate-spin text-ink-subtle" aria-hidden="true" />
          ) : null}
          {canOpen ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-8 px-2.5 text-xs"
              onClick={() => setCreateOpen(true)}
            >
              <MessageSquarePlus className="size-3.5" /> {PAYROLL_MESSAGES.actions.openDispute}
            </Button>
          ) : null}
        </div>
      </div>

      {disputes.length > 0 ? (
        <div className="space-y-3">
          {disputes.map((dispute) => (
            <DisputeThreadCard
              key={dispute.id}
              dispute={dispute}
              payslipStatus={payslipStatus}
              timezone={timezone}
              selfMode={selfMode}
              canManageStatus={canManageStatus}
              isAllScope={isAllScope}
              isPeriodLocked={isPeriodLocked}
              onMutated={() => {
                void disputesQuery.refetch();
                onChanged?.();
              }}
            />
          ))}
        </div>
      ) : (
        <p className="text-xs text-ink-muted">{PAYROLL_MESSAGES.disputes.emptySection}</p>
      )}

      <CreatePayslipDisputeDialog
        target={
          createOpen
            ? {
                id: payslipId,
                idLabel: payslipIdLabel,
                payrollMonth,
                fullName: employeeFullName,
                status: payslipStatus,
              }
            : null
        }
        selfMode={selfMode}
        onOpenChange={(nextOpen) => setCreateOpen(nextOpen)}
        onSuccess={() => {
          void disputesQuery.refetch();
          onChanged?.();
        }}
      />
    </section>
  );
}

/* ============================================================================
 * 4. Payroll Disputes Tab (In PayrollBoard)
 * ========================================================================== */
const DEFAULT_DISPUTES_PAGE_SIZE = 20;

export function PayrollDisputesTab({
  defaultMonth,
  onOpenPayslip,
}: {
  defaultMonth: string;
  onOpenPayslip: (payslipId: string) => void;
}) {
  const user = useAuthStore((s) => s.user);
  const readScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.READ);
  const isSelfScope = readScope === 'SELF';

  const [month, setMonth] = useState(defaultMonth);
  const [branchId, setBranchId] = useState('');
  const [status, setStatus] = useState<PayslipDisputeStatus | ''>('');
  const [page, setPage] = useState(1);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);

  const branchesQuery = useEmployeeBranches();
  const branchOptions = useMemo(() => branchesQuery.data ?? [], [branchesQuery.data]);

  const disputesQuery = usePayslipDisputesList({
    payrollMonth: month || undefined,
    branchId: !isSelfScope && branchId ? branchId : undefined,
    status: status || undefined,
    page,
    pageSize: DEFAULT_DISPUTES_PAGE_SIZE,
  });

  const items = disputesQuery.data?.items ?? [];
  const total = disputesQuery.data?.total ?? 0;
  const totalPages = disputesQuery.data?.totalPages ?? 0;

  const hasFilters = Boolean((!isSelfScope && branchId) || status);
  const activeFilterCount = (!isSelfScope && branchId ? 1 : 0) + (status ? 1 : 0);

  return (
    <div className="space-y-4">
      {/* Mobile compact filter bar */}
      <div className="flex min-w-0 items-center gap-2 md:hidden">
        <MonthSelectPicker
          value={month}
          allowClear
          placeholder={PAYROLL_MESSAGES.filters.monthAll}
          aria-label={PAYROLL_MESSAGES.filters.monthAria}
          onChange={(nextValue) => {
            setMonth(nextValue);
            setPage(1);
          }}
          className="min-w-0 flex-1"
        />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="min-h-10 shrink-0 whitespace-nowrap bg-card"
          onClick={() => setFilterSheetOpen(true)}
        >
          <Filter className="size-4 shrink-0" />
          <span>{PAYROLL_MESSAGES.actions.filter}</span>
          {activeFilterCount > 0 ? (
            <span className="inline-flex size-5 items-center justify-center rounded-full bg-ink text-[11px] font-semibold tabular-nums text-white">
              {activeFilterCount}
            </span>
          ) : null}
        </Button>
      </div>

      {/* Desktop filters */}
      <section className="hidden rounded-card border border-border bg-card p-3.5 shadow-card md:block">
        <div className="flex flex-wrap items-center gap-2.5">
          <MonthSelectPicker
            value={month}
            allowClear
            placeholder={PAYROLL_MESSAGES.filters.monthAll}
            aria-label={PAYROLL_MESSAGES.filters.monthAria}
            onChange={(nextValue) => {
              setMonth(nextValue);
              setPage(1);
            }}
            className="w-full sm:w-auto"
          />

          {!isSelfScope ? (
            <Select
              value={branchId}
              onChange={(event) => {
                setBranchId(event.target.value);
                setPage(1);
              }}
              aria-label={PAYROLL_MESSAGES.filters.branchAria}
              className="w-full sm:w-48"
            >
              <option value="">{PAYROLL_MESSAGES.filters.branchAll}</option>
              {branchOptions.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </Select>
          ) : null}

          <Select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as PayslipDisputeStatus | '');
              setPage(1);
            }}
            aria-label={PAYROLL_MESSAGES.filters.statusAria}
            className="w-full sm:w-44"
          >
            <option value="">{PAYROLL_MESSAGES.filters.statusAll}</option>
            {PAYSLIP_DISPUTE_STATUSES.map((st) => (
              <option key={st} value={st}>
                {PAYSLIP_DISPUTE_STATUS_LABELS[st]}
              </option>
            ))}
          </Select>

          {hasFilters ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setBranchId('');
                setStatus('');
                setPage(1);
              }}
            >
              <RotateCcw className="size-3.5" /> {PAYROLL_MESSAGES.actions.clearFilters}
            </Button>
          ) : null}
        </div>
      </section>

      {disputesQuery.isError ? (
        <div
          role="alert"
          className="rounded-card border border-red-200 bg-red-50/80 p-4 text-sm text-red-900"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600" />
            <div className="space-y-1">
              <p className="font-semibold">{PAYROLL_MESSAGES.disputes.loadErrorTitle}</p>
              <p className="text-xs text-red-800">{getPayslipErrorMessage(disputesQuery.error)}</p>
            </div>
          </div>
          <div className="mt-3 flex justify-end">
            <Button type="button" size="sm" onClick={() => void disputesQuery.refetch()}>
              <RefreshCw className="size-3.5" /> {PAYROLL_MESSAGES.actions.retry}
            </Button>
          </div>
        </div>
      ) : disputesQuery.isLoading ? (
        <div className="space-y-2.5">
          {Array.from({ length: 4 }).map((_, idx) => (
            <Skeleton key={idx} className="h-16 w-full rounded-card" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title={PAYROLL_MESSAGES.disputes.emptyListTitle}
          className="border border-border bg-card"
        />
      ) : (
        <>
          {/* Mobile cards */}
          <div className="space-y-2.5 md:hidden">
            {items.map((dispute) => {
              const latestMsg = dispute.messages[dispute.messages.length - 1]?.content ?? '';
              return (
                <div
                  key={dispute.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenPayslip(dispute.payslipId)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onOpenPayslip(dispute.payslipId);
                    }
                  }}
                  className="cursor-pointer rounded-card border border-border bg-card p-3.5 shadow-card transition-colors active:bg-canvas"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink">
                        {dispute.employeeFullName || PAYROLL_MESSAGES.table.dash}
                      </p>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        {[
                          dispute.employeeNo,
                          dispute.payrollMonth
                            ? formatPayrollMonthLabel(dispute.payrollMonth)
                            : null,
                          dispute.branchName,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <PayslipDisputeStatusBadge status={dispute.status} />
                  </div>
                  {dispute.subject ? (
                    <p className="mt-2 text-xs font-semibold text-ink">{dispute.subject}</p>
                  ) : null}
                  {latestMsg ? (
                    <p className="mt-1 line-clamp-2 text-xs text-ink-muted">{latestMsg}</p>
                  ) : null}
                  <div className="mt-2.5 flex items-center justify-between border-t border-border/60 pt-2 text-[11px] text-ink-subtle">
                    <span>{PAYROLL_MESSAGES.disputes.messageCount(dispute.messageCount)}</span>
                    <span className="tabular-nums">
                      {formatPayslipDateTime(dispute.lastMessageAt)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop table */}
          <div className="hidden overflow-hidden rounded-card border border-border bg-card shadow-card md:block">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border bg-canvas/50 text-left text-xs font-medium text-ink-subtle">
                    <th className="px-3 py-3">{PAYROLL_MESSAGES.disputes.colEmployee}</th>
                    <th className="px-3 py-3">{PAYROLL_MESSAGES.disputes.colMonth}</th>
                    <th className="px-3 py-3">{PAYROLL_MESSAGES.disputes.colSubject}</th>
                    <th className="px-3 py-3 text-right">
                      {PAYROLL_MESSAGES.disputes.colMessages}
                    </th>
                    <th className="px-3 py-3">{PAYROLL_MESSAGES.disputes.colStatus}</th>
                    <th className="px-3 py-3">{PAYROLL_MESSAGES.disputes.colUpdatedAt}</th>
                    <th className="px-3 py-3 text-right">{PAYROLL_MESSAGES.disputes.colActions}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((dispute) => {
                    const latestMsg = dispute.messages[dispute.messages.length - 1]?.content ?? '';
                    return (
                      <tr
                        key={dispute.id}
                        tabIndex={0}
                        onClick={() => onOpenPayslip(dispute.payslipId)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            onOpenPayslip(dispute.payslipId);
                          }
                        }}
                        className="cursor-pointer border-b border-border/70 last:border-0 hover:bg-canvas/50"
                      >
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <div className="font-medium text-ink">
                            {dispute.employeeFullName || PAYROLL_MESSAGES.table.dash}
                          </div>
                          <div className="text-xs text-ink-muted">
                            {[dispute.employeeNo, dispute.branchName].filter(Boolean).join(' · ')}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-ink-muted">
                          {dispute.payrollMonth
                            ? formatPayrollMonthLabel(dispute.payrollMonth)
                            : PAYROLL_MESSAGES.table.dash}
                        </td>
                        <td className="max-w-xs px-3 py-2.5">
                          {dispute.subject ? (
                            <p className="truncate font-medium text-ink">{dispute.subject}</p>
                          ) : null}
                          <p className="truncate text-xs text-ink-muted">
                            {latestMsg || PAYROLL_MESSAGES.table.dash}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-ink-muted">
                          {dispute.messageCount}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <PayslipDisputeStatusBadge status={dispute.status} />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-ink-muted">
                          {formatPayslipDateTime(dispute.lastMessageAt)}
                        </td>
                        <td
                          className="whitespace-nowrap px-3 py-2.5 text-right"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => onOpenPayslip(dispute.payslipId)}
                          >
                            <Eye className="size-3.5" /> {PAYROLL_MESSAGES.actions.openSlip}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {totalPages > 1 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-card px-4 py-2.5 text-xs text-ink-muted shadow-card">
              <span className="whitespace-nowrap tabular-nums">
                {PAYROLL_MESSAGES.pagination.itemSummary(
                  page,
                  Math.max(1, totalPages),
                  total,
                  'khiếu nại',
                )}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={page <= 1 || disputesQuery.isFetching}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="size-3.5" /> {PAYROLL_MESSAGES.actions.prevPage}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={page >= Math.max(1, totalPages) || disputesQuery.isFetching}
                  onClick={() => setPage((p) => Math.min(Math.max(1, totalPages), p + 1))}
                >
                  {PAYROLL_MESSAGES.actions.nextPage} <ChevronRight className="size-3.5" />
                </Button>
              </div>
            </div>
          ) : null}
        </>
      )}

      {/* Mobile Filter Sheet */}
      <Dialog open={filterSheetOpen} onOpenChange={setFilterSheetOpen}>
        <DialogContent className="bottom-0 left-0 top-auto max-h-[85dvh] w-full max-w-none translate-x-0 translate-y-0 rounded-b-none rounded-t-2xl border-x-0 border-b-0 bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:left-1/2 sm:top-1/2 sm:w-[calc(100vw-2rem)] sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-card sm:border sm:p-5">
          <DialogTitle className="!text-lg">
            {PAYROLL_MESSAGES.actions.filterSheetTitle}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {PAYROLL_MESSAGES.actions.filterSheetTitle}
          </DialogDescription>
          <div className="mt-4 space-y-3">
            {!isSelfScope ? (
              <Select
                value={branchId}
                onChange={(event) => {
                  setBranchId(event.target.value);
                  setPage(1);
                }}
                aria-label={PAYROLL_MESSAGES.filters.branchAria}
                className="w-full"
              >
                <option value="">{PAYROLL_MESSAGES.filters.branchAll}</option>
                {branchOptions.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            ) : null}
            <Select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as PayslipDisputeStatus | '');
                setPage(1);
              }}
              aria-label={PAYROLL_MESSAGES.filters.statusAria}
              className="w-full"
            >
              <option value="">{PAYROLL_MESSAGES.filters.statusAll}</option>
              {PAYSLIP_DISPUTE_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {PAYSLIP_DISPUTE_STATUS_LABELS[st]}
                </option>
              ))}
            </Select>
            <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
              {hasFilters ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setBranchId('');
                    setStatus('');
                    setPage(1);
                  }}
                >
                  <RotateCcw className="size-3.5" /> {PAYROLL_MESSAGES.actions.clearFilters}
                </Button>
              ) : null}
              <Button type="button" size="sm" onClick={() => setFilterSheetOpen(false)}>
                {PAYROLL_MESSAGES.actions.apply}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
