'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useFaceCamera } from './face/useFaceCamera';
import { inspectFaceFrame } from './face/detectFace';
import { checkQuality } from './face/quality';
import { FaceStabilityTracker } from './face/liveness';
import { extractAttendanceErrorMessage, useEnrollFace } from './api';
import { FaceEnrollmentCameraView, type EnrollmentViewPhase } from './face-enrollment-camera-view';

const TARGET_FRAMES = 4;
const CAPTURE_TIMEOUT_MS = 20_000;
const MIN_STABLE_MS = 200;

function formatEnrollSaveError(err: unknown): string {
  const response = (
    err as {
      response?: {
        status?: number;
        data?: {
          code?: string;
          message?: string | string[];
          matchedEmployee?: { employeeNo?: string; fullName?: string };
        };
      };
    }
  )?.response;

  if (!response) {
    return 'Mất kết nối máy chủ. Kiểm tra mạng rồi thử lại.';
  }

  const matched = response.data?.matchedEmployee;
  if (response.data?.code === 'FACE_ALREADY_ENROLLED_OTHER' && matched?.fullName) {
    const label = matched.employeeNo
      ? `${matched.fullName} (${matched.employeeNo})`
      : matched.fullName;
    return `Trùng khuôn mặt với ${label}.`;
  }

  const apiMessage = extractAttendanceErrorMessage(err, '').trim();
  if (apiMessage && apiMessage !== 'Dữ liệu không hợp lệ hoặc không thể xử lý yêu cầu.') {
    return apiMessage;
  }

  if (response.status === 413) {
    return 'Ảnh quá dung lượng (413). Hãy thử chụp lại.';
  }
  if (response.status === 403) {
    return 'Không có quyền đăng ký khuôn mặt.';
  }
  if (response.status === 401) {
    return 'Phiên đăng nhập hết hạn. Vui lòng đăng nhập lại.';
  }
  if (response.status === 409) {
    return 'Nhân viên đã có khuôn mặt cũ chưa xóa.';
  }
  return `Lỗi lưu khuôn mặt (${response.status ?? 'máy chủ'}). Hãy thử lại.`;
}

export function EnrollScanner({
  employeeId,
  append: initialAppend = false,
  onComplete,
  onExit,
}: {
  employeeId: string;
  append?: boolean;
  onComplete?: () => void;
  onExit?: () => void;
}) {
  const router = useRouter();
  const [appendMode, setAppendMode] = useState(initialAppend);
  const idleHint = (isGlassesStep: boolean) =>
    isGlassesStep ? 'Đeo kính vào và nhìn thẳng camera' : 'Bỏ kính ra và nhìn thẳng camera';
  const {
    videoRef,
    ready,
    error,
    permissionDenied,
    capturePhoto,
    facingMode,
    switchCamera,
    retry,
    requestPermission,
    stopCamera,
  } = useFaceCamera();
  const enroll = useEnrollFace();
  const [phase, setPhase] = useState<EnrollmentViewPhase>('idle');
  const [count, setCount] = useState(0);
  const [hint, setHint] = useState(() => idleHint(initialAppend));
  const framesRef = useRef<string[]>([]);
  const primaryPhotoRef = useRef<string | undefined>();
  const lastVideoTimeRef = useRef<number>(-1);
  const stabilityRef = useRef<FaceStabilityTracker>(new FaceStabilityTracker(2));
  const hadFaceInAttemptRef = useRef(false);
  const lastIssueRef = useRef<string>('Chưa thấy khuôn mặt trong khung');
  const startedAtRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const activeRef = useRef(false);

  const stopLoop = () => {
    activeRef.current = false;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    rafRef.current = null;
    timeoutRef.current = null;
  };

  const start = () => {
    if (!ready || enroll.isPending) return;
    framesRef.current = [];
    primaryPhotoRef.current = undefined;
    lastVideoTimeRef.current = -1;
    stabilityRef.current.reset();
    hadFaceInAttemptRef.current = false;
    lastIssueRef.current = 'Chưa thấy khuôn mặt trong khung';
    startedAtRef.current = Date.now();
    setCount(0);
    setPhase('capturing');
    setHint(
      appendMode
        ? 'Đeo kính và giữ yên mặt trước camera'
        : 'Không đeo kính, giữ yên mặt trước camera',
    );
    activeRef.current = true;
    const tick = async () => {
      if (!activeRef.current) return;
      if (Date.now() - startedAtRef.current > CAPTURE_TIMEOUT_MS) {
        stopLoop();
        setPhase('error');
        setHint(
          `Chưa đủ mẫu (${framesRef.current.length}/${TARGET_FRAMES}): ${lastIssueRef.current}`,
        );
        return;
      }
      const video = videoRef.current;
      if (!video || video.readyState < 2) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }
      if (video.currentTime === lastVideoTimeRef.current) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }
      let frameInfo;
      try {
        frameInfo = await inspectFaceFrame(video);
      } catch {
        stopLoop();
        setPhase('error');
        setHint('Lỗi nhận diện trên trình duyệt. Bấm Thử lại.');
        return;
      }
      if (!activeRef.current) return;

      if (frameInfo.status === 'multiple') {
        stabilityRef.current.reset();
        const msg = `Có ${frameInfo.count} người trong khung — chỉ để 1 người`;
        lastIssueRef.current = msg;
        setHint(msg);
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      if (frameInfo.status === 'none') {
        stabilityRef.current.reset();
        const msg = hadFaceInAttemptRef.current
          ? 'Mất dấu khuôn mặt — giữ mặt giữa khung'
          : 'Đưa khuôn mặt vào giữa camera';
        lastIssueRef.current = msg;
        setHint(msg);
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      hadFaceInAttemptRef.current = true;
      const { detection } = frameInfo;
      const quality = checkQuality(detection);
      if (!quality.ok) {
        stabilityRef.current.reset();
        const msg = quality.reason ?? 'Khuôn mặt chưa rõ';
        lastIssueRef.current = msg;
        setHint(msg);
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      const box = detection.detection.box;
      if (
        video.videoWidth > 0 &&
        video.videoHeight > 0 &&
        (box.x < video.videoWidth * 0.04 ||
          box.y < video.videoHeight * 0.03 ||
          box.x + box.width > video.videoWidth * 0.96 ||
          box.y + box.height > video.videoHeight * 0.86)
      ) {
        stabilityRef.current.reset();
        const msg = 'Đưa khuôn mặt vào chính giữa khung';
        lastIssueRef.current = msg;
        setHint(msg);
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      const stableMs = stabilityRef.current.update(detection, performance.now());
      if (stableMs < MIN_STABLE_MS) {
        const msg = 'Giữ yên điện thoại để chụp mẫu';
        lastIssueRef.current = msg;
        setHint(msg);
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      const frameJpeg = capturePhoto(640);
      if (!frameJpeg) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }
      lastVideoTimeRef.current = video.currentTime;
      if (!primaryPhotoRef.current) {
        primaryPhotoRef.current = capturePhoto(960) ?? frameJpeg;
      }
      framesRef.current.push(frameJpeg);
      const nextCount = framesRef.current.length;
      setCount(nextCount);
      setHint(`Giữ yên khuôn mặt…`);
      if (nextCount >= TARGET_FRAMES) {
        stopLoop();
        setHint('Đang lưu khuôn mặt…');
        const sampleImages = framesRef.current;
        const sampleImage = primaryPhotoRef.current ?? sampleImages[0];
        enroll.mutate(
          { employeeId, sampleImages, sampleImage, append: appendMode },
          {
            onSuccess: () => {
              if (!appendMode) {
                setPhase('ask_glasses');
              } else {
                setPhase('done');
                stopCamera();
              }
            },
            onError: (err) => {
              setPhase('error');
              setHint(formatEnrollSaveError(err));
            },
          },
        );
        return;
      }
      timeoutRef.current = window.setTimeout(() => {
        timeoutRef.current = null;
        if (activeRef.current) rafRef.current = requestAnimationFrame(tick);
      }, 320);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  useEffect(
    () => () => {
      stopLoop();
      stopCamera();
    },
    [stopCamera],
  );

  const handleExit = () => {
    stopLoop();
    stopCamera();
    if (onExit) onExit();
    else router.push('/dashboard/cham-cong');
  };
  const handleRetry = () => {
    stopLoop();
    setCount(0);
    setPhase('idle');
    setHint(idleHint(appendMode));
    if (permissionDenied) {
      void requestPermission();
      return;
    }
    retry();
  };
  const handleAddGlasses = () => {
    stopLoop();
    setAppendMode(true);
    setCount(0);
    setPhase('idle');
    setHint(idleHint(true));
  };
  const handleDone = () => {
    stopLoop();
    stopCamera();
    if (onComplete) onComplete();
    else router.push('/dashboard/cham-cong');
  };

  return (
    <FaceEnrollmentCameraView
      videoRef={videoRef}
      facingMode={facingMode}
      phase={phase}
      count={count}
      targetFrames={TARGET_FRAMES}
      ready={ready}
      hasCameraError={Boolean(error)}
      cameraPermissionDenied={permissionDenied}
      statusMessage={error ?? hint}
      append={appendMode}
      onExit={handleExit}
      onStart={start}
      onRetry={handleRetry}
      onSwitchCamera={() => {
        stopLoop();
        setPhase('idle');
        switchCamera();
      }}
      onAddGlasses={handleAddGlasses}
      onDone={handleDone}
    />
  );
}
