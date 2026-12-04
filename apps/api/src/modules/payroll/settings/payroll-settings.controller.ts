import { Body, Controller, ForbiddenException, Get, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  CurrentUser,
  permissionScope,
  RequestUser,
} from '../../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../../common/decorators/require-permissions.decorator';
import { AuditContext } from '../../../core/audit/audit.service';
import { UpdatePayrollSettingsDto } from './dto/payroll-settings.dto';
import { PayrollSettingsService } from './payroll-settings.service';

@ApiTags('payroll')
@ApiBearerAuth()
@Controller('payroll/settings')
export class PayrollSettingsController {
  constructor(private readonly settings: PayrollSettingsService) {}

  @Get()
  @RequirePermissions('payroll:read')
  @ApiOperation({ summary: 'Read payroll calculation settings' })
  get(@CurrentUser() user: RequestUser) {
    if (permissionScope(user, 'payroll:read') !== 'ALL') {
      throw new ForbiddenException('Không có quyền xem cài đặt lương');
    }
    return this.settings.get();
  }

  @Put()
  @RequirePermissions('payroll:update')
  @ApiOperation({ summary: 'Update payroll calculation settings' })
  update(
    @Body() dto: UpdatePayrollSettingsDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    if (permissionScope(user, 'payroll:update') !== 'ALL') {
      throw new ForbiddenException('Cần quyền payroll:update phạm vi toàn công ty để sửa cài đặt lương');
    }
    return this.settings.update(dto, this.auditContext(user, req));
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
