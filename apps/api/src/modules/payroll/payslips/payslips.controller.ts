import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Optional,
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
  permissionScope,
  RequestUser,
} from '../../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../../common/decorators/require-permissions.decorator';
import { AuditContext } from '../../../core/audit/audit.service';
import {
  ConfirmBatchPayslipsDto,
  ConfirmPayslipDto,
  CreatePayslipDisputeDto,
  CreatePayslipLineItemDto,
  DownloadPayslipPdfQueryDto,
  EmployeeConfirmPayslipDto,
  EnsurePayslipDto,
  ExportBankCsvQueryDto,
  ExportPayslipsQueryDto,
  ListMyPayslipsQueryDto,
  ListPayslipDisputesQueryDto,
  ListPayslipsQueryDto,
  MarkDebtPayslipDto,
  MarkNotPaidPayslipDto,
  PAYSLIP_PERMISSIONS,
  PayBatchPayslipsDto,
  PayPayslipDto,
  PayslipFeedbackDto,
  PreLockWarningsQueryDto,
  PrintBatchPayslipsDto,
  RecalculatePayslipDto,
  RemindConfirmPayslipsDto,
  ReopenPayslipDto,
  ReplacePayslipLineItemsDto,
  ReplyPayslipDisputeDto,
  UpdatePayslipDisputeStatusDto,
  UpdatePayslipInputsDto,
  UpdatePayslipLineItemDto,
} from './dto';
import { PayslipConfirmationAutomationService } from './payslip-confirmation-automation.service';
import { PayslipDisputesService } from './payslip-disputes.service';
import { PayslipsService } from './payslips.service';

@ApiTags('payroll')
@ApiBearerAuth()
@Controller('payroll/payslips')
export class PayslipsController {
  constructor(
    private readonly payslips: PayslipsService,
    @Optional()
    private readonly automation?: PayslipConfirmationAutomationService,
    @Optional() private readonly disputes?: PayslipDisputesService,
  ) {}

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

  @Get('me/:id/pdf')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Download current employee own payslip as Vietnamese Unicode PDF (SELF scope; hard check employeeId === user.employeeId)',
  })
  async downloadMyPayslipPdf(
    @Param('id') id: string,
    @Query() query: DownloadPayslipPdfQueryDto,
    @CurrentUser() user: RequestUser,
    @Res() res: Response,
    @Req() req?: Request,
  ) {
    const result = await this.payslips.downloadPayslipPdf(
      id,
      user,
      this.auditContext(user, req),
      { selfOnly: true },
    );
    const disposition = query?.disposition === 'inline' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${result.filename}"`,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(result.buffer);
  }

  @Get('me/:id/disputes')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary: 'List dispute conversations on current employee own payslip (SELF scope)',
  })
  listMyPayslipDisputes(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ) {
    if (!this.disputes) {
      throw new ForbiddenException('Disputes service unavailable');
    }
    return this.disputes.listForPayslip(id, user, { selfOnly: true });
  }

  @Post('me/:id/disputes')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Open a multi-turn dispute thread on current employee own payslip (SELF scope; defaults to reverting PENDING_CONFIRM -> DRAFT)',
  })
  createMyPayslipDispute(
    @Param('id') id: string,
    @Body() dto: CreatePayslipDisputeDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    if (!this.disputes) {
      throw new ForbiddenException('Disputes service unavailable');
    }
    return this.disputes.createDispute(
      id,
      dto,
      user,
      this.auditContext(user, req),
      { selfOnly: true },
    );
  }

  @Post('me/:id/disputes/:disputeId/messages')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Send a follow-up message in an existing dispute thread on current employee own payslip (SELF scope)',
  })
  replyMyPayslipDispute(
    @Param('id') id: string,
    @Param('disputeId') disputeId: string,
    @Body() dto: ReplyPayslipDisputeDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    if (!this.disputes) {
      throw new ForbiddenException('Disputes service unavailable');
    }
    return this.disputes.replyToDispute(
      id,
      disputeId,
      dto,
      user,
      this.auditContext(user, req),
      { selfOnly: true },
    );
  }

  @Get('me/:id')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Get current employee own payslip detail (SELF scope; hard check employeeId === user.employeeId)',
  })
  getMyPayslipById(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.payslips.getMyPayslipDetail(id, user);
  }

  @Post('me/:id/confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Employee self-confirms own payslip (PENDING_CONFIRM -> CONFIRMED; SELF scope)',
  })
  confirmMyPayslip(
    @Param('id') id: string,
    @Body() dto: EmployeeConfirmPayslipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.employeeConfirm(
      id,
      dto,
      user,
      this.auditContext(user, req),
      { selfOnly: true },
    );
  }

  @Post('me/:id/feedback')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Employee submits feedback/dispute on own payslip (PENDING_CONFIRM -> DRAFT; mandatory reason; SELF scope)',
  })
  feedbackMyPayslip(
    @Param('id') id: string,
    @Body() dto: PayslipFeedbackDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.submitFeedback(
      id,
      dto,
      user,
      this.auditContext(user, req),
      { selfOnly: true },
    );
  }

  @Get('pre-lock-warnings')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Aggregate pre-confirm / pre-lock warnings for a payroll month (timesheet lock, pending approvals, missing compensation, negative netPay, advance limits, unfinalized payslips)',
  })
  getPreLockWarnings(
    @Query() query: PreLockWarningsQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.payslips.getPreLockWarnings(query, user);
  }

  @Get('disputes')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'List payslip disputes across payroll periods (ALL/BRANCH/SELF scoped; filterable by payrollMonth, branchId, employeeId, status)',
  })
  listAllDisputes(
    @Query() query: ListPayslipDisputesQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    if (!this.disputes) {
      throw new ForbiddenException('Disputes service unavailable');
    }
    return this.disputes.listAllDisputes(query, user);
  }

  @Post('confirm-batch')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.CONFIRM)
  @ApiOperation({
    summary:
      'Batch confirm DRAFT payslips (DRAFT -> PENDING_CONFIRM) by payslipIds or payrollMonth and return pre-lock warnings',
  })
  confirmBatch(
    @Body() dto: ConfirmBatchPayslipsDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.confirmBatch(dto, user, this.auditContext(user, req));
  }

  @Post('remind-confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.CONFIRM)
  @ApiOperation({
    summary:
      'Send confirmation reminder notifications to employees with PENDING_CONFIRM payslips (anti-spam protected; ALL/BRANCH scoped)',
  })
  remindConfirm(
    @Body() dto: RemindConfirmPayslipsDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    if (!this.automation) {
      throw new ForbiddenException('Automation service unavailable');
    }
    return this.automation.remindPendingConfirmations(
      dto,
      user,
      this.auditContext(user, req),
    );
  }

  @Post('run-auto-confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.CONFIRM)
  @ApiOperation({
    summary:
      'Manually trigger idempotent auto-confirm & periodic reminder sweep for overdue PENDING_CONFIRM payslips (ALL scope only)',
  })
  runAutoConfirm(
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    if (permissionScope(user, PAYSLIP_PERMISSIONS.CONFIRM) !== 'ALL') {
      throw new ForbiddenException(
        'Chỉ Admin hoặc Nhân sự (phạm vi toàn công ty) mới được kích hoạt quét tự động xác nhận phiếu lương',
      );
    }
    if (!this.automation) {
      throw new ForbiddenException('Automation service unavailable');
    }
    return this.automation.runOnce(new Date(), this.auditContext(user, req));
  }

  @Post('pay-batch')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.PAY)
  @ApiOperation({
    summary:
      'Batch pay multiple CONFIRMED payslips (CONFIRMED -> PAID, optional negative netPay -> DEBT; ALL/BRANCH scoped)',
  })
  payBatch(
    @Body() dto: PayBatchPayslipsDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.payBatch(dto, user, this.auditContext(user, req));
  }

  @Get('export-bank-csv')
  @RequirePermissions(PAYSLIP_PERMISSIONS.EXPORT)
  @ApiOperation({
    summary:
      'Export bank transfer CSV with UTF-8 BOM and CSV injection protection (GET query filter)',
  })
  async exportBankCsvGet(
    @Query() query: ExportBankCsvQueryDto,
    @CurrentUser() user: RequestUser,
    @Res() res: Response,
    @Req() req?: Request,
  ) {
    const result = await this.payslips.exportBankTransferCsv(
      query,
      user,
      this.auditContext(user, req),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.filename}"`,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(result.buffer);
  }

  @Post('export-bank-csv')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.EXPORT)
  @ApiOperation({
    summary:
      'Export bank transfer CSV with UTF-8 BOM and CSV injection protection (POST body for large payslipIds arrays)',
  })
  async exportBankCsvPost(
    @Body() dto: ExportBankCsvQueryDto,
    @CurrentUser() user: RequestUser,
    @Res() res: Response,
    @Req() req?: Request,
  ) {
    const result = await this.payslips.exportBankTransferCsv(
      dto,
      user,
      this.auditContext(user, req),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.filename}"`,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(result.buffer);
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

  @Get(':id/pdf')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Download payslip as Vietnamese Unicode PDF (ALL/BRANCH/SELF scoped)',
  })
  async downloadPayslipPdf(
    @Param('id') id: string,
    @Query() query: DownloadPayslipPdfQueryDto,
    @CurrentUser() user: RequestUser,
    @Res() res: Response,
    @Req() req?: Request,
  ) {
    const result = await this.payslips.downloadPayslipPdf(
      id,
      user,
      this.auditContext(user, req),
    );
    const disposition = query?.disposition === 'inline' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${result.filename}"`,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(result.buffer);
  }

  @Get(':id/disputes')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary: 'List dispute conversations on a payslip (ALL/BRANCH/SELF scoped)',
  })
  listPayslipDisputes(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ) {
    if (!this.disputes) {
      throw new ForbiddenException('Disputes service unavailable');
    }
    return this.disputes.listForPayslip(id, user);
  }

  @Post(':id/disputes')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Open a multi-turn dispute thread on a payslip (owner employee or ALL/BRANCH manager)',
  })
  createPayslipDispute(
    @Param('id') id: string,
    @Body() dto: CreatePayslipDisputeDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    if (!this.disputes) {
      throw new ForbiddenException('Disputes service unavailable');
    }
    return this.disputes.createDispute(
      id,
      dto,
      user,
      this.auditContext(user, req),
    );
  }

  @Post(':id/disputes/:disputeId/messages')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Post a reply message in a payslip dispute thread (two-way employee/manager conversation)',
  })
  replyPayslipDispute(
    @Param('id') id: string,
    @Param('disputeId') disputeId: string,
    @Body() dto: ReplyPayslipDisputeDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    if (!this.disputes) {
      throw new ForbiddenException('Disputes service unavailable');
    }
    return this.disputes.replyToDispute(
      id,
      disputeId,
      dto,
      user,
      this.auditContext(user, req),
    );
  }

  @Patch(':id/disputes/:disputeId/status')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Update dispute status (OPEN | IN_PROGRESS | RESOLVED | CLOSED) and optionally revert payslip to DRAFT (ALL/BRANCH manager/HR/Admin only)',
  })
  updatePayslipDisputeStatus(
    @Param('id') id: string,
    @Param('disputeId') disputeId: string,
    @Body() dto: UpdatePayslipDisputeStatusDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    if (!this.disputes) {
      throw new ForbiddenException('Disputes service unavailable');
    }
    return this.disputes.updateDisputeStatus(
      id,
      disputeId,
      dto,
      user,
      this.auditContext(user, req),
    );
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

  @Get(':id/histories')
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Alias of GET :id/history — get payslip history timeline (newest first, ALL/BRANCH/SELF scoped)',
  })
  getHistories(@Param('id') id: string, @CurrentUser() user: RequestUser) {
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

  @Post(':id/employee-confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Confirm payslip (PENDING_CONFIRM -> CONFIRMED): employee self-confirm or manager on-behalf confirm (mandatory reason)',
  })
  employeeConfirm(
    @Param('id') id: string,
    @Body() dto: EmployeeConfirmPayslipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.employeeConfirm(
      id,
      dto,
      user,
      this.auditContext(user, req),
    );
  }

  @Post(':id/feedback')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Submit feedback/dispute on a PENDING_CONFIRM payslip (PENDING_CONFIRM -> DRAFT; mandatory reason)',
  })
  feedback(
    @Param('id') id: string,
    @Body() dto: PayslipFeedbackDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.submitFeedback(
      id,
      dto,
      user,
      this.auditContext(user, req),
    );
  }

  @Post(':id/pay')
  @RequirePermissions(PAYSLIP_PERMISSIONS.PAY)
  @ApiOperation({
    summary:
      'Record full or partial salary payment (CONFIRMED -> PAID or partial CONFIRMED -> DEBT; Admin/HR only)',
  })
  markPaid(
    @Param('id') id: string,
    @Body() dto: PayPayslipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.markPaid(id, dto, user, this.auditContext(user, req));
  }

  @Post(':id/mark-debt')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.PAY)
  @ApiOperation({
    summary:
      'Close payslip as DEBT (negative netPay from PENDING_CONFIRM/CONFIRMED, or unpaid/partial from CONFIRMED; Admin/HR only)',
  })
  markDebt(
    @Param('id') id: string,
    @Body() dto: MarkDebtPayslipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.markDebt(id, dto, user, this.auditContext(user, req));
  }

  @Post(':id/mark-not-paid')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PAYSLIP_PERMISSIONS.PAY)
  @ApiOperation({
    summary:
      'Mark payslip as NOT_PAID (DRAFT/PENDING_CONFIRM/CONFIRMED -> NOT_PAID; mandatory reason; creates zero debt carryover; Admin/HR only)',
  })
  markNotPaid(
    @Param('id') id: string,
    @Body() dto: MarkNotPaidPayslipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.payslips.markNotPaid(id, dto, user, this.auditContext(user, req));
  }

  @Post(':id/reopen')
  @RequirePermissions(PAYSLIP_PERMISSIONS.REOPEN)
  @ApiOperation({
    summary:
      'Reopen a PENDING_CONFIRM/CONFIRMED (Admin/HR -> DRAFT) or PAID/DEBT/NOT_PAID (Admin only -> DRAFT) payslip with mandatory reason and next-month carryover safety check',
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
