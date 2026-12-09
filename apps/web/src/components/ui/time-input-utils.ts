export type TimeSegmentKey = 'hours' | 'minutes' | 'seconds';

export interface TimeSegments {
  hours: string;
  minutes: string;
  seconds: string;
}

export interface SegmentChangeResult {
  segments: TimeSegments;
  value: string;
  advance: boolean;
}

const SEGMENT_MAX: Record<TimeSegmentKey, number> = {
  hours: 23,
  minutes: 59,
  seconds: 59,
};

const AUTO_ADVANCE_FIRST_DIGIT: Record<TimeSegmentKey, number> = {
  hours: 3,
  minutes: 6,
  seconds: 6,
};

export function clampTimeSegment(raw: string, segment: TimeSegmentKey): string {
  const digits = raw.replace(/\D/g, '').slice(0, 2);
  if (!digits) return '';
  const max = SEGMENT_MAX[segment];
  const clamped = Math.min(max, Math.max(0, Number(digits)));
  return String(clamped).padStart(2, '0');
}

export function parseTimeSegments(value: string, showSeconds = true): TimeSegments {
  if (!value || !value.trim()) {
    return { hours: '', minutes: '', seconds: '' };
  }
  const trimmed = value.trim();
  if (trimmed.includes(':')) {
    const parts = trimmed.split(':');
    const hours = (parts[0] ?? '').replace(/\D/g, '').slice(0, 2);
    const minutes = (parts[1] ?? '').replace(/\D/g, '').slice(0, 2);
    let seconds = '';
    if (showSeconds) {
      if (parts.length >= 3) {
        seconds = (parts[2] ?? '').replace(/\D/g, '').slice(0, 2);
      } else if (hours && minutes) {
        seconds = '00';
      }
    }
    return { hours, minutes, seconds };
  }
  const digits = trimmed.replace(/\D/g, '').slice(0, showSeconds ? 6 : 4);
  return {
    hours: digits.slice(0, 2),
    minutes: digits.slice(2, 4),
    seconds: showSeconds ? digits.slice(4, 6) : '',
  };
}

export function serializeTimeSegments(segments: TimeSegments, showSeconds = true): string {
  if (showSeconds) {
    if (!segments.hours && !segments.minutes && !segments.seconds) return '';
    return `${segments.hours}:${segments.minutes}:${segments.seconds}`;
  }
  if (!segments.hours && !segments.minutes) return '';
  return `${segments.hours}:${segments.minutes}`;
}

export function applyTimeSegmentChange(
  current: TimeSegments,
  segment: TimeSegmentKey,
  rawInput: string,
  options: { isDeletion?: boolean; showSeconds?: boolean } = {},
): SegmentChangeResult {
  const { isDeletion = false, showSeconds = true } = options;
  const digits = rawInput.replace(/\D/g, '').slice(0, 2);

  let nextSegmentValue = digits;
  let advance = false;

  if (!digits) {
    nextSegmentValue = '';
  } else if (isDeletion) {
    nextSegmentValue = digits;
  } else if (digits.length === 1) {
    if (Number(digits) >= AUTO_ADVANCE_FIRST_DIGIT[segment]) {
      nextSegmentValue = `0${digits}`;
      advance = true;
    } else {
      nextSegmentValue = digits;
    }
  } else {
    nextSegmentValue = clampTimeSegment(digits, segment);
    advance = true;
  }

  const segments: TimeSegments = {
    ...current,
    [segment]: nextSegmentValue,
  };
  return {
    segments,
    value: serializeTimeSegments(segments, showSeconds),
    advance,
  };
}

export function stepTimeSegment(
  current: TimeSegments,
  segment: TimeSegmentKey,
  delta: 1 | -1,
  showSeconds = true,
): { segments: TimeSegments; value: string } {
  const max = SEGMENT_MAX[segment];
  const raw = current[segment];
  let nextNum: number;
  if (!raw) {
    nextNum = delta > 0 ? 0 : max;
  } else {
    const currentNum = Math.min(max, Math.max(0, Number(raw)));
    nextNum = (currentNum + delta + (max + 1)) % (max + 1);
  }
  const nextValue = String(nextNum).padStart(2, '0');
  const segments: TimeSegments = {
    hours: current.hours || '00',
    minutes: current.minutes || '00',
    seconds: showSeconds ? current.seconds || '00' : '',
    [segment]: nextValue,
  };
  return {
    segments,
    value: serializeTimeSegments(segments, showSeconds),
  };
}

export function blurTimeSegment(
  current: TimeSegments,
  segment: TimeSegmentKey,
  showSeconds = true,
): { segments: TimeSegments; value: string } {
  const raw = current[segment];
  if (!raw) {
    return {
      segments: current,
      value: serializeTimeSegments(current, showSeconds),
    };
  }
  const segments: TimeSegments = {
    ...current,
    [segment]: clampTimeSegment(raw, segment),
  };
  return {
    segments,
    value: serializeTimeSegments(segments, showSeconds),
  };
}

export function normalizeTimeSegments(
  current: TimeSegments,
  showSeconds = true,
): { segments: TimeSegments; value: string } {
  const hasAny = showSeconds
    ? Boolean(current.hours || current.minutes || current.seconds)
    : Boolean(current.hours || current.minutes);
  if (!hasAny) {
    const empty = { hours: '', minutes: '', seconds: '' };
    return { segments: empty, value: '' };
  }
  const segments: TimeSegments = {
    hours: clampTimeSegment(current.hours || '00', 'hours'),
    minutes: clampTimeSegment(current.minutes || '00', 'minutes'),
    seconds: showSeconds ? clampTimeSegment(current.seconds || '00', 'seconds') : '',
  };
  return {
    segments,
    value: serializeTimeSegments(segments, showSeconds),
  };
}

export interface PendingSegmentDigit {
  segment: TimeSegmentKey;
  digit: string;
}

export interface ProcessSegmentInputOptions {
  currentValue: string;
  segment: TimeSegmentKey;
  rawTargetValue: string;
  insertedData?: string | null;
  inputType?: string | null;
  pendingDigit: PendingSegmentDigit | null;
  showSeconds?: boolean;
}

export interface ProcessSegmentInputResult {
  value: string;
  segments: TimeSegments;
  advance: boolean;
  pendingDigit: PendingSegmentDigit | null;
}

/**
 * Pure 24h segment input state transition handling:
 * - Multi-digit hours `00..23` (`10..23` two-step typing without stale blur overwrite)
 * - Overwriting an existing 2-digit segment even when mobile touch collapses selection (e.g. `"08"` + `"1"` -> `"1"`)
 * - Single-backspace clear of a completed segment so `"08"` doesn't leave a lingering `"0"` prefix
 */
export function processTimeSegmentInput(
  options: ProcessSegmentInputOptions,
): ProcessSegmentInputResult {
  const {
    currentValue,
    segment,
    rawTargetValue,
    insertedData,
    inputType,
    pendingDigit,
    showSeconds = true,
  } = options;

  const currentSegments = parseTimeSegments(currentValue, showSeconds);
  const prevSegVal = currentSegments[segment];
  const rawDigits = rawTargetValue.replace(/\D/g, '');
  const insertedDigits = typeof insertedData === 'string' ? insertedData.replace(/\D/g, '') : '';
  const isInsert = Boolean(inputType?.startsWith('insert')) || insertedDigits.length > 0;
  const isDeletion =
    Boolean(inputType?.startsWith('delete')) || (!isInsert && rawDigits.length < prevSegVal.length);

  if (isDeletion) {
    const clearedSegments: TimeSegments = {
      ...currentSegments,
      [segment]: '',
    };
    return {
      segments: clearedSegments,
      value: serializeTimeSegments(clearedSegments, showSeconds),
      advance: false,
      pendingDigit: null,
    };
  }

  if (insertedDigits.length === 1) {
    const digit = insertedDigits;
    if (pendingDigit?.segment === segment) {
      const combined = `${pendingDigit.digit}${digit}`;
      const res = applyTimeSegmentChange(currentSegments, segment, combined, {
        isDeletion: false,
        showSeconds,
      });
      return {
        ...res,
        pendingDigit: null,
      };
    }
    const res = applyTimeSegmentChange(currentSegments, segment, digit, {
      isDeletion: false,
      showSeconds,
    });
    return {
      ...res,
      pendingDigit: res.advance ? null : { segment, digit },
    };
  }

  if (insertedDigits.length >= 2) {
    const res = applyTimeSegmentChange(currentSegments, segment, insertedDigits, {
      isDeletion: false,
      showSeconds,
    });
    return {
      ...res,
      pendingDigit: null,
    };
  }

  const fallbackRaw = rawDigits.length > 2 ? rawDigits.slice(-2) : rawTargetValue;
  const res = applyTimeSegmentChange(currentSegments, segment, fallbackRaw, {
    isDeletion: false,
    showSeconds,
  });
  return {
    ...res,
    pendingDigit:
      !res.advance && res.segments[segment].length === 1
        ? { segment, digit: res.segments[segment] }
        : null,
  };
}

export function applyTimePaste(
  current: TimeSegments,
  activeSegment: TimeSegmentKey,
  pastedText: string,
  showSeconds = true,
): { segments: TimeSegments; value: string } | null {
  const trimmed = pastedText.trim();
  if (!trimmed) return null;

  if (trimmed.includes(':')) {
    const parts = trimmed.split(':').map((part) => part.replace(/\D/g, ''));
    if (!parts.some(Boolean)) return null;
    const segments: TimeSegments = {
      hours: clampTimeSegment(parts[0] || '00', 'hours'),
      minutes: clampTimeSegment(parts[1] || '00', 'minutes'),
      seconds: showSeconds ? clampTimeSegment(parts[2] || '00', 'seconds') : '',
    };
    return {
      segments,
      value: serializeTimeSegments(segments, showSeconds),
    };
  }

  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;

  if (digits.length <= 2) {
    const segments: TimeSegments = {
      ...current,
      [activeSegment]: clampTimeSegment(digits, activeSegment),
    };
    return {
      segments,
      value: serializeTimeSegments(segments, showSeconds),
    };
  }

  const h = digits.slice(0, 2);
  const m = digits.slice(2, 4) || '00';
  const s = digits.slice(4, 6) || '00';
  const segments: TimeSegments = {
    hours: clampTimeSegment(h, 'hours'),
    minutes: clampTimeSegment(m, 'minutes'),
    seconds: showSeconds ? clampTimeSegment(s, 'seconds') : '',
  };
  return {
    segments,
    value: serializeTimeSegments(segments, showSeconds),
  };
}
