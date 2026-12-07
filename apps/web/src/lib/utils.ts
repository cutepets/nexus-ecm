import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Merge conditional class names and dedupe conflicting Tailwind classes. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const currency = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });

export const formatCurrency = (value: number) => `${currency.format(value)}đ`;

export const formatDate = (value: string | Date) =>
  new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium' }).format(new Date(value));

const hoursDecimalFormatter = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 2,
});

const hoursFixedFormatter = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** Format an hour value (or minutes when `unit: 'minutes'`) as `<number>h`. */
export function formatHours(
  value: number | string | null | undefined,
  options?: { unit?: 'hours' | 'minutes' },
): string {
  const num = Number(value ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  if (options?.unit === 'minutes') {
    return `${hoursFixedFormatter.format(safe / 60)}h`;
  }
  return `${hoursDecimalFormatter.format(safe)}h`;
}
