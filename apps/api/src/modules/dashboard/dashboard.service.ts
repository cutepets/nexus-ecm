import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@nexus/database';
import { PrismaService } from '../../core/prisma/prisma.service';
import { resolveSafeTimezone, workDateInTimeZone } from '../../common/utils/company-time';
import { resolvePagination, toPaginated } from '../../common/dto/pagination-query.dto';
import { EffectiveAttendanceResolver } from '../attendance/effective-attendance.resolver';

interface AuditLogFilters {
  entity?: string;
  action?: string;
  actorId?: string;
  search?: string;
}

const VALID_AUDIT_ACTIONS = new Set([
  'LOGIN',
  'LOGOUT',
  'CREATE',
  'UPDATE',
  'DELETE',
  'APPROVE',
  'REJECT',
  'EXPORT',
]);

const SENSITIVE_AUDIT_KEY_PATTERN =
  /(secret|password|token|apikey|api_key|keyhash|key_hash|rawkey|raw_key|privatekey|private_key|authorization|cookie|credential|clientsecret|client_secret|enc$)/i;

const SAFE_AUDIT_POLICY_KEYS = new Set([
  'accessTokenTtlMinutes',
  'refreshTokenTtlDays',
  'passwordMaxAgeDays',
  'passwordMinLength',
  'passwordRequireUppercase',
  'passwordRequireLowercase',
  'passwordRequireNumbers',
  'passwordRequireSpecial',
  'passwordChanged',
  'passwordReset',
  'mustChangePassword',
  'hasSmtpPassword',
  'smtpPasswordChanged',
  'secretReturnedOnce',
  'hasSecret',
]);

function sanitizeAuditValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || depth > 10) return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditValue(item, depth + 1));
  }
  if (typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const isSafeMetadataKey =
        SAFE_AUDIT_POLICY_KEYS.has(key) &&
        (typeof entry === 'boolean' || typeof entry === 'number');
      if (!isSafeMetadataKey && SENSITIVE_AUDIT_KEY_PATTERN.test(key)) {
        out[key] = entry === null || entry === undefined ? entry : '[REDACTED]';
      } else {
        out[key] = sanitizeAuditValue(entry, depth + 1);
      }
    }
    return out;
  }
  return value;
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly effectiveResolver?: EffectiveAttendanceResolver,
  ) {}

  private getEffectiveResolver(): EffectiveAttendanceResolver {
    return this.effectiveResolver ?? new EffectiveAttendanceResolver(this.prisma);
  }

  /** Executive KPI summary aggregated across modules. */
  async summary() {
    const today = new Date();
    const setting = await this.prisma.companySetting.findUnique({
      where: { id: 'default' },
      select: { timezone: true },
    });
    const timezone = resolveSafeTimezone(setting?.timezone);
    const workDate = workDateInTimeZone(today, timezone);
    const [
      totalEmployees,
      activeEmployees,
      activeEmployeeRows,
      activeProjects,
      pendingTasks,
      pendingLeaves,
    ] = await Promise.all([
      this.prisma.employee.count({ where: { deletedAt: null } }),
      this.prisma.employee.count({
        where: { deletedAt: null, workStatus: { in: ['PERMANENT', 'PROBATION'] } },
      }),
      typeof this.prisma.employee?.findMany === 'function'
        ? this.prisma.employee.findMany({
            where: { deletedAt: null },
            select: { id: true },
          })
        : Promise.resolve([]),
      this.prisma.project.count({ where: { status: 'ACTIVE' } }),
      this.prisma.task.count({ where: { status: { not: 'DONE' } } }),
      this.prisma.leaveRequest.count({ where: { status: 'PENDING' } }),
    ]);

    let presentToday = 0;
    if (activeEmployeeRows.length > 0) {
      const resolvedMap = await this.getEffectiveResolver().resolveBatch({
        employeeIds: activeEmployeeRows.map((e) => e.id),
        startDate: workDate,
        endDate: workDate,
        timezone,
      });
      for (const day of resolvedMap.values()) {
        if (
          !day.effective.hasApprovedLeave &&
          (day.effective.status === 'PRESENT' || day.effective.status === 'LATE')
        ) {
          presentToday += 1;
        }
      }
    } else {
      presentToday = await this.prisma.attendance.count({
        where: { workDate, status: { in: ['PRESENT', 'LATE'] } },
      });
    }

    return {
      totalEmployees,
      activeEmployees,
      presentToday,
      activeProjects,
      pendingTasks,
      pendingLeaves,
    };
  }

  /** Recent activity from the audit log. */
  recentActivity() {
    return this.prisma.auditLog.findMany({
      include: { actor: { select: { id: true, fullName: true } } },
      orderBy: { createdAt: 'desc' },
      take: 15,
    });
  }

  /** Audit log viewer with optional filters, pagination, and sensitive-field redaction. */
  private auditLogWhere(filters: AuditLogFilters): Prisma.AuditLogWhereInput {
    const entities = filters.entity
      ? filters.entity
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
    const normalizedAction = filters.action?.trim().toUpperCase();
    if (normalizedAction && !VALID_AUDIT_ACTIONS.has(normalizedAction)) {
      throw new BadRequestException(`Invalid audit action: ${filters.action}`);
    }
    const search = filters.search?.trim();
    return {
      ...(entities.length === 1
        ? { entity: entities[0] }
        : entities.length > 1
          ? { entity: { in: entities } }
          : {}),
      ...(normalizedAction
        ? { action: normalizedAction as Prisma.AuditLogWhereInput['action'] }
        : {}),
      ...(filters.actorId?.trim() ? { actorId: filters.actorId.trim() } : {}),
      ...(search
        ? {
            OR: [
              { entity: { contains: search, mode: 'insensitive' } },
              { entityId: { contains: search, mode: 'insensitive' } },
              { actor: { is: { fullName: { contains: search, mode: 'insensitive' } } } },
              { actor: { is: { email: { contains: search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
  }

  /** Một trang nhật ký kèm tổng số dòng khớp bộ lọc. */
  async auditLogsPage(
    filters: AuditLogFilters & {
      page?: number;
      pageSize?: number;
      sortBy?: string;
      sortOrder?: string;
    },
  ) {
    const pagination = resolvePagination(filters);
    const [items, total] = await Promise.all([
      this.auditLogs({ ...filters, limit: pagination.take, offset: pagination.skip }),
      this.prisma.auditLog.count({ where: this.auditLogWhere(filters) }),
    ]);
    return toPaginated(items, total, pagination);
  }

  async auditLogs(
    filters: AuditLogFilters & {
      limit?: number;
      offset?: number;
      sortBy?: string;
      sortOrder?: string;
    },
  ) {
    const where = this.auditLogWhere(filters);
    const take = Math.min(500, Math.max(1, Math.trunc(filters.limit ?? 200)));
    const skip = Math.max(0, Math.trunc(filters.offset ?? 0));
    const sortOrder = filters.sortOrder === 'asc' ? 'asc' : 'desc';
    const orderBy: Prisma.AuditLogOrderByWithRelationInput[] =
      filters.sortBy === 'action' || filters.sortBy === 'entity'
        ? [{ [filters.sortBy]: sortOrder }, { createdAt: 'desc' }, { id: 'desc' }]
        : [{ createdAt: sortOrder }, { id: sortOrder }];
    const rows = await this.prisma.auditLog.findMany({
      where,
      include: { actor: { select: { id: true, fullName: true, email: true } } },
      orderBy,
      take,
      skip,
    });
    return rows.map((row) => ({
      ...row,
      before: sanitizeAuditValue(row.before),
      after: sanitizeAuditValue(row.after),
    }));
  }
}
