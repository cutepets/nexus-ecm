'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { SlidersHorizontal, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import {
  FIXED_CENTER_MOBILE_NAV_HREF,
  getCenterMobileNavItem,
  getMobileNavShortLabel,
  getMoreSheetNavItems,
  isMobileNavRouteActive,
  resolveMobileBottomNavSlots,
  type MobileNavOption,
} from '@/components/layout/mobile-bottom-nav.config';
import { useMobileBottomNavSlots } from '@/stores/mobile-bottom-nav.store';
import { MobileBottomNavSettingsDialog } from '@/components/layout/mobile-bottom-nav-settings';

export function MobileBottomNav() {
  const pathname = usePathname() ?? '';
  const user = useAuthStore((state) => state.user);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const savedSlots = useMobileBottomNavSlots(user?.id);

  const [moreOpen, setMoreOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const centerItem = useMemo(() => getCenterMobileNavItem(), []);
  const CenterIcon = centerItem.icon;

  const resolvedSlots = useMemo(
    () => resolveMobileBottomNavSlots(savedSlots, hasPermission, user),
    [hasPermission, savedSlots, user],
  );

  const moreItems = useMemo(
    () => getMoreSheetNavItems(resolvedSlots, hasPermission, user),
    [hasPermission, resolvedSlots, user],
  );

  useEffect(() => {
    if (pathname) setMoreOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moreOpen]);

  const leftSlots = resolvedSlots.slice(0, 2);
  const rightSlots = resolvedSlots.slice(2, 4);
  const centerActive = isMobileNavRouteActive(pathname, FIXED_CENTER_MOBILE_NAV_HREF);
  const centerShortLabel = getMobileNavShortLabel(centerItem.href, centerItem.label);

  const renderSideSlot = (option: MobileNavOption, index: number) => {
    const Icon = option.icon;

    if (option.isMore || !option.href) {
      return (
        <button
          key={`slot-${index}-${option.id}`}
          type="button"
          aria-label={option.label}
          title={option.label}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
          className={cn(
            'relative flex min-h-[56px] w-full min-w-0 touch-manipulation flex-col items-center justify-end gap-1 px-1 pb-1.5 pt-2 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500/40',
            moreOpen ? 'text-purple-700' : 'text-ink-muted hover:text-ink',
          )}
        >
          {moreOpen ? (
            <span
              aria-hidden="true"
              className="absolute top-0 h-0.5 w-7 rounded-full bg-purple-700"
            />
          ) : null}
          <Icon aria-hidden="true" className="h-[22px] w-[22px] shrink-0" />
          <span
            className={cn(
              'max-w-full truncate whitespace-nowrap text-[11px] leading-tight',
              moreOpen ? 'font-semibold' : 'font-medium',
            )}
          >
            {option.shortLabel}
          </span>
        </button>
      );
    }

    const active = isMobileNavRouteActive(pathname, option.href);
    return (
      <Link
        key={`slot-${index}-${option.id}`}
        href={option.href}
        aria-label={option.label}
        title={option.label}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'relative flex min-h-[56px] w-full min-w-0 touch-manipulation flex-col items-center justify-end gap-1 px-1 pb-1.5 pt-2 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500/40',
          active ? 'text-purple-700' : 'text-ink-muted hover:text-ink',
        )}
      >
        {active ? (
          <span
            aria-hidden="true"
            className="absolute top-0 h-0.5 w-7 rounded-full bg-purple-700"
          />
        ) : null}
        <Icon aria-hidden="true" className="h-[22px] w-[22px] shrink-0" />
        <span
          className={cn(
            'max-w-full truncate whitespace-nowrap text-[11px] leading-tight',
            active ? 'font-semibold' : 'font-medium',
          )}
        >
          {option.shortLabel}
        </span>
      </Link>
    );
  };

  return (
    <>
      <nav
        data-mobile-bottom-nav
        aria-label="Điều hướng di động"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 pb-[max(0.75rem,calc(0.375rem+env(safe-area-inset-bottom)))] shadow-[0_-2px_10px_rgba(0,0,0,0.05)] backdrop-blur-md md:hidden print:hidden"
      >
        <div className="grid grid-cols-5 items-end">
          {leftSlots.map((slot, index) => renderSideSlot(slot, index))}

          <Link
            href={FIXED_CENTER_MOBILE_NAV_HREF}
            aria-label={centerItem.label}
            title={centerItem.label}
            aria-current={centerActive ? 'page' : undefined}
            className="relative flex min-h-[56px] w-full min-w-0 touch-manipulation flex-col items-center justify-end gap-1 px-1 pb-1.5 pt-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500/40"
          >
            <span
              className={cn(
                '-mt-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-purple-700 text-white shadow-md shadow-purple-700/25 ring-4 ring-card transition-transform duration-150 active:scale-95',
                centerActive && 'ring-purple-200',
              )}
            >
              <CenterIcon aria-hidden="true" className="h-6 w-6 shrink-0" />
            </span>
            <span
              className={cn(
                'max-w-full truncate whitespace-nowrap text-[11px] leading-tight',
                centerActive ? 'font-semibold text-purple-700' : 'font-medium text-ink-muted',
              )}
            >
              {centerShortLabel}
            </span>
          </Link>

          {rightSlots.map((slot, index) => renderSideSlot(slot, index + 2))}
        </div>
      </nav>

      {moreOpen ? (
        <div
          data-mobile-more-sheet
          role="dialog"
          aria-modal="true"
          aria-label="Danh mục"
          className="fixed inset-0 z-50 flex flex-col justify-end md:hidden print:hidden"
        >
          <button
            type="button"
            aria-label="Đóng danh mục"
            onClick={() => setMoreOpen(false)}
            className="fixed inset-0 bg-ink/45 transition-opacity duration-150"
          />

          <div className="relative z-10 flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-card border-t border-border bg-card shadow-card-hover overscroll-contain">
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
              <h2 className="text-base font-semibold text-ink">Danh mục</h2>
              <button
                type="button"
                aria-label="Đóng danh mục"
                onClick={() => setMoreOpen(false)}
                className="inline-flex size-11 shrink-0 touch-manipulation items-center justify-center rounded-xl text-ink-muted hover:bg-canvas hover:text-ink"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
              {moreItems.length > 0 ? (
                <div className="grid grid-cols-2 gap-2.5">
                  {moreItems.map((item) => {
                    const Icon = item.icon;
                    const active = isMobileNavRouteActive(pathname, item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        aria-current={active ? 'page' : undefined}
                        onClick={() => setMoreOpen(false)}
                        className={cn(
                          'flex min-h-[52px] min-w-0 items-center gap-3 rounded-xl border px-3 py-2.5 text-sm font-medium transition-colors',
                          active
                            ? 'border-purple-200 bg-accent-purple/15 text-purple-900'
                            : 'border-border bg-canvas/60 text-ink hover:bg-canvas',
                        )}
                      >
                        <Icon
                          aria-hidden="true"
                          className={cn(
                            'size-5 shrink-0',
                            active ? 'text-purple-700' : 'text-ink-muted',
                          )}
                        />
                        <span className="min-w-0 truncate">{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              ) : (
                <p className="rounded-xl bg-canvas px-4 py-5 text-center text-sm text-ink-muted">
                  Tất cả mục đã ghim dưới thanh điều hướng.
                </p>
              )}
            </div>

            <div className="border-t border-border bg-card px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setSettingsOpen(true);
                }}
                className="flex min-h-11 w-full touch-manipulation items-center justify-center gap-2 rounded-xl border border-border bg-canvas px-4 text-sm font-medium text-ink transition-colors hover:bg-border/50"
              >
                <SlidersHorizontal className="size-4 shrink-0 text-purple-700" aria-hidden="true" />
                <span>Tùy chỉnh thanh dưới</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <MobileBottomNavSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </>
  );
}
