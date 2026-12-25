import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { Prisma } from '@nexus/database';
import { loadCompanyTimezone } from '../../common/utils/company-time';
import {
  normalizeLoginIdentifier,
  normalizeVietnamesePhone,
} from '../../common/utils/login-identifier';
import {
  isActiveWorkStatus,
  isDueEffectiveDateVn,
  reconcileAllDueScheduledExits,
  reconcileDueScheduledExitForEmployee,
} from '../../common/utils/scheduled-exit.util';
import { PrismaService } from '../../core/prisma/prisma.service';
import { type AuditContext, AuditService } from '../../core/audit/audit.service';
import { CryptoService } from '../../core/crypto/crypto.service';
import {
  buildExcludeDirectorEmployeeWhere,
  isDirectorEmployee,
} from '../payroll/payroll-director.util';
import { IpSecurityService } from '../security/ip-security.service';
import { UsersService } from '../users/users.service';
import { EffectiveAttendanceResolver } from '../attendance/effective-attendance.resolver';
import {
  buildIntegrationPayrollResponse,
  type IntegrationPayrollQueryInput,
  type IntegrationPayrollResponse,
  PAYMENT_HISTORY_ACTIONS,
  parseBooleanQueryFlag,
  parsePayrollStatusesQuery,
  type RawPayrollAttendanceRow,
  type RawPayrollPaymentHistoryRow,
  type RawPayrollPayslipRow,
  type RawPayrollPeriodRow,
  resolvePayrollMonthsQuery,
} from './integration-payroll.util';
import {
  type CreateIntegrationApiKeyDto,
  type CreateIntegrationKpiFieldDto,
  type CreateKpiEventDto,
  INTEGRATION_API_KEY_SCOPE_OPTIONS,
  INTEGRATION_SCOPES,
  INTEGRATION_WEBHOOK_EVENT_OPTIONS,
  INTEGRATION_WEBHOOK_EVENTS,
  type IntegrationScope,
  type IntegrationWebhookEvent,
  type QueryWebhookDeliveriesDto,
  type UpdateIntegrationWebhookDto,
  type VerifyIntegrationAuthDto,
} from './dto/integration.dto';
import {
  applySpaRevenue,
  isSpaMonthLocked,
  loadSpaLedger,
  SPA_FIRST_MONTH,
  SPA_MONTHLY_TYPE,
} from '../payroll/payslips/spa-revenue.util';

export interface IntegrationEmployeesQueryOptions {
  includeInactive?: boolean | 'true' | 'false';
  updatedSince?: string;
}

export interface VerifiedIntegrationAuthResult {
  verified: true;
  employeeId: string | null;
  employeeNo: string | null;
  userId: string;
  username: string;
  email: string | null;
  phone: string | null;
  workStatus: string | null;
  passwordChangedAt: string | null;
  mustChangePassword: boolean;
}

interface CredentialCandidateUser {
  id: string;
  username: string;
  email: string;
  phone: string | null;
  passwordHash: string;
  isActive: boolean;
  mustChangePassword: boolean;
  passwordChangedAt: Date | null;
  deletedAt: Date | null;
}

interface CredentialCandidateEmployee {
  id: string;
  employeeNo: string;
  email: string | null;
  phone: string | null;
  workStatus: string;
  exitDate?: Date | null;
  deletedAt: Date | null;
}

interface CredentialCandidate {
  user: CredentialCandidateUser;
  employee: CredentialCandidateEmployee | null;
}

const MAX_PAGE_SIZE = 100;
const WEBHOOK_EVENT_PATTERN = /^[a-z0-9][a-z0-9._-]{1,99}$/i;
/** Số lần gửi tối đa trước khi chuyển DEAD_LETTER (lỗi tạm thời: mạng, 5xx, 408, 429). */
const WEBHOOK_MAX_ATTEMPTS = 8;
/** Trần khoảng chờ giữa hai lần gửi lại (6 giờ). */
const WEBHOOK_MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;

/** 4xx (trừ 408/429) là lỗi vĩnh viễn phía nhận: gửi lại không có ích. */
function isPermanentWebhookFailure(statusCode: number | undefined): boolean {
  return (
    statusCode !== undefined &&
    statusCode >= 400 &&
    statusCode < 500 &&
    statusCode !== 408 &&
    statusCode !== 429
  );
}
const INACTIVE_EMPLOYEE_WORK_STATUSES = new Set([
  'INACTIVE',
  'ABANDONED',
  'RESIGNED',
  'TERMINATED',
]);
const CREDENTIAL_USER_SELECT = {
  id: true,
  username: true,
  email: true,
  phone: true,
  passwordHash: true,
  isActive: true,
  mustChangePassword: true,
  passwordChangedAt: true,
  deletedAt: true,
  employee: {
    select: {
      id: true,
      employeeNo: true,
      email: true,
      phone: true,
      workStatus: true,
      exitDate: true,
      deletedAt: true,
    },
  },
} as const;

@Injectable()
export class IntegrationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IntegrationsService.name);
  private retryTimer?: NodeJS.Timeout;
  private processing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
    @Optional() private readonly ipSecurity?: IpSecurityService,
    @Optional() private readonly users?: UsersService,
    @Optional() private readonly effectiveResolver?: EffectiveAttendanceResolver,
  ) {}

  private getEffectiveResolver(): EffectiveAttendanceResolver {
    return this.effectiveResolver ?? new EffectiveAttendanceResolver(this.prisma);
  }

  onModuleInit() {
    this.retryTimer = setInterval(() => void this.processDueWebhooks(), 30_000);
    void this.processDueWebhooks();
  }

  onModuleDestroy() {
    if (this.retryTimer) clearInterval(this.retryTimer);
  }

  async listKeys() {
    const now = new Date();
    const rows = await this.prisma.integrationApiKey.findMany({
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        scopes: true,
        branchIds: true,
        expiresAt: true,
        lastUsedAt: true,
        revokedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => {
      const isExpired = Boolean(row.expiresAt && row.expiresAt <= now);
      return {
        ...row,
        maskedKey: `${row.keyPrefix}.••••••••`,
        isActive: !row.revokedAt && !isExpired,
        isExpired,
      };
    });
  }

  async createKey(dto: CreateIntegrationApiKeyDto, ctx: AuditContext) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Tên API key không được để trống');
    if (dto.scopes.some((scope) => !INTEGRATION_SCOPES.includes(scope)))
      throw new BadRequestException('Scope tích hợp không hợp lệ');
    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (expiresAt && expiresAt <= new Date())
      throw new BadRequestException('Ngày hết hạn phải ở tương lai');

    const keyPrefix = `nxs_${randomBytes(6).toString('hex')}`;
    const rawKey = `${keyPrefix}.${randomBytes(32).toString('base64url')}`;
    const key = await this.prisma.integrationApiKey.create({
      data: {
        name,
        keyPrefix,
        secretHash: this.hash(rawKey),
        scopes: dto.scopes,
        branchIds: dto.branchIds ?? [],
        expiresAt,
        createdById: ctx.actorId,
      },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        scopes: true,
        branchIds: true,
        expiresAt: true,
        createdAt: true,
      },
    });
    await this.audit.record({
      action: 'CREATE',
      entity: 'IntegrationApiKey',
      entityId: key.id,
      after: key,
      ctx,
    });
    return {
      ...key,
      maskedKey: `${key.keyPrefix}.••••••••`,
      isActive: true,
      isExpired: false,
      apiKey: rawKey,
    };
  }

  async revokeKey(id: string, ctx: AuditContext) {
    const before = await this.prisma.integrationApiKey.findUnique({
      where: { id },
    });
    if (!before) throw new NotFoundException('Không tìm thấy API key tích hợp');
    if (before.revokedAt) {
      return {
        success: true as const,
        id,
        revokedAt: before.revokedAt,
        alreadyRevoked: true,
      };
    }
    const revokedAt = new Date();
    const key = await this.prisma.integrationApiKey.update({
      where: { id },
      data: { revokedAt },
    });
    await this.audit.record({
      action: 'DELETE',
      entity: 'IntegrationApiKey',
      entityId: id,
      before: this.safeKey(before),
      after: this.safeKey(key),
      ctx,
    });
    return {
      success: true as const,
      id,
      revokedAt: key.revokedAt,
      alreadyRevoked: false,
    };
  }

  listKpiFields() {
    return this.prisma.integrationKpiField.findMany({
      orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }],
    });
  }

  async createKpiField(dto: CreateIntegrationKpiFieldDto, ctx: AuditContext) {
    const field = await this.prisma.integrationKpiField.create({
      data: {
        ...dto,
        required: dto.required ?? false,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
    await this.audit.record({
      action: 'CREATE',
      entity: 'IntegrationKpiField',
      entityId: field.id,
      after: field,
      ctx,
    });
    return field;
  }

  async removeKpiField(id: string, ctx: AuditContext) {
    const field = await this.prisma.integrationKpiField.findUnique({
      where: { id },
    });
    if (!field) throw new NotFoundException('Không tìm thấy trường KPI');
    await this.prisma.integrationKpiField.delete({ where: { id } });
    await this.audit.record({
      action: 'DELETE',
      entity: 'IntegrationKpiField',
      entityId: id,
      before: field,
      ctx,
    });
    return { success: true };
  }

  listWebhookEvents() {
    return {
      availableEvents: [...INTEGRATION_WEBHOOK_EVENT_OPTIONS],
      availableScopes: [...INTEGRATION_API_KEY_SCOPE_OPTIONS],
    };
  }

  async listWebhooks() {
    const rows = await this.prisma.integrationWebhookSubscription.findMany({
      select: {
        id: true,
        url: true,
        eventTypes: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { deliveries: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => ({
      ...row,
      hasSecret: true,
      deliveryCount: row._count?.deliveries ?? 0,
    }));
  }

  async createWebhook(url: string, eventTypes: string[] | undefined, ctx: AuditContext) {
    const normalizedUrl = url.trim();
    this.assertWebhookUrl(normalizedUrl);
    const normalizedEvents = this.normalizeWebhookEventTypes(eventTypes);
    const secret = randomBytes(32).toString('hex');
    const webhook = await this.prisma.integrationWebhookSubscription.create({
      data: {
        url: normalizedUrl,
        eventTypes: normalizedEvents,
        secretCiphertext: this.crypto.encrypt(Buffer.from(secret, 'utf8')),
        createdById: ctx.actorId,
      },
      select: {
        id: true,
        url: true,
        eventTypes: true,
        isActive: true,
        createdAt: true,
      },
    });
    await this.audit.record({
      action: 'CREATE',
      entity: 'IntegrationWebhookSubscription',
      entityId: webhook.id,
      after: { ...webhook, secretReturnedOnce: true },
      ctx,
    });
    return { ...webhook, hasSecret: true, secret };
  }

  async updateWebhook(id: string, dto: UpdateIntegrationWebhookDto, ctx: AuditContext) {
    const before = await this.prisma.integrationWebhookSubscription.findUnique({
      where: { id },
      select: {
        id: true,
        url: true,
        eventTypes: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { deliveries: true } },
      },
    });
    if (!before) throw new NotFoundException('Không tìm thấy webhook tích hợp');

    const data: Prisma.IntegrationWebhookSubscriptionUpdateInput = {};
    let nextUrl = before.url;
    let nextEventTypes = before.eventTypes;
    let nextIsActive = before.isActive;

    if (dto.url !== undefined) {
      const normalizedUrl = dto.url.trim();
      this.assertWebhookUrl(normalizedUrl);
      nextUrl = normalizedUrl;
      data.url = normalizedUrl;
    }
    if (dto.eventTypes !== undefined) {
      nextEventTypes = this.normalizeWebhookEventTypes(dto.eventTypes);
      data.eventTypes = nextEventTypes;
    }
    if (dto.isActive !== undefined) {
      nextIsActive = Boolean(dto.isActive);
      data.isActive = nextIsActive;
    }

    const eventsEqual =
      nextEventTypes.length === before.eventTypes.length &&
      nextEventTypes.every((item, idx) => item === before.eventTypes[idx]);
    const hasChanges = nextUrl !== before.url || !eventsEqual || nextIsActive !== before.isActive;

    if (!hasChanges) {
      return {
        ...before,
        hasSecret: true,
        deliveryCount: before._count?.deliveries ?? 0,
      };
    }

    const updated = await this.prisma.integrationWebhookSubscription.update({
      where: { id },
      data,
      select: {
        id: true,
        url: true,
        eventTypes: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { deliveries: true } },
      },
    });

    await this.audit.record({
      action: 'UPDATE',
      entity: 'IntegrationWebhookSubscription',
      entityId: id,
      before: {
        id: before.id,
        url: before.url,
        eventTypes: before.eventTypes,
        isActive: before.isActive,
      },
      after: {
        id: updated.id,
        url: updated.url,
        eventTypes: updated.eventTypes,
        isActive: updated.isActive,
      },
      ctx,
    });

    return {
      ...updated,
      hasSecret: true,
      deliveryCount: updated._count?.deliveries ?? 0,
    };
  }

  async deactivateWebhook(id: string, ctx: AuditContext, options?: { force?: boolean }) {
    const before = await this.prisma.integrationWebhookSubscription.findUnique({
      where: { id },
      select: {
        id: true,
        url: true,
        eventTypes: true,
        isActive: true,
        _count: { select: { deliveries: true } },
      },
    });
    if (!before) throw new NotFoundException('Không tìm thấy webhook tích hợp');

    const deliveryCount = before._count?.deliveries ?? 0;
    const safeBefore = {
      id: before.id,
      url: before.url,
      eventTypes: before.eventTypes,
      isActive: before.isActive,
      deliveryCount,
    };

    if (options?.force || deliveryCount === 0) {
      await this.prisma.integrationWebhookSubscription.delete({
        where: { id },
      });
      await this.audit.record({
        action: 'DELETE',
        entity: 'IntegrationWebhookSubscription',
        entityId: id,
        before: safeBefore,
        after: null,
        ctx,
      });
      return {
        success: true as const,
        id,
        mode: 'HARD_DELETE' as const,
        deleted: true,
        deactivated: false,
      };
    }

    if (before.isActive) {
      await this.prisma.integrationWebhookSubscription.update({
        where: { id },
        data: { isActive: false },
      });
    }
    await this.audit.record({
      action: 'DELETE',
      entity: 'IntegrationWebhookSubscription',
      entityId: id,
      before: safeBefore,
      after: { ...safeBefore, isActive: false },
      ctx,
    });
    return {
      success: true as const,
      id,
      mode: 'DEACTIVATED' as const,
      deleted: false,
      deactivated: true,
    };
  }

  async listWebhookDeliveries(query: QueryWebhookDeliveriesDto) {
    const take = this.pageSize(query.limit);
    const statusFilter: Prisma.IntegrationWebhookDeliveryWhereInput =
      query.status === 'FAILED'
        ? {
            OR: [{ status: 'DEAD_LETTER' }, { status: 'PENDING', lastError: { not: null } }],
          }
        : query.status
          ? { status: query.status }
          : {};
    return this.prisma.integrationWebhookDelivery.findMany({
      where: {
        ...statusFilter,
        ...(query.subscriptionId ? { subscriptionId: query.subscriptionId } : {}),
      },
      select: {
        id: true,
        subscriptionId: true,
        eventType: true,
        payload: true,
        status: true,
        attempts: true,
        nextAttemptAt: true,
        lastStatusCode: true,
        lastError: true,
        deliveredAt: true,
        createdAt: true,
        updatedAt: true,
        subscription: {
          select: {
            id: true,
            url: true,
            isActive: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take,
    });
  }

  async replayWebhookDelivery(id: string, ctx: AuditContext) {
    const delivery = await this.prisma.integrationWebhookDelivery.findUnique({
      where: { id },
      select: {
        id: true,
        subscriptionId: true,
        eventType: true,
        status: true,
        attempts: true,
        lastStatusCode: true,
        lastError: true,
        subscription: {
          select: {
            id: true,
            url: true,
            isActive: true,
          },
        },
      },
    });
    if (!delivery) throw new NotFoundException('Không tìm thấy lượt gửi webhook');
    const canReplay =
      delivery.status === 'DEAD_LETTER' ||
      (delivery.status === 'PENDING' && delivery.lastError !== null);
    if (!canReplay)
      throw new BadRequestException(
        'Chỉ có thể gửi lại lượt webhook thất bại hoặc ở trạng thái DEAD_LETTER',
      );
    if (!delivery.subscription.isActive)
      throw new BadRequestException('Webhook đích đã bị vô hiệu hóa');

    const updated = await this.prisma.integrationWebhookDelivery.update({
      where: { id },
      data: {
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: new Date(),
        lastStatusCode: null,
        lastError: null,
        deliveredAt: null,
      },
      select: {
        id: true,
        subscriptionId: true,
        eventType: true,
        payload: true,
        status: true,
        attempts: true,
        nextAttemptAt: true,
        lastStatusCode: true,
        lastError: true,
        deliveredAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    await this.audit.record({
      action: 'UPDATE',
      entity: 'IntegrationWebhookDelivery',
      entityId: id,
      before: {
        status: delivery.status,
        attempts: delivery.attempts,
        lastStatusCode: delivery.lastStatusCode,
        lastError: delivery.lastError,
      },
      after: {
        status: updated.status,
        attempts: updated.attempts,
        replayed: true,
      },
      ctx,
    });
    return updated;
  }

  async authenticate(
    rawKey: string | undefined,
    requiredScope: IntegrationScope | readonly IntegrationScope[],
  ) {
    if (!rawKey) throw new UnauthorizedException('Thiếu API key tích hợp');
    const [keyPrefix, secret] = rawKey.split('.', 2);
    if (!keyPrefix || !secret || !keyPrefix.startsWith('nxs_'))
      throw new UnauthorizedException('API key không hợp lệ');
    const key = await this.prisma.integrationApiKey.findUnique({
      where: { keyPrefix },
    });
    const suppliedBuf = Buffer.from(this.hash(rawKey));
    const storedBuf = key ? Buffer.from(key.secretHash) : null;
    if (
      !key ||
      !storedBuf ||
      suppliedBuf.length !== storedBuf.length ||
      !timingSafeEqual(suppliedBuf, storedBuf)
    )
      throw new UnauthorizedException('API key không hợp lệ');
    if (key.revokedAt || (key.expiresAt && key.expiresAt <= new Date()))
      throw new ForbiddenException('API key đã bị thu hồi hoặc hết hạn');
    const acceptedScopes = Array.isArray(requiredScope) ? requiredScope : [requiredScope];
    if (!acceptedScopes.some((scope) => key.scopes.includes(scope)))
      throw new ForbiddenException('API key không có scope cần thiết');
    const setting = await this.prisma.companySetting.findUnique({
      where: { id: 'default' },
      select: { integrationApiEnabled: true },
    });
    if (setting?.integrationApiEnabled === false)
      throw new ForbiddenException({
        code: 'INTEGRATION_API_DISABLED',
        message: 'API tích hợp đang bị tắt trong cài đặt hệ thống',
      });
    await this.prisma.integrationApiKey.update({
      where: { id: key.id },
      data: { lastUsedAt: new Date() },
    });
    return key;
  }

  async verifyEmployeeCredentials(
    rawKey: string | undefined,
    dto: VerifyIntegrationAuthDto,
  ): Promise<VerifiedIntegrationAuthResult> {
    // Backward-compatible: allow both explicit 'auth:verify' and existing 'employees:read' keys.
    const key = await this.authenticate(rawKey, ['auth:verify', 'employees:read']);

    const employeeId = dto.employeeId?.trim() || undefined;
    const identifier = dto.identifier.trim();
    const password = dto.password;
    if (!identifier || !password) {
      throw this.invalidCredentialsException();
    }

    const candidate = await this.resolveCredentialCandidate(identifier, employeeId);
    const lockKeys = this.buildLoginLockKeys(identifier, candidate?.user.id);
    const lockState = this.ipSecurity?.checkAccountLoginLock?.(lockKeys);
    if (lockState?.locked) {
      throw this.accountLockedException(lockState.retryAfterSeconds);
    }

    if (!candidate) {
      await this.recordFederatedAuthFailure(identifier, undefined);
      throw this.invalidCredentialsException();
    }

    const { user, employee } = candidate;
    if (
      employee &&
      employee.deletedAt === null &&
      isActiveWorkStatus(employee.workStatus) &&
      employee.exitDate &&
      isDueEffectiveDateVn(employee.exitDate)
    ) {
      const outcome = await reconcileDueScheduledExitForEmployee(this.prisma, employee.id, {
        emitWebhook: (eventType, payload, tx) => this.emitWebhookEvent(eventType, payload, tx),
        onWarn: (message) => this.logger.warn(message),
      });
      if (outcome.activated) {
        employee.workStatus = outcome.targetStatus ?? 'INACTIVE';
        user.isActive = false;
      }
    }
    if (!user.isActive || user.deletedAt !== null) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'ACCOUNT_DISABLED',
        errorCode: 'ACCOUNT_DISABLED',
        message: 'ACCOUNT_DISABLED',
      });
    }

    if (
      employee &&
      (employee.deletedAt !== null ||
        INACTIVE_EMPLOYEE_WORK_STATUSES.has(String(employee.workStatus).toUpperCase()))
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'EMPLOYEE_INACTIVE',
        errorCode: 'EMPLOYEE_INACTIVE',
        message: 'EMPLOYEE_INACTIVE',
      });
    }

    let passwordValid = false;
    if (user.passwordHash) {
      try {
        passwordValid = await argon2.verify(user.passwordHash, password);
      } catch {
        passwordValid = false;
      }
    }

    if (!passwordValid) {
      await this.recordFederatedAuthFailure(identifier, user.id);
      throw this.invalidCredentialsException();
    }

    this.ipSecurity?.clearAccountLoginFailures?.(lockKeys);

    await this.recordFederatedVerifyAudit({
      userId: user.id,
      apiKeyId: key.id,
      apiKeyPrefix: key.keyPrefix,
      employeeId: employee?.id ?? null,
      identifier,
      clientIp: dto.clientIp?.trim() || undefined,
      userAgent: dto.userAgent?.trim() || undefined,
    });

    return {
      verified: true,
      employeeId: employee?.id ?? null,
      employeeNo: employee?.employeeNo ?? null,
      userId: user.id,
      username: user.username,
      email: user.email ?? employee?.email ?? null,
      phone: user.phone ?? employee?.phone ?? null,
      workStatus: employee?.workStatus ?? null,
      passwordChangedAt: user.passwordChangedAt ? user.passwordChangedAt.toISOString() : null,
      mustChangePassword: Boolean(user.mustChangePassword),
    };
  }

  async employees(
    rawKey: string | undefined,
    cursor?: string,
    limit?: number,
    options?: IntegrationEmployeesQueryOptions,
  ) {
    const key = await this.authenticate(rawKey, 'employees:read');
    await reconcileAllDueScheduledExits(this.prisma, {
      emitWebhook: (eventType, payload, tx) => this.emitWebhookEvent(eventType, payload, tx),
      onWarn: (message) => this.logger.warn(message),
    });
    const includeInactive = this.parseIncludeInactive(options?.includeInactive);
    const updatedSince = this.parseUpdatedSince(options?.updatedSince);
    const take = this.pageSize(limit);
    const where: Prisma.EmployeeWhereInput = {
      ...(includeInactive
        ? {}
        : {
            deletedAt: null,
            workStatus: { notIn: ['INACTIVE', 'ABANDONED'] },
          }),
      ...(updatedSince ? { updatedAt: { gte: updatedSince } } : {}),
      ...(key.branchIds?.length ? { primaryBranchId: { in: key.branchIds } } : {}),
    };
    const rows = await this.prisma.employee.findMany({
      where,
      select: {
        id: true,
        userId: true,
        employeeNo: true,
        fullName: true,
        jobTitle: true,
        photoUrl: true,
        email: true,
        phone: true,
        workStatus: true,
        primaryBranch: { select: { id: true, code: true, name: true } },
        department: { select: { code: true, name: true } },
        position: { select: { title: true } },
        user: { select: { id: true, username: true } },
        updatedAt: true,
        deletedAt: true,
      },
      orderBy: { id: 'asc' },
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: take + 1,
    });
    const items = rows.map((row) => ({
      id: row.id,
      userId: row.userId ?? row.user?.id ?? null,
      employeeNo: row.employeeNo,
      username: row.user?.username ?? null,
      fullName: row.fullName,
      jobTitle: row.jobTitle ?? null,
      photoUrl: row.photoUrl ?? null,
      email: row.email ?? null,
      phone: row.phone ?? null,
      workStatus: row.workStatus,
      primaryBranch: row.primaryBranch ?? null,
      department: row.department ?? null,
      position: row.position ?? null,
      updatedAt: row.updatedAt ?? null,
      deletedAt: row.deletedAt ?? null,
    }));
    return this.cursorPage(items, take, key.keyPrefix);
  }

  async branches(rawKey: string | undefined, cursor?: string, limit?: number) {
    const key = await this.authenticate(rawKey, 'branches:read');
    const take = this.pageSize(limit);
    const items = await this.prisma.branch.findMany({
      where: {
        isActive: true,
        ...(key.branchIds.length ? { id: { in: key.branchIds } } : {}),
      },
      select: {
        id: true,
        code: true,
        name: true,
        address: true,
        isActive: true,
      },
      orderBy: { id: 'asc' },
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: take + 1,
    });
    return this.cursorPage(items, take, key.keyPrefix);
  }

  async attendance(
    rawKey: string | undefined,
    from?: string,
    to?: string,
    cursor?: string,
    limit?: number,
  ) {
    const key = await this.authenticate(rawKey, 'attendance:read');
    const take = this.pageSize(limit);
    const workDate = {
      ...(from ? { gte: new Date(`${from}T00:00:00.000Z`) } : {}),
      ...(to ? { lte: new Date(`${to}T00:00:00.000Z`) } : {}),
    };
    const rawItems = await this.prisma.attendance.findMany({
      where: {
        ...(Object.keys(workDate).length ? { workDate } : {}),
        ...(key.branchIds.length
          ? {
              OR: [
                { checkInLocation: { branchId: { in: key.branchIds } } },
                { checkOutLocation: { branchId: { in: key.branchIds } } },
                { employee: { primaryBranchId: { in: key.branchIds } } },
                {
                  employee: {
                    attendanceCorrectionRequests: {
                      some: {
                        status: 'APPROVED',
                        ...(Object.keys(workDate).length ? { workDate } : {}),
                        OR: [
                          { branchId: { in: key.branchIds } },
                          { secondBranchId: { in: key.branchIds } },
                        ],
                      },
                    },
                  },
                },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        workDate: true,
        checkInAt: true,
        checkOutAt: true,
        status: true,
        approvalStatus: true,
        employee: { select: { id: true, employeeNo: true, fullName: true } },
        checkInLocation: {
          select: { branch: { select: { id: true, code: true, name: true } } },
        },
        checkOutLocation: {
          select: { branch: { select: { id: true, code: true, name: true } } },
        },
      },
      orderBy: { id: 'asc' },
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: take + 1,
    });

    const resolvedMap =
      rawItems.length > 0
        ? await this.getEffectiveResolver().resolveKeys(
            rawItems.map((item) => ({
              employeeId: item.employee.id,
              workDate: item.workDate,
            })),
          )
        : new Map();

    const enrichedItems = rawItems
      .map((item) => {
        const dateIso = item.workDate.toISOString().slice(0, 10);
        const resolved = resolvedMap.get(`${item.employee.id}:${dateIso}`);
        if (!resolved) return item;

        const firstEffSession = resolved.effective.sessions[0] ?? null;
        const lastEffOutSession =
          [...resolved.effective.sessions].reverse().find((s) => Boolean(s.checkOutAt)) ?? null;

        const effCheckInBranch = firstEffSession?.checkInBranchId
          ? {
              id: firstEffSession.checkInBranchId,
              code: firstEffSession.checkInBranchCode ?? '',
              name: firstEffSession.checkInBranchName ?? '',
            }
          : resolved.effective.branchId
            ? {
                id: resolved.effective.branchId,
                code: resolved.effective.branchCode ?? '',
                name: resolved.effective.branchName ?? '',
              }
            : (item.checkInLocation?.branch ?? null);

        const effCheckOutBranch = lastEffOutSession?.checkOutBranchId
          ? {
              id: lastEffOutSession.checkOutBranchId,
              code: lastEffOutSession.checkOutBranchCode ?? '',
              name: lastEffOutSession.checkOutBranchName ?? '',
            }
          : resolved.effective.checkOutAt && resolved.effective.branchId
            ? {
                id: resolved.effective.branchId,
                code: resolved.effective.branchCode ?? '',
                name: resolved.effective.branchName ?? '',
              }
            : (item.checkOutLocation?.branch ?? null);

        return {
          ...item,
          checkInAt: resolved.effective.checkInAt
            ? new Date(resolved.effective.checkInAt)
            : item.checkInAt,
          checkOutAt: resolved.effective.checkOutAt
            ? new Date(resolved.effective.checkOutAt)
            : item.checkOutAt,
          status: resolved.effective.status ?? item.status,
          approvalStatus:
            resolved.effective.hasApprovedOverlay || resolved.effective.sessions.length > 0
              ? 'APPROVED'
              : item.approvalStatus,
          checkInLocation: effCheckInBranch ? { branch: effCheckInBranch } : null,
          checkOutLocation: effCheckOutBranch ? { branch: effCheckOutBranch } : null,
          actual: resolved.actual,
          effective: resolved.effective,
          appliedSources: resolved.appliedSources,
        };
      })
      .filter((item) => {
        if (!key.branchIds.length) return true;
        const inBranchId = item.checkInLocation?.branch?.id;
        const outBranchId = item.checkOutLocation?.branch?.id;
        return Boolean(
          (inBranchId && key.branchIds.includes(inBranchId)) ||
            (outBranchId && key.branchIds.includes(outBranchId)),
        );
      });

    return this.cursorPage(enrichedItems, take, key.keyPrefix);
  }

  async payroll(
    rawKey: string | undefined,
    query: IntegrationPayrollQueryInput = {},
  ): Promise<IntegrationPayrollResponse> {
    const key = await this.authenticate(rawKey, 'payroll:read');
    const timeZone = await loadCompanyTimezone(this.prisma);
    const { months, fromMonth, toMonth, startDate, endDate } = resolvePayrollMonthsQuery(
      query,
      timeZone,
    );
    const statuses = parsePayrollStatusesQuery(query.status);
    const includeDirectors = parseBooleanQueryFlag(
      query.includeDirectors,
      'includeDirectors',
      false,
    );
    const branchId = query.branchId?.trim() || undefined;
    if (branchId && key.branchIds.length > 0 && !key.branchIds.includes(branchId)) {
      throw new ForbiddenException('API key không có quyền đọc dữ liệu chi nhánh này');
    }
    const allowedBranchIds = branchId
      ? [branchId]
      : key.branchIds.length > 0
        ? key.branchIds
        : null;

    const [periodRows, rawPayslips] = await Promise.all([
      this.prisma.payrollPeriod.findMany({
        where: { payrollMonth: { in: months } },
        select: {
          id: true,
          payrollMonth: true,
          status: true,
          lockedAt: true,
          updatedAt: true,
        },
        orderBy: { payrollMonth: 'asc' },
      }),
      this.prisma.payslip.findMany({
        where: {
          payrollMonth: { in: months },
          ...(statuses ? { status: { in: statuses } } : {}),
          ...(!includeDirectors ? { employee: buildExcludeDirectorEmployeeWhere() } : {}),
        },
        select: {
          id: true,
          idLabel: true,
          payrollMonth: true,
          employeeId: true,
          branchId: true,
          employeeNoSnapshot: true,
          fullNameSnapshot: true,
          employmentTypeSnapshot: true,
          branchNameSnapshot: true,
          status: true,
          hoursPerWorkUnit: true,
          standardWorkUnits: true,
          regularHours: true,
          overtimeHours: true,
          overtimeWeightedHours: true,
          totalHours: true,
          actualWorkUnits: true,
          probationDays: true,
          officialDays: true,
          probationPay: true,
          officialPay: true,
          baseSalary: true,
          seniorityAllowance: true,
          responsibilityAllowance: true,
          totalBaseSalary: true,
          salaryByWorkUnits: true,
          attendanceBonus: true,
          pointBonus: true,
          salesBonus: true,
          spaBonus: true,
          hotelBonus: true,
          holidayBonus: true,
          otherBonus: true,
          totalBonus: true,
          grossPay: true,
          latePenalty: true,
          earlyLeavePenalty: true,
          missingPunchPenalty: true,
          workPenalty: true,
          workCompensationPenalty: true,
          otherDeduction: true,
          socialInsuranceApplies: true,
          socialInsuranceSalary: true,
          socialInsuranceRate: true,
          socialInsuranceDeduction: true,
          socialInsuranceEmployerAmount: true,
          advanceDeduction: true,
          previousDebt: true,
          totalDeductions: true,
          netPay: true,
          paidAmount: true,
          remainingDebtAmount: true,
          isPartialPayment: true,
          paymentMethod: true,
          paymentNote: true,
          paidAt: true,
          confirmedAt: true,
          calculatedAt: true,
          updatedAt: true,
          dailyBreakdown: true,
          policySnapshot: true,
          branch: { select: { id: true, code: true, name: true } },
          employee: {
            select: {
              id: true,
              employeeNo: true,
              fullName: true,
              jobTitle: true,
              primaryBranchId: true,
              primaryBranch: { select: { id: true, code: true, name: true } },
              position: { select: { title: true } },
              user: {
                select: {
                  roles: {
                    select: {
                      role: { select: { code: true, name: true } },
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: [{ payrollMonth: 'asc' }, { employeeNoSnapshot: 'asc' }],
      }),
    ]);

    const payslipRows = (includeDirectors
      ? rawPayslips
      : rawPayslips.filter(
          (row) => !isDirectorEmployee(row.employee),
        )) as unknown as RawPayrollPayslipRow[];

    const employeeIds = [...new Set(payslipRows.map((row) => row.employeeId))];
    const payslipIds = payslipRows.map((row) => row.id);

    const [attendanceRows, paymentHistoryRows, resolvedEffectiveMap] =
      payslipRows.length > 0
        ? await Promise.all([
            this.prisma.attendance.findMany({
              where: {
                employeeId: { in: employeeIds },
                workDate: { gte: startDate, lte: endDate },
              },
              select: {
                id: true,
                employeeId: true,
                workDate: true,
                checkInAt: true,
                checkOutAt: true,
                status: true,
                approvalStatus: true,
                checkInLocation: {
                  select: { branch: { select: { id: true, code: true, name: true } } },
                },
                checkOutLocation: {
                  select: { branch: { select: { id: true, code: true, name: true } } },
                },
              },
              orderBy: [{ workDate: 'asc' }, { id: 'asc' }],
            }),
            this.prisma.payslipHistory.findMany({
              where: {
                payslipId: { in: payslipIds },
                action: { in: [...PAYMENT_HISTORY_ACTIONS] },
              },
              select: {
                id: true,
                payslipId: true,
                action: true,
                fromStatus: true,
                toStatus: true,
                paidAmount: true,
                note: true,
                reason: true,
                createdAt: true,
              },
              orderBy: { createdAt: 'asc' },
            }),
            this.getEffectiveResolver().resolveBatch({
              employeeIds,
              startDate,
              endDate,
              timezone: timeZone,
            }),
          ])
        : [[], [], new Map()];

    // Merge effective hours & branches from EffectiveAttendanceResolver into RawPayrollAttendanceRow[]
    // so P&L branch allocation (`attendanceSummaryByBranch` / `allocationRatio`) reflects APPROVED overlays.
    const rawByKey = new Map<string, RawPayrollAttendanceRow>();
    for (const row of attendanceRows as unknown as RawPayrollAttendanceRow[]) {
      const dateStr = row.workDate.toISOString().slice(0, 10);
      rawByKey.set(`${row.employeeId}:${dateStr}`, row);
    }

    const effectiveAttendanceRows: RawPayrollAttendanceRow[] = [];
    const seenKeys = new Set<string>();

    for (const [keyStr, resolved] of resolvedEffectiveMap.entries()) {
      const raw = rawByKey.get(keyStr);
      const hasEffectiveData =
        Boolean(raw) ||
        resolved.effective.hasApprovedOverlay ||
        resolved.effective.sessions.length > 0;
      if (!hasEffectiveData) continue;
      seenKeys.add(keyStr);

      const firstEff = resolved.effective.sessions[0] ?? null;
      const lastEffOut =
        [...resolved.effective.sessions].reverse().find((s) => Boolean(s.checkOutAt)) ?? null;

      const inBranch = firstEff?.checkInBranchId
        ? {
            id: firstEff.checkInBranchId,
            code: firstEff.checkInBranchCode ?? '',
            name: firstEff.checkInBranchName ?? '',
          }
        : resolved.effective.branchId
          ? {
              id: resolved.effective.branchId,
              code: resolved.effective.branchCode ?? '',
              name: resolved.effective.branchName ?? '',
            }
          : (raw?.checkInLocation?.branch ?? null);

      const outBranch = lastEffOut?.checkOutBranchId
        ? {
            id: lastEffOut.checkOutBranchId,
            code: lastEffOut.checkOutBranchCode ?? '',
            name: lastEffOut.checkOutBranchName ?? '',
          }
        : resolved.effective.checkOutAt && resolved.effective.branchId
          ? {
              id: resolved.effective.branchId,
              code: resolved.effective.branchCode ?? '',
              name: resolved.effective.branchName ?? '',
            }
          : (raw?.checkOutLocation?.branch ?? null);

      effectiveAttendanceRows.push({
        id: raw?.id ?? resolved.actual.attendanceId ?? `effective:${keyStr}`,
        employeeId: resolved.employeeId,
        workDate: raw?.workDate ?? new Date(`${resolved.workDate}T00:00:00.000Z`),
        checkInAt: resolved.effective.checkInAt
          ? new Date(resolved.effective.checkInAt)
          : (raw?.checkInAt ?? null),
        checkOutAt: resolved.effective.checkOutAt
          ? new Date(resolved.effective.checkOutAt)
          : (raw?.checkOutAt ?? null),
        status:
          resolved.effective.hasApprovedLeave && !resolved.effective.checkInAt
            ? 'ON_LEAVE'
            : (resolved.effective.status ?? raw?.status ?? 'ABSENT'),
        approvalStatus:
          resolved.effective.hasApprovedOverlay || resolved.effective.sessions.length > 0
            ? 'APPROVED'
            : (raw?.approvalStatus ?? 'APPROVED'),
        checkInLocation: inBranch ? { branch: inBranch } : null,
        checkOutLocation: outBranch ? { branch: outBranch } : null,
      });
    }

    for (const [keyStr, raw] of rawByKey.entries()) {
      if (!seenKeys.has(keyStr)) {
        effectiveAttendanceRows.push(raw);
      }
    }

    return buildIntegrationPayrollResponse({
      integration: key.keyPrefix,
      timeZone,
      months,
      fromMonth,
      toMonth,
      statuses,
      branchId,
      allowedBranchIds,
      includeDirectors,
      periodRows: periodRows as unknown as RawPayrollPeriodRow[],
      payslipRows,
      attendanceRows: effectiveAttendanceRows,
      paymentHistoryRows: paymentHistoryRows as unknown as RawPayrollPaymentHistoryRow[],
    });
  }

  async createKpiEvent(
    rawKey: string | undefined,
    idempotencyKey: string | undefined,
    dto: CreateKpiEventDto,
  ) {
    if (!idempotencyKey || idempotencyKey.length > 200)
      throw new BadRequestException('Idempotency-Key là bắt buộc và không quá 200 ký tự');
    const key = await this.authenticate(rawKey, 'kpi-events:write');
    if (key.branchIds.length && !key.branchIds.includes(dto.branchId))
      throw new ForbiddenException('API key không có quyền ghi cho chi nhánh này');
    const spaMonth = this.assertSpaPayload(dto);
    // Gói Spa có khuôn riêng, không chịu các chỉ số KPI tùy chỉnh bắt buộc.
    if (!spaMonth) await this.assertKpiPayload(dto.payload);
    const requestHash = this.hash(this.canonicalJson(dto));
    const previous = await this.prisma.integrationIdempotencyRecord.findUnique({
      where: {
        apiKeyId_endpoint_idempotencyKey: {
          apiKeyId: key.id,
          endpoint: 'kpi-events',
          idempotencyKey,
        },
      },
    });
    if (previous) {
      if (previous.requestHash !== requestHash)
        throw new BadRequestException('Idempotency-Key đã được dùng với dữ liệu khác');
      // Lần trước có thể đã lưu nhưng chưa kịp ghi phiếu; ghi lại không đổi kết quả.
      if (spaMonth) await applySpaRevenue(this.prisma, dto.employeeId, spaMonth);
      return previous.response;
    }

    const [employee, branch] = await Promise.all([
      this.prisma.employee.findFirst({
        where: { id: dto.employeeId, deletedAt: null },
        select: { id: true },
      }),
      this.prisma.branch.findFirst({
        where: { id: dto.branchId, isActive: true },
        select: { id: true },
      }),
    ]);
    if (!employee) throw new NotFoundException('Không tìm thấy nhân viên đang hoạt động');
    if (!branch) throw new NotFoundException('Không tìm thấy chi nhánh đang hoạt động');

    const result = { accepted: true, externalId: dto.externalId };
    const webhookPayload = {
      externalId: dto.externalId,
      employeeId: dto.employeeId,
      branchId: dto.branchId,
      occurredAt: dto.occurredAt,
      salesAmount: dto.salesAmount ?? 0,
      orderCount: dto.orderCount ?? 0,
      currency: (dto.currency ?? 'VND').toUpperCase(),
      payload: dto.payload ?? {},
    };
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.integrationKpiEvent.create({
          data: {
            apiKeyId: key.id,
            externalId: dto.externalId,
            employeeId: dto.employeeId,
            branchId: dto.branchId,
            occurredAt: new Date(dto.occurredAt),
            salesAmount: new Prisma.Decimal(dto.salesAmount ?? 0),
            orderCount: dto.orderCount ?? 0,
            currency: (dto.currency ?? 'VND').toUpperCase(),
            payload: dto.payload as Prisma.InputJsonValue | undefined,
          },
        });
        await tx.integrationIdempotencyRecord.create({
          data: {
            apiKeyId: key.id,
            endpoint: 'kpi-events',
            idempotencyKey,
            requestHash,
            response: result,
          },
        });
        await this.queueWebhook('kpi.event.accepted', webhookPayload, tx);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.prisma.integrationKpiEvent.findUnique({
          where: {
            apiKeyId_externalId: {
              apiKeyId: key.id,
              externalId: dto.externalId,
            },
          },
          select: { externalId: true },
        });
        if (existing)
          return {
            accepted: true,
            externalId: existing.externalId,
            duplicate: true,
          };
      }
      throw error;
    }
    if (spaMonth) await applySpaRevenue(this.prisma, dto.employeeId, spaMonth);
    await this.audit.record({
      action: 'CREATE',
      entity: 'IntegrationKpiEvent',
      entityId: dto.externalId,
      after: {
        externalId: dto.externalId,
        employeeId: dto.employeeId,
        branchId: dto.branchId,
        occurredAt: dto.occurredAt,
      },
      ctx: { actorId: key.createdById ?? undefined },
    });
    return result;
  }

  async emitWebhookEvent(
    eventType: IntegrationWebhookEvent | string,
    payload: Record<string, unknown>,
    tx?: Prisma.TransactionClient | PrismaService,
  ): Promise<void> {
    await this.queueWebhook(eventType, payload, tx ?? this.prisma);
  }

  private async queueWebhook(
    eventType: string,
    payload: Record<string, unknown>,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const subscriptions = await db.integrationWebhookSubscription.findMany({
      where: {
        isActive: true,
        OR: [{ eventTypes: { isEmpty: true } }, { eventTypes: { has: eventType } }],
      },
      select: { id: true },
    });
    if (!subscriptions.length) return;
    await db.integrationWebhookDelivery.createMany({
      data: subscriptions.map((subscription) => ({
        subscriptionId: subscription.id,
        eventType,
        payload: payload as Prisma.InputJsonValue,
      })),
    });
  }

  private async processDueWebhooks() {
    if (this.processing) return;
    this.processing = true;
    try {
      const deliveries = await this.prisma.integrationWebhookDelivery.findMany({
        where: {
          status: 'PENDING',
          nextAttemptAt: { lte: new Date() },
          subscription: { isActive: true },
        },
        include: {
          subscription: { select: { url: true, secretCiphertext: true } },
        },
        orderBy: { nextAttemptAt: 'asc' },
        take: 20,
      });
      for (const delivery of deliveries) {
        try {
          await this.deliverWebhook(delivery);
        } catch (error) {
          // Một bản ghi lỗi (vd. lỗi DB khi cập nhật) không được chặn các bản ghi còn lại.
          this.logger.error(
            `Webhook delivery ${delivery.id} failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } catch (error) {
      this.logger.error(
        `Webhook processing failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.processing = false;
    }
  }

  private async deliverWebhook(delivery: {
    id: string;
    eventType: string;
    payload: Prisma.JsonValue;
    attempts: number;
    subscription: { url: string; secretCiphertext: Buffer };
  }) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify(delivery.payload);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    let statusCode: number | undefined;
    let errorMessage: string | undefined;
    let permanent = false;
    try {
      let secret: string;
      try {
        secret = this.crypto.decrypt(delivery.subscription.secretCiphertext).toString('utf8');
      } catch {
        // Secret hỏng/sai khoá: gửi lại không bao giờ thành công → dead-letter ngay,
        // không để bản ghi PENDING kẹt đầu hàng đợi. Không ghi nội dung secret.
        permanent = true;
        throw new Error('Không giải mã được secret của đăng ký webhook');
      }
      const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
      const response = await fetch(delivery.subscription.url, {
        method: 'POST',
        signal: controller.signal,
        // Không đi theo chuyển hướng: URL đích đã được kiểm SSRF, chuyển hướng thì không.
        redirect: 'manual',
        headers: {
          'content-type': 'application/json',
          'x-nexus-event': delivery.eventType,
          'x-nexus-delivery': delivery.id,
          'x-nexus-timestamp': timestamp,
          'x-nexus-signature': `sha256=${signature}`,
        },
        body,
      });
      statusCode = response.status;
      if (response.ok) {
        await this.prisma.integrationWebhookDelivery.update({
          where: { id: delivery.id },
          data: {
            status: 'DELIVERED',
            attempts: { increment: 1 },
            lastStatusCode: statusCode,
            lastError: null,
            deliveredAt: new Date(),
          },
        });
        return;
      }
      if (statusCode >= 300 && statusCode < 400) {
        permanent = true;
        errorMessage = `HTTP ${statusCode} (chuyển hướng bị chặn)`;
      } else {
        permanent = isPermanentWebhookFailure(statusCode);
        errorMessage = `HTTP ${statusCode}`;
      }
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : 'Webhook delivery failed';
    } finally {
      clearTimeout(timeout);
    }
    const attempts = delivery.attempts + 1;
    const deadLetter = permanent || attempts >= WEBHOOK_MAX_ATTEMPTS;
    await this.prisma.integrationWebhookDelivery.update({
      where: { id: delivery.id },
      data: {
        attempts,
        lastStatusCode: statusCode,
        lastError: errorMessage?.slice(0, 1000),
        status: deadLetter ? 'DEAD_LETTER' : 'PENDING',
        nextAttemptAt: new Date(
          Date.now() + Math.min(60_000 * 2 ** (attempts - 1), WEBHOOK_MAX_BACKOFF_MS),
        ),
      },
    });
    if (deadLetter)
      await this.audit.record({
        action: 'UPDATE',
        entity: 'IntegrationWebhookDelivery',
        entityId: delivery.id,
        after: { status: 'DEAD_LETTER', attempts, error: errorMessage },
      });
  }

  private normalizeWebhookEventTypes(eventTypes?: string[]): string[] {
    if (!eventTypes || eventTypes.length === 0) return [];
    const normalized: string[] = [];
    const seen = new Set<string>();
    const supportedEvents = new Set<string>(INTEGRATION_WEBHOOK_EVENTS);
    for (const raw of eventTypes) {
      const value = typeof raw === 'string' ? raw.trim() : '';
      if (!value || !WEBHOOK_EVENT_PATTERN.test(value) || !supportedEvents.has(value)) {
        throw new BadRequestException(`Loại sự kiện webhook không hợp lệ: ${String(raw)}`);
      }
      if (!seen.has(value)) {
        seen.add(value);
        normalized.push(value);
      }
    }
    return normalized;
  }

  private parseIncludeInactive(raw?: boolean | string): boolean {
    if (raw === undefined || raw === '' || raw === false || raw === 'false') return false;
    if (raw === true || raw === 'true') return true;
    throw new BadRequestException('includeInactive phải là true hoặc false');
  }

  private parseUpdatedSince(raw?: string): Date | undefined {
    if (raw === undefined || raw === '') return undefined;
    const trimmed = raw.trim();
    const match =
      /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-](\d{2}):(\d{2}))?)?$/i.exec(
        trimmed,
      );
    if (!match) {
      throw new BadRequestException('updatedSince phải là thời điểm ISO-8601 hợp lệ');
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = match[4] !== undefined ? Number(match[4]) : 0;
    const minute = match[5] !== undefined ? Number(match[5]) : 0;
    const second = match[6] !== undefined ? Number(match[6]) : 0;
    const tzHour = match[7] !== undefined ? Number(match[7]) : 0;
    const tzMinute = match[8] !== undefined ? Number(match[8]) : 0;
    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > 31 ||
      hour > 23 ||
      minute > 59 ||
      second > 59 ||
      tzHour > 23 ||
      tzMinute > 59
    ) {
      throw new BadRequestException('updatedSince phải là thời điểm ISO-8601 hợp lệ');
    }
    const checkDate = new Date(Date.UTC(year, month - 1, day));
    if (
      checkDate.getUTCFullYear() !== year ||
      checkDate.getUTCMonth() !== month - 1 ||
      checkDate.getUTCDate() !== day
    ) {
      throw new BadRequestException('updatedSince phải là thời điểm ISO-8601 hợp lệ');
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('updatedSince phải là thời điểm ISO-8601 hợp lệ');
    }
    return parsed;
  }

  private assertWebhookUrl(rawUrl: string) {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new BadRequestException('URL webhook không hợp lệ');
    }
    const rawHost = url.hostname.toLowerCase();
    const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
    const ipVersion = isIP(host);
    const blockedHost =
      url.protocol !== 'https:' ||
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      (ipVersion === 4 && this.isPrivateOrReservedIpv4(host)) ||
      (ipVersion === 6 && this.isPrivateOrReservedIpv6(host));
    if (blockedHost)
      throw new BadRequestException(
        'Webhook phải dùng HTTPS công khai; không được trỏ vào mạng nội bộ',
      );
  }

  private isPrivateOrReservedIpv4(ip: string): boolean {
    const parts = ip.split('.').map(Number);
    if (
      parts.length !== 4 ||
      parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
    )
      return true;
    const [a, b] = parts;
    return (
      a === 0 || // 0.0.0.0/8 (unspecified / this network)
      a === 10 || // 10.0.0.0/8 (RFC1918)
      (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 (CGNAT)
      a === 127 || // 127.0.0.0/8 (loopback)
      (a === 169 && b === 254) || // 169.254.0.0/16 (link-local / cloud metadata)
      (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12 (RFC1918)
      (a === 192 && b === 168) || // 192.168.0.0/16 (RFC1918)
      a >= 224 // multicast & reserved
    );
  }

  private isPrivateOrReservedIpv6(ip: string): boolean {
    const normalized = ip.split('%')[0].toLowerCase();
    const mappedDotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(normalized);
    if (mappedDotted) return this.isPrivateOrReservedIpv4(mappedDotted[1]);
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return this.isPrivateOrReservedIpv4(ipv4);
    }
    const groups = this.expandIpv6Groups(normalized);
    if (!groups) return true;
    const isAllZero = groups.every((g) => g === 0);
    const isLoopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
    const isMappedExpanded = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
    if (isMappedExpanded) {
      const hi = groups[6];
      const lo = groups[7];
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return this.isPrivateOrReservedIpv4(ipv4);
    }
    const first = groups[0];
    return (
      isAllZero || // ::
      isLoopback || // ::1
      (first & 0xfe00) === 0xfc00 || // fc00::/7 (ULA)
      (first & 0xffc0) === 0xfe80 || // fe80::/10 (link-local)
      (first & 0xff00) === 0xff00 // ff00::/8 (multicast)
    );
  }

  private expandIpv6Groups(ip: string): number[] | null {
    const halves = ip.split('::');
    if (halves.length > 2) return null;
    const parsePart = (part: string) =>
      part ? part.split(':').map((hex) => parseInt(hex, 16)) : [];
    const left = parsePart(halves[0]);
    const right = halves.length === 2 ? parsePart(halves[1]) : [];
    if (
      left.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff) ||
      right.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff)
    )
      return null;
    if (halves.length === 1) return left.length === 8 ? left : null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    return [...left, ...new Array<number>(missing).fill(0), ...right];
  }

  private canonicalJson(value: unknown): string {
    if (value === null || typeof value !== 'object') {
      return JSON.stringify(value);
    }
    if (value instanceof Date) {
      return JSON.stringify(value.toISOString());
    }
    if (Array.isArray(value)) {
      return `[${value
        .map((item) => (item === undefined ? 'null' : this.canonicalJson(item)))
        .join(',')}]`;
    }
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, val]) => val !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries
      .map(([k, val]) => `${JSON.stringify(k)}:${this.canonicalJson(val)}`)
      .join(',')}}`;
  }

  private hash(value: string) {
    return createHash('sha256').update(value).digest('hex');
  }

  private assertSpaPayload(dto: CreateKpiEventDto): string | null {
    if (dto.payload?.type !== SPA_MONTHLY_TYPE) return null;
    const month = dto.payload.month;
    if (
      typeof month !== 'string' ||
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
      month < SPA_FIRST_MONTH
    )
      throw new BadRequestException(`Tháng doanh số Spa phải từ ${SPA_FIRST_MONTH}, dạng YYYY-MM`);
    if (!Number.isInteger(dto.salesAmount) || Number(dto.salesAmount) < 0)
      throw new BadRequestException('Doanh số Spa phải là số nguyên không âm');
    if (typeof dto.payload.version !== 'number' || !Array.isArray(dto.payload.tickets))
      throw new BadRequestException('Gói doanh số Spa thiếu version hoặc danh sách phiếu');
    return month;
  }

  /** Đối chiếu doanh số Spa: HR đang giữ gì và phiếu lương đang hiện gì. */
  async spaRevenue(rawKey: string | undefined, month: string | undefined) {
    const key = await this.authenticate(rawKey, 'kpi-events:write');
    if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
      throw new BadRequestException('month phải có dạng YYYY-MM');
    const items = (await loadSpaLedger(this.prisma, month)).filter(
      (item) => !key.branchIds.length || key.branchIds.includes(item.branchId),
    );
    const employeeIds = [...new Set(items.map((item) => item.employeeId))];
    const [employees, payslips, locked] = await Promise.all([
      this.prisma.employee.findMany({
        where: { id: { in: employeeIds } },
        select: { id: true, fullName: true, employeeNo: true },
      }),
      this.prisma.payslip.findMany({
        where: { payrollMonth: month, employeeId: { in: employeeIds } },
        select: {
          employeeId: true,
          status: true,
          spaRevenue: true,
          inputs: {
            where: { fieldKey: 'spaRevenue' },
            select: { source: true, numericValue: true },
          },
        },
      }),
      isSpaMonthLocked(this.prisma, month),
    ]);
    const payslipByEmployee = new Map(payslips.map((p) => [p.employeeId, p]));
    return {
      month,
      items,
      employees: employees.map((employee) => {
        const payslip = payslipByEmployee.get(employee.id);
        const input = payslip?.inputs[0];
        return {
          employeeId: employee.id,
          employeeName: employee.fullName,
          employeeCode: employee.employeeNo,
          received: items
            .filter((item) => item.employeeId === employee.id)
            .reduce((sum, item) => sum + item.salesAmount, 0),
          // Ô nhập có ngay; cột trên phiếu chờ lượt tính lại.
          onPayslip: payslip ? Number(input?.numericValue ?? payslip.spaRevenue) : null,
          source: input?.source ?? null,
          payslipStatus: payslip?.status ?? null,
          locked: Boolean(payslip) && (locked || payslip?.status !== 'DRAFT'),
        };
      }),
    };
  }

  private async assertKpiPayload(payload: Record<string, unknown> | undefined) {
    const fields = await this.prisma.integrationKpiField.findMany({
      where: { isActive: true },
      select: { key: true, fieldType: true, required: true },
    });
    const values = payload ?? {};
    for (const field of fields) {
      const value = values[field.key];
      if (field.required && (value === undefined || value === null || value === ''))
        throw new BadRequestException(`Thiếu chỉ số KPI bắt buộc: ${field.key}`);
      if (value === undefined || value === null) continue;
      if (field.fieldType === 'NUMBER' && (typeof value !== 'number' || !Number.isFinite(value)))
        throw new BadRequestException(`Chỉ số ${field.key} phải là số`);
      if (field.fieldType === 'TEXT' && typeof value !== 'string')
        throw new BadRequestException(`Chỉ số ${field.key} phải là văn bản`);
      if (field.fieldType === 'BOOLEAN' && typeof value !== 'boolean')
        throw new BadRequestException(`Chỉ số ${field.key} phải là đúng/sai`);
    }
  }
  private pageSize(limit?: number) {
    return Math.max(1, Math.min(MAX_PAGE_SIZE, Number(limit) || 50));
  }
  private cursorPage<T extends { id: string }>(items: T[], take: number, keyPrefix: string) {
    const hasMore = items.length > take;
    const visible = hasMore ? items.slice(0, take) : items;
    return {
      items: visible,
      nextCursor: hasMore ? visible.at(-1)?.id : null,
      integration: keyPrefix,
    };
  }
  private async resolveCredentialCandidate(
    identifier: string,
    employeeId?: string,
  ): Promise<CredentialCandidate | null> {
    if (employeeId) {
      const employee = await this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: {
          id: true,
          employeeNo: true,
          email: true,
          phone: true,
          workStatus: true,
          exitDate: true,
          deletedAt: true,
          user: {
            select: {
              id: true,
              username: true,
              email: true,
              phone: true,
              passwordHash: true,
              isActive: true,
              mustChangePassword: true,
              passwordChangedAt: true,
              deletedAt: true,
            },
          },
        },
      });
      if (!employee?.user) return null;
      if (!this.matchesEmployeeIdentifier(identifier, employee.user, employee)) return null;
      return {
        user: employee.user,
        employee: {
          id: employee.id,
          employeeNo: employee.employeeNo,
          email: employee.email,
          phone: employee.phone,
          workStatus: employee.workStatus,
          exitDate: employee.exitDate,
          deletedAt: employee.deletedAt,
        },
      };
    }

    if (this.users && typeof this.users.findByLoginIdentifier === 'function') {
      const resolved = await this.users.findByLoginIdentifier(identifier);
      if (resolved) {
        const userRow = await this.prisma.user.findUnique({
          where: { id: resolved.id },
          select: CREDENTIAL_USER_SELECT,
        });
        if (userRow) {
          return { user: userRow, employee: userRow.employee ?? null };
        }
      }
    } else {
      const normalized = normalizeLoginIdentifier(identifier);
      if (normalized.kind === 'phone') {
        const [phoneUser, numericUsernameUser] = await Promise.all([
          this.prisma.user.findUnique({
            where: { phone: normalized.value },
            select: CREDENTIAL_USER_SELECT,
          }),
          this.prisma.user.findUnique({
            where: { username: identifier.trim().toLowerCase() },
            select: CREDENTIAL_USER_SELECT,
          }),
        ]);
        if (phoneUser && numericUsernameUser && phoneUser.id !== numericUsernameUser.id) {
          return null;
        }
        const matched = phoneUser ?? numericUsernameUser;
        if (matched) {
          return { user: matched, employee: matched.employee ?? null };
        }
      } else {
        const matched =
          normalized.kind === 'email'
            ? await this.prisma.user.findFirst({
                where: { email: { equals: normalized.value, mode: 'insensitive' } },
                select: CREDENTIAL_USER_SELECT,
              })
            : await this.prisma.user.findUnique({
                where: { username: normalized.value },
                select: CREDENTIAL_USER_SELECT,
              });
        if (matched) {
          return { user: matched, employee: matched.employee ?? null };
        }
      }
    }

    // Fallback: allow employeeNo lookup when identifier is not a username/email/phone.
    if (typeof this.prisma.employee?.findFirst === 'function') {
      const employeeByNo = await this.prisma.employee.findFirst({
        where: { employeeNo: { equals: identifier, mode: 'insensitive' } },
        select: {
          id: true,
          employeeNo: true,
          email: true,
          phone: true,
          workStatus: true,
          exitDate: true,
          deletedAt: true,
          user: {
            select: {
              id: true,
              username: true,
              email: true,
              phone: true,
              passwordHash: true,
              isActive: true,
              mustChangePassword: true,
              passwordChangedAt: true,
              deletedAt: true,
            },
          },
        },
      });
      if (employeeByNo?.user) {
        return {
          user: employeeByNo.user,
          employee: {
            id: employeeByNo.id,
            employeeNo: employeeByNo.employeeNo,
            email: employeeByNo.email,
            phone: employeeByNo.phone,
            workStatus: employeeByNo.workStatus,
            exitDate: employeeByNo.exitDate,
            deletedAt: employeeByNo.deletedAt,
          },
        };
      }
    }

    return null;
  }

  private matchesEmployeeIdentifier(
    identifier: string,
    user: CredentialCandidateUser,
    employee: CredentialCandidateEmployee,
  ): boolean {
    const trimmed = identifier.trim();
    const lower = trimmed.toLowerCase();
    if (!lower) return false;

    if (user.username.trim().toLowerCase() === lower) return true;
    if (user.email && user.email.trim().toLowerCase() === lower) return true;
    if (employee.email && employee.email.trim().toLowerCase() === lower) return true;
    if (employee.employeeNo && employee.employeeNo.trim().toLowerCase() === lower) return true;

    const normalizedIdentPhone = normalizeVietnamesePhone(trimmed);
    const phoneMatches = (stored: string | null | undefined): boolean => {
      if (!stored) return false;
      const normalizedStored = normalizeVietnamesePhone(stored);
      if (normalizedIdentPhone && normalizedStored) {
        return normalizedIdentPhone === normalizedStored;
      }
      return stored.trim().toLowerCase() === lower;
    };

    return phoneMatches(user.phone) || phoneMatches(employee.phone);
  }

  private buildLoginLockKeys(identifier: string, userId?: string): string[] {
    const keys = new Set<string>();
    const rawLower = identifier.trim().toLowerCase();
    if (rawLower) keys.add(`ident:${rawLower}`);
    const normalized = normalizeLoginIdentifier(identifier);
    if (normalized.value) keys.add(`ident:${normalized.value.toLowerCase()}`);
    if (userId) keys.add(`id:${userId}`);
    return [...keys];
  }

  private async recordFederatedAuthFailure(identifier: string, accountId?: string): Promise<void> {
    if (!this.ipSecurity?.recordLoginAttemptFailure) return;
    const normalized = normalizeLoginIdentifier(identifier);
    // Always pass loopback IP so IpSecurityService enforces per-account brute-force lock
    // only and never blocks the calling integration server IP or shared store NAT IP.
    const outcome = await this.ipSecurity.recordLoginAttemptFailure({
      ipAddress: '127.0.0.1',
      identifier: normalized.value || identifier.trim().toLowerCase(),
      accountId,
    });
    if (outcome.accountLocked) {
      throw this.accountLockedException(outcome.retryAfterSeconds);
    }
  }

  private invalidCredentialsException(): UnauthorizedException {
    return new UnauthorizedException({
      statusCode: 401,
      code: 'INVALID_CREDENTIALS',
      errorCode: 'INVALID_CREDENTIALS',
      message: 'INVALID_CREDENTIALS',
    });
  }

  private accountLockedException(retryAfterSeconds: number): ForbiddenException {
    return new ForbiddenException({
      statusCode: 403,
      code: 'ACCOUNT_TEMPORARILY_LOCKED',
      errorCode: 'ACCOUNT_TEMPORARILY_LOCKED',
      message: 'ACCOUNT_TEMPORARILY_LOCKED',
      retryAfterSeconds,
    });
  }

  private async recordFederatedVerifyAudit(params: {
    userId: string;
    apiKeyId: string;
    apiKeyPrefix: string;
    employeeId: string | null;
    identifier: string;
    clientIp?: string;
    userAgent?: string;
  }): Promise<void> {
    const metadata = {
      action: 'FEDERATED_LOGIN_VERIFY',
      apiKeyId: params.apiKeyId,
      apiKeyPrefix: params.apiKeyPrefix,
      employeeId: params.employeeId,
      identifier: params.identifier,
      clientIp: params.clientIp ?? null,
      userAgent: params.userAgent ?? null,
    };
    if (typeof this.prisma.auditLog?.create === 'function') {
      try {
        await this.prisma.auditLog.create({
          data: {
            actorId: params.userId,
            action: 'LOGIN',
            entity: 'FEDERATED_LOGIN_VERIFY',
            entityId: params.userId,
            after: metadata,
            ip: params.clientIp,
            userAgent: params.userAgent,
          },
        });
      } catch (err) {
        this.logger.warn(
          `Federated verify audit write failed for user ${params.userId}: ${(err as Error).message}`,
        );
      }
      return;
    }
    await this.audit.record({
      action: 'CREATE',
      entity: 'FEDERATED_LOGIN_VERIFY',
      entityId: params.userId,
      after: metadata,
      ctx: { actorId: params.userId, ip: params.clientIp, ua: params.userAgent },
    });
  }

  private safeKey(key: {
    id: string;
    name: string;
    keyPrefix: string;
    scopes: string[];
    branchIds: string[];
    expiresAt: Date | null;
    revokedAt: Date | null;
  }) {
    return {
      id: key.id,
      name: key.name,
      keyPrefix: key.keyPrefix,
      scopes: key.scopes,
      branchIds: key.branchIds,
      expiresAt: key.expiresAt,
      revokedAt: key.revokedAt,
    };
  }
}
