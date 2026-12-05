import { Global, Module } from '@nestjs/common';
import { NotificationChannelsService } from './notification-channels.service';
import { NotificationService } from './notification.service';

@Global()
@Module({
  providers: [NotificationChannelsService, NotificationService],
  exports: [NotificationChannelsService, NotificationService],
})
export class NotificationModule {}
