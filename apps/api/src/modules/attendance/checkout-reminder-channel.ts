import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@nexus/database';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { NotificationService } from '../../core/notification/notification.service';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { PrismaService } from '../../core/prisma/prisma.service';
import type { CheckoutReminderStageValue } from './attendance-status.util';

export const CHECKOUT_REMINDER_EXTRA_CHANNELS = Symbol('CHECKOUT_REMINDER_EXTRA_CHANNELS');

export interface CheckoutReminderPayload {
  attendanceId: string;
  attendanceSessionId: string;
  employeeId: string;
  userId: string;
  employeeName: string;
  employeePhone?: string | null;
  workDate: string; // YYYY-MM-DD
  shiftSequence: number;
  shiftName: string | null;
  shiftStartTime: string;
  shiftEndTime: string;
  shiftEndAt: Date;
  stage: CheckoutReminderStageValue;
  title: string;
  body: string;
  actionUrl: string;
}

export interface CheckoutReminderSendResult {
  delivered: boolean;
  channel: string;
  skippedReason?: string;
  externalMessageId?: string;
}

/**
 * Channel adapter port for checkout reminders.
 * New channels (e.g. Zalo OA / ZNS, Email, SMS) can implement this interface
 * and register via `CHECKOUT_REMINDER_EXTRA_CHANNELS` without modifying the
 * reminder scheduler or business rules.
 */
export interface CheckoutReminderChannelAdapter {
  readonly channelKey: string;
  isEnabled(): Promise<boolean> | boolean;
  send(payload: CheckoutReminderPayload): Promise<CheckoutReminderSendResult>;
}

export interface CheckoutReminderDispatchOutcome {
  channel: string;
  status: 'sent' | 'duplicate' | 'skipped' | 'failed';
  externalMessageId?: string;
  reason?: string;
}

export function reminderDispatchKey(
  attendanceSessionId: string,
  stage: CheckoutReminderStageValue,
  channel: string,
): string {
  return `${attendanceSessionId}:${stage}:${channel}`;
}

function isUniqueConstraintError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    return true;
  }
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

/** Default active channel: in-app notification bell (+ Web Push via NotificationService). */
@Injectable()
export class InAppCheckoutReminderChannel implements CheckoutReminderChannelAdapter {
  readonly channelKey = 'in-app';

  constructor(private readonly notifications: NotificationService) {}

  isEnabled(): boolean {
    return true;
  }

  async send(payload: CheckoutReminderPayload): Promise<CheckoutReminderSendResult> {
    await this.notifications.notifyUser(payload.userId, {
      type: 'ATTENDANCE_CHECKOUT_REMINDER',
      title: payload.title,
      body: payload.body,
      data: {
        actionUrl: payload.actionUrl,
        link: payload.actionUrl,
        attendanceId: payload.attendanceId,
        attendanceSessionId: payload.attendanceSessionId,
        workDate: payload.workDate,
        shiftSequence: payload.shiftSequence,
        shiftStartTime: payload.shiftStartTime,
        shiftEndTime: payload.shiftEndTime,
        stage: payload.stage,
      },
    });
    return {
      delivered: true,
      channel: this.channelKey,
    };
  }
}

/**
 * Multi-channel checkout reminder dispatcher with per-(session, stage, channel)
 * durable DB idempotency.
 */
@Injectable()
export class CheckoutReminderDispatcher {
  private readonly logger = new Logger(CheckoutReminderDispatcher.name);
  private readonly channels = new Map<string, CheckoutReminderChannelAdapter>();

  constructor(
    private readonly prisma: PrismaService,
    inAppChannel: InAppCheckoutReminderChannel,
    @Optional()
    @Inject(CHECKOUT_REMINDER_EXTRA_CHANNELS)
    extraChannels?: CheckoutReminderChannelAdapter[],
  ) {
    this.registerChannel(inAppChannel);
    for (const channel of extraChannels ?? []) {
      this.registerChannel(channel);
    }
  }

  registerChannel(adapter: CheckoutReminderChannelAdapter): void {
    const key = adapter.channelKey.trim().toLowerCase();
    if (!key) return;
    this.channels.set(key, adapter);
  }

  listChannels(): CheckoutReminderChannelAdapter[] {
    return [...this.channels.values()];
  }

  async dispatch(
    payload: CheckoutReminderPayload,
    preloadedSentKeys?: Set<string>,
  ): Promise<CheckoutReminderDispatchOutcome[]> {
    const outcomes: CheckoutReminderDispatchOutcome[] = [];
    const workDateDb = new Date(`${payload.workDate}T00:00:00.000Z`);

    for (const adapter of this.channels.values()) {
      const channel = adapter.channelKey;
      const key = reminderDispatchKey(payload.attendanceSessionId, payload.stage, channel);

      let enabled = false;
      try {
        enabled = Boolean(await adapter.isEnabled());
      } catch (err) {
        this.logger.warn(
          `Checkout reminder channel "${channel}" availability check failed: ${(err as Error).message}`,
        );
        outcomes.push({ channel, status: 'skipped', reason: 'availability_error' });
        continue;
      }
      if (!enabled) {
        outcomes.push({ channel, status: 'skipped', reason: 'disabled' });
        continue;
      }

      if (preloadedSentKeys?.has(key)) {
        outcomes.push({ channel, status: 'duplicate' });
        continue;
      }

      let claimedId: string | null = null;
      try {
        const created = await this.prisma.attendanceCheckoutReminderDispatch.create({
          data: {
            attendanceSessionId: payload.attendanceSessionId,
            attendanceId: payload.attendanceId,
            employeeId: payload.employeeId,
            workDate: workDateDb,
            shiftSequence: payload.shiftSequence,
            stage: payload.stage,
            channel,
            shiftEndAt: payload.shiftEndAt,
            metadata: {
              shiftStartTime: payload.shiftStartTime,
              shiftEndTime: payload.shiftEndTime,
              shiftName: payload.shiftName,
            },
          },
          select: { id: true },
        });
        claimedId = created.id;
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          preloadedSentKeys?.add(key);
          outcomes.push({ channel, status: 'duplicate' });
          continue;
        }
        this.logger.warn(
          `Could not claim checkout reminder dispatch (${key}): ${(err as Error).message}`,
        );
        outcomes.push({ channel, status: 'failed', reason: (err as Error).message });
        continue;
      }

      try {
        const sendResult = await adapter.send(payload);
        if (!sendResult.delivered) {
          if (claimedId) {
            await this.releaseClaimSafely(claimedId);
          }
          outcomes.push({
            channel,
            status: 'skipped',
            reason: sendResult.skippedReason ?? 'not_delivered',
          });
          continue;
        }
        preloadedSentKeys?.add(key);
        outcomes.push({
          channel,
          status: 'sent',
          externalMessageId: sendResult.externalMessageId,
        });
      } catch (err) {
        if (claimedId) {
          await this.releaseClaimSafely(claimedId);
        }
        this.logger.warn(
          `Checkout reminder send failed on channel "${channel}" for session ${payload.attendanceSessionId}: ${(err as Error).message}`,
        );
        outcomes.push({ channel, status: 'failed', reason: (err as Error).message });
      }
    }

    return outcomes;
  }

  private async releaseClaimSafely(id: string): Promise<void> {
    try {
      await this.prisma.attendanceCheckoutReminderDispatch.delete({ where: { id } });
    } catch {
      // Best-effort rollback so a transient delivery error can be retried next cycle.
    }
  }
}
