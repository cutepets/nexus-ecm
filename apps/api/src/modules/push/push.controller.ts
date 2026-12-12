import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser, type RequestUser } from '../../common/decorators/current-user.decorator';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { WebPushService } from '../../core/notification/web-push.service';
// biome-ignore lint/style/useImportType: NestJS ValidationPipe requires runtime DTO metadata
import { SubscribePushDto, UnsubscribePushDto } from './dto/push.dto';

@ApiTags('push')
@ApiBearerAuth()
@Controller('push')
export class PushController {
  constructor(private readonly webPush: WebPushService) {}

  @Get('public-key')
  @ApiOperation({ summary: 'Get VAPID public key for browser Web Push subscription' })
  getPublicKey() {
    return this.webPush.getPublicKey();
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
}
