-- Payroll Phase 3 P1:
-- 1) employee_compensations.socialInsuranceSalary
-- 2) payroll_settings probation & attendance bonus parameters
-- 3) employees.officialDate + idempotent backfill for PERMANENT employees

-- 1. Add socialInsuranceSalary to employee_compensations
ALTER TABLE "employee_compensations"
    ADD COLUMN IF NOT EXISTS "socialInsuranceSalary" DECIMAL(18,2) NOT NULL DEFAULT 0;

-- 2. Extend payroll_settings with Phase 3 P1 probation & attendance bonus fields
ALTER TABLE "payroll_settings"
    ADD COLUMN IF NOT EXISTS "probationRate" DECIMAL(5,2) NOT NULL DEFAULT 80.00,
    ADD COLUMN IF NOT EXISTS "probationAppliesToAllowances" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "fullTimeAllowedOffDays" INTEGER NOT NULL DEFAULT 2,
    ADD COLUMN IF NOT EXISTS "fullTimeAttendanceBonus" DECIMAL(18,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "fullTimeMinShiftRatioForAttendanceDay" DECIMAL(4,2) NOT NULL DEFAULT 0.50,
    ADD COLUMN IF NOT EXISTS "partTimeStandardHoursPerDay" DECIMAL(5,2) NOT NULL DEFAULT 4.00,
    ADD COLUMN IF NOT EXISTS "partTimeAttendanceBonus" DECIMAL(18,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "noWeekendOffCondition" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "approvedLeaveOnScheduledWeekendLosesBonus" BOOLEAN NOT NULL DEFAULT true;

-- Ensure singleton payroll_settings row exists
INSERT INTO "payroll_settings" ("id", "updatedAt")
VALUES ('default', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

-- 3. Add officialDate to employees
ALTER TABLE "employees"
    ADD COLUMN IF NOT EXISTS "officialDate" DATE;

-- Idempotent backfill of officialDate for PERMANENT employees:
-- Priority 1: effectiveDate from employment_history for a transition to PERMANENT
--             (excluding INITIAL_HIRE records).
-- Priority 2: fallback to (joinDate + GREATEST(probationDays, 0) days)::date.
-- PROBATION and other non-PERMANENT employees remain NULL.
WITH promoted_history AS (
    SELECT
        eh."employeeId",
        MAX(eh."effectiveDate") AS "officialDate"
    FROM "employment_history" eh
    WHERE eh."changeType" <> 'INITIAL_HIRE'
      AND jsonb_typeof(eh."changes") = 'array'
      AND EXISTS (
          SELECT 1
          FROM jsonb_array_elements(eh."changes") AS item
          WHERE item->>'field' = 'workStatus'
            AND item->>'after' IN ('Chính thức', 'PERMANENT')
      )
    GROUP BY eh."employeeId"
),
targets AS (
    SELECT
        emp."id",
        COALESCE(
            ph."officialDate",
            (emp."joinDate" + (GREATEST(emp."probationDays", 0) * INTERVAL '1 day'))::date
        ) AS "computedOfficialDate"
    FROM "employees" emp
    LEFT JOIN promoted_history ph ON ph."employeeId" = emp."id"
    WHERE emp."workStatus" = 'PERMANENT'
      AND emp."officialDate" IS NULL
)
UPDATE "employees" e
SET "officialDate" = t."computedOfficialDate"
FROM targets t
WHERE e."id" = t."id";
