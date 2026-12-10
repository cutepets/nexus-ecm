import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  canProposeInOutForType,
  resolveCurrentAttendanceDisplay,
  resolveProposedShiftsDisplay,
} from './correction-request-display';

const EMPTY_ACTUAL = {
  in1: '',
  out1: '',
  in2: '',
  out2: '',
  hasAny: false,
  hasShift2: false,
};

describe('correction-request-display — tách chấm công hiện tại và đề xuất nhân viên', () => {
  it('hiển thị chấm công hiện tại khi chưa chấm công (ẩn Ca 2 và lấy ca từ lịch phân ca)', () => {
    const current = resolveCurrentAttendanceDisplay({
      actualRecord: null,
      dayHistoryRow: {
        workScheduleName: 'Full 8CT',
        workScheduleTimes: ['13:00–22:00'],
        attendanceBranchName: 'Chiến Thắng',
      },
      actualTimes: EMPTY_ACTUAL,
    });

    assert.equal(current.scheduleSummary, 'Full 8CT (13:00–22:00)');
    assert.equal(current.branchSummary, 'Chiến Thắng');
    assert.equal(current.statusLabel, 'Chưa chấm công');
    assert.equal(current.statusTone, 'neutral');
    assert.equal(current.showShift2, false);
    assert.equal(current.in1, '');
    assert.equal(current.out1, '');
  });

  it('báo Chấm thiếu khi chỉ có In mà chưa có Out, và chỉ hiện Ca 2 khi thực sự có dữ liệu Ca 2', () => {
    const partialSingle = resolveCurrentAttendanceDisplay({
      actualRecord: {
        workScheduleName: 'Full 8CT',
        workScheduleTimes: ['13:00–22:00'],
        attendanceBranchName: 'Chiến Thắng',
      },
      dayHistoryRow: null,
      actualTimes: {
        ...EMPTY_ACTUAL,
        in1: '13:02',
        hasAny: true,
      },
    });
    assert.equal(partialSingle.statusLabel, 'Chấm thiếu');
    assert.equal(partialSingle.statusTone, 'amber');
    assert.equal(partialSingle.showShift2, false);

    const splitComplete = resolveCurrentAttendanceDisplay({
      actualRecord: {
        workScheduleName: 'Ca gãy',
        workScheduleTimes: ['08:00–12:00', '13:30–17:30'],
        attendanceBranchName: 'Nguyễn Khang',
      },
      dayHistoryRow: null,
      actualTimes: {
        in1: '07:58',
        out1: '12:01',
        in2: '13:29',
        out2: '17:32',
        hasAny: true,
        hasShift2: true,
      },
    });
    assert.equal(splitComplete.statusLabel, 'Đã chấm đủ');
    assert.equal(splitComplete.statusTone, 'mint');
    assert.equal(splitComplete.showShift2, true);
  });

  it('đánh dấu rõ Out chưa điền khi đơn bù công thiếu Out và chưa có giờ chấm Out thật, đồng thời ẩn Ca 2 rỗng', () => {
    const display = resolveProposedShiftsDisplay({
      requestType: 'MISSED_PUNCH',
      proposed: {
        in1: '01:00',
        out1: '',
        in2: '',
        out2: '',
      },
      actual: EMPTY_ACTUAL,
    });

    assert.equal(display.hasShift1, true);
    assert.equal(display.showShift2, false);
    assert.equal(display.shift2, null);
    assert.deepEqual(display.shift1.inSlot, { time: '01:00', source: 'proposed' });
    assert.deepEqual(display.shift1.outSlot, { time: '', source: 'missing' });
    assert.equal(display.hasMissingRequiredOut, true);
    assert.equal(display.hasMissingRequiredPunch, true);
  });

  it('hiển thị giờ Out từ chấm công hiện tại khi nhân viên chỉ đề xuất bổ sung giờ In còn thiếu', () => {
    const display = resolveProposedShiftsDisplay({
      requestType: 'MISSED_PUNCH',
      proposed: {
        in1: '13:00',
        out1: '',
        in2: '',
        out2: '',
      },
      actual: {
        ...EMPTY_ACTUAL,
        out1: '22:04',
        hasAny: true,
      },
    });

    assert.equal(display.showShift2, false);
    assert.deepEqual(display.shift1.inSlot, { time: '13:00', source: 'proposed' });
    assert.deepEqual(display.shift1.outSlot, { time: '22:04', source: 'actual_fallback' });
    assert.equal(display.hasMissingRequiredOut, false);
  });

  it('hiển thị đầy đủ cả Ca 1 và Ca 2 khi nhân viên đề xuất ca gãy 2 ca', () => {
    const display = resolveProposedShiftsDisplay({
      requestType: 'MISSED_PUNCH',
      proposed: {
        in1: '08:00',
        out1: '12:00',
        in2: '13:30',
        out2: '17:30',
      },
      actual: EMPTY_ACTUAL,
    });

    assert.equal(display.showShift2, true);
    assert.notEqual(display.shift2, null);
    assert.deepEqual(display.shift2?.inSlot, { time: '13:30', source: 'proposed' });
    assert.deepEqual(display.shift2?.outSlot, { time: '17:30', source: 'proposed' });
    assert.equal(display.hasMissingRequiredPunch, false);
  });

  it('không báo thiếu Out đối với đơn xin đi muộn (LATE_ARRIVAL) chỉ đề xuất giờ In', () => {
    const display = resolveProposedShiftsDisplay({
      requestType: 'LATE_ARRIVAL',
      proposed: {
        in1: '08:30',
        out1: '',
        in2: '',
        out2: '',
      },
      actual: EMPTY_ACTUAL,
    });

    assert.deepEqual(display.shift1.inSlot, { time: '08:30', source: 'proposed' });
    assert.deepEqual(display.shift1.outSlot, { time: '', source: 'not_applicable' });
    assert.equal(display.hasMissingRequiredOut, false);
  });

  it('chỉ cho phép đề xuất In/Out đối với quên chấm, bù công và các lỗi do ứng dụng/thiết bị', () => {
    for (const allowed of [
      'MISSED_PUNCH',
      'GPS_UNAVAILABLE',
      'GPS_PERMISSION_DENIED',
      'OUTSIDE_GEOFENCE',
      'CAMERA_PERMISSION_DENIED',
      'FACE_UNRECOGNIZED',
      'MANUAL_ATTENDANCE',
    ]) {
      assert.equal(canProposeInOutForType(allowed), true);
    }

    for (const forbidden of [
      'WRONG_SCHEDULE',
      'SCHEDULE_CHANGE',
      'OVERTIME',
      'LATE_ARRIVAL',
      'EARLY_LEAVE',
      'OTHER',
      '',
      null,
      undefined,
    ]) {
      assert.equal(canProposeInOutForType(forbidden), false);
    }
  });

  it('không báo đỏ Chưa điền trên các phiếu đã duyệt (APPROVED) hoặc từ chối (REJECTED)', () => {
    for (const finalizedStatus of ['APPROVED', 'REJECTED']) {
      const display = resolveProposedShiftsDisplay({
        requestType: 'MISSED_PUNCH',
        status: finalizedStatus,
        proposed: {
          in1: '01:00',
          out1: '',
          in2: '',
          out2: '',
        },
        actual: EMPTY_ACTUAL,
      });

      assert.deepEqual(display.shift1.inSlot, { time: '01:00', source: 'proposed' });
      assert.deepEqual(display.shift1.outSlot, { time: '', source: 'not_applicable' });
      assert.equal(display.hasMissingRequiredOut, false);
    }
  });
});
