import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import {
  CurrentUser,
  permissionScope,
  RequestUser,
} from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { resolveNormalizedClientIp } from '../../core/guards/app-throttler.guard';
import {
  CreateIntegrationApiKeyDto,
  CreateIntegrationKpiFieldDto,
  CreateIntegrationWebhookDto,
  CreateKpiEventDto,
  QueryWebhookDeliveriesDto,
  UpdateIntegrationWebhookDto,
  VerifyIntegrationAuthDto,
} from './dto/integration.dto';
import { IntegrationsService } from './integrations.service';

export function resolveAuthVerifyThrottleTracker(req: Record<string, unknown>): string {
  const headers = req.headers as Record<string, string | string[] | undefined> | undefined;
  const rawHeader = headers?.['x-api-key'];
  const rawKey = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const prefixCandidate =
    typeof rawKey === 'string' && rawKey.includes('.') ? rawKey.split('.', 1)[0].trim() : '';
  const validPrefix = /^nxs_[a-z0-9_-]{4,32}$/i.test(prefixCandidate) ? prefixCandidate : '';
  if (validPrefix) {
    return `integrations:auth:verify:key:${validPrefix}`;
  }
  return `integrations:auth:verify:ip:${resolveNormalizedClientIp(req)}`;
}

@ApiTags('integration-admin')
@ApiBearerAuth()
@Controller('integrations/api-keys')
export class IntegrationAdminController {
  constructor(private readonly integrations: IntegrationsService) {}

  private assertAllScope(user: RequestUser, permission: string): void {
    if (permissionScope(user, permission) !== 'ALL') {
      throw new ForbiddenException(
        `Cần quyền ${permission} phạm vi toàn công ty để thực hiện thao tác này`,
      );
    }
  }

  private assertAnyAllScope(user: RequestUser, permissions: string[]): void {
    const allowed = permissions.some((permission) => permissionScope(user, permission) === 'ALL');
    if (!allowed) {
      throw new ForbiddenException(
        `Cần một trong các quyền (${permissions.join(' hoặc ')}) phạm vi toàn công ty để thực hiện thao tác này`,
      );
    }
  }

  // ---- API Keys collection ----

  @Get()
  @RequirePermissions('integration:read')
  @ApiOperation({ summary: 'List integration API keys (never returns raw key or hash)' })
  list(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'integration:read');
    return this.integrations.listKeys();
  }

  @Post()
  @ApiOperation({
    summary:
      'Create a scoped API key (integration:create or integration:update ALL); plaintext returned once only',
  })
  create(@Body() dto: CreateIntegrationApiKeyDto, @CurrentUser() user: RequestUser) {
    this.assertAnyAllScope(user, ['integration:create', 'integration:update']);
    return this.integrations.createKey(dto, { actorId: user.id });
  }

  // ---- Static sub-resources MUST be registered BEFORE dynamic :id routes ----

  @Get('kpi-fields')
  @RequirePermissions('integration:read')
  listKpiFields(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'integration:read');
    return this.integrations.listKpiFields();
  }

  @Post('kpi-fields')
  @RequirePermissions('integration:update')
  createKpiField(@Body() dto: CreateIntegrationKpiFieldDto, @CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'integration:update');
    return this.integrations.createKpiField(dto, { actorId: user.id });
  }

  @Delete('kpi-fields/:id')
  @RequirePermissions('integration:update')
  removeKpiField(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'integration:update');
    return this.integrations.removeKpiField(id, { actorId: user.id });
  }

  // ---- Webhooks (static routes /events and /deliveries* BEFORE /:id) ----

  @Get('webhooks/events')
  @RequirePermissions('integration:read')
  @ApiOperation({
    summary: 'List supported webhook event types and API key scopes catalog',
  })
  listWebhookEvents(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'integration:read');
    return this.integrations.listWebhookEvents();
  }

  @Get('webhooks/deliveries')
  @RequirePermissions('integration:read')
  @ApiOperation({
    summary:
      'List outbound webhook deliveries (filterable by status: DEAD_LETTER|FAILED|PENDING|DELIVERED)',
  })
  listWebhookDeliveries(
    @Query() query: QueryWebhookDeliveriesDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, 'integration:read');
    return this.integrations.listWebhookDeliveries(query);
  }

  @Post('webhooks/deliveries/:id/replay')
  @RequirePermissions('integration:update')
  @ApiOperation({
    summary: 'Requeue a failed or DEAD_LETTER webhook delivery back to PENDING',
  })
  replayWebhookDelivery(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'integration:update');
    return this.integrations.replayWebhookDelivery(id, { actorId: user.id });
  }

  @Get('webhooks')
  @RequirePermissions('integration:read')
  @ApiOperation({ summary: 'List webhook subscriptions (never returns signing secret)' })
  listWebhooks(@CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'integration:read');
    return this.integrations.listWebhooks();
  }

  @Post('webhooks')
  @RequirePermissions('integration:update')
  @ApiOperation({
    summary: 'Create a public HTTPS webhook subscription; signing secret returned once only',
  })
  createWebhook(@Body() dto: CreateIntegrationWebhookDto, @CurrentUser() user: RequestUser) {
    this.assertAllScope(user, 'integration:update');
    return this.integrations.createWebhook(dto.url, dto.eventTypes, {
      actorId: user.id,
    });
  }

  @Patch('webhooks/:id')
  @RequirePermissions('integration:update')
  @ApiOperation({
    summary: 'Update webhook URL, subscribed event types, or toggle isActive',
  })
  updateWebhook(
    @Param('id') id: string,
    @Body() dto: UpdateIntegrationWebhookDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, 'integration:update');
    return this.integrations.updateWebhook(id, dto, { actorId: user.id });
  }

  @Put('webhooks/:id')
  @RequirePermissions('integration:update')
  @ApiOperation({
    summary: 'Update webhook URL, subscribed event types, or toggle isActive (PUT alias)',
  })
  replaceWebhook(
    @Param('id') id: string,
    @Body() dto: UpdateIntegrationWebhookDto,
    @CurrentUser() user: RequestUser,
  ) {
    this.assertAllScope(user, 'integration:update');
    return this.integrations.updateWebhook(id, dto, { actorId: user.id });
  }

  @Delete('webhooks/:id')
  @RequirePermissions('integration:update')
  @ApiOperation({
    summary:
      'Delete an unused webhook subscription (or force=true), otherwise deactivate while preserving delivery logs',
  })
  deactivateWebhook(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @Query('force') force?: string,
  ) {
    this.assertAllScope(user, 'integration:update');
    return this.integrations.deactivateWebhook(
      id,
      { actorId: user.id },
      { force: force === 'true' || force === '1' },
    );
  }

  // ---- Dynamic :id routes for API Keys (registered LAST) ----

  @Post(':id/revoke')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Revoke an API key without deleting its audit trail (integration:delete or integration:update ALL)',
  })
  revokePost(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    this.assertAnyAllScope(user, ['integration:delete', 'integration:update']);
    return this.integrations.revokeKey(id, { actorId: user.id });
  }

  @Delete(':id')
  @ApiOperation({
    summary:
      'Revoke an API key without deleting its audit trail (integration:delete or integration:update ALL)',
  })
  revoke(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    this.assertAnyAllScope(user, ['integration:delete', 'integration:update']);
    return this.integrations.revokeKey(id, { actorId: user.id });
  }
}

@ApiTags('integrations')
@Public()
@Controller('integrations')
@Throttle({ default: { limit: 100, ttl: 60_000 } })
export class IntegrationDataController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get('employees')
  @ApiHeader({ name: 'x-api-key', required: true })
  @ApiOperation({
    summary: 'List employee directory records for a scoped integration',
  })
  employees(
    @Headers('x-api-key') key: string | undefined,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: number,
    @Query('includeInactive') includeInactive?: 'true' | 'false',
    @Query('updatedSince') updatedSince?: string,
  ) {
    return this.integrations.employees(key, cursor, limit, {
      includeInactive,
      updatedSince,
    });
  }

  @Get('branches')
  @ApiHeader({ name: 'x-api-key', required: true })
  branches(
    @Headers('x-api-key') key: string | undefined,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: number,
  ) {
    return this.integrations.branches(key, cursor, limit);
  }

  @Get('attendance')
  @ApiHeader({ name: 'x-api-key', required: true })
  attendance(
    @Headers('x-api-key') key: string | undefined,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: number,
  ) {
    return this.integrations.attendance(key, from, to, cursor, limit);
  }

  @Get('payroll')
  @ApiHeader({ name: 'x-api-key', required: true })
  @ApiOperation({
    summary:
      'Read-only Accrual payroll periods, employee payslips, employer insurance, and VN-timezone daily/branch attendance for scoped integrations (requires payroll:read)',
  })
  payroll(
    @Headers('x-api-key') key: string | undefined,
    @Query('payrollMonth') payrollMonth?: string,
    @Query('fromMonth') fromMonth?: string,
    @Query('toMonth') toMonth?: string,
    @Query('status') status?: string,
    @Query('branchId') branchId?: string,
    @Query('includeDirectors') includeDirectors?: 'true' | 'false',
  ) {
    return this.integrations.payroll(key, {
      payrollMonth,
      fromMonth,
      toMonth,
      status,
      branchId,
      includeDirectors,
    });
  }

  @Get('spa-revenue')
  @ApiHeader({ name: 'x-api-key', required: true })
  @ApiOperation({
    summary: 'Spa revenue held by HR for one month, per employee and branch (kpi-events:write)',
  })
  spaRevenue(@Headers('x-api-key') key: string | undefined, @Query('month') month?: string) {
    return this.integrations.spaRevenue(key, month);
  }

  @Post('kpi-events')
  @ApiHeader({ name: 'x-api-key', required: true })
  @ApiHeader({ name: 'idempotency-key', required: true })
  @ApiOperation({
    summary: 'Accept a POS/KPI event exactly once per API key and Idempotency-Key',
  })
  createKpiEvent(
    @Headers('x-api-key') key: string | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: CreateKpiEventDto,
  ) {
    return this.integrations.createKpiEvent(key, idempotencyKey, dto);
  }

  @Post('auth/verify')
  @HttpCode(HttpStatus.OK)
  @SkipThrottle({ ipBurst: true })
  @Throttle({
    default: {
      limit: 100,
      ttl: 60_000,
      getTracker: (req: Record<string, unknown>) => resolveAuthVerifyThrottleTracker(req),
    },
  })
  @ApiHeader({ name: 'x-api-key', required: true })
  @ApiOperation({
    summary:
      'Verify Nexus ECM employee credentials for linked integrations without creating a session',
  })
  verifyAuth(@Headers('x-api-key') key: string | undefined, @Body() dto: VerifyIntegrationAuthDto) {
    return this.integrations.verifyEmployeeCredentials(key, dto);
  }
}
