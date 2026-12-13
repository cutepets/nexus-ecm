import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Optional,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser, type RequestUser } from '../../common/decorators/current-user.decorator';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { FcmPushService } from '../../core/notification/fcm-push.service';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { WebPushService } from '../../core/notification/web-push.service';
// biome-ignore lint/style/useImportType: NestJS ValidationPipe requires runtime DTO metadata
import {
  RegisterPushDeviceDto,
  SubscribePushDto,
  TestPushDto,
  UnregisterPushDeviceDto,
  UnsubscribePushDto,
} from './dto/push.dto';

@ApiTags('push')
@ApiBearerAuth()
@Controller('push')
export class PushController {
  constructor(
    private readonly webPush: WebPushService,
    @Optional() private readonly fcmPush?: FcmPushService,
  ) {}

  @Get('public-key')
  @ApiOperation({ summary: 'Get VAPID public key for browser Web Push subscription' })
  getPublicKey() {
    return this.webPush.getPublicKey();
  }

  @Get('status')
  @ApiOperation({ summary: 'Get server Web Push & Android FCM push readiness status' })
  getStatus() {
    const webPushStatus = this.webPush.getPublicKey();
    const fcmStatus = this.fcmPush?.getStatus() ?? { enabled: false, projectId: null };
    return {
      webPushEnabled: webPushStatus.enabled,
      fcmEnabled: fcmStatus.enabled,
    };
  }

  @Post('subscribe')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Register or refresh a Web Push subscription for current user' })
  subscribe(@CurrentUser() user: RequestUser, @Body() dto: SubscribePushDto, @Req() req?: Request) {
    const headerUa =
      typeof req?.headers?.['user-agent'] === 'string' ? req.headers['user-agent'] : undefined;
    return this.webPush.subscribe(user.id, {
      endpoint: dto.endpoint,
      p256dh: dto.keys.p256dh,
      auth: dto.keys.auth,
      userAgent: dto.userAgent ?? headerUa ?? null,
    });
  }

  @Delete('subscribe')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove a Web Push subscription for current user' })
  unsubscribe(
    @CurrentUser() user: RequestUser,
    @Query('endpoint') queryEndpoint?: string,
    @Body() dto?: UnsubscribePushDto,
  ) {
    const endpoint = (queryEndpoint ?? dto?.endpoint ?? '').trim();
    if (!endpoint) {
      throw new BadRequestException('Thiếu endpoint cần hủy đăng ký.');
    }
    return this.webPush.unsubscribe(user.id, endpoint);
  }

  @Post('devices')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Register or refresh a native Android/iOS push token for current user' })
  registerDevice(@CurrentUser() user: RequestUser, @Body() dto: RegisterPushDeviceDto) {
    if (!this.fcmPush) {
      throw new BadRequestException('Dịch vụ push thiết bị chưa được khởi tạo.');
    }
    return this.fcmPush.registerDevice(user.id, user.employeeId, dto);
  }

  @Delete('devices')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Unregister a native device push token (called on logout)' })
  unregisterDevice(
    @CurrentUser() user: RequestUser,
    @Query('token') queryToken?: string,
    @Body() dto?: UnregisterPushDeviceDto,
  ) {
    if (!this.fcmPush) {
      return { unregistered: true, deletedCount: 0 };
    }
    const token = (queryToken ?? dto?.token ?? '').trim();
    if (!token) {
      throw new BadRequestException('Thiếu token thiết bị cần hủy đăng ký.');
    }
    return this.fcmPush.unregisterDevice(user.id, token);
  }

  @Post('test')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send a test push notification to current user devices (FCM & Web Push)',
  })
  async sendTest(@CurrentUser() user: RequestUser, @Body() dto?: TestPushDto) {
    const fcmResult = this.fcmPush
      ? await this.fcmPush.sendTestToUser(user.id, {
          token: dto?.token,
          title: dto?.title,
          body: dto?.body,
        })
      : { fcmEnabled: false, sent: 0, removed: 0, failed: 0, message: 'FCM chưa bật.' };

    const webPushResult = this.webPush.isConfigured()
      ? await this.webPush.sendToUsersNow([user.id], {
          type: 'PUSH_TEST',
          title: dto?.title?.trim() || 'Kiểm tra thông báo Cutepets HR',
          body: dto?.body?.trim() || 'Thiết bị đã sẵn sàng nhận thông báo chấm công và phê duyệt.',
          data: { actionUrl: '/dashboard/thong-bao' },
        })
      : { sent: 0, removed: 0, failed: 0 };

    return {
      fcm: fcmResult,
      webPush: {
        enabled: this.webPush.isConfigured(),
        ...webPushResult,
      },
      sentTotal: fcmResult.sent + webPushResult.sent,
    };
  }
}
