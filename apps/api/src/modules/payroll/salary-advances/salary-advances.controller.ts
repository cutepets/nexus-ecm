import {
  Body,
  Controller,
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
import {
  CurrentUser,
  RequestUser,
} from '../../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../../common/decorators/require-permissions.decorator';
import { AuditContext } from '../../../core/audit/audit.service';
import { PAYSLIP_PERMISSIONS } from '../payslips/dto/payslip.types';
import {
  AdvanceDebtLedgerQueryDto,
  CancelSalaryAdvanceDto,
  CreateSalaryAdvanceDto,
  ListSalaryAdvancesQueryDto,
  UpdateSalaryAdvanceDto,
} from './dto/salary-advance.dto';
import { SalaryAdvancesService } from './salary-advances.service';

@ApiTags('payroll')
@ApiBearerAuth()
@Controller('payroll/salary-advances')
export class SalaryAdvancesController {
  constructor(private readonly salaryAdvances: SalaryAdvancesService) {}

  // ===========================================================================
  // Static routes MUST be declared BEFORE `:id` routes!
  // ===========================================================================

  @Get()
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'List salary advances (ALL/BRANCH/SELF scoped) with filters by year, month, payrollMonth, branchId, employeeId, status',
  })
  list(
    @Query() query: ListSalaryAdvancesQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.salaryAdvances.list(query, user);
  }

  @Get('me')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary: 'List current employee own salary advances (SELF scope)',
  })
  listMyAdvances(
    @Query() query: ListSalaryAdvancesQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.salaryAdvances.list(query, user, { selfOnly: true });
  }

  @Get('me/ledger')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Get current employee own salary advance & debt ledger (totalAdvanced, totalDeducted, carryOverDebt, history)',
  })
  getMyLedger(
    @Query('year') year: string | undefined,
    @CurrentUser() user: RequestUser,
  ) {
    const parsedYear = year ? Number(year) : undefined;
    return this.salaryAdvances.getEmployeeLedger(user.employeeId ?? '', user, {
      selfOnly: true,
      year:
        parsedYear && Number.isInteger(parsedYear) ? parsedYear : undefined,
    });
  }

  @Get('ledger')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'List per-employee salary advance & debt ledger summaries (ALL/BRANCH/SELF scoped)',
  })
  listLedger(
    @Query() query: AdvanceDebtLedgerQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.salaryAdvances.listLedger(query, user);
  }

  @Get('ledger/:employeeId')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Get detailed salary advance & debt ledger for a single employee (ALL/BRANCH/SELF scoped)',
  })
  getEmployeeLedger(
    @Param('employeeId') employeeId: string,
    @Query('year') year: string | undefined,
    @CurrentUser() user: RequestUser,
  ) {
    const parsedYear = year ? Number(year) : undefined;
    return this.salaryAdvances.getEmployeeLedger(employeeId, user, {
      year:
        parsedYear && Number.isInteger(parsedYear) ? parsedYear : undefined,
    });
  }

  @Post()
  @RequirePermissions(PAYSLIP_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      'Create a direct salary advance record (Manager/HR/Admin), auto-syncing into DRAFT payslip SALARY_ADVANCE and returning soft limit warnings',
  })
  create(
    @Body() dto: CreateSalaryAdvanceDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.salaryAdvances.create(dto, user, this.auditContext(user, req));
  }

  // ===========================================================================
  // Dynamic `:id` routes
  // ===========================================================================

  @Get(':id')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary: 'Get salary advance detail (ALL/BRANCH/SELF scoped)',
  })
  getById(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.salaryAdvances.getById(id, user);
  }

  @Patch(':id')
  @RequirePermissions(PAYSLIP_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      'Update an ACTIVE salary advance (only while period is OPEN and payslip is DRAFT); auto-syncs DRAFT payslip',
  })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateSalaryAdvanceDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.salaryAdvances.update(id, dto, user, this.auditContext(user, req));
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      'Cancel an ACTIVE salary advance with mandatory reason (only while period is OPEN and payslip is DRAFT); removes synced line item & recalculates DRAFT payslip',
  })
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelSalaryAdvanceDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.salaryAdvances.cancel(id, dto, user, this.auditContext(user, req));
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
