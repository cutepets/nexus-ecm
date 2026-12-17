import {
  BadRequestException,
  ForbiddenException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { EmployeesService } from './employees.service';
import {
  CreateEmployeeDto,
  UpdateEmployeeDto,
  EmployeeQueryDto,
  PermanentDeleteEmployeeDto,
  ReturnToWorkDto,
  TerminateEmployeeDto,
} from './dto/employee.dto';
import { CreateJobHistoryDto, CreateSalaryHistoryDto } from './dto/history.dto';
import {
  CreateDocumentDto,
  PresignCreateEmployeeUploadDto,
  PresignUploadDto,
} from './dto/document.dto';
import { CreateEmployeeAssetDto } from './dto/asset.dto';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import {
  branchIdsForPeriod,
  CurrentUser,
  permissionScope,
  type RequestUser,
} from '../../common/decorators/current-user.decorator';
import { EmployeesExcelService } from './employees-excel.service';

@ApiTags('employees')
@ApiBearerAuth()
@Controller('employees')
export class EmployeesController {
  constructor(
    private readonly employees: EmployeesService,
    private readonly excel: EmployeesExcelService,
  ) {}

  private resolveUserBranchIds(user: RequestUser, from: Date, to: Date): string[] {
    const ids = branchIdsForPeriod(user, from, to);
    if (user.primaryBranchId && !ids.includes(user.primaryBranchId)) {
      return [...ids, user.primaryBranchId];
    }
    return ids;
  }

  private effectiveScope(
    user: RequestUser,
    permissions: string[],
  ): 'ALL' | 'BRANCH' | 'SELF' | 'NONE' {
    if (user.isSuperAdmin) return 'ALL';
    const rank = { NONE: 0, SELF: 1, BRANCH: 2, ALL: 3 } as const;
    let best: 'ALL' | 'BRANCH' | 'SELF' | 'NONE' = 'NONE';
    for (const key of permissions) {
      const current = permissionScope(user, key);
      if (rank[current] > rank[best]) best = current;
    }
    return best;
  }

  private canFullEmploymentUpdate(user: RequestUser): boolean {
    if (user.isSuperAdmin || user.roles.some((role) => role.toLowerCase() === 'admin')) {
      return true;
    }
    const isHrOnly =
      user.roles.some((role) => role.toLowerCase() === 'hr') &&
      !user.roles.some((role) => role.toLowerCase() === 'manager');
    return isHrOnly && permissionScope(user, 'employee:manage:update') === 'ALL';
  }

  private assertManagerEmploymentUpdateAllowed(dto: UpdateEmployeeDto, user: RequestUser): void {
    if (this.canFullEmploymentUpdate(user)) return;

    const restrictedEmploymentFields: Array<keyof UpdateEmployeeDto> = [
      'basicSalary',
      'spaBonusPercent',
      'departmentId',
      'positionId',
      'jobTitle',
      'primaryBranchId',
      'branchIds',
      'probationDays',
      'officialDate',
    ];
    if (restrictedEmploymentFields.some((field) => dto[field] !== undefined)) {
      throw new ForbiddenException(
        'Quản lý chỉ được đổi ca làm mặc định, đổi loại hình làm việc, tạm nghỉ hoặc cho thôi việc',
      );
    }
    if (dto.workStatus !== undefined && dto.workStatus !== 'ON_LEAVE') {
      throw new ForbiddenException(
        'Quản lý chỉ được chuyển trạng thái sang Tạm nghỉ hoặc thực hiện Cho thôi việc',
      );
    }

    const manageScope = permissionScope(user, 'employee:manage:update');
    if (manageScope === 'NONE') {
      const profileFields: Array<keyof UpdateEmployeeDto> = [
        'employeeNo',
        'username',
        'password',
        'fullName',
        'email',
        'phone',
        'address',
        'gender',
        'dateOfBirth',
        'identityCode',
        'emergencyContactName',
        'emergencyContactPhone',
        'taxCode',
        'salaryBankName',
        'salaryBankAccount',
        'photoUrl',
        'identityCardFrontUrl',
        'identityCardBackUrl',
        'joinDate',
        'exitDate',
      ];
      if (profileFields.some((field) => dto[field] !== undefined)) {
        throw new ForbiddenException('Không có quyền chỉnh sửa thông tin hồ sơ nhân viên');
      }
      const hasAllowedManagerHistoryChange =
        dto.workStatus === 'ON_LEAVE' ||
        dto.changeType === 'RETURN_TO_WORK' ||
        dto.workScheduleId !== undefined ||
        dto.employmentType !== undefined;
      if (!hasAllowedManagerHistoryChange) {
        throw new ForbiddenException(
          'Quản lý chỉ được đổi ca làm mặc định, đổi loại hình làm việc, tạm nghỉ, quay lại làm việc hoặc cho thôi việc',
        );
      }
    }
  }

  @Get('options/branches')
  @RequirePermissions('employee:read')
  listBranches(@CurrentUser() user: RequestUser) {
    const start = new Date();
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 0, 23, 59, 59, 999);
    return this.employees.listBranchesForEmployeeAccess({
      scope: permissionScope(user, 'employee:read'),
      employeeId: user.employeeId,
      branchIds: this.resolveUserBranchIds(user, start, end),
      from: start,
      to: end,
    });
  }

  @Get()
  @RequirePermissions('employee:read')
  @ApiOperation({ summary: 'List employees (paginated, filterable)' })
  list(@Query() query: EmployeeQueryDto, @CurrentUser() user: RequestUser) {
    const start = new Date();
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 0, 23, 59, 59, 999);
    const payrollScope = permissionScope(user, 'payroll:read');
    const employeeScope = permissionScope(user, 'employee:read');
    const includeCompensation =
      payrollScope === 'ALL' ||
      payrollScope === 'BRANCH' ||
      (payrollScope === 'SELF' && employeeScope === 'SELF');
    return this.employees.list(query, includeCompensation, {
      scope: employeeScope,
      employeeId: user.employeeId,
      branchIds: this.resolveUserBranchIds(user, start, end),
      from: start,
      to: end,
    });
  }

  @Get('username-suggestion')
  @RequirePermissions('employee:create')
  suggestUsername(@Query('fullName') fullName: string | undefined) {
    if (!fullName?.trim()) throw new BadRequestException('Nhập họ và tên để gợi ý tên đăng nhập.');
    return this.employees.suggestUsername(fullName.trim());
  }

  @Get('excel/template')
  @RequirePermissions('employee:read')
  async excelTemplate(@Res() res: Response) {
    const buffer = await this.excel.template();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="nhan-vien-mau.xlsx"');
    res.send(buffer);
  }

  @Get('excel/export')
  @RequirePermissions('employee:read')
  async excelExport(@Res() res: Response, @CurrentUser() user: RequestUser) {
    const buffer = await this.excel.export(user);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="nhan-vien.xlsx"');
    res.send(buffer);
  }

  @Post('excel/import/preview')
  @RequirePermissions('employee:read')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  excelPreview(
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @CurrentUser() user: RequestUser,
  ) {
    if (!file?.buffer) throw new BadRequestException('Chọn file Excel để xem trước.');
    return this.excel.preview(file.buffer, user);
  }

  @Post('excel/import/apply')
  @RequirePermissions('employee:read')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  excelApply(
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @CurrentUser() user: RequestUser,
  ) {
    if (!file?.buffer) throw new BadRequestException('Chọn file Excel để nhập.');
    return this.excel.apply(file.buffer, user);
  }

  @Get(':id/deletion-eligibility')
  @RequirePermissions('employee:delete')
  @ApiOperation({ summary: 'Check whether an employee can be permanently deleted' })
  deletionEligibility(@Param('id') id: string) {
    return this.employees.getDeletionEligibility(id);
  }

  @Get(':id')
  @RequirePermissions('employee:read')
  @ApiOperation({ summary: 'Get one employee with history & documents' })
  getOne(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    const start = new Date();
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 0, 23, 59, 59, 999);
    const payrollScope = permissionScope(user, 'payroll:read');
    const includeCompensation =
      payrollScope === 'ALL' ||
      payrollScope === 'BRANCH' ||
      (payrollScope === 'SELF' && id === user.employeeId);
    return this.employees.getById(id, includeCompensation, {
      scope: permissionScope(user, 'employee:read'),
      employeeId: user.employeeId,
      branchIds: this.resolveUserBranchIds(user, start, end),
      from: start,
      to: end,
    });
  }

  @Post()
  @RequirePermissions('employee:create')
  @ApiOperation({ summary: 'Create an employee' })
  create(@Body() dto: CreateEmployeeDto, @CurrentUser() user: RequestUser) {
    const scope = permissionScope(user, 'employee:create');
    if (scope === 'SELF')
      throw new ForbiddenException('Phạm vi quyền không cho phép tạo hồ sơ cho nhân viên khác');
    if (scope === 'BRANCH') {
      const { from, to } = this.currentMonth();
      const branchIds = branchIdsForPeriod(user, from, to);
      if (
        [dto.primaryBranchId, ...(dto.branchIds ?? [])].some(
          (branchId) => !branchIds.includes(branchId),
        )
      ) {
        throw new ForbiddenException('Chỉ được tạo hồ sơ trong chi nhánh được phân quyền');
      }
    }
    return this.employees.create(
      dto,
      { actorId: user.id },
      ['ALL', 'BRANCH'].includes(permissionScope(user, 'payroll:update')),
      permissionScope(user, 'branch:create') !== 'NONE' &&
        permissionScope(user, 'attendance-policy:update') !== 'NONE',
    );
  }

  @Post('uploads/create')
  @RequirePermissions('employee:create')
  @ApiOperation({ summary: 'Get a presigned upload URL for a new employee identity-card image' })
  presignCreateUpload(@Body() dto: PresignCreateEmployeeUploadDto) {
    return this.employees.presignCreateUpload(dto);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update an employee' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeDto,
    @CurrentUser() user: RequestUser,
  ) {
    const scope = this.effectiveScope(user, ['employee:manage:update', 'employee-history:update']);
    if (scope === 'NONE') {
      throw new ForbiddenException('Không có quyền cập nhật thông tin nhân viên');
    }
    this.assertManagerEmploymentUpdateAllowed(dto, user);
    if (scope === 'SELF' && id !== user.employeeId)
      throw new ForbiddenException('Chỉ được cập nhật hồ sơ của chính mình');
    if (scope === 'SELF' && (dto.primaryBranchId !== undefined || dto.branchIds !== undefined))
      throw new ForbiddenException('Không thể thay đổi chi nhánh trong phạm vi cá nhân');
    if (scope === 'BRANCH') {
      const { from, to } = this.currentMonth();
      const branchIds = this.resolveUserBranchIds(user, from, to);
      await this.employees.getById(id, false, {
        scope,
        employeeId: user.employeeId,
        branchIds,
        from,
        to,
      });
      if (
        [dto.primaryBranchId, ...(dto.branchIds ?? [])]
          .filter(Boolean)
          .some((branchId) => !branchIds.includes(branchId!))
      ) {
        throw new ForbiddenException(
          'Chỉ được chuyển nhân viên trong các chi nhánh được phân quyền',
        );
      }
    }
    const canManageBranchAssignments =
      permissionScope(user, 'branch:create') !== 'NONE' &&
      permissionScope(user, 'attendance-policy:update') !== 'NONE';
    const canManageScheduleAssignment =
      canManageBranchAssignments || ['ALL', 'BRANCH'].includes(scope);
    return this.employees.update(
      id,
      dto,
      { actorId: user.id },
      ['ALL', 'BRANCH'].includes(permissionScope(user, 'payroll:update')),
      canManageBranchAssignments,
      canManageScheduleAssignment,
    );
  }

  @Delete(':id')
  @RequirePermissions('employee:delete')
  @ApiOperation({
    summary: 'Deprecated: permanent deletion requires POST /employees/:id/permanent-delete',
  })
  remove() {
    return { message: 'Use POST /employees/:id/permanent-delete with the current admin password.' };
  }

  @Post(':id/permanent-delete')
  @RequirePermissions('employee:delete')
  @ApiOperation({
    summary: 'Permanently delete an employee, account, and all employee-owned history (ADMIN only)',
  })
  permanentlyDelete(
    @Param('id') id: string,
    @Body() dto: PermanentDeleteEmployeeDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.employees.permanentlyDelete(id, dto.currentPassword, {
      actorId: user.id,
      actorRoles: user.roles,
      isSuperAdmin: user.isSuperAdmin,
    });
  }

  @Post(':id/terminate')
  @ApiOperation({ summary: 'Terminate an employee while retaining all history' })
  async terminate(
    @Param('id') id: string,
    @Body() dto: TerminateEmployeeDto,
    @CurrentUser() user: RequestUser,
  ) {
    const scope = this.effectiveScope(user, ['employee:manage:update', 'employee-history:update']);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException('Không có quyền cho thôi việc nhân viên');
    }
    if (scope === 'BRANCH') {
      const { from, to } = this.currentMonth();
      await this.employees.getById(id, false, {
        scope: 'BRANCH',
        employeeId: user.employeeId,
        branchIds: this.resolveUserBranchIds(user, from, to),
        from,
        to,
      });
    }
    return this.employees.terminate(id, dto, { actorId: user.id });
  }

  @Post(':id/return-to-work')
  @ApiOperation({
    summary: 'Return an offboarded, on-leave, or scheduled-exit employee to active work',
  })
  async returnToWork(
    @Param('id') id: string,
    @Body() dto: ReturnToWorkDto,
    @CurrentUser() user: RequestUser,
  ) {
    const scope = this.effectiveScope(user, ['employee:manage:update', 'employee-history:update']);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException('Không có quyền cập nhật quay lại làm việc cho nhân viên');
    }
    if (scope === 'BRANCH') {
      const { from, to } = this.currentMonth();
      await this.employees.getById(
        id,
        false,
        {
          scope: 'BRANCH',
          employeeId: user.employeeId,
          branchIds: this.resolveUserBranchIds(user, from, to),
          from,
          to,
        },
        { skipScheduledExitCheck: true },
      );
    }
    return this.employees.returnToWork(id, dto, { actorId: user.id });
  }

  @Post(':id/restore')
  @RequirePermissions('employee:manage:update')
  @ApiOperation({ summary: 'Restore a soft-deleted employee' })
  async restore(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    if (permissionScope(user, 'employee:manage:update') === 'BRANCH') {
      const { from, to } = this.currentMonth();
      await this.employees.getById(id, false, {
        scope: 'BRANCH',
        employeeId: user.employeeId,
        branchIds: this.resolveUserBranchIds(user, from, to),
        from,
        to,
      });
    }
    return this.employees.restore(id, { actorId: user.id });
  }

  // ---- Job & salary history ----

  @Post(':id/job-history')
  @RequirePermissions('employee-history:update')
  @ApiOperation({ summary: 'Add a job-history entry' })
  async addJobHistory(
    @Param('id') id: string,
    @Body() dto: CreateJobHistoryDto,
    @CurrentUser() user: RequestUser,
  ) {
    if (!this.canFullEmploymentUpdate(user)) {
      throw new ForbiddenException(
        'Quản lý chỉ được cập nhật trạng thái tạm nghỉ hoặc cho thôi việc',
      );
    }
    await this.assertBranchPermissionTarget(id, user, 'employee-history:update');
    return this.employees.addJobHistory(id, dto, { actorId: user.id });
  }

  @Post(':id/salary-history')
  @RequirePermissions('payroll:update')
  @ApiOperation({ summary: 'Add a salary-history entry' })
  addSalaryHistory(
    @Param('id') id: string,
    @Body() dto: CreateSalaryHistoryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.employees.addSalaryHistory(id, dto, { actorId: user.id });
  }

  // ---- Documents (presigned upload flow) ----

  @Get(':id/assets')
  @RequirePermissions('employee:read')
  listAssets(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    const { from, to } = this.currentMonth();
    return this.employees.listAssets(id, {
      scope: permissionScope(user, 'employee:read'),
      employeeId: user.employeeId,
      branchIds: branchIdsForPeriod(user, from, to),
      from,
      to,
    });
  }

  @Post(':id/assets')
  @RequirePermissions('employee-assets:update')
  async createAsset(
    @Param('id') id: string,
    @Body() dto: CreateEmployeeAssetDto,
    @CurrentUser() user: RequestUser,
  ) {
    await this.assertBranchPermissionTarget(id, user, 'employee-assets:update');
    return this.employees.createAsset(id, dto, { actorId: user.id });
  }

  @Put(':id/assets/:assetId')
  @RequirePermissions('employee-assets:update')
  async updateAsset(
    @Param('id') id: string,
    @Param('assetId') assetId: string,
    @Body() dto: CreateEmployeeAssetDto,
    @CurrentUser() user: RequestUser,
  ) {
    await this.assertBranchPermissionTarget(id, user, 'employee-assets:update');
    return this.employees.updateAsset(id, assetId, dto, { actorId: user.id });
  }

  @Delete(':id/assets/:assetId')
  @RequirePermissions('employee-assets:delete')
  async removeAsset(
    @Param('id') id: string,
    @Param('assetId') assetId: string,
    @CurrentUser() user: RequestUser,
  ) {
    await this.assertBranchPermissionTarget(id, user, 'employee-assets:delete');
    return this.employees.removeAsset(id, assetId, { actorId: user.id });
  }

  @Post(':id/assets/:assetId/return')
  @RequirePermissions('employee-assets:update')
  async returnAsset(
    @Param('id') id: string,
    @Param('assetId') assetId: string,
    @CurrentUser() user: RequestUser,
  ) {
    await this.assertBranchPermissionTarget(id, user, 'employee-assets:update');
    return this.employees.returnAsset(id, assetId, { actorId: user.id });
  }

  @Post(':id/uploads')
  @ApiOperation({ summary: 'Get a presigned URL to upload a photo/document' })
  async presign(
    @Param('id') id: string,
    @Body() dto: PresignUploadDto,
    @CurrentUser() user: RequestUser,
  ) {
    const allowedPerms =
      dto.kind === 'document'
        ? ['employee-assets:update', 'employee-history:update', 'employee:manage:update']
        : ['employee-assets:update'];
    const scope = this.effectiveScope(user, allowedPerms);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException('Không có quyền tải tài liệu cho nhân viên này');
    }
    if (scope === 'BRANCH') {
      const { from, to } = this.currentMonth();
      await this.employees.getById(id, false, {
        scope: 'BRANCH',
        employeeId: user.employeeId,
        branchIds: this.resolveUserBranchIds(user, from, to),
        from,
        to,
      });
    }
    return this.employees.presignUpload(id, dto);
  }

  @Post(':id/documents')
  @RequirePermissions('employee-assets:update')
  @ApiOperation({ summary: 'Confirm an uploaded document' })
  async addDocument(
    @Param('id') id: string,
    @Body() dto: CreateDocumentDto,
    @CurrentUser() user: RequestUser,
  ) {
    await this.assertBranchPermissionTarget(id, user, 'employee-assets:update');
    return this.employees.addDocument(id, dto, { actorId: user.id });
  }

  @Delete(':id/documents/:docId')
  @RequirePermissions('employee-assets:delete')
  @ApiOperation({ summary: 'Delete an employee document' })
  async removeDocument(
    @Param('id') id: string,
    @Param('docId') docId: string,
    @CurrentUser() user: RequestUser,
  ) {
    await this.assertBranchPermissionTarget(id, user, 'employee-assets:delete');
    return this.employees.removeDocument(id, docId, { actorId: user.id });
  }

  private async assertBranchPermissionTarget(
    employeeId: string,
    user: RequestUser,
    permission: 'employee-history:update' | 'employee-assets:update' | 'employee-assets:delete',
  ) {
    if (permissionScope(user, permission) !== 'BRANCH') return;
    const { from, to } = this.currentMonth();
    await this.employees.getById(employeeId, false, {
      scope: 'BRANCH',
      employeeId: user.employeeId,
      branchIds: this.resolveUserBranchIds(user, from, to),
      from,
      to,
    });
  }

  private currentMonth() {
    const from = new Date();
    from.setDate(1);
    from.setHours(0, 0, 0, 0);
    const to = new Date(from.getFullYear(), from.getMonth() + 1, 0, 23, 59, 59, 999);
    return { from, to };
  }
}
