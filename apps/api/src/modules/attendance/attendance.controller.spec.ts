import { ForbiddenException } from '@nestjs/common';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { SchedulesService } from './schedules.service';
import { WorkRosterService } from './work-roster.service';

describe('AttendanceController.summary', () => {
  function createController(summaryResult: unknown = { present: 3 }) {
    const attendance = {
      summary: jest.fn().mockResolvedValue(summaryResult),
    };
    const schedules = {};
    const rosters = {};
    const controller = new AttendanceController(
      attendance as unknown as AttendanceService,
      schedules as unknown as SchedulesService,
      rosters as unknown as WorkRosterService,
    );
    return { controller, attendance };
  }

  it('throws ForbiddenException with Vietnamese message "Không được phép" for non-privileged users', () => {
    const { controller, attendance } = createController();
    const regularUser: RequestUser = {
      id: 'user-emp-1',
      email: 'emp@nexus.local',
      roles: ['employee'],
      permissions: ['attendance:read'],
      permissionScopes: { 'attendance:read': 'SELF' },
      employeeId: 'emp-1',
    };

    expect(() => controller.summary('2026-12-04', regularUser)).toThrow(ForbiddenException);
    expect(() => controller.summary('2026-12-04', regularUser)).toThrow('Không được phép');
    expect(attendance.summary).not.toHaveBeenCalled();
  });

  it('delegates to AttendanceService.summary for privileged users', async () => {
    const expected = { date: '2026-12-04', present: 5 };
    const { controller, attendance } = createController(expected);
    const adminUser: RequestUser = {
      id: 'user-admin',
      email: 'admin@nexus.local',
      roles: ['admin'],
      permissions: ['attendance:read', 'attendance:update'],
      permissionScopes: { 'attendance:update': 'ALL' },
      isSuperAdmin: true,
    };

    await expect(controller.summary('2026-12-04', adminUser)).resolves.toEqual(expected);
    expect(attendance.summary).toHaveBeenCalledWith('2026-12-04');
  });
});
