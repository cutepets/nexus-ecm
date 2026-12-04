import { Module } from '@nestjs/common';
import { CompensationController } from './compensation/compensation.controller';
import { CompensationService } from './compensation/compensation.service';
import { PayrollSettingsController } from './settings/payroll-settings.controller';
import { PayrollSettingsService } from './settings/payroll-settings.service';
import { TimesheetsController } from './timesheets.controller';
import { TimesheetsService } from './timesheets.service';

@Module({
  controllers: [
    TimesheetsController,
    CompensationController,
    PayrollSettingsController,
  ],
  providers: [
    TimesheetsService,
    CompensationService,
    PayrollSettingsService,
  ],
  exports: [CompensationService, PayrollSettingsService],
})
export class PayrollModule {}
