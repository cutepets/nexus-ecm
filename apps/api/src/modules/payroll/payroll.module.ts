import { Module } from '@nestjs/common';
import { CompensationController } from './compensation/compensation.controller';
import { CompensationService } from './compensation/compensation.service';
import { DailyAttendanceCalculator } from './payslips/daily-attendance.calculator';
import { PayslipCalculationEngine } from './payslips/payslip-calculation.engine';
import { PayslipRecalcWorkerService } from './payslips/payslip-recalc.worker';
import { PayslipSyncModule } from './payslips/payslip-sync.module';
import { PayslipsController } from './payslips/payslips.controller';
import { PayslipsService } from './payslips/payslips.service';
import { RewardPenaltyController } from './reward-penalty/reward-penalty.controller';
import { RewardPenaltyReasonsController } from './reward-penalty/reward-penalty-reasons.controller';
import { RewardPenaltyReasonsService } from './reward-penalty/reward-penalty-reasons.service';
import { RewardPenaltyService } from './reward-penalty/reward-penalty.service';
import { CutoffReminderAutomationService } from './settings/cutoff-reminder-automation.service';
import {
  PayrollSettingsController,
  SettingsAttendancePenaltiesController,
  SettingsPayrollCutoffController,
} from './settings/payroll-settings.controller';
import { PayrollSettingsService } from './settings/payroll-settings.service';
import { TimesheetsController } from './timesheets.controller';
import { TimesheetsService } from './timesheets.service';

@Module({
  imports: [PayslipSyncModule],
  controllers: [
    TimesheetsController,
    CompensationController,
    PayrollSettingsController,
    SettingsAttendancePenaltiesController,
    SettingsPayrollCutoffController,
    RewardPenaltyController,
    RewardPenaltyReasonsController,
    PayslipsController,
  ],
  providers: [
    DailyAttendanceCalculator,
    PayslipCalculationEngine,
    PayslipRecalcWorkerService,
    PayslipsService,
    TimesheetsService,
    CompensationService,
    PayrollSettingsService,
    CutoffReminderAutomationService,
    RewardPenaltyService,
    RewardPenaltyReasonsService,
  ],
  exports: [
    PayslipSyncModule,
    DailyAttendanceCalculator,
    PayslipCalculationEngine,
    PayslipRecalcWorkerService,
    PayslipsService,
    CompensationService,
    PayrollSettingsService,
    CutoffReminderAutomationService,
    RewardPenaltyService,
    RewardPenaltyReasonsService,
  ],
})
export class PayrollModule {}
