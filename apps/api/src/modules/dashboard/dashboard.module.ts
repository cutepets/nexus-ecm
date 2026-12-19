import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { NotificationsService } from './notifications.service';
import { SearchService } from './search.service';
import { CalendarService } from './calendar.service';
import { EffectiveAttendanceResolver } from '../attendance/effective-attendance.resolver';

@Module({
  controllers: [DashboardController],
  providers: [
    DashboardService,
    NotificationsService,
    SearchService,
    CalendarService,
    EffectiveAttendanceResolver,
  ],
})
export class DashboardModule {}
