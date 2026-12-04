"use client";

import type { RefObject } from "react";
import { Loader2, RefreshCw, SwitchCamera, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { LivenessChallenge } from "./face/liveness";
import { CHALLENGE_LABEL } from "./face/liveness";

type Phase = "init" | "liveness" | "submitting" | "done" | "error";

interface AttendanceCameraViewProps {
  videoRef: RefObject<HTMLVideoElement>;
  kind: "check-in" | "check-out";
  phase: Phase;
  challenge: LivenessChallenge | null;
  facingMode: "user" | "environment";
  gpsRequired: boolean;
  hasLocation: boolean;
  locationLoading: boolean;
  locationError: string;
  locationRetries: number;
  manualGpsAvailable: boolean;
  hasCameraError: boolean;
  statusMessage: string;
  countdown: number | null;
  cameraPermissionDenied: boolean;
  cameraPermissionRetries: number;
  manualCameraAvailable: boolean;
  accuracyMeters?: number;
  branchName?: string;
  locationName?: string;
  outsideRange: boolean;
  onExit: () => void;
  onRetry: () => void;
  onRequestCameraPermission: () => void;
  onManualCameraRequired: () => void;
  onManualGpsRequired: () => void;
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
  locationRetries,
  manualGpsAvailable,
  hasCameraError,
  statusMessage,
  countdown,
  cameraPermissionDenied,
  cameraPermissionRetries,
  manualCameraAvailable,
  accuracyMeters,
  branchName,
  locationName,
  outsideRange,
  onExit,
  onRetry,
  onRequestCameraPermission,
  onManualCameraRequired,
  onManualGpsRequired,
  onSwitchCamera,
  onDone,
}: AttendanceCameraViewProps) {
  const isCheckIn = kind === "check-in";
  const showCamera = hasLocation || !gpsRequired;

  return (
    <div className="relative h-full min-h-0 w-full overflow-hidden bg-ink text-white md:rounded-2xl">
      {showCamera ? (
        <>
          <video
            ref={videoRef}
            className={`absolute inset-0 h-full w-full object-cover object-center ${facingMode === "user" ? "-scale-x-100" : ""}`}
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
          {locationLoading || !locationError ? (
            <Loader2 className="h-8 w-8 animate-spin" />
          ) : null}
          <p className="font-medium">
            {locationLoading || !locationError
              ? "Đang lấy vị trí GPS…"
              : "Chưa xác định được vị trí"}
          </p>
        </div>
      )}

      <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-4 bg-gradient-to-b from-black/70 to-transparent px-4 pb-10 pt-[calc(env(safe-area-inset-top)+1rem)] text-white md:px-6 md:pt-5">
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="secondary"
            size="icon"
            onClick={onExit}
            aria-label="Thoát chấm công"
          >
            <X />
          </Button>
          <span className="text-sm font-semibold md:text-base">
            Chấm công cá nhân
          </span>
        </div>
        <div className="max-w-[70%] text-right">
          <Badge tone={isCheckIn ? "mint" : "purple"}>
            {isCheckIn ? "Checkin" : "Checkout"}
          </Badge>
          <p className="mt-1 truncate text-sm font-medium">
            {branchName ?? (gpsRequired ? "Đang xác định chi nhánh" : "Không yêu cầu GPS")}
          </p>
          {hasLocation && outsideRange ? (
            <p className="truncate text-xs text-white/75">Ngoài phạm vi</p>
          ) : null}
        </div>
      </div>

      <div className="absolute inset-x-0 bottom-0 space-y-3 bg-gradient-to-t from-black/85 via-black/65 to-transparent px-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-16 text-center md:px-6 md:pb-5">
        <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-center gap-2">
          {phase === "liveness" && challenge ? (
            <Badge tone="purple">{CHALLENGE_LABEL[challenge]}</Badge>
          ) : null}
          <p className="text-base font-medium text-white md:text-lg">
            {statusMessage}
          </p>
        </div>
        {countdown !== null && phase === "liveness" ? (
          <div className="mx-auto flex size-16 items-center justify-center rounded-full border-2 border-white/80 bg-black/45 text-3xl font-bold tabular-nums" aria-live="polite">
            {countdown}
          </div>
        ) : null}
        {accuracyMeters != null ? (
          <p className="text-xs text-white/70">
            GPS sai số khoảng ±{Math.round(accuracyMeters)} m
          </p>
        ) : null}

        <div className="flex flex-wrap justify-center gap-3">
          {gpsRequired && !locationLoading && locationError ? (
            <>
              {manualGpsAvailable ? <Button onClick={onManualGpsRequired} variant="secondary">
                Chấm thủ công
              </Button> : null}
            </>
          ) : null}
          {cameraPermissionDenied ? (
            <>
              {cameraPermissionRetries < 3 ? <Button onClick={onRequestCameraPermission} variant="secondary">
                <RefreshCw /> Cấp quyền camera {cameraPermissionRetries > 0 ? `(${cameraPermissionRetries}/3)` : ""}
              </Button> : null}
              {manualCameraAvailable ? <Button onClick={onManualCameraRequired} variant="secondary">
                Chấm thủ công · Không cấp quyền camera
              </Button> : null}
            </>
          ) : null}
          {phase === "error" || hasCameraError || (gpsRequired && locationError) ? (
            <>
              <Button onClick={onRetry} variant="secondary">
                <RefreshCw /> Thử lại{gpsRequired && locationError && locationRetries > 0 && locationRetries < 3 ? ` (${locationRetries}/3)` : ""}
              </Button>
              <Button onClick={onExit} variant="secondary">
                Thoát
              </Button>
            </>
          ) : null}
          {phase === "submitting" ? (
            <Button disabled>
              <Loader2 className="animate-spin" /> Đang xác minh…
            </Button>
          ) : null}
          {phase === "done" ? <Button onClick={onDone}>Hoàn tất</Button> : null}
        </div>
      </div>
    </div>
  );
}
