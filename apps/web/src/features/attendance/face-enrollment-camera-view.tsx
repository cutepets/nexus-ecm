'use client';

import type { RefObject } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Glasses,
  Loader2,
  RefreshCw,
  SwitchCamera,
  X,
} from 'lucide-react';
import { IosPermissionGuideCard } from '@/components/shared/ios-permission-guide-card';
import { Button } from '@/components/ui/button';
import { isIosWebEnvironment } from '@/lib/ios-permission-guide';

export type EnrollmentViewPhase = 'idle' | 'capturing' | 'ask_glasses' | 'done' | 'error';

interface FaceEnrollmentCameraViewProps {
  videoRef: RefObject<HTMLVideoElement>;
  facingMode: 'user' | 'environment';
  phase: EnrollmentViewPhase;
  count: number;
  targetFrames: number;
  ready: boolean;
  hasCameraError: boolean;
  cameraPermissionDenied?: boolean;
  statusMessage: string;
  append?: boolean;
  onExit: () => void;
  onStart: () => void;
  onRetry: () => void;
  onSwitchCamera: () => void;
  onAddGlasses?: () => void;
  onDone: () => void;
}

export function FaceEnrollmentCameraView({
  videoRef,
  facingMode,
  phase,
  count,
  targetFrames,
  ready,
  hasCameraError,
  cameraPermissionDenied = false,
  statusMessage,
  append = false,
  onExit,
  onStart,
  onRetry,
  onSwitchCamera,
  onAddGlasses,
  onDone,
}: FaceEnrollmentCameraViewProps) {
  const isDone = phase === 'done';
  const isAskGlasses = phase === 'ask_glasses';
  const showIosCameraGuide = Boolean(cameraPermissionDenied && isIosWebEnvironment());

  return (
    <div className="relative h-full min-h-[min(88dvh,48rem)] w-full overflow-hidden bg-ink text-white md:rounded-2xl">
      <video
        ref={videoRef}
        className={`absolute inset-0 h-full w-full object-cover object-center ${facingMode === 'user' ? '-scale-x-100' : ''}`}
        autoPlay
        muted
        playsInline
      />

      {isAskGlasses ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-emerald-950/90 px-6 text-center">
          <CheckCircle2 className="size-14 text-emerald-300" />
          <p className="text-xl font-semibold">Đã lưu mẫu không kính</p>
          <p className="text-sm text-emerald-100/90">Thêm mẫu đeo kính? (Tùy chọn)</p>
        </div>
      ) : null}

      {isDone ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-emerald-950/90 px-6 text-center">
          <CheckCircle2 className="size-16 text-emerald-300" />
          <p className="text-xl font-semibold">
            {append ? 'Đã lưu mẫu đeo kính' : 'Đã đăng ký khuôn mặt'}
          </p>
        </div>
      ) : null}

      <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-4 bg-gradient-to-b from-black/70 to-transparent px-4 pb-10 pt-[calc(env(safe-area-inset-top)+1rem)] text-white md:px-6 md:pt-5">
        <div className="flex items-center gap-3">
          <Button type="button" variant="secondary" size="icon" onClick={onExit} aria-label="Thoát">
            <X />
          </Button>
          <span className="text-sm font-semibold md:text-base">
            {append ? 'Thêm mẫu đeo kính' : 'Đăng ký khuôn mặt'}
          </span>
        </div>
        <span className="rounded-full bg-purple-500/90 px-3 py-1 text-xs font-semibold tracking-wide">
          {append ? 'ĐEO KÍNH' : 'KHÔNG KÍNH'}
        </span>
      </div>

      <div className="absolute inset-x-0 bottom-0 space-y-3 bg-gradient-to-t from-black/90 via-black/70 to-transparent px-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-16 text-center md:px-6 md:pb-5">
        {showIosCameraGuide ? (
          <IosPermissionGuideCard
            permission="camera"
            variant="dark"
            className="mx-auto max-w-xl"
            onRetry={onRetry}
          />
        ) : phase === 'error' || hasCameraError ? (
          <div
            role="alert"
            className="mx-auto flex max-w-xl items-start gap-2.5 rounded-2xl border border-rose-400/60 bg-rose-950/90 px-4 py-3 text-left text-sm text-rose-50 shadow-lg"
          >
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-rose-300" />
            <div className="min-w-0">
              <p className="font-semibold text-white">Không lưu được khuôn mặt</p>
              <p className="mt-0.5 leading-relaxed text-rose-100">{statusMessage}</p>
            </div>
          </div>
        ) : !isAskGlasses && !isDone ? (
          <p className="mx-auto max-w-2xl text-base font-medium text-white md:text-lg">
            {statusMessage}
          </p>
        ) : null}

        {phase === 'capturing' ? (
          <p className="text-xs text-white/70">
            {count}/{targetFrames} mẫu
          </p>
        ) : null}

        <div className="flex flex-wrap justify-center gap-3">
          {phase === 'idle' && !hasCameraError ? (
            <Button onClick={onStart} disabled={!ready}>
              {ready ? (
                'Bắt đầu'
              ) : (
                <>
                  <Loader2 className="animate-spin" /> Đang mở camera…
                </>
              )}
            </Button>
          ) : null}
          {phase === 'capturing' ? (
            <Button disabled>
              <Loader2 className="animate-spin" /> Đang chụp…
            </Button>
          ) : null}
          {phase === 'idle' && ready && !hasCameraError ? (
            <Button
              type="button"
              variant="secondary"
              size="icon"
              onClick={onSwitchCamera}
              aria-label="Đổi camera"
            >
              <SwitchCamera />
            </Button>
          ) : null}
          {phase === 'error' || hasCameraError ? (
            <>
              {!showIosCameraGuide ? (
                <Button onClick={onRetry} variant="secondary">
                  <RefreshCw /> Thử lại
                </Button>
              ) : null}
              <Button onClick={onExit} variant="secondary">
                Thoát
              </Button>
            </>
          ) : null}
          {isAskGlasses ? (
            <>
              {onAddGlasses ? (
                <Button onClick={onAddGlasses} variant="secondary">
                  <Glasses className="size-4" /> Thêm mẫu đeo kính
                </Button>
              ) : null}
              <Button onClick={onDone}>Hoàn tất</Button>
            </>
          ) : null}
          {isDone ? <Button onClick={onDone}>Hoàn tất</Button> : null}
        </div>
      </div>
    </div>
  );
}
