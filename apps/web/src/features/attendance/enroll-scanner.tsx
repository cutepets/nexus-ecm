'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useFaceCamera } from './face/useFaceCamera';
import { detectSingleFace, descriptorToArray } from './face/detectFace';
import { checkQuality } from './face/quality';
import { useEnrollFace } from './api';
import { FaceEnrollmentCameraView } from './face-enrollment-camera-view';

const TARGET_FRAMES = 5;
type EnrollmentPhase = 'idle' | 'capturing' | 'done' | 'error';

export function EnrollScanner({ employeeId, onComplete, onExit }: { employeeId: string; onComplete?: () => void; onExit?: () => void }) {
  const router = useRouter();
  const { videoRef, ready, error, capturePhoto, facingMode, switchCamera, retry, stopCamera } = useFaceCamera();
  const enroll = useEnrollFace();
  const [phase, setPhase] = useState<EnrollmentPhase>('idle');
  const [count, setCount] = useState(0);
  const [hint, setHint] = useState('Hãy nhìn thẳng vào camera để bắt đầu đăng ký');
  const descriptorsRef = useRef<number[][]>([]);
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
    setCount(0);
    setPhase('capturing');
    setHint('Giữ mặt thẳng và nhìn vào camera để ghi nhận mẫu khuôn mặt');
    activeRef.current = true;
    const tick = async () => {
      if (!activeRef.current) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2) { rafRef.current = requestAnimationFrame(tick); return; }
      const detection = await detectSingleFace(video);
      if (!activeRef.current) return;
      if (!detection) { setHint('Chưa nhận diện được khuôn mặt. Hãy nhìn thẳng vào camera'); rafRef.current = requestAnimationFrame(tick); return; }
      const quality = checkQuality(detection);
      if (!quality.ok) { setHint(quality.reason ?? 'Hãy điều chỉnh lại vị trí khuôn mặt'); rafRef.current = requestAnimationFrame(tick); return; }
      descriptorsRef.current.push(descriptorToArray(detection));
      const nextCount = descriptorsRef.current.length;
      setCount(nextCount);
      setHint(`Đang ghi nhận mẫu ${nextCount}/${TARGET_FRAMES}…`);
      if (nextCount >= TARGET_FRAMES) {
        stopLoop();
        setHint('Đang lưu dữ liệu khuôn mặt…');
        const sampleImage = capturePhoto() ?? undefined;
        enroll.mutate({ employeeId, embeddings: descriptorsRef.current, sampleImage }, {
          onSuccess: () => { setPhase('done'); setHint('Đăng ký khuôn mặt hoàn tất'); stopCamera(); },
          onError: () => { setPhase('error'); setHint('Không thể lưu khuôn mặt. Hãy thử lại'); },
        });
        return;
      }
      timeoutRef.current = window.setTimeout(() => {
        timeoutRef.current = null;
        if (activeRef.current) rafRef.current = requestAnimationFrame(tick);
      }, 400);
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
