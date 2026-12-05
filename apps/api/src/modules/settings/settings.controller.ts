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
} from "@nestjs/common";
import type { Request, Response } from "express";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  CurrentUser,
  permissionScope,
  RequestUser,
} from "../../common/decorators/current-user.decorator";
import { Public } from "../../common/decorators/public.decorator";
import { RequirePermissions } from "../../common/decorators/require-permissions.decorator";
import {
  CreateBranchDto,
  BulkDeleteOperationalDataDto,
  CleanupOrphanStorageDto,
  DeleteBranchDto,
  ReorderBranchesDto,
  UpdateAttendancePolicyDto,
  UpdateBranchDto,
  UpdateCompanySettingDto,
  UpdateEmploymentTypesDto,
  UpdateIntegrationSettingDto,
  UpdatePayrollSettingDto,
  UpdateStorageSettingDto,
} from "./dto/company-setting.dto";
import {
  CopyHolidayYearDto,
  CreateCompanyHolidayDto,
  ListHolidaysQueryDto,
  UpdateAttendanceRulesDto,
  UpdateCompanyHolidayDto,
  UpdateTimesheetCutoffSettingsDto,
  UpdateWorkCalendarDto,
} from "./dto/settings-phase2.dto";
import { SettingsService } from "./settings.service";
import { LeaveTypesService } from "../leave/leave-types.service";
import {
  assertCanReadLeaveTypesSettings,
  assertCanWriteLeaveTypesSettings,
} from "../leave/leave-types.permissions";
import {
  CreateLeaveTypeDto,
  ReorderLeaveTypesDto,
  ToggleLeaveTypeDto,
  UpdateLeaveTypeDto,
  UpdateProbationPolicyDto,
} from "../leave/dto/leave-types.dto";
import { NotificationChannelsService } from "../../core/notification/notification-channels.service";
import {
  PreviewNotificationTemplateDto,
  TestNotificationSmtpDto,
  UpdateNotificationChannelSettingsDto,
  UpdateNotificationTemplateDto,
} from "./dto/notification-channels.dto";
import { ConfigBackupService } from "./config-backup.service";
import { ImportConfigDto, ImportConfigPreviewDto } from "./dto/config-backup.dto";
import { extractHttpClientIp } from "../security/ip-cidr";

@ApiTags("settings")
@ApiBearerAuth()
@Controller("settings")
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    @Optional() private readonly leaveTypes?: LeaveTypesService,
    @Optional() private readonly notificationChannels?: NotificationChannelsService,
    @Optional() private readonly configBackup?: ConfigBackupService,
  ) {}

  private requireLeaveTypesService(): LeaveTypesService {
    if (!this.leaveTypes) {
      throw new ForbiddenException("LeaveTypesService is not configured");
    }
    return this.leaveTypes;
  }

  private requireNotificationChannelsService(): NotificationChannelsService {
    if (!this.notificationChannels) {
      throw new ForbiddenException("NotificationChannelsService is not configured");
    }
    return this.notificationChannels;
  }

  private requireConfigBackupService(): ConfigBackupService {
    if (!this.configBackup) {
      throw new ForbiddenException("ConfigBackupService is not configured");
    }
    return this.configBackup;
  }

  private assertAdminUser(user: RequestUser, message?: string): void {
    const isAdmin = Boolean(
      user.isSuperAdmin ||
        user.roles.some((role) => role.toLowerCase() === "admin"),
    );
    if (!isAdmin) {
      throw new ForbiddenException(
        message ??
          "Chỉ Quản trị viên mới được phép thực hiện thao tác sao lưu hoặc khôi phục cấu hình",
      );
    }
  }

  private assertAllScope(user: RequestUser, permission: string, message?: string): void {
    if (permissionScope(user, permission) !== "ALL") {
      throw new ForbiddenException(
        message ?? `Cần quyền ${permission} phạm vi toàn công ty để thực hiện thao tác này`,
      );
    }
  }

  private assertAnyAllScope(
    user: RequestUser,
    permissions: string[],
    message?: string,
  ): void {
    const allowed = permissions.some(
      (permission) => permissionScope(user, permission) === "ALL",
    );
    if (!allowed) {
      throw new ForbiddenException(
        message ??
          `Cần một trong các quyền (${permissions.join(" hoặc ")}) phạm vi toàn công ty để thực hiện thao tác này`,
      );
    }
  }

  @Get("company")
  @RequirePermissions("company:read")
  @ApiOperation({ summary: "Read company-wide settings" })
  getCompany(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, "company:read");
    return this.settings.getCompany();
  }

  @Get("branding")
  @Public()
  @ApiOperation({
    summary: "Read safe company brand identity for the application shell",
  })
  getBranding() {
    return this.settings.getBranding();
  }

  @Put("company")
  @RequirePermissions("company:update")
  @ApiOperation({ summary: "Update company-wide settings" })
  updateCompany(
    @Body() dto: UpdateCompanySettingDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, "company:update");
    return this.settings.updateCompany(dto, { actorId: user.id });
  }

  @Get("storage")
  @RequirePermissions("storage:read")
  @ApiOperation({ summary: "Read storage provider and Google Drive connection state" })
  getStorageSettings(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, "storage:read");
    return this.settings.getStorageSettings();
  }

  @Put("storage")
  @RequirePermissions("storage:update")
  @ApiOperation({ summary: "Update storage retention settings" })
  updateStorageSettings(
    @Body() dto: UpdateStorageSettingDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, "storage:update");
    return this.settings.updateStorageSettings(dto, { actorId: user.id });
  }

  @Put("storage/google-drive/oauth")
  @RequirePermissions("storage:update")
  @ApiOperation({ summary: "Save Google OAuth settings for a personal Google account" })
  updateGoogleDriveOAuthSettings(
    @Body() dto: { clientId: string; clientSecret?: string; folderId: string },
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, "storage:update");
    return this.settings.updateGoogleDriveOAuthSettings(dto, { actorId: user.id });
  }

  @Post("storage/google-drive/oauth/start")
  @RequirePermissions("storage:update")
  @ApiOperation({ summary: "Start Google Drive OAuth authorization" })
  startGoogleDriveOAuth(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, "storage:update");
    return this.settings.startGoogleDriveOAuth();
  }

  @Get("storage/google-drive/oauth/callback")
  @Public()
  @ApiOperation({ summary: "Complete Google Drive OAuth authorization" })
  async completeGoogleDriveOAuth(
    @Query("state") state: string,
    @Query("code") code: string,
    @Query("error") oauthError: string,
    @Res() response: Response,
  ) {
    let webUrl = process.env.WEB_URL?.trim() || "http://localhost:3100";
    while (webUrl.endsWith("/")) webUrl = webUrl.slice(0, -1);
    let result = "error";
    if (!oauthError) {
      try {
        await this.settings.completeGoogleDriveOAuth(state, code);
        result = "success";
      } catch {
        result = "error";
      }
    }
    return response.redirect(`${webUrl}/dashboard/cai-dat?section=storage&drive_oauth=${result}`);
  }

  @Post("storage/google-drive/test")
  @RequirePermissions("storage:update")
  @ApiOperation({ summary: "Test Google Drive folder read and write access" })
  testGoogleDriveConnection(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, "storage:update");
    return this.settings.testGoogleDriveConnection({ actorId: user.id });
  }

  @Put("storage/provider")
  @RequirePermissions("storage:update")
  @ApiOperation({ summary: "Select MinIO or Google Drive as active storage" })
  selectStorageProvider(@Body() dto: { provider: string }, @CurrentUser() user: RequestUser) {
    this.assertAllScope(user, "storage:update");
    return this.settings.selectStorageProvider(dto.provider, { actorId: user.id });
  }

  @Post("storage/migrate")
  @RequirePermissions("storage:update")
  @ApiOperation({ summary: "Move stored photos or documents from MinIO to Google Drive" })
  migrateStorage(
    @Body() dto: { category: "photos" | "documents" },
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, "storage:update");
    return this.settings.migrateStorageCategory(dto.category, { actorId: user.id });
  }

  @Post("storage/orphans/cleanup")
  @RequirePermissions("storage:update")
  @ApiOperation({ summary: "Queue deletion of unreferenced managed storage objects" })
  cleanupOrphanStorage(@Body() dto: CleanupOrphanStorageDto, @CurrentUser() user: RequestUser) {
    this.assertAllScope(user, "storage:update");
    return this.settings.cleanupOrphanStorage(dto.currentPassword, {
      actorId: user.id,
      actorRoles: user.roles,
      isSuperAdmin: user.isSuperAdmin,
    });
  }

  @Post("maintenance/bulk-delete")
  @RequirePermissions("archive:update")
  @ApiOperation({ summary: "Delete attendance history, schedules, or related files in a date range" })
  bulkDeleteOperationalData(@Body() dto: BulkDeleteOperationalDataDto, @CurrentUser() user: RequestUser) {
    this.assertAllScope(user, "archive:update");
    return this.settings.bulkDeleteOperationalData(dto, {
      actorId: user.id,
      actorRoles: user.roles,
      isSuperAdmin: user.isSuperAdmin,
    });
  }

  @Get("branches")
  @RequirePermissions("branch:read")
  listBranches() {
    return this.settings.listBranches();
  }

  @Post("branches")
  @RequirePermissions("branch:create")
  createBranch(@Body() dto: CreateBranchDto, @CurrentUser() user: RequestUser) {
    this.assertAllScope(user, "branch:create");
    return this.settings.createBranch(dto, { actorId: user.id });
  }

  @Put("branches/order")
  @RequirePermissions("branch:update")
  reorderBranches(
    @Body() dto: ReorderBranchesDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, "branch:update");
    return this.settings.reorderBranches(dto, { actorId: user.id });
  }

  @Put("branches/:id")
  @RequirePermissions("branch:update")
  updateBranch(
    @Param("id") id: string,
    @Body() dto: UpdateBranchDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, "branch:update");
    return this.settings.updateBranch(id, dto, { actorId: user.id });
  }

  @Delete("branches/:id")
  @RequirePermissions("branch:delete")
  removeBranch(
    @Param("id") id: string,
    @Body() dto: DeleteBranchDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, "branch:delete");
    return this.settings.removeBranch(id, dto.currentPassword, {
      actorId: user.id,
      actorRoles: user.roles,
      isSuperAdmin: user.isSuperAdmin,
    });
  }

  @Get("attendance-policy")
  @RequirePermissions("attendance-policy:read")
  getAttendancePolicy(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, "attendance-policy:read");
    return this.settings.getAttendancePolicy();
  }

  @Put("attendance-policy")
  @RequirePermissions("attendance-policy:update")
  updateAttendancePolicy(
    @Body() dto: UpdateAttendancePolicyDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, "attendance-policy:update");
    return this.settings.updateAttendancePolicy(dto, { actorId: user.id });
  }

  @Get("attendance-rules")
  @RequirePermissions("attendance-policy:read")
  @ApiOperation({
    summary: "Read two-branch (FULL_TIME / PART_TIME) attendance rules & grace settings",
  })
  getAttendanceRules(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, "attendance-policy:read");
    return this.settings.getAttendanceRules();
  }

  @Put("attendance-rules")
  @RequirePermissions("attendance-policy:update")
  @ApiOperation({
    summary: "Update two-branch (FULL_TIME / PART_TIME) attendance rules & grace settings",
  })
  updateAttendanceRules(
    @Body() dto: UpdateAttendanceRulesDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, "attendance-policy:update");
    return this.settings.updateAttendanceRules(dto, { actorId: user.id });
  }

  @Get("timesheet-cutoff")
  @ApiOperation({
    summary: "Read timesheet cutoff schedule and reminder-only settings",
  })
  getTimesheetCutoff(@CurrentUser() user: RequestUser) {
    this.assertAnyAllScope(
      user,
      ["attendance-policy:read", "payroll:read"],
      "Không có quyền xem cài đặt hạn chốt công",
    );
    return this.settings.getTimesheetCutoff();
  }

  @Put("timesheet-cutoff")
  @ApiOperation({
    summary: "Update timesheet cutoff schedule and reminder-only settings",
  })
  updateTimesheetCutoff(
    @Body() dto: UpdateTimesheetCutoffSettingsDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAnyAllScope(
      user,
      ["attendance-policy:update", "payroll:update"],
      "Cần quyền attendance-policy:update hoặc payroll:update phạm vi toàn công ty để sửa cài đặt hạn chốt công",
    );
    return this.settings.updateTimesheetCutoff(dto, { actorId: user.id });
  }

  // Static routes (/work-calendar, /holidays/copy-year) registered BEFORE /holidays/:id
  @Get("work-calendar")
  @ApiOperation({
    summary: "Read standard work weekdays and weekend days configuration",
  })
  getWorkCalendar(@CurrentUser() user: RequestUser) {
    this.assertAnyAllScope(user, ["company:read", "attendance-policy:read"]);
    return this.settings.getWorkCalendar();
  }

  @Put("work-calendar")
  @ApiOperation({
    summary: "Update standard work weekdays and weekend days configuration",
  })
  updateWorkCalendar(
    @Body() dto: UpdateWorkCalendarDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAnyAllScope(user, ["company:update", "attendance-policy:update"]);
    return this.settings.updateWorkCalendar(dto, { actorId: user.id });
  }

  @Get("holidays")
  @ApiOperation({ summary: "List company holidays for a calendar year" })
  listHolidays(
    @Query() query: ListHolidaysQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAnyAllScope(user, ["company:read", "attendance-policy:read"]);
    return this.settings.listHolidays(query.year);
  }

  @Post("holidays/copy-year")
  @ApiOperation({
    summary: "Copy recurring annual holidays from one year to another",
  })
  copyHolidaysYear(
    @Body() dto: CopyHolidayYearDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAnyAllScope(user, ["company:update", "attendance-policy:update"]);
    return this.settings.copyHolidaysYear(dto, { actorId: user.id });
  }

  @Post("holidays")
  @ApiOperation({ summary: "Create a new company holiday" })
  createHoliday(
    @Body() dto: CreateCompanyHolidayDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAnyAllScope(user, ["company:update", "attendance-policy:update"]);
    return this.settings.createHoliday(dto, { actorId: user.id });
  }

  @Put("holidays/:id")
  @ApiOperation({ summary: "Update a company holiday" })
  updateHoliday(
    @Param("id") id: string,
    @Body() dto: UpdateCompanyHolidayDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAnyAllScope(user, ["company:update", "attendance-policy:update"]);
    return this.settings.updateHoliday(id, dto, { actorId: user.id });
  }

  @Delete("holidays/:id")
  @ApiOperation({ summary: "Delete a company holiday" })
  deleteHoliday(@Param("id") id: string, @CurrentUser() user: RequestUser) {
    this.assertAnyAllScope(user, ["company:update", "attendance-policy:update"]);
    return this.settings.deleteHoliday(id, { actorId: user.id });
  }

  @Get("employment-types")
  @RequirePermissions("company:read")
  getEmploymentTypes(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, "company:read");
    return this.settings.getEmploymentTypes();
  }

  @Put("employment-types")
  @RequirePermissions("company:update")
  updateEmploymentTypes(
    @Body() dto: UpdateEmploymentTypesDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, "company:update");
    return this.settings.updateEmploymentTypes(dto, { actorId: user.id });
  }

  @Get("payroll")
  @RequirePermissions("payroll:read")
  getPayroll(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, "payroll:read", "Không có quyền xem cài đặt lương");
    return this.settings.getPayroll();
  }

  @Put("payroll")
  @RequirePermissions("payroll:update")
  updatePayroll(
    @Body() dto: UpdatePayrollSettingDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(
      user,
      "payroll:update",
      "Cần quyền payroll:update phạm vi toàn công ty để sửa cài đặt lương",
    );
    return this.settings.updatePayroll(dto, { actorId: user.id });
  }

  @Get("integration")
  @RequirePermissions("integration:read")
  getIntegration(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, "integration:read");
    return this.settings.getIntegration();
  }

  @Put("integration")
  @RequirePermissions("integration:update")
  updateIntegration(
    @Body() dto: UpdateIntegrationSettingDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, "integration:update");
    return this.settings.updateIntegration(dto, { actorId: user.id });
  }

  // ---- Leave Types & Default Probation Policy (Phase 3 Stage 2/6) ----
  // Static routes (/reorder, /probation-policy) MUST be registered BEFORE /:id.

  @Get("leave-types")
  @ApiOperation({
    summary: "Read leave types catalog with usage counts and default probation days",
  })
  getLeaveTypesSettings(@CurrentUser() user: RequestUser) {
    assertCanReadLeaveTypesSettings(user);
    return this.requireLeaveTypesService().getSettings();
  }

  @Post("leave-types")
  @ApiOperation({ summary: "Create a new leave type (ALL scope only)" })
  createLeaveType(
    @Body() dto: CreateLeaveTypeDto,
    @CurrentUser() user: RequestUser,
  ) {
    assertCanWriteLeaveTypesSettings(user);
    return this.requireLeaveTypesService().create(dto, { actorId: user.id });
  }

  @Put("leave-types/reorder")
  @ApiOperation({ summary: "Reorder leave types atomically (ALL scope only)" })
  reorderLeaveTypes(
    @Body() dto: ReorderLeaveTypesDto,
    @CurrentUser() user: RequestUser,
  ) {
    assertCanWriteLeaveTypesSettings(user);
    return this.requireLeaveTypesService().reorder(dto, { actorId: user.id });
  }

  @Put("leave-types/probation-policy")
  @ApiOperation({
    summary: "Update company-wide default probation days for new employees (ALL scope only)",
  })
  updateProbationPolicy(
    @Body() dto: UpdateProbationPolicyDto,
    @CurrentUser() user: RequestUser,
  ) {
    assertCanWriteLeaveTypesSettings(user);
    return this.requireLeaveTypesService().updateProbationPolicy(dto, {
      actorId: user.id,
    });
  }

  @Put("leave-types")
  @ApiOperation({
    summary: "Alias: update company-wide default probation days (ALL scope only)",
  })
  updateLeaveTypesProbationAlias(
    @Body() dto: UpdateProbationPolicyDto,
    @CurrentUser() user: RequestUser,
  ) {
    assertCanWriteLeaveTypesSettings(user);
    return this.requireLeaveTypesService().updateProbationPolicy(dto, {
      actorId: user.id,
    });
  }

  @Put("leave-types/:id")
  @ApiOperation({ summary: "Update a leave type (ALL scope only)" })
  updateLeaveType(
    @Param("id") id: string,
    @Body() dto: UpdateLeaveTypeDto,
    @CurrentUser() user: RequestUser,
  ) {
    assertCanWriteLeaveTypesSettings(user);
    return this.requireLeaveTypesService().update(id, dto, { actorId: user.id });
  }

  @Patch("leave-types/:id/toggle")
  @ApiOperation({ summary: "Toggle leave type isActive flag (ALL scope only)" })
  toggleLeaveType(
    @Param("id") id: string,
    @Body() dto: ToggleLeaveTypeDto,
    @CurrentUser() user: RequestUser,
  ) {
    assertCanWriteLeaveTypesSettings(user);
    return this.requireLeaveTypesService().toggle(id, dto, { actorId: user.id });
  }

  @Delete("leave-types/:id")
  @ApiOperation({
    summary:
      "Hard-delete unused leave type or soft-hide referenced leave type (ALL scope only)",
  })
  deleteLeaveType(@Param("id") id: string, @CurrentUser() user: RequestUser) {
    assertCanWriteLeaveTypesSettings(user);
    return this.requireLeaveTypesService().remove(id, { actorId: user.id });
  }

  // ---- Notification Channels & Templates (Phase 3 Stage 3/6) ----
  // Static routes (/test-smtp, /notification-templates/preview) MUST be registered BEFORE /:eventKey.

  @Get("notification-channels")
  @RequirePermissions("company:read")
  @ApiOperation({
    summary: "Read notification channel settings (SMTP masked) and event templates",
  })
  getNotificationChannels(@CurrentUser() user: RequestUser) {
    this.assertAllScope(
      user,
      "company:read",
      "Không có quyền xem cài đặt kênh và mẫu thông báo",
    );
    return this.requireNotificationChannelsService().getSettingsAndTemplates();
  }

  @Put("notification-channels")
  @RequirePermissions("company:update")
  @ApiOperation({
    summary: "Update notification channel toggles and SMTP configuration (ALL scope only)",
  })
  updateNotificationChannels(
    @Body() dto: UpdateNotificationChannelSettingsDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(
      user,
      "company:update",
      "Cần quyền company:update phạm vi toàn công ty để sửa cài đặt kênh thông báo",
    );
    return this.requireNotificationChannelsService().updateChannelSettings(dto, {
      actorId: user.id,
    });
  }

  @Post("notification-channels/test-smtp")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("company:update")
  @ApiOperation({
    summary: "Send a test email using saved SMTP settings (ALL scope only)",
  })
  testNotificationSmtp(
    @Body() dto: TestNotificationSmtpDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(
      user,
      "company:update",
      "Cần quyền company:update phạm vi toàn công ty để kiểm thử kết nối SMTP",
    );
    return this.requireNotificationChannelsService().testSmtp(dto, {
      actorId: user.id,
    });
  }

  @Post("notification-templates/preview")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("company:read")
  @ApiOperation({
    summary: "Render a notification template preview with Vietnamese sample variables",
  })
  previewNotificationTemplate(
    @Body() dto: PreviewNotificationTemplateDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(
      user,
      "company:read",
      "Không có quyền xem trước mẫu thông báo",
    );
    return this.requireNotificationChannelsService().previewTemplate(dto);
  }

  @Put("notification-templates/:eventKey")
  @RequirePermissions("company:update")
  @ApiOperation({
    summary: "Update a notification template and per-event channel toggles (ALL scope only)",
  })
  updateNotificationTemplate(
    @Param("eventKey") eventKey: string,
    @Body() dto: UpdateNotificationTemplateDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(
      user,
      "company:update",
      "Cần quyền company:update phạm vi toàn công ty để sửa mẫu thông báo",
    );
    return this.requireNotificationChannelsService().updateTemplate(eventKey, dto, {
      actorId: user.id,
    });
  }

  @Post("notification-templates/:eventKey/reset")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("company:update")
  @ApiOperation({
    summary: "Reset a notification template back to its default content and channels (ALL scope only)",
  })
  resetNotificationTemplate(
    @Param("eventKey") eventKey: string,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(
      user,
      "company:update",
      "Cần quyền company:update phạm vi toàn công ty để khôi phục mẫu thông báo",
    );
    return this.requireNotificationChannelsService().resetTemplate(eventKey, {
      actorId: user.id,
    });
  }

  // ---- System Config Backup & Restore (Phase 3 Stage 4/6) ----
  // Strictly restricted to Admin (isSuperAdmin || role 'admin') + archive:update scope ALL.

  @Get("backup-summary")
  @RequirePermissions("archive:update")
  @ApiOperation({
    summary:
      "Read config backup summary, entity counts, last export/import metadata, and recent maintenance jobs",
  })
  getBackupSummary(@CurrentUser() user: RequestUser) {
    this.assertAllScope(
      user,
      "archive:update",
      "Cần quyền archive:update phạm vi toàn công ty để xem mục sao lưu và bảo trì",
    );
    this.assertAdminUser(user);
    return this.requireConfigBackupService().getBackupSummary();
  }

  @Get("export-config")
  @RequirePermissions("archive:update")
  @ApiOperation({
    summary:
      "Export full system configuration JSON bundle without any secrets, passwords, tokens, or API keys",
  })
  exportConfig(
    @CurrentUser() user: RequestUser,
    @Req() request?: Request,
  ) {
    this.assertAllScope(
      user,
      "archive:update",
      "Cần quyền archive:update phạm vi toàn công ty để xuất cấu hình hệ thống",
    );
    this.assertAdminUser(user);
    const ip = request ? (extractHttpClientIp(request) ?? request.ip) : undefined;
    return this.requireConfigBackupService().exportConfig({
      actorId: user.id,
      ip,
      ua: request?.headers?.["user-agent"],
    });
  }

  @Post("import-config/preview")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("archive:update")
  @ApiOperation({
    summary:
      "Validate a config bundle and preview per-section diffs without writing to the database",
  })
  previewImportConfig(
    @Body() dto: ImportConfigPreviewDto,
    @CurrentUser() user: RequestUser,
    @Req() request?: Request,
  ) {
    this.assertAllScope(
      user,
      "archive:update",
      "Cần quyền archive:update phạm vi toàn công ty để xem trước khôi phục cấu hình",
    );
    this.assertAdminUser(user);
    const actorIp = request
      ? (extractHttpClientIp(request) ?? request.ip)
      : undefined;
    return this.requireConfigBackupService().previewImport(dto, actorIp);
  }

  @Post("import-config")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("archive:update")
  @ApiOperation({
    summary:
      "Atomically restore selected configuration sections (requires admin password unless dryRun=true)",
  })
  importConfig(
    @Body() dto: ImportConfigDto,
    @CurrentUser() user: RequestUser,
    @Req() request?: Request,
  ) {
    this.assertAllScope(
      user,
      "archive:update",
      "Cần quyền archive:update phạm vi toàn công ty để khôi phục cấu hình hệ thống",
    );
    this.assertAdminUser(user);
    const actorIp = request
      ? (extractHttpClientIp(request) ?? request.ip)
      : undefined;
    return this.requireConfigBackupService().importConfig(dto, {
      actorId: user.id,
      actorRoles: user.roles,
      isSuperAdmin: user.isSuperAdmin,
      ip: actorIp,
      actorIp,
      ua: request?.headers?.["user-agent"],
    });
  }
}
