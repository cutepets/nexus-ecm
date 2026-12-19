import type {
  AttendanceCorrectionType,
  AttendancePunchCompleteness,
  AttendanceSessionSourceType,
  EffectiveAppliedSource,
  ResolvedAttendanceActualLayer,
  ResolvedAttendanceEffectiveLayer,
  ResolvedScheduleLayer,
} from '@nexus/shared';
import {
  extractActualPunchTimes,
  extractEffectivePunchTimes,
  type ActualAttendanceShiftTimes,
} from '@/features/approvals/work-approval-edit-api';
import type { AttendanceRecord } from '@/features/attendance/api';

export const MANUAL_SCHEDULE_OPTION_VALUE = '__MANUAL_SCHEDULE__';

const IN_OUT_PROPOSABLE_TYPES = new Set<string>([
  'MISSED_PUNCH',
  'GPS_UNAVAILABLE',
  'GPS_PERMISSION_DENIED',
  'OUTSIDE_GEOFENCE',
  'CAMERA_PERMISSION_DENIED',
  'FACE_UNRECOGNIZED',
  'MANUAL_ATTENDANCE',
]);

/**
 * Returns true ONLY for request/exception types allowed to propose or edit In/Out punches:
 * - MISSED_PUNCH (Quên chấm công / Bù công)
 * - App/device incidents (GPS_*, OUTSIDE_GEOFENCE, CAMERA_PERMISSION_DENIED, FACE_UNRECOGNIZED, MANUAL_ATTENDANCE)
 */
export function canProposeInOutForType(type?: string | null): boolean {
  return Boolean(type && IN_OUT_PROPOSABLE_TYPES.has(type));
}

export type CurrentAttendanceStatusTone = 'neutral' | 'amber' | 'mint';

export interface EffectiveAttendanceDisplay {
  scheduleSummary: string;
  branchSummary: string;
  statusLabel: string;
  statusTone: CurrentAttendanceStatusTone;
  showShift2: boolean;
  in1: string;
  out1: string;
  in2: string;
  out2: string;
  appliedSources: EffectiveAppliedSource[];
  hasApprovedLeave: boolean;
  leaveTypeName: string | null;
  latePenaltyWaived: boolean;
  earlyLeavePenaltyWaived: boolean;
  overtimeApprovedMinutes: number;
  statusFlags: Array<'WRONG_SHIFT' | 'FORGOT_CHECKOUT'>;
}

export interface CurrentAttendanceDisplay {
  scheduleSummary: string;
  branchSummary: string;
  statusLabel: string;
  statusTone: CurrentAttendanceStatusTone;
  hasAnyPunch: boolean;
  showShift2: boolean;
  in1: string;
  out1: string;
  in2: string;
  out2: string;
  hasAdminEdit?: boolean;
  session1Source?: AttendanceSessionSourceType | null;
  session2Source?: AttendanceSessionSourceType | null;
  effectiveOverlay?: EffectiveAttendanceDisplay | null;
}

export type ProposedPunchSlotSource = 'proposed' | 'actual_fallback' | 'missing' | 'not_applicable';

export interface ProposedPunchSlot {
  time: string;
  source: ProposedPunchSlotSource;
}

export interface ProposedShiftPairDisplay {
  inSlot: ProposedPunchSlot;
  outSlot: ProposedPunchSlot;
}

export interface ProposedShiftsDisplay {
  hasShift1: boolean;
  showShift2: boolean;
  shift1: ProposedShiftPairDisplay;
  shift2: ProposedShiftPairDisplay | null;
  hasMissingRequiredOut: boolean;
  hasMissingRequiredPunch: boolean;
}

type ScheduleAwareRecord = Pick<
  AttendanceRecord,
  | 'workScheduleName'
  | 'manualWorkScheduleName'
  | 'workScheduleTimes'
  | 'manualScheduleTimes'
  | 'attendanceBranchName'
  | 'actual'
  | 'effective'
  | 'appliedSources'
>;

function formatResolvedScheduleSummary(schedule?: ResolvedScheduleLayer | null): string {
  if (!schedule?.name) return 'Chưa xếp ca';
  const times = [
    schedule.startTime && schedule.endTime ? `${schedule.startTime}–${schedule.endTime}` : '',
    schedule.secondStartTime && schedule.secondEndTime
      ? `${schedule.secondStartTime}–${schedule.secondEndTime}`
      : '',
  ].filter(Boolean);
  return times.length > 0 ? `${schedule.name} (${times.join(' · ')})` : schedule.name;
}

function completenessToStatus(completeness: AttendancePunchCompleteness): {
  statusLabel: string;
  statusTone: CurrentAttendanceStatusTone;
} {
  if (completeness === 'COMPLETE') {
    return { statusLabel: 'Đã chấm đủ', statusTone: 'mint' };
  }
  if (completeness === 'PARTIAL') {
    return { statusLabel: 'Chấm thiếu', statusTone: 'amber' };
  }
  return { statusLabel: 'Chưa chấm công', statusTone: 'neutral' };
}

function resolveSessionSource(
  layer?: ResolvedAttendanceActualLayer | null,
  sequence = 1,
): AttendanceSessionSourceType | null {
  if (!layer?.sessions?.length) return null;
  const actualSessions = layer.sessions
    .filter((session) => session.source !== 'APPROVED_OVERLAY')
    .sort((a, b) => a.sequence - b.sequence);
  const match =
    actualSessions.find((session) => session.sequence === sequence) ??
    (sequence === 1 ? actualSessions[0] : actualSessions[1]);
  if (!match || match.source === 'APPROVED_OVERLAY') return null;
  return match.source;
}

export function resolveCurrentAttendanceDisplay(params: {
  actualRecord?: ScheduleAwareRecord | null;
  dayHistoryRow?: ScheduleAwareRecord | null;
  actualTimes: ActualAttendanceShiftTimes;
  actualLayer?: ResolvedAttendanceActualLayer | null;
  effectiveLayer?: ResolvedAttendanceEffectiveLayer | null;
  appliedSources?: EffectiveAppliedSource[] | null;
}): CurrentAttendanceDisplay {
  const { actualRecord, dayHistoryRow, actualTimes } = params;
  const actualLayer = params.actualLayer ?? actualRecord?.actual ?? dayHistoryRow?.actual ?? null;
  const effectiveLayer =
    params.effectiveLayer ?? actualRecord?.effective ?? dayHistoryRow?.effective ?? null;
  const resolvedAppliedSources =
    params.appliedSources ?? actualRecord?.appliedSources ?? dayHistoryRow?.appliedSources ?? [];

  const effectiveOverlay: EffectiveAttendanceDisplay | null =
    effectiveLayer && effectiveLayer.hasApprovedOverlay
      ? (() => {
          const effTimes = extractEffectivePunchTimes(effectiveLayer);
          const effStatus = effectiveLayer.hasApprovedLeave
            ? {
                statusLabel: effectiveLayer.leaveTypeName || 'Nghỉ phép',
                statusTone: 'mint' as CurrentAttendanceStatusTone,
              }
            : completenessToStatus(effectiveLayer.punchCompleteness);
          return {
            scheduleSummary: formatResolvedScheduleSummary(effectiveLayer.schedule),
            branchSummary:
              effectiveLayer.attendanceBranchName?.trim() ||
              effectiveLayer.branchName?.trim() ||
              '—',
            statusLabel: effStatus.statusLabel,
            statusTone: effStatus.statusTone,
            showShift2: effTimes.hasShift2,
            in1: effTimes.in1,
            out1: effTimes.out1,
            in2: effTimes.in2,
            out2: effTimes.out2,
            appliedSources: resolvedAppliedSources,
            hasApprovedLeave: effectiveLayer.hasApprovedLeave,
            leaveTypeName: effectiveLayer.leaveTypeName,
            latePenaltyWaived: effectiveLayer.latePenaltyWaived,
            earlyLeavePenaltyWaived: effectiveLayer.earlyLeavePenaltyWaived,
            overtimeApprovedMinutes: effectiveLayer.overtimeApprovedMinutes,
            statusFlags: effectiveLayer.statusFlags ?? [],
          };
        })()
      : null;

  if (actualLayer) {
    const strictActualTimes = extractActualPunchTimes(actualLayer);
    const { statusLabel, statusTone } = completenessToStatus(actualLayer.punchCompleteness);
    return {
      scheduleSummary: formatResolvedScheduleSummary(actualLayer.schedule),
      branchSummary:
        actualLayer.attendanceBranchName?.trim() || actualLayer.branchName?.trim() || '—',
      statusLabel,
      statusTone,
      hasAnyPunch: strictActualTimes.hasAny,
      showShift2: strictActualTimes.hasShift2,
      in1: strictActualTimes.in1,
      out1: strictActualTimes.out1,
      in2: strictActualTimes.in2,
      out2: strictActualTimes.out2,
      hasAdminEdit: actualLayer.hasAdminEdit,
      session1Source: resolveSessionSource(actualLayer, 1),
      session2Source: resolveSessionSource(actualLayer, 2),
      effectiveOverlay,
    };
  }

  const scheduleName =
    actualRecord?.manualWorkScheduleName ??
    actualRecord?.workScheduleName ??
    dayHistoryRow?.manualWorkScheduleName ??
    dayHistoryRow?.workScheduleName ??
    null;

  const manualTimes = actualRecord?.manualScheduleTimes ?? dayHistoryRow?.manualScheduleTimes;
  const scheduleTimes = manualTimes
    ? [
        `${manualTimes.startTime}–${manualTimes.endTime}`,
        ...(manualTimes.secondStartTime && manualTimes.secondEndTime
          ? [`${manualTimes.secondStartTime}–${manualTimes.secondEndTime}`]
          : []),
      ]
    : (actualRecord?.workScheduleTimes ?? dayHistoryRow?.workScheduleTimes ?? []);

  const scheduleSummary = scheduleName
    ? scheduleTimes.length > 0
      ? `${scheduleName} (${scheduleTimes.join(' · ')})`
      : scheduleName
    : 'Chưa xếp ca';

  const branchSummary =
    actualRecord?.attendanceBranchName?.trim() ||
    dayHistoryRow?.attendanceBranchName?.trim() ||
    '—';

  const showShift2 = actualTimes.hasShift2;
  const hasAnyPunch = actualTimes.hasAny;

  const shift1Complete = Boolean(actualTimes.in1 && actualTimes.out1);
  const shift2Complete = !showShift2 || Boolean(actualTimes.in2 && actualTimes.out2);

  let statusLabel = 'Chưa chấm công';
  let statusTone: CurrentAttendanceStatusTone = 'neutral';
  if (hasAnyPunch) {
    if (shift1Complete && shift2Complete) {
      statusLabel = 'Đã chấm đủ';
      statusTone = 'mint';
    } else {
      statusLabel = 'Chấm thiếu';
      statusTone = 'amber';
    }
  }

  return {
    scheduleSummary,
    branchSummary,
    statusLabel,
    statusTone,
    hasAnyPunch,
    showShift2,
    in1: actualTimes.in1,
    out1: actualTimes.out1,
    in2: actualTimes.in2,
    out2: actualTimes.out2,
    effectiveOverlay,
  };
}

function buildShiftPair(params: {
  requestType: AttendanceCorrectionType;
  proposedIn: string;
  proposedOut: string;
  actualIn: string;
  actualOut: string;
  isShift2: boolean;
  isFinalized?: boolean;
}): ProposedShiftPairDisplay {
  const { requestType, proposedIn, proposedOut, actualIn, actualOut, isShift2, isFinalized } =
    params;
  const emptySource: ProposedPunchSlotSource = isFinalized ? 'not_applicable' : 'missing';

  if (!isShift2 && requestType === 'LATE_ARRIVAL' && !proposedOut) {
    return {
      inSlot: proposedIn
        ? { time: proposedIn, source: 'proposed' }
        : { time: '', source: emptySource },
      outSlot: actualOut
        ? { time: actualOut, source: 'actual_fallback' }
        : { time: '', source: 'not_applicable' },
    };
  }

  if (!isShift2 && requestType === 'EARLY_LEAVE' && !proposedIn) {
    return {
      inSlot: actualIn
        ? { time: actualIn, source: 'actual_fallback' }
        : { time: '', source: 'not_applicable' },
      outSlot: proposedOut
        ? { time: proposedOut, source: 'proposed' }
        : { time: '', source: emptySource },
    };
  }

  const inSlot: ProposedPunchSlot = proposedIn
    ? { time: proposedIn, source: 'proposed' }
    : actualIn
      ? { time: actualIn, source: 'actual_fallback' }
      : { time: '', source: emptySource };

  const outSlot: ProposedPunchSlot = proposedOut
    ? { time: proposedOut, source: 'proposed' }
    : actualOut
      ? { time: actualOut, source: 'actual_fallback' }
      : { time: '', source: emptySource };

  return { inSlot, outSlot };
}

export function resolveProposedShiftsDisplay(params: {
  requestType: AttendanceCorrectionType;
  status?: string | null;
  proposed: {
    in1: string;
    out1: string;
    in2: string;
    out2: string;
  };
  actual: ActualAttendanceShiftTimes;
}): ProposedShiftsDisplay {
  const { requestType, status, proposed, actual } = params;
  const isFinalized = status === 'APPROVED' || status === 'REJECTED';
  const showShift2 = Boolean(proposed.in2 || proposed.out2);
  const requiresShift1 =
    requestType === 'MISSED_PUNCH' ||
    requestType === 'LATE_ARRIVAL' ||
    requestType === 'EARLY_LEAVE';
  const hasShift1 = Boolean(proposed.in1 || proposed.out1 || requiresShift1);

  const shift1 = buildShiftPair({
    requestType,
    proposedIn: proposed.in1,
    proposedOut: proposed.out1,
    actualIn: actual.in1,
    actualOut: actual.out1,
    isShift2: false,
    isFinalized,
  });

  const shift2 = showShift2
    ? buildShiftPair({
        requestType,
        proposedIn: proposed.in2,
        proposedOut: proposed.out2,
        actualIn: actual.in2,
        actualOut: actual.out2,
        isShift2: true,
        isFinalized,
      })
    : null;

  const hasMissingRequiredOut =
    (hasShift1 && shift1.outSlot.source === 'missing') ||
    Boolean(shift2 && shift2.outSlot.source === 'missing');

  const hasMissingRequiredPunch =
    (hasShift1 && (shift1.inSlot.source === 'missing' || shift1.outSlot.source === 'missing')) ||
    Boolean(shift2 && (shift2.inSlot.source === 'missing' || shift2.outSlot.source === 'missing'));

  return {
    hasShift1,
    showShift2,
    shift1,
    shift2,
    hasMissingRequiredOut,
    hasMissingRequiredPunch,
  };
}
