'use client';

import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { canAccessNavItem, NAV_ITEMS } from '@/lib/nav';
import { useAuthStore } from '@/stores/auth-store';
import { useCompanyBranding } from '@/features/settings/api';

export function Sidebar({ open = false, onClose }: { open?: boolean; onClose?: () => void }) {
  const pathname = usePathname();
  const user = useAuthStore((s) => s.user);
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const { data: branding } = useCompanyBranding();

  const items = NAV_ITEMS.filter((item) => canAccessNavItem(item, hasPermission, user));

  return (
    <>
      {open && (
        <button
          type="button"
          aria-label="Đóng danh mục"
          onClick={onClose}
          className="fixed inset-0 z-20 bg-black/30 md:hidden"
        />
      )}
      <aside
        className={cn(
          'fixed left-0 top-0 z-30 h-dvh w-60 flex-col border-r border-border bg-card md:flex print:hidden',
          open ? 'flex' : 'hidden',
        )}
      >
        <Link
          href="/dashboard"
          className="flex h-16 min-w-0 items-center gap-3 px-5 pr-14"
          onClick={onClose}
        >
          {branding?.logoUrl ? (
            <Image
              src={branding.logoUrl}
              alt=""
              width={36}
              height={36}
              sizes="36px"
              unoptimized
              className="size-9 shrink-0 rounded-xl border border-border bg-card object-contain"
            />
          ) : (
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-ink text-sm font-semibold text-white">
              {(branding?.companyName ?? 'N').trim().charAt(0).toUpperCase()}
            </span>
          )}
          <span className="truncate text-lg font-semibold tracking-tight">
            {branding?.companyName ?? 'Nexus ECM'}
          </span>
        </Link>

        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng danh mục"
          className="absolute right-3 top-3 flex size-9 items-center justify-center rounded-lg text-ink-muted hover:bg-canvas md:hidden"
        >
          <X className="size-4" />
        </button>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-2">
          {items.map((item, index) => {
            // Dashboard root must match exactly; modules match by prefix.
            const active =
              item.href === '/dashboard'
                ? pathname === '/dashboard'
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onClose}
                className={cn(
                  'flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors',
                  item.separatorBefore && index > 0 && 'mt-3 border-t border-border pt-4',
                  active
                    ? item.href === '/dashboard/cham-cong'
                      ? 'bg-accent-purple/15 font-semibold text-purple-900 ring-1 ring-accent-purple/30'
                      : 'bg-canvas font-medium text-ink'
                    : 'text-ink-muted hover:bg-canvas hover:text-ink',
                  item.href === '/dashboard/cham-cong' &&
                    !active &&
                    'bg-accent-purple/5 font-medium text-purple-800 hover:bg-accent-purple/10',
                )}
              >
                <item.icon
                  className={cn(
                    'size-4 shrink-0',
                    item.href === '/dashboard/cham-cong' && 'size-[18px]',
                  )}
                />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-border px-5 py-3 text-xs text-ink-subtle">
          Quản lý chấm công
        </div>
      </aside>
    </>
  );
}
