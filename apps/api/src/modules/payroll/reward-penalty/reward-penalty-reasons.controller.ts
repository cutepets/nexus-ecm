import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  CurrentUser,
  permissionScope,
  RequestUser,
} from '../../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../../common/decorators/require-permissions.decorator';
import { AuditContext } from '../../../core/audit/audit.service';
import {
  CreateRewardPenaltyReasonDto,
  ListRewardPenaltyReasonsQueryDto,
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  ReorderRewardPenaltyReasonsDto,
  UpdateRewardPenaltyReasonDto,
} from './dto';
import { RewardPenaltyReasonsService } from './reward-penalty-reasons.service';

@ApiTags('payroll')
@ApiBearerAuth()
@Controller('payroll/reward-penalty-reasons')
export class RewardPenaltyReasonsController {
  constructor(private readonly reasons: RewardPenaltyReasonsService) {}

  @Get()
  @RequirePermissions(PAYROLL_ADJUSTMENT_PERMISSIONS.READ)
  @ApiOperation({
    summary:
      'List reusable reward/penalty reason templates (ALL and BRANCH scopes; SELF forbidden)',
  })
  list(
    @Query() query: ListRewardPenaltyReasonsQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    const scope = permissionScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.READ);
    if (scope !== 'ALL' && scope !== 'BRANCH') {
      throw new ForbiddenException(
        'Không có quyền xem danh mục lý do thưởng phạt',
      );
    }
    return this.reasons.list(query, user);
  }

  @Post()
  @RequirePermissions(PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: 'Create a company-wide reward/penalty reason template (ALL scope only)',
  })
  create(
    @Body() dto: CreateRewardPenaltyReasonDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    this.assertAllWriteScope(user);
    return this.reasons.create(dto, user, this.auditContext(user, req));
  }

  // Static route MUST be declared before :id routes so NestJS matches it first.
  @Put('reorder')
  @RequirePermissions(PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      'Atomically reorder reward/penalty reason templates within a type (ALL scope only)',
  })
  reorder(
    @Body() dto: ReorderRewardPenaltyReasonsDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    this.assertAllWriteScope(user);
    return this.reasons.reorder(dto, user, this.auditContext(user, req));
  }

  @Put(':id')
  @RequirePermissions(PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: 'Update a reward/penalty reason template (ALL scope only)',
  })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateRewardPenaltyReasonDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    this.assertAllWriteScope(user);
    return this.reasons.update(id, dto, user, this.auditContext(user, req));
  }

  @Patch(':id')
  @RequirePermissions(PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: 'Partially update a reward/penalty reason template (ALL scope only)',
  })
  patch(
    @Param('id') id: string,
    @Body() dto: UpdateRewardPenaltyReasonDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    this.assertAllWriteScope(user);
    return this.reasons.update(id, dto, user, this.auditContext(user, req));
  }

  @Delete(':id')
  @RequirePermissions(PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      'Delete an unused reason template, or soft-deactivate if referenced by slips (ALL scope only)',
  })
  remove(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    this.assertAllWriteScope(user);
    return this.reasons.remove(id, user, this.auditContext(user, req));
  }

  private assertAllWriteScope(user: RequestUser): void {
    const scope = permissionScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.UPDATE);
    if (scope !== 'ALL') {
      throw new ForbiddenException(
        'Chỉ quản trị viên hoặc nhân sự phạm vi toàn công ty mới được cấu hình danh mục lý do thưởng phạt',
      );
    }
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
