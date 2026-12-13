'use client';

import Image from 'next/image';
import {
  ArrowRight,
  Bell,
  Camera,
  ChevronLeft,
  ChevronRight,
  Compass,
  Download,
  MapPin,
  PlusSquare,
  Share,
} from 'lucide-react';

interface MiniAppIconProps {
  iconUrl: string | null;
  monogram: string;
  alt: string;
  sizeClass?: string;
  fit?: 'contain' | 'cover';
}

export function MiniAppIcon({
  iconUrl,
  monogram,
  alt,
  sizeClass = 'size-10',
  pixelSize = 48,
  fit = 'contain',
}: MiniAppIconProps & { pixelSize?: number }) {
  if (iconUrl) {
    return (
      <Image
        src={iconUrl}
        alt={alt}
        width={pixelSize}
        height={pixelSize}
        unoptimized
        className={`${sizeClass} shrink-0 rounded-xl ${
          fit === 'cover' ? 'bg-ink object-cover' : 'bg-white object-contain'
        } ring-1 ring-border`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${sizeClass} inline-flex shrink-0 items-center justify-center rounded-xl bg-ink text-sm font-semibold tracking-tight text-white`}
    >
      {monogram}
    </span>
  );
}

export function AndroidChromeDownloadVisual() {
  return (
    <div
      aria-hidden="true"
      className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-canvas px-3.5 py-2.5 text-[13px]"
    >
      <span className="flex items-center gap-2 text-ink-muted">
        <Download className="size-4 shrink-0 text-ink" />
        <span>Tệp có thể gây hại</span>
      </span>
      <span className="flex items-center gap-2">
        <span className="px-2 py-1 text-ink-muted">Hủy</span>
        <span className="rounded-lg bg-white px-2.5 py-1 font-semibold text-ink ring-2 ring-red-500">
          Vẫn tải xuống
        </span>
      </span>
    </div>
  );
}

export function AndroidUnknownSourceVisual() {
  return (
    <div
      aria-hidden="true"
      className="mt-2.5 flex items-center justify-between gap-3 rounded-xl bg-canvas px-3.5 py-2.5 text-[13px]"
    >
      <span className="font-medium text-ink">Cho phép từ nguồn này</span>
      <span className="inline-flex h-6 w-11 shrink-0 items-center justify-end rounded-full bg-emerald-600 p-0.5 ring-2 ring-red-500 ring-offset-2 ring-offset-canvas">
        <span className="size-5 rounded-full bg-white shadow-sm" />
      </span>
    </div>
  );
}

export function AndroidPlayProtectVisual() {
  return (
    <figure className="mt-2.5 rounded-xl bg-canvas p-2.5 sm:p-3">
      <div className="mx-auto w-full max-w-[260px] overflow-hidden rounded-lg">
        <Image
          src="/images/play-protect-install-no-scan.jpg"
          alt='Màn hình Google Play Protect: bấm chữ nhỏ "Cài đặt mà không quét", không bấm "Quét ứng dụng"'
          width={640}
          height={1013}
          unoptimized
          className="block h-auto w-full"
        />
      </div>
      <figcaption className="mt-2 text-center text-[13px] leading-snug text-ink-muted">
        Bấm chữ nhỏ <strong className="font-semibold text-ink">Cài đặt mà không quét</strong> trong
        khung đỏ, không bấm <strong className="font-semibold text-ink">Quét ứng dụng</strong>.
      </figcaption>
    </figure>
  );
}

export function AndroidPermissionsVisual() {
  return (
    <div
      aria-hidden="true"
      className="mt-2.5 flex flex-wrap items-center gap-2 rounded-xl bg-canvas px-3.5 py-2.5 text-[13px] text-ink"
    >
      <span className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 font-medium">
        <Bell className="size-3.5 shrink-0 text-purple-700" />
        Thông báo
      </span>
      <span className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 font-medium">
        <Camera className="size-3.5 shrink-0 text-purple-700" />
        Camera
      </span>
      <span className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 font-medium">
        <MapPin className="size-3.5 shrink-0 text-purple-700" />
        Vị trí
      </span>
    </div>
  );
}

export function IphoneSafariAddressVisual({ hostLabel }: { hostLabel: string }) {
  return (
    <div
      aria-hidden="true"
      className="mt-2.5 flex items-center gap-2 rounded-xl bg-canvas px-3.5 py-2.5 text-[13px]"
    >
      <Compass className="size-4 shrink-0 text-sky-600" />
      <span className="truncate font-medium text-ink">{hostLabel}</span>
    </div>
  );
}

export function IphoneShareBarVisual() {
  return (
    <div
      aria-hidden="true"
      className="mt-2.5 flex items-center justify-around rounded-xl bg-canvas px-4 py-2 text-ink-muted"
    >
      <ChevronLeft className="size-4 shrink-0 opacity-60" />
      <ChevronRight className="size-4 shrink-0 opacity-40" />
      <span className="inline-flex size-9 items-center justify-center rounded-lg bg-white text-sky-600 ring-2 ring-red-500">
        <Share className="size-4" />
      </span>
      <span className="size-4 rounded border border-ink-subtle/60 opacity-50" />
    </div>
  );
}

export function IphoneAddHomeVisual() {
  return (
    <div
      aria-hidden="true"
      className="mt-2.5 flex items-center justify-between gap-2 rounded-xl bg-canvas px-3.5 py-2.5 text-[13px]"
    >
      <span className="inline-flex items-center gap-2 rounded-lg bg-white px-2.5 py-1 font-medium text-ink ring-2 ring-red-500">
        <PlusSquare className="size-4 shrink-0 text-ink" />
        Thêm vào Màn hình chính
      </span>
      <ArrowRight className="size-3.5 shrink-0 text-ink-muted" />
      <span className="rounded-lg bg-white px-2.5 py-1 font-semibold text-sky-700 ring-2 ring-red-500">
        Thêm
      </span>
    </div>
  );
}

export function IphoneHomeIconVisual({
  iconUrl,
  monogram,
  appName,
}: {
  iconUrl: string | null;
  monogram: string;
  appName: string;
}) {
  return (
    <div
      aria-hidden="true"
      className="mt-2.5 flex items-center justify-between gap-3 rounded-xl bg-canvas px-3.5 py-2.5 text-[13px]"
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <MiniAppIcon iconUrl={iconUrl} monogram={monogram} alt="" sizeClass="size-9" />
        <span className="truncate font-semibold text-ink">{appName}</span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 font-medium text-ink">
        <Bell className="size-3.5 text-purple-700" />
        Bật thông báo
      </span>
    </div>
  );
}
