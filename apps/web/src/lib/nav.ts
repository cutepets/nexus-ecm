import {
  LayoutDashboard, Users, Fingerprint, ClipboardCheck, CalendarDays, FolderKanban,
  ListTodo, FileText, MessagesSquare, UserRoundPlus, Calculator, Award, Banknote, type LucideIcon,
} from 'lucide-react';
import { PAYROLL_ADJUSTMENT_PERMISSIONS } from '@nexus/shared';

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  permission?: string;
  anyPermissions?: readonly string[];
  permissionGroups?: readonly (readonly string[])[];
  separatorBefore?: boolean;
}

/** Điều hướng cho bản Nhân sự và Chấm công. */
export const NAV_ITEMS: NavItem[] = [
  { label: 'Chấm công', href: '/dashboard/cham-cong', icon: Fingerprint, permission: 'attendance:read' },
  { label: 'Tổng quan', href: '/dashboard', icon: LayoutDashboard, separatorBefore: true },
  { label: 'Xếp ca', href: '/dashboard/lich', icon: CalendarDays, permission: 'attendance:read', separatorBefore: true },
  { label: 'Bảng công', href: '/dashboard/bang-cong', icon: Calculator, permissionGroups: [['attendance:update'], ['attendance:review'], ['timesheet:read']] },
  { label: 'Bảng lương', href: '/dashboard/bang-luong', icon: Banknote, permission: 'payroll:read' },
  { label: 'Thưởng phạt', href: '/dashboard/thuong-phat', icon: Award, permission: PAYROLL_ADJUSTMENT_PERMISSIONS.READ },
  { label: 'Phiếu duyệt', href: '/dashboard/phe-duyet', icon: ClipboardCheck, permissionGroups: [['leave:approve'], ['leave:read'], ['leave:create'], ['attendance:read'], ['attendance:create'], ['attendance:review'], ['attendance:update']] },
  { label: 'Nhân viên', href: '/dashboard/nhan-vien', icon: Users, permission: 'employee:read', separatorBefore: true },
  { label: 'Ứng viên', href: '/dashboard/ung-vien', icon: UserRoundPlus, permission: 'candidate:read' },
  { label: 'Dự án', href: '/dashboard/du-an', icon: FolderKanban, permission: 'project:read', separatorBefore: true },
  { label: 'Công việc', href: '/dashboard/cong-viec', icon: ListTodo, permission: 'task:read' },
  { label: 'Tài liệu', href: '/dashboard/tai-lieu', icon: FileText, permission: 'document:read' },
  { label: 'Trò chuyện', href: '/dashboard/chat', icon: MessagesSquare, permission: 'chat:read' },
];

export function canAccessNavItem(item: NavItem, hasPermission: (permission: string) => boolean) {
  if (item.permission && !hasPermission(item.permission)) return false;
  if (item.permissionGroups?.length && !item.permissionGroups.some((group) => group.every(hasPermission))) return false;
  return !item.anyPermissions?.length || item.anyPermissions.some(hasPermission);
}

export function findNavItemForPath(pathname: string) {
  const routeAccessItems: NavItem[] = [
    {
      label: 'Cài đặt', href: '/dashboard/cai-dat', icon: CalendarDays,
      anyPermissions: ['company:read', 'storage:read', 'security:read', 'settings:read', 'audit:read', 'branch:read', 'attendance-policy:read', 'payroll:read', PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE, 'integration:read', 'rbac:read'],
    },
    { label: 'Phân quyền', href: '/dashboard/phan-quyen', icon: CalendarDays, permission: 'rbac:read' },
  ];
  return [...NAV_ITEMS, ...routeAccessItems]
    .filter((item) => pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(`${item.href}/`)))
    .sort((left, right) => right.href.length - left.href.length)[0];
}
