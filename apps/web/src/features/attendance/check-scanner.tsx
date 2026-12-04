"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuthStore } from "@/stores/auth-store";
import dynamic from "next/dynamic";
import { CheckCircle2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useFaceCamera } from "./face/useFaceCamera";
import { captureAttendancePhoto, createCameraUnavailableAttendancePhoto } from "./attendance-photo";
import {
  findPreferredAttendanceLocation,
  getAttendanceLocation,
  isNearAttendanceLocation,
  readAttendanceLocation,
  type AttendanceLocationFix,
  type PreferredAttendanceLocation,
} from "./attendance-location";
import { detectSingleFace, descriptorToArray } from "./face/detectFace";
import { checkQuality } from "./face/quality";
import {
  CHALLENGE_LABEL,
  FaceStabilityTracker,
  LivenessTracker,
  type LivenessChallenge,
} from "./face/liveness";
import {
  type AttendanceCheckResult,
  type AttendanceRecord,
  useAttendanceCheckPolicy,
  useCheck,
  useEligibleLocations,
  useAttendanceLivenessChallenge,
} from "./api";
import { api } from "@/lib/api-client";
import { formatCurrency } from "@/lib/utils";
import { formatVnDate, formatVnDateTime } from "@/lib/vn-time";
import { AttendanceCameraView } from "./attendance-camera-view";

type Phase = "init" | "liveness" | "submitting" | "done" | "error";

const AttendanceReviewDialog = dynamic(
  () =>
    import("./attendance-review-dialog").then(
      (module) => module.AttendanceReviewDialog,
    ),
  { ssr: false },
);

export function CheckScanner({
  kind,
  approvalEmployeeId,
  initialLocation,
  preflightLocation,
  onPunchCompleted,
  onManualRequired,
  onExit,
}: {
  kind: "check-in" | "check-out";
  approvalEmployeeId?: string;
  initialLocation?: AttendanceLocationFix | null;
  preflightLocation?: PreferredAttendanceLocation | null;
  onPunchCompleted?: () => void;
  onManualRequired: (
    data: {
      photo?: string;
      coords: { lat: number; lng: number; accuracyMeters: number } | null;
      exceptionType: "GPS_UNAVAILABLE" | "GPS_PERMISSION_DENIED" | "OUTSIDE_GEOFENCE" | "CAMERA_PERMISSION_DENIED" | "FACE_UNRECOGNIZED";
    },
  ) => void;
  onExit: () => void;
}) {
  const router = useRouter();
  const currentUser = useAuthStore((state) => state.user);
  const check = useCheck(kind);
  const { data: policy } = useAttendanceCheckPolicy();
  const livenessChallengeRequest = useAttendanceLivenessChallenge();
  const selectedEmployeeId = approvalEmployeeId ?? "";
  const { data: eligibleLocations, isLoading: eligibleLocationsLoading } =
    useEligibleLocations(selectedEmployeeId);
  const [phase, setPhase] = useState<Phase>("init");
  const [hint, setHint] = useState("Đang khởi động camera…");
  const [challenge, setChallenge] = useState<LivenessChallenge | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [coords, setCoords] = useState<{
    lat: number;
    lng: number;
    accuracyMeters: number;
  } | null>(initialLocation ?? null);
  const nearestLocation = useMemo(() => {
    if (coords && eligibleLocations?.length)
      return findPreferredAttendanceLocation(coords, eligibleLocations);
    return preflightLocation ?? null;
  }, [coords, eligibleLocations, preflightLocation]);
  const matchedLocation = nearestLocation?.inRange
    ? nearestLocation.location
    : null;
  const [locationError, setLocationError] = useState("");
  const [locationLoading, setLocationLoading] = useState(false);
  const [locationRetries, setLocationRetries] = useState(0);
  const [cameraPermissionRetries, setCameraPermissionRetries] = useState(0);
  const [gpsExceptionType, setGpsExceptionType] = useState<"GPS_UNAVAILABLE" | "GPS_PERMISSION_DENIED" | "OUTSIDE_GEOFENCE">("GPS_UNAVAILABLE");
  const gpsRequired = policy?.requireGps ?? true;
  const {
    videoRef,
    cameraReady,
    recognitionReady,
    error: cameraError,
    capturePhoto: captureRawPhoto,
    facingMode,
    switchCamera,
    retry,
    requestPermission: requestCameraPermission,
    stopCamera,
  } = useFaceCamera({
    enabled: Boolean(coords) || (Boolean(policy) && !gpsRequired),
    modelPolicyReady: Boolean(policy),
    faceRecognitionEnabled: policy?.faceRecognitionEnabled ?? true,
    livenessMode: policy?.livenessMode ?? "NONE",
  });
  const capturePhoto = useCallback(() => {
    if (!policy?.attendancePhotoEnhancementEnabled) return captureRawPhoto();
    const video = videoRef.current;
    if (!video) return captureRawPhoto();
    try {
      return captureAttendancePhoto(video) ?? captureRawPhoto();
    } catch {
      return captureRawPhoto();
    }
  }, [captureRawPhoto, policy?.attendancePhotoEnhancementEnabled, videoRef]);
  const [checkedRecord, setCheckedRecord] =
    useState<AttendanceCheckResult | null>(null);
  // Keep the action that produced the receipt. The dashboard summary refetches
  // after a successful punch and can change the next action immediately.
  const [completedKind, setCompletedKind] = useState<
    "check-in" | "check-out" | null
  >(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewRequested, setReviewRequested] = useState(false);
  const [reviewSubmitted, setReviewSubmitted] = useState(false);
  const trackerRef = useRef<LivenessTracker | null>(null);
  const rafRef = useRef<number | null>(null);
  const startedRef = useRef(false);
  const submittingRef = useRef(false);
  const failedAttemptsRef = useRef(0);
  const startedAtRef = useRef(0);
  const lastDetectionAtRef = useRef(0);
  const lastPhotoRef = useRef<string | undefined>();
  const attendancePhotoRef = useRef<string | undefined>();
  const livenessTokenRef = useRef<string | undefined>();
  const stabilityTrackerRef = useRef<FaceStabilityTracker | null>(null);

  const autoLocationRequestedForRef = useRef<string>();
  const cameraPermissionRetriesRef = useRef(0);
  const stopLoop = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
  }, []);

  const retryCameraPermission = useCallback(async () => {
    const granted = await requestCameraPermission();
    if (granted) {
      cameraPermissionRetriesRef.current = 0;
      setCameraPermissionRetries(0);
      return;
    }
    const attempts = cameraPermissionRetriesRef.current + 1;
    cameraPermissionRetriesRef.current = attempts;
    setCameraPermissionRetries(attempts);
    if (attempts >= 3) stopCamera();
  }, [requestCameraPermission, stopCamera]);

  const openManualCameraPunch = useCallback(() => {
    const photo = createCameraUnavailableAttendancePhoto({
      employeeName: currentUser?.fullName ?? "Nhân viên",
      branchName: matchedLocation?.branchName ?? nearestLocation?.location.branchName ?? "Chưa định vị",
      kind,
      capturedAt: new Date(),
    });
    stopLoop();
    stopCamera();
    onManualRequired({ photo, coords, exceptionType: "CAMERA_PERMISSION_DENIED" });
  }, [coords, currentUser?.fullName, kind, matchedLocation?.branchName, nearestLocation?.location.branchName, onManualRequired, stopCamera, stopLoop]);

  useEffect(() => {
    if (!initialLocation) return;
    setCoords((current) =>
      current ?? {
        lat: initialLocation.lat,
        lng: initialLocation.lng,
        accuracyMeters: initialLocation.accuracyMeters,
      },
    );
  }, [initialLocation]);

  const requestLocation = useCallback(
    (forceFresh = true, isRetry = false) => {
      if (isRetry) setLocationRetries((count) => count + 1);
      const cached = forceFresh ? null : readAttendanceLocation();
      if (
        cached &&
        eligibleLocations?.length &&
        isNearAttendanceLocation(cached, eligibleLocations)
      ) {
        setCoords({
          lat: cached.lat,
          lng: cached.lng,
          accuracyMeters: cached.accuracyMeters,
        });
        setLocationError("");
        setLocationLoading(false);
        setHint("Đang khởi động camera…");
        return;
      }

      setLocationError("");
      setLocationLoading(true);
      setHint("Đang xác định vị trí…");
      void getAttendanceLocation(forceFresh || Boolean(cached))
        .then((fix) => {
          const isNearBranch = Boolean(
            eligibleLocations?.length &&
            isNearAttendanceLocation(fix, eligibleLocations),
          );
          setCoords({
            lat: fix.lat,
            lng: fix.lng,
            accuracyMeters: fix.accuracyMeters,
          });
          setLocationError(
            isNearBranch || !eligibleLocations?.length
              ? ""
              : "Vị trí vẫn ngoài phạm vi các điểm chấm công. Hãy đến gần chi nhánh rồi định vị lại.",
          );
          if (isNearBranch || !eligibleLocations?.length) setGpsExceptionType("GPS_UNAVAILABLE");
          else setGpsExceptionType("OUTSIDE_GEOFENCE");
          setLocationLoading(false);
          setHint("Đang khởi động camera…");
        })
        .catch((error: unknown) => {
          const geolocationError = error as GeolocationPositionError;
          setGpsExceptionType(geolocationError.code === geolocationError.PERMISSION_DENIED ? "GPS_PERMISSION_DENIED" : "GPS_UNAVAILABLE");
          setLocationError(
            geolocationError.code === geolocationError.PERMISSION_DENIED
              ? "Quyền Vị trí đang bị từ chối. Hãy bật quyền Vị trí cho trình duyệt rồi thử lại."
              : error instanceof Error
                ? error.message
                : "Không lấy được vị trí GPS. Hãy bật Dịch vụ định vị và thử lại.",
          );
          setLocationLoading(false);
        });
    },
    [eligibleLocations],
  );

  useEffect(() => {
    if (selectedEmployeeId && eligibleLocationsLoading) return;
    const requestKey = selectedEmployeeId || "no-employee";
    if (autoLocationRequestedForRef.current === requestKey) return;
    autoLocationRequestedForRef.current = requestKey;
    requestLocation(false);
  }, [eligibleLocationsLoading, requestLocation, selectedEmployeeId]);

  const registerAutomaticFailure = useCallback((
    message: string,
    exceptionType: "GPS_UNAVAILABLE" | "GPS_PERMISSION_DENIED" | "OUTSIDE_GEOFENCE" | "FACE_UNRECOGNIZED" = "FACE_UNRECOGNIZED",
  ) => {
    const nextAttempt = failedAttemptsRef.current + 1;
    failedAttemptsRef.current = nextAttempt;
    setPhase("error");
    setHint(message);
    if (nextAttempt > 2) {
      stopLoop();
      const evidencePhoto =
        lastPhotoRef.current ??
        attendancePhotoRef.current ??
        capturePhoto() ??
        undefined;
      stopCamera();
      onManualRequired({
        photo: evidencePhoto,
        coords,
        exceptionType,
      });
    }
  }, [capturePhoto, coords, onManualRequired, stopCamera, stopLoop]);

  const submit = useCallback(
    (
      detection: Awaited<ReturnType<typeof detectSingleFace>>,
      activeChallenge: LivenessChallenge | null,
    ) => {
      if (
        !policy ||
        (!detection && policy.faceRecognitionEnabled) ||
        submittingRef.current ||
        check.isPending
      )
        return;
      submittingRef.current = true;
      stopLoop();
      setPhase("submitting");
      setHint(
        policy.faceRecognitionEnabled
          ? "Đang xác minh an toàn…"
          : "Đang gửi ảnh chấm công để quản lý kiểm tra…",
      );
      const photo = attendancePhotoRef.current ?? capturePhoto() ?? undefined;
      lastPhotoRef.current = photo;
      const livenessChallenge =
        policy.livenessMode === "NONE"
          ? "NONE"
          : activeChallenge === "turnLeft"
            ? "TURN_LEFT"
            : activeChallenge === "turnRight"
              ? "TURN_RIGHT"
              : activeChallenge === "nod"
                ? "NOD"
                : "SMILE";
      check.mutate(
        {
          employeeId: approvalEmployeeId,
          ...(policy.faceRecognitionEnabled && detection
            ? { embedding: descriptorToArray(detection) }
            : {}),
          livenessPassed:
            policy.faceRecognitionEnabled &&
            (policy.livenessMode === "NONE" || Boolean(activeChallenge)),
          livenessChallenge,
          livenessToken: livenessTokenRef.current,
          lat: coords?.lat,
          lng: coords?.lng,
          accuracyMeters: coords?.accuracyMeters,
          photo,
          deviceInfo: {
            userAgent: navigator.userAgent,
            camera: facingMode,
            liveness: trackerRef.current?.audit(),
          },
        },
        {
          onSuccess: (record) => {
            setCheckedRecord(record);
            setCompletedKind(kind);
            setPhase("done");
            setHint(
              policy.faceRecognitionEnabled
                ? "Đã chấm công thành công"
                : "Đã gửi ảnh chấm công, đang chờ quản lý kiểm tra",
            );
            enrichAttendanceResult(record);
          },
          onError: (error) => {
            submittingRef.current = false;
            const message = String(
              (
                error as {
                  response?: { data?: { message?: string | string[] } };
                }
              ).response?.data?.message ?? "",
            );
            const gpsFailure = /gps|định vị|vị trí|phạm vi|điểm chấm/i.test(message);
            registerAutomaticFailure(
              message || "Không nhận diện được khuôn mặt. Hãy gửi yêu cầu chấm công thủ công.",
              gpsFailure ? gpsExceptionType : "FACE_UNRECOGNIZED",
            );
          },
        },
      );
    },
    [
      approvalEmployeeId,
      capturePhoto,
      check,
      coords,
      facingMode,
      kind,
      policy,
      gpsExceptionType,
      registerAutomaticFailure,
      stopLoop,
    ],
  );

  const beginScanning = useCallback(() => {
    const start = async () => {
      if (!policy || !cameraReady || !recognitionReady || startedRef.current)
        return;
      if (policy.requireGps && !coords) {
        setHint("Đang lấy vị trí GPS chính xác…");
        return;
      }
      startedRef.current = true;
      startedAtRef.current = Date.now();
      lastDetectionAtRef.current = 0;
      attendancePhotoRef.current = undefined;
      livenessTokenRef.current = undefined;
      let activeChallenge: LivenessChallenge | null = null;
      if (policy.faceRecognitionEnabled && policy.livenessMode !== "NONE") {
        try {
          const issued = await livenessChallengeRequest.mutateAsync();
          const challengeMap: Record<
            "TURN_LEFT" | "TURN_RIGHT" | "SMILE" | "NOD",
            LivenessChallenge
          > = {
            TURN_LEFT: "turnLeft",
            TURN_RIGHT: "turnRight",
            SMILE: "smile",
            NOD: "nod",
          };
          activeChallenge = challengeMap[issued.challenge];
          livenessTokenRef.current = issued.token;
        } catch {
          registerAutomaticFailure(
            "Không thể khởi tạo xác minh sống. Hãy thử lại.",
          );
          return;
        }
      }
      setChallenge(null);
      trackerRef.current = activeChallenge
        ? new LivenessTracker(activeChallenge)
        : null;
      stabilityTrackerRef.current = new FaceStabilityTracker(policy.attendanceMovementSensitivity);
      setPhase("liveness");
      setHint(
        !policy.faceRecognitionEnabled
          ? "Đang chụp ảnh để quản lý kiểm tra thủ công…"
          : activeChallenge
            ? "Giữ điện thoại thẳng, đặt khuôn mặt giữa khung và giữ yên…"
            : "Đang tìm khuôn mặt…",
      );
      if (!policy.faceRecognitionEnabled) {
        setHint("Giữ yên 3 giây để chụp ảnh chấm công thủ công.");
      }
      const captureAndSubmit = async (
        activeChallenge: LivenessChallenge | null,
        manualMode = false,
        capturedDetection: Awaited<ReturnType<typeof detectSingleFace>> = null,
      ) => {
        const video = videoRef.current;
        if (!video || !video.videoWidth) return;
        const frozen = document.createElement("canvas");
        frozen.width = video.videoWidth;
        frozen.height = video.videoHeight;
        const context = frozen.getContext("2d");
        if (!context) return;
        context.drawImage(video, 0, 0);
        setCountdown(null);
        setPhase("submitting");
        setHint("Đang xử lý ảnh chấm công…");
        if (manualMode) {
          attendancePhotoRef.current = captureAttendancePhoto(frozen, {
            employeeName: currentUser?.fullName ?? "Nhân viên",
            branchName: nearestLocation?.location.branchName ?? "Chi nhánh",
            kind,
            capturedAt: new Date(),
          }) ?? frozen.toDataURL("image/jpeg", 0.92);
          lastPhotoRef.current = attendancePhotoRef.current;
          stopLoop();
          stopCamera();
          onManualRequired({
            photo: attendancePhotoRef.current,
            coords,
            exceptionType: "FACE_UNRECOGNIZED",
          });
          return;
        }
        const frozenDetection = capturedDetection ?? await detectSingleFace(frozen, {
          includeExpressions: policy.livenessMode !== "NONE",
        });
        const frozenBox = frozenDetection?.detection.box;
        const frozenFrameIsSafe = Boolean(
          frozenDetection &&
          frozenBox &&
          frozenBox.x >= frozen.width * 0.05 &&
          frozenBox.y >= frozen.height * 0.04 &&
          frozenBox.x + frozenBox.width <= frozen.width * 0.95 &&
          frozenBox.y + frozenBox.height <= frozen.height * 0.78 &&
          Math.abs(frozenBox.x + frozenBox.width / 2 - frozen.width / 2) <=
            frozen.width * 0.22 &&
          Math.abs(frozenBox.y + frozenBox.height / 2 - frozen.height * 0.38) <=
            frozen.height * 0.23,
        );
        if (
          !frozenDetection ||
          !checkQuality(frozenDetection).ok ||
          !frozenFrameIsSafe
        ) {
          setPhase("liveness");
          stabilityTrackerRef.current?.reset();
          setCountdown(3);
          setHint("Giữ trọn khuôn mặt trong khung phía trên nhãn; chụp lại sau 3 giây.");
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        attendancePhotoRef.current = captureAttendancePhoto(frozen, {
          employeeName: currentUser?.fullName ?? "Nhân viên",
          branchName: nearestLocation?.location.branchName ?? "Chi nhánh",
          kind,
          capturedAt: new Date(),
        }) ?? frozen.toDataURL("image/jpeg", 0.92);
        lastPhotoRef.current = attendancePhotoRef.current;
        stopLoop();
        submit(frozenDetection, activeChallenge);
      };
      const tick = async () => {
        const video = videoRef.current;
        if (!video || video.readyState < 2) {
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        const now = performance.now();
        const elapsed = now - lastDetectionAtRef.current;
        // Keep attendance inference to at most 5 frames per second. Each run
        // is awaited before another frame is scheduled, so work cannot pile up.
        if (elapsed < 200) {
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        lastDetectionAtRef.current = now;
        const detection = await detectSingleFace(video, {
          includeExpressions: policy.livenessMode !== "NONE",
        });
        if (!detection) {
          stabilityTrackerRef.current?.reset();
          setCountdown(null);
          if (Date.now() - startedAtRef.current > 20_000) {
            lastPhotoRef.current = capturePhoto() ?? undefined;
            registerAutomaticFailure("Không nhận diện được khuôn mặt.");
            stopLoop();
            return;
          }
          setHint("Đặt một khuôn mặt vào trong khung và nhìn thẳng camera");
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        if (!policy.faceRecognitionEnabled) {
          const stableMs = stabilityTrackerRef.current?.update(detection, performance.now()) ?? 0;
          const seconds = Math.max(0, Math.ceil((3000 - stableMs) / 1000));
          setCountdown(seconds);
          setHint(seconds > 0 ? `Giữ yên ${seconds} giây để chụp ảnh. Nếu rung, thời gian sẽ đếm lại.` : "Đang xử lý ảnh chấm công thủ công…");
          if (stableMs >= 3000) await captureAndSubmit(null, true, detection);
          else rafRef.current = requestAnimationFrame(tick);
          return;
        }
        const quality = checkQuality(detection);
        if (!quality.ok) {
          stabilityTrackerRef.current?.reset();
          setCountdown(null);
          setHint(quality.reason ?? "Điều chỉnh vị trí khuôn mặt");
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        const frame = videoRef.current;
        const box = detection.detection.box;
        const insideSafeFrame = Boolean(
          frame?.videoWidth &&
          frame.videoHeight &&
          box.x >= frame.videoWidth * 0.05 &&
          box.y >= frame.videoHeight * 0.04 &&
          box.x + box.width <= frame.videoWidth * 0.95 &&
          box.y + box.height <= frame.videoHeight * 0.78 &&
          Math.abs(box.x + box.width / 2 - frame.videoWidth / 2) <=
            frame.videoWidth * 0.22 &&
          Math.abs(box.y + box.height / 2 - frame.videoHeight * 0.38) <=
            frame.videoHeight * 0.23,
        );
        if (!insideSafeFrame) {
          trackerRef.current = activeChallenge
            ? new LivenessTracker(activeChallenge)
            : null;
          stabilityTrackerRef.current?.reset();
          setCountdown(null);
          setHint("Đưa trọn khuôn mặt vào giữa khung, phía trên nhãn bên dưới");
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        if (activeChallenge) {
          const centered = Boolean(
            frame?.videoWidth &&
              frame.videoHeight &&
              Math.abs(box.x + box.width / 2 - frame.videoWidth / 2) <=
                frame.videoWidth * 0.18 &&
              Math.abs(box.y + box.height / 2 - frame.videoHeight * 0.38) <=
                frame.videoHeight * 0.23,
          );
          if (!centered) {
            trackerRef.current = new LivenessTracker(activeChallenge);
            stabilityTrackerRef.current?.reset();
            setCountdown(null);
            setHint("Đưa khuôn mặt vào giữa khung, phía trên nhãn bên dưới");
            rafRef.current = requestAnimationFrame(tick);
            return;
          }
        }
        if (!activeChallenge) {
          const stableMs = stabilityTrackerRef.current?.update(detection, performance.now()) ?? 0;
          const seconds = Math.max(0, Math.ceil((3000 - stableMs) / 1000));
          setCountdown(seconds);
          setHint(seconds > 0 ? `Giữ yên ${seconds} giây để chụp ảnh. Nếu rung, thời gian sẽ đếm lại.` : "Đang xử lý ảnh chấm công…");
          if (stableMs >= 3000) await captureAndSubmit(null, false, detection);
          else rafRef.current = requestAnimationFrame(tick);
          return;
        }
        const stage = trackerRef.current?.update(detection) ?? "baseline";
        if (stage === "baseline") {
          stabilityTrackerRef.current?.reset();
          setCountdown(null);
          setHint(
            "Giữ mặt thẳng, mở mắt, nhìn vào camera và giữ yên để chụp chân dung…",
          );
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        if (stage === "challenge") {
          stabilityTrackerRef.current?.reset();
          setCountdown(null);
          setChallenge(activeChallenge);
          setHint(CHALLENGE_LABEL[activeChallenge]);
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        const stableMs = stabilityTrackerRef.current?.update(detection, performance.now()) ?? 0;
        const seconds = Math.max(0, Math.ceil((3000 - stableMs) / 1000));
        setCountdown(seconds);
        setHint(seconds > 0 ? "Giữ yên " + seconds + " giây để chụp ảnh. Nếu rung, thời gian sẽ đếm lại." : "Đang xử lý ảnh chấm công…");
        if (stableMs >= 3000) await captureAndSubmit(activeChallenge, false, detection);
        else rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    };
    void start();
  }, [
    capturePhoto,
    currentUser?.fullName,
    nearestLocation?.location.branchName,
    kind,
    coords,
    livenessChallengeRequest,
    registerAutomaticFailure,
    policy,
    cameraReady,
    recognitionReady,
    stopLoop,
    submit,
    videoRef,
  ]);

  useEffect(() => {
    beginScanning();
  }, [beginScanning]);
  useEffect(() => () => stopLoop(), [stopLoop]);
  useEffect(() => {
    if (phase !== "done") return;
    stopLoop();
    stopCamera();
  }, [phase, stopCamera, stopLoop]);
  const tryAgain = () => {
    if (gpsRequired && locationError) requestLocation(true, true);
    stopLoop();
    startedRef.current = false;
    submittingRef.current = false;
    setPhase("init");
    setHint("Đang khởi động lại camera…");
    retry();
  };
  const exitScanner = () => {
    stopLoop();
    submittingRef.current = false;
    stopCamera();
    onExit();
  };
  const changeCamera = () => {
    stopLoop();
    startedRef.current = false;
    setPhase("init");
    setHint("Đang đổi camera…");
    switchCamera();
  };
  const enrichAttendanceResult = (record: AttendanceCheckResult) => {
    const workDate = new Date(record.workDate).toISOString().slice(0, 10);
    void api
      .get<AttendanceRecord[]>("/attendance", { params: { date: workDate } })
      .then(({ data }) => {
        const detailed = data.find((item) => item.id === record.id);
        if (detailed) setCheckedRecord({ ...record, ...detailed });
      })
      // Never hide a successful attendance receipt because its extra details fail to load.
      .catch(() => undefined);
  };

  if (phase === "done" && checkedRecord) {
    const receiptKind = completedKind ?? kind;
    const punchedAt =
      receiptKind === "check-in"
        ? checkedRecord.checkInAt
        : checkedRecord.checkOutAt;
    const isPendingApproval = checkedRecord.approvalStatus === "PENDING";
    const totalHours =
      typeof checkedRecord.totalMinutes === "number" &&
      checkedRecord.totalMinutes > 0
        ? `${new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 }).format(checkedRecord.totalMinutes / 60)} giờ`
        : null;
    const latePenalty =
      checkedRecord.latePenalty == null
        ? null
        : formatCurrency(checkedRecord.latePenalty);
    return (
      <div className="flex h-full min-h-0 w-full items-center justify-center overflow-y-auto bg-canvas p-4 sm:p-6">
      <section className="mx-auto w-full max-w-md rounded-card border border-emerald-200 bg-emerald-50 p-6 text-center shadow-card">
        <CheckCircle2 className="mx-auto size-16 text-emerald-600" />
        <h2 className="mt-3 text-xl font-semibold text-emerald-950">
          {isPendingApproval
            ? "Đã gửi yêu cầu chấm công"
            : "Chấm công thành công"}
        </h2>
        <p className="mt-1 text-sm text-emerald-800">
          {checkedRecord.employee.fullName}
        </p>
        <dl className="mt-5 divide-y divide-emerald-200 rounded-xl border border-emerald-200 bg-white text-left text-sm">
          <div className="flex justify-between gap-4 px-4 py-3">
            <dt className="text-ink-muted">Nhân viên</dt>
            <dd className="font-medium">{checkedRecord.employee.fullName}</dd>
          </div>
          <div className="flex justify-between gap-4 px-4 py-3">
            <dt className="text-ink-muted">Ngày chấm</dt>
            <dd className="font-medium">
              {formatVnDate(checkedRecord.workDate)}
            </dd>
          </div>
          <div className="flex justify-between gap-4 px-4 py-3">
            <dt className="text-ink-muted">Lượt chấm</dt>
            <dd className="font-medium">
              {receiptKind === "check-in" ? "Checkin" : "Checkout"}
            </dd>
          </div>
          <div className="flex justify-between gap-4 px-4 py-3">
            <dt className="text-ink-muted">Thời gian</dt>
            <dd className="font-medium">
              {formatVnDateTime(punchedAt)}
            </dd>
          </div>
          <div className="flex justify-between gap-4 px-4 py-3">
            <dt className="text-ink-muted">Chi nhánh</dt>
            <dd className="font-medium">
              {checkedRecord.attendanceBranchName ?? ""}
            </dd>
          </div>
          <div className="flex justify-between gap-4 px-4 py-3">
            <dt className="text-ink-muted">Ca làm</dt>
            <dd className="font-medium">
              {checkedRecord.workScheduleName ?? ""}
            </dd>
          </div>
          {totalHours && (
            <div className="flex justify-between gap-4 px-4 py-3">
              <dt className="text-ink-muted">Tổng giờ hiện tại</dt>
              <dd className="font-medium">{totalHours}</dd>
            </div>
          )}
          {checkedRecord.lateMinutes != null && (
            <div className="flex justify-between gap-4 px-4 py-3">
              <dt className="text-ink-muted">Phút đi muộn</dt>
              <dd className="font-medium">{checkedRecord.lateMinutes} phút</dd>
            </div>
          )}
          {latePenalty && (
            <div className="flex justify-between gap-4 px-4 py-3">
              <dt className="text-ink-muted">Phạt đi muộn</dt>
              <dd className="text-right font-medium">{latePenalty}</dd>
            </div>
          )}
        </dl>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {reviewSubmitted ? (
            <p className="w-full rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-900">
              Đã gửi yêu cầu, đang chờ quản lý duyệt.
            </p>
          ) : !isPendingApproval ? (
            <Button
              type="button"
              variant="secondary"
              className="min-h-11"
              onClick={() => { setReviewRequested(true); setReviewOpen(true); }}
            >
              Xin duyệt / báo ngoại lệ
            </Button>
          ) : null}
          <Button
            type="button"
            className="min-h-11"
            onClick={() => {
              if (onPunchCompleted) onPunchCompleted();
              else router.push("/dashboard/absensi");
            }}
          >
            Hoàn tất
          </Button>
        </div>

        {reviewRequested ? (
          <AttendanceReviewDialog
            open={reviewOpen}
            onOpenChange={setReviewOpen}
            record={checkedRecord}
            employeeId={approvalEmployeeId}
            kind={receiptKind}
            coords={coords}
            photo={lastPhotoRef.current}
            onSubmitted={() => setReviewSubmitted(true)}
          />
        ) : null}
      </section>
      </div>
    );
  }

  const effectiveLocationError = gpsRequired ? locationError : "";
  const statusMessage =
    cameraError ||
    effectiveLocationError ||
    (phase === "init"
      ? gpsRequired && !coords
        ? hint
        : !cameraReady
          ? "Đang mở camera…"
          : !policy
            ? "Đang tải cấu hình chấm công…"
            : !recognitionReady
              ? "Camera đã mở, đang tải mô hình nhận diện…"
              : hint
      : hint);

  return (
    <AttendanceCameraView
      videoRef={videoRef}
      kind={kind}
      phase={phase}
      challenge={challenge}
      facingMode={facingMode}
      gpsRequired={gpsRequired}
      countdown={countdown}
      cameraPermissionDenied={Boolean(cameraError?.toLowerCase().includes("quyền camera") || cameraError?.toLowerCase().includes("quyền truy cập camera"))}
      cameraPermissionRetries={cameraPermissionRetries}
      manualCameraAvailable={cameraPermissionRetries >= 3}
      hasLocation={Boolean(coords)}
      locationLoading={gpsRequired && locationLoading}
      locationError={effectiveLocationError}
      locationRetries={locationRetries}
      hasCameraError={Boolean(cameraError)}
      statusMessage={statusMessage}
      accuracyMeters={coords?.accuracyMeters}
      branchName={nearestLocation?.location.branchName}
      locationName={nearestLocation?.location.name}
      outsideRange={Boolean(gpsRequired && nearestLocation && !matchedLocation)}
      onExit={exitScanner}
      onRetry={tryAgain}
      manualGpsAvailable={gpsRequired && (locationRetries >= 3 || gpsExceptionType === "GPS_PERMISSION_DENIED")}
      onRequestCameraPermission={() => void retryCameraPermission()}
      onManualCameraRequired={openManualCameraPunch}
      onManualGpsRequired={() => {
        stopLoop();
        stopCamera();
        onManualRequired({ coords, exceptionType: gpsExceptionType });
      }}
      onSwitchCamera={changeCamera}
      onDone={() => {
        if (onPunchCompleted) onPunchCompleted();
        else router.push("/dashboard/absensi");
      }}
    />
  );
}
