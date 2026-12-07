'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useFaceCamera } from './face/useFaceCamera';
import { inspectFaceFrame, descriptorToArray } from './face/detectFace';
import { checkQuality } from './face/quality';
import { FaceStabilityTracker } from './face/liveness';
import { extractAttendanceErrorMessage, useEnrollFace } from './api';
import { FaceEnrollmentCameraView } from './face-enrollment-camera-view';

const TARGET_FRAMES = 5;
const CAPTURE_TIMEOUT_MS = 20_000;
const MIN_STABLE_MS = 220;
type EnrollmentPhase = 'idle' | 'capturing' | 'done' | 'error';

function formatEnrollSaveError(err: unknown): string {
  const response = (err as {
    response?: {
      status?: number;
      data?: {
        code?: string;
        message?: string | string[];
        matchedEmployee?: { employeeNo?: string; fullName?: string };
      };
    };
  })?.response;

  if (!response) {
    return 'Không kết nối được máy chủ (mất mạng hoặc kết nối chập chờn). Kiểm tra mạng rồi thử lại.';
  }

  const matched = response.data?.matchedEmployee;
  if (response.data?.code === 'FACE_ALREADY_ENROLLED_OTHER' && matched?.fullName) {
    const label = matched.employeeNo
      ? `${matched.fullName} (${matched.employeeNo})`
      : matched.fullName;
    return `Trùng khuôn mặt với nhân viên ${label}. Kiểm tra lại hồ sơ đó trước khi đăng ký.`;
  }

  const apiMessage = extractAttendanceErrorMessage(err, '').trim();
  if (
    apiMessage &&
    apiMessage !== 'Dữ liệu không hợp lệ hoặc không thể xử lý yêu cầu.'
  ) {
    return apiMessage;
  }

  if (response.status === 413) {
    return 'Ảnh mẫu vượt quá dung lượng cho phép (lỗi 413). Hãy thử chụp lại.';
  }
  if (response.status === 403) {
    return 'Tài khoản hiện tại không có quyền đăng ký khuôn mặt cho nhân viên này.';
  }
  if (response.status === 401) {
    return 'Phiên đăng nhập đã hết hạn. Vui lòng tải lại trang hoặc đăng nhập lại.';
  }
  if (response.status === 409) {
    return 'Khuôn mặt bị trùng hoặc nhân viên này đã có dữ liệu khuôn mặt cũ chưa xóa.';
  }
  return `Lỗi máy chủ khi lưu khuôn mặt (mã ${response.status ?? 'không xác định'}). Hãy thử lại.`;
}

export function EnrollScanner({ employeeId, onComplete, onExit }: { employeeId: string; onComplete?: () => void; onExit?: () => void }) {
  const router = useRouter();
  const { videoRef, ready, error, capturePhoto, facingMode, switchCamera, retry, stopCamera } = useFaceCamera();
  const enroll = useEnrollFace();
  const [phase, setPhase] = useState<EnrollmentPhase>('idle');
  const [count, setCount] = useState(0);
  const [hint, setHint] = useState('Hãy nhìn thẳng vào camera để bắt đầu đăng ký');
  const descriptorsRef = useRef<number[][]>([]);
  const stabilityRef = useRef<FaceStabilityTracker>(new FaceStabilityTracker(2));
  const hadFaceInAttemptRef = useRef(false);
  const lastIssueRef = useRef<string>('Chưa nhận diện được khuôn mặt trong khung hình');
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
    descriptorsRef.current = [];
    stabilityRef.current.reset();
    hadFaceInAttemptRef.current = false;
    lastIssueRef.current = 'Chưa nhận diện được khuôn mặt trong khung hình';
    startedAtRef.current = Date.now();
    setCount(0);
    setPhase('capturing');
    setHint('Giữ yên điện thoại và nhìn thẳng vào camera');
    activeRef.current = true;
    const tick = async () => {
      if (!activeRef.current) return;
      if (Date.now() - startedAtRef.current > CAPTURE_TIMEOUT_MS) {
        stopLoop();
        setPhase('error');
        setHint(`Chưa lấy đủ ${TARGET_FRAMES} mẫu (${descriptorsRef.current.length}/${TARGET_FRAMES}): ${lastIssueRef.current}`);
        return;
      }
      const video = videoRef.current;
      if (!video || video.readyState < 2) { rafRef.current = requestAnimationFrame(tick); return; }
      let frameInfo;
      try {
        frameInfo = await inspectFaceFrame(video);
      } catch {
        stopLoop();
        setPhase('error');
        setHint('Bộ nhận diện khuôn mặt gặp sự cố trên trình duyệt. Hãy bấm Thử lại.');
        return;
      }
      if (!activeRef.current) return;

      if (frameInfo.status === 'multiple') {
        stabilityRef.current.reset();
        const msg = `Có ${frameInfo.count} khuôn mặt trong khung hình — chỉ để 1 người trước camera`;
        lastIssueRef.current = msg;
        setHint(msg);
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      if (frameInfo.status === 'none') {
        stabilityRef.current.reset();
        const msg = hadFaceInAttemptRef.current
          ? 'Mất dấu khuôn mặt (do di chuyển nhanh hoặc ngược sáng) — hãy giữ mặt trong khung'
          : 'Chưa thấy khuôn mặt — hãy nhìn thẳng vào giữa camera';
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
        const msg = quality.reason ?? 'Khuôn mặt chưa rõ — hãy điều chỉnh ánh sáng và khoảng cách';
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
        const msg = 'Khuôn mặt bị lệch sát mép màn hình — hãy đưa mặt vào chính giữa';
        lastIssueRef.current = msg;
        setHint(msg);
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      const stableMs = stabilityRef.current.update(detection, performance.now());
      if (stableMs < MIN_STABLE_MS) {
        const msg = 'Tay hoặc khuôn mặt đang bị rung — hãy giữ yên một nhịp để chụp mẫu';
        lastIssueRef.current = msg;
        setHint(msg);
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      descriptorsRef.current.push(descriptorToArray(detection));
      const nextCount = descriptorsRef.current.length;
      setCount(nextCount);
      setHint(`Đã ghi nhận mẫu ${nextCount}/${TARGET_FRAMES} — giữ yên khuôn mặt…`);
      if (nextCount >= TARGET_FRAMES) {
        stopLoop();
        setHint('Đang kiểm tra trùng và lưu dữ liệu khuôn mặt…');
        const sampleImage = capturePhoto() ?? undefined;
        enroll.mutate({ employeeId, embeddings: descriptorsRef.current, sampleImage }, {
          onSuccess: () => { setPhase('done'); setHint('Đăng ký khuôn mặt hoàn tất'); stopCamera(); },
          onError: (err) => {
            setPhase('error');
            setHint(formatEnrollSaveError(err));
          },
        });
        return;
      }
      timeoutRef.current = window.setTimeout(() => {
        timeoutRef.current = null;
        if (activeRef.current) rafRef.current = requestAnimationFrame(tick);
      }, 350);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  useEffect(() => () => { stopLoop(); stopCamera(); }, [stopCamera]);

  const handleExit = () => { stopLoop(); stopCamera(); if (onExit) onExit(); else router.push('/dashboard/cham-cong'); };
  const handleRetry = () => { stopLoop(); setCount(0); setPhase('idle'); setHint('Hãy nhìn thẳng vào camera để bắt đầu đăng ký'); retry(); };

  return <FaceEnrollmentCameraView
    videoRef={videoRef}
    facingMode={facingMode}
    phase={phase}
    count={count}
    targetFrames={TARGET_FRAMES}
    ready={ready}
    hasCameraError={Boolean(error)}
    statusMessage={error ?? hint}
    onExit={handleExit}
    onStart={start}
    onRetry={handleRetry}
    onSwitchCamera={() => { stopLoop(); setPhase('idle'); switchCamera(); }}
    onDone={() => (onComplete ? onComplete() : router.push('/dashboard/cham-cong'))}
  />;
}
