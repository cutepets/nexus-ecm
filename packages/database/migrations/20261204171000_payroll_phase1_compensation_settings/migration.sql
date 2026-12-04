-- CreateEnum
CREATE TYPE "PayrollRoundingMode" AS ENUM ('NEAREST', 'UP', 'DOWN');

-- CreateTable
CREATE TABLE "employee_compensations" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "hourlyRate" DECIMAL(18,2) NOT NULL,
    "hoursPerWorkUnit" DECIMAL(5,2) NOT NULL DEFAULT 5.00,
    "seniorityAllowance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "responsibilityAllowance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "salesBonusRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "spaBonusRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "socialInsuranceApplies" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_compensations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "weekdayOtMultiplier" DECIMAL(5,2) NOT NULL DEFAULT 1.50,
    "weekendOtMultiplier" DECIMAL(5,2) NOT NULL DEFAULT 2.00,
    "holidayOtMultiplier" DECIMAL(5,2) NOT NULL DEFAULT 3.00,
    "defaultHoursPerWorkUnit" DECIMAL(5,2) NOT NULL DEFAULT 5.00,
    "roundingUnit" INTEGER NOT NULL DEFAULT 1000,
    "roundingMode" "PayrollRoundingMode" NOT NULL DEFAULT 'NEAREST',
    "socialInsuranceRate" DECIMAL(5,2) NOT NULL DEFAULT 10.50,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_compensations_employeeId_effectiveFrom_idx" ON "employee_compensations"("employeeId", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "employee_compensations_employeeId_effectiveFrom_key" ON "employee_compensations"("employeeId", "effectiveFrom");

-- AddForeignKey
ALTER TABLE "employee_compensations" ADD CONSTRAINT "employee_compensations_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_compensations" ADD CONSTRAINT "employee_compensations_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_updatedBy_fkey" FOREIGN KEY ("updatedBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed singleton payroll settings row
INSERT INTO "payroll_settings" ("id", "updatedAt")
VALUES ('default', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

-- Ensure payroll Phase 1 permissions exist in catalog
WITH catalog(key, module) AS (
  VALUES
    ('payroll:read', 'payroll'),
    ('payroll:create', 'payroll'),
    ('payroll:update', 'payroll')
)
INSERT INTO "permissions" ("id", "key", "module")
SELECT 'perm_' || md5(catalog.key), catalog.key, catalog.module
FROM catalog
ON CONFLICT ("key") DO UPDATE SET "module" = EXCLUDED."module";

-- Grant payroll Phase 1 permissions to admin and hr roles (if present)
INSERT INTO "role_permissions" ("roleId", "permissionId", "scope")
SELECT roles."id", permissions."id", 'ALL'::"PermissionScope"
FROM "roles" AS roles
CROSS JOIN "permissions" AS permissions
WHERE (roles."code" IN ('admin', 'hr') OR upper(roles."name") IN ('ADMIN', 'HR'))
  AND permissions."key" IN ('payroll:read', 'payroll:create', 'payroll:update')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
