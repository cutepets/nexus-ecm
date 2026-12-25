import { Injectable, NotFoundException } from '@nestjs/common';
import type { ErrorEvent, ErrorGroup, Prisma } from '@nexus/database';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime class metadata
import { PrismaService } from '../../core/prisma/prisma.service';
import type { ListErrorLogsDto, ResolveErrorLogDto } from './error-log.dto';
import { maskText } from './error-mask.util';

const RANGE_MS: Record<string, number> = {
  '24h': 86_400_000,
  '7d': 7 * 86_400_000,
  '30d': 30 * 86_400_000,
};

export function buildWhere(query: ListErrorLogsDto, now = new Date()): Prisma.ErrorGroupWhereInput {
  const lastSeenAt: Prisma.DateTimeFilter = {};
  const range = query.range ?? '7d';
  if (range === 'custom') {
    if (query.from) lastSeenAt.gte = new Date(`${query.from}T00:00:00+07:00`);
    if (query.to) lastSeenAt.lte = new Date(`${query.to}T23:59:59.999+07:00`);
  } else {
    lastSeenAt.gte = new Date(now.getTime() - RANGE_MS[range]);
  }
  const search = query.search?.trim();
  const and: Prisma.ErrorGroupWhereInput[] = [];
  if (query.role) and.push({ events: { some: { role: query.role } } });
  if (query.screen) and.push({ events: { some: { screen: query.screen } } });
  if (search) {
    and.push({
      OR: [
        { errorCode: { contains: search, mode: 'insensitive' } },
        { events: { some: { requestId: search } } },
      ],
    });
  }
  return {
    lastSeenAt,
    ...(query.source && { source: query.source }),
    ...(query.level && { level: query.level }),
    ...(query.status && { resolvedAt: query.status === 'open' ? null : { not: null } }),
    ...(and.length && { AND: and }),
  };
}

function toEvent(event: ErrorEvent) {
  return {
    id: event.id,
    occurredAt: event.occurredAt,
    requestId: event.requestId ?? undefined,
    apiRelease: event.apiRelease ?? undefined,
    webRelease: event.webRelease ?? undefined,
    userId: event.userId ?? undefined,
    role: event.role ?? undefined,
    branchName: event.branchName ?? undefined,
    device: event.device ?? undefined,
    screen: event.screen ?? undefined,
    action: event.action ?? undefined,
    api: event.method && event.path ? `${event.method} ${event.path}` : undefined,
    httpStatus: event.httpStatus ?? undefined,
    durationMs: event.durationMs ?? undefined,
    stack: event.stack ?? undefined,
    input: event.input ?? undefined,
    steps: event.steps.length ? event.steps : undefined,
  };
}

function toGroup(group: ErrorGroup & { events: ErrorEvent[] }) {
  return {
    id: group.id,
    level: group.level,
    source: group.source,
    errorCode: group.errorCode,
    message: group.message,
    location: group.location,
    count: group.count,
    userCount: group.userIds.length,
    firstSeenAt: group.firstSeenAt,
    lastSeenAt: group.lastSeenAt,
    resolved: group.resolvedAt !== null,
    recurred: group.recurred,
    resolution: group.resolvedAt
      ? {
          by: group.resolvedByName ?? 'Admin',
          at: group.resolvedAt,
          note: group.resolutionNote ?? undefined,
        }
      : undefined,
    latest: group.events[0] ? toEvent(group.events[0]) : {},
  };
}

const LATEST = { events: { orderBy: { occurredAt: 'desc' as const }, take: 1 } };

@Injectable()
export class ErrorLogQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListErrorLogsDto) {
    const where = buildWhere(query);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const [total, groups, roles, screens] = await Promise.all([
      this.prisma.errorGroup.count({ where }),
      this.prisma.errorGroup.findMany({
        where,
        include: LATEST,
        orderBy: [{ lastSeenAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.errorEvent.findMany({
        where: { role: { not: null } },
        distinct: ['role'],
        select: { role: true },
      }),
      this.prisma.errorEvent.findMany({
        where: { screen: { not: null } },
        distinct: ['screen'],
        select: { screen: true },
      }),
    ]);
    return {
      items: groups.map(toGroup),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      roles: roles.flatMap((row) => row.role ?? []).sort(),
      screens: screens.flatMap((row) => row.screen ?? []).sort(),
    };
  }

  async detail(id: string) {
    const group = await this.prisma.errorGroup.findUnique({
      where: { id },
      include: { events: { orderBy: { occurredAt: 'desc' }, take: 20 } },
    });
    if (!group) throw new NotFoundException('Không tìm thấy nhóm lỗi');
    return { ...toGroup(group), events: group.events.map(toEvent) };
  }

  async resolve(id: string, dto: ResolveErrorLogDto, userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { fullName: true },
    });
    const { count } = await this.prisma.errorGroup.updateMany({
      where: { id },
      data: dto.resolved
        ? {
            resolvedAt: new Date(),
            resolvedById: userId,
            resolvedByName: user?.fullName ?? 'Admin',
            resolutionNote: dto.note ? maskText(dto.note, 500) : null,
          }
        : { resolvedAt: null, resolvedById: null, resolvedByName: null, resolutionNote: null },
    });
    if (count === 0) throw new NotFoundException('Không tìm thấy nhóm lỗi');
    return this.detail(id);
  }
}
