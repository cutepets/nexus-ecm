'use client';

import { Skeleton } from '@/components/ui/skeleton';

export function DashboardShellSkeleton() {
  return (
    <div
      className="flex h-dvh min-h-0 overflow-hidden bg-canvas"
      role="status"
      aria-live="polite"
      aria-label="Đang tải giao diện làm việc"
    >
      <aside className="hidden w-60 shrink-0 flex-col gap-3 border-r border-border bg-card p-4 md:flex">
        <Skeleton className="h-10 w-36 rounded-xl" />
        <div className="mt-4 space-y-2">
          <Skeleton className="h-9 w-full rounded-xl" />
          <Skeleton className="h-9 w-full rounded-xl" />
          <Skeleton className="h-9 w-5/6 rounded-xl" />
          <Skeleton className="h-9 w-4/5 rounded-xl" />
          <Skeleton className="h-9 w-full rounded-xl" />
        </div>
      </aside>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-border bg-card px-4 md:h-16 md:px-6">
          <Skeleton className="h-9 w-48 rounded-xl sm:w-80" />
          <div className="flex items-center gap-2">
            <Skeleton className="size-9 rounded-xl" />
            <Skeleton className="h-9 w-28 rounded-xl" />
          </div>
        </div>
        <div className="flex-1 space-y-4 p-4 sm:p-6">
          <Skeleton className="h-8 w-52 rounded-xl" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
          </div>
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      </div>
    </div>
  );
}

export function AttendancePageSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-live="polite" aria-label="Đang tải chấm công">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-8 w-40 rounded-xl" />
        <Skeleton className="h-10 w-32 rounded-xl" />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Skeleton className="h-44 rounded-2xl" />
        <Skeleton className="h-44 rounded-2xl" />
      </div>
      <Skeleton className="h-56 w-full rounded-2xl" />
    </div>
  );
}

export function ScannerPanelSkeleton() {
  return (
    <div
      className="space-y-3 p-2"
      role="status"
      aria-live="polite"
      aria-label="Đang tải bộ quét camera"
    >
      <Skeleton className="aspect-[4/3] w-full rounded-2xl" />
      <Skeleton className="mx-auto h-4 w-48 rounded-lg" />
      <Skeleton className="h-11 w-full rounded-xl" />
    </div>
  );
}

export function ApprovalsPageSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-live="polite" aria-label="Đang tải phiếu duyệt">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-8 w-36 rounded-xl" />
        <Skeleton className="h-11 w-36 rounded-xl" />
      </div>
      <div className="flex gap-2">
        <Skeleton className="h-9 w-24 rounded-xl" />
        <Skeleton className="h-9 w-28 rounded-xl" />
        <Skeleton className="h-9 w-24 rounded-xl" />
      </div>
      <div className="space-y-3">
        <Skeleton className="h-20 w-full rounded-2xl" />
        <Skeleton className="h-20 w-full rounded-2xl" />
        <Skeleton className="h-20 w-full rounded-2xl" />
      </div>
    </div>
  );
}
