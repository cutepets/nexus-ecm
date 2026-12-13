'use client';

import type { RefObject } from 'react';
import {
  AlertTriangle,
  FilePenLine,
  Loader2,
  MapPin,
  RefreshCw,
  SwitchCamera,
  X,
} from 'lucide-react';
import { IosPermissionGuideCard } from '@/components/shared/ios-permission-guide-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { isIosWebEnvironment } from '@/lib/ios-permission-guide';
import type { LivenessChallenge } from './face/liveness';
import { CHALLENGE_LABEL } from './face/liveness';
import {
  ATTENDANCE_INCIDENT_LABELS,
  type AttendanceIncidentCounterResult,
  type AttendanceIncidentPrefill,
} from './incident-suggestion';

type Phase = 'init' | 'liveness' | 'submitting' | 'done' | 'error';

interface AttendanceCameraViewProps {
  videoRef: RefObject<HTMLVideoElement>;
  kind: 'check-in' | 'check-out';
  phase: Phase;
  challenge: LivenessChallenge | null;
  facingMode: 'user' | 'environment';
  gpsRequired: boolean;
  hasLocation: boolean;
  locationLoading: boolean;
  locationError: string;
  hasCameraError: boolean;
  statusMessage: string;
  countdown: number | null;
  cameraPermissionDenied: boolean;
  locationPermissionDenied?: boolean;
  locationServiceOff?: boolean;
  accuracyMeters?: number;
  branchName?: string;
  locationName?: string;
  outsideRange: boolean;
  activeIncident?: AttendanceIncidentCounterResult | null;
  onExit: () => void;
  onRetry: () => void;
  onRequestCameraPermission: () => void;
  onOpenLocationSettings?: () => void;
  onOpenIncidentApproval?: (prefill: AttendanceIncidentPrefill) => void;
  onSwitchCamera: () => void;
  onDone: () => void;
}

export function AttendanceCameraView({
  videoRef,
  kind,
  phase,
  challenge,
  facingMode,
  gpsRequired,
  hasLocation,
  locationLoading,
  locationError,
  hasCameraError,
  statusMessage,
  countdown,
  cameraPermissionDenied,
  locationPermissionDenied = false,
  locationServiceOff = false,
  accuracyMeters,
  branchName,
  outsideRange,
  activeIncident,
  onExit,
  onRetry,
  onRequestCameraPermission,
  onOpenLocationSettings,
  onOpenIncidentApproval,
  onSwitchCamera,
  onDone,
}: AttendanceCameraViewProps) {
  const isCheckIn = kind === 'check-in';
  const showCamera = hasLocation || !gpsRequired;
  const hasAnyError =
    phase === 'error' || hasCameraError || (gpsRequired && Boolean(locationError));
  const showSuggestionCard = Boolean(
    hasAnyError && activeIncident?.suggestApproval && activeIncident.prefill,
  );
  const showAttemptProgress = Boolean(
    hasAnyError && activeIncident && activeIncident.failureCount > 0 && !showSuggestionCard,
  );
  const isIosWeb = isIosWebEnvironment();
  const iosGuidePermission: 'location' | 'camera' | null = isIosWeb
    ? gpsRequired && locationPermissionDenied
      ? 'location'
      : cameraPermissionDenied
        ? 'camera'
        : null
    : null;

  return (
    <div className="relative h-full min-h-0 w-full overflow-hidden bg-ink text-white md:rounded-2xl">
      {showCamera ? (
        <>
          <video
            ref={videoRef}
            className={`absolute inset-0 h-full w-full object-cover object-center ${facingMode === 'user' ? '-scale-x-100' : ''}`}
            autoPlay
            muted
            playsInline
          />
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className="absolute bottom-28 right-4 md:bottom-24 md:right-5"
            onClick={onSwitchCamera}
            aria-label="Đổi camera"
          >
            <SwitchCamera />
          </Button>
        </>
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
          {locationLoading || !locationError ? <Loader2 className="h-8 w-8 animate-spin" /> : null}
          <p className="font-medium">
            {locationLoading || !locationError
              ? 'Đang lấy vị trí GPS…'
              : 'Chưa xác định được vị trí'}
          </p>
        </div>
      )}

      <div className="absolute inset-x-0 top-0 flex min-w-0 items-start justify-between gap-3 bg-gradient-to-b from-black/75 to-transparent px-4 pb-10 pt-[calc(env(safe-area-inset-top)+0.75rem)] text-white md:px-6 md:pt-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className="min-h-11 min-w-11 shrink-0"
            onClick={onExit}
            aria-label="Thoát chấm công"
          >
            <X />
          </Button>
          <span className="truncate text-sm font-semibold md:text-base">Chấm công</span>
        </div>
        <div className="min-w-0 max-w-[60%] text-right">
          <Badge tone={isCheckIn ? 'mint' : 'purple'}>{isCheckIn ? 'Chấm vào' : 'Chấm ra'}</Badge>
          <p className="mt-1 truncate text-sm font-medium">
            {branchName ?? (gpsRequired ? 'Đang lấy chi nhánh' : 'Không cần GPS')}
          </p>
          {hasLocation && outsideRange ? (
            <p className="truncate text-xs text-amber-200">Ngoài phạm vi</p>
          ) : null}
        </div>
      </div>

      <div className="absolute inset-x-0 bottom-0 space-y-3 bg-gradient-to-t from-black/90 via-black/75 to-transparent px-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-16 text-center md:px-6 md:pb-5">
        {showSuggestionCard && activeIncident?.prefill ? (
          <div
            role="alert"
            className="mx-auto w-full max-w-lg rounded-2xl border border-amber-300 bg-white p-4 text-left text-ink shadow-2xl"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-amber-900">
                <AlertTriangle className="size-4 shrink-0 text-amber-600" />
                <span>{ATTENDANCE_INCIDENT_LABELS[activeIncident.exceptionType]}</span>
              </div>
              <Badge tone="amber">
                Lần {activeIncident.failureCount}/{activeIncident.threshold}
              </Badge>
            </div>
            <p className="mt-2 text-sm text-ink-muted">
              Bạn đã thử chấm công {activeIncident.failureCount} lần không thành công do{' '}
              <span className="font-medium text-ink">
                {ATTENDANCE_INCIDENT_LABELS[activeIncident.exceptionType].toLowerCase()}
              </span>
              . Mở đơn xin duyệt công đã điền sẵn để kiểm tra và gửi quản lý.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {onOpenIncidentApproval ? (
                <Button
                  type="button"
                  className="min-h-10 flex-1 sm:flex-none"
                  onClick={() => onOpenIncidentApproval(activeIncident.prefill!)}
                >
                  <FilePenLine className="size-4" /> Mở đơn duyệt
                </Button>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                className="min-h-10"
                onClick={cameraPermissionDenied ? onRequestCameraPermission : onRetry}
              >
                <RefreshCw className="size-4" /> Thử lại
              </Button>
              <Button type="button" variant="ghost" className="min-h-10" onClick={onExit}>
                Thoát
              </Button>
            </div>
          </div>
        ) : (
          <>
            {showAttemptProgress && activeIncident ? (
              <div
                role="status"
                aria-live="polite"
                className="mx-auto flex max-w-xl flex-wrap items-center justify-center gap-2 rounded-xl border border-amber-400/40 bg-amber-950/75 px-3 py-2 text-xs text-amber-100"
              >
                <Badge tone="amber">
                  Lần {activeIncident.failureCount}/{activeIncident.threshold}
                </Badge>
                <span className="font-medium">
                  {ATTENDANCE_INCIDENT_LABELS[activeIncident.exceptionType]}
                </span>
              </div>
            ) : null}

            <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-center gap-2">
              {phase === 'liveness' && challenge ? (
                <Badge tone="purple">{CHALLENGE_LABEL[challenge]}</Badge>
              ) : null}
              <p className="text-base font-medium text-white md:text-lg">{statusMessage}</p>
            </div>
            {iosGuidePermission ? (
              <IosPermissionGuideCard
                permission={iosGuidePermission}
                variant="dark"
                className="mx-auto max-w-lg"
                onRetry={iosGuidePermission === 'camera' ? onRequestCameraPermission : onRetry}
              />
            ) : null}
            {countdown !== null && phase === 'liveness' ? (
              <div
                className="mx-auto flex size-16 items-center justify-center rounded-full border-2 border-white/80 bg-black/45 text-3xl font-bold tabular-nums"
                aria-live="polite"
              >
                {countdown}
              </div>
            ) : null}
            {accuracyMeters != null ? (
              <p className="whitespace-nowrap text-xs tabular-nums text-white/75">
                GPS ±{Math.round(accuracyMeters)} m
              </p>
            ) : null}

            <div className="flex flex-wrap justify-center gap-3">
              {hasAnyError ? (
                <>
                  {!iosGuidePermission ? (
                    <Button
                      type="button"
                      onClick={
                        cameraPermissionDenied && !(gpsRequired && locationError)
                          ? onRequestCameraPermission
                          : onRetry
                      }
                      variant="secondary"
                    >
                      {gpsRequired && locationServiceOff ? (
                        <>
                          <MapPin /> Bật định vị
                        </>
                      ) : (
                        <>
                          <RefreshCw /> Thử lại
                        </>
                      )}
                    </Button>
                  ) : null}
                  {gpsRequired && locationServiceOff && onOpenLocationSettings ? (
                    <Button type="button" onClick={onOpenLocationSettings} variant="secondary">
                      Mở cài đặt
                    </Button>
                  ) : null}
                  <Button type="button" onClick={onExit} variant="secondary">
                    Thoát
                  </Button>
                </>
              ) : null}
              {phase === 'submitting' ? (
                <Button type="button" disabled>
                  <Loader2 className="animate-spin" /> Đang xác minh…
                </Button>
              ) : null}
              {phase === 'done' ? (
                <Button type="button" onClick={onDone}>
                  Hoàn tất
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
