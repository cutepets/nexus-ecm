import { Injectable, Logger, Optional } from '@nestjs/common';
import type { NotificationEventKey } from '../../modules/settings/dto/notification-channels.dto';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { PrismaService } from '../prisma/prisma.service';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import {
  NotificationChannelsService,
  type RuntimeChannelSettings,
  type RuntimeTemplate,
} from './notification-channels.service';
import { renderNotificationTemplate } from './notification-template.util';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { FcmPushService } from './fcm-push.service';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { WebPushService } from './web-push.service';

export interface NotifyInput {
  type: string;
  title: string;
  body?: string;
  data?: Record<string, unknown>;
  eventKey?: NotificationEventKey | string;
  templateVars?: Record<string, string | number | null | undefined>;
  /**
   * When true, keep the caller's exact `title`/`body` while the DB template is
   * still untouched at its default text; switch to rendered DB template once an
   * administrator customizes it.
   */
  preserveCallerWhenDefault?: boolean;
  /**
   * When true, skip automatic FCM fan-out (used when a dedicated Channel Adapter
   * such as `FcmCheckoutReminderChannel` owns FCM delivery with its own idempotency).
   */
  skipFcm?: boolean;
}

export interface NotifyTemplatedInput {
  type: string;
  eventKey: NotificationEventKey | string;
  templateVars?: Record<string, string | number | null | undefined>;
  fallbackTitle: string;
  fallbackBody?: string;
  data?: Record<string, unknown>;
  preserveCallerWhenDefault?: boolean;
  skipFcm?: boolean;
}

const SAFE_DEFAULT_CHANNELS: RuntimeChannelSettings = {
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

/**
 * Multi-channel notification dispatcher (In-App + optional non-blocking Email).
 * Safe defaults (inAppEnabled=true, emailEnabled=false) preserve legacy behavior
 * 100%, and any channel/SMTP failure is swallowed so business flows never break.
 */
@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly channels?: NotificationChannelsService,
    @Optional() private readonly webPush?: WebPushService,
    @Optional() private readonly fcmPush?: FcmPushService,
  ) {}

  private async resolveChannelSettings(): Promise<RuntimeChannelSettings> {
    if (this.channels) {
      return this.channels.getRuntimeChannelSettings();
    }
    try {
      const record = await this.prisma.notificationChannelSettings?.findUnique?.({
        where: { id: 'default' },
      });
      if (!record) return SAFE_DEFAULT_CHANNELS;
      return {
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
      };
    } catch {
      return SAFE_DEFAULT_CHANNELS;
    }
  }

  private async resolveTemplate(eventKey?: string): Promise<RuntimeTemplate | null> {
    if (!eventKey) return null;
    if (this.channels) {
      return this.channels.getRuntimeTemplate(eventKey);
    }
    try {
      const record = await this.prisma.notificationTemplate?.findUnique?.({
        where: { eventKey: eventKey.trim().toUpperCase() },
      });
      if (!record) return null;
      return {
        eventKey: record.eventKey,
        inAppEnabled: record.inAppEnabled,
        emailEnabled: record.emailEnabled,
        titleTemplate: record.titleTemplate,
        bodyTemplate: record.bodyTemplate,
        defaultTitleTemplate: record.defaultTitleTemplate,
        defaultBodyTemplate: record.defaultBodyTemplate,
        availableVariables: record.availableVariables,
      };
    } catch {
      return null;
    }
  }

  private async dispatchEmailSafely(userId: string, subject: string, text: string): Promise<void> {
    try {
      if (!this.channels) return;
      const user = await this.prisma.user?.findUnique?.({
        where: { id: userId },
        select: { email: true, isActive: true },
      });
      if (!user?.email || user.isActive === false) return;
      await this.channels.sendRuntimeEmail({
        toEmail: user.email,
        subject,
        text,
      });
    } catch (err) {
      this.logger.warn(`Email notification failed for user ${userId}: ${(err as Error).message}`);
    }
  }

  async notifyTemplated(userId: string, input: NotifyTemplatedInput) {
    return this.notifyUser(userId, {
      type: input.type,
      title: input.fallbackTitle,
      body: input.fallbackBody,
      data: input.data,
      eventKey: input.eventKey,
      templateVars: input.templateVars,
      preserveCallerWhenDefault: input.preserveCallerWhenDefault,
    });
  }

  async notifyUser(userId: string, input: NotifyInput) {
    try {
      const [channelSettings, template] = await Promise.all([
        this.resolveChannelSettings(),
        this.resolveTemplate(input.eventKey),
      ]);

      const allowInApp = channelSettings.inAppEnabled && (template ? template.inAppEnabled : true);
      const allowEmail = channelSettings.emailEnabled && Boolean(template?.emailEnabled);

      let resolvedTitle = input.title;
      let resolvedBody = input.body;

      if (template) {
        const isCustomized =
          template.titleTemplate !== template.defaultTitleTemplate ||
          template.bodyTemplate !== template.defaultBodyTemplate;

        if (!input.preserveCallerWhenDefault || isCustomized) {
          const companyName = this.channels
            ? await this.channels.getCompanyNameCached()
            : 'Nexus ECM';
          const vars: Record<string, string | number | null | undefined> = {
            companyName,
            ...(input.templateVars ?? {}),
          };
          const renderedTitle = renderNotificationTemplate(
            template.titleTemplate,
            vars,
          ).rendered.trim();
          const renderedBody = renderNotificationTemplate(
            template.bodyTemplate,
            vars,
          ).rendered.trim();
          resolvedTitle = renderedTitle || input.title;
          resolvedBody = renderedBody || input.body;
        }
      }

      if (allowInApp) {
        await this.prisma.notification.create({
          data: {
            userId,
            type: input.type,
            title: resolvedTitle,
            body: resolvedBody,
            data: (input.data as object) ?? undefined,
          },
        });
        this.webPush?.enqueueSendToUsers([userId], {
          type: input.type,
          eventKey: input.eventKey,
          title: resolvedTitle,
          body: resolvedBody,
          data: input.data,
        });
        if (!input.skipFcm && input.type !== 'ATTENDANCE_CHECKOUT_REMINDER') {
          this.fcmPush?.enqueueSendToUsers([userId], {
            type: input.type,
            eventKey: input.eventKey,
            title: resolvedTitle,
            body: resolvedBody,
            data: input.data,
          });
        }
      }

      if (allowEmail) {
        void this.dispatchEmailSafely(userId, resolvedTitle, resolvedBody ?? '');
      }
    } catch (err) {
      this.logger.warn(`Notification failed for user ${userId}: ${(err as Error).message}`);
    }
  }

  /** Resolve an employee's linked user account and notify them (no-op if unlinked). */
  async notifyEmployee(employeeId: string, input: NotifyInput) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { userId: true },
    });
    if (employee?.userId) await this.notifyUser(employee.userId, input);
  }

  /** Notify every user holding a given role (e.g. all HR). */
  async notifyRole(roleName: string, input: NotifyInput) {
    const users = await this.prisma.user.findMany({
      where: { roles: { some: { role: { code: roleName.toLowerCase() } } }, isActive: true },
      select: { id: true },
    });
    await Promise.all(users.map((u) => this.notifyUser(u.id, input)));
  }

  /** Notify active admins and users whose roles grant a review permission. */
  async notifyPermission(permissionKey: string, input: NotifyInput, excludeUserId?: string) {
    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        roles: {
          some: {
            role: {
              OR: [
                { code: 'admin' },
                { permissions: { some: { permission: { key: permissionKey } } } },
              ],
            },
          },
        },
      },
      select: { id: true },
    });
    await Promise.all(
      users.filter(({ id }) => id !== excludeUserId).map(({ id }) => this.notifyUser(id, input)),
    );
  }
}
