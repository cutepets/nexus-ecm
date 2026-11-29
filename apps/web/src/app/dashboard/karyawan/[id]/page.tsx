'use client';

/* eslint-disable @next/next/no-img-element -- employee portraits use signed URLs. */

import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { Pencil, Trash2, Upload, FileText, ExternalLink, BriefcaseBusiness, ShieldCheck, Clock3, KeyRound, ScanFace, PackagePlus, RotateCcw } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { EmptyState } from '@/components/shared/empty-state';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { formatCurrency, formatDate } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import {
  useEmployee,
  useDeleteEmployee,
  useDeletionEligibility,
  useUploadDocument,
  useDeleteDocument,
  useResetEmployeePassword,
  useEmployeeAssets,
  useCreateEmployeeAsset,
  useUpdateEmployeeAsset,
  useReturnEmployeeAsset,
} from '@/features/employees/api';
import { useFaceStatus, usePurgeFace } from '@/features/attendance/api';
import { EmploymentUpdateDialog } from '@/features/employees/employment-update-dialog';
import { SelfProfileActions } from '@/features/users/self-profile-actions';
import { useMyProfile } from '@/features/users/self-profile';

const DOC_TYPES = ['KTP', 'NPWP', 'CV', 'CONTRACT', 'OTHER'];

function historyTypeLabel(type: string) {
  return ({ INITIAL_HIRE: 'Bắt đầu làm việc', COMPENSATION: 'Điều chỉnh lương, thưởng', POSITION: 'Thay đổi chức vụ', BRANCH: 'Điều chuyển chi nhánh', SCHEDULE: 'Thay đổi ca làm nền', WORK_STATUS: 'Thay đổi trạng thái làm việc', EMPLOYMENT_TERMS: 'Thay đổi điều kiện làm việc' } as Record<string, string>)[type] ?? 'Thay đổi thông tin nhân sự';
}

function historyFieldLabel(field: string) {
  return ({ basicSalary: 'Lương cơ bản', spaBonusPercent: 'Thưởng Spa', employmentType: 'Loại hình', jobTitle: 'Chức danh', positionId: 'Chức vụ', departmentId: 'Phòng ban', primaryBranchId: 'Chi nhánh chính', branchIds: 'Các chi nhánh', workScheduleIds: 'Ca làm nền', workStatus: 'Trạng thái làm việc' } as Record<string, string>)[field] ?? field;
}

function historyDisplayValue(value: unknown) {
  if (value === 'Toàn thời gian') return 'Full Time';
  if (value === 'Bán thời gian') return 'Part Time';
  return String(value ?? '—');
}

function initials(name: string) {
  return name.split(' ').slice(0, 2).map((w) => w[0]?.toUpperCase()).join('');
}

function formatLoginDateTime(value: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh', hourCycle: 'h23',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    day: '2-digit', month: '2-digit', year: 'numeric',
  }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('hour')}:${part('minute')}:${part('second')} ${part('day')}/${part('month')}/${part('year')}`;
}

export default function EmployeeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data, isLoading, isError, refetch } = useEmployee(id);
  const { data: selfProfile } = useMyProfile();
  const isOwnProfile = selfProfile?.employee?.id === id;
  const resetPassword = useResetEmployeePassword(id, data?.user?.id ?? '');
  const { data: faceStatus } = useFaceStatus(id);
  const purgeFace = usePurgeFace();
  const user = useAuthStore((state) => state.user);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canPermanentlyDelete = (user?.roles.includes('admin') || user?.roles.includes('ADMIN')) && hasPermission('employee:delete');
  const { data: eligibility } = useDeletionEligibility(id, canPermanentlyDelete);
  const del = useDeleteEmployee();
  const canUpdate = hasPermission('employee:update');
  const canResetPassword = hasPermission('user:reset-password');
  const canManageFace = user?.roles.some((role) => ['admin', 'ADMIN'].includes(role))
    || hasPermission('attendance:face:enroll');
  const canReadPayroll = hasPermission('payroll:read');
  const canSeeBankDetails = canReadPayroll || isOwnProfile;
  const [employmentUpdateOpen, setEmploymentUpdateOpen] = useState(false);
  const [permanentDeleteOpen, setPermanentDeleteOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [resetActorPassword, setResetActorPassword] = useState('');
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [resetPasswordOpen, setResetPasswordOpen] = useState(false);
  const [deleteFaceOpen, setDeleteFaceOpen] = useState(false);
  const [portraitOpen, setPortraitOpen] = useState(false);
  const [fullImageUrl, setFullImageUrl] = useState<string | null>(null);
  const [assetName, setAssetName] = useState('');
  const [assetCategory, setAssetCategory] = useState('');
  const [assetQuantity, setAssetQuantity] = useState('1');
  const [assetImageData, setAssetImageData] = useState('');
  const [assetNote, setAssetNote] = useState('');
  const [assetOpen, setAssetOpen] = useState(false);
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null);
  const { data: employeeAssets = [], isLoading: assetsLoading } = useEmployeeAssets(id);
  const createAsset = useCreateEmployeeAsset(id);
  const updateAsset = useUpdateEmployeeAsset(id);
  const returnAsset = useReturnEmployeeAsset(id);
  if (isLoading) {
    return <Skeleton className="h-96 w-full rounded-card" />;
  }

  if (isError || !data) {
    return (
      <section className="rounded-card border border-border bg-card p-6 shadow-card">
        <h1 className="text-xl font-semibold">Không tải được hồ sơ nhân viên</h1>
        <p className="mt-2 text-sm text-ink-muted">
          Máy chủ không trả được dữ liệu chi tiết. Kiểm tra kết nối API và migration cơ sở dữ liệu rồi thử lại.
        </p>
        <div className="mt-4 flex gap-2">
          <Button variant="secondary" onClick={() => router.push('/dashboard/karyawan')}>Quay lại danh sách</Button>
          <Button onClick={() => void refetch()}>Thử lại</Button>
        </div>
      </section>
    );
  }

  const onPermanentDelete = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    del.mutate(
      { id, currentPassword },
      { onSuccess: () => router.push('/dashboard/karyawan') },
    );
  };

  const employmentHistory = data.employmentHistory ?? [];
  const historyTimeline = [
    ...employmentHistory.map((entry) => ({ id: entry.id, date: entry.effectiveDate, kind: 'change' as const, entry })),
    ...(data.jobHistory ?? [])
      .filter((job) => !employmentHistory.some((change) => change.effectiveDate.slice(0, 10) === job.startDate.slice(0, 10) && change.changes.some((item) => ['positionId', 'departmentId', 'jobTitle'].includes(item.field))))
      .map((entry) => ({ id: entry.id, date: entry.startDate, kind: 'job' as const, entry })),
    ...(canReadPayroll ? (data.salaryHistory ?? [])
      .filter((salary) => !employmentHistory.some((change) => change.effectiveDate.slice(0, 10) === salary.effectiveDate.slice(0, 10) && change.changes.some((item) => item.field === 'basicSalary')))
      .map((entry) => ({ id: entry.id, date: entry.effectiveDate, kind: 'salary' as const, entry })) : []),
  ].sort((left, right) => new Date(right.date).getTime() - new Date(left.date).getTime());
  const portraitUrl = isOwnProfile ? selfProfile?.avatarUrl ?? data.photoUrl : data.photoUrl;
  const idCardDocuments = data.documents.map((document) => ({
    ...document,
    normalizedName: document.fileName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(),
  }));
  const idCardFront = idCardDocuments.find(({ normalizedName }) => normalizedName.includes('mat truoc') || normalizedName.includes('mat-truoc'));
  const idCardBack = idCardDocuments.find(({ normalizedName }) => normalizedName.includes('mat sau') || normalizedName.includes('mat-sau'));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Hồ sơ nhân viên"
        description={`Hồ sơ ${data.fullName}`}
        action={
          <div className="flex gap-2">
            {isOwnProfile ? <SelfProfileActions /> : canUpdate && <Button asChild variant="secondary">
              <Link href={`/dashboard/karyawan/${id}/edit`}>
                <Pencil />
              </Link>
            </Button>}
            {!isOwnProfile && canResetPassword && data.user && <Button variant="secondary" aria-label="Đặt lại mật khẩu" title="Đặt lại mật khẩu" onClick={() => setResetPasswordOpen(true)}><KeyRound /></Button>}
            {canManageFace && faceStatus?.enrolled && <Button size="sm" variant="danger" onClick={() => setDeleteFaceOpen(true)}><ScanFace /> Xóa</Button>}
            {canUpdate && <Button onClick={() => setEmploymentUpdateOpen(true)}><Clock3 /></Button>}
            {canPermanentlyDelete && (
              <Button variant="danger" onClick={() => setPermanentDeleteOpen(true)} disabled={del.isPending}><Trash2 /></Button>
            )}
          </div>
        }
      />

      <section className="overflow-hidden rounded-card border border-border bg-card shadow-card">
        <div className="grid gap-6 p-4 sm:p-6 lg:grid-cols-[280px_minmax(0,1fr)] lg:p-8">
          <aside className="rounded-card border border-border bg-canvas/40 p-5">
            <h2 className="flex items-center gap-2 font-semibold"><ContactIcon />Thông tin nhân viên</h2>
            <button type="button" disabled={!portraitUrl} onClick={() => setPortraitOpen(true)} aria-label={`Xem ảnh chân dung của ${data.fullName}`} className="mx-auto mt-5 block h-40 w-32 overflow-hidden rounded-3xl border border-border bg-card shadow-card outline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700 disabled:cursor-default">
              {portraitUrl ? <img src={portraitUrl} alt={data.fullName} className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center text-2xl font-semibold text-purple-700">{initials(data.fullName)}</span>}
            </button>
            <div className="mt-4 text-center">
              <h3 className="text-lg font-semibold">{data.fullName}</h3>
              <div className="mt-2 flex flex-wrap justify-center gap-2">
                <StatusBadge status={data.workStatus} label={data.workStatus === 'INACTIVE' ? 'Thôi việc' : undefined} />
                {data.user && <StatusBadge status={data.user.isActive ? 'ACTIVE' : 'INACTIVE'} label={data.user.isActive ? 'Đang hoạt động' : 'Đã khóa'} />}
                {data.user?.roles.map(({ role }) => <StatusBadge key={role.id} status={role.name} />)}
              </div>
            </div>
            <div className="mt-4 rounded-xl border border-border bg-card px-3">
              <ProfileField label="Mã nhân viên" value={data.employeeNo} />
              {data.user ? <div className="border-t border-border">
                <ProfileField label="Tên đăng nhập" value={data.user.username} />
                <ProfileField label="Đăng nhập gần nhất" value={data.user.lastLoginAt ? formatLoginDateTime(data.user.lastLoginAt) : 'Chưa từng'} />
              </div> : <p className="border-t border-border py-3 text-sm text-ink-muted">Chưa liên kết tài khoản đăng nhập.</p>}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              {[
                { label: 'Mặt trước', document: idCardFront },
                { label: 'Mặt sau', document: idCardBack },
              ].map(({ label, document }) => <button key={label} type="button" disabled={!document} onClick={() => document && setFullImageUrl(document.fileUrl)} className="overflow-hidden rounded-xl border border-border bg-card text-left disabled:cursor-default">
                {document ? <img src={document.fileUrl} alt={label} className="h-24 w-full object-cover" /> : <div className="flex h-24 items-center justify-center bg-canvas text-xs text-ink-muted">Chưa có ảnh</div>}
                <span className="block px-2 py-1.5 text-center text-xs text-ink-muted">{label}</span>
              </button>)}
            </div>
          </aside>
          <div className="space-y-5">
            <ProfileCard icon={<ContactIcon />} title="Thông tin liên hệ & cá nhân">
              <div className="grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
                <ProfileField label="Điện thoại" value={data.phone} />
                <ProfileField label="Email" value={data.email} />
                <ProfileField label="Ngày sinh" value={data.dateOfBirth ? formatDate(data.dateOfBirth) : null} />
                <ProfileField label="Giới tính" value={data.gender === 'MALE' ? 'Nam' : data.gender === 'FEMALE' ? 'Nữ' : data.gender === 'OTHER' ? 'Khác' : data.gender === 'UNDISCLOSED' ? 'Không muốn nêu' : null} />
                <ProfileField label="CCCD / CMND" value={data.identityCode} />
                <ProfileField label="Địa chỉ" value={data.address} />
                <ProfileField label="Người liên hệ khẩn cấp" value={data.emergencyContactName} />
                <ProfileField label="SĐT khẩn cấp" value={data.emergencyContactPhone} />
              </div>
            </ProfileCard>
            {canSeeBankDetails && <ProfileCard icon={<ContactIcon />} title="Lương & tài khoản nhận lương">
              {canReadPayroll && <div className="grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
                <ProfileField label="Lương cơ bản" value={data.basicSalary ? formatCurrency(Number(data.basicSalary)) : null} />
                <ProfileField label="Thưởng Spa" value={data.spaBonusPercent ? `${data.spaBonusPercent}%` : null} />
                <ProfileField label="Mã số thuế" value={data.taxCode} />
              </div>}
              <div className={`grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3 ${canReadPayroll ? 'border-t border-border' : ''}`}>
                <ProfileField label="Ngân hàng" value={data.salaryBankName} />
                <ProfileField label="STK nhận lương" value={data.salaryBankAccount} />
              </div>
            </ProfileCard>}
            <div className="grid gap-5 xl:grid-cols-2">
              <ProfileCard icon={<BriefcaseBusiness className="size-5" />} title="Công việc & phân công">
                <div className="grid gap-x-4 sm:grid-cols-2">
                  <ProfileField label="Loại hình" value={data.employmentType === 'FULL_TIME' ? 'Toàn thời gian' : data.employmentType === 'PART_TIME' ? 'Bán thời gian' : null} />
                  <ProfileField label="Phòng ban" value={data.department?.name} />
                  <ProfileField label="Chức danh" value={data.position?.title ?? data.jobTitle} />
                  <ProfileField label="Chi nhánh chính" value={data.primaryBranch?.name} />
                  <ProfileField label="Các chi nhánh" value={data.branchAssignments?.map(({ branch }) => branch.name).join(', ')} />
                  <ProfileField label="Ca làm" value={data.workScheduleAssignments?.map(({ workSchedule }) => `${workSchedule.name} (${workSchedule.startTime}–${workSchedule.endTime})`).join(', ')} />
                </div>
              </ProfileCard>
              <ProfileCard icon={<Clock3 className="size-5" />} title="Thời gian làm việc">
                <div className="grid gap-x-4 sm:grid-cols-2">
                  <ProfileField label="Ngày vào làm" value={formatDate(data.joinDate)} />
                  <ProfileField label="Thâm niên" value={tenure(data.joinDate, data.exitDate)} />
                  <ProfileField label="Số ngày thử việc" value={data.probationDays != null ? String(data.probationDays) : null} />
                  <ProfileField label="Trạng thái" value={data.workStatus} />
                  <ProfileField label="Ngày nghỉ việc" value={data.exitDate ? formatDate(data.exitDate) : null} />
                </div>
              </ProfileCard>
            </div>
          </div>
        </div>
        <div className="border-t border-border px-4 sm:px-8"><Tabs defaultValue="jobs"><TabsList className="h-auto max-w-full flex-wrap bg-transparent p-0"><TabsTrigger value="jobs" className="rounded-none border-b-2 border-transparent px-4 py-4 data-[state=active]:border-purple-700 data-[state=active]:bg-transparent">Quá trình làm việc</TabsTrigger>{canReadPayroll && <TabsTrigger value="salary" className="rounded-none border-b-2 border-transparent px-4 py-4 data-[state=active]:border-purple-700 data-[state=active]:bg-transparent">Lương</TabsTrigger>}<TabsTrigger value="docs" className="rounded-none border-b-2 border-transparent px-4 py-4 data-[state=active]:border-purple-700 data-[state=active]:bg-transparent">Tài liệu</TabsTrigger><TabsTrigger value="assets" className="rounded-none border-b-2 border-transparent px-4 py-4 data-[state=active]:border-purple-700 data-[state=active]:bg-transparent">Tài sản</TabsTrigger></TabsList>

        <TabsContent value="jobs" className="pb-6 pt-6">
          <h3 className="mb-3 font-semibold">Các mốc thay đổi dài hạn</h3>
          {historyTimeline.length ? (
            <div className="mb-6 space-y-3">
              {historyTimeline.map((item) => <article key={`${item.kind}-${item.id}`} className="rounded-card border border-border bg-card p-4">
                {item.kind === 'change' ? <>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div><p className="font-medium">{historyTypeLabel(item.entry.changeType)}</p><p className="text-xs text-ink-muted">Người tạo: {item.entry.createdBy?.fullName ?? (item.entry.createdById ? 'Tài khoản đã xóa' : 'Hệ thống')} · Thời gian tạo: {formatLoginDateTime(item.entry.createdAt)}</p>{item.entry.decisionNumber && <p className="mt-1 text-sm text-ink-muted">Quyết định {item.entry.decisionNumber}</p>}</div>
                    <p className="text-sm text-ink-muted">{formatDate(item.date)}</p>
                  </div>
                    <ul className="mt-3 space-y-1 text-sm">{item.entry.changes.map((change, index) => <li key={`${item.id}-${index}`}><span className="font-medium">{historyFieldLabel(change.field)}:</span> {historyDisplayValue(change.before)} → {historyDisplayValue(change.after)}</li>)}</ul>
                  {item.entry.documents.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{item.entry.documents.map((document) => <a key={document.id} href={document.fileUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg bg-canvas px-3 py-1.5 text-sm text-purple-700 hover:underline"><FileText size={15} />{document.fileName}<ExternalLink size={13} /></a>)}</div>}
                </> : item.kind === 'job' ? <><p className="font-medium">Thay đổi chức vụ</p><p className="mt-1 text-sm">{item.entry.position?.title ?? '—'}{item.entry.department ? ` · ${item.entry.department.name}` : ''}</p><p className="mt-1 text-sm text-ink-muted">Hiệu lực {formatDate(item.date)}{item.entry.endDate ? ` · Kết thúc ${formatDate(item.entry.endDate)}` : ''}</p>{item.entry.note && <p className="mt-1 text-sm text-ink-muted">{item.entry.note}</p>}</> : <><p className="font-medium">Điều chỉnh lương</p><p className="mt-1 text-right text-sm">{formatCurrency(Number(item.entry.amount))}</p><p className="mt-1 text-sm text-ink-muted">Hiệu lực {formatDate(item.date)}{item.entry.reason ? ` · ${item.entry.reason}` : ''}</p></>}
              </article>)}
            </div>
          ) : <p className="mb-6 text-sm text-ink-muted">Chưa có mốc thay đổi dài hạn.</p>}
        </TabsContent>

        {canReadPayroll && <TabsContent value="salary" className="pb-6 pt-6">
          <SalaryTab entries={data.salaryHistory} />
        </TabsContent>}

        <TabsContent value="docs" className="pb-6 pt-6">
          <DocsTab employeeId={id} documents={data.documents} />
        </TabsContent>

        <TabsContent value="assets" className="space-y-5 pb-6 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-semibold">Tài sản đã cấp</h3>
            {canUpdate && <Button onClick={() => { setEditingAssetId(null); setAssetName(''); setAssetCategory(''); setAssetQuantity('1'); setAssetImageData(''); setAssetNote(''); setAssetOpen(true); }}><PackagePlus size={16} className="mr-2"/>Thêm</Button>}
          </div>
          {assetsLoading ? <Skeleton className="h-28 w-full" /> : employeeAssets.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{employeeAssets.map((asset) => <article key={asset.id} className="flex min-w-0 items-center gap-3 rounded-card border border-border bg-card p-3">
            {asset.imageUrl ? <img src={asset.imageUrl} alt={asset.name} className="size-20 shrink-0 rounded-lg object-cover" /> : <div className="flex size-20 shrink-0 items-center justify-center rounded-lg bg-canvas text-ink-muted"><PackagePlus size={24} /></div>}
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex min-w-0 items-center justify-between gap-2"><p className="truncate font-medium" title={asset.name}>{asset.name}</p>{canUpdate && <div className="flex shrink-0 items-center gap-1"><Button type="button" size="sm" className="size-7 p-0" variant="secondary" aria-label={`Sửa ${asset.name}`} title="Sửa tài sản" onClick={() => { setEditingAssetId(asset.id); setAssetName(asset.name); setAssetCategory(asset.category ?? ''); setAssetQuantity(String(asset.quantity)); setAssetImageData(''); setAssetNote(asset.note ?? asset.condition ?? ''); setAssetOpen(true); }}><Pencil size={14} /></Button>{!asset.returnedAt && <Button type="button" size="sm" className="h-7 px-2 text-xs" variant="secondary" disabled={returnAsset.isPending} onClick={() => returnAsset.mutate(asset.id)}><RotateCcw size={13} className="mr-1"/>Trả</Button>}</div>}</div>
              <p className="truncate text-xs text-ink-muted" title={`${asset.category || 'Tài sản'} · SL ${asset.quantity} · ${asset.condition || asset.note || 'Chưa ghi chú'}`}>{asset.category || 'Tài sản'} · SL {asset.quantity} · {asset.condition || asset.note || 'Chưa ghi chú'}</p>
              <p className="truncate text-xs text-ink-muted">Cấp {formatDate(asset.issuedAt)}{asset.returnedAt ? ` · Trả ${formatDate(asset.returnedAt)}` : ' · Chưa trả'}</p>
              <p className="truncate text-xs text-ink-muted" title={`Người cấp: ${asset.issuedByUser?.fullName ?? '—'} · Người nhận trả: ${asset.returnedByUser?.fullName ?? '—'}`}>Người cấp: {asset.issuedByUser?.fullName ?? '—'} · Người nhận trả: {asset.returnedByUser?.fullName ?? '—'}</p>
            </div>
          </article>)}</div> : <EmptyState title="Chưa có tài sản được cấp" description="Thêm tài sản để lưu lại thông tin bàn giao cho nhân viên." />}
          <Dialog open={assetOpen} onOpenChange={setAssetOpen}>
            <DialogContent className="p-6 sm:max-w-xl">
              <DialogTitle>{editingAssetId ? 'Sửa tài sản' : 'Thêm tài sản'}</DialogTitle>
              <form className="mt-5 space-y-4" onSubmit={(event) => {
                event.preventDefault();
                if (!assetName.trim()) return;
                const payload = { name: assetName.trim(), category: assetCategory || undefined, quantity: Math.max(1, Number(assetQuantity) || 1), imageData: assetImageData || undefined, note: assetNote || undefined };
                const onSuccess = () => { setEditingAssetId(null); setAssetName(''); setAssetCategory(''); setAssetQuantity('1'); setAssetImageData(''); setAssetNote(''); setAssetOpen(false); };
                if (editingAssetId) updateAsset.mutate({ assetId: editingAssetId, payload }, { onSuccess });
                else createAsset.mutate(payload, { onSuccess });
              }}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div><Label htmlFor="asset-name">Tên đồ *</Label><Input id="asset-name" value={assetName} onChange={(e) => setAssetName(e.target.value)} placeholder="Ví dụ: Áo đồng phục" required /></div>
                  <div><Label htmlFor="asset-category">Loại</Label><Input id="asset-category" value={assetCategory} onChange={(e) => setAssetCategory(e.target.value)} placeholder="Thiết bị, áo, khóa..." /></div>
                  <div><Label htmlFor="asset-quantity">Số lượng</Label><Input id="asset-quantity" type="number" min="1" value={assetQuantity} onChange={(e) => setAssetQuantity(e.target.value)} /></div>
                  <div><Label htmlFor="asset-image">Ảnh</Label><Input id="asset-image" type="file" accept="image/*" capture="environment" onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      if (typeof reader.result !== 'string') return;
                      const image = new Image();
                      image.onload = () => {
                        const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
                        const canvas = document.createElement('canvas');
                        canvas.width = Math.max(1, Math.round(image.width * scale));
                        canvas.height = Math.max(1, Math.round(image.height * scale));
                        canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
                        setAssetImageData(canvas.toDataURL('image/jpeg', 0.82));
                      };
                      image.src = reader.result;
                    };
                    reader.readAsDataURL(file);
                  }} />{assetImageData && <p className="mt-1 text-xs text-emerald-700">Đã chọn ảnh.</p>}</div>
                  <div className="sm:col-span-2"><Label htmlFor="asset-note">Ghi chú / tình trạng</Label><Input id="asset-note" value={assetNote} onChange={(e) => setAssetNote(e.target.value)} placeholder="Tình trạng khi cấp" /></div>
                </div>
                <div className="flex justify-end gap-2"><DialogClose asChild><Button type="button" variant="secondary">Hủy</Button></DialogClose><Button type="submit" disabled={createAsset.isPending || updateAsset.isPending || !assetName.trim()}>{createAsset.isPending || updateAsset.isPending ? 'Đang lưu…' : editingAssetId ? 'Lưu thay đổi' : 'Thêm'}</Button></div>
              </form>
            </DialogContent>
          </Dialog>
        </TabsContent>

        </Tabs></div>
      </section>

      <Dialog open={deleteFaceOpen} onOpenChange={setDeleteFaceOpen}>
        <DialogContent className="p-6">
          <DialogTitle>Xóa khuôn mặt chấm công</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-ink-muted">Xóa mẫu khuôn mặt của {data.fullName}. Nhân viên sẽ được mời đăng ký khuôn mặt mới ở lần mở trang chấm công tiếp theo.</DialogDescription>
          <div className="mt-5 flex justify-end gap-2"><DialogClose asChild><Button type="button" variant="secondary">Hủy</Button></DialogClose><Button variant="danger" disabled={purgeFace.isPending} onClick={() => purgeFace.mutate(id, { onSuccess: () => setDeleteFaceOpen(false) })}>{purgeFace.isPending ? 'Đang xóa…' : 'Xóa'}</Button></div>
        </DialogContent>
      </Dialog>

      <Dialog open={portraitOpen} onOpenChange={setPortraitOpen}>
        <DialogContent className="max-h-[95dvh] max-w-4xl overflow-hidden bg-ink p-2 sm:p-3">
          <DialogTitle className="sr-only">Ảnh chân dung của {data.fullName}</DialogTitle>
          <img
            src={portraitUrl ?? undefined}
            alt={`Ảnh chân dung của ${data.fullName}`}
            className="mx-auto max-h-[88dvh] max-w-full rounded-lg object-contain"
          />
        </DialogContent>
      </Dialog>

      <Dialog open={!!fullImageUrl} onOpenChange={(open) => { if (!open) setFullImageUrl(null); }}>
        <DialogContent className="max-h-[95dvh] max-w-4xl overflow-hidden bg-ink p-2 sm:p-3">
          <DialogTitle className="sr-only">Ảnh căn cước</DialogTitle>
          {fullImageUrl && <img src={fullImageUrl} alt="Ảnh căn cước nhân viên" className="mx-auto max-h-[88dvh] max-w-full rounded-lg object-contain" />}
        </DialogContent>
      </Dialog>

      <Dialog open={resetPasswordOpen} onOpenChange={setResetPasswordOpen}>
        <DialogContent className="p-6">
          <DialogTitle>Đặt lại mật khẩu nhân viên</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-ink-muted">Mật khẩu mới là mật khẩu tạm. Nhân viên sẽ được yêu cầu đổi sau khi đăng nhập.</DialogDescription>
          <form className="mt-5 space-y-4" onSubmit={(event) => {
            event.preventDefault();
            if (!data.user) return;
            resetPassword.mutate({ password: temporaryPassword, currentPassword: resetActorPassword }, {
              onSuccess: () => { setResetPasswordOpen(false); setResetActorPassword(''); setTemporaryPassword(''); },
            });
          }}>
            <div><Label>Mật khẩu admin hiện tại</Label><Input type="password" autoComplete="current-password" value={resetActorPassword} onChange={(event) => setResetActorPassword(event.target.value)} required /></div>
            <div><Label>Mật khẩu tạm mới</Label><Input type="password" autoComplete="new-password" minLength={8} value={temporaryPassword} onChange={(event) => setTemporaryPassword(event.target.value)} required /></div>
            <div className="flex justify-end gap-2"><DialogClose asChild><Button type="button" variant="secondary">Hủy</Button></DialogClose><Button type="submit" disabled={resetPassword.isPending}>{resetPassword.isPending ? 'Đang đặt lại…' : 'Đặt lại'}</Button></div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={permanentDeleteOpen} onOpenChange={setPermanentDeleteOpen}>
        <DialogContent className="p-6">
          <DialogTitle>Xóa vĩnh viễn nhân viên</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-ink-muted">
            Xóa tài khoản, lịch sử chấm công, lương, ca làm, hồ sơ và dữ liệu nhân sự của {data.fullName}. Hành động này không thể hoàn tác.
          </DialogDescription>
          <form className="mt-5 space-y-4" onSubmit={onPermanentDelete}>
            <div>
              <Label>Mật khẩu hiện tại của admin</Label>
              <Input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" required />
            </div>
            {eligibility && !eligibility.canDelete && (
              <p className="rounded-lg bg-accent-pink/15 px-3 py-2 text-sm text-pink-700">
                Sẽ xóa {eligibility.total} bản ghi lịch sử liên quan.
              </p>
            )}
            <div className="flex justify-end gap-2"><DialogClose asChild><Button type="button" variant="secondary">Hủy</Button></DialogClose><Button type="submit" variant="danger" disabled={del.isPending}>Xóa</Button></div>
          </form>
        </DialogContent>
      </Dialog>
      <EmploymentUpdateDialog employeeId={id} currentStatus={data.workStatus} probationDays={data.probationDays ?? 20} onOpen={employmentUpdateOpen} onClose={() => setEmploymentUpdateOpen(false)} onSaved={() => {}} />
    </div>
  );
}

function ContactIcon() { return <ShieldCheck className="size-5" />; }
function ProfileCard({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) { return <section className="rounded-card border border-border p-4 sm:p-5"><h3 className="flex items-center gap-2 text-lg font-semibold [&_svg]:text-purple-700">{icon}{title}</h3><div className="mt-3">{children}</div></section>; }
function ProfileField({ label, value }: { label: string; value?: string | null }) { const displayValue = value || '—'; return <div className="min-w-0 border-b border-border py-2 last:border-b-0" title={value || undefined}><span className="block truncate text-xs text-ink-muted">{label}</span><span className="mt-0.5 block truncate whitespace-nowrap text-sm font-medium">{displayValue}</span></div>; }
function tenure(joinDate: string, exitDate?: string | null) {
  const toCalendarDate = (value: string) => {
    const [year, month, day] = value.slice(0, 10).split("-").map(Number);
    if (!year || !month || !day) return null;
    return new Date(Date.UTC(year, month - 1, day));
  };
  const start = toCalendarDate(joinDate);
  const end = toCalendarDate(exitDate ?? new Date().toISOString());
  if (!start || !end) return "—";

  let months =
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
    end.getUTCMonth() -
    start.getUTCMonth();
  if (end.getUTCDate() < start.getUTCDate()) months--;
  if (months < 0) return "—";
  if (months === 0) return `${Math.floor((end.getTime() - start.getTime()) / 86_400_000)} ngày`;

  const years = Math.floor(months / 12);
  const remainingMonths = months % 12;
  return [
    years ? `${years} năm` : null,
    remainingMonths ? `${remainingMonths} tháng` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

function SalaryTab({
  entries,
}: {
  entries: { id: string; amount: string; currency: string; effectiveDate: string; reason?: string | null }[];
}) {
  return (
    <div>
      {entries.length ? (
        <div className="overflow-hidden rounded-card border border-border bg-card shadow-card">
          {entries.map((s) => (
            <div key={s.id} className="flex items-center justify-between border-b border-border px-4 py-3 last:border-0">
              <div>
                <div className="text-right text-sm font-medium">{formatCurrency(Number(s.amount))}</div>
                {s.reason && <div className="text-xs text-ink-subtle">{s.reason}</div>}
              </div>
              <div className="text-xs text-ink-muted">{formatDate(s.effectiveDate)}</div>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState title="Chưa có lịch sử lương" />
      )}
    </div>
  );
}

function DocsTab({
  employeeId,
  documents,
}: {
  employeeId: string;
  documents: { id: string; docType: string; fileUrl: string; fileName: string; status: string }[];
}) {
  const upload = useUploadDocument(employeeId);
  const del = useDeleteDocument(employeeId);
  const [docType, setDocType] = useState('KTP');

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) upload.mutate({ file, docType }, { onSuccess: () => (e.target.value = '') });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-card border border-border bg-card p-4 shadow-card">
        <div className="w-40">
          <Label>Loại tài liệu</Label>
          <Select value={docType} onChange={(e) => setDocType(e.target.value)}>
            {DOC_TYPES.map((t) => (
              <option key={t} value={t}>
                {t === 'CONTRACT' ? 'Hợp đồng' : t === 'OTHER' ? 'Khác' : t}
              </option>
            ))}
          </Select>
        </div>
        <Button asChild variant="secondary" disabled={upload.isPending}>
          <label className="cursor-pointer">
            <Upload /> {upload.isPending ? 'Đang tải lên…' : 'Tải tệp lên'}
            <input type="file" className="hidden" onChange={onFile} disabled={upload.isPending} />
          </label>
        </Button>
      </div>

      {documents.length ? (
        <div className="overflow-hidden rounded-card border border-border bg-card shadow-card">
          {documents.map((d) => (
            <div key={d.id} className="flex items-center justify-between border-b border-border px-4 py-3 last:border-0">
              <div className="flex items-center gap-3">
                <FileText className="size-4 text-ink-subtle" />
                <div>
                  <div className="text-sm font-medium">{d.fileName}</div>
                  <div className="text-xs text-ink-subtle">
                    <StatusBadge status={d.docType} /> <StatusBadge status={d.status} />
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button asChild variant="ghost" size="icon">
                  <a href={d.fileUrl} target="_blank" rel="noreferrer" aria-label="Mở tệp">
                    <ExternalLink />
                  </a>
                </Button>
                <Button variant="ghost" size="icon" onClick={() => del.mutate(d.id)} aria-label="Xóa tài liệu">
                  <Trash2 />
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState title="Chưa có tài liệu" description="Tải lên CCCD, mã số thuế, CV hoặc hợp đồng." />
      )}
    </div>
  );
}
