import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import type { AttendanceRecord } from './api';
import {
  applyUpdatedSessionToRecord,
  buildUpdateAttendanceSessionPayload,
} from './attendance-session-edit';

function makeRecord(sessions: NonNullable<AttendanceRecord['sessions']>): AttendanceRecord {
  const latestOut = [...sessions].reverse().find((s) => Boolean(s.checkOutAt))?.checkOutAt ?? null;
  return {
    id: 'att-1',
    workDate: '2026-12-15T00:00:00.000Z',
    checkInAt: sessions[0]?.checkInAt ?? null,
    checkOutAt: latestOut,
    status: 'LATE',
    livenessPassed: false,
    approvalStatus: 'APPROVED',
    employee: { id: 'emp-1', employeeNo: 'NV001', fullName: 'Hoa Trung Dũng' },
    sessions,
    actual: {
      attendanceId: 'att-1',
      checkInAt: sessions[0]?.checkInAt ?? null,
      checkOutAt: latestOut,
      checkInLocationId: sessions[0]?.checkInLocationId ?? null,
      checkOutLocationId: sessions[0]?.checkOutLocationId ?? null,
      branchId: 'br-1',
      branchCode: 'KT',
      branchName: 'Khâm Thiên',
      attendanceBranchName: 'Khâm Thiên',
      schedule: null,
      status: 'LATE',
      punchCompleteness: latestOut ? 'COMPLETE' : 'PARTIAL',
      sessions: sessions.map((s) => ({
        id: s.id,
        sequence: s.sequence,
        checkInAt: s.checkInAt,
        checkOutAt: s.checkOutAt ?? null,
        checkInLocationId: s.checkInLocationId ?? null,
        checkOutLocationId: s.checkOutLocationId ?? null,
        checkInBranchId: 'br-1',
        checkInBranchCode: 'KT',
        checkInBranchName: 'Khâm Thiên',
        checkOutBranchId: 'br-1',
        checkOutBranchCode: 'KT',
        checkOutBranchName: 'Khâm Thiên',
        attendanceBranchName: s.attendanceBranchName ?? 'Khâm Thiên',
        source: s.source ?? 'ACTUAL_PUNCH',
        editedById: null,
        editedAt: null,
        checkInOverriddenByRequestId: null,
        checkOutOverriddenByRequestId: null,
      })),
      hasAdminEdit: false,
    },
  };
}

describe('attendance-session-edit (clear checkOut)', () => {
  it('explicitly sends checkOutAt: null in JSON when user clears Giờ ra (never omits key or sends "")', () => {
    const payload = buildUpdateAttendanceSessionPayload(
      'att-1',
      'sess-1',
      '2026-12-15T00:00:00.000Z',
      { checkOutAt: '' },
    );

    assert.equal('checkOutAt' in payload, true);
    assert.equal(payload.checkOutAt, null);
    assert.equal(JSON.stringify(payload).includes('"checkOutAt":null'), true);
    assert.equal('checkInAt' in payload, false);
  });

  it('omits checkOutAt when untouched and formats valid HH:mm:ss to ISO string', () => {
    const untouched = buildUpdateAttendanceSessionPayload(
      'att-1',
      'sess-1',
      '2026-12-15T00:00:00.000Z',
      { checkInAt: '17:14:00' },
    );
    assert.equal('checkOutAt' in untouched, false);
    assert.equal(untouched.checkInAt, '2026-12-15T10:14:00.000Z');

    const updated = buildUpdateAttendanceSessionPayload(
      'att-1',
      'sess-1',
      '2026-12-15T00:00:00.000Z',
      { checkOutAt: '22:00:00' },
    );
    assert.equal(updated.checkOutAt, '2026-12-15T15:00:00.000Z');
  });

  it('updates single-session and multi-session AttendanceRecord cleanly when checkOutAt is cleared to null', () => {
    const single = makeRecord([
      {
        id: 'sess-1',
        sequence: 1,
        checkInAt: '2026-12-15T10:14:00.000Z',
        checkOutAt: '2026-12-15T15:00:00.000Z',
        checkOutUpdateCount: 0,
        checkInLocationId: 'loc-1',
        checkOutLocationId: 'loc-1',
        source: 'ACTUAL_PUNCH',
      },
    ]);

    const afterSingle = applyUpdatedSessionToRecord(single, 'sess-1', {
      id: 'sess-1',
      sequence: 1,
      checkInAt: '2026-12-15T10:14:00.000Z',
      checkOutAt: null,
      checkOutUpdateCount: 0,
      checkInLocationId: 'loc-1',
      checkOutLocationId: 'loc-1',
      source: 'ADMIN_EDIT',
    });

    assert.equal(afterSingle.sessions?.[0]?.checkOutAt, null);
    assert.equal(afterSingle.checkOutAt, null);
    assert.equal(afterSingle.actual?.checkOutAt, null);
    assert.equal(afterSingle.actual?.sessions[0]?.checkOutAt, null);

    const multi = makeRecord([
      {
        id: 'sess-1',
        sequence: 1,
        checkInAt: '2026-12-15T01:00:00.000Z',
        checkOutAt: '2026-12-15T05:00:00.000Z',
        checkOutUpdateCount: 0,
        checkInLocationId: 'loc-1',
        checkOutLocationId: 'loc-1',
        source: 'ACTUAL_PUNCH',
      },
      {
        id: 'sess-2',
        sequence: 2,
        checkInAt: '2026-12-15T10:14:00.000Z',
        checkOutAt: '2026-12-15T15:00:00.000Z',
        checkOutUpdateCount: 0,
        checkInLocationId: 'loc-1',
        checkOutLocationId: 'loc-1',
        source: 'ACTUAL_PUNCH',
      },
    ]);

    const afterMulti = applyUpdatedSessionToRecord(multi, 'sess-2', {
      id: 'sess-2',
      sequence: 2,
      checkInAt: '2026-12-15T10:14:00.000Z',
      checkOutAt: null,
      checkOutUpdateCount: 0,
      checkInLocationId: 'loc-1',
      checkOutLocationId: 'loc-1',
      source: 'ADMIN_EDIT',
    });

    assert.equal(afterMulti.sessions?.[0]?.checkOutAt, '2026-12-15T05:00:00.000Z');
    assert.equal(afterMulti.sessions?.[1]?.checkOutAt, null);
    assert.equal(afterMulti.checkOutAt, '2026-12-15T05:00:00.000Z');
    assert.equal(afterMulti.actual?.sessions[1]?.checkOutAt, null);
  });
});
