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
import {
  UpdateAttendancePenaltiesDto,
  UpdatePayrollCutoffSettingsDto,
  UpdatePayrollPoliciesDto,
  UpdatePayrollSettingsDto,
  UpdateSocialInsuranceSettingsDto,
} from './dto/payroll-settings.dto';
import { PayrollSettingsService } from './payroll-settings.service';

function assertAnyAllScope(
  user: RequestUser | undefined,
  permissions: string[],
  message: string,
): void {
  if (!user) {
    throw new ForbiddenException(message);
  }
  const allowed = permissions.some((permission) => permissionScope(user, permission) === 'ALL');
  if (!allowed) {
    throw new ForbiddenException(message);
  }
}

function buildAuditContext(user: RequestUser, req?: Request): AuditContext {
  const ua = req?.headers?.['user-agent'];
  return {
    actorId: user.id,
    ip: req?.ip,
    ua: Array.isArray(ua) ? ua[0] : ua,
  };
}

@ApiTags('payroll')
@ApiBearerAuth()
@Controller('payroll/settings')
export class PayrollSettingsController {
  constructor(private readonly settings: PayrollSettingsService) {}

  @Get('policies')
  @RequirePermissions('payroll:read')
  @ApiOperation({
    summary: 'Read two-branch (FULL_TIME / PART_TIME) payroll policy settings',
  })
  getPolicies(@CurrentUser() user: RequestUser) {
    if (permissionScope(user, 'payroll:read') !== 'ALL') {
      throw new ForbiddenException('Không có quyền xem tham số tính lương');
    }
    return this.settings.getPolicies();
  }

  @Put('policies')
  @RequirePermissions('payroll:update')
  @ApiOperation({
    summary: 'Update two-branch (FULL_TIME / PART_TIME) payroll policy settings',
  })
  updatePolicies(
    @Body() dto: UpdatePayrollPoliciesDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    if (permissionScope(user, 'payroll:update') !== 'ALL') {
      throw new ForbiddenException(
        'Cần quyền payroll:update phạm vi toàn công ty để sửa tham số tính lương',
      );
    }
    return this.settings.updatePolicies(dto, buildAuditContext(user, req));
  }

  @Get('social-insurance')
  @RequirePermissions('payroll:read')
  @ApiOperation({
    summary: 'Read two-branch (FULL_TIME / PART_TIME) social insurance settings',
  })
  getSocialInsurance(@CurrentUser() user: RequestUser) {
    if (permissionScope(user, 'payroll:read') !== 'ALL') {
      throw new ForbiddenException('Không có quyền xem cấu hình BHXH');
    }
    return this.settings.getSocialInsurance();
  }

  @Put('social-insurance')
  @RequirePermissions('payroll:update')
  @ApiOperation({
    summary: 'Update two-branch (FULL_TIME / PART_TIME) social insurance settings',
  })
  updateSocialInsurance(
    @Body() dto: UpdateSocialInsuranceSettingsDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    if (permissionScope(user, 'payroll:update') !== 'ALL') {
      throw new ForbiddenException(
        'Cần quyền payroll:update phạm vi toàn công ty để sửa cấu hình BHXH',
      );
    }
    return this.settings.updateSocialInsurance(dto, buildAuditContext(user, req));
  }

  @Get('attendance-penalties')
  @ApiOperation({
    summary: 'Read two-branch (FULL_TIME / PART_TIME) attendance penalty settings',
  })
  getAttendancePenalties(@CurrentUser() user: RequestUser) {
    assertAnyAllScope(
      user,
      ['payroll:read', 'attendance-policy:read'],
      'Không có quyền xem mức phạt chấm công',
    );
    return this.settings.getAttendancePenalties();
  }

  @Put('attendance-penalties')
  @ApiOperation({
    summary: 'Update two-branch (FULL_TIME / PART_TIME) attendance penalty settings',
  })
  updateAttendancePenalties(
    @Body() dto: UpdateAttendancePenaltiesDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    assertAnyAllScope(
      user,
      ['payroll:update', 'attendance-policy:update'],
      'Cần quyền payroll:update hoặc attendance-policy:update phạm vi toàn công ty để sửa mức phạt chấm công',
    );
    return this.settings.updateAttendancePenalties(dto, buildAuditContext(user, req));
  }

  @Get('cutoff')
  @RequirePermissions('payroll:read')
  @ApiOperation({
    summary: 'Read payroll cutoff schedule, reminder-only settings, and payslip display options',
  })
  getPayrollCutoff(@CurrentUser() user: RequestUser) {
    if (permissionScope(user, 'payroll:read') !== 'ALL') {
      throw new ForbiddenException('Không có quyền xem cài đặt hạn chốt lương');
    }
    return this.settings.getPayrollCutoff();
  }

  @Put('cutoff')
  @RequirePermissions('payroll:update')
  @ApiOperation({
    summary: 'Update payroll cutoff schedule, reminder-only settings, and payslip display options',
  })
  updatePayrollCutoff(
    @Body() dto: UpdatePayrollCutoffSettingsDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    if (permissionScope(user, 'payroll:update') !== 'ALL') {
      throw new ForbiddenException(
        'Cần quyền payroll:update phạm vi toàn công ty để sửa cài đặt hạn chốt lương',
      );
    }
    return this.settings.updatePayrollCutoff(dto, buildAuditContext(user, req));
  }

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
      throw new ForbiddenException(
        'Cần quyền payroll:update phạm vi toàn công ty để sửa cài đặt lương',
      );
    }
    return this.settings.update(dto, buildAuditContext(user, req));
  }
}

@ApiTags('settings')
@ApiBearerAuth()
@Controller('settings/attendance-penalties')
export class SettingsAttendancePenaltiesController {
  constructor(private readonly settings: PayrollSettingsService) {}

  @Get()
  @ApiOperation({
    summary: 'Alias to read two-branch (FULL_TIME / PART_TIME) attendance penalty settings',
  })
  getAttendancePenalties(@CurrentUser() user: RequestUser) {
    assertAnyAllScope(
      user,
      ['payroll:read', 'attendance-policy:read'],
      'Không có quyền xem mức phạt chấm công',
    );
    return this.settings.getAttendancePenalties();
  }

  @Put()
  @ApiOperation({
    summary: 'Alias to update two-branch (FULL_TIME / PART_TIME) attendance penalty settings',
  })
  updateAttendancePenalties(
    @Body() dto: UpdateAttendancePenaltiesDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    assertAnyAllScope(
      user,
      ['payroll:update', 'attendance-policy:update'],
      'Cần quyền payroll:update hoặc attendance-policy:update phạm vi toàn công ty để sửa mức phạt chấm công',
    );
    return this.settings.updateAttendancePenalties(dto, buildAuditContext(user, req));
  }
}

@ApiTags('settings')
@ApiBearerAuth()
@Controller('settings/payroll-cutoff')
export class SettingsPayrollCutoffController {
  constructor(private readonly settings: PayrollSettingsService) {}

  @Get()
  @RequirePermissions('payroll:read')
  @ApiOperation({
    summary:
      'Alias to read payroll cutoff schedule, reminder-only settings, and payslip display options',
  })
  getPayrollCutoff(@CurrentUser() user: RequestUser) {
    if (permissionScope(user, 'payroll:read') !== 'ALL') {
      throw new ForbiddenException('Không có quyền xem cài đặt hạn chốt lương');
    }
    return this.settings.getPayrollCutoff();
  }

  @Put()
  @RequirePermissions('payroll:update')
  @ApiOperation({
    summary:
      'Alias to update payroll cutoff schedule, reminder-only settings, and payslip display options',
  })
  updatePayrollCutoff(
    @Body() dto: UpdatePayrollCutoffSettingsDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    if (permissionScope(user, 'payroll:update') !== 'ALL') {
      throw new ForbiddenException(
        'Cần quyền payroll:update phạm vi toàn công ty để sửa cài đặt hạn chốt lương',
      );
    }
    return this.settings.updatePayrollCutoff(dto, buildAuditContext(user, req));
  }
}
