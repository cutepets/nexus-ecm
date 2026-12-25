import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { PrismaService } from '../../core/prisma/prisma.service';
import { fingerprintOf } from './error-fingerprint.util';
import { maskStack, maskText } from './error-mask.util';
import { API_RELEASE, decodedHeader, type ErrorRequest, header } from './request-context';

export type ErrorSource = 'web' | 'api' | 'worker' | 'external';

export interface ErrorRecord {
  source: ErrorSource;
  level: 'error' | 'warn';
  errorCode: string;
  message: string;
  location: string;
  errorName?: string;
  stack?: string;
  method?: string;
  path?: string;
  httpStatus?: number;
  durationMs?: number;
  input?: string;
  jobName?: string;
  requestId?: string;
  webRelease?: string;
  screen?: string;
  action?: string;
  steps?: string[];
  /** Giờ lỗi thật khi báo cáo gửi trễ; bỏ trống là lúc ghi. */
  occurredAt?: Date;
}

export const RETENTION_DAYS = 30;
export const MAX_EVENTS_PER_GROUP = 20;
const MAX_RECORDS_PER_MINUTE = 200;

/** Ghi log hỏng thì bỏ qua: không được làm hỏng nghiệp vụ, không tự ghi lại chính nó. */
@Injectable()
export class ErrorLogService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private windowStart = 0;
  private windowCount = 0;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.purgeExpired(), 3_600_000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async purgeExpired(now = new Date()): Promise<void> {
    try {
      const cutoff = new Date(now.getTime() - RETENTION_DAYS * 86_400_000);
      await this.prisma.errorGroup.deleteMany({ where: { lastSeenAt: { lt: cutoff } } });
      await this.prisma.errorEvent.deleteMany({ where: { occurredAt: { lt: cutoff } } });
    } catch (error) {
      this.fail(error);
    }
  }

  async record(record: ErrorRecord, req?: ErrorRequest): Promise<void> {
    const now = new Date();
    if (now.getTime() - this.windowStart > 60_000) {
      this.windowStart = now.getTime();
      this.windowCount = 0;
    }
    if (++this.windowCount > MAX_RECORDS_PER_MINUTE) return;

    try {
      const message = maskText(record.message, 1000) || record.errorCode;
      const location = maskText(record.location, 300);
      const fingerprint = fingerprintOf({ ...record, message, location });
      const userId = req?.user?.id;
      const occurredAt = record.occurredAt ?? now;

      // Lỗi đã xử lý mà xảy ra lại thì tự mở lại, gắn "Tái phát".
      await this.prisma.errorGroup.updateMany({
        where: { fingerprint, resolvedAt: { lt: occurredAt } },
        data: {
          resolvedAt: null,
          resolvedById: null,
          resolvedByName: null,
          resolutionNote: null,
          recurred: true,
        },
      });
      const group = await this.prisma.errorGroup.upsert({
        where: { fingerprint },
        create: {
          fingerprint,
          source: record.source,
          level: record.level,
          errorCode: record.errorCode,
          message,
          location,
          userIds: userId ? [userId] : [],
          firstSeenAt: occurredAt,
          lastSeenAt: occurredAt,
        },
        // Nhóm mở bằng cảnh báo mà sau đó có lỗi thật thì nâng lên lỗi.
        update: {
          count: { increment: 1 },
          message,
          ...(record.level === 'error' && { level: record.level }),
        },
        select: { id: true },
      });
      // Báo cáo gửi trễ không được kéo lùi lần gặp cuối.
      await this.prisma.errorGroup.updateMany({
        where: { id: group.id, lastSeenAt: { lt: occurredAt } },
        data: { lastSeenAt: occurredAt },
      });
      if (userId) {
        await this.prisma.errorGroup.updateMany({
          where: { id: group.id, NOT: { userIds: { has: userId } } },
          data: { userIds: { push: userId } },
        });
      }

      await this.prisma.errorEvent.create({
        data: {
          groupId: group.id,
          occurredAt,
          requestId: record.requestId ?? req?.requestId,
          jobName: record.jobName,
          apiRelease: API_RELEASE,
          ...(await this.actor(req)),
          webRelease: record.webRelease,
          screen: record.screen && maskText(record.screen, 200),
          action: record.action && maskText(record.action, 80),
          steps: (record.steps ?? []).slice(-10).map((step) => maskText(step, 200)),
          method: record.method,
          path: record.path,
          httpStatus: record.httpStatus,
          durationMs: record.durationMs,
          errorName: record.errorName,
          message,
          stack: maskStack(record.stack),
          input: record.input,
        },
      });

      const extra = await this.prisma.errorEvent.findMany({
        where: { groupId: group.id },
        orderBy: { occurredAt: 'desc' },
        skip: MAX_EVENTS_PER_GROUP,
        select: { id: true },
      });
      if (extra.length > 0) {
        await this.prisma.errorEvent.deleteMany({
          where: { id: { in: extra.map((event) => event.id) } },
        });
      }
    } catch (error) {
      this.fail(error);
    }
  }

  /** Ngữ cảnh do web gửi kèm mọi request. */
  clientContext(req: ErrorRequest) {
    return {
      webRelease: header(req, 'x-client-release'),
      screen: decodedHeader(req, 'x-client-screen'),
      action: decodedHeader(req, 'x-client-action'),
      steps: decodedHeader(req, 'x-client-steps')?.split('\n').filter(Boolean),
    };
  }

  private async actor(req: ErrorRequest | undefined) {
    const user = req?.user;
    if (!req || !user) return {};
    const branchId = user.primaryBranchId ?? user.branchId ?? undefined;
    const branch = branchId
      ? await this.prisma.branch.findUnique({ where: { id: branchId }, select: { name: true } })
      : null;
    const viewAs = header(req, 'x-view-as-role');
    const role = user.roles.join(', ');
    return {
      userId: user.previewActorId ?? user.id,
      role: viewAs ? `${role} (xem quyền ${viewAs.slice(0, 20)})` : role,
      branchId,
      branchName: branch?.name,
      device: header(req, 'user-agent')?.slice(0, 200),
    };
  }

  private fail(error: unknown) {
    const name = error instanceof Error ? error.name : 'Error';
    process.stderr.write(`[error-log] không ghi được log lỗi (${name})\n`);
  }
}
