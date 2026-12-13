'use client';

import { useMemo } from 'react';
import {
  BarcodeFormat,
  EncodeHintType,
  QRCodeDecoderErrorCorrectionLevel,
  QRCodeWriter,
} from '@zxing/library';

interface QrMatrixSvgProps {
  value: string;
  size?: number;
  label: string;
  className?: string;
}

interface QrPathData {
  dimension: number;
  path: string;
}

function buildQrPathData(value: string): QrPathData | null {
  const cleaned = value.trim();
  if (!cleaned) return null;

  try {
    const writer = new QRCodeWriter();
    const hints = new Map<EncodeHintType, unknown>([
      [EncodeHintType.ERROR_CORRECTION, QRCodeDecoderErrorCorrectionLevel.M],
      [EncodeHintType.MARGIN, 1],
    ]);
    const matrix = writer.encode(cleaned, BarcodeFormat.QR_CODE, 0, 0, hints);
    const width = matrix.getWidth();
    const height = matrix.getHeight();
    const segments: string[] = [];

    for (let y = 0; y < height; y += 1) {
      let runStart = -1;
      for (let x = 0; x <= width; x += 1) {
        const isDark = x < width && matrix.get(x, y);
        if (isDark && runStart === -1) {
          runStart = x;
        } else if (!isDark && runStart !== -1) {
          segments.push(`M${runStart} ${y}h${x - runStart}v1h-${x - runStart}z`);
          runStart = -1;
        }
      }
    }

    return {
      dimension: Math.max(width, height),
      path: segments.join(''),
    };
  } catch {
    return null;
  }
}

export function QrMatrixSvg({ value, size = 148, label, className = '' }: QrMatrixSvgProps) {
  const qr = useMemo(() => buildQrPathData(value), [value]);

  if (!qr) {
    return (
      <div
        role="img"
        aria-label={label}
        style={{ width: size, height: size }}
        className={`flex items-center justify-center rounded-xl bg-canvas text-xs text-ink-muted ${className}`}
      >
        Chưa có mã QR
      </div>
    );
  }

  return (
    <div
      className={`inline-flex shrink-0 items-center justify-center rounded-xl bg-white p-2 ring-1 ring-border ${className}`}
    >
      <svg
        role="img"
        aria-label={label}
        width={size}
        height={size}
        viewBox={`0 0 ${qr.dimension} ${qr.dimension}`}
        shapeRendering="crispEdges"
        className="block"
      >
        <title>{label}</title>
        <rect width={qr.dimension} height={qr.dimension} fill="#FFFFFF" />
        <path d={qr.path} fill="#1D1D1F" />
      </svg>
    </div>
  );
}
