import { vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@nexus/database';
import { RequestUser } from '../../../common/decorators/current-user.decorator';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { AuditContext, AuditService } from '../../../core/audit/audit.service';
import { NotificationService } from '../../../core/notification/notification.service';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { StorageCleanupService } from '../../../core/storage/storage-cleanup.service';
import { StorageService } from '../../../core/storage/storage.service';
import {
  RewardPenaltyAuditAction,
  RewardPenaltyHandling,
  RewardPenaltySettlementStatus,
  RewardPenaltySlipStatus,
  RewardPenaltyType,
} from './dto';
import { RewardPenaltyController } from './reward-penalty.controller';
import { RewardPenaltyService } from './reward-penalty.service';

// =============================================================================
// Actors
// =============================================================================

const adminUser: RequestUser = {
  id: 'user-admin',
  email: 'admin@demo.local',
  roles: ['admin'],
  permissions: [],
  isSuperAdmin: true,
  employeeId: 'emp-admin',
};

const hrUser: RequestUser = {
  id: 'user-hr',
  email: 'hr@demo.local',
  roles: ['hr'],
  permissions: [
    'payroll-adjustment:read',
    'payroll-adjustment:create',
    'payroll-adjustment:update',
    'payroll-adjustment:review',
    'payroll-adjustment:approve',
    'payroll-adjustment:collect',
  ],
  permissionScopes: {
    'payroll-adjustment:read': 'ALL',
    'payroll-adjustment:create': 'ALL',
    'payroll-adjustment:update': 'ALL',
    'payroll-adjustment:review': 'ALL',
    'payroll-adjustment:approve': 'ALL',
    'payroll-adjustment:collect': 'ALL',
  },
  employeeId: 'emp-hr',
};

const managerBranchA: RequestUser = {
  id: 'user-mgr-a',
  email: 'mgr-a@demo.local',
  roles: ['manager'],
  permissions: [
    'payroll-adjustment:read',
    'payroll-adjustment:create',
    'payroll-adjustment:update',
    'payroll-adjustment:review',
    'payroll-adjustment:approve',
    'payroll-adjustment:collect',
  ],
  permissionScopes: {
    'payroll-adjustment:read': 'BRANCH',
    'payroll-adjustment:create': 'BRANCH',
    'payroll-adjustment:update': 'BRANCH',
    'payroll-adjustment:review': 'BRANCH',
    'payroll-adjustment:approve': 'BRANCH',
    'payroll-adjustment:collect': 'BRANCH',
  },
  branchAssignments: [
    {
      branchId: 'branch-a',
      effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
      effectiveTo: null,
    },
  ],
  employeeId: 'emp-mgr-a',
};

function makeSelfEmployee(id: string, employeeId: string, email: string): RequestUser {
  return {
    id,
    email,
    roles: ['employee'],
    permissions: ['payroll-adjustment:read'],
    permissionScopes: { 'payroll-adjustment:read': 'SELF' },
    employeeId,
  };
}

const emp1User = makeSelfEmployee('user-emp-1', 'emp-1', 'emp1@demo.local');
const emp2User = makeSelfEmployee('user-emp-2', 'emp-2', 'emp2@demo.local');
const emp3User = makeSelfEmployee('user-emp-3', 'emp-3', 'emp3@demo.local');
const emp4User = makeSelfEmployee('user-emp-4', 'emp-4', 'emp4@demo.local');

function ctxFor(user: RequestUser): AuditContext {
  return { actorId: user.id, ip: '127.0.0.1', ua: 'jest-acceptance' };
}

// =============================================================================
// Stateful In-Memory Harness (supports transaction rollback & race injection)
// =============================================================================

interface StoredBranch {
  id: string;
  code: string;
  name: string;
}

interface StoredBranchAssignment {
  branchId: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
}

interface StoredEmployee {
  id: string;
  employeeNo: string;
  fullName: string;
  workStatus: string;
  primaryBranchId: string | null;
  userId: string | null;
  deletedAt: Date | null;
  branchAssignments: StoredBranchAssignment[];
}

interface StoredUser {
  id: string;
  fullName: string;
  isActive: boolean;
  deletedAt: Date | null;
  roles: Array<{ role: { code: string; permissions: Array<{ scope: string }> } }>;
  employee: { employeeNo: string; branchAssignments: StoredBranchAssignment[] } | null;
}

interface StoredSlip {
  id: string;
  code: string;
  branchId: string;
  occurredAt: Date;
  orderCode: string | null;
  reason: string;
  payrollMonth: string;
  type: RewardPenaltyType;
  handling: RewardPenaltyHandling;
  status: RewardPenaltySlipStatus;
  reportedById: string;
  reviewerId: string | null;
  approvedById: string | null;
  canceledById: string | null;
  reportedAt: Date;
  submittedAt: Date | null;
  approvedAt: Date | null;
  canceledAt: Date | null;
  cancelReason: string | null;
  returnReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredLine {
  id: string;
  slipId: string;
  employeeId: string;
  amount: Prisma.Decimal;
  type: RewardPenaltyType | null;
  handling: RewardPenaltyHandling | null;
  note: string | null;
  settlementStatus: RewardPenaltySettlementStatus;
  collectedAt: Date | null;
  collectedById: string | null;
  collectedNote: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredAttachment {
  id: string;
  slipId: string;
  storageKey: string;
  storageUploadId: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sortOrder: number;
  uploadedById: string;
  createdAt: Date;
}

interface StoredEvent {
  id: string;
  slipId: string;
  lineId: string | null;
  action: RewardPenaltyAuditAction;
  fromStatus: RewardPenaltySlipStatus | null;
  toStatus: RewardPenaltySlipStatus | null;
  actorId: string | null;
  reason: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
}

interface StoredUpload {
  id: string;
  key: string;
  claimedAt: Date | null;
  deletedAt: Date | null;
  lockedAt: Date | null;
  expiresAt: Date;
  attempts: number;
  lastError: string | null;
}

interface StoredDeletionJob {
  id: string;
  key: string;
  attempts: number;
  deletedAt: Date | null;
  lockedAt: Date | null;
  lastError: string | null;
}

interface StoreState {
  idCounter: number;
  sequences: Map<string, number>;
  slips: Map<string, StoredSlip>;
  lines: Map<string, StoredLine>;
  attachments: Map<string, StoredAttachment>;
  events: StoredEvent[];
  uploads: Map<string, StoredUpload>;
  deletionJobs: Map<string, StoredDeletionJob>;
}

function cloneState(s: StoreState): StoreState {
  return {
    idCounter: s.idCounter,
    sequences: new Map(s.sequences),
    slips: new Map([...s.slips.entries()].map(([k, v]) => [k, { ...v }])),
    lines: new Map(
      [...s.lines.entries()].map(([k, v]) => [k, { ...v, amount: new Prisma.Decimal(v.amount) }]),
    ),
    attachments: new Map([...s.attachments.entries()].map(([k, v]) => [k, { ...v }])),
    events: s.events.map((e) => ({ ...e })),
    uploads: new Map([...s.uploads.entries()].map(([k, v]) => [k, { ...v }])),
    deletionJobs: new Map([...s.deletionJobs.entries()].map(([k, v]) => [k, { ...v }])),
  };
}

function createAcceptanceHarness() {
  const branches = new Map<string, StoredBranch>([
    ['branch-a', { id: 'branch-a', code: 'HN1', name: 'Chi nhánh Hà Nội 1' }],
    ['branch-b', { id: 'branch-b', code: 'HCM1', name: 'Chi nhánh TP.HCM 1' }],
  ]);

  const employees = new Map<string, StoredEmployee>([
    [
      'emp-1',
      {
        id: 'emp-1',
        employeeNo: 'NV001',
        fullName: 'Trần Văn A',
        workStatus: 'PERMANENT',
        primaryBranchId: 'branch-a',
        userId: 'user-emp-1',
        deletedAt: null,
        branchAssignments: [],
      },
    ],
    [
      'emp-2',
      {
        id: 'emp-2',
        employeeNo: 'NV002',
        fullName: 'Lê Thị B',
        workStatus: 'PERMANENT',
        primaryBranchId: 'branch-a',
        userId: 'user-emp-2',
        deletedAt: null,
        branchAssignments: [],
      },
    ],
    [
      'emp-3',
      {
        id: 'emp-3',
        employeeNo: 'NV003',
        fullName: 'Phạm Văn C',
        workStatus: 'PERMANENT',
        primaryBranchId: 'branch-a',
        userId: 'user-emp-3',
        deletedAt: null,
        branchAssignments: [],
      },
    ],
    [
      'emp-4',
      {
        id: 'emp-4',
        employeeNo: 'NV004',
        fullName: 'Nguyễn Thị D',
        workStatus: 'PERMANENT',
        primaryBranchId: 'branch-a',
        userId: 'user-emp-4',
        deletedAt: null,
        branchAssignments: [],
      },
    ],
    [
      'emp-b1',
      {
        id: 'emp-b1',
        employeeNo: 'NV099',
        fullName: 'Hoàng Chi Nhánh B',
        workStatus: 'PERMANENT',
        primaryBranchId: 'branch-b',
        userId: 'user-emp-b1',
        deletedAt: null,
        branchAssignments: [],
      },
    ],
    [
      'emp-shared',
      {
        id: 'emp-shared',
        employeeNo: 'NV020',
        fullName: 'Vũ Kiêm Nhiệm A',
        workStatus: 'PERMANENT',
        primaryBranchId: 'branch-b',
        userId: 'user-emp-shared',
        deletedAt: null,
        branchAssignments: [
          {
            branchId: 'branch-a',
            effectiveFrom: new Date('2026-11-01T00:00:00.000Z'),
            effectiveTo: new Date('2026-12-31T23:59:59.999Z'),
          },
        ],
      },
    ],
    [
      'emp-expired-assign',
      {
        id: 'emp-expired-assign',
        employeeNo: 'NV021',
        fullName: 'Đỗ Hết Phân Công A',
        workStatus: 'PERMANENT',
        primaryBranchId: 'branch-b',
        userId: 'user-emp-exp',
        deletedAt: null,
        branchAssignments: [
          {
            branchId: 'branch-a',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            effectiveTo: new Date('2026-10-31T23:59:59.999Z'),
          },
        ],
      },
    ],
    [
      'emp-inactive',
      {
        id: 'emp-inactive',
        employeeNo: 'NV010',
        fullName: 'Ngô Thôi Việc',
        workStatus: 'INACTIVE',
        primaryBranchId: null,
        userId: null,
        deletedAt: null,
        branchAssignments: [
          {
            branchId: 'branch-a',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            effectiveTo: new Date('2026-11-15T00:00:00.000Z'),
          },
        ],
      },
    ],
    [
      'emp-abandoned',
      {
        id: 'emp-abandoned',
        employeeNo: 'NV011',
        fullName: 'Bùi Bỏ Việc',
        workStatus: 'ABANDONED',
        primaryBranchId: 'branch-a',
        userId: null,
        deletedAt: null,
        branchAssignments: [],
      },
    ],
  ]);

  const users = new Map<string, StoredUser>([
    [
      'user-admin',
      {
        id: 'user-admin',
        fullName: 'Quản trị Admin',
        isActive: true,
        deletedAt: null,
        roles: [{ role: { code: 'admin', permissions: [{ scope: 'ALL' }] } }],
        employee: { employeeNo: 'ADMIN-001', branchAssignments: [] },
      },
    ],
    [
      'user-hr',
      {
        id: 'user-hr',
        fullName: 'Nguyễn HR',
        isActive: true,
        deletedAt: null,
        roles: [
          { role: { code: 'hr', permissions: [{ scope: 'ALL' }] } },
          { role: { code: 'reviewer-dup', permissions: [{ scope: 'BRANCH' }] } },
        ],
        employee: {
          employeeNo: 'NV-HR',
          branchAssignments: [
            {
              branchId: 'branch-a',
              effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
              effectiveTo: null,
            },
          ],
        },
      },
    ],
    [
      'user-mgr-a',
      {
        id: 'user-mgr-a',
        fullName: 'Quản lý A',
        isActive: true,
        deletedAt: null,
        roles: [{ role: { code: 'manager', permissions: [{ scope: 'BRANCH' }] } }],
        employee: {
          employeeNo: 'NV-MGR-A',
          branchAssignments: [
            {
              branchId: 'branch-a',
              effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
              effectiveTo: null,
            },
          ],
        },
      },
    ],
    [
      'user-mgr-a2',
      {
        id: 'user-mgr-a2',
        fullName: 'Quản lý A2',
        isActive: true,
        deletedAt: null,
        roles: [{ role: { code: 'manager', permissions: [{ scope: 'BRANCH' }] } }],
        employee: {
          employeeNo: 'NV-MGR-A2',
          branchAssignments: [
            {
              branchId: 'branch-a',
              effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
              effectiveTo: null,
            },
          ],
        },
      },
    ],
    [
      'user-mgr-b',
      {
        id: 'user-mgr-b',
        fullName: 'Quản lý B',
        isActive: true,
        deletedAt: null,
        roles: [{ role: { code: 'manager', permissions: [{ scope: 'BRANCH' }] } }],
        employee: {
          employeeNo: 'NV-MGR-B',
          branchAssignments: [
            {
              branchId: 'branch-b',
              effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
              effectiveTo: null,
            },
          ],
        },
      },
    ],
    [
      'user-emp-1',
      {
        id: 'user-emp-1',
        fullName: 'Trần Văn A',
        isActive: true,
        deletedAt: null,
        roles: [{ role: { code: 'employee', permissions: [] } }],
        employee: { employeeNo: 'NV001', branchAssignments: [] },
      },
    ],
    [
      'user-emp-2',
      {
        id: 'user-emp-2',
        fullName: 'Lê Thị B',
        isActive: true,
        deletedAt: null,
        roles: [{ role: { code: 'employee', permissions: [] } }],
        employee: { employeeNo: 'NV002', branchAssignments: [] },
      },
    ],
    [
      'user-emp-3',
      {
        id: 'user-emp-3',
        fullName: 'Phạm Văn C',
        isActive: true,
        deletedAt: null,
        roles: [{ role: { code: 'employee', permissions: [] } }],
        employee: { employeeNo: 'NV003', branchAssignments: [] },
      },
    ],
  ]);

  let state: StoreState = {
    idCounter: 0,
    sequences: new Map(),
    slips: new Map(),
    lines: new Map(),
    attachments: new Map(),
    events: [],
    uploads: new Map(),
    deletionJobs: new Map(),
  };

  const raceFlags = {
    nextSlipUpdateCountZero: false,
    nextLineUpdateCountZero: false,
    nextUploadClaimCountZero: false,
  };

  const nextId = (prefix: string) => {
    state.idCounter += 1;
    return `${prefix}-${state.idCounter}`;
  };

  const actorRef = (id: string | null) => {
    if (!id) return null;
    const u = users.get(id);
    return u ? { id: u.id, fullName: u.fullName } : { id, fullName: id };
  };

  const hydrateLine = (line: StoredLine) => {
    const emp = employees.get(line.employeeId)!;
    return {
      ...line,
      employee: {
        id: emp.id,
        employeeNo: emp.employeeNo,
        fullName: emp.fullName,
        workStatus: emp.workStatus,
        userId: emp.userId,
      },
      collectedBy: actorRef(line.collectedById),
    };
  };

  const hydrateSlip = (slip: StoredSlip, include?: Record<string, unknown>) => {
    const slipLines = [...state.lines.values()]
      .filter((l) => l.slipId === slip.id)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
    const slipAttachments = [...state.attachments.values()]
      .filter((a) => a.slipId === slip.id)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.getTime() - b.createdAt.getTime());
    const slipEvents = state.events
      .filter((e) => e.slipId === slip.id)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));

    const linesFilter = (include?.lines as { where?: { id?: string } } | undefined)?.where;
    const filteredLines = linesFilter?.id
      ? slipLines.filter((l) => l.id === linesFilter.id)
      : slipLines;

    return {
      ...slip,
      branch: branches.get(slip.branchId)!,
      reportedBy: actorRef(slip.reportedById)!,
      reviewer: actorRef(slip.reviewerId),
      approvedBy: actorRef(slip.approvedById),
      canceledBy: actorRef(slip.canceledById),
      lines: filteredLines.map(hydrateLine),
      attachments: slipAttachments.map((a) => ({ ...a })),
      events: slipEvents.map((e) => ({
        ...e,
        actor: actorRef(e.actorId),
      })),
      _count: {
        lines: slipLines.length,
        attachments: slipAttachments.length,
      },
    };
  };

  const matchesStringFilter = (val: string | null, cond: unknown): boolean => {
    if (cond === undefined) return true;
    if (typeof cond === 'string') return val === cond;
    if (cond && typeof cond === 'object') {
      const obj = cond as { in?: string[]; contains?: string };
      if (obj.in) return val !== null && obj.in.includes(val);
      if (obj.contains) {
        return val !== null && val.toLowerCase().includes(obj.contains.toLowerCase());
      }
    }
    return true;
  };

  const matchesLineCond = (line: StoredLine, cond: Record<string, unknown>): boolean => {
    if (cond.employeeId !== undefined && line.employeeId !== cond.employeeId) return false;
    if ('type' in cond && line.type !== cond.type) return false;
    if ('handling' in cond && line.handling !== cond.handling) return false;
    if (cond.employee && typeof cond.employee === 'object') {
      const emp = employees.get(line.employeeId);
      if (!emp) return false;
      const empCond = cond.employee as { OR?: Array<Record<string, unknown>> };
      if (empCond.OR) {
        const hit = empCond.OR.some(
          (branch) =>
            (branch.fullName && matchesStringFilter(emp.fullName, branch.fullName)) ||
            (branch.employeeNo && matchesStringFilter(emp.employeeNo, branch.employeeNo)),
        );
        if (!hit) return false;
      }
    }
    return true;
  };

  const matchesSlipWhere = (slip: StoredSlip, where?: Record<string, unknown>): boolean => {
    if (!where || Object.keys(where).length === 0) return true;
    if (Array.isArray(where.AND)) {
      if (!where.AND.every((sub) => matchesSlipWhere(slip, sub as Record<string, unknown>))) {
        return false;
      }
    }
    if (Array.isArray(where.OR)) {
      if (!where.OR.some((sub) => matchesSlipWhere(slip, sub as Record<string, unknown>))) {
        return false;
      }
    }
    if (where.payrollMonth !== undefined && slip.payrollMonth !== where.payrollMonth) return false;
    if (where.branchId !== undefined && !matchesStringFilter(slip.branchId, where.branchId)) {
      return false;
    }
    if (where.status !== undefined && slip.status !== where.status) return false;
    if (where.type !== undefined && slip.type !== where.type) return false;
    if (where.handling !== undefined && slip.handling !== where.handling) return false;
    if (where.code !== undefined && !matchesStringFilter(slip.code, where.code)) return false;
    if (where.orderCode !== undefined && !matchesStringFilter(slip.orderCode, where.orderCode)) {
      return false;
    }
    if (where.reason !== undefined && !matchesStringFilter(slip.reason, where.reason)) {
      return false;
    }
    if (where.lines && typeof where.lines === 'object') {
      const some = (where.lines as { some?: Record<string, unknown> }).some;
      if (some) {
        const slipLines = [...state.lines.values()].filter((l) => l.slipId === slip.id);
        if (!slipLines.some((l) => matchesLineCond(l, some))) return false;
      }
    }
    return true;
  };

  const dbClient = {
    $queryRaw: vi.fn(async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      const ym = String(values[0]);
      const next = (state.sequences.get(ym) ?? 0) + 1;
      state.sequences.set(ym, next);
      return [{ lastSeq: next }];
    }),
    branch: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const b = branches.get(where.id);
        return b ? { ...b } : null;
      }),
    },
    employee: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
        const ids = where?.id?.in ?? [];
        return ids
          .map((id) => employees.get(id))
          .filter((e): e is StoredEmployee => Boolean(e && e.deletedAt === null))
          .map((e) => ({ ...e, branchAssignments: e.branchAssignments.map((a) => ({ ...a })) }));
      }),
    },
    user: {
      findMany: vi.fn(async () => {
        return [...users.values()]
          .filter((u) => u.isActive && u.deletedAt === null)
          .map((u) => ({
            id: u.id,
            roles: u.roles,
            employee: u.employee
              ? {
                  employeeNo: u.employee.employeeNo,
                  branchAssignments: u.employee.branchAssignments.map((a) => ({
                    branchId: a.branchId,
                  })),
                }
              : null,
          }));
      }),
    },
    storageUpload: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => {
        const u = [...state.uploads.values()].find((item) => item.key === where.key);
        return u ? { ...u } : null;
      }),
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        const all = [...state.uploads.values()];
        if (where?.key && typeof where.key === 'object' && 'in' in where.key) {
          const keys = (where.key as { in: string[] }).in;
          return all.filter((u) => keys.includes(u.key)).map((u) => ({ ...u }));
        }
        // Cleanup query for expired unclaimed uploads
        const now = new Date();
        return all
          .filter((u) => u.claimedAt === null && u.deletedAt === null && u.expiresAt <= now)
          .map((u) => ({ ...u }));
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string | { in: string[] }; claimedAt?: null; deletedAt?: null };
          data: Partial<StoredUpload>;
        }) => {
          if (raceFlags.nextUploadClaimCountZero) {
            raceFlags.nextUploadClaimCountZero = false;
            return { count: 0 };
          }
          const ids = typeof where.id === 'string' ? [where.id] : where.id.in;
          let count = 0;
          for (const id of ids) {
            const u = state.uploads.get(id);
            if (!u) continue;
            if ('claimedAt' in where && u.claimedAt !== where.claimedAt) continue;
            if ('deletedAt' in where && u.deletedAt !== where.deletedAt) continue;
            Object.assign(u, data);
            count += 1;
          }
          return { count };
        },
      ),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Partial<StoredUpload> }) => {
          const u = state.uploads.get(where.id);
          if (u) Object.assign(u, data);
          return u ? { ...u } : null;
        },
      ),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    storageDeletionJob: {
      findMany: vi.fn(async () =>
        [...state.deletionJobs.values()].filter((j) => j.deletedAt === null).map((j) => ({ ...j })),
      ),
      updateMany: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Partial<StoredDeletionJob> }) => {
          const job = state.deletionJobs.get(where.id);
          if (!job || job.deletedAt !== null) return { count: 0 };
          Object.assign(job, data);
          return { count: 1 };
        },
      ),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Partial<StoredDeletionJob> }) => {
          const job = state.deletionJobs.get(where.id);
          if (job) Object.assign(job, data);
          return job ? { ...job } : null;
        },
      ),
    },
    rewardPenaltySlip: {
      count: vi.fn(
        async ({ where }: { where?: Record<string, unknown> } = {}) =>
          [...state.slips.values()].filter((s) => matchesSlipWhere(s, where)).length,
      ),
      findMany: vi.fn(
        async ({
          where,
          include,
          skip,
          take,
        }: {
          where?: Record<string, unknown>;
          include?: Record<string, unknown>;
          skip?: number;
          take?: number;
        } = {}) => {
          let list = [...state.slips.values()]
            .filter((s) => matchesSlipWhere(s, where))
            .sort(
              (a, b) =>
                b.occurredAt.getTime() - a.occurredAt.getTime() ||
                b.createdAt.getTime() - a.createdAt.getTime(),
            );
          if (skip !== undefined) list = list.slice(skip);
          if (take !== undefined) list = list.slice(0, take);
          return list.map((s) => hydrateSlip(s, include));
        },
      ),
      findUnique: vi.fn(
        async ({
          where,
          include,
        }: {
          where: { id: string };
          include?: Record<string, unknown>;
        }) => {
          const s = state.slips.get(where.id);
          return s ? hydrateSlip(s, include) : null;
        },
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const id = nextId('slip');
        const slip: StoredSlip = {
          id,
          code: data.code as string,
          branchId: data.branchId as string,
          occurredAt: data.occurredAt as Date,
          orderCode: (data.orderCode as string | null) ?? null,
          reason: data.reason as string,
          payrollMonth: data.payrollMonth as string,
          type: data.type as RewardPenaltyType,
          handling: data.handling as RewardPenaltyHandling,
          status: data.status as RewardPenaltySlipStatus,
          reportedById: data.reportedById as string,
          reviewerId: null,
          approvedById: null,
          canceledById: null,
          reportedAt: (data.reportedAt as Date) ?? now,
          submittedAt: null,
          approvedAt: null,
          canceledAt: null,
          cancelReason: null,
          returnReason: null,
          createdAt: now,
          updatedAt: now,
        };
        state.slips.set(id, slip);

        const linesCreate =
          (data.lines as { create?: Array<Record<string, unknown>> })?.create ?? [];
        for (const l of linesCreate) {
          const lineId = nextId('line');
          state.lines.set(lineId, {
            id: lineId,
            slipId: id,
            employeeId: l.employeeId as string,
            amount: new Prisma.Decimal(l.amount as Prisma.Decimal.Value),
            type: (l.type as RewardPenaltyType | null) ?? null,
            handling: (l.handling as RewardPenaltyHandling | null) ?? null,
            note: (l.note as string | null) ?? null,
            settlementStatus: (l.settlementStatus as RewardPenaltySettlementStatus) ?? 'NONE',
            collectedAt: null,
            collectedById: null,
            collectedNote: null,
            createdAt: now,
            updatedAt: now,
          });
        }

        const attCreate =
          (data.attachments as { create?: Array<Record<string, unknown>> } | undefined)?.create ??
          [];
        for (const a of attCreate) {
          const attId = nextId('att');
          state.attachments.set(attId, {
            id: attId,
            slipId: id,
            storageKey: a.storageKey as string,
            storageUploadId: (a.storageUploadId as string | null) ?? null,
            fileName: a.fileName as string,
            mimeType: a.mimeType as string,
            sizeBytes: a.sizeBytes as number,
            sortOrder: (a.sortOrder as number) ?? 0,
            uploadedById: a.uploadedById as string,
            createdAt: now,
          });
        }

        const evtCreate = (data.events as { create?: Record<string, unknown> } | undefined)?.create;
        if (evtCreate) {
          state.events.push({
            id: nextId('evt'),
            slipId: id,
            lineId: (evtCreate.lineId as string | null) ?? null,
            action: evtCreate.action as RewardPenaltyAuditAction,
            fromStatus: (evtCreate.fromStatus as RewardPenaltySlipStatus | null) ?? null,
            toStatus: (evtCreate.toStatus as RewardPenaltySlipStatus | null) ?? null,
            actorId: (evtCreate.actorId as string | null) ?? null,
            reason: (evtCreate.reason as string | null) ?? null,
            metadata: (evtCreate.metadata as Record<string, unknown> | null) ?? null,
            createdAt: now,
          });
        }

        return { id };
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; status?: RewardPenaltySlipStatus };
          data: Partial<StoredSlip>;
        }) => {
          if (raceFlags.nextSlipUpdateCountZero) {
            raceFlags.nextSlipUpdateCountZero = false;
            return { count: 0 };
          }
          const slip = state.slips.get(where.id);
          if (!slip) return { count: 0 };
          if (where.status !== undefined && slip.status !== where.status) return { count: 0 };
          Object.assign(slip, data);
          return { count: 1 };
        },
      ),
    },
    rewardPenaltyLine: {
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        return [...state.lines.values()]
          .filter((l) => {
            if (where?.employeeId !== undefined) {
              if (!matchesStringFilter(l.employeeId, where.employeeId)) return false;
            }
            if (where?.slip && typeof where.slip === 'object') {
              const slip = state.slips.get(l.slipId);
              if (!slip || !matchesSlipWhere(slip, where.slip as Record<string, unknown>)) {
                return false;
              }
            }
            return true;
          })
          .map((l) => {
            const slip = state.slips.get(l.slipId)!;
            const emp = employees.get(l.employeeId)!;
            return {
              employeeId: l.employeeId,
              amount: l.amount,
              type: l.type,
              handling: l.handling,
              settlementStatus: l.settlementStatus,
              slip: { type: slip.type, handling: slip.handling },
              employee: { id: emp.id, employeeNo: emp.employeeNo, fullName: emp.fullName },
            };
          });
      }),
      deleteMany: vi.fn(
        async ({ where }: { where: { slipId: string; id?: { notIn: string[] } } }) => {
          let count = 0;
          for (const [id, line] of state.lines.entries()) {
            if (line.slipId !== where.slipId) continue;
            if (where.id?.notIn && where.id.notIn.includes(id)) continue;
            state.lines.delete(id);
            count += 1;
          }
          return { count };
        },
      ),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Partial<StoredLine> }) => {
          const line = state.lines.get(where.id)!;
          Object.assign(line, data);
          return { ...line };
        },
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const id = nextId('line');
        const line: StoredLine = {
          id,
          slipId: data.slipId as string,
          employeeId: data.employeeId as string,
          amount: new Prisma.Decimal(data.amount as Prisma.Decimal.Value),
          type: (data.type as RewardPenaltyType | null) ?? null,
          handling: (data.handling as RewardPenaltyHandling | null) ?? null,
          note: (data.note as string | null) ?? null,
          settlementStatus: (data.settlementStatus as RewardPenaltySettlementStatus) ?? 'NONE',
          collectedAt: null,
          collectedById: null,
          collectedNote: null,
          createdAt: now,
          updatedAt: now,
        };
        state.lines.set(id, line);
        return { ...line };
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: {
            id?: string | { in: string[] };
            slipId?: string;
            settlementStatus?: RewardPenaltySettlementStatus;
          };
          data: Partial<StoredLine>;
        }) => {
          if (raceFlags.nextLineUpdateCountZero) {
            raceFlags.nextLineUpdateCountZero = false;
            return { count: 0 };
          }
          let count = 0;
          for (const line of state.lines.values()) {
            if (where.slipId && line.slipId !== where.slipId) continue;
            if (typeof where.id === 'string' && line.id !== where.id) continue;
            if (where.id && typeof where.id === 'object' && !where.id.in.includes(line.id)) {
              continue;
            }
            if (where.settlementStatus && line.settlementStatus !== where.settlementStatus) {
              continue;
            }
            Object.assign(line, data);
            count += 1;
          }
          return { count };
        },
      ),
    },
    rewardPenaltyAttachment: {
      deleteMany: vi.fn(
        async ({ where }: { where: { slipId: string; storageKey?: { in: string[] } } }) => {
          let count = 0;
          for (const [id, att] of state.attachments.entries()) {
            if (att.slipId !== where.slipId) continue;
            if (where.storageKey?.in && !where.storageKey.in.includes(att.storageKey)) continue;
            state.attachments.delete(id);
            count += 1;
          }
          return { count };
        },
      ),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Partial<StoredAttachment> }) => {
          const att = state.attachments.get(where.id)!;
          Object.assign(att, data);
          return { ...att };
        },
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const id = nextId('att');
        const att: StoredAttachment = {
          id,
          slipId: data.slipId as string,
          storageKey: data.storageKey as string,
          storageUploadId: (data.storageUploadId as string | null) ?? null,
          fileName: data.fileName as string,
          mimeType: data.mimeType as string,
          sizeBytes: data.sizeBytes as number,
          sortOrder: (data.sortOrder as number) ?? 0,
          uploadedById: data.uploadedById as string,
          createdAt: new Date(),
        };
        state.attachments.set(id, att);
        return { ...att };
      }),
      count: vi.fn(
        async ({ where }: { where: { storageKey: string } }) =>
          [...state.attachments.values()].filter((a) => a.storageKey === where.storageKey).length,
      ),
    },
    rewardPenaltySlipEvent: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const evt: StoredEvent = {
          id: nextId('evt'),
          slipId: data.slipId as string,
          lineId: (data.lineId as string | null) ?? null,
          action: data.action as RewardPenaltyAuditAction,
          fromStatus: (data.fromStatus as RewardPenaltySlipStatus | null) ?? null,
          toStatus: (data.toStatus as RewardPenaltySlipStatus | null) ?? null,
          actorId: (data.actorId as string | null) ?? null,
          reason: (data.reason as string | null) ?? null,
          metadata: (data.metadata as Record<string, unknown> | null) ?? null,
          createdAt: new Date(),
        };
        state.events.push(evt);
        return evt;
      }),
    },
  };

  // Unused models for StorageCleanupService.isReferenced
  const zeroModel = { count: vi.fn().mockResolvedValue(0) };
  const prisma = {
    ...dbClient,
    $transaction: vi.fn(async <T>(fn: (tx: typeof dbClient) => Promise<T>): Promise<T> => {
      const snapshot = cloneState(state);
      try {
        return await fn(dbClient);
      } catch (err) {
        state = snapshot;
        throw err;
      }
    }),
    employeeAsset: zeroModel,
    employeeDocument: zeroModel,
    faceProfile: zeroModel,
    attendance: zeroModel,
    attendanceSession: zeroModel,
    attendanceCorrectionRequest: zeroModel,
    leaveRequest: zeroModel,
    candidate: zeroModel,
    taskAttachment: zeroModel,
    documentVersion: zeroModel,
    companySetting: zeroModel,
    messageAttachment: zeroModel,
    // Keep user & employee count returning 0 for StorageCleanupService.isReferenced
    user: { ...dbClient.user, count: vi.fn().mockResolvedValue(0) },
    employee: { ...dbClient.employee, count: vi.fn().mockResolvedValue(0) },
  };

  const audit = {
    record: vi.fn().mockResolvedValue(undefined),
  };

  let uploadSeq = 0;
  const storage = {
    buildKey: vi.fn((folder: string, name: string) => {
      uploadSeq += 1;
      return `${folder}/u${uploadSeq}-${name}`;
    }),
    presignedUpload: vi.fn(async (key: string, ttl: number) => {
      const id = nextId('upl');
      state.uploads.set(id, {
        id,
        key,
        claimedAt: null,
        deletedAt: null,
        lockedAt: null,
        expiresAt: new Date(Date.now() + ttl * 1000),
        attempts: 0,
        lastError: null,
      });
      return {
        url: `http://localhost:4100/api/v1/storage/upload?key=${encodeURIComponent(key)}`,
        key,
        expiresIn: ttl,
      };
    }),
    presignedDownload: vi.fn(
      async (key: string) =>
        `http://localhost:4100/api/v1/storage/download?key=${encodeURIComponent(key)}`,
    ),
    removeStrict: vi.fn().mockResolvedValue(undefined),
  };

  const storageCleanup = {
    enqueueMany: vi.fn(async (keys: string[]) => {
      for (const key of keys) {
        const id = nextId('deljob');
        state.deletionJobs.set(id, {
          id,
          key,
          attempts: 0,
          deletedAt: null,
          lockedAt: null,
          lastError: null,
        });
      }
    }),
  };

  const notifications = {
    notifyUser: vi.fn().mockResolvedValue(undefined),
  };

  const service = new RewardPenaltyService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    storage as unknown as StorageService,
    storageCleanup as unknown as StorageCleanupService,
    notifications as unknown as NotificationService,
  );

  const controller = new RewardPenaltyController(service);
  const cleanupWorker = new StorageCleanupService(
    prisma as unknown as PrismaService,
    storage as unknown as StorageService,
  );

  return {
    service,
    controller,
    cleanupWorker,
    prisma,
    audit,
    storage,
    storageCleanup,
    notifications,
    raceFlags,
    getState: () => state,
  };
}

// =============================================================================
// Acceptance Suite — Mục 10 (10.1 – 10.6) & Security
// =============================================================================

describe('RewardPenalty GĐ2 Acceptance Tests (Mục 10)', () => {
  describe('Mục 10.1 — Phiếu 3 nhân viên, 3 số tiền khác nhau, áp cùng số tiền & ràng buộc dữ liệu', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-04T09:30:00+07:00'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('tạo phiếu 3 NV (100k, 250k, 500k) => totalAmount=850_000, lineCount=3, mã RP-202612-0001; sửa DRAFT áp cùng số tiền 150k => totalAmount=450_000 và giữ nguyên mã', async () => {
      const { service } = createAcceptanceHarness();

      const created = await service.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-04T09:00:00+07:00',
          payrollMonth: '2026-12',
          type: 'WORK_PENALTY',
          handling: 'PAYROLL_ADJUSTMENT',
          orderCode: 'DH-202612-01',
          reason: 'Đóng gói thiếu phụ kiện cho khách',
          lines: [
            { employeeId: 'emp-1', amount: 100_000, note: 'Kiểm đếm' },
            { employeeId: 'emp-2', amount: 250_000, note: 'Đóng gói' },
            { employeeId: 'emp-3', amount: 500_000, note: 'Trưởng ca' },
          ],
        },
        hrUser,
        ctxFor(hrUser),
      );

      expect(created.code).toBe('RP-202612-0001');
      expect(created.status).toBe('DRAFT');
      expect(created.displayStatus).toBe('DRAFT');
      expect(created.scopeView).toBe('FULL');
      expect(created.lineCount).toBe(3);
      expect(created.totalAmount).toBe(850_000);
      expect(created.lines.map((l) => [l.employeeId, l.amount])).toEqual([
        ['emp-1', 100_000],
        ['emp-2', 250_000],
        ['emp-3', 500_000],
      ]);

      // Apply same amount (150_000) to all 3 existing lines in DRAFT + change payrollMonth
      const updated = await service.update(
        created.id,
        {
          payrollMonth: '2027-01',
          lines: created.lines.map((line) => ({
            id: line.id,
            employeeId: line.employeeId,
            amount: 150_000,
            note: 'Áp cùng số tiền',
          })),
        },
        hrUser,
        ctxFor(hrUser),
      );

      expect(updated.code).toBe('RP-202612-0001');
      expect(updated.payrollMonth).toBe('2027-01');
      expect(updated.lineCount).toBe(3);
      expect(updated.totalAmount).toBe(450_000);
      expect(updated.lines.every((l) => l.amount === 150_000)).toBe(true);
    });

    it('chặn trùng employeeId (400), amount <= 0 (400), đổi employeeId trên line.id cũ (400), và cảnh báo INACTIVE/ABANDONED vẫn tạo được phiếu', async () => {
      const { service } = createAcceptanceHarness();

      // Duplicate employeeId on create -> 400
      await expect(
        service.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-12-04T09:00:00+07:00',
            payrollMonth: '2026-12',
            type: 'WORK_PENALTY',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'Trùng nhân viên',
            lines: [
              { employeeId: 'emp-1', amount: 100_000 },
              { employeeId: 'emp-1', amount: 200_000 },
            ],
          },
          hrUser,
          ctxFor(hrUser),
        ),
      ).rejects.toThrow(BadRequestException);

      // amount <= 0 (0 and negative) -> 400
      for (const invalidAmount of [0, -50_000]) {
        await expect(
          service.create(
            {
              branchId: 'branch-a',
              occurredAt: '2026-12-04T09:00:00+07:00',
              payrollMonth: '2026-12',
              type: 'WORK_PENALTY',
              handling: 'PAYROLL_ADJUSTMENT',
              reason: 'Số tiền không hợp lệ',
              lines: [{ employeeId: 'emp-1', amount: invalidAmount }],
            },
            hrUser,
            ctxFor(hrUser),
          ),
        ).rejects.toThrow(BadRequestException);
      }

      // Create valid slip with INACTIVE + ABANDONED employees -> succeeds with 2 INACTIVE_EMPLOYEE warnings
      const slip = await service.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-04T09:00:00+07:00',
          payrollMonth: '2026-12',
          type: 'DAMAGE_SHIP_COMPENSATION',
          handling: 'PAYROLL_ADJUSTMENT',
          reason: 'Quyết toán hàng thiếu cho NV đã nghỉ',
          lines: [
            { employeeId: 'emp-inactive', amount: 120_000 },
            { employeeId: 'emp-abandoned', amount: 80_000 },
          ],
        },
        hrUser,
        ctxFor(hrUser),
      );

      expect(slip.totalAmount).toBe(200_000);
      expect(slip.lineCount).toBe(2);
      expect(slip.warnings).toHaveLength(2);
      expect(slip.warnings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'INACTIVE_EMPLOYEE',
            employeeId: 'emp-inactive',
            workStatus: 'INACTIVE',
          }),
          expect.objectContaining({
            code: 'INACTIVE_EMPLOYEE',
            employeeId: 'emp-abandoned',
            workStatus: 'ABANDONED',
          }),
        ]),
      );

      // Changing employeeId on existing line.id in update -> 400
      await expect(
        service.update(
          slip.id,
          {
            lines: [
              { id: slip.lines[0].id, employeeId: 'emp-1', amount: 120_000 },
              { id: slip.lines[1].id, employeeId: 'emp-abandoned', amount: 80_000 },
            ],
          },
          hrUser,
          ctxFor(hrUser),
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('Mục 10.2 — Toàn bộ vòng đời trạng thái & ma trận lỗi/race 409', () => {
    it('đi trọn vòng đời DRAFT -> submit -> return -> DRAFT -> submit -> approve cho cả PAYROLL_ADJUSTMENT và CASH_SETTLEMENT (từng dòng)', async () => {
      const { service } = createAcceptanceHarness();

      // Branch 1: PAYROLL_ADJUSTMENT lifecycle
      const payrollSlip = await service.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-04T10:00:00+07:00',
          payrollMonth: '2026-12',
          type: 'POINT_BONUS',
          handling: 'PAYROLL_ADJUSTMENT',
          reason: 'Thưởng KPI tháng 12',
          lines: [{ employeeId: 'emp-1', amount: 300_000 }],
        },
        managerBranchA,
        ctxFor(managerBranchA),
      );
      expect(payrollSlip.displayStatus).toBe('DRAFT');

      const submitted1 = await service.submit(
        payrollSlip.id,
        { note: 'Gửi lần 1' },
        managerBranchA,
        ctxFor(managerBranchA),
      );
      expect(submitted1.status).toBe('PENDING_REVIEW');
      expect(submitted1.displayStatus).toBe('PENDING_REVIEW');

      // Return requires reason >= 3 chars
      await expect(
        service.returnToDraft(payrollSlip.id, { reason: 'ab' }, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(BadRequestException);

      const returned = await service.returnToDraft(
        payrollSlip.id,
        { reason: 'Bổ sung mã đơn hàng' },
        hrUser,
        ctxFor(hrUser),
      );
      expect(returned.status).toBe('DRAFT');
      expect(returned.displayStatus).toBe('DRAFT');
      expect(returned.returnReason).toBe('Bổ sung mã đơn hàng');

      const submitted2 = await service.submit(
        payrollSlip.id,
        { note: 'Đã bổ sung' },
        managerBranchA,
        ctxFor(managerBranchA),
      );
      expect(submitted2.status).toBe('PENDING_REVIEW');
      expect(submitted2.returnReason).toBeNull();

      const approvedPayroll = await service.approve(
        payrollSlip.id,
        { note: 'Duyệt cộng lương' },
        hrUser,
        ctxFor(hrUser),
      );
      expect(approvedPayroll.status).toBe('APPROVED');
      expect(approvedPayroll.displayStatus).toBe('APPROVED');
      expect(approvedPayroll.lines[0].settlementStatus).toBe('NONE');

      // Branch 2: CASH_SETTLEMENT 2-line lifecycle (PENDING_COLLECTION -> partial -> SETTLED)
      const cashSlip = await service.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-04T10:30:00+07:00',
          payrollMonth: '2026-12',
          type: 'DAMAGE_SHIP_COMPENSATION',
          handling: 'CASH_SETTLEMENT',
          reason: 'Thu tiền mặt đền hàng hỏng',
          lines: [
            { employeeId: 'emp-1', amount: 120_000 },
            { employeeId: 'emp-2', amount: 180_000 },
          ],
        },
        hrUser,
        ctxFor(hrUser),
      );
      await service.submit(cashSlip.id, {}, hrUser, ctxFor(hrUser));
      const approvedCash = await service.approve(cashSlip.id, {}, hrUser, ctxFor(hrUser));

      expect(approvedCash.status).toBe('APPROVED');
      expect(approvedCash.displayStatus).toBe('PENDING_COLLECTION');
      expect(approvedCash.lines.every((l) => l.settlementStatus === 'PENDING_COLLECTION')).toBe(
        true,
      );

      // Mark line 1 collected -> slip stays PENDING_COLLECTION
      const afterLine1 = await service.markLineCollected(
        cashSlip.id,
        approvedCash.lines[0].id,
        { note: 'Đã thu NV1' },
        hrUser,
        ctxFor(hrUser),
      );
      expect(afterLine1.lines[0].settlementStatus).toBe('SETTLED');
      expect(afterLine1.lines[1].settlementStatus).toBe('PENDING_COLLECTION');
      expect(afterLine1.displayStatus).toBe('PENDING_COLLECTION');

      // Mark line 2 collected -> slip transitions to SETTLED
      const afterLine2 = await service.markLineCollected(
        cashSlip.id,
        approvedCash.lines[1].id,
        { note: 'Đã thu NV2' },
        hrUser,
        ctxFor(hrUser),
      );
      expect(afterLine2.lines[1].settlementStatus).toBe('SETTLED');
      expect(afterLine2.displayStatus).toBe('SETTLED');
    });

    it('trả 409 Conflict cho toàn bộ ma trận chuyển trạng thái sai, bấm đúp, kỳ lương đã chốt và race updateMany.count === 0', async () => {
      const { service, raceFlags } = createAcceptanceHarness();

      const createCashDraft = () =>
        service.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-12-04T11:00:00+07:00',
            payrollMonth: '2026-12',
            type: 'WORK_PENALTY',
            handling: 'CASH_SETTLEMENT',
            reason: 'Test ma trận 409',
            lines: [
              { employeeId: 'emp-1', amount: 100_000, handling: 'CASH_SETTLEMENT' },
              { employeeId: 'emp-2', amount: 150_000, handling: 'PAYROLL_ADJUSTMENT' },
              { employeeId: 'emp-3', amount: 50_000, handling: 'WAIVED' },
            ],
          },
          hrUser,
          ctxFor(hrUser),
        );

      // --- State: DRAFT ---
      const draft = await createCashDraft();
      await expect(
        service.returnToDraft(draft.id, { reason: 'Không hợp lệ' }, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);
      await expect(service.approve(draft.id, {}, hrUser, ctxFor(hrUser))).rejects.toThrow(
        ConflictException,
      );
      await expect(
        service.markLineCollected(draft.id, draft.lines[0].id, {}, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);

      // Race updateMany.count === 0 on update & submit
      raceFlags.nextSlipUpdateCountZero = true;
      await expect(
        service.update(draft.id, { reason: 'Race update' }, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);

      raceFlags.nextSlipUpdateCountZero = true;
      await expect(service.submit(draft.id, {}, hrUser, ctxFor(hrUser))).rejects.toThrow(
        ConflictException,
      );

      // --- State: PENDING_REVIEW ---
      await service.submit(draft.id, {}, hrUser, ctxFor(hrUser));
      const editedPending = await service.update(
        draft.id,
        { reason: 'Sửa khi chờ duyệt' },
        hrUser,
        ctxFor(hrUser),
      );
      expect(editedPending.status).toBe('PENDING_REVIEW');
      expect(editedPending.reason).toBe('Sửa khi chờ duyệt');
      await expect(service.submit(draft.id, {}, hrUser, ctxFor(hrUser))).rejects.toThrow(
        ConflictException,
      );
      await expect(
        service.markLineCollected(draft.id, draft.lines[0].id, {}, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);

      // Race on returnToDraft & approve
      raceFlags.nextSlipUpdateCountZero = true;
      await expect(
        service.returnToDraft(draft.id, { reason: 'Race return' }, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);

      raceFlags.nextSlipUpdateCountZero = true;
      await expect(service.approve(draft.id, {}, hrUser, ctxFor(hrUser))).rejects.toThrow(
        ConflictException,
      );

      // Locked payroll period on approve -> 409
      const lockSpy = vi
        .spyOn(service, 'assertPayrollMonthOpen')
        .mockRejectedValueOnce(new ConflictException('Kỳ lương 2026-12 đã chốt'));
      await expect(service.approve(draft.id, {}, hrUser, ctxFor(hrUser))).rejects.toThrow(
        ConflictException,
      );
      lockSpy.mockRestore();

      // --- State: APPROVED ---
      const approved = await service.approve(draft.id, {}, hrUser, ctxFor(hrUser));
      await expect(
        service.update(approved.id, { reason: 'Sửa sau duyệt' }, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);
      await expect(service.submit(approved.id, {}, hrUser, ctxFor(hrUser))).rejects.toThrow(
        ConflictException,
      );
      await expect(
        service.returnToDraft(approved.id, { reason: 'Trả sau duyệt' }, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);
      await expect(service.approve(approved.id, {}, hrUser, ctxFor(hrUser))).rejects.toThrow(
        ConflictException,
      );

      // mark-collected on PAYROLL_ADJUSTMENT & WAIVED lines -> 409
      await expect(
        service.markLineCollected(approved.id, approved.lines[1].id, {}, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.markLineCollected(approved.id, approved.lines[2].id, {}, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);

      // Race on mark-collected -> 409
      raceFlags.nextLineUpdateCountZero = true;
      await expect(
        service.markLineCollected(approved.id, approved.lines[0].id, {}, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);

      // Settle line 0, then double-click mark-collected -> 409
      await service.markLineCollected(
        approved.id,
        approved.lines[0].id,
        {},
        hrUser,
        ctxFor(hrUser),
      );
      await expect(
        service.markLineCollected(approved.id, approved.lines[0].id, {}, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);

      // Cancel APPROVED with >= 1 SETTLED line -> 409 even for admin
      await expect(
        service.cancel(
          approved.id,
          { reason: 'Hủy khi đã thu 1 dòng' },
          adminUser,
          ctxFor(adminUser),
        ),
      ).rejects.toThrow(ConflictException);

      // --- State: CANCELED ---
      const toCancel = await createCashDraft();
      raceFlags.nextSlipUpdateCountZero = true;
      await expect(
        service.cancel(toCancel.id, { reason: 'Race cancel' }, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);

      await service.cancel(toCancel.id, { reason: 'Hủy phiếu nháp' }, hrUser, ctxFor(hrUser));
      await expect(
        service.update(toCancel.id, { reason: 'Sửa khi đã hủy' }, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);
      await expect(service.submit(toCancel.id, {}, hrUser, ctxFor(hrUser))).rejects.toThrow(
        ConflictException,
      );
      await expect(
        service.returnToDraft(toCancel.id, { reason: 'Trả khi đã hủy' }, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);
      await expect(service.approve(toCancel.id, {}, hrUser, ctxFor(hrUser))).rejects.toThrow(
        ConflictException,
      );
      await expect(
        service.markLineCollected(toCancel.id, toCancel.lines[0].id, {}, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.cancel(toCancel.id, { reason: 'Hủy lại lần 2' }, adminUser, ctxFor(adminUser)),
      ).rejects.toThrow(ConflictException);
    });

    it('thực thi quy tắc hủy APPROVED: hr/manager bị 403, admin thiếu lý do (<3 ký tự) bị 400, admin có lý do khi chưa SETTLED hủy thành công và reset PENDING_COLLECTION về NONE', async () => {
      const { service } = createAcceptanceHarness();

      const slip = await service.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-04T12:00:00+07:00',
          payrollMonth: '2026-12',
          type: 'DAMAGE_SHIP_COMPENSATION',
          handling: 'CASH_SETTLEMENT',
          reason: 'Đền ship cần hủy sau duyệt',
          lines: [{ employeeId: 'emp-1', amount: 200_000 }],
        },
        hrUser,
        ctxFor(hrUser),
      );
      await service.submit(slip.id, {}, hrUser, ctxFor(hrUser));
      const approved = await service.approve(slip.id, {}, hrUser, ctxFor(hrUser));
      expect(approved.lines[0].settlementStatus).toBe('PENDING_COLLECTION');

      // HR -> 403
      await expect(
        service.cancel(approved.id, { reason: 'HR cố hủy phiếu đã duyệt' }, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ForbiddenException);

      // Manager -> 403
      await expect(
        service.cancel(
          approved.id,
          { reason: 'Manager cố hủy phiếu đã duyệt' },
          managerBranchA,
          ctxFor(managerBranchA),
        ),
      ).rejects.toThrow(ForbiddenException);

      // Admin without reason or reason < 3 chars -> 400
      for (const badDto of [undefined, { reason: '' }, { reason: '  ' }, { reason: 'ab' }]) {
        await expect(
          service.cancel(approved.id, badDto, adminUser, ctxFor(adminUser)),
        ).rejects.toThrow(BadRequestException);
      }

      // Admin with valid reason while PENDING_COLLECTION (not SETTLED) -> CANCELED + reset to NONE
      const canceled = await service.cancel(
        approved.id,
        { reason: 'Nhập sai nhân viên, hủy lập lại' },
        adminUser,
        ctxFor(adminUser),
      );
      expect(canceled.status).toBe('CANCELED');
      expect(canceled.displayStatus).toBe('CANCELED');
      expect(canceled.cancelReason).toBe('Nhập sai nhân viên, hủy lập lại');
      expect(canceled.lines[0].settlementStatus).toBe('NONE');
    });
  });

  describe('Mục 10.3 — Đối chiếu số liệu summary theo (employeeId, payrollMonth)', () => {
    it('chỉ cộng dòng APPROVED có effectiveHandling === PAYROLL_ADJUSTMENT theo đúng payrollMonth (gồm phiếu xảy ra tháng 11 áp tháng 12), loại bỏ hoàn toàn DRAFT/PENDING_REVIEW/CANCELED/CASH_SETTLEMENT/WAIVED', async () => {
      const { service } = createAcceptanceHarness();

      async function createAndApprove(
        input: Parameters<RewardPenaltyService['create']>[0],
        settleEmployeeIds: string[] = [],
      ) {
        const created = await service.create(input, hrUser, ctxFor(hrUser));
        await service.submit(created.id, {}, hrUser, ctxFor(hrUser));
        const approved = await service.approve(created.id, {}, hrUser, ctxFor(hrUser));
        for (const empId of settleEmployeeIds) {
          const line = approved.lines.find((l) => l.employeeId === empId);
          if (line) {
            await service.markLineCollected(approved.id, line.id, {}, hrUser, ctxFor(hrUser));
          }
        }
        return approved;
      }

      // 1. Occurred in Nov 2026, applied to payrollMonth 2026-12 (POINT_BONUS, PAYROLL_ADJUSTMENT)
      await createAndApprove({
        branchId: 'branch-a',
        occurredAt: '2026-11-28T16:00:00+07:00',
        payrollMonth: '2026-12',
        type: 'POINT_BONUS',
        handling: 'PAYROLL_ADJUSTMENT',
        reason: 'Thưởng điểm cuối T11 đẩy sang lương T12',
        lines: [{ employeeId: 'emp-1', amount: 300_000 }],
      });

      // 2. OTHER_BONUS + WORK_PENALTY + line-level override to DAMAGE_SHIP_COMPENSATION
      await createAndApprove({
        branchId: 'branch-a',
        occurredAt: '2026-12-03T10:00:00+07:00',
        payrollMonth: '2026-12',
        type: 'WORK_PENALTY',
        handling: 'PAYROLL_ADJUSTMENT',
        reason: 'Tổng hợp thưởng phạt T12',
        lines: [
          { employeeId: 'emp-1', amount: 120_000, type: 'OTHER_BONUS' },
          { employeeId: 'emp-2', amount: 180_000, type: 'DAMAGE_SHIP_COMPENSATION' },
        ],
      });

      // 3. WORK_PENALTY & OTHER_DEDUCTION & line override CASH->PAYROLL for emp-1, CASH SETTLED for emp-2
      await createAndApprove(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-04T10:00:00+07:00',
          payrollMonth: '2026-12',
          type: 'WORK_PENALTY',
          handling: 'CASH_SETTLEMENT',
          reason: 'Phạt hỗn hợp override dòng',
          lines: [
            {
              employeeId: 'emp-1',
              amount: 60_000,
              type: 'DAMAGE_SHIP_COMPENSATION',
              handling: 'PAYROLL_ADJUSTMENT',
            },
            { employeeId: 'emp-2', amount: 200_000 },
          ],
        },
        ['emp-2'],
      );

      await createAndApprove({
        branchId: 'branch-a',
        occurredAt: '2026-12-05T10:00:00+07:00',
        payrollMonth: '2026-12',
        type: 'WORK_PENALTY',
        handling: 'PAYROLL_ADJUSTMENT',
        reason: 'Phạt công việc T12',
        lines: [{ employeeId: 'emp-1', amount: 75_000 }],
      });

      await createAndApprove({
        branchId: 'branch-a',
        occurredAt: '2026-12-06T10:00:00+07:00',
        payrollMonth: '2026-12',
        type: 'OTHER_DEDUCTION',
        handling: 'PAYROLL_ADJUSTMENT',
        reason: 'Trừ đồng phục T12',
        lines: [{ employeeId: 'emp-1', amount: 45_000 }],
      });

      // 4. CASH_SETTLEMENT (bonus & penalty, pending & settled) -> MUST stay out of payrollAdjustment
      await createAndApprove({
        branchId: 'branch-a',
        occurredAt: '2026-12-07T10:00:00+07:00',
        payrollMonth: '2026-12',
        type: 'POINT_BONUS',
        handling: 'CASH_SETTLEMENT',
        reason: 'Chi thưởng nóng tiền mặt (chờ chi)',
        lines: [{ employeeId: 'emp-1', amount: 500_000 }],
      });
      await createAndApprove(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-08T10:00:00+07:00',
          payrollMonth: '2026-12',
          type: 'OTHER_BONUS',
          handling: 'CASH_SETTLEMENT',
          reason: 'Chi thưởng tiền mặt (đã chi)',
          lines: [{ employeeId: 'emp-1', amount: 250_000 }],
        },
        ['emp-1'],
      );
      await createAndApprove({
        branchId: 'branch-a',
        occurredAt: '2026-12-09T10:00:00+07:00',
        payrollMonth: '2026-12',
        type: 'WORK_PENALTY',
        handling: 'CASH_SETTLEMENT',
        reason: 'Thu phạt tiền mặt (chờ thu)',
        lines: [{ employeeId: 'emp-1', amount: 110_000 }],
      });
      await createAndApprove(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-10T10:00:00+07:00',
          payrollMonth: '2026-12',
          type: 'DAMAGE_SHIP_COMPENSATION',
          handling: 'CASH_SETTLEMENT',
          reason: 'Thu đền hàng tiền mặt (đã thu)',
          lines: [{ employeeId: 'emp-1', amount: 90_000 }],
        },
        ['emp-1'],
      );

      // 5. WAIVED (slip-level and line-level override from PAYROLL_ADJUSTMENT) -> MUST stay out of payrollAdjustment
      await createAndApprove({
        branchId: 'branch-a',
        occurredAt: '2026-12-11T10:00:00+07:00',
        payrollMonth: '2026-12',
        type: 'POINT_BONUS',
        handling: 'WAIVED',
        reason: 'Thưởng miễn tính',
        lines: [{ employeeId: 'emp-1', amount: 400_000 }],
      });
      await createAndApprove({
        branchId: 'branch-a',
        occurredAt: '2026-12-12T10:00:00+07:00',
        payrollMonth: '2026-12',
        type: 'WORK_PENALTY',
        handling: 'PAYROLL_ADJUSTMENT',
        reason: 'Miễn phạt ở mức dòng',
        lines: [{ employeeId: 'emp-1', amount: 333_000, handling: 'WAIVED' }],
      });

      // 6. Noise slips in 2026-12 (DRAFT, PENDING_REVIEW, CANCELED) -> MUST be excluded
      await service.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-13T10:00:00+07:00',
          payrollMonth: '2026-12',
          type: 'POINT_BONUS',
          handling: 'PAYROLL_ADJUSTMENT',
          reason: 'Nháp không tính',
          lines: [{ employeeId: 'emp-1', amount: 1_000_000 }],
        },
        hrUser,
        ctxFor(hrUser),
      );
      const pendingNoise = await service.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-14T10:00:00+07:00',
          payrollMonth: '2026-12',
          type: 'WORK_PENALTY',
          handling: 'PAYROLL_ADJUSTMENT',
          reason: 'Chờ duyệt không tính',
          lines: [{ employeeId: 'emp-1', amount: 999_000 }],
        },
        hrUser,
        ctxFor(hrUser),
      );
      await service.submit(pendingNoise.id, {}, hrUser, ctxFor(hrUser));

      const canceledNoise = await createAndApprove({
        branchId: 'branch-a',
        occurredAt: '2026-12-15T10:00:00+07:00',
        payrollMonth: '2026-12',
        type: 'OTHER_BONUS',
        handling: 'PAYROLL_ADJUSTMENT',
        reason: 'Đã hủy không tính',
        lines: [{ employeeId: 'emp-1', amount: 888_000 }],
      });
      await service.cancel(
        canceledNoise.id,
        { reason: 'Hủy để loại khỏi tổng hợp' },
        adminUser,
        ctxFor(adminUser),
      );

      // 7. Approved slip in 2026-11 -> MUST only appear in 2026-11, not 2026-12
      await createAndApprove({
        branchId: 'branch-a',
        occurredAt: '2026-11-20T10:00:00+07:00',
        payrollMonth: '2026-11',
        type: 'POINT_BONUS',
        handling: 'PAYROLL_ADJUSTMENT',
        reason: 'Thưởng kỳ tháng 11',
        lines: [{ employeeId: 'emp-1', amount: 777_000 }],
      });

      const apiSummaryDec = await service.summarizeForPayroll({ payrollMonth: '2026-12' }, hrUser);
      const hookSummaryDec = await service.getPayrollSummaryByMonth('2026-12');

      expect(apiSummaryDec).toEqual(hookSummaryDec);
      expect(apiSummaryDec.payrollMonth).toBe('2026-12');
      expect(apiSummaryDec.items).toHaveLength(2);

      const emp1Dec = apiSummaryDec.items.find((i) => i.employeeId === 'emp-1')!;
      expect(emp1Dec.payrollAdjustment).toEqual({
        pointBonus: 300_000,
        otherBonus: 120_000,
        workPenalty: 75_000,
        damageShipCompensation: 60_000,
        otherDeduction: 45_000,
        totalBonus: 420_000,
        totalPenalty: 180_000,
        netAdjustment: 240_000,
        lineCount: 5,
      });
      expect(emp1Dec.cashSettlement).toEqual({
        totalBonus: 750_000,
        totalPenalty: 200_000,
        pendingBonus: 500_000,
        pendingPenalty: 110_000,
        settledBonus: 250_000,
        settledPenalty: 90_000,
        lineCount: 4,
      });
      expect(emp1Dec.waived).toEqual({
        totalBonus: 400_000,
        totalPenalty: 333_000,
        lineCount: 2,
      });

      const emp2Dec = apiSummaryDec.items.find((i) => i.employeeId === 'emp-2')!;
      expect(emp2Dec.payrollAdjustment).toEqual({
        pointBonus: 0,
        otherBonus: 0,
        workPenalty: 0,
        damageShipCompensation: 180_000,
        otherDeduction: 0,
        totalBonus: 0,
        totalPenalty: 180_000,
        netAdjustment: -180_000,
        lineCount: 1,
      });
      expect(emp2Dec.cashSettlement).toEqual({
        totalBonus: 0,
        totalPenalty: 200_000,
        pendingBonus: 0,
        pendingPenalty: 0,
        settledBonus: 0,
        settledPenalty: 200_000,
        lineCount: 1,
      });

      // Verify November 2026 summary ONLY includes 2026-11 (777k), NOT the Nov-occurred Dec-payroll slip (300k)
      const hookSummaryNov = await service.getPayrollSummaryByMonth('2026-11', ['emp-1']);
      expect(hookSummaryNov.items).toHaveLength(1);
      expect(hookSummaryNov.items[0].payrollAdjustment).toEqual({
        pointBonus: 777_000,
        otherBonus: 0,
        workPenalty: 0,
        damageShipCompensation: 0,
        otherDeduction: 0,
        totalBonus: 777_000,
        totalPenalty: 0,
        netAdjustment: 777_000,
        lineCount: 1,
      });
    });
  });

  describe('Mục 10.4 — Bảo mật SELF chống lộ tuyệt đối & phạm vi BRANCH cho quản lý', () => {
    it('SELF chống lộ tuyệt đối trên phiếu 3 NV (100k, 250k, 500k): ẩn totalAmount/lineCount/linesPreview, JSON không chứa tiền hay tên/mã đồng nghiệp, displayStatus & auditHistory chỉ theo dòng của mình, chặn NV ngoài phiếu và mọi endpoint ghi', async () => {
      const { service, controller } = createAcceptanceHarness();
      const guard = new PermissionsGuard(new Reflector());

      const slip = await service.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-04T14:00:00+07:00',
          payrollMonth: '2026-12',
          type: 'WORK_PENALTY',
          handling: 'PAYROLL_ADJUSTMENT',
          reason: 'Vi phạm quy trình ca chiều',
          lines: [
            { employeeId: 'emp-1', amount: 100_000, handling: 'PAYROLL_ADJUSTMENT' },
            { employeeId: 'emp-2', amount: 250_000, handling: 'CASH_SETTLEMENT' },
            { employeeId: 'emp-3', amount: 500_000, handling: 'CASH_SETTLEMENT' },
          ],
        },
        hrUser,
        ctxFor(hrUser),
      );
      await service.submit(slip.id, {}, hrUser, ctxFor(hrUser));
      const approved = await service.approve(slip.id, {}, hrUser, ctxFor(hrUser));

      // Settle emp-3 only (so emp-2 stays PENDING_COLLECTION and emp-3 becomes SETTLED)
      const emp3Line = approved.lines.find((l) => l.employeeId === 'emp-3')!;
      await service.markLineCollected(
        slip.id,
        emp3Line.id,
        { note: 'Đã thu Phạm Văn C' },
        hrUser,
        ctxFor(hrUser),
      );

      // Sanity check: HR sees full total 850_000 and overall displayStatus PENDING_COLLECTION
      const hrDetail = await service.getById(slip.id, hrUser);
      expect(hrDetail.scopeView).toBe('FULL');
      if (hrDetail.scopeView === 'FULL') {
        expect(hrDetail.totalAmount).toBe(850_000);
        expect(hrDetail.lineCount).toBe(3);
      }
      expect(hrDetail.displayStatus).toBe('PENDING_COLLECTION');

      // Employee 1 (SELF) calls GET / and GET /:id
      const selfList = await service.list({ payrollMonth: '2026-12' }, emp1User);
      expect(selfList.items).toHaveLength(1);
      const listItem = selfList.items[0];
      expect(listItem.scopeView).toBe('SELF');
      expect('totalAmount' in listItem).toBe(false);
      expect('lineCount' in listItem).toBe(false);
      expect('linesPreview' in listItem).toBe(false);
      // emp-2 PENDING_COLLECTION must NOT leak into emp-1's displayStatus
      expect(listItem.displayStatus).toBe('APPROVED');
      if (listItem.scopeView === 'SELF') {
        expect(listItem.myLine.employeeId).toBe('emp-1');
        expect(listItem.myLine.amount).toBe(100_000);
      }

      const selfDetail = await service.getById(slip.id, emp1User);
      expect(selfDetail.scopeView).toBe('SELF');
      expect('totalAmount' in selfDetail).toBe(false);
      expect('lineCount' in selfDetail).toBe(false);
      expect('linesPreview' in selfDetail).toBe(false);
      expect(selfDetail.displayStatus).toBe('APPROVED');
      expect(selfDetail.lines).toHaveLength(1);
      expect(selfDetail.lines[0].employeeId).toBe('emp-1');
      expect(selfDetail.lines[0].amount).toBe(100_000);

      // auditHistory excludes LINE_SETTLED of emp-2/emp-3 and hides metadata on all entries
      expect(selfDetail.auditHistory.some((e) => e.action === 'LINE_SETTLED')).toBe(false);
      expect(selfDetail.auditHistory.every((e) => !('metadata' in e))).toBe(true);

      // Strict serialization leakage assertion on BOTH list and detail
      for (const serialized of [JSON.stringify(selfList), JSON.stringify(selfDetail)]) {
        expect(serialized).not.toContain('250000');
        expect(serialized).not.toContain('500000');
        expect(serialized).not.toContain('850000');
        expect(serialized).not.toContain('Lê Thị B');
        expect(serialized).not.toContain('NV002');
        expect(serialized).not.toContain('emp-2');
        expect(serialized).not.toContain('Phạm Văn C');
        expect(serialized).not.toContain('NV003');
        expect(serialized).not.toContain('emp-3');
      }

      // Cross-check emp-2 (PENDING_COLLECTION) & emp-3 (SETTLED) derive displayStatus solely from own line
      const emp2Detail = await service.getById(slip.id, emp2User);
      expect(emp2Detail.displayStatus).toBe('PENDING_COLLECTION');
      const emp3Detail = await service.getById(slip.id, emp3User);
      expect(emp3Detail.displayStatus).toBe('SETTLED');
      expect(emp3Detail.auditHistory.some((e) => e.action === 'LINE_SETTLED')).toBe(true);

      // Employee 4 (not in slip) -> 403 on detail, empty on list
      await expect(service.getById(slip.id, emp4User)).rejects.toThrow(ForbiddenException);
      const emp4List = await service.list({ payrollMonth: '2026-12' }, emp4User);
      expect(emp4List.items).toHaveLength(0);

      // Employee 1 passing another employeeId to GET / or GET /summary -> 403
      await expect(service.list({ employeeId: 'emp-2' }, emp1User)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.summarizeForPayroll({ payrollMonth: '2026-12', employeeId: 'emp-2' }, emp1User),
      ).rejects.toThrow(ForbiddenException);

      // Employee 1 calling ALL write endpoints -> 403 (both guard & service layers)
      const makeCtx = (handler: unknown) =>
        ({
          getHandler: () => handler,
          getClass: () => RewardPenaltyController,
          switchToHttp: () => ({ getRequest: () => ({ user: emp1User }) }),
        }) as unknown as ExecutionContext;

      for (const guardedWrite of [
        RewardPenaltyController.prototype.create,
        RewardPenaltyController.prototype.update,
        RewardPenaltyController.prototype.returnToDraft,
        RewardPenaltyController.prototype.approve,
        RewardPenaltyController.prototype.presignUpload,
      ]) {
        expect(() => guard.canActivate(makeCtx(guardedWrite))).toThrow(ForbiddenException);
      }

      await expect(
        controller.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-12-04T14:00:00+07:00',
            payrollMonth: '2026-12',
            type: 'WORK_PENALTY',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'Tự tạo',
            lines: [{ employeeId: 'emp-1', amount: 50_000 }],
          },
          emp1User,
        ),
      ).rejects.toThrow(ForbiddenException);
      await expect(controller.update(slip.id, { reason: 'Tự sửa' }, emp1User)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(controller.submit(slip.id, {}, emp1User)).rejects.toThrow(ForbiddenException);
      await expect(
        controller.returnToDraft(slip.id, { reason: 'Tự trả lại' }, emp1User),
      ).rejects.toThrow(ForbiddenException);
      await expect(controller.approve(slip.id, {}, emp1User)).rejects.toThrow(ForbiddenException);
      await expect(controller.cancel(slip.id, { reason: 'Tự hủy' }, emp1User)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        controller.markLineCollected(slip.id, emp3Line.id, {}, emp1User),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        controller.presignUpload(
          { fileName: 'x.jpg', mimeType: 'image/jpeg', sizeBytes: 1024 },
          emp1User,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('BRANCH (manager): PASS khi đúng chi nhánh và toàn bộ NV thuộc chi nhánh (gồm branchAssignments hiệu lực tại occurredAt & NV đã nghỉ); chặn 403 khi khác chi nhánh hoặc có 1/3 NV ngoài chi nhánh', async () => {
      const { service } = createAcceptanceHarness();

      // PASS: branch-a with primaryBranchId (emp-1) + active branchAssignment at occurredAt (emp-shared) + inactive former member (emp-inactive)
      const validBranchSlip = await service.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-04T10:00:00+07:00',
          payrollMonth: '2026-12',
          type: 'WORK_PENALTY',
          handling: 'CASH_SETTLEMENT',
          reason: 'Phiếu hợp lệ trong phạm vi chi nhánh A',
          lines: [
            { employeeId: 'emp-1', amount: 100_000 },
            { employeeId: 'emp-shared', amount: 150_000 },
            { employeeId: 'emp-inactive', amount: 200_000 },
          ],
        },
        managerBranchA,
        ctxFor(managerBranchA),
      );
      expect(validBranchSlip.totalAmount).toBe(450_000);
      expect(validBranchSlip.lineCount).toBe(3);

      await service.submit(validBranchSlip.id, {}, managerBranchA, ctxFor(managerBranchA));
      const approved = await service.approve(
        validBranchSlip.id,
        {},
        managerBranchA,
        ctxFor(managerBranchA),
      );
      expect(approved.status).toBe('APPROVED');

      const branchSummary = await service.summarizeForPayroll(
        { payrollMonth: '2026-12', branchId: 'branch-a' },
        managerBranchA,
      );
      expect(branchSummary.items).toHaveLength(3);

      // 403: 1 of 3 employees belongs only to branch-b
      await expect(
        service.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-12-04T10:00:00+07:00',
            payrollMonth: '2026-12',
            type: 'WORK_PENALTY',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'Lẫn NV chi nhánh B',
            lines: [
              { employeeId: 'emp-1', amount: 100_000 },
              { employeeId: 'emp-2', amount: 100_000 },
              { employeeId: 'emp-b1', amount: 100_000 },
            ],
          },
          managerBranchA,
          ctxFor(managerBranchA),
        ),
      ).rejects.toThrow(ForbiddenException);

      // 403: active employee whose branch-a assignment expired before occurredAt
      await expect(
        service.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-12-04T10:00:00+07:00',
            payrollMonth: '2026-12',
            type: 'WORK_PENALTY',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'NV hết phân công nhánh A',
            lines: [{ employeeId: 'emp-expired-assign', amount: 100_000 }],
          },
          managerBranchA,
          ctxFor(managerBranchA),
        ),
      ).rejects.toThrow(ForbiddenException);

      // 403: slip belonging to branch-b (create, read, list filter, summary filter, update, submit, approve, cancel)
      await expect(
        service.create(
          {
            branchId: 'branch-b',
            occurredAt: '2026-12-04T10:00:00+07:00',
            payrollMonth: '2026-12',
            type: 'WORK_PENALTY',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'Tạo cho nhánh khác',
            lines: [{ employeeId: 'emp-b1', amount: 100_000 }],
          },
          managerBranchA,
          ctxFor(managerBranchA),
        ),
      ).rejects.toThrow(ForbiddenException);

      const branchBSlip = await service.create(
        {
          branchId: 'branch-b',
          occurredAt: '2026-12-04T10:00:00+07:00',
          payrollMonth: '2026-12',
          type: 'WORK_PENALTY',
          handling: 'PAYROLL_ADJUSTMENT',
          reason: 'Phiếu chi nhánh B',
          lines: [{ employeeId: 'emp-b1', amount: 100_000 }],
        },
        hrUser,
        ctxFor(hrUser),
      );

      await expect(service.getById(branchBSlip.id, managerBranchA)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.list({ branchId: 'branch-b' }, managerBranchA)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.summarizeForPayroll(
          { payrollMonth: '2026-12', branchId: 'branch-b' },
          managerBranchA,
        ),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.update(
          branchBSlip.id,
          { reason: 'Sửa trái phép' },
          managerBranchA,
          ctxFor(managerBranchA),
        ),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.submit(branchBSlip.id, {}, managerBranchA, ctxFor(managerBranchA)),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.cancel(
          branchBSlip.id,
          { reason: 'Hủy trái phép' },
          managerBranchA,
          ctxFor(managerBranchA),
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Mục 10.5 & 10.6 — Ảnh đính kèm, StorageCleanupService.isReferenced, Audit & Thông báo', () => {
    it('Mục 10.5: kiểm tra giới hạn 5 ảnh / 5 MB / MIME, claim claimedAt, chặn hijack 409, dọn ảnh gỡ ở PUT và hủy DRAFT, và StorageCleanupService.isReferenced', async () => {
      const { service, cleanupWorker, storage, storageCleanup, getState } =
        createAcceptanceHarness();

      // Reject bad MIME & > 5 MB on presignUpload
      await expect(
        service.presignUpload(
          { fileName: 'doc.pdf', mimeType: 'application/pdf' as never, sizeBytes: 1024 },
          hrUser,
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.presignUpload(
          { fileName: 'big.png', mimeType: 'image/png', sizeBytes: 5 * 1024 * 1024 + 1 },
          hrUser,
        ),
      ).rejects.toThrow(BadRequestException);

      // Presign 5 valid images (jpeg, png, webp) at up to 5 MB exact
      const uploads = await Promise.all([
        service.presignUpload(
          { fileName: 'p1.jpg', mimeType: 'image/jpeg', sizeBytes: 5 * 1024 * 1024 },
          hrUser,
        ),
        service.presignUpload(
          { fileName: 'p2.png', mimeType: 'image/png', sizeBytes: 20_000 },
          hrUser,
        ),
        service.presignUpload(
          { fileName: 'p3.webp', mimeType: 'image/webp', sizeBytes: 15_000 },
          hrUser,
        ),
        service.presignUpload(
          { fileName: 'p4.jpg', mimeType: 'image/jpeg', sizeBytes: 12_000 },
          hrUser,
        ),
        service.presignUpload(
          { fileName: 'p5.png', mimeType: 'image/png', sizeBytes: 10_000 },
          hrUser,
        ),
      ]);
      const extraUpload = await service.presignUpload(
        { fileName: 'p6.jpg', mimeType: 'image/jpeg', sizeBytes: 10_000 },
        hrUser,
      );

      // 6 attachments rejected (400)
      await expect(
        service.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-12-04T15:00:00+07:00',
            payrollMonth: '2026-12',
            type: 'WORK_PENALTY',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'Quá 5 ảnh',
            lines: [{ employeeId: 'emp-1', amount: 100_000 }],
            attachments: [...uploads, extraUpload].map((u, idx) => ({
              storageKey: u.storageKey,
              fileName: `img-${idx}.jpg`,
              mimeType: 'image/jpeg' as const,
              sizeBytes: 10_000,
            })),
          },
          hrUser,
          ctxFor(hrUser),
        ),
      ).rejects.toThrow(BadRequestException);

      // 5 attachments succeed & claim all 5 StorageUpload records
      const slip1 = await service.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-04T15:00:00+07:00',
          payrollMonth: '2026-12',
          type: 'WORK_PENALTY',
          handling: 'PAYROLL_ADJUSTMENT',
          reason: 'Đủ 5 ảnh bằng chứng',
          lines: [{ employeeId: 'emp-1', amount: 100_000 }],
          attachments: uploads.map((u, idx) => ({
            storageKey: u.storageKey,
            fileName: `img-${idx}.jpg`,
            mimeType:
              idx === 1 || idx === 4
                ? ('image/png' as const)
                : idx === 2
                  ? ('image/webp' as const)
                  : ('image/jpeg' as const),
            sizeBytes: 10_000,
          })),
        },
        hrUser,
        ctxFor(hrUser),
      );
      expect(slip1.attachmentCount).toBe(5);
      expect(slip1.attachments.every((a) => a.downloadUrl.includes('download?key='))).toBe(true);
      for (const u of uploads) {
        const stored = getState().uploads.get(u.storageUploadId!);
        expect(stored?.claimedAt).toBeInstanceOf(Date);
      }

      // Hijack attempt: reusing claimed storageKey on another slip -> 409 Conflict
      await expect(
        service.create(
          {
            branchId: 'branch-a',
            occurredAt: '2026-12-04T15:05:00+07:00',
            payrollMonth: '2026-12',
            type: 'WORK_PENALTY',
            handling: 'PAYROLL_ADJUSTMENT',
            reason: 'Dùng trộm ảnh phiếu 1',
            lines: [{ employeeId: 'emp-2', amount: 100_000 }],
            attachments: [
              {
                storageKey: uploads[0].storageKey,
                fileName: 'stolen.jpg',
                mimeType: 'image/jpeg',
                sizeBytes: 10_000,
              },
            ],
          },
          hrUser,
          ctxFor(hrUser),
        ),
      ).rejects.toThrow(ConflictException);

      // PUT removes uploads[3] and uploads[4] -> enqueued for cleanup
      await service.update(
        slip1.id,
        {
          attachments: uploads.slice(0, 3).map((u, idx) => ({
            storageKey: u.storageKey,
            fileName: `img-${idx}.jpg`,
            mimeType: 'image/jpeg' as const,
            sizeBytes: 10_000,
          })),
        },
        hrUser,
        ctxFor(hrUser),
      );
      expect(storageCleanup.enqueueMany).toHaveBeenCalledWith(
        [uploads[3].storageKey, uploads[4].storageKey],
        'Removed attachment from DRAFT reward-penalty slip',
        hrUser.id,
      );

      // Queue a fake deletion job for still-referenced uploads[0] + expire unclaimed extraUpload
      getState().deletionJobs.set('job-referenced', {
        id: 'job-referenced',
        key: uploads[0].storageKey,
        attempts: 0,
        deletedAt: null,
        lockedAt: null,
        lastError: null,
      });
      const orphanUpload = getState().uploads.get(extraUpload.storageUploadId!)!;
      orphanUpload.expiresAt = new Date(Date.now() - 60_000);

      // Run StorageCleanupService.processOnce():
      // - uploads[0] is STILL referenced -> skipped safely (NOT removed)
      // - uploads[3], uploads[4] were removed from DB -> deleted from MinIO
      // - extraUpload is unclaimed & expired -> deleted from MinIO
      await cleanupWorker.processOnce();
      expect(storage.removeStrict).not.toHaveBeenCalledWith(uploads[0].storageKey);
      expect(storage.removeStrict).toHaveBeenCalledWith(uploads[3].storageKey);
      expect(storage.removeStrict).toHaveBeenCalledWith(uploads[4].storageKey);
      expect(storage.removeStrict).toHaveBeenCalledWith(extraUpload.storageKey);

      // Cancel DRAFT -> removes remaining 3 attachments and enqueues them for cleanup
      storageCleanup.enqueueMany.mockClear();
      await service.cancel(slip1.id, { reason: 'Hủy nháp dọn ảnh' }, hrUser, ctxFor(hrUser));
      expect(storageCleanup.enqueueMany).toHaveBeenCalledWith(
        [uploads[0].storageKey, uploads[1].storageKey, uploads[2].storageKey],
        'Canceled DRAFT reward-penalty slip',
        hrUser.id,
      );
    });

    it('Mục 10.6: mỗi sự kiện ghi đúng 1 AuditLog + 1 RewardPenaltySlipEvent + tối đa 1 thông báo/userId (kể cả khi reportedById đồng thời nằm trong lines), và 0 audit/event/notification khi 409', async () => {
      const { service, audit, notifications, raceFlags, getState } = createAcceptanceHarness();

      // Create slip where managerBranchA is reporter, then also test overlap where emp1 is reporter
      const slip = await service.create(
        {
          branchId: 'branch-a',
          occurredAt: '2026-12-04T16:00:00+07:00',
          payrollMonth: '2026-12',
          type: 'WORK_PENALTY',
          handling: 'CASH_SETTLEMENT',
          reason: 'Kiểm tra audit & notification',
          lines: [
            { employeeId: 'emp-1', amount: 100_000 },
            { employeeId: 'emp-2', amount: 200_000 },
          ],
        },
        managerBranchA,
        ctxFor(managerBranchA),
      );
      expect(audit.record).toHaveBeenCalledTimes(1);
      expect(getState().events.filter((e) => e.slipId === slip.id)).toHaveLength(1);
      expect(notifications.notifyUser).not.toHaveBeenCalled();

      // Submit -> +1 AuditLog, +1 Event (SUBMITTED), reviewers deduplicated (admin, hr, mgr-a2; NOT actor mgr-a, NOT mgr-b)
      await service.submit(slip.id, { note: 'Mời duyệt' }, managerBranchA, ctxFor(managerBranchA));
      expect(audit.record).toHaveBeenCalledTimes(2);
      expect(getState().events.filter((e) => e.slipId === slip.id)).toHaveLength(2);
      const submitRecipients = notifications.notifyUser.mock.calls.map(([uid]) => uid);
      expect(submitRecipients).toHaveLength(3);
      expect(new Set(submitRecipients)).toEqual(new Set(['user-admin', 'user-hr', 'user-mgr-a2']));

      // Failed race on returnToDraft -> 409, NO extra audit, NO extra event, NO notification
      notifications.notifyUser.mockClear();
      raceFlags.nextSlipUpdateCountZero = true;
      await expect(
        service.returnToDraft(slip.id, { reason: 'Race lỗi' }, hrUser, ctxFor(hrUser)),
      ).rejects.toThrow(ConflictException);
      expect(audit.record).toHaveBeenCalledTimes(2);
      expect(getState().events.filter((e) => e.slipId === slip.id)).toHaveLength(2);
      expect(notifications.notifyUser).not.toHaveBeenCalled();

      // Return -> +1 AuditLog, +1 Event (RETURNED), 1 notification to reporter (user-mgr-a)
      await service.returnToDraft(slip.id, { reason: 'Thiếu ảnh' }, hrUser, ctxFor(hrUser));
      expect(audit.record).toHaveBeenCalledTimes(3);
      expect(getState().events.filter((e) => e.slipId === slip.id)).toHaveLength(3);
      expect(notifications.notifyUser).toHaveBeenCalledTimes(1);
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'user-mgr-a',
        expect.objectContaining({ type: 'REWARD_PENALTY_RETURNED' }),
      );

      // Re-submit -> +1 AuditLog, +1 Event
      notifications.notifyUser.mockClear();
      await service.submit(slip.id, {}, managerBranchA, ctxFor(managerBranchA));
      expect(audit.record).toHaveBeenCalledTimes(4);
      expect(getState().events.filter((e) => e.slipId === slip.id)).toHaveLength(4);

      // Make reportedById ALSO be user-emp-1 (an employee inside lines) before approve!
      getState().slips.get(slip.id)!.reportedById = 'user-emp-1';
      notifications.notifyUser.mockClear();

      // Approve -> +1 AuditLog, +1 Event (APPROVED), strictly 1 notification per unique userId (emp-1 gets 1 personalized, emp-2 gets 1 personalized)
      await service.approve(slip.id, { note: 'Đã duyệt' }, hrUser, ctxFor(hrUser));
      expect(audit.record).toHaveBeenCalledTimes(5);
      expect(getState().events.filter((e) => e.slipId === slip.id)).toHaveLength(5);
      const approveRecipients = notifications.notifyUser.mock.calls.map(([uid]) => uid);
      expect(approveRecipients).toHaveLength(2);
      expect(new Set(approveRecipients)).toEqual(new Set(['user-emp-1', 'user-emp-2']));
      const emp1ApprovePayload = notifications.notifyUser.mock.calls.find(
        ([uid]) => uid === 'user-emp-1',
      )?.[1];
      expect(emp1ApprovePayload.title).toContain('Phiếu phạt');
      expect(emp1ApprovePayload.body).toContain('Phiếu phạt');
      expect(emp1ApprovePayload.body).toContain(slip.code);
      expect(emp1ApprovePayload.body).not.toContain('100.000');
      expect(emp1ApprovePayload.body).not.toContain('200.000');
      expect(emp1ApprovePayload.body).not.toContain('300.000');
      expect(emp1ApprovePayload.body).not.toContain('Kiểm tra audit & notification');
      expect(emp1ApprovePayload.data.actionUrl).toBe(`/dashboard/thuong-phat/${slip.id}`);

      // Cancel APPROVED (reportedById === user-emp-1) -> +1 AuditLog, +1 Event (CANCELED), strictly 1 notification per unique userId
      notifications.notifyUser.mockClear();
      await service.cancel(
        slip.id,
        { reason: 'Hủy do sai thông tin' },
        adminUser,
        ctxFor(adminUser),
      );
      expect(audit.record).toHaveBeenCalledTimes(6);
      expect(getState().events.filter((e) => e.slipId === slip.id)).toHaveLength(6);
      const cancelRecipients = notifications.notifyUser.mock.calls.map(([uid]) => uid);
      expect(cancelRecipients).toHaveLength(2);
      expect(new Set(cancelRecipients)).toEqual(new Set(['user-emp-1', 'user-emp-2']));
    });
  });
});
