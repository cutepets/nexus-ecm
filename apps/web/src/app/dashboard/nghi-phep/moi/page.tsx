'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Upload } from 'lucide-react';
import { EvidencePhotoAddButton, EvidencePhotoGrid } from '@/components/shared/evidence-photo-grid';
import { PageHeader } from '@/components/shared/page-header';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { EmployeeSelect } from '@/features/attendance/employee-select';
import {
  formatLeaveTypeName,
  uploadLeaveDoc,
  useCreateLeave,
  useLeaveBalances,
  useLeaveTypes,
} from '@/features/leave/api';
import { useAuthStore } from '@/stores/auth-store';
import { vnTodayIso } from '@/lib/vn-time';

function inclusiveDays(fromDate: string, toDate: string): number {
  if (!fromDate || !toDate || fromDate > toDate) return 0;
  const start = new Date(`${fromDate}T12:00:00+07:00`);
  const end = new Date(`${toDate}T12:00:00+07:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  return Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
}

export default function NewLeavePage() {
  const router = useRouter();
  const today = vnTodayIso();
  const { data: types } = useLeaveTypes();
  const create = useCreateLeave();

  // Managers/HR may file on behalf of others; employees auto-file for themselves.
  const canManage = useAuthStore((s) => s.hasPermission('leave:approve'));
  const ownEmployeeId = useAuthStore((s) => s.user?.employeeId);
  const [picked, setPicked] = useState(ownEmployeeId ?? '');
  const employeeId = canManage ? picked || ownEmployeeId || '' : (ownEmployeeId ?? '');
  const [leaveTypeId, setLeaveTypeId] = useState('');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [reason, setReason] = useState('');
  const [uploading, setUploading] = useState(false);
  const [docKey, setDocKey] = useState<string | null>(null);
  const [docName, setDocName] = useState('');
  const [evidencePhotos, setEvidencePhotos] = useState<string[]>([]);
  const [compressingPhotos, setCompressingPhotos] = useState(false);

  const { data: balances, isLoading: loadingBalances } = useLeaveBalances(employeeId);
  const selectedType = types?.find((t) => t.id === leaveTypeId);

  const balanceByTypeId = useMemo(() => {
    const map = new Map<string, { remaining: number; allocated: number }>();
    const targetYear = Number(startDate.slice(0, 4)) || new Date().getFullYear();
    for (const item of balances ?? []) {
      const existing = map.get(item.leaveType.id);
      if (!existing || item.year === targetYear) {
        map.set(item.leaveType.id, {
          remaining: item.remaining,
          allocated: item.allocated,
        });
      }
    }
    return map;
  }, [balances, startDate]);

  const leaveDays = inclusiveDays(startDate, endDate);
  const selectedBalance = selectedType ? balanceByTypeId.get(selectedType.id) : undefined;
  // Không có số dư (hoặc không được xem) thì để trống, không lấy hạn mức mặc định thay thế.
  const hasQuota = Boolean(selectedType && selectedType.defaultQuota > 0);
  const remainingDays = hasQuota ? (selectedBalance?.remaining ?? null) : null;
  const allocatedDays = hasQuota ? (selectedBalance?.allocated ?? null) : null;
  const missingBalanceText = loadingBalances ? 'đang tải số dư' : 'chưa có số dư';
  const exceedsQuota = Boolean(
    remainingDays !== null && leaveDays > 0 && leaveDays > remainingDays,
  );

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = Array.from(e.currentTarget.files ?? [])[0];
    e.currentTarget.value = '';
    if (!file) return;
    setUploading(true);
    try {
      setDocKey(await uploadLeaveDoc(file));
      setDocName(file.name);
      toast.success('Đã tải tệp minh chứng');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không thể tải tệp lên');
    } finally {
      setUploading(false);
    }
  };

  const isManagerOnBehalf = Boolean(canManage && employeeId && employeeId !== ownEmployeeId);
  const requiresProof = !isManagerOnBehalf;
  const missingRequiredProof = Boolean(requiresProof && !docKey && evidencePhotos.length === 0);

  const invalid =
    create.isPending ||
    uploading ||
    compressingPhotos ||
    !employeeId ||
    !leaveTypeId ||
    !startDate ||
    !endDate ||
    leaveDays < 1 ||
    reason.trim().length < 3 ||
    exceedsQuota ||
    missingRequiredProof;

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!employeeId || !leaveTypeId) {
      toast.error(
        canManage ? 'Vui lòng chọn nhân viên và loại nghỉ phép' : 'Vui lòng chọn loại nghỉ phép',
      );
      return;
    }
    if (exceedsQuota) {
      toast.error('Số ngày nghỉ vượt quá quỹ phép năm còn lại');
      return;
    }
    if (missingRequiredProof) {
      toast.error('Bắt buộc đính kèm ít nhất 1 ảnh minh chứng.');
      return;
    }
    create.mutate(
      {
        employeeId,
        leaveTypeId,
        startDate,
        endDate,
        reason: reason.trim(),
        ...(docKey ? { documentUrl: docKey } : {}),
        ...(evidencePhotos.length ? { evidencePhotos } : {}),
      },
      { onSuccess: () => router.push('/dashboard/phe-duyet') },
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Tạo phiếu nghỉ phép" />
      <form onSubmit={onSubmit} className="mx-auto max-w-2xl space-y-6">
        <div className="rounded-card border border-border bg-card p-6 shadow-card">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {canManage ? (
              <div className="sm:col-span-2">
                <EmployeeSelect value={picked} onChange={setPicked} />
              </div>
            ) : null}

            <div className="sm:col-span-2">
              <Label htmlFor="leave-type-select">Loại nghỉ phép *</Label>
              <Select
                id="leave-type-select"
                className="mt-1"
                value={leaveTypeId}
                onChange={(e) => setLeaveTypeId(e.target.value)}
              >
                <option value="">— Chọn loại nghỉ —</option>
                {types?.map((t) => {
                  const bal = balanceByTypeId.get(t.id);
                  const quotaSuffix =
                    t.defaultQuota > 0
                      ? ` (${bal ? `còn ${bal.remaining} ngày` : missingBalanceText})`
                      : '';
                  return (
                    <option key={t.id} value={t.id}>
                      {formatLeaveTypeName(t.name)}
                      {quotaSuffix}
                    </option>
                  );
                })}
              </Select>
            </div>

            <div>
              <Label htmlFor="leave-start-date">Từ ngày *</Label>
              <Input
                id="leave-start-date"
                className="mt-1"
                type="date"
                required
                value={startDate}
                onChange={(e) => {
                  const next = e.target.value;
                  setStartDate(next);
                  if (!endDate || endDate < next) setEndDate(next);
                }}
              />
            </div>

            <div>
              <Label htmlFor="leave-end-date">Đến ngày *</Label>
              <Input
                id="leave-end-date"
                className="mt-1"
                type="date"
                required
                min={startDate}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>

            {selectedType ? (
              <div
                className={`rounded-xl border px-3 py-2 text-xs sm:col-span-2 ${
                  exceedsQuota
                    ? 'border-rose-200 bg-rose-50 text-rose-700'
                    : 'border-border bg-canvas/70 text-ink-muted'
                }`}
              >
                <span>Số ngày nghỉ: {leaveDays} ngày</span>
                {remainingDays !== null && allocatedDays !== null ? (
                  <>
                    <span>
                      {' '}
                      · Quỹ phép còn: {remainingDays} / {allocatedDays} ngày
                    </span>
                    {exceedsQuota ? (
                      <span className="ml-1 font-semibold">(Vượt quá quỹ phép còn lại)</span>
                    ) : null}
                  </>
                ) : hasQuota ? (
                  <span> · Quỹ phép: {missingBalanceText}</span>
                ) : selectedType.requiresDoc ? (
                  <span> · Bắt buộc đính kèm giấy khám bệnh / đơn thuốc hoặc ảnh minh chứng</span>
                ) : (
                  <span> · Không trừ phép năm</span>
                )}
              </div>
            ) : null}

            <div className="sm:col-span-2">
              <Label htmlFor="leave-reason">Lý do *</Label>
              <Textarea
                id="leave-reason"
                className="mt-1 min-h-24"
                required
                minLength={3}
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  selectedType?.requiresDoc ? 'Mô tả tình trạng sức khỏe' : 'Nêu lý do nghỉ phép'
                }
              />
            </div>

            <div className="space-y-2 sm:col-span-2">
              <Label>
                {isManagerOnBehalf
                  ? selectedType?.requiresDoc
                    ? `Giấy tờ / Ảnh minh chứng (Tùy chọn) · ${evidencePhotos.length}/5`
                    : `Ảnh minh chứng (Tùy chọn) · ${evidencePhotos.length}/5`
                  : selectedType?.requiresDoc
                    ? `Giấy tờ / Ảnh minh chứng * (${evidencePhotos.length}/5)`
                    : `Ảnh minh chứng * (${evidencePhotos.length}/5)`}
              </Label>
              <div className="flex flex-wrap items-start gap-2">
                <EvidencePhotoAddButton
                  remainingSlots={Math.max(0, 5 - evidencePhotos.length)}
                  onAddPhotos={(encoded) =>
                    setEvidencePhotos((current) => [...current, ...encoded].slice(0, 5))
                  }
                  onProcessingChange={setCompressingPhotos}
                />
                {selectedType?.requiresDoc ? (
                  <Button asChild type="button" variant="secondary" size="sm" disabled={uploading}>
                    <label className="cursor-pointer">
                      <Upload className="size-4" />{' '}
                      {uploading ? 'Đang tải…' : docKey ? 'Đổi tệp' : 'Tải tệp'}
                      <input
                        type="file"
                        accept=".pdf,image/*"
                        className="sr-only"
                        disabled={uploading}
                        onChange={onFile}
                      />
                    </label>
                  </Button>
                ) : null}
              </div>
              {missingRequiredProof ? (
                <p role="alert" className="text-xs text-rose-600">
                  Bắt buộc đính kèm ít nhất 1 ảnh minh chứng.
                </p>
              ) : null}

              {docKey ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  <span className="truncate">Đã tải tệp: {docName || docKey}</span>
                  <button
                    type="button"
                    className="shrink-0 font-medium text-rose-600 hover:underline"
                    onClick={() => {
                      setDocKey(null);
                      setDocName('');
                    }}
                  >
                    Xóa tệp
                  </button>
                </div>
              ) : null}

              <EvidencePhotoGrid
                photos={evidencePhotos}
                columnsClassName="grid-cols-3 gap-2 sm:grid-cols-5"
                onRemove={(index) =>
                  setEvidencePhotos((current) => current.filter((_, item) => item !== index))
                }
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={() => router.back()}>
            Hủy
          </Button>
          <Button type="submit" disabled={invalid}>
            {create.isPending ? 'Đang gửi…' : 'Gửi phiếu'}
          </Button>
        </div>
      </form>
    </div>
  );
}
