-- Add optional monthlySalary column on employee_compensations to distinguish
-- FULL_TIME base salary (Tháng) from PART_TIME base salary (Giờ).
-- Also normalize Excel decimal spaBonusPercent (0 < x < 1 -> x * 100, e.g. 0.12 -> 12%, 0.17 -> 17%)
-- and backfill initial employee_compensations for existing employees lacking any compensation record.

ALTER TABLE "employee_compensations"
  ADD COLUMN IF NOT EXISTS "monthlySalary" DECIMAL(18, 2);

UPDATE "employees"
SET "spaBonusPercent" = ROUND("spaBonusPercent" * 100, 2)
WHERE "spaBonusPercent" IS NOT NULL
  AND "spaBonusPercent" > 0
  AND "spaBonusPercent" < 1;

WITH default_cfg AS (
  SELECT COALESCE(
    (SELECT "defaultHoursPerWorkUnit" FROM "payroll_settings" WHERE "id" = 'default' LIMIT 1),
    5.00
  ) AS hours_per_unit
)
INSERT INTO "employee_compensations" (
  "id",
  "employeeId",
  "effectiveFrom",
  "hourlyRate",
  "monthlySalary",
  "hoursPerWorkUnit",
  "seniorityAllowance",
  "responsibilityAllowance",
  "salesBonusRate",
  "spaBonusRate",
  "socialInsuranceApplies",
  "socialInsuranceSalary",
  "note"
)
SELECT
  'comp_init_' || md5(e."id"),
  e."id",
  DATE(e."joinDate"),
  CASE
    WHEN e."employmentType" = 'FULL_TIME' THEN
      CASE
        WHEN e."basicSalary" >= 500000 THEN ROUND(e."basicSalary" / (30.0 * cfg.hours_per_unit), 2)
        ELSE e."basicSalary"
      END
    ELSE
      CASE
        WHEN e."basicSalary" >= 500000 THEN ROUND(e."basicSalary" / (30.0 * cfg.hours_per_unit), 2)
        ELSE e."basicSalary"
      END
  END,
  CASE
    WHEN e."employmentType" = 'FULL_TIME' THEN
      CASE
        WHEN e."basicSalary" >= 500000 THEN e."basicSalary"
        ELSE ROUND(e."basicSalary" * 30.0 * cfg.hours_per_unit, 2)
      END
    ELSE NULL
  END,
  cfg.hours_per_unit,
  0,
  0,
  0,
  COALESCE(e."spaBonusPercent", 0),
  false,
  0,
  'Khởi tạo từ hồ sơ nhân viên'
FROM "employees" e
CROSS JOIN default_cfg cfg
WHERE e."deletedAt" IS NULL
  AND e."basicSalary" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "employee_compensations" c
    WHERE c."employeeId" = e."id"
  )
ON CONFLICT ("employeeId", "effectiveFrom") DO NOTHING;

UPDATE "payslips"
SET "needsRecalc" = true
WHERE "status" = 'DRAFT'
  AND "hourlyRate" = 0;
