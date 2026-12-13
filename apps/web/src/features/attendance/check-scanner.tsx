'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/auth-store';
import dynamic from 'next/dynamic';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useFaceCamera } from './face/useFaceCamera';
import { captureAttendancePhoto } from './attendance-photo';
import {
  classifyAttendanceLocationError,
  findPreferredAttendanceLocation,
  getAttendanceLocation,
  isNearAttendanceLocation,
  openNativeLocationSettings,
  readAttendanceLocation,
  type AttendanceLocationErrorCode,
  type AttendanceLocationFix,
  type PreferredAttendanceLocation,
} from './attendance-location';
import { detectSingleFace } from './face/detectFace';
import { checkQuality } from './face/quality';
import {
  CHALLENGE_LABEL,
  FaceStabilityTracker,
  LivenessTracker,
  type LivenessChallenge,
} from './face/liveness';
import {
  type AttendanceCheckResult,
  type AttendanceRecord,
  useAttendanceCheckPolicy,
  useCheck,
  useEligibleLocations,
  useAttendanceLivenessChallenge,
  useManualAttendanceSuggestions,
  useRecordAttendanceIncident,
} from './api';
import { api } from '@/lib/api-client';
import { getDeviceIntegrityPlugin } from '@/lib/mobile-app';
import { formatCurrency } from '@/lib/utils';
import { formatVnDate, formatVnDateTime } from '@/lib/vn-time';
import { AttendanceCameraView } from './attendance-camera-view';
import {
  classifyAttendanceErrorToIncidentType,
  createIncidentAttemptKey,
  extractBackendIncidentState,
  isGpsAttendanceIncident,
  recordClientIncidentFailure,
  resetEmployeeIncidentCounters,
  syncBackendIncidentState,
  type AttendanceIncidentAppliesTo,
  type AttendanceIncidentCounterResult,
  type AttendanceIncidentPrefill,
  type AttendanceIncidentType,
  type BackendAttendanceIncidentState,
} from './incident-suggestion';

type Phase = 'init' | 'liveness' | 'submitting' | 'done' | 'error';

const AttendanceReviewDialog = dynamic(
  () => import('./attendance-review-dialog').then((module) => module.AttendanceReviewDialog),
  { ssr: false },
);

export function CheckScanner({
  kind,
  approvalEmployeeId,
  initialLocation,
  preflightLocation,
  compactReceipt = false,
  onReceiptVisibleChange,
  onPunchCompleted,
  onManualRequired,
  onOpenIncidentApproval,
  onIncidentUpdated,
  onExit,
}: {
  kind: 'check-in' | 'check-out';
  approvalEmployeeId?: string;
  initialLocation?: AttendanceLocationFix | null;
  preflightLocation?: PreferredAttendanceLocation | null;
  compactReceipt?: boolean;
  onReceiptVisibleChange?: (visible: boolean) => void;
  onPunchCompleted?: () => void;
  onManualRequired: (data: {
    photo?: string;
    coords: { lat: number; lng: number; accuracyMeters: number } | null;
    exceptionType:
      | 'GPS_UNAVAILABLE'
      | 'GPS_PERMISSION_DENIED'
      | 'OUTSIDE_GEOFENCE'
      | 'CAMERA_PERMISSION_DENIED'
      | 'FACE_UNRECOGNIZED';
  }) => void;
  onOpenIncidentApproval?: (prefill: AttendanceIncidentPrefill) => void;
  onIncidentUpdated?: (state: AttendanceIncidentCounterResult | null) => void;
  onExit: () => void;
}) {
  const router = useRouter();
  const currentUser = useAuthStore((state) => state.user);
  const check = useCheck(kind);
  const { data: policy } = useAttendanceCheckPolicy();
  const livenessChallengeRequest = useAttendanceLivenessChallenge();
  const recordIncidentMutation = useRecordAttendanceIncident();
  const recordIncidentMutateRef = useRef(recordIncidentMutation.mutateAsync);
  recordIncidentMutateRef.current = recordIncidentMutation.mutateAsync;
  const selectedEmployeeId = approvalEmployeeId ?? '';
  const { data: eligibleLocations, isLoading: eligibleLocationsLoading } =
    useEligibleLocations(selectedEmployeeId);
  const { data: manualSuggestions } = useManualAttendanceSuggestions(
    selectedEmployeeId,
    Boolean(selectedEmployeeId),
  );
  const [phase, setPhase] = useState<Phase>('init');
  const [hint, setHint] = useState('Đang khởi động camera…');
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
  const matchedLocation = nearestLocation?.inRange ? nearestLocation.location : null;
  const [locationError, setLocationError] = useState('');
  const [locationErrorCode, setLocationErrorCode] = useState<AttendanceLocationErrorCode | null>(
    null,
  );
  const [locationLoading, setLocationLoading] = useState(false);
  const [gpsExceptionType, setGpsExceptionType] = useState<
    'GPS_UNAVAILABLE' | 'GPS_PERMISSION_DENIED' | 'OUTSIDE_GEOFENCE'
  >('GPS_UNAVAILABLE');
  const [activeIncident, setActiveIncident] = useState<AttendanceIncidentCounterResult | null>(
    null,
  );
  const [cameraAttemptSeq, setCameraAttemptSeq] = useState(1);
  const lastRecordedCameraSeqRef = useRef(0);
  const gpsRequired = policy?.requireGps ?? true;
  const {
    videoRef,
    cameraReady,
    recognitionReady,
    error: cameraError,
    permissionDenied: cameraPermissionDenied,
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
    livenessMode: policy?.livenessMode ?? 'NONE',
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
  const [checkedRecord, setCheckedRecord] = useState<AttendanceCheckResult | null>(null);
  // Keep the action that produced the receipt. The dashboard summary refetches
  // after a successful punch and can change the next action immediately.
  const [completedKind, setCompletedKind] = useState<'check-in' | 'check-out' | null>(null);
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
  const nativeIntegrityRef = useRef<{
    isMock: boolean;
    isRooted: boolean;
    isEmulator: boolean;
    rootSignals: string[];
    locationProvider?: string;
    nativeVerified: boolean;
  } | null>(
    initialLocation?.nativeVerified
      ? {
          isMock: Boolean(initialLocation.isMock),
          isRooted: Boolean(initialLocation.isRooted),
          isEmulator: Boolean(initialLocation.isEmulator),
          rootSignals: initialLocation.rootSignals ?? [],
          locationProvider: initialLocation.provider,
          nativeVerified: true,
        }
      : null,
  );

  useEffect(() => {
    const plugin = getDeviceIntegrityPlugin();
    if (!plugin) return;
    let active = true;
    void plugin
      .checkDeviceIntegrity()
      .then((integrity) => {
        if (!active) return;
        nativeIntegrityRef.current = {
          isMock: nativeIntegrityRef.current?.isMock ?? false,
          isRooted: Boolean(integrity.isRooted),
          isEmulator: Boolean(integrity.isEmulator),
          rootSignals: Array.isArray(integrity.signals) ? integrity.signals : [],
          locationProvider: nativeIntegrityRef.current?.locationProvider,
          nativeVerified: true,
        };
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const autoLocationRequestedForRef = useRef<string>();
  const stopLoop = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
  }, []);

  const recordIncidentAttempt = useCallback(
    async (params: {
      exceptionType: AttendanceIncidentType;
      detail?: string;
      attemptKey?: string;
      distanceMeters?: number;
      radiusMeters?: number;
      evidencePhoto?: string;
      branchId?: string;
      branchLocationId?: string;
      branchName?: string;
      branchLocationName?: string;
      coordsOverride?: { lat: number; lng: number; accuracyMeters: number } | null;
      backendState?: BackendAttendanceIncidentState | null;
    }) => {
      if (!selectedEmployeeId) return null;
      const appliesTo: AttendanceIncidentAppliesTo =
        kind === 'check-out' ? 'CHECK_OUT' : 'CHECK_IN';
      const attemptKey =
        params.attemptKey ?? createIncidentAttemptKey(params.exceptionType.toLowerCase());
      const loc = matchedLocation ?? nearestLocation?.location ?? null;
      const effectiveCoords = params.coordsOverride ?? coords;
      const fallbackContext = {
        appliesTo,
        attemptKey,
        workScheduleId: manualSuggestions?.workScheduleId ?? undefined,
        workScheduleName: manualSuggestions?.workScheduleName ?? undefined,
        branchId: params.branchId ?? loc?.branchId ?? manualSuggestions?.branchId ?? undefined,
        branchLocationId:
          params.branchLocationId ?? loc?.id ?? manualSuggestions?.branchLocationId ?? undefined,
        branchName: params.branchName ?? loc?.branchName ?? undefined,
        branchLocationName: params.branchLocationName ?? loc?.name ?? undefined,
        detail: params.detail,
        distanceMeters: params.distanceMeters ?? nearestLocation?.distanceMeters,
        radiusMeters: params.radiusMeters ?? nearestLocation?.location.radiusMeters,
        targetEmployeeId:
          params.exceptionType === 'FACE_UNRECOGNIZED' ? selectedEmployeeId : undefined,
        lat: effectiveCoords?.lat,
        lng: effectiveCoords?.lng,
        accuracyMeters: effectiveCoords?.accuracyMeters,
        initialEvidencePhoto:
          params.exceptionType === 'CAMERA_PERMISSION_DENIED' ? undefined : params.evidencePhoto,
      };

      if (params.backendState) {
        const synced = syncBackendIncidentState(
          selectedEmployeeId,
          params.backendState,
          fallbackContext,
        );
        setActiveIncident(synced);
        onIncidentUpdated?.(synced);
        return synced;
      }

      const localResult = recordClientIncidentFailure({
        employeeId: selectedEmployeeId,
        exceptionType: params.exceptionType,
        ...fallbackContext,
      });
      setActiveIncident(localResult);
      onIncidentUpdated?.(localResult);

      try {
        const backendResponse = await recordIncidentMutateRef.current({
          incidentType: params.exceptionType,
          appliesTo,
          attemptKey,
          branchId: fallbackContext.branchId,
          branchLocationId: fallbackContext.branchLocationId,
          workScheduleId: fallbackContext.workScheduleId,
          distanceMeters:
            typeof fallbackContext.distanceMeters === 'number' &&
            Number.isFinite(fallbackContext.distanceMeters)
              ? Math.round(fallbackContext.distanceMeters)
              : undefined,
          radiusMeters:
            typeof fallbackContext.radiusMeters === 'number' &&
            Number.isFinite(fallbackContext.radiusMeters)
              ? Math.round(fallbackContext.radiusMeters)
              : undefined,
          errorMessage: params.detail?.slice(0, 500),
        });
        const synced = syncBackendIncidentState(
          selectedEmployeeId,
          backendResponse,
          fallbackContext,
        );
        setActiveIncident(synced);
        onIncidentUpdated?.(synced);
        return synced;
      } catch {
        return localResult;
      }
    },
    [
      coords,
      kind,
      manualSuggestions?.branchId,
      manualSuggestions?.branchLocationId,
      manualSuggestions?.workScheduleId,
      manualSuggestions?.workScheduleName,
      matchedLocation,
      nearestLocation?.distanceMeters,
      nearestLocation?.location,
      onIncidentUpdated,
      selectedEmployeeId,
    ],
  );

  const retryCameraPermission = useCallback(async () => {
    const granted = await requestCameraPermission();
    if (granted) {
      setActiveIncident((current) =>
        current?.exceptionType === 'CAMERA_PERMISSION_DENIED' || current?.exceptionType === 'OTHER'
          ? null
          : current,
      );
      return;
    }
    setCameraAttemptSeq((seq) => seq + 1);
  }, [requestCameraPermission]);

  const handleOpenIncidentApproval = useCallback(
    (prefill: AttendanceIncidentPrefill) => {
      stopLoop();
      stopCamera();
      onOpenIncidentApproval?.(prefill);
    },
    [onOpenIncidentApproval, stopCamera, stopLoop],
  );

  useEffect(() => {
    if (!cameraError || !selectedEmployeeId) return;
    if (lastRecordedCameraSeqRef.current === cameraAttemptSeq) return;
    lastRecordedCameraSeqRef.current = cameraAttemptSeq;
    const isPermDenied = /quyền\s*(truy cập\s*)?camera/i.test(cameraError);
    void recordIncidentAttempt({
      exceptionType: isPermDenied ? 'CAMERA_PERMISSION_DENIED' : 'OTHER',
      detail: cameraError,
      attemptKey: createIncidentAttemptKey(`cam-${cameraAttemptSeq}`),
    });
  }, [cameraAttemptSeq, cameraError, recordIncidentAttempt, selectedEmployeeId]);

  useEffect(() => {
    if (!cameraReady) return;
    setActiveIncident((current) =>
      current &&
      (current.exceptionType === 'CAMERA_PERMISSION_DENIED' || current.exceptionType === 'OTHER')
        ? null
        : current,
    );
  }, [cameraReady]);

  useEffect(() => {
    if (!initialLocation) return;
    setCoords(
      (current) =>
        current ?? {
          lat: initialLocation.lat,
          lng: initialLocation.lng,
          accuracyMeters: initialLocation.accuracyMeters,
        },
    );
  }, [initialLocation]);

  const requestLocation = useCallback(
    (forceFresh = true) => {
      const attemptKey = createIncidentAttemptKey('gps');
      const cached = forceFresh ? null : readAttendanceLocation();
      if (
        cached &&
        !cached.isMock &&
        eligibleLocations?.length &&
        isNearAttendanceLocation(cached, eligibleLocations)
      ) {
        if (cached.nativeVerified) {
          nativeIntegrityRef.current = {
            isMock: false,
            isRooted: Boolean(cached.isRooted),
            isEmulator: Boolean(cached.isEmulator),
            rootSignals: cached.rootSignals ?? [],
            locationProvider: cached.provider,
            nativeVerified: true,
          };
        }
        setCoords({
          lat: cached.lat,
          lng: cached.lng,
          accuracyMeters: cached.accuracyMeters,
        });
        setLocationError('');
        setLocationErrorCode(null);
        setLocationLoading(false);
        setActiveIncident((current) =>
          current && isGpsAttendanceIncident(current.exceptionType) ? null : current,
        );
        setHint('Đang khởi động camera…');
        return;
      }

      setLocationError('');
      setLocationErrorCode(null);
      setLocationLoading(true);
      setHint('Đang xác định vị trí…');
      void getAttendanceLocation(forceFresh || Boolean(cached), { promptEnableLocation: true })
        .then((fix) => {
          if (fix.nativeVerified) {
            nativeIntegrityRef.current = {
              isMock: Boolean(fix.isMock),
              isRooted: Boolean(fix.isRooted),
              isEmulator: Boolean(fix.isEmulator),
              rootSignals: fix.rootSignals ?? [],
              locationProvider: fix.provider,
              nativeVerified: true,
            };
          }
          if (fix.isMock) {
            setCoords(null);
            setGpsExceptionType('GPS_UNAVAILABLE');
            setLocationErrorCode('UNAVAILABLE');
            setLocationError(
              'Phát hiện vị trí giả lập (Fake GPS). Vui lòng tắt ứng dụng giả lập vị trí và định vị lại.',
            );
            setLocationLoading(false);
            return;
          }
          const isNearBranch = Boolean(
            eligibleLocations?.length && isNearAttendanceLocation(fix, eligibleLocations),
          );
          const nextCoords = {
            lat: fix.lat,
            lng: fix.lng,
            accuracyMeters: fix.accuracyMeters,
          };
          setCoords(nextCoords);
          if (isNearBranch || !eligibleLocations?.length) {
            setLocationError('');
            setLocationErrorCode(null);
            setGpsExceptionType('GPS_UNAVAILABLE');
            setActiveIncident((current) =>
              current && isGpsAttendanceIncident(current.exceptionType) ? null : current,
            );
          } else {
            const msg =
              'Vị trí vẫn ngoài phạm vi các điểm chấm công. Hãy đến gần chi nhánh rồi định vị lại.';
            setLocationError(msg);
            setLocationErrorCode(null);
            setGpsExceptionType('OUTSIDE_GEOFENCE');
            if (gpsRequired) {
              const preferred = findPreferredAttendanceLocation(fix, eligibleLocations);
              void recordIncidentAttempt({
                exceptionType: 'OUTSIDE_GEOFENCE',
                detail: msg,
                attemptKey,
                distanceMeters: preferred?.distanceMeters,
                radiusMeters: preferred?.location.radiusMeters,
                branchId: preferred?.location.branchId,
                branchLocationId: preferred?.location.id,
                branchName: preferred?.location.branchName,
                branchLocationName: preferred?.location.name,
                coordsOverride: nextCoords,
              });
            }
          }
          setLocationLoading(false);
          setHint('Đang khởi động camera…');
        })
        .catch((error: unknown) => {
          const classified = classifyAttendanceLocationError(error);
          const exType =
            classified.code === 'PERMISSION_DENIED' ? 'GPS_PERMISSION_DENIED' : 'GPS_UNAVAILABLE';
          const msg = classified.message;
          setGpsExceptionType(exType);
          setLocationErrorCode(classified.code);
          setLocationError(msg);
          setLocationLoading(false);
          if (gpsRequired) {
            void recordIncidentAttempt({
              exceptionType: exType,
              detail: msg,
              attemptKey,
            });
          }
        });
    },
    [eligibleLocations, gpsRequired, recordIncidentAttempt],
  );

  useEffect(() => {
    if (selectedEmployeeId && eligibleLocationsLoading) return;
    const requestKey = selectedEmployeeId || 'no-employee';
    if (autoLocationRequestedForRef.current === requestKey) return;
    autoLocationRequestedForRef.current = requestKey;
    requestLocation(false);
  }, [eligibleLocationsLoading, requestLocation, selectedEmployeeId]);

  const registerAutomaticFailure = useCallback(
    (
      message: string,
      exceptionType: AttendanceIncidentType = 'FACE_UNRECOGNIZED',
      backendState?: BackendAttendanceIncidentState | null,
    ) => {
      failedAttemptsRef.current += 1;
      stopLoop();
      setPhase('error');
      setHint(message);
      const evidencePhoto =
        lastPhotoRef.current ?? attendancePhotoRef.current ?? capturePhoto() ?? undefined;
      void recordIncidentAttempt({
        exceptionType,
        detail: message,
        evidencePhoto,
        backendState,
      });
    },
    [capturePhoto, recordIncidentAttempt, stopLoop],
  );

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
      setPhase('submitting');
      setHint(
        policy.faceRecognitionEnabled
          ? 'Đang xác minh an toàn…'
          : 'Đang gửi ảnh chấm công để quản lý kiểm tra…',
      );
      const photo = attendancePhotoRef.current ?? capturePhoto() ?? undefined;
      lastPhotoRef.current = photo;
      const livenessChallenge =
        policy.livenessMode === 'NONE'
          ? 'NONE'
          : activeChallenge === 'turnLeft'
            ? 'TURN_LEFT'
            : activeChallenge === 'turnRight'
              ? 'TURN_RIGHT'
              : activeChallenge === 'nod'
                ? 'NOD'
                : 'SMILE';
      check.mutate(
        {
          employeeId: approvalEmployeeId,
          livenessPassed:
            policy.faceRecognitionEnabled &&
            (policy.livenessMode === 'NONE' || Boolean(activeChallenge)),
          livenessChallenge,
          livenessToken: livenessTokenRef.current,
          lat: coords?.lat,
          lng: coords?.lng,
          accuracyMeters: coords?.accuracyMeters,
          photo,
          attemptKey: createIncidentAttemptKey('check'),
          deviceInfo: {
            userAgent: navigator.userAgent,
            camera: facingMode,
            liveness: trackerRef.current?.audit(),
            ...(nativeIntegrityRef.current
              ? {
                  isMock: nativeIntegrityRef.current.isMock,
                  isRooted: nativeIntegrityRef.current.isRooted,
                  isEmulator: nativeIntegrityRef.current.isEmulator,
                  rootSignals: nativeIntegrityRef.current.rootSignals,
                  locationProvider: nativeIntegrityRef.current.locationProvider,
                  nativeVerified: true,
                }
              : {}),
          },
        },
        {
          onSuccess: (record) => {
            if (selectedEmployeeId) {
              resetEmployeeIncidentCounters(selectedEmployeeId);
            }
            setActiveIncident(null);
            onIncidentUpdated?.(null);
            setCheckedRecord(record);
            setCompletedKind(kind);
            setPhase('done');
            setHint(
              policy.faceRecognitionEnabled
                ? 'Đã chấm công thành công'
                : 'Đã gửi ảnh chấm công, đang chờ quản lý kiểm tra',
            );
            enrichAttendanceResult(record);
          },
          onError: (error) => {
            submittingRef.current = false;
            const backendState = extractBackendIncidentState(error);
            const rawMessage = (
              error as {
                response?: { data?: { message?: string | string[] } };
              }
            ).response?.data?.message;
            const message = Array.isArray(rawMessage)
              ? rawMessage.join(', ')
              : String(rawMessage ?? '');
            const gpsFailure = /gps|định vị|vị trí|phạm vi|điểm chấm/i.test(message);
            const fallbackType: AttendanceIncidentType = gpsFailure
              ? gpsExceptionType
              : 'FACE_UNRECOGNIZED';
            const resolvedType =
              backendState?.incidentType ??
              classifyAttendanceErrorToIncidentType(message, fallbackType);
            registerAutomaticFailure(
              message || 'Không nhận diện được khuôn mặt. Hãy thử lại.',
              resolvedType,
              backendState,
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
      gpsExceptionType,
      kind,
      onIncidentUpdated,
      policy,
      registerAutomaticFailure,
      selectedEmployeeId,
      stopLoop,
    ],
  );

  const beginScanning = useCallback(() => {
    const start = async () => {
      if (!policy || !cameraReady || !recognitionReady || startedRef.current) return;
      if (policy.requireGps && !coords) {
        setHint('Đang lấy vị trí GPS chính xác…');
        return;
      }
      startedRef.current = true;
      startedAtRef.current = Date.now();
      lastDetectionAtRef.current = 0;
      attendancePhotoRef.current = undefined;
      livenessTokenRef.current = undefined;
      let activeChallenge: LivenessChallenge | null = null;
      if (policy.faceRecognitionEnabled && policy.livenessMode !== 'NONE') {
        try {
          const issued = await livenessChallengeRequest.mutateAsync();
          const challengeMap: Record<
            'TURN_LEFT' | 'TURN_RIGHT' | 'SMILE' | 'NOD',
            LivenessChallenge
          > = {
            TURN_LEFT: 'turnLeft',
            TURN_RIGHT: 'turnRight',
            SMILE: 'smile',
            NOD: 'nod',
          };
          activeChallenge = challengeMap[issued.challenge];
          livenessTokenRef.current = issued.token;
        } catch {
          registerAutomaticFailure('Không thể khởi tạo xác minh sống. Hãy thử lại.', 'OTHER');
          return;
        }
      }
      setChallenge(null);
      trackerRef.current = activeChallenge ? new LivenessTracker(activeChallenge) : null;
      stabilityTrackerRef.current = new FaceStabilityTracker(policy.attendanceMovementSensitivity);
      setPhase('liveness');
      setHint(
        !policy.faceRecognitionEnabled
          ? 'Đang chụp ảnh để quản lý kiểm tra thủ công…'
          : activeChallenge
            ? 'Giữ điện thoại thẳng, đặt khuôn mặt giữa khung và giữ yên…'
            : 'Đang tìm khuôn mặt…',
      );
      if (!policy.faceRecognitionEnabled) {
        setHint('Giữ yên 3 giây để chụp ảnh chấm công thủ công.');
      }
      const captureAndSubmit = async (
        activeChallenge: LivenessChallenge | null,
        manualMode = false,
        capturedDetection: Awaited<ReturnType<typeof detectSingleFace>> = null,
      ) => {
        const video = videoRef.current;
        if (!video || !video.videoWidth) return;
        const frozen = document.createElement('canvas');
        frozen.width = video.videoWidth;
        frozen.height = video.videoHeight;
        const context = frozen.getContext('2d');
        if (!context) return;
        context.drawImage(video, 0, 0);
        setCountdown(null);
        setPhase('submitting');
        setHint('Đang xử lý ảnh chấm công…');
        if (manualMode) {
          attendancePhotoRef.current =
            captureAttendancePhoto(frozen, {
              employeeName: currentUser?.fullName ?? 'Nhân viên',
              branchName: nearestLocation?.location.branchName ?? 'Chi nhánh',
              kind,
              capturedAt: new Date(),
            }) ?? frozen.toDataURL('image/jpeg', 0.92);
          lastPhotoRef.current = attendancePhotoRef.current;
          stopLoop();
          stopCamera();
          onManualRequired({
            photo: attendancePhotoRef.current,
            coords,
            exceptionType: 'FACE_UNRECOGNIZED',
          });
          return;
        }
        const frozenDetection =
          capturedDetection ??
          (await detectSingleFace(frozen, {
            includeExpressions: policy.livenessMode !== 'NONE',
          }));
        const frozenBox = frozenDetection?.detection.box;
        const frozenFrameIsSafe = Boolean(
          frozenDetection &&
            frozenBox &&
            frozenBox.x >= frozen.width * 0.05 &&
            frozenBox.y >= frozen.height * 0.04 &&
            frozenBox.x + frozenBox.width <= frozen.width * 0.95 &&
            frozenBox.y + frozenBox.height <= frozen.height * 0.78 &&
            Math.abs(frozenBox.x + frozenBox.width / 2 - frozen.width / 2) <= frozen.width * 0.22 &&
            Math.abs(frozenBox.y + frozenBox.height / 2 - frozen.height * 0.38) <=
              frozen.height * 0.23,
        );
        if (!frozenDetection || !checkQuality(frozenDetection).ok || !frozenFrameIsSafe) {
          setPhase('liveness');
          stabilityTrackerRef.current?.reset();
          setCountdown(3);
          setHint('Giữ trọn khuôn mặt trong khung phía trên nhãn; chụp lại sau 3 giây.');
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        attendancePhotoRef.current =
          captureAttendancePhoto(frozen, {
            employeeName: currentUser?.fullName ?? 'Nhân viên',
            branchName: nearestLocation?.location.branchName ?? 'Chi nhánh',
            kind,
            capturedAt: new Date(),
          }) ?? frozen.toDataURL('image/jpeg', 0.92);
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
          includeExpressions: policy.livenessMode !== 'NONE',
        });
        if (!detection) {
          stabilityTrackerRef.current?.reset();
          setCountdown(null);
          if (Date.now() - startedAtRef.current > 20_000) {
            lastPhotoRef.current = capturePhoto() ?? undefined;
            registerAutomaticFailure('Không nhận diện được khuôn mặt.');
            stopLoop();
            return;
          }
          setHint('Đặt một khuôn mặt vào trong khung và nhìn thẳng camera');
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        if (!policy.faceRecognitionEnabled) {
          const stableMs = stabilityTrackerRef.current?.update(detection, performance.now()) ?? 0;
          const seconds = Math.max(0, Math.ceil((3000 - stableMs) / 1000));
          setCountdown(seconds);
          setHint(
            seconds > 0
              ? `Giữ yên ${seconds} giây để chụp ảnh. Nếu rung, thời gian sẽ đếm lại.`
              : 'Đang xử lý ảnh chấm công thủ công…',
          );
          if (stableMs >= 3000) await captureAndSubmit(null, true, detection);
          else rafRef.current = requestAnimationFrame(tick);
          return;
        }
        const quality = checkQuality(detection);
        if (!quality.ok) {
          stabilityTrackerRef.current?.reset();
          setCountdown(null);
          setHint(quality.reason ?? 'Điều chỉnh vị trí khuôn mặt');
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
            Math.abs(box.x + box.width / 2 - frame.videoWidth / 2) <= frame.videoWidth * 0.22 &&
            Math.abs(box.y + box.height / 2 - frame.videoHeight * 0.38) <= frame.videoHeight * 0.23,
        );
        if (!insideSafeFrame) {
          trackerRef.current = activeChallenge ? new LivenessTracker(activeChallenge) : null;
          stabilityTrackerRef.current?.reset();
          setCountdown(null);
          setHint('Đưa trọn khuôn mặt vào giữa khung, phía trên nhãn bên dưới');
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        if (activeChallenge) {
          const centered = Boolean(
            frame?.videoWidth &&
              frame.videoHeight &&
              Math.abs(box.x + box.width / 2 - frame.videoWidth / 2) <= frame.videoWidth * 0.18 &&
              Math.abs(box.y + box.height / 2 - frame.videoHeight * 0.38) <=
                frame.videoHeight * 0.23,
          );
          if (!centered) {
            trackerRef.current = new LivenessTracker(activeChallenge);
            stabilityTrackerRef.current?.reset();
            setCountdown(null);
            setHint('Đưa khuôn mặt vào giữa khung, phía trên nhãn bên dưới');
            rafRef.current = requestAnimationFrame(tick);
            return;
          }
        }
        if (!activeChallenge) {
          const stableMs = stabilityTrackerRef.current?.update(detection, performance.now()) ?? 0;
          const seconds = Math.max(0, Math.ceil((3000 - stableMs) / 1000));
          setCountdown(seconds);
          setHint(
            seconds > 0
              ? `Giữ yên ${seconds} giây để chụp ảnh. Nếu rung, thời gian sẽ đếm lại.`
              : 'Đang xử lý ảnh chấm công…',
          );
          if (stableMs >= 3000) await captureAndSubmit(null, false, detection);
          else rafRef.current = requestAnimationFrame(tick);
          return;
        }
        const stage = trackerRef.current?.update(detection) ?? 'baseline';
        if (stage === 'baseline') {
          stabilityTrackerRef.current?.reset();
          setCountdown(null);
          setHint('Giữ mặt thẳng, mở mắt, nhìn vào camera và giữ yên để chụp chân dung…');
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        if (stage === 'challenge') {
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
        setHint(
          seconds > 0
            ? 'Giữ yên ' + seconds + ' giây để chụp ảnh. Nếu rung, thời gian sẽ đếm lại.'
            : 'Đang xử lý ảnh chấm công…',
        );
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
    onManualRequired,
    registerAutomaticFailure,
    policy,
    cameraReady,
    recognitionReady,
    stopCamera,
    stopLoop,
    submit,
    videoRef,
  ]);

  useEffect(() => {
    beginScanning();
  }, [beginScanning]);
  useEffect(() => () => stopLoop(), [stopLoop]);
  useEffect(() => {
    if (phase !== 'done') return;
    stopLoop();
    stopCamera();
  }, [phase, stopCamera, stopLoop]);
  const tryAgain = () => {
    if (gpsRequired && locationError) requestLocation(true);
    if (cameraError) setCameraAttemptSeq((seq) => seq + 1);
    stopLoop();
    startedRef.current = false;
    submittingRef.current = false;
    setPhase('init');
    setHint('Đang khởi động lại camera…');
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
    setPhase('init');
    setHint('Đang đổi camera…');
    switchCamera();
  };
  const enrichAttendanceResult = (record: AttendanceCheckResult) => {
    const workDate = new Date(record.workDate).toISOString().slice(0, 10);
    void api
      .get<AttendanceRecord[]>('/attendance', { params: { date: workDate } })
      .then(({ data }) => {
        const detailed = data.find((item) => item.id === record.id);
        if (detailed) setCheckedRecord({ ...record, ...detailed });
      })
      // Never hide a successful attendance receipt because its extra details fail to load.
      .catch(() => undefined);
  };

  const isReceiptVisible = phase === 'done' && Boolean(checkedRecord);
  useEffect(() => {
    onReceiptVisibleChange?.(isReceiptVisible);
  }, [isReceiptVisible, onReceiptVisibleChange]);

  if (phase === 'done' && checkedRecord) {
    const receiptKind = completedKind ?? kind;
    const punchedAt =
      receiptKind === 'check-in' ? checkedRecord.checkInAt : checkedRecord.checkOutAt;
    const isPendingApproval = checkedRecord.approvalStatus === 'PENDING';
    const totalHours =
      typeof checkedRecord.totalMinutes === 'number' && checkedRecord.totalMinutes > 0
        ? `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(checkedRecord.totalMinutes / 60)} giờ`
        : null;
    const latePenalty =
      checkedRecord.latePenalty == null ? null : formatCurrency(checkedRecord.latePenalty);
    const receiptCard = (
      <section
        className={
          compactReceipt
            ? 'w-full p-6 text-center'
            : 'mx-auto w-full max-w-md rounded-card border border-emerald-200 bg-emerald-50 p-6 text-center shadow-card'
        }
      >
        <CheckCircle2 className="mx-auto size-16 text-emerald-600" />
        <h2 className="mt-3 text-xl font-semibold text-emerald-950">
          {isPendingApproval ? 'Đã gửi yêu cầu chấm công' : 'Chấm công thành công'}
        </h2>
        <p className="mt-1 text-sm text-emerald-800">{checkedRecord.employee.fullName}</p>
        <dl className="mt-5 divide-y divide-emerald-200 rounded-xl border border-emerald-200 bg-white text-left text-sm">
          <div className="flex justify-between gap-4 px-4 py-3">
            <dt className="text-ink-muted">Nhân viên</dt>
            <dd className="font-medium">{checkedRecord.employee.fullName}</dd>
          </div>
          <div className="flex justify-between gap-4 px-4 py-3">
            <dt className="text-ink-muted">Ngày chấm</dt>
            <dd className="font-medium">{formatVnDate(checkedRecord.workDate)}</dd>
          </div>
          <div className="flex justify-between gap-4 px-4 py-3">
            <dt className="text-ink-muted">Lượt chấm</dt>
            <dd className="font-medium">{receiptKind === 'check-in' ? 'Checkin' : 'Checkout'}</dd>
          </div>
          <div className="flex justify-between gap-4 px-4 py-3">
            <dt className="text-ink-muted">Thời gian</dt>
            <dd className="font-medium">{formatVnDateTime(punchedAt)}</dd>
          </div>
          <div className="flex justify-between gap-4 px-4 py-3">
            <dt className="text-ink-muted">Chi nhánh</dt>
            <dd className="font-medium">{checkedRecord.attendanceBranchName ?? ''}</dd>
          </div>
          <div className="flex justify-between gap-4 px-4 py-3">
            <dt className="text-ink-muted">Ca làm</dt>
            <dd className="font-medium">{checkedRecord.workScheduleName ?? ''}</dd>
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
              onClick={() => {
                setReviewRequested(true);
                setReviewOpen(true);
              }}
            >
              Xin duyệt / báo ngoại lệ
            </Button>
          ) : null}
          <Button
            type="button"
            className="min-h-11"
            onClick={() => {
              if (onPunchCompleted) onPunchCompleted();
              else router.push('/dashboard/cham-cong');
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
    );
    if (compactReceipt) {
      return receiptCard;
    }
    return (
      <div className="flex h-full min-h-0 w-full items-center justify-center overflow-y-auto bg-canvas p-4 sm:p-6">
        {receiptCard}
      </div>
    );
  }

  const effectiveLocationError = gpsRequired ? locationError : '';
  const statusMessage =
    cameraError ||
    effectiveLocationError ||
    (phase === 'init'
      ? gpsRequired && !coords
        ? hint
        : !cameraReady
          ? 'Đang mở camera…'
          : !policy
            ? 'Đang tải cấu hình chấm công…'
            : !recognitionReady
              ? 'Camera đã mở, đang tải mô hình nhận diện…'
              : hint
      : hint);

  const hasNativeLocationSettings = Boolean(getDeviceIntegrityPlugin()?.openLocationSettings);
  const locationPermissionDenied =
    gpsRequired && Boolean(locationError) && locationErrorCode === 'PERMISSION_DENIED';
  const locationServiceOff =
    gpsRequired &&
    Boolean(locationError) &&
    (locationErrorCode === 'LOCATION_SERVICES_DISABLED' ||
      locationErrorCode === 'LOCATION_SERVICES_DENIED');

  return (
    <AttendanceCameraView
      videoRef={videoRef}
      kind={kind}
      phase={phase}
      challenge={challenge}
      facingMode={facingMode}
      gpsRequired={gpsRequired}
      countdown={countdown}
      cameraPermissionDenied={Boolean(
        cameraPermissionDenied ||
          cameraError?.toLowerCase().includes('quyền camera') ||
          cameraError?.toLowerCase().includes('quyền truy cập camera'),
      )}
      locationPermissionDenied={locationPermissionDenied}
      locationServiceOff={locationServiceOff}
      hasLocation={Boolean(coords)}
      locationLoading={gpsRequired && locationLoading}
      locationError={effectiveLocationError}
      hasCameraError={Boolean(cameraError)}
      statusMessage={statusMessage}
      accuracyMeters={coords?.accuracyMeters}
      branchName={nearestLocation?.location.branchName}
      locationName={nearestLocation?.location.name}
      outsideRange={Boolean(gpsRequired && nearestLocation && !matchedLocation)}
      activeIncident={activeIncident}
      onExit={exitScanner}
      onRetry={tryAgain}
      onRequestCameraPermission={() => void retryCameraPermission()}
      onOpenLocationSettings={
        hasNativeLocationSettings ? () => void openNativeLocationSettings() : undefined
      }
      onOpenIncidentApproval={onOpenIncidentApproval ? handleOpenIncidentApproval : undefined}
      onSwitchCamera={changeCamera}
      onDone={() => {
        if (onPunchCompleted) onPunchCompleted();
        else router.push('/dashboard/cham-cong');
      }}
    />
  );
}
