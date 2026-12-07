'use client';

import * as React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  hidePasswordToggle?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, hidePasswordToggle, ...props }, ref) => {
    const [revealed, setRevealed] = React.useState(false);

    if (type === 'password' && !hidePasswordToggle) {
      return (
        <div className="relative w-full">
          <input
            ref={ref}
            type={revealed ? 'text' : 'password'}
            className={cn(
              'h-9 w-full rounded-xl border border-border bg-card pl-3 pr-10 text-sm text-ink outline-none transition placeholder:text-ink-subtle focus:border-accent-purple focus:ring-2 focus:ring-accent-purple/20 disabled:opacity-50',
              className,
            )}
            {...props}
          />
          <button
            type="button"
            tabIndex={-1}
            disabled={props.disabled}
            aria-label={revealed ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
            title={revealed ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
            onClick={() => setRevealed((current) => !current)}
            className="absolute right-1.5 top-1/2 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-lg text-ink-muted transition hover:bg-canvas hover:text-ink disabled:pointer-events-none disabled:opacity-50"
          >
            {revealed ? (
              <EyeOff className="size-4" />
            ) : (
              <Eye className="size-4" />
            )}
          </button>
        </div>
      );
    }

    return (
      <input
        ref={ref}
        type={type}
        className={cn(
          'h-9 w-full rounded-xl border border-border bg-card px-3 text-sm text-ink outline-none transition placeholder:text-ink-subtle focus:border-accent-purple focus:ring-2 focus:ring-accent-purple/20 disabled:opacity-50',
          className,
        )}
        {...props}
      />
    );
  },
);
Input.displayName = 'Input';
