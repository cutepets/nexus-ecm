import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { LeaveService } from './leave.service';
import { CreateLeaveRequestDto, DecisionDto, LeaveQueryDto, PresignLeaveDocDto, UpdateLeaveRequestDto } from './dto/leave.dto';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { branchIdsForPeriod, CurrentUser, RequestUser, isPrivileged, permissionScope } from '../../common/decorators/current-user.decorator';

@ApiTags('leave')
@ApiBearerAuth()
@Controller('leave')
export class LeaveController {
  constructor(private readonly leave: LeaveService) {}

  @Get('types')
  @RequirePermissions('leave:read')
  @ApiOperation({ summary: 'List leave types' })
  types() {
    return this.leave.listTypes();
  }

  @Get('balances/:employeeId')
  @RequirePermissions('leave:read')
  @ApiOperation({ summary: 'Leave balances for an employee (current year)' })
  balances(@Param('employeeId') employeeId: string) {
    return this.leave.balances(employeeId);
  }

  @Post('uploads')
  @RequirePermissions('leave:create')
  @ApiOperation({ summary: 'Presign a supporting-document upload' })
  presign(@Body() dto: PresignLeaveDocDto) {
    return this.leave.presignDoc(dto.fileName);
  }

  @Get('requests')
  @RequirePermissions('leave:read')
  @ApiOperation({ summary: 'List leave requests (employees see only their own)' })
  list(@Query() query: LeaveQueryDto, @CurrentUser() user: RequestUser) {
    const scope = permissionScope(user, 'leave:read');
    if (scope === 'SELF') {
      return this.leave.list({ ...query, employeeId: user.employeeId ?? '__none__' });
    }
    if (scope === 'BRANCH') {
      const from = new Date();
      from.setDate(1);
      from.setHours(0, 0, 0, 0);
      const to = new Date(from.getFullYear(), from.getMonth() + 1, 0, 23, 59, 59, 999);
      return this.leave.list(query, { branchIds: branchIdsForPeriod(user, from, to), from, to });
    }
    return this.leave.list(query);
  }

  @Get('requests/inbox')
  @RequirePermissions('leave:approve')
  @ApiOperation({ summary: 'Approval inbox — requests awaiting a decision' })
  inbox(@CurrentUser() user: RequestUser) {
    const scope = permissionScope(user, 'leave:approve');
    if (scope === 'SELF') return [];
    if (scope === 'BRANCH') {
      const from = new Date();
      from.setDate(1);
      from.setHours(0, 0, 0, 0);
      const to = new Date(from.getFullYear(), from.getMonth() + 1, 0, 23, 59, 59, 999);
      return this.leave.inbox({ branchIds: branchIdsForPeriod(user, from, to), from, to });
    }
    return this.leave.inbox();
  }

  @Get('requests/:id')
  @RequirePermissions('leave:read')
  @ApiOperation({ summary: 'Leave request detail with action history' })
  getOne(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    const scope = permissionScope(user, 'leave:read');
    if (scope === 'SELF') return this.leave.getById(id, { employeeId: user.employeeId ?? '__none__' });
    if (scope === 'BRANCH') {
      const from = new Date();
      from.setDate(1);
      from.setHours(0, 0, 0, 0);
      const to = new Date(from.getFullYear(), from.getMonth() + 1, 0, 23, 59, 59, 999);
      return this.leave.getById(id, { branchIds: branchIdsForPeriod(user, from, to), from, to });
    }
    return this.leave.getById(id);
  }

  @Post('requests')
  @RequirePermissions('leave:create')
  @ApiOperation({ summary: 'Submit a leave request (employees auto-submit for themselves)' })
  create(@Body() dto: CreateLeaveRequestDto, @CurrentUser() user: RequestUser) {
    if (!isPrivileged(user, 'leave:approve')) {
      if (!user.employeeId) throw new ForbiddenException('Akun Anda tidak tertaut ke data karyawan');
      return this.leave.create({ ...dto, employeeId: user.employeeId }, { actorId: user.id });
    }
    return this.leave.create(dto, { actorId: user.id });
  }

  @Patch('requests/:id')
  @RequirePermissions('leave:create')
  @ApiOperation({ summary: 'Edit own pending or rejected leave request' })
  update(@Param('id') id: string, @Body() dto: UpdateLeaveRequestDto, @CurrentUser() user: RequestUser) {
    if (!user.employeeId) throw new ForbiddenException('Akun Anda tidak tertaut ke data karyawan');
    return this.leave.update(id, user.employeeId, dto, { actorId: user.id });
  }

  @Post('requests/:id/decision')
  @RequirePermissions('leave:approve')
  @ApiOperation({ summary: 'Approve, reject, request more information, or cancel approval' })
  async decide(@Param('id') id: string, @Body() dto: DecisionDto, @CurrentUser() user: RequestUser) {
    const scope = permissionScope(user, 'leave:approve');
    if (scope === 'SELF') {
      await this.leave.getById(id, { employeeId: user.employeeId ?? '__none__' });
    } else if (scope === 'BRANCH') {
      const request = await this.leave.getById(id);
      const from = request.startDate;
      const to = request.endDate;
      await this.leave.getById(id, { branchIds: branchIdsForPeriod(user, from, to), from, to });
    }
    return this.leave.decide(id, dto, user.id, { actorId: user.id });
  }

  @Delete('requests/:id/manage')
  @RequirePermissions('leave:approve')
  @ApiOperation({ summary: 'Delete a pending or supplemental leave request while retaining its history' })
  async deletePending(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    const scope = permissionScope(user, 'leave:approve');
    if (scope === 'SELF') {
      await this.leave.getById(id, { employeeId: user.employeeId ?? '__none__' });
    } else if (scope === 'BRANCH') {
      const request = await this.leave.getById(id);
      const from = request.startDate;
      const to = request.endDate;
      await this.leave.getById(id, { branchIds: branchIdsForPeriod(user, from, to), from, to });
    }
    return this.leave.deletePending(id, { actorId: user.id });
  }

  @Delete('requests/:id')
  @RequirePermissions('leave:create')
  @ApiOperation({ summary: 'Withdraw own pending leave request' })
  remove(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    if (!user.employeeId) throw new ForbiddenException('Akun Anda tidak tertaut ke data karyawan');
    return this.leave.remove(id, user.employeeId, { actorId: user.id });
  }
}
