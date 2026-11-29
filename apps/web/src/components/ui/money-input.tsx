'use client';

import { useState, type InputHTMLAttributes } from 'react';
import { Input } from './input';

type MoneyInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'defaultValue' | 'onChange'
> & {
  value?: string | number;
  defaultValue?: string | number;
  onValueChange?: (value: string) => void;
};

function formatThousands(value: string) {
  const digits = value.replace(/\D/g, '');
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function MoneyInput({
  value,
  defaultValue = '',
  onValueChange,
  ...props
}: MoneyInputProps) {
  const [internalValue, setInternalValue] = useState(() => String(defaultValue));
  const rawValue = value === undefined ? internalValue : String(value);

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const raw = event.target.value.replace(/\D/g, '');
    if (value === undefined) setInternalValue(raw);
    onValueChange?.(raw);
  };

  return (
    <Input
      {...props}
      type="text"
      inputMode="numeric"
      value={formatThousands(rawValue)}
      onChange={handleChange}
    />
  );
}
