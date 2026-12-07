import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  RequestUser,
} from '../../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../../common/decorators/require-permissions.decorator';
import { PAYSLIP_PERMISSIONS, PayrollFundReportQueryDto } from '../payslips/dto';
import { PayrollReportsService } from './payroll-reports.service';

@ApiTags('payroll')
@ApiBearerAuth()
@Controller('payroll/reports')
export class PayrollReportsController {
  constructor(private readonly reports: PayrollReportsService) {}

  @Get('fund')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Monthly & branch payroll fund report with month-over-month comparison, trend, and outstanding salary advance/debt statistics (ALL/BRANCH only; forbids SELF)',
  })
  getFundReport(
    @Query() query: PayrollFundReportQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.reports.getFundReport(query, user);
  }
}
