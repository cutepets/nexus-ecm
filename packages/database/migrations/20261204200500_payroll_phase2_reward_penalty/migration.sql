-- Payroll Phase 2: Reward & Penalty Slips
-- Enums, tables, indexes, foreign keys, and idempotent RBAC permissions + role grants.

-- CreateEnum
CREATE TYPE "RewardPenaltyType" AS ENUM ('POINT_BONUS', 'OTHER_BONUS', 'WORK_PENALTY', 'DAMAGE_SHIP_COMPENSATION', 'OTHER_DEDUCTION');

-- CreateEnum
CREATE TYPE "RewardPenaltyHandling" AS ENUM ('PAYROLL_ADJUSTMENT', 'CASH_SETTLEMENT', 'WAIVED');

-- CreateEnum
CREATE TYPE "RewardPenaltySlipStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'CANCELED');

-- CreateEnum
CREATE TYPE "RewardPenaltySettlementStatus" AS ENUM ('NONE', 'PENDING_COLLECTION', 'SETTLED');

-- CreateEnum
CREATE TYPE "RewardPenaltyAuditAction" AS ENUM ('CREATED', 'UPDATED', 'SUBMITTED', 'RETURNED', 'APPROVED', 'CANCELED', 'LINE_SETTLED');

-- CreateTable
CREATE TABLE "reward_penalty_sequences" (
    "ym" TEXT NOT NULL,
    "lastSeq" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reward_penalty_sequences_pkey" PRIMARY KEY ("ym")
);

-- CreateTable
CREATE TABLE "reward_penalty_slips" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "orderCode" TEXT,
    "reason" TEXT NOT NULL,
    "payrollMonth" TEXT NOT NULL,
    "type" "RewardPenaltyType" NOT NULL,
    "handling" "RewardPenaltyHandling" NOT NULL,
    "status" "RewardPenaltySlipStatus" NOT NULL DEFAULT 'DRAFT',
    "reportedById" TEXT NOT NULL,
    "reviewerId" TEXT,
    "approvedById" TEXT,
    "canceledById" TEXT,
    "reportedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "canceledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "returnReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reward_penalty_slips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reward_penalty_lines" (
    "id" TEXT NOT NULL,
    "slipId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "type" "RewardPenaltyType",
    "handling" "RewardPenaltyHandling",
    "note" TEXT,
    "settlementStatus" "RewardPenaltySettlementStatus" NOT NULL DEFAULT 'NONE',
    "collectedAt" TIMESTAMP(3),
    "collectedById" TEXT,
    "collectedNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reward_penalty_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reward_penalty_lines_amount_positive_check" CHECK ("amount" > 0)
);

-- CreateTable
CREATE TABLE "reward_penalty_attachments" (
    "id" TEXT NOT NULL,
    "slipId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "storageUploadId" TEXT,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reward_penalty_attachments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reward_penalty_attachments_sizeBytes_positive_check" CHECK ("sizeBytes" > 0)
);

-- CreateTable
CREATE TABLE "reward_penalty_slip_events" (
    "id" TEXT NOT NULL,
    "slipId" TEXT NOT NULL,
    "lineId" TEXT,
    "action" "RewardPenaltyAuditAction" NOT NULL,
    "fromStatus" "RewardPenaltySlipStatus",
    "toStatus" "RewardPenaltySlipStatus",
    "actorId" TEXT,
    "reason" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reward_penalty_slip_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "reward_penalty_slips_code_key" ON "reward_penalty_slips"("code");

-- CreateIndex
CREATE INDEX "reward_penalty_slips_payrollMonth_status_idx" ON "reward_penalty_slips"("payrollMonth", "status");

-- CreateIndex
CREATE INDEX "reward_penalty_slips_branchId_payrollMonth_idx" ON "reward_penalty_slips"("branchId", "payrollMonth");

-- CreateIndex
CREATE INDEX "reward_penalty_slips_status_occurredAt_idx" ON "reward_penalty_slips"("status", "occurredAt");

-- CreateIndex
CREATE INDEX "reward_penalty_slips_reportedById_idx" ON "reward_penalty_slips"("reportedById");

-- CreateIndex
CREATE INDEX "reward_penalty_lines_employeeId_idx" ON "reward_penalty_lines"("employeeId");

-- CreateIndex
CREATE INDEX "reward_penalty_lines_slipId_settlementStatus_idx" ON "reward_penalty_lines"("slipId", "settlementStatus");

-- CreateIndex
CREATE UNIQUE INDEX "reward_penalty_lines_slipId_employeeId_key" ON "reward_penalty_lines"("slipId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "reward_penalty_attachments_storageKey_key" ON "reward_penalty_attachments"("storageKey");

-- CreateIndex
CREATE INDEX "reward_penalty_attachments_slipId_sortOrder_idx" ON "reward_penalty_attachments"("slipId", "sortOrder");

-- CreateIndex
CREATE INDEX "reward_penalty_attachments_storageUploadId_idx" ON "reward_penalty_attachments"("storageUploadId");

-- CreateIndex
CREATE INDEX "reward_penalty_slip_events_slipId_createdAt_idx" ON "reward_penalty_slip_events"("slipId", "createdAt");

-- CreateIndex
CREATE INDEX "reward_penalty_slip_events_actorId_idx" ON "reward_penalty_slip_events"("actorId");

-- AddForeignKey
ALTER TABLE "reward_penalty_slips" ADD CONSTRAINT "reward_penalty_slips_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_penalty_slips" ADD CONSTRAINT "reward_penalty_slips_reportedById_fkey" FOREIGN KEY ("reportedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_penalty_slips" ADD CONSTRAINT "reward_penalty_slips_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_penalty_slips" ADD CONSTRAINT "reward_penalty_slips_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_penalty_slips" ADD CONSTRAINT "reward_penalty_slips_canceledById_fkey" FOREIGN KEY ("canceledById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_penalty_lines" ADD CONSTRAINT "reward_penalty_lines_slipId_fkey" FOREIGN KEY ("slipId") REFERENCES "reward_penalty_slips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_penalty_lines" ADD CONSTRAINT "reward_penalty_lines_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_penalty_lines" ADD CONSTRAINT "reward_penalty_lines_collectedById_fkey" FOREIGN KEY ("collectedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_penalty_attachments" ADD CONSTRAINT "reward_penalty_attachments_slipId_fkey" FOREIGN KEY ("slipId") REFERENCES "reward_penalty_slips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_penalty_attachments" ADD CONSTRAINT "reward_penalty_attachments_storageUploadId_fkey" FOREIGN KEY ("storageUploadId") REFERENCES "storage_uploads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_penalty_attachments" ADD CONSTRAINT "reward_penalty_attachments_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_penalty_slip_events" ADD CONSTRAINT "reward_penalty_slip_events_slipId_fkey" FOREIGN KEY ("slipId") REFERENCES "reward_penalty_slips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_penalty_slip_events" ADD CONSTRAINT "reward_penalty_slip_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Ensure payroll Phase 2 (payroll-adjustment) permissions exist in catalog
WITH catalog(key, module, description) AS (
  VALUES
    ('payroll-adjustment:read', 'payroll-adjustment', 'Xem phiếu thưởng phạt'),
    ('payroll-adjustment:create', 'payroll-adjustment', 'Tạo phiếu thưởng phạt, tải ảnh và gửi kiểm tra'),
    ('payroll-adjustment:update', 'payroll-adjustment', 'Chỉnh sửa phiếu thưởng phạt ở trạng thái Nháp'),
    ('payroll-adjustment:review', 'payroll-adjustment', 'Kiểm tra và trả lại phiếu thưởng phạt'),
    ('payroll-adjustment:approve', 'payroll-adjustment', 'Duyệt phiếu thưởng phạt và hủy phiếu đã duyệt'),
    ('payroll-adjustment:collect', 'payroll-adjustment', 'Đánh dấu đã thu/chi tiền mặt cho dòng thưởng phạt')
)
INSERT INTO "permissions" ("id", "key", "module", "description")
SELECT 'perm_' || md5(catalog.key), catalog.key, catalog.module, catalog.description
FROM catalog
ON CONFLICT ("key") DO UPDATE
SET
  "module" = EXCLUDED."module",
  "description" = EXCLUDED."description";

-- Grant payroll-adjustment permissions to admin and hr roles (scope: ALL)
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT roles."id", permissions."id", 'ALL'::"PermissionScope"
FROM "roles" AS roles
CROSS JOIN "permissions" AS permissions
WHERE (roles."code" IN ('admin', 'hr') OR upper(roles."name") IN ('ADMIN', 'HR'))
  AND permissions."key" IN (
    'payroll-adjustment:read',
    'payroll-adjustment:create',
    'payroll-adjustment:update',
    'payroll-adjustment:review',
    'payroll-adjustment:approve',
    'payroll-adjustment:collect'
  )
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Grant payroll-adjustment permissions to manager role (scope: BRANCH)
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT roles."id", permissions."id", 'BRANCH'::"PermissionScope"
FROM "roles" AS roles
CROSS JOIN "permissions" AS permissions
WHERE (roles."code" = 'manager' OR upper(roles."name") = 'MANAGER')
  AND permissions."key" IN (
    'payroll-adjustment:read',
    'payroll-adjustment:create',
    'payroll-adjustment:update',
    'payroll-adjustment:review',
    'payroll-adjustment:approve',
    'payroll-adjustment:collect'
  )
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Grant payroll-adjustment:read ONLY to employee role (scope: SELF; no create/update/review/approve/collect)
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT roles."id", permissions."id", 'SELF'::"PermissionScope"
FROM "roles" AS roles
CROSS JOIN "permissions" AS permissions
WHERE (roles."code" = 'employee' OR upper(roles."name") = 'EMPLOYEE')
  AND permissions."key" = 'payroll-adjustment:read'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
