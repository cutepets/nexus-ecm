import {
  Logger,
  type MiddlewareConsumer,
  Module,
  type NestModule,
  type OnModuleInit,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ErrorCaptureLogger } from './error-capture.logger';
import { ErrorLogController } from './error-log.controller';
import { ErrorLogFilter } from './error-log.filter';
import { ErrorLogService } from './error-log.service';
import { ErrorLogQueryService } from './error-log-query.service';
import { requestIdMiddleware } from './request-context';

@Module({
  controllers: [ErrorLogController],
  providers: [
    ErrorLogService,
    ErrorLogQueryService,
    { provide: APP_FILTER, useClass: ErrorLogFilter },
  ],
})
export class ErrorLogModule implements NestModule, OnModuleInit {
  constructor(private readonly errorLog: ErrorLogService) {}

  onModuleInit() {
    Logger.overrideLogger(new ErrorCaptureLogger(this.errorLog));
  }

  configure(consumer: MiddlewareConsumer) {
    consumer.apply(requestIdMiddleware).forRoutes('*');
  }
}
