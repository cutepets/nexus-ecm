'use client';

import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Eye } from 'lucide-react';
import { DataTable } from '@/components/shared/data-table';
import { ListPager } from '@/components/shared/list-pager';
import { useServerPagination, useServerTable } from '@/components/shared/use-server-table';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useAuditLogs, type AuditLog } from '@/features/dashboard/api';
import { formatDate } from '@/lib/utils';
import { SettingsCard } from './ui';

// ============================================================================
// 1. KÊNH & MẪU THÔNG BÁO (`notification-channels`)
// ============================================================================

export { NotificationChannelsSettingsSection } from './notification-channels-settings';

// ============================================================================
// 2. TÍCH HỢP (`integration`)
// ============================================================================

export { IntegrationSettingsSection } from './integration-settings';

// ============================================================================
// 3. SAO LƯU & BẢO TRÌ (`backup-maintenance`)
// ============================================================================

export { BackupMaintenanceSection } from './backup-maintenance-settings';

// ============================================================================
// 4. LỊCH SỬ (`audit-log`)
// ============================================================================

const AUDIT_ENTITY_GROUPS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: 'Tất cả dữ liệu' },
  {
    value: 'CompanySetting,CompanyHoliday,WorkCalendarSetting',
    label: 'Cài đặt công ty',
  },
  {
    value:
      'PayrollSetting,PayrollSettings,PayrollPolicySettings,SocialInsuranceSettings,AttendancePenaltySettings,PayrollCutoffSettings',
    label: 'Lương thưởng',
  },
  {
    value:
      'AttendancePolicy,AttendanceRuleSettings,TimesheetCutoffSettings,WorkSchedule,WorkScheduleOrder',
    label: 'Chấm công & Ca làm',
  },
  {
    value: 'Branch,BranchOrder,Department,Position,LeaveType,LeaveTypeOrder,HrProbationSettings',
    label: 'Chi nhánh & Nhân sự',
  },
  { value: 'RewardPenaltyReason', label: 'Thưởng phạt' },
  {
    value:
      'IntegrationSetting,IntegrationApiKey,IntegrationKpiField,IntegrationWebhookSubscription,IntegrationWebhookDelivery',
    label: 'Tích hợp',
  },
  {
    value:
      'StorageSettings,StorageMigration,StorageOrphans,OperationalDataRange,SystemConfigBackup',
    label: 'Lưu trữ & Bảo trì',
  },
  {
    value: 'RoleAssignmentRule,RoleAssignmentRules',
    label: 'Vai trò & Quyền',
  },
  {
    value:
      'IpSecuritySettings,IpAllowlistEntry,LoginIpControl,SessionPolicySettings,UserSession,PasswordPolicySettings',
    label: 'Bảo mật',
  },
  {
    value: 'NotificationChannelSettings,NotificationSmtpTest,NotificationTemplate',
    label: 'Thông báo & SMTP',
  },
  { value: 'Employee', label: 'Nhân viên' },
  { value: 'Attendance', label: 'Bảng công' },
];

const AUDIT_ACTION_LABEL: Record<string, string> = {
  CREATE: 'Tạo mới',
  UPDATE: 'Cập nhật',
  DELETE: 'Xóa',
  APPROVE: 'Phê duyệt',
  REJECT: 'Từ chối',
  LOGIN: 'Đăng nhập',
  LOGOUT: 'Đăng xuất',
  EXPORT: 'Xuất dữ liệu',
};

const AUDIT_SORTABLE_COLUMNS = ['action', 'entity', 'when'] as const;

function formatJsonBlock(value: unknown): string {
  if (value === null || value === undefined) return '—';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function AuditLogSettingsSection({ canRead }: { canRead: boolean }) {
  const [entityType, setEntityType] = useState('');
  const [action, setAction] = useState('');
  const [detailLog, setDetailLog] = useState<AuditLog | null>(null);

  const table = useServerTable(`${entityType}|${action}`);
  const { data, isLoading, isError, isPlaceholderData } = useAuditLogs(
    {
      entityType: entityType || undefined,
      action: action || undefined,
      ...table.params,
      sortBy: table.params.sortBy === 'when' ? 'createdAt' : table.params.sortBy,
    },
    canRead,
  );
  const pagination = useServerPagination(table, data, isPlaceholderData);
  const logs = isError ? [] : (data?.items ?? []);
  const emptyTitle = isError
    ? 'Không tải được nhật ký'
    : table.params.search
      ? 'Không tìm thấy nhật ký'
      : 'Chưa có nhật ký kiểm toán';

  const columns = useMemo<ColumnDef<AuditLog>[]>(
    () => [
      {
        id: 'actor',
        header: 'Người thực hiện',
        cell: ({ row }) => row.original.actor?.fullName ?? 'Hệ thống',
      },
      {
        accessorKey: 'action',
        header: 'Thao tác',
        cell: ({ row }) => <StatusBadge status={row.original.action} />,
      },
      {
        accessorKey: 'entity',
        header: 'Dữ liệu',
        cell: ({ row }) => <span className="font-medium text-ink">{row.original.entity}</span>,
      },
      {
        id: 'when',
        accessorKey: 'createdAt',
        header: 'Thời gian',
        cell: ({ row }) => formatDate(row.original.createdAt),
      },
      {
        id: 'detail',
        header: '',
        cell: ({ row }) => (
          <div className="text-right">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setDetailLog(row.original)}
            >
              <Eye className="size-3.5" /> Chi tiết
            </Button>
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <SettingsCard
      title="Nhật ký kiểm toán"
      subtitle="Lọc theo nhóm dữ liệu, loại thao tác và xem chi tiết giá trị trước / sau."
    >
      <div className="mb-4 flex flex-wrap gap-3">
        <Select
          aria-label="Lọc theo nhóm dữ liệu"
          value={entityType}
          onChange={(e) => setEntityType(e.target.value)}
          className="w-full sm:w-64"
        >
          {AUDIT_ENTITY_GROUPS.map((group) => (
            <option key={group.value || 'all'} value={group.value}>
              {group.label}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Lọc theo thao tác"
          value={action}
          onChange={(e) => setAction(e.target.value)}
          className="w-full sm:w-44"
        >
          <option value="">Tất cả thao tác</option>
          {Object.entries(AUDIT_ACTION_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </div>

      {/* Mobile card list */}
      <div className="space-y-2.5 sm:hidden">
        <Input
          value={table.searchInput}
          onChange={(event) => table.setSearchInput(event.target.value)}
          placeholder="Tìm trong nhật ký…"
          aria-label="Tìm trong nhật ký"
        />
        {isLoading ? (
          <p className="text-sm text-ink-muted">Đang tải nhật ký…</p>
        ) : logs.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-ink-muted">
            {emptyTitle}
          </p>
        ) : (
          logs.map((item) => (
            <div
              key={item.id}
              className="space-y-2 rounded-xl border border-border bg-canvas/40 p-3.5 text-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-ink">{item.entity}</p>
                  <p className="text-xs text-ink-muted">
                    {item.actor?.fullName ?? 'Hệ thống'} · {formatDate(item.createdAt)}
                  </p>
                </div>
                <StatusBadge status={item.action} />
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setDetailLog(item)}
                >
                  <Eye className="size-3.5" /> Chi tiết
                </Button>
              </div>
            </div>
          ))
        )}
        {isError ? null : <ListPager {...pagination} />}
      </div>

      {/* Desktop DataTable */}
      <div className="hidden sm:block">
        <DataTable
          tableId="audit-log"
          columns={columns}
          data={logs}
          loading={isLoading}
          searchPlaceholder="Tìm trong nhật ký…"
          manualSearch={{ value: table.searchInput, onChange: table.setSearchInput }}
          manualPagination={pagination}
          manualSorting={{
            sorting: table.sorting,
            onSortingChange: table.setSorting,
            sortableIds: AUDIT_SORTABLE_COLUMNS,
          }}
          emptyTitle={emptyTitle}
        />
      </div>

      <Dialog
        open={Boolean(detailLog)}
        onOpenChange={(open) => {
          if (!open) setDetailLog(null);
        }}
      >
        <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto p-5 sm:p-6">
          <DialogTitle>Chi tiết nhật ký kiểm toán</DialogTitle>
          <DialogDescription>
            {detailLog ? (
              <span>
                {detailLog.entity} · {AUDIT_ACTION_LABEL[detailLog.action] ?? detailLog.action} ·{' '}
                {detailLog.actor?.fullName ?? 'Hệ thống'} · {formatDate(detailLog.createdAt)}
              </span>
            ) : null}
          </DialogDescription>

          {detailLog ? (
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                  Trước thay đổi (Before)
                </p>
                <pre className="max-h-80 overflow-auto rounded-xl border border-border bg-canvas p-3 font-mono text-xs text-ink">
                  {formatJsonBlock(detailLog.before)}
                </pre>
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                  Sau thay đổi (After)
                </p>
                <pre className="max-h-80 overflow-auto rounded-xl border border-border bg-canvas p-3 font-mono text-xs text-ink">
                  {formatJsonBlock(detailLog.after)}
                </pre>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </SettingsCard>
  );
}
