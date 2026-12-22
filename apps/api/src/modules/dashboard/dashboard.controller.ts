import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { DashboardService } from './dashboard.service';
import { NotificationsService } from './notifications.service';
import { SearchService } from './search.service';
import { CalendarService } from './calendar.service';
import { BroadcastNotificationDto, ListNotificationsQueryDto } from './dto/notifications.dto';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import {
  CurrentUser,
  permissionScope,
  RequestUser,
} from '../../common/decorators/current-user.decorator';

@ApiTags('dashboard')
@ApiBearerAuth()
@Controller()
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly notifications: NotificationsService,
    private readonly search: SearchService,
    private readonly calendar: CalendarService,
  ) {}

  // ---- Dashboard ----
  @Get('dashboard/summary')
  @RequirePermissions('dashboard:read')
  @ApiOperation({ summary: 'Executive KPI summary' })
  summary() {
    return this.dashboard.summary();
  }

  // ---- Shared calendar ----
  @Get('calendar')
  @RequirePermissions('dashboard:read')
  @ApiOperation({ summary: 'Company calendar: deadlines, leaves, milestones, holidays' })
  calendarEvents(@Query('from') from?: string, @Query('to') to?: string) {
    return this.calendar.events(from, to);
  }

  @Get('dashboard/activity')
  @RequirePermissions('dashboard:read')
  activity() {
    return this.dashboard.recentActivity();
  }

  // ---- Global search ----
  @Get('search')
  @ApiOperation({ summary: 'Global search across core entities' })
  globalSearch(@Query('q') q: string) {
    return this.search.search(q ?? '');
  }

  // ---- Audit log viewer ----
  @Get('audit-logs')
  @RequirePermissions('audit:read')
  auditLogs(
    @CurrentUser() user: RequestUser,
    @Query('entity') entity?: string,
    @Query('entityType') entityType?: string,
    @Query('action') action?: string,
    @Query('actorId') actorId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('search') search?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortOrder') sortOrder?: string,
  ) {
    if (permissionScope(user, 'audit:read') !== 'ALL') {
      throw new ForbiddenException(
        'Cần quyền audit:read phạm vi toàn công ty để xem lịch sử thao tác',
      );
    }
    const parsedPage = page ? Number(page) : undefined;
    const parsedPageSize = pageSize ? Number(pageSize) : undefined;
    return this.dashboard.auditLogsPage({
      entity: entity?.trim() || entityType?.trim(),
      action,
      actorId,
      search,
      page: Number.isFinite(parsedPage) ? parsedPage : undefined,
      pageSize: Number.isFinite(parsedPageSize) ? parsedPageSize : undefined,
      sortBy,
      sortOrder,
    });
  }

  // ---- Notifications (static routes MUST be declared BEFORE `:id` routes) ----
  @Get('notifications')
  @RequirePermissions('notification:read')
  @ApiOperation({ summary: 'List current user notifications with pagination & filter' })
  myNotifications(@CurrentUser() user: RequestUser, @Query() query: ListNotificationsQueryDto) {
    return this.notifications.list(user.id, query);
  }

  @Get('notifications/unread-count')
  @RequirePermissions('notification:read')
  @ApiOperation({ summary: 'Get unread notification count for current user' })
  unreadCount(@CurrentUser() user: RequestUser) {
    return this.notifications.unreadCount(user.id);
  }

  @Patch('notifications/read-all')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('notification:read')
  @ApiOperation({ summary: 'Mark all notifications of current user as read (PATCH)' })
  markAllReadPatch(@CurrentUser() user: RequestUser) {
    return this.notifications.markAllRead(user.id);
  }

  @Post('notifications/read-all')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('notification:read')
  @ApiOperation({ summary: 'Mark all notifications of current user as read (POST compatibility)' })
  markAllRead(@CurrentUser() user: RequestUser) {
    return this.notifications.markAllRead(user.id);
  }

  @Post('notifications/broadcast')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('notification:read')
  @ApiOperation({
    summary: 'Broadcast internal notification (Admin: ALL/BRANCH, Manager: own BRANCH)',
  })
  broadcastNotification(
    @Body() dto: BroadcastNotificationDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    const ip =
      (typeof req?.headers?.['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
        : undefined) ?? req?.ip;
    const ua =
      typeof req?.headers?.['user-agent'] === 'string' ? req.headers['user-agent'] : undefined;
    return this.notifications.broadcast(dto, user, { actorId: user.id, ip, ua });
  }

  @Patch('notifications/:id/read')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('notification:read')
  @ApiOperation({ summary: 'Mark a single notification of current user as read (PATCH)' })
  markReadPatch(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.notifications.markRead(user.id, id);
  }

  @Post('notifications/:id/read')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('notification:read')
  @ApiOperation({
    summary: 'Mark a single notification of current user as read (POST compatibility)',
  })
  markRead(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.notifications.markRead(user.id, id);
  }
}
