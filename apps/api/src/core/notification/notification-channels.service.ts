import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { NotificationChannelSettings, NotificationTemplate } from '@nexus/database';
import { AuditContext, AuditService } from '../audit/audit.service';
import { CryptoService } from '../crypto/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  type NotificationChannelSettingsDto,
  type NotificationChannelsSettingsResponse,
  type NotificationTemplateDto,
  PreviewNotificationTemplateDto,
  type PreviewNotificationTemplateResponse,
  TestNotificationSmtpDto,
  type TestNotificationSmtpResponse,
  UpdateNotificationChannelSettingsDto,
  UpdateNotificationTemplateDto,
} from '../../modules/settings/dto/notification-channels.dto';
import {
  DEFAULT_NOTIFICATION_TEMPLATES,
  DEFAULT_TEMPLATE_SAMPLE_VARIABLES,
  findInvalidTemplateVariables,
  renderNotificationTemplate,
} from './notification-template.util';
import { sendSmtpEmail } from './smtp-client';

export interface RuntimeChannelSettings {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  smtpHost: string | null;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string | null;
  smtpPasswordEnc: string | null;
  fromName: string | null;
  fromEmail: string | null;
  replyToEmail: string | null;
}

export interface RuntimeTemplate {
  eventKey: string;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  titleTemplate: string;
  bodyTemplate: string;
  defaultTitleTemplate: string;
  defaultBodyTemplate: string;
  availableVariables: string[];
}

const CHANNEL_CACHE_TTL_MS = 5000;
const TEMPLATE_CACHE_TTL_MS = 5000;
const COMPANY_NAME_CACHE_TTL_MS = 30000;
const SMTP_TIMEOUT_MS = 8000;

function normalizeOptionalString(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function truncateMessage(message: string, max = 300): string {
  const clean = message.replace(/[\r\n]+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

@Injectable()
export class NotificationChannelsService {
  private readonly logger = new Logger(NotificationChannelsService.name);
  private channelCache: { value: RuntimeChannelSettings; expiresAt: number } | null = null;
  private readonly templateCache = new Map<
    string,
    { value: RuntimeTemplate | null; expiresAt: number }
  >();
  private companyNameCache: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
  ) {}

  clearCache(): void {
    this.channelCache = null;
    this.templateCache.clear();
    this.companyNameCache = null;
  }

  private async ensureDefaultChannelSettings(): Promise<NotificationChannelSettings> {
    return this.prisma.notificationChannelSettings.upsert({
      where: { id: 'default' },
      update: {},
      create: { id: 'default' },
    });
  }

  private async ensureDefaultTemplates(): Promise<NotificationTemplate[]> {
    const existing = await this.prisma.notificationTemplate.findMany({
      orderBy: [{ sortOrder: 'asc' }, { eventKey: 'asc' }],
    });
    const existingKeys = new Set(existing.map((item) => item.eventKey));
    const missing = DEFAULT_NOTIFICATION_TEMPLATES.filter(
      (seed) => !existingKeys.has(seed.eventKey),
    );
    if (missing.length > 0) {
      await this.prisma.notificationTemplate.createMany({
        data: missing.map((seed) => ({
          eventKey: seed.eventKey,
          category: seed.category,
          name: seed.name,
          description: seed.description,
          inAppEnabled: true,
          emailEnabled: false,
          titleTemplate: seed.titleTemplate,
          bodyTemplate: seed.bodyTemplate,
          defaultTitleTemplate: seed.titleTemplate,
          defaultBodyTemplate: seed.bodyTemplate,
          availableVariables: seed.availableVariables,
          sortOrder: seed.sortOrder,
        })),
        skipDuplicates: true,
      });
      return this.prisma.notificationTemplate.findMany({
        orderBy: [{ sortOrder: 'asc' }, { eventKey: 'asc' }],
      });
    }
    return existing;
  }

  private serializeChannelSettings(
    record: NotificationChannelSettings,
  ): NotificationChannelSettingsDto {
    const smtpConfigured = Boolean(
      record.smtpHost?.trim() && record.smtpPort && record.fromEmail?.trim(),
    );
    return {
      inAppEnabled: record.inAppEnabled,
      emailEnabled: record.emailEnabled,
      smtpHost: record.smtpHost ?? null,
      smtpPort: record.smtpPort,
      smtpSecure: record.smtpSecure,
      smtpUser: record.smtpUser ?? null,
      hasSmtpPassword: Boolean(record.smtpPasswordEnc),
      smtpConfigured,
      fromName: record.fromName ?? null,
      fromEmail: record.fromEmail ?? null,
      replyToEmail: record.replyToEmail ?? null,
      lastTestedAt: record.lastTestedAt ? record.lastTestedAt.toISOString() : null,
      lastTestSuccess: record.lastTestSuccess ?? null,
      lastTestMessage: record.lastTestMessage ?? null,
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  private serializeTemplate(record: NotificationTemplate): NotificationTemplateDto {
    return {
      id: record.id,
      eventKey: record.eventKey,
      category: record.category,
      name: record.name,
      description: record.description,
      inAppEnabled: record.inAppEnabled,
      emailEnabled: record.emailEnabled,
      titleTemplate: record.titleTemplate,
      bodyTemplate: record.bodyTemplate,
      defaultTitleTemplate: record.defaultTitleTemplate,
      defaultBodyTemplate: record.defaultBodyTemplate,
      availableVariables: record.availableVariables,
      sortOrder: record.sortOrder,
      isCustomized:
        record.titleTemplate !== record.defaultTitleTemplate ||
        record.bodyTemplate !== record.defaultBodyTemplate,
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  private encryptSecret(secret: string): string {
    return this.crypto.encrypt(Buffer.from(secret, 'utf8')).toString('base64');
  }

  private decryptSecret(enc: string | null | undefined): string | null {
    if (!enc) return null;
    return this.crypto.decrypt(Buffer.from(enc, 'base64')).toString('utf8');
  }

  async getSettingsAndTemplates(): Promise<NotificationChannelsSettingsResponse> {
    const [settings, templates] = await Promise.all([
      this.ensureDefaultChannelSettings(),
      this.ensureDefaultTemplates(),
    ]);
    return {
      settings: this.serializeChannelSettings(settings),
      templates: templates.map((item) => this.serializeTemplate(item)),
    };
  }

  async updateChannelSettings(
    dto: UpdateNotificationChannelSettingsDto,
    ctx: AuditContext,
  ): Promise<NotificationChannelSettingsDto> {
    const before = await this.ensureDefaultChannelSettings();

    const nextInAppEnabled = dto.inAppEnabled ?? before.inAppEnabled;
    const nextEmailEnabled = dto.emailEnabled ?? before.emailEnabled;
    const nextSmtpHost =
      dto.smtpHost !== undefined
        ? (normalizeOptionalString(dto.smtpHost) ?? null)
        : before.smtpHost;
    const nextSmtpPort = dto.smtpPort ?? before.smtpPort;
    const nextSmtpSecure = dto.smtpSecure ?? before.smtpSecure;
    const nextSmtpUser =
      dto.smtpUser !== undefined
        ? (normalizeOptionalString(dto.smtpUser) ?? null)
        : before.smtpUser;
    const nextFromName =
      dto.fromName !== undefined
        ? (normalizeOptionalString(dto.fromName) ?? null)
        : before.fromName;
    const nextFromEmail =
      dto.fromEmail !== undefined
        ? (normalizeOptionalString(dto.fromEmail) ?? null)
        : before.fromEmail;
    const nextReplyToEmail =
      dto.replyToEmail !== undefined
        ? (normalizeOptionalString(dto.replyToEmail) ?? null)
        : before.replyToEmail;

    if (nextSmtpHost && /[\s\r\n\0]/.test(nextSmtpHost)) {
      throw new BadRequestException(
        'Địa chỉ máy chủ SMTP không được chứa khoảng trắng hoặc ký tự điều khiển',
      );
    }
    if (!Number.isInteger(nextSmtpPort) || nextSmtpPort < 1 || nextSmtpPort > 65535) {
      throw new BadRequestException('Cổng SMTP phải nằm trong khoảng 1 đến 65535');
    }

    let nextSmtpPasswordEnc = before.smtpPasswordEnc;
    let smtpPasswordChanged = false;
    if (dto.clearSmtpPassword === true) {
      if (before.smtpPasswordEnc !== null) {
        smtpPasswordChanged = true;
      }
      nextSmtpPasswordEnc = null;
    } else if (typeof dto.smtpPassword === 'string' && dto.smtpPassword.length > 0) {
      nextSmtpPasswordEnc = this.encryptSecret(dto.smtpPassword);
      smtpPasswordChanged = true;
    }

    if (nextEmailEnabled && (!nextSmtpHost || !nextFromEmail)) {
      throw new BadRequestException(
        'Vui lòng nhập máy chủ SMTP và email gửi đi trước khi bật kênh Email',
      );
    }

    const updated = await this.prisma.notificationChannelSettings.update({
      where: { id: 'default' },
      data: {
        inAppEnabled: nextInAppEnabled,
        emailEnabled: nextEmailEnabled,
        smtpHost: nextSmtpHost,
        smtpPort: nextSmtpPort,
        smtpSecure: nextSmtpSecure,
        smtpUser: nextSmtpUser,
        smtpPasswordEnc: nextSmtpPasswordEnc,
        fromName: nextFromName,
        fromEmail: nextFromEmail,
        replyToEmail: nextReplyToEmail,
        updatedById: ctx.actorId ?? null,
      },
    });

    this.channelCache = null;

    const beforeSafe = this.serializeChannelSettings(before);
    const afterSafe = this.serializeChannelSettings(updated);
    await this.audit.record({
      action: 'UPDATE',
      entity: 'NotificationChannelSettings',
      entityId: 'default',
      before: beforeSafe,
      after: {
        ...afterSafe,
        smtpPasswordChanged,
      },
      ctx,
    });

    return afterSafe;
  }

  async testSmtp(
    dto: TestNotificationSmtpDto,
    ctx: AuditContext,
  ): Promise<TestNotificationSmtpResponse> {
    const settings = await this.ensureDefaultChannelSettings();
    const smtpHost = settings.smtpHost?.trim();
    const fromEmail = settings.fromEmail?.trim();
    if (!smtpHost || !fromEmail) {
      throw new BadRequestException(
        'Vui lòng nhập máy chủ SMTP và email gửi đi trước khi kiểm thử kết nối',
      );
    }

    const toEmail = dto.toEmail.trim();
    const companyName = await this.getCompanyNameCached();
    const testedAt = new Date();
    let success = false;
    let message = '';

    try {
      const password = this.decryptSecret(settings.smtpPasswordEnc);
      await sendSmtpEmail(
        {
          host: smtpHost,
          port: settings.smtpPort,
          secure: settings.smtpSecure,
          user: settings.smtpUser,
          password,
          timeoutMs: SMTP_TIMEOUT_MS,
        },
        {
          fromEmail,
          fromName: settings.fromName ?? companyName,
          toEmail,
          replyToEmail: settings.replyToEmail,
          subject: `[${companyName}] Kiểm thử cấu hình Email SMTP`,
          text: [
            `Xin chào,`,
            ``,
            `Đây là email kiểm thử kết nối SMTP được gửi từ hệ thống ${companyName}.`,
            `Thời gian kiểm thử: ${testedAt.toISOString()}`,
            `Máy chủ SMTP: ${smtpHost}:${settings.smtpPort}`,
          ].join('\n'),
        },
      );
      success = true;
      message = 'Gửi email kiểm thử thành công.';
    } catch (err) {
      success = false;
      message = truncateMessage(
        err instanceof Error ? err.message : 'Không thể gửi email kiểm thử qua máy chủ SMTP',
      );
      this.logger.warn(`SMTP test failed (${smtpHost}:${settings.smtpPort}): ${message}`);
    }

    await this.prisma.notificationChannelSettings.update({
      where: { id: 'default' },
      data: {
        lastTestedAt: testedAt,
        lastTestSuccess: success,
        lastTestMessage: message,
        updatedById: ctx.actorId ?? null,
      },
    });
    this.channelCache = null;

    await this.audit.record({
      action: 'UPDATE',
      entity: 'NotificationSmtpTest',
      entityId: 'default',
      after: {
        toEmail,
        smtpHost,
        smtpPort: settings.smtpPort,
        smtpSecure: settings.smtpSecure,
        success,
        message,
        testedAt: testedAt.toISOString(),
      },
      ctx,
    });

    return {
      success,
      message,
      testedAt: testedAt.toISOString(),
    };
  }

  async updateTemplate(
    rawEventKey: string,
    dto: UpdateNotificationTemplateDto,
    ctx: AuditContext,
  ): Promise<NotificationTemplateDto> {
    await this.ensureDefaultTemplates();
    const eventKey = rawEventKey.trim().toUpperCase();
    const before = await this.prisma.notificationTemplate.findUnique({
      where: { eventKey },
    });
    if (!before) {
      throw new NotFoundException(`Không tìm thấy mẫu thông báo: ${eventKey}`);
    }

    const nextTitle =
      dto.titleTemplate !== undefined ? dto.titleTemplate.trim() : before.titleTemplate;
    const nextBody = dto.bodyTemplate !== undefined ? dto.bodyTemplate.trim() : before.bodyTemplate;

    if (!nextTitle || nextTitle.length > 250) {
      throw new BadRequestException('Mẫu tiêu đề phải có từ 1 đến 250 ký tự');
    }
    if (!nextBody || nextBody.length > 4000) {
      throw new BadRequestException('Mẫu nội dung phải có từ 1 đến 4000 ký tự');
    }

    const invalidVars = findInvalidTemplateVariables(
      [nextTitle, nextBody],
      before.availableVariables,
    );
    if (invalidVars.length > 0) {
      throw new BadRequestException(
        `Mẫu thông báo chứa biến không hợp lệ: ${invalidVars.map((name) => `{{${name}}}`).join(', ')}`,
      );
    }

    const updated = await this.prisma.notificationTemplate.update({
      where: { eventKey },
      data: {
        inAppEnabled: dto.inAppEnabled ?? before.inAppEnabled,
        emailEnabled: dto.emailEnabled ?? before.emailEnabled,
        titleTemplate: nextTitle,
        bodyTemplate: nextBody,
        updatedById: ctx.actorId ?? null,
      },
    });

    this.templateCache.delete(eventKey);

    await this.audit.record({
      action: 'UPDATE',
      entity: 'NotificationTemplate',
      entityId: eventKey,
      before: {
        eventKey,
        inAppEnabled: before.inAppEnabled,
        emailEnabled: before.emailEnabled,
        titleTemplate: before.titleTemplate,
        bodyTemplate: before.bodyTemplate,
      },
      after: {
        eventKey,
        inAppEnabled: updated.inAppEnabled,
        emailEnabled: updated.emailEnabled,
        titleTemplate: updated.titleTemplate,
        bodyTemplate: updated.bodyTemplate,
      },
      ctx,
    });

    return this.serializeTemplate(updated);
  }

  async resetTemplate(rawEventKey: string, ctx: AuditContext): Promise<NotificationTemplateDto> {
    await this.ensureDefaultTemplates();
    const eventKey = rawEventKey.trim().toUpperCase();
    const before = await this.prisma.notificationTemplate.findUnique({
      where: { eventKey },
    });
    if (!before) {
      throw new NotFoundException(`Không tìm thấy mẫu thông báo: ${eventKey}`);
    }

    const updated = await this.prisma.notificationTemplate.update({
      where: { eventKey },
      data: {
        inAppEnabled: true,
        emailEnabled: false,
        titleTemplate: before.defaultTitleTemplate,
        bodyTemplate: before.defaultBodyTemplate,
        updatedById: ctx.actorId ?? null,
      },
    });

    this.templateCache.delete(eventKey);

    await this.audit.record({
      action: 'UPDATE',
      entity: 'NotificationTemplate',
      entityId: eventKey,
      before: {
        eventKey,
        inAppEnabled: before.inAppEnabled,
        emailEnabled: before.emailEnabled,
        titleTemplate: before.titleTemplate,
        bodyTemplate: before.bodyTemplate,
      },
      after: {
        eventKey,
        inAppEnabled: updated.inAppEnabled,
        emailEnabled: updated.emailEnabled,
        titleTemplate: updated.titleTemplate,
        bodyTemplate: updated.bodyTemplate,
        resetToDefault: true,
      },
      ctx,
    });

    return this.serializeTemplate(updated);
  }

  async previewTemplate(
    dto: PreviewNotificationTemplateDto,
  ): Promise<PreviewNotificationTemplateResponse> {
    const companyName = await this.getCompanyNameCached();
    const variables: Record<string, string> = {
      ...DEFAULT_TEMPLATE_SAMPLE_VARIABLES,
      companyName,
    };

    if (dto.sampleVariables && typeof dto.sampleVariables === 'object') {
      for (const [key, value] of Object.entries(dto.sampleVariables)) {
        if (typeof value === 'string' || typeof value === 'number') {
          variables[key] = String(value);
        }
      }
    }

    const titleResult = renderNotificationTemplate(dto.titleTemplate ?? '', variables);
    const bodyResult = renderNotificationTemplate(dto.bodyTemplate ?? '', variables);
    const variablesUsed = Array.from(
      new Set([...titleResult.variablesUsed, ...bodyResult.variablesUsed]),
    );

    return {
      renderedTitle: titleResult.rendered,
      renderedBody: bodyResult.rendered,
      variablesUsed,
    };
  }

  async getCompanyNameCached(): Promise<string> {
    const now = Date.now();
    if (this.companyNameCache && this.companyNameCache.expiresAt > now) {
      return this.companyNameCache.value;
    }
    try {
      const company = await this.prisma.companySetting?.findUnique?.({
        where: { id: 'default' },
        select: { companyName: true },
      });
      const name = company?.companyName?.trim() || 'Nexus ECM';
      this.companyNameCache = { value: name, expiresAt: now + COMPANY_NAME_CACHE_TTL_MS };
      return name;
    } catch {
      return 'Nexus ECM';
    }
  }

  async getRuntimeChannelSettings(): Promise<RuntimeChannelSettings> {
    const now = Date.now();
    if (this.channelCache && this.channelCache.expiresAt > now) {
      return this.channelCache.value;
    }
    try {
      const record = await this.prisma.notificationChannelSettings?.findUnique?.({
        where: { id: 'default' },
      });
      const value: RuntimeChannelSettings = record
        ? {
            inAppEnabled: record.inAppEnabled,
            emailEnabled: record.emailEnabled,
            smtpHost: record.smtpHost,
            smtpPort: record.smtpPort,
            smtpSecure: record.smtpSecure,
            smtpUser: record.smtpUser,
            smtpPasswordEnc: record.smtpPasswordEnc,
            fromName: record.fromName,
            fromEmail: record.fromEmail,
            replyToEmail: record.replyToEmail,
          }
        : {
            inAppEnabled: true,
            emailEnabled: false,
            smtpHost: null,
            smtpPort: 587,
            smtpSecure: false,
            smtpUser: null,
            smtpPasswordEnc: null,
            fromName: null,
            fromEmail: null,
            replyToEmail: null,
          };
      this.channelCache = { value, expiresAt: now + CHANNEL_CACHE_TTL_MS };
      return value;
    } catch {
      return {
        inAppEnabled: true,
        emailEnabled: false,
        smtpHost: null,
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: null,
        smtpPasswordEnc: null,
        fromName: null,
        fromEmail: null,
        replyToEmail: null,
      };
    }
  }

  async getRuntimeTemplate(eventKey: string): Promise<RuntimeTemplate | null> {
    const normalized = eventKey.trim().toUpperCase();
    const now = Date.now();
    const cached = this.templateCache.get(normalized);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }
    try {
      const record = await this.prisma.notificationTemplate?.findUnique?.({
        where: { eventKey: normalized },
      });
      const value: RuntimeTemplate | null = record
        ? {
            eventKey: record.eventKey,
            inAppEnabled: record.inAppEnabled,
            emailEnabled: record.emailEnabled,
            titleTemplate: record.titleTemplate,
            bodyTemplate: record.bodyTemplate,
            defaultTitleTemplate: record.defaultTitleTemplate,
            defaultBodyTemplate: record.defaultBodyTemplate,
            availableVariables: record.availableVariables,
          }
        : null;
      this.templateCache.set(normalized, {
        value,
        expiresAt: now + TEMPLATE_CACHE_TTL_MS,
      });
      return value;
    } catch {
      return null;
    }
  }

  async sendRuntimeEmail(params: {
    toEmail: string;
    subject: string;
    text: string;
  }): Promise<boolean> {
    const settings = await this.getRuntimeChannelSettings();
    const smtpHost = settings.smtpHost?.trim();
    const fromEmail = settings.fromEmail?.trim();
    if (!settings.emailEnabled || !smtpHost || !fromEmail) {
      return false;
    }
    const companyName = await this.getCompanyNameCached();
    const password = this.decryptSecret(settings.smtpPasswordEnc);
    await sendSmtpEmail(
      {
        host: smtpHost,
        port: settings.smtpPort,
        secure: settings.smtpSecure,
        user: settings.smtpUser,
        password,
        timeoutMs: SMTP_TIMEOUT_MS,
      },
      {
        fromEmail,
        fromName: settings.fromName ?? companyName,
        toEmail: params.toEmail,
        replyToEmail: settings.replyToEmail,
        subject: params.subject,
        text: params.text,
      },
    );
    return true;
  }
}
