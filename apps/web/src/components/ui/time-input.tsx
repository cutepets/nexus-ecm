"use client";

import {
  Fragment,
  useRef,
  type ChangeEvent,
  type ClipboardEvent,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { cn } from "@/lib/utils";
import {
  applyTimePaste,
  applyTimeSegmentChange,
  blurTimeSegment,
  normalizeTimeSegments,
  parseTimeSegments,
  stepTimeSegment,
  type TimeSegmentKey,
} from "./time-input-utils";

export {
  applyTimePaste,
  applyTimeSegmentChange,
  blurTimeSegment,
  clampTimeSegment,
  normalizeTimeSegments,
  parseTimeSegments,
  serializeTimeSegments,
  stepTimeSegment,
  type SegmentChangeResult,
  type TimeSegmentKey,
  type TimeSegments,
} from "./time-input-utils";

const SEGMENT_LABELS: Record<TimeSegmentKey, string> = {
  hours: "Giờ",
  minutes: "Phút",
  seconds: "Giây",
};

export interface TimeInputProps {
  value: string;
  onChange: (value: string) => void;
  showSeconds?: boolean;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  className?: string;
  name?: string;
  required?: boolean;
  onBlur?: () => void;
}

export function TimeInput({
  value,
  onChange,
  showSeconds = true,
  disabled = false,
  id,
  "aria-label": ariaLabel,
  className,
  name,
  required,
  onBlur,
}: TimeInputProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRefs = useRef<Record<TimeSegmentKey, HTMLInputElement | null>>({
    hours: null,
    minutes: null,
    seconds: null,
  });
  const justFocusedRef = useRef<TimeSegmentKey | null>(null);

  const visibleSegments: TimeSegmentKey[] = showSeconds
    ? ["hours", "minutes", "seconds"]
    : ["hours", "minutes"];
  const segments = parseTimeSegments(value, showSeconds);

  const focusSegment = (segment: TimeSegmentKey) => {
    const el = inputRefs.current[segment];
    if (el) {
      el.focus();
      el.select();
    }
  };

  const handleContainerMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (event.target instanceof HTMLInputElement) return;
    event.preventDefault();
    const firstEmpty = visibleSegments.find((seg) => !segments[seg]);
    focusSegment(firstEmpty ?? "hours");
  };

  const handleSegmentChange = (
    segment: TimeSegmentKey,
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const native = event.nativeEvent as InputEvent | undefined;
    const isDeletion = Boolean(native?.inputType?.startsWith("delete"));
    const result = applyTimeSegmentChange(segments, segment, event.target.value, {
      isDeletion,
      showSeconds,
    });
    onChange(result.value);
    if (result.advance) {
      const idx = visibleSegments.indexOf(segment);
      const nextSegment = visibleSegments[idx + 1];
      if (nextSegment) {
        focusSegment(nextSegment);
      }
    }
  };

  const handleSegmentKeyDown = (
    segment: TimeSegmentKey,
    event: KeyboardEvent<HTMLInputElement>,
  ) => {
    const idx = visibleSegments.indexOf(segment);
    const el = event.currentTarget;

    if (event.key === ":") {
      event.preventDefault();
      const padded = blurTimeSegment(segments, segment, showSeconds);
      if (padded.value !== value) {
        onChange(padded.value);
      }
      const nextSegment = visibleSegments[idx + 1];
      if (nextSegment) {
        focusSegment(nextSegment);
      }
      return;
    }

    if (event.key === "ArrowRight") {
      const atEnd =
        el.selectionStart === el.value.length &&
        el.selectionEnd === el.value.length;
      const allSelected =
        el.value.length > 0 &&
        el.selectionStart === 0 &&
        el.selectionEnd === el.value.length;
      if (atEnd || allSelected || el.value.length === 0) {
        const nextSegment = visibleSegments[idx + 1];
        if (nextSegment) {
          event.preventDefault();
          const padded = blurTimeSegment(segments, segment, showSeconds);
          if (padded.value !== value) {
            onChange(padded.value);
          }
          focusSegment(nextSegment);
        }
      }
      return;
    }

    if (event.key === "ArrowLeft") {
      const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
      const allSelected =
        el.value.length > 0 &&
        el.selectionStart === 0 &&
        el.selectionEnd === el.value.length;
      if (atStart || allSelected || el.value.length === 0) {
        const prevSegment = visibleSegments[idx - 1];
        if (prevSegment) {
          event.preventDefault();
          const padded = blurTimeSegment(segments, segment, showSeconds);
          if (padded.value !== value) {
            onChange(padded.value);
          }
          focusSegment(prevSegment);
        }
      }
      return;
    }

    if (event.key === "Backspace") {
      const emptyOrAtStart =
        el.value.length === 0 ||
        (el.selectionStart === 0 && el.selectionEnd === 0);
      if (emptyOrAtStart) {
        const prevSegment = visibleSegments[idx - 1];
        if (prevSegment) {
          event.preventDefault();
          focusSegment(prevSegment);
        }
      }
      return;
    }

    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const delta = event.key === "ArrowUp" ? 1 : -1;
      const stepped = stepTimeSegment(segments, segment, delta, showSeconds);
      onChange(stepped.value);
      requestAnimationFrame(() => el.select());
      return;
    }

    if (
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      event.key.length === 1 &&
      !/^\d$/.test(event.key)
    ) {
      event.preventDefault();
    }
  };

  const handleSegmentPaste = (
    segment: TimeSegmentKey,
    event: ClipboardEvent<HTMLInputElement>,
  ) => {
    event.preventDefault();
    const pasted = event.clipboardData.getData("text");
    const result = applyTimePaste(segments, segment, pasted, showSeconds);
    if (!result) return;
    onChange(result.value);
    const lastSegment = visibleSegments[visibleSegments.length - 1];
    if (pasted.includes(":") || pasted.replace(/\D/g, "").length > 2) {
      focusSegment(lastSegment);
    } else {
      const idx = visibleSegments.indexOf(segment);
      const nextSegment = visibleSegments[idx + 1];
      if (nextSegment) focusSegment(nextSegment);
    }
  };

  const handleSegmentBlur = (
    segment: TimeSegmentKey,
    event: FocusEvent<HTMLInputElement>,
  ) => {
    justFocusedRef.current = null;
    const nextTarget = event.relatedTarget as Node | null;
    const stayingInside =
      Boolean(nextTarget) && Boolean(containerRef.current?.contains(nextTarget));
    if (stayingInside) {
      const padded = blurTimeSegment(segments, segment, showSeconds);
      if (padded.value !== value) {
        onChange(padded.value);
      }
      return;
    }
    const normalized = normalizeTimeSegments(segments, showSeconds);
    if (normalized.value !== value) {
      onChange(normalized.value);
    }
    onBlur?.();
  };

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={ariaLabel}
      onMouseDown={handleContainerMouseDown}
      className={cn(
        "inline-flex h-9 w-full min-w-0 items-center rounded-xl border border-border bg-card px-2.5 text-sm text-ink transition focus-within:border-accent-purple focus-within:ring-2 focus-within:ring-accent-purple/20",
        disabled && "cursor-not-allowed opacity-50",
        className,
      )}
    >
      {visibleSegments.map((segment, index) => (
        <Fragment key={segment}>
          {index > 0 ? (
            <span
              aria-hidden="true"
              className="select-none px-px text-ink-subtle"
            >
              :
            </span>
          ) : null}
          <input
            ref={(node) => {
              inputRefs.current[segment] = node;
            }}
            id={index === 0 ? id : undefined}
            name={index === 0 ? name : undefined}
            required={index === 0 ? required : undefined}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={2}
            disabled={disabled}
            placeholder="--"
            aria-label={
              ariaLabel
                ? `${ariaLabel} - ${SEGMENT_LABELS[segment]}`
                : SEGMENT_LABELS[segment]
            }
            value={segments[segment]}
            onChange={(event) => handleSegmentChange(segment, event)}
            onKeyDown={(event) => handleSegmentKeyDown(segment, event)}
            onPaste={(event) => handleSegmentPaste(segment, event)}
            onFocus={(event) => {
              justFocusedRef.current = segment;
              event.currentTarget.select();
            }}
            onMouseUp={(event) => {
              if (justFocusedRef.current === segment) {
                event.preventDefault();
                justFocusedRef.current = null;
              }
            }}
            onBlur={(event) => handleSegmentBlur(segment, event)}
            className="w-[2.2ch] shrink-0 bg-transparent text-center tabular-nums text-inherit outline-none placeholder:text-ink-subtle disabled:cursor-not-allowed"
          />
        </Fragment>
      ))}
    </div>
  );
}
