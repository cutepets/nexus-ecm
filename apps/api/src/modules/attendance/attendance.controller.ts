import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Optional,
  Post,
  Put,
  Param,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AttendanceService, parseWorkApprovalCsv } from './attendance.service';
import { SchedulesService } from './schedules.service';
import { WorkRosterService } from './work-roster.service';
import { LeaveService } from '../leave/leave.service';
import {
  AttendanceCorrectionQueryDto,
  AttendanceIncidentStatusQueryDto,
  CheckDto,
  AttendanceQueryDto,
  CreateAttendanceApprovalRequestDto,
  CreateManualAttendanceRequestDto,
  CreateAttendanceCorrectionDto,
  CreateWorkApprovalRequestDto,
  isAttendanceIncidentTypeValue,
  RecordAttendanceIncidentDto,
  ReviewAttendanceDto,
  ReviewAttendanceCorrectionDto,
  ReviewWorkApprovalRequestDto,
  UpdateAttendanceCorrectionDto,
  UpdateAttendanceSessionDto,
  CreateAttendanceSessionDto,
  UpdateAttendanceAdjustmentDto,
  UpdateWorkApprovalRequestDto,
  UpdateWorkApprovalRequestResponse,
  WORK_APPROVAL_CATEGORY_VALUES,
  WORK_APPROVAL_REQUEST_TYPE_VALUES,
  WORK_APPROVAL_SOURCE_VALUES,
  WorkApprovalListResponse,
  WorkApprovalQueryDto,
} from './dto/attendance.dto';
import {
  AssignEmployeeScheduleDto,
  ReorderSchedulesDto,
  UpsertEmployeeScheduleOverrideDto,
  UpsertScheduleDto,
} from './dto/schedule.dto';
import {
  ApplyWorkScheduleRangeDto,
  BulkDeleteWorkRosterDto,
  CopyWorkRosterDayDto,
  GenerateWorkRosterDto,
  UpdateDailyScheduleDto,
} from './dto/work-roster.dto';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import {
  branchIdsForPeriod,
  CurrentUser,
  RequestUser,
  isPrivileged,
  permissionScope,
} from '../../common/decorators/current-user.decorator';
import { Throttle } from '@nestjs/throttler';

@ApiTags('attendance')
@ApiBearerAuth()
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly schedules: SchedulesService,
    private readonly rosters: WorkRosterService,
    @Optional() private readonly leave?: LeaveService,
  ) {}

  private currentMonthRange(): { from: Date; to: Date } {
    const now = new Date();
    return {
      from: new Date(now.getFullYear(), now.getMonth(), 1),
      to: new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999),
    };
  }

  private effectiveScope(
    user: RequestUser,
    permissions: string[],
  ): 'ALL' | 'BRANCH' | 'SELF' | 'NONE' {
    if (user.isSuperAdmin) return 'ALL';
    const rank = { NONE: 0, SELF: 1, BRANCH: 2, ALL: 3 } as const;
    let best: 'ALL' | 'BRANCH' | 'SELF' | 'NONE' = 'NONE';
    for (const permission of permissions) {
      const current = permissionScope(user, permission);
      if (rank[current] > rank[best]) best = current;
    }
    return best;
  }

  private canDeleteAnyCorrection(user: RequestUser): boolean {
    return Boolean(
      user.isSuperAdmin ||
        user.roles.includes('admin') ||
        permissionScope(user, 'attendance:delete') === 'ALL' ||
        permissionScope(user, 'attendance-correction:delete') === 'ALL' ||
        permissionScope(user, 'attendance:review') === 'ALL' ||
        (user.roles.includes('hr') && permissionScope(user, 'attendance:read') === 'ALL'),
    );
  }

  private parseBoundaryDate(value: string | undefined, endOfDay: boolean): Date | undefined {
    if (!value) return undefined;
    const trimmed = value.trim();
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? new Date(`${trimmed}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`)
      : new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }

  private async resolveManagerBranchIds(
    user: RequestUser,
    fromStr?: string,
    toStr?: string,
  ): Promise<string[]> {
    const assignments = user.branchAssignments ?? [];
    const validFrom = this.parseBoundaryDate(fromStr, false);
    const validTo = this.parseBoundaryDate(toStr, true);

    let ids: string[];
    if (validFrom && validTo) {
      ids = branchIdsForPeriod(user, validFrom, validTo);
    } else if (validFrom) {
      ids = [
        ...new Set(
          assignments
            .filter((item) => !item.effectiveTo || item.effectiveTo >= validFrom)
            .map((item) => item.branchId),
        ),
      ];
    } else if (validTo) {
      ids = [
        ...new Set(
          assignments.filter((item) => item.effectiveFrom <= validTo).map((item) => item.branchId),
        ),
      ];
    } else {
      // No date range specified: include all branches managed by the user across periods
      ids = [...new Set(assignments.map((item) => item.branchId))];
    }

    const directBranchId =
      user.primaryBranchId ?? (user as RequestUser & { branchId?: string | null }).branchId;
    if (directBranchId && !ids.includes(directBranchId)) {
      ids.push(directBranchId);
    }

    if (
      ids.length === 0 &&
      user.employeeId &&
      typeof this.attendance.getEmployeePrimaryBranchId === 'function'
    ) {
      const primaryBranchId = await this.attendance.getEmployeePrimaryBranchId(user.employeeId);
      if (primaryBranchId) {
        ids.push(primaryBranchId);
      }
    }

    return ids;
  }

  private emptyWorkApprovalResponse(
    query: WorkApprovalQueryDto,
    wantMeta: boolean,
  ): WorkApprovalListResponse | [] {
    if (!wantMeta) return [];
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize ?? 50));
    return {
      items: [],
      total: 0,
      page,
      pageSize,
      totalPages: 0,
      countsByStatus: {
        ALL: 0,
        PENDING: 0,
        NEEDS_MORE_INFO: 0,
        APPROVED: 0,
        REJECTED: 0,
        WITHDRAWN: 0,
      },
    };
  }

  private async resolveWorkApprovalFeed(
    query: WorkApprovalQueryDto,
    user: RequestUser,
    forceMeta = false,
  ) {
    const attReadScope = this.effectiveScope(user, ['attendance:read', 'attendance:review']);
    const attReviewScope = this.effectiveScope(user, ['attendance:review']);
    const leaveReadScope = this.effectiveScope(user, ['leave:read', 'leave:approve']);
    const leaveApproveScope = this.effectiveScope(user, ['leave:approve']);

    const hasAttendanceRead = attReadScope !== 'NONE';
    const hasLeaveRead = leaveReadScope !== 'NONE';

    if (!hasAttendanceRead && !hasLeaveRead) {
      throw new ForbiddenException('Không có quyền xem phiếu duyệt');
    }

    const sources = parseWorkApprovalCsv(query.source, WORK_APPROVAL_SOURCE_VALUES, 'source');
    const requestTypes = parseWorkApprovalCsv(
      query.requestType,
      WORK_APPROVAL_REQUEST_TYPE_VALUES,
      'requestType',
    );
    const categories = parseWorkApprovalCsv(
      query.category,
      WORK_APPROVAL_CATEGORY_VALUES,
      'category',
    );

    if (
      !hasAttendanceRead &&
      (sources.includes('CORRECTION') ||
        sources.includes('ATTENDANCE') ||
        requestTypes.some((t) => t !== 'LEAVE') ||
        categories.some((c) => c !== 'LEAVE'))
    ) {
      throw new ForbiddenException('Không có quyền xem đơn chấm công');
    }
    if (
      !hasLeaveRead &&
      (sources.includes('LEAVE') || requestTypes.includes('LEAVE') || categories.includes('LEAVE'))
    ) {
      throw new ForbiddenException('Không có quyền xem đơn xin nghỉ');
    }

    const isMine = query.mine === 'true' || query.mine === '1' || query.view === 'mine';
    const viewMode = isMine ? 'mine' : (query.view ?? 'all');
    const wantMeta = Boolean(
      forceMeta ||
        query.includeMeta === 'true' ||
        query.includeMeta === '1' ||
        query.page !== undefined ||
        query.pageSize !== undefined,
    );

    if (viewMode === 'mine') {
      if (!user.employeeId) {
        return this.emptyWorkApprovalResponse(query, wantMeta);
      }
      return this.attendance.listWorkApprovalRequests(query, {
        includeAttendance: hasAttendanceRead,
        correctionEmployeeId: user.employeeId,
        attendanceEmployeeId: user.employeeId,
        includeLeave: hasLeaveRead,
        leaveEmployeeId: user.employeeId,
        forceMeta,
      });
    }

    if (viewMode === 'actionable') {
      const canReviewAttendance = attReviewScope === 'ALL' || attReviewScope === 'BRANCH';
      const canApproveLeave = leaveApproveScope === 'ALL' || leaveApproveScope === 'BRANCH';
      if (!canReviewAttendance && !canApproveLeave) {
        return this.emptyWorkApprovalResponse(query, wantMeta);
      }
      const needsBranch =
        (canReviewAttendance && attReviewScope === 'BRANCH') ||
        (canApproveLeave && leaveApproveScope === 'BRANCH');
      const branchIds = needsBranch
        ? await this.resolveManagerBranchIds(user, query.from, query.to)
        : undefined;
      return this.attendance.listWorkApprovalRequests(query, {
        includeAttendance: canReviewAttendance,
        correctionEmployeeId: null,
        correctionBranchIds: attReviewScope === 'BRANCH' ? branchIds : undefined,
        attendanceEmployeeId: null,
        attendanceBranchIds: attReviewScope === 'BRANCH' ? branchIds : undefined,
        includeLeave: canApproveLeave,
        leaveEmployeeId: null,
        leaveBranchIds: leaveApproveScope === 'BRANCH' ? branchIds : undefined,
        forceMeta,
      });
    }

    // viewMode === "all"
    const needsBranch = attReadScope === 'BRANCH' || leaveReadScope === 'BRANCH';
    const branchIds = needsBranch
      ? await this.resolveManagerBranchIds(user, query.from, query.to)
      : undefined;

    const correctionEmployeeId = attReadScope === 'SELF' ? (user.employeeId ?? '__none__') : null;
    const correctionBranchIds = attReadScope === 'BRANCH' ? branchIds : undefined;
    const leaveEmployeeId = leaveReadScope === 'SELF' ? (user.employeeId ?? '__none__') : null;
    const leaveBranchIds = leaveReadScope === 'BRANCH' ? branchIds : undefined;

    return this.attendance.listWorkApprovalRequests(query, {
      includeAttendance: hasAttendanceRead,
      correctionEmployeeId,
      correctionBranchIds,
      attendanceEmployeeId: correctionEmployeeId,
      attendanceBranchIds: correctionBranchIds,
      includeLeave: hasLeaveRead,
      leaveEmployeeId,
      leaveBranchIds,
      forceMeta,
    });
  }

  private async resolveCorrectionSubmitEmployeeId(
    requestedEmployeeId: string | undefined,
    user: RequestUser,
  ): Promise<string> {
    if (requestedEmployeeId && requestedEmployeeId !== user.employeeId) {
      if (isPrivileged(user, 'attendance:update') || isPrivileged(user, 'attendance:review')) {
        return requestedEmployeeId;
      }
      if (
        permissionScope(user, 'attendance:update') === 'BRANCH' ||
        permissionScope(user, 'attendance:review') === 'BRANCH'
      ) {
        const { from, to } = this.currentMonthRange();
        await this.attendance.assertEmployeeInBranches(
          requestedEmployeeId,
          branchIdsForPeriod(user, from, to),
        );
        return requestedEmployeeId;
      }
      throw new ForbiddenException('Chỉ được gửi đơn xin duyệt công cho chính mình');
    }
    if (!user.employeeId)
      throw new ForbiddenException('Tài khoản chưa được liên kết với hồ sơ nhân viên');
    return user.employeeId;
  }

  /** Automatic face attendance always belongs to the authenticated employee. */
  private resolveSelf(dto: CheckDto, user: RequestUser): CheckDto {
    if (!user.employeeId)
      throw new ForbiddenException('Tài khoản chưa được liên kết với hồ sơ nhân viên');
    return { ...dto, employeeId: user.employeeId };
  }

  private async assertAttendanceUpdateScope(attendanceId: string, user: RequestUser) {
    const scope = permissionScope(user, 'attendance:update');
    if (scope === 'ALL') return;
    if (scope !== 'BRANCH') throw new ForbiddenException('Không có quyền sửa bản ghi chấm công');
    const from = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const to = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0);
    await this.attendance.assertAttendanceInBranches(
      attendanceId,
      branchIdsForPeriod(user, from, to),
    );
  }

  @Post('check-in')
  @RequirePermissions('attendance:create')
  @ApiOperation({
    summary: 'Face check-in (verifies match, liveness, derives status)',
  })
  checkIn(@Body() dto: CheckDto, @CurrentUser() user: RequestUser) {
    return this.attendance.checkIn(this.resolveSelf(dto, user), {
      actorId: user.id,
    });
  }

  @Post('check-out')
  @RequirePermissions('attendance:create')
  @ApiOperation({ summary: 'Face check-out for the current day' })
  checkOut(@Body() dto: CheckDto, @CurrentUser() user: RequestUser) {
    return this.attendance.checkOut(this.resolveSelf(dto, user), {
      actorId: user.id,
    });
  }

  @Get('check-policy')
  @RequirePermissions('attendance:create')
  @ApiOperation({
    summary: 'Public-safe attendance camera policy for the current user',
  })
  checkPolicy() {
    return this.attendance.checkPolicy();
  }

  @Post('liveness-challenge')
  @RequirePermissions('attendance:create')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Issue a short-lived face liveness challenge' })
  livenessChallenge(@CurrentUser() user: RequestUser) {
    return this.attendance.issueLivenessChallenge(user.id);
  }

  @Post('incidents/record')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('attendance:create')
  @ApiOperation({
    summary:
      'Record a client/device attendance incident attempt and return prefill suggestion after 3 failures',
  })
  recordAttendanceIncident(
    @Body() dto: RecordAttendanceIncidentDto,
    @CurrentUser() user: RequestUser,
  ) {
    if (!user.employeeId) {
      throw new ForbiddenException('Tài khoản chưa được liên kết với hồ sơ nhân viên');
    }
    return this.attendance.recordAttendanceIncident(user.employeeId, dto);
  }

  @Get('incidents/status')
  @ApiOperation({
    summary:
      'Read current employee daily attendance incident counters and eligible approval prefill suggestions',
  })
  attendanceIncidentStatus(
    @Query() query: AttendanceIncidentStatusQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    if (
      !user.isSuperAdmin &&
      !user.permissions.includes('attendance:read') &&
      !user.permissions.includes('attendance:create')
    ) {
      throw new ForbiddenException('Không có quyền xem trạng thái sự cố chấm công');
    }
    if (!user.employeeId) {
      throw new ForbiddenException('Tài khoản chưa được liên kết với hồ sơ nhân viên');
    }
    return this.attendance.getAttendanceIncidentStatus(user.employeeId, query);
  }

  @Get('manual-work-schedules')
  @RequirePermissions('attendance:read')
  @ApiOperation({
    summary: 'List work schedules available for attendance requests',
  })
  manualWorkSchedules() {
    return this.schedules.list();
  }

  @Get('request-branches')
  @RequirePermissions('attendance:read')
  @ApiOperation({ summary: 'List active branches available for attendance requests' })
  requestBranches() {
    return this.attendance.listRequestBranches();
  }

  private isRosterAdmin(user: RequestUser): boolean {
    return Boolean(
      user.isSuperAdmin ||
        user.roles.some((role) => role.toLowerCase() === 'admin') ||
        permissionScope(user, 'company:update') === 'ALL' ||
        permissionScope(user, 'attendance:update') === 'ALL',
    );
  }

  private async resolveManagerMonthBranchIds(
    user: RequestUser,
    month: string | undefined,
  ): Promise<string[]> {
    const match = /^(\d{4})-(\d{2})$/.exec((month ?? '').trim());
    if (match) {
      const year = Number(match[1]);
      const monthNum = Number(match[2]);
      const lastDay = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
      return this.resolveManagerBranchIds(
        user,
        `${match[1]}-${match[2]}-01`,
        `${match[1]}-${match[2]}-${String(lastDay).padStart(2, '0')}`,
      );
    }
    return this.resolveManagerBranchIds(user);
  }

  @Get('roster')
  @RequirePermissions('attendance:read')
  @ApiOperation({ summary: 'Monthly work roster, grouped by store in the client' })
  async roster(
    @Query('month') month: string,
    @Query('coworkers') coworkers: string | undefined,
    @CurrentUser() user: RequestUser,
  ) {
    const readScope = this.effectiveScope(user, [
      'attendance:read',
      'attendance:review',
      'attendance:update',
    ]);
    const selfOnly = readScope === 'SELF';
    const canViewAll =
      readScope === 'ALL' ||
      isPrivileged(user, 'attendance:update') ||
      isPrivileged(user, 'attendance-policy:update');
    const isAdmin = this.isRosterAdmin(user);
    const canGenerateRoster =
      isAdmin || permissionScope(user, 'attendance-policy:update') !== 'NONE';
    let managedBranchIds: string[] | undefined;
    if (readScope === 'BRANCH' || (!isAdmin && canGenerateRoster)) {
      managedBranchIds = await this.resolveManagerMonthBranchIds(user, month);
    }
    return this.rosters.list(
      month,
      user.employeeId,
      canViewAll,
      selfOnly,
      selfOnly && coworkers === 'true',
      readScope === 'BRANCH' ? managedBranchIds : undefined,
      canGenerateRoster
        ? { isAdmin, managerBranchIds: isAdmin ? undefined : managedBranchIds }
        : undefined,
    );
  }

  @Post('roster/generate')
  @RequirePermissions('attendance-policy:update')
  async generateRoster(@Body() dto: GenerateWorkRosterDto, @CurrentUser() user: RequestUser) {
    const isAdmin = this.isRosterAdmin(user);
    const managedBranchIds = isAdmin
      ? undefined
      : await this.resolveManagerMonthBranchIds(user, dto.month);
    return this.rosters.generate(
      dto.month,
      { actorId: user.id },
      {
        enforceScheduleWindow: true,
        isAdmin,
        managedBranchIds,
        requestedBranchId: dto.branchId?.trim() || undefined,
      },
    );
  }

  @Put('roster/day')
  @RequirePermissions('attendance-policy:update')
  updateRosterDay(@Body() dto: UpdateDailyScheduleDto, @CurrentUser() user: RequestUser) {
    return this.rosters.updateDay(dto, { actorId: user.id });
  }

  @Post('roster/range')
  @RequirePermissions('attendance-policy:update')
  applyRosterRange(@Body() dto: ApplyWorkScheduleRangeDto, @CurrentUser() user: RequestUser) {
    return this.rosters.applyRange(dto, { actorId: user.id });
  }

  @Post('roster/bulk-delete')
  @RequirePermissions('attendance-policy:update')
  bulkDeleteRoster(@Body() dto: BulkDeleteWorkRosterDto, @CurrentUser() user: RequestUser) {
    return this.rosters.bulkDelete(dto, { actorId: user.id });
  }

  @Post('roster/copy-day')
  @RequirePermissions('attendance-policy:update')
  copyRosterDay(@Body() dto: CopyWorkRosterDayDto, @CurrentUser() user: RequestUser) {
    return this.rosters.copyDay(dto, { actorId: user.id });
  }

  @Post('manual-requests')
  @RequirePermissions('attendance:create')
  @ApiOperation({
    summary: 'Create a self-service manual attendance request after failed face verification',
  })
  createManualRequest(
    @Body() dto: CreateManualAttendanceRequestDto,
    @CurrentUser() user: RequestUser,
  ) {
    const canSubmitOnBehalf = isPrivileged(user, 'attendance:update');
    if (!canSubmitOnBehalf && (!user.employeeId || user.employeeId !== dto.employeeId))
      throw new ForbiddenException('Chỉ được chấm công thủ công cho chính mình');
    const isManagerOnBehalf = Boolean(
      canSubmitOnBehalf && dto.employeeId && dto.employeeId !== user.employeeId,
    );
    return this.attendance.createManualAttendanceRequest(
      dto,
      { actorId: user.id },
      { requireEvidencePhoto: !isManagerOnBehalf },
    );
  }

  private shouldBypassRetroactiveLimit(
    user: RequestUser,
    targetEmployeeId: string,
    reviewPermission: 'attendance:review' | 'leave:approve',
  ): boolean {
    if (!targetEmployeeId || targetEmployeeId === user.employeeId) {
      return false;
    }
    return Boolean(
      user.isSuperAdmin ||
        user.roles.some((role) => role.toLowerCase() === 'admin') ||
        permissionScope(user, reviewPermission) === 'ALL',
    );
  }

  @Post('approval-requests')
  @RequirePermissions('attendance:create')
  @ApiOperation({
    summary: 'Create a pending attendance request for an exception',
  })
  createApprovalRequest(
    @Body() dto: CreateAttendanceApprovalRequestDto,
    @CurrentUser() user: RequestUser,
  ) {
    const canSubmitOnBehalf = isPrivileged(user, 'attendance:update');
    if (!canSubmitOnBehalf && user.employeeId !== dto.employeeId)
      throw new ForbiddenException('Chỉ được gửi yêu cầu cho chính mình');
    const isManagerOnBehalf = Boolean(
      canSubmitOnBehalf && dto.employeeId && dto.employeeId !== user.employeeId,
    );
    return this.attendance.createApprovalRequest(
      dto,
      { actorId: user.id },
      {
        bypassRetroactiveLimit: this.shouldBypassRetroactiveLimit(
          user,
          dto.employeeId,
          'attendance:review',
        ),
        requireEvidencePhoto: !isManagerOnBehalf,
      },
    );
  }

  @Get('pending-approvals')
  @RequirePermissions('attendance:review')
  @ApiOperation({ summary: 'List attendance requests awaiting review' })
  async pendingApprovals(@CurrentUser() user: RequestUser) {
    const scope = permissionScope(user, 'attendance:review');
    const branchIds = scope === 'BRANCH' ? await this.resolveManagerBranchIds(user) : undefined;
    return this.attendance.pendingApprovals(branchIds);
  }

  @Get(':id/approval-history')
  @RequirePermissions('attendance:read')
  @ApiOperation({
    summary: 'Read the audit history of an attendance approval request',
  })
  approvalHistory(@Param('id') id: string) {
    return this.attendance.approvalHistory(id);
  }

  @Put(':id/review')
  @RequirePermissions('attendance:review')
  @ApiOperation({ summary: 'Approve or reject a pending attendance request' })
  async reviewApproval(
    @Param('id') id: string,
    @Body() dto: ReviewAttendanceDto,
    @CurrentUser() user: RequestUser,
  ) {
    const scope = permissionScope(user, 'attendance:review');
    const branchIds = scope === 'BRANCH' ? await this.resolveManagerBranchIds(user) : undefined;
    return this.attendance.reviewApproval(id, dto, { actorId: user.id }, branchIds);
  }

  @Delete(':id/approval-request')
  @ApiOperation({ summary: 'Manager or admin removes an attendance approval request' })
  async removeApprovalRequest(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    const scope = this.effectiveScope(user, [
      'attendance:delete',
      'attendance-correction:delete',
      'attendance:review',
    ]);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException('Không có quyền xóa phiếu xin duyệt chấm công');
    }
    if (scope === 'BRANCH') {
      const branchIds = await this.resolveManagerBranchIds(user);
      await this.attendance.assertAttendanceInBranches(id, branchIds);
    }
    return this.attendance.removeApprovalRequest(id, { actorId: user.id });
  }

  @Put(':attendanceId/sessions/:sessionId')
  @RequirePermissions('attendance:update')
  @ApiOperation({ summary: 'Admin updates a recorded attendance session' })
  async updateSession(
    @Param('attendanceId') attendanceId: string,
    @Param('sessionId') sessionId: string,
    @Body() dto: UpdateAttendanceSessionDto,
    @CurrentUser() user: RequestUser,
  ) {
    await this.assertAttendanceUpdateScope(attendanceId, user);
    return this.attendance.updateSession(attendanceId, sessionId, dto, {
      actorId: user.id,
    });
  }

  @Post(':attendanceId/sessions')
  @RequirePermissions('attendance:update')
  @ApiOperation({ summary: 'Manager adds the second attendance session' })
  async createSession(
    @Param('attendanceId') attendanceId: string,
    @Body() dto: CreateAttendanceSessionDto,
    @CurrentUser() user: RequestUser,
  ) {
    await this.assertAttendanceUpdateScope(attendanceId, user);
    return this.attendance.createSession(attendanceId, dto, {
      actorId: user.id,
    });
  }

  @Put(':id/adjustment')
  @ApiOperation({
    summary:
      'Manager updates the schedule or financial override of one attendance record (without modifying raw punch timestamps)',
  })
  async updateAdjustment(
    @Param('id') id: string,
    @Body() dto: UpdateAttendanceAdjustmentDto,
    @CurrentUser() user: RequestUser,
  ) {
    const scope = this.effectiveScope(user, [
      'attendance:update',
      'attendance:review',
      'attendance-policy:update',
    ]);
    if (scope === 'NONE' || scope === 'SELF') {
      throw new ForbiddenException(
        'Không có quyền điều chỉnh ca làm hoặc phê duyệt bản ghi chấm công',
      );
    }
    if (scope === 'BRANCH') {
      const branchIds = await this.resolveManagerBranchIds(user);
      await this.attendance.assertAttendanceInBranches(id, branchIds);
    }
    return this.attendance.updateAdjustment(id, dto, { actorId: user.id });
  }

  @Delete(':attendanceId/sessions/:sessionId')
  @RequirePermissions('attendance:update')
  @ApiOperation({ summary: 'Admin removes a recorded attendance session' })
  async removeSession(
    @Param('attendanceId') attendanceId: string,
    @Param('sessionId') sessionId: string,
    @CurrentUser() user: RequestUser,
  ) {
    await this.assertAttendanceUpdateScope(attendanceId, user);
    return this.attendance.removeSession(attendanceId, sessionId, {
      actorId: user.id,
    });
  }

  @Get('work-approval-requests/summary')
  @ApiOperation({
    summary:
      'Unified list with metadata, pagination, and countsByStatus across CORRECTION + LEAVE + ATTENDANCE',
  })
  workApprovalRequestsSummary(
    @Query() query: WorkApprovalQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.resolveWorkApprovalFeed(query, user, true);
  }

  @Get('work-approval-requests')
  @ApiOperation({
    summary:
      'Unified list of work approval requests across CORRECTION, LEAVE, and ATTENDANCE (pass includeMeta=true or page/pageSize for countsByStatus & pagination)',
  })
  listWorkApprovalRequests(@Query() query: WorkApprovalQueryDto, @CurrentUser() user: RequestUser) {
    return this.resolveWorkApprovalFeed(query, user, false);
  }

  @Get('work-approval-requests/:source/:id')
  @ApiOperation({
    summary:
      'Read a single unified work approval item by source (correction | leave | attendance) and ID',
  })
  async getWorkApprovalRequestById(
    @Param('source') source: string,
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ) {
    const item = await this.readWorkApprovalRequestById(source, id, user);
    const [withCode] = await this.attendance.attachWorkApprovalCodes([item]);
    return withCode;
  }

  private async readWorkApprovalRequestById(source: string, id: string, user: RequestUser) {
    const normalized = source.toUpperCase();
    if (normalized === 'CORRECTION') {
      const readScope = this.effectiveScope(user, ['attendance:read', 'attendance:review']);
      if (readScope === 'NONE') {
        throw new ForbiddenException('Không có quyền xem đơn xin duyệt công');
      }
      const scopeEmployeeId = readScope === 'SELF' ? (user.employeeId ?? '__none__') : null;
      const branchIds =
        readScope === 'BRANCH' ? await this.resolveManagerBranchIds(user) : undefined;
      const item = await this.attendance.getCorrectionRequestById(id, {
        scopeEmployeeId,
        branchIds,
      });
      return this.attendance.toUnifiedWorkApprovalFromCorrection(item);
    }

    if (normalized === 'LEAVE') {
      const readScope = this.effectiveScope(user, ['leave:read', 'leave:approve']);
      if (readScope === 'NONE') {
        throw new ForbiddenException('Không có quyền xem đơn xin nghỉ');
      }
      if (!this.leave) {
        throw new BadRequestException('Dịch vụ xin nghỉ hiện không khả dụng');
      }
      if (readScope === 'SELF') {
        const leave = await this.leave.getById(id, {
          employeeId: user.employeeId ?? '__none__',
        });
        return this.attendance.toUnifiedWorkApprovalFromLeave(leave);
      }
      if (readScope === 'BRANCH') {
        const branchIds = await this.resolveManagerBranchIds(user);
        const raw = await this.leave.getById(id);
        const scoped = await this.leave.getById(id, {
          branchIds,
          from: raw.startDate,
          to: raw.endDate,
        });
        return this.attendance.toUnifiedWorkApprovalFromLeave(scoped);
      }
      const leave = await this.leave.getById(id);
      return this.attendance.toUnifiedWorkApprovalFromLeave(leave);
    }

    if (normalized === 'ATTENDANCE') {
      const readScope = this.effectiveScope(user, ['attendance:read', 'attendance:review']);
      if (readScope === 'NONE') {
        throw new ForbiddenException('Không có quyền xem phiếu chấm công');
      }
      const scopeEmployeeId = readScope === 'SELF' ? (user.employeeId ?? '__none__') : null;
      const branchIds =
        readScope === 'BRANCH' ? await this.resolveManagerBranchIds(user) : undefined;
      return this.attendance.getUnifiedAttendanceApprovalById(id, {
        scopeEmployeeId,
        branchIds,
      });
    }

    throw new BadRequestException(
      'Nguồn đơn không hợp lệ (chỉ hỗ trợ correction, leave hoặc attendance)',
    );
  }

  @Post('work-approval-requests')
  @ApiOperation({
    summary:
      'Unified create endpoint for work approval requests (delegates LEAVE to LeaveService and attendance types to AttendanceService)',
  })
  async createWorkApprovalRequest(
    @Body() dto: CreateWorkApprovalRequestDto,
    @CurrentUser() user: RequestUser,
  ) {
    if (dto.requestType === 'LEAVE') {
      if (!user.isSuperAdmin && !user.permissions.includes('leave:create')) {
        throw new ForbiddenException('Không có quyền tạo đơn xin nghỉ');
      }
      if (!this.leave) {
        throw new BadRequestException('Dịch vụ xin nghỉ hiện không khả dụng');
      }
      if (!dto.leaveTypeId) {
        throw new BadRequestException('Vui lòng chọn loại nghỉ phép');
      }
      const startDate = dto.startDate ?? dto.workDate;
      const endDate = dto.endDate ?? startDate;
      if (!startDate || !endDate) {
        throw new BadRequestException('Vui lòng chọn ngày nghỉ phép');
      }
      let targetEmployeeId = dto.employeeId;
      if (!isPrivileged(user, 'leave:approve')) {
        if (!user.employeeId)
          throw new ForbiddenException('Tài khoản chưa được liên kết với hồ sơ nhân viên');
        targetEmployeeId = user.employeeId;
      } else if (!targetEmployeeId) {
        if (!user.employeeId) throw new BadRequestException('Vui lòng chọn nhân viên');
        targetEmployeeId = user.employeeId;
      }
      const incomingPhotos: string[] = [];
      if (dto.evidencePhoto) incomingPhotos.push(dto.evidencePhoto);
      if (dto.evidencePhotos?.length) {
        for (const photo of dto.evidencePhotos) {
          if (!incomingPhotos.includes(photo)) incomingPhotos.push(photo);
        }
      }
      const isManagerOnBehalf = Boolean(
        isPrivileged(user, 'leave:approve') &&
          targetEmployeeId &&
          targetEmployeeId !== user.employeeId,
      );
      const created = await this.leave.create(
        {
          employeeId: targetEmployeeId,
          leaveTypeId: dto.leaveTypeId,
          startDate,
          endDate,
          reason: dto.reason,
          documentUrl: dto.documentUrl,
          evidencePhotos: incomingPhotos.length ? incomingPhotos : undefined,
        },
        { actorId: user.id },
        {
          bypassRetroactiveLimit: this.shouldBypassRetroactiveLimit(
            user,
            targetEmployeeId,
            'leave:approve',
          ),
          requireEvidencePhoto: !isManagerOnBehalf,
        },
      );
      return this.attendance.toUnifiedWorkApprovalFromLeave(created);
    }

    if (!user.isSuperAdmin && !user.permissions.includes('attendance:create')) {
      throw new ForbiddenException('Không có quyền tạo đơn xin duyệt công');
    }
    if (dto.reason.trim().length < 5) {
      throw new BadRequestException('Lý do phải có ít nhất 5 ký tự');
    }
    const targetEmployeeId = await this.resolveCorrectionSubmitEmployeeId(dto.employeeId, user);
    const isManagerOnBehalf = Boolean(targetEmployeeId && targetEmployeeId !== user.employeeId);
    const bypassRetroactiveLimit = this.shouldBypassRetroactiveLimit(
      user,
      targetEmployeeId,
      'attendance:review',
    );
    if (isAttendanceIncidentTypeValue(dto.requestType)) {
      const incomingPhotos: string[] = [];
      if (dto.evidencePhoto) incomingPhotos.push(dto.evidencePhoto);
      if (dto.evidencePhotos?.length) {
        for (const photo of dto.evidencePhotos) {
          if (!incomingPhotos.includes(photo)) incomingPhotos.push(photo);
        }
      }
      const resolvedBranchLocationId =
        dto.branchLocationId ??
        (dto.branchId
          ? await this.attendance.resolveBranchLocationForBranch(dto.branchId)
          : undefined);
      const created = await this.attendance.createApprovalRequest(
        {
          employeeId: targetEmployeeId,
          attendanceId: dto.attendanceId,
          workDate: dto.workDate,
          action: 'REVIEW',
          exceptionType: dto.requestType,
          note: dto.reason,
          appliesTo: dto.appliesTo,
          workScheduleId: dto.workScheduleId,
          branchLocationId: resolvedBranchLocationId,
          targetEmployeeId:
            dto.requestType === 'FACE_UNRECOGNIZED'
              ? (dto.targetEmployeeId ?? targetEmployeeId)
              : dto.targetEmployeeId,
          proposedCheckIn: dto.proposedCheckIn,
          proposedCheckOut: dto.proposedCheckOut,
          proposedCheckIn2: dto.proposedCheckIn2,
          proposedCheckOut2: dto.proposedCheckOut2,
          evidencePhotos: incomingPhotos.length ? incomingPhotos : undefined,
        },
        { actorId: user.id },
        { bypassRetroactiveLimit, requireEvidencePhoto: !isManagerOnBehalf },
      );
      return this.attendance.getUnifiedAttendanceApprovalById(created.id);
    }
    const created = await this.attendance.createCorrectionRequest(
      targetEmployeeId,
      {
        requestType: dto.requestType,
        employeeId: targetEmployeeId,
        attendanceId: dto.attendanceId,
        workDate: dto.workDate,
        workScheduleId: dto.workScheduleId,
        branchId: dto.branchId,
        branchLocationId: dto.branchLocationId,
        secondBranchId: dto.secondBranchId,
        secondBranchLocationId: dto.secondBranchLocationId,
        proposedCheckIn: dto.proposedCheckIn,
        proposedCheckOut: dto.proposedCheckOut,
        proposedCheckIn2: dto.proposedCheckIn2,
        proposedCheckOut2: dto.proposedCheckOut2,
        lateArrivalTime: dto.lateArrivalTime,
        overtimeMinutes: dto.overtimeMinutes,
        reason: dto.reason,
        evidencePhoto: dto.evidencePhoto,
        evidencePhotos: dto.evidencePhotos,
      },
      { actorId: user.id },
      { bypassRetroactiveLimit, requireEvidencePhoto: !isManagerOnBehalf },
    );
    return this.attendance.toUnifiedWorkApprovalFromCorrection(created);
  }

  @Put('work-approval-requests/:source/:id/review')
  @ApiOperation({
    summary:
      'Unified review endpoint for work approval requests (source: correction | leave | attendance)',
  })
  async reviewWorkApprovalRequest(
    @Param('source') source: string,
    @Param('id') id: string,
    @Body() dto: ReviewWorkApprovalRequestDto,
    @CurrentUser() user: RequestUser,
  ) {
    const normalized = source.toUpperCase();
    if (normalized === 'LEAVE') {
      if (!user.isSuperAdmin && !user.permissions.includes('leave:approve')) {
        throw new ForbiddenException('Không có quyền duyệt đơn xin nghỉ');
      }
      if (!this.leave) {
        throw new BadRequestException('Dịch vụ xin nghỉ hiện không khả dụng');
      }
      const scope = permissionScope(user, 'leave:approve');
      if (scope === 'SELF') {
        await this.leave.getById(id, {
          employeeId: user.employeeId ?? '__none__',
        });
      } else if (scope === 'BRANCH') {
        const request = await this.leave.getById(id);
        await this.leave.getById(id, {
          branchIds: await this.resolveManagerBranchIds(
            user,
            request.startDate.toISOString(),
            request.endDate.toISOString(),
          ),
          from: request.startDate,
          to: request.endDate,
        });
      }
      const decided = await this.leave.decide(
        id,
        { decision: dto.decision, comment: dto.note },
        user.id,
        { actorId: user.id },
      );
      return this.attendance.toUnifiedWorkApprovalFromLeave(decided);
    }

    if (normalized === 'CORRECTION') {
      if (!user.isSuperAdmin && !user.permissions.includes('attendance:review')) {
        throw new ForbiddenException('Không có quyền duyệt đơn chấm công');
      }
      const scope = permissionScope(user, 'attendance:review');
      const branchIds = scope === 'BRANCH' ? await this.resolveManagerBranchIds(user) : undefined;
      const reviewed = await this.attendance.reviewCorrectionRequest(
        id,
        {
          decision: dto.decision,
          note: dto.note,
          overtimeApprovedMinutes: dto.overtimeApprovedMinutes,
        },
        { actorId: user.id },
        branchIds,
      );
      return this.attendance.toUnifiedWorkApprovalFromCorrection(reviewed);
    }

    if (normalized === 'ATTENDANCE') {
      if (!user.isSuperAdmin && !user.permissions.includes('attendance:review')) {
        throw new ForbiddenException('Không có quyền duyệt phiếu chấm công');
      }
      const scope = permissionScope(user, 'attendance:review');
      const branchIds = scope === 'BRANCH' ? await this.resolveManagerBranchIds(user) : undefined;
      if (dto.decision === 'CANCEL_APPROVAL') {
        await this.attendance.reviewApproval(
          id,
          { cancelApproval: true, note: dto.note },
          { actorId: user.id },
          branchIds,
        );
      } else {
        await this.attendance.reviewApproval(
          id,
          {
            decision: dto.decision,
            note: dto.note,
            overtimeApprovedMinutes: dto.overtimeApprovedMinutes,
            manualScheduleTimes: dto.manualScheduleTimes,
          },
          { actorId: user.id },
          branchIds,
        );
      }
      return this.attendance.getUnifiedAttendanceApprovalById(id);
    }

    throw new BadRequestException(
      'Nguồn đơn không hợp lệ (chỉ hỗ trợ correction, leave hoặc attendance)',
    );
  }

  @Put('work-approval-requests/:source/:id')
  @ApiOperation({
    summary:
      'Unified manager/admin edit endpoint for pending or needs-more-info work approval requests (source: correction | leave | attendance)',
  })
  async updateWorkApprovalRequest(
    @Param('source') source: string,
    @Param('id') id: string,
    @Body() dto: UpdateWorkApprovalRequestDto,
    @CurrentUser() user: RequestUser,
  ): Promise<UpdateWorkApprovalRequestResponse> {
    const normalized = source.toUpperCase();
    const editingReason = dto.reason !== undefined || dto.note !== undefined;
    const reasonScope = permissionScope(user, 'work-approval:edit-reason');
    if (
      editingReason &&
      !user.isSuperAdmin &&
      (!user.permissions.includes('work-approval:edit-reason') ||
        (reasonScope !== 'ALL' && reasonScope !== 'BRANCH'))
    ) {
      throw new ForbiddenException('Không có quyền sửa nội dung phiếu duyệt');
    }
    const restrictReasonToBranch = editingReason && reasonScope === 'BRANCH';
    if (normalized === 'LEAVE') {
      const scope = permissionScope(user, 'leave:update');
      if (
        !user.isSuperAdmin &&
        (!user.permissions.includes('leave:update') || scope === 'NONE' || scope === 'SELF')
      ) {
        throw new ForbiddenException(
          scope === 'SELF'
            ? 'Phạm vi quyền không cho phép chỉnh sửa đơn nghỉ phép của nhân viên'
            : 'Không có quyền chỉnh sửa đơn xin nghỉ phép',
        );
      }
      if (!this.leave) {
        throw new BadRequestException('Dịch vụ xin nghỉ hiện không khả dụng');
      }
      const updated = await this.leave.updateByManager(
        id,
        {
          leaveTypeId: dto.leaveTypeId,
          startDate: dto.startDate,
          endDate: dto.endDate,
          reason: dto.reason,
          editNote: dto.editNote,
        },
        { actorId: user.id },
        scope === 'BRANCH' || restrictReasonToBranch
          ? {
              resolveBranchIds: (from, to) =>
                this.resolveManagerBranchIds(user, from.toISOString(), to.toISOString()),
            }
          : undefined,
      );
      return {
        ...this.attendance.toUnifiedWorkApprovalFromLeave(updated.request),
        previousId: null,
        changes: updated.changes,
        editNote: updated.editNote,
      };
    }

    if (normalized === 'CORRECTION') {
      const scope = permissionScope(user, 'attendance-correction:update');
      if (
        !user.isSuperAdmin &&
        (!user.permissions.includes('attendance-correction:update') ||
          scope === 'NONE' ||
          scope === 'SELF')
      ) {
        throw new ForbiddenException(
          scope === 'SELF'
            ? 'Phạm vi quyền không cho phép chỉnh sửa đơn duyệt công của nhân viên'
            : 'Không có quyền chỉnh sửa đơn duyệt công',
        );
      }
      const updated = await this.attendance.updateCorrectionRequestByManager(
        id,
        dto,
        { actorId: user.id },
        scope === 'BRANCH' || restrictReasonToBranch
          ? {
              resolveBranchIds: (workDateIso) =>
                this.resolveManagerBranchIds(user, workDateIso, workDateIso),
            }
          : undefined,
      );
      return {
        ...updated.item,
        previousId: updated.previousId,
        changes: updated.changes,
        editNote: updated.editNote,
      };
    }

    if (normalized === 'ATTENDANCE') {
      const scope = permissionScope(user, 'attendance-correction:update');
      if (
        !user.isSuperAdmin &&
        (!user.permissions.includes('attendance-correction:update') ||
          scope === 'NONE' ||
          scope === 'SELF')
      ) {
        throw new ForbiddenException(
          scope === 'SELF'
            ? 'Phạm vi quyền không cho phép chỉnh sửa phiếu chấm công của nhân viên'
            : 'Không có quyền chỉnh sửa phiếu chấm công',
        );
      }
      const updated = await this.attendance.updateAttendanceApprovalByManager(
        id,
        dto,
        { actorId: user.id },
        scope === 'BRANCH' || restrictReasonToBranch
          ? {
              resolveBranchIds: (workDateIso) =>
                this.resolveManagerBranchIds(user, workDateIso, workDateIso),
            }
          : undefined,
      );
      return {
        ...updated.item,
        previousId: updated.previousId,
        changes: updated.changes,
        editNote: updated.editNote,
      };
    }

    throw new BadRequestException(
      'Nguồn đơn không hợp lệ (chỉ hỗ trợ correction, leave hoặc attendance)',
    );
  }

  @Delete('work-approval-requests/:source/:id')
  @ApiOperation({
    summary:
      'Unified withdraw/delete endpoint for pending work approval requests (source: correction | leave | attendance)',
  })
  async deleteWorkApprovalRequest(
    @Param('source') source: string,
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ) {
    const normalized = source.toUpperCase();
    if (normalized === 'LEAVE') {
      if (!this.leave) {
        throw new BadRequestException('Dịch vụ xin nghỉ hiện không khả dụng');
      }
      const canApproveAll =
        Boolean(user.isSuperAdmin) || permissionScope(user, 'leave:approve') === 'ALL';
      if (canApproveAll) {
        await this.leave.deletePending(id, { actorId: user.id });
        return { success: true, id, source: 'LEAVE' as const };
      }
      if (!user.permissions.includes('leave:create') || !user.employeeId) {
        throw new ForbiddenException('Không có quyền rút đơn xin nghỉ');
      }
      await this.leave.remove(id, user.employeeId, { actorId: user.id });
      return { success: true, id, source: 'LEAVE' as const };
    }

    if (normalized === 'CORRECTION') {
      const canDeleteAny = this.canDeleteAnyCorrection(user);
      if (!canDeleteAny && !user.permissions.includes('attendance:create')) {
        throw new ForbiddenException('Không có quyền rút hoặc xóa đơn xin duyệt công');
      }
      await this.attendance.deleteCorrectionRequest(
        id,
        { employeeId: user.employeeId, canDeleteAny },
        { actorId: user.id },
      );
      return { success: true, id, source: 'CORRECTION' as const };
    }

    if (normalized === 'ATTENDANCE') {
      const canDeleteAny = this.canDeleteAnyCorrection(user);
      if (!canDeleteAny && !user.permissions.includes('attendance:create')) {
        throw new ForbiddenException('Không có quyền rút hoặc xóa phiếu chấm công');
      }
      await this.attendance.withdrawOrRemoveAttendanceApproval(
        id,
        { employeeId: user.employeeId, canDeleteAny },
        { actorId: user.id },
      );
      return { success: true, id, source: 'ATTENDANCE' as const };
    }

    throw new BadRequestException(
      'Nguồn đơn không hợp lệ (chỉ hỗ trợ correction, leave hoặc attendance)',
    );
  }

  @Get('correction-requests')
  @RequirePermissions('attendance:read')
  @ApiOperation({
    summary: 'List attendance correction / work approval requests across all statuses with filters',
  })
  async listCorrectionRequests(
    @Query() query: AttendanceCorrectionQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    if (query.includeLeave === 'true' || query.includeLeave === '1') {
      return this.listWorkApprovalRequests(
        {
          status: query.status,
          requestType: query.requestType,
          employeeId: query.employeeId,
          branchId: query.branchId,
          from: query.from,
          to: query.to,
          search: query.search,
        },
        user,
      );
    }
    const readScope = this.effectiveScope(user, ['attendance:read', 'attendance:review']);
    const scopeEmployeeId = readScope === 'SELF' ? (user.employeeId ?? '__none__') : null;
    const branchIds =
      readScope === 'BRANCH'
        ? await this.resolveManagerBranchIds(user, query.from, query.to)
        : undefined;
    return this.attendance.listCorrectionRequests(query, scopeEmployeeId, branchIds);
  }

  @Post('correction-requests')
  @RequirePermissions('attendance:create')
  @ApiOperation({
    summary:
      'Submit an attendance work-approval request (MISSED_PUNCH, LATE_ARRIVAL, EARLY_LEAVE, OVERTIME, SCHEDULE_CHANGE)',
  })
  async createCorrectionRequest(
    @Body() dto: CreateAttendanceCorrectionDto,
    @CurrentUser() user: RequestUser,
  ) {
    const employeeId = await this.resolveCorrectionSubmitEmployeeId(dto.employeeId, user);
    const isManagerOnBehalf = Boolean(employeeId && employeeId !== user.employeeId);
    return this.attendance.createCorrectionRequest(
      employeeId,
      dto,
      { actorId: user.id },
      {
        bypassRetroactiveLimit: this.shouldBypassRetroactiveLimit(
          user,
          employeeId,
          'attendance:review',
        ),
        requireEvidencePhoto: !isManagerOnBehalf,
      },
    );
  }

  @Get('correction-requests/pending')
  @RequirePermissions('attendance:review')
  async pendingCorrectionRequests(@CurrentUser() user: RequestUser) {
    const scope = permissionScope(user, 'attendance:review');
    const branchIds = scope === 'BRANCH' ? await this.resolveManagerBranchIds(user) : undefined;
    return this.attendance.pendingCorrectionRequests(branchIds);
  }

  @Get('correction-requests/:id')
  @ApiOperation({
    summary:
      'Read one attendance correction request by ID with strict SELF/BRANCH/ALL scope enforcement',
  })
  async getCorrectionRequestById(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    const readScope = this.effectiveScope(user, ['attendance:read', 'attendance:review']);
    if (readScope === 'NONE') {
      throw new ForbiddenException('Không có quyền xem đơn xin duyệt công');
    }
    const scopeEmployeeId = readScope === 'SELF' ? (user.employeeId ?? '__none__') : null;
    const branchIds = readScope === 'BRANCH' ? await this.resolveManagerBranchIds(user) : undefined;
    return this.attendance.getCorrectionRequestById(id, {
      scopeEmployeeId,
      branchIds,
    });
  }

  @Put('correction-requests/:id')
  @RequirePermissions('attendance:create')
  updateCorrectionRequest(
    @Param('id') id: string,
    @Body() dto: UpdateAttendanceCorrectionDto,
    @CurrentUser() user: RequestUser,
  ) {
    if (!user.employeeId)
      throw new ForbiddenException('Tài khoản chưa được liên kết với hồ sơ nhân viên');
    return this.attendance.updateCorrectionRequest(id, user.employeeId, dto, {
      actorId: user.id,
    });
  }

  @Put('correction-requests/:id/review')
  @RequirePermissions('attendance:review')
  async reviewCorrectionRequest(
    @Param('id') id: string,
    @Body() dto: ReviewAttendanceCorrectionDto,
    @CurrentUser() user: RequestUser,
  ) {
    const scope = permissionScope(user, 'attendance:review');
    const branchIds = scope === 'BRANCH' ? await this.resolveManagerBranchIds(user) : undefined;
    return this.attendance.reviewCorrectionRequest(id, dto, { actorId: user.id }, branchIds);
  }

  @Delete('correction-requests/:id')
  @RequirePermissions('attendance:read')
  @ApiOperation({
    summary:
      'Withdraw own pending/needs-more-info request, or allow admin/HR (ALL) to delete pending request',
  })
  deleteCorrectionRequest(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    const canDeleteAny = this.canDeleteAnyCorrection(user);
    if (!canDeleteAny && !user.permissions.includes('attendance:create')) {
      throw new ForbiddenException('Không có quyền rút hoặc xóa đơn xin duyệt công');
    }
    return this.attendance.deleteCorrectionRequest(
      id,
      { employeeId: user.employeeId, canDeleteAny },
      { actorId: user.id },
    );
  }

  @Get(':id/correction-requests')
  @RequirePermissions('attendance:read')
  async correctionRequests(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    const readScope = this.effectiveScope(user, [
      'attendance:read',
      'attendance:review',
      'attendance:update',
      'attendance-policy:update',
      'timesheet:read',
    ]);
    if (readScope === 'BRANCH') {
      const branchIds = await this.resolveManagerBranchIds(user);
      await this.attendance.assertAttendanceInBranches(id, branchIds);
    }
    const scope =
      readScope === 'ALL' || readScope === 'BRANCH' ? null : (user.employeeId ?? '__none__');
    return this.attendance.correctionRequests(id, scope, readScope !== 'NONE');
  }

  @Get('me/summary')
  @RequirePermissions('attendance:read')
  @ApiOperation({ summary: 'Personal month-to-date attendance summary' })
  mySummary(@CurrentUser() user: RequestUser) {
    if (!user.employeeId)
      throw new ForbiddenException('Tài khoản chưa được liên kết với hồ sơ nhân viên');
    return this.attendance.myMonthSummary(user.employeeId);
  }

  @Get('employees/:employeeId/eligible-locations')
  @RequirePermissions('attendance:read')
  @ApiOperation({
    summary: 'Active attendance locations assigned to an employee',
  })
  async eligibleLocations(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: RequestUser,
  ) {
    if (user.employeeId !== employeeId) {
      const scope = this.effectiveScope(user, [
        'attendance:update',
        'attendance:review',
        'attendance-policy:update',
        'attendance:read',
      ]);
      if (scope === 'ALL') {
        // Allowed across company
      } else if (scope === 'BRANCH') {
        const branchIds = await this.resolveManagerBranchIds(user);
        await this.attendance.assertEmployeeInBranches(employeeId, branchIds);
      } else {
        throw new ForbiddenException('Không được xem điểm chấm công của nhân viên khác');
      }
    }
    return this.attendance.eligibleLocations(employeeId);
  }

  @Get('employees/:employeeId/manual-locations')
  @RequirePermissions('attendance:create')
  @ApiOperation({ summary: 'Active attendance locations for a self-service manual request' })
  manualAttendanceLocations(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: RequestUser,
  ) {
    if (!isPrivileged(user, 'attendance:update') && user.employeeId !== employeeId)
      throw new ForbiddenException('Không được xem điểm chấm công của nhân viên khác');
    return this.attendance.eligibleLocations(employeeId);
  }

  @Get('employees/:employeeId/manual-suggestions')
  @RequirePermissions('attendance:read')
  @ApiOperation({
    summary:
      'Suggested roster shift and branch for an employee on a given workDate (defaults to today)',
  })
  async manualAttendanceSuggestions(
    @Param('employeeId') employeeId: string,
    @Query('workDate') workDate: string | undefined,
    @CurrentUser() user: RequestUser,
  ) {
    if (user.employeeId !== employeeId) {
      if (isPrivileged(user, 'attendance:update') || isPrivileged(user, 'attendance:review')) {
        // ALL scope privileged manager/admin may query any employee
      } else if (
        permissionScope(user, 'attendance:update') === 'BRANCH' ||
        permissionScope(user, 'attendance:review') === 'BRANCH' ||
        permissionScope(user, 'attendance:read') === 'BRANCH'
      ) {
        const ref = workDate ? new Date(workDate) : new Date();
        const from = Number.isNaN(ref.getTime())
          ? this.currentMonthRange().from
          : new Date(ref.getFullYear(), ref.getMonth(), 1);
        const to = Number.isNaN(ref.getTime())
          ? this.currentMonthRange().to
          : new Date(ref.getFullYear(), ref.getMonth() + 1, 0, 23, 59, 59, 999);
        await this.attendance.assertEmployeeInBranches(
          employeeId,
          branchIdsForPeriod(user, from, to),
        );
      } else {
        throw new ForbiddenException('Không được xem lịch chấm công của nhân viên khác');
      }
    }
    return this.attendance.manualAttendanceSuggestions(employeeId, workDate);
  }

  @Get()
  @RequirePermissions('attendance:read')
  @ApiOperation({
    summary:
      'List attendance records (employees see only their own; managers/admins see full photos and details)',
  })
  async list(@Query() query: AttendanceQueryDto, @CurrentUser() user: RequestUser) {
    const readScope = this.effectiveScope(user, [
      'attendance:read',
      'attendance:review',
      'attendance:update',
      'attendance-policy:update',
      'timesheet:read',
    ]);
    const includeAuditPhotos = readScope !== 'NONE';
    const reference = query.date ?? query.from ?? query.to;
    const referenceDate = reference ? new Date(reference) : new Date();
    const safeRef = Number.isNaN(referenceDate.getTime()) ? new Date() : referenceDate;
    const from =
      this.parseBoundaryDate(query.from ?? query.date, false) ??
      new Date(safeRef.getFullYear(), safeRef.getMonth(), 1);
    const to =
      this.parseBoundaryDate(query.to ?? query.date, true) ??
      new Date(safeRef.getFullYear(), safeRef.getMonth() + 1, 0, 23, 59, 59, 999);
    const scopeEmployeeId =
      readScope === 'ALL'
        ? null
        : readScope === 'SELF'
          ? (user.employeeId ?? '__none__')
          : undefined;
    const branchIds =
      readScope === 'BRANCH'
        ? await this.resolveManagerBranchIds(user, from.toISOString(), to.toISOString())
        : undefined;
    return this.attendance.list(query, scopeEmployeeId, includeAuditPhotos, branchIds, {
      from,
      to,
    });
  }

  @Get('export')
  @RequirePermissions('attendance:read')
  @ApiOperation({ summary: 'Export attendance history to Excel' })
  async exportExcel(
    @Query() query: AttendanceQueryDto,
    @CurrentUser() user: RequestUser,
    @Res() res: Response,
  ) {
    if (!query.from || !query.to)
      throw new BadRequestException('Vui lòng chọn ngày bắt đầu và ngày kết thúc');
    const from = this.parseBoundaryDate(query.from, false) ?? new Date(query.from);
    const to = this.parseBoundaryDate(query.to, true) ?? new Date(query.to);
    if (from > to) throw new BadRequestException('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc');
    const readScope = this.effectiveScope(user, [
      'attendance:read',
      'attendance:review',
      'attendance:update',
    ]);
    const scopeEmployeeId =
      readScope === 'ALL'
        ? null
        : readScope === 'SELF'
          ? (user.employeeId ?? '__none__')
          : undefined;
    const branchIds =
      readScope === 'BRANCH'
        ? await this.resolveManagerBranchIds(user, from.toISOString(), to.toISOString())
        : undefined;
    const buffer = await this.attendance.exportExcel(query, scopeEmployeeId, branchIds, {
      from,
      to,
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="attendance-${query.from}-to-${query.to}.xlsx"`,
    );
    res.send(buffer);
  }

  @Get('summary')
  @RequirePermissions('attendance:read')
  @ApiOperation({ summary: 'Company status breakdown (manager & admin)' })
  summary(@Query('date') date: string | undefined, @CurrentUser() user: RequestUser) {
    const scope = this.effectiveScope(user, [
      'attendance:update',
      'attendance:review',
      'attendance-policy:update',
      'attendance:read',
    ]);
    if (scope !== 'ALL' && scope !== 'BRANCH') throw new ForbiddenException('Không được phép');
    return this.attendance.summary(date);
  }

  // ---- Work schedules ----

  private assertAllScheduleScope(user: RequestUser, permission: string): void {
    if (permissionScope(user, permission) !== 'ALL') {
      throw new ForbiddenException(
        `Cần quyền ${permission} phạm vi toàn công ty để cấu hình ca làm`,
      );
    }
  }

  @Get('schedules')
  @ApiOperation({ summary: 'List work schedules' })
  listSchedules(@CurrentUser() user: RequestUser) {
    const canReadSchedules =
      user.isSuperAdmin ||
      [
        'attendance-policy:read',
        'employee-history:update',
        'employee:manage:update',
        'employee:create',
        'attendance:read',
      ].some((key) => permissionScope(user, key) !== 'NONE');
    if (!canReadSchedules) {
      throw new ForbiddenException('Missing permission: attendance-policy:read');
    }
    return this.schedules.list();
  }

  @Post('schedules')
  @RequirePermissions('attendance-policy:create')
  @ApiOperation({ summary: 'Create a work schedule' })
  createSchedule(@Body() dto: UpsertScheduleDto, @CurrentUser() user: RequestUser) {
    this.assertAllScheduleScope(user, 'attendance-policy:create');
    return this.schedules.create(dto, { actorId: user.id });
  }

  @Put('schedules/order')
  @RequirePermissions('attendance-policy:update')
  @ApiOperation({ summary: 'Reorder work schedules' })
  reorderSchedules(@Body() dto: ReorderSchedulesDto, @CurrentUser() user: RequestUser) {
    this.assertAllScheduleScope(user, 'attendance-policy:update');
    return this.schedules.reorder(dto, { actorId: user.id });
  }

  @Put('schedules/:id')
  @RequirePermissions('attendance-policy:update')
  @ApiOperation({ summary: 'Update a work schedule' })
  updateSchedule(
    @Param('id') id: string,
    @Body() dto: UpsertScheduleDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScheduleScope(user, 'attendance-policy:update');
    return this.schedules.update(id, dto, { actorId: user.id });
  }

  @Delete('schedules/:id')
  @RequirePermissions('attendance-policy:delete')
  @ApiOperation({ summary: 'Delete a work schedule' })
  removeSchedule(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    this.assertAllScheduleScope(user, 'attendance-policy:delete');
    return this.schedules.remove(id, { actorId: user.id });
  }

  @Get('schedules/assignments')
  @RequirePermissions('attendance-policy:read')
  @ApiOperation({
    summary: 'List effective-dated employee schedule assignments',
  })
  listScheduleAssignments(@Query('employeeId') employeeId?: string) {
    return this.schedules.listAssignments(employeeId);
  }

  @Post('schedules/assignments')
  @RequirePermissions('attendance-policy:update')
  @ApiOperation({ summary: 'Assign a work schedule to an employee' })
  assignSchedule(@Body() dto: AssignEmployeeScheduleDto, @CurrentUser() user: RequestUser) {
    return this.schedules.assignEmployee(dto, { actorId: user.id });
  }

  @Delete('schedules/assignments/:assignmentId')
  @RequirePermissions('attendance-policy:update')
  @ApiOperation({ summary: 'Remove an employee work-schedule assignment' })
  removeScheduleAssignment(
    @Param('assignmentId') assignmentId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.schedules.removeAssignment(assignmentId, { actorId: user.id });
  }

  @Get('schedules/overrides')
  @RequirePermissions('attendance-policy:read')
  @ApiOperation({ summary: 'List one-day employee schedule overrides' })
  listScheduleOverrides(
    @Query('employeeId') employeeId?: string,
    @Query('workDate') workDate?: string,
  ) {
    return this.schedules.listOverrides(employeeId, workDate);
  }

  @Get('schedules/resolve')
  @RequirePermissions('attendance-policy:read')
  @ApiOperation({
    summary: 'Resolve the effective schedule for one employee/date',
  })
  resolveSchedule(@Query('employeeId') employeeId: string, @Query('workDate') workDate: string) {
    return this.schedules.resolve(employeeId, workDate);
  }

  @Post('schedules/overrides')
  @RequirePermissions('attendance-policy:update')
  @ApiOperation({
    summary: 'Create or update a one-day employee schedule override',
  })
  setScheduleOverride(
    @Body() dto: UpsertEmployeeScheduleOverrideDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.schedules.setOverride(dto, { actorId: user.id });
  }

  @Delete('schedules/overrides/:id')
  @RequirePermissions('attendance-policy:update')
  @ApiOperation({ summary: 'Remove a one-day employee schedule override' })
  removeScheduleOverride(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.schedules.removeOverride(id, { actorId: user.id });
  }

  @Get(':id')
  @RequirePermissions('attendance:read')
  @ApiOperation({
    summary: 'Read one attendance record with signed audit photos',
  })
  async getDetail(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    const readScope = this.effectiveScope(user, [
      'attendance:read',
      'attendance:review',
      'attendance:update',
      'attendance-policy:update',
      'timesheet:read',
    ]);
    const scopeEmployeeId = readScope === 'SELF' ? (user.employeeId ?? '__none__') : null;
    const branchIds = readScope === 'BRANCH' ? await this.resolveManagerBranchIds(user) : undefined;
    return this.attendance.getDetail(id, scopeEmployeeId, readScope !== 'NONE', branchIds);
  }
}
