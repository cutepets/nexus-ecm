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
  blurTimeSegment,
  normalizeTimeSegments,
  parseTimeSegments,
  processTimeSegmentInput,
  stepTimeSegment,
  type PendingSegmentDigit,
  type TimeSegmentKey,
} from "./time-input-utils";

export {
  applyTimePaste,
  applyTimeSegmentChange,
  blurTimeSegment,
  clampTimeSegment,
  normalizeTimeSegments,
  parseTimeSegments,
  processTimeSegmentInput,
  serializeTimeSegments,
  stepTimeSegment,
  type PendingSegmentDigit,
  type ProcessSegmentInputOptions,
  type ProcessSegmentInputResult,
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
  const latestValueRef = useRef(value);
  latestValueRef.current = value;
  const pendingDigitRef = useRef<PendingSegmentDigit | null>(null);

  const visibleSegments: TimeSegmentKey[] = showSeconds
    ? ["hours", "minutes", "seconds"]
    : ["hours", "minutes"];
  const segments = parseTimeSegments(value, showSeconds);

  const emitChange = (nextValue: string) => {
    latestValueRef.current = nextValue;
    onChange(nextValue);
  };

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
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement &&
      containerRef.current?.contains(active)
    ) {
      return;
    }
    const currentSegments = parseTimeSegments(
      latestValueRef.current,
      showSeconds,
    );
    const firstIncomplete = visibleSegments.find(
      (seg) => currentSegments[seg].length < 2,
    );
    focusSegment(firstIncomplete ?? "hours");
  };

  const handleSegmentChange = (
    segment: TimeSegmentKey,
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const native = event.nativeEvent as InputEvent | undefined;
    const result = processTimeSegmentInput({
      currentValue: latestValueRef.current,
      segment,
      rawTargetValue: event.target.value,
      insertedData: native?.data,
      inputType: native?.inputType,
      pendingDigit: pendingDigitRef.current,
      showSeconds,
    });
    pendingDigitRef.current = result.pendingDigit;
    emitChange(result.value);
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
    const currentVal = latestValueRef.current;
    const currentSegments = parseTimeSegments(currentVal, showSeconds);

    if (event.key === ":") {
      event.preventDefault();
      pendingDigitRef.current = null;
      const padded = blurTimeSegment(currentSegments, segment, showSeconds);
      if (padded.value !== currentVal) {
        emitChange(padded.value);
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
          pendingDigitRef.current = null;
          const padded = blurTimeSegment(currentSegments, segment, showSeconds);
          if (padded.value !== currentVal) {
            emitChange(padded.value);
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
          pendingDigitRef.current = null;
          const padded = blurTimeSegment(currentSegments, segment, showSeconds);
          if (padded.value !== currentVal) {
            emitChange(padded.value);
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
          pendingDigitRef.current = null;
          focusSegment(prevSegment);
        }
      }
      return;
    }

    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      pendingDigitRef.current = null;
      const delta = event.key === "ArrowUp" ? 1 : -1;
      const stepped = stepTimeSegment(
        currentSegments,
        segment,
        delta,
        showSeconds,
      );
      emitChange(stepped.value);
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
    pendingDigitRef.current = null;
    const currentSegments = parseTimeSegments(
      latestValueRef.current,
      showSeconds,
    );
    const pasted = event.clipboardData.getData("text");
    const result = applyTimePaste(currentSegments, segment, pasted, showSeconds);
    if (!result) return;
    emitChange(result.value);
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
    pendingDigitRef.current = null;
    const currentVal = latestValueRef.current;
    const currentSegments = parseTimeSegments(currentVal, showSeconds);
    const nextTarget = event.relatedTarget as Node | null;
    const stayingInside =
      Boolean(nextTarget) && Boolean(containerRef.current?.contains(nextTarget));
    if (stayingInside) {
      const padded = blurTimeSegment(currentSegments, segment, showSeconds);
      if (padded.value !== currentVal) {
        emitChange(padded.value);
      }
      return;
    }
    const normalized = normalizeTimeSegments(currentSegments, showSeconds);
    if (normalized.value !== currentVal) {
      emitChange(normalized.value);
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
            required={required}
            type="text"
            inputMode="numeric"
            autoComplete="off"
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
            onMouseDown={() => {
              const currentSegments = parseTimeSegments(
                latestValueRef.current,
                showSeconds,
              );
              if (currentSegments[segment].length >= 2) {
                pendingDigitRef.current = null;
              }
            }}
            onFocus={(event) => {
              justFocusedRef.current = segment;
              pendingDigitRef.current = null;
              const target = event.currentTarget;
              target.select();
              requestAnimationFrame(() => {
                if (document.activeElement === target) {
                  target.select();
                }
              });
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
