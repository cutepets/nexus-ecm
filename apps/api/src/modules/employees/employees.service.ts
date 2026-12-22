import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { Prisma } from '@nexus/database';
import { PrismaService } from '../../core/prisma/prisma.service';
import { StorageService } from '../../core/storage/storage.service';
import { StorageCleanupService } from '../../core/storage/storage-cleanup.service';
import { AuditService, type AuditContext } from '../../core/audit/audit.service';
import {
  CreateEmployeeDto,
  UpdateEmployeeDto,
  EmployeeQueryDto,
  ReturnToWorkDto,
  TerminateEmployeeDto,
} from './dto/employee.dto';
import {
  ACTIVE_WORK_STATUSES,
  formatVnDateFromUtcDate,
  isActiveWorkStatus,
  isDueEffectiveDateVn,
  isFutureEffectiveDateVn,
  reconcileAllDueScheduledExits,
  reconcileDueScheduledExitForEmployee,
  vietnamTodayUtcDate,
} from '../../common/utils/scheduled-exit.util';
import { CreateJobHistoryDto, CreateSalaryHistoryDto } from './dto/history.dto';
import {
  CreateDocumentDto,
  PresignCreateEmployeeUploadDto,
  PresignUploadDto,
} from './dto/document.dto';
import { CreateEmployeeAssetDto } from './dto/asset.dto';
import { normalizeVietnamesePhone } from '../../common/utils/login-identifier';
import { RoleAssignmentService } from '../rbac/role-assignment.service';
import { PayslipSyncService } from '../payroll/payslips/payslip-sync.service';
import { computeWorkScheduleHours } from '../payroll/seniority-and-shift.util';
import { SecurityPolicyService } from '../security/security-policy.service';
import { IpSecurityService } from '../security/ip-security.service';
import {
  assertValidPassword,
  DEFAULT_PASSWORD_POLICY,
  type PasswordPolicyConfig,
} from '../security/password-policy.validator';
import { IntegrationsService } from '../integrations/integrations.service';
import type { IntegrationWebhookEvent } from '../integrations/dto/integration.dto';

const LIST_SELECT = {
  id: true,
  employeeNo: true,
  fullName: true,
  jobTitle: true,
  email: true,
  phone: true,
  gender: true,
  dateOfBirth: true,
  identityCode: true,
  address: true,
  emergencyContactName: true,
  emergencyContactPhone: true,
  photoUrl: true,
  employmentType: true,
  exitDate: true,
  workStatus: true,
  probationDays: true,
  joinDate: true,
  officialDate: true,
  department: { select: { id: true, name: true, code: true } },
  position: { select: { id: true, title: true } },
  primaryBranch: { select: { id: true, code: true, name: true, address: true } },
  branchAssignments: {
    where: { effectiveTo: null },
    select: { id: true, branch: { select: { id: true, code: true, name: true, address: true } } },
    orderBy: { effectiveFrom: 'desc' },
  },
  workScheduleAssignments: {
    where: { effectiveTo: null },
    select: {
      id: true,
      workSchedule: { select: { id: true, name: true, startTime: true, endTime: true } },
    },
    orderBy: [{ priority: 'desc' }, { effectiveFrom: 'desc' }],
  },
  user: {
    select: {
      username: true,
      email: true,
      isActive: true,
      lastLoginAt: true,
      avatarCropUrl: true,
      avatarPortraitUrl: true,
      avatarUrl: true,
      roles: { select: { role: { select: { id: true, code: true, name: true } } } },
    },
  },
  faceProfiles: {
    where: { sampleImageUrl: { not: null } },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    take: 1,
    select: { sampleImageUrl: true },
  },
  _count: { select: { faceProfiles: true } },
} satisfies Prisma.EmployeeSelect;

const SORTABLE = new Set(['fullName', 'employeeNo', 'joinDate', 'createdAt', 'workStatus']);

interface EmployeeReadScope {
  scope: 'ALL' | 'BRANCH' | 'SELF' | 'NONE';
  employeeId?: string | null;
  branchIds: string[];
  from: Date;
  to: Date;
}

@Injectable()
export class EmployeesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EmployeesService.name);
  private probationTimer?: NodeJS.Timeout;
  private probationPromotionRunning = false;
  private scheduledExitTimer?: NodeJS.Timeout;
  private scheduledExitRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly roleAssignments: RoleAssignmentService,
    @Optional() private readonly storageCleanup?: StorageCleanupService,
    @Optional() private readonly payslipSync?: PayslipSyncService,
    @Optional() private readonly securityPolicy?: SecurityPolicyService,
    @Optional() private readonly ipSecurity?: IpSecurityService,
    @Optional() private readonly integrations?: IntegrationsService,
  ) {}

  private toIsoTimestamp(value: Date | string | null | undefined): string | null {
    if (!value) return null;
    if (value instanceof Date) return value.toISOString();
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  private async emitEmployeeWebhook(
    eventType: Extract<
      IntegrationWebhookEvent,
      'employee.updated' | 'employee.status_changed' | 'employee.terminated'
    >,
    payload: {
      employeeId: string;
      employeeNo: string;
      fullName: string;
      workStatus: string;
      previousWorkStatus: string | null;
      primaryBranchCode: string | null;
      updatedAt: string;
      deletedAt: string | null;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    if (!this.integrations) return;
    const profile = await this.loadEmployeeWebhookProfile(payload.employeeId, tx);
    await this.integrations.emitWebhookEvent(eventType, { ...payload, ...profile }, tx);
  }

  /**
   * Hồ sơ không nhạy cảm gửi kèm webhook nhân viên (D4): tài khoản, liên hệ, chức danh,
   * phòng ban, chi nhánh. Không bao giờ gửi lương, CCCD, sinh trắc/khuôn mặt.
   * Nhân viên đã bị xoá hẳn thì trả về rỗng (payload gốc vẫn đủ để bên nhận xử lý).
   */
  private async loadEmployeeWebhookProfile(
    employeeId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<Record<string, unknown>> {
    const db = tx ?? this.prisma;
    if (typeof db.employee?.findUnique !== 'function') return {};
    const row = await db.employee.findUnique({
      where: { id: employeeId },
      select: {
        email: true,
        phone: true,
        jobTitle: true,
        user: { select: { username: true, email: true } },
        position: { select: { title: true } },
        department: { select: { code: true, name: true } },
        primaryBranch: { select: { code: true, name: true } },
      },
    });
    if (!row) return {};
    return {
      username: row.user?.username ?? null,
      email: row.email ?? row.user?.email ?? null,
      phone: row.phone ?? null,
      jobTitle: row.jobTitle ?? null,
      position: row.position ? { title: row.position.title } : null,
      department: row.department ? { code: row.department.code, name: row.department.name } : null,
      primaryBranch: row.primaryBranch
        ? { code: row.primaryBranch.code, name: row.primaryBranch.name }
        : null,
    };
  }

  private async loadPasswordPolicy(): Promise<PasswordPolicyConfig> {
    if (this.securityPolicy) {
      return this.securityPolicy.getPasswordPolicyRaw();
    }
    return { ...DEFAULT_PASSWORD_POLICY };
  }

  private buildFallbackInitialPassword(policy: PasswordPolicyConfig): string {
    const minLength = Math.max(
      Number.isFinite(policy.minLength)
        ? Math.trunc(policy.minLength)
        : DEFAULT_PASSWORD_POLICY.minLength,
      8,
    );
    const hasComplexity = Boolean(
      policy.requireUppercase ||
        policy.requireLowercase ||
        policy.requireNumbers ||
        policy.requireSpecialChars,
    );
    if (!hasComplexity) {
      const digits = '1234567890';
      let result = '12345678';
      while (result.length < minLength) {
        result += digits[result.length % digits.length];
      }
      return result.slice(0, minLength);
    }
    const chunks: string[] = [];
    if (policy.requireUppercase) chunks.push('N');
    if (policy.requireLowercase) chunks.push('v');
    if (policy.requireSpecialChars) chunks.push('@');
    if (policy.requireNumbers) chunks.push('1');
    let result = chunks.join('');
    const filler = '2345678901';
    let index = 0;
    while (result.length < minLength) {
      result += filler[index % filler.length];
      index += 1;
    }
    return result;
  }

  private async resolveDefaultProbationDays(
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<number> {
    const client =
      typeof db.companySetting?.findUnique === 'function'
        ? db.companySetting
        : typeof this.prisma.companySetting?.findUnique === 'function'
          ? this.prisma.companySetting
          : null;
    if (!client) return 20;
    const setting = await client.findUnique({
      where: { id: 'default' },
      select: { defaultProbationDays: true },
    });
    if (
      typeof setting?.defaultProbationDays === 'number' &&
      Number.isFinite(setting.defaultProbationDays)
    ) {
      return Math.max(0, Math.min(180, Math.trunc(setting.defaultProbationDays)));
    }
    return 20;
  }

  onModuleInit() {
    void this.promoteCompletedProbation();
    void this.reconcileDueScheduledExits();
    this.probationTimer = setInterval(
      () => void this.promoteCompletedProbation(),
      24 * 60 * 60_000,
    );
    this.scheduledExitTimer = setInterval(
      () => void this.reconcileDueScheduledExits(),
      15 * 60_000,
    );
  }

  onModuleDestroy() {
    if (this.probationTimer) clearInterval(this.probationTimer);
    if (this.scheduledExitTimer) clearInterval(this.scheduledExitTimer);
  }

  private async enqueuePurgedFaceKeys(keys: string[], reason: string): Promise<void> {
    if (!keys.length) return;
    if (this.storageCleanup) {
      await this.storageCleanup.enqueueMany(keys, reason);
    } else if (typeof this.storage?.remove === 'function') {
      await Promise.all(keys.map((key) => this.storage.remove(key)));
    }
  }

  async reconcileDueScheduledExits(now?: Date) {
    if (this.scheduledExitRunning) return [];
    this.scheduledExitRunning = true;
    try {
      const results = await reconcileAllDueScheduledExits(this.prisma, {
        now,
        emitWebhook: (eventType, payload, tx) => this.emitEmployeeWebhook(eventType, payload, tx),
        onPurgedFaceKeys: (keys) =>
          this.enqueuePurgedFaceKeys(keys, 'EMPLOYEE_TERMINATED_FACE_PURGE'),
        onWarn: (message) => this.logger.warn(message),
      });
      if (results.length) {
        await this.safeMarkPayslipDraftsForEmployees(
          results.map((item) => item.employeeId),
          'employees:reconcile-scheduled-exits',
        );
        this.logger.log(
          `Automatically applied ${results.length} due scheduled exit/leave records.`,
        );
      }
      return results;
    } catch (error) {
      this.logger.error(
        `Scheduled exit automation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return [];
    } finally {
      this.scheduledExitRunning = false;
    }
  }

  private async reconcileDueScheduledExitForOne(employeeId: string, now?: Date) {
    const result = await reconcileDueScheduledExitForEmployee(this.prisma, employeeId, {
      now,
      emitWebhook: (eventType, payload, tx) => this.emitEmployeeWebhook(eventType, payload, tx),
      onPurgedFaceKeys: (keys) =>
        this.enqueuePurgedFaceKeys(keys, 'EMPLOYEE_TERMINATED_FACE_PURGE'),
      onWarn: (message) => this.logger.warn(message),
    });
    if (result.activated) {
      await this.safeMarkPayslipDraftsForEmployees(
        [result.employeeId],
        'employees:reconcile-scheduled-exit',
      );
    }
    return result;
  }

  private async promoteCompletedProbation() {
    if (this.probationPromotionRunning) return;
    this.probationPromotionRunning = true;
    try {
      const dateParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date());
      const part = (type: Intl.DateTimeFormatPartTypes) =>
        Number(dateParts.find((value) => value.type === type)?.value);
      const today = new Date(Date.UTC(part('year'), part('month') - 1, part('day')));
      const probationEmployees = await this.prisma.employee.findMany({
        where: { workStatus: 'PROBATION', deletedAt: null },
        select: {
          id: true,
          employeeNo: true,
          fullName: true,
          joinDate: true,
          probationDays: true,
          officialDate: true,
          primaryBranch: { select: { code: true } },
        },
      });
      const promotedEmployeeIds: string[] = [];
      for (const employee of probationEmployees) {
        const joinDate = new Date(
          Date.UTC(
            employee.joinDate.getUTCFullYear(),
            employee.joinDate.getUTCMonth(),
            employee.joinDate.getUTCDate(),
          ),
        );
        const daysWorked = Math.floor((today.getTime() - joinDate.getTime()) / 86_400_000);
        if (daysWorked < Math.max(0, employee.probationDays)) continue;
        const effectiveDate = new Date(joinDate);
        effectiveDate.setUTCDate(effectiveDate.getUTCDate() + Math.max(0, employee.probationDays));
        const officialDate = employee.officialDate
          ? this.dateOnly(employee.officialDate)
          : effectiveDate;
        const wasPromoted = await this.prisma.$transaction(async (tx) => {
          const result = await tx.employee.updateMany({
            where: { id: employee.id, workStatus: 'PROBATION', deletedAt: null },
            data: { workStatus: 'PERMANENT', officialDate },
          });
          if (!result.count) return false;
          await tx.employmentHistory.create({
            data: {
              employeeId: employee.id,
              effectiveDate,
              changeType: 'WORK_STATUS',
              reason: 'Hoàn thành thời gian thử việc.',
              changes: [{ field: 'workStatus', before: 'Thử việc', after: 'Chính thức' }],
            },
          });
          await this.emitEmployeeWebhook(
            'employee.status_changed',
            {
              employeeId: employee.id,
              employeeNo: employee.employeeNo,
              fullName: employee.fullName ?? '',
              workStatus: 'PERMANENT',
              previousWorkStatus: 'PROBATION',
              primaryBranchCode: employee.primaryBranch?.code ?? null,
              updatedAt: new Date().toISOString(),
              deletedAt: null,
            },
            tx,
          );
          return true;
        });
        if (wasPromoted) {
          promotedEmployeeIds.push(employee.id);
        }
      }
      if (promotedEmployeeIds.length) {
        await this.safeMarkPayslipDraftsForEmployees(
          promotedEmployeeIds,
          'employees:promote-completed-probation',
        );
        this.logger.log(
          `Automatically promoted ${promotedEmployeeIds.length} employees after probation.`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Probation status automation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.probationPromotionRunning = false;
    }
  }

  async listBranchesForEmployeeAccess(access: EmployeeReadScope) {
    if (access.scope === 'NONE') return [];
    let allowedBranchIds: string[] | undefined;
    if (access.scope === 'BRANCH') allowedBranchIds = access.branchIds;
    if (access.scope === 'SELF') {
      if (!access.employeeId) return [];
      const employee = await this.prisma.employee.findUnique({
        where: { id: access.employeeId },
        select: {
          primaryBranchId: true,
          branchAssignments: { where: { effectiveTo: null }, select: { branchId: true } },
        },
      });
      allowedBranchIds = [
        ...new Set(
          [
            employee?.primaryBranchId,
            ...(employee?.branchAssignments.map(({ branchId }) => branchId) ?? []),
          ].filter((id): id is string => Boolean(id)),
        ),
      ];
    }
    if (allowedBranchIds && !allowedBranchIds.length) return [];
    return this.prisma.branch.findMany({
      where: { isActive: true, ...(allowedBranchIds ? { id: { in: allowedBranchIds } } : {}) },
      select: { id: true, name: true },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });
  }

  private async resolveDisplayPhotoUrl(
    candidates: Array<string | null | undefined>,
  ): Promise<string | null> {
    for (const key of candidates) {
      if (!key) continue;
      if (/^https?:\/\//i.test(key)) return key;
      if (typeof this.storage.objectExists === 'function') {
        const exists = await this.storage.objectExists(key);
        if (!exists) continue;
      }
      return this.storage.presignedDownload(key, 3600);
    }
    return null;
  }

  async list(query: EmployeeQueryDto, includeCompensation = false, access?: EmployeeReadScope) {
    await this.reconcileDueScheduledExits();
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    const sortBy = SORTABLE.has(query.sortBy ?? '') ? query.sortBy! : 'createdAt';
    const sortOrder = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const today = query.upcomingExit ? vietnamTodayUtcDate() : undefined;
    const select: Prisma.EmployeeSelect = includeCompensation
      ? {
          ...LIST_SELECT,
          taxCode: true,
          salaryBankName: true,
          salaryBankAccount: true,
          basicSalary: true,
          spaBonusPercent: true,
        }
      : LIST_SELECT;

    const where: Prisma.EmployeeWhereInput = {
      deletedAt: null,
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...(!query.upcomingExit && query.workStatus?.length
        ? { workStatus: { in: query.workStatus } }
        : {}),
      ...(query.search
        ? {
            OR: [
              { fullName: { contains: query.search, mode: 'insensitive' } },
              { employeeNo: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              { phone: { contains: query.search } },
              { user: { is: { username: { contains: query.search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
    const filters: Prisma.EmployeeWhereInput[] = [];
    if (today)
      filters.push({
        OR: [
          ...(query.workStatus?.length ? [{ workStatus: { in: query.workStatus } }] : []),
          { workStatus: { in: [...ACTIVE_WORK_STATUSES] }, exitDate: { gt: today } },
        ],
      });
    if (query.branchId)
      filters.push({
        OR: [
          { primaryBranchId: query.branchId },
          { branchAssignments: { some: { branchId: query.branchId, effectiveTo: null } } },
        ],
      });
    const scopeWhere = this.employeeReadScopeWhere(access);
    if (scopeWhere) filters.push(scopeWhere);
    if (filters.length) where.AND = filters;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.employee.findMany({
        where,
        select,
        orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.employee.count({ where }),
    ]);

    const itemsWithPhotoUrls = await Promise.all(
      items.map(async (employee) => {
        const { faceProfiles, ...rest } = employee as typeof employee & {
          faceProfiles?: Array<{ sampleImageUrl: string | null }>;
          user?: {
            avatarCropUrl?: string | null;
            avatarPortraitUrl?: string | null;
            avatarUrl?: string | null;
          } | null;
        };
        const photoUrl = await this.resolveDisplayPhotoUrl([
          employee.photoUrl,
          rest.user?.avatarCropUrl,
          rest.user?.avatarPortraitUrl,
          rest.user?.avatarUrl,
          faceProfiles?.[0]?.sampleImageUrl,
        ]);
        return {
          ...rest,
          photoUrl,
        };
      }),
    );

    return {
      items: itemsWithPhotoUrls,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async getById(
    id: string,
    includeCompensation = false,
    access?: EmployeeReadScope,
    options?: { skipScheduledExitCheck?: boolean },
  ) {
    const scopeWhere = this.employeeReadScopeWhere(access);
    const findDetail = () =>
      this.prisma.employee.findFirst({
        where: { AND: [{ id, deletedAt: null }, ...(scopeWhere ? [scopeWhere] : [])] },
        include: {
          department: { select: { id: true, name: true, code: true } },
          position: { select: { id: true, title: true } },
          primaryBranch: { select: { id: true, code: true, name: true, address: true } },
          jobHistory: {
            include: {
              position: { select: { id: true, title: true } },
              department: { select: { id: true, name: true } },
            },
            orderBy: { startDate: 'desc' },
          },
          salaryHistory: { orderBy: { effectiveDate: 'desc' } },
          employmentHistory: {
            orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
            include: { documents: { orderBy: { uploadedAt: 'desc' } } },
          },
          documents: { orderBy: { uploadedAt: 'desc' } },
          branchAssignments: {
            where: { effectiveTo: null },
            include: { branch: { select: { id: true, code: true, name: true, address: true } } },
            orderBy: { effectiveFrom: 'desc' },
          },
          workScheduleAssignments: {
            where: { effectiveTo: null },
            include: {
              workSchedule: { select: { id: true, name: true, startTime: true, endTime: true } },
            },
            orderBy: [{ priority: 'desc' }, { effectiveFrom: 'desc' }],
          },
          user: {
            select: {
              id: true,
              username: true,
              email: true,
              phone: true,
              isActive: true,
              lastLoginAt: true,
              avatarCropUrl: true,
              avatarPortraitUrl: true,
              avatarUrl: true,
              roles: { select: { role: { select: { id: true, code: true, name: true } } } },
            },
          },
          faceProfiles: {
            where: { sampleImageUrl: { not: null } },
            orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
            take: 1,
            select: { sampleImageUrl: true },
          },
        },
      });
    let employee = await findDetail();
    if (!employee) throw new NotFoundException('Không tìm thấy nhân viên');

    if (
      !options?.skipScheduledExitCheck &&
      isActiveWorkStatus(employee.workStatus) &&
      employee.exitDate &&
      isDueEffectiveDateVn(employee.exitDate)
    ) {
      const outcome = await this.reconcileDueScheduledExitForOne(employee.id);
      if (outcome.activated) {
        const refreshed = await findDetail();
        if (refreshed) employee = refreshed;
      }
    }

    const historyCreatorIds = [
      ...new Set(
        employee.employmentHistory
          .map((entry) => entry.createdById)
          .filter((value): value is string => !!value),
      ),
    ];
    const historyCreators = historyCreatorIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: historyCreatorIds } },
          select: { id: true, fullName: true, username: true },
        })
      : [];
    const historyCreatorById = new Map(historyCreators.map((creator) => [creator.id, creator]));

    // Turn stored object keys into temporary viewable URLs (falling back to face sample if no avatar is set yet).
    const { faceProfiles: employeeFaceProfiles, ...employeeRest } = employee;
    const photoUrl = await this.resolveDisplayPhotoUrl([
      employee.photoUrl,
      employee.user?.avatarPortraitUrl,
      employee.user?.avatarCropUrl,
      employee.user?.avatarUrl,
      employeeFaceProfiles?.[0]?.sampleImageUrl,
    ]);
    const documents = await Promise.all(
      employee.documents.map(async (d) => ({
        ...d,
        fileUrl: await this.storage.presignedDownload(d.fileUrl),
      })),
    );

    const employmentHistory = await Promise.all(
      employee.employmentHistory.map(async (entry) => ({
        ...entry,
        createdBy: entry.createdById ? (historyCreatorById.get(entry.createdById) ?? null) : null,
        documents: await Promise.all(
          entry.documents.map(async (document) => ({
            ...document,
            fileUrl: await this.storage.presignedDownload(document.fileUrl),
          })),
        ),
      })),
    );
    const result = { ...employeeRest, photoUrl, documents, employmentHistory };
    if (includeCompensation) return result;

    const {
      taxCode: _taxCode,
      salaryBankName: _salaryBankName,
      salaryBankAccount: _salaryBankAccount,
      basicSalary: _basicSalary,
      spaBonusPercent: _spaBonusPercent,
      salaryHistory: _salaryHistory,
      ...safeProfile
    } = result;
    return {
      ...safeProfile,
      salaryHistory: [],
      employmentHistory: employmentHistory
        .map((entry) => ({
          ...entry,
          changes: Array.isArray(entry.changes)
            ? entry.changes.filter((change: unknown) => {
                if (!change || typeof change !== 'object' || Array.isArray(change)) return true;
                const field = 'field' in change ? change.field : undefined;
                return field !== 'basicSalary' && field !== 'spaBonusPercent';
              })
            : entry.changes,
        }))
        .filter((entry) => !Array.isArray(entry.changes) || entry.changes.length > 0),
    };
  }

  async suggestUsername(fullName: string) {
    const parts = fullName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    const givenName = parts.pop() ?? '';
    const initials = parts.map((part) => part[0]).join('');
    let stem = `${initials}${givenName}`.slice(0, 30);
    if (stem.length < 3) stem = `${stem || 'nv'}01`;

    const existing = await this.prisma.user.findMany({
      where: { username: { startsWith: stem } },
      select: { username: true },
    });
    const usernames = new Set(existing.map(({ username }) => username.toLowerCase()));
    if (!usernames.has(stem)) return { username: stem };

    for (let suffix = 1; ; suffix += 1) {
      const ending = String(suffix).padStart(2, '0');
      const candidate = `${stem.slice(0, 32 - ending.length)}${ending}`;
      if (!usernames.has(candidate)) return { username: candidate };
    }
  }

  async create(
    dto: CreateEmployeeDto,
    ctx: AuditContext,
    canManageCompensation = false,
    canManageAssignments = false,
  ) {
    this.ensureMayManageCompensation(dto, canManageCompensation);
    this.ensureMayManageAssignments(dto, canManageAssignments);
    this.assertIdentityCardKeys(dto);
    const workStatus = dto.workStatus ?? 'PROBATION';
    const joinDate = new Date(dto.joinDate);
    const parsedOfficialDate =
      dto.officialDate !== undefined && dto.officialDate
        ? this.parseDateOnlyInput(dto.officialDate, 'officialDate')
        : null;
    const officialDate =
      workStatus === 'PROBATION'
        ? null
        : dto.officialDate !== undefined
          ? parsedOfficialDate
          : workStatus === 'PERMANENT'
            ? this.dateOnly(joinDate)
            : null;
    const employeeNo = dto.employeeNo ?? (await this.nextEmployeeNo());
    const employee = await this.prisma.$transaction(async (tx) => {
      const clash = await tx.employee.findUnique({ where: { employeeNo } });
      if (clash) throw new BadRequestException('Employee number already exists');
      const passwordPolicy = await this.loadPasswordPolicy();
      if (dto.password !== undefined) {
        assertValidPassword(dto.password, passwordPolicy);
      }
      const usedFallbackPassword = dto.password === undefined;
      const initialPassword = dto.password ?? this.buildFallbackInitialPassword(passwordPolicy);
      const userId = await this.createLoginAccount(
        tx,
        dto.username,
        dto.email,
        dto.phone,
        initialPassword,
        dto.fullName,
        Boolean(
          passwordPolicy.forceChangeOnFirstLogin ||
            usedFallbackPassword ||
            initialPassword === '123456',
        ),
      );
      await this.assertPrimaryBranch(tx, dto.primaryBranchId);
      const resolvedProbationDays =
        dto.probationDays !== undefined
          ? dto.probationDays
          : await this.resolveDefaultProbationDays(tx);
      const resolvedEmploymentType = dto.employmentType ?? 'FULL_TIME';
      const normalizeSpaPercent = (val?: number) =>
        val !== undefined && val > 0 && val < 1 ? Math.round(val * 10000) / 100 : val;
      const normalizedSpaPercent = normalizeSpaPercent(dto.spaBonusPercent);
      const normalizedSpaRate = normalizeSpaPercent(dto.spaBonusRate);
      const resolvedSummarySalary =
        resolvedEmploymentType === 'FULL_TIME'
          ? (dto.monthlySalary ?? dto.basicSalary ?? dto.hourlyRate)
          : (dto.hourlyRate ?? dto.basicSalary ?? dto.monthlySalary);
      const resolvedSummarySpa = normalizedSpaPercent ?? normalizedSpaRate;
      const employee = await tx.employee.create({
        data: {
          employeeNo,
          userId,
          fullName: dto.fullName,
          email: dto.email,
          phone: dto.phone,
          jobTitle: dto.jobTitle ?? 'Nhân viên',
          address: dto.address,
          gender: dto.gender,
          dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : null,
          identityCode: dto.identityCode,
          emergencyContactName: dto.emergencyContactName,
          emergencyContactPhone: dto.emergencyContactPhone,
          taxCode: dto.taxCode,
          salaryBankName: dto.salaryBankName,
          salaryBankAccount: dto.salaryBankAccount,
          basicSalary: resolvedSummarySalary,
          spaBonusPercent: resolvedSummarySpa,
          employmentType: resolvedEmploymentType,
          primaryBranchId: dto.primaryBranchId,
          departmentId: dto.departmentId,
          positionId: dto.positionId,
          workStatus,
          probationDays: resolvedProbationDays,
          joinDate,
          officialDate,
          exitDate: dto.exitDate ? new Date(dto.exitDate) : null,
          photoUrl: dto.photoUrl,
          documents:
            dto.identityCardFrontUrl || dto.identityCardBackUrl
              ? {
                  create: [
                    ...(dto.identityCardFrontUrl
                      ? [
                          {
                            docType: 'OTHER' as const,
                            fileUrl: dto.identityCardFrontUrl,
                            fileName: 'can-cuoc-mat-truoc',
                          },
                        ]
                      : []),
                    ...(dto.identityCardBackUrl
                      ? [
                          {
                            docType: 'OTHER' as const,
                            fileUrl: dto.identityCardBackUrl,
                            fileName: 'can-cuoc-mat-sau',
                          },
                        ]
                      : []),
                  ],
                }
              : undefined,
          jobHistory:
            dto.positionId || dto.departmentId
              ? {
                  create: {
                    positionId: dto.positionId,
                    departmentId: dto.departmentId,
                    startDate: new Date(dto.joinDate),
                    note: 'Initial placement',
                  },
                }
              : undefined,
        },
        select: LIST_SELECT,
      });
      const fixedShiftHours = await this.reconcileAssignments(
        tx,
        employee.id,
        dto.branchIds,
        dto.workScheduleId,
        new Date(dto.joinDate),
      );
      await this.roleAssignments.syncEmployee(tx, {
        userId,
        departmentId: dto.departmentId ?? null,
        positionId: dto.positionId ?? null,
      });
      const hasInitialCompensation =
        canManageCompensation &&
        (dto.hourlyRate !== undefined ||
          dto.monthlySalary !== undefined ||
          dto.seniorityAllowance !== undefined ||
          dto.responsibilityAllowance !== undefined ||
          dto.salesBonusRate !== undefined ||
          dto.spaBonusRate !== undefined ||
          dto.socialInsuranceApplies !== undefined ||
          dto.socialInsuranceSalary !== undefined ||
          dto.basicSalary !== undefined ||
          dto.spaBonusPercent !== undefined);
      if (hasInitialCompensation && typeof tx.employeeCompensation?.create === 'function') {
        const payrollSetting =
          typeof tx.payrollSettings?.findUnique === 'function'
            ? await tx.payrollSettings.findUnique({
                where: { id: 'default' },
                select: { defaultHoursPerWorkUnit: true },
              })
            : null;
        const defaultHoursPerWorkUnit = Number(payrollSetting?.defaultHoursPerWorkUnit ?? 5);
        const resolvedHoursPerWorkUnit =
          fixedShiftHours ??
          dto.hoursPerWorkUnit ??
          (Number.isFinite(defaultHoursPerWorkUnit) && defaultHoursPerWorkUnit > 0
            ? defaultHoursPerWorkUnit
            : 5);
        const resolvedSocialInsuranceApplies = dto.socialInsuranceApplies ?? false;
        const resolvedMonthlySalary =
          resolvedEmploymentType === 'FULL_TIME'
            ? dto.monthlySalary !== undefined
              ? dto.monthlySalary
              : dto.basicSalary !== undefined
                ? dto.basicSalary >= 500000
                  ? dto.basicSalary
                  : Math.round(dto.basicSalary * 30 * resolvedHoursPerWorkUnit * 100) / 100
                : dto.hourlyRate !== undefined
                  ? Math.round(dto.hourlyRate * 30 * resolvedHoursPerWorkUnit * 100) / 100
                  : 0
            : null;
        const resolvedHourlyRate =
          dto.hourlyRate !== undefined
            ? dto.hourlyRate
            : resolvedMonthlySalary !== null
              ? Math.round((resolvedMonthlySalary / (30 * resolvedHoursPerWorkUnit)) * 100) / 100
              : dto.basicSalary !== undefined
                ? dto.basicSalary >= 500000
                  ? Math.round((dto.basicSalary / (30 * resolvedHoursPerWorkUnit)) * 100) / 100
                  : dto.basicSalary
                : 0;
        await tx.employeeCompensation.create({
          data: {
            employeeId: employee.id,
            effectiveFrom: this.dateOnly(joinDate),
            hourlyRate: new Prisma.Decimal(resolvedHourlyRate),
            ...(resolvedMonthlySalary !== null
              ? { monthlySalary: new Prisma.Decimal(resolvedMonthlySalary) }
              : {}),
            hoursPerWorkUnit: new Prisma.Decimal(resolvedHoursPerWorkUnit),
            seniorityAllowance: new Prisma.Decimal(dto.seniorityAllowance ?? 0),
            responsibilityAllowance: new Prisma.Decimal(dto.responsibilityAllowance ?? 0),
            salesBonusRate: new Prisma.Decimal(dto.salesBonusRate ?? 0),
            spaBonusRate: new Prisma.Decimal(normalizedSpaRate ?? normalizedSpaPercent ?? 0),
            socialInsuranceApplies: resolvedSocialInsuranceApplies,
            socialInsuranceSalary: new Prisma.Decimal(
              resolvedSocialInsuranceApplies ? (dto.socialInsuranceSalary ?? 0) : 0,
            ),
            note: 'Mức lương khởi tạo khi tạo nhân viên',
            createdBy: ctx.actorId ?? null,
          },
        });
      }
      const initialValues: Record<string, unknown> = {
        basicSalary: resolvedSummarySalary?.toString() ?? null,
        spaBonusPercent: resolvedSummarySpa?.toString() ?? null,
        employmentType: dto.employmentType ?? 'FULL_TIME',
        jobTitle: dto.jobTitle ?? 'Nhân viên',
        positionId: dto.positionId ?? null,
        departmentId: dto.departmentId ?? null,
        primaryBranchId: dto.primaryBranchId,
        workStatus: dto.workStatus ?? 'PROBATION',
        branchIds: dto.branchIds ?? [],
        workScheduleIds: dto.workScheduleId ? [dto.workScheduleId] : [],
      };
      const initialChanges = await Promise.all(
        Object.entries(initialValues).map(async ([field, value]) => ({
          field,
          before: null,
          after: await this.employmentValue(tx, field, value),
        })),
      );
      await tx.employmentHistory.create({
        data: {
          employeeId: employee.id,
          effectiveDate: this.dateOnly(new Date(dto.joinDate)),
          changeType: 'INITIAL_HIRE',
          reason: 'Ghi nhận thông tin ban đầu khi tiếp nhận nhân viên',
          changes: initialChanges as Prisma.InputJsonValue,
          createdById: ctx.actorId,
        },
      });
      // D2: nhân viên mới (kể cả nhập Excel) cũng phát employee.updated để bên nhận
      // tạo/ghép tài khoản ngay, không phải chờ đối soát định kỳ.
      await this.emitEmployeeWebhook(
        'employee.updated',
        {
          employeeId: employee.id,
          employeeNo: employee.employeeNo,
          fullName: employee.fullName,
          workStatus: employee.workStatus,
          previousWorkStatus: null,
          primaryBranchCode: employee.primaryBranch?.code ?? null,
          updatedAt: new Date().toISOString(),
          deletedAt: null,
        },
        tx,
      );
      return employee;
    });

    await this.audit.record({
      action: 'CREATE',
      entity: 'Employee',
      entityId: employee.id,
      after: employee,
      ctx,
    });
    return employee;
  }

  async update(
    id: string,
    dto: UpdateEmployeeDto,
    ctx: AuditContext,
    canManageCompensation = false,
    canManageAssignments = false,
    canManageScheduleAssignment = canManageAssignments,
  ) {
    if (dto.changeType === 'RETURN_TO_WORK') {
      return this.returnToWork(
        id,
        {
          effectiveDate: dto.effectiveDate ?? vietnamTodayUtcDate().toISOString().slice(0, 10),
          reason: dto.changeReason,
          decisionNumber: dto.decisionNumber,
          workStatus:
            dto.workStatus === 'PROBATION' || dto.workStatus === 'PERMANENT'
              ? dto.workStatus
              : undefined,
          historyDocuments: dto.historyDocuments,
        },
        ctx,
      );
    }

    this.ensureMayManageCompensation(dto, canManageCompensation);
    this.ensureMayManageAssignments(dto, canManageAssignments, canManageScheduleAssignment);
    const before = await this.prisma.employee.findFirst({ where: { id, deletedAt: null } });
    if (!before) throw new NotFoundException('Không tìm thấy nhân viên');

    if (dto.employeeNo && dto.employeeNo !== before.employeeNo) {
      const clash = await this.prisma.employee.findUnique({
        where: { employeeNo: dto.employeeNo },
      });
      if (clash) throw new BadRequestException('Employee number already exists');
    }

    const {
      changeType: _changeType,
      password,
      username,
      branchIds,
      workScheduleId,
      effectiveDate,
      changeReason,
      decisionNumber,
      historyDocuments,
      officialDate: officialDateInput,
      identityCardFrontUrl: _identityCardFrontUrl,
      identityCardBackUrl: _identityCardBackUrl,
      ...employeeData
    } = dto;
    const changeDate = this.dateOnly(effectiveDate ? new Date(effectiveDate) : new Date());
    const scheduledFutureStatus: 'ON_LEAVE' | 'INACTIVE' | null =
      (employeeData.workStatus === 'ON_LEAVE' || employeeData.workStatus === 'INACTIVE') &&
      isActiveWorkStatus(before.workStatus) &&
      effectiveDate &&
      isFutureEffectiveDateVn(changeDate)
        ? employeeData.workStatus
        : null;
    if (scheduledFutureStatus && !changeReason?.trim()) {
      throw new BadRequestException('Nhập lý do thay đổi để lưu vào quá trình làm việc');
    }
    const effectiveEmployeeData: typeof employeeData = scheduledFutureStatus
      ? (({ workStatus: _omitWorkStatus, ...rest }) => rest)(employeeData)
      : employeeData;
    const returningFromInactiveStatus =
      !scheduledFutureStatus &&
      isActiveWorkStatus(effectiveEmployeeData.workStatus) &&
      !isActiveWorkStatus(before.workStatus);
    const immediateDeactivatingStatus =
      !scheduledFutureStatus &&
      (effectiveEmployeeData.workStatus === 'ON_LEAVE' ||
        effectiveEmployeeData.workStatus === 'INACTIVE' ||
        effectiveEmployeeData.workStatus === 'ABANDONED') &&
      before.workStatus !== effectiveEmployeeData.workStatus;
    const resolvedOfficialDate =
      officialDateInput !== undefined
        ? officialDateInput
          ? this.parseDateOnlyInput(officialDateInput, 'officialDate')
          : null
        : before.workStatus === 'PROBATION' && effectiveEmployeeData.workStatus === 'PERMANENT'
          ? changeDate
          : effectiveEmployeeData.workStatus === 'PROBATION' && before.workStatus !== 'PROBATION'
            ? null
            : undefined;
    let purgedFaceSampleKeys: string[] = [];
    const employee = await this.prisma.$transaction(async (tx) => {
      const [previousBranches, previousSchedules] = await Promise.all([
        tx.employeeBranchAssignment.findMany({
          where: { employeeId: id, effectiveTo: null },
          select: { branchId: true },
        }),
        tx.employeeWorkScheduleAssignment.findMany({
          where: { employeeId: id, effectiveTo: null },
          select: { workScheduleId: true },
        }),
      ]);
      if (
        username !== undefined ||
        dto.fullName !== undefined ||
        dto.email !== undefined ||
        dto.phone !== undefined ||
        password !== undefined
      ) {
        if (!before.userId)
          throw new BadRequestException(
            'Employee account is missing; reconcile the account before editing login details',
          );
        const userData: Prisma.UserUpdateInput = {};
        if (username !== undefined) userData.username = this.normalizeUsername(username);
        if (dto.fullName !== undefined) userData.fullName = dto.fullName.trim();
        if (dto.email !== undefined) userData.email = dto.email.trim().toLowerCase();
        if (dto.phone !== undefined) {
          const normalizedPhone = dto.phone ? normalizeVietnamesePhone(dto.phone) : null;
          if (dto.phone && !normalizedPhone)
            throw new BadRequestException('Số điện thoại đăng nhập phải là số Việt Nam hợp lệ');
          userData.phone = normalizedPhone;
        }
        if (password !== undefined) {
          const passwordPolicy = await this.loadPasswordPolicy();
          assertValidPassword(password, passwordPolicy);
          userData.passwordHash = await argon2.hash(password, { type: argon2.argon2id });
          userData.mustChangePassword = Boolean(
            passwordPolicy.forceChangeOnAdminReset || password === '123456',
          );
          userData.passwordChangedAt = new Date();
        }
        const updatedLoginUser = await tx.user.update({
          where: { id: before.userId },
          data: userData,
          select: { id: true, username: true, email: true, phone: true },
        });
        if (password !== undefined) {
          this.ipSecurity?.unlockAccount({
            userId: updatedLoginUser.id,
            username: updatedLoginUser.username,
            email: updatedLoginUser.email,
            phone: updatedLoginUser.phone,
          });
        }
        await tx.refreshToken.updateMany({
          where: { userId: before.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      const employeeUpdateData: Prisma.EmployeeUncheckedUpdateInput = {
        ...effectiveEmployeeData,
        dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : undefined,
        joinDate: dto.joinDate ? new Date(dto.joinDate) : undefined,
        ...(resolvedOfficialDate !== undefined ? { officialDate: resolvedOfficialDate } : {}),
        ...(scheduledFutureStatus
          ? {
              exitDate: changeDate,
              terminatedAt: null,
              terminationReason:
                scheduledFutureStatus === 'INACTIVE' ? (changeReason?.trim() ?? null) : null,
            }
          : returningFromInactiveStatus ||
              (effectiveEmployeeData.workStatus === 'ON_LEAVE' && dto.exitDate === undefined)
            ? {
                exitDate: null,
                terminatedAt: null,
                terminationReason: null,
              }
            : {
                exitDate: dto.exitDate ? new Date(dto.exitDate) : undefined,
              }),
      };
      const employee = await tx.employee.update({
        where: { id },
        data: employeeUpdateData,
        select: {
          ...LIST_SELECT,
          updatedAt: true,
          deletedAt: true,
        },
      });
      if (immediateDeactivatingStatus && before.userId && typeof tx.user?.update === 'function') {
        await this.ensureNotLastActiveSuperAdmin(tx, before.userId);
        await tx.user.update({ where: { id: before.userId }, data: { isActive: false } });
        if (typeof tx.refreshToken?.updateMany === 'function') {
          await tx.refreshToken.updateMany({
            where: { userId: before.userId, revokedAt: null },
            data: { revokedAt: new Date() },
          });
        }
      } else if (
        returningFromInactiveStatus &&
        before.userId &&
        typeof tx.user?.update === 'function'
      ) {
        const unlockedUser = await tx.user.update({
          where: { id: before.userId },
          data: { isActive: true },
          select: { id: true, username: true, email: true, phone: true },
        });
        this.ipSecurity?.unlockAccount({
          userId: unlockedUser.id,
          username: unlockedUser.username,
          email: unlockedUser.email,
          phone: unlockedUser.phone,
        });
      }
      await this.assertPrimaryBranch(tx, dto.primaryBranchId);
      await this.reconcileAssignments(tx, id, branchIds, workScheduleId, changeDate);
      if (before.userId) {
        await this.roleAssignments.syncEmployee(tx, {
          userId: before.userId,
          departmentId:
            effectiveEmployeeData.departmentId !== undefined
              ? effectiveEmployeeData.departmentId
              : before.departmentId,
          positionId:
            effectiveEmployeeData.positionId !== undefined
              ? effectiveEmployeeData.positionId
              : before.positionId,
        });
      }

      const trackedValues: Record<string, { before: unknown; after: unknown }> = {
        basicSalary: {
          before: before.basicSalary === null ? null : Number(before.basicSalary).toFixed(2),
          after:
            effectiveEmployeeData.basicSalary !== undefined
              ? effectiveEmployeeData.basicSalary === null
                ? null
                : Number(effectiveEmployeeData.basicSalary).toFixed(2)
              : before.basicSalary === null
                ? null
                : Number(before.basicSalary).toFixed(2),
        },
        spaBonusPercent: {
          before:
            before.spaBonusPercent === null ? null : Number(before.spaBonusPercent).toFixed(2),
          after:
            effectiveEmployeeData.spaBonusPercent !== undefined
              ? effectiveEmployeeData.spaBonusPercent === null
                ? null
                : Number(effectiveEmployeeData.spaBonusPercent).toFixed(2)
              : before.spaBonusPercent === null
                ? null
                : Number(before.spaBonusPercent).toFixed(2),
        },
        employmentType: {
          before: before.employmentType,
          after: effectiveEmployeeData.employmentType ?? before.employmentType,
        },
        probationDays: {
          before: before.probationDays,
          after: effectiveEmployeeData.probationDays ?? before.probationDays,
        },
        jobTitle: {
          before: before.jobTitle,
          after: effectiveEmployeeData.jobTitle ?? before.jobTitle,
        },
        positionId: {
          before: before.positionId,
          after: effectiveEmployeeData.positionId ?? before.positionId,
        },
        departmentId: {
          before: before.departmentId,
          after: effectiveEmployeeData.departmentId ?? before.departmentId,
        },
        primaryBranchId: {
          before: before.primaryBranchId,
          after: effectiveEmployeeData.primaryBranchId ?? before.primaryBranchId,
        },
        workStatus: {
          before: before.workStatus,
          after: effectiveEmployeeData.workStatus ?? before.workStatus,
        },
        branchIds: {
          before: previousBranches.map((item) => item.branchId).sort(),
          after: branchIds?.slice().sort() ?? previousBranches.map((item) => item.branchId).sort(),
        },
        workScheduleIds: {
          before: previousSchedules.map((item) => item.workScheduleId).sort(),
          after:
            workScheduleId !== undefined
              ? workScheduleId
                ? [workScheduleId]
                : []
              : previousSchedules.map((item) => item.workScheduleId).sort(),
        },
      };
      const changes = await Promise.all(
        Object.entries(trackedValues)
          .filter(([, value]) => JSON.stringify(value.before) !== JSON.stringify(value.after))
          .map(async ([field, value]) => ({
            field,
            before: await this.employmentValue(tx, field, value.before),
            after: await this.employmentValue(tx, field, value.after),
          })),
      );
      if (scheduledFutureStatus) {
        const scheduledChanges = [
          {
            field: 'scheduledWorkStatus',
            before: await this.employmentValue(tx, 'workStatus', before.workStatus),
            after: await this.employmentValue(tx, 'workStatus', scheduledFutureStatus),
          },
          {
            field: 'exitDate',
            before: before.exitDate ? formatVnDateFromUtcDate(before.exitDate) : null,
            after: formatVnDateFromUtcDate(changeDate),
          },
          ...changes,
        ];
        const history = await tx.employmentHistory.create({
          data: {
            employeeId: id,
            effectiveDate: changeDate,
            changeType:
              scheduledFutureStatus === 'ON_LEAVE' ? 'SCHEDULED_LEAVE' : 'SCHEDULED_TERMINATION',
            reason: changeReason!.trim(),
            decisionNumber: decisionNumber?.trim() || null,
            changes: scheduledChanges as Prisma.InputJsonValue,
            createdById: ctx.actorId,
          },
        });
        if (historyDocuments?.length) {
          await tx.employeeDocument.createMany({
            data: historyDocuments.map((document) => ({
              employeeId: id,
              historyId: history.id,
              docType: 'OTHER' as const,
              fileUrl: document.fileUrl,
              fileName: document.fileName,
            })),
          });
        }
      } else if (changes.length) {
        if (!changeReason?.trim())
          throw new BadRequestException('Nhập lý do thay đổi để lưu vào quá trình làm việc');
        const history = await tx.employmentHistory.create({
          data: {
            employeeId: id,
            effectiveDate: changeDate,
            changeType: this.employmentChangeType(changes.map((change) => change.field)),
            reason: changeReason.trim(),
            decisionNumber: decisionNumber?.trim() || null,
            changes: changes as Prisma.InputJsonValue,
            createdById: ctx.actorId,
          },
        });
        if (historyDocuments?.length) {
          await tx.employeeDocument.createMany({
            data: historyDocuments.map((document) => ({
              employeeId: id,
              historyId: history.id,
              docType: 'OTHER' as const,
              fileUrl: document.fileUrl,
              fileName: document.fileName,
            })),
          });
        }
        if (
          changes.some((change) =>
            ['positionId', 'departmentId', 'jobTitle'].includes(change.field),
          )
        ) {
          const previousEnd = new Date(changeDate);
          previousEnd.setUTCDate(previousEnd.getUTCDate() - 1);
          await tx.jobHistory.updateMany({
            where: { employeeId: id, endDate: null },
            data: { endDate: previousEnd },
          });
          await tx.jobHistory.create({
            data: {
              employeeId: id,
              positionId:
                effectiveEmployeeData.positionId !== undefined
                  ? effectiveEmployeeData.positionId
                  : before.positionId,
              departmentId:
                effectiveEmployeeData.departmentId !== undefined
                  ? effectiveEmployeeData.departmentId
                  : before.departmentId,
              startDate: changeDate,
              note: changeReason.trim(),
            },
          });
        }
        if (
          trackedValues.basicSalary.before !== trackedValues.basicSalary.after &&
          trackedValues.basicSalary.after !== null
        ) {
          await tx.salaryHistory.create({
            data: {
              employeeId: id,
              amount: new Prisma.Decimal(String(trackedValues.basicSalary.after)),
              currency: 'VND',
              effectiveDate: changeDate,
              reason: changeReason.trim(),
            },
          });
        }
      }
      const nextStatus = effectiveEmployeeData.workStatus ?? before.workStatus;
      if (
        !scheduledFutureStatus &&
        (nextStatus === 'INACTIVE' || nextStatus === 'ABANDONED') &&
        before.workStatus !== nextStatus &&
        typeof tx.faceProfile?.findMany === 'function' &&
        typeof tx.faceProfile?.deleteMany === 'function'
      ) {
        const faceProfiles = await tx.faceProfile.findMany({
          where: { employeeId: id },
          select: { sampleImageUrl: true },
        });
        purgedFaceSampleKeys = faceProfiles
          .map((profile) => profile.sampleImageUrl)
          .filter(
            (key): key is string =>
              typeof key === 'string' &&
              key.length > 0 &&
              !key.startsWith('data:') &&
              !key.startsWith('http'),
          );
        if (faceProfiles.length) {
          await tx.faceProfile.deleteMany({ where: { employeeId: id } });
        }
      }
      const webhookPayload = {
        employeeId: employee.id,
        employeeNo: employee.employeeNo,
        fullName: employee.fullName,
        workStatus: employee.workStatus,
        previousWorkStatus: before.workStatus,
        primaryBranchCode: employee.primaryBranch?.code ?? null,
        updatedAt: this.toIsoTimestamp(employee.updatedAt) ?? new Date().toISOString(),
        deletedAt: this.toIsoTimestamp(employee.deletedAt),
      };
      await this.emitEmployeeWebhook('employee.updated', webhookPayload, tx);
      if (employee.workStatus !== before.workStatus) {
        await this.emitEmployeeWebhook('employee.status_changed', webhookPayload, tx);
      }
      return employee;
    });

    if (purgedFaceSampleKeys.length) {
      if (this.storageCleanup) {
        await this.storageCleanup.enqueueMany(
          purgedFaceSampleKeys,
          'EMPLOYEE_OFFBOARDED_FACE_PURGE',
        );
      } else if (typeof this.storage?.remove === 'function') {
        await Promise.all(purgedFaceSampleKeys.map((key) => this.storage.remove(key)));
      }
    }

    if (
      this.storageCleanup &&
      employeeData.photoUrl !== undefined &&
      before.photoUrl &&
      before.photoUrl !== employee.photoUrl
    ) {
      await this.storageCleanup.enqueue(before.photoUrl, 'EMPLOYEE_PHOTO_REPLACED', ctx.actorId);
    }
    await this.audit.record({
      action: 'UPDATE',
      entity: 'Employee',
      entityId: id,
      before: this.auditSnapshot(before),
      after: employee,
      ctx,
    });
    const payrollRelevantChanged =
      dto.employmentType !== undefined ||
      dto.joinDate !== undefined ||
      dto.probationDays !== undefined ||
      officialDateInput !== undefined ||
      resolvedOfficialDate !== undefined ||
      dto.workStatus !== undefined ||
      dto.primaryBranchId !== undefined ||
      dto.employeeNo !== undefined ||
      dto.fullName !== undefined ||
      dto.exitDate !== undefined ||
      workScheduleId !== undefined;
    if (payrollRelevantChanged) {
      await this.safeMarkPayslipDraftsForEmployees([id], 'employees:update');
    }
    return employee;
  }

  private async safeMarkPayslipDraftsForEmployees(
    employeeIds: string[],
    reason: string,
  ): Promise<void> {
    if (!this.payslipSync || employeeIds.length === 0) return;
    try {
      await this.payslipSync.markDraftsForEmployees(employeeIds, reason);
    } catch (error) {
      this.logger.warn(
        `EmployeesService payslip sync failed (${reason}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private employmentChangeType(fields: string[]) {
    if (fields.some((field) => ['basicSalary', 'spaBonusPercent'].includes(field)))
      return 'COMPENSATION';
    if (fields.some((field) => ['positionId', 'departmentId', 'jobTitle'].includes(field)))
      return 'POSITION';
    if (fields.some((field) => ['primaryBranchId', 'branchIds'].includes(field))) return 'BRANCH';
    if (fields.includes('workScheduleIds')) return 'SCHEDULE';
    if (fields.includes('workStatus')) return 'WORK_STATUS';
    return 'EMPLOYMENT_TERMS';
  }

  private async employmentValue(
    tx: Prisma.TransactionClient,
    field: string,
    value: unknown,
  ): Promise<string | null> {
    if (value === null || value === undefined || value === '') return null;
    if (field === 'basicSalary') return `${Number(value).toLocaleString('vi-VN')}đ`;
    if (field === 'spaBonusPercent') return `${value}%`;
    if (field === 'probationDays') return `${value} ngày`;
    const lookup = async (
      ids: string[],
      kind: 'branch' | 'schedule' | 'position' | 'department',
    ) => {
      if (!ids.length) return [];
      if (kind === 'branch')
        return (
          await tx.branch.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
        ).map((item) => item.name);
      if (kind === 'schedule')
        return (
          await tx.workSchedule.findMany({
            where: { id: { in: ids } },
            select: { id: true, name: true },
          })
        ).map((item) => item.name);
      if (kind === 'position')
        return (
          await tx.position.findMany({
            where: { id: { in: ids } },
            select: { id: true, title: true },
          })
        ).map((item) => item.title);
      return (
        await tx.department.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        })
      ).map((item) => item.name);
    };
    if (field === 'primaryBranchId' || field === 'positionId' || field === 'departmentId') {
      const kind =
        field === 'primaryBranchId' ? 'branch' : field === 'positionId' ? 'position' : 'department';
      return (await lookup([String(value)], kind))[0] ?? String(value);
    }
    if (field === 'branchIds' || field === 'workScheduleIds') {
      const names = await lookup(value as string[], field === 'branchIds' ? 'branch' : 'schedule');
      return names.length ? names.join(', ') : null;
    }
    if (field === 'employmentType')
      return value === 'FULL_TIME' ? 'Toàn thời gian' : 'Bán thời gian';
    if (field === 'workStatus')
      return (
        (
          {
            PROBATION: 'Thử việc',
            PERMANENT: 'Chính thức',
            CONTRACT: 'Hợp đồng',
            ON_LEAVE: 'Tạm nghỉ',
            INACTIVE: 'Thôi việc',
            ABANDONED: 'Bỏ việc',
          } as Record<string, string>
        )[String(value)] ?? String(value)
      );
    return String(value);
  }

  buildEmployeeReadScopeWhere(access?: EmployeeReadScope): Prisma.EmployeeWhereInput | null {
    return this.employeeReadScopeWhere(access);
  }

  private employeeReadScopeWhere(access?: EmployeeReadScope): Prisma.EmployeeWhereInput | null {
    if (!access || access.scope === 'ALL') return null;
    if (access.scope === 'SELF') return { id: access.employeeId ?? '__no_employee__' };
    if (access.scope === 'NONE' || !access.branchIds.length) return { id: '__no_employee__' };
    return {
      OR: [
        { primaryBranchId: { in: access.branchIds } },
        {
          branchAssignments: {
            some: {
              branchId: { in: access.branchIds },
              effectiveFrom: { lte: access.to },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: access.from } }],
            },
          },
        },
      ],
    };
  }

  async getDeletionEligibility(id: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, fullName: true, userId: true },
    });
    if (!employee) throw new NotFoundException('Không tìm thấy nhân viên');
    return this.deletionEligibility(this.prisma, employee);
  }

  /** Permanently delete only a demo/empty employee with no business history. */
  async remove(id: string, ctx: AuditContext) {
    const result = await this.prisma.$transaction(async (tx) => {
      const employee = await tx.employee.findFirst({
        where: { id, deletedAt: null },
        select: {
          id: true,
          fullName: true,
          userId: true,
          employeeNo: true,
          workStatus: true,
          primaryBranch: { select: { code: true } },
        },
      });
      if (!employee) throw new NotFoundException('Không tìm thấy nhân viên');
      const eligibility = await this.deletionEligibility(tx, employee);
      if (!eligibility.canDelete) {
        throw new ConflictException({
          code: 'EMPLOYEE_HAS_HISTORY',
          message: 'Nhân viên có lịch sử nghiệp vụ; hãy dùng chức năng cho thôi việc.',
          eligibility,
        });
      }

      const deletedAt = new Date();
      await tx.employee.delete({ where: { id } });
      if (employee.userId) {
        await this.ensureNotLastActiveSuperAdmin(tx, employee.userId);
        await tx.user.update({
          where: { id: employee.userId },
          data: { isActive: false, deletedAt },
        });
        await tx.refreshToken.updateMany({
          where: { userId: employee.userId, revokedAt: null },
          data: { revokedAt: deletedAt },
        });
      }
      await this.emitEmployeeWebhook(
        'employee.terminated',
        {
          employeeId: employee.id,
          employeeNo: employee.employeeNo,
          fullName: employee.fullName,
          workStatus: 'INACTIVE',
          previousWorkStatus: employee.workStatus,
          primaryBranchCode: employee.primaryBranch?.code ?? null,
          updatedAt: deletedAt.toISOString(),
          deletedAt: deletedAt.toISOString(),
        },
        tx,
      );
      return employee;
    });
    await this.audit.record({
      action: 'DELETE',
      entity: 'Employee',
      entityId: id,
      before: result,
      ctx,
    });
    return { success: true };
  }

  /**
   * Irreversibly removes an employee and the linked account. This deliberately
   * differs from terminate(): no employee-owned HR, attendance or payroll data
   * survives. Shared business records are detached rather than deleted.
   */
  async permanentlyDelete(
    id: string,
    currentPassword: string,
    ctx: AuditContext & { actorRoles: string[]; isSuperAdmin?: boolean },
  ) {
    if (!ctx.isSuperAdmin) {
      throw new ForbiddenException('Chỉ admin mới được xóa vĩnh viễn nhân viên');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const [actor, employee] = await Promise.all([
        tx.user.findFirst({
          where: { id: ctx.actorId, deletedAt: null, isActive: true },
          select: { id: true, passwordHash: true },
        }),
        tx.employee.findFirst({
          where: { id, deletedAt: null },
          select: {
            id: true,
            employeeNo: true,
            fullName: true,
            workStatus: true,
            userId: true,
            photoUrl: true,
            primaryBranch: { select: { code: true } },
            user: { select: { avatarUrl: true, avatarPortraitUrl: true, avatarCropUrl: true } },
          },
        }),
      ]);
      if (!actor || !(await argon2.verify(actor.passwordHash, currentPassword))) {
        throw new ForbiddenException('Mật khẩu xác nhận không đúng');
      }
      if (!employee) throw new NotFoundException('Không tìm thấy nhân viên');
      if (employee.userId === ctx.actorId) {
        throw new BadRequestException('Không thể tự xóa tài khoản admin đang đăng nhập');
      }

      await this.ensureNotLastActiveSuperAdmin(tx, employee.userId);

      const [documents, faceProfiles, attendances, corrections, leaveRequests, assets] =
        await Promise.all([
          tx.employeeDocument.findMany({ where: { employeeId: id }, select: { fileUrl: true } }),
          tx.faceProfile.findMany({ where: { employeeId: id }, select: { sampleImageUrl: true } }),
          tx.attendance.findMany({
            where: { employeeId: id },
            select: {
              checkInPhotoUrl: true,
              checkOutPhotoUrl: true,
              approvalEvidencePhotoUrls: true,
              sessions: { select: { checkInPhotoUrl: true, checkOutPhotoUrl: true } },
            },
          }),
          tx.attendanceCorrectionRequest.findMany({
            where: { employeeId: id },
            select: { evidencePhotoUrl: true, evidencePhotoUrls: true },
          }),
          tx.leaveRequest.findMany({
            where: { employeeId: id },
            select: { documentUrl: true, evidencePhotoUrls: true },
          }),
          tx.employeeAsset.findMany({ where: { employeeId: id }, select: { imageUrl: true } }),
        ]);

      const fileKeys = [
        employee.photoUrl,
        employee.user?.avatarUrl,
        employee.user?.avatarPortraitUrl,
        employee.user?.avatarCropUrl,
        ...assets.map((asset) => asset.imageUrl),
        ...documents.map((document) => document.fileUrl),
        ...faceProfiles.map((profile) => profile.sampleImageUrl),
        ...attendances.flatMap((attendance) => [
          attendance.checkInPhotoUrl,
          attendance.checkOutPhotoUrl,
          ...attendance.approvalEvidencePhotoUrls,
          ...attendance.sessions.flatMap((session) => [
            session.checkInPhotoUrl,
            session.checkOutPhotoUrl,
          ]),
        ]),
        ...corrections.flatMap((request) => [
          request.evidencePhotoUrl,
          ...request.evidencePhotoUrls,
        ]),
        ...leaveRequests.flatMap((request) => [request.documentUrl, ...request.evidencePhotoUrls]),
      ].filter(
        (key): key is string =>
          typeof key === 'string' &&
          key.length > 0 &&
          !key.startsWith('data:') &&
          !key.startsWith('http'),
      );

      // Project manager references are scalar owner IDs, not foreign keys.
      // Preserve shared records while preventing them from retaining a deleted identity.
      await Promise.all([
        tx.project.updateMany({ where: { managerId: id }, data: { managerId: null } }),
        tx.integrationKpiEvent.deleteMany({ where: { employeeId: id } }),
        tx.folder.updateMany({ where: { ownerId: employee.userId }, data: { ownerId: null } }),
        tx.document.updateMany({ where: { ownerId: employee.userId }, data: { ownerId: null } }),
        tx.documentVersion.updateMany({
          where: { uploadedById: employee.userId },
          data: { uploadedById: null },
        }),
        tx.conversation.updateMany({
          where: { createdById: employee.userId },
          data: { createdById: null },
        }),
        tx.integrationApiKey.updateMany({
          where: { createdById: employee.userId },
          data: { createdById: null },
        }),
        tx.integrationWebhookSubscription.updateMany({
          where: { createdById: employee.userId },
          data: { createdById: null },
        }),
      ]);

      // Employee-owned history and relation rows use cascade rules in Prisma.
      // Delete employee first because Employee.user is intentionally RESTRICT.
      await tx.employee.delete({ where: { id } });
      await tx.user.delete({ where: { id: employee.userId } });

      const deletedAt = new Date().toISOString();
      await this.emitEmployeeWebhook(
        'employee.terminated',
        {
          employeeId: employee.id,
          employeeNo: employee.employeeNo,
          fullName: employee.fullName,
          workStatus: 'INACTIVE',
          previousWorkStatus: employee.workStatus,
          primaryBranchCode: employee.primaryBranch?.code ?? null,
          updatedAt: deletedAt,
          deletedAt,
        },
        tx,
      );

      return { employee, fileKeys };
    });

    if (this.storageCleanup) {
      await this.storageCleanup.enqueueMany(result.fileKeys, 'EMPLOYEE_PERMANENTLY_DELETED');
    } else {
      await Promise.all(result.fileKeys.map((key) => this.storage.remove(key)));
    }
    await this.audit.record({
      action: 'DELETE',
      entity: 'Employee',
      entityId: id,
      before: {
        employeeNo: result.employee.employeeNo,
        fullName: result.employee.fullName,
        permanent: true,
      },
      after: { permanentlyDeleted: true },
      ctx,
    });
    return { success: true };
  }

  async terminate(id: string, dto: TerminateEmployeeDto, ctx: AuditContext) {
    const before = await this.prisma.employee.findFirst({ where: { id, deletedAt: null } });
    if (!before) throw new NotFoundException('Không tìm thấy nhân viên');
    if (before.workStatus === 'INACTIVE') throw new BadRequestException('Nhân viên đã thôi việc');

    const terminationDate = this.dateOnly(new Date(dto.terminationDate));
    const isFutureTermination =
      isFutureEffectiveDateVn(terminationDate) && isActiveWorkStatus(before.workStatus);

    if (isFutureTermination) {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.employee.update({
          where: { id },
          data: {
            exitDate: terminationDate,
            terminatedAt: null,
            terminationReason: dto.terminationReason.trim(),
          },
          select: {
            id: true,
            employeeNo: true,
            fullName: true,
            workStatus: true,
            updatedAt: true,
            deletedAt: true,
            primaryBranch: { select: { code: true } },
          },
        });
        const history = await tx.employmentHistory.create({
          data: {
            employeeId: id,
            effectiveDate: terminationDate,
            changeType: 'SCHEDULED_TERMINATION',
            reason: dto.terminationReason.trim(),
            decisionNumber: dto.decisionNumber?.trim() || null,
            changes: [
              {
                field: 'scheduledWorkStatus',
                before: await this.employmentValue(tx, 'workStatus', before.workStatus),
                after: 'Thôi việc',
              },
              {
                field: 'exitDate',
                before: before.exitDate ? formatVnDateFromUtcDate(before.exitDate) : null,
                after: formatVnDateFromUtcDate(terminationDate),
              },
            ],
            createdById: ctx.actorId,
          },
        });
        if (dto.historyDocuments?.length) {
          await tx.employeeDocument.createMany({
            data: dto.historyDocuments.map((document) => ({
              employeeId: id,
              historyId: history.id,
              docType: 'OTHER' as const,
              fileUrl: document.fileUrl,
              fileName: document.fileName,
            })),
          });
        }
        await this.emitEmployeeWebhook(
          'employee.updated',
          {
            employeeId: updated?.id ?? before.id,
            employeeNo: updated?.employeeNo ?? before.employeeNo,
            fullName: updated?.fullName ?? before.fullName,
            workStatus: updated?.workStatus ?? before.workStatus,
            previousWorkStatus: before.workStatus,
            primaryBranchCode: updated?.primaryBranch?.code ?? null,
            updatedAt: this.toIsoTimestamp(updated?.updatedAt) ?? new Date().toISOString(),
            deletedAt: this.toIsoTimestamp(updated?.deletedAt),
          },
          tx,
        );
      });
      await this.audit.record({
        action: 'UPDATE',
        entity: 'Employee',
        entityId: id,
        before,
        after: {
          scheduledTermination: true,
          terminationDate: dto.terminationDate,
          terminationReason: dto.terminationReason.trim(),
        },
        ctx,
      });
      await this.safeMarkPayslipDraftsForEmployees([id], 'employees:schedule-terminate');
      return {
        success: true,
        scheduled: true,
        effectiveDate: terminationDate.toISOString().slice(0, 10),
      };
    }

    const lastActiveDate = new Date(terminationDate);
    lastActiveDate.setUTCDate(lastActiveDate.getUTCDate() - 1);
    let purgedFaceSampleKeys: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      if (
        typeof tx.faceProfile?.findMany === 'function' &&
        typeof tx.faceProfile?.deleteMany === 'function'
      ) {
        const faceProfiles = await tx.faceProfile.findMany({
          where: { employeeId: id },
          select: { sampleImageUrl: true },
        });
        purgedFaceSampleKeys = faceProfiles
          .map((profile) => profile.sampleImageUrl)
          .filter(
            (key): key is string =>
              typeof key === 'string' &&
              key.length > 0 &&
              !key.startsWith('data:') &&
              !key.startsWith('http'),
          );
        if (faceProfiles.length) {
          await tx.faceProfile.deleteMany({ where: { employeeId: id } });
        }
      }
      const updated = await tx.employee.update({
        where: { id },
        data: {
          workStatus: 'INACTIVE',
          exitDate: terminationDate,
          terminatedAt: new Date(),
          terminationReason: dto.terminationReason.trim(),
        },
        select: {
          id: true,
          employeeNo: true,
          fullName: true,
          workStatus: true,
          updatedAt: true,
          deletedAt: true,
          primaryBranch: { select: { code: true } },
        },
      });
      const history = await tx.employmentHistory.create({
        data: {
          employeeId: id,
          effectiveDate: this.dateOnly(terminationDate),
          changeType: 'WORK_STATUS',
          reason: dto.terminationReason.trim(),
          decisionNumber: dto.decisionNumber?.trim() || null,
          changes: [
            {
              field: 'workStatus',
              before: await this.employmentValue(tx, 'workStatus', before.workStatus),
              after: 'Thôi việc',
            },
          ],
          createdById: ctx.actorId,
        },
      });
      if (dto.historyDocuments?.length) {
        await tx.employeeDocument.createMany({
          data: dto.historyDocuments.map((document) => ({
            employeeId: id,
            historyId: history.id,
            docType: 'OTHER' as const,
            fileUrl: document.fileUrl,
            fileName: document.fileName,
          })),
        });
      }
      await tx.employeeBranchAssignment.updateMany({
        where: {
          employeeId: id,
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: terminationDate } }],
        },
        data: { effectiveTo: lastActiveDate },
      });
      await tx.employeeWorkScheduleAssignment.deleteMany({
        where: { employeeId: id, effectiveFrom: { gte: terminationDate } },
      });
      await tx.employeeWorkScheduleAssignment.updateMany({
        where: {
          employeeId: id,
          effectiveFrom: { lt: terminationDate },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: terminationDate } }],
        },
        data: { effectiveTo: lastActiveDate },
      });
      await tx.employeeDailySchedule.deleteMany({
        where: { employeeId: id, workDate: { gte: terminationDate } },
      });
      await tx.employeeScheduleOverride.deleteMany({
        where: { employeeId: id, workDate: { gte: terminationDate } },
      });
      if (before.userId) {
        await this.ensureNotLastActiveSuperAdmin(tx, before.userId);
        await tx.user.update({ where: { id: before.userId }, data: { isActive: false } });
        await tx.refreshToken.updateMany({
          where: { userId: before.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await this.emitEmployeeWebhook(
        'employee.terminated',
        {
          employeeId: updated?.id ?? before.id,
          employeeNo: updated?.employeeNo ?? before.employeeNo,
          fullName: updated?.fullName ?? before.fullName,
          workStatus: updated?.workStatus ?? 'INACTIVE',
          previousWorkStatus: before.workStatus,
          primaryBranchCode: updated?.primaryBranch?.code ?? null,
          updatedAt: this.toIsoTimestamp(updated?.updatedAt) ?? new Date().toISOString(),
          deletedAt: this.toIsoTimestamp(updated?.deletedAt),
        },
        tx,
      );
    });
    if (purgedFaceSampleKeys.length) {
      await this.enqueuePurgedFaceKeys(purgedFaceSampleKeys, 'EMPLOYEE_TERMINATED_FACE_PURGE');
    }
    await this.audit.record({
      action: 'UPDATE',
      entity: 'Employee',
      entityId: id,
      before,
      after: {
        terminated: true,
        terminationDate: dto.terminationDate,
        terminationReason: dto.terminationReason.trim(),
      },
      ctx,
    });
    await this.safeMarkPayslipDraftsForEmployees([id], 'employees:terminate');
    return { success: true };
  }

  private resolveReturnWorkStatus(
    before: {
      workStatus: string;
      officialDate?: Date | null;
      joinDate?: Date | null;
      probationDays?: number | null;
    },
    effectiveDate: Date,
    requested?: 'PROBATION' | 'PERMANENT',
  ): 'PROBATION' | 'PERMANENT' {
    if (requested === 'PROBATION' || requested === 'PERMANENT') {
      return requested;
    }
    if (isActiveWorkStatus(before.workStatus)) {
      return before.workStatus;
    }
    if (before.officialDate) {
      return 'PERMANENT';
    }
    if (before.joinDate) {
      const joinDate = this.dateOnly(before.joinDate);
      const probationEnd = new Date(joinDate);
      probationEnd.setUTCDate(probationEnd.getUTCDate() + Math.max(0, before.probationDays ?? 0));
      if (effectiveDate.getTime() < probationEnd.getTime()) {
        return 'PROBATION';
      }
    }
    return 'PERMANENT';
  }

  async returnToWork(id: string, dto: ReturnToWorkDto, ctx: AuditContext) {
    const before = await this.prisma.employee.findFirst({
      where: { id, deletedAt: null },
      include: {
        user: { select: { id: true, username: true, email: true, phone: true, isActive: true } },
      },
    });
    if (!before) throw new NotFoundException('Không tìm thấy nhân viên');

    const hasScheduledExit = Boolean(before.exitDate);
    const userLocked = Boolean(before.user && !before.user.isActive);
    if (isActiveWorkStatus(before.workStatus) && !hasScheduledExit && !userLocked) {
      throw new BadRequestException(
        'Nhân viên hiện đang làm việc bình thường và không có lịch sắp nghỉ',
      );
    }

    const effectiveDate = this.parseDateOnlyInput(dto.effectiveDate, 'effectiveDate');
    const targetWorkStatus = this.resolveReturnWorkStatus(before, effectiveDate, dto.workStatus);
    const reason = dto.reason?.trim() || 'Quay lại làm việc';

    const employee = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.employee.update({
        where: { id },
        data: {
          workStatus: targetWorkStatus,
          exitDate: null,
          terminatedAt: null,
          terminationReason: null,
        },
        select: {
          ...LIST_SELECT,
          updatedAt: true,
          deletedAt: true,
        },
      });

      if (before.userId && typeof tx.user?.update === 'function') {
        const unlockedUser = await tx.user.update({
          where: { id: before.userId },
          data: { isActive: true },
          select: { id: true, username: true, email: true, phone: true },
        });
        this.ipSecurity?.unlockAccount({
          userId: unlockedUser.id,
          username: unlockedUser.username,
          email: unlockedUser.email,
          phone: unlockedUser.phone,
        });
      }

      if (
        before.primaryBranchId &&
        typeof tx.employeeBranchAssignment?.findFirst === 'function' &&
        typeof tx.employeeBranchAssignment?.create === 'function'
      ) {
        const activeBranch = await tx.employeeBranchAssignment.findFirst({
          where: { employeeId: id, branchId: before.primaryBranchId, effectiveTo: null },
          select: { id: true },
        });
        if (!activeBranch) {
          const sameDayBranch = await tx.employeeBranchAssignment.findFirst({
            where: {
              employeeId: id,
              branchId: before.primaryBranchId,
              effectiveFrom: effectiveDate,
            },
            select: { id: true },
          });
          if (sameDayBranch && typeof tx.employeeBranchAssignment.update === 'function') {
            await tx.employeeBranchAssignment.update({
              where: { id: sameDayBranch.id },
              data: { effectiveTo: null },
            });
          } else {
            await tx.employeeBranchAssignment.create({
              data: {
                employeeId: id,
                branchId: before.primaryBranchId,
                effectiveFrom: effectiveDate,
              },
            });
          }
        }
      }

      const changes: Array<{ field: string; before: unknown; after: unknown }> = [];
      if (before.workStatus !== targetWorkStatus) {
        changes.push({
          field: 'workStatus',
          before: await this.employmentValue(tx, 'workStatus', before.workStatus),
          after: await this.employmentValue(tx, 'workStatus', targetWorkStatus),
        });
      }
      if (before.exitDate) {
        changes.push({
          field: 'exitDate',
          before: formatVnDateFromUtcDate(before.exitDate),
          after: null,
        });
      }
      if (!changes.length) {
        changes.push({
          field: 'workStatus',
          before: await this.employmentValue(tx, 'workStatus', before.workStatus),
          after: await this.employmentValue(tx, 'workStatus', targetWorkStatus),
        });
      }

      const history = await tx.employmentHistory.create({
        data: {
          employeeId: id,
          effectiveDate,
          changeType: 'RETURN_TO_WORK',
          reason,
          decisionNumber: dto.decisionNumber?.trim() || null,
          changes: changes as Prisma.InputJsonValue,
          createdById: ctx.actorId,
        },
      });
      if (dto.historyDocuments?.length) {
        await tx.employeeDocument.createMany({
          data: dto.historyDocuments.map((document) => ({
            employeeId: id,
            historyId: history.id,
            docType: 'OTHER' as const,
            fileUrl: document.fileUrl,
            fileName: document.fileName,
          })),
        });
      }

      const webhookPayload = {
        employeeId: updated.id,
        employeeNo: updated.employeeNo,
        fullName: updated.fullName,
        workStatus: updated.workStatus,
        previousWorkStatus: before.workStatus,
        primaryBranchCode: updated.primaryBranch?.code ?? null,
        updatedAt: this.toIsoTimestamp(updated.updatedAt) ?? new Date().toISOString(),
        deletedAt: this.toIsoTimestamp(updated.deletedAt),
      };
      await this.emitEmployeeWebhook('employee.updated', webhookPayload, tx);
      if (updated.workStatus !== before.workStatus) {
        await this.emitEmployeeWebhook('employee.status_changed', webhookPayload, tx);
      }

      return updated;
    });

    await this.audit.record({
      action: 'UPDATE',
      entity: 'Employee',
      entityId: id,
      before: this.auditSnapshot(before),
      after: {
        returnedToWork: true,
        workStatus: targetWorkStatus,
        effectiveDate: dto.effectiveDate,
        reason,
      },
      ctx,
    });
    await this.safeMarkPayslipDraftsForEmployees([id], 'employees:return-to-work');
    return employee;
  }

  async restore(id: string, ctx: AuditContext) {
    const employee = await this.prisma.employee.findUnique({ where: { id } });
    if (!employee) throw new NotFoundException('Không tìm thấy nhân viên');
    if (!employee.deletedAt) throw new BadRequestException('Employee is not deleted');

    const restored = await this.prisma.employee.update({
      where: { id },
      data: { deletedAt: null },
      select: {
        id: true,
        employeeNo: true,
        fullName: true,
        workStatus: true,
        updatedAt: true,
        deletedAt: true,
        primaryBranch: { select: { code: true } },
      },
    });
    await this.emitEmployeeWebhook('employee.updated', {
      employeeId: restored?.id ?? employee.id,
      employeeNo: restored?.employeeNo ?? employee.employeeNo,
      fullName: restored?.fullName ?? employee.fullName,
      workStatus: restored?.workStatus ?? employee.workStatus,
      previousWorkStatus: employee.workStatus,
      primaryBranchCode: restored?.primaryBranch?.code ?? null,
      updatedAt: this.toIsoTimestamp(restored?.updatedAt) ?? new Date().toISOString(),
      deletedAt: null,
    });
    await this.audit.record({
      action: 'UPDATE',
      entity: 'Employee',
      entityId: id,
      after: { restored: true },
      ctx,
    });
    return { success: true };
  }

  // ---- Job history ----

  async addJobHistory(employeeId: string, dto: CreateJobHistoryDto, ctx: AuditContext) {
    await this.ensureExists(employeeId);
    const entry = await this.prisma.jobHistory.create({
      data: {
        employeeId,
        positionId: dto.positionId,
        departmentId: dto.departmentId,
        startDate: new Date(dto.startDate),
        endDate: dto.endDate ? new Date(dto.endDate) : null,
        note: dto.note,
      },
    });
    await this.audit.record({
      action: 'CREATE',
      entity: 'JobHistory',
      entityId: entry.id,
      after: entry,
      ctx,
    });
    return entry;
  }

  // ---- Salary history ----

  async addSalaryHistory(employeeId: string, dto: CreateSalaryHistoryDto, ctx: AuditContext) {
    await this.ensureExists(employeeId);
    const entry = await this.prisma.$transaction(async (tx) => {
      const before = await tx.employee.findUniqueOrThrow({
        where: { id: employeeId },
        select: { basicSalary: true },
      });
      const amount = new Prisma.Decimal(dto.amount);
      const effectiveDate = this.dateOnly(new Date(dto.effectiveDate));
      const salaryEntry = await tx.salaryHistory.create({
        data: {
          employeeId,
          amount,
          currency: dto.currency ?? 'VND',
          effectiveDate,
          reason: dto.reason,
        },
      });
      await tx.employee.update({ where: { id: employeeId }, data: { basicSalary: amount } });
      await tx.employmentHistory.create({
        data: {
          employeeId,
          effectiveDate,
          changeType: 'COMPENSATION',
          reason: dto.reason,
          changes: [
            {
              field: 'basicSalary',
              before: await this.employmentValue(
                tx,
                'basicSalary',
                before.basicSalary?.toString() ?? null,
              ),
              after: await this.employmentValue(tx, 'basicSalary', amount.toString()),
            },
          ],
          createdById: ctx.actorId,
        },
      });
      return salaryEntry;
    });
    await this.audit.record({
      action: 'CREATE',
      entity: 'SalaryHistory',
      entityId: entry.id,
      after: entry,
      ctx,
    });
    return entry;
  }

  async listAssets(employeeId: string, access?: EmployeeReadScope) {
    const scopeWhere = this.employeeReadScopeWhere(access);
    const employee = await this.prisma.employee.findFirst({
      where: { AND: [{ id: employeeId, deletedAt: null }, ...(scopeWhere ? [scopeWhere] : [])] },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Không tìm thấy nhân viên');
    const rows = await this.prisma.employeeAsset.findMany({
      where: { employeeId },
      orderBy: { issuedAt: 'desc' },
    });
    const actorIds = [
      ...new Set(
        rows
          .flatMap((row) => [row.issuedByUserId, row.returnedByUserId])
          .filter((value): value is string => !!value),
      ),
    ];
    const actors = actorIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, fullName: true, username: true },
        })
      : [];
    const actorById = new Map(actors.map((actor) => [actor.id, actor]));
    return Promise.all(
      rows.map(async (row) => ({
        ...row,
        issuedByUser: row.issuedByUserId ? (actorById.get(row.issuedByUserId) ?? null) : null,
        returnedByUser: row.returnedByUserId ? (actorById.get(row.returnedByUserId) ?? null) : null,
        imageUrl: row.imageUrl
          ? /^https?:\/\//i.test(row.imageUrl)
            ? row.imageUrl
            : await this.storage.presignedDownload(row.imageUrl)
          : null,
      })),
    );
  }

  async createAsset(employeeId: string, dto: CreateEmployeeAssetDto, ctx: AuditContext) {
    await this.ensureExists(employeeId);
    const { imageData, ...assetData } = dto;
    const imageUrl = imageData
      ? await this.storage.putBase64Image(`employees/${employeeId}/assets`, imageData)
      : assetData.imageUrl;
    const row = await this.prisma.employeeAsset.create({
      data: { employeeId, ...assetData, imageUrl, issuedByUserId: ctx.actorId },
    });
    await this.audit.record({
      action: 'CREATE',
      entity: 'EmployeeAsset',
      entityId: row.id,
      after: row,
      ctx,
    });
    return {
      ...row,
      imageUrl: row.imageUrl
        ? /^https?:\/\//i.test(row.imageUrl)
          ? row.imageUrl
          : await this.storage.presignedDownload(row.imageUrl)
        : null,
    };
  }

  async returnAsset(employeeId: string, assetId: string, ctx: AuditContext) {
    const existing = await this.prisma.employeeAsset.findFirst({
      where: { id: assetId, employeeId },
    });
    if (!existing) throw new NotFoundException('Không tìm thấy tài sản đã cấp.');
    if (existing.returnedAt) throw new BadRequestException('Tài sản này đã được ghi nhận trả.');
    const row = await this.prisma.employeeAsset.update({
      where: { id: assetId },
      data: { returnedAt: new Date(), returnedByUserId: ctx.actorId },
    });
    await this.audit.record({
      action: 'UPDATE',
      entity: 'EmployeeAsset',
      entityId: row.id,
      before: existing,
      after: row,
      ctx,
    });
    return row;
  }

  async updateAsset(
    employeeId: string,
    assetId: string,
    dto: CreateEmployeeAssetDto,
    ctx: AuditContext,
  ) {
    const existing = await this.prisma.employeeAsset.findFirst({
      where: { id: assetId, employeeId },
    });
    if (!existing) throw new NotFoundException('Không tìm thấy tài sản đã cấp.');
    const { imageData, ...assetData } = dto;
    const imageUrl = imageData
      ? await this.storage.putBase64Image(`employees/${employeeId}/assets`, imageData)
      : (assetData.imageUrl ?? existing.imageUrl);
    const row = await this.prisma.employeeAsset.update({
      where: { id: assetId },
      data: { ...assetData, imageUrl },
    });
    if (imageData && existing.imageUrl && !/^https?:\/\//i.test(existing.imageUrl)) {
      if (this.storageCleanup)
        await this.storageCleanup.enqueue(
          existing.imageUrl,
          'EMPLOYEE_ASSET_REPLACED',
          ctx.actorId,
        );
      else await this.storage.remove(existing.imageUrl);
    }
    await this.audit.record({
      action: 'UPDATE',
      entity: 'EmployeeAsset',
      entityId: row.id,
      before: existing,
      after: row,
      ctx,
    });
    return {
      ...row,
      imageUrl: row.imageUrl
        ? /^https?:\/\//i.test(row.imageUrl)
          ? row.imageUrl
          : await this.storage.presignedDownload(row.imageUrl)
        : null,
    };
  }

  async removeAsset(employeeId: string, assetId: string, ctx: AuditContext) {
    const existing = await this.prisma.employeeAsset.findFirst({
      where: { id: assetId, employeeId },
    });
    if (!existing) throw new NotFoundException('Không tìm thấy tài sản đã cấp.');
    if (existing.imageUrl && !/^https?:\/\//i.test(existing.imageUrl)) {
      await this.storage.remove(existing.imageUrl);
    }
    await this.prisma.employeeAsset.delete({ where: { id: assetId } });
    await this.audit.record({
      action: 'DELETE',
      entity: 'EmployeeAsset',
      entityId: assetId,
      before: existing,
      ctx,
    });
    return { success: true };
  }

  // ---- Documents (presigned upload flow) ----

  async presignUpload(employeeId: string, dto: PresignUploadDto) {
    await this.ensureExists(employeeId);
    const folder = `employees/${employeeId}/${dto.kind === 'photo' ? 'photo' : 'documents'}`;
    const key = this.storage.buildKey(folder, dto.fileName);
    return this.storage.presignedUpload(key);
  }

  async presignCreateUpload(dto: PresignCreateEmployeeUploadDto) {
    const folder = `employees/pending/${dto.kind === 'identity-front' ? 'identity-front' : 'identity-back'}`;
    const key = this.storage.buildKey(folder, dto.fileName);
    return this.storage.presignedUpload(key);
  }

  async addDocument(employeeId: string, dto: CreateDocumentDto, ctx: AuditContext) {
    await this.ensureExists(employeeId);
    const doc = await this.prisma.employeeDocument.create({
      data: {
        employeeId,
        docType: dto.docType,
        fileUrl: dto.fileUrl, // stored as object key
        fileName: dto.fileName,
      },
    });
    await this.audit.record({
      action: 'CREATE',
      entity: 'EmployeeDocument',
      entityId: doc.id,
      after: doc,
      ctx,
    });
    return { ...doc, fileUrl: await this.storage.presignedDownload(doc.fileUrl) };
  }

  async removeDocument(employeeId: string, docId: string, ctx: AuditContext) {
    const doc = await this.prisma.employeeDocument.findFirst({ where: { id: docId, employeeId } });
    if (!doc) throw new NotFoundException('Document not found');

    await this.storage.remove(doc.fileUrl);
    await this.prisma.employeeDocument.delete({ where: { id: docId } });
    await this.audit.record({
      action: 'DELETE',
      entity: 'EmployeeDocument',
      entityId: docId,
      before: doc,
      ctx,
    });
    return { success: true };
  }

  // ---- Helpers ----

  /** Create a login account (User + EMPLOYEE role) for a new employee. Returns the user id. */
  private async createLoginAccount(
    db: PrismaService | Prisma.TransactionClient,
    username: string | undefined,
    email: string,
    phone: string | undefined,
    password: string,
    fullName: string,
    mustChangePassword: boolean,
  ): Promise<string> {
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedUsername = this.normalizeUsername(
      username ?? this.usernameFromEmail(normalizedEmail),
    );
    const normalizedPhone = phone ? normalizeVietnamesePhone(phone) : null;
    if (phone && !normalizedPhone) {
      throw new BadRequestException('Số điện thoại đăng nhập phải là số Việt Nam hợp lệ');
    }

    const [emailTaken, usernameTaken, phoneTaken] = await Promise.all([
      db.user.findUnique({ where: { email: normalizedEmail }, select: { id: true } }),
      db.user.findUnique({ where: { username: normalizedUsername }, select: { id: true } }),
      normalizedPhone
        ? db.user.findUnique({ where: { phone: normalizedPhone }, select: { id: true } })
        : null,
    ]);
    if (emailTaken) throw new BadRequestException('Email đã được sử dụng bởi tài khoản khác');
    if (usernameTaken)
      throw new BadRequestException('Tên đăng nhập đã được sử dụng bởi tài khoản khác');
    if (phoneTaken)
      throw new BadRequestException('Số điện thoại đã được sử dụng bởi tài khoản khác');

    const user = await db.user.create({
      data: {
        username: normalizedUsername,
        email: normalizedEmail,
        phone: normalizedPhone,
        passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
        mustChangePassword,
        passwordChangedAt: new Date(),
        fullName,
        isActive: true,
      },
    });
    return user.id;
  }

  private usernameFromEmail(email: string) {
    const localPart = email.split('@')[0] ?? '';
    const cleaned = localPart
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '_')
      .replace(/^[._-]+|[._-]+$/g, '');
    return cleaned.length >= 3 ? cleaned.slice(0, 32) : `user-${cleaned || 'account'}`;
  }

  private normalizeUsername(value: string) {
    const username = value.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$/.test(username)) {
      throw new BadRequestException(
        'Tên đăng nhập phải gồm 3-32 ký tự chữ thường, số, dấu chấm, gạch dưới hoặc gạch ngang',
      );
    }
    return username;
  }

  /** Keep identity, tax and bank details out of the immutable audit trail. */
  private auditSnapshot(employee: Prisma.EmployeeGetPayload<Record<string, never>>) {
    const {
      identityCode: _identityCode,
      emergencyContactPhone: _emergencyContactPhone,
      taxCode: _taxCode,
      salaryBankName: _salaryBankName,
      salaryBankAccount: _salaryBankAccount,
      ...safe
    } = employee;
    return safe;
  }

  private ensureMayManageCompensation(
    dto: Pick<
      CreateEmployeeDto,
      | 'taxCode'
      | 'salaryBankName'
      | 'salaryBankAccount'
      | 'basicSalary'
      | 'spaBonusPercent'
      | 'hourlyRate'
      | 'monthlySalary'
      | 'hoursPerWorkUnit'
      | 'seniorityAllowance'
      | 'responsibilityAllowance'
      | 'salesBonusRate'
      | 'spaBonusRate'
      | 'socialInsuranceApplies'
      | 'socialInsuranceSalary'
    >,
    canManageCompensation: boolean,
  ) {
    if (canManageCompensation) return;
    if (
      dto.taxCode !== undefined ||
      dto.salaryBankName !== undefined ||
      dto.salaryBankAccount !== undefined ||
      dto.basicSalary !== undefined ||
      dto.spaBonusPercent !== undefined ||
      dto.hourlyRate !== undefined ||
      dto.monthlySalary !== undefined ||
      dto.hoursPerWorkUnit !== undefined ||
      dto.seniorityAllowance !== undefined ||
      dto.responsibilityAllowance !== undefined ||
      dto.salesBonusRate !== undefined ||
      dto.spaBonusRate !== undefined ||
      dto.socialInsuranceApplies !== undefined ||
      dto.socialInsuranceSalary !== undefined
    ) {
      throw new ForbiddenException(
        'Cần quyền payroll:update để thay đổi thông tin thuế hoặc tài khoản nhận lương',
      );
    }
  }

  private ensureMayManageAssignments(
    dto: Pick<CreateEmployeeDto, 'branchIds' | 'workScheduleId'>,
    canManageAssignments: boolean,
    canManageScheduleAssignment = canManageAssignments,
  ) {
    if (dto.branchIds !== undefined && !canManageAssignments) {
      throw new ForbiddenException('Cần quyền quản trị chi nhánh và ca làm để thay đổi phân công');
    }
    if (dto.workScheduleId !== undefined && !canManageScheduleAssignment) {
      throw new ForbiddenException('Cần quyền quản trị chi nhánh và ca làm để thay đổi phân công');
    }
  }

  private async assertPrimaryBranch(
    db: PrismaService | Prisma.TransactionClient,
    branchId: string | undefined,
  ) {
    if (branchId === undefined || !branchId) return;
    const branch = await db.branch.findFirst({
      where: { id: branchId, isActive: true },
      select: { id: true },
    });
    if (!branch) throw new BadRequestException('Chi nhánh làm việc chính không hợp lệ');
  }

  private assertIdentityCardKeys(
    dto: Pick<CreateEmployeeDto, 'identityCardFrontUrl' | 'identityCardBackUrl'>,
  ) {
    const keys = [dto.identityCardFrontUrl, dto.identityCardBackUrl].filter((key): key is string =>
      Boolean(key),
    );
    if (keys.some((key) => !key.startsWith('employees/pending/identity-'))) {
      throw new BadRequestException('Ảnh căn cước không hợp lệ');
    }
  }

  /** Retire active allocations instead of deleting them, preserving attendance history. */
  private async reconcileAssignments(
    tx: Prisma.TransactionClient,
    employeeId: string,
    branchIds: string[] | undefined,
    workScheduleId: string | undefined,
    effectiveFrom: Date,
  ) {
    const start = this.dateOnly(effectiveFrom);
    const previousEnd = new Date(start);
    previousEnd.setUTCDate(previousEnd.getUTCDate() - 1);

    if (branchIds !== undefined) {
      const uniqueIds = [...new Set(branchIds)];
      if (uniqueIds.length) {
        const active = await tx.branch.count({ where: { id: { in: uniqueIds }, isActive: true } });
        if (active !== uniqueIds.length)
          throw new BadRequestException(
            'Một hoặc nhiều chi nhánh không tồn tại hoặc đã ngừng hoạt động',
          );
      }
      const activeAssignments = await tx.employeeBranchAssignment.findMany({
        where: { employeeId, effectiveTo: null },
        select: { id: true, branchId: true },
      });
      await tx.employeeBranchAssignment.updateMany({
        where: {
          id: {
            in: activeAssignments
              .filter((item) => !uniqueIds.includes(item.branchId))
              .map((item) => item.id),
          },
        },
        data: { effectiveTo: previousEnd },
      });
      const existing = new Set(activeAssignments.map((item) => item.branchId));
      const additions = uniqueIds.filter((id) => !existing.has(id));
      if (additions.length)
        await tx.employeeBranchAssignment.createMany({
          data: additions.map((branchId) => ({ employeeId, branchId, effectiveFrom: start })),
        });
    }

    let assignedShiftHours: number | null = null;
    if (workScheduleId !== undefined) {
      if (workScheduleId) {
        const schedule = await tx.workSchedule.findUnique({
          where: { id: workScheduleId },
          select: {
            id: true,
            startTime: true,
            endTime: true,
            secondStartTime: true,
            secondEndTime: true,
          },
        });
        if (!schedule) throw new BadRequestException('Không tìm thấy ca làm');
        assignedShiftHours = computeWorkScheduleHours(schedule);
      }
      const activeSchedules = await tx.employeeWorkScheduleAssignment.findMany({
        where: { employeeId, effectiveTo: null },
        select: { id: true, workScheduleId: true },
      });
      await tx.employeeWorkScheduleAssignment.updateMany({
        where: {
          id: {
            in: activeSchedules
              .filter((item) => item.workScheduleId !== workScheduleId)
              .map((item) => item.id),
          },
        },
        data: { effectiveTo: previousEnd },
      });
      if (
        workScheduleId &&
        !activeSchedules.some((item) => item.workScheduleId === workScheduleId)
      ) {
        await tx.employeeWorkScheduleAssignment.create({
          data: { employeeId, workScheduleId, effectiveFrom: start },
        });
      }
      if (assignedShiftHours && typeof tx.employeeCompensation?.updateMany === 'function') {
        await tx.employeeCompensation.updateMany({
          where: { employeeId },
          data: { hoursPerWorkUnit: new Prisma.Decimal(assignedShiftHours) },
        });
      }
    }
    return assignedShiftHours;
  }

  private dateOnly(value: Date) {
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  }

  private parseDateOnlyInput(value: string, fieldName: string): Date {
    const trimmed = value.trim();
    const isoDay = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
    const parsed = isoDay ? new Date(`${isoDay}T00:00:00.000Z`) : new Date(trimmed);
    if (
      Number.isNaN(parsed.getTime()) ||
      (isoDay && parsed.toISOString().slice(0, 10) !== isoDay)
    ) {
      throw new BadRequestException(`${fieldName} không phải ngày hợp lệ`);
    }
    return this.dateOnly(parsed);
  }

  private async ensureExists(id: string) {
    const exists = await this.prisma.employee.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!exists) throw new NotFoundException('Không tìm thấy nhân viên');
  }

  private async deletionEligibility(
    db: PrismaService | Prisma.TransactionClient,
    employee: { id: string; fullName: string; userId: string | null },
  ) {
    const id = employee.id;
    const [
      attendance,
      leaveRequests,
      jobHistory,
      salaryHistory,
      employmentHistory,
      documents,
      faceProfiles,
      corrections,
      timesheets,
      integrationKpi,
      projectMemberships,
      taskAssignments,
      taskComments,
      leaveApprovals,
      auditLogs,
    ] = await Promise.all([
      db.attendance.count({ where: { employeeId: id } }),
      db.leaveRequest.count({ where: { employeeId: id } }),
      db.jobHistory.count({ where: { employeeId: id } }),
      db.salaryHistory.count({ where: { employeeId: id } }),
      db.employmentHistory.count({ where: { employeeId: id } }),
      db.employeeDocument.count({ where: { employeeId: id } }),
      db.faceProfile.count({ where: { employeeId: id } }),
      db.attendanceCorrectionRequest.count({ where: { employeeId: id } }),
      db.timesheetEntry.count({ where: { employeeId: id } }),
      db.integrationKpiEvent.count({ where: { employeeId: id } }),
      db.projectMember.count({ where: { employeeId: id } }),
      db.taskAssignee.count({ where: { employeeId: id } }),
      db.taskComment.count({ where: { authorId: id } }),
      db.leaveApproval.count({ where: { approverId: id } }),
      db.auditLog.count({
        where: {
          OR: [
            { entity: 'Employee', entityId: id },
            ...(employee.userId
              ? [{ actorId: employee.userId }, { entity: 'User', entityId: employee.userId }]
              : []),
          ],
        },
      }),
    ]);
    const history = {
      attendance,
      leaveRequests,
      jobHistory,
      salaryHistory,
      employmentHistory,
      documents,
      faceProfiles,
      corrections,
      timesheets,
      integrationKpi,
      projectMemberships,
      taskAssignments,
      taskComments,
      leaveApprovals,
      auditLogs,
    };
    const total = Object.values(history).reduce((sum, count) => sum + count, 0);
    return { employeeId: id, fullName: employee.fullName, canDelete: total === 0, total, history };
  }

  private async ensureNotLastActiveSuperAdmin(db: Prisma.TransactionClient, userId: string) {
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { isActive: true, roles: { include: { role: { select: { code: true } } } } },
    });
    if (!user?.isActive || !user.roles.some(({ role }) => role.code === 'admin')) return;
    const activeAdmins = await db.user.count({
      where: { isActive: true, deletedAt: null, roles: { some: { role: { code: 'admin' } } } },
    });
    if (activeAdmins <= 1)
      throw new BadRequestException('Không thể vô hiệu hóa chủ cửa hàng đang hoạt động cuối cùng');
  }

  /** Generate the next sequential employee number, e.g. NV0001. */
  private async nextEmployeeNo() {
    const employees = await this.prisma.employee.findMany({
      where: { employeeNo: { startsWith: 'NV' } },
      select: { employeeNo: true },
    });
    const lastNum = employees.reduce((max, { employeeNo }) => {
      const match = /^NV(\d+)$/i.exec(employeeNo);
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);
    return `NV${String(lastNum + 1).padStart(4, '0')}`;
  }
}
