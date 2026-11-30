"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  useCreateManualAttendanceRequest,
  useManualAttendanceWorkSchedules,
} from "./api";

type Coordinates = {
  lat: number;
  lng: number;
  accuracyMeters: number;
} | null;

export function ManualAttendanceDialog({
  open,
  employeeId,
  kind,
  initialPhoto,
  coords,
  onOpenChange,
  onCompleted,
}: {
  open: boolean;
  employeeId: string;
  kind: "check-in" | "check-out";
  initialPhoto?: string;
  coords: Coordinates;
  onOpenChange: (open: boolean) => void;
  onCompleted: () => void;
}) {
  const [photo, setPhoto] = useState(initialPhoto ?? "");
  const [scheduleId, setScheduleId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const manualAttendance = useCreateManualAttendanceRequest();
  const { data: workSchedules } = useManualAttendanceWorkSchedules(
    open && Boolean(employeeId),
  );

  useEffect(() => {
    if (!open) return;
    setPhoto(initialPhoto ?? "");
    setScheduleId("");
    setReason("");
    setError("");
  }, [initialPhoto, open]);

  useEffect(() => {
    if (!open || !cameraActive) {
      setCameraReady(false);
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    const startCamera = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Trình duyệt không hỗ trợ mở camera.");
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "user" } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) throw new Error("Không tìm thấy khung camera.");
        video.srcObject = stream;
        await video.play();
        if (!cancelled) setCameraReady(true);
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : "Không thể mở camera. Hãy kiểm tra quyền camera rồi thử lại.",
        );
        setCameraActive(false);
      }
    };

    void startCamera();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((track) => track.stop());
      if (videoRef.current) videoRef.current.srcObject = null;
    };
  }, [cameraActive, open]);

  const capturePhoto = () => {
    const video = videoRef.current;
    if (!video?.videoWidth) {
      setError("Camera chưa sẵn sàng. Hãy đợi hình ảnh xuất hiện rồi thử lại.");
      return;
    }
    const scale = Math.min(1, 960 / video.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth * scale;
    canvas.height = video.videoHeight * scale;
    const context = canvas.getContext("2d");
    if (!context) {
      setError("Không thể tạo ảnh minh chứng. Hãy thử lại.");
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    setPhoto(canvas.toDataURL("image/jpeg", 0.88));
    setError("");
    setCameraActive(false);
  };

  const loadPhoto = (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Vui lòng chọn một tệp hình ảnh.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setPhoto(reader.result);
        setError("");
      }
    };
    reader.onerror = () => setError("Không thể đọc ảnh đã chọn.");
    reader.readAsDataURL(file);
  };

  const sendManualAttendance = () => {
    if (!photo || !scheduleId || reason.trim().length < 5) {
      setError(
        "Hãy có ảnh minh chứng, chọn ca làm và nhập lý do tối thiểu 5 ký tự.",
      );
      return;
    }
    manualAttendance.mutate(
      {
        employeeId,
        action: kind === "check-in" ? "CHECK_IN" : "CHECK_OUT",
        workScheduleId: scheduleId,
        reason: reason.trim(),
        photo,
        lat: coords?.lat,
        lng: coords?.lng,
        accuracyMeters: coords?.accuracyMeters,
        deviceInfo: { userAgent: navigator.userAgent, camera: "user" },
      },
      { onSuccess: onCompleted },
    );
  };

  const closeDialog = () => {
    setCameraActive(false);
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) closeDialog();
      }}
    >
      <DialogContent className="left-0 top-0 flex h-[100dvh] max-h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 flex-col overflow-y-auto rounded-none border-0 p-5 sm:p-6 md:left-1/2 md:top-1/2 md:h-auto md:max-h-[88dvh] md:w-[min(92vw,36rem)] md:max-w-[36rem] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:border">
        <div className="flex items-center justify-between gap-4">
          <DialogTitle>Chấm công thủ công</DialogTitle>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={closeDialog}
            aria-label="Đóng"
          >
            <X />
          </Button>
        </div>

        <div className="mt-4 space-y-4">
          <div className="overflow-hidden rounded-xl border border-border bg-ink/5">
            {cameraActive ? (
              <video
                ref={videoRef}
                muted
                playsInline
                className="aspect-[4/3] w-full -scale-x-100 object-cover"
              />
            ) : photo ? (
              // eslint-disable-next-line @next/next/no-img-element -- temporary camera evidence is a browser data URL.
              <img
                src={photo}
                alt="Ảnh minh chứng chấm công"
                className="aspect-[4/3] w-full object-cover"
              />
            ) : (
              <div className="flex aspect-[4/3] items-center justify-center text-sm text-ink-muted">
                Chưa có ảnh minh chứng
              </div>
            )}
          </div>

          {cameraActive ? (
            <Button
              type="button"
              className="w-full"
              onClick={capturePhoto}
              disabled={!cameraReady}
            >
              <Camera /> Chụp ảnh minh chứng
            </Button>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setError("");
                  setCameraActive(true);
                }}
              >
                <Camera /> Chụp ảnh mới
              </Button>
              <label className="flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium text-ink hover:bg-canvas">
                Chọn ảnh
                <input
                  type="file"
                  accept="image/*"
                  capture="user"
                  className="sr-only"
                  onChange={(event) => loadPhoto(event.target.files?.[0])}
                />
              </label>
            </div>
          )}

          <label className="block text-sm font-medium text-ink">
            Ca làm
            <select
              value={scheduleId}
              onChange={(event) => setScheduleId(event.target.value)}
              className="mt-1 h-11 w-full rounded-xl border border-border bg-card px-3 text-sm"
            >
              <option value="">Chọn ca làm</option>
              {workSchedules?.map((schedule) => (
                <option key={schedule.id} value={schedule.id}>
                  {schedule.name} · {schedule.startTime}–{schedule.endTime}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm font-medium text-ink">
            Lý do chấm thủ công
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              minLength={5}
              maxLength={1000}
              placeholder="Ví dụ: Camera không nhận diện được khuôn mặt."
              className="mt-1 min-h-28 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm"
            />
          </label>

          {error ? (
            <p className="text-sm text-red-600" role="alert">
              {error}
            </p>
          ) : null}
          <Button
            className="w-full"
            onClick={sendManualAttendance}
            disabled={manualAttendance.isPending}
          >
            {manualAttendance.isPending ? <Loader2 className="animate-spin" /> : <Send />}
            {manualAttendance.isPending ? "Đang gửi…" : "Gửi chấm công thủ công"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
