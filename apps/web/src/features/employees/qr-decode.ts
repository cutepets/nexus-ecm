'use client';

import jsQR from 'jsqr';
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} from '@zxing/library';
import { compressImageToFile, isImageFile } from '@/lib/image-upload';

export type IdCardData = {
  identityCode?: string;
  fullName?: string;
  dateOfBirth?: string;
  gender?: 'MALE' | 'FEMALE';
  address?: string;
};

type BarcodeDetectorResult = { rawValue?: string };
type BarcodeDetectorInstance = {
  detect: (source: CanvasImageSource) => Promise<BarcodeDetectorResult[]>;
};
type BarcodeDetectorConstructor = new (options?: { formats?: string[] }) => BarcodeDetectorInstance;

const HEIC_PATTERN = /\.(heic|heif)$/i;

function isHeicFile(file: Pick<File, 'type' | 'name'>): boolean {
  const type = (file.type ?? '').toLowerCase();
  return type === 'image/heic' || type === 'image/heif' || HEIC_PATTERN.test(file.name ?? '');
}

function parseVietnameseDate(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (/^\d{8}$/.test(trimmed)) {
    const day = trimmed.slice(0, 2);
    const month = trimmed.slice(2, 4);
    const year = trimmed.slice(4, 8);
    return `${year}-${month}-${day}`;
  }
  if (/^\d{2}[\/-]\d{2}[\/-]\d{4}$/.test(trimmed)) {
    const [day, month, year] = trimmed.split(/[\/-]/);
    return `${year}-${month}-${day}`;
  }
  return undefined;
}

function parseVietnameseGender(raw?: string): 'MALE' | 'FEMALE' | undefined {
  if (!raw) return undefined;
  const normalized = raw
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (normalized === 'nam' || normalized === 'male') return 'MALE';
  if (normalized === 'nu' || normalized === 'female') return 'FEMALE';
  return undefined;
}

/**
 * Parse Vietnamese chip-based CCCD QR payload.
 * Standard 7-field pipe-separated format preserves empty slots (e.g. old CMND):
 * [0] CCCD | [1] Old CMND (may be empty) | [2] Full name | [3] DOB (ddMMyyyy)
 * | [4] Gender | [5] Permanent address | [6] Issue date (ddMMyyyy)
 */
export function parseVietnameseIdQr(value: string): IdCardData | null {
  const rawParts = value.split('|').map((part) => part.trim());

  const looksLikeStandardLayout =
    rawParts.length >= 6 &&
    /^\d{9,12}$/.test(rawParts[0]) &&
    !/^\d{8}$/.test(rawParts[2]) &&
    (rawParts[1] === '' ||
      /^\d{9}$/.test(rawParts[1]) ||
      parseVietnameseDate(rawParts[3]) !== undefined ||
      parseVietnameseGender(rawParts[4]) !== undefined);

  if (looksLikeStandardLayout) {
    const identityCode = rawParts[0];
    const fullName = rawParts[2] ? rawParts[2].toLocaleUpperCase('vi-VN') : undefined;
    const dateOfBirth = parseVietnameseDate(rawParts[3]);
    const gender = parseVietnameseGender(rawParts[4]);
    const address = rawParts[5] || undefined;
    if (fullName || dateOfBirth || gender || address) {
      return { identityCode, fullName, dateOfBirth, gender, address };
    }
  }

  // Fallback heuristic when payload does not have the standard 6-7 pipe fields.
  const parts = rawParts.filter(Boolean);
  const identityIndex = parts.findIndex((part) => /^\d{9,12}$/.test(part));
  if (identityIndex < 0) return null;

  const dateIndex = parts.findIndex(
    (part, index) => index > identityIndex && /^\d{2}[\/-]\d{2}[\/-]\d{4}$|^\d{8}$/.test(part),
  );
  const genderIndex = parts.findIndex(
    (part, index) => index > identityIndex && parseVietnameseGender(part) !== undefined,
  );
  const name = parts
    .slice(identityIndex + 1, dateIndex > identityIndex ? dateIndex : undefined)
    .find((part) => /[A-Za-zÀ-ỹ]/.test(part));
  const dateOfBirth = dateIndex >= 0 ? parseVietnameseDate(parts[dateIndex]) : undefined;
  const gender = genderIndex >= 0 ? parseVietnameseGender(parts[genderIndex]) : undefined;
  const addressStart =
    genderIndex >= 0 ? genderIndex + 1 : dateIndex >= 0 ? dateIndex + 1 : identityIndex + 1;
  const address = parts.slice(addressStart).find((part) => /[A-Za-zÀ-ỹ]/.test(part));

  return {
    identityCode: parts[identityIndex],
    fullName: name?.toLocaleUpperCase('vi-VN'),
    dateOfBirth,
    gender,
    address,
  };
}

export async function prepareSelectedImageFile(file: File): Promise<File> {
  if (!isImageFile(file)) {
    throw new Error('Vui lòng chọn tệp hình ảnh (JPEG, PNG, WebP...).');
  }
  if (isHeicFile(file)) {
    return compressImageToFile(file, { maxDimension: 2048, quality: 0.92 });
  }
  return file;
}

export async function loadImageElement(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`Không thể đọc ảnh "${file.name}".`));
      image.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function rotateImageFile(file: File, direction: -90 | 90): Promise<File> {
  let source: CanvasImageSource;
  let width: number;
  let height: number;
  let closeBitmap: (() => void) | undefined;

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      source = bitmap;
      width = bitmap.width;
      height = bitmap.height;
      closeBitmap = () => bitmap.close();
    } catch {
      const image = await loadImageElement(file);
      source = image;
      width = image.naturalWidth || image.width;
      height = image.naturalHeight || image.height;
    }
  } else {
    const image = await loadImageElement(file);
    source = image;
    width = image.naturalWidth || image.width;
    height = image.naturalHeight || image.height;
  }

  try {
    const canvas = document.createElement('canvas');
    canvas.width = height;
    canvas.height = width;
    const context = canvas.getContext('2d');
    if (!context) return file;

    const isPng = file.type === 'image/png';
    if (!isPng) {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }

    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate((direction * Math.PI) / 180);
    context.drawImage(source, -width / 2, -height / 2, width, height);

    const outputType = isPng ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outputType, isPng ? undefined : 0.92),
    );
    if (!blob) return file;

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'can-cuoc';
    const extension = isPng ? 'png' : 'jpg';
    return new File([blob], `${baseName}.${extension}`, {
      type: outputType,
      lastModified: Date.now(),
    });
  } finally {
    closeBitmap?.();
  }
}

async function detectWithBarcodeDetector(canvas: HTMLCanvasElement): Promise<string | null> {
  if (typeof window === 'undefined' || !('BarcodeDetector' in window)) return null;
  try {
    const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorConstructor })
      .BarcodeDetector;
    if (!Detector) return null;
    const detector = new Detector({ formats: ['qr_code'] });
    const barcodes = await detector.detect(canvas);
    const match = barcodes.find(
      (item) => typeof item.rawValue === 'string' && item.rawValue.trim(),
    );
    return match?.rawValue?.trim() ?? null;
  } catch {
    return null;
  }
}

function decodePixelsSync(data: Uint8ClampedArray, width: number, height: number): string | null {
  const direct = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' })?.data;
  if (direct) return direct;
  try {
    const reader = new MultiFormatReader();
    const hints = new Map<DecodeHintType, unknown>();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]);
    hints.set(DecodeHintType.TRY_HARDER, true);
    reader.setHints(hints);
    return reader
      .decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(data, width, height))))
      .getText();
  } catch {
    return null;
  }
}

function buildContrastGrayscalePixels(source: Uint8ClampedArray): Uint8ClampedArray {
  const length = source.length;
  const pixelCount = length / 4;
  const histogram = new Uint32Array(256);
  const gray = new Uint8Array(pixelCount);

  for (let i = 0, p = 0; i < length; i += 4, p += 1) {
    const lum = Math.round(source[i] * 0.299 + source[i + 1] * 0.587 + source[i + 2] * 0.114);
    gray[p] = lum;
    histogram[lum] += 1;
  }

  // Stretch between 2nd and 98th percentile to handle low-contrast or dim photos.
  const lowTarget = Math.floor(pixelCount * 0.02);
  const highTarget = Math.floor(pixelCount * 0.98);
  let cumulative = 0;
  let minVal = 0;
  let maxVal = 255;

  for (let v = 0; v < 256; v += 1) {
    cumulative += histogram[v];
    if (cumulative >= lowTarget) {
      minVal = v;
      break;
    }
  }
  cumulative = 0;
  for (let v = 0; v < 256; v += 1) {
    cumulative += histogram[v];
    if (cumulative >= highTarget) {
      maxVal = v;
      break;
    }
  }

  const span = Math.max(1, maxVal - minVal);
  const out = new Uint8ClampedArray(length);
  for (let i = 0, p = 0; i < length; i += 4, p += 1) {
    const stretched = Math.max(0, Math.min(255, Math.round(((gray[p] - minVal) * 255) / span)));
    out[i] = stretched;
    out[i + 1] = stretched;
    out[i + 2] = stretched;
    out[i + 3] = 255;
  }
  return out;
}

function buildBinarizedPixels(contrastRgba: Uint8ClampedArray): Uint8ClampedArray {
  const length = contrastRgba.length;
  let sum = 0;
  const pixelCount = length / 4;
  for (let i = 0; i < length; i += 4) sum += contrastRgba[i];
  const threshold = Math.round(sum / Math.max(1, pixelCount));

  const out = new Uint8ClampedArray(length);
  for (let i = 0; i < length; i += 4) {
    const value = contrastRgba[i] < threshold ? 0 : 255;
    out[i] = value;
    out[i + 1] = value;
    out[i + 2] = value;
    out[i + 3] = 255;
  }
  return out;
}

function createPaddedCanvas(
  source: CanvasImageSource,
  targetWidth: number,
  targetHeight: number,
  padding = 24,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth + padding * 2;
  canvas.height = targetHeight + padding * 2;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context) {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, padding, padding, targetWidth, targetHeight);
  }
  return canvas;
}

async function decodeSingleCanvas(
  canvas: HTMLCanvasElement,
  tryEnhanced: boolean,
): Promise<string | null> {
  const native = await detectWithBarcodeDetector(canvas);
  if (native) return native;

  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);

  const direct = decodePixelsSync(imageData.data, canvas.width, canvas.height);
  if (direct) return direct;

  if (!tryEnhanced) return null;

  const contrast = buildContrastGrayscalePixels(imageData.data);
  const contrastResult = decodePixelsSync(contrast, canvas.width, canvas.height);
  if (contrastResult) return contrastResult;

  const binarized = buildBinarizedPixels(contrast);
  return decodePixelsSync(binarized, canvas.width, canvas.height);
}

/**
 * Multi-engine QR decoder: BarcodeDetector -> jsQR -> @zxing/library,
 * with quiet-zone padding, grayscale contrast enhancement, and multi-scale fallback.
 */
export async function decodeQrFromCanvas(
  canvas: HTMLCanvasElement,
  options?: { fast?: boolean },
): Promise<string | null> {
  const fast = Boolean(options?.fast);
  const padded = createPaddedCanvas(canvas, canvas.width, canvas.height, 24);
  const firstPass = await decodeSingleCanvas(padded, true);
  if (firstPass || fast) return firstPass;

  const longest = Math.max(canvas.width, canvas.height, 1);
  const scales = [480, 960].filter((size) => Math.abs(size - longest) > 120);
  for (const targetSize of scales) {
    const ratio = targetSize / longest;
    const width = Math.max(1, Math.round(canvas.width * ratio));
    const height = Math.max(1, Math.round(canvas.height * ratio));
    const scaled = createPaddedCanvas(canvas, width, height, 20);
    const decoded = await decodeSingleCanvas(scaled, true);
    if (decoded) return decoded;
  }

  return null;
}

export async function decodeQrFromFile(file: File): Promise<string | null> {
  const image = await loadImageElement(file);
  const longest = Math.max(image.naturalWidth, image.naturalHeight, 1);
  const scale = Math.min(1, 1600 / longest);
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));

  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = width;
  fullCanvas.height = height;
  const fullContext = fullCanvas.getContext('2d', { willReadFrequently: true });
  if (fullContext) {
    fullContext.drawImage(image, 0, 0, width, height);
    const fullResult = await decodeQrFromCanvas(fullCanvas);
    if (fullResult) return fullResult;
  }

  // Fallback focused regions around the standard upper-right QR zone on Vietnamese ID cards.
  const regions = [
    [0.5, 0, 0.5, 0.6],
    [0.58, 0.08, 0.42, 0.5],
    [0.64, 0.15, 0.32, 0.38],
  ] as const;

  for (const [left, top, regionWidth, regionHeight] of regions) {
    const sx = Math.round(image.naturalWidth * left);
    const sy = Math.round(image.naturalHeight * top);
    const sw = Math.max(1, Math.round(image.naturalWidth * regionWidth));
    const sh = Math.max(1, Math.round(image.naturalHeight * regionHeight));
    const regionCanvas = document.createElement('canvas');
    regionCanvas.width = sw;
    regionCanvas.height = sh;
    const regionContext = regionCanvas.getContext('2d', { willReadFrequently: true });
    if (!regionContext) continue;
    regionContext.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
    const decoded = await decodeQrFromCanvas(regionCanvas);
    if (decoded) return decoded;
  }

  return null;
}
