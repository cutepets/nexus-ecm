import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type RequestUser } from '../../common/decorators/current-user.decorator';
import { AdminOnlyGuard } from './admin-only.guard';
import { pathPattern } from './error-fingerprint.util';
// biome-ignore lint/style/useImportType: NestJS ValidationPipe requires runtime class metadata
import { ListErrorLogsDto, ReportWebErrorDto, ResolveErrorLogDto } from './error-log.dto';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { ErrorLogQueryService } from './error-log-query.service';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { ErrorLogService } from './error-log.service';
import type { ErrorRequest } from './request-context';

const KIND_CODE = {
  crash: 'ERR_WEB_CRASH',
  script: 'ERR_WEB_SCRIPT',
  rejection: 'ERR_WEB_PROMISE',
  network: 'ERR_WEB_NETWORK',
  gateway: 'ERR_WEB_GATEWAY',
} as const;

@ApiTags('error-logs')
@ApiBearerAuth()
@Controller('error-logs')
export class ErrorLogController {
  constructor(
    private readonly errorLog: ErrorLogService,
    private readonly queries: ErrorLogQueryService,
  ) {}

  @Post('web')
  @HttpCode(204)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async report(@Body() dto: ReportWebErrorDto, @Req() req: ErrorRequest) {
    const { kind, level, ageMs, ...rest } = dto;
    const path = dto.path ? pathPattern(dto.path) : undefined;
    const apiCall = dto.method && path ? `${dto.method} ${path}` : undefined;
    await this.errorLog.record(
      {
        ...rest,
        source: 'web',
        level: level ?? 'error',
        occurredAt: ageMs ? new Date(Date.now() - ageMs) : undefined,
        errorCode: KIND_CODE[kind],
        location: apiCall ?? dto.screen ?? '?',
        path,
        requestId: dto.requestId ?? req.requestId,
      },
      req,
    );
  }

  @Get()
  @UseGuards(AdminOnlyGuard)
  list(@Query() query: ListErrorLogsDto) {
    return this.queries.list(query);
  }

  @Get(':id')
  @UseGuards(AdminOnlyGuard)
  detail(@Param('id') id: string) {
    return this.queries.detail(id);
  }

  @Patch(':id')
  @UseGuards(AdminOnlyGuard)
  resolve(
    @Param('id') id: string,
    @Body() dto: ResolveErrorLogDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.queries.resolve(id, dto, user.id);
  }
}
