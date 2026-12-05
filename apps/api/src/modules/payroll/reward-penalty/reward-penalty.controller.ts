import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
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
import {
  ApproveRewardPenaltySlipDto,
  CancelRewardPenaltySlipDto,
  CreateRewardPenaltySlipDto,
  CreateRewardPenaltyUploadDto,
  ListRewardPenaltySlipsQueryDto,
  MarkRewardPenaltyLineCollectedDto,
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  ReturnRewardPenaltySlipDto,
  RewardPenaltySummaryQueryDto,
  SubmitRewardPenaltySlipDto,
  UpdateRewardPenaltySlipDto,
} from './dto';
import { RewardPenaltyService } from './reward-penalty.service';

@ApiTags('payroll')
@ApiBearerAuth()
@Controller('payroll/reward-penalty-slips')
export class RewardPenaltyController {
  constructor(private readonly rewardPenalty: RewardPenaltyService) {}

  @Get()
  @RequirePermissions(PAYROLL_ADJUSTMENT_PERMISSIONS.READ)
  @ApiOperation({
    summary: 'List reward/penalty slips with filters, pagination, and scope redaction',
  })
  list(
    @Query() query: ListRewardPenaltySlipsQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.rewardPenalty.list(query, user);
  }

  @Post()
  @RequirePermissions(PAYROLL_ADJUSTMENT_PERMISSIONS.CREATE)
  @ApiOperation({
    summary: 'Create a multi-employee reward/penalty slip in DRAFT status',
  })
  create(
    @Body() dto: CreateRewardPenaltySlipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.rewardPenalty.create(dto, user, this.auditContext(user, req));
  }

  // Static routes MUST be declared before :id routes so NestJS matches them first.
  @Get('summary')
  @RequirePermissions(PAYROLL_ADJUSTMENT_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Summarize APPROVED reward/penalty adjustments by employee for a payroll month',
  })
  summary(
    @Query() query: RewardPenaltySummaryQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.rewardPenalty.summarizeForPayroll(query, user);
  }

  @Post('uploads')
  @RequirePermissions(PAYROLL_ADJUSTMENT_PERMISSIONS.CREATE)
  @ApiOperation({
    summary: 'Request a presigned upload URL for reward/penalty evidence image',
  })
  presignUpload(
    @Body() dto: CreateRewardPenaltyUploadDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.rewardPenalty.presignUpload(dto, user);
  }

  @Get(':id')
  @RequirePermissions(PAYROLL_ADJUSTMENT_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'Get reward/penalty slip detail with lines, signed attachments, and audit history',
  })
  getById(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.rewardPenalty.getById(id, user);
  }

  @Put(':id')
  @RequirePermissions(PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: 'Update a DRAFT reward/penalty slip (content, lines, attachments)',
  })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateRewardPenaltySlipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.rewardPenalty.update(id, dto, user, this.auditContext(user, req));
  }

  @Post(':id/submit')
  @ApiOperation({
    summary:
      'Submit a DRAFT slip for review (requires payroll-adjustment:create or :update)',
  })
  submit(
    @Param('id') id: string,
    @Body() dto: SubmitRewardPenaltySlipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.rewardPenalty.submit(id, dto, user, this.auditContext(user, req));
  }

  @Post(':id/return')
  @RequirePermissions(PAYROLL_ADJUSTMENT_PERMISSIONS.REVIEW)
  @ApiOperation({
    summary: 'Return a PENDING_REVIEW slip back to DRAFT with a mandatory reason',
  })
  returnToDraft(
    @Param('id') id: string,
    @Body() dto: ReturnRewardPenaltySlipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.rewardPenalty.returnToDraft(
      id,
      dto,
      user,
      this.auditContext(user, req),
    );
  }

  @Post(':id/approve')
  @RequirePermissions(PAYROLL_ADJUSTMENT_PERMISSIONS.APPROVE)
  @ApiOperation({
    summary:
      'Approve a PENDING_REVIEW slip (HR/Admin company-wide; Manager within managed branch)',
  })
  approve(
    @Param('id') id: string,
    @Body() dto: ApproveRewardPenaltySlipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.rewardPenalty.approve(id, dto, user, this.auditContext(user, req));
  }

  @Post(':id/cancel')
  @ApiOperation({
    summary:
      'Cancel a slip (DRAFT/PENDING_REVIEW: create/approve in scope; APPROVED: admin only with mandatory reason and no SETTLED lines)',
  })
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelRewardPenaltySlipDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.rewardPenalty.cancel(id, dto, user, this.auditContext(user, req));
  }

  @Post(':id/lines/:lineId/mark-collected')
  @ApiOperation({
    summary:
      'Mark a CASH_SETTLEMENT line on an APPROVED slip as SETTLED (requires payroll-adjustment:collect or :approve)',
  })
  markLineCollected(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() dto: MarkRewardPenaltyLineCollectedDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    return this.rewardPenalty.markLineCollected(
      id,
      lineId,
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
