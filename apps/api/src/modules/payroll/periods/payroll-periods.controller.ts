import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  CurrentUser,
  RequestUser,
} from '../../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../../common/decorators/require-permissions.decorator';
import { AuditContext } from '../../../core/audit/audit.service';
import { PAYSLIP_PERMISSIONS } from '../payslips/dto/payslip.types';
import {
  ListPayrollPeriodsQueryDto,
  LockPayrollPeriodDto,
  UnlockPayrollPeriodDto,
} from './dto/payroll-period.dto';
import { PayrollPeriodsService } from './payroll-periods.service';

@ApiTags('payroll')
@ApiBearerAuth()
@Controller('payroll/periods')
export class PayrollPeriodsController {
  constructor(private readonly periods: PayrollPeriodsService) {}

  @Get()
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary: 'List payroll periods and their lock status (OPEN | LOCKED)',
  })
  list(
    @Query() query: ListPayrollPeriodsQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.periods.list(query, user);
  }

  @Get(':payrollMonth')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Get payroll period status (OPEN | LOCKED), payslip counts by status, and timesheet period status for YYYY-MM',
  })
  getByMonth(
    @Param('payrollMonth') payrollMonth: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.periods.getByMonth(payrollMonth, user);
  }

  @Post(':payrollMonth/lock')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.PAY)
  @ApiOperation({
    summary:
      'Lock a payroll period (OPEN -> LOCKED; Admin/HR only; blocks all payslip & salary advance mutations in that month)',
  })
  lock(
    @Param('payrollMonth') payrollMonth: string,
    @Body() dto: LockPayrollPeriodDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.periods.lock(
      payrollMonth,
      dto,
      user,
      this.auditContext(user, req),
    );
  }

  @Post(':payrollMonth/unlock')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.REOPEN)
  @ApiOperation({
    summary:
      'Unlock a locked payroll period (LOCKED -> OPEN; Admin only; mandatory reason)',
  })
  unlock(
    @Param('payrollMonth') payrollMonth: string,
    @Body() dto: UnlockPayrollPeriodDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.periods.unlock(
      payrollMonth,
      dto,
      user,
      this.auditContext(user, req),
    );
  }

  private auditContext(user: RequestUser, req?: Request): AuditContext {
    const ua = req?.headers?.['user-agent'];
    return {
      actorId: user.id,
      ip: req?.ip,
      ua: Array.isArray(ua) ? ua[0] : ua,
    };
  }
}
