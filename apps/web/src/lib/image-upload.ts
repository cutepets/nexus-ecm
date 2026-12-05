"use client";

export interface CompressImageOptions {
  maxDimension?: number;
  quality?: number;
  maxDataUrlBytes?: number;
}

const DEFAULT_MAX_DIMENSION = 1600;
const DEFAULT_QUALITY = 0.8;
const DEFAULT_MAX_DATA_URL_BYTES = 750_000;
const IMAGE_EXTENSION_PATTERN = /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i;
const HEIC_PATTERN = /\.(heic|heif)$/i;

export function isImageFile(file: Pick<File, "type" | "name">): boolean {
  if (file.type?.startsWith("image/")) return true;
  if (!file.type && IMAGE_EXTENSION_PATTERN.test(file.name ?? "")) return true;
  return false;
}

function isHeicFile(file: Pick<File, "type" | "name">): boolean {
  const type = (file.type ?? "").toLowerCase();
  return type === "image/heic" || type === "image/heif" || HEIC_PATTERN.test(file.name ?? "");
}

function buildDecodeError(file: Pick<File, "type" | "name">): Error {
  if (isHeicFile(file)) {
    return new Error(
      `Trình duyệt không giải mã được ảnh HEIC/HEIF (${file.name}). Hãy chọn ảnh JPEG/PNG hoặc bật định dạng Tương thích nhất trên iPhone.`,
    );
  }
  return new Error(`Không thể đọc ảnh "${file.name}". Vui lòng chọn tệp ảnh hợp lệ.`);
}

async function renderSourceToCanvas(
  source: CanvasImageSource,
  rawWidth: number,
  rawHeight: number,
  maxDimension: number,
): Promise<HTMLCanvasElement> {
  const longestSide = Math.max(rawWidth, rawHeight, 1);
  const scale = Math.min(1, maxDimension / longestSide);
  const width = Math.max(1, Math.round(rawWidth * scale));
  const height = Math.max(1, Math.round(rawHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Không thể khởi tạo bộ xử lý ảnh trên trình duyệt.");
  // Fill opaque background so PNG/WebP transparency does not turn black in JPEG.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
  return canvas;
}

async function loadViaImageElement(file: File): Promise<HTMLImageElement> {
  if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    const objectUrl = URL.createObjectURL(file);
    try {
      return await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(buildDecodeError(file));
        image.src = objectUrl;
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  return await new Promise<HTMLImageElement>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(buildDecodeError(file));
    reader.onload = () => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(buildDecodeError(file));
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

async function renderFileToCanvas(
  file: File,
  maxDimension: number,
): Promise<HTMLCanvasElement> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      try {
        return await renderSourceToCanvas(
          bitmap,
          bitmap.width,
          bitmap.height,
          maxDimension,
        );
      } finally {
        bitmap.close();
      }
    } catch {
      // Fall through to HTMLImageElement decoder (some iOS/Android webviews handle Image() better).
    }
  }

  const image = await loadViaImageElement(file);
  return renderSourceToCanvas(
    image,
    image.naturalWidth || image.width,
    image.naturalHeight || image.height,
    maxDimension,
  );
}

/**
 * Resize and JPEG-compress an uploaded image on the client before sending it
 * to the API so mobile 5G uploads stay fast and within payload limits.
 */
export async function compressImageToDataUrl(
  file: File,
  options: CompressImageOptions = {},
): Promise<string> {
  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const quality = options.quality ?? DEFAULT_QUALITY;
  const maxDataUrlBytes = options.maxDataUrlBytes ?? DEFAULT_MAX_DATA_URL_BYTES;

  const canvas = await renderFileToCanvas(file, maxDimension);
  let encoded = canvas.toDataURL("image/jpeg", quality);
  if (encoded.length <= maxDataUrlBytes) return encoded;

  for (const fallbackQuality of [0.68, 0.56]) {
    if (fallbackQuality < quality) {
      encoded = canvas.toDataURL("image/jpeg", fallbackQuality);
      if (encoded.length <= maxDataUrlBytes) return encoded;
    }
  }

  const smallerCanvas = await renderFileToCanvas(file, Math.min(maxDimension, 1280));
  return smallerCanvas.toDataURL("image/jpeg", 0.65);
}

/**
 * Compress a batch of selected files to JPEG data URLs, keeping successful
 * photos even if one file (e.g. unsupported HEIC) fails to decode.
 */
export async function compressEvidenceFiles(
  files: File[] | FileList | null,
  remainingSlots: number,
  options: CompressImageOptions = {},
): Promise<{ photos: string[]; errors: string[] }> {
  if (remainingSlots <= 0) return { photos: [], errors: [] };
  const allFiles = Array.from(files ?? []);
  const imageFiles = allFiles.filter((file) => isImageFile(file));
  const errors: string[] = [];

  if (allFiles.length > 0 && imageFiles.length === 0) {
    errors.push("Vui lòng chọn tệp hình ảnh (JPEG, PNG, WebP...).");
    return { photos: [], errors };
  }

  const picked = imageFiles.slice(0, remainingSlots);
  if (!picked.length) return { photos: [], errors: [] };

  const settled = await Promise.allSettled(
    picked.map((file) => compressImageToDataUrl(file, options)),
  );
  const photos: string[] = [];
  for (const [index, result] of settled.entries()) {
    if (result.status === "fulfilled") {
      photos.push(result.value);
    } else {
      const reason =
        result.reason instanceof Error
          ? result.reason.message
          : buildDecodeError(picked[index]).message;
      errors.push(reason);
    }
  }
  return { photos, errors };
}

/**
 * Resize and JPEG-compress an image File before uploading directly to a
 * presigned storage URL; non-image files (e.g. PDFs) are returned unchanged.
 */
export async function compressImageToFile(
  file: File,
  options: Omit<CompressImageOptions, "maxDataUrlBytes"> = {},
): Promise<File> {
  if (!isImageFile(file)) return file;
  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const quality = options.quality ?? DEFAULT_QUALITY;

  const canvas = await renderFileToCanvas(file, maxDimension);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((result) => resolve(result), "image/jpeg", quality),
  );
  if (!blob) throw buildDecodeError(file);
  const baseName = file.name.replace(/\.[^.]+$/, "") || "evidence";
  return new File([blob], `${baseName}.jpg`, {
    type: "image/jpeg",
    lastModified: file.lastModified,
  });
}
