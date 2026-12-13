'use client';

import { useMemo } from 'react';
import { Camera, MapPin, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  getIosPermissionGuideContent,
  isStandalonePwaMode,
  type IosGuidePermissionKind,
} from '@/lib/ios-permission-guide';

interface IosPermissionGuideCardProps {
  permission: IosGuidePermissionKind;
  onRetry: () => void;
  retryLabel?: string;
  variant?: 'light' | 'dark';
  isStandalonePwa?: boolean;
  className?: string;
}

export function IosPermissionGuideCard({
  permission,
  onRetry,
  retryLabel = 'Thử lại',
  variant = 'light',
  isStandalonePwa,
  className = '',
}: IosPermissionGuideCardProps) {
  const standalone = useMemo(
    () => (typeof isStandalonePwa === 'boolean' ? isStandalonePwa : isStandalonePwaMode()),
    [isStandalonePwa],
  );
  const content = useMemo(
    () => getIosPermissionGuideContent(permission, standalone),
    [permission, standalone],
  );

  const isDark = variant === 'dark';
  const Icon = permission === 'location' ? MapPin : Camera;

  return (
    <div
      role="alert"
      className={`rounded-2xl border p-3.5 text-left text-xs sm:p-4 sm:text-sm ${
        isDark
          ? 'border-amber-300/60 bg-ink/95 text-white shadow-2xl backdrop-blur'
          : 'border-amber-200 bg-amber-50/90 text-amber-950'
      } ${className}`.trim()}
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className={`mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-xl ${
            isDark ? 'bg-amber-400/20 text-amber-200' : 'bg-amber-100 text-amber-800'
          }`}
        >
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className={`font-semibold ${isDark ? 'text-white' : 'text-amber-950'}`}>
            {content.title}
          </p>
          <p className={`mt-0.5 leading-snug ${isDark ? 'text-white/80' : 'text-amber-900/90'}`}>
            {content.summary}
          </p>
        </div>
      </div>

      <ol className="mt-2.5 space-y-1.5">
        {content.steps.map((step, index) => (
          <li key={step} className="flex items-start gap-2 leading-relaxed">
            <span
              className={`mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums ${
                isDark ? 'bg-white/15 text-white' : 'bg-amber-900 text-white'
              }`}
            >
              {index + 1}
            </span>
            <span className={isDark ? 'text-white/90' : 'text-amber-950'}>{step}</span>
          </li>
        ))}
      </ol>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={isDark ? 'secondary' : 'primary'}
          className="min-h-10"
          onClick={onRetry}
        >
          <RefreshCw className="size-3.5" /> {retryLabel}
        </Button>
      </div>
    </div>
  );
}
