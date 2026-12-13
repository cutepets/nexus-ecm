import { Injectable } from '@nestjs/common';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { FcmPushService } from '../../core/notification/fcm-push.service';
import type {
  CheckoutReminderChannelAdapter,
  CheckoutReminderPayload,
  CheckoutReminderSendResult,
} from './checkout-reminder-channel';

/**
 * FCM native Android channel adapter for Carbon Orc's CheckoutReminderDispatcher.
 * Automatically stays in safe disabled/no-op mode when Firebase credentials are absent.
 */
@Injectable()
export class FcmCheckoutReminderChannel implements CheckoutReminderChannelAdapter {
  readonly channelKey = 'fcm';

  constructor(private readonly fcmPush: FcmPushService) {}

  isEnabled(): boolean {
    return this.fcmPush.isConfigured();
  }

  async send(payload: CheckoutReminderPayload): Promise<CheckoutReminderSendResult> {
    if (!this.fcmPush.isConfigured()) {
      return {
        delivered: false,
        channel: this.channelKey,
        skippedReason: 'fcm_disabled',
      };
    }

    const result = await this.fcmPush.sendToUsersNow([payload.userId], {
      type: 'ATTENDANCE_CHECKOUT_REMINDER',
      title: payload.title,
      body: payload.body,
      data: {
        actionUrl: payload.actionUrl,
        link: payload.actionUrl,
        attendanceId: payload.attendanceId,
        attendanceSessionId: payload.attendanceSessionId,
        workDate: payload.workDate,
        shiftSequence: payload.shiftSequence,
        shiftStartTime: payload.shiftStartTime,
        shiftEndTime: payload.shiftEndTime,
        stage: payload.stage,
      },
    });

    if (result.sent > 0) {
      return {
        delivered: true,
        channel: this.channelKey,
        externalMessageId: result.messageIds[0],
      };
    }

    return {
      delivered: false,
      channel: this.channelKey,
      skippedReason: result.failed > 0 ? 'fcm_delivery_failed' : 'no_registered_devices',
    };
  }
}
