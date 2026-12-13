import { LayoutGrid, Settings, type LucideIcon } from 'lucide-react';
import type { AuthUser } from '@nexus/shared';
import { canAccessNavItem, NAV_ITEMS, type NavItem } from '@/lib/nav';
import { canAccessSettings } from '@/features/settings/permissions';

export const MOBILE_NAV_MORE_ID = '__more__' as const;
export const FIXED_CENTER_MOBILE_NAV_HREF = '/dashboard/cham-cong' as const;

export type MobileBottomNavSlotId = string;
export type MobileBottomNavSlots = [
  MobileBottomNavSlotId,
  MobileBottomNavSlotId,
  MobileBottomNavSlotId,
  MobileBottomNavSlotId,
];

export const DEFAULT_MOBILE_NAV_SLOTS: MobileBottomNavSlots = [
  '/dashboard',
  '/dashboard/lich',
  '/dashboard/bang-cong',
  MOBILE_NAV_MORE_ID,
];

export interface MobileNavOption {
  id: MobileBottomNavSlotId;
  label: string;
  shortLabel: string;
  href: string | null;
  icon: LucideIcon;
  isMore?: boolean;
  navItem?: NavItem;
}

const MOBILE_NAV_SHORT_LABELS: Readonly<Record<string, string>> = {
  '/dashboard': 'Tổng quan',
  '/dashboard/cham-cong': 'Chấm công',
  '/dashboard/lich': 'Lịch',
  '/dashboard/bang-cong': 'Công',
  '/dashboard/bang-luong': 'Lương',
  '/dashboard/thuong-phat': 'Thưởng',
  '/dashboard/phe-duyet': 'Duyệt',
  '/dashboard/nhan-vien': 'Nhân viên',
  '/dashboard/ung-vien': 'Ứng viên',
  '/dashboard/du-an': 'Dự án',
  '/dashboard/cong-viec': 'Việc',
  '/dashboard/tai-lieu': 'Tài liệu',
  '/dashboard/thong-bao': 'Thông báo',
  '/dashboard/cai-dat': 'Cài đặt',
  [MOBILE_NAV_MORE_ID]: 'Thêm',
};

export function getMobileNavShortLabel(id: string, fallbackLabel: string): string {
  return MOBILE_NAV_SHORT_LABELS[id] ?? fallbackLabel;
}

const SETTINGS_MOBILE_NAV_ITEM: NavItem = {
  label: 'Cài đặt',
  href: '/dashboard/cai-dat',
  icon: Settings,
  customCheck: (user) => canAccessSettings(user),
};

export const MORE_MOBILE_NAV_OPTION: MobileNavOption = {
  id: MOBILE_NAV_MORE_ID,
  label: 'Thêm',
  shortLabel: 'Thêm',
  href: null,
  icon: LayoutGrid,
  isMore: true,
};

const ALL_NAV_ITEMS: readonly NavItem[] = [...NAV_ITEMS, SETTINGS_MOBILE_NAV_ITEM];

export function getCenterMobileNavItem(): NavItem {
  const found = NAV_ITEMS.find((item) => item.href === FIXED_CENTER_MOBILE_NAV_HREF);
  if (found) return found;
  return NAV_ITEMS[0];
}

export const MOBILE_NAV_CATALOG: readonly MobileNavOption[] = [
  ...ALL_NAV_ITEMS.filter((item) => item.href !== FIXED_CENTER_MOBILE_NAV_HREF).map((item) => ({
    id: item.href,
    label: item.label,
    shortLabel: getMobileNavShortLabel(item.href, item.label),
    href: item.href,
    icon: item.icon,
    navItem: item,
  })),
  MORE_MOBILE_NAV_OPTION,
];

const MOBILE_NAV_OPTION_BY_ID = new Map<string, MobileNavOption>(
  MOBILE_NAV_CATALOG.map((option) => [option.id, option]),
);

export function getMobileNavOptionById(id: string): MobileNavOption | undefined {
  return MOBILE_NAV_OPTION_BY_ID.get(id);
}

export function getAvailableMobileNavOptions(
  hasPermission: (permission: string) => boolean,
  user?: AuthUser | null,
): MobileNavOption[] {
  return MOBILE_NAV_CATALOG.filter((option) => {
    if (option.isMore) return true;
    if (!option.navItem) return false;
    return canAccessNavItem(option.navItem, hasPermission, user);
  });
}

export const LEGACY_MOBILE_NAV_SLOT_ALIASES: Readonly<Record<string, string>> = {
  '/dashboard/chat': '/dashboard/thong-bao',
};

export function normalizeLegacyMobileNavSlotId(rawId: string): string {
  const trimmed = rawId.trim();
  if (!trimmed) return '';
  if (trimmed === '/dashboard/chat' || trimmed.startsWith('/dashboard/chat/')) {
    return '/dashboard/thong-bao';
  }
  return LEGACY_MOBILE_NAV_SLOT_ALIASES[trimmed] ?? trimmed;
}

export function sanitizeMobileBottomNavSlots(
  rawSlots: readonly string[] | null | undefined,
): MobileBottomNavSlots {
  const validIds = new Set(MOBILE_NAV_CATALOG.map((option) => option.id));
  const picked: string[] = [];
  const used = new Set<string>();

  const tryPush = (candidate: string | undefined) => {
    const normalized = candidate ? normalizeLegacyMobileNavSlotId(candidate) : '';
    if (!normalized || normalized === FIXED_CENTER_MOBILE_NAV_HREF) return;
    if (!validIds.has(normalized) || used.has(normalized)) return;
    used.add(normalized);
    picked.push(normalized);
  };

  if (Array.isArray(rawSlots)) {
    for (const slot of rawSlots) {
      if (picked.length >= 4) break;
      if (typeof slot === 'string') tryPush(slot.trim());
    }
  }

  for (const fallback of DEFAULT_MOBILE_NAV_SLOTS) {
    if (picked.length >= 4) break;
    tryPush(fallback);
  }

  for (const option of MOBILE_NAV_CATALOG) {
    if (picked.length >= 4) break;
    tryPush(option.id);
  }

  return [
    picked[0] ?? DEFAULT_MOBILE_NAV_SLOTS[0],
    picked[1] ?? DEFAULT_MOBILE_NAV_SLOTS[1],
    picked[2] ?? DEFAULT_MOBILE_NAV_SLOTS[2],
    picked[3] ?? DEFAULT_MOBILE_NAV_SLOTS[3],
  ];
}

export function updateMobileBottomNavSlot(
  currentSlots: MobileBottomNavSlots,
  slotIndex: 0 | 1 | 2 | 3,
  nextId: MobileBottomNavSlotId,
): MobileBottomNavSlots {
  if (nextId === FIXED_CENTER_MOBILE_NAV_HREF || !MOBILE_NAV_OPTION_BY_ID.has(nextId)) {
    return currentSlots;
  }
  const duplicateIndex = currentSlots.findIndex(
    (value, index) => index !== slotIndex && value === nextId,
  );
  if (duplicateIndex !== -1) {
    return currentSlots;
  }
  const next: MobileBottomNavSlots = [...currentSlots];
  next[slotIndex] = nextId;
  return next;
}

export function resolveMobileBottomNavSlots(
  savedSlots: readonly string[] | null | undefined,
  hasPermission: (permission: string) => boolean,
  user?: AuthUser | null,
): MobileNavOption[] {
  const permittedOptions = getAvailableMobileNavOptions(hasPermission, user);
  const permittedById = new Map(permittedOptions.map((option) => [option.id, option]));
  const sanitized = sanitizeMobileBottomNavSlots(savedSlots);

  const resolved: MobileNavOption[] = [];
  const used = new Set<string>();

  const pushIfPermitted = (id: string) => {
    if (resolved.length >= 4) return;
    if (id === FIXED_CENTER_MOBILE_NAV_HREF || used.has(id)) return;
    const option = permittedById.get(id);
    if (!option) return;
    used.add(id);
    resolved.push(option);
  };

  for (const id of sanitized) {
    pushIfPermitted(id);
  }

  for (const id of DEFAULT_MOBILE_NAV_SLOTS) {
    pushIfPermitted(id);
  }

  for (const option of permittedOptions) {
    pushIfPermitted(option.id);
  }

  // Keep 4 side slots symmetric even for minimal accounts with < 4 permitted modules.
  while (resolved.length < 4) {
    resolved.push(MORE_MOBILE_NAV_OPTION);
  }

  return resolved;
}

export function getMoreSheetNavItems(
  pinnedSlots: readonly MobileNavOption[],
  hasPermission: (permission: string) => boolean,
  user?: AuthUser | null,
): NavItem[] {
  const pinnedHrefs = new Set<string>([FIXED_CENTER_MOBILE_NAV_HREF]);
  for (const slot of pinnedSlots) {
    if (slot.href) pinnedHrefs.add(slot.href);
  }

  return ALL_NAV_ITEMS.filter(
    (item) => !pinnedHrefs.has(item.href) && canAccessNavItem(item, hasPermission, user),
  );
}

export function isMobileNavRouteActive(pathname: string, href: string): boolean {
  if (href === '/dashboard') return pathname === '/dashboard';
  return pathname === href || pathname.startsWith(`${href}/`);
}
