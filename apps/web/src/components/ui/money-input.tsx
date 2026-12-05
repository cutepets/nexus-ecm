'use client';

import { useState, type InputHTMLAttributes } from 'react';
import { Input } from './input';

type MoneyInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'defaultValue' | 'onChange'
> & {
  value?: string | number;
  defaultValue?: string | number;
  allowNegative?: boolean;
  onValueChange?: (value: string) => void;
};

function sanitizeMoneyValue(value: string, allowNegative: boolean): string {
  const trimmed = value.trim();
  const isNegative = allowNegative && trimmed.startsWith('-');
  const digits = trimmed.replace(/\D/g, '');
  if (isNegative) {
    return digits ? `-${digits}` : '-';
  }
  return digits;
}

function formatThousands(value: string, allowNegative = false): string {
  const sanitized = sanitizeMoneyValue(value, allowNegative);
  if (!sanitized) return '';
  if (sanitized === '-') return '-';
  const isNegative = sanitized.startsWith('-');
  const digits = isNegative ? sanitized.slice(1) : sanitized;
  const formatted = digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return isNegative ? `-${formatted}` : formatted;
}

export function MoneyInput({
  value,
  defaultValue = '',
  allowNegative = false,
  onValueChange,
  ...props
}: MoneyInputProps) {
  const [internalValue, setInternalValue] = useState(() => String(defaultValue));
  const rawValue = value === undefined ? internalValue : String(value);

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const raw = sanitizeMoneyValue(event.target.value, allowNegative);
    if (value === undefined) setInternalValue(raw);
    onValueChange?.(raw);
  };

  return (
    <Input
      {...props}
      type="text"
      inputMode={allowNegative ? 'text' : 'numeric'}
      value={formatThousands(rawValue, allowNegative)}
      onChange={handleChange}
    />
  );
}
