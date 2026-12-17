import { describe, expect, it } from 'vitest';
import {
  canReturnToWork,
  formatUpcomingExitBadgeLabel,
  hasUpcomingExit,
} from './employee-date-marker';
import { getEmploymentUpdateChoices } from './employment-update-dialog';

describe('Employee upcoming exit & RETURN_TO_WORK UI helpers', () => {
  const dec17Vn = new Date('2026-12-17T03:00:00.000Z'); // 2026-12-17 10:00+07
  const dec20Vn = new Date('2026-12-19T17:00:00.000Z'); // 2026-12-20 00:00+07

  it('detects upcoming exit only when active and exitDate > today (UTC+7)', () => {
    expect(hasUpcomingExit('PERMANENT', '2026-12-20', dec17Vn)).toBe(true);
    expect(hasUpcomingExit('PROBATION', '2026-12-20T00:00:00.000Z', dec17Vn)).toBe(true);
    expect(hasUpcomingExit('PERMANENT', '2026-12-20', dec20Vn)).toBe(false);
    expect(hasUpcomingExit('INACTIVE', '2026-12-20', dec17Vn)).toBe(false);
    expect(hasUpcomingExit('PERMANENT', null, dec17Vn)).toBe(false);
  });

  it('formats orange warning badge label as "Sắp nghỉ: dd/mm/yyyy"', () => {
    expect(formatUpcomingExitBadgeLabel('2026-12-20')).toBe('Sắp nghỉ: 20/12/2026');
    expect(formatUpcomingExitBadgeLabel('2026-12-20T00:00:00.000Z')).toBe('Sắp nghỉ: 20/12/2026');
  });

  it('shows "Quay lại làm việc" for BOTH MANAGER and ADMIN when INACTIVE, ON_LEAVE, or upcoming exit', () => {
    for (const canFullEmployment of [false, true]) {
      expect(
        getEmploymentUpdateChoices({
          canFullEmployment,
          currentStatus: 'INACTIVE',
          now: dec17Vn,
        }).some((c) => c.value === 'RETURN_TO_WORK' && c.label === 'Quay lại làm việc'),
      ).toBe(true);

      expect(
        getEmploymentUpdateChoices({
          canFullEmployment,
          currentStatus: 'ON_LEAVE',
          now: dec17Vn,
        }).some((c) => c.value === 'RETURN_TO_WORK'),
      ).toBe(true);

      expect(
        getEmploymentUpdateChoices({
          canFullEmployment,
          currentStatus: 'PERMANENT',
          currentExitDate: '2026-12-20',
          now: dec17Vn,
        }).some((c) => c.value === 'RETURN_TO_WORK'),
      ).toBe(true);

      expect(
        getEmploymentUpdateChoices({
          canFullEmployment,
          currentStatus: 'PERMANENT',
          currentExitDate: null,
          now: dec17Vn,
        }).some((c) => c.value === 'RETURN_TO_WORK'),
      ).toBe(false);
    }
  });

  it('computes canReturnToWork consistently', () => {
    expect(canReturnToWork('INACTIVE', null, dec17Vn)).toBe(true);
    expect(canReturnToWork('ON_LEAVE', null, dec17Vn)).toBe(true);
    expect(canReturnToWork('ABANDONED', null, dec17Vn)).toBe(true);
    expect(canReturnToWork('PERMANENT', '2026-12-20', dec17Vn)).toBe(true);
    expect(canReturnToWork('PERMANENT', null, dec17Vn)).toBe(false);
  });
});
