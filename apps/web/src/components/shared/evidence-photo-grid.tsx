"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ExternalLink,
  ImageOff,
  ImagePlus,
  Loader2,
  RotateCw,
  ZoomIn,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { resolveClientUrl } from "@/lib/api-client";
import { compressEvidenceFiles } from "@/lib/image-upload";
import { cn } from "@/lib/utils";

export interface EvidencePhotoEntry {
  src: string;
  key?: string;
  label?: string;
  isNew?: boolean;
  onRemove?: () => void;
}

export interface EvidencePhotoGridProps {
  photos: Array<string | EvidencePhotoEntry>;
  onRemove?: (index: number) => void;
  columnsClassName?: string;
  altPrefix?: string;
  allowPreview?: boolean;
}

type LoadStatus = "loading" | "loaded" | "error";

function appendRetryParam(url: string, retryCount: number): string {
  if (retryCount <= 0 || url.startsWith("data:") || url.startsWith("blob:")) {
    return url;
  }
  try {
    const parsed = new URL(url, window.location.origin);
    parsed.searchParams.set("_r", String(retryCount));
    return parsed.toString();
  } catch {
    return url;
  }
}

interface EvidencePhotoTileProps {
  entry: EvidencePhotoEntry;
  index: number;
  altPrefix: string;
  allowPreview: boolean;
  onRemove?: () => void;
  onOpenPreview: (photo: { src: string; label: string }) => void;
}

function EvidencePhotoTile({
  entry,
  index,
  altPrefix,
  allowPreview,
  onRemove,
  onOpenPreview,
}: EvidencePhotoTileProps) {
  const resolvedSrc = useMemo(() => resolveClientUrl(entry.src), [entry.src]);
  const [retryCount, setRetryCount] = useState(0);
  const [status, setStatus] = useState<LoadStatus>("loading");
  const imgRef = useRef<HTMLImageElement | null>(null);

  const effectiveSrc = useMemo(
    () => appendRetryParam(resolvedSrc, retryCount),
    [resolvedSrc, retryCount],
  );
  const label = entry.label ?? `${altPrefix} ${index + 1}`;

  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete) {
      setStatus(img.naturalWidth > 0 ? "loaded" : "error");
    } else {
      setStatus("loading");
    }
  }, [effectiveSrc]);

  return (
    <div
      className={cn(
        "group relative aspect-square overflow-hidden rounded-lg border bg-canvas/70",
        entry.isNew ? "border-accent-purple/40" : "border-border",
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={imgRef}
        src={effectiveSrc}
        alt={label}
        loading="lazy"
        decoding="async"
        onLoad={() => setStatus("loaded")}
        onError={() => setStatus("error")}
        className={cn(
          "h-full w-full object-cover transition-opacity duration-200",
          status === "loaded" ? "opacity-100" : "opacity-0",
          allowPreview && status === "loaded"
            ? "cursor-zoom-in transition-transform group-hover:scale-[1.03]"
            : "",
        )}
        onClick={() => {
          if (allowPreview && status === "loaded") {
            onOpenPreview({ src: resolvedSrc, label });
          }
        }}
      />

      {status === "loading" ? (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-canvas/80 px-2 text-center text-[11px] text-ink-muted"
          aria-live="polite"
        >
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          <span>Đang tải ảnh…</span>
        </div>
      ) : null}

      {status === "error" ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-rose-50/90 px-2 text-center text-[11px] text-rose-700">
          <ImageOff className="size-4 shrink-0" aria-hidden="true" />
          <span className="leading-tight">Không tải được ảnh</span>
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
            onClick={() => {
              setStatus("loading");
              setRetryCount((count) => count + 1);
            }}
          >
            <RotateCw className="size-3" aria-hidden="true" />
            Thử lại
          </button>
        </div>
      ) : null}

      {allowPreview && status === "loaded" ? (
        <button
          type="button"
          onClick={() => onOpenPreview({ src: resolvedSrc, label })}
          aria-label={`Xem phóng to ${label}`}
          className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 rounded bg-ink/70 px-1.5 py-0.5 text-[11px] font-medium text-white opacity-90 transition-opacity hover:bg-ink"
        >
          <ZoomIn className="size-3" aria-hidden="true" />
          <span>Xem</span>
        </button>
      ) : null}

      {onRemove ? (
        <button
          type="button"
          aria-label={`Xóa ${label}`}
          className="absolute right-1 top-1 z-10 rounded bg-ink/80 px-1.5 py-0.5 text-xs font-medium text-white hover:bg-ink"
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
        >
          ×
        </button>
      ) : null}
    </div>
  );
}

export interface EvidencePhotoAddButtonProps {
  remainingSlots: number;
  disabled?: boolean;
  label?: string;
  onAddPhotos: (photos: string[]) => void;
  onProcessingChange?: (processing: boolean) => void;
}

export function EvidencePhotoAddButton({
  remainingSlots,
  disabled = false,
  label = "Thêm ảnh",
  onAddPhotos,
  onProcessingChange,
}: EvidencePhotoAddButtonProps) {
  const [processing, setProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const isDisabled = disabled || processing || remainingSlots <= 0;

  return (
    <div className="space-y-1.5">
      <label
        className={cn(
          "inline-flex min-h-9 touch-manipulation items-center gap-1.5 rounded-lg border border-border bg-canvas px-3 py-1.5 text-sm font-medium text-ink transition-colors",
          isDisabled
            ? "cursor-not-allowed opacity-50"
            : "cursor-pointer hover:bg-canvas/70",
        )}
      >
        {processing ? (
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <ImagePlus className="size-4" aria-hidden="true" />
        )}
        <span>{processing ? "Đang xử lý ảnh…" : label}</span>
        <input
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          disabled={isDisabled}
          onChange={async (event) => {
            const input = event.currentTarget;
            const picked = Array.from(input.files ?? []);
            input.value = "";
            if (!picked.length || remainingSlots <= 0) return;
            setProcessing(true);
            setErrorMessage(null);
            onProcessingChange?.(true);
            try {
              const { photos, errors } = await compressEvidenceFiles(
                picked,
                remainingSlots,
              );
              if (photos.length) {
                onAddPhotos(photos);
              }
              if (errors.length) {
                const msg = errors[0];
                setErrorMessage(msg);
                toast.error(msg);
              }
            } finally {
              setProcessing(false);
              onProcessingChange?.(false);
            }
          }}
        />
      </label>
      {errorMessage ? (
        <p role="alert" className="text-xs text-rose-600">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}

export function EvidencePhotoGrid({
  photos,
  onRemove,
  columnsClassName = "grid-cols-2 gap-2.5 sm:grid-cols-3",
  altPrefix = "Ảnh minh chứng",
  allowPreview = true,
}: EvidencePhotoGridProps) {
  const [preview, setPreview] = useState<{ src: string; label: string } | null>(
    null,
  );
  const [previewStatus, setPreviewStatus] = useState<LoadStatus>("loading");
  const [previewRetry, setPreviewRetry] = useState(0);
  const previewImgRef = useRef<HTMLImageElement | null>(null);

  const entries: EvidencePhotoEntry[] = useMemo(
    () =>
      photos.map((item) =>
        typeof item === "string" ? { src: item } : item,
      ),
    [photos],
  );

  const previewSrc = useMemo(
    () => (preview ? appendRetryParam(preview.src, previewRetry) : ""),
    [preview, previewRetry],
  );

  useEffect(() => {
    if (!previewSrc) return;
    const img = previewImgRef.current;
    if (img?.complete) {
      setPreviewStatus(img.naturalWidth > 0 ? "loaded" : "error");
    } else {
      setPreviewStatus("loading");
    }
  }, [previewSrc]);

  if (!entries.length) return null;

  return (
    <>
      <div className={cn("grid", columnsClassName)}>
        {entries.map((entry, index) => (
          <EvidencePhotoTile
            key={entry.key ?? `${entry.src.slice(-24)}-${index}`}
            entry={entry}
            index={index}
            altPrefix={altPrefix}
            allowPreview={allowPreview}
            onRemove={
              entry.onRemove ?? (onRemove ? () => onRemove(index) : undefined)
            }
            onOpenPreview={(photo) => {
              setPreviewRetry(0);
              setPreviewStatus("loading");
              setPreview(photo);
            }}
          />
        ))}
      </div>

      <Dialog
        open={Boolean(preview)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPreview(null);
        }}
      >
        <DialogContent className="max-w-3xl p-4 sm:p-6">
          <DialogTitle className="pr-10 text-base">
            {preview?.label ?? altPrefix}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Xem kích thước đầy đủ của ảnh minh chứng.
          </DialogDescription>
          {preview ? (
            <div className="mt-3 space-y-3">
              <div className="relative flex min-h-[14rem] items-center justify-center overflow-hidden rounded-xl border border-border bg-canvas/60">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  ref={previewImgRef}
                  src={previewSrc}
                  alt={preview.label}
                  decoding="async"
                  onLoad={() => setPreviewStatus("loaded")}
                  onError={() => setPreviewStatus("error")}
                  className={cn(
                    "max-h-[70dvh] w-auto max-w-full object-contain transition-opacity duration-200",
                    previewStatus === "loaded" ? "opacity-100" : "opacity-0",
                  )}
                />
                {previewStatus === "loading" ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-ink-muted">
                    <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                    <span>Đang tải ảnh gốc…</span>
                  </div>
                ) : null}
                {previewStatus === "error" ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center text-sm text-rose-700">
                    <ImageOff className="size-6" aria-hidden="true" />
                    <span>Không thể tải ảnh. Vui lòng kiểm tra kết nối mạng hoặc thử lại.</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setPreviewStatus("loading");
                        setPreviewRetry((count) => count + 1);
                      }}
                    >
                      <RotateCw className="size-4" aria-hidden="true" />
                      Thử lại
                    </Button>
                  </div>
                ) : null}
              </div>
              <div className="flex justify-end">
                <Button asChild type="button" size="sm" variant="secondary">
                  <a
                    href={preview.src}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink className="size-4" aria-hidden="true" />
                    Mở ảnh trong tab mới
                  </a>
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
