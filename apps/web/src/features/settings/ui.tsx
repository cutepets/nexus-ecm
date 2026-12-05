"use client";

import * as React from "react";
import { Clock3, Lock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface SettingsFormRegistration {
  hasSaveBar: boolean;
  isDirty: boolean;
  isSaving: boolean;
  savedAt?: string | null;
  save: () => void;
  reset: () => void;
}

export type RegisterSettingsForm = (
  registration: SettingsFormRegistration | null,
) => void;

export function formatTimeHHMM(dateInput?: string | Date | null): string | null {
  if (!dateInput) return null;
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (Number.isNaN(date.getTime())) return null;
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function extractApiErrorMessage(
  error: unknown,
  fallback: string,
): string {
  const message = (
    error as { response?: { data?: { message?: string | string[] } } }
  )?.response?.data?.message;
  if (Array.isArray(message)) return message.join(", ");
  return message || fallback;
}

export function SettingsCard({
  title,
  subtitle,
  badge,
  action,
  danger,
  className,
  children,
}: {
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  action?: React.ReactNode;
  danger?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={cn(
        "rounded-card border bg-card p-4 shadow-card sm:p-5",
        danger ? "border-red-200 bg-red-50/30" : "border-border",
        className,
      )}
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              className={cn(
                "text-sm font-semibold sm:text-base",
                danger ? "text-red-700" : "text-ink",
              )}
            >
              {title}
            </h2>
            {badge}
          </div>
          {subtitle ? (
            <p className="mt-0.5 text-xs text-ink-muted sm:text-sm">
              {subtitle}
            </p>
          ) : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function SettingsField({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={cn("block space-y-1.5", className)}>
      <span className="block text-sm font-medium text-ink">{label}</span>
      {children}
      {hint ? (
        <span className="block text-xs text-ink-subtle">{hint}</span>
      ) : null}
    </label>
  );
}

export function SettingsSwitchRow({
  label,
  description,
  checked,
  disabled,
  onCheckedChange,
  badge,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (next: boolean) => void;
  badge?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-3 rounded-xl border border-border/80 bg-canvas/50 px-3.5 py-3",
        disabled && "opacity-75",
      )}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-ink">{label}</span>
          {badge}
        </div>
        {description ? (
          <p className="mt-0.5 text-xs text-ink-muted">{description}</p>
        ) : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => {
          if (!disabled) onCheckedChange(!checked);
        }}
        className={cn(
          "relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-purple/40 disabled:cursor-not-allowed",
          checked ? "bg-ink" : "bg-border",
        )}
      >
        <span
          className={cn(
            "pointer-events-none block size-4 rounded-full bg-white shadow-sm transition-transform",
            checked ? "translate-x-6" : "translate-x-1",
          )}
        />
      </button>
    </div>
  );
}

export function ReadOnlyBanner() {
  return (
    <div
      role="status"
      className="flex items-center gap-2.5 rounded-xl border border-border bg-canvas/80 px-3.5 py-2.5 text-xs text-ink-muted sm:text-sm"
    >
      <Lock className="size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
      <span>Bạn đang xem ở chế độ chỉ đọc.</span>
    </div>
  );
}

export function ComingSoonCard({
  title,
  summary,
  highlights,
  note,
}: {
  title: string;
  summary: string;
  highlights: string[];
  note?: React.ReactNode;
}) {
  return (
    <SettingsCard
      title={title}
      subtitle={summary}
      badge={<Badge tone="amber">Sắp có</Badge>}
    >
      <div className="space-y-3">
        <ul className="space-y-2 text-sm text-ink-muted">
          {highlights.map((item) => (
            <li key={item} className="flex items-start gap-2">
              <Clock3
                className="mt-0.5 size-4 shrink-0 text-amber-600"
                aria-hidden="true"
              />
              <span>{item}</span>
            </li>
          ))}
        </ul>
        {note ? (
          <div className="rounded-xl border border-cyan-200 bg-accent-cyan/15 px-3.5 py-2.5 text-xs text-cyan-950">
            {note}
          </div>
        ) : null}
      </div>
    </SettingsCard>
  );
}

export function PillTabs<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (next: T) => void;
  options: { value: T; label: string; count?: number }[];
}) {
  return (
    <div
      role="tablist"
      className="inline-flex flex-wrap gap-1 rounded-xl border border-border bg-canvas p-1"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
              active
                ? "bg-card text-ink shadow-sm"
                : "text-ink-muted hover:text-ink",
            )}
          >
            <span>{opt.label}</span>
            {typeof opt.count === "number" ? (
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[11px] tabular-nums",
                  active ? "bg-canvas text-ink" : "bg-card/70 text-ink-muted",
                )}
              >
                {opt.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
