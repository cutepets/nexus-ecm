import { BadRequestException, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import type { Prisma } from '@nexus/database';
import {
  branchIdsForPeriod,
  permissionScope,
  type RequestUser,
} from '../../common/decorators/current-user.decorator';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { type AuditContext, AuditService } from '../../core/audit/audit.service';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { WebPushService } from '../../core/notification/web-push.service';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { PrismaService } from '../../core/prisma/prisma.service';
import type { BroadcastNotificationDto, ListNotificationsQueryDto } from './dto/notifications.dto';

export interface SerializedNotificationItem {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string | null;
  message: string;
  data: Record<string, unknown> | null;
  channel: string;
  isRead: boolean;
  readAt: string | null;
  link: string | null;
  actionUrl: string | null;
  createdAt: Date | string;
}

export interface NotificationListResponse {
  items: SerializedNotificationItem[];
  total: number;
  unreadCount: number;
  page: number;
  limit: number;
}

export interface BroadcastNotificationResult {
  recipientCount: number;
  targetScope: 'ALL' | 'BRANCH';
  branchId: string | null;
}

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const LEGACY_CHAT_LINK_REGEX = /^\/dashboard\/chat(?:\/|\?|$)/i;
/** Deprecated unclosed-payroll cutoff reminder notification types hidden from feeds & badges. */
const REMOVED_NOTIFICATION_TYPES = ['PAYROLL_UPCOMING', 'PAYROLL_OVERDUE'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeNotificationLink(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (LEGACY_CHAT_LINK_REGEX.test(trimmed)) return null;
  // Allow only internal app paths or safe http(s) URLs.
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function sanitizeNotificationData(rawData: unknown): {
  data: Record<string, unknown> | null;
  link: string | null;
  readAt: string | null;
} {
  if (!isRecord(rawData)) {
    return { data: null, link: null, readAt: null };
  }

  const copy: Record<string, unknown> = { ...rawData };
  const candidateKeys = ['link', 'actionUrl', 'href', 'url'] as const;
  let resolvedLink: string | null = null;

  for (const key of candidateKeys) {
    const val = copy[key];
    if (typeof val === 'string') {
      const cleaned = sanitizeNotificationLink(val);
      if (!cleaned) {
        delete copy[key];
      } else {
        copy[key] = cleaned;
        if (!resolvedLink) resolvedLink = cleaned;
      }
    }
  }

  const readAt = typeof copy.readAt === 'string' && copy.readAt.trim() ? copy.readAt.trim() : null;
  return {
    data: Object.keys(copy).length > 0 ? copy : null,
    link: resolvedLink,
    readAt,
  };
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly webPush?: WebPushService,
  ) {}

  async list(
    userId: string,
    query: ListNotificationsQueryDto | boolean = {},
  ): Promise<NotificationListResponse> {
    const normalizedQuery: ListNotificationsQueryDto =
      typeof query === 'boolean' ? { filter: query ? 'unread' : 'all' } : query;

    const unreadOnly = normalizedQuery.filter === 'unread' || normalizedQuery.unread === 'true';
    const page = Math.max(DEFAULT_PAGE, Number(normalizedQuery.page) || DEFAULT_PAGE);
    const limit = Math.min(MAX_LIMIT, Math.max(1, Number(normalizedQuery.limit) || DEFAULT_LIMIT));
    const skip = (page - 1) * limit;

    const where: Prisma.NotificationWhereInput = {
      userId,
      type: { notIn: REMOVED_NOTIFICATION_TYPES },
      ...(unreadOnly ? { isRead: false } : {}),
    };

    const [rows, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({
        where: { userId, isRead: false, type: { notIn: REMOVED_NOTIFICATION_TYPES } },
      }),
    ]);

    return {
      items: rows.map((row) => this.serialize(row)),
      total,
      unreadCount,
      page,
      limit,
    };
  }

  async unreadCount(userId: string) {
    const count = await this.prisma.notification.count({
      where: { userId, isRead: false, type: { notIn: REMOVED_NOTIFICATION_TYPES } },
    });
    return { count, unreadCount: count };
  }

  async markRead(userId: string, id: string) {
    const result = await this.prisma.notification.updateMany({
      where: { id, userId },
      data: { isRead: true },
    });
    return { success: true, updatedCount: result.count };
  }

  async markAllRead(userId: string) {
    const result = await this.prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    });
    return { success: true, updatedCount: result.count };
  }

  async broadcast(
    dto: BroadcastNotificationDto,
    user: RequestUser,
    auditCtx: AuditContext,
  ): Promise<BroadcastNotificationResult> {
    const title = dto.title.trim();
    if (!title) {
      throw new BadRequestException('Tiêu đề thông báo không được để trống');
    }

    const bodyText = (dto.message ?? dto.body ?? '').trim();
    const safeLink = sanitizeNotificationLink(dto.link);
    const roleLevel = this.resolveBroadcastScope(user);

    if (roleLevel === 'NONE') {
      throw new ForbiddenException('Nhân viên không có quyền gửi thông báo nội bộ');
    }

    let resolvedBranchId: string | null = null;
    const targetScope = dto.targetScope;

    if (roleLevel === 'BRANCH') {
      if (targetScope !== 'BRANCH') {
        throw new ForbiddenException(
          'Quản lý chỉ được gửi thông báo trong phạm vi chi nhánh đang phụ trách',
        );
      }

      const managerBranchId = this.resolveUserBranchId(user);
      if (!managerBranchId) {
        throw new ForbiddenException('Tài khoản quản lý chưa được gắn chi nhánh phụ trách');
      }

      const requestedBranchId = dto.branchId?.trim() || null;
      if (requestedBranchId && requestedBranchId !== managerBranchId) {
        throw new ForbiddenException('Quản lý không được gửi thông báo sang chi nhánh khác');
      }

      resolvedBranchId = managerBranchId;
    } else if (targetScope === 'BRANCH') {
      const requestedBranchId = dto.branchId?.trim() || null;
      if (!requestedBranchId) {
        throw new BadRequestException('Vui lòng chọn chi nhánh nhận thông báo');
      }
      const branch = await this.prisma.branch.findFirst({
        where: { id: requestedBranchId, isActive: true },
        select: { id: true },
      });
      if (!branch) {
        throw new BadRequestException('Chi nhánh đã chọn không tồn tại hoặc đang ngừng hoạt động');
      }
      resolvedBranchId = branch.id;
    }

    const recipientUserIds = await this.findRecipientUserIds(targetScope, resolvedBranchId);

    if (recipientUserIds.length > 0) {
      const dataPayload: Record<string, unknown> = {
        targetScope,
        branchId: resolvedBranchId,
        senderId: user.id,
        ...(safeLink ? { link: safeLink, actionUrl: safeLink } : {}),
      };

      await this.prisma.notification.createMany({
        data: recipientUserIds.map((recipientUserId) => ({
          userId: recipientUserId,
          type: 'ANNOUNCEMENT',
          title,
          body: bodyText || null,
          data: dataPayload as Prisma.InputJsonValue,
        })),
      });

      this.webPush?.enqueueSendToUsers(recipientUserIds, {
        type: 'ANNOUNCEMENT',
        title,
        body: bodyText || null,
        data: dataPayload,
      });
    }

    await this.audit?.record({
      action: 'CREATE',
      entity: 'NotificationBroadcast',
      after: {
        title,
        targetScope,
        branchId: resolvedBranchId,
        recipientCount: recipientUserIds.length,
        link: safeLink,
      },
      ctx: auditCtx,
    });

    return {
      recipientCount: recipientUserIds.length,
      targetScope,
      branchId: resolvedBranchId,
    };
  }

  private resolveBroadcastScope(user: RequestUser): 'ALL' | 'BRANCH' | 'NONE' {
    if (user.isSuperAdmin === true) return 'ALL';
    const roleCodes = (user.roles ?? []).map((r) => r.trim().toLowerCase());
    if (roleCodes.includes('admin')) return 'ALL';

    const createScope = permissionScope(user, 'notification:create');
    if (createScope === 'ALL') return 'ALL';
    if (createScope === 'BRANCH') return 'BRANCH';

    const announcementScope = permissionScope(user, 'announcement:create');
    if (announcementScope === 'BRANCH') return 'BRANCH';
    if (announcementScope === 'ALL' && roleCodes.includes('manager')) return 'BRANCH';
    if (roleCodes.includes('manager')) return 'BRANCH';
    if (announcementScope === 'ALL') return 'ALL';

    return 'NONE';
  }

  private resolveUserBranchId(user: RequestUser): string | null {
    const direct = user.branchId?.trim() || user.primaryBranchId?.trim();
    if (direct) return direct;
    const now = new Date();
    const periodIds = branchIdsForPeriod(user, now, now);
    return periodIds[0] ?? null;
  }

  private async findRecipientUserIds(
    targetScope: 'ALL' | 'BRANCH',
    branchId: string | null,
  ): Promise<string[]> {
    if (targetScope === 'ALL') {
      const users = await this.prisma.user.findMany({
        where: { isActive: true, deletedAt: null },
        select: { id: true },
      });
      return users.map((u) => u.id);
    }

    if (!branchId) return [];
    const now = new Date();
    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        employee: {
          is: {
            deletedAt: null,
            OR: [
              { primaryBranchId: branchId },
              {
                branchAssignments: {
                  some: {
                    branchId,
                    effectiveFrom: { lte: now },
                    OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }],
                  },
                },
              },
            ],
          },
        },
      },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }

  private serialize(row: {
    id: string;
    userId: string;
    type: string;
    title: string;
    body: string | null;
    data: unknown;
    channel: string;
    isRead: boolean;
    createdAt: Date;
  }): SerializedNotificationItem {
    const { data, link, readAt } = sanitizeNotificationData(row.data);
    const createdAtIso =
      row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt);

    return {
      id: row.id,
      userId: row.userId,
      type: row.type,
      title: row.title,
      body: row.body ?? null,
      message: row.body ?? '',
      data,
      channel: row.channel,
      isRead: row.isRead,
      readAt: row.isRead ? (readAt ?? createdAtIso) : null,
      link,
      actionUrl: link,
      createdAt: row.createdAt,
    };
  }
}
