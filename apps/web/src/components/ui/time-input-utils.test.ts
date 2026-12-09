import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  blurTimeSegment,
  normalizeTimeSegments,
  parseTimeSegments,
  processTimeSegmentInput,
  type PendingSegmentDigit,
  type TimeSegmentKey,
} from './time-input-utils';
import { formatVnDateTime, formatVnTime } from '../../lib/vn-time';

/**
 * Simulates the real React + DOM lifecycle of TimeInput where `focusSegment(next)`
 * synchronously triggers `onBlur` on the previous input before React re-renders,
 * ensuring `latestValueRef` prevents stale-closure overwrites (e.g. `13` -> `01`).
 */
function simulate24hTypingSession(
  initialValue: string,
  steps: Array<{
    segment: TimeSegmentKey;
    key?: string;
    rawTargetValue?: string;
    inputType?: string;
    selectionCollapsedOnMobile?: boolean;
  }>,
  showSeconds = false,
): string {
  let latestValue = initialValue;
  let pendingDigit: PendingSegmentDigit | null = null;
  let activeSegment: TimeSegmentKey = steps[0]?.segment ?? 'hours';

  for (const step of steps) {
    if (step.segment !== activeSegment) {
      pendingDigit = null;
      const currentSegments = parseTimeSegments(latestValue, showSeconds);
      const padded = blurTimeSegment(currentSegments, activeSegment, showSeconds);
      latestValue = padded.value;
      activeSegment = step.segment;
    }

    const currentSegVal = parseTimeSegments(latestValue, showSeconds)[step.segment];
    const rawTargetValue =
      step.rawTargetValue ??
      (step.inputType?.startsWith('delete')
        ? currentSegVal.slice(0, -1)
        : step.selectionCollapsedOnMobile
          ? `${currentSegVal}${step.key ?? ''}`
          : `${pendingDigit?.segment === step.segment ? pendingDigit.digit : ''}${step.key ?? ''}`);

    const res = processTimeSegmentInput({
      currentValue: latestValue,
      segment: step.segment,
      rawTargetValue,
      insertedData: step.inputType?.startsWith('delete') ? null : (step.key ?? null),
      inputType: step.inputType ?? 'insertText',
      pendingDigit,
      showSeconds,
    });

    pendingDigit = res.pendingDigit;
    latestValue = res.value;

    if (res.advance) {
      // Synchronously simulate focus advancing to next segment -> blurring current segment
      pendingDigit = null;
      const latestSegments = parseTimeSegments(latestValue, showSeconds);
      const padded = blurTimeSegment(latestSegments, step.segment, showSeconds);
      if (padded.value !== latestValue) {
        latestValue = padded.value;
      }
      activeSegment = step.segment === 'hours' ? 'minutes' : 'seconds';
    }
  }

  const finalSegments = parseTimeSegments(latestValue, showSeconds);
  return normalizeTimeSegments(finalSegments, showSeconds).value;
}

describe('TimeInput 24h typing & formatting', () => {
  it('enters afternoon/evening 24h hours 10..23 (12:00, 13:00, 22:00, 23:59) without reverting to 01..02', () => {
    for (const [h1, h2, m1, m2, expected] of [
      ['1', '2', '0', '0', '12:00'],
      ['1', '3', '0', '0', '13:00'],
      ['1', '7', '3', '0', '17:30'],
      ['2', '0', '1', '5', '20:15'],
      ['2', '2', '0', '0', '22:00'],
      ['2', '3', '5', '9', '23:59'],
      ['0', '0', '0', '0', '00:00'],
    ] as const) {
      const actual = simulate24hTypingSession('', [
        { segment: 'hours', key: h1 },
        { segment: 'hours', key: h2 },
        { segment: 'minutes', key: m1 },
        { segment: 'minutes', key: m2 },
      ]);
      assert.equal(actual, expected);
    }
  });

  it('still auto-advances single-digit hours 3..9 to 03..09', () => {
    const actual = simulate24hTypingSession('', [
      { segment: 'hours', key: '8' },
      { segment: 'minutes', key: '0' },
      { segment: 'minutes', key: '5' },
    ]);
    assert.equal(actual, '08:05');
  });

  it('overwrites prefilled 2-digit hours (14:00, 15:20, 02:22) with 22 on desktop selection without jumping to 02', () => {
    // Desktop focus selects the 2-digit hours segment ("14"), so the first '2' replaces "14" -> rawTargetValue = "2"
    assert.equal(
      simulate24hTypingSession('14:00', [
        { segment: 'hours', key: '2', rawTargetValue: '2', inputType: 'insertText' },
        { segment: 'hours', key: '2', rawTargetValue: '22', inputType: 'insertText' },
      ]),
      '22:00',
    );

    // Repairing "02:22" -> select hours -> type "22" -> must produce "22:22", not "02:22"
    assert.equal(
      simulate24hTypingSession('02:22', [
        { segment: 'hours', key: '2', rawTargetValue: '2', inputType: 'insertText' },
        { segment: 'hours', key: '2', rawTargetValue: '22', inputType: 'insertText' },
      ]),
      '22:22',
    );

    // Typing full "2222" over prefilled "15:20" auto-advances hours -> minutes -> "22:22"
    assert.equal(
      simulate24hTypingSession('15:20', [
        { segment: 'hours', key: '2', rawTargetValue: '2', inputType: 'insertText' },
        { segment: 'hours', key: '2', rawTargetValue: '22', inputType: 'insertText' },
        { segment: 'minutes', key: '2', rawTargetValue: '2', inputType: 'insertText' },
        { segment: 'minutes', key: '2', rawTargetValue: '22', inputType: 'insertText' },
      ]),
      '22:22',
    );
  });

  it('overwrites prefilled 08:00 with 13:00 on mobile even when touch collapses selection to end of input', () => {
    const actual = simulate24hTypingSession('08:00', [
      { segment: 'hours', key: '1', selectionCollapsedOnMobile: true },
      { segment: 'hours', key: '3', selectionCollapsedOnMobile: true },
    ]);
    assert.equal(actual, '13:00');
  });

  it('clears full 2-digit segment on single Backspace so 08:00 -> Backspace -> 22 produces 22:00 instead of 02:00', () => {
    const actual = simulate24hTypingSession('08:00', [
      { segment: 'hours', inputType: 'deleteContentBackward' },
      { segment: 'hours', key: '2' },
      { segment: 'hours', key: '2' },
    ]);
    assert.equal(actual, '22:00');
  });

  it('clamps hours > 23 to 23 and minutes > 59 to 59', () => {
    const actual = simulate24hTypingSession('', [
      { segment: 'hours', key: '2' },
      { segment: 'hours', key: '9' },
      { segment: 'minutes', key: '5' },
      { segment: 'minutes', key: '9' },
    ]);
    assert.equal(actual, '23:59');
  });

  it('formats Vietnam time and date-time strictly in 24h without AM/PM', () => {
    const afternoonIso = '2026-12-08T15:45:00+07:00';
    const midnightIso = '2026-12-08T00:05:00+07:00';
    assert.equal(formatVnTime(afternoonIso, { seconds: false }), '15:45');
    assert.equal(formatVnTime(midnightIso, { seconds: false }), '00:05');
    const dt = formatVnDateTime(afternoonIso);
    assert.match(dt, /15:45/);
    assert.doesNotMatch(dt, /AM|PM|SA|CH/i);
  });
});
