-- Payroll Phase 3 Chặng 2a: Payslips Core
-- Enums, tables (`payslips`, `payslip_inputs`, `payslip_histories`), indexes,
-- foreign keys, and idempotent RBAC `payslip:*` permissions + role grants.

-- CreateEnum
CREATE TYPE "PayslipStatus" AS ENUM ('DRAFT', 'PENDING_CONFIRM', 'PAID');

-- CreateEnum
CREATE TYPE "PayslipFieldSource" AS ENUM ('AUTO', 'MANUAL', 'API');

-- CreateEnum
CREATE TYPE "PayslipHistoryAction" AS ENUM ('CREATED', 'RECALCULATED', 'MANUAL_EDIT', 'CONFIRMED', 'PAID', 'REOPENED', 'PRINT_BATCH');

-- CreateTable
CREATE TABLE "payslips" (
    "id" TEXT NOT NULL,
    "idLabel" TEXT NOT NULL,
    "payrollMonth" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "branchId" TEXT,
    "employeeNoSnapshot" TEXT NOT NULL,
    "fullNameSnapshot" TEXT NOT NULL,
    "employmentTypeSnapshot" "EmploymentType" NOT NULL DEFAULT 'FULL_TIME',
    "branchNameSnapshot" TEXT,
    "status" "PayslipStatus" NOT NULL DEFAULT 'DRAFT',
    "hoursPerWorkUnit" DECIMAL(5,2) NOT NULL DEFAULT 5.00,
    "standardWorkUnits" INTEGER NOT NULL,
    "regularHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "overtimeHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "overtimeWeightedHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "totalHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "actualWorkUnits" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "probationDays" INTEGER NOT NULL DEFAULT 0,
    "probationWorkUnits" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "probationHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "officialDays" INTEGER NOT NULL DEFAULT 0,
    "officialWorkUnits" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "officialHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "probationRate" DECIMAL(5,2) NOT NULL DEFAULT 80.00,
    "probationPay" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "officialPay" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "hourlyRate" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseSalary" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "seniorityAllowance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "responsibilityAllowance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalBaseSalary" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "salaryByWorkUnits" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "attendanceBonus" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "attendanceBonusDetail" JSONB,
    "pointBonus" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "salesRevenue" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "salesBonusRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "salesBonus" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "spaRevenue" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "spaBonusRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "spaBonus" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "hotelBonus" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "otherBonus" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalBonus" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "grossPay" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "lateMinutes" INTEGER NOT NULL DEFAULT 0,
    "latePenalty" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "missingPunchCount" INTEGER NOT NULL DEFAULT 0,
    "missingPunchPenalty" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "workPenalty" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "workCompensationPenalty" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "socialInsuranceApplies" BOOLEAN NOT NULL DEFAULT false,
    "socialInsuranceSalary" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "socialInsuranceRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "socialInsuranceDeduction" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "otherDeduction" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "advanceDeduction" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "previousDebt" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalDeductions" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "netPay" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "paidAmount" DECIMAL(18,2),
    "note" TEXT,
    "compensationSnapshot" JSONB,
    "dailyBreakdown" JSONB,
    "warnings" JSONB,
    "calculatedAt" TIMESTAMP(3),
    "timesheetConfirmedAt" TIMESTAMP(3),
    "timesheetConfirmedById" TEXT,
    "paidAt" TIMESTAMP(3),
    "paidById" TEXT,
    "reopenedAt" TIMESTAMP(3),
    "reopenedById" TEXT,
    "reopenReason" TEXT,
    "needsRecalc" BOOLEAN NOT NULL DEFAULT false,
    "dirtySince" TIMESTAMP(3),
    "recalcUpdatedAt" TIMESTAMP(3),
    "recalcLockedAt" TIMESTAMP(3),
    "recalcVersion" INTEGER NOT NULL DEFAULT 0,
    "recalcError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslip_inputs" (
    "id" TEXT NOT NULL,
    "payslipId" TEXT NOT NULL,
    "fieldKey" TEXT NOT NULL,
    "numericValue" DECIMAL(18,2),
    "textValue" TEXT,
    "source" "PayslipFieldSource" NOT NULL DEFAULT 'AUTO',
    "reason" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslip_inputs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslip_histories" (
    "id" TEXT NOT NULL,
    "payslipId" TEXT NOT NULL,
    "action" "PayslipHistoryAction" NOT NULL,
    "fromStatus" "PayslipStatus",
    "toStatus" "PayslipStatus",
    "fieldKey" TEXT,
    "beforeValue" JSONB,
    "afterValue" JSONB,
    "paidAmount" DECIMAL(18,2),
    "reason" TEXT,
    "metadata" JSONB,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payslip_histories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payslips_employeeId_payrollMonth_key" ON "payslips"("employeeId", "payrollMonth");

-- CreateIndex
CREATE INDEX "payslips_payrollMonth_status_idx" ON "payslips"("payrollMonth", "status");

-- CreateIndex
CREATE INDEX "payslips_branchId_payrollMonth_idx" ON "payslips"("branchId", "payrollMonth");

-- CreateIndex
CREATE INDEX "payslips_employeeId_payrollMonth_idx" ON "payslips"("employeeId", "payrollMonth");

-- CreateIndex
CREATE INDEX "payslips_status_needsRecalc_recalcUpdatedAt_idx" ON "payslips"("status", "needsRecalc", "recalcUpdatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "payslip_inputs_payslipId_fieldKey_key" ON "payslip_inputs"("payslipId", "fieldKey");

-- CreateIndex
CREATE INDEX "payslip_inputs_payslipId_source_idx" ON "payslip_inputs"("payslipId", "source");

-- CreateIndex
CREATE INDEX "payslip_inputs_updatedById_idx" ON "payslip_inputs"("updatedById");

-- CreateIndex
CREATE INDEX "payslip_histories_payslipId_createdAt_idx" ON "payslip_histories"("payslipId", "createdAt");

-- CreateIndex
CREATE INDEX "payslip_histories_actorId_idx" ON "payslip_histories"("actorId");

-- CreateIndex
CREATE INDEX "payslip_histories_action_createdAt_idx" ON "payslip_histories"("action", "createdAt");

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_timesheetConfirmedById_fkey" FOREIGN KEY ("timesheetConfirmedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_reopenedById_fkey" FOREIGN KEY ("reopenedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_inputs" ADD CONSTRAINT "payslip_inputs_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_inputs" ADD CONSTRAINT "payslip_inputs_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_histories" ADD CONSTRAINT "payslip_histories_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_histories" ADD CONSTRAINT "payslip_histories_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Ensure payroll Phase 3 (`payslip:*`) permissions exist in catalog
WITH catalog(key, module, description) AS (
  VALUES
    ('payslip:read', 'payslip', 'Xem bảng lương và chi tiết phiếu lương'),
    ('payslip:confirm', 'payslip', 'Xác nhận công trên phiếu lương'),
    ('payslip:pay', 'payslip', 'Ghi nhận đã trả lương trên phiếu lương'),
    ('payslip:update', 'payslip', 'Chỉnh sửa tay các khoản nhập và tính lại phiếu lương'),
    ('payslip:reopen', 'payslip', 'Mở lại phiếu lương (mở lại phiếu đã trả chỉ dành cho Admin)'),
    ('payslip:export', 'payslip', 'Xuất bảng lương Excel/CSV')
)
INSERT INTO "permissions" ("id", "key", "module", "description")
SELECT 'perm_' || md5(catalog.key), catalog.key, catalog.module, catalog.description
FROM catalog
ON CONFLICT ("key") DO UPDATE
SET
  "module" = EXCLUDED."module",
  "description" = EXCLUDED."description";

-- Grant payslip permissions to admin and hr roles (scope: ALL; reopening PAID is restricted to admin in service layer)
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT roles."id", permissions."id", 'ALL'::"PermissionScope"
FROM "roles" AS roles
CROSS JOIN "permissions" AS permissions
WHERE (roles."code" IN ('admin', 'hr') OR upper(roles."name") IN ('ADMIN', 'HR'))
  AND permissions."key" IN (
    'payslip:read',
    'payslip:confirm',
    'payslip:pay',
    'payslip:update',
    'payslip:reopen',
    'payslip:export'
  )
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Grant payslip:read, payslip:confirm, payslip:update to manager role (scope: BRANCH)
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT roles."id", permissions."id", 'BRANCH'::"PermissionScope"
FROM "roles" AS roles
CROSS JOIN "permissions" AS permissions
WHERE (roles."code" = 'manager' OR upper(roles."name") = 'MANAGER')
  AND permissions."key" IN (
    'payslip:read',
    'payslip:confirm',
    'payslip:update'
  )
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Grant payslip:read ONLY to employee role (scope: SELF)
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT roles."id", permissions."id", 'SELF'::"PermissionScope"
FROM "roles" AS roles
CROSS JOIN "permissions" AS permissions
WHERE (roles."code" = 'employee' OR upper(roles."name") = 'EMPLOYEE')
  AND permissions."key" = 'payslip:read'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
