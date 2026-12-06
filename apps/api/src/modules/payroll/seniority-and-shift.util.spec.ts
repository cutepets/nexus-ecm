import {
  computeOfficialDateIso,
  computeSeniorityFromPaidMonths,
  computeWorkScheduleHours,
  extractOnLeaveIntervalsFromHistory,
  repairUtf8Mojibake,
} from './seniority-and-shift.util';

describe('seniority-and-shift.util', () => {
  it('computes fixed shift hours accurately for single and split shifts', () => {
    expect(computeWorkScheduleHours({ startTime: '13:00', endTime: '17:00' })).toBe(4);
    expect(computeWorkScheduleHours({ startTime: '08:00', endTime: '13:00' })).toBe(5);
    expect(
      computeWorkScheduleHours({
        startTime: '08:00',
        endTime: '13:00',
        secondStartTime: '17:00',
        secondEndTime: '22:00',
      }),
    ).toBe(10);
  });

  it('auto-computes officialDate from joinDate and probationDays', () => {
    expect(computeOfficialDateIso('2026-11-21', 20)).toBe('2026-12-11');
    expect(computeOfficialDateIso('2026-11-21', 0)).toBe('2026-11-21');
  });

  it('excludes ON_LEAVE (maternity leave) and unpaid months when computing paid seniority years', () => {
    const history = [
      {
        effectiveDate: '2026-07-01',
        changeType: 'WORK_STATUS',
        changes: [{ field: 'workStatus', before: 'Chính thức', after: 'Tạm nghỉ' }],
      },
      {
        effectiveDate: '2027-01-01',
        changeType: 'WORK_STATUS',
        changes: [{ field: 'workStatus', before: 'Tạm nghỉ', after: 'Chính thức' }],
      },
    ];
    const intervals = extractOnLeaveIntervalsFromHistory(history, 'PERMANENT');
    expect(intervals).toEqual([{ startIso: '2026-07-01', endIso: '2027-01-01' }]);

    // 1.5 years worked (2025-01-01..2026-06-30 = 18 months) + 6 months ON_LEAVE (2026-07-01..2026-12-31)
    // -> still 18 paid months = 1 completed year (NOT 2 years!)
    const afterLeave = computeSeniorityFromPaidMonths({
      joinDateIso: '2025-01-01',
      targetDateIso: '2026-12-31',
      onLeaveIntervals: intervals,
      seniorityAllowancePerYear: 50000,
    });
    expect(afterLeave.paidMonths).toBe(18);
    expect(afterLeave.completedYears).toBe(1);
    expect(afterLeave.seniorityAllowance).toBe(50000);

    // Works 6 more paid months (2027-01-01..2027-06-30) -> 24 paid months = 2 completed years -> 100,000đ/month
    const afterSixMoreMonths = computeSeniorityFromPaidMonths({
      joinDateIso: '2025-01-01',
      targetDateIso: '2027-06-30',
      onLeaveIntervals: intervals,
      seniorityAllowancePerYear: 50000,
    });
    expect(afterSixMoreMonths.paidMonths).toBe(24);
    expect(afterSixMoreMonths.completedYears).toBe(2);
    expect(afterSixMoreMonths.seniorityAllowance).toBe(100000);

    // Unpaid payslip month (0 work, 0 pay) is also excluded
    const withUnpaidPayslip = computeSeniorityFromPaidMonths({
      joinDateIso: '2025-01-01',
      targetDateIso: '2027-06-30',
      onLeaveIntervals: intervals,
      unpaidPayslipMonths: new Set(['2027-06']),
      seniorityAllowancePerYear: 50000,
    });
    expect(withUnpaidPayslip.paidMonths).toBe(23);
    expect(withUnpaidPayslip.completedYears).toBe(1);
  });

  it('repairs CP1252-mangled Vietnamese UTF-8 notes without altering valid UTF-8', () => {
    const garbled =
      'Há»\u201c sÆ¡ lÆ°Æ¡ng thá»­ nghiá»\u2021m GÄ\u00903 (Part-time Ä\u2018ang Thá»­ viá»\u2021c 80% Ä\u2018áº¿n 2026-12-10)';
    expect(repairUtf8Mojibake(garbled)).toBe(
      'Hồ sơ lương thử nghiệm GĐ3 (Part-time đang Thử việc 80% đến 2026-12-10)',
    );
    expect(repairUtf8Mojibake('Khởi tạo từ hồ sơ nhân viên')).toBe(
      'Khởi tạo từ hồ sơ nhân viên',
    );
  });
});
