'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDate } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { useLeaveRequest, useDecideLeave, useWithdrawLeave, useUpdateLeave, useDeleteLeaveAsManager } from '@/features/leave/api';

const ACTION_LABEL: Record<string, string> = {
  CREATED: 'Tạo đơn', UPDATED: 'Sửa đơn / bổ sung thông tin', APPROVED: 'Duyệt đơn', REJECTED: 'Từ chối đơn', NEEDS_MORE_INFO: 'Yêu cầu bổ sung', APPROVAL_CANCELLED: 'Hủy duyệt', WITHDRAWN: 'Rút đơn', DELETED: 'Xóa đơn',
};

async function readEvidencePhoto(file: File): Promise<string> {
  const source = await new Promise<HTMLImageElement>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không thể đọc ảnh'));
    reader.onload = () => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Ảnh không hợp lệ'));
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
  const scale = Math.min(1, 1280 / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(source.width * scale);
  canvas.height = Math.round(source.height * scale);
  canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.75);
}

export default function LeaveDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const canApprove = useAuthStore((s) => s.hasPermission('leave:approve'));
  const canCreate = useAuthStore((s) => s.hasPermission('leave:create'));
  const employeeId = useAuthStore((s) => s.user?.employeeId);
  const { data, isLoading } = useLeaveRequest(id);
  const decide = useDecideLeave(id);
  const withdraw = useWithdrawLeave();
  const deleteLeave = useDeleteLeaveAsManager();
  const update = useUpdateLeave(id);
  const [comment, setComment] = useState('');
  const [editing, setEditing] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);

  useEffect(() => {
    if (!data) return;
    setStartDate(new Date(data.startDate).toISOString().slice(0, 10));
    setEndDate(new Date(data.endDate).toISOString().slice(0, 10));
    setReason(data.reason);
  }, [data]);

  if (isLoading || !data) return <Skeleton className="h-96 w-full rounded-card" />;

  const isReviewable = ['PENDING', 'NEEDS_MORE_INFO'].includes(data.status);
  const isApproved = data.status === 'APPROVED';
  const isOwner = Boolean(employeeId && data.employee.id === employeeId);
  const canEdit = canCreate && isOwner && ['PENDING', 'NEEDS_MORE_INFO', 'REJECTED'].includes(data.status);
  const submitEdit = () => update.mutate({ startDate, endDate, reason, ...(photos.length ? { evidencePhotos: photos } : {}) }, {
    onSuccess: () => { setEditing(false); setPhotos([]); },
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Chi tiết đơn xin phép" action={
        <div className="flex gap-2">
          {canEdit && <Button variant="secondary" onClick={() => setEditing((value) => !value)}><Pencil /> {editing ? 'Đóng sửa' : data.status === 'NEEDS_MORE_INFO' ? 'Bổ sung thông tin' : 'Sửa đơn'}</Button>}
          {isOwner && isReviewable && <Button variant="secondary" onClick={() => confirm('Bạn có muốn rút đơn này?') && withdraw.mutate(id, { onSuccess: () => router.push('/dashboard/cuti') })}>Rút đơn</Button>}
          {canApprove && isReviewable && <Button variant="danger" disabled={deleteLeave.isPending} onClick={() => confirm('Xóa phiếu này? Lịch sử thao tác sẽ được giữ lại.') && deleteLeave.mutate(id, { onSuccess: () => router.push('/dashboard/cuti') })}><Trash2 /> Xóa phiếu</Button>}
        </div>
      } />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <div className="rounded-card border border-border bg-card p-6 shadow-card">
            <div className="flex items-center justify-between">
              <div><div className="text-lg font-medium">{data.employee.fullName}</div><div className="text-sm text-ink-muted">{data.leaveType.name} · {data.employee.employeeNo}</div></div>
              <StatusBadge status={data.status} />
            </div>
            {editing ? <div className="mt-5 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1 text-sm">Từ ngày<input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-11 w-full rounded-lg border border-border bg-card px-3" /></label>
                <label className="space-y-1 text-sm">Đến ngày<input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="h-11 w-full rounded-lg border border-border bg-card px-3" /></label>
              </div>
              <label className="block space-y-1 text-sm">Nội dung<Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></label>
              <label className="block space-y-1 text-sm">Ảnh chứng minh (thêm tối đa {Math.max(0, 5 - (data.evidencePhotos?.length ?? 0))} ảnh)<input type="file" accept="image/*" multiple disabled={(data.evidencePhotos?.length ?? 0) + photos.length >= 5} onChange={async (e) => {
                const input = e.currentTarget;
                const files = Array.from(input.files ?? []).slice(0, Math.max(0, 5 - (data.evidencePhotos?.length ?? 0) - photos.length));
                const encoded = await Promise.all(files.map(readEvidencePhoto));
                setPhotos((current) => [...current, ...encoded].slice(0, 5 - (data.evidencePhotos?.length ?? 0)));
                input.value = '';
              }} className="block w-full rounded-lg border border-border p-3" /></label>
              {photos.length > 0 && <p className="text-xs text-ink-muted">Đã chọn thêm {photos.length} ảnh.</p>}
              <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => { setEditing(false); setPhotos([]); }}>Hủy</Button><Button disabled={update.isPending || !reason.trim()} onClick={submitEdit}>Lưu thay đổi</Button></div>
            </div> : <div className="mt-4 grid grid-cols-2 gap-4 text-sm">
              <div><div className="text-xs text-ink-subtle">Bắt đầu</div><div>{formatDate(data.startDate)}</div></div>
              <div><div className="text-xs text-ink-subtle">Kết thúc</div><div>{formatDate(data.endDate)}</div></div>
              <div className="col-span-2"><div className="text-xs text-ink-subtle">Nội dung</div><div>{data.reason}</div></div>
              {data.evidencePhotos?.length ? <div className="col-span-2"><div className="mb-2 text-xs text-ink-subtle">Ảnh chứng minh</div><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{data.evidencePhotos.map((photo, index) => <a key={`${photo.slice(-12)}-${index}`} href={photo} target="_blank" rel="noreferrer"><img src={photo} alt={`Ảnh chứng minh ${index + 1}`} className="aspect-square w-full rounded-lg border border-border object-cover" /></a>)}</div></div> : null}
            </div>}
          </div>

          {canApprove && (isReviewable || isApproved) && <div className="rounded-card border border-border bg-card p-6 shadow-card"><h3 className="text-base font-medium">Xử lý đơn</h3><Textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder={isApproved ? 'Ghi chú hủy duyệt (không bắt buộc)' : 'Ghi chú hoặc nội dung cần nhân viên bổ sung'} className="mt-3" /><div className="mt-3 flex flex-wrap gap-3">{isReviewable ? <><Button variant="secondary" disabled={decide.isPending || !comment.trim()} onClick={() => decide.mutate({ decision: 'NEEDS_MORE_INFO', comment })}><Plus /> Bổ xung</Button><Button variant="danger" disabled={decide.isPending} onClick={() => decide.mutate({ decision: 'REJECTED', comment })}><X /> Từ chối</Button><Button disabled={decide.isPending} onClick={() => decide.mutate({ decision: 'APPROVED', comment })}><Check /> Duyệt đơn</Button></> : <Button variant="secondary" disabled={decide.isPending} onClick={() => decide.mutate({ decision: 'CANCEL_APPROVAL', comment })}><X /> Hủy duyệt</Button>}</div></div>}
        </div>

        <div className="rounded-card border border-border bg-card p-6 shadow-card"><h3 className="mb-4 text-base font-medium">Lịch sử thao tác</h3>
          {data.events?.length ? <ol className="space-y-4">{data.events.map((event) => <li key={event.id} className="border-l-2 border-border pl-3"><div className="text-sm font-medium">{ACTION_LABEL[event.action] ?? event.action}</div><div className="mt-0.5 text-xs text-ink-subtle">{event.actor?.fullName ?? 'Hệ thống'} · {new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(event.createdAt))}</div>{event.comment && <p className="mt-1 text-sm text-ink-muted">{event.comment}</p>}</li>)}</ol> : <p className="text-sm text-ink-muted">Chưa có thao tác.</p>}
        </div>
      </div>
    </div>
  );
}
