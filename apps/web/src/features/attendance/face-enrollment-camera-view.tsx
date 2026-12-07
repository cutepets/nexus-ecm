'use client';

import type { RefObject } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, SwitchCamera, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

type Phase = 'idle' | 'capturing' | 'done' | 'error';

interface FaceEnrollmentCameraViewProps {
  videoRef: RefObject<HTMLVideoElement>;
  facingMode: 'user' | 'environment';
  phase: Phase;
  count: number;
  targetFrames: number;
  ready: boolean;
  hasCameraError: boolean;
  statusMessage: string;
  append?: boolean;
  onExit: () => void;
  onStart: () => void;
  onRetry: () => void;
  onSwitchCamera: () => void;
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
  statusMessage,
  append = false,
  onExit,
  onStart,
  onRetry,
  onSwitchCamera,
  onDone,
}: FaceEnrollmentCameraViewProps) {
  const isDone = phase === 'done';

  return (
    <div className="relative h-full min-h-[min(88dvh,48rem)] w-full overflow-hidden bg-ink text-white md:rounded-2xl">
      <video
        ref={videoRef}
        className={`absolute inset-0 h-full w-full object-cover object-center ${facingMode === 'user' ? '-scale-x-100' : ''}`}
        autoPlay
        muted
        playsInline
      />

      {isDone ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-emerald-950/85 px-6 text-center">
          <CheckCircle2 className="size-16 text-emerald-300" />
          <p className="text-xl font-semibold">
            {append ? 'Đã bổ sung mẫu khuôn mặt' : 'Đã đăng ký khuôn mặt'}
          </p>
        </div>
      ) : null}

      <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-4 bg-gradient-to-b from-black/70 to-transparent px-4 pb-10 pt-[calc(env(safe-area-inset-top)+1rem)] text-white md:px-6 md:pt-5">
        <div className="flex items-center gap-3">
          <Button type="button" variant="secondary" size="icon" onClick={onExit} aria-label="Thoát đăng ký khuôn mặt">
            <X />
          </Button>
          <span className="text-sm font-semibold md:text-base">
            {append ? 'Bổ sung mẫu khuôn mặt (đeo kính / góc sáng)' : 'Đăng ký khuôn mặt chấm công'}
          </span>
        </div>
        <span className="rounded-full bg-purple-500/90 px-3 py-1 text-xs font-semibold tracking-wide">
          {append ? 'BỔ SUNG' : 'ĐĂNG KÝ'}
        </span>
      </div>

      <div className="absolute inset-x-0 bottom-0 space-y-3 bg-gradient-to-t from-black/90 via-black/70 to-transparent px-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-16 text-center md:px-6 md:pb-5">
        {phase === 'error' || hasCameraError ? (
          <div
            role="alert"
            className="mx-auto flex max-w-xl items-start gap-2.5 rounded-2xl border border-rose-400/60 bg-rose-950/90 px-4 py-3 text-left text-sm text-rose-50 shadow-lg"
          >
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-rose-300" />
            <div className="min-w-0">
              <p className="font-semibold text-white">
                {append ? 'Không hoàn tất bổ sung mẫu' : 'Không hoàn tất đăng ký khuôn mặt'}
              </p>
              <p className="mt-0.5 leading-relaxed text-rose-100">{statusMessage}</p>
            </div>
          </div>
        ) : (
          <p className="mx-auto max-w-2xl text-base font-medium text-white md:text-lg">{statusMessage}</p>
        )}
        {phase === 'capturing' ? (
          <p className="text-xs text-white/70">Đã ghi nhận {count}/{targetFrames} mẫu</p>
        ) : null}

        <div className="flex flex-wrap justify-center gap-3">
          {phase === 'idle' && !hasCameraError ? (
            <Button onClick={onStart} disabled={!ready}>
              {ready ? (append ? 'Bắt đầu chụp bổ sung' : 'Bắt đầu đăng ký') : <><Loader2 className="animate-spin" /> Đang chuẩn bị camera…</>}
            </Button>
          ) : null}
          {phase === 'capturing' ? (
            <Button disabled><Loader2 className="animate-spin" /> Đang ghi nhận…</Button>
          ) : null}
          {phase === 'idle' && ready && !hasCameraError ? (
            <Button type="button" variant="secondary" size="icon" onClick={onSwitchCamera} aria-label="Đổi camera">
              <SwitchCamera />
            </Button>
          ) : null}
          {phase === 'error' || hasCameraError ? (
            <>
              <Button onClick={onRetry} variant="secondary"><RefreshCw /> Thử lại</Button>
              <Button onClick={onExit} variant="secondary">Thoát</Button>
            </>
          ) : null}
          {isDone ? <Button onClick={onDone}>Hoàn tất</Button> : null}
        </div>
      </div>
    </div>
  );
}
