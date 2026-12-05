'use client';

import { CheckCircle2, Circle } from 'lucide-react';
import type { PasswordRequirementsResponse } from '@nexus/shared';
import { cn } from '@/lib/utils';

const DEFAULT_MIN_LENGTH = 8;

export function getEffectiveMinLength(
  requirements?: PasswordRequirementsResponse | null,
): number {
  return requirements?.minLength ?? DEFAULT_MIN_LENGTH;
}

export function validatePasswordRequirements(
  plainPassword: string,
  requirements?: PasswordRequirementsResponse | null,
): string | null {
  const minLength = getEffectiveMinLength(requirements);
  const missing: string[] = [];

  if (plainPassword.length < minLength) {
    missing.push(`ít nhất ${minLength} ký tự`);
  }
  if (requirements?.requireUppercase && !/[A-Z]/.test(plainPassword)) {
    missing.push('ít nhất 1 chữ in hoa (A-Z)');
  }
  if (requirements?.requireLowercase && !/[a-z]/.test(plainPassword)) {
    missing.push('ít nhất 1 chữ thường (a-z)');
  }
  if (requirements?.requireNumbers && !/[0-9]/.test(plainPassword)) {
    missing.push('ít nhất 1 chữ số (0-9)');
  }
  if (requirements?.requireSpecialChars && !/[^A-Za-z0-9\s]/.test(plainPassword)) {
    missing.push('ít nhất 1 ký tự đặc biệt');
  }

  if (missing.length > 0) {
    return `Mật khẩu mới cần ${missing.join(', ')}.`;
  }
  return null;
}

export function PasswordRequirementsChecklist({
  password,
  requirements,
  isLoading,
}: {
  password: string;
  requirements?: PasswordRequirementsResponse | null;
  isLoading?: boolean;
}) {
  const minLength = getEffectiveMinLength(requirements);

  const rules: Array<{ key: string; label: string; met: boolean }> = [
    {
      key: 'minLength',
      label: `Ít nhất ${minLength} ký tự`,
      met: password.length >= minLength,
    },
  ];

  if (requirements?.requireUppercase) {
    rules.push({
      key: 'uppercase',
      label: 'Có ít nhất 1 chữ hoa (A-Z)',
      met: /[A-Z]/.test(password),
    });
  }
  if (requirements?.requireLowercase) {
    rules.push({
      key: 'lowercase',
      label: 'Có ít nhất 1 chữ thường (a-z)',
      met: /[a-z]/.test(password),
    });
  }
  if (requirements?.requireNumbers) {
    rules.push({
      key: 'numbers',
      label: 'Có ít nhất 1 chữ số (0-9)',
      met: /[0-9]/.test(password),
    });
  }
  if (requirements?.requireSpecialChars) {
    rules.push({
      key: 'special',
      label: 'Có ít nhất 1 ký tự đặc biệt',
      met: /[^A-Za-z0-9\s]/.test(password),
    });
  }

  return (
    <div className="rounded-xl border border-border/80 bg-canvas/60 px-3.5 py-2.5">
      <p className="text-xs font-medium text-ink">
        Yêu cầu mật khẩu hiện hành
        {isLoading ? ' (đang tải…)' : ''}
      </p>
      <ul className="mt-2 space-y-1.5 text-xs">
        {rules.map((rule) => (
          <li
            key={rule.key}
            className={cn(
              'flex items-center gap-2 transition-colors',
              rule.met ? 'font-medium text-emerald-700' : 'text-ink-muted',
            )}
          >
            {rule.met ? (
              <CheckCircle2
                className="size-3.5 shrink-0 text-emerald-600"
                aria-hidden="true"
              />
            ) : (
              <Circle
                className="size-3.5 shrink-0 text-ink-subtle"
                aria-hidden="true"
              />
            )}
            <span>{rule.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
