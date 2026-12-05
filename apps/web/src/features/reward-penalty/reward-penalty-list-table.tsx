'use client';

import * as React from 'react';
import {
  type ColumnDef,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import {
  ChevronLeft,
  ChevronRight,
  Columns3,
  Paperclip,
} from 'lucide-react';
import type { RewardPenaltySlipListItem } from '@nexus/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/shared/empty-state';
import { cn } from '@/lib/utils';
import {
  REWARD_PENALTY_DISPLAY_STATUS_LABELS,
  REWARD_PENALTY_DISPLAY_STATUS_TONES,
  REWARD_PENALTY_TYPE_LABELS,
  REWARD_PENALTY_TYPE_TONES,
  formatOccurredDate,
  formatOccurredTime,
  formatPayrollMonthLabel,
  formatRewardPenaltyVnd,
  formatTimestampVn,
  getEffectiveSlipHandling,
  getEffectiveSlipType,
  getRewardPenaltyHandlingLabel,
  getVisibleSlipAmount,
  isRewardPenaltyBonusType,
} from './helpers';

type ColumnVisibilityState = Record<string, boolean>;

const COLUMN_VISIBILITY_KEY = 'nexus:reward-penalty-slips:column-visibility:v2';

const DEFAULT_COLUMN_VISIBILITY: ColumnVisibilityState = {
  occurredTime: false,
  orderCode: false,
  branch: false,
  payrollMonth: false,
  reviewer: false,
  reportedAt: false,
  updatedAt: false,
};

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

export interface RewardPenaltyListTableProps {
  items: RewardPenaltySlipListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  loading?: boolean;
  isSelfScope: boolean;
  toolbarContent?: React.ReactNode;
  onRowClick: (item: RewardPenaltySlipListItem) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}

export function RewardPenaltyListTable({
  items,
  total,
  page,
  pageSize,
  totalPages,
  loading = false,
  isSelfScope,
  toolbarContent,
  onRowClick,
  onPageChange,
  onPageSizeChange,
}: RewardPenaltyListTableProps) {
  const [columnVisibility, setColumnVisibility] =
    React.useState<ColumnVisibilityState>(DEFAULT_COLUMN_VISIBILITY);
  const [restoredVisibility, setRestoredVisibility] = React.useState(false);
  const [columnsOpen, setColumnsOpen] = React.useState(false);
  const columnsPopoverRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem(COLUMN_VISIBILITY_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as ColumnVisibilityState;
        setColumnVisibility({ ...DEFAULT_COLUMN_VISIBILITY, ...parsed });
      }
    } catch {
      window.localStorage.removeItem(COLUMN_VISIBILITY_KEY);
    } finally {
      setRestoredVisibility(true);
    }
  }, []);

  React.useEffect(() => {
    if (!restoredVisibility) return;
    try {
      window.localStorage.setItem(
        COLUMN_VISIBILITY_KEY,
        JSON.stringify(columnVisibility),
      );
    } catch {
      // Ignore storage errors in restricted browser modes.
    }
  }, [columnVisibility, restoredVisibility]);

  React.useEffect(() => {
    if (!columnsOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !columnsPopoverRef.current?.contains(event.target)
      ) {
        setColumnsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [columnsOpen]);

  const columns = React.useMemo<ColumnDef<RewardPenaltySlipListItem>[]>(
    () => [
      {
        id: 'code',
        header: 'Mã phiếu',
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="flex items-center gap-1.5 font-mono text-xs font-semibold text-ink">
              <span>{item.code}</span>
              {item.attachmentCount > 0 ? (
                <span
                  className="inline-flex items-center gap-0.5 text-[11px] font-normal text-ink-subtle"
                  title={`${item.attachmentCount} ảnh đính kèm`}
                >
                  <Paperclip className="size-3" />
                  {item.attachmentCount}
                </span>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'occurredDate',
        header: 'Ngày',
        cell: ({ row }) => (
          <span className="tabular-nums text-ink">
            {formatOccurredDate(row.original.occurredAt)}
          </span>
        ),
      },
      {
        id: 'occurredTime',
        header: 'Giờ',
        cell: ({ row }) => (
          <span className="tabular-nums text-ink-muted">
            {formatOccurredTime(row.original.occurredAt)}
          </span>
        ),
      },
      {
        id: 'type',
        header: 'Loại',
        cell: ({ row }) => {
          const type = getEffectiveSlipType(row.original);
          return (
            <Badge tone={REWARD_PENALTY_TYPE_TONES[type]}>
              {REWARD_PENALTY_TYPE_LABELS[type]}
            </Badge>
          );
        },
      },
      {
        id: 'orderCode',
        header: 'Mã đơn',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-ink-muted">
            {row.original.orderCode || '—'}
          </span>
        ),
      },
      {
        id: 'branch',
        header: 'Chi nhánh',
        cell: ({ row }) => (
          <span className="text-ink">{row.original.branch.name}</span>
        ),
      },
      {
        id: 'reason',
        header: 'Lý do',
        cell: ({ row }) => (
          <div
            className="max-w-[160px] truncate text-ink"
            title={row.original.reason}
          >
            {row.original.reason}
          </div>
        ),
      },
      {
        id: 'employees',
        header: 'Nhân viên',
        cell: ({ row }) => {
          const item = row.original;
          if (isSelfScope || item.scopeView === 'SELF') {
            if (item.scopeView !== 'SELF') {
              return <span className="text-ink-subtle">—</span>;
            }
            return (
              <div className="min-w-0">
                <div className="truncate font-medium text-ink">
                  {item.myLine.employee.fullName}
                </div>
                <div className="text-xs text-ink-subtle">
                  {item.myLine.employee.employeeNo}
                </div>
              </div>
            );
          }

          const first = item.linesPreview[0];
          const extraCount = Math.max(0, item.lineCount - 1);
          const allNames = item.linesPreview
            .map((line) => `${line.fullName} (${line.employeeNo})`)
            .join(', ');

          if (!first) {
            return <span className="text-ink-subtle">—</span>;
          }

          return (
            <div className="flex items-center gap-1.5" title={allNames}>
              <div className="min-w-0">
                <div className="max-w-[130px] truncate font-medium text-ink">
                  {first.fullName}
                </div>
                <div className="text-xs text-ink-subtle">{first.employeeNo}</div>
              </div>
              {extraCount > 0 ? (
                <Badge tone="neutral" className="shrink-0">
                  +{extraCount} NV
                </Badge>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'amount',
        header: 'Số tiền',
        cell: ({ row }) => {
          const item = row.original;
          const amount = getVisibleSlipAmount(item);
          const type = getEffectiveSlipType(item);
          const handling = getEffectiveSlipHandling(item);
          const isBonus = isRewardPenaltyBonusType(type);
          const isWaived = handling === 'WAIVED';
          return (
            <div
              className={cn(
                'text-right font-semibold tabular-nums',
                isWaived
                  ? 'text-ink-muted line-through'
                  : isBonus
                    ? 'text-emerald-700'
                    : 'text-rose-700',
              )}
            >
              {formatRewardPenaltyVnd(amount, { signedType: type })}
            </div>
          );
        },
      },
      {
        id: 'handling',
        header: 'Cách xử lý',
        cell: ({ row }) => {
          const type = getEffectiveSlipType(row.original);
          const handling = getEffectiveSlipHandling(row.original);
          return (
            <span className="text-ink-muted">
              {getRewardPenaltyHandlingLabel(handling, type)}
            </span>
          );
        },
      },
      {
        id: 'displayStatus',
        header: 'Trạng thái',
        cell: ({ row }) => {
          const status = row.original.displayStatus;
          return (
            <Badge tone={REWARD_PENALTY_DISPLAY_STATUS_TONES[status]}>
              {REWARD_PENALTY_DISPLAY_STATUS_LABELS[status]}
            </Badge>
          );
        },
      },
      {
        id: 'reviewer',
        header: 'Người kiểm tra',
        cell: ({ row }) => (
          <span className="text-ink-muted">
            {row.original.reviewer?.fullName ?? '—'}
          </span>
        ),
      },
      {
        id: 'payrollMonth',
        header: 'Tháng',
        cell: ({ row }) => (
          <span className="tabular-nums font-medium text-ink">
            {formatPayrollMonthLabel(row.original.payrollMonth)}
          </span>
        ),
      },
      {
        id: 'reportedAt',
        header: 'Ngày báo',
        cell: ({ row }) => (
          <div className="text-xs text-ink-muted">
            <div className="tabular-nums">
              {formatTimestampVn(row.original.reportedAt)}
            </div>
            <div className="text-ink-subtle">
              {row.original.reportedBy.fullName}
            </div>
          </div>
        ),
      },
      {
        id: 'updatedAt',
        header: 'Cập nhật',
        cell: ({ row }) => (
          <span className="text-xs tabular-nums text-ink-muted">
            {formatTimestampVn(row.original.updatedAt)}
          </span>
        ),
      },
    ],
    [isSelfScope],
  );

  const table = useReactTable({
    data: items,
    columns,
    state: { columnVisibility },
    onColumnVisibilityChange: setColumnVisibility,
    getCoreRowModel: getCoreRowModel(),
  });

  const rows = table.getRowModel().rows;
  const visibleColumnCount = Math.max(1, table.getVisibleLeafColumns().length);

  return (
    <div className="w-full min-w-0 space-y-3">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
          {toolbarContent}
        </div>
        <div ref={columnsPopoverRef} className="relative ml-auto shrink-0">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-expanded={columnsOpen}
            aria-controls="reward-penalty-column-options"
            onClick={() => setColumnsOpen((open) => !open)}
          >
            <Columns3 className="size-4" /> Cột
          </Button>
          {columnsOpen ? (
            <div
              id="reward-penalty-column-options"
              className="absolute right-0 top-full z-30 mt-2 w-[min(18rem,calc(100vw-2rem))] rounded-2xl border border-border bg-card p-3 shadow-xl"
            >
              <div className="mb-2.5 flex items-center justify-between gap-2 px-1">
                <h3 className="text-sm font-semibold text-ink">Hiển thị cột</h3>
                <button
                  type="button"
                  className="text-xs text-ink-muted hover:text-ink"
                  onClick={() => setColumnVisibility(DEFAULT_COLUMN_VISIBILITY)}
                >
                  Mặc định
                </button>
              </div>
              <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                {table.getAllLeafColumns().map((column) => {
                  const header = column.columnDef.header;
                  const label =
                    typeof header === 'string' && header.trim()
                      ? header
                      : column.id;
                  return (
                    <label
                      key={column.id}
                      className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-card px-2.5 py-2 text-sm text-ink hover:bg-canvas"
                    >
                      <input
                        type="checkbox"
                        checked={column.getIsVisible()}
                        onChange={() => {
                          if (
                            column.getIsVisible() &&
                            table.getVisibleLeafColumns().length <= 1
                          ) {
                            return;
                          }
                          column.toggleVisibility();
                        }}
                        className="size-4 shrink-0 accent-emerald-600"
                      />
                      <span className="truncate">{label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="w-full min-w-0 overflow-hidden rounded-card border border-border bg-card shadow-card">
        <div className="max-h-[min(64dvh,42rem)] w-full min-w-0 overflow-auto overscroll-contain">
          <table className="w-full min-w-max table-auto text-sm">
            <thead>
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id} className="border-b border-border">
                  {headerGroup.headers.map((header) => (
                    <th
                      key={header.id}
                      className={cn(
                        'sticky top-0 z-10 whitespace-nowrap bg-card px-2.5 py-3 text-left text-xs font-medium text-ink-subtle',
                        header.column.id === 'amount' && 'text-right',
                      )}
                    >
                      {header.isPlaceholder
                        ? null
                        : flexRender(
                            header.column.columnDef.header,
                            header.getContext(),
                          )}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {loading ? (
                Array.from({ length: 5 }).map((_, rowIndex) => (
                  <tr
                    key={rowIndex}
                    className="border-b border-border last:border-0"
                  >
                    {Array.from({ length: visibleColumnCount }).map(
                      (__, colIndex) => (
                        <td key={colIndex} className="px-3 py-3.5">
                          <Skeleton className="h-4 w-24" />
                        </td>
                      ),
                    )}
                  </tr>
                ))
              ) : rows.length > 0 ? (
                rows.map((row) => (
                  <tr
                    key={row.id}
                    tabIndex={0}
                    onClick={() => onRowClick(row.original)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return;
                      const target = event.target as HTMLElement | null;
                      if (
                        target &&
                        target !== event.currentTarget &&
                        target.closest(
                          'button, a, input, select, textarea, [role="button"]',
                        )
                      ) {
                        return;
                      }
                      event.preventDefault();
                      onRowClick(row.original);
                    }}
                    className="cursor-pointer border-b border-border transition-colors last:border-0 hover:bg-canvas focus-visible:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-purple/40"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td
                        key={cell.id}
                        className="whitespace-nowrap px-2.5 py-3 text-ink"
                      >
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext(),
                        )}
                      </td>
                    ))}
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={visibleColumnCount}>
                    <EmptyState
                      title="Chưa có phiếu thưởng phạt"
                      className="border-0 bg-transparent"
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink-muted">
        <div className="flex flex-wrap items-center gap-3">
          <span className="tabular-nums">Tổng {total} phiếu</span>
          <div className="flex items-center gap-2">
            <label htmlFor="reward-penalty-page-size">Số dòng / trang</label>
            <select
              id="reward-penalty-page-size"
              aria-label="Số dòng mỗi trang"
              value={pageSize}
              onChange={(event) => onPageSizeChange(Number(event.target.value))}
              className="h-9 rounded-xl border border-border bg-card px-2.5 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent-purple/30"
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="icon"
            aria-label="Trang trước"
            onClick={() => onPageChange(Math.max(1, page - 1))}
            disabled={page <= 1 || loading}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span className="whitespace-nowrap tabular-nums">
            Trang {page} / {Math.max(1, totalPages)}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="icon"
            aria-label="Trang sau"
            onClick={() => onPageChange(Math.min(Math.max(1, totalPages), page + 1))}
            disabled={page >= Math.max(1, totalPages) || loading}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
