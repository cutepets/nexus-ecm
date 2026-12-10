'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Users,
  UserCheck,
  CalendarCheck,
  FolderKanban,
  ListTodo,
  CalendarOff,
  Clock,
  MapPin,
  ArrowRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { KpiCard } from '@/components/shared/kpi-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAuthStore } from '@/stores/auth-store';
import { useDashboardSummary } from '@/features/dashboard/api';
import { useAttendanceHistory, useAttendanceList } from '@/features/attendance/api';
import { useWorkRoster, type RosterEntry } from '@/features/attendance/work-roster-api';

const vietnamDateParts = (date: Date) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
};
const vietnamDateKey = (date: Date) => {
  const parts = vietnamDateParts(date);
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const vietnamMonthKey = (date: Date) => vietnamDateKey(date).slice(0, 7);

export default function DashboardPage() {
  const user = useAuthStore((state) => state.user);
  const isAdmin =
    Boolean(user?.isSuperAdmin) ||
    (user?.roles.some((role) => role.toUpperCase() === 'ADMIN') ?? false);
  const employeeReadScope = user?.permissionScopes?.['employee:read'];
  const canSeeCompany =
    isAdmin ||
    (Boolean(user?.permissions.includes('employee:read')) &&
      (employeeReadScope === undefined || employeeReadScope === 'ALL'));
  return canSeeCompany ? <CompanyDashboard /> : <PersonalDashboard />;
}

// ---- Executive (HR/Admin/Manager) ----
function CompanyDashboard() {
  const { data: s, isLoading } = useDashboardSummary();
  const canReadAttendance = useAuthStore((state) => state.hasPermission('attendance:read'));
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const today = `${month}-${String(now.getDate()).padStart(2, '0')}`;
  const { data: roster, isLoading: rosterLoading } = useWorkRoster(month, canReadAttendance);
  const { data: attendanceToday } = useAttendanceList(today, canReadAttendance);
  const attendanceByEmployee = new Map(
    (attendanceToday ?? [])
      .filter((record) => !record.isScheduledPlaceholder)
      .map((record) => [record.employee.id, record]),
  );
  const todayEntries = (roster?.entries ?? []).filter(
    (entry) => entry.workDate.slice(0, 10) === today,
  );
  const branchGroups = new Map<
    string,
    { name: string; entries: Array<{ entry: RosterEntry; times: string[] }> }
  >();
  todayEntries.forEach((entry) => {
    const segmentsByBranch = new Map<string, { name: string; times: string[] }>();
    entry.segments.forEach((segment) => {
      const branch = segmentsByBranch.get(segment.branch.id) ?? {
        name: segment.branch.name,
        times: [],
      };
      branch.times.push(`${segment.startTime}–${segment.endTime}`);
      segmentsByBranch.set(segment.branch.id, branch);
    });
    segmentsByBranch.forEach((branch, branchId) => {
      const group = branchGroups.get(branchId) ?? { name: branch.name, entries: [] };
      group.entries.push({ entry, times: branch.times });
      branchGroups.set(branchId, group);
    });
  });
  const branchList = [...branchGroups.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi'));

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Tổng quan"
        description={now.toLocaleDateString('vi-VN', {
          weekday: 'short',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })}
      />
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-3 2xl:grid-cols-5">
        <KpiCard
          label="Nhân viên"
          value={s?.totalEmployees ?? 0}
          icon={Users}
          accent="purple"
          loading={isLoading}
        />
        <KpiCard
          label="Có mặt"
          value={s?.presentToday ?? 0}
          icon={CalendarCheck}
          accent="mint"
          loading={isLoading}
        />
        <KpiCard
          label="Dự án"
          value={s?.activeProjects ?? 0}
          icon={FolderKanban}
          accent="pink"
          loading={isLoading}
        />
        <KpiCard
          label="Công việc"
          value={s?.pendingTasks ?? 0}
          icon={ListTodo}
          accent="purple"
          loading={isLoading}
        />
        <KpiCard
          label="Nghỉ chờ duyệt"
          value={s?.pendingLeaves ?? 0}
          icon={CalendarOff}
          accent="cyan"
          loading={isLoading}
        />
      </div>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_15rem]">
        <section className="min-w-0 rounded-card border border-border bg-card p-4 shadow-card sm:p-5">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <h2 className="truncate text-base font-semibold">Ca làm hôm nay</h2>
            <Link
              href="/dashboard/lich"
              className="inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-canvas px-3 py-2 text-sm font-medium text-ink hover:bg-accent-purple/10"
            >
              Mở lịch <ArrowRight className="size-4 shrink-0" />
            </Link>
          </div>
          {!canReadAttendance ? (
            <div className="mt-3 rounded-xl bg-canvas px-4 py-4 text-sm text-ink-muted">
              Chưa có quyền xem lịch ca.
            </div>
          ) : rosterLoading ? (
            <div className="mt-3 space-y-2">
              <div className="h-16 animate-pulse rounded-xl bg-canvas" />
              <div className="h-16 animate-pulse rounded-xl bg-canvas" />
            </div>
          ) : branchList.length ? (
            <div className="mt-3 space-y-3">
              {branchList.map((branch) => (
                <div key={branch.name} className="rounded-xl bg-canvas/70 p-3 sm:p-4">
                  <div className="mb-2 flex min-w-0 items-center justify-between gap-2">
                    <h3 className="flex min-w-0 items-center gap-1.5 truncate text-sm font-semibold">
                      <MapPin className="size-4 shrink-0 text-purple-600" />
                      <span className="truncate">{branch.name}</span>
                    </h3>
                    <span className="shrink-0 whitespace-nowrap rounded-full bg-card px-2.5 py-0.5 text-xs tabular-nums text-ink-muted">
                      {branch.entries.length} nhân sự
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-[repeat(auto-fill,minmax(255px,1fr))]">
                    {branch.entries.map(({ entry, times }, index) => {
                      const attendance = attendanceByEmployee.get(entry.employee.id);
                      const statusLabel = !attendance
                        ? 'Chưa đến'
                        : attendance.status === 'PRESENT'
                          ? 'Có mặt'
                          : attendance.status === 'LATE'
                            ? 'Đi muộn'
                            : attendance.status === 'ABSENT'
                              ? 'Vắng mặt'
                              : attendance.status === 'LEAVE'
                                ? 'Nghỉ phép'
                                : attendance.status;
                      const statusTone = !attendance
                        ? 'neutral'
                        : attendance.status === 'PRESENT'
                          ? 'mint'
                          : attendance.status === 'LATE'
                            ? 'amber'
                            : attendance.status === 'ABSENT'
                              ? 'red'
                              : attendance.status === 'LEAVE'
                                ? 'purple'
                                : 'cyan';
                      return (
                        <div
                          key={entry.id + '-' + index}
                          className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 rounded-lg bg-card px-3 py-2.5"
                        >
                          <div className="min-w-0">
                            <p
                              className="line-clamp-2 break-words text-sm font-medium leading-snug"
                              title={entry.employee.fullName}
                            >
                              {entry.employee.fullName}
                            </p>
                            <p className="mt-0.5 truncate text-xs tabular-nums text-ink-muted">
                              {entry.scheduleName} · {times.join(' · ')}
                            </p>
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1">
                            <Badge tone={statusTone}>{statusLabel}</Badge>
                            <p className="whitespace-nowrap text-right text-xs tabular-nums text-ink-muted">
                              Vào{' '}
                              {attendance?.checkInAt
                                ? new Date(attendance.checkInAt).toLocaleTimeString('en-GB', {
                                    timeZone: 'Asia/Ho_Chi_Minh',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    hourCycle: 'h23',
                                  })
                                : '—'}
                            </p>
                            <p className="whitespace-nowrap text-right text-xs tabular-nums text-ink-muted">
                              Ra{' '}
                              {attendance?.checkOutAt
                                ? new Date(attendance.checkOutAt).toLocaleTimeString('en-GB', {
                                    timeZone: 'Asia/Ho_Chi_Minh',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    hourCycle: 'h23',
                                  })
                                : '—'}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap gap-x-4 gap-y-1 px-1 text-xs tabular-nums text-ink-muted">
                <span className="whitespace-nowrap">{todayEntries.length} ca</span>
                <span className="whitespace-nowrap">{branchList.length} chi nhánh</span>
              </div>
            </div>
          ) : (
            <div className="mt-3 rounded-xl bg-canvas/60 px-4 py-7 text-center">
              <CalendarCheck className="mx-auto size-6 text-ink-subtle" />
              <p className="mt-2 text-sm font-medium">Chưa có ca hôm nay</p>
            </div>
          )}
        </section>
        <section className="min-w-0 rounded-card border border-border bg-card p-3.5 shadow-card sm:p-4">
          <h2 className="text-sm font-semibold">Cần theo dõi</h2>
          <div className="mt-3 space-y-2">
            <Link
              href="/dashboard/phe-duyet"
              className="flex min-h-11 items-center justify-between gap-2 rounded-xl bg-canvas/70 px-3 py-2 hover:bg-accent-purple/10"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-cyan/20 text-cyan-700">
                  <CalendarOff className="size-4" />
                </span>
                <span className="truncate text-sm font-medium sm:text-xs">Nghỉ chờ duyệt</span>
              </span>
              <span className="shrink-0 whitespace-nowrap text-base font-semibold tabular-nums">
                {s?.pendingLeaves ?? 0}
              </span>
            </Link>
            <Link
              href="/dashboard/cong-viec"
              className="flex min-h-11 items-center justify-between gap-2 rounded-xl bg-canvas/70 px-3 py-2 hover:bg-accent-purple/10"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-purple/15 text-purple-700">
                  <ListTodo className="size-4" />
                </span>
                <span className="truncate text-sm font-medium sm:text-xs">Việc chưa xong</span>
              </span>
              <span className="shrink-0 whitespace-nowrap text-base font-semibold tabular-nums">
                {s?.pendingTasks ?? 0}
              </span>
            </Link>
            <Link
              href="/dashboard/cham-cong"
              className="flex min-h-11 items-center justify-between gap-2 rounded-xl bg-canvas/70 px-3 py-2 hover:bg-accent-mint/20"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-mint/20 text-emerald-700">
                  <Clock className="size-4" />
                </span>
                <span className="truncate text-sm font-medium sm:text-xs">Hiện diện hôm nay</span>
              </span>
              <span className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums">
                {s?.presentToday ?? 0}/{s?.activeEmployees ?? 0}
              </span>
            </Link>
          </div>
          <div className="mt-3 rounded-xl bg-canvas/60 p-3">
            <div className="flex items-center justify-between text-xs text-ink-muted">
              <span>Tỷ lệ hiện diện</span>
              <span className="whitespace-nowrap font-semibold tabular-nums text-ink">
                {s?.activeEmployees
                  ? Math.round(((s.presentToday ?? 0) / s.activeEmployees) * 100)
                  : 0}
                %
              </span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-card">
              <div
                className="h-full rounded-full bg-emerald-500 transition-[width] duration-200"
                style={{
                  width: `${s?.activeEmployees ? Math.min(100, ((s.presentToday ?? 0) / s.activeEmployees) * 100) : 0}%`,
                }}
              />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

// ---- Self-service (employee) ----
function PersonalDashboard() {
  const user = useAuthStore((s) => s.user);
  const canReadAttendance = useAuthStore((s) => s.hasPermission('attendance:read'));
  const employeeId = user?.employeeId ?? '';
  const [month, setMonth] = useState(() => vietnamMonthKey(new Date()));
  const currentDate = vietnamDateKey(new Date());
  const currentMonth = currentDate.slice(0, 7);
  const [year, monthNumber] = month.split('-').map(Number);
  const monthEnd = `${month}-${String(new Date(year, monthNumber, 0).getDate()).padStart(2, '0')}`;
  const monthStart = `${month}-01`;
  const queryEnabled = canReadAttendance && Boolean(employeeId);
  const { data: roster, isLoading: rosterLoading } = useWorkRoster(month, queryEnabled);
  const { data: todayRoster, isLoading: todayRosterLoading } = useWorkRoster(
    currentMonth,
    queryEnabled,
    true,
  );
  const { data: history, isLoading: historyLoading } = useAttendanceHistory(
    { from: monthStart, to: monthEnd },
    queryEnabled,
  );
  const monthEntries = useMemo(
    () =>
      (roster?.entries ?? []).filter(
        (entry) =>
          entry.employee.id === employeeId && entry.workDate.slice(0, 10).startsWith(month),
      ),
    [employeeId, month, roster?.entries],
  );
  const branchEntries = useMemo(() => {
    const groups = new Map<
      string,
      { id: string; name: string; entries: Array<{ entry: RosterEntry; times: string[] }> }
    >();
    (todayRoster?.entries ?? [])
      .filter((entry) => entry.workDate.slice(0, 10) === currentDate)
      .forEach((entry) => {
        const segmentsByBranch = new Map<string, { name: string; times: string[] }>();
        entry.segments.forEach((segment) => {
          const branch = segmentsByBranch.get(segment.branch.id) ?? {
            name: segment.branch.name,
            times: [],
          };
          branch.times.push(`${segment.startTime}–${segment.endTime}`);
          segmentsByBranch.set(segment.branch.id, branch);
        });
        segmentsByBranch.forEach((branch, branchId) => {
          const group = groups.get(branchId) ?? { id: branchId, name: branch.name, entries: [] };
          group.entries.push({ entry, times: branch.times });
          groups.set(branchId, group);
        });
      });
    return [...groups.values()].sort((left, right) => left.name.localeCompare(right.name, 'vi'));
  }, [currentDate, todayRoster?.entries]);
  const monthlyAttendance = useMemo(
    () =>
      (history ?? []).filter(
        (record) =>
          record.employee.id === employeeId && record.workDate.slice(0, 10).startsWith(month),
      ),
    [employeeId, history, month],
  );
  const attendanceCounts = useMemo(
    () => ({
      present: monthlyAttendance.filter(
        (record) => !record.isScheduledPlaceholder && record.status === 'PRESENT',
      ).length,
      late: monthlyAttendance.filter(
        (record) => !record.isScheduledPlaceholder && record.status === 'LATE',
      ).length,
      absent: monthlyAttendance.filter((record) => record.status === 'ABSENT').length,
      leave: monthlyAttendance.filter((record) => ['LEAVE', 'PERMIT'].includes(record.status))
        .length,
    }),
    [monthlyAttendance],
  );
  const requestCounts = useMemo(() => {
    const requests = monthlyAttendance.filter((record) => record.approvalDisplayStatus);
    return {
      pending: requests.filter((record) => record.approvalDisplayStatus === 'PENDING').length,
      approved: requests.filter((record) => record.approvalDisplayStatus === 'APPROVED').length,
      needsMoreInfo: requests.filter((record) => record.approvalDisplayStatus === 'NEEDS_MORE_INFO')
        .length,
      rejected: requests.filter((record) => record.approvalDisplayStatus === 'REJECTED').length,
    };
  }, [monthlyAttendance]);
  const changeMonth = (offset: number) => {
    const [selectedYear, selectedMonth] = month.split('-').map(Number);
    const next = new Date(selectedYear, selectedMonth - 1 + offset, 1);
    setMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <PageHeader title={user?.fullName ? `Chào, ${user.fullName}` : 'Tổng quan'} />

      <section className="min-w-0 rounded-card border border-border bg-card p-4 shadow-card sm:p-5">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <h2 className="truncate text-base font-semibold sm:text-lg">Ca hôm nay</h2>
          <span className="shrink-0 whitespace-nowrap rounded-full bg-accent-purple/10 px-2.5 py-1 text-xs font-medium tabular-nums text-purple-800">
            {branchEntries.reduce((total, branch) => total + branch.entries.length, 0)} nhân sự ·{' '}
            {branchEntries.length} chi nhánh
          </span>
        </div>
        {!queryEnabled ? (
          <p className="mt-3 rounded-xl bg-canvas px-4 py-4 text-sm text-ink-muted">
            Chưa liên kết hồ sơ hoặc chưa có quyền xem lịch.
          </p>
        ) : todayRosterLoading ? (
          <div className="mt-3 h-24 animate-pulse rounded-xl bg-canvas" />
        ) : branchEntries.length ? (
          <div className="mt-3 grid gap-3">
            {branchEntries.map((branch) => (
              <div key={branch.id} className="rounded-xl bg-canvas/70 p-3 sm:p-4">
                <div className="mb-2.5 flex min-w-0 items-center justify-between gap-2">
                  <h3 className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
                    <MapPin className="size-4 shrink-0 text-purple-600" />
                    <span className="truncate">{branch.name}</span>
                  </h3>
                  <span className="shrink-0 whitespace-nowrap rounded-full bg-card px-2.5 py-0.5 text-xs tabular-nums text-ink-muted">
                    {branch.entries.length} nhân sự
                  </span>
                </div>
                <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                  {branch.entries.map(({ entry, times }, index) => (
                    <div
                      key={`${entry.id}-${index}`}
                      className={`flex min-w-0 items-center justify-between gap-2.5 rounded-lg border px-3 py-2.5 ${entry.employee.id === employeeId ? 'border-purple-300 bg-accent-purple/10 ring-1 ring-purple-200' : 'border-transparent bg-card'}`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">
                          {entry.employee.fullName}
                          {entry.employee.id === employeeId ? ' · Bạn' : ''}
                        </p>
                        <p
                          className={`truncate text-xs ${entry.employee.id === employeeId ? 'font-medium text-purple-800' : 'text-ink-muted'}`}
                        >
                          {entry.scheduleName}
                        </p>
                      </div>
                      <span className="shrink-0 whitespace-nowrap text-right text-xs font-medium tabular-nums text-ink-muted">
                        {times.join(' · ')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-3 rounded-xl bg-canvas/60 px-4 py-6 text-center">
            <CalendarDays className="mx-auto size-6 text-ink-subtle" />
            <p className="mt-2 text-sm font-medium">Hôm nay chưa có ca</p>
          </div>
        )}
      </section>

      <section className="min-w-0 rounded-card border border-border bg-card p-4 shadow-card sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <h2 className="text-base font-semibold sm:text-lg">Tổng kết tháng</h2>
          <div className="flex w-full items-center gap-1.5 sm:w-auto sm:gap-2">
            <Button
              variant="secondary"
              size="icon"
              className="min-h-11 min-w-11 shrink-0 sm:min-h-9 sm:min-w-9"
              aria-label="Tháng trước"
              onClick={() => changeMonth(-1)}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <input
              aria-label="Chọn tháng"
              className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-sm tabular-nums sm:h-9 sm:flex-none"
              type="month"
              value={month}
              max={currentMonth}
              onChange={(event) => event.target.value && setMonth(event.target.value)}
            />
            <Button
              variant="secondary"
              size="icon"
              className="min-h-11 min-w-11 shrink-0 sm:min-h-9 sm:min-w-9"
              aria-label="Tháng sau"
              disabled={month >= currentMonth}
              onClick={() => changeMonth(1)}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
        {!queryEnabled ? (
          <div className="mt-3 rounded-xl bg-canvas px-4 py-4 text-sm text-ink-muted">
            {!canReadAttendance ? 'Chưa có quyền xem tổng kết.' : 'Chưa liên kết hồ sơ nhân viên.'}
          </div>
        ) : (
          <>
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-5">
              <KpiCard
                label="Ca đã xếp"
                value={monthEntries.length}
                icon={CalendarDays}
                accent="purple"
                loading={rosterLoading}
              />
              <KpiCard
                label="Đúng giờ"
                value={attendanceCounts.present}
                icon={UserCheck}
                accent="mint"
                loading={historyLoading}
              />
              <KpiCard
                label="Đi muộn"
                value={attendanceCounts.late}
                icon={Clock}
                accent="pink"
                loading={historyLoading}
              />
              <KpiCard
                label="Vắng mặt"
                value={attendanceCounts.absent}
                icon={CalendarOff}
                accent="cyan"
                loading={historyLoading}
              />
              <KpiCard
                label="Nghỉ phép"
                value={attendanceCounts.leave}
                icon={CalendarOff}
                accent="cyan"
                loading={historyLoading}
              />
            </div>
            <div className="mt-4 border-t border-border pt-4">
              <h3 className="mb-3 text-sm font-semibold sm:text-base">Phiếu trong tháng</h3>
              <div className="grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-4">
                <KpiCard
                  label="Chờ duyệt"
                  value={requestCounts.pending}
                  icon={CalendarCheck}
                  accent="cyan"
                  loading={historyLoading}
                />
                <KpiCard
                  label="Đã duyệt"
                  value={requestCounts.approved}
                  icon={UserCheck}
                  accent="mint"
                  loading={historyLoading}
                />
                <KpiCard
                  label="Cần bổ sung"
                  value={requestCounts.needsMoreInfo}
                  icon={Clock}
                  accent="pink"
                  loading={historyLoading}
                />
                <KpiCard
                  label="Từ chối"
                  value={requestCounts.rejected}
                  icon={CalendarOff}
                  accent="purple"
                  loading={historyLoading}
                />
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
