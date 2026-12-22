import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Optional,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { LeaveService } from './leave.service';
import { LeaveTypesService } from './leave-types.service';
import {
  assertCanReadLeaveTypesSettings,
  assertCanWriteLeaveTypesSettings,
} from './leave-types.permissions';
import {
  CreateLeaveRequestDto,
  DecisionDto,
  LeaveQueryDto,
  PresignLeaveDocDto,
  UpdateLeaveRequestDto,
} from './dto/leave.dto';
import {
  CreateLeaveTypeDto,
  ReorderLeaveTypesDto,
  ToggleLeaveTypeDto,
  UpdateLeaveTypeDto,
} from './dto/leave-types.dto';
import {
  PaginationQueryDto,
  resolvePagination,
  toPaginated,
} from '../../common/dto/pagination-query.dto';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import {
  branchIdsForPeriod,
  CurrentUser,
  RequestUser,
  isPrivileged,
  permissionScope,
} from '../../common/decorators/current-user.decorator';

@ApiTags('leave')
@ApiBearerAuth()
@Controller('leave')
export class LeaveController {
  constructor(
    private readonly leave: LeaveService,
    @Optional() private readonly leaveTypes?: LeaveTypesService,
  ) {}

  private requireLeaveTypesService(): LeaveTypesService {
    if (!this.leaveTypes) {
      throw new ForbiddenException('LeaveTypesService is not configured');
    }
    return this.leaveTypes;
  }

  @Get('types')
  @RequirePermissions('leave:read')
  @ApiOperation({
    summary:
      'List active leave types (pass includeInactive=true with company-wide admin/HR read permission)',
  })
  types(@Query('includeInactive') includeInactive?: string, @CurrentUser() user?: RequestUser) {
    const wantsInactive = includeInactive === 'true';
    if (wantsInactive) {
      if (!user) {
        throw new ForbiddenException('Cần quyền phạm vi toàn công ty để xem loại nghỉ phép đã ẩn');
      }
      assertCanReadLeaveTypesSettings(user);
    }
    return this.leave.listTypes({ includeInactive: wantsInactive });
  }

  @Post('types')
  @ApiOperation({ summary: 'Alias: create a leave type (ALL scope only)' })
  createType(@Body() dto: CreateLeaveTypeDto, @CurrentUser() user: RequestUser) {
    assertCanWriteLeaveTypesSettings(user);
    return this.requireLeaveTypesService().create(dto, { actorId: user.id });
  }

  // Static route MUST be registered before types/:id
  @Put('types/reorder')
  @ApiOperation({ summary: 'Alias: reorder leave types (ALL scope only)' })
  reorderTypes(@Body() dto: ReorderLeaveTypesDto, @CurrentUser() user: RequestUser) {
    assertCanWriteLeaveTypesSettings(user);
    return this.requireLeaveTypesService().reorder(dto, { actorId: user.id });
  }

  @Put('types/:id')
  @ApiOperation({ summary: 'Alias: update a leave type (ALL scope only)' })
  updateType(
    @Param('id') id: string,
    @Body() dto: UpdateLeaveTypeDto,
    @CurrentUser() user: RequestUser,
  ) {
    assertCanWriteLeaveTypesSettings(user);
    return this.requireLeaveTypesService().update(id, dto, { actorId: user.id });
  }

  @Patch('types/:id/toggle')
  @ApiOperation({ summary: 'Alias: toggle leave type active state (ALL scope only)' })
  toggleType(
    @Param('id') id: string,
    @Body() dto: ToggleLeaveTypeDto,
    @CurrentUser() user: RequestUser,
  ) {
    assertCanWriteLeaveTypesSettings(user);
    return this.requireLeaveTypesService().toggle(id, dto, { actorId: user.id });
  }

  @Delete('types/:id')
  @ApiOperation({
    summary: 'Alias: delete unused leave type or soft-hide referenced type (ALL scope only)',
  })
  deleteType(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertCanWriteLeaveTypesSettings(user);
    return this.requireLeaveTypesService().remove(id, { actorId: user.id });
  }

  @Get('balances/:employeeId')
  @RequirePermissions('leave:read')
  @ApiOperation({ summary: 'Leave balances for an employee (current year)' })
  balances(@Param('employeeId') employeeId: string, @CurrentUser() user: RequestUser) {
    const scope = permissionScope(user, 'leave:read');
    if (scope === 'SELF') return this.leave.balances(user.employeeId ?? '__none__');
    // Quản lý (có quyền duyệt phép từ mức chi nhánh) xem được số dư của cả người ngoài chi nhánh.
    // Chỉ áp dụng cho số dư; danh sách, chi tiết và duyệt đơn vẫn theo chi nhánh.
    const canApproveOthers = ['ALL', 'BRANCH'].includes(permissionScope(user, 'leave:approve'));
    if (scope === 'BRANCH' && !canApproveOthers) {
      const from = new Date();
      from.setDate(1);
      from.setHours(0, 0, 0, 0);
      const to = new Date(from.getFullYear(), from.getMonth() + 1, 0, 23, 59, 59, 999);
      return this.leave.balances(employeeId, {
        branchIds: branchIdsForPeriod(user, from, to),
        from,
        to,
      });
    }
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
  inbox(@Query() query: PaginationQueryDto, @CurrentUser() user: RequestUser) {
    const scope = permissionScope(user, 'leave:approve');
    if (scope === 'SELF') return toPaginated([], 0, resolvePagination(query));
    if (scope === 'BRANCH') {
      const from = new Date();
      from.setDate(1);
      from.setHours(0, 0, 0, 0);
      const to = new Date(from.getFullYear(), from.getMonth() + 1, 0, 23, 59, 59, 999);
      return this.leave.inbox(query, {
        branchIds: branchIdsForPeriod(user, from, to),
        from,
        to,
      });
    }
    return this.leave.inbox(query);
  }

  @Get('requests/:id')
  @RequirePermissions('leave:read')
  @ApiOperation({ summary: 'Leave request detail with action history' })
  getOne(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    const scope = permissionScope(user, 'leave:read');
    if (scope === 'SELF')
      return this.leave.getById(id, { employeeId: user.employeeId ?? '__none__' });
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
      if (!user.employeeId)
        throw new ForbiddenException('Tài khoản chưa được liên kết với hồ sơ nhân viên');
      return this.leave.create(
        { ...dto, employeeId: user.employeeId },
        { actorId: user.id },
        { requireEvidencePhoto: true },
      );
    }
    const targetEmployeeId = dto.employeeId || user.employeeId || '';
    const isManagerOnBehalf = Boolean(targetEmployeeId && targetEmployeeId !== user.employeeId);
    const bypassRetroactiveLimit = Boolean(
      isManagerOnBehalf &&
        (user.isSuperAdmin ||
          user.roles.some((role) => role.toLowerCase() === 'admin') ||
          permissionScope(user, 'leave:approve') === 'ALL'),
    );
    return this.leave.create(
      { ...dto, employeeId: targetEmployeeId || dto.employeeId },
      { actorId: user.id },
      { bypassRetroactiveLimit, requireEvidencePhoto: !isManagerOnBehalf },
    );
  }

  @Patch('requests/:id')
  @RequirePermissions('leave:create')
  @ApiOperation({ summary: 'Edit own pending or rejected leave request' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateLeaveRequestDto,
    @CurrentUser() user: RequestUser,
  ) {
    if (!user.employeeId)
      throw new ForbiddenException('Tài khoản chưa được liên kết với hồ sơ nhân viên');
    return this.leave.update(id, user.employeeId, dto, { actorId: user.id });
  }

  @Post('requests/:id/decision')
  @RequirePermissions('leave:approve')
  @ApiOperation({ summary: 'Approve, reject, request more information, or cancel approval' })
  async decide(
    @Param('id') id: string,
    @Body() dto: DecisionDto,
    @CurrentUser() user: RequestUser,
  ) {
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
  @ApiOperation({
    summary: 'Delete a pending or supplemental leave request while retaining its history',
  })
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
    if (!user.employeeId)
      throw new ForbiddenException('Tài khoản chưa được liên kết với hồ sơ nhân viên');
    return this.leave.remove(id, user.employeeId, { actorId: user.id });
  }
}
