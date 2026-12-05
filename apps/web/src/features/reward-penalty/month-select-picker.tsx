'use client';

import * as React from 'react';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatPayrollMonthFullLabel, vnCurrentPayrollMonth } from './helpers';

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

export interface MonthSelectPickerProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  allowClear?: boolean;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  align?: 'left' | 'right';
  'aria-label'?: string;
}

function parseYearMonth(ym: string): { year: number; month: number } | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(ym.trim());
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]) };
}

function toYearMonth(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function MonthSelectPicker({
  id,
  value,
  onChange,
  placeholder = 'Tất cả tháng',
  allowClear = false,
  disabled = false,
  className,
  triggerClassName,
  align = 'left',
  'aria-label': ariaLabel = 'Chọn tháng lương',
}: MonthSelectPickerProps) {
  const currentYm = React.useMemo(() => vnCurrentPayrollMonth(), []);
  const currentParsed = React.useMemo(
    () => parseYearMonth(currentYm) ?? { year: 2026, month: 12 },
    [currentYm],
  );
  const selected = React.useMemo(() => parseYearMonth(value), [value]);

  const [open, setOpen] = React.useState(false);
  const [viewYear, setViewYear] = React.useState<number>(
    () => selected?.year ?? currentParsed.year,
  );
  const containerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (open) {
      setViewYear(selected?.year ?? currentParsed.year);
    }
  }, [open, selected?.year, currentParsed.year]);

  React.useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !containerRef.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  const displayText = selected ? formatPayrollMonthFullLabel(value) : '';

  const handleSelectMonth = (month: number) => {
    onChange(toYearMonth(viewYear, month));
    setOpen(false);
  };

  const handleSelectCurrentMonth = () => {
    onChange(currentYm);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className={cn('relative inline-block', className)}>
      <div
        className={cn(
          'flex h-9 w-full min-w-[228px] items-center rounded-xl border border-border bg-card text-sm text-ink transition-colors',
          'focus-within:border-accent-purple focus-within:ring-2 focus-within:ring-accent-purple/25',
          disabled && 'cursor-not-allowed opacity-50',
          triggerClassName,
        )}
      >
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="flex h-full min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-3 text-left outline-none hover:bg-canvas/60 disabled:cursor-not-allowed"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Calendar
              className="size-4 shrink-0 text-ink-subtle"
              aria-hidden="true"
            />
            <span
              className={cn(
                'whitespace-nowrap',
                displayText ? 'font-medium text-ink' : 'text-ink-subtle',
              )}
            >
              {displayText || placeholder}
            </span>
          </span>

          <ChevronDown
            className={cn(
              'size-4 shrink-0 text-ink-subtle transition-transform',
              open && 'rotate-180',
            )}
            aria-hidden="true"
          />
        </button>

        {allowClear && value && !disabled ? (
          <button
            type="button"
            aria-label="Xóa lọc tháng"
            title="Xóa lọc tháng"
            onClick={() => {
              onChange('');
              setOpen(false);
            }}
            className="mr-1.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-canvas hover:text-ink"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {open ? (
        <div
          role="dialog"
          aria-label="Bảng chọn tháng và năm"
          className={cn(
            'absolute top-full z-[60] mt-1.5 w-72 rounded-2xl border border-border bg-card p-3 shadow-xl',
            align === 'right' ? 'right-0' : 'left-0',
          )}
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <button
              type="button"
              aria-label="Năm trước"
              onClick={() => setViewYear((y) => Math.max(2020, y - 1))}
              className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-card text-ink-muted transition-colors hover:bg-canvas hover:text-ink"
            >
              <ChevronLeft className="size-4" />
            </button>
            <span className="text-sm font-semibold tabular-nums text-ink">
              Năm {viewYear}
            </span>
            <button
              type="button"
              aria-label="Năm sau"
              onClick={() => setViewYear((y) => Math.min(2099, y + 1))}
              className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-card text-ink-muted transition-colors hover:bg-canvas hover:text-ink"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {MONTHS.map((month) => {
              const isSelected =
                selected?.year === viewYear && selected?.month === month;
              const isCurrent =
                currentParsed.year === viewYear && currentParsed.month === month;
              return (
                <button
                  key={month}
                  type="button"
                  onClick={() => handleSelectMonth(month)}
                  className={cn(
                    'rounded-xl px-2 py-2 text-xs font-medium transition-colors',
                    isSelected
                      ? 'bg-ink text-white shadow-sm'
                      : isCurrent
                        ? 'border border-accent-purple/40 bg-accent-purple/10 text-purple-800 hover:bg-accent-purple/20'
                        : 'bg-canvas/70 text-ink hover:bg-canvas',
                  )}
                >
                  Tháng {String(month).padStart(2, '0')}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border pt-2.5">
            <button
              type="button"
              onClick={handleSelectCurrentMonth}
              className="rounded-lg px-2 py-1 text-xs font-medium text-purple-700 hover:bg-accent-purple/10"
            >
              Tháng này
            </button>
            {allowClear ? (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setOpen(false);
                }}
                className="rounded-lg px-2 py-1 text-xs font-medium text-ink-muted hover:bg-canvas hover:text-ink"
              >
                Tất cả tháng
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
