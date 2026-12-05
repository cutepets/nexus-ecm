import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import {
  CurrentUser,
  RequestUser,
} from '../../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../../common/decorators/require-permissions.decorator';
import { AuditContext } from '../../../core/audit/audit.service';
import {
  ConfirmPayslipDto,
  CreatePayslipLineItemDto,
  EnsurePayslipDto,
  ExportPayslipsQueryDto,
  ListMyPayslipsQueryDto,
  ListPayslipsQueryDto,
  PAYSLIP_PERMISSIONS,
  PayPayslipDto,
  PrintBatchPayslipsDto,
  RecalculatePayslipDto,
  ReopenPayslipDto,
  ReplacePayslipLineItemsDto,
  UpdatePayslipInputsDto,
  UpdatePayslipLineItemDto,
} from './dto';
import { PayslipsService } from './payslips.service';

@ApiTags('payroll')
@ApiBearerAuth()
@Controller('payroll/payslips')
export class PayslipsController {
  constructor(private readonly payslips: PayslipsService) {}

  // ===========================================================================
  // Static routes MUST be declared BEFORE `:id` routes so NestJS matches them first.
  // ===========================================================================

  @Get()
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'List payroll board payslips (ALL/BRANCH/SELF scoped) with filters, sorting, pagination (up to 500/page), and full-filter summary bar',
  })
  listPayslips(
    @Query() query: ListPayslipsQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.payslips.listPayslips(query, user);
  }

  @Get('me')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'List current employee own monthly payslips (SELF scope; filterable by year, payrollMonth, status)',
  })
  listMyPayslips(
    @Query() query: ListMyPayslipsQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.payslips.listMyPayslips(query, user);
  }

  @Get('export')
  @RequirePermissions(PAYSLIP_PERMISSIONS.EXPORT)
  @ApiOperation({
    summary:
      'Export filtered payslips to Excel (.xlsx) with totals footer row (Admin/HR only; writes AuditLog)',
  })
  async exportExcel(
    @Query() query: ExportPayslipsQueryDto,
    @CurrentUser() user: RequestUser,
    @Res() res: Response,
    @Req() req?: Request,
  ) {
    const result = await this.payslips.exportExcel(
      query,
      user,
      this.auditContext(user, req),
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.filename}"`,
    );
    res.send(result.buffer);
  }

  @Post('print-batch')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Batch print 1..100 payslips (strict ALL/BRANCH/SELF check per payslip; writes AuditLog + PayslipHistory PRINT_BATCH)',
  })
  printBatch(
    @Body() dto: PrintBatchPayslipsDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.printBatch(dto, user, this.auditContext(user, req));
  }

  @Post('ensure')
  @RequirePermissions(PAYSLIP_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      'Idempotently ensure and synchronously calculate a single employee payslip for a month',
  })
  ensure(
    @Body() dto: EnsurePayslipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.ensureForEmployeeMonth(
      dto,
      user,
      this.auditContext(user, req),
    );
  }

  // ===========================================================================
  // Dynamic `:id` routes (P3 Detail, History, Recalculate, Manual Inputs, Lifecycle)
  // ===========================================================================

  @Get(':id')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Get full payslip detail (ALL/BRANCH/SELF scoped) with breakdown, inputs, reward/penalty lines, and history',
  })
  getById(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.payslips.getDetailById(id, user);
  }

  @Get(':id/history')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Get payslip history timeline (newest first, ALL/BRANCH/SELF scoped)',
  })
  getHistory(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.payslips.getHistory(id, user);
  }

  @Post(':id/recalculate')
  @RequirePermissions(PAYSLIP_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      'Synchronously recalculate a DRAFT payslip (preserves all MANUAL inputs)',
  })
  recalculate(
    @Param('id') id: string,
    @Body() dto: RecalculatePayslipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.recalculate(id, dto, user, this.auditContext(user, req));
  }

  @Patch(':id/inputs')
  @RequirePermissions(PAYSLIP_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      'Manually edit editable cells (including previousDebt/note) or reset cells back to AUTO on a DRAFT payslip with mandatory reason',
  })
  updateInputs(
    @Param('id') id: string,
    @Body() dto: UpdatePayslipInputsDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.updateInputs(
      id,
      dto,
      user,
      this.auditContext(user, req),
    );
  }

  @Post(':id/line-items')
  @RequirePermissions(PAYSLIP_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      'Add a single adjustment line item (OTHER_BONUS, OTHER_PENALTY, SALARY_ADVANCE) to a DRAFT payslip and recalculate',
  })
  addLineItem(
    @Param('id') id: string,
    @Body() dto: CreatePayslipLineItemDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.addLineItem(
      id,
      dto,
      user,
      this.auditContext(user, req),
    );
  }

  @Put(':id/line-items')
  @RequirePermissions(PAYSLIP_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      'Atomically replace adjustment line items on a DRAFT payslip (either for a single type or all types) and recalculate',
  })
  replaceLineItems(
    @Param('id') id: string,
    @Body() dto: ReplacePayslipLineItemsDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.replaceLineItems(
      id,
      dto,
      user,
      this.auditContext(user, req),
    );
  }

  @Put(':id/line-items/:itemId')
  @RequirePermissions(PAYSLIP_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      'Update an adjustment line item on a DRAFT payslip (PUT) and recalculate',
  })
  updateLineItemPut(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdatePayslipLineItemDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.updateLineItem(
      id,
      itemId,
      dto,
      user,
      this.auditContext(user, req),
    );
  }

  @Patch(':id/line-items/:itemId')
  @RequirePermissions(PAYSLIP_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      'Update an adjustment line item on a DRAFT payslip (PATCH) and recalculate',
  })
  updateLineItem(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdatePayslipLineItemDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.updateLineItem(
      id,
      itemId,
      dto,
      user,
      this.auditContext(user, req),
    );
  }

  @Delete(':id/line-items/:itemId')
  @RequirePermissions(PAYSLIP_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      'Delete an adjustment line item from a DRAFT payslip and recalculate',
  })
  deleteLineItem(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.deleteLineItem(
      id,
      itemId,
      user,
      this.auditContext(user, req),
    );
  }

  @Post(':id/confirm')
  @RequirePermissions(PAYSLIP_PERMISSIONS.CONFIRM)
  @ApiOperation({
    summary:
      'Confirm timesheet and freeze payslip snapshot (DRAFT -> PENDING_CONFIRM; blocks MISSING_COMPENSATION)',
  })
  confirm(
    @Param('id') id: string,
    @Body() dto: ConfirmPayslipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.confirm(id, dto, user, this.auditContext(user, req));
  }

  @Post(':id/pay')
  @RequirePermissions(PAYSLIP_PERMISSIONS.PAY)
  @ApiOperation({
    summary:
      'Record salary payment (PENDING_CONFIRM -> PAID; Admin/HR only)',
  })
  markPaid(
    @Param('id') id: string,
    @Body() dto: PayPayslipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.markPaid(id, dto, user, this.auditContext(user, req));
  }

  @Post(':id/reopen')
  @RequirePermissions(PAYSLIP_PERMISSIONS.REOPEN)
  @ApiOperation({
    summary:
      'Reopen a PENDING_CONFIRM (Admin/HR -> DRAFT) or PAID (Admin only -> PENDING_CONFIRM or DRAFT) payslip with mandatory reason',
  })
  reopen(
    @Param('id') id: string,
    @Body() dto: ReopenPayslipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.reopen(id, dto, user, this.auditContext(user, req));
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
