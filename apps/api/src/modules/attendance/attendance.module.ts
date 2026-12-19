import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { AttendanceCheckoutReminderService } from './attendance-checkout-reminder.service';
import { AttendanceService } from './attendance.service';
import { ArcFaceService } from './arcface.service';
import { EffectiveAttendanceResolver } from './effective-attendance.resolver';
import {
  CHECKOUT_REMINDER_EXTRA_CHANNELS,
  CheckoutReminderDispatcher,
  InAppCheckoutReminderChannel,
} from './checkout-reminder-channel';
import { FaceController } from './face.controller';
import { FaceService } from './face.service';
import { FcmCheckoutReminderChannel } from './fcm-checkout-reminder.channel';
import { SchedulesService } from './schedules.service';
import { ScheduleResolverService } from './schedule-resolver.service';
import { WorkRosterService } from './work-roster.service';
import { WorkRosterAutomationService } from './work-roster-automation.service';
import { NotificationModule } from '../../core/notification/notification.module';
import { LeaveModule } from '../leave/leave.module';

@Module({
  imports: [NotificationModule, LeaveModule],
  controllers: [AttendanceController, FaceController],
  providers: [
    EffectiveAttendanceResolver,
    ArcFaceService,
    AttendanceService,
    FaceService,
    SchedulesService,
    ScheduleResolverService,
    WorkRosterService,
    WorkRosterAutomationService,
    InAppCheckoutReminderChannel,
    FcmCheckoutReminderChannel,
    {
      provide: CHECKOUT_REMINDER_EXTRA_CHANNELS,
      useFactory: (fcmChannel: FcmCheckoutReminderChannel) => [fcmChannel],
      inject: [FcmCheckoutReminderChannel],
    },
    CheckoutReminderDispatcher,
    AttendanceCheckoutReminderService,
  ],
  exports: [EffectiveAttendanceResolver],
})
export class AttendanceModule {}
