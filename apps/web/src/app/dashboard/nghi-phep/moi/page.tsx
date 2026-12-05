"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Camera, ImagePlus, Upload } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { EmployeeSelect } from "@/features/attendance/employee-select";
import {
  formatLeaveTypeName,
  uploadLeaveDoc,
  useCreateLeave,
  useLeaveBalances,
  useLeaveTypes,
} from "@/features/leave/api";
import { useAuthStore } from "@/stores/auth-store";
import { vnTodayIso } from "@/lib/vn-time";

function inclusiveDays(fromDate: string, toDate: string): number {
  if (!fromDate || !toDate || fromDate > toDate) return 0;
  const start = new Date(`${fromDate}T12:00:00+07:00`);
  const end = new Date(`${toDate}T12:00:00+07:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  return Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
}

async function compressEvidencePhoto(file: File): Promise<string> {
  const source = await new Promise<HTMLImageElement>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Không thể đọc ảnh"));
    reader.onload = () => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Ảnh không hợp lệ"));
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
  const scale = Math.min(1, 1280 / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Không thể xử lý ảnh");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.75);
}

export default function NewLeavePage() {
  const router = useRouter();
  const today = vnTodayIso();
  const { data: types } = useLeaveTypes();
  const create = useCreateLeave();

  // Managers/HR may file on behalf of others; employees auto-file for themselves.
  const canManage = useAuthStore((s) => s.hasPermission("leave:approve"));
  const ownEmployeeId = useAuthStore((s) => s.user?.employeeId);
  const [picked, setPicked] = useState(ownEmployeeId ?? "");
  const employeeId = canManage ? picked || ownEmployeeId || "" : ownEmployeeId ?? "";
  const [leaveTypeId, setLeaveTypeId] = useState("");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [reason, setReason] = useState("");
  const [uploading, setUploading] = useState(false);
  const [docKey, setDocKey] = useState<string | null>(null);
  const [docName, setDocName] = useState("");
  const [evidencePhotos, setEvidencePhotos] = useState<string[]>([]);

  const { data: balances } = useLeaveBalances(employeeId);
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
  const selectedBalance = selectedType
    ? balanceByTypeId.get(selectedType.id)
    : undefined;
  const remainingDays =
    selectedType && selectedType.defaultQuota > 0
      ? (selectedBalance?.remaining ?? selectedType.defaultQuota)
      : null;
  const allocatedDays =
    selectedType && selectedType.defaultQuota > 0
      ? (selectedBalance?.allocated ?? selectedType.defaultQuota)
      : null;
  const exceedsQuota = Boolean(
    remainingDays !== null && leaveDays > 0 && leaveDays > remainingDays,
  );

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      setDocKey(await uploadLeaveDoc(file));
      setDocName(file.name);
      toast.success("Đã tải tệp minh chứng");
    } catch {
      toast.error("Không thể tải tệp lên");
    } finally {
      setUploading(false);
    }
  };

  const addPhotos = async (files: FileList | null) => {
    const remaining = 5 - evidencePhotos.length;
    if (remaining <= 0) return;
    const chosen = Array.from(files ?? [])
      .filter((file) => file.type.startsWith("image/"))
      .slice(0, remaining);
    if (!chosen.length) return;
    try {
      const encoded = await Promise.all(chosen.map(compressEvidencePhoto));
      setEvidencePhotos((current) => [...current, ...encoded].slice(0, 5));
    } catch {
      toast.error("Không thể đọc ảnh minh chứng");
    }
  };

  const missingRequiredProof = Boolean(
    selectedType?.requiresDoc && !docKey && evidencePhotos.length === 0,
  );

  const invalid =
    create.isPending ||
    uploading ||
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
        canManage
          ? "Vui lòng chọn nhân viên và loại nghỉ phép"
          : "Vui lòng chọn loại nghỉ phép",
      );
      return;
    }
    if (exceedsQuota) {
      toast.error("Số ngày nghỉ vượt quá quỹ phép năm còn lại");
      return;
    }
    if (missingRequiredProof) {
      toast.error("Vui lòng đính kèm giấy tờ hoặc ảnh minh chứng");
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
      { onSuccess: () => router.push("/dashboard/phe-duyet") },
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
                      ? ` (còn ${bal ? bal.remaining : t.defaultQuota} ngày)`
                      : "";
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
                    ? "border-rose-200 bg-rose-50 text-rose-700"
                    : "border-border bg-canvas/70 text-ink-muted"
                }`}
              >
                <span>Số ngày nghỉ: {leaveDays} ngày</span>
                {remainingDays !== null && allocatedDays !== null ? (
                  <>
                    <span>
                      {" "}
                      · Quỹ phép còn: {remainingDays} / {allocatedDays} ngày
                    </span>
                    {exceedsQuota ? (
                      <span className="ml-1 font-semibold">
                        (Vượt quá quỹ phép còn lại)
                      </span>
                    ) : null}
                  </>
                ) : selectedType.requiresDoc ? (
                  <span>
                    {" "}
                    · Bắt buộc đính kèm giấy khám bệnh / đơn thuốc hoặc ảnh minh
                    chứng
                  </span>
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
                  selectedType?.requiresDoc
                    ? "Mô tả tình trạng sức khỏe"
                    : "Nêu lý do nghỉ phép"
                }
              />
            </div>

            <div className="space-y-2 sm:col-span-2">
              <Label>
                {selectedType?.requiresDoc
                  ? "Giấy tờ / Ảnh chứng minh * (tối đa 5 ảnh)"
                  : "Ảnh minh chứng (tùy chọn, tối đa 5 ảnh)"}
              </Label>
              <div className="flex flex-wrap gap-2">
                <Button
                  asChild
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={evidencePhotos.length >= 5}
                >
                  <label className="cursor-pointer">
                    <Camera className="size-4" /> Chụp ảnh
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="sr-only"
                      disabled={evidencePhotos.length >= 5}
                      onChange={(e) => {
                        const files = e.target.files;
                        e.target.value = "";
                        void addPhotos(files);
                      }}
                    />
                  </label>
                </Button>
                <Button
                  asChild
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={evidencePhotos.length >= 5}
                >
                  <label className="cursor-pointer">
                    <ImagePlus className="size-4" /> Chọn ảnh
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="sr-only"
                      disabled={evidencePhotos.length >= 5}
                      onChange={(e) => {
                        const files = e.target.files;
                        e.target.value = "";
                        void addPhotos(files);
                      }}
                    />
                  </label>
                </Button>
                {selectedType?.requiresDoc ? (
                  <Button
                    asChild
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={uploading}
                  >
                    <label className="cursor-pointer">
                      <Upload className="size-4" />{" "}
                      {uploading
                        ? "Đang tải…"
                        : docKey
                          ? "Đổi tệp"
                          : "Tải tệp"}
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

              {docKey ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  <span className="truncate">
                    Đã tải tệp: {docName || docKey}
                  </span>
                  <button
                    type="button"
                    className="shrink-0 font-medium text-rose-600 hover:underline"
                    onClick={() => {
                      setDocKey(null);
                      setDocName("");
                    }}
                  >
                    Xóa tệp
                  </button>
                </div>
              ) : null}

              {evidencePhotos.length > 0 ? (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {evidencePhotos.map((photo, index) => (
                    <div
                      key={`${photo.slice(-16)}-${index}`}
                      className="relative overflow-hidden rounded-lg border border-border"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={photo}
                        alt={`Ảnh minh chứng ${index + 1}`}
                        className="aspect-square w-full object-cover"
                      />
                      <button
                        type="button"
                        aria-label={`Xóa ảnh ${index + 1}`}
                        className="absolute right-1 top-1 rounded bg-ink/75 px-1.5 py-0.5 text-xs text-white"
                        onClick={() =>
                          setEvidencePhotos((current) =>
                            current.filter((_, item) => item !== index),
                          )
                        }
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={() => router.back()}
          >
            Hủy
          </Button>
          <Button type="submit" disabled={invalid}>
            {create.isPending ? "Đang gửi…" : "Gửi phiếu"}
          </Button>
        </div>
      </form>
    </div>
  );
}
