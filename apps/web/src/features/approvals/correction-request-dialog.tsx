"use client";

import { useEffect, useRef, useState } from "react";
import { Pencil, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  type AttendanceCorrectionRequest,
  useAttendanceCorrectionRequests,
  useCreateAttendanceCorrection,
  useReviewAttendanceCorrection,
  useUpdateAttendanceCorrection,
} from "@/features/attendance/api";
import { useAuthStore } from "@/stores/auth-store";
import {
  formatVnDate,
  formatVnDateTime,
  formatVnTime,
  vnIsoFromWorkDateAndTime,
  vnTodayIso,
} from "@/lib/vn-time";

const CORRECTION_HISTORY_LABEL: Record<string, string> = {
  CREATED: "Gửi đơn bù công",
  UPDATED: "Cập nhật đơn",
  APPROVED: "Duyệt",
  REJECTED: "Từ chối",
  REQUESTED_MORE_INFO: "Yêu cầu bổ sung",
};

async function readSinglePhoto(file: File): Promise<string> {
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

export function CorrectionRequestDialog({
  open,
  onOpenChange,
  request,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: AttendanceCorrectionRequest | null;
}) {
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const employeeId = useAuthStore((s) => s.user?.employeeId);
  const canReview = hasPermission("attendance:review");

  const detailListQuery = useAttendanceCorrectionRequests(
    open && request?.attendanceId ? request.attendanceId : "",
  );
  const detailed =
    detailListQuery.data?.find((item) => item.id === request?.id) ?? request;

  const ownerEmployeeId = detailed?.employee?.id ?? detailed?.employeeId;
  const isOwner = Boolean(detailed && employeeId && ownerEmployeeId === employeeId);
  const canEdit = Boolean(
    isOwner &&
      detailed &&
      ["PENDING", "NEEDS_MORE_INFO"].includes(detailed.status),
  );
  const canProcess = Boolean(
    canReview && detailed && detailed.status === "PENDING",
  );

  const [editing, setEditing] = useState(false);
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [reason, setReason] = useState("");
  const [evidencePhoto, setEvidencePhoto] = useState<string | undefined>();
  const [reviewNote, setReviewNote] = useState("");

  const updateCorrection = useUpdateAttendanceCorrection();
  const reviewCorrection = useReviewAttendanceCorrection();
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!open || !detailed) {
      submittingRef.current = false;
      return;
    }
    submittingRef.current = false;
    setEditing(false);
    setCheckIn(formatVnTime(detailed.proposedCheckIn, { seconds: false }));
    setCheckOut(formatVnTime(detailed.proposedCheckOut, { seconds: false }));
    setReason(detailed.reason ?? "");
    setEvidencePhoto(undefined);
    setReviewNote("");
  }, [detailed, open]);

  if (!detailed) return null;

  const workDate = detailed.workDate.slice(0, 10);
  const history = detailed.history ?? [];

  const saveEdit = () => {
    if (
      submittingRef.current ||
      updateCorrection.isPending ||
      reason.trim().length < 5 ||
      (!checkIn && !checkOut)
    )
      return;
    submittingRef.current = true;
    updateCorrection.mutate(
      {
        id: detailed.id,
        proposedCheckIn: vnIsoFromWorkDateAndTime(workDate, checkIn),
        proposedCheckOut: vnIsoFromWorkDateAndTime(workDate, checkOut),
        reason: reason.trim(),
        ...(evidencePhoto ? { evidencePhoto } : {}),
      },
      {
        onSuccess: () => setEditing(false),
        onSettled: () => {
          submittingRef.current = false;
        },
      },
    );
  };

  const decide = (decision: "APPROVED" | "REJECTED" | "NEEDS_MORE_INFO") => {
    if (submittingRef.current || reviewCorrection.isPending) return;
    submittingRef.current = true;
    reviewCorrection.mutate(
      {
        id: detailed.id,
        decision,
        note: reviewNote.trim() || undefined,
      },
      {
        onSuccess: () => onOpenChange(false),
        onError: () => {
          submittingRef.current = false;
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-4xl overflow-y-auto p-6">
        <div className="flex items-center justify-between gap-4">
          <DialogTitle>Chi tiết đơn bù công</DialogTitle>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Đóng"
            onClick={() => onOpenChange(false)}
          >
            <X />
          </Button>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(16rem,1fr)]">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas/50 p-4">
              <div>
                <p className="font-semibold">
                  {detailed.employee?.fullName ?? "Nhân viên"}
                </p>
                <p className="text-sm text-ink-muted">
                  Ngày {formatVnDate(detailed.workDate)}
                  {detailed.employee?.employeeNo
                    ? ` · ${detailed.employee.employeeNo}`
                    : ""}
                </p>
              </div>
              <StatusBadge status={detailed.status} />
            </div>

            <section className="space-y-3 rounded-xl border border-border p-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-xs text-ink-muted">Giờ vào đề xuất</p>
                  <p className="mt-0.5 font-medium">
                    {formatVnTime(detailed.proposedCheckIn, { seconds: false }) || "—"}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-ink-muted">Giờ ra đề xuất</p>
                  <p className="mt-0.5 font-medium">
                    {formatVnTime(detailed.proposedCheckOut, { seconds: false }) || "—"}
                  </p>
                </div>
              </div>
              <div>
                <p className="text-sm font-medium">Lý do</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-ink-muted">
                  {detailed.reason}
                </p>
              </div>
              {detailed.reviewNote ? (
                <div>
                  <p className="text-sm font-medium">Phản hồi quản lý</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-ink-muted">
                    {detailed.reviewNote}
                  </p>
                </div>
              ) : null}
              {detailed.evidencePhoto ? (
                <div>
                  <p className="text-sm font-medium">Ảnh minh chứng</p>
                  <a
                    href={detailed.evidencePhoto}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 block w-44 overflow-hidden rounded-lg border border-border"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={detailed.evidencePhoto}
                      alt="Ảnh minh chứng bù công"
                      className="aspect-square w-full object-cover"
                    />
                  </a>
                </div>
              ) : null}
            </section>

            {canEdit ? (
              <section className="rounded-xl border border-border p-4">
                {!editing ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setEditing(true)}
                  >
                    <Pencil /> Sửa đơn
                  </Button>
                ) : (
                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="text-sm font-medium">
                        Giờ vào
                        <Input
                          className="mt-1 min-h-11"
                          type="time"
                          value={checkIn}
                          onChange={(event) => setCheckIn(event.target.value)}
                        />
                      </label>
                      <label className="text-sm font-medium">
                        Giờ ra
                        <Input
                          className="mt-1 min-h-11"
                          type="time"
                          value={checkOut}
                          onChange={(event) => setCheckOut(event.target.value)}
                        />
                      </label>
                    </div>
                    <label className="block text-sm font-medium">
                      Lý do
                      <Textarea
                        className="mt-1 min-h-24"
                        minLength={5}
                        maxLength={1000}
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                      />
                    </label>
                    <label className="block text-sm font-medium">
                      Ảnh minh chứng (tùy chọn)
                      <Input
                        className="mt-1"
                        type="file"
                        accept="image/*"
                        onChange={async (event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (!file) return;
                          try {
                            setEvidencePhoto(await readSinglePhoto(file));
                          } catch {
                            toast.error("Không thể đọc ảnh minh chứng.");
                          }
                        }}
                      />
                    </label>
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setEditing(false)}
                      >
                        Hủy
                      </Button>
                      <Button
                        type="button"
                        disabled={
                          updateCorrection.isPending ||
                          reason.trim().length < 5 ||
                          (!checkIn && !checkOut)
                        }
                        onClick={saveEdit}
                      >
                        {updateCorrection.isPending ? "Đang lưu…" : "Lưu"}
                      </Button>
                    </div>
                  </div>
                )}
              </section>
            ) : null}

            {canProcess ? (
              <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
                <label className="block text-sm font-medium text-amber-950">
                  Ghi chú phê duyệt
                  <Textarea
                    className="mt-1 min-h-20 bg-white"
                    maxLength={1000}
                    value={reviewNote}
                    onChange={(event) => setReviewNote(event.target.value)}
                  />
                </label>
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="danger"
                    className="min-h-11"
                    disabled={reviewCorrection.isPending}
                    onClick={() => decide("REJECTED")}
                  >
                    Từ chối
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11"
                    disabled={reviewCorrection.isPending || !reviewNote.trim()}
                    onClick={() => decide("NEEDS_MORE_INFO")}
                  >
                    Cần bổ sung
                  </Button>
                  <Button
                    type="button"
                    className="min-h-11"
                    disabled={reviewCorrection.isPending}
                    onClick={() => decide("APPROVED")}
                  >
                    Duyệt
                  </Button>
                </div>
              </section>
            ) : null}
          </div>

          <section className="rounded-xl border border-border p-4">
            <h3 className="mb-3 font-medium">Lịch sử thao tác</h3>
            {history.length ? (
              <ol className="space-y-3">
                {history.map((entry) => (
                  <li key={entry.id} className="border-l-2 border-border pl-3">
                    <p className="text-sm font-medium">
                      {CORRECTION_HISTORY_LABEL[entry.action] ?? entry.action}
                    </p>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      {formatVnDateTime(entry.createdAt, "medium")}
                    </p>
                    {entry.note ? (
                      <p className="mt-0.5 text-xs text-ink-muted">
                        {entry.note}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-ink-muted">
                Tạo lúc {formatVnDateTime(detailed.createdAt, "medium")}
              </p>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function CreateCorrectionDialog({
  open,
  onOpenChange,
  defaultWorkDate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultWorkDate?: string;
}) {
  const [workDate, setWorkDate] = useState(defaultWorkDate ?? vnTodayIso());
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [reason, setReason] = useState("");
  const [evidencePhoto, setEvidencePhoto] = useState<string | undefined>();
  const createCorrection = useCreateAttendanceCorrection();
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!open) {
      submittingRef.current = false;
      return;
    }
    submittingRef.current = false;
    setWorkDate(defaultWorkDate ?? vnTodayIso());
    setCheckIn("");
    setCheckOut("");
    setReason("");
    setEvidencePhoto(undefined);
  }, [defaultWorkDate, open]);

  const invalid =
    createCorrection.isPending ||
    !workDate ||
    (!checkIn && !checkOut) ||
    reason.trim().length < 5;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg p-6">
        <div className="flex items-center justify-between gap-4">
          <DialogTitle>Đề nghị bù công</DialogTitle>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Đóng"
            onClick={() => onOpenChange(false)}
          >
            <X />
          </Button>
        </div>
        <form
          className="mt-4 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (submittingRef.current || invalid) return;
            submittingRef.current = true;
            createCorrection.mutate(
              {
                workDate,
                proposedCheckIn: vnIsoFromWorkDateAndTime(workDate, checkIn),
                proposedCheckOut: vnIsoFromWorkDateAndTime(workDate, checkOut),
                reason: reason.trim(),
                ...(evidencePhoto ? { evidencePhoto } : {}),
              },
              {
                onSuccess: () => onOpenChange(false),
                onError: () => {
                  submittingRef.current = false;
                },
              },
            );
          }}
        >
          <label className="block text-sm font-medium">
            Ngày chấm công
            <Input
              className="mt-1 min-h-11"
              type="date"
              required
              max={vnTodayIso()}
              value={workDate}
              onChange={(event) => setWorkDate(event.target.value)}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">
              Giờ vào
              <Input
                className="mt-1 min-h-11"
                type="time"
                value={checkIn}
                onChange={(event) => setCheckIn(event.target.value)}
              />
            </label>
            <label className="text-sm font-medium">
              Giờ ra
              <Input
                className="mt-1 min-h-11"
                type="time"
                value={checkOut}
                onChange={(event) => setCheckOut(event.target.value)}
              />
            </label>
          </div>
          <label className="block text-sm font-medium">
            Lý do
            <Textarea
              className="mt-1 min-h-24"
              minLength={5}
              maxLength={1000}
              required
              placeholder="Quên chấm vào hoặc chấm ra"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <label className="block text-sm font-medium">
            Ảnh minh chứng (tùy chọn)
            <Input
              className="mt-1"
              type="file"
              accept="image/*"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                try {
                  setEvidencePhoto(await readSinglePhoto(file));
                } catch {
                  toast.error("Không thể đọc ảnh minh chứng.");
                }
              }}
            />
          </label>
          {evidencePhoto ? (
            <div className="relative w-32 overflow-hidden rounded-lg border border-border">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={evidencePhoto}
                alt="Ảnh minh chứng"
                className="aspect-square w-full object-cover"
              />
              <button
                type="button"
                className="absolute right-1 top-1 rounded bg-ink/75 px-1.5 py-0.5 text-xs text-white"
                onClick={() => setEvidencePhoto(undefined)}
              >
                ×
              </button>
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
            >
              Hủy
            </Button>
            <Button type="submit" disabled={invalid}>
              {createCorrection.isPending ? "Đang gửi…" : "Gửi bù công"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
