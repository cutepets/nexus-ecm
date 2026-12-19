import { Module } from '@nestjs/common';
import { CompensationController } from './compensation/compensation.controller';
import { CompensationService } from './compensation/compensation.service';
import { DailyAttendanceCalculator } from './payslips/daily-attendance.calculator';
import { EffectiveAttendanceResolver } from '../attendance/effective-attendance.resolver';
import { PayslipCalculationEngine } from './payslips/payslip-calculation.engine';
import { PayslipConfirmationAutomationService } from './payslips/payslip-confirmation-automation.service';
import { PayslipDisputesService } from './payslips/payslip-disputes.service';
import { PayslipPdfService } from './payslips/payslip-pdf.service';
import { PayslipRecalcWorkerService } from './payslips/payslip-recalc.worker';
import { PayslipSyncModule } from './payslips/payslip-sync.module';
import { PayslipsController } from './payslips/payslips.controller';
import { PayslipsService } from './payslips/payslips.service';
import { PayrollPeriodsController } from './periods/payroll-periods.controller';
import { PayrollPeriodsService } from './periods/payroll-periods.service';
import { PayrollReportsController } from './reports/payroll-reports.controller';
import { PayrollReportsService } from './reports/payroll-reports.service';
import { SalaryAdvancesController } from './salary-advances/salary-advances.controller';
import { SalaryAdvancesService } from './salary-advances/salary-advances.service';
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
    SalaryAdvancesController,
    PayrollPeriodsController,
    PayrollReportsController,
  ],
  providers: [
    EffectiveAttendanceResolver,
    DailyAttendanceCalculator,
    PayslipCalculationEngine,
    PayslipConfirmationAutomationService,
    PayslipDisputesService,
    PayslipPdfService,
    PayslipRecalcWorkerService,
    PayslipsService,
    SalaryAdvancesService,
    PayrollPeriodsService,
    PayrollReportsService,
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
    PayslipConfirmationAutomationService,
    PayslipDisputesService,
    PayslipPdfService,
    PayslipRecalcWorkerService,
    PayslipsService,
    SalaryAdvancesService,
    PayrollPeriodsService,
    PayrollReportsService,
    CompensationService,
    PayrollSettingsService,
    CutoffReminderAutomationService,
    RewardPenaltyService,
    RewardPenaltyReasonsService,
  ],
})
export class PayrollModule {}
