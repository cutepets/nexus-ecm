'use client';

import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import type { EmployeeListItem } from '@nexus/shared';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useEmployee } from './api';
import { groupEmployeeOptions } from './employee-options';
import { useEmployeeSearch } from './use-employee-search';

export interface EmployeeComboboxProps {
  value: string;
  onChange: (employeeId: string, employee?: EmployeeListItem) => void;
  id?: string;
  /** Gửi kèm FormData qua input ẩn */
  name?: string;
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
  allowClear?: boolean;
  disabled?: boolean;
  required?: boolean;
  /** Tên hiển thị khi giá trị có sẵn từ dữ liệu khác */
  selectedLabel?: string;
  /** Đưa nhân viên của chi nhánh này lên đầu danh sách */
  priorityBranch?: { id: string; name?: string };
  /** Chỉ tìm trong chi nhánh này */
  branchId?: string;
  filterItems?: (items: EmployeeListItem[]) => EmployeeListItem[];
}

export function EmployeeCombobox({
  value,
  onChange,
  id,
  name,
  className,
  placeholder = 'Chọn hoặc tìm theo tên, mã nhân viên',
  ariaLabel,
  allowClear = false,
  disabled = false,
  required = false,
  selectedLabel,
  priorityBranch,
  branchId,
  filterItems = (items) => items,
}: EmployeeComboboxProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [picked, setPicked] = useState<{ id: string; label: string }>();
  const listboxId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  const enabled = open && !disabled;
  const priorityBranchId = priorityBranch?.id;
  const all = useEmployeeSearch(query, enabled, { branchId });
  const preferred = useEmployeeSearch(query, enabled && Boolean(priorityBranchId), {
    branchId: priorityBranchId,
  });
  const isSearching = all.isSearching || preferred.isSearching;
  const isStale = all.isStale || preferred.isStale;
  const isError = all.isError || preferred.isError;
  const { preferredItems, otherItems, remaining } = groupEmployeeOptions({
    all: { items: filterItems(all.items), remaining: all.remaining },
    preferred: priorityBranchId
      ? { items: filterItems(preferred.items), remaining: preferred.remaining }
      : undefined,
    priorityBranchId,
  });
  const options = [...preferredItems, ...otherItems];

  const knownLabel = picked && picked.id === value ? picked.label : selectedLabel;
  const detail = useEmployee(value && !knownLabel ? value : '');
  const label = value ? (knownLabel ?? detail.data?.fullName ?? '') : '';

  const close = () => {
    setOpen(false);
    setQuery('');
    setActiveIndex(0);
  };
  const choose = (employee: EmployeeListItem) => {
    if (isStale) return;
    setPicked({ id: employee.id, label: `${employee.fullName} · ${employee.employeeNo}` });
    onChange(employee.id, employee);
    close();
  };

  // Esc chỉ đóng danh sách, không đóng cả hộp thoại đang chứa ô chọn
  useEffect(() => {
    if (!open) return;
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      setOpen(false);
      setQuery('');
      setActiveIndex(0);
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((index) => Math.max(0, Math.min(options.length - 1, index + step)));
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      const employee = options[activeIndex];
      if (employee) choose(employee);
    }
  };

  const renderOption = (employee: EmployeeListItem, index: number) => (
    <button
      key={employee.id}
      id={`${listboxId}-${index}`}
      data-index={index}
      type="button"
      role="option"
      tabIndex={-1}
      aria-selected={value === employee.id}
      aria-disabled={isStale || undefined}
      className={cn(
        'block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas',
        value === employee.id && 'font-medium',
        index === activeIndex && 'bg-canvas',
        isStale && 'cursor-default opacity-50',
      )}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => choose(employee)}
    >
      <span className="block text-ink">{employee.fullName}</span>
      <span className="block text-xs text-ink-muted">
        {employee.primaryBranch?.id === priorityBranchId && priorityBranchId
          ? employee.employeeNo
          : `${employee.primaryBranch?.name ?? 'Chưa gắn chi nhánh'} · ${employee.employeeNo}`}
      </span>
    </button>
  );

  return (
    <div
      className={cn('relative w-full', className)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) close();
      }}
    >
      {name && <input type="hidden" name={name} value={value} />}
      <input
        id={id}
        className={cn(
          'h-9 min-h-[inherit] w-full rounded-xl border border-border bg-card px-3 text-base text-ink outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent-purple/30 disabled:opacity-50 md:text-sm',
          allowClear && value && 'pr-10',
        )}
        role="combobox"
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-controls={listboxId}
        aria-expanded={open}
        aria-activedescendant={
          open && options.length > 0 ? `${listboxId}-${activeIndex}` : undefined
        }
        autoComplete="off"
        disabled={disabled}
        required={required && !value}
        value={open ? query : label}
        placeholder={label || placeholder}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
          setOpen(true);
        }}
      />
      {allowClear && value && !disabled && (
        <button
          type="button"
          aria-label="Bỏ chọn nhân viên"
          title="Bỏ chọn"
          className="absolute right-2 top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-ink-muted hover:bg-canvas hover:text-ink"
          onClick={() => {
            onChange('');
            close();
          }}
        >
          <X className="size-4" />
        </button>
      )}
      {open && (
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label="Danh sách nhân viên"
          className="absolute left-0 top-full z-[60] mt-1 max-h-64 w-full min-w-56 overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-card-hover"
          onMouseDown={(event) => event.preventDefault()}
        >
          {isSearching && <p className="px-3 py-2 text-xs text-ink-muted">Đang tìm nhân viên…</p>}
          {!isSearching && isError && (
            <p className="px-3 py-3 text-sm text-danger">Không tải được danh sách nhân viên.</p>
          )}
          {!isSearching && !isError && options.length === 0 && (
            <p className="px-3 py-3 text-sm text-ink-muted">Không tìm thấy nhân viên.</p>
          )}
          {preferredItems.length > 0 && (
            <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-ink-subtle">
              Chi nhánh {priorityBranch?.name ?? 'đang chọn'}
            </p>
          )}
          {preferredItems.map((employee, index) => renderOption(employee, index))}
          {priorityBranchId && otherItems.length > 0 && (
            <p className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-ink-subtle">
              Các chi nhánh khác
            </p>
          )}
          {otherItems.map((employee, index) =>
            renderOption(employee, preferredItems.length + index),
          )}
          {!isSearching && remaining > 0 && (
            <p className="px-3 py-2 text-xs text-ink-muted">Còn {remaining} nhân viên khác</p>
          )}
        </div>
      )}
    </div>
  );
}
