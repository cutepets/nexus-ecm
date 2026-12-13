'use client';

/* eslint-disable @next/next/no-img-element -- local object URLs are needed for canvas cropping, rotation, and pixel reads. */

import { ChangeEvent, PointerEvent, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CreditCard,
  Crop,
  ImageUp,
  QrCode,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ScanLine,
  Upload,
  X,
} from 'lucide-react';
import { IosPermissionGuideCard } from '@/components/shared/ios-permission-guide-card';
import { Button } from '@/components/ui/button';
import {
  isCameraPermissionDeniedError,
  isIosWebEnvironment,
  queryWebPermissionState,
} from '@/lib/ios-permission-guide';
import { QrCropDialog } from './qr-crop-dialog';
import {
  decodeQrFromCanvas,
  decodeQrFromFile,
  loadImageElement,
  parseVietnameseIdQr,
  prepareSelectedImageFile,
  rotateImageFile,
  type IdCardData,
} from './qr-decode';

export { parseVietnameseIdQr, type IdCardData };

type Point = { x: number; y: number };
type Corners = [Point, Point, Point, Point];
const DEFAULT_CORNERS: Corners = [
  { x: 0.08, y: 0.18 },
  { x: 0.92, y: 0.18 },
  { x: 0.92, y: 0.76 },
  { x: 0.08, y: 0.76 },
];
const ID_CARD_RATIO = 85.6 / 53.98;

export type PreparedIdentityFiles = { prepare?: () => Promise<{ front?: File; back?: File }> };

function distance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function solveLinearSystem(matrix: number[][]) {
  const size = matrix.length;
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(matrix[row][column]) > Math.abs(matrix[pivot][column])) pivot = row;
    }
    [matrix[column], matrix[pivot]] = [matrix[pivot], matrix[column]];
    const divisor = matrix[column][column];
    if (Math.abs(divisor) < 0.0000001) throw new Error('Invalid corners');
    for (let value = column; value <= size; value += 1) matrix[column][value] /= divisor;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = matrix[row][column];
      for (let value = column; value <= size; value += 1) {
        matrix[row][value] -= factor * matrix[column][value];
      }
    }
  }
  return matrix.map((row) => row[size]);
}

/** Maps the normalized output rectangle to its four selected source corners. */
function outputToSourceMatrix(corners: Corners) {
  const destination = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ] as const;
  const matrix: number[][] = [];
  destination.forEach(([u, v], index) => {
    const { x, y } = corners[index];
    matrix.push([u, v, 1, 0, 0, 0, -u * x, -v * x, x]);
    matrix.push([0, 0, 0, u, v, 1, -u * y, -v * y, y]);
  });
  return solveLinearSystem(matrix);
}

async function cropFile(file: File, corners: Corners) {
  const image = await loadImageElement(file);
  const horizontal =
    ((distance(corners[0], corners[1]) + distance(corners[3], corners[2])) * image.naturalWidth) /
    2;
  const vertical =
    ((distance(corners[0], corners[3]) + distance(corners[1], corners[2])) * image.naturalHeight) /
    2;
  const scale = Math.min(1, 1800 / Math.max(horizontal, vertical, 1));
  const width = Math.max(1, Math.round(horizontal * scale));
  const height = Math.max(1, Math.round(vertical * scale));

  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = image.naturalWidth;
  sourceCanvas.height = image.naturalHeight;
  const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!sourceContext) return file;
  sourceContext.drawImage(image, 0, 0);
  const source = sourceContext.getImageData(0, 0, image.naturalWidth, image.naturalHeight);

  const outputCanvas = document.createElement('canvas');
  outputCanvas.width = width;
  outputCanvas.height = height;
  const outputContext = outputCanvas.getContext('2d');
  if (!outputContext) return file;
  const output = outputContext.createImageData(width, height);
  const transform = outputToSourceMatrix(corners);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const u = width === 1 ? 0 : x / (width - 1);
      const v = height === 1 ? 0 : y / (height - 1);
      const divisor = transform[6] * u + transform[7] * v + 1;
      const sourceX = Math.max(
        0,
        Math.min(
          image.naturalWidth - 1,
          Math.round(
            ((transform[0] * u + transform[1] * v + transform[2]) / divisor) * image.naturalWidth,
          ),
        ),
      );
      const sourceY = Math.max(
        0,
        Math.min(
          image.naturalHeight - 1,
          Math.round(
            ((transform[3] * u + transform[4] * v + transform[5]) / divisor) * image.naturalHeight,
          ),
        ),
      );
      const sourceIndex = (sourceY * image.naturalWidth + sourceX) * 4;
      const outputIndex = (y * width + x) * 4;
      output.data[outputIndex] = source.data[sourceIndex];
      output.data[outputIndex + 1] = source.data[sourceIndex + 1];
      output.data[outputIndex + 2] = source.data[sourceIndex + 2];
      output.data[outputIndex + 3] = 255;
    }
  }

  outputContext.putImageData(output, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) =>
    outputCanvas.toBlob(resolve, 'image/jpeg', 0.95),
  );
  return blob
    ? new File([blob], 'can-cuoc-da-can-chinh.jpg', {
        type: 'image/jpeg',
        lastModified: file.lastModified,
      })
    : file;
}

function usePreview(file?: File) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!file) {
      setUrl(undefined);
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

function CropFrame({
  preview,
  corners,
  onChange,
}: {
  preview: string;
  corners: Corners;
  onChange: (corners: Corners) => void;
}) {
  const activeCorner = useRef<number>();
  const [ratio, setRatio] = useState(ID_CARD_RATIO);

  // object-contain letterbox geometry inside the ID_CARD_RATIO container so
  // portrait or unrotated photos stay fully visible without clipping.
  const widerThanContainer = ratio > ID_CARD_RATIO;
  const displayWidth = widerThanContainer ? 1 : ratio / ID_CARD_RATIO;
  const displayHeight = widerThanContainer ? ID_CARD_RATIO / ratio : 1;
  const padX = (1 - displayWidth) / 2;
  const padY = (1 - displayHeight) / 2;

  const toScreen = (point: Point) => ({
    x: padX + point.x * displayWidth,
    y: padY + point.y * displayHeight,
  });

  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (activeCorner.current === undefined) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width;
    const py = (event.clientY - rect.top) / rect.height;
    const point = {
      x: Math.max(0, Math.min(1, (px - padX) / displayWidth)),
      y: Math.max(0, Math.min(1, (py - padY) / displayHeight)),
    };
    onChange(
      corners.map((corner, index) => (index === activeCorner.current ? point : corner)) as Corners,
    );
  };

  const visibleCorners = corners.map(toScreen);

  return (
    <div
      className="relative aspect-[85.6/53.98] w-full touch-none overflow-hidden rounded-xl bg-neutral-900"
      onPointerMove={move}
      onPointerUp={() => {
        activeCorner.current = undefined;
      }}
      onPointerCancel={() => {
        activeCorner.current = undefined;
      }}
    >
      <img
        src={preview}
        alt="Căn cước cần cắt"
        className="h-full w-full object-contain"
        draggable={false}
        onLoad={(event) => {
          const { naturalWidth, naturalHeight } = event.currentTarget;
          if (naturalWidth && naturalHeight) setRatio(naturalWidth / naturalHeight);
        }}
      />
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
      >
        <path
          fill="rgba(0,0,0,.45)"
          fillRule="evenodd"
          d={`M0 0H100V100H0ZM${visibleCorners.map((point) => `${point.x * 100} ${point.y * 100}`).join('L')}Z`}
        />
        <polygon
          points={visibleCorners.map((point) => `${point.x * 100},${point.y * 100}`).join(' ')}
          fill="none"
          stroke="white"
          strokeWidth="1"
        />
        {visibleCorners.map((point, index) => (
          <circle
            key={index}
            cx={point.x * 100}
            cy={point.y * 100}
            r="3"
            fill="#7c3aed"
            stroke="white"
            strokeWidth="1"
            className="cursor-grab active:cursor-grabbing"
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              activeCorner.current = index;
            }}
          />
        ))}
      </svg>
    </div>
  );
}

function QrCamera({
  onResult,
  onClose,
}: {
  onResult: (data: IdCardData) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream>();
  const [error, setError] = useState('');
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tickCount = 0;

    const stopTracks = () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = undefined;
    };

    const scanFrame = async () => {
      if (!active) return;
      const video = videoRef.current;
      if (video && video.videoWidth > 0 && video.videoHeight > 0) {
        const minSide = Math.min(video.videoWidth, video.videoHeight);
        const useCenterCrop = tickCount % 3 !== 2;
        tickCount += 1;

        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (context) {
          if (useCenterCrop) {
            const cropSide = Math.round(minSide * 0.72);
            const sx = Math.round((video.videoWidth - cropSide) / 2);
            const sy = Math.round((video.videoHeight - cropSide) / 2);
            const target = Math.min(800, cropSide);
            canvas.width = target;
            canvas.height = target;
            context.drawImage(video, sx, sy, cropSide, cropSide, 0, 0, target, target);
          } else {
            const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
            canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
            canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
          }

          const raw = await decodeQrFromCanvas(canvas, { fast: true });
          const data = raw ? parseVietnameseIdQr(raw) : null;
          if (data && active) {
            active = false;
            stopTracks();
            onResult(data);
            onClose();
            return;
          }
        }
      }

      if (active) {
        timer = setTimeout(() => {
          void scanFrame();
        }, 300);
      }
    };

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Trình duyệt không hỗ trợ mở camera.');
      return undefined;
    }

    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      })
      .then((stream) => {
        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        setPermissionDenied(false);
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          void video.play().catch(() => undefined);
        }
        timer = setTimeout(() => {
          void scanFrame();
        }, 300);
      })
      .catch(async (caught: unknown) => {
        if (!active) return;
        const deniedByError = isCameraPermissionDeniedError(caught);
        const permState = deniedByError ? 'denied' : await queryWebPermissionState('camera');
        const denied = deniedByError || permState === 'denied';
        if (!active) return;
        setPermissionDenied(denied);
        setError(
          denied
            ? 'Quyền camera đang bị từ chối. Hãy bật quyền Camera rồi thử lại.'
            : 'Không mở được camera. Vui lòng kiểm tra quyền truy cập camera.',
        );
      });

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      stopTracks();
    };
  }, [attempt, onClose, onResult]);

  const retryCamera = () => {
    setError('');
    setPermissionDenied(false);
    setAttempt((value) => value + 1);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Quét mã QR bằng camera"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-card shadow-card-hover">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <span className="text-sm font-semibold text-ink">Quét QR CCCD</span>
          <button
            type="button"
            aria-label="Đóng camera"
            onClick={onClose}
            className="inline-flex size-8 items-center justify-center rounded-lg text-ink-muted hover:bg-canvas hover:text-ink"
          >
            <X className="size-4" />
          </button>
        </div>

        {error ? (
          <div className="space-y-3 p-4">
            {permissionDenied && isIosWebEnvironment() ? (
              <IosPermissionGuideCard permission="camera" variant="light" onRetry={retryCamera} />
            ) : (
              <>
                <p className="text-sm text-red-600">{error}</p>
                <Button type="button" size="sm" variant="secondary" onClick={retryCamera}>
                  <RefreshCw className="size-3.5" /> Thử lại
                </Button>
              </>
            )}
          </div>
        ) : (
          <div className="relative aspect-square w-full overflow-hidden bg-black">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-cover"
            />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="relative h-[68%] w-[68%] rounded-xl border-2 border-white/85 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]">
                <span className="absolute -left-0.5 -top-0.5 h-6 w-6 rounded-tl-md border-l-4 border-t-4 border-purple-500" />
                <span className="absolute -right-0.5 -top-0.5 h-6 w-6 rounded-tr-md border-r-4 border-t-4 border-purple-500" />
                <span className="absolute -bottom-0.5 -left-0.5 h-6 w-6 rounded-bl-md border-b-4 border-l-4 border-purple-500" />
                <span className="absolute -bottom-0.5 -right-0.5 h-6 w-6 rounded-br-md border-b-4 border-r-4 border-purple-500" />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function IdCardQrCapture({
  onData,
  onFiles,
  initialImages,
}: {
  onData: (data: IdCardData) => void;
  onFiles: (files: PreparedIdentityFiles) => void;
  initialImages?: { front?: string; back?: string };
}) {
  const [front, setFront] = useState<File>();
  const [back, setBack] = useState<File>();
  const [frontCorners, setFrontCorners] = useState<Corners>(DEFAULT_CORNERS);
  const [backCorners, setBackCorners] = useState<Corners>(DEFAULT_CORNERS);
  const [confirmedFront, setConfirmedFront] = useState<File>();
  const [confirmedBack, setConfirmedBack] = useState<File>();
  const [processing, setProcessing] = useState<'front' | 'back'>();
  const [rotatingSide, setRotatingSide] = useState<'front' | 'back'>();
  const [cameraOpen, setCameraOpen] = useState(false);
  const [qrScanFile, setQrScanFile] = useState<File | null>(null);
  const [message, setMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [editingSide, setEditingSide] = useState<'front' | 'back'>();
  const [viewingImage, setViewingImage] = useState<string>();

  const frontPreview = usePreview(front);
  const backPreview = usePreview(back);
  const confirmedFrontPreview = usePreview(confirmedFront);
  const confirmedBackPreview = usePreview(confirmedBack);

  // Selected or rotated CCCD front/back images are immediately ready for upload;
  // perspective-corrected versions take precedence when confirmed.
  // qrScanFile is strictly client-only and NEVER enters prepare().
  useEffect(() => {
    onFiles({
      prepare: async () => ({
        front: confirmedFront ?? front,
        back: confirmedBack ?? back,
      }),
    });
  }, [back, confirmedBack, confirmedFront, front, onFiles]);

  const handleSelectCardFile = async (
    side: 'front' | 'back',
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const rawFile = event.target.files?.[0];
    event.target.value = '';
    if (!rawFile) return;

    setErrorMessage('');
    try {
      const prepared = await prepareSelectedImageFile(rawFile);
      if (side === 'front') {
        setFront(prepared);
        setFrontCorners(DEFAULT_CORNERS);
        setConfirmedFront(undefined);
      } else {
        setBack(prepared);
        setBackCorners(DEFAULT_CORNERS);
        setConfirmedBack(undefined);
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không thể đọc tệp ảnh đã chọn.');
    }
  };

  const handleSelectQrImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const rawFile = event.target.files?.[0];
    event.target.value = '';
    if (!rawFile) return;

    setErrorMessage('');
    setMessage('');
    try {
      const prepared = await prepareSelectedImageFile(rawFile);
      setQrScanFile(prepared);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không thể đọc ảnh QR đã chọn.');
    }
  };

  const handleRotateSide = async (side: 'front' | 'back', direction: -90 | 90) => {
    const activeFile = side === 'front' ? (confirmedFront ?? front) : (confirmedBack ?? back);
    if (!activeFile || rotatingSide) return;

    setRotatingSide(side);
    setErrorMessage('');
    try {
      const rotated = await rotateImageFile(activeFile, direction);
      if (side === 'front') {
        setFront(rotated);
        setConfirmedFront(undefined);
        setFrontCorners(DEFAULT_CORNERS);
      } else {
        setBack(rotated);
        setConfirmedBack(undefined);
        setBackCorners(DEFAULT_CORNERS);
      }
    } catch {
      setErrorMessage('Không thể xoay ảnh. Vui lòng thử lại.');
    } finally {
      setRotatingSide(undefined);
    }
  };

  const confirmFront = async () => {
    if (!front) return;
    setProcessing('front');
    setErrorMessage('');
    try {
      const corrected = await cropFile(front, frontCorners);
      setConfirmedFront(corrected);
      const raw = await decodeQrFromFile(corrected);
      const data = raw ? parseVietnameseIdQr(raw) : null;
      if (data) {
        onData(data);
        setMessage('Đã điền dữ liệu từ QR.');
      }
    } catch {
      setErrorMessage('Không thể căn chỉnh ảnh mặt trước.');
    } finally {
      setProcessing(undefined);
      setEditingSide(undefined);
    }
  };

  const confirmBack = async () => {
    if (!back) return;
    setProcessing('back');
    setErrorMessage('');
    try {
      setConfirmedBack(await cropFile(back, backCorners));
    } catch {
      setErrorMessage('Không thể căn chỉnh ảnh mặt sau.');
    } finally {
      setProcessing(undefined);
      setEditingSide(undefined);
    }
  };

  const changeFrontCorners = (corners: Corners) => {
    setFrontCorners(corners);
    setConfirmedFront(undefined);
  };

  const changeBackCorners = (corners: Corners) => {
    setBackCorners(corners);
    setConfirmedBack(undefined);
  };

  const clearFront = () => {
    setFront(undefined);
    setFrontCorners(DEFAULT_CORNERS);
    setConfirmedFront(undefined);
  };

  const clearBack = () => {
    setBack(undefined);
    setBackCorners(DEFAULT_CORNERS);
    setConfirmedBack(undefined);
  };

  const editingPreview = editingSide === 'front' ? frontPreview : backPreview;

  return (
    <section className="space-y-3 rounded-xl border border-purple-200 bg-purple-50/40 p-3">
      <div className="flex items-center gap-2 text-sm font-semibold text-ink">
        <span className="rounded-lg bg-purple-100 p-1.5 text-purple-700">
          <CreditCard className="size-4" />
        </span>
        <h3>CCCD & Quét QR</h3>
      </div>

      {/* Always-visible QR scan actions (client-only decode, never uploaded) */}
      <div className="rounded-lg border border-purple-200/80 bg-card p-2.5">
        <p className="text-xs font-medium text-ink">Quét QR điền nhanh</p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="h-9 w-full justify-center gap-1.5 overflow-hidden px-2 text-xs"
            onClick={() => {
              setErrorMessage('');
              setCameraOpen(true);
            }}
          >
            <ScanLine className="size-3.5 shrink-0" />
            <span>Quét QR</span>
          </Button>
          <label className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-purple-200 bg-purple-50/60 px-2 text-xs font-medium text-purple-700 transition-colors hover:bg-purple-100">
            <QrCode className="size-3.5 shrink-0" />
            <span>Chọn ảnh quét QR</span>
            <input
              data-testid="qr-image-input"
              className="hidden"
              type="file"
              accept="image/*"
              onChange={(event) => void handleSelectQrImage(event)}
            />
          </label>
        </div>
        {message && (
          <p className="mt-2 text-xs font-medium text-emerald-700" role="status">
            {message}
          </p>
        )}
        {errorMessage && (
          <p className="mt-2 text-xs text-red-600" role="alert">
            {errorMessage}
          </p>
        )}
      </div>

      {/* Identity card front/back upload cards in standard 85.6:53.98 ratio */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
        <CardInput
          side="front"
          label="Mặt trước"
          preview={frontPreview}
          confirmedPreview={confirmedFrontPreview}
          savedPreview={initialImages?.front}
          hasLocalFile={Boolean(front || confirmedFront)}
          rotating={rotatingSide === 'front'}
          onChange={(event) => void handleSelectCardFile('front', event)}
          onView={setViewingImage}
          onRotateLeft={() => void handleRotateSide('front', -90)}
          onRotateRight={() => void handleRotateSide('front', 90)}
          onEdit={() => setEditingSide('front')}
          onRemove={clearFront}
        />
        <CardInput
          side="back"
          label="Mặt sau"
          preview={backPreview}
          confirmedPreview={confirmedBackPreview}
          savedPreview={initialImages?.back}
          hasLocalFile={Boolean(back || confirmedBack)}
          rotating={rotatingSide === 'back'}
          onChange={(event) => void handleSelectCardFile('back', event)}
          onView={setViewingImage}
          onRotateLeft={() => void handleRotateSide('back', -90)}
          onRotateRight={() => void handleRotateSide('back', 90)}
          onEdit={() => setEditingSide('back')}
          onRemove={clearBack}
        />
      </div>

      {/* 4-corner perspective alignment modal */}
      {editingSide && editingPreview && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Căn chỉnh ảnh căn cước"
        >
          <div className="w-full max-w-2xl rounded-2xl bg-card p-4 shadow-card-hover">
            <div className="mb-3 flex items-center justify-between">
              <p className="font-semibold text-ink">
                Căn chỉnh ảnh {editingSide === 'front' ? 'mặt trước' : 'mặt sau'}
              </p>
              <button
                type="button"
                aria-label="Đóng"
                onClick={() => setEditingSide(undefined)}
                className="inline-flex size-8 items-center justify-center rounded-lg text-ink-muted hover:bg-canvas hover:text-ink"
              >
                <X className="size-4" />
              </button>
            </div>

            {editingSide === 'front' ? (
              <CropFrame
                preview={editingPreview}
                corners={frontCorners}
                onChange={changeFrontCorners}
              />
            ) : (
              <CropFrame
                preview={editingPreview}
                corners={backCorners}
                onChange={changeBackCorners}
              />
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={Boolean(rotatingSide)}
                  onClick={() => void handleRotateSide(editingSide, -90)}
                >
                  <RotateCcw className="size-4" /> Xoay trái 90°
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={Boolean(rotatingSide)}
                  onClick={() => void handleRotateSide(editingSide, 90)}
                >
                  <RotateCw className="size-4" /> Xoay phải 90°
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="secondary" onClick={() => setEditingSide(undefined)}>
                  Để sau
                </Button>
                <Button
                  type="button"
                  disabled={Boolean(processing)}
                  onClick={() => void (editingSide === 'front' ? confirmFront() : confirmBack())}
                >
                  {processing ? 'Đang xử lý…' : 'Xác nhận ảnh'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox preview */}
      {viewingImage && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Ảnh căn cước"
          onClick={() => setViewingImage(undefined)}
        >
          <button
            type="button"
            aria-label="Đóng ảnh"
            className="absolute right-5 top-5 rounded-full bg-white/15 p-2 text-white hover:bg-white/25"
            onClick={() => setViewingImage(undefined)}
          >
            <X className="size-5" />
          </button>
          <img
            src={viewingImage}
            alt="Ảnh căn cước phóng to"
            className="max-h-[90vh] max-w-[95vw] rounded-lg object-contain"
            onClick={(event) => event.stopPropagation()}
          />
        </div>
      )}

      {/* Live camera QR scanner */}
      {cameraOpen && (
        <QrCamera
          onResult={(data) => {
            onData(data);
            setMessage('Đã điền dữ liệu từ QR.');
            setErrorMessage('');
          }}
          onClose={() => setCameraOpen(false)}
        />
      )}

      {/* Client-only QR image crop/pan/zoom/rotate dialog */}
      <QrCropDialog
        file={qrScanFile}
        onClose={() => setQrScanFile(null)}
        onDecoded={(data) => {
          onData(data);
          setMessage('Đã điền dữ liệu từ QR.');
          setErrorMessage('');
        }}
      />
    </section>
  );
}

function CardInput({
  side,
  label,
  preview,
  confirmedPreview,
  savedPreview,
  hasLocalFile,
  rotating,
  onChange,
  onView,
  onRotateLeft,
  onRotateRight,
  onEdit,
  onRemove,
}: {
  side: 'front' | 'back';
  label: string;
  preview?: string;
  confirmedPreview?: string;
  savedPreview?: string;
  hasLocalFile: boolean;
  rotating: boolean;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onView: (url: string) => void;
  onRotateLeft: () => void;
  onRotateRight: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const image = confirmedPreview ?? preview ?? savedPreview;

  return (
    <div
      data-testid={`id-card-${side}`}
      className="space-y-2 rounded-lg border border-purple-200/80 bg-card p-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-ink">{label}</span>
        {hasLocalFile && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Bỏ ảnh ${label}`}
            className="size-6 text-ink-muted hover:text-red-600"
            onClick={onRemove}
          >
            <X className="size-3.5" />
          </Button>
        )}
      </div>

      <div
        data-testid={`id-card-preview-${side}`}
        className="flex aspect-[85.6/53.98] w-full items-center justify-center overflow-hidden rounded-lg border border-dashed border-purple-300 bg-canvas/70"
      >
        {image ? (
          <button
            type="button"
            onClick={() => onView(image)}
            aria-label={`Xem lớn ${label}`}
            className="h-full w-full"
          >
            <img src={image} alt={label} className="h-full w-full object-contain" />
          </button>
        ) : (
          <div className="flex flex-col items-center justify-center gap-1 text-purple-400">
            <ImageUp className="size-6" />
            <span className="text-[11px] text-ink-muted">Chưa có ảnh</span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <label className="inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg border border-border bg-canvas px-2 text-xs font-medium text-ink transition-colors hover:bg-purple-50 hover:text-purple-700">
          <Camera className="size-3.5 shrink-0" />
          <span>Chụp ảnh</span>
          <input
            data-testid={`id-card-capture-${side}`}
            className="hidden"
            type="file"
            accept="image/*"
            capture="environment"
            onChange={onChange}
          />
        </label>
        <label className="inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg border border-purple-200 bg-purple-50/60 px-2 text-xs font-medium text-purple-700 transition-colors hover:bg-purple-100">
          <Upload className="size-3.5 shrink-0" />
          <span>Tải ảnh</span>
          <input
            data-testid={`id-card-upload-${side}`}
            className="hidden"
            type="file"
            accept="image/*"
            onChange={onChange}
          />
        </label>
      </div>

      {hasLocalFile && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={rotating}
            aria-label={`Xoay trái 90° ${label}`}
            className="h-7 flex-1 px-2 text-[11px]"
            onClick={onRotateLeft}
          >
            <RotateCcw className="size-3" />
            <span>Xoay trái</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={rotating}
            aria-label={`Xoay phải 90° ${label}`}
            className="h-7 flex-1 px-2 text-[11px]"
            onClick={onRotateRight}
          >
            <RotateCw className="size-3" />
            <span>Xoay phải</span>
          </Button>
          {preview && !confirmedPreview && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-[11px] text-purple-700 hover:bg-purple-50"
              onClick={onEdit}
            >
              <Crop className="size-3" />
              <span>Căn chỉnh</span>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
