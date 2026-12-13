'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isCameraPermissionDeniedError, queryWebPermissionState } from '@/lib/ios-permission-guide';
import { disposeModels, loadModels } from './loadModels';

interface UseFaceCameraResult {
  videoRef: React.RefObject<HTMLVideoElement>;
  cameraReady: boolean;
  recognitionReady: boolean;
  ready: boolean;
  error: string | null;
  permissionDenied: boolean;
  capturePhoto: (maxWidth?: number) => string | null;
  facingMode: 'user' | 'environment';
  switchCamera: () => void;
  retry: () => void;
  requestPermission: () => Promise<boolean>;
  stopCamera: () => void;
}

interface UseFaceCameraOptions {
  enabled?: boolean;
  modelPolicyReady?: boolean;
  faceRecognitionEnabled?: boolean;
  livenessMode?: 'NONE' | 'TURN_HEAD' | 'SMILE' | 'NOD' | 'RANDOM';
}

// Camera hardware can only serve one reliable stream per app.  Keeping both
// streams and video elements here lets a new scanner close every stream the
// app itself opened before requesting the device again.
const managedStreams = new Set<MediaStream>();
const managedVideos = new Set<HTMLVideoElement>();
let cameraOperation: Promise<void> = Promise.resolve();

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const stopStream = (stream: MediaStream | null | undefined) =>
  stream?.getTracks().forEach((track) => track.stop());

function closeAppCameras() {
  managedVideos.forEach((video) => {
    video.pause();
    video.srcObject = null;
  });
  managedVideos.clear();
  managedStreams.forEach(stopStream);
  managedStreams.clear();
}

function releaseStream(stream: MediaStream | null, video: HTMLVideoElement | null) {
  if (video) {
    video.pause();
    video.srcObject = null;
    managedVideos.delete(video);
  }
  stopStream(stream);
  if (stream) managedStreams.delete(stream);
}

async function acquireStream(facingMode: 'user' | 'environment') {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(window.isSecureContext ? 'CAMERA_API_UNAVAILABLE' : 'CAMERA_REQUIRES_HTTPS');
  }
  let acquired: MediaStream | null = null;
  cameraOperation = cameraOperation
    .catch(() => undefined)
    .then(async () => {
      const hadActiveCamera = managedStreams.size > 0 || managedVideos.size > 0;
      if (hadActiveCamera) {
        closeAppCameras();
        // Mobile browsers often need a short release interval after stop().
        await wait(250);
      }
      try {
        acquired = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch (error) {
        const name = error instanceof Error ? error.name : '';
        if (name !== 'OverconstrainedError' && name !== 'TypeError') throw error;
        // Older/mobile cameras may reject resolution hints. Retry without them.
        acquired = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facingMode } },
          audio: false,
        });
      }
      managedStreams.add(acquired);
    });
  await cameraOperation;
  return acquired;
}

function cameraErrorMessage(error: unknown) {
  const name = error instanceof Error ? error.name : '';
  if (error instanceof Error && error.message === 'CAMERA_REQUIRES_HTTPS') {
    return 'Camera cần kết nối HTTPS. Hãy mở lại trang bằng đường dẫn HTTPS.';
  }
  if (error instanceof Error && error.message === 'CAMERA_API_UNAVAILABLE') {
    return 'Trình duyệt này không hỗ trợ mở camera. Hãy mở trang bằng Safari hoặc Chrome; nếu đang dùng trình duyệt trong ứng dụng, chọn Mở bằng trình duyệt.';
  }
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Quyền camera đang bị từ chối hoặc bị trình duyệt chặn. Hãy cho phép Camera trong cài đặt trang web rồi tải lại.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'Thiết bị không tìm thấy camera. Kiểm tra camera của máy hoặc thử thiết bị khác.';
  }
  if (
    name === 'NotReadableError' ||
    name === 'AbortError' ||
    name === 'TrackStartError' ||
    name === 'DevicesNotReadableError'
  ) {
    return 'Camera đang được ứng dụng khác sử dụng hoặc bị hệ điều hành khóa. Đóng ứng dụng gọi video/tab khác rồi thử lại.';
  }
  if (name === 'OverconstrainedError' || name === 'TypeError' || name === 'NotSupportedError') {
    return 'Camera không tương thích với cấu hình của thiết bị này. Hãy thử đổi camera hoặc mở bằng Safari/Chrome mới nhất.';
  }
  if (error instanceof Error && error.name === 'Error' && error.message) {
    return error.message;
  }
  return 'Không thể khởi động camera. Hãy tải lại trang; nếu vẫn lỗi, mở bằng Safari/Chrome và kiểm tra quyền Camera.';
}

export function useFaceCamera({
  enabled = true,
  modelPolicyReady = true,
  faceRecognitionEnabled = true,
  livenessMode = 'NONE',
}: UseFaceCameraOptions = {}): UseFaceCameraResult {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [recognitionReady, setRecognitionReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [recognitionError, setRecognitionError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [attempt, setAttempt] = useState(0);
  const permissionRequestRef = useRef<Promise<boolean> | null>(null);

  useEffect(() => {
    if (!enabled) {
      setCameraReady(false);
      setCameraError(null);
      setPermissionDenied(false);
      return;
    }
    let cancelled = false;
    let localStream: MediaStream | null = null;
    const video = videoRef.current;

    const startCamera = async () => {
      try {
        setCameraReady(false);
        setCameraError(null);
        const permState = await queryWebPermissionState('camera');
        if (!cancelled && permState === 'denied') {
          setPermissionDenied(true);
        }
        try {
          localStream = await acquireStream(facingMode);
        } catch (firstError) {
          if (
            !(firstError instanceof DOMException) ||
            !['NotReadableError', 'AbortError', 'TrackStartError'].includes(firstError.name)
          )
            throw firstError;
          await wait(600);
          if (cancelled) return;
          localStream = await acquireStream(facingMode);
        }
        if (cancelled) {
          releaseStream(localStream, video);
          return;
        }
        streamRef.current = localStream;
        if (!video) throw new DOMException('Không tìm thấy khung camera', 'AbortError');
        managedVideos.add(video);
        video.muted = true;
        video.setAttribute('playsinline', 'true');
        video.setAttribute('webkit-playsinline', 'true');
        video.srcObject = localStream;
        try {
          await video.play();
        } catch {
          throw new Error(
            'Đã mở được camera nhưng trình duyệt không phát được hình xem trước. Hãy tải lại trang hoặc mở bằng Safari/Chrome.',
          );
        }
        if (cancelled) {
          releaseStream(localStream, video);
          return;
        }
        setPermissionDenied(false);
        setCameraReady(true);
      } catch (caught) {
        cancelled = true;
        releaseStream(localStream, video);
        if (streamRef.current === localStream) streamRef.current = null;
        setCameraReady(false);
        const deniedByError = isCameraPermissionDeniedError(caught);
        const queriedState = deniedByError ? 'denied' : await queryWebPermissionState('camera');
        setPermissionDenied(deniedByError || queriedState === 'denied');
        setCameraError(cameraErrorMessage(caught));
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      releaseStream(localStream, video);
      if (streamRef.current === localStream) streamRef.current = null;
    };
  }, [attempt, facingMode, enabled]);

  useEffect(() => {
    if (!enabled) return;
    return () => {
      void disposeModels();
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !modelPolicyReady) {
      setRecognitionReady(false);
      setRecognitionError(null);
      return;
    }
    if (!faceRecognitionEnabled) {
      setRecognitionReady(true);
      setRecognitionError(null);
      return;
    }

    let cancelled = false;
    setRecognitionReady(false);
    setRecognitionError(null);
    void loadModels({
      includeExpressions: livenessMode !== 'NONE',
    })
      .then(() => {
        if (!cancelled) setRecognitionReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setRecognitionError(
            'Không tải được bộ nhận diện khuôn mặt. Kiểm tra kết nối mạng rồi thử lại.',
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [attempt, enabled, faceRecognitionEnabled, livenessMode, modelPolicyReady]);

  const capturePhoto = useCallback((maxWidth = 960): string | null => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return null;
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth * scale;
    canvas.height = video.videoHeight * scale;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.88);
  }, []);

  const stopCamera = useCallback(() => {
    try {
      releaseStream(streamRef.current, videoRef.current);
    } finally {
      streamRef.current = null;
      setCameraReady(false);
      setRecognitionReady(false);
      void disposeModels();
    }
  }, []);

  const requestPermission = useCallback(async (): Promise<boolean> => {
    if (permissionRequestRef.current) return permissionRequestRef.current;
    const request = (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        stopStream(stream);
        setPermissionDenied(false);
        setCameraError(null);
        setAttempt((value) => value + 1);
        return true;
      } catch (caught) {
        const deniedByError = isCameraPermissionDeniedError(caught);
        const queriedState = deniedByError ? 'denied' : await queryWebPermissionState('camera');
        setPermissionDenied(deniedByError || queriedState === 'denied');
        setCameraError(cameraErrorMessage(caught));
        return false;
      } finally {
        permissionRequestRef.current = null;
      }
    })();
    permissionRequestRef.current = request;
    return request;
  }, []);

  return {
    videoRef,
    cameraReady,
    recognitionReady,
    ready: cameraReady && recognitionReady,
    error: cameraError ?? recognitionError,
    permissionDenied,
    capturePhoto,
    facingMode,
    switchCamera: () => setFacingMode((value) => (value === 'user' ? 'environment' : 'user')),
    retry: () => setAttempt((value) => value + 1),
    requestPermission,
    stopCamera,
  };
}
