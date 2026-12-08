'use client';

/* eslint-disable @next/next/no-img-element -- local object URLs are needed for client-only canvas QR decoding. */

import { PointerEvent, WheelEvent, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, RotateCw, ScanLine, ZoomIn, ZoomOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { decodeQrFromCanvas, parseVietnameseIdQr, type IdCardData } from './qr-decode';

const PREVIEW_SIZE = 280;
const CROP_BOX_SIZE = 200;
const OUTPUT_SIZE = 800;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 6;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

interface QrCropDialogProps {
  file: File | null;
  onClose: () => void;
  onDecoded: (data: IdCardData) => void;
}

export function QrCropDialog({ file, onClose, onDecoded }: QrCropDialogProps) {
  const imageRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<{
    pointerX: number;
    pointerY: number;
    offsetX: number;
    offsetY: number;
  }>();
  const [sourceUrl, setSourceUrl] = useState<string>();
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setDimensions({ width: 0, height: 0 });
    setZoom(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
    setError('');
    if (!file) {
      setSourceUrl(undefined);
      return;
    }
    const nextUrl = URL.createObjectURL(file);
    setSourceUrl(nextUrl);
    return () => {
      URL.revokeObjectURL(nextUrl);
    };
  }, [file]);

  const effectiveWidth = rotation % 180 === 0 ? dimensions.width : dimensions.height;
  const effectiveHeight = rotation % 180 === 0 ? dimensions.height : dimensions.width;

  const baseScale = useMemo(() => {
    if (!effectiveWidth || !effectiveHeight) return 1;
    return Math.min(PREVIEW_SIZE / effectiveWidth, PREVIEW_SIZE / effectiveHeight);
  }, [effectiveHeight, effectiveWidth]);

  const renderedWidth = dimensions.width * baseScale * zoom;
  const renderedHeight = dimensions.height * baseScale * zoom;
  const effectiveRenderedWidth = effectiveWidth * baseScale * zoom;
  const effectiveRenderedHeight = effectiveHeight * baseScale * zoom;

  const maxOffsetX = Math.max(PREVIEW_SIZE / 2, effectiveRenderedWidth / 2);
  const maxOffsetY = Math.max(PREVIEW_SIZE / 2, effectiveRenderedHeight / 2);

  useEffect(() => {
    setOffset((current) => ({
      x: clamp(current.x, -maxOffsetX, maxOffsetX),
      y: clamp(current.y, -maxOffsetY, maxOffsetY),
    }));
  }, [maxOffsetX, maxOffsetY]);

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    setOffset({
      x: clamp(
        dragRef.current.offsetX + event.clientX - dragRef.current.pointerX,
        -maxOffsetX,
        maxOffsetX,
      ),
      y: clamp(
        dragRef.current.offsetY + event.clientY - dragRef.current.pointerY,
        -maxOffsetY,
        maxOffsetY,
      ),
    });
  };

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    const delta = event.deltaY < 0 ? 0.15 : -0.15;
    setZoom((current) => clamp(Number((current + delta).toFixed(2)), MIN_ZOOM, MAX_ZOOM));
  };

  const rotateBy = (delta: -90 | 90) => {
    setRotation((current) => ((current + delta + 360) % 360) as 0 | 90 | 180 | 270);
    setError('');
  };

  const renderFramedCanvas = (
    image: HTMLImageElement,
    frameSize: number,
    outputSize: number,
  ): HTMLCanvasElement | null => {
    const canvas = document.createElement('canvas');
    canvas.width = outputSize;
    canvas.height = outputSize;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;

    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, outputSize, outputSize);
    context.save();
    const outputScale = outputSize / frameSize;
    context.translate(
      outputSize / 2 + offset.x * outputScale,
      outputSize / 2 + offset.y * outputScale,
    );
    context.rotate((rotation * Math.PI) / 180);
    const drawWidth = renderedWidth * outputScale;
    const drawHeight = renderedHeight * outputScale;
    context.drawImage(image, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
    context.restore();
    return canvas;
  };

  const renderFullRotatedCanvas = (image: HTMLImageElement): HTMLCanvasElement | null => {
    const longest = Math.max(effectiveWidth, effectiveHeight, 1);
    const scale = Math.min(1, 1600 / longest);
    const outW = Math.max(1, Math.round(effectiveWidth * scale));
    const outH = Math.max(1, Math.round(effectiveHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;

    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, outW, outH);
    context.save();
    context.translate(outW / 2, outH / 2);
    context.rotate((rotation * Math.PI) / 180);
    context.drawImage(
      image,
      (-dimensions.width * scale) / 2,
      (-dimensions.height * scale) / 2,
      dimensions.width * scale,
      dimensions.height * scale,
    );
    context.restore();
    return canvas;
  };

  const handleScan = async () => {
    const image = imageRef.current;
    if (!image || !dimensions.width || !dimensions.height) return;
    setScanning(true);
    setError('');

    try {
      // 1. Decode exact framed QR aiming square first.
      const croppedCanvas = renderFramedCanvas(image, CROP_BOX_SIZE, OUTPUT_SIZE);
      let raw = croppedCanvas ? await decodeQrFromCanvas(croppedCanvas) : null;

      // 2. Fallback to the wider square viewport if the QR slightly extends past the box.
      if (!raw) {
        const viewportCanvas = renderFramedCanvas(image, PREVIEW_SIZE, 900);
        raw = viewportCanvas ? await decodeQrFromCanvas(viewportCanvas) : null;
      }

      // 3. Final fallback to the full rotated source image.
      if (!raw) {
        const fullCanvas = renderFullRotatedCanvas(image);
        raw = fullCanvas ? await decodeQrFromCanvas(fullCanvas) : null;
      }

      if (!raw) {
        setError('Chưa nhận diện được mã QR. Hãy phóng to, xoay hoặc đưa ô QR vào giữa khung.');
        return;
      }

      const parsed = parseVietnameseIdQr(raw);
      if (!parsed) {
        setError('Mã QR này không đúng định dạng CCCD Việt Nam.');
        return;
      }

      onDecoded(parsed);
      onClose();
    } catch {
      setError('Không thể giải mã ảnh QR. Vui lòng thử căn lại khung hoặc chọn ảnh rõ hơn.');
    } finally {
      setScanning(false);
    }
  };

  const inset = (PREVIEW_SIZE - CROP_BOX_SIZE) / 2;

  return (
    <Dialog
      open={Boolean(file)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-md p-4 sm:p-6">
        <DialogTitle>Căn vùng QR</DialogTitle>
        <DialogDescription className="sr-only">
          Kéo, phóng to và xoay để đưa ô mã QR CCCD vào giữa khung ngắm rồi bấm Quét QR.
        </DialogDescription>

        <div className="mt-4 space-y-4">
          <div
            data-testid="qr-crop-viewport"
            className="relative mx-auto touch-none select-none overflow-hidden rounded-2xl bg-neutral-900 cursor-grab active:cursor-grabbing"
            style={{ width: PREVIEW_SIZE, height: PREVIEW_SIZE }}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              dragRef.current = {
                pointerX: event.clientX,
                pointerY: event.clientY,
                offsetX: offset.x,
                offsetY: offset.y,
              };
            }}
            onPointerMove={handlePointerMove}
            onPointerUp={() => {
              dragRef.current = undefined;
            }}
            onPointerCancel={() => {
              dragRef.current = undefined;
            }}
            onWheel={handleWheel}
          >
            {sourceUrl && (
              <img
                ref={imageRef}
                src={sourceUrl}
                alt="Ảnh chứa mã QR CCCD"
                draggable={false}
                onLoad={(event) => {
                  const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
                  setDimensions({ width, height });
                }}
                className="pointer-events-none absolute max-w-none select-none"
                style={{
                  width: renderedWidth || PREVIEW_SIZE,
                  height: renderedHeight || PREVIEW_SIZE,
                  left: `calc(50% + ${offset.x}px)`,
                  top: `calc(50% + ${offset.y}px)`,
                  transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
                }}
              />
            )}

            {/* Dimmed perimeter leaving the centered square aiming box clear */}
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                boxShadow: `inset 0 0 0 ${inset}px rgba(0, 0, 0, 0.52)`,
              }}
            />

            {/* Aiming square frame with corner guides */}
            <div
              className="pointer-events-none absolute border-2 border-white/90"
              style={{
                left: inset,
                top: inset,
                width: CROP_BOX_SIZE,
                height: CROP_BOX_SIZE,
              }}
            >
              <span className="absolute -left-0.5 -top-0.5 h-5 w-5 border-l-4 border-t-4 border-purple-500" />
              <span className="absolute -right-0.5 -top-0.5 h-5 w-5 border-r-4 border-t-4 border-purple-500" />
              <span className="absolute -bottom-0.5 -left-0.5 h-5 w-5 border-b-4 border-l-4 border-purple-500" />
              <span className="absolute -bottom-0.5 -right-0.5 h-5 w-5 border-b-4 border-r-4 border-purple-500" />
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="icon"
                aria-label="Thu nhỏ"
                className="size-8 shrink-0"
                onClick={() =>
                  setZoom((current) =>
                    clamp(Number((current - 0.25).toFixed(2)), MIN_ZOOM, MAX_ZOOM),
                  )
                }
              >
                <ZoomOut className="size-4" />
              </Button>
              <input
                type="range"
                aria-label="Phóng to vùng QR"
                min={MIN_ZOOM}
                max={MAX_ZOOM}
                step={0.05}
                value={zoom}
                onChange={(event) => setZoom(Number(event.target.value))}
                className="w-full accent-purple-700"
              />
              <Button
                type="button"
                variant="secondary"
                size="icon"
                aria-label="Phóng to"
                className="size-8 shrink-0"
                onClick={() =>
                  setZoom((current) =>
                    clamp(Number((current + 0.25).toFixed(2)), MIN_ZOOM, MAX_ZOOM),
                  )
                }
              >
                <ZoomIn className="size-4" />
              </Button>
              <span className="w-11 shrink-0 text-right text-xs font-medium tabular-nums text-ink-muted">
                {Math.round(zoom * 100)}%
              </span>
            </div>

            <div className="flex items-center justify-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => rotateBy(-90)}>
                <RotateCcw className="size-4" /> Xoay trái 90°
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => rotateBy(90)}>
                <RotateCw className="size-4" /> Xoay phải 90°
              </Button>
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Hủy
            </Button>
            <Button
              type="button"
              disabled={scanning || !dimensions.width}
              onClick={() => void handleScan()}
            >
              <ScanLine className="size-4" />
              {scanning ? 'Đang quét…' : 'Quét QR'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
