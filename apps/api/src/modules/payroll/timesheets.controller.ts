import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, RequestUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import {
  CreateTimesheetPeriodDto,
  ReopenTimesheetPeriodDto,
  TimesheetQueryDto,
} from './dto/timesheet.dto';
import { TimesheetsService } from './timesheets.service';

@ApiTags('timesheets')
@ApiBearerAuth()
@Controller('timesheets')
export class TimesheetsController {
  constructor(private readonly timesheets: TimesheetsService) {}

  @Get()
  @RequirePermissions('timesheet:read')
  list() {
    return this.timesheets.list();
  }

  @Post()
  @RequirePermissions('timesheet:create')
  create(@Body() dto: CreateTimesheetPeriodDto, @CurrentUser() user: RequestUser) {
    return this.timesheets.create(dto.startDate, dto.endDate, { actorId: user.id });
  }

  @Get('entries/:entryId')
  @RequirePermissions('timesheet:read')
  @ApiOperation({
    summary: 'Read detailed timesheet entry with attendance, sessions, and correction requests',
  })
  entryDetail(@Param('entryId') entryId: string, @CurrentUser() user: RequestUser) {
    return this.timesheets.getEntryDetail(entryId, user);
  }

  @Get(':id/entries')
  @RequirePermissions('timesheet:read')
  entries(
    @Param('id') id: string,
    @Query() query: TimesheetQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.timesheets.entries(id, query.employeeId, user);
  }

  @Post(':id/recalculate')
  @RequirePermissions('timesheet:update')
  @ApiOperation({
    summary: 'Rebuild draft/review timesheet entries from immutable attendance sessions',
  })
  recalculate(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.timesheets.recalculate(id, { actorId: user.id });
  }

  @Put(':id/submit-review')
  @RequirePermissions('timesheet:update')
  submitReview(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.timesheets.submitReview(id, { actorId: user.id });
  }

  @Put(':id/lock')
  @RequirePermissions('timesheet:update')
  lock(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.timesheets.lock(id, { actorId: user.id });
  }

  @Put(':id/reopen')
  @RequirePermissions('timesheet:update')
  reopen(
    @Param('id') id: string,
    @Body() dto: ReopenTimesheetPeriodDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.timesheets.reopen(id, dto.reason, { actorId: user.id });
  }

  @Delete(':id')
  @RequirePermissions('timesheet:delete')
  remove(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.timesheets.remove(id, { actorId: user.id });
  }
}
