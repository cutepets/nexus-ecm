'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, Loader2, Send, X } from 'lucide-react';
import { toast } from 'sonner';
import { IosPermissionGuideCard } from '@/components/shared/ios-permission-guide-card';
import { useAuthStore } from '@/stores/auth-store';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  isCameraPermissionDeniedError,
  isIosWebEnvironment,
  queryWebPermissionState,
} from '@/lib/ios-permission-guide';
import {
  useCreateManualAttendanceRequest,
  useManualAttendanceLocations,
  useManualAttendanceSuggestions,
  useManualAttendanceWorkSchedules,
} from './api';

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
  exceptionType,
  onOpenChange,
  onCompleted,
}: {
  open: boolean;
  employeeId: string;
  kind: 'check-in' | 'check-out';
  initialPhoto?: string;
  coords: Coordinates;
  exceptionType:
    | 'GPS_UNAVAILABLE'
    | 'GPS_PERMISSION_DENIED'
    | 'OUTSIDE_GEOFENCE'
    | 'CAMERA_PERMISSION_DENIED'
    | 'FACE_UNRECOGNIZED';
  onOpenChange: (open: boolean) => void;
  onCompleted: () => void;
}) {
  const [photo, setPhoto] = useState(initialPhoto ?? '');
  const [scheduleId, setScheduleId] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraPermissionDenied, setCameraPermissionDenied] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const submittingRef = useRef(false);
  const manualAttendance = useCreateManualAttendanceRequest();
  const { data: workSchedules } = useManualAttendanceWorkSchedules(open && Boolean(employeeId));
  const { data: eligibleLocations, isLoading: locationsLoading } = useManualAttendanceLocations(
    employeeId,
    open,
  );
  const { data: suggestions } = useManualAttendanceSuggestions(employeeId, open);
  const [branchLocationId, setBranchLocationId] = useState('');
  const currentUser = useAuthStore((state) => state.user);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const isManagerOnBehalf = Boolean(
    employeeId &&
      employeeId !== currentUser?.employeeId &&
      (hasPermission('attendance:update') || hasPermission('attendance:review')),
  );
  const requiresEvidence = !isManagerOnBehalf;

  useEffect(() => {
    if (!open) {
      submittingRef.current = false;
      return;
    }
    submittingRef.current = false;
    setPhoto(initialPhoto ?? '');
    setScheduleId('');
    setBranchLocationId('');
    setReason(
      exceptionType === 'CAMERA_PERMISSION_DENIED'
        ? 'Không cấp được quyền camera.'
        : exceptionType !== 'FACE_UNRECOGNIZED'
          ? exceptionType === 'GPS_PERMISSION_DENIED'
            ? 'Chưa cấp quyền vị trí GPS.'
            : exceptionType === 'OUTSIDE_GEOFENCE'
              ? 'Đã định vị nhưng ngoài điểm chấm công.'
              : 'Không lấy được vị trí GPS.'
          : 'Camera không nhận diện được khuôn mặt.',
    );
    setError('');
    setCameraPermissionDenied(exceptionType === 'CAMERA_PERMISSION_DENIED');
  }, [exceptionType, initialPhoto, open]);

  useEffect(() => {
    if (!open || !suggestions) return;
    setScheduleId((current) => current || suggestions.workScheduleId || '');
    setBranchLocationId((current) => current || suggestions.branchLocationId || '');
  }, [open, suggestions]);

  useEffect(() => {
    if (!open || !cameraActive) {
      setCameraReady(false);
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    const videoElement = videoRef.current;
    const startCamera = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Trình duyệt không hỗ trợ mở camera.');
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'user' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        const video = videoElement ?? videoRef.current;
        if (!video) throw new Error('Không tìm thấy khung camera.');
        video.srcObject = stream;
        await video.play();
        if (!cancelled) {
          setCameraPermissionDenied(false);
          setCameraReady(true);
        }
      } catch (caught) {
        const deniedByError = isCameraPermissionDeniedError(caught);
        const permState = deniedByError ? 'denied' : await queryWebPermissionState('camera');
        const denied = deniedByError || permState === 'denied';
        setCameraPermissionDenied(denied);
        setError(
          denied
            ? 'Quyền camera đang bị từ chối. Hãy bật quyền Camera rồi thử lại.'
            : caught instanceof Error
              ? caught.message
              : 'Không thể mở camera. Hãy kiểm tra quyền camera rồi thử lại.',
        );
        setCameraActive(false);
      }
    };

    void startCamera();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((track) => track.stop());
      if (videoElement) videoElement.srcObject = null;
    };
  }, [cameraActive, open]);

  const capturePhoto = () => {
    const video = videoRef.current;
    if (!video?.videoWidth) {
      setError('Camera chưa sẵn sàng. Hãy đợi hình ảnh xuất hiện rồi thử lại.');
      return;
    }
    const scale = Math.min(1, 960 / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth * scale;
    canvas.height = video.videoHeight * scale;
    const context = canvas.getContext('2d');
    if (!context) {
      setError('Không thể tạo ảnh minh chứng. Hãy thử lại.');
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    setPhoto(canvas.toDataURL('image/jpeg', 0.88));
    setError('');
    setCameraActive(false);
  };

  const loadPhoto = (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Vui lòng chọn một tệp hình ảnh.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPhoto(reader.result);
        setError('');
      }
    };
    reader.onerror = () => setError('Không thể đọc ảnh đã chọn.');
    reader.readAsDataURL(file);
  };

  const sendManualAttendance = () => {
    if (submittingRef.current || manualAttendance.isPending) return;
    if (
      ['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(exceptionType) &&
      !branchLocationId
    ) {
      setError('Chọn điểm chấm công để quản lý đối chiếu vị trí.');
      return;
    }
    if (requiresEvidence && !photo) {
      const msg =
        exceptionType === 'CAMERA_PERMISSION_DENIED'
          ? 'Vui lòng chọn ảnh từ thư viện hoặc ảnh chụp màn hình lỗi.'
          : 'Bắt buộc đính kèm ít nhất 1 ảnh minh chứng.';
      setError(msg);
      toast.error(msg);
      return;
    }
    if (!scheduleId || reason.trim().length < 5) {
      const msg = 'Vui lòng chọn ca làm và nhập lý do tối thiểu 5 ký tự.';
      setError(msg);
      toast.error(msg);
      return;
    }
    submittingRef.current = true;
    manualAttendance.mutate(
      {
        employeeId,
        action: kind === 'check-in' ? 'CHECK_IN' : 'CHECK_OUT',
        workScheduleId: scheduleId,
        branchLocationId,
        exceptionType,
        reason: reason.trim(),
        photo,
        lat: coords?.lat,
        lng: coords?.lng,
        accuracyMeters: coords?.accuracyMeters,
        deviceInfo: { userAgent: navigator.userAgent, camera: 'user' },
      },
      {
        onSuccess: onCompleted,
        onError: () => {
          submittingRef.current = false;
        },
      },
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
          <div>
            <DialogTitle>Chấm công thủ công</DialogTitle>
            <DialogDescription className="sr-only">
              Biểu mẫu gửi ảnh và thông tin chấm công thủ công chờ quản lý duyệt.
            </DialogDescription>
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={closeDialog} aria-label="Đóng">
            <X />
          </Button>
        </div>

        <div className="mt-4 space-y-4">
          <div className="space-y-1.5">
            <span className="block text-sm font-medium text-ink">
              {isManagerOnBehalf ? 'Ảnh minh chứng (Tùy chọn)' : 'Ảnh minh chứng *'}
            </span>
            <div className="overflow-hidden rounded-xl border border-border bg-ink/5">
              {cameraActive && exceptionType !== 'CAMERA_PERMISSION_DENIED' ? (
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  className="aspect-[4/3] w-full -scale-x-100 object-cover"
                />
              ) : photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- temporary evidence photo is a browser data URL.
                <img
                  src={photo}
                  alt="Ảnh minh chứng chấm công"
                  className="aspect-[4/3] w-full object-cover"
                />
              ) : (
                <div className="flex aspect-[4/3] items-center justify-center px-6 text-center text-sm text-ink-muted">
                  {exceptionType === 'CAMERA_PERMISSION_DENIED'
                    ? 'Chọn ảnh từ thư viện hoặc ảnh chụp màn hình lỗi'
                    : 'Chưa có ảnh minh chứng'}
                </div>
              )}
            </div>
          </div>

          {cameraPermissionDenied && isIosWebEnvironment() ? (
            <IosPermissionGuideCard
              permission="camera"
              variant="light"
              onRetry={() => {
                setError('');
                setCameraPermissionDenied(false);
                setCameraActive(true);
              }}
            />
          ) : null}

          {exceptionType === 'CAMERA_PERMISSION_DENIED' ? (
            <label
              data-testid="manual-camera-denied-gallery-picker"
              className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium text-ink hover:bg-canvas"
            >
              <ImagePlus className="size-4" aria-hidden="true" />
              <span>{photo ? 'Đổi ảnh từ thư viện' : 'Chọn ảnh từ thư viện'}</span>
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.currentTarget.value = '';
                  loadPhoto(file);
                }}
              />
            </label>
          ) : cameraActive ? (
            <Button type="button" className="w-full" onClick={capturePhoto} disabled={!cameraReady}>
              <Camera /> Chụp ảnh minh chứng
            </Button>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setError('');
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
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.currentTarget.value = '';
                    loadPhoto(file);
                  }}
                />
              </label>
            </div>
          )}

          <label className="block text-sm font-medium text-ink">
            {exceptionType === 'CAMERA_PERMISSION_DENIED'
              ? 'Chi nhánh (nếu định vị được)'
              : 'Chi nhánh'}
            <select
              value={branchLocationId}
              onChange={(event) => setBranchLocationId(event.target.value)}
              className="mt-1 h-11 w-full rounded-xl border border-border bg-card px-3 text-sm"
              disabled={locationsLoading}
            >
              <option value="">
                {locationsLoading
                  ? 'Đang tải điểm chấm…'
                  : exceptionType === 'CAMERA_PERMISSION_DENIED'
                    ? 'Chưa định vị được'
                    : 'Chọn chi nhánh / điểm chấm'}
              </option>
              {eligibleLocations?.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.branchName}
                </option>
              ))}
            </select>
          </label>
          {!locationsLoading && !eligibleLocations?.length ? (
            <p className="text-sm text-red-600" role="alert">
              Chưa có điểm chấm công đang hoạt động.
            </p>
          ) : null}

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
            {exceptionType === 'CAMERA_PERMISSION_DENIED'
              ? 'Lý do không cấp quyền camera'
              : exceptionType === 'FACE_UNRECOGNIZED'
                ? 'Lý do lỗi nhận diện'
                : 'Lý do GPS'}
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              minLength={5}
              maxLength={1000}
              placeholder={
                exceptionType === 'CAMERA_PERMISSION_DENIED'
                  ? 'Mô tả lỗi không cấp quyền camera'
                  : exceptionType === 'FACE_UNRECOGNIZED'
                    ? 'Mô tả lỗi nhận diện khuôn mặt'
                    : 'Mô tả tình trạng GPS hoặc điểm chấm'
              }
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
            disabled={
              manualAttendance.isPending ||
              (requiresEvidence && !photo) ||
              (['GPS_UNAVAILABLE', 'GPS_PERMISSION_DENIED', 'OUTSIDE_GEOFENCE'].includes(
                exceptionType,
              ) &&
                !branchLocationId)
            }
          >
            {manualAttendance.isPending ? <Loader2 className="animate-spin" /> : <Send />}
            {manualAttendance.isPending ? 'Đang gửi…' : 'Gửi chấm công thủ công'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
