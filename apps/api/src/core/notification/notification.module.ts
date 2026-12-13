import { Global, Module } from '@nestjs/common';
import { FcmPushService } from './fcm-push.service';
import { NotificationChannelsService } from './notification-channels.service';
import { NotificationService } from './notification.service';
import { WebPushService } from './web-push.service';

@Global()
@Module({
  providers: [NotificationChannelsService, WebPushService, FcmPushService, NotificationService],
  exports: [NotificationChannelsService, WebPushService, FcmPushService, NotificationService],
})
export class NotificationModule {}
