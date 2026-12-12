import { Global, Module } from '@nestjs/common';
import { NotificationChannelsService } from './notification-channels.service';
import { NotificationService } from './notification.service';
import { WebPushService } from './web-push.service';

@Global()
@Module({
  providers: [NotificationChannelsService, WebPushService, NotificationService],
  exports: [NotificationChannelsService, WebPushService, NotificationService],
})
export class NotificationModule {}
