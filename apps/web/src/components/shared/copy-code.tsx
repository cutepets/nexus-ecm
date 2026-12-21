'use client';

import { useState, type MouseEvent } from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Sao chép đúng chuỗi mã (giữ nguyên số 0 đầu, không trim/format lại). */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/** Mã phiếu kèm icon sao chép nhanh (Item 1023). */
export function CopyCode({ code, className }: { code: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const handleClick = async (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
    if (await copyTextToClipboard(code)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };
  return (
    <span
      className={cn('inline-flex items-center gap-1 font-mono text-xs tabular-nums', className)}
    >
      <span>{code}</span>
      <button
        type="button"
        onClick={handleClick}
        aria-label={copied ? `Đã sao chép ${code}` : `Sao chép mã ${code}`}
        title={copied ? 'Đã sao chép' : 'Sao chép mã'}
        className="inline-flex size-6 items-center justify-center rounded text-ink-muted hover:bg-canvas hover:text-ink"
      >
        {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
      </button>
    </span>
  );
}
