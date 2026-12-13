'use client';

import { useEffect, useMemo, useState } from 'react';
import { RotateCcw, Save, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import {
  DEFAULT_MOBILE_NAV_SLOTS,
  getAvailableMobileNavOptions,
  getCenterMobileNavItem,
  getMobileNavShortLabel,
  resolveMobileBottomNavSlots,
  updateMobileBottomNavSlot,
  type MobileBottomNavSlots,
} from '@/components/layout/mobile-bottom-nav.config';
import { useMobileBottomNavSlots, useMobileBottomNavStore } from '@/stores/mobile-bottom-nav.store';

const SLOT_LABELS: readonly [string, string, string, string] = [
  'Ô trái 1',
  'Ô trái 2',
  'Ô phải 1',
  'Ô phải 2',
];

export interface MobileBottomNavSettingsProps {
  variant?: 'section' | 'compact';
  onSaved?: () => void;
}

export function MobileBottomNavSettings({
  variant = 'section',
  onSaved,
}: MobileBottomNavSettingsProps) {
  const user = useAuthStore((state) => state.user);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const effectiveSlots = useMobileBottomNavSlots(user?.id);
  const setUserSlots = useMobileBottomNavStore((state) => state.setUserSlots);
  const resetUserSlots = useMobileBottomNavStore((state) => state.resetUserSlots);

  const availableOptions = useMemo(
    () => getAvailableMobileNavOptions(hasPermission, user),
    [hasPermission, user],
  );
  const centerItem = useMemo(() => getCenterMobileNavItem(), []);
  const CenterIcon = centerItem.icon;

  const resolvedSaved = useMemo(
    () => resolveMobileBottomNavSlots(effectiveSlots, hasPermission, user),
    [effectiveSlots, hasPermission, user],
  );
  const resolvedSavedIds = useMemo<MobileBottomNavSlots>(
    () => [
      resolvedSaved[0]?.id ?? DEFAULT_MOBILE_NAV_SLOTS[0],
      resolvedSaved[1]?.id ?? DEFAULT_MOBILE_NAV_SLOTS[1],
      resolvedSaved[2]?.id ?? DEFAULT_MOBILE_NAV_SLOTS[2],
      resolvedSaved[3]?.id ?? DEFAULT_MOBILE_NAV_SLOTS[3],
    ],
    [resolvedSaved],
  );

  const [draft, setDraft] = useState<MobileBottomNavSlots>(resolvedSavedIds);

  useEffect(() => {
    setDraft(resolvedSavedIds);
  }, [resolvedSavedIds]);

  const previewOptions = useMemo(
    () => resolveMobileBottomNavSlots(draft, hasPermission, user),
    [draft, hasPermission, user],
  );

  const isDirty = draft.some((slotId, index) => slotId !== resolvedSavedIds[index]);
  const isDefault = draft.every((slotId, index) => slotId === DEFAULT_MOBILE_NAV_SLOTS[index]);

  const handleSlotChange = (index: 0 | 1 | 2 | 3, nextId: string) => {
    setDraft((prev) => updateMobileBottomNavSlot(prev, index, nextId));
  };

  const handleSave = () => {
    if (!user?.id) return;
    setUserSlots(user.id, draft);
    toast.success('Đã lưu thanh điều hướng');
    onSaved?.();
  };

  const handleReset = () => {
    if (!user?.id) return;
    resetUserSlots(user.id);
    const nextDefault = resolveMobileBottomNavSlots(DEFAULT_MOBILE_NAV_SLOTS, hasPermission, user);
    setDraft([
      nextDefault[0]?.id ?? DEFAULT_MOBILE_NAV_SLOTS[0],
      nextDefault[1]?.id ?? DEFAULT_MOBILE_NAV_SLOTS[1],
      nextDefault[2]?.id ?? DEFAULT_MOBILE_NAV_SLOTS[2],
      nextDefault[3]?.id ?? DEFAULT_MOBILE_NAV_SLOTS[3],
    ]);
    toast.success('Đã khôi phục mặc định');
  };

  const leftPreview = previewOptions.slice(0, 2);
  const rightPreview = previewOptions.slice(2, 4);

  return (
    <section
      data-mobile-bottom-nav-settings
      data-variant={variant}
      className={cn(
        variant === 'section'
          ? 'rounded-card border border-border bg-card p-4 shadow-card sm:p-5'
          : 'space-y-4',
      )}
    >
      {variant === 'section' ? (
        <div className="mb-4 flex items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-purple/15 text-purple-700">
            <SlidersHorizontal className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-ink">Thanh điều hướng di động</h2>
          </div>
        </div>
      ) : null}

      {/* Visual 5-slot preview with short labels */}
      <div className="rounded-2xl bg-canvas p-3 pt-5">
        <fieldset
          aria-label="Xem trước thanh điều hướng 5 ô"
          className="grid grid-cols-5 items-end rounded-xl border border-border bg-card px-1 pb-2 pt-1.5"
        >
          {leftPreview.map((option) => {
            const Icon = option.icon;
            return (
              <div
                key={`preview-left-${option.id}`}
                title={option.label}
                className="flex min-h-[48px] min-w-0 flex-col items-center justify-end gap-1 px-0.5 text-ink-muted"
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className="max-w-full truncate text-[10px] font-medium leading-tight">
                  {option.shortLabel}
                </span>
              </div>
            );
          })}

          <div
            title={`${centerItem.label} (cố định)`}
            className="flex min-h-[48px] min-w-0 flex-col items-center justify-end gap-1 px-0.5"
          >
            <span className="-mt-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-purple-700 text-white shadow-sm ring-4 ring-card">
              <CenterIcon className="h-[22px] w-[22px] shrink-0" aria-hidden="true" />
            </span>
            <span className="max-w-full truncate text-[10px] font-semibold leading-tight text-purple-700">
              {getMobileNavShortLabel(centerItem.href, centerItem.label)}
            </span>
          </div>

          {rightPreview.map((option) => {
            const Icon = option.icon;
            return (
              <div
                key={`preview-right-${option.id}`}
                title={option.label}
                className="flex min-h-[48px] min-w-0 flex-col items-center justify-end gap-1 px-0.5 text-ink-muted"
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className="max-w-full truncate text-[10px] font-medium leading-tight">
                  {option.shortLabel}
                </span>
              </div>
            );
          })}
        </fieldset>
        <div className="mt-2 grid grid-cols-5 text-center text-[11px] font-medium text-ink-subtle">
          <span className="truncate px-0.5">Trái 1</span>
          <span className="truncate px-0.5">Trái 2</span>
          <span className="truncate px-0.5 font-semibold text-purple-700">Chấm công</span>
          <span className="truncate px-0.5">Phải 1</span>
          <span className="truncate px-0.5">Phải 2</span>
        </div>
      </div>

      {/* 4 side slot selectors */}
      <div
        className={cn(
          'grid gap-3',
          variant === 'section' ? 'mt-4 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2',
        )}
      >
        {([0, 1, 2, 3] as const).map((slotIndex) => {
          const currentValue = draft[slotIndex];
          const otherSelected = new Set(draft.filter((_, idx) => idx !== slotIndex));
          const selectId = `mobile-nav-slot-${variant}-${slotIndex}`;
          return (
            <div key={SLOT_LABELS[slotIndex]} className="min-w-0 space-y-1">
              <label htmlFor={selectId} className="block text-sm font-medium text-ink">
                {SLOT_LABELS[slotIndex]}
              </label>
              <Select
                id={selectId}
                aria-label={SLOT_LABELS[slotIndex]}
                value={currentValue}
                className="min-h-11 w-full bg-card"
                onChange={(event) => handleSlotChange(slotIndex, event.target.value)}
              >
                {availableOptions.map((option) => (
                  <option key={option.id} value={option.id} disabled={otherSelected.has(option.id)}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </div>
          );
        })}
      </div>

      {/* Actions */}
      <div className="mt-4 flex items-center justify-end gap-2">
        <Button
          type="button"
          variant="secondary"
          className="min-h-11"
          disabled={!user?.id || (isDefault && !isDirty)}
          onClick={handleReset}
        >
          <RotateCcw className="size-4" aria-hidden="true" />
          Khôi phục
        </Button>
        <Button
          type="button"
          className="min-h-11"
          disabled={!user?.id || !isDirty}
          onClick={handleSave}
        >
          <Save className="size-4" aria-hidden="true" />
          Lưu
        </Button>
      </div>
    </section>
  );
}

export function MobileBottomNavSettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[min(28rem,92vw)] p-4 sm:p-6">
        <DialogTitle className="pr-10 !text-lg">Thanh điều hướng</DialogTitle>
        <DialogDescription className="sr-only">
          Chọn 4 mục hiển thị hai bên nút Chấm công trên thanh chân trang di động.
        </DialogDescription>
        <div className="mt-4">
          <MobileBottomNavSettings variant="compact" onSaved={() => onOpenChange(false)} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
