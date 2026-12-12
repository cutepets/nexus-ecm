import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
} from '@nestjs/common';
import webpush from 'web-push';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { PrismaService } from '../prisma/prisma.service';
import { buildWebPushPayload, type WebPushNotificationInput } from './web-push.payload.util';

export interface SubscribeWebPushInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
}

export interface WebPushSender {
  setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
  sendNotification(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload?: string | Buffer | null,
    options?: { TTL?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high' },
  ): Promise<unknown>;
}

export const WEB_PUSH_OPTIONS = Symbol('WEB_PUSH_OPTIONS');

export interface WebPushServiceOptions {
  sender?: WebPushSender;
  env?: NodeJS.ProcessEnv;
  retryDelayMs?: number;
}

interface PushJob {
  userIds: string[];
  input: WebPushNotificationInput;
}

const DEFAULT_VAPID_SUBJECT = 'mailto:admin@petshophanoi.com';
const MAX_QUEUE_SIZE = 500;
const SEND_CONCURRENCY = 8;
const RETRY_DELAY_MS = 1500;
const PUSH_TTL_SECONDS = 86_400;

function isValidVapidSubject(subject: string): boolean {
  return subject.startsWith('mailto:') || subject.startsWith('https://');
}

function extractStatusCode(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const candidate = (error as { statusCode?: unknown }).statusCode;
  return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null;
}

function isRetryablePushError(error: unknown): boolean {
  const statusCode = extractStatusCode(error);
  if (statusCode === null) return true; // network timeout / DNS / ECONNRESET
  return statusCode === 429 || statusCode >= 500;
}

@Injectable()
export class WebPushService implements OnModuleDestroy {
  private readonly logger = new Logger(WebPushService.name);
  private readonly sender: WebPushSender;
  private readonly env: NodeJS.ProcessEnv;
  private readonly retryDelayMs: number;
  private readonly publicKey: string | null;
  private readonly configured: boolean;
  private readonly queue: PushJob[] = [];
  private readonly retryTimers = new Set<ReturnType<typeof setTimeout>>();
  private draining = false;
  private destroyed = false;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(WEB_PUSH_OPTIONS) options?: WebPushServiceOptions,
  ) {
    this.sender = options?.sender ?? webpush;
    this.env = options?.env ?? process.env;
    this.retryDelayMs = options?.retryDelayMs ?? RETRY_DELAY_MS;
    const rawPublicKey = this.env.VAPID_PUBLIC_KEY?.trim() || '';
    const rawPrivateKey = this.env.VAPID_PRIVATE_KEY?.trim() || '';
    const rawSubject = this.env.VAPID_SUBJECT?.trim() || DEFAULT_VAPID_SUBJECT;

    if (!rawPublicKey || !rawPrivateKey) {
      this.publicKey = null;
      this.configured = false;
      this.logger.log('Web Push disabled: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not configured.');
      return;
    }

    if (!isValidVapidSubject(rawSubject)) {
      this.publicKey = null;
      this.configured = false;
      this.logger.warn(
        'Web Push disabled: VAPID_SUBJECT must start with "mailto:" or "https://" (required by RFC 8292 & Apple Web Push).',
      );
      return;
    }

    try {
      this.sender.setVapidDetails(rawSubject, rawPublicKey, rawPrivateKey);
      this.publicKey = rawPublicKey;
      this.configured = true;
    } catch (err) {
      this.publicKey = null;
      this.configured = false;
      this.logger.warn(
        `Web Push disabled: invalid VAPID configuration (${(err as Error).message}).`,
      );
    }
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    this.queue.length = 0;
    for (const timer of this.retryTimers) {
      clearTimeout(timer);
    }
    this.retryTimers.clear();
  }

  isConfigured(): boolean {
    return this.configured;
  }

  getPublicKey(): { enabled: boolean; publicKey: string | null } {
    return {
      enabled: this.configured,
      publicKey: this.publicKey,
    };
  }

  async subscribe(userId: string, input: SubscribeWebPushInput) {
    const endpoint = input.endpoint.trim();
    const p256dh = input.p256dh.trim();
    const auth = input.auth.trim();
    const userAgent = input.userAgent?.trim().slice(0, 512) || null;

    if (!endpoint.startsWith('https://')) {
      throw new BadRequestException('Endpoint đẩy thông báo phải sử dụng giao thức HTTPS.');
    }

    const now = new Date();
    const record = await this.prisma.pushSubscription.upsert({
      where: { endpoint },
      create: {
        userId,
        endpoint,
        p256dh,
        auth,
        userAgent,
        lastSeenAt: now,
        disabledAt: null,
      },
      update: {
        userId,
        p256dh,
        auth,
        userAgent,
        lastSeenAt: now,
        disabledAt: null,
      },
      select: { id: true, endpoint: true, lastSeenAt: true },
    });

    return {
      subscribed: true,
      id: record.id,
    };
  }

  async unsubscribe(userId: string, rawEndpoint: string) {
    const endpoint = rawEndpoint.trim();
    if (!endpoint) {
      throw new BadRequestException('Thiếu endpoint cần hủy đăng ký.');
    }

    const result = await this.prisma.pushSubscription.deleteMany({
      where: {
        userId,
        endpoint,
      },
    });

    return {
      unsubscribed: true,
      deletedCount: result.count,
    };
  }

  /**
   * Non-blocking enqueue so creating/broadcasting notifications never waits
   * on Apple/Google/Mozilla push gateways.
   */
  enqueueSendToUsers(userIds: string[], input: WebPushNotificationInput): void {
    if (!this.configured || this.destroyed) return;
    const uniqueUserIds = Array.from(new Set(userIds.filter((id) => Boolean(id?.trim()))));
    if (uniqueUserIds.length === 0) return;

    if (this.queue.length >= MAX_QUEUE_SIZE) {
      this.logger.warn('Web Push queue full; dropping oldest queued notification batch.');
      this.queue.shift();
    }

    this.queue.push({ userIds: uniqueUserIds, input });
    if (!this.draining) {
      this.draining = true;
      setImmediate(() => {
        void this.drainQueue();
      });
    }
  }

  private async drainQueue(): Promise<void> {
    try {
      while (!this.destroyed && this.queue.length > 0) {
        const job = this.queue.shift();
        if (!job) continue;
        await this.sendToUsersNow(job.userIds, job.input);
      }
    } finally {
      this.draining = false;
      if (!this.destroyed && this.queue.length > 0) {
        this.draining = true;
        setImmediate(() => {
          void this.drainQueue();
        });
      }
    }
  }

  async sendToUsersNow(
    userIds: string[],
    input: WebPushNotificationInput,
  ): Promise<{
    sent: number;
    removed: number;
    failed: number;
  }> {
    if (!this.configured || this.destroyed) {
      return { sent: 0, removed: 0, failed: 0 };
    }

    const uniqueUserIds = Array.from(new Set(userIds.filter((id) => Boolean(id?.trim()))));
    if (uniqueUserIds.length === 0) {
      return { sent: 0, removed: 0, failed: 0 };
    }

    try {
      const subscriptions = await this.prisma.pushSubscription?.findMany?.({
        where: {
          userId: { in: uniqueUserIds },
          disabledAt: null,
        },
        select: {
          id: true,
          userId: true,
          endpoint: true,
          p256dh: true,
          auth: true,
        },
      });

      if (!subscriptions || subscriptions.length === 0) {
        return { sent: 0, removed: 0, failed: 0 };
      }

      const unreadByUser = await this.loadUnreadCounts(
        Array.from(new Set(subscriptions.map((sub) => sub.userId))),
      );

      const webUrl = this.env.WEB_URL;
      let sent = 0;
      let removed = 0;
      let failed = 0;
      const deliveredIds: string[] = [];

      for (let i = 0; i < subscriptions.length; i += SEND_CONCURRENCY) {
        const batch = subscriptions.slice(i, i + SEND_CONCURRENCY);
        const results = await Promise.all(
          batch.map(async (sub) => {
            const payload = JSON.stringify(
              buildWebPushPayload(input, {
                webUrl,
                unreadCount: unreadByUser.get(sub.userId),
              }),
            );
            return this.deliverWithRetry(sub, payload, 1);
          }),
        );

        for (let idx = 0; idx < results.length; idx++) {
          const outcome = results[idx];
          if (outcome === 'sent') {
            sent += 1;
            deliveredIds.push(batch[idx].id);
          } else if (outcome === 'removed') {
            removed += 1;
          } else {
            failed += 1;
          }
        }
      }

      if (deliveredIds.length > 0) {
        await Promise.resolve(
          this.prisma.pushSubscription?.updateMany?.({
            where: { id: { in: deliveredIds } },
            data: { lastSeenAt: new Date() },
          }),
        ).catch(() => undefined);
      }

      return { sent, removed, failed };
    } catch (err) {
      this.logger.warn(`Web Push dispatch failed: ${(err as Error).message}`);
      return { sent: 0, removed: 0, failed: 1 };
    }
  }

  private async loadUnreadCounts(userIds: string[]): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (userIds.length === 0) return map;
    try {
      const grouped = await this.prisma.notification?.groupBy?.({
        by: ['userId'],
        where: { userId: { in: userIds }, isRead: false },
        _count: { _all: true },
      });
      if (Array.isArray(grouped)) {
        for (const row of grouped) {
          map.set(row.userId, row._count._all);
        }
      }
    } catch {
      // Optional badge count; never block push delivery.
    }
    return map;
  }

  private wait(ms: number): Promise<void> {
    if (this.destroyed || ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.retryTimers.delete(timer);
        resolve();
      }, ms);
      this.retryTimers.add(timer);
    });
  }

  private async deliverWithRetry(
    sub: { id: string; endpoint: string; p256dh: string; auth: string },
    payload: string,
    maxRetries: number,
  ): Promise<'sent' | 'removed' | 'failed'> {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (this.destroyed) return 'failed';
      try {
        await this.sender.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload,
          { TTL: PUSH_TTL_SECONDS, urgency: 'normal' },
        );
        return 'sent';
      } catch (err) {
        const statusCode = extractStatusCode(err);
        if (statusCode === 404 || statusCode === 410) {
          await Promise.resolve(
            this.prisma.pushSubscription?.deleteMany?.({ where: { id: sub.id } }),
          ).catch(() => undefined);
          return 'removed';
        }
        if (attempt < maxRetries && isRetryablePushError(err)) {
          await this.wait(this.retryDelayMs);
          continue;
        }
        this.logger.warn(
          `Web Push failed for subscription ${sub.id} (status=${statusCode ?? 'network'}): ${(err as Error).message}`,
        );
        return 'failed';
      }
    }
    return 'failed';
  }
}
