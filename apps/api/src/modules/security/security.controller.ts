import { Body, Controller, Delete, Get, Param, Post, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import {
  CreateIpAllowlistDto,
  SetIpBlockDto,
  UpdateIpSecuritySettingsDto,
} from './dto/ip-security.dto';
import { extractHttpClientIp } from './ip-cidr';
import { IpSecurityService } from './ip-security.service';

@ApiTags('security')
@ApiBearerAuth()
@Controller('security')
export class SecurityController {
  constructor(private readonly security: IpSecurityService) {}

  @Get('current-ip')
  @RequirePermissions('security:read')
  @ApiOperation({ summary: 'Get normalized IP of the current admin request' })
  getCurrentIp(@Req() request: Request) {
    return this.security.getCurrentIp(extractHttpClientIp(request));
  }

  @Get('ip-allowlist')
  @RequirePermissions('security:read')
  @ApiOperation({ summary: 'List IP/CIDR allowlist entries' })
  listAllowlistEntries() {
    return this.security.listAllowlistEntries();
  }

  @Post('ip-allowlist')
  @RequirePermissions('security:update')
  @ApiOperation({ summary: 'Add a single IP or CIDR range to the allowlist' })
  addAllowlistEntry(
    @Body() dto: CreateIpAllowlistDto,
    @CurrentUser('id') actorId: string,
    @Req() request: Request,
  ) {
    return this.security.addAllowlistEntry(
      dto,
      actorId,
      extractHttpClientIp(request) ?? undefined,
    );
  }

  @Delete('ip-allowlist/:id')
  @RequirePermissions('security:update')
  @ApiOperation({ summary: 'Remove an allowlist entry by ID' })
  removeAllowlistEntry(
    @Param('id') id: string,
    @CurrentUser('id') actorId: string,
    @Req() request: Request,
  ) {
    return this.security.removeAllowlistEntry(
      id,
      actorId,
      extractHttpClientIp(request) ?? undefined,
    );
  }

  @Get('ip-blocks')
  @RequirePermissions('security:read')
  @ApiOperation({ summary: 'List currently blocked IP addresses' })
  listBlockedIps() {
    return this.security.listBlockedIps();
  }

  @Get('ip-settings')
  @RequirePermissions('security:read')
  getIpSettings() {
    return this.security.getSettings();
  }

  @Put('ip-settings')
  @RequirePermissions('security:update')
  updateIpSettings(
    @Body() dto: UpdateIpSecuritySettingsDto,
    @CurrentUser('id') actorId: string,
    @Req() request: Request,
  ) {
    return this.security.updateSettings(
      {
        autoUnblockMinutes: dto.autoUnblockMinutes,
        allowlistOnly: dto.allowlistOnly,
      },
      actorId,
      extractHttpClientIp(request) ?? undefined,
    );
  }

  @Put('ip-blocks/:ipAddress')
  @RequirePermissions('security:update')
  setIpBlock(
    @Param('ipAddress') ipAddress: string,
    @Body() dto: SetIpBlockDto,
    @CurrentUser('id') actorId: string,
    @Req() request: Request,
  ) {
    return this.security.setManualBlock(
      ipAddress,
      dto,
      actorId,
      extractHttpClientIp(request) ?? undefined,
    );
  }

  @Delete('ip-blocks/:ipAddress')
  @RequirePermissions('security:update')
  unblockIp(
    @Param('ipAddress') ipAddress: string,
    @CurrentUser('id') actorId: string,
    @Req() request: Request,
  ) {
    return this.security.unblockIp(
      ipAddress,
      actorId,
      extractHttpClientIp(request) ?? undefined,
    );
  }
}
