import {
  Body,
  Controller,
  ForbiddenException,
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
  permissionScope,
  RequestUser,
} from '../../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../../common/decorators/require-permissions.decorator';
import { AuditContext } from '../../../core/audit/audit.service';
import { CompensationService } from './compensation.service';
import {
  CompensationQueryDto,
  CreateCompensationDto,
  CurrentRatesQueryDto,
  EffectiveCompensationQueryDto,
  UpdateCompensationDto,
} from './dto/compensation.dto';

@ApiTags('payroll')
@ApiBearerAuth()
@Controller('payroll/compensations')
export class CompensationController {
  constructor(private readonly compensations: CompensationService) {}

  @Get()
  @RequirePermissions('payroll:read')
  @ApiOperation({ summary: 'List employee compensation profiles (filterable by employeeId)' })
  list(@Query() query: CompensationQueryDto, @CurrentUser() user: RequestUser) {
    const employeeId = this.resolveReadableEmployeeId(user, query.employeeId);
    return this.compensations.list(employeeId);
  }

  @Get('current-rates')
  @RequirePermissions('payroll:read')
  @ApiOperation({
    summary: 'Current hourly rate for a page of employees (company-wide scope only)',
  })
  currentRates(@Query() query: CurrentRatesQueryDto, @CurrentUser() user: RequestUser) {
    if (permissionScope(user, 'payroll:read') !== 'ALL') {
      throw new ForbiddenException('Cần quyền payroll:read phạm vi toàn công ty để xem mức lương');
    }
    return this.compensations.currentRates(query.employeeIds);
  }

  @Get('effective')
  @RequirePermissions('payroll:read')
  @ApiOperation({ summary: 'Get the effective compensation profile for an employee on a date' })
  getEffective(@Query() query: EffectiveCompensationQueryDto, @CurrentUser() user: RequestUser) {
    const employeeId = this.resolveReadableEmployeeId(user, query.employeeId);
    return this.compensations.getEffective(employeeId ?? query.employeeId, query.date);
  }

  @Post()
  @RequirePermissions('payroll:create')
  @ApiOperation({ summary: 'Create an effective-dated employee compensation profile' })
  create(
    @Body() dto: CreateCompensationDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    if (!this.isAdminOrDirector(user)) {
      throw new ForbiddenException('Chỉ quản trị viên hoặc giám đốc mới được điều chỉnh lương');
    }
    if (permissionScope(user, 'payroll:create') !== 'ALL') {
      throw new ForbiddenException(
        'Cần quyền payroll:create phạm vi toàn công ty để tạo hồ sơ lương',
      );
    }
    return this.compensations.create(dto, this.auditContext(user, req));
  }

  @Put(':id')
  @RequirePermissions('payroll:update')
  @ApiOperation({ summary: 'Update an employee compensation profile' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateCompensationDto,
    @CurrentUser() user: RequestUser,
    @Req() req?: Request,
  ) {
    if (!this.isAdminOrDirector(user)) {
      throw new ForbiddenException('Chỉ quản trị viên hoặc giám đốc mới được điều chỉnh lương');
    }
    if (permissionScope(user, 'payroll:update') !== 'ALL') {
      throw new ForbiddenException(
        'Cần quyền payroll:update phạm vi toàn công ty để sửa hồ sơ lương',
      );
    }
    return this.compensations.update(id, dto, this.auditContext(user, req));
  }

  private isAdminOrDirector(user: RequestUser): boolean {
    if (user.isSuperAdmin) return true;
    return user.roles.some((role) =>
      ['admin', 'director', 'giam-doc', 'giam_doc', 'giám đốc'].includes(role.trim().toLowerCase()),
    );
  }

  private resolveReadableEmployeeId(
    user: RequestUser,
    requestedEmployeeId?: string,
  ): string | undefined {
    const scope = permissionScope(user, 'payroll:read');
    if (scope === 'ALL') {
      return requestedEmployeeId;
    }
    if (scope === 'SELF') {
      if (!user.employeeId) {
        throw new ForbiddenException('Không có quyền xem hồ sơ lương');
      }
      if (requestedEmployeeId && requestedEmployeeId !== user.employeeId) {
        throw new ForbiddenException('Chỉ được xem hồ sơ lương của chính mình');
      }
      return user.employeeId;
    }
    if (scope === 'BRANCH') {
      throw new ForbiddenException(
        'Phạm vi xem hồ sơ lương theo chi nhánh chưa được hỗ trợ; cần phạm vi toàn công ty',
      );
    }
    throw new ForbiddenException('Không có quyền xem hồ sơ lương');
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
