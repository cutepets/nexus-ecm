import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Optional,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { CurrentUser, permissionScope, RequestUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { AuditContext } from '../../core/audit/audit.service';
import {
  CreateIpAllowlistDto,
  SetIpBlockDto,
  UpdateIpSecuritySettingsDto,
} from './dto/ip-security.dto';
import {
  ListActiveSessionsQueryDto,
  RevokeAllSessionsDto,
  UpdatePasswordPolicyDto,
  UpdateSessionPolicySettingsDto,
} from './dto/security-policy.dto';
import { extractHttpClientIp } from './ip-cidr';
import { IpSecurityService } from './ip-security.service';
import { SecurityPolicyService } from './security-policy.service';

@ApiTags('security')
@ApiBearerAuth()
@Controller('security')
export class SecurityController {
  constructor(
    private readonly security: IpSecurityService,
    @Optional() private readonly policy?: SecurityPolicyService,
  ) {}

  private requirePolicyService(): SecurityPolicyService {
    if (!this.policy) {
      throw new ForbiddenException('SecurityPolicyService is not configured');
    }
    return this.policy;
  }

  private assertAllScope(user: RequestUser, permission: string): void {
    if (permissionScope(user, permission) !== 'ALL') {
      throw new ForbiddenException(
        `Cần quyền ${permission} phạm vi toàn công ty để thực hiện thao tác này`,
      );
    }
  }

  private assertAdminUser(user: RequestUser): void {
    const isAdmin = Boolean(
      user.isSuperAdmin ||
        user.roles.some((role) => role.toLowerCase() === 'admin'),
    );
    if (!isAdmin) {
      throw new ForbiddenException(
        'Chỉ Quản trị viên mới được phép thu hồi hàng loạt phiên đăng nhập',
      );
    }
  }

  private auditContext(user: RequestUser, request?: Request): AuditContext {
    return {
      actorId: user.id,
      ip: request ? (extractHttpClientIp(request) ?? request.ip) : undefined,
      ua: request?.headers?.['user-agent'],
    };
  }

  private extractRefreshTokenHeader(request?: Request): string | null {
    const header = request?.headers?.['x-refresh-token'];
    if (typeof header === 'string' && header.trim()) return header.trim();
    return null;
  }

  // ---- Session policy & active session management (Phase 3 Stage 1) ----
  // Static routes MUST be registered before /sessions/:id.

  @Get('session-settings')
  @RequirePermissions('security:read')
  @ApiOperation({ summary: 'Read session policy settings and active session metrics' })
  getSessionSettings(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'security:read');
    return this.requirePolicyService().getSessionSettings();
  }

  @Put('session-settings')
  @RequirePermissions('security:update')
  @ApiOperation({ summary: 'Update session policy settings (partial update, does not revoke active sessions)' })
  updateSessionSettings(
    @Body() dto: UpdateSessionPolicySettingsDto,
    @CurrentUser() user: RequestUser,
    @Req() request?: Request,
  ) {
    this.assertAllScope(user, 'security:update');
    return this.requirePolicyService().updateSessionSettings(dto, this.auditContext(user, request));
  }

  @Get('sessions')
  @RequirePermissions('security:read')
  @ApiOperation({ summary: 'List active user sessions without exposing token secrets' })
  async listActiveSessions(
    @Query() query: ListActiveSessionsQueryDto,
    @CurrentUser() user: RequestUser,
    @Req() request?: Request,
  ) {
    this.assertAllScope(user, 'security:read');
    const policy = this.requirePolicyService();
    const currentSessionId = await policy.resolveCurrentSessionId(
      user.sessionId,
      this.extractRefreshTokenHeader(request),
    );
    return policy.listActiveSessions(query, currentSessionId);
  }

  @Post('sessions/revoke-all')
  @HttpCode(200)
  @RequirePermissions('security:update')
  @ApiOperation({ summary: 'Revoke all active sessions (admin only; keeps current session by default)' })
  async revokeAllSessions(
    @Body() dto: RevokeAllSessionsDto,
    @CurrentUser() user: RequestUser,
    @Req() request?: Request,
  ) {
    this.assertAllScope(user, 'security:update');
    this.assertAdminUser(user);
    const policy = this.requirePolicyService();
    const currentSessionId = await policy.resolveCurrentSessionId(
      user.sessionId,
      this.extractRefreshTokenHeader(request),
    );
    return policy.revokeAllSessions(
      dto ?? {},
      user.id,
      currentSessionId,
      this.auditContext(user, request),
    );
  }

  @Delete('sessions/:id')
  @RequirePermissions('security:update')
  @ApiOperation({ summary: 'Revoke a single active session by ID (idempotent)' })
  revokeSession(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @Req() request?: Request,
  ) {
    this.assertAllScope(user, 'security:update');
    return this.requirePolicyService().revokeSession(id, this.auditContext(user, request));
  }

  // ---- Password policy (Phase 3 Stage 1) ----

  @Get('password-policy')
  @RequirePermissions('security:read')
  @ApiOperation({ summary: 'Read company password policy settings' })
  getPasswordPolicy(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'security:read');
    return this.requirePolicyService().getPasswordPolicy();
  }

  @Put('password-policy')
  @RequirePermissions('security:update')
  @ApiOperation({ summary: 'Update company password policy settings (partial update)' })
  updatePasswordPolicy(
    @Body() dto: UpdatePasswordPolicyDto,
    @CurrentUser() user: RequestUser,
    @Req() request?: Request,
  ) {
    this.assertAllScope(user, 'security:update');
    return this.requirePolicyService().updatePasswordPolicy(dto, this.auditContext(user, request));
  }

  // ---- IP security ----

  @Get('current-ip')
  @RequirePermissions('security:read')
  @ApiOperation({ summary: 'Get normalized IP of the current admin request' })
  getCurrentIp(@Req() request: Request, @CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'security:read');
    return this.security.getCurrentIp(extractHttpClientIp(request));
  }

  @Get('ip-allowlist')
  @RequirePermissions('security:read')
  @ApiOperation({ summary: 'List IP/CIDR allowlist entries' })
  listAllowlistEntries(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'security:read');
    return this.security.listAllowlistEntries();
  }

  @Post('ip-allowlist')
  @RequirePermissions('security:update')
  @ApiOperation({ summary: 'Add a single IP or CIDR range to the allowlist' })
  addAllowlistEntry(
    @Body() dto: CreateIpAllowlistDto,
    @CurrentUser() user: RequestUser,
    @Req() request: Request,
  ) {
    this.assertAllScope(user, 'security:update');
    return this.security.addAllowlistEntry(
      dto,
      user.id,
      extractHttpClientIp(request) ?? undefined,
    );
  }

  @Delete('ip-allowlist/:id')
  @RequirePermissions('security:update')
  @ApiOperation({ summary: 'Remove an allowlist entry by ID' })
  removeAllowlistEntry(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @Req() request: Request,
  ) {
    this.assertAllScope(user, 'security:update');
    return this.security.removeAllowlistEntry(
      id,
      user.id,
      extractHttpClientIp(request) ?? undefined,
    );
  }

  @Get('ip-blocks')
  @RequirePermissions('security:read')
  @ApiOperation({ summary: 'List currently blocked IP addresses' })
  listBlockedIps(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'security:read');
    return this.security.listBlockedIps();
  }

  @Get('account-locks')
  @RequirePermissions('security:read')
  @ApiOperation({ summary: 'List accounts temporarily locked due to repeated failed logins' })
  listLockedAccounts(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'security:read');
    return this.security.listLockedAccounts();
  }

  @Delete('account-locks/:key')
  @RequirePermissions('security:update')
  @ApiOperation({ summary: 'Unlock a temporarily locked login account immediately' })
  unlockLockedAccount(
    @Param('key') key: string,
    @CurrentUser() user: RequestUser,
    @Req() request: Request,
  ) {
    this.assertAllScope(user, 'security:update');
    return this.security.unlockAccountByAdmin(
      key,
      user.id,
      extractHttpClientIp(request) ?? undefined,
    );
  }

  @Get('ip-settings')
  @RequirePermissions('security:read')
  @ApiOperation({
    summary:
      'Read IP security settings (allowlist mode, auto-unblock, brute-force thresholds, and read-only GeoIP status)',
  })
  getIpSettings(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'security:read');
    return this.security.getSettings();
  }

  @Put('ip-settings')
  @RequirePermissions('security:update')
  @ApiOperation({
    summary:
      'Update IP security settings (partial update for autoUnblockMinutes, allowlistOnly, maxFailedAttempts, failureWindowMinutes)',
  })
  updateIpSettings(
    @Body() dto: UpdateIpSecuritySettingsDto,
    @CurrentUser() user: RequestUser,
    @Req() request: Request,
  ) {
    this.assertAllScope(user, 'security:update');
    return this.security.updateSettings(
      {
        autoUnblockMinutes: dto.autoUnblockMinutes,
        allowlistOnly: dto.allowlistOnly,
        maxFailedAttempts: dto.maxFailedAttempts,
        failureWindowMinutes: dto.failureWindowMinutes,
      },
      user.id,
      extractHttpClientIp(request) ?? undefined,
    );
  }

  @Put('ip-blocks/:ipAddress')
  @RequirePermissions('security:update')
  setIpBlock(
    @Param('ipAddress') ipAddress: string,
    @Body() dto: SetIpBlockDto,
    @CurrentUser() user: RequestUser,
    @Req() request: Request,
  ) {
    this.assertAllScope(user, 'security:update');
    return this.security.setManualBlock(
      ipAddress,
      dto,
      user.id,
      extractHttpClientIp(request) ?? undefined,
    );
  }

  @Delete('ip-blocks/:ipAddress')
  @RequirePermissions('security:update')
  unblockIp(
    @Param('ipAddress') ipAddress: string,
    @CurrentUser() user: RequestUser,
    @Req() request: Request,
  ) {
    this.assertAllScope(user, 'security:update');
    return this.security.unblockIp(
      ipAddress,
      user.id,
      extractHttpClientIp(request) ?? undefined,
    );
  }
}
